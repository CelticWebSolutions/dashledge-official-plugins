// Plex: who is watching now, and what was recently added, from one Plex Media Server.
//
// Dashledge adds the X-Plex-Token to every request to the connection, so this file never
// sees it. Plex answers XML unless a request asks for JSON, so every read sends
// `Accept: application/json`. It reads three routes, all read-only:
//   (root)                  the server's own name and version, every 10 minutes
//   status/sessions         what's playing: every 5 seconds while something plays, else 20
//   hubs/home/recentlyAdded the newest 24 of each kind (movies, TV, music, photos), every
//                           10 minutes: one read per kind, so a big TV import never pushes
//                           the movies out of a Movies-only placement
//
// The view gets one object: {connected, server, sessions, recent}. `recent.kinds` holds a
// list per kind, newest first, and each placement merges the kinds it shows. Each section keeps its
// last good data and says when it was read and why the latest read failed, if it did.
// Nothing that could identify a viewer's network (player IPs, file paths, machine IDs,
// plex.tv avatars) leaves this file.

const ACTIVE_EVERY = 5 * 1000;
const IDLE_EVERY = 20 * 1000;
const RECENT_EVERY = 10 * 60 * 1000;
const SERVER_EVERY = 10 * 60 * 1000;
const RECENT_SIZE = 24;
// Continue Watching: Plex's On Deck, what each person was part way through or watches next.
const DECK_EVERY = 5 * 60 * 1000;
const DECK_SIZE = 16;
// Plex's own Recently Added hubs, one per kind, as GET /hubs lists them (developer.plex.tv):
// type 1 movies, 2 TV (seasons and episodes), 8 music (albums), 13 photos.
const RECENT_KINDS = {movie: 1, show: 2, music: 8, other: 13};
const MAX_SESSIONS = 24;
const TICK = 1000;

const connection = dashledge.connection;
const base = connection ? connection.address : '';

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' && Number.isFinite(v) ? String(v).slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const pos = v => { const n = num(v); return n !== null && n > 0 ? n : null; };
const bool = v => v === true || v === 1 || v === '1' || v === 'true';
const low = v => str(v, 40).toLowerCase();

// Plex artwork the view may ask for: the server's own copies under library/metadata. Live
// TV, plex.tv and agent URLs are left out, so the view never asks for a path the manifest
// doesn't allow. Returned without the leading slash, as Dashledge.image wants it.
const ART = /^\/library\/metadata\/\d{1,12}\/(thumb|art)\/\d{1,14}$/;
const art = (...paths) => {
  for (const p of paths) if (typeof p === 'string' && ART.test(p)) return p.slice(1);
  return '';
};

// Why a read failed, for the view: `auth` (the token was refused), `format` (not Plex's
// JSON, such as XML from an old server or a proxy's sign-in page), or `unreachable`.
class ReadError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
const problem = error => ({kind: error?.kind || 'unreachable', message: str(String(error?.message || error), 160)});

async function get(path) {
  let response;
  try {
    response = await fetch(base + path, {headers: {accept: 'application/json'}});
  } catch (error) {
    throw new ReadError('unreachable', 'Plex didn’t answer. ' + str(String(error?.message || error), 120));
  }
  if (response.status === 401 || response.status === 403) {
    throw new ReadError('auth', 'Plex refused the token (HTTP ' + response.status + '). Use the server owner’s X-Plex-Token.');
  }
  if (!response.ok) throw Object.assign(new ReadError('unreachable', 'Plex answered HTTP ' + response.status + '.'), {status: response.status});
  const text = await response.text();
  if (/^\s*</.test(text)) {
    throw new ReadError('format', /^\s*<(\?xml|MediaContainer)/i.test(text)
      ? 'Plex answered in XML instead of JSON. Check that the address is your Plex Media Server.'
      : 'The address answered with a web page, not Plex’s API. Check the address and port (usually 32400).');
  }
  let json;
  try { json = JSON.parse(text); } catch { throw new ReadError('format', 'The address answered with something that isn’t Plex’s API. Check the address.'); }
  const container = json && typeof json === 'object' ? json.MediaContainer : null;
  if (!container || typeof container !== 'object') throw new ReadError('format', 'Plex sent a reply this widget doesn’t understand.');
  return container;
}

const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);

// Plex codec names as people read them.
const CODECS = {srt: 'SRT', ass: 'ASS', ssa: 'SSA', pgs: 'PGS', vobsub: 'VobSub', mov_text: 'MOV text', webvtt: 'WebVTT', h264: 'H.264', hevc: 'HEVC', h265: 'HEVC', av1: 'AV1', vp9: 'VP9', mpeg2video: 'MPEG-2', mpeg4: 'MPEG-4', vc1: 'VC-1',
  aac: 'AAC', ac3: 'AC3', eac3: 'EAC3', dca: 'DTS', 'dca-ma': 'DTS-HD MA', truehd: 'TrueHD', flac: 'FLAC', mp3: 'MP3', opus: 'Opus', alac: 'ALAC', pcm: 'PCM', vorbis: 'Vorbis'};
