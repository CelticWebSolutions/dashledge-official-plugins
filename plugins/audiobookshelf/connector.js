// Audiobookshelf: who is listening now, what to pick up again, what was added, and how the
// libraries and listening add up, from one Audiobookshelf server.
//
// Dashledge adds the API key as `Authorization: Bearer …` to every request to the
// connection, so this file never sees it. Every read is a GET:
//   status                               the server's version, every 30 minutes
//   api/libraries                        the libraries and their kinds, every 10 minutes
//   api/libraries/:id/stats              each library's totals, every 30 minutes
//   api/libraries/:id/items              newest books (book libraries), every 5 minutes
//   api/libraries/:id/recent-episodes    newest episodes (podcast libraries), every 5 minutes
//   api/sessions/open                    everyone's open playback sessions (admin keys):
//                                        every 5 seconds while someone listens, else 15
//   api/me/items-in-progress, api/me/progress
//                                        the key's own Continue Listening and its positions,
//                                        every 30 seconds
//   api/me/listening-stats               the key's own listening by day, every 10 minutes
//   api/me/listening-sessions            the key's newest sessions, for the device each book
//                                        last played on, every 10 minutes
//
// Played on this Mac (the `audio` permission, Dashledge 0.31.0+): `prepare` reads a book's
// or episode's tracks and chapters with GET api/items/:id?expanded=1, which starts nothing,
// so a tap can start Dashledge's player at once. When it plays, `dashledge.onAudio` opens an
// Audiobookshelf playback session as any app does (POST api/items/:id/play), syncs it about
// every 15 seconds (POST api/session/:id/sync) and closes it (POST api/session/:id/close),
// so the server, the phone and the web player all know where the listener is.
//
// Open sessions are an admin's view. A key that acts for another user gets 404 there (403
// from api/users/online on older servers), so live listening falls back to that user's own
// progress: an item whose position moved in the last 90 seconds is being listened to.
//
// The view gets one object: {connected, server, libraries, live, progress, recent, listening}.
// Each section keeps its last good data and says when it was read and why the latest read
// failed, if it did. Nothing that could identify a listener's network or files (IP
// addresses, device IDs, file paths, cover paths) leaves this file.

const LIVE_ACTIVE_EVERY = 5 * 1000;
const LIVE_IDLE_EVERY = 15 * 1000;
// A key that can't see open sessions asks again now and then, in case it gains admin.
const LIVE_DENIED_EVERY = 10 * 60 * 1000;
const PROGRESS_EVERY = 30 * 1000;
const RECENT_EVERY = 5 * 60 * 1000;
const LIBRARIES_EVERY = 10 * 60 * 1000;
const STATS_EVERY = 30 * 60 * 1000;
const LISTENING_EVERY = 10 * 60 * 1000;
const SERVER_EVERY = 30 * 60 * 1000;
const TICK = 1000;

const MAX_LIBRARIES = 16;
const MAX_SESSIONS = 16;
const PROGRESS_SIZE = 12;
const RECENT_SIZE = 12;
// Clients sync a playing session about every 15 seconds. Synced within this long, it is
// playing; longer, it is paused; an open session nobody has synced for this long is left out.
const PLAYING_WITHIN = 45 * 1000;
const SESSION_GONE = 2 * 60 * 60 * 1000;
// Without open sessions: a position saved this recently means someone is listening.
const SELF_LIVE_WITHIN = 90 * 1000;

const connection = dashledge.connection;
const base = connection ? connection.address : '';

const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' && Number.isFinite(v) ? String(v).slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null);
const pos = v => { const n = num(v); return n !== null && n > 0 ? n : 0; };
const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

// Audiobookshelf IDs: UUIDs, or `li_…` style IDs on servers migrated from before 2.3. Only
// these go into a path, so a value from the server can't reach another route.
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const id = v => { const s = str(v, 64); return ID.test(s) ? s : ''; };
// The cover route the manifest declares, sized for a shelf. Audiobookshelf answers WebP or
// JPEG from its own cover cache; an item without a cover answers 404 and the view draws
// its own placeholder.
const cover = itemId => (itemId ? 'api/items/' + itemId + '/cover?width=480' : '');

// Why a read failed, for the view: `auth` (the key was refused), `format` (not
// Audiobookshelf's JSON, such as a proxy's sign-in page), or `unreachable`.
class ReadError extends Error {
  constructor(kind, message, status) { super(message); this.kind = kind; this.status = status; }
}
const problem = error => ({kind: error?.kind || 'unreachable', message: str(String(error?.message || error), 200)});

async function get(path) {
  let response;
  try {
    response = await fetch(base + path, {headers: {accept: 'application/json'}});
  } catch (error) {
    throw new ReadError('unreachable', 'Audiobookshelf didn’t answer. ' + str(String(error?.message || error), 120));
  }
  if (response.status === 401) {
    throw new ReadError('auth', 'Audiobookshelf refused the API key (HTTP 401). It may have expired or been turned off in Settings → API Keys.', 401);
  }
  if (!response.ok) throw new ReadError('unreachable', 'Audiobookshelf answered HTTP ' + response.status + '.', response.status);
  const text = await response.text();
  if (/^\s*</.test(text)) {
    throw new ReadError('format', 'The address answered with a web page, not Audiobookshelf’s API. Check the address and port.');
  }
  try { return JSON.parse(text); } catch {
    throw new ReadError('format', 'The address answered with something that isn’t Audiobookshelf’s API. Check the address.');
  }
}

// A book's or podcast's name and author, from a library item's minified media.
function itemTitles(item) {
  const media = obj(item.media), meta = obj(media.metadata);
  const podcast = str(item.mediaType) === 'podcast';
  return {
    kind: podcast ? 'podcast' : 'book',
    title: str(meta.title, 160) || (podcast ? 'Podcast' : 'Untitled'),
    author: str(podcast ? meta.author : meta.authorName, 160),
    narrator: podcast ? '' : str(meta.narratorName, 160),
    series: podcast ? '' : str(meta.seriesName, 160),
  };
}

// --- Open sessions ---------------------------------------------------------------------

// What a player is called, as Audiobookshelf's Sessions page names it: the app and the
// device, never its address or ID.
function device(info) {
  const d = obj(info);
  const client = str(d.clientName, 60);
  const machine = str(d.deviceName, 60) || [str(d.manufacturer, 40), str(d.model, 40)].filter(Boolean).join(' ');
  const browser = str(d.browserName, 40), os = str(d.osName, 40);
  const where = machine || [browser, os].filter(Boolean).join(' on ');
  return [client, where].filter(Boolean).join(' · ').slice(0, 120);
}

