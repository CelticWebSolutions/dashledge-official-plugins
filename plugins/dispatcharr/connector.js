// Dispatcharr: the channels on the placement's Dispatcharr, what's on them (the guide),
// what's streaming right now, and the state of its playlists, guide sources and recordings.
//
// One connector runs per connection and serves every placement that uses it. Its snapshot,
// emitted every few seconds, is small: what's streaming and the server's state, plus a
// revision for the channel list and one for the guide. A view fetches those two with the
// `catalog` and `guide` commands when their revision changes, and a programme's description
// with `details`; each reply stays under Dashledge's 1 MiB limit, so even a large lineup
// costs nothing per tick. It reads:
// - api/channels/channels/, groups/, profiles/, api/core/outputprofiles/ and
//   api/epg/epgdata/ + api/epg/sources/: channels and how their guide data is keyed,
//   every 10 minutes;
// - api/channels/streams/by-ids/ (each channel's first stream) and api/channels/logos/:
//   which logo the playlist (M3U) and the guide (EPG) give each channel, every 10 minutes.
//   A logo shows only when Dashledge can load it: one Dispatcharr caches (its logos), or a
//   Schedules Direct station logo; the view falls back to the channel's own logo otherwise;
// - api/epg/grid/: programmes from half an hour ago to six hours ahead, every 5 minutes;
// - proxy/stats/: channels streaming now and who's watching them, VOD and catch-up sessions,
//   every 3 seconds. Each channel's current bitrate comes from how far its byte count moved
//   between updates, and its last 5 minutes are kept for the Stats layout's graphs;
// - api/m3u/accounts/ and api/channels/recordings/: playlist and recording state, every minute.
// M3U accounts carry the provider's username and password, and stream entries carry the
// provider's URL (often with the account's credentials in it); neither ever leaves this file. Video and logos go straight from
// Dashledge to the view through the manifest's `streams` and `images`, not through here.
//
// Views say they're on screen with the `watch` command. With nobody watching for a while
// the connector stops polling until one asks again. Admin routes answer 403 to a key that
// isn't an Admin user's; the snapshot says so, and the view hides the admin controls.
// Dashledge adds the API key to every request on the connection; this file never sees it.

const TICK = 3 * 1000;
const STATS_EVERY = 3 * 1000;
const STATE_EVERY = 60 * 1000;
const GUIDE_EVERY = 5 * 60 * 1000;
const CHANNELS_EVERY = 10 * 60 * 1000;
const FORGET_AFTER = 4 * 60 * 1000;
const GUIDE_BACK = 30 * 60 * 1000;
const GUIDE_AHEAD = 6 * 60 * 60 * 1000;
const MAX_CHANNELS = 3000;
const MAX_PROGRAMMES = 40000;
const MAX_PROFILES = 40;
// The most a command reply may hold: Dashledge refuses replies over 1 MiB.
const BUDGET = 900 * 1024;
const PAGE = 1000;
const MAX_PAGES = 10;
// Schedules Direct's station logos, which the manifest lets the view load.
const SD_LOGOS = 'https://logos.json.schedulesdirect.org/';
const SD_PATH = /^stationLogos\/[A-Za-z0-9_.-]{1,120}\.(png|jpe?g|webp)$/i;
// A logo Dispatcharr caches, wherever its address points.
const CACHED = /\/api\/channels\/logos\/([0-9]{1,12})\/cache\/?(\?|$)/;
const TEXT = 160;
const DESCRIPTION = 280;

const connection = dashledge.connection;
const base = connection ? connection.address : '';

// ---- Shaping Dispatcharr's replies -------------------------------------------------------

const str = (v, max = TEXT) => (typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' ? String(v) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const int = v => { const n = num(v); return n !== null && Number.isInteger(n) && n >= 0 ? n : null; };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLIENT = /^[A-Za-z0-9_.:-]{1,128}$/;
const time = v => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : null; };
// A list reply: a plain array, or a paginated {results: […]}.
const list = body => (Array.isArray(body) ? body : body && Array.isArray(body.results) ? body.results : null);
// The value a user override sets on an auto-created channel, else the channel's own.
const effective = (c, field) => (c['effective_' + field] !== undefined && c['effective_' + field] !== null && c['effective_' + field] !== '' ? c['effective_' + field] : c[field]);

