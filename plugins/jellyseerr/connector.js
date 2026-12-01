// Jellyseerr (and Seerr, and Overseerr): the requests waiting for approval, recent
// requests and the request counts, from one server. They share the same API under api/v1.
//
// Dashledge adds the API key (X-Api-Key) to every request to the connection, so this file
// never sees it. It reads these routes, all read-only:
//   api/v1/settings/public     the server's own title, every 30 minutes (no key needed)
//   api/v1/status              its version, every 30 minutes (no key needed)
//   api/v1/request/count       pending, approved, processing, available… every minute
//   api/v1/request?filter=pending   the requests waiting, every minute
//   api/v1/request?sort=modified    the latest changes, every minute
//   api/v1/movie/{tmdbId}, api/v1/tv/{tmdbId}   a request's title, year and poster path,
//                              once per title, kept in storage and forgotten after 30 days
// It may send two changes, only for a request it lists as pending, and only when the view
// asks: POST api/v1/request/{id}/approve and POST api/v1/request/{id}/decline. For
// Overseerr it first reads GET api/v1/request/{id}, because Overseerr overwrites a request's
// status where Seerr and Jellyseerr refuse to change one that isn't pending.
// It never reads settings/main (which holds the API key) or auth/me (an email address).
//
// Posters come from TMDB (https://image.tmdb.org), which the view loads with
// Dashledge.image; this connector never fetches them.

const REQUESTS_EVERY = 60 * 1000;
const SERVER_EVERY = 30 * 60 * 1000;
const PENDING_TAKE = 50;
const RECENT_TAKE = 30;
const RECENT_SHOWN = 20;
const TITLES_AT_ONCE = 3;
const TITLES_PER_ROUND = 60;
const TITLE_RETRY = 10 * 60 * 1000;
const TITLE_REFRESH = 30 * 24 * 60 * 60 * 1000;
const TITLE_FORGET = 30 * 24 * 60 * 60 * 1000;
const MAX_TITLES = 400;
const TICK = 1000;

const connection = dashledge.connection;
const base = connection ? connection.address : '';
const product = connection && connection.type === 'overseerr' ? 'overseerr' : 'jellyseerr';

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const int = v => (Number.isInteger(v) && v > 0 ? v : null);
const count = v => (Number.isInteger(v) && v >= 0 ? v : 0);
const NAME = product === 'overseerr' ? 'Overseerr' : 'Jellyseerr';

// Why a read failed, for the view: `auth` (the key was refused), `format` (not this API's
// JSON, such as a proxy's sign-in page), or `unreachable` (no answer, or an HTTP error).
class ReadError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
const problem = error => ({kind: error?.kind || 'unreachable', message: str(String(error?.message || error), 160)});

async function get(path) {
  let response;
  try {
    response = await fetch(base + path, {headers: {accept: 'application/json'}});
  } catch (error) {
    throw new ReadError('unreachable', NAME + ' didn’t answer. ' + str(String(error?.message || error), 120));
  }
  if (response.status === 401 || response.status === 403) {
    throw new ReadError('auth', NAME + ' refused the API key (HTTP ' + response.status + ').');
  }
  if (!response.ok) throw new ReadError('unreachable', NAME + ' answered HTTP ' + response.status + '.');
  try {
    return await response.json();
  } catch {
    throw new ReadError('format', 'The ' + NAME + ' URL answered with something that isn’t its API. Check the address.');
  }
}

// The two products number statuses the same way, except that Seerr and Jellyseerr add
// BLOCKLISTED before DELETED. Both send the request's own status separately.
const REQUEST_STATUS = {1: 'pending', 2: 'approved', 3: 'declined', 4: 'failed', 5: 'completed'};
const MEDIA_STATUS = product === 'overseerr'
  ? {1: 'unknown', 2: 'pending', 3: 'processing', 4: 'partial', 5: 'available', 6: 'deleted'}
  : {1: 'unknown', 2: 'pending', 3: 'processing', 4: 'partial', 5: 'available', 6: 'blocklisted', 7: 'deleted'};

// A person's name as the product shows it. displayName falls back to an email address in
// both products; keep only the part before the @, so no address reaches the view.
function person(user) {
  if (!user || typeof user !== 'object') return '';
  const name = str(user.displayName, 80) || str(user.username, 80) || str(user.plexUsername, 80) || str(user.jellyfinUsername, 80);
  return name.includes('@') ? name.split('@')[0] : name;
}