// Audiobookshelf's play methods (server/utils/constants.js PlayMethod).
const METHODS = {0: 'directplay', 1: 'directstream', 2: 'transcode', 3: 'local'};

// The chapter a position falls in, and how many there are. Only that chapter is kept: a
// book can have hundreds.
function chapterAt(chapters, at) {
  const all = list(chapters).map(c => ({title: str(c.title, 160), start: num(c.start) ?? 0, end: num(c.end) ?? 0}))
    .filter(c => c.end > c.start).sort((a, b) => a.start - b.start);
  if (!all.length) return null;
  const index = all.findIndex(c => at >= c.start && at < c.end);
  const i = index === -1 ? (at >= all[all.length - 1].end ? all.length - 1 : 0) : index;
  return {index: i + 1, count: all.length, title: all[i].title || 'Chapter ' + (i + 1), start: all[i].start, end: all[i].end};
}

function sessionItem(s, users) {
  const meta = obj(s.mediaMetadata);
  const podcast = str(s.mediaType) === 'podcast';
  const itemId = id(s.libraryItemId);
  const position = Math.max(0, num(s.currentTime) ?? 0);
  const duration = pos(s.duration);
  const user = obj(s.user);
  return {
    id: str(s.id, 80) || itemId,
    itemId, episodeId: id(s.episodeId), libraryId: id(s.libraryId),
    kind: podcast ? 'podcast' : 'book',
    // A podcast session's display title is the episode; its show is the metadata's title.
    title: podcast ? str(meta.title, 160) || str(s.displayTitle, 160) || 'Podcast' : str(s.displayTitle, 160) || str(meta.title, 160) || 'Untitled',
    episode: podcast ? str(s.displayTitle, 160) : '',
    author: str(s.displayAuthor, 160) || str(podcast ? meta.author : meta.authorName, 160),
    narrator: podcast ? '' : str(meta.narratorName, 160),
    cover: cover(itemId),
    duration, position: duration ? Math.min(position, duration) : position,
    chapter: chapterAt(s.chapters, position),
    method: METHODS[num(s.playMethod)] || 'directplay',
    player: str(s.mediaPlayer, 40),
    device: device(s.deviceInfo),
    user: str(user.username, 80) || users.get(str(s.userId, 80)) || '',
    listened: pos(s.timeListening),
    started: pos(s.startedAt),
    updated: pos(s.updatedAt),
  };
}

// Playing, paused, or left open and forgotten, from how long ago the client last synced.
function stateOf(updated, now) {
  const age = now - updated;
  return age <= PLAYING_WITHIN ? 'playing' : 'paused';
}

function parseSessions(reply, now) {
  const r = obj(reply);
  // api/sessions/open: {sessions: [{…, user}]}. api/users/online: {usersOnline, openSessions}.
  const raw = list(r.sessions).length || !r.openSessions ? list(r.sessions) : list(r.openSessions);
  const users = new Map(list(r.usersOnline).map(u => [str(u.id, 80), str(u.username, 80)]));
  return raw.map(s => sessionItem(s, users))
    .filter(s => s.itemId && s.updated && now - s.updated < SESSION_GONE)
    .map(s => ({...s, state: stateOf(s.updated, now)}))
    .sort((a, b) => (a.state === b.state ? b.updated - a.updated : a.state === 'playing' ? -1 : 1))
    .slice(0, MAX_SESSIONS);
}

// --- Continue Listening ------------------------------------------------------------------

const progressKey = (itemId, episodeId) => itemId + '/' + (episodeId || '');

function progressItem(item, positions) {
  const itemId = id(item.id);
  const t = itemTitles(item);
  const episode = obj(item.recentEpisode);
  const episodeId = id(episode.id);
  const p = positions.get(progressKey(itemId, episodeId)) || {};
  const duration = pos(p.duration) || pos(episode.duration) || pos(obj(item.media).duration);
  const position = Math.max(0, num(p.currentTime) ?? 0);
  const progress = num(p.progress);
  return {
    id: progressKey(itemId, episodeId), itemId, episodeId, libraryId: id(item.libraryId), ...t,
    episode: t.kind === 'podcast' ? str(episode.title, 160) : '',
    cover: cover(itemId),
    duration, position,
    progress: progress !== null ? Math.max(0, Math.min(1, progress)) : duration ? Math.min(1, position / duration) : 0,
    updated: pos(p.lastUpdate) || pos(item.progressLastUpdate),
  };
}

function parseProgress(inProgress, all) {
  const positions = new Map(list(obj(all).mediaProgress).map(p => [progressKey(id(p.libraryItemId), id(p.episodeId)), p]));
  const finished = list(obj(all).mediaProgress).filter(p => p.isFinished === true).length;
  const items = list(obj(inProgress).libraryItems).filter(i => id(i.id))
    .map(i => progressItem(i, positions))
    .sort((a, b) => b.updated - a.updated).slice(0, PROGRESS_SIZE);
  return {items, finished: all ? finished : null};
}

// --- Newest books and episodes -----------------------------------------------------------

function recentBook(item, libraryId) {
  const itemId = id(item.id);
  return {id: itemId, itemId, episodeId: '', libraryId, ...itemTitles(item), episode: '', cover: cover(itemId),
    duration: pos(obj(item.media).duration), added: pos(item.addedAt)};
}

function recentEpisode(ep, libraryId) {
  const itemId = id(ep.libraryItemId);
  const show = obj(obj(ep.podcast).metadata);
  return {id: progressKey(itemId, id(ep.id)), itemId, episodeId: id(ep.id), libraryId, kind: 'podcast',
    title: str(show.title, 160) || 'Podcast', author: str(show.author, 160), narrator: '', series: '',
    episode: str(ep.title, 160) || 'Episode', cover: cover(itemId),
    duration: pos(ep.duration) || pos(obj(ep.audioFile).duration), added: pos(ep.publishedAt) || pos(ep.addedAt)};
}

// --- Listening by day --------------------------------------------------------------------