class DispatcharrError extends Error {
  constructor(kind, message, status = 0) { super(message); this.kind = kind; this.status = status; }
}

function channels(body) {
  const rows = list(body);
  if (!rows) throw new DispatcharrError('format', 'Dispatcharr sent channels in a shape this widget doesn’t know');
  const out = [];
  for (const c of rows) {
    if (!c || typeof c !== 'object' || !UUID.test(String(c.uuid || '')) || int(c.id) === null) continue;
    out.push({
      id: int(c.id),
      uuid: String(c.uuid).toLowerCase(),
      number: num(effective(c, 'channel_number')),
      name: str(effective(c, 'name')) || 'Channel ' + c.id,
      group: int(effective(c, 'channel_group_id')),
      logo: int(effective(c, 'logo_id')),
      epg: int(effective(c, 'epg_data_id')),
      tvg: str(effective(c, 'tvg_id'), 200),
      stream: Array.isArray(c.streams) && c.streams.length ? int(typeof c.streams[0] === 'object' ? c.streams[0]?.id : c.streams[0]) : null,
      radio: effective(c, 'is_radio') === true || effective(c, 'is_radio') === 'true',
    });
    if (out.length >= MAX_CHANNELS) break;
  }
  out.sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity) || a.name.localeCompare(b.name));
  return out;
}

const named = body => (list(body) || []).filter(x => x && int(x.id) !== null).map(x => ({id: int(x.id), name: str(x.name) || '#' + x.id}));

// A channel profile's channels: a list of ids, or of {id, enabled} memberships.
function profiles(body) {
  return (list(body) || []).filter(p => p && int(p.id) !== null).slice(0, MAX_PROFILES).map(p => {
    const members = Array.isArray(p.channels) ? p.channels : [];
    const ids = members.map(m => (m && typeof m === 'object' ? (m.enabled === false ? null : int(m.id ?? m.channel_id)) : int(m))).filter(id => id !== null);
    return {id: int(p.id), name: str(p.name) || 'Profile ' + p.id, channels: ids};
  });
}

const outputs = body => (list(body) || []).filter(o => o && int(o.id) !== null && o.is_active !== false).map(o => ({id: int(o.id), name: str(o.name) || 'Profile ' + o.id}));

// How the guide keys each channel's programmes, as Dispatcharr's own guide does: a channel
// with real EPG data uses that data's tvg_id; one with dummy EPG, or none, its own UUID.
// Without the EPG data list (`epgData` null: it failed), a channel with EPG falls back to
// its own tvg_id, which is usually the same.
function guideKeys(list_, epgData, sources) {
  const dummy = new Set(sources.filter(s => s.type === 'dummy').map(s => s.id));
  const keys = new Map();
  for (const c of list_) {
    const record = c.epg !== null && epgData ? epgData.get(c.epg) : null;
    const key = record ? (!dummy.has(record.source) && record.tvg ? record.tvg : c.uuid) : !epgData && c.epg !== null && c.tvg ? c.tvg : c.uuid;
    if (!keys.has(key)) keys.set(key, []);
    keys.get(key).push(c.id);
  }
  return keys;
}

function epgData(body) {
  const out = new Map();
  for (const d of list(body) || []) {
    if (!d || int(d.id) === null) continue;
    out.set(int(d.id), {tvg: str(d.tvg_id, 200), source: int(d.epg_source), icon: typeof d.icon_url === 'string' ? d.icon_url.slice(0, 500) : ''});
  }
  return out;
}

// Where a logo URL can be loaded from: {id} for one Dispatcharr caches, {art} for a Schedules
// Direct station logo, or null.
function logoFor(url, cachedByUrl) {
  if (typeof url !== 'string' || !url) return null;
  const cached = url.match(CACHED);
  if (cached) return {id: Number(cached[1])};
  if (cachedByUrl.has(url)) return {id: cachedByUrl.get(url)};
  if (url.startsWith(SD_LOGOS) && SD_PATH.test(url.slice(SD_LOGOS.length).split('?')[0])) return {art: url.slice(SD_LOGOS.length).split('?')[0]};
  return null;
}