const codec = v => { const c = low(v); return CODECS[c] || c.toUpperCase(); };
const resolution = v => { const r = low(v); return r === '4k' ? '4K' : r === 'sd' ? 'SD' : /^\d+$/.test(r) ? r + 'p' : r.toUpperCase(); };
const heightLabel = h => (h >= 2000 ? '4K' : h >= 1000 ? '1080p' : h >= 700 ? '720p' : h > 0 ? 'SD' : '');

// How a session reaches its player, and why. Plex reports decisions, not reasons: the
// reasons here are read from what changes between the source and what's sent, the way
// Plex's own dashboard and Tautulli describe them.
function stream(item) {
  const media = list(item.Media).find(m => bool(m.selected)) || list(item.Media)[0] || {};
  const part = list(media.Part).find(p => bool(p.selected)) || list(media.Part)[0] || {};
  const streams = list(part.Stream);
  const t = item.TranscodeSession && typeof item.TranscodeSession === 'object' ? item.TranscodeSession : null;
  const audioOnly = item.type === 'track';
  const source = {
    video: codec(t?.sourceVideoCodec || media.videoCodec),
    audio: codec(t?.sourceAudioCodec || media.audioCodec),
    resolution: resolution(media.videoResolution),
    container: low(media.container || part.container),
    bitrate: pos(media.bitrate),
  };
  // Each stream's own decision, as Plex's dashboard lists them: directplay, copy (direct
  // stream), transcode, or burn for subtitles. The selected stream of each type says it;
  // the transcode session's decision stands in where it doesn't.
  const pick = type => streams.find(s => num(s.streamType) === type && bool(s.selected)) || streams.find(s => num(s.streamType) === type);
  const v = pick(1), a = pick(2), sub = pick(3);
  const decided = (s, fallback) => (s ? low(s.decision) || fallback : '');
  const subCodec = sub ? codec(sub.codec) : '';
  const out = {decision: 'directplay', source, target: null, reasons: [], hardware: false, throttled: false, speed: null, progress: null,
    decisions: {video: decided(v, 'directplay'), audio: decided(a, 'directplay'), subtitle: decided(sub, 'directplay')}, subtitleCodec: subCodec};
  if (!t) return out;
  out.decisions = {
    video: decided(v, low(t.videoDecision) || 'directplay'),
    audio: decided(a, low(t.audioDecision) || 'directplay'),
    subtitle: decided(sub, low(t.subtitleDecision) || 'directplay'),
  };

  const video = low(t.videoDecision), audio = low(t.audioDecision), subtitle = low(t.subtitleDecision);
  const burning = subtitle === 'burn' || streams.some(s => num(s.streamType) === 3 && low(s.decision) === 'burn');
  const transcoding = video === 'transcode' || (audioOnly && audio === 'transcode') || burning;
  out.decision = transcoding ? 'transcode' : 'directstream';
  out.target = {
    video: codec(t.videoCodec), audio: codec(t.audioCodec), container: low(t.container),
    resolution: heightLabel(pos(t.height) || 0),
  };
  if (video === 'transcode') {
    if (source.video && out.target.video && source.video !== out.target.video) out.reasons.push('Video ' + source.video + ' → ' + out.target.video);
    else if (source.resolution && out.target.resolution && source.resolution !== out.target.resolution) out.reasons.push('Quality ' + source.resolution + ' → ' + out.target.resolution);
    else out.reasons.push('Video bitrate');
  }
  if (burning) out.reasons.push('Subtitles burned in');
  if (audio === 'transcode') out.reasons.push('Audio ' + (source.audio && out.target.audio && source.audio !== out.target.audio ? source.audio + ' → ' + out.target.audio : 'converted'));
  if (!transcoding && source.container && out.target.container && source.container !== out.target.container) {
    out.reasons.push('Container ' + source.container.toUpperCase() + ' → ' + out.target.container.toUpperCase());
  }
  out.hardware = Boolean(str(t.transcodeHwEncoding) || str(t.transcodeHwDecoding) || bool(t.transcodeHwFullPipeline));
  out.throttled = bool(t.throttled);
  out.speed = pos(t.speed);
  out.progress = num(t.progress);
  return out;
}