// A local date as Audiobookshelf writes it in listening sessions: YYYY-MM-DD.
const day = ms => { const d = new Date(ms); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

function parseListening(reply, now) {
  const r = obj(reply), days = obj(r.days);
  const week = [];
  for (let i = 6; i >= 0; i--) {
    const date = day(now - i * 86400000);
    week.push({date, seconds: pos(days[date])});
  }
  // Days in a row with some listening, up to today (or yesterday, before today's first).
  let streak = 0;
  for (let i = pos(days[day(now)]) > 0 ? 0 : 1; i < 3660 && pos(days[day(now - i * 86400000)]) > 0; i++) streak++;
  return {
    today: pos(r.today),
    total: pos(r.totalTime),
    week,
    days: Object.values(days).filter(v => pos(v) > 0).length,
    streak,
  };
}

// --- Where each book last played ---------------------------------------------------------

const DEVICE_SESSIONS = 60;
// Audiobookshelf answers newest first; the first session per book or episode wins. A session
// this widget opened is named for Dashledge, not the Mac's model.
function parseDevices(reply) {
  const byItem = {};
  for (const x of list(obj(reply).sessions)) {
    const key = progressKey(id(x.libraryItemId), id(x.episodeId));
    if (!id(x.libraryItemId) || byItem[key]) continue;
    const info = obj(x.deviceInfo);
    const name = str(info.clientName, 60) === 'Dashledge' ? 'Dashledge' : device(info);
    if (name) byItem[key] = {device: name, at: pos(x.updatedAt)};
    if (Object.keys(byItem).length >= PROGRESS_SIZE * 4) break;
  }
  return byItem;
}

// --- State -------------------------------------------------------------------------------

// After `failures` failures in a row: 10 s, 30 s, 1, 2, then 5 minutes.
const retryDelay = failures => [10, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1] * 1000;

const section = () => ({at: 0, error: null, failures: 0, next: 0, busy: false});
const state = {
  server: Object.assign(section(), {version: ''}),
  libraries: Object.assign(section(), {items: []}),
  stats: Object.assign(section(), {byLibrary: {}}),
  live: Object.assign(section(), {items: [], scope: '', route: 'api/sessions/open'}),
  progress: Object.assign(section(), {items: [], finished: null}),
  recent: Object.assign(section(), {byLibrary: {}}),
  listening: Object.assign(section(), {today: 0, total: 0, week: [], days: 0, streak: 0}),
  devices: Object.assign(section(), {byItem: {}}),
};
// Sections that read per library wait for the library list.
const NEEDS_LIBRARIES = new Set(['stats', 'recent']);

// Shown after a restart until the first reads come back, so the view isn't blank.
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  for (const [name, fields] of Object.entries({server: ['version'], libraries: ['items'], stats: ['byLibrary'], live: ['items', 'scope'],
    progress: ['items', 'finished'], recent: ['byLibrary'], listening: ['today', 'total', 'week', 'days', 'streak'], devices: ['byItem']})) {
    const s = saved[name];
    if (!s || typeof s !== 'object') continue;
    for (const f of fields) if (s[f] !== undefined) state[name][f] = s[f];
    state[name].at = num(s.at) ?? 0;
  }
}

function libraryView() {
  const stats = state.stats.byLibrary, recent = state.recent.byLibrary;
  return state.libraries.items.map(l => ({...l, stats: stats[l.id] || null, recent: recent[l.id] || []}));
}

function snapshot() {
  const out = {connected: Boolean(connection)};
  const pick = (name, fields) => {
    const s = state[name], o = {at: s.at, error: s.error};
    for (const f of fields) o[f] = s[f];
    return o;
  };
  out.server = pick('server', ['version']);
  out.libraries = {items: libraryView(), at: state.libraries.at, error: state.libraries.error,
    statsAt: state.stats.at, statsError: state.stats.error, recentAt: state.recent.at, recentError: state.recent.error};
  out.live = pick('live', ['items', 'scope']);
  out.progress = pick('progress', ['items', 'finished']);
  // Where each book last played, from the newest listening sessions.
  const where = state.devices.byItem;
  out.progress.items = out.progress.items.map(i => (where[i.id] ? {...i, lastDevice: where[i.id].device, lastAt: where[i.id].at} : i));
  out.listening = pick('listening', ['today', 'total', 'week', 'days', 'streak']);
  return out;
}

const publish = () => dashledge.emit(snapshot());

function remember() {
  const keep = {};
  for (const [name, s] of Object.entries(state)) {
    const {error, failures, next, busy, route, ...rest} = s;
    keep[name] = rest;
  }
  dashledge.storage.set('last', keep);
}

// Without open sessions: the key's own items whose position moved in the last 90 seconds.
function selfLive(now) {
  return state.progress.items.filter(i => i.updated && now - i.updated <= SELF_LIVE_WITHIN).map(i => ({
    id: 'self-' + i.id, itemId: i.itemId, episodeId: i.episodeId, libraryId: i.libraryId, kind: i.kind,
    title: i.title, episode: i.episode, author: i.author, narrator: i.narrator, cover: i.cover,
    duration: i.duration, position: i.position, chapter: null, method: '', player: '', device: '', user: '',
    listened: 0, started: 0, updated: i.updated, state: 'playing',
  }));
}