// Every page of a paginated list, up to MAX_PAGES.
async function pages(path) {
  const out = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const body = await get(path + (path.includes('?') ? '&' : '?') + 'page_size=' + PAGE + '&page=' + page);
    const rows = list(body);
    if (!rows) throw new DispatcharrError('format', 'Dispatcharr sent a list in a shape this widget doesn’t know');
    out.push(...rows);
    if (Array.isArray(body) || !body.next) break;
  }
  return out;
}

// The logo each channel's first stream (its playlist entry) carries.
async function streamLogos(channels_) {
  const ids = [...new Set(channels_.map(c => c.stream).filter(id => id !== null))];
  const out = new Map();
  for (let i = 0; i < ids.length; i += 500) {
    let response;
    try {
      response = await fetch(base + 'api/channels/streams/by-ids/', {method: 'POST',
        headers: {accept: 'application/json', 'content-type': 'application/json'}, body: JSON.stringify({ids: ids.slice(i, i + 500)})});
    } catch (error) {
      throw new DispatcharrError('unreachable', String(error && error.message || error).slice(0, 200));
    }
    if (!response.ok) throw new DispatcharrError('http', 'Dispatcharr answered HTTP ' + response.status, response.status);
    for (const st of list(await response.json()) || []) if (st && int(st.id) !== null && typeof st.logo_url === 'string') out.set(int(st.id), st.logo_url.slice(0, 500));
  }
  return out;
}

const STATUS = new Set(['idle', 'fetching', 'parsing', 'error', 'success', 'pending_setup', 'disabled']);
function sources(body) {
  return (list(body) || []).filter(s => s && int(s.id) !== null).map(s => ({
    id: int(s.id), name: str(s.name) || 'Guide ' + s.id, type: str(s.source_type, 32),
    active: s.is_active !== false, status: STATUS.has(s.status) ? s.status : 'idle',
    message: str(s.last_message, 200), updated: time(s.updated_at),
  }));
}

// Playlists, without the provider's address, username or password. Each account's
// profiles are its connections to the provider (their search and replace patterns, which
// can hold the account's credentials, are dropped): `capacity` is how many streams they
// allow together, null when any of them is unlimited.
function accounts(body) {
  return (list(body) || []).filter(a => a && int(a.id) !== null).map(a => {
    const profiles = (Array.isArray(a.profiles) ? a.profiles : []).filter(p => p && int(p.id) !== null && p.is_active !== false)
      .map(p => ({id: int(p.id), name: str(p.name, 60), max: int(p.max_streams) ?? 0}));
    const capacity = !profiles.length ? (int(a.max_streams) || null) : profiles.some(p => !p.max) ? null : profiles.reduce((n, p) => n + p.max, 0);
    return {
      id: int(a.id), name: str(a.name) || 'Playlist ' + a.id, type: str(a.account_type, 16),
      active: a.is_active !== false, status: STATUS.has(a.status) ? a.status : 'idle',
      message: str(a.last_message, 200), updated: time(a.updated_at),
      streams: int(a.max_streams), expires: time(a.earliest_expiration) ?? time(a.exp_date),
      profiles, capacity,
    };
  });
}

function recordings(body, now) {
  const out = [];
  for (const r of list(body) || []) {
    if (!r || int(r.id) === null) continue;
    const start = time(r.start_time), end = time(r.end_time);
    if (start === null || end === null || end < now - 60 * 60 * 1000) continue;
    const props = r.custom_properties && typeof r.custom_properties === 'object' ? r.custom_properties : {};
    const program = props.program && typeof props.program === 'object' ? props.program : {};
    out.push({id: int(r.id), channel: int(r.channel), start, end, title: str(program.title) || str(props.title),
      status: str(props.status, 32)});
  }
  out.sort((a, b) => a.start - b.start);
  return out.slice(0, 50);
}

