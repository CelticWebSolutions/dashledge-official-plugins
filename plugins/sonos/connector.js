// Sonos, entirely on the local network. Dashledge finds the speakers over Bonjour
// (`discover` in widget.json) and lets this connector reach each one on port 1400 only.
//
// Two of Sonos's own local interfaces, both on port 1400:
// - the Control API over a WebSocket (`ws://<speaker>:1400/websocket/api?key=…`): groups,
//   favorites and playlists from any speaker; playback, metadata and group volume only from
//   the group's coordinator, which pushes every change;
// - UPnP SOAP: per-room volume, EQ, the queue, sleep timer, alarms and browsing, and a cheap
//   state check for rooms with no socket.
//
// Sockets: one "anchor" for the household, plus one per coordinator that is playing,
// paused or being looked at, at most 7, the least recently used closed first. Rooms with no
// socket are polled every 10 s. The view gets one compact snapshot.
'use strict';

const KEY = '123e4567-e89b-12d3-a456-426655440000'; // the Control API's public local key
const PORT = 1400;
const MAX_HOT = 7;               // coordinator sockets; Dashledge allows 8 with the anchor
const IDLE_POLL = 10_000;        // rooms with no socket
const DETAIL_POLL = 60_000;      // their last track and volumes
const COMMAND_TIMEOUT = 10_000;
const WATCH_FOR = 5 * 60_000;    // a group the view looked at stays hot this long

// ------------------------------------------------------------------ helpers ----

const decode = s => String(s ?? '').replace(/&(lt|gt|quot|apos|amp|#(\d+)|#x([0-9a-f]+));/gi, (_, n, d, h) =>
  d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : ({lt: '<', gt: '>', quot: '"', apos: "'", amp: '&'})[n.toLowerCase()]);
const xmlText = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'})[c]);
// The text of the first <name> element (namespace prefix optional), decoded once.
function tag(xml, name) {
  const m = new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`).exec(xml || '');
  return m ? decode(m[1]) : '';
}
const attr = (xml, name) => { const m = new RegExp(`\\s${name}="([^"]*)"`).exec(xml || ''); return m ? decode(m[1]) : ''; };
const clockMs = t => { const p = String(t || '').split(':').map(Number); return p.length === 3 && p.every(Number.isFinite) ? ((p[0] * 60 + p[1]) * 60 + p[2]) * 1000 : 0; };

// DIDL-Lite items and containers, as plain objects.
function didl(xml) {
  const out = [];
  for (const m of String(xml || '').matchAll(/<(item|container)\s([^>]*)>([\s\S]*?)<\/\1>/g)) {
    const body = m[3];
    const res = /<res\b([^>]*)>([\s\S]*?)<\/res>/.exec(body);
    out.push({
      kind: m[1], id: attr(' ' + m[2], 'id'), parent: attr(' ' + m[2], 'parentID'),
      title: tag(body, 'title'), artist: tag(body, 'creator') || tag(body, 'albumArtist'), album: tag(body, 'album'),
      art: tag(body, 'albumArtURI'), cls: tag(body, 'class'),
      uri: res ? decode(res[2]) : '', duration: res ? clockMs(attr(res[1], 'duration')) : 0,
      meta: tag(body, 'resMD'), description: tag(body, 'description'),
    });
  }
  return out;
}