const readers = {
  async server() {
    state.server.version = str(obj(await get('status')).serverVersion, 40);
    return SERVER_EVERY;
  },
  async libraries() {
    const reply = obj(await get('api/libraries'));
    const items = list(reply.libraries).map(l => ({id: id(l.id), name: str(l.name, 80) || 'Library',
      type: str(l.mediaType) === 'podcast' ? 'podcast' : 'book', order: num(l.displayOrder) ?? 0}))
      .filter(l => l.id).sort((a, b) => a.order - b.order).slice(0, MAX_LIBRARIES)
      .map(({order, ...l}) => l);
    const known = new Set(state.libraries.items.map(l => l.id));
    state.libraries.items = items;
    // A library that just appeared is read now, not at the next round.
    if (items.some(l => !known.has(l.id))) { state.stats.next = 0; state.recent.next = 0; }
    return LIBRARIES_EVERY;
  },
  async stats() {
    const byLibrary = {};
    let failure = null;
    await Promise.all(state.libraries.items.map(async l => {
      try {
        const s = obj(await get('api/libraries/' + l.id + '/stats'));
        byLibrary[l.id] = {items: pos(s.totalItems), authors: pos(s.totalAuthors), genres: pos(s.totalGenres),
          duration: pos(s.totalDuration), size: pos(s.totalSize), tracks: pos(s.numAudioTracks)};
      } catch (error) {
        failure = failure || error;
        if (state.stats.byLibrary[l.id]) byLibrary[l.id] = state.stats.byLibrary[l.id];
      }
    }));
    state.stats.byLibrary = byLibrary;
    if (failure) throw failure;
    return STATS_EVERY;
  },
  async recent() {
    const byLibrary = {};
    let failure = null;
    await Promise.all(state.libraries.items.map(async l => {
      try {
        if (l.type === 'podcast') {
          const r = obj(await get('api/libraries/' + l.id + '/recent-episodes?limit=' + RECENT_SIZE + '&page=0'));
          byLibrary[l.id] = list(r.episodes).map(e => recentEpisode(e, l.id)).filter(e => e.itemId).slice(0, RECENT_SIZE);
        } else {
          const r = obj(await get('api/libraries/' + l.id + '/items?sort=addedAt&desc=1&limit=' + RECENT_SIZE + '&page=0&minified=1'));
          byLibrary[l.id] = list(r.results).map(i => recentBook(i, l.id)).filter(i => i.itemId).slice(0, RECENT_SIZE);
        }
      } catch (error) {
        failure = failure || error;
        byLibrary[l.id] = state.recent.byLibrary[l.id] || [];
      }
    }));
    state.recent.byLibrary = byLibrary;
    if (failure) throw failure;
    return RECENT_EVERY;
  },
  async live() {
    const now = Date.now();
    const live = state.live;
    try {
      live.items = parseSessions(await get(live.route), now).map(i => ({...i, local: Boolean(playback?.session && i.id === playback.session)}));
      live.scope = 'all';
    } catch (error) {
      // Not an admin: api/sessions/open answers 404 (older servers lack it, too), and
      // api/users/online answers 403. Fall back to the key's own progress.
      if (error?.status === 404 && live.route === 'api/sessions/open') {
        live.route = 'api/users/online';
        return 0;
      }
      if (error?.status === 403 || error?.status === 404) {
        live.route = 'api/sessions/open';
        live.scope = 'self';
        live.items = selfLive(now);
        return LIVE_DENIED_EVERY;
      }
      throw error;
    }
    return live.items.some(s => s.state === 'playing') ? LIVE_ACTIVE_EVERY : LIVE_IDLE_EVERY;
  },
  async progress() {
    const [inProgress, all] = await Promise.all([
      get('api/me/items-in-progress?limit=' + PROGRESS_SIZE),
      // Older servers have no api/me/progress: positions then come from each item alone.
      get('api/me/progress').catch(error => { if (error?.status === 404) return null; throw error; }),
    ]);
    let positions = all;
    if (!positions) {
      const items = list(obj(inProgress).libraryItems).slice(0, PROGRESS_SIZE);
      const each = await Promise.all(items.map(i => {
        const itemId = id(i.id), episodeId = id(obj(i.recentEpisode).id);
        if (!itemId) return null;
        return get('api/me/progress/' + itemId + (episodeId ? '/' + episodeId : '')).catch(() => null);
      }));
      positions = {mediaProgress: each.filter(Boolean)};
    }
    const parsed = parseProgress(inProgress, positions);
    state.progress.items = parsed.items;
    if (all) state.progress.finished = parsed.finished;
    // A key that can't see open sessions follows its own progress as it moves.
    if (state.live.scope === 'self') { state.live.items = selfLive(Date.now()); state.live.at = Date.now(); }
    return PROGRESS_EVERY;
  },
  async listening() {
    Object.assign(state.listening, parseListening(await get('api/me/listening-stats'), Date.now()));
    return LISTENING_EVERY;
  },
  async devices() {
    state.devices.byItem = parseDevices(await get('api/me/listening-sessions?itemsPerPage=' + DEVICE_SESSIONS + '&page=0'));
    return LISTENING_EVERY;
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
  for (const name of Object.keys(state)) {
    const s = state[name];
    if (s.busy || s.next > now) continue;
    if (NEEDS_LIBRARIES.has(name) && !state.libraries.at) continue;
    read(name);
  }
}

// --- Playing on this Mac ------------------------------------------------------------------

// Who Audiobookshelf's Sessions page says is listening when this Mac plays.
const PLAYER = {clientName: 'Dashledge', clientVersion: '1.1.0', manufacturer: 'Apple', model: 'Mac'};
// What Dashledge's player streams as it is (direct play). Anything else, Audiobookshelf
// converts as it plays (HLS, through `stream`), as its own apps ask it to.
const DIRECT = ['audio/mpeg', 'audio/mp3', 'audio/mp4', 'audio/x-m4a', 'audio/x-m4b', 'audio/aac', 'audio/x-aac', 'audio/flac', 'audio/x-flac',
  'audio/ogg', 'audio/opus', 'audio/wav', 'audio/x-wav'];
const low = v => str(v, 60).toLowerCase();
// v2.38.0 writes contentUrl as /api/items/:id/file/:ino; a base path in front is dropped,
// since the manifest's media route already sits under the connection's address.
const FILE = /(?:^|\/)(api\/items\/[A-Za-z0-9_-]{1,64}\/file\/\d{1,20})$/;
// Audiobookshelf's converted stream for a session: /hls/<session>/output.m3u8.
const HLS = /(?:^|\/)(hls\/[A-Za-z0-9_-]{1,64}\/[A-Za-z0-9_.-]{1,64}\.m3u8)$/;
// Files Dashledge's player plays as they are, by extension and codec. A Matroska container
// (whatever its extension says) and other codecs are converted instead.
const PLAIN_EXT = ['.mp3', '.m4a', '.m4b', '.mp4', '.aac', '.flac', '.ogg', '.oga', '.opus', '.wav'];
const PLAIN_CODEC = /^(mp3|aac|alac|flac|opus|vorbis|pcm_[a-z0-9]+)$/;
function plain(t, file) {
  const ext = low(obj(t.metadata).ext || obj(file?.metadata).ext), codec = low(t.codec || file?.codec), format = low(file?.format);
  if (/matroska|webm/.test(format)) return false;
  return (!ext || PLAIN_EXT.includes(ext)) && (!codec || PLAIN_CODEC.test(codec));
}
const playKey = (itemId, episodeId) => itemId + '/' + (episodeId || '');
const fromKey = key => { const [itemId, episodeId] = String(key || '').split('/'); return id(itemId) ? {itemId: id(itemId), episodeId: id(episodeId)} : null; };

async function send(path, method, body) {
  let response;
  try {
    response = await fetch(base + path, {method, headers: {accept: 'application/json', 'content-type': 'application/json'}, body: JSON.stringify(body ?? {})});
  } catch (error) {
    throw new ReadError('unreachable', 'Audiobookshelf didn’t answer. ' + str(String(error?.message || error), 120));
  }
  if (response.status === 401) throw new ReadError('auth', 'Audiobookshelf refused the API key (HTTP 401).', 401);
  if (!response.ok) throw new ReadError('unreachable', 'Audiobookshelf answered HTTP ' + response.status + '.', response.status);
  const text = await response.text();
  try { return text ? JSON.parse(text) : {}; } catch { return {}; }
}

// A track Dashledge's player may stream: under the manifest's media route, with a length.
const track = (contentUrl, duration, mime) => {
  const path = str(contentUrl, 300).match(FILE)?.[1];
  return path && pos(duration) ? {path, duration: pos(duration), direct: !mime || DIRECT.includes(low(mime))} : null;
};

// Tracks, chapters and where to start, for a book or one podcast episode.
dashledge.onCommand('prepare', async args => {
  const itemId = id(args?.itemId), episodeId = id(args?.episodeId);
  if (!itemId) throw new Error('No item to play.');
  const item = obj(await get('api/items/' + itemId + '?expanded=1'));
  const media = obj(item.media), meta = obj(media.metadata);
  const podcast = str(item.mediaType) === 'podcast';
  let tracks, chapters, title, artist, album = '', convert = false;
  if (podcast) {
    const ep = list(media.episodes).find(e => id(e.id) === episodeId);
    if (!ep) throw new Error('That episode isn’t on the server any more.');
    const t = obj(ep.audioTrack);
    tracks = [track(t.contentUrl, t.duration || ep.duration, t.mimeType)];
    convert = !plain(t, obj(ep.audioFile));
    chapters = list(ep.chapters);
    title = str(ep.title, 200) || 'Episode';
    artist = str(meta.author, 200);
    album = str(meta.title, 200);
  } else {
    const files = new Map(list(media.audioFiles).map(f => [str(f.ino, 30), f]));
    const sorted = list(media.tracks).sort((a, b) => (num(a.startOffset) ?? 0) - (num(b.startOffset) ?? 0));
    tracks = sorted.map(t => track(t.contentUrl, t.duration, t.mimeType));
    convert = sorted.some(t => !plain(t, files.get(str(t.contentUrl, 300).match(/(\d{1,20})$/)?.[1])));
    chapters = list(media.chapters);
    title = str(meta.title, 200) || 'Untitled';
    artist = str(meta.authorName, 200) || list(meta.authors).map(a => str(a.name, 80)).filter(Boolean).join(', ');
    album = str(meta.seriesName, 200);
  }
  if (!tracks.length || tracks.some(t => !t)) throw new Error('This item has no audio Dashledge can stream.');
  if (tracks.length > 512) throw new Error('This book has more than 512 audio files.');
  if (tracks.some(t => !t.direct)) convert = true;
  const duration = tracks.reduce((sum, t) => sum + t.duration, 0);
  let position = 0, updated = 0;
  try {
    const progress = obj(await get('api/me/progress/' + itemId + (episodeId ? '/' + episodeId : '')));
    if (progress.isFinished !== true) position = Math.min(pos(progress.currentTime), duration);
    updated = pos(progress.lastUpdate);
  } catch (error) {
    if (error?.status !== 404) throw error;
  }
  return {
    key: playKey(itemId, episodeId), position, duration, updated, convert, about: podcast ? null : about(item),
    readAlong: podcast ? false : transcripts(item).length > 0,
    tracks: tracks.map(({path, duration: d}) => ({path, duration: d})),
    meta: {title, artist, album, chapters: chapters.slice(0, 2000).map(c => ({start: num(c.start) ?? 0, end: num(c.end) ?? 0, title: str(c.title, 160)})).filter(c => c.end > c.start)},
  };
});

// A book's series, first author and narrator, for "more like this".
function about(item) {
  const meta = obj(obj(item.media).metadata);
  const series = list(meta.series).map(x => ({id: id(x.id), name: str(x.name, 160), sequence: str(x.sequence, 16)})).find(x => x.id && x.name) || null;
  const author = list(meta.authors).map(a => ({id: id(a.id), name: str(a.name, 160)})).find(a => a.id && a.name) || null;
  const narrator = list(meta.narrators).map(n => str(n, 160)).find(Boolean) || str(meta.narratorName, 160).split(',')[0].trim() || '';
  const year = str(meta.publishedYear, 8).match(/^\d{3,4}$/)?.[0] || '';
  const genres = (Array.isArray(meta.genres) ? meta.genres : []).map(g => str(g, 40)).filter(Boolean).slice(0, 3);
  return {libraryId: id(item.libraryId), series, author, narrator: narrator || null, year, genres,
    publisher: str(meta.publisher, 80), description: plainText(meta.description, 1600)};
}

// A description as plain text: Audiobookshelf stores what the metadata source gave, often
// HTML. Tags become breaks or spaces and the few entities sources use are decoded; the view
// sets the result as text, never as markup.
const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', mdash: '—', ndash: '–', hellip: '…'};
function plainText(v, max) {
  if (typeof v !== 'string') return '';
  return v.slice(0, max * 4)
    .replace(/<(script|style)\b[\s\S]*?(<\/\1\s*>|$)/gi, ' ')
    .replace(/<\s*(br|\/p|\/div|\/li|\/h\d)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#\d{1,6}|#x[0-9a-f]{1,6}|[a-z]{2,8});/gi, (m, e) => {
      if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 31 && n < 0x110000 && !(n >= 0xd800 && n < 0xe000) ? String.fromCodePoint(n) : ' ';
    })
    .replace(/[ \t\r\f\v]+/g, ' ').replace(/ *\n[ \n]*/g, '\n\n').trim().slice(0, max);
}