// One programme: [start, end, title, subtitle, flags, id]. Flags: n new, l live, p premiere,
// f finale. `id` is Dispatcharr's programme id for posters and recordings, or '' for a
// placeholder programme (dummy EPG). Descriptions go to `details`, keyed channel:start.
function programmes(body, keys, from, to, details) {
  const rows = body && Array.isArray(body.data) ? body.data : list(body);
  if (!rows) throw new DispatcharrError('format', 'Dispatcharr sent a guide in a shape this widget doesn’t know');
  const out = {};
  let count = 0;
  for (const p of rows) {
    if (!p || typeof p !== 'object') continue;
    const start = time(p.start_time), end = time(p.end_time);
    if (start === null || end === null || end <= from || start >= to || end <= start) continue;
    const ids = keys.get(String(p.tvg_id ?? ''));
    if (!ids) continue;
    const flags = (p.is_new ? 'n' : '') + (p.is_live ? 'l' : '') + (p.is_premiere ? 'p' : '') + (p.is_finale ? 'f' : '');
    const id = /^[0-9]{1,12}$/.test(String(p.id)) ? String(p.id) : '';
    let title = str(p.title);
    const season = int(p.season), episode = int(p.episode);
    const sub = str(p.sub_title) + (season !== null && episode !== null ? (p.sub_title ? ' · ' : '') + 'S' + season + ' E' + episode : '');
    const row = [start, end, title || 'No information', sub, flags, id];
    const description = str(p.description, DESCRIPTION);
    for (const channel of ids) {
      (out[channel] || (out[channel] = [])).push(row);
      if (description) details.set(channel + ':' + start, description);
    }
    if (++count >= MAX_PROGRAMMES) break;
  }
  for (const rows_ of Object.values(out)) rows_.sort((a, b) => a[0] - b[0]);
  return out;
}

// What's streaming. proxy/stats/ lists each live channel with its clients (up to 10 shown,
// client_count is the real total).
function stats(body) {
  const live = body && body.live && Array.isArray(body.live.channels) ? body.live.channels : null;
  if (!live) throw new DispatcharrError('format', 'Dispatcharr sent stream stats in a shape this widget doesn’t know');
  return live.filter(c => c && UUID.test(String(c.channel_id || ''))).slice(0, 100).map(c => ({
    profile: int(c.m3u_profile_id),
    bytes: num(c.total_bytes),
    fps: num(c.source_fps),
    channel: String(c.channel_id).toLowerCase(),
    name: str(c.channel_name),
    state: str(c.state, 32),
    stream: str(c.stream_name),
    streamId: int(c.stream_id),
    viewers: int(c.client_count) ?? 0,
    kbps: num(c.avg_bitrate_kbps),
    uptime: num(c.uptime),
    healthy: c.healthy !== false,
    video: str(c.video_codec, 24), audio: str(c.audio_codec, 24), resolution: str(c.resolution, 24),
    speed: num(c.ffmpeg_speed),
    clients: (Array.isArray(c.clients) ? c.clients : []).filter(x => x && CLIENT.test(String(x.client_id || ''))).slice(0, 10).map(x => ({
      id: String(x.client_id), ip: str(x.ip_address, 64), agent: str(x.user_agent, 80), user: int(x.user_id),
      format: str(x.output_format, 16), since: num(x.connected_at),
    })),
  }));
}

// Movies and episodes playing from a playlist's VOD, and catch-up sessions.
function vod(body) {
  const rows = body && body.vod && Array.isArray(body.vod.vod_connections) ? body.vod.vod_connections : [];
  return rows.filter(v => v && typeof v === 'object').slice(0, 50).map(v => {
    const meta = v.content_metadata && typeof v.content_metadata === 'object' ? v.content_metadata : {};
    const episode = v.content_type === 'episode';
    const season = int(meta.season_number), number = int(meta.episode_number);
    return {
      kind: episode ? 'episode' : 'movie',
      title: episode ? str(meta.series_name) || str(v.content_name) : str(v.content_name),
      detail: episode ? [season !== null && number !== null ? 'S' + season + ' E' + number : '', str(meta.episode_name)].filter(Boolean).join(' · ') : String(int(meta.year) ?? ''),
      profile: int(v.m3u_profile_id ?? v.m3u_profile?.m3u_profile_id),
      position: num(v.position_seconds), length: num(meta.duration_secs),
      ip: str(v.client_ip, 64), agent: str(v.user_agent, 80), since: num(v.connected_at),
    };
  });
}
function catchup(body) {
  const rows = body && body.catchup && Array.isArray(body.catchup.timeshift_sessions) ? body.catchup.timeshift_sessions : [];
  return rows.filter(t => t && typeof t === 'object').slice(0, 50).map(t => ({
    channel: UUID.test(String(t.channel_uuid || '')) ? String(t.channel_uuid).toLowerCase() : '',
    name: str(t.channel_name), start: typeof t.programme_start === 'string' ? time(t.programme_start) : num(t.programme_start) && num(t.programme_start) * 1000,
    paused: t.paused === true, kbps: num(t.avg_bitrate_kbps),
    profile: int(t.m3u_profile_id ?? t.m3u_profile?.m3u_profile_id),
    ip: str(t.ip_address, 64), agent: str(t.user_agent, 80), since: num(t.connected_at),
  }));
}

