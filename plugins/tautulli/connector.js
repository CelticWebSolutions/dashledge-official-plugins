// Tautulli: who is watching on Plex right now and how it streams, what was added, who watches
// most and how much, read from one Tautulli server.
//
// Dashledge adds the API key to every request as the `apikey` query parameter, so this file
// never sees it. Every call is a read-only command of Tautulli's API v2 (`api/v2?cmd=…`), and
// every reply is {response: {result, message, data}}:
//   get_activity             what's playing, with Tautulli's own decisions and bandwidth totals:
//                            every 5 seconds while something plays, else 15
//   server_status            whether Tautulli can reach Plex, every 30 seconds
//   get_server_friendly_name the Plex server's name, and get_tautulli_info the version, hourly
//   get_recently_added       the newest 24 items, every 10 minutes
//   get_home_stats           one call per stat (Tautulli otherwise returns only the cards its
//                            owner chose for the web page), 30 days, every 15 minutes
//   get_plays_by_date        plays per day by media type, 30 days, every 30 minutes
//
// The view gets one object: {connected, server, activity, recent, stats, plays}. Each section
// keeps its last good data, says when it was read, and why the latest read failed, if it did.
// Nothing that could identify a viewer or their network (IP addresses, emails, file paths,
// machine and session IDs, plex.tv avatars) leaves this file.

const ACTIVE_EVERY = 5 * 1000;
const IDLE_EVERY = 15 * 1000;
const STATUS_EVERY = 30 * 1000;
const SERVER_EVERY = 60 * 60 * 1000;
const RECENT_EVERY = 10 * 60 * 1000;
const STATS_EVERY = 15 * 60 * 1000;
const PLAYS_EVERY = 30 * 60 * 1000;
const RECENT_SIZE = 24;
const STATS_DAYS = 30;
const STATS_ROWS = 5;
const MAX_SESSIONS = 24;
const TICK = 1000;
// The home stats this widget shows, by Tautulli's stat_id.
const STATS = {movies: 'top_movies', tv: 'top_tv', music: 'top_music', users: 'top_users', platforms: 'top_platforms'};

const connection = dashledge.connection;
const base = connection ? connection.address : '';

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' && Number.isFinite(v) ? String(v).slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const pos = v => { const n = num(v); return n !== null && n > 0 ? n : null; };
const bool = v => v === true || v === 1 || v === '1' || v === 'true';
const low = v => str(v, 40).toLowerCase();
const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);

// Plex artwork the view may ask Tautulli's image proxy for: the server's own copies under
// library/metadata, by the path Plex gives. Anything else (plex.tv avatars, agent URLs) is
// left out, so the view never asks for something the proxy would fetch from elsewhere.
const ART = /^\/library\/metadata\/\d{1,12}\/(thumb|art)\/\d{1,14}$/;
const art = (...paths) => {
  for (const p of paths) if (typeof p === 'string' && ART.test(p)) return p;
  return '';
};

// Why a read failed, for the view: `auth` (the key was refused, or the API is off),
// `format` (not Tautulli's API), `plex` (Tautulli is up but can't read Plex), or `unreachable`.
class ReadError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
const problem = error => ({kind: error?.kind || 'unreachable', message: str(String(error?.message || error), 160)});

async function command(cmd, params = '') {
  let response;
  try {
    response = await fetch(base + 'api/v2?cmd=' + cmd + params, {headers: {accept: 'application/json'}});
  } catch (error) {
    throw new ReadError('unreachable', 'Tautulli didn’t answer. ' + str(String(error?.message || error), 120));
  }
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* handled below */ }
  const reply = json && typeof json === 'object' && json.response && typeof json.response === 'object' ? json.response : null;
  const message = str(reply?.message, 120);
  // Tautulli answers 401 for a wrong or missing key and 404 when its API is turned off, both
  // with a JSON message; a proxy or another app answers with something else.
  if (response.status === 401 || response.status === 403) {
    throw new ReadError('auth', 'Tautulli refused the API key' + (message ? ' (' + message + ')' : '') + '. Copy it again from Settings → Web Interface.');
  }
  if (response.status === 404 && /api not enabled/i.test(message)) {
    throw new ReadError('auth', 'Tautulli’s API is turned off. Tick Enable API in Settings → Web Interface.');
  }
  if (!reply) {
    if (!response.ok) throw new ReadError('unreachable', 'Tautulli answered HTTP ' + response.status + '.');
    throw new ReadError('format', /^\s*</.test(text)
      ? 'The address answered with a web page, not Tautulli’s API. Check the address and port (usually 8181).'
      : 'The address answered with something that isn’t Tautulli’s API. Check the address.');
  }
  if (!response.ok || reply.result !== 'success') {
    throw new ReadError('unreachable', 'Tautulli couldn’t answer ' + cmd + (message ? ': ' + message : ' (HTTP ' + response.status + ')') + '.');
  }
  return reply.data;
}