// What the view shows about one item: a title that is never blank, the line under it,
// and the artwork paths it may ask for.
function titles(item) {
  const type = low(item.type);
  const s = num(item.parentIndex), e = num(item.index);
  switch (type) {
    case 'episode':
      return {title: str(item.grandparentTitle) || str(item.title) || 'Episode',
        subtitle: [s !== null && e !== null ? 'S' + s + ' · E' + e : '', str(item.title)].filter(Boolean).join(' — '),
        poster: art(item.grandparentThumb, item.parentThumb, item.thumb), backdrop: art(item.grandparentArt, item.art), square: false};
    case 'season':
      return {title: str(item.parentTitle) || str(item.title) || 'Season', subtitle: str(item.title),
        poster: art(item.thumb, item.parentThumb), backdrop: art(item.art, item.parentArt), square: false};
    case 'track':
      return {title: str(item.title) || 'Track', subtitle: [str(item.grandparentTitle), str(item.parentTitle)].filter(Boolean).join(' — '),
        poster: art(item.parentThumb, item.thumb, item.grandparentThumb), backdrop: art(item.grandparentArt, item.art), square: true};
    case 'album':
      return {title: str(item.title) || 'Album', subtitle: str(item.parentTitle),
        poster: art(item.thumb, item.parentThumb), backdrop: art(item.art, item.parentArt), square: true};
    case 'artist':
      return {title: str(item.title) || 'Artist', subtitle: '', poster: art(item.thumb), backdrop: art(item.art), square: true};
    case 'movie':
    default:
      return {title: str(item.title) || 'Untitled', subtitle: '', poster: art(item.thumb, item.parentThumb), backdrop: art(item.art), square: false};
  }
}

const kindOf = type => (['movie'].includes(type) ? 'movie' : ['show', 'season', 'episode'].includes(type) ? 'show'
  : ['artist', 'album', 'track'].includes(type) ? 'music' : 'other');

function sessionItem(item) {
  const player = item.Player && typeof item.Player === 'object' ? item.Player : {};
  const session = item.Session && typeof item.Session === 'object' ? item.Session : {};
  const user = item.User && typeof item.User === 'object' ? item.User : {};
  const location = low(session.location);
  const type = low(item.type);
  return {
    id: str(session.id, 80) || str(item.sessionKey, 40) || str(item.ratingKey, 40),
    type, kind: kindOf(type), ...titles(item),
    year: pos(item.year) ?? 0,
    duration: pos(item.duration) ?? 0,
    offset: Math.max(0, num(item.viewOffset) ?? 0),
    state: ['playing', 'paused', 'buffering'].includes(low(player.state)) ? low(player.state) : 'playing',
    user: str(user.title, 80),
    player: str(player.title, 80) || str(player.product, 80) || 'A player',
    product: str(player.product, 60),
    platform: str(player.platform, 40),
    remote: location ? location === 'wan' : player.local === undefined ? false : !bool(player.local),
    relayed: bool(player.relayed),
    secure: bool(player.secure),
    bandwidth: pos(session.bandwidth) ?? 0,
    live: bool(item.live),
    ...stream(item),
  };
}

function parseSessions(container) {
  const items = list(container.Metadata).map(sessionItem).slice(0, MAX_SESSIONS);
  return {items, total: pos(container.size) ?? items.length};
}

function recentItem(item) {
  const type = low(item.type);
  return {
    id: str(item.ratingKey, 40),
    type, kind: kindOf(type), ...titles(item),
    year: pos(item.year) ?? 0,
    added: (pos(item.addedAt) ?? 0) * 1000,
    section: str(item.librarySectionTitle, 80),
  };
}

// One kind's hub, filed under that kind whatever each item's own type, newest first.
function parseRecent(container, kind) {
  return list(container.Metadata).map(recentItem).filter(i => i.id).map(i => ({...i, kind}))
    .sort((a, b) => b.added - a.added).slice(0, RECENT_SIZE);
}
// One On Deck item, as Plex's Continue Watching row shows it: the show and "S2 · E5" for an
// episode, the title and year for a movie, a 16:9 still (the episode's own thumbnail, else
// the item's backdrop), and how far in.
function deckItem(item) {
  const type = low(item.type);
  const s = num(item.parentIndex), e = num(item.index);
  const episode = type === 'episode';
  const duration = pos(item.duration) ?? 0;
  return {
    id: str(item.ratingKey, 40), type, kind: kindOf(type),
    title: episode ? str(item.grandparentTitle) || str(item.title) || 'Episode' : str(item.title) || 'Untitled',
    subtitle: episode ? (s !== null && e !== null ? 'S' + s + ' · E' + e : str(item.title)) : (pos(item.year) ? String(pos(item.year)) : ''),
    still: episode ? art(item.thumb, item.grandparentArt, item.art) : art(item.art, item.thumb),
    duration, offset: Math.max(0, Math.min(duration || Infinity, num(item.viewOffset) ?? 0)),
  };
}
const parseDeck = container => list(container.Metadata).map(deckItem).filter(i => i.id).slice(0, DECK_SIZE);