const ISO = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z?$/;
const when = v => (typeof v === 'string' && ISO.test(v) ? v.slice(0, 30) : '');

// What the view needs about one request. The title, year, poster and backdrop join in from `titles`.
function requestItem(r) {
  const media = r.media && typeof r.media === 'object' ? r.media : {};
  const type = r.type === 'tv' || media.mediaType === 'tv' ? 'tv' : 'movie';
  const is4k = r.is4k === true;
  const seasons = type === 'tv' && Array.isArray(r.seasons)
    ? [...new Set(r.seasons.map(s => s && Number.isInteger(s.seasonNumber) && s.seasonNumber >= 0 ? s.seasonNumber : null).filter(n => n !== null))].sort((a, b) => a - b).slice(0, 60)
    : [];
  return {
    id: int(r.id) ?? 0,
    type,
    tmdbId: int(media.tmdbId) ?? 0,
    status: REQUEST_STATUS[r.status] || 'unknown',
    media: MEDIA_STATUS[is4k ? media.status4k : media.status] || 'unknown',
    is4k,
    seasons,
    by: person(r.requestedBy),
    auto: r.isAutoRequest === true,
    created: when(r.createdAt),
    updated: when(r.updatedAt),
  };
}

function parseRequests(json) {
  if (!json || !Array.isArray(json.results)) throw new ReadError('format', NAME + ' sent requests this widget doesn’t understand.');
  const items = json.results.filter(r => r && typeof r === 'object' && int(r.id)).map(requestItem);
  return {items, total: count(json.pageInfo?.results) || items.length};
}

function parseCounts(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json) || num(json.pending) === null) {
    throw new ReadError('format', NAME + ' sent request counts this widget doesn’t understand.');
  }
  const c = {};
  for (const key of ['total', 'movie', 'tv', 'pending', 'approved', 'declined', 'processing', 'available', 'completed']) c[key] = count(json[key]);
  return c;
}

// ---- Titles: one lookup per movie or show, kept across restarts. A poster or backdrop path
// is kept only in TMDB's own shape ("/abc123.jpg"), so the view can only ask TMDB for it.
const POSTER = /^\/[A-Za-z0-9_-]{1,80}\.(?:jpg|jpeg|png|webp)$/;
const year = v => (typeof v === 'string' && /^\d{4}/.test(v) ? Number(v.slice(0, 4)) : 0);
const titleKey = item => item.type + ':' + item.tmdbId;

const titles = new Map();
const misses = new Map();
{
  const saved = dashledge.storage.get('titles');
  if (saved && typeof saved === 'object') {
    for (const [key, t] of Object.entries(saved)) {
      if (!/^(movie|tv):\d+$/.test(key) || !t || typeof t !== 'object') continue;
      titles.set(key, {title: str(t.title, 200), year: int(t.year) ?? 0, poster: POSTER.test(t.poster) ? t.poster : '', backdrop: POSTER.test(t.backdrop) ? t.backdrop : '', at: num(t.at) ?? 0, seen: num(t.seen) ?? 0});
    }
  }
}

function parseTitle(type, json) {
  if (!json || typeof json !== 'object') throw new ReadError('format', 'No title.');
  const title = str(type === 'tv' ? json.name || json.originalName : json.title || json.originalTitle, 200);
  if (!title) throw new ReadError('format', 'No title.');
  const path = v => (typeof v === 'string' && POSTER.test(v) ? v : '');
  return {title, year: year(type === 'tv' ? json.firstAirDate : json.releaseDate), poster: path(json.posterPath), backdrop: path(json.backdropPath)};
}

// Forget titles nobody has listed for 30 days, and the oldest past the cap.
function forgetTitles(now) {
  for (const [key, t] of titles) if (now - t.seen > TITLE_FORGET) titles.delete(key);
  if (titles.size > MAX_TITLES) {
    const oldest = [...titles].sort((a, b) => a[1].seen - b[1].seen).slice(0, titles.size - MAX_TITLES);
    for (const [key] of oldest) titles.delete(key);
  }
}

function saveTitles() {
  dashledge.storage.set('titles', Object.fromEntries(titles));
}