// Codec, resolution and channel names as Tautulli's activity cards print them.
const CODECS = {h264: 'H.264', hevc: 'HEVC', h265: 'HEVC', av1: 'AV1', vp9: 'VP9', mpeg2video: 'MPEG-2', mpeg4: 'MPEG-4', vc1: 'VC-1',
  aac: 'AAC', ac3: 'AC3', eac3: 'EAC3', dca: 'DTS', 'dca-ma': 'DTS-HD MA', truehd: 'TrueHD', flac: 'FLAC', mp3: 'MP3', opus: 'Opus',
  alac: 'ALAC', pcm: 'PCM', vorbis: 'Vorbis', srt: 'SRT', ass: 'ASS', ssa: 'SSA', pgs: 'PGS', vobsub: 'VobSub', mov_text: 'MOV text', webvtt: 'WebVTT'};
const codec = v => { const c = low(v); return c ? CODECS[c] || c.toUpperCase() : ''; };
const resolution = v => { const r = low(v); return !r ? '' : r === '4k' ? '4K' : r === 'sd' ? 'SD' : /^\d+$/.test(r) ? r + 'p' : r.endsWith('p') ? r : r.toUpperCase(); };
const channels = v => { const c = low(v).replace(/\(.*\)$/, ''); return c === 'stereo' ? 'Stereo' : c === 'mono' ? 'Mono' : c; };
// Tautulli's decision words: "direct play", "copy" (Direct Stream), "transcode", "burn".
const decision = v => { const d = low(v); return d === 'copy' ? 'directstream' : d === 'transcode' ? 'transcode' : d === 'burn' ? 'burn' : d ? 'directplay' : ''; };

// How a session reaches its player, and why: Tautulli reports each stream's decision and both
// ends of it, so the reasons are read straight from what changes between source and stream.
function stream(s) {
  const audioOnly = low(s.media_type) === 'track';
  const video = {
    decision: audioOnly ? '' : decision(s.stream_video_decision || s.video_decision),
    from: [codec(s.video_codec), resolution(s.video_full_resolution)].filter(Boolean).join(' '),
    to: [codec(s.stream_video_codec), resolution(s.stream_video_full_resolution)].filter(Boolean).join(' '),
    hdr: str(s.video_dynamic_range, 20) !== 'SDR' ? str(s.video_dynamic_range, 20) : '',
    hdrTo: str(s.stream_video_dynamic_range, 20) !== 'SDR' ? str(s.stream_video_dynamic_range, 20) : '',
  };
  const audio = {
    decision: decision(s.stream_audio_decision || s.audio_decision),
    from: [codec(s.audio_codec), channels(s.audio_channel_layout)].filter(Boolean).join(' '),
    to: [codec(s.stream_audio_codec), channels(s.stream_audio_channel_layout)].filter(Boolean).join(' '),
  };
  const subs = {
    decision: bool(s.subtitles) || s.subtitle_codec ? decision(s.stream_subtitle_decision || s.subtitle_decision) || 'directplay' : '',
    from: codec(s.subtitle_codec), to: codec(s.stream_subtitle_codec),
  };
  const container = {
    decision: decision(s.stream_container_decision || s.container_decision) || 'directplay',
    from: str(s.container, 20).toUpperCase(), to: str(s.stream_container, 20).toUpperCase(),
  };
  const overall = decision(s.transcode_decision) || 'directplay';
  const reasons = [];
  if (video.decision === 'transcode') reasons.push('Video ' + (video.from && video.to && video.from !== video.to ? video.from + ' → ' + video.to : 'converted'));
  if (subs.decision === 'burn') reasons.push('Subtitles burned in' + (subs.from ? ' (' + subs.from + ')' : ''));
  if (audio.decision === 'transcode') reasons.push('Audio ' + (audio.from && audio.to && audio.from !== audio.to ? audio.from + ' → ' + audio.to : 'converted'));
  if (container.decision === 'transcode' && container.from && container.to && container.from !== container.to) {
    reasons.push('Container ' + container.from + ' → ' + container.to);
  }
  return {
    decision: overall, video, audio, subs, container, reasons,
    hardware: Boolean(num(s.transcode_hw_decoding) || num(s.transcode_hw_encoding) || bool(s.transcode_hw_full_pipeline)),
    hwTitle: str(s.transcode_hw_encode_title || s.transcode_hw_decode_title, 60),
    throttled: bool(s.throttled) || bool(s.transcode_throttled),
    speed: pos(s.transcode_speed),
    quality: str(s.quality_profile, 40),
    bitrate: pos(s.stream_bitrate) ?? pos(s.bitrate) ?? 0,
  };
}

