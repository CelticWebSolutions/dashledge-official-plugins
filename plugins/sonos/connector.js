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
  SystemProperties: ['SystemProperties/Control', 'urn:schemas-upnp-org:service:SystemProperties:1'],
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

// Which coordinators deserve a socket: playing and watched groups first, then paused, each by
// most recent use, so a room you just touched always gets one and the one left alone longest
// falls back to polling.
function rebalance() {
  const now = Date.now();
  const wanted = [];
  for (const g of state.groups.values()) {
    const seen = watched.get(g.id) || 0;
    const rank = seen > now || g.state === 'playing' || g.state === 'buffering' ? 0 : g.state === 'paused' ? 1 : 9;
    const recent = Math.max(hot.get(g.coordinatorId)?.used || 0, seen > now ? seen - WATCH_FOR : 0);
    if (rank < 9 && hostOf(g.coordinatorId)) wanted.push([rank, -recent, g.coordinatorId]);
  }
  wanted.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const keep = new Set(wanted.slice(0, MAX_HOT).map(w => w[2]));
  for (const [id, h] of hot) if (!keep.has(id)) { hot.delete(id); h.socket.close(); const g = groupOfCoordinator(id); if (g) g.live = false; }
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
  if (g.state === 'buffering' && g.now && !g.now.changing) { g.now.changing = true; g.changeAt = g.changeAt || Date.now(); }
  // Playing again: the change is over (the same track restarted, or no new details came).
  if (g.state === 'playing' && g.now?.changing && g.now.title && Date.now() - (g.changeAt || 0) > 1500) { g.now.changing = false; g.changeAt = 0; }
  if (before !== g.state) schedule(rebalance, 0);
}

// Changing track takes the speakers a moment, and they say "no item" in between. Until the
// new track's details arrive, the last track stays, marked `changing`, so a view can show
// it loading instead of "Nothing playing". After CHANGE_GRACE the empty report stands.
const CHANGE_GRACE = 15_000;
function changing(g) {
  if (!g) return;
  g.changeAt = Date.now();
  g.now = g.now ? {...g.now, changing: true}
    : {title: '', artist: '', album: '', art: '', source: '', kind: 'track', duration: 0, position: 0, at: Date.now(), playing: false, changing: true};
  changed();
}
const sameTrack = (a, b) => !!a && !!b && a.title === b.title && a.artist === b.artist && a.art === b.art;
function settle(g, fresh) {
  const waiting = g.state === 'buffering' || Date.now() - (g.changeAt || 0) < CHANGE_GRACE;
  if (!fresh) {
    if (g.now && waiting && (g.now.title || g.now.changing)) { g.now = {...g.now, changing: true}; return; }
    g.now = null; g.changeAt = 0;
    return;
  }
  // The old track repeated right after a skip is still the old one: keep waiting for the new.
  if (g.now?.changing && sameTrack(g.now, fresh) && Date.now() - (g.changeAt || 0) < CHANGE_GRACE && g.state !== 'playing') {
    g.now = {...fresh, changing: true};
    return;
  }
  g.now = fresh; g.changeAt = 0;
}