// The Audiobookshelf session for what this Mac plays, kept so a restart can still close it:
// {key, session, listened (seconds not yet synced), position, duration}.
let playback = dashledge.storage.get('playback') || null;
let opening = null;
const keepPlayback = () => dashledge.storage.set('playback', playback);

// A session Audiobookshelf converts as it plays (HLS), for a file Dashledge can't play as
// it is. Opened at the tap, since it starts the server converting; this Mac's playback then
// reports to it like any other session, and closing it stops the conversion.
dashledge.onCommand('stream', async args => {
  const itemId = id(args?.itemId), episodeId = id(args?.episodeId);
  if (!itemId) throw new Error('No item to play.');
  const key = playKey(itemId, episodeId);
  if (playback?.session) {
    try { await sync('close'); } catch {}
    playback = null;
  }
  const reply = obj(await send('api/items/' + itemId + '/play' + (episodeId ? '/' + episodeId : ''), 'POST', {
    deviceInfo: PLAYER, mediaPlayer: 'Dashledge', forceDirectPlay: false, forceTranscode: true, supportedMimeTypes: [], startTime: pos(args?.position),
  }));
  const session = str(reply.id, 80);
  const tracks = list(reply.audioTracks).map(t => ({path: str(t.contentUrl, 300).match(HLS)?.[1], duration: pos(t.duration) || pos(reply.duration)}));
  if (!session || tracks.length !== 1 || !tracks[0].path) {
    if (session) { try { await send('api/session/' + session + '/close', 'POST', {}); } catch {} }
    throw new Error('Audiobookshelf didn’t start converting this book.');
  }
  const duration = pos(reply.duration) || tracks[0].duration;
  playback = {key, session, listened: 0, position: pos(reply.currentTime), duration};
  keepPlayback();
  return {key, tracks, position: pos(reply.currentTime), duration};
});