const kindOf = type => (type === 'movie' ? 'movie' : ['show', 'season', 'episode'].includes(type) ? 'show'
  : ['artist', 'album', 'track'].includes(type) ? 'music' : 'other');

// The title, the line under it, and the artwork, as Tautulli's cards show them.
function titles(s) {
  const type = low(s.media_type);
  const season = num(s.parent_media_index), episode = num(s.media_index);
  switch (type) {
    case 'episode':
      return {title: str(s.grandparent_title) || str(s.title) || 'Episode',
        subtitle: [season !== null && episode !== null ? 'S' + season + ' · E' + episode : '', str(s.title)].filter(Boolean).join(' — '),
        poster: art(s.grandparent_thumb, s.parent_thumb, s.thumb), backdrop: art(s.art), square: false};
    case 'season':
      return {title: str(s.parent_title) || str(s.title) || 'Season', subtitle: str(s.title),
        poster: art(s.thumb, s.parent_thumb), backdrop: art(s.art), square: false};
    case 'track':
      return {title: str(s.title) || 'Track', subtitle: [str(s.original_title) || str(s.grandparent_title), str(s.parent_title)].filter(Boolean).join(' — '),
        poster: art(s.parent_thumb, s.thumb, s.grandparent_thumb), backdrop: art(s.art), square: true};
    case 'album':
      return {title: str(s.title) || 'Album', subtitle: str(s.parent_title), poster: art(s.thumb, s.parent_thumb), backdrop: art(s.art), square: true};
    case 'artist':
      return {title: str(s.title) || 'Artist', subtitle: '', poster: art(s.thumb), backdrop: art(s.art), square: true};
    case 'show':
      return {title: str(s.title) || 'Show', subtitle: '', poster: art(s.thumb), backdrop: art(s.art), square: false};
    case 'movie':
    default:
      return {title: str(s.title) || 'Untitled', subtitle: '', poster: art(s.thumb, s.parent_thumb), backdrop: art(s.art), square: false};
  }
}

function sessionItem(s) {
  const type = low(s.media_type);
  const duration = pos(s.duration) ?? pos(s.stream_duration) ?? 0;
  return {
    id: str(s.session_key, 40) || str(s.rating_key, 40),
    type, kind: kindOf(type), ...titles(s),
    year: pos(s.year) ?? 0,
    duration,
    offset: Math.max(0, Math.min(duration || Infinity, num(s.view_offset) ?? 0)),
    state: ['playing', 'paused', 'buffering'].includes(low(s.state)) ? low(s.state) : 'playing',
    user: str(s.friendly_name, 80) || str(s.user, 80),
    player: str(s.player, 80) || str(s.product, 80) || 'A player',
    product: str(s.product, 60),
    platform: str(s.platform, 40),
    remote: low(s.location) ? low(s.location) !== 'lan' : !bool(s.local),
    relayed: bool(s.relayed),
    secure: bool(s.secure),
    live: bool(s.live),
    bandwidth: pos(s.bandwidth) ?? 0,
    library: str(s.library_name, 60),
    ...stream(s),
  };
}