const SERVICES = {
  AVTransport: ['MediaRenderer/AVTransport/Control', 'urn:schemas-upnp-org:service:AVTransport:1'],
  RenderingControl: ['MediaRenderer/RenderingControl/Control', 'urn:schemas-upnp-org:service:RenderingControl:1'],
  GroupRenderingControl: ['MediaRenderer/GroupRenderingControl/Control', 'urn:schemas-upnp-org:service:GroupRenderingControl:1'],
  ContentDirectory: ['MediaServer/ContentDirectory/Control', 'urn:schemas-upnp-org:service:ContentDirectory:1'],
  AlarmClock: ['AlarmClock/Control', 'urn:schemas-upnp-org:service:AlarmClock:1'],
  DeviceProperties: ['DeviceProperties/Control', 'urn:schemas-upnp-org:service:DeviceProperties:1'],
};
class UpnpError extends Error {
  constructor(code) { super(`The speaker refused (UPnP ${code}).`); this.code = code; }
}
async function soap(host, service, action, args = {}) {
  const [path, urn] = SERVICES[service];
  const body = Object.entries(args).map(([k, v]) => `<${k}>${xmlText(v)}</${k}>`).join('');
  const r = await fetch(`http://${host}:${PORT}/${path}`, {method: 'POST', timeout: 8,
    headers: {'Content-Type': 'text/xml; charset="utf-8"', SOAPACTION: `"${urn}#${action}"`},
    body: `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${urn}">${body}</u:${action}></s:Body></s:Envelope>`});
  const text = await r.text();
  if (!r.ok) throw new UpnpError(tag(text, 'errorCode') || r.status);
  return text;
}

// ------------------------------------------------------------------- state ----

const state = {
  household: '',      // the Control API's household ID (TXT mhhid)
  households: [],     // every household found, for the view's choice
  players: new Map(), // id → player from `groups`, with `host`
  groups: new Map(),  // id → {id, name, coordinatorId, playerIds, …live fields}
  favorites: [], playlists: [],
  roomVolumes: new Map(), // player id → {volume, muted, at}
  battery: new Map(),     // player id → {level, charging}
  error: '', updated: 0, ready: false,
};
const watched = new Map(); // group id → until (ms)
let devices = [];
let anchor = null;          // {socket, host, playerId}
const hot = new Map();      // coordinator player id → {socket, host, used, groupIds:Set}
let nextCmd = 1;

const pick = () => {
  const saved = dashledge.storage.get('household');
  const found = [...new Set(devices.map(d => d.txt?.mhhid).filter(Boolean))];
  state.households = found.map(id => ({id, rooms: devices.filter(d => d.txt?.mhhid === id).length}));
  if (found.includes(saved)) return saved;
  // The biggest system on the network, if the user hasn't chosen.
  return [...state.households].sort((a, b) => b.rooms - a.rooms)[0]?.id || '';
};
const hostOf = playerId => devices.find(d => d.txt?.uuid === playerId)?.host || '';

// A Control API socket to one speaker: commands matched to replies by cmdId, events to `onEvent`.
function openSocket(host, onEvent, onClose) {
  const ws = new WebSocket(`ws://${host}:${PORT}/websocket/api?key=${KEY}`);
  const waiting = new Map();
  let open = false;
  const ready = new Promise((resolve, reject) => {
    ws.onopen = () => { open = true; resolve(); };
    ws.onerror = e => { if (!open) reject(new Error(e?.message || 'The speaker didn’t answer.')); };
  });
  ready.catch(() => {});
  ws.onmessage = e => {
    let header, body;
    try { [header, body] = JSON.parse(e.data); } catch { return; }
    const w = header?.cmdId && waiting.get(header.cmdId);
    if (w) {
      waiting.delete(header.cmdId);
      clearTimeout(w.timer);
      if (header.success === false) w.reject(Object.assign(new Error(body?.reason || body?.errorCode || header.type || 'The speaker refused.'), {header, body}));
      else w.resolve([header, body]);
      if (header.response === 'subscribe') onEvent(header, body); // a subscribe answers with the first state
      return;
    }
    if (header) onEvent(header, body);
  };
  ws.onclose = () => {
    for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(new Error('The speaker closed the connection.')); }
    waiting.clear();
    onClose();
  };
  return {
    host, ready,
    async send(header, body = {}) {
      await ready;
      const cmdId = String(nextCmd++);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { waiting.delete(cmdId); reject(new Error('The speaker didn’t answer in time.')); }, COMMAND_TIMEOUT);
        waiting.set(cmdId, {resolve, reject, timer});
        ws.send(JSON.stringify([{householdId: state.household, ...header, cmdId}, body]));
      });
    },
    close: () => ws.close(),
  };
}

// ---------------------------------------------------------------- the anchor ----