// Look up the titles the lists need and don't have, a few at a time. A failed lookup
// leaves that request untitled (the view shows its type) and is tried again later.
async function joinTitles(items) {
  const now = Date.now();
  for (const [key, at] of misses) if (now - at >= TITLE_RETRY) misses.delete(key);
  const wanted = [];
  for (const item of items) {
    if (!item.tmdbId) continue;
    const key = titleKey(item);
    const known = titles.get(key);
    if (known) known.seen = now;
    if ((!known || now - known.at > TITLE_REFRESH) && !misses.has(key) && !wanted.some(w => titleKey(w) === key)) wanted.push(item);
  }
  const queue = wanted.slice(0, TITLES_PER_ROUND);
  let changed = false;
  async function worker() {
    for (let item = queue.shift(); item; item = queue.shift()) {
      const key = titleKey(item);
      try {
        const t = parseTitle(item.type, await get('api/v1/' + item.type + '/' + item.tmdbId));
        titles.set(key, {...t, at: Date.now(), seen: Date.now()});
        changed = true;
      } catch {
        misses.set(key, Date.now());
      }
    }
  }
  await Promise.all(Array.from({length: TITLES_AT_ONCE}, worker));
  forgetTitles(Date.now());
  saveTitles();
  return changed;
}

const withTitle = item => {
  const t = titles.get(titleKey(item));
  return {...item, title: t?.title || '', year: t?.year || 0, poster: t?.poster || '', backdrop: t?.backdrop || ''};
};

// ---- State: each section keeps its last good data and says when it was read and why the
// latest read failed, if it did.
const retryDelay = failures => [10, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1] * 1000;
const section = () => ({at: 0, error: null, failures: 0, next: 0, busy: false});
const state = {
  server: Object.assign(section(), {title: '', version: ''}),
  requests: Object.assign(section(), {counts: null, pending: [], pendingTotal: 0, recent: []}),
};
const acting = new Map();
let joining = false;
// Requests answered from here, by id, with the number of request reads started by then. A
// read that started no later than the answer may still list one as pending (it was asked
// before the change landed), so its card stays off until a read that started afterwards.
const answered = new Map();
let readsStarted = 0;

// Shown after a restart until the first read comes back, so the view isn't blank.
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  if (saved.server) Object.assign(state.server, {title: str(saved.server.title, 80), version: str(saved.server.version, 40), at: num(saved.server.at) ?? 0});
  const r = saved.requests;
  if (r && Array.isArray(r.pending) && Array.isArray(r.recent)) {
    Object.assign(state.requests, {counts: r.counts && typeof r.counts === 'object' ? r.counts : null, pending: r.pending, pendingTotal: count(r.pendingTotal), recent: r.recent, at: num(r.at) ?? 0});
  }
}

function snapshot() {
  const {server, requests} = state;
  return {
    connected: Boolean(connection),
    product,
    server: {title: server.title, version: server.version, at: server.at, error: server.error},
    requests: {
      counts: requests.counts,
      pending: requests.pending.map(withTitle),
      pendingTotal: requests.pendingTotal,
      recent: requests.recent.map(withTitle),
      at: requests.at,
      error: requests.error,
    },
    acting: Object.fromEntries(acting),
  };
}

const publish = () => dashledge.emit(snapshot());

function remember() {
  const {server, requests} = state;
  dashledge.storage.set('last', {
    server: {title: server.title, version: server.version, at: server.at},
    requests: {counts: requests.counts, pending: requests.pending, pendingTotal: requests.pendingTotal, recent: requests.recent, at: requests.at},
  });
}