const noKinds = () => Object.fromEntries(Object.keys(RECENT_KINDS).map(k => [k, []]));

// After `failures` failures in a row: 10 s, 30 s, 1, 2, then 5 minutes.
const retryDelay = failures => [10, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1] * 1000;

const section = () => ({at: 0, error: null, failures: 0, next: 0, busy: false});
const state = {
  server: Object.assign(section(), {name: '', version: '', platform: ''}),
  sessions: Object.assign(section(), {items: [], total: 0}),
  recent: Object.assign(section(), {kinds: noKinds()}),
  deck: Object.assign(section(), {items: []}),
};

// Shown after a restart until the first read comes back, so the view isn't blank.
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  if (saved.server) Object.assign(state.server, {name: str(saved.server.name, 80), version: str(saved.server.version, 40), platform: str(saved.server.platform, 40), at: num(saved.server.at) ?? 0});
  if (saved.sessions && Array.isArray(saved.sessions.items)) Object.assign(state.sessions, {items: saved.sessions.items, total: num(saved.sessions.total) ?? 0, at: num(saved.sessions.at) ?? 0});
  if (saved.recent && saved.recent.kinds && typeof saved.recent.kinds === 'object') {
    const kinds = noKinds();
    for (const k of Object.keys(kinds)) if (Array.isArray(saved.recent.kinds[k])) kinds[k] = saved.recent.kinds[k].slice(0, RECENT_SIZE);
    Object.assign(state.recent, {kinds, at: num(saved.recent.at) ?? 0});
  }
  if (saved.deck && Array.isArray(saved.deck.items)) Object.assign(state.deck, {items: saved.deck.items.slice(0, DECK_SIZE), at: num(saved.deck.at) ?? 0});
}

function snapshot() {
  const {server, sessions, recent, deck} = state;
  return {
    connected: Boolean(connection),
    server: {name: server.name, version: server.version, platform: server.platform, at: server.at, error: server.error},
    sessions: {items: sessions.items, total: sessions.total, at: sessions.at, error: sessions.error},
    recent: {kinds: recent.kinds, at: recent.at, error: recent.error},
    deck: {items: deck.items, at: deck.at, error: deck.error},
  };
}

const publish = () => dashledge.emit(snapshot());

function remember() {
  const {server, sessions, recent, deck} = state;
  dashledge.storage.set('last', {
    server: {name: server.name, version: server.version, platform: server.platform, at: server.at},
    sessions: {items: sessions.items, total: sessions.total, at: sessions.at},
    recent: {kinds: recent.kinds, at: recent.at},
    deck: {items: deck.items, at: deck.at},
  });
}

const readers = {
  async server() {
    const c = await get('');
    Object.assign(state.server, {name: str(c.friendlyName, 80), version: str(c.version, 40), platform: str(c.platform, 40)});
    return SERVER_EVERY;
  },
  async sessions() {
    Object.assign(state.sessions, parseSessions(await get('status/sessions')));
    return state.sessions.items.length ? ACTIVE_EVERY : IDLE_EVERY;
  },
  async recent() {
    // Each kind on its own. A kind Plex has no hub for (404: no library of that kind) is
    // empty. Another failure keeps that kind's last list and marks the section stale; if
    // every kind fails, the section fails.
    const names = Object.keys(RECENT_KINDS);
    const replies = await Promise.allSettled(names.map(kind => get('hubs/home/recentlyAdded?type=' + RECENT_KINDS[kind]
      + '&count=' + RECENT_SIZE + '&X-Plex-Container-Start=0&X-Plex-Container-Size=' + RECENT_SIZE)));
    const kinds = {...state.recent.kinds};
    let failure = null, answered = 0, missing = 0;
    replies.forEach((reply, i) => {
      const kind = names[i];
      if (reply.status === 'fulfilled') { kinds[kind] = parseRecent(reply.value, kind); answered += 1; }
      else if (reply.reason?.status === 404) { kinds[kind] = []; missing += 1; }
      else failure = failure || reply.reason;
    });
    if (missing === names.length) throw new ReadError('unreachable', 'This Plex has no Recently Added hubs (HTTP 404). Update Plex Media Server.');
    if (!answered && !missing) throw failure;
    state.recent.kinds = kinds;
    if (failure) throw failure;
    return RECENT_EVERY;
  },
  async deck() {
    // A server without On Deck (404) simply has no Continue Watching row.
    try {
      state.deck.items = parseDeck(await get('library/onDeck?X-Plex-Container-Start=0&X-Plex-Container-Size=' + DECK_SIZE));
    } catch (error) {
      if (error?.status !== 404) throw error;
      state.deck.items = [];
    }
    return DECK_EVERY;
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