// A speaker that stays put: not portable, ideally one already coordinating a group.
function anchorCandidates() {
  const inHome = devices.filter(d => d.txt?.mhhid === state.household && d.txt?.uuid);
  const portable = id => /move|roam/i.test(state.players.get(id)?.model || '') || (state.players.get(id)?.capabilities || []).includes('LINE_IN') && /move|roam/i.test(state.players.get(id)?.name || '');
  return [...inHome].sort((a, b) => portable(a.txt.uuid) - portable(b.txt.uuid) || a.id.localeCompare(b.id));
}

function connectAnchor() {
  if (anchor || !state.household) return;
  const tried = new Set(anchorTried);
  const device = anchorCandidates().find(d => !tried.has(d.host)) || anchorCandidates()[0];
  if (!device) return;
  anchorTried.add(device.host);
  const s = openSocket(device.host, onHouseholdEvent, () => {
    if (anchor?.socket === s) { anchor = null; schedule(connectAnchor, 2000); }
  });
  anchor = {socket: s, host: device.host, playerId: device.txt.uuid};
  s.ready.then(async () => {
    anchorTried.clear();
    for (const ns of ['groups:1', 'favorites:1', 'playlists:1']) await s.send({namespace: ns, command: 'subscribe'}).catch(() => {});
    refreshLists();
  }, () => { if (anchor?.socket === s) { anchor = null; schedule(connectAnchor, 1000); } });
}
const anchorTried = new Set();

function onHouseholdEvent(header, body) {
  if (header.type === 'groups' || body?._objectType === 'groups') return setGroups(body);
  if (header.namespace === 'favorites:1' || header.namespace === 'playlists:1') return refreshLists();
}

async function refreshLists() {
  if (!anchor) return;
  const s = anchor.socket;
  const [favorites, playlists] = await Promise.all([
    s.send({namespace: 'favorites:1', command: 'getFavorites'}).catch(() => null),
    s.send({namespace: 'playlists:1', command: 'getPlaylists'}).catch(() => null),
  ]);
  if (favorites) state.favorites = (favorites[1]?.items || []).slice(0, 70).map(f => ({
    id: f.id, name: f.name || '', detail: f.description || '', service: f.service?.name || '',
    art: f.imageUrl || f.images?.[0]?.url || '', type: f.resource?.type || '',
  }));
  if (playlists) state.playlists = (playlists[1]?.playlists || []).slice(0, 200).map(p => ({id: p.id, name: p.name || '', count: p.trackCount ?? null}));
  changed();
}

// ----------------------------------------------------------------- groups ----

function setGroups(body) {
  if (!body?.groups) return;
  state.players = new Map((body.players || []).map(p => {
    const device = p.devices?.[0] || {};
    return [p.id, {
      id: p.id, name: p.name || '', model: device.modelDisplayName || '', capabilities: p.capabilities || [],
      members: (p.zoneInfo?.members || []).map(m => ({id: m.id, channels: m.channelMap || [], model: (p.devices || []).find(d => d.id === m.id)?.modelDisplayName || ''})),
      host: hostOf(p.id),
    }];
  }));
  const before = state.groups;
  state.groups = new Map(body.groups.map(g => {
    const old = before.get(g.id) || [...before.values()].find(o => o.coordinatorId === g.coordinatorId) || {};
    return [g.id, {...old, id: g.id, name: g.name || '', coordinatorId: g.coordinatorId, playerIds: g.playerIds || [g.coordinatorId],
      state: g.playbackState ? stateOf(g.playbackState) : old.state || 'idle'}];
  }));
  state.ready = true;
  state.error = '';
  rebalance();
  changed();
  pollIdle(true);
}

const stateOf = s => ({PLAYBACK_STATE_PLAYING: 'playing', PLAYBACK_STATE_BUFFERING: 'buffering', PLAYBACK_STATE_PAUSED: 'paused'})[s] || 'idle';