// Each live channel's current bitrate, and its recent history. Dispatcharr updates a
// channel's byte count every few seconds, not on every reading, and readings and updates
// drift against each other, so the rate is measured across the count's changes in the last
// WINDOW seconds; a count that hasn't moved for STALLED seconds reads 0.
const HISTORY = 60;        // changes kept: about five minutes
const WINDOW = 15;
const STALLED = 20;
const rates = new Map();   // channel uuid → {points: [[s, bytes]], kbps: []}
function measure(live, at) {
  const seen = new Set();
  for (const c of live) {
    seen.add(c.channel);
    const bytes = c.bytes ?? 0;
    delete c.bytes;
    let was = rates.get(c.channel);
    const last = was && was.points[was.points.length - 1];
    if (!was || bytes < last[1]) {
      was = {points: [[at, bytes]], kbps: []};
      rates.set(c.channel, was);
    } else if (bytes > last[1] && at > last[0]) {
      was.points.push([at, bytes]);
      was.points = was.points.filter(p => at - p[0] <= WINDOW * 2);
      const base = was.points.find(p => at - p[0] <= WINDOW && p !== was.points[was.points.length - 1]) || was.points[was.points.length - 2];
      if (base && at > base[0]) was.kbps.push(Math.round((bytes - base[1]) * 8 / 1000 / (at - base[0])));
    } else if (at - last[0] > STALLED && was.kbps[was.kbps.length - 1] !== 0) {
      was.kbps.push(0);
    }
    if (was.kbps.length > HISTORY) was.kbps.splice(0, was.kbps.length - HISTORY);
    c.rate = was.kbps.length ? was.kbps[was.kbps.length - 1] : null;
    c.history = was.kbps.slice();
  }
  for (const id of [...rates.keys()]) if (!seen.has(id)) rates.delete(id);
}

// ---- Fetching -------------------------------------------------------------------------------

async function get(path) {
  let response;
  try {
    response = await fetch(base + path, {headers: {accept: 'application/json'}});
  } catch (error) {
    throw new DispatcharrError('unreachable', String(error && error.message || error).slice(0, 200));
  }
  if (response.status === 401) throw new DispatcharrError('auth', 'Dispatcharr refused the API key', 401);
  if (response.status === 403) throw new DispatcharrError('forbidden', 'This API key’s user may not do that', 403);
  if (!response.ok) throw new DispatcharrError('http', 'Dispatcharr answered HTTP ' + response.status, response.status);
  try {
    return await response.json();
  } catch {
    throw new DispatcharrError('format', 'Dispatcharr didn’t answer with JSON. Is this its address?');
  }
}

async function send(method, path, body) {
  let response;
  try {
    response = await fetch(base + path, {method, headers: {accept: 'application/json', 'content-type': 'application/json'},
      body: body === undefined ? undefined : JSON.stringify(body)});
  } catch (error) {
    throw new DispatcharrError('unreachable', String(error && error.message || error).slice(0, 200));
  }
  if (response.status === 401) throw new DispatcharrError('auth', 'Dispatcharr refused the API key', 401);
  if (response.status === 403) throw new DispatcharrError('forbidden', 'This needs an Admin user’s API key', 403);
  if (!response.ok) {
    let message = '';
    try { const reply = await response.json(); message = str(reply && (reply.error || reply.detail || reply.message), 200); } catch {}
    throw new DispatcharrError('http', message || 'Dispatcharr answered HTTP ' + response.status, response.status);
  }
  return true;
}

// ---- State ------------------------------------------------------------------------------------

const state = {
  version: '', admin: null, channels: [], groups: [], profiles: [], outputs: [], keys: new Map(),
  guide: {}, details: new Map(), guideFrom: 0, guideTo: 0, live: [], vod: [], catchup: [], accounts: [], sources: [], recordings: [],
  error: null, errors: {}, at: 0, catalogRev: 0, guideRev: 0, catalog: null, guideReply: null,
};
const due = {channels: 0, guide: 0, stats: 0, state: 0};
let watchedAt = 0, ticking = false, timer = 0;
let remembered = dashledge.storage.get('panes');
if (!Array.isArray(remembered)) remembered = [];