function parseActivity(data) {
  // Plex unreachable: Tautulli answers success with no activity at all.
  if (!data || typeof data !== 'object' || !Array.isArray(data.sessions)) {
    throw new ReadError('plex', 'Tautulli can’t read Plex’s activity right now. Check that Plex Media Server is running.');
  }
  const items = list(data.sessions).map(sessionItem).slice(0, MAX_SESSIONS);
  const count = (key, fallback) => num(data[key]) ?? fallback;
  return {
    items,
    total: count('stream_count', items.length),
    counts: {
      directplay: count('stream_count_direct_play', items.filter(i => i.decision === 'directplay').length),
      directstream: count('stream_count_direct_stream', items.filter(i => i.decision === 'directstream').length),
      transcode: count('stream_count_transcode', items.filter(i => i.decision === 'transcode').length),
    },
    // Kilobits per second, as Tautulli sums them.
    bandwidth: {total: count('total_bandwidth', 0), lan: count('lan_bandwidth', 0), wan: count('wan_bandwidth', 0)},
  };
}

function recentItem(r) {
  const type = low(r.media_type);
  return {id: str(r.rating_key, 40), type, kind: kindOf(type), ...titles(r), year: pos(r.year) ?? 0,
    added: (pos(r.added_at) ?? 0) * 1000, library: str(r.library_name, 60)};
}
function parseRecent(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.recently_added)) {
    throw new ReadError('plex', 'Tautulli can’t read Plex’s recently added items right now.');
  }
  return list(data.recently_added).map(recentItem).filter(i => i.id).sort((a, b) => b.added - a.added).slice(0, RECENT_SIZE);
}

// One home stat's rows, without anything that names a viewer beyond their display name.
function statRows(id, data) {
  const entry = list(data).find(e => e.stat_id === id) || list(data)[0];
  const rows = list(entry?.rows).slice(0, STATS_ROWS);
  if (id === 'top_users') {
    return rows.map(r => ({name: str(r.friendly_name, 80) || str(r.user, 80) || 'Someone', plays: pos(r.total_plays) ?? 0, seconds: pos(r.total_duration) ?? 0}));
  }
  if (id === 'top_platforms') {
    return rows.map(r => ({name: str(r.platform, 60) || 'Unknown', key: low(r.platform_name), plays: pos(r.total_plays) ?? 0, seconds: pos(r.total_duration) ?? 0}));
  }
  return rows.map(r => ({
    id: str(r.rating_key, 40), name: str(r.title) || 'Untitled', year: pos(r.year) ?? 0,
    plays: pos(r.total_plays) ?? 0, seconds: pos(r.total_duration) ?? 0,
    poster: art(r.grandparent_thumb, r.thumb), backdrop: art(r.art), square: id === 'top_music',
  }));
}

// Plays per day, as Tautulli's own graph draws them: dates, and a series per media type.
const SERIES = ['TV', 'Movies', 'Music', 'Live TV'];
function parsePlays(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.categories)) throw new ReadError('format', 'Tautulli sent plays this widget doesn’t understand.');
  const days = data.categories.map(d => str(d, 10)).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(-90);
  const series = list(data.series).filter(s => SERIES.includes(s.name)).map(s => ({
    name: s.name, data: days.map((_, i) => Math.max(0, num(Array.isArray(s.data) ? s.data[s.data.length - days.length + i] : 0) ?? 0)),
  }));
  return {days, series};
}

// After `failures` failures in a row: 10 s, 30 s, 1, 2, then 5 minutes.
const retryDelay = failures => [10, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1] * 1000;