// Which coordinators deserve a socket: playing first, then paused, then watched, newest use first.
function rebalance() {
  const now = Date.now();
  const wanted = [];
  for (const g of state.groups.values()) {
    const rank = g.state === 'playing' || g.state === 'buffering' ? 0 : (watched.get(g.id) || 0) > now ? 1 : g.state === 'paused' ? 2 : 9;
    if (rank < 9 && hostOf(g.coordinatorId)) wanted.push([rank, -(hot.get(g.coordinatorId)?.used || 0), g.coordinatorId]);
  }
  wanted.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const keep = new Set(wanted.slice(0, MAX_HOT).map(w => w[2]));
  for (const [id, h] of hot) if (!keep.has(id)) { hot.delete(id); h.socket.close(); }
  for (const id of keep) if (!hot.has(id)) connectHot(id);
}

function groupOfCoordinator(id) { return [...state.groups.values()].find(g => g.coordinatorId === id); }

function connectHot(coordinatorId) {
  const host = hostOf(coordinatorId);
  const group = groupOfCoordinator(coordinatorId);
  if (!host || !group) return;
  const entry = {used: Date.now(), host, socket: null};
  entry.socket = openSocket(host, (header, body) => onGroupEvent(header, body), () => {
    if (hot.get(coordinatorId) === entry) { hot.delete(coordinatorId); const g = groupOfCoordinator(coordinatorId); if (g) { g.live = false; changed(); } schedule(rebalance, 3000); }
  });
  hot.set(coordinatorId, entry);
  entry.socket.ready.then(async () => {
    const g = groupOfCoordinator(coordinatorId);
    if (!g) return;
    for (const ns of ['playback:1', 'playbackMetadata:1', 'groupVolume:1']) {
      await entry.socket.send({namespace: ns, command: 'subscribe', groupId: g.id}).catch(error => onMoved(error));
    }
    g.live = true;
    changed();
  }, () => {});
}

function onMoved(error) {
  // The group moved to another coordinator, or no longer exists: read the groups again.
  if (error?.body?._objectType === 'groupCoordinatorChanged' || error?.header?.type === 'groupCoordinatorChanged' || /INVALID_OBJECT_ID/.test(error?.message || '')) {
    anchor?.socket.send({namespace: 'groups:1', command: 'getGroups'}).then(([, body]) => setGroups(body), () => {});
  }
}

function onGroupEvent(header, body) {
  const g = state.groups.get(header.groupId);
  if (body?._objectType === 'groupCoordinatorChanged' || header.type === 'groupCoordinatorChanged') return onMoved({body, header});
  if (!g) return;
  if (body?._objectType === 'playbackStatus') applyPlayback(g, body);
  else if (body?._objectType === 'metadataStatus') applyMetadata(g, body);
  else if (body?._objectType === 'groupVolume') { g.volume = body.volume; g.muted = !!body.muted; g.fixed = !!body.fixed; }
  else return;
  changed();
}

function applyPlayback(g, b) {
  const before = g.state;
  g.state = stateOf(b.playbackState);
  const pm = b.playModes || {};
  g.modes = {shuffle: !!pm.shuffle, repeat: pm.repeatOne ? 'one' : pm.repeat ? 'all' : 'off', crossfade: !!pm.crossfade};
  const a = b.availablePlaybackActions || {};
  g.can = {play: !!a.canPlay, pause: !!a.canPause, skip: !!a.canSkip, skipBack: !!a.canSkipBack || !!a.canSkipToPrevious, seek: !!a.canSeek,
    shuffle: !!a.canShuffle, repeat: !!a.canRepeat, repeatOne: !!a.canRepeatOne, crossfade: !!a.canCrossfade};
  g.position = Number(b.positionMillis) || 0;
  g.at = Date.now();
  if (g.now) Object.assign(g.now, {position: g.position, at: g.at, playing: g.state === 'playing'});
  if (before !== g.state) schedule(rebalance, 0);
}