async function openSession(key, position, duration) {
  const at = fromKey(key);
  const reply = obj(await send('api/items/' + at.itemId + '/play' + (at.episodeId ? '/' + at.episodeId : ''), 'POST', {
    deviceInfo: PLAYER, mediaPlayer: 'Dashledge', forceDirectPlay: true, forceTranscode: false, supportedMimeTypes: DIRECT, startTime: position,
  }));
  const session = str(reply.id, 80);
  if (!session) throw new Error('Audiobookshelf didn’t open a playback session.');
  playback = {key, session, listened: playback?.key === key ? playback.listened : 0, position, duration};
  keepPlayback();
}

async function sync(path) {
  const {session, listened, position, duration} = playback;
  try {
    await send('api/session/' + session + '/' + path, 'POST', {currentTime: position, timeListening: Math.round(listened * 1000) / 1000, duration});
    playback.listened = 0;
  } catch (error) {
    // The server forgot the session (it restarted, or closed it as stale): open a new one next time.
    if (error?.status === 404) playback.session = '';
    throw error;
  } finally {
    keepPlayback();
  }
}

// What Dashledge's player is doing with this package's audio.
dashledge.onAudio?.(async audio => {
  const key = str(audio?.key, 200);
  if (!fromKey(key)) return;
  const status = str(audio.status, 16);
  if (playback && playback.key !== key && playback.session) {
    // Another book took over: close the old session where it stopped.
    const old = playback;
    try { await sync('close'); } catch {}
    if (playback === old) playback = null;
  }
  if (!playback || playback.key !== key) playback = {key, session: '', listened: 0, position: 0, duration: 0};
  playback.listened += Math.min(pos(audio.listened), 300);
  playback.position = pos(audio.position);
  playback.duration = pos(audio.duration) || playback.duration;
  keepPlayback();
  // An error ends it too: Dashledge lets the connector go once its audio is idle.
  const finished = status === 'ended' || status === 'stopped' || status === 'error';
  try {
    if (!playback.session) {
      if (finished && !playback.listened) { playback = null; keepPlayback(); return; }
      // Loading, or paused before a second was heard: nothing to tell Audiobookshelf yet.
      if (!finished && status !== 'playing' && !playback.listened) return;
      opening = opening || openSession(key, playback.position, playback.duration).finally(() => { opening = null; });
      await opening;
    }
    await sync(finished ? 'close' : 'sync');
    if (finished) { playback = null; keepPlayback(); }
  } catch {
    // Unsynced time stays in `listened` and goes with the next report.
  }
  // Continue Listening and the open sessions move with it.
  state_now();
});
const state_now = () => { state.progress.next = 0; state.live.next = 0; state.devices.next = 0; due(); };

// A bookmark at a point in the book, as Audiobookshelf's player saves them.
dashledge.onCommand('bookmark', async args => {
  const itemId = id(args?.itemId);
  const time = pos(args?.time);
  if (!itemId) throw new Error('No item.');
  await send('api/me/item/' + itemId + '/bookmark', 'POST', {time: Math.floor(time), title: str(args?.title, 120) || 'Bookmark'});
  return {ok: true};
});

// Mark a book or episode finished.
dashledge.onCommand('finish', async args => {
  const itemId = id(args?.itemId), episodeId = id(args?.episodeId);
  if (!itemId) throw new Error('No item.');
  await send('api/me/progress/' + itemId + (episodeId ? '/' + episodeId : ''), 'PATCH', {isFinished: true});
  state_now();
  return {ok: true};
});

// A book library's books, a page at a time by title, or the ones matching a search, as
// Audiobookshelf's Library and search show them. Podcast libraries list their shows' newest
// episodes on the shelves instead, so only book libraries browse here.
const BROWSE_PAGE = 48;
dashledge.onCommand('browse', async args => {
  const libraryId = id(args?.libraryId);
  if (!libraryId) throw new Error('No library to browse.');
  const query = str(args?.query, 100);
  if (query) {
    const reply = obj(await get('api/libraries/' + libraryId + '/search?limit=24&q=' + encodeURIComponent(query)));
    const items = list(reply.book).map(b => obj(b.libraryItem)).filter(i => id(i.id) && str(i.mediaType) !== 'podcast')
      .map(i => recentBook(i, libraryId));
    return {items, total: items.length, page: 0, more: false};
  }
  const page = Math.max(0, Math.min(10000, Math.floor(num(args?.page) ?? 0)));
  const reply = obj(await get('api/libraries/' + libraryId + '/items?minified=1&sort=media.metadata.title&limit=' + BROWSE_PAGE + '&page=' + page));
  const items = list(reply.results).filter(i => id(i.id) && str(i.mediaType) !== 'podcast').map(i => recentBook(i, libraryId));
  const total = pos(reply.total);
  return {items, total, page, more: (page + 1) * BROWSE_PAGE < total};
});