const failure = error => ({kind: error.kind || 'error', message: String(error.message || error).slice(0, 200), status: error.status || 0});

function snapshot() {
  return {
    version: state.version, admin: state.admin, at: state.at, count: state.channels.length,
    catalogRev: state.catalogRev, guideRev: state.guideRev,
    live: state.live, vod: state.vod, catchup: state.catchup, totals: totals(),
    accounts: state.accounts.map(a => ({...a, inUse: inUse(a)})), sources: state.sources, recordings: state.recordings,
    panes: remembered, error: state.error, errors: state.errors,
  };
}

// How many of a playlist's connections are in use: live channels, VOD and catch-up on its profiles.
function inUse(account) {
  const mine = new Set(account.profiles.map(p => p.id));
  return [...state.live, ...state.vod, ...state.catchup].filter(x => x.profile !== null && mine.has(x.profile)).length;
}

// Live channels, viewers across live, VOD and catch-up, and bandwidth: in from providers
// (each live channel once) and out to viewers (each channel once per viewer).
function totals() {
  const live = state.live;
  const kbpsIn = live.reduce((n, c) => n + (c.rate ?? c.kbps ?? 0), 0) + state.catchup.reduce((n, t) => n + (t.kbps ?? 0), 0);
  const kbpsOut = live.reduce((n, c) => n + (c.rate ?? c.kbps ?? 0) * c.viewers, 0) + state.catchup.reduce((n, t) => n + (t.kbps ?? 0), 0);
  return {channels: live.length, viewers: live.reduce((n, c) => n + c.viewers, 0) + state.vod.length + state.catchup.length,
    vod: state.vod.length, catchup: state.catchup.length, kbpsIn: Math.round(kbpsIn), kbpsOut: Math.round(kbpsOut)};
}

// The channel list, as the `catalog` command answers it.
function catalog() {
  if (state.catalog) return state.catalog;
  const reply = {rev: state.catalogRev, groups: state.groups, outputs: state.outputs,
    channels: state.channels.map(({tvg, stream, ...c}) => c),
    profiles: state.profiles.map(p => ({id: p.id, name: p.name, channels: p.channels}))};
  // A lineup too large for one reply keeps its first channels, by number.
  while (JSON.stringify(reply).length > BUDGET && reply.channels.length > 100) reply.channels = reply.channels.slice(0, Math.floor(reply.channels.length * 0.8));
  state.catalog = reply;
  return reply;
}

// The guide, as the `guide` command answers it: as far ahead as fits in one reply.
function guideReply() {
  if (state.guideReply) return state.guideReply;
  let to = state.guideTo, reply;
  for (;;) {
    const guide = {};
    for (const [channel, rows] of Object.entries(state.guide)) {
      const kept = rows.filter(r => r[0] < to);
      if (kept.length) guide[channel] = kept;
    }
    reply = {rev: state.guideRev, from: state.guideFrom, to, guide};
    if (JSON.stringify(reply).length <= BUDGET || to - state.guideFrom <= 60 * 60 * 1000) break;
    to -= 30 * 60 * 1000;
  }
  state.guideReply = reply;
  return reply;
}
const publish = () => dashledge.emit(snapshot());

// Run one part of the refresh. A connection problem (unreachable, refused key) is the
// whole snapshot's error; a refusal of an admin route only marks the snapshot non-admin.
async function part(name, work) {
  try {
    await work();
    delete state.errors[name];
    return true;
  } catch (error) {
    if (error.kind === 'forbidden' && ['stats', 'state'].includes(name)) {
      state.admin = false;
      delete state.errors[name];
      return false;
    }
    if (['unreachable', 'auth'].includes(error.kind)) state.error = failure(error);
    else state.errors[name] = failure(error);
    return false;
  }
}