const readers = {
  async server() {
    // Both routes answer without a key. The title is what the product calls itself.
    const [pub, status] = await Promise.all([get('api/v1/settings/public'), get('api/v1/status')]);
    if (!pub || typeof pub !== 'object' || Array.isArray(pub)) throw new ReadError('format', NAME + ' sent settings this widget doesn’t understand.');
    Object.assign(state.server, {title: str(pub.applicationTitle, 80), version: str(status?.version, 40)});
    return SERVER_EVERY;
  },
  async requests() {
    const started = ++readsStarted;
    const [counts, pending, recent] = await Promise.all([
      get('api/v1/request/count').then(parseCounts),
      get('api/v1/request?take=' + PENDING_TAKE + '&skip=0&filter=pending&sort=added').then(parseRequests),
      get('api/v1/request?take=' + RECENT_TAKE + '&skip=0&filter=all&sort=modified').then(parseRequests),
    ]);
    // A read that started after an answer is the server's word on it; an older one isn't.
    for (const [id, at] of answered) if (started > at) answered.delete(id);
    const waiting = pending.items.filter(i => i.status === 'pending');
    const fresh = waiting.filter(i => !answered.has(i.id));
    const hidden = waiting.length - fresh.length;
    const total = Math.max(pending.total, counts.pending);
    counts.pending = Math.max(0, counts.pending - hidden);
    Object.assign(state.requests, {
      counts,
      pending: fresh,
      pendingTotal: Math.max(0, total - hidden),
      // Recent is what changed lately; pending requests already have their own list.
      recent: recent.items.filter(i => i.status !== 'pending').slice(0, RECENT_SHOWN),
    });
    return REQUESTS_EVERY;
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
    // A change was sent while this read was out: read again now, not in a minute.
    if (s.again) { s.again = false; s.next = 0; }
    publish();
  }
  if (name === 'requests' && !s.error && !joining) {
    joining = true;
    try {
      if (await joinTitles([...state.requests.pending, ...state.requests.recent])) publish();
    } finally {
      joining = false;
    }
  }
}

function due() {
  if (!connection) return;
  const now = Date.now();
  for (const name of Object.keys(state)) if (!state[name].busy && state[name].next <= now) read(name);
}

// Retry: read everything now, forgetting the backoff and the titles that failed.
dashledge.onCommand('refresh', () => {
  for (const s of Object.values(state)) if (!s.busy) { s.next = 0; s.failures = 0; }
  misses.clear();
  due();
  return {ok: Boolean(connection)};
});

// Approve or decline a request. Only a request this connector lists as pending qualifies,
// so a view can't change anything else, and one request takes one change at a time.
async function answer(action, args) {
  const id = int(args?.id);
  const item = id ? state.requests.pending.find(i => i.id === id) : null;
  if (!connection || !item) return {ok: false, error: 'Only a request that’s waiting can be ' + (action === 'approve' ? 'approved.' : 'declined.')};
  if (acting.has(id)) return {ok: false, error: 'That request is already being answered.'};
  acting.set(id, action);
  publish();
  let response = null, failure = '';
  if (product === 'overseerr') {
    // Overseerr would overwrite an answer someone already gave, and this list can be a
    // minute old: send the change only while the server still has it pending.
    try {
      const current = await get('api/v1/request/' + id);
      if (!current || current.status !== 1) failure = 'That request isn’t waiting any more.';
    } catch (error) {
      failure = problem(error).message;
    }
  }
  if (!failure) try {
    response = await fetch(base + 'api/v1/request/' + id + '/' + action, {method: 'POST', headers: {accept: 'application/json'}});
  } catch (error) {
    failure = NAME + ' didn’t answer. ' + str(String(error?.message || error), 120);
  }
  acting.delete(id);
  if (response && !response.ok) {
    failure = response.status === 401 || response.status === 403 ? NAME + ' refused the API key (HTTP ' + response.status + ').'
      // Seerr and Jellyseerr refuse a request that isn't pending with 409. Overseerr doesn't
      // check, which is why it was read first above.
      : response.status === 409 ? 'That request isn’t waiting any more.'
      : NAME + ' answered HTTP ' + response.status + '.';
  }
  if (!failure) {
    // Take it off the list now, and keep it off until a read that started after this.
    answered.set(id, readsStarted);
    state.requests.pending = state.requests.pending.filter(i => i.id !== id);
    if (state.requests.counts) state.requests.counts = {...state.requests.counts, pending: Math.max(0, state.requests.counts.pending - 1)};
    state.requests.pendingTotal = Math.max(0, state.requests.pendingTotal - 1);
  }
  // Read again now either way: a failure may mean someone else answered it.
  if (state.requests.busy) state.requests.again = true; else state.requests.next = 0;
  publish();
  due();
  return failure ? {ok: false, error: failure} : {ok: true};
}
dashledge.onCommand('approve', args => answer('approve', args));
dashledge.onCommand('decline', args => answer('decline', args));

publish();
due();
setInterval(due, TICK);