// Books in the same series (by sequence), by the same author, or read by the same narrator,
// as Audiobookshelf's library filters find them.
// Base64 of the UTF-8 text, as Audiobookshelf's filters take it (the connector has no btoa).
function b64(text) {
  const bytes = [];
  for (const ch of String(text)) {
    let c = ch.codePointAt(0);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += A[(n >> 18) & 63] + A[(n >> 12) & 63] + (i + 1 < bytes.length ? A[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? A[n & 63] : '=');
  }
  return out;
}
const seq = v => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : Infinity; };
const BY = {series: 'series.', author: 'authors.', narrator: 'narrators.'};
// A library's books in one series (by sequence), by one author, or read by one narrator.
// Audiobookshelf puts a filtered book's place in the series on the item itself.
async function booksBy(libraryId, by, target) {
  const filter = BY[by] + b64(target.id);
  const reply = obj(await get('api/libraries/' + libraryId + '/items?minified=1&limit=200&sort=' + (by === 'series' ? 'sequence' : 'media.metadata.title')
    + '&filter=' + encodeURIComponent(filter)));
  let items = list(reply.results).filter(i => id(i.id) && str(i.mediaType) !== 'podcast').map(i => {
    const row = recentBook(i, libraryId);
    if (by === 'series') {
      const meta = obj(obj(i.media).metadata);
      const named = str(meta.seriesName, 400).match(new RegExp(target.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' #([\\d.,]+)'));
      row.sequence = str(obj(i.series).sequence, 16) || str(obj(meta.series).sequence, 16) || (named ? named[1] : '');
    }
    return row;
  });
  if (by === 'series') items = items.sort((x, y) => seq(x.sequence) - seq(y.sequence));
  const label = by === 'series' ? target.name : by === 'author' ? 'By ' + target.name : 'Read by ' + target.name;
  return {label: str(label, 180), name: str(target.name, 160), by, items};
}
async function related(itemId, by) {
  const item = obj(await get('api/items/' + itemId + '?expanded=1'));
  const a = about(item);
  if (!a.libraryId) throw new Error('No library for that book.');
  const target = by === 'series' ? a.series : by === 'author' ? a.author : by === 'narrator' && a.narrator ? {id: a.narrator, name: a.narrator} : null;
  if (!target) return {label: '', items: []};
  return booksBy(a.libraryId, by, target);
}
dashledge.onCommand('related', async args => {
  const itemId = id(args?.itemId), by = str(args?.by, 16);
  if (!itemId || !['series', 'author', 'narrator'].includes(by)) throw new Error('No book to start from.');
  return related(itemId, by);
});
// The books of one series or author, by its ID, as the Series and Authors pages open them.
dashledge.onCommand('books', async args => {
  const libraryId = id(args?.libraryId), by = str(args?.by, 16), target = id(args?.id);
  if (!libraryId || !target || !['series', 'author'].includes(by)) throw new Error('No series or author.');
  return booksBy(libraryId, by, {id: target, name: str(args?.name, 160)});
});

// A book library's series, a page at a time by name: each with its book count, length and
// its first books' covers, as Audiobookshelf's Series page shows them.
const SERIES_PAGE = 36;
dashledge.onCommand('series', async args => {
  const libraryId = id(args?.libraryId);
  if (!libraryId) throw new Error('No library.');
  const page = Math.max(0, Math.min(10000, Math.floor(num(args?.page) ?? 0)));
  const reply = obj(await get('api/libraries/' + libraryId + '/series?minified=1&sort=name&limit=' + SERIES_PAGE + '&page=' + page));
  const items = list(reply.results).filter(x => id(x.id)).map(x => {
    const books = list(x.books).filter(b => id(b.id));
    return {id: id(x.id), libraryId, name: str(x.name, 160) || 'Series', count: books.length,
      duration: pos(x.totalDuration) || books.reduce((sum, b) => sum + pos(obj(b.media).duration), 0),
      covers: books.slice(0, 4).map(b => cover(id(b.id))), first: books[0] ? recentBook(books[0], libraryId) : null};
  });
  const total = pos(reply.total);
  return {items, total, page, more: (page + 1) * SERIES_PAGE < total};
});

// A book library's authors, a page at a time by name, with their book counts and portraits.
// Audiobookshelf keeps a portrait's file path on the author; only whether there is one
// leaves this file, as the image route the manifest declares.
const AUTHORS_PAGE = 60;
dashledge.onCommand('authors', async args => {
  const libraryId = id(args?.libraryId);
  if (!libraryId) throw new Error('No library.');
  const page = Math.max(0, Math.min(10000, Math.floor(num(args?.page) ?? 0)));
  const reply = obj(await get('api/libraries/' + libraryId + '/authors?sort=name&limit=' + AUTHORS_PAGE + '&page=' + page));
  const items = list(reply.results).filter(a => id(a.id)).map(a => ({id: id(a.id), libraryId, name: str(a.name, 160) || 'Unknown author',
    books: pos(a.numBooks), image: a.imagePath ? 'api/authors/' + id(a.id) + '/image?width=320' : ''}));
  const total = pos(reply.total);
  return {items, total, page, more: (page + 1) * AUTHORS_PAGE < total};
});

// The next book in a finished book's series, if there is one.
dashledge.onCommand('nextInSeries', async args => {
  const itemId = id(args?.itemId);
  if (!itemId) throw new Error('No book.');
  const {label, items} = await related(itemId, 'series');
  const at = items.findIndex(i => i.itemId === itemId);
  const next = at >= 0 ? items[at + 1] : null;
  return next ? {series: label, item: next} : null;
});

// The listener's bookmarks in one book, by time; rename and remove them.
dashledge.onCommand('bookmarks', async args => {
  const itemId = id(args?.itemId);
  if (!itemId) throw new Error('No item.');
  const reply = obj(await get('api/me/bookmarks/' + itemId));
  return list(reply.bookmarks).filter(b => id(b.libraryItemId) === itemId)
    .map(b => ({time: pos(b.time), title: str(b.title, 160) || 'Bookmark', created: pos(b.createdAt)}))
    .sort((x, y) => x.time - y.time).slice(0, 500);
});
dashledge.onCommand('renameBookmark', async args => {
  const itemId = id(args?.itemId), title = str(args?.title, 120);
  if (!itemId || !title) throw new Error('No bookmark.');
  await send('api/me/item/' + itemId + '/bookmark', 'PATCH', {time: Math.floor(pos(args?.time)), title});
  return {ok: true};
});
dashledge.onCommand('removeBookmark', async args => {
  const itemId = id(args?.itemId);
  if (!itemId) throw new Error('No bookmark.');
  await send('api/me/item/' + itemId + '/bookmark/' + Math.floor(pos(args?.time)), 'DELETE');
  return {ok: true};
});

// Where earlier listening sessions in this book stopped, newest first: a way back after an
// accidental skip.
dashledge.onCommand('history', async args => {
  const itemId = id(args?.itemId), episodeId = id(args?.episodeId);
  if (!itemId) throw new Error('No item.');
  const reply = obj(await get('api/me/item/listening-sessions/' + itemId + (episodeId ? '/' + episodeId : '') + '?itemsPerPage=12&page=0'));
  return list(reply.sessions).map(x => ({at: pos(x.currentTime), updated: pos(x.updatedAt), listened: pos(x.timeListening), device: device(x.deviceInfo)}))
    .filter(x => x.updated).sort((a, b) => b.updated - a.updated).slice(0, 12);
});