function applyMetadata(g, m) {
  const c = m.container || {}, item = m.currentItem?.track || {}, next = m.nextItem?.track;
  const show = m.currentShow, stream = m.streamInfo;
  const tv = /homeTheater|htastream/i.test((c.type || '') + (c.id?.objectId || '')) || c.type === 'linein.homeTheater';
  const linein = !tv && /linein/i.test(c.type || '');
  const radio = /station|radio/i.test(c.type || '') || item.type === 'stream';
  const art = item.imageUrl || item.images?.[0]?.url || c.imageUrl || c.images?.[0]?.url || '';
  const fresh = {
    title: tv ? 'TV' : linein ? (c.audioInputName || c.name || 'Line-In') : radio ? (stream || show?.name || item.name || c.name || '') : (item.name || c.name || ''),
    artist: tv || linein ? '' : radio ? (c.name || item.artist?.name || '') : (item.artist?.name || ''),
    album: item.album?.name || '',
    art, source: tv ? 'TV' : linein ? 'Line-In' : (item.service?.name || c.service?.name || ''),
    kind: tv ? 'tv' : linein ? 'linein' : radio ? 'radio' : item.type === 'episode' || /podcast|episode/i.test(c.type || '') ? 'podcast' : item.name || c.name ? 'track' : '',
    duration: Number(item.durationMillis) || 0,
    position: g.position || 0, at: g.at || Date.now(), playing: g.state === 'playing',
  };
  // A different track starts from 0: the position we hold is the last track's, until the
  // speaker's next playback event says otherwise.
  if (g.now?.title && fresh.title && !sameTrack(g.now, fresh) && fresh.kind === 'track') { fresh.position = 0; fresh.at = Date.now(); }
  settle(g, fresh.kind ? fresh : null);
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
  if (!item && !uri) { settle(g, null); return; }
  const tv = /^x-sonos-htastream:/.test(uri), linein = /^x-rincon-stream:/.test(uri), radio = /^x-sonosapi-(stream|radio|hls):|^x-rincon-mp3radio:/.test(uri);
  const fresh = {
    title: tv ? 'TV' : linein ? 'Line-In' : radio ? (item?.title || '').replace(/^x-sonosapi.*$/, '') : (item?.title || ''),
    artist: tv || linein ? '' : item?.artist || '', album: item?.album || '',
    art: item?.art || '', source: tv ? 'TV' : linein ? 'Line-In' : '',
    kind: tv ? 'tv' : linein ? 'linein' : radio ? 'radio' : 'track',
    duration: clockMs(tag(xml, 'TrackDuration')), position: clockMs(tag(xml, 'RelTime')), at: Date.now(), playing: g.state === 'playing',
  };
  settle(g, !fresh.title && fresh.kind === 'track' ? null : fresh);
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

function adopt(list) {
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
}
dashledge.onDevices(adopt);

setInterval(() => { pollIdle(false); }, IDLE_POLL);
// The speakers send a group's position only when something changes; a playing group with a
// socket has it read again every 30 s, so its progress never drifts.
setInterval(() => {
  for (const [id, entry] of hot) {
    const g = groupOfCoordinator(id);
    if (!g || g.state !== 'playing') continue;
    entry.socket.send({namespace: 'playback:1', command: 'getPlaybackStatus', groupId: g.id})
      .then(([, body]) => { if (body?._objectType === 'playbackStatus') { applyPlayback(g, body); changed(); } }, () => {});
  }
}, 30_000);

// Every handler by what it does. Dashledge allows a connector 16 commands, so related ones
// share a command and say which with `action` (ROUTES below); the rest keep their own.
const handlers = new Map();
const on = (name, fn) => handlers.set(name, fn);


on('refresh', async () => {
  if (anchor) {
    const [, body] = await anchor.socket.send({namespace: 'groups:1', command: 'getGroups'});
    setGroups(body);
    await refreshLists();
  } else connectAnchor();
  await pollIdle(true);
  return true;
});

// The view is looking at a group: keep it hot for a while and read its rooms' volumes.
on('watch', async ({group} = {}) => {
  const g = state.groups.get(group);
  if (!g) return false;
  watched.set(group, Date.now() + WATCH_FOR);
  rebalance();
  await Promise.all(g.playerIds.map(readRoomVolume));
  changed();
  return true;
});


// ---------------------------------------------------------------- commands ----

const groupOf = id => state.groups.get(id) || [...state.groups.values()].find(g => g.coordinatorId === id);
function need(id) {
  const g = groupOf(id);
  if (!g) throw new Error('That room isn’t on the system any more.');
  return g;
}
const coordinatorHost = g => { const h = hostOf(g.coordinatorId); if (!h) throw new Error('That room’s speaker isn’t reachable.'); return h; };
const roomHost = id => { const h = hostOf(id); if (!h) throw new Error('That speaker isn’t reachable.'); return h; };

// A Control API command for a group, on its coordinator's socket (opened if needed). A
// group that moved is read again and the command sent once more to its new coordinator.
async function groupCommand(id, namespace, command, body = {}, retry = true) {
  const g = need(id);
  watched.set(g.id, Date.now() + WATCH_FOR);
  if (!hot.has(g.coordinatorId)) rebalance();
  const entry = hot.get(g.coordinatorId);
  if (!entry) throw new Error('Too many rooms are busy; try again in a moment.');
  entry.used = Date.now();
  try {
    return (await entry.socket.send({namespace, command, groupId: g.id}, body))[1];
  } catch (error) {
    if (retry && (error?.body?._objectType === 'groupCoordinatorChanged' || /INVALID_OBJECT_ID|GROUP_STATUS_MOVED/.test(error?.message || ''))) {
      const [, groups] = await anchor.socket.send({namespace: 'groups:1', command: 'getGroups'});
      setGroups(groups);
      const moved = groupOf(g.coordinatorId) || [...state.groups.values()].find(x => x.playerIds.includes(g.coordinatorId));
      if (moved) return groupCommand(moved.id, namespace, command, body, false);
    }
    throw error;
  }
}
const touch = () => { changed(); return true; };

on('play', async ({group}) => { await groupCommand(group, 'playback:1', 'play'); return touch(); });
on('pause', async ({group}) => { await groupCommand(group, 'playback:1', 'pause'); return touch(); });
on('next', async ({group}) => { await groupCommand(group, 'playback:1', 'skipToNextTrack'); return true; });
on('previous', async ({group}) => { await groupCommand(group, 'playback:1', 'skipToPreviousTrack'); return true; });
on('seek', async ({group, position}) => {
  await groupCommand(group, 'playback:1', 'seek', {positionMillis: Math.max(0, Math.round(Number(position) || 0))});
  return true;
});
on('modes', async ({group, shuffle, repeat, crossfade}) => {
  const playModes = {};
  if (shuffle !== undefined) playModes.shuffle = !!shuffle;
  if (repeat !== undefined) { playModes.repeat = repeat === 'all' || repeat === 'one'; playModes.repeatOne = repeat === 'one'; }
  if (crossfade !== undefined) playModes.crossfade = !!crossfade;
  await groupCommand(group, 'playback:1', 'setPlayModes', {playModes});
  return true;
});
on('volume', async ({group, volume}) => {
  const v = Math.max(0, Math.min(100, Math.round(Number(volume) || 0)));
  await groupCommand(group, 'groupVolume:1', 'setVolume', {volume: v});
  const g = groupOf(group);
  if (g) g.volume = v;
  return touch();
});
on('mute', async ({group, room, muted}) => {
  if (room) {
    await soap(roomHost(room), 'RenderingControl', 'SetMute', {InstanceID: 0, Channel: 'Master', DesiredMute: muted ? 1 : 0});
    const v = state.roomVolumes.get(room);
    if (v) v.muted = !!muted;
  } else await groupCommand(group, 'groupVolume:1', 'setMute', {muted: !!muted});
  return touch();
});
on('roomVolume', async ({room, volume}) => {
  const v = Math.max(0, Math.min(100, Math.round(Number(volume) || 0)));
  await soap(roomHost(room), 'RenderingControl', 'SetVolume', {InstanceID: 0, Channel: 'Master', DesiredVolume: v});
  state.roomVolumes.set(room, {...(state.roomVolumes.get(room) || {muted: false}), volume: v, at: Date.now()});
  const g = [...state.groups.values()].find(x => x.playerIds.includes(room));
  if (g && !g.live) await readGroupVolume(g);
  return touch();
});

// The rooms a group should hold. The coordinator stays unless it's the only one left out.
on('group', async ({group, rooms}) => {
  const g = need(group);
  const ids = [...new Set((rooms || []).filter(id => state.players.has(id)))];
  if (!ids.length) throw new Error('A group needs at least one room.');
  await groupCommand(g.id, 'groups:1', 'setGroupMembers', {playerIds: ids});
  return true;
});

on('favorite', async ({group, id}) => {
  await groupCommand(group, 'favorites:1', 'loadFavorite', {favoriteId: String(id), action: 'REPLACE', playOnCompletion: true});
  return true;
});
on('playlist', async ({group, id}) => {
  await groupCommand(group, 'playlists:1', 'loadPlaylist', {playlistId: String(id), action: 'REPLACE', playOnCompletion: true});
  return true;
});

// TV on a soundbar, or a line-in (its own, or another room's) through the group.
on('source', async ({group, source, room}) => {
  const g = need(group);
  const host = coordinatorHost(g);
  if (source === 'tv') {
    await soap(host, 'AVTransport', 'SetAVTransportURI', {InstanceID: 0, CurrentURI: `x-sonos-htastream:${g.coordinatorId}:spdif`, CurrentURIMetaData: ''});
  } else if (source === 'linein') {
    await groupCommand(g.id, 'playback:1', 'loadLineIn', {deviceId: room || g.coordinatorId, playOnCompletion: true});
    return true;
  } else throw new Error('Choose TV or Line-In.');
  await soap(host, 'AVTransport', 'Play', {InstanceID: 0, Speed: 1});
  return true;
});

// ------------------------------------------------------------------- queue ----

async function queuePage(g, start, count) {
  const host = coordinatorHost(g);
  const [list, position, media] = await Promise.all([
    soap(host, 'ContentDirectory', 'Browse', {ObjectID: 'Q:0', BrowseFlag: 'BrowseDirectChildren', Filter: '*', StartingIndex: start, RequestedCount: count, SortCriteria: ''}),
    soap(host, 'AVTransport', 'GetPositionInfo', {InstanceID: 0}),
    soap(host, 'AVTransport', 'GetMediaInfo', {InstanceID: 0}),
  ]);
  const fromQueue = /^x-rincon-queue:/.test(tag(media, 'CurrentURI'));
  return {
    total: Number(tag(list, 'TotalMatches')) || 0, start,
    position: fromQueue ? Number(tag(position, 'Track')) || 0 : 0,
    items: didl(tag(list, 'Result')).map((item, i) => ({index: start + i + 1, title: item.title, artist: item.artist, album: item.album, duration: item.duration, art: item.art})),
  };
}
on('queue', async ({group, start = 0, count = 100}) =>
  queuePage(need(group), Math.max(0, Number(start) || 0), Math.max(1, Math.min(100, Number(count) || 100))));

// Play from the queue at `index` (1-based), switching to the queue first if needed.
async function playQueue(g, index) {
  const host = coordinatorHost(g);
  const media = await soap(host, 'AVTransport', 'GetMediaInfo', {InstanceID: 0});
  if (!/^x-rincon-queue:/.test(tag(media, 'CurrentURI'))) {
    await soap(host, 'AVTransport', 'SetAVTransportURI', {InstanceID: 0, CurrentURI: `x-rincon-queue:${g.coordinatorId}#0`, CurrentURIMetaData: ''});
  }
  if (index) await soap(host, 'AVTransport', 'Seek', {InstanceID: 0, Unit: 'TRACK_NR', Target: index});
  await soap(host, 'AVTransport', 'Play', {InstanceID: 0, Speed: 1});
}
on('queueJump', async ({group, index}) => { await playQueue(need(group), Math.max(1, Number(index) || 1)); return true; });
on('queueRemove', async ({group, index}) => {
  await soap(coordinatorHost(need(group)), 'AVTransport', 'RemoveTrackFromQueue', {InstanceID: 0, ObjectID: `Q:0/${Math.max(1, Number(index) || 1)}`, UpdateID: 0});
  return true;
});
on('queueClear', async ({group}) => {
  await soap(coordinatorHost(need(group)), 'AVTransport', 'RemoveAllTracksFromQueue', {InstanceID: 0});
  return true;
});

// ------------------------------------------------------------------ browse ----

// Items handed to the view keep their URI and metadata here, so the view only names them.
const browsed = new Map();
const remember = (id, entry) => { browsed.delete(id); browsed.set(id, entry); if (browsed.size > 2000) browsed.delete(browsed.keys().next().value); };
const ROOTS = {'A:': 'Music Library', 'S:': 'Music Shares', 'SQ:': 'Sonos Playlists', 'FV:2': 'Favorites', 'R:0/0': 'Radio Stations', 'R:0/1': 'Radio Shows'};

on('browse', async ({id = '', start = 0, count = 100} = {}) => {
  if (!anchor) throw new Error('Still finding your Sonos system.');
  const host = anchor.host;
  start = Math.max(0, Number(start) || 0);
  count = Math.max(1, Math.min(100, Number(count) || 100));
  if (!id) {
    // The sources this household really has, asked at run time; empty ones are left out.
    const found = await Promise.all(Object.entries(ROOTS).map(async ([rid, title]) => {
      try {
        const xml = await soap(host, 'ContentDirectory', 'Browse', {ObjectID: rid, BrowseFlag: 'BrowseDirectChildren', Filter: '*', StartingIndex: 0, RequestedCount: 1, SortCriteria: ''});
        return Number(tag(xml, 'TotalMatches')) > 0 ? {id: rid, title, container: true} : null;
      } catch { return null; }
    }));
    return {id: '', title: 'Browse', total: found.filter(Boolean).length, start: 0, items: found.filter(Boolean)};
  }
  const xml = await soap(host, 'ContentDirectory', 'Browse', {ObjectID: String(id), BrowseFlag: 'BrowseDirectChildren', Filter: '*', StartingIndex: start, RequestedCount: count, SortCriteria: ''});
  const result = tag(xml, 'Result');
  const raw = [...result.matchAll(/<(item|container)\s[\s\S]*?<\/\1>/g)].map(m => m[0]);
  const items = didl(result).map((item, i) => {
    // A favorite carries what to play in r:resMD; anything else is described by itself.
    const meta = item.meta || `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/">${raw[i] || ''}</DIDL-Lite>`;
    const playable = !!item.uri;
    if (playable) remember(item.id, {uri: item.uri, meta, title: item.title});
    return {id: item.id, title: item.title, artist: item.artist, album: item.album, art: item.art, duration: item.duration,
      detail: item.description, cls: item.cls, container: item.kind === 'container' && !/^x-sonosapi-(stream|radio):|^x-rincon-mp3radio:/.test(item.uri), playable};
  });
  return {id, title: ROOTS[id] || '', total: Number(tag(xml, 'TotalMatches')) || items.length, start, items};
});

// Play a browsed item now (replacing the queue), next, or at the end. Radio and streams
// play directly; everything else goes through the queue, as the Sonos app does.
on('browsePlay', async ({group, id, mode = 'now'}) => {
  const g = need(group), host = coordinatorHost(g), item = browsed.get(String(id));
  if (!item) throw new Error('Browse to it again, then play it.');
  if (/^x-sonosapi-(stream|radio|hls):|^x-rincon-mp3radio:|^aac:|^hls-radio:/.test(item.uri)) {
    await soap(host, 'AVTransport', 'SetAVTransportURI', {InstanceID: 0, CurrentURI: item.uri, CurrentURIMetaData: item.meta});
    await soap(host, 'AVTransport', 'Play', {InstanceID: 0, Speed: 1});
    return true;
  }
  if (mode === 'now') await soap(host, 'AVTransport', 'RemoveAllTracksFromQueue', {InstanceID: 0});
  const added = await soap(host, 'AVTransport', 'AddURIToQueue', {InstanceID: 0, EnqueuedURI: item.uri, EnqueuedURIMetaData: item.meta,
    DesiredFirstTrackNumberEnqueued: 0, EnqueueAsNext: mode === 'next' ? 1 : 0});
  if (mode === 'now') await playQueue(g, Number(tag(added, 'FirstTrackNumberEnqueued')) || 1);
  return true;
});

// ------------------------------------------------------------------ search ----

// TuneIn's music-service endpoint answers anonymously: the credentials header names only the
// speaker, by the serial the Sonos app sends. A station found here plays through the speaker,
// as one from Browse does, so nothing signs in.
const TUNEIN = {sid: 254, endpoint: 'https://legato.radiotime.com/Radio.asmx'};
const SMAPI_NS = 'http://www.sonos.com/Services/1.1';
let speakerSerial = '';
async function serial() {
  if (!speakerSerial) {
    if (!anchor) throw new Error('Still finding your Sonos system.');
    speakerSerial = tag(await soap(anchor.host, 'SystemProperties', 'GetString', {VariableName: 'R_TrialZPSerial'}), 'StringValue');
  }
  return speakerSerial;
}
async function tunein(method, args) {
  const body = Object.entries(args).map(([k, v]) => `<${k}>${xmlText(v)}</${k}>`).join('');
  const r = await fetch(TUNEIN.endpoint, {method: 'POST', timeout: 10,
    headers: {'Content-Type': 'text/xml; charset="utf-8"', SOAPACTION: `"${SMAPI_NS}#${method}"`},
    body: `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Header><credentials xmlns="${SMAPI_NS}"><deviceId>${xmlText(await serial())}</deviceId><deviceProvider>Sonos</deviceProvider></credentials></s:Header><s:Body><${method} xmlns="${SMAPI_NS}">${body}</${method}></s:Body></s:Envelope>`});
  const text = await r.text();
  if (!r.ok || /<(?:\w+:)?Fault>/.test(text)) throw new Error('TuneIn didn’t answer the search. Try again in a moment.');
  return text;
}
// What the speaker plays for a TuneIn station: its stream URI and the DIDL that names TuneIn.
function stationTrack(id, title) {
  const desc = `SA_RINCON${TUNEIN.sid * 256 + 7}_`;
  return {uri: `x-sonosapi-stream:${id}?sid=${TUNEIN.sid}&flags=8224&sn=0`, title,
    meta: `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/"><item id="F00092020${xmlText(id)}" parentID="L" restricted="true"><dc:title>${xmlText(title)}</dc:title><upnp:class>object.item.audioItem.audioBroadcast</upnp:class><desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">${desc}</desc></item></DIDL-Lite>`};
}
// The services Search offers. TuneIn needs no sign-in; the others come with Dashledge's
// music-service sign-in.
// Spotify, searched through Dashledge's music-service sign-in (`dashledge.musicService`): the
// user signs in once per household, Dashledge keeps the token, and a result plays through
// the speakers' own Spotify account, named by the `sn` Sonos gives it.
const SPOTIFY = {sid: 12, name: 'Spotify'};
const SPOTIFY_DESC = `SA_RINCON${SPOTIFY.sid * 256 + 7}_X_#Svc${SPOTIFY.sid * 256 + 7}-0-Token`;
let account = null;   // {household, device, sn}
// The household and speaker a sign-in is for, and the speakers' Spotify account number,
// read from anything they've played from Spotify.
async function spotifyAccount() {
  if (account?.sn) return account;
  if (!anchor) throw new Error('Still finding your Sonos system.');
  const household = tag(await soap(anchor.host, 'DeviceProperties', 'GetHouseholdID'), 'CurrentHouseholdID');
  let sn = '';
  for (const id of ['FV:2', 'Q:0', 'SQ:']) {
    const xml = await soap(anchor.host, 'ContentDirectory', 'Browse', {ObjectID: id, BrowseFlag: 'BrowseDirectChildren', Filter: '*', StartingIndex: 0, RequestedCount: 100, SortCriteria: ''}).catch(() => '');
    const m = new RegExp(`sid=${SPOTIFY.sid}(?:&|&amp;|&amp;amp;)flags=\\d+(?:&|&amp;|&amp;amp;)sn=(\\d+)`).exec(xml);
    if (m) { sn = m[1]; break; }
  }
  account = {household, device: await serial(), sn};
  return account;
}
on('account', async () => { const a = await spotifyAccount(); return {household: a.household, device: a.device}; });
// What the speaker plays for a Spotify result, built as the Sonos app builds it.
function spotifyTrack(item, sn) {
  const id = encodeURIComponent(item.id), didl = (itemId, cls) => `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/"><item id="${itemId}" parentID="" restricted="true"><dc:title>${xmlText(item.title)}</dc:title><upnp:class>${cls}</upnp:class><desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">${SPOTIFY_DESC}</desc></item></DIDL-Lite>`;
  if (item.type === 'track') return {uri: `x-sonos-spotify:${id}?sid=${SPOTIFY.sid}&flags=8224&sn=${sn}`, meta: didl(`00032020${id}`, 'object.item.audioItem.musicTrack'), title: item.title};
  const [prefix, cls] = item.type === 'album' ? ['1004206c', 'object.container.album.musicAlbum'] : ['1006206c', 'object.container.playlistContainer'];
  return {uri: `x-rincon-cpcontainer:${prefix}${id}?sid=${SPOTIFY.sid}&flags=8300&sn=${sn}`, meta: didl(`${prefix}${id}`, cls), title: item.title};
}
// Results from an SMAPI reply: tracks, albums, playlists and artists.
function smapiItems(xml) {
  const out = [];
  for (const m of xml.matchAll(/<(?:\w+:)?(mediaMetadata|mediaCollection)>([\s\S]*?)<\/(?:\w+:)?\1>/g)) {
    const b = m[2], kind = tag(b, 'itemType');
    const type = m[1] === 'mediaMetadata' ? 'track' : kind === 'album' ? 'album' : kind === 'playlist' ? 'playlist' : kind === 'artist' ? 'artist' : kind === 'container' || kind === 'collection' ? 'folder' : kind;
    out.push({id: tag(b, 'id'), title: tag(b, 'title'), type,
      artist: tag(b, 'artist') || tag(b, 'creator'), album: tag(b, 'album'), art: tag(b, 'albumArtURI'),
      duration: Number(tag(b, 'duration')) * 1000 || 0, canPlay: m[1] === 'mediaMetadata' || tag(b, 'canPlay') === 'true',
      canOpen: m[1] === 'mediaCollection' && tag(b, 'canEnumerate') !== 'false'});
  }
  return out;
}
let spotifyCategories = null;
async function spotifyCall(method, args) {
  const a = await spotifyAccount();
  return (await dashledge.musicService(SPOTIFY.sid, method, args, {household: a.household})).xml;
}
// Spotify's search groups (Tracks, Albums, Artists, Playlists), searched at once.
async function spotifySearch(term, count) {
  if (!spotifyCategories) {
    const listed = smapiItems(await spotifyCall('getMetadata', {id: 'search', index: 0, count: 20})).filter(c => c.id);
    spotifyCategories = listed.length ? listed : [{id: 'tracks', title: 'Tracks'}];
  }
  const a = await spotifyAccount();
  const groups = await Promise.all(spotifyCategories.slice(0, 4).map(async c => {
    const xml = await spotifyCall('search', {id: c.id, term, index: 0, count});
    return {title: c.title, total: Number(tag(xml, 'total')) || 0, items: smapiItems(xml).map(item => spotifyEntry(item, a.sn))};
  }));
  return groups;
}
function spotifyEntry(item, sn) {
  const key = `spotify:${item.type}:${item.id}`;
  const playable = sn && item.canPlay && ['track', 'album', 'playlist'].includes(item.type);
  if (playable) remember(key, spotifyTrack(item, sn));
  return {id: key, ref: item.id, title: item.title, detail: [item.artist, item.type === 'track' ? item.album : ''].filter(Boolean).join(' · '),
    art: item.art, duration: item.duration, kind: item.type, playable: !!playable, container: item.canOpen && !playable || item.type === 'artist'};
}
// A Spotify artist or folder from the results, opened one level.
on('open', async ({service = 'spotify', id = '', start = 0, count = 50} = {}) => {
  if (service !== 'spotify') throw new Error('That service has nothing to open here.');
  const a = await spotifyAccount();
  const xml = await spotifyCall('getMetadata', {id: String(id).slice(0, 512), index: Math.max(0, Number(start) || 0), count: Math.max(1, Math.min(100, Number(count) || 50))});
  return {service, id, total: Number(tag(xml, 'total')) || 0, items: smapiItems(xml).map(item => spotifyEntry(item, a.sn))};
});
on('services', async () => [{id: 'tunein', name: 'TuneIn', linked: true}, {id: 'spotify', sid: SPOTIFY.sid, name: SPOTIFY.name, signIn: true}]);
on('search', async ({service = 'tunein', term = '', start = 0, count = 30} = {}) => {
  term = String(term ?? '').trim().slice(0, 100);
  start = Math.max(0, Number(start) || 0);
  count = Math.max(1, Math.min(50, Number(count) || 30));
  if (service === 'spotify') {
    if (!term) return {service, term, groups: []};
    return {service, term, groups: await spotifySearch(term, Math.min(count, 20))};
  }
  if (service !== 'tunein') throw new Error('That service can’t be searched here yet.');
  if (!term) return {service, term, total: 0, start, items: []};
  const xml = await tunein('search', {id: 'search:station', term, index: start, count});
  const items = [];
  for (const m of xml.matchAll(/<(?:\w+:)?mediaMetadata>([\s\S]*?)<\/(?:\w+:)?mediaMetadata>/g)) {
    const b = m[1], id = tag(b, 'id'), title = tag(b, 'title');
    if (!/^s\d+$/.test(id) || tag(b, 'itemType') !== 'stream') continue;   // stations only
    const key = `tunein:${id}`;
    remember(key, stationTrack(id, title));
    items.push({id: key, title, detail: tag(b, 'subtitle') || tag(b, 'genre'), art: tag(b, 'logo'), cls: 'object.item.audioItem.audioBroadcast', playable: true});
  }
  return {service, term, total: Number(tag(xml, 'total')) || items.length, start, items};
});

// ------------------------------------------------------------------- sound ----

const EQ = {night: 'NightMode', speech: 'DialogLevel', sub: 'SubEnable', subGain: 'SubGain', surround: 'SurroundEnable', surroundLevel: 'SurroundLevel'};
async function readSound(room) {
  const host = roomHost(room);
  const g = [...state.groups.values()].find(x => x.playerIds.includes(room));
  const get = (action, args = {}) => soap(host, 'RenderingControl', action, {InstanceID: 0, ...args}).catch(() => null);
  const [bass, treble, loudness, ...eq] = await Promise.all([get('GetBass'), get('GetTreble'), get('GetLoudness', {Channel: 'Master'}),
    ...Object.values(EQ).map(t => get('GetEQ', {EQType: t}))]);
  const sleep = g ? await soap(coordinatorHost(g), 'AVTransport', 'GetRemainingSleepTimerDuration', {InstanceID: 0}).catch(() => null) : null;
  const out = {room, bass: Number(tag(bass, 'CurrentBass')) || 0, treble: Number(tag(treble, 'CurrentTreble')) || 0, loudness: tag(loudness, 'CurrentLoudness') === '1'};
  // A speaker without a setting answers 402; it's left out, so the view shows only real ones.
  Object.keys(EQ).forEach((key, i) => {
    if (eq[i] === null) return;
    const v = Number(tag(eq[i], 'CurrentValue'));
    out[key] = key === 'subGain' || key === 'surroundLevel' ? v : v === 1;
  });
  const left = tag(sleep, 'RemainingSleepTimerDuration');
  out.sleep = left ? Math.ceil(clockMs(left) / 60_000) : null;
  return out;
}
on('sound', async ({room}) => readSound(room));
on('setSound', async ({room, ...values}) => setSoundValues(room, values));
// Minutes from now, or null to turn it off. The speaker keeps the timer itself.
on('sleep', async ({group, minutes}) => {
  const m = minutes == null ? 0 : Math.max(1, Math.min(24 * 60, Math.round(Number(minutes))));
  const hms = m ? `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00` : '';
  await soap(coordinatorHost(need(group)), 'AVTransport', 'ConfigureSleepTimer', {InstanceID: 0, NewSleepTimerDuration: hms});
  return {sleep: m || null};
});

// ------------------------------------------------------------------ alarms ----

async function alarmList() {
  if (!anchor) throw new Error('Still finding your Sonos system.');
  const xml = await soap(anchor.host, 'AlarmClock', 'ListAlarms');
  return [...tag(xml, 'CurrentAlarmList').matchAll(/<Alarm\s([^>]*)\/?>/g)].map(m => {
    const a = name => attr(' ' + m[1], name);
    const [program] = didl(a('ProgramMetaData'));
    return {id: a('ID'), time: a('StartTime').slice(0, 5), duration: a('Duration'), recurrence: a('Recurrence'), enabled: a('Enabled') === '1',
      room: a('RoomUUID'), volume: Number(a('Volume')) || 0, playMode: a('PlayMode'), linked: a('IncludeLinkedZones') === '1',
      program: program?.title || (/^x-rincon-buzzer:/.test(a('ProgramURI')) ? 'Sonos Chime' : ''), raw: m[1]};
  });
}
on('alarms', async () => (await alarmList()).map(({raw, ...a}) => a));
on('setAlarm', async ({id, enabled}) => {
  const alarm = (await alarmList()).find(a => a.id === String(id));
  if (!alarm) throw new Error('That alarm is gone.');
  const a = name => attr(' ' + alarm.raw, name);
  await soap(anchor.host, 'AlarmClock', 'UpdateAlarm', {ID: alarm.id, StartLocalTime: a('StartTime'), Duration: a('Duration'), Recurrence: a('Recurrence'),
    Enabled: enabled ? 1 : 0, RoomUUID: a('RoomUUID'), ProgramURI: a('ProgramURI'), ProgramMetaData: a('ProgramMetaData'), PlayMode: a('PlayMode'),
    Volume: a('Volume'), IncludeLinkedZones: a('IncludeLinkedZones')});
  return true;
});

// ------------------------------------------------------- profiles, presets ----

const listOf = key => dashledge.storage.get(key) || [];
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const PROFILE_KEYS = ['volume', 'bass', 'treble', 'loudness', 'night', 'speech', 'sub', 'subGain', 'surround', 'surroundLevel'];

on('profiles', async () => ({profiles: listOf('profiles'), presets: listOf('presets')}));
// A room's sound, saved under a name: volume and every setting it has.
on('saveProfile', async ({room, name}) => {
  const sound = await readSound(room), volume = (await readRoomVolume(room))?.volume;
  const settings = Object.fromEntries(PROFILE_KEYS.map(k => [k, k === 'volume' ? volume : sound[k]]).filter(([, v]) => v !== undefined && v !== null));
  const profiles = [...listOf('profiles').filter(p => p.name !== name), {id: newId(), name: String(name || 'Profile').slice(0, 40), settings}].slice(-24);
  dashledge.storage.set('profiles', profiles);
  return {profiles, presets: listOf('presets')};
});
on('applyProfile', async ({room, id}) => {
  const p = listOf('profiles').find(x => x.id === id);
  if (!p) throw new Error('That profile is gone.');
  const sound = await readSound(room);
  // Settings this speaker doesn't have are skipped.
  const values = Object.fromEntries(Object.entries(p.settings).filter(([k]) => k === 'volume' || k in sound));
  return setSoundValues(room, values);
});
on('deleteProfile', async ({id}) => {
  dashledge.storage.set('profiles', listOf('profiles').filter(p => p.id !== id));
  return {profiles: listOf('profiles'), presets: listOf('presets')};
});
// A preset: these rooms together, each at its volume, playing a favorite.
on('savePreset', async ({group, name, favorite}) => {
  const g = need(group);
  await Promise.all(g.playerIds.map(readRoomVolume));
  const preset = {id: newId(), name: String(name || 'Preset').slice(0, 40), coordinator: g.coordinatorId, rooms: [...g.playerIds],
    volumes: Object.fromEntries(g.playerIds.map(id => [id, state.roomVolumes.get(id)?.volume ?? null])), favorite: favorite ? String(favorite) : null};
  const presets = [...listOf('presets').filter(p => p.name !== preset.name), preset].slice(-24);
  dashledge.storage.set('presets', presets);
  return {profiles: listOf('profiles'), presets};
});
on('applyPreset', async ({id}) => {
  const p = listOf('presets').find(x => x.id === id);
  if (!p) throw new Error('That preset is gone.');
  const home = groupOf(p.coordinator) || [...state.groups.values()].find(g => g.playerIds.includes(p.coordinator));
  if (!home) throw new Error('That preset’s room isn’t on the system any more.');
  const rooms = p.rooms.filter(id => state.players.has(id));
  await groupCommand(home.id, 'groups:1', 'setGroupMembers', {playerIds: rooms});
  for (const [room, v] of Object.entries(p.volumes)) if (v !== null && hostOf(room)) await soap(hostOf(room), 'RenderingControl', 'SetVolume', {InstanceID: 0, Channel: 'Master', DesiredVolume: v}).catch(() => {});
  if (p.favorite) {
    const [, groups] = await anchor.socket.send({namespace: 'groups:1', command: 'getGroups'});
    setGroups(groups);
    const now = [...state.groups.values()].find(g => g.playerIds.includes(p.coordinator));
    if (now) await groupCommand(now.id, 'favorites:1', 'loadFavorite', {favoriteId: p.favorite, action: 'REPLACE', playOnCompletion: true});
  }
  return true;
});
on('deletePreset', async ({id}) => {
  dashledge.storage.set('presets', listOf('presets').filter(p => p.id !== id));
  return {profiles: listOf('profiles'), presets: listOf('presets')};
});
async function setSoundValues(room, values) {
  const host = roomHost(room);
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
  for (const [key, value] of Object.entries(values)) {
    if (key === 'bass') await soap(host, 'RenderingControl', 'SetBass', {InstanceID: 0, DesiredBass: clamp(value, -10, 10)});
    else if (key === 'treble') await soap(host, 'RenderingControl', 'SetTreble', {InstanceID: 0, DesiredTreble: clamp(value, -10, 10)});
    else if (key === 'loudness') await soap(host, 'RenderingControl', 'SetLoudness', {InstanceID: 0, Channel: 'Master', DesiredLoudness: value ? 1 : 0});
    else if (key === 'volume') await soap(host, 'RenderingControl', 'SetVolume', {InstanceID: 0, Channel: 'Master', DesiredVolume: clamp(value, 0, 100)});
    else if (EQ[key]) await soap(host, 'RenderingControl', 'SetEQ', {InstanceID: 0, EQType: EQ[key], DesiredValue: key === 'subGain' || key === 'surroundLevel' ? clamp(value, -15, 15) : value ? 1 : 0});
  }
  return readSound(room);
}

// ----------------------------------------------------------------- battery ----

// Portables report their charge; read it every 15 minutes.
async function readBatteries() {
  for (const p of state.players.values()) {
    if (!/move|roam/i.test(p.model) || !p.host) continue;
    try {
      const r = await fetch(`http://${p.host}:${PORT}/status/batterystatus`, {timeout: 5});
      const xml = await r.text();
      const level = Number(/<Data name="Level">(\d+)<\/Data>/.exec(xml)?.[1]);
      if (Number.isFinite(level)) state.battery.set(p.id, {level, charging: /<Data name="PowerSource">(SONOS_CHARGING_RING|USB_POWER)<\/Data>/.test(xml)});
    } catch { /* asleep or away */ }
  }
  changed();
}
setInterval(readBatteries, 15 * 60_000);
setTimeout(readBatteries, 5000);

// ------------------------------------------------------------------ lyrics ----

// Synced lyrics from LRCLIB (lrclib.net, free and open), cached per track.
const lyricsCache = new Map();
on('lyrics', async ({artist, title, album, duration}) => {
  const key = [artist, title, album].join('|');
  if (lyricsCache.has(key)) return lyricsCache.get(key);
  // No URLSearchParams in a connector: build the query by hand.
  const q = [['artist_name', artist], ['track_name', title], ['album_name', album], ['duration', duration ? Math.round(Number(duration) / 1000) : '']]
    .filter(([, v]) => v !== undefined && v !== null && v !== '').map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
  let out = null;
  try {
    const r = await fetch(`https://lrclib.net/api/get?${q}`, {headers: {'User-Agent': 'Dashledge Sonos plugin (https://github.com/dgruhin-hrizn/dashledge-official-plugins)'}});
    if (r.ok) {
      const j = await r.json();
      out = {synced: !!j.syncedLyrics, lines: j.syncedLyrics
        ? String(j.syncedLyrics).split('\n').map(l => /^\[(\d+):(\d+(?:\.\d+)?)\]\s?(.*)$/.exec(l)).filter(Boolean).map(m => ({at: Math.round((Number(m[1]) * 60 + Number(m[2])) * 1000), text: m[3]}))
        : String(j.plainLyrics || '').split('\n').map(text => ({at: null, text}))};
    }
  } catch { /* no lyrics */ }
  lyricsCache.set(key, out);
  if (lyricsCache.size > 50) lyricsCache.delete(lyricsCache.keys().next().value);
  return out;
});

// The view's choice of system when there's more than one on the network.
on('household', async ({id}) => {
  dashledge.storage.set('household', String(id || ''));
  adopt(devices);
  return true;
});

// The commands Dashledge sees: one per row, each `action` naming a handler above. An action
// that isn't listed is refused, so each command does only what it says.
const ROUTES = {
  transport: {play: 'play', pause: 'pause', next: 'next', previous: 'previous', seek: 'seek', modes: 'modes'},
  volume: {group: 'volume', room: 'roomVolume', mute: 'mute'},
  play: {favorite: 'favorite', playlist: 'playlist', source: 'source', browse: 'browsePlay', search: 'browsePlay'},
  queueEdit: {jump: 'queueJump', remove: 'queueRemove', clear: 'queueClear'},
  read: {queue: 'queue', browse: 'browse', search: 'search', services: 'services', account: 'account', open: 'open', sound: 'sound', alarms: 'alarms', saved: 'profiles', lyrics: 'lyrics'},
  apply: {profile: 'applyProfile', preset: 'applyPreset'},
  save: {saveProfile: 'saveProfile', deleteProfile: 'deleteProfile', savePreset: 'savePreset', deletePreset: 'deletePreset', household: 'household'},
};
const OWN = ['refresh', 'watch', 'group', 'setSound', 'sleep', 'setAlarm'];
// Handlers that start another track: the group shows it loading until the new one arrives.
const CHANGES_TRACK = new Set(['next', 'previous', 'favorite', 'playlist', 'source', 'queueJump', 'browsePlay']);
for (const [command, actions] of Object.entries(ROUTES)) {
  dashledge.onCommand(command, async (args = {}) => {
    const name = Object.hasOwn(actions, args?.action) ? actions[args.action] : null;
    if (!name) throw new Error(`“${command}” has no action “${String(args?.action ?? '')}”.`);
    const result = await handlers.get(name)(args);
    if (CHANGES_TRACK.has(name) && !(name === 'browsePlay' && args.mode && args.mode !== 'now')) changing(groupOf(args.group));
    return result;
  });
}
for (const name of OWN) dashledge.onCommand(name, args => handlers.get(name)(args ?? {}));

// For tests: the parsers, without a network.
globalThis.__sonos = {didl, tag, decode, clockMs, state, ROUTES, OWN, stationTrack, spotifyTrack, smapiItems};