async function loadChannels() {
  const [summary, groups, profiles_, outputs_, data, sources_, version, logos] = await Promise.all([
    pages('api/channels/channels/'),
    get('api/channels/groups/').catch(() => null),
    get('api/channels/profiles/').catch(() => null),
    get('api/core/outputprofiles/').catch(() => null),
    get('api/epg/epgdata/').catch(error => { state.errors.epgdata = failure(error); return null; }),
    get('api/epg/sources/').catch(() => null),
    get('api/core/version/').catch(() => null),
    pages('api/channels/logos/').catch(error => { state.errors.logos = failure(error); return null; }),
  ]);
  if (logos) delete state.errors.logos;
  if (data) delete state.errors.epgdata;
  state.channels = channels(summary);
  if (groups) state.groups = named(groups);
  if (profiles_) state.profiles = profiles(profiles_);
  if (outputs_) state.outputs = outputs(outputs_);
  if (sources_) state.sources = sources(sources_);
  if (version && typeof version.version === 'string') state.version = str(version.version, 32);
  const epg = data ? epgData(data) : null;
  state.keys = guideKeys(state.channels, epg, state.sources);
  // Which logo the playlist and the guide give each channel, where Dashledge can load it.
  const cachedByUrl = new Map();
  for (const l of logos || []) if (l && int(l.id) !== null && typeof l.url === 'string') cachedByUrl.set(l.url, int(l.id));
  const fromStreams = await streamLogos(state.channels).catch(error => { state.errors.streams = failure(error); return null; });
  if (fromStreams) delete state.errors.streams;
  for (const c of state.channels) {
    const m3u = fromStreams && c.stream !== null ? logoFor(fromStreams.get(c.stream), cachedByUrl) : null;
    const guide_ = epg && c.epg !== null ? logoFor(epg.get(c.epg)?.icon, cachedByUrl) : null;
    c.m3uLogo = m3u?.id ?? null;
    c.epgLogo = guide_?.id ?? null;
    c.epgArt = guide_?.art ?? '';
  }
  state.catalog = null;
  state.catalogRev++;
}

async function loadGuide(now) {
  const from = now - GUIDE_BACK, to = now + GUIDE_AHEAD;
  const body = await get('api/epg/grid/?start=' + encodeURIComponent(new Date(from).toISOString()) + '&end=' + encodeURIComponent(new Date(to).toISOString()));
  const details = new Map();
  state.guide = programmes(body, state.keys, from, to, details);
  state.details = details;
  state.guideFrom = from;
  state.guideTo = to;
  state.guideReply = null;
  state.guideRev++;
}

async function loadStats() {
  const body = await get('proxy/stats/');
  const live = stats(body);
  measure(live, num(body.timestamp) ?? Date.now() / 1000);
  state.live = live;
  state.vod = vod(body);
  state.catchup = catchup(body);
  state.admin = true;
}

async function loadState(now) {
  const [accounts_, recordings_, sources_] = await Promise.all([
    get('api/m3u/accounts/'), get('api/channels/recordings/'), get('api/epg/sources/'),
  ]);
  state.accounts = accounts(accounts_);
  state.recordings = recordings(recordings_, now);
  state.sources = sources(sources_);
}

async function tick(force = false) {
  if (ticking || !base) return;
  const now = Date.now();
  if (!force && now - watchedAt > FORGET_AFTER) return;
  ticking = true;
  try {
    state.error = null;
    if (force || now >= due.channels) {
      due.channels = now + CHANNELS_EVERY;
      if (!await part('channels', loadChannels)) due.channels = now + 30 * 1000;
      due.guide = 0;
    }
    if (!state.error && state.channels.length && (force || now >= due.guide)) {
      due.guide = now + GUIDE_EVERY;
      if (!await part('guide', () => loadGuide(now))) due.guide = now + 60 * 1000;
    }
    if (!state.error && state.admin !== false && (force || now >= due.stats)) {
      due.stats = now + STATS_EVERY;
      await part('stats', loadStats);
    }
    if (!state.error && state.admin !== false && (force || now >= due.state)) {
      due.state = now + STATE_EVERY;
      await part('state', () => loadState(now));
    }
    state.at = now;
    publish();
  } finally {
    ticking = false;
  }
}

function start() {
  if (!timer) timer = setInterval(() => { tick().catch(() => {}); }, TICK);
}

// ---- Commands ------------------------------------------------------------------------------------