function applyMetadata(g, m) {
  const c = m.container || {}, item = m.currentItem?.track || {}, next = m.nextItem?.track;
  const show = m.currentShow, stream = m.streamInfo;
  const tv = /homeTheater|htastream/i.test((c.type || '') + (c.id?.objectId || '')) || c.type === 'linein.homeTheater';
  const linein = !tv && /linein/i.test(c.type || '');
  const radio = /station|radio/i.test(c.type || '') || item.type === 'stream';
  const art = item.imageUrl || item.images?.[0]?.url || c.imageUrl || c.images?.[0]?.url || '';
  g.now = {
    title: tv ? 'TV' : linein ? (c.audioInputName || c.name || 'Line-In') : radio ? (stream || show?.name || item.name || c.name || '') : (item.name || c.name || ''),
    artist: tv || linein ? '' : radio ? (c.name || item.artist?.name || '') : (item.artist?.name || ''),
    album: item.album?.name || '',
    art, source: tv ? 'TV' : linein ? 'Line-In' : (item.service?.name || c.service?.name || ''),
    kind: tv ? 'tv' : linein ? 'linein' : radio ? 'radio' : item.type === 'episode' || /podcast|episode/i.test(c.type || '') ? 'podcast' : item.name || c.name ? 'track' : '',
    duration: Number(item.durationMillis) || 0,
    position: g.position || 0, at: g.at || Date.now(), playing: g.state === 'playing',
  };
  if (!g.now.kind) g.now = null;
  g.next = next?.name ? {title: next.name, artist: next.artist?.name || ''} : null;
}

// --------------------------------------------------------------- idle polls ----

let lastDetail = 0;
async function pollIdle(detail = false) {
  if (!state.ready) return;
  const now = Date.now();
  detail = detail || now - lastDetail >= DETAIL_POLL;
  if (detail) lastDetail = now;
  const quiet = [...state.groups.values()].filter(g => !hot.has(g.coordinatorId));
  let moved = false;
  await Promise.all(quiet.map(async g => {
    const host = hostOf(g.coordinatorId);
    if (!host) return;
    try {
      const was = g.state;
      g.state = ({PLAYING: 'playing', TRANSITIONING: 'buffering', PAUSED_PLAYBACK: 'paused'})[tag(await soap(host, 'AVTransport', 'GetTransportInfo', {InstanceID: 0}), 'CurrentTransportState')] || 'idle';
      if (was !== g.state) moved = true;
      if (detail || was !== g.state) await readTrack(g, host);
      if (detail) await readGroupVolume(g);
    } catch { /* an unreachable room keeps what it had */ }
  }));
  // A room that started playing or paused deserves a socket; the groups push doesn't say.
  if (moved) rebalance();
  changed();
}

// The last track from UPnP, for a room with no socket.
async function readTrack(g, host) {
  const xml = await soap(host, 'AVTransport', 'GetPositionInfo', {InstanceID: 0});
  const [item] = didl(tag(xml, 'TrackMetaData'));
  const uri = tag(xml, 'TrackURI');
  if (!item && !uri) { g.now = null; return; }
  const tv = /^x-sonos-htastream:/.test(uri), linein = /^x-rincon-stream:/.test(uri), radio = /^x-sonosapi-(stream|radio|hls):|^x-rincon-mp3radio:/.test(uri);
  g.now = {
    title: tv ? 'TV' : linein ? 'Line-In' : radio ? (item?.title || '').replace(/^x-sonosapi.*$/, '') : (item?.title || ''),
    artist: tv || linein ? '' : item?.artist || '', album: item?.album || '',
    art: item?.art || '', source: tv ? 'TV' : linein ? 'Line-In' : '',
    kind: tv ? 'tv' : linein ? 'linein' : radio ? 'radio' : 'track',
    duration: clockMs(tag(xml, 'TrackDuration')), position: clockMs(tag(xml, 'RelTime')), at: Date.now(), playing: g.state === 'playing',
  };
  if (!g.now.title && g.now.kind === 'track') g.now = null;
}

// The Sonos group volume is the rooms' average; read each room's own.
async function readGroupVolume(g) {
  const vs = await Promise.all(g.playerIds.map(id => readRoomVolume(id)));
  const known = vs.filter(Boolean);
  if (!known.length) return;
  g.volume = Math.round(known.reduce((a, v) => a + v.volume, 0) / known.length);
  g.muted = known.every(v => v.muted);
}