// Set a book's place, for one not playing here (a playing one is just sought).
dashledge.onCommand('restore', async args => {
  const itemId = id(args?.itemId), episodeId = id(args?.episodeId);
  if (!itemId) throw new Error('No item.');
  await send('api/me/progress/' + itemId + (episodeId ? '/' + episodeId : ''), 'PATCH', {currentTime: pos(args?.time), isFinished: false});
  state_now();
  return {ok: true};
});

// --- Read along ---------------------------------------------------------------------------

// A timed transcript in the book's folder: WebVTT, SubRip or LRC. Audiobookshelf lists every
// file in the folder (`libraryFiles`) and serves each at api/items/:id/file/:ino. A transcript
// is matched to the audio file of the same name, so one per file works for a book in parts;
// one transcript beside a single file covers it all.
const TIMED = ['.vtt', '.srt', '.lrc'];
const MAX_TRANSCRIPT = 6 * 1024 * 1024;
const MAX_CUES = 60000;
const baseName = name => str(name, 300).replace(/\.[^.]*$/, '').toLowerCase();
function transcripts(item) {
  const media = obj(item.media);
  const files = list(item.libraryFiles).filter(f => TIMED.includes(low(obj(f.metadata).ext)) && /^\d{1,20}$/.test(str(f.ino, 30)));
  if (!files.length) return [];
  const tracks = list(media.tracks).map(t => ({start: num(t.startOffset) ?? 0, name: baseName(obj(t.metadata).filename)}));
  const out = [];
  for (const f of files) {
    const name = baseName(obj(f.metadata).filename);
    const track = tracks.find(t => t.name && t.name === name);
    if (track) out.push({ino: str(f.ino, 30), ext: low(obj(f.metadata).ext), offset: track.start});
  }
  // One transcript that names no file covers the whole book.
  if (!out.length && files.length === 1) out.push({ino: str(files[0].ino, 30), ext: low(obj(files[0].metadata).ext), offset: 0});
  return out;
}
// "01:02:03.450", "02:03,450" or "2:03.45" in seconds.
function stamp(text) {
  const m = String(text).trim().match(/^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/);
  if (!m) return null;
  return (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]) + (m[4] ? Number(m[4].padEnd(3, '0')) / 1000 : 0);
}
// Cue text as plain text: no tags, no entities, one line.
const cueText = t => plainText(String(t).replace(/\{[^}]*\}/g, ' '), 400).replace(/\s+/g, ' ').trim();
function parseCues(text, ext) {
  const cues = [];
  const body = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (ext === '.lrc') {
    for (const line of body.split('\n')) {
      // [mm:ss], [mm:ss.xx] or [mm:ss:xx]; a line may carry several.
      const times = [...line.matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)].map(m => Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(m[3].padEnd(3, '0')) / 1000 : 0));
      const words = cueText(line.replace(/\[[^\]]*\]/g, ''));
      for (const t of times) if (words) cues.push({s: t, e: 0, t: words});
    }
    cues.sort((a, b) => a.s - b.s);
    // An LRC line lasts until the next one, but no more than 15 seconds (a pause in the words).
    cues.forEach((c, i) => { c.e = Math.min(cues[i + 1] ? cues[i + 1].s : Infinity, c.s + 15); });
  } else {
    for (const block of body.split(/\n{2,}/)) {
      const lines = block.split('\n');
      const at = lines.findIndex(l => l.includes('-->'));
      if (at < 0) continue;
      const [a, b] = lines[at].split('-->');
      const s = stamp(a), e = stamp(String(b).trim().split(/\s+/)[0]);
      const words = cueText(lines.slice(at + 1).join(' '));
      if (s !== null && e !== null && e > s && words) cues.push({s, e, t: words});
    }
    cues.sort((x, y) => x.s - y.s);
  }
  return cues.slice(0, MAX_CUES);
}
async function getText(path) {
  let response;
  try { response = await fetch(base + path, {headers: {accept: 'text/vtt, application/x-subrip, text/plain, */*'}}); }
  catch (error) { throw new ReadError('unreachable', 'Audiobookshelf didn’t answer. ' + str(String(error?.message || error), 120)); }
  if (response.status === 401) throw new ReadError('auth', 'Audiobookshelf refused the API key (HTTP 401).', 401);
  if (!response.ok) throw new ReadError('unreachable', 'Audiobookshelf answered HTTP ' + response.status + '.', response.status);
  const text = await response.text();
  if (text.length > MAX_TRANSCRIPT) throw new Error('This transcript is too large to read along.');
  return text;
}
// The last book's transcript, parsed once, kept while it's read along.
let transcriptCache = null; // {itemId, cues, at}
async function loadTranscript(itemId) {
  if (transcriptCache?.itemId === itemId && Date.now() - transcriptCache.at < 30 * 60 * 1000) return transcriptCache.cues;
  const item = obj(await get('api/items/' + itemId + '?expanded=1'));
  const files = transcripts(item);
  if (!files.length) return null;
  let cues = [];
  for (const f of files.slice(0, 64)) {
    const part = parseCues(await getText('api/items/' + itemId + '/file/' + f.ino), f.ext);
    cues = cues.concat(part.map(c => ({s: c.s + f.offset, e: c.e + f.offset, t: c.t})));
    if (cues.length > MAX_CUES) break;
  }
  cues.sort((a, b) => a.s - b.s);
  transcriptCache = {itemId, cues: cues.slice(0, MAX_CUES), at: Date.now()};
  return transcriptCache.cues;
}
// The lines from `from` to `to` seconds (at most 30 minutes), as the view scrolls them.
dashledge.onCommand('transcript', async args => {
  const itemId = id(args?.itemId);
  if (!itemId) throw new Error('No book.');
  const cues = await loadTranscript(itemId);
  if (!cues) return {available: false, cues: [], from: 0, to: 0};
  const from = Math.max(0, pos(args?.from)), to = Math.min(from + 1800, pos(args?.to) || from + 600);
  return {available: true, from, to, total: cues.length,
    cues: cues.filter(c => c.e > from && c.s < to).slice(0, 4000).map(c => [Math.round(c.s * 1000) / 1000, Math.round(c.e * 1000) / 1000, c.t])};
});

// Retry: read everything now, forgetting the backoff.
dashledge.onCommand('refresh', () => {
  for (const s of Object.values(state)) if (!s.busy) { s.next = 0; s.failures = 0; }
  due();
  return {ok: Boolean(connection)};
});

publish();
due();
setInterval(due, TICK);