const uuid = v => { const s = String(v || '').toLowerCase(); if (!UUID.test(s)) throw new Error('That isn’t a Dispatcharr channel.'); return s; };
const id = v => { const n = int(v); if (n === null) throw new Error('That isn’t a Dispatcharr item.'); return n; };
const admin = () => { if (state.admin === false) throw new Error('This needs an Admin user’s API key.'); };
// After a change, read what it changed right away.
async function after(work, refresh) {
  try {
    await work();
  } catch (error) {
    throw new Error(String(error.message || error));
  }
  for (const name of refresh) due[name] = 0;
  setTimeout(() => { tick().catch(() => {}); }, 600);
  return true;
}

dashledge.onCommand('watch', async (args = {}) => {
  watchedAt = Date.now();
  start();
  // A view that just appeared gets what's known now, then fresh data.
  if (state.at) publish();
  await tick(Boolean(args && args.refresh) || !state.at);
  return {ok: !state.error};
});

dashledge.onCommand('catalog', () => catalog());
dashledge.onCommand('guide', () => guideReply());
// A programme's description, by channel id and start time.
dashledge.onCommand('details', (args = {}) => {
  const channel = id(args.channel), start = num(args.start);
  return {description: start === null ? '' : state.details.get(channel + ':' + start) || ''};
});

// The channels a view last played, so it can come back to them.
dashledge.onCommand('remember', (args = {}) => {
  const panes = (Array.isArray(args.panes) ? args.panes : []).slice(0, 2).map(p => (UUID.test(String(p || '')) ? String(p).toLowerCase() : ''));
  remembered = panes;
  dashledge.storage.set('panes', panes);
  return true;
});

dashledge.onCommand('stopChannel', (args = {}) => { admin(); const c = uuid(args.channel); return after(() => send('POST', 'proxy/ts/stop/' + c), ['stats']); });

dashledge.onCommand('stopClient', (args = {}) => {
  admin();
  const c = uuid(args.channel), client = String(args.client || '');
  if (!CLIENT.test(client)) throw new Error('That isn’t a Dispatcharr viewer.');
  return after(() => send('POST', 'proxy/ts/stop_client/' + c, {client_id: client}), ['stats']);
});

dashledge.onCommand('nextStream', (args = {}) => { admin(); const c = uuid(args.channel); return after(() => send('POST', 'proxy/ts/next_stream/' + c), ['stats']); });

dashledge.onCommand('refreshPlaylists', (args = {}) => {
  admin();
  const account = args.account === undefined || args.account === null ? null : id(args.account);
  return after(() => send('POST', account === null ? 'api/m3u/refresh/' : 'api/m3u/refresh/' + account + '/'), ['state', 'channels']);
});

dashledge.onCommand('refreshGuide', (args = {}) => {
  admin();
  const source = id(args.source);
  return after(() => send('POST', 'api/epg/import/', {id: source}), ['state', 'guide']);
});

// Record a programme, or a stretch of a channel: {channel (id), start, end (ms), title}.
dashledge.onCommand('record', (args = {}) => {
  admin();
  const channel = id(args.channel);
  const start = num(args.start), end = num(args.end);
  if (start === null || end === null || end <= start || end - start > 12 * 60 * 60 * 1000) throw new Error('Choose a programme to record.');
  if (end < Date.now()) throw new Error('That programme has ended.');
  const title = str(args.title);
  const program = {title, sub_title: str(args.subtitle), description: str(args.description, DESCRIPTION),
    start_time: new Date(start).toISOString(), end_time: new Date(end).toISOString()};
  if (/^[0-9]{1,12}$/.test(String(args.program || ''))) program.id = Number(args.program);
  return after(() => send('POST', 'api/channels/recordings/', {channel, start_time: program.start_time, end_time: program.end_time,
    custom_properties: {program}}), ['state']);
});

// A scheduled recording is cancelled; one under way is stopped, keeping what it recorded.
dashledge.onCommand('cancelRecording', (args = {}) => { admin(); const r = id(args.id); return after(() => send('DELETE', 'api/channels/recordings/' + r + '/'), ['state']); });
dashledge.onCommand('stopRecording', (args = {}) => { admin(); const r = id(args.id); return after(() => send('POST', 'api/channels/recordings/' + r + '/stop/'), ['state']); });

if (!base) dashledge.emit({error: {kind: 'unconnected', message: 'Choose a Dispatcharr connection for this widget.', status: 0}});