async function readRoomVolume(id) {
  const host = hostOf(id);
  if (!host) return null;
  try {
    const [v, m] = await Promise.all([
      soap(host, 'RenderingControl', 'GetVolume', {InstanceID: 0, Channel: 'Master'}),
      soap(host, 'RenderingControl', 'GetMute', {InstanceID: 0, Channel: 'Master'}),
    ]);
    const out = {volume: Number(tag(v, 'CurrentVolume')) || 0, muted: tag(m, 'CurrentMute') === '1', at: Date.now()};
    state.roomVolumes.set(id, out);
    return out;
  } catch { return state.roomVolumes.get(id) || null; }
}

// ---------------------------------------------------------------- snapshot ----

let pending = null;
function changed() {
  if (pending) return;
  pending = setTimeout(() => { pending = null; emit(); }, 100);
}
function emit() {
  state.updated = Date.now();
  const rooms = [...state.players.values()].map(p => {
    const v = state.roomVolumes.get(p.id);
    const group = [...state.groups.values()].find(g => g.playerIds.includes(p.id));
    const b = state.battery.get(p.id);
    return {id: p.id, name: p.name, model: p.model, ht: p.capabilities.includes('HT_PLAYBACK'), tv: p.capabilities.includes('HDMI') || p.capabilities.includes('HT_PLAYBACK'),
      lineIn: p.capabilities.includes('LINE_IN'), group: group?.id || '', volume: v?.volume ?? null, muted: !!v?.muted,
      members: p.members.length > 1 ? p.members : undefined, ...(b ? {battery: b} : {}), reachable: !!p.host};
  });
  const groups = [...state.groups.values()].map(g => ({
    id: g.id, coordinator: g.coordinatorId, rooms: g.playerIds, state: g.state || 'idle',
    volume: g.volume ?? null, muted: !!g.muted, fixed: !!g.fixed, live: !!g.live,
    now: g.now || null, next: g.next || null, modes: g.modes || null, can: g.can || null,
  }));
  dashledge.emit({updated: state.updated, household: state.household, households: state.households.length > 1 ? state.households : undefined,
    rooms, groups, favorites: state.favorites, playlists: state.playlists, ...(state.error ? {error: state.error} : {})});
}

// ------------------------------------------------------------------- wiring ----

const timers = new Map();
function schedule(fn, ms) {
  if (timers.has(fn)) return;
  timers.set(fn, setTimeout(() => { timers.delete(fn); fn(); }, ms));
}

dashledge.onDevices(list => {
  devices = list;
  for (const p of state.players.values()) p.host = hostOf(p.id);
  const household = pick();
  if (household !== state.household) {
    state.household = household;
    if (anchor) { const a = anchor; anchor = null; a.socket.close(); }
    for (const h of hot.values()) h.socket.close();
    hot.clear();
    state.groups = new Map(); state.players = new Map(); state.ready = false;
  }
  if (!household) {
    state.error = list.length ? '' : 'No Sonos speakers found on this network yet.';
    changed();
    return;
  }
  connectAnchor();
  if (state.ready) rebalance();
});

setInterval(() => { pollIdle(false); }, IDLE_POLL);

dashledge.onCommand('refresh', async () => {
  if (anchor) {
    const [, body] = await anchor.socket.send({namespace: 'groups:1', command: 'getGroups'});
    setGroups(body);
    await refreshLists();
  } else connectAnchor();
  await pollIdle(true);
  return true;
});

// The view is looking at a group: keep it hot for a while and read its rooms' volumes.
dashledge.onCommand('watch', async ({group} = {}) => {
  const g = state.groups.get(group);
  if (!g) return false;
  watched.set(group, Date.now() + WATCH_FOR);
  rebalance();
  await Promise.all(g.playerIds.map(readRoomVolume));
  changed();
  return true;
});

// For tests: the parsers, without a network.
globalThis.__sonos = {didl, tag, decode, clockMs, state};