const section = () => ({at: 0, error: null, failures: 0, next: 0, busy: false});
const noStats = () => Object.fromEntries(Object.keys(STATS).map(k => [k, []]));
const state = {
  server: Object.assign(section(), {name: '', version: ''}),
  status: Object.assign(section(), {plex: null}),
  activity: Object.assign(section(), {items: [], total: 0, counts: {directplay: 0, directstream: 0, transcode: 0}, bandwidth: {total: 0, lan: 0, wan: 0}}),
  recent: Object.assign(section(), {items: []}),
  stats: Object.assign(section(), {...noStats(), days: STATS_DAYS}),
  plays: Object.assign(section(), {days: [], series: []}),
};
const KEEP = {
  server: ['name', 'version'], status: ['plex'], activity: ['items', 'total', 'counts', 'bandwidth'], recent: ['items'],
  stats: [...Object.keys(STATS), 'days'], plays: ['days', 'series'],
};
const pick = (name, s) => Object.fromEntries([...KEEP[name], 'at'].map(k => [k, s[k]]));

// Shown after a restart until the first read comes back, so the view isn't blank.
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  for (const name of Object.keys(KEEP)) {
    const s = saved[name];
    if (!s || typeof s !== 'object') continue;
    for (const k of [...KEEP[name], 'at']) if (s[k] !== undefined) state[name][k] = s[k];
  }
}

function snapshot() {
  const out = {connected: Boolean(connection)};
  for (const name of Object.keys(KEEP)) out[name] = {...pick(name, state[name]), error: state[name].error};
  return out;
}
const publish = () => dashledge.emit(snapshot());
const remember = () => dashledge.storage.set('last', Object.fromEntries(Object.keys(KEEP).map(n => [n, pick(n, state[n])])));

const readers = {
  async server() {
    const [name, info] = await Promise.all([command('get_server_friendly_name'), command('get_tautulli_info')]);
    Object.assign(state.server, {name: str(name, 80), version: str(info?.tautulli_version, 40)});
    return SERVER_EVERY;
  },
  async status() {
    const data = await command('server_status');
    state.status.plex = typeof data?.connected === 'boolean' ? data.connected : null;
    return STATUS_EVERY;
  },
  async activity() {
    Object.assign(state.activity, parseActivity(await command('get_activity')));
    return state.activity.items.length ? ACTIVE_EVERY : IDLE_EVERY;
  },
  async recent() {
    state.recent.items = parseRecent(await command('get_recently_added', '&count=' + RECENT_SIZE));
    return RECENT_EVERY;
  },
  async stats() {
    // Each stat on its own, so one that fails keeps its last rows; if all fail, the section fails.
    const names = Object.keys(STATS);
    const replies = await Promise.allSettled(names.map(k => command('get_home_stats',
      '&stat_id=' + STATS[k] + '&time_range=' + STATS_DAYS + '&stats_type=plays&stats_count=' + STATS_ROWS)));
    let failure = null, answered = 0;
    replies.forEach((reply, i) => {
      if (reply.status === 'fulfilled') { state.stats[names[i]] = statRows(STATS[names[i]], reply.value); answered += 1; }
      else failure = failure || reply.reason;
    });
    if (!answered || failure) throw failure;
    return STATS_EVERY;
  },
  async plays() {
    Object.assign(state.plays, parsePlays(await command('get_plays_by_date', '&time_range=' + STATS_DAYS + '&y_axis=plays')));
    return PLAYS_EVERY;
  },
};

async function read(name) {
  const s = state[name];
  s.busy = true;
  try {
    const every = await readers[name]();
    Object.assign(s, {at: Date.now(), error: null, failures: 0, next: Date.now() + every});
    remember();
  } catch (error) {
    // Keep the last good data: the view shows it as stale, with its age and the reason.
    s.failures += 1;
    Object.assign(s, {error: problem(error), next: Date.now() + retryDelay(s.failures)});
  } finally {
    s.busy = false;
    publish();
  }
}

function due() {
  if (!connection) return;
  const now = Date.now();
  for (const name of Object.keys(state)) if (!state[name].busy && state[name].next <= now) read(name);
}

// Retry: read everything now, forgetting the backoff.
dashledge.onCommand('refresh', () => {
  for (const s of Object.values(state)) if (!s.busy) { s.next = 0; s.failures = 0; }
  due();
  return {ok: Boolean(connection)};
});

publish();
due();
setInterval(due, TICK);
