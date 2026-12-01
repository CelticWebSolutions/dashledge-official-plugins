// Pi-hole: whether it's blocking, its last 24 hours in figures and as a chart, and the top
// blocked domains and clients, from one Pi-hole 6 server's REST API.
//
// Dashledge signs in for this file. With a password it posts {"password": key} to api/auth,
// keeps the session id it returns and sends it as X-FTL-SID; this file never sees either.
// It reads five routes, all GETs, ONE AT A TIME: Dashledge has no single-flight sign-in, and
// Pi-hole allows only a few sessions at once, so parallel first reads could each take a seat.
//   api/dns/blocking                           on, off or paused, every 15 seconds
//   api/stats/summary                          queries, blocked, gravity, every 15 seconds
//   api/history                                10-minute buckets over 24 hours, every minute
//   api/stats/top_domains?blocked=true&count=10 the most blocked domains, every minute
//   api/stats/top_clients?count=10             the clients asking most, every minute
// and may send one route that changes the server, only from the view's Pause and Resume:
//   POST api/dns/blocking {"blocking": false, "timer": 300 | 1800 | 3600} or {"blocking": true, "timer": null}
//
// The view gets one object: {connected, type, error, blocking, summary, history, blocked,
// clients, pending}. Each section keeps its last good data and when it was read.

const FAST = 15 * 1000;
const SLOW = 60 * 1000;
const TICK = 1000;
const TOP = 10;
const PAUSES = [5, 30, 60];
const MAX_HISTORY = 200;

const connection = dashledge.connection;
const base = connection ? connection.address : '';
const withPassword = !connection || connection.type !== 'open';

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const count = v => (Number.isInteger(v) && v >= 0 ? v : 0);

// Why a read failed. Connection-wide kinds stop every read until the retry:
//   auth         the password was refused
//   totp         Pi-hole wants a two-factor code (the plain password with 2FA on)
//   seats        Pi-hole has no free session (HTTP 429)
//   nopassword   the Pi-hole has no password, so sign-in returns no session
//   needspassword  the "Without a password" type, but Pi-hole asks for one
//   notpihole    sign-in found no Pi-hole 6 API at the address (404, 405 or not JSON)
//   unreachable  no answer
// and one that stays with its section:
//   format       an answer that isn't Pi-hole 6's API (an older Pi-hole, a proxy page)
const CONNECTION_WIDE = ['auth', 'totp', 'seats', 'nopassword', 'needspassword', 'notpihole', 'unreachable'];
class ReadError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

const MESSAGES = {
  auth: 'Pi-hole refused the password. Check the app password in the connection.',
  totp: 'Pi-hole asked for a two-factor code. Use an app password instead.',
  seats: 'Pi-hole has no free sessions right now. Sign out of old ones in Pi-hole, or wait a few minutes.',
  nopassword: 'This Pi-hole has no password. Choose “Without a password” in the connection.',
  needspassword: 'Pi-hole asked for a password. Choose “With a password” in the connection.',
  notpihole: 'The address doesn’t answer like Pi-hole 6. Check the address: Pi-hole 5 and older have no API for this widget.',
};

// The last connection-wide kind, so Dashledge's "failed a moment ago" keeps its real reason.
let lastKind = 'unreachable';

// What a rejected fetch means. Dashledge's sign-in errors are fixed text (sessions.rs).
function fetchFailure(error) {
  const text = String(error?.message || error);
  let kind;
  if (/Sign-in was refused \(HTTP 401\)/.test(text)) kind = 'auth';
  else if (/Sign-in was refused \(HTTP 400\)/.test(text)) kind = 'totp';
  else if (/HTTP 429/.test(text)) kind = 'seats';
  else if (/didn’t return a session token/.test(text)) kind = 'nopassword';
  else if (/Sign-in was refused \(HTTP 40[45]\)/.test(text) || /Sign-in didn’t return JSON/.test(text)) kind = 'notpihole';
  else if (/failed a moment ago/.test(text)) kind = lastKind;
  else kind = 'unreachable';
  if (kind === 'unreachable') {
    const refused = text.match(/Sign-in was refused \(HTTP (\d+)\)/);
    return new ReadError('unreachable', refused ? 'Pi-hole answered HTTP ' + refused[1] + ' when signing in.' : 'Pi-hole didn’t answer. ' + str(text, 120));
  }
  return new ReadError(kind, MESSAGES[kind]);
}

async function request(path, init) {
  let response;
  try {
    response = await fetch(base + path, {...init, headers: {accept: 'application/json', ...(init?.headers || {})}});
  } catch (error) {
    throw fetchFailure(error);
  }
  if (response.status === 401 || response.status === 403) {
    // A refused request after Dashledge signed in again: the session (or no password) isn't accepted.
    throw new ReadError(withPassword ? 'auth' : 'needspassword', withPassword ? MESSAGES.auth : MESSAGES.needspassword);
  }
  if (response.status === 429) throw new ReadError('seats', MESSAGES.seats);
  if (!response.ok) throw new ReadError('format', 'Pi-hole answered HTTP ' + response.status + '. Pi-hole 6 or later is needed.');
  try {
    const json = await response.json();
    if (!json || typeof json !== 'object' || Array.isArray(json)) throw new Error('not an object');
    return json;
  } catch {
    throw new ReadError('format', 'The address answered with something that isn’t Pi-hole 6’s API. Check the address.');
  }
}

// ---- Parsers: only what the view draws, so nothing else reaches it.
function parseBlocking(json) {
  const state = ['enabled', 'disabled', 'failed', 'unknown'].includes(json.blocking) ? json.blocking : null;
  if (!state) throw new ReadError('format', 'Pi-hole sent a blocking status this widget doesn’t understand.');
  const timer = num(json.timer);
  return {state, timer: timer !== null && timer > 0 ? timer : null};
}

function parseSummary(json) {
  const q = json.queries;
  if (!q || typeof q !== 'object') throw new ReadError('format', 'Pi-hole sent a summary this widget doesn’t understand.');
  const total = count(q.total), blocked = count(q.blocked);
  const percent = num(q.percent_blocked) ?? (total ? (blocked / total) * 100 : 0);
  return {
    total, blocked,
    percent: Math.min(100, Math.max(0, percent)),
    domains: count(q.unique_domains),
    cached: count(q.cached),
    forwarded: count(q.forwarded),
    clients: {active: count(json.clients?.active), total: count(json.clients?.total)},
    gravity: {domains: count(json.gravity?.domains_being_blocked), updated: count(json.gravity?.last_update)},
  };
}

// [timestamp in ms, total, blocked] per bucket, oldest first.
function parseHistory(json) {
  if (!Array.isArray(json.history)) throw new ReadError('format', 'Pi-hole sent a history this widget doesn’t understand.');
  return json.history.filter(b => b && num(b.timestamp))
    .map(b => [Math.round(b.timestamp * 1000), count(b.total), Math.min(count(b.blocked), count(b.total))])
    .sort((a, b) => a[0] - b[0]).slice(-MAX_HISTORY);
}

function parseDomains(json) {
  if (!Array.isArray(json.domains)) throw new ReadError('format', 'Pi-hole sent top domains this widget doesn’t understand.');
  return json.domains.filter(d => d && str(d.domain)).slice(0, TOP).map(d => ({name: str(d.domain, 253), count: count(d.count)}));
}

function parseClients(json) {
  if (!Array.isArray(json.clients)) throw new ReadError('format', 'Pi-hole sent top clients this widget doesn’t understand.');
  return json.clients.filter(c => c && (str(c.ip) || str(c.name))).slice(0, TOP)
    .map(c => ({name: str(c.name, 120), ip: str(c.ip, 64), count: count(c.count)}));
}

// After `failures` failures in a row: 15 s, 30 s, 1, 2, then 5 minutes.
const retryDelay = failures => [15, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1] * 1000;

const section = extra => Object.assign({at: 0, error: null, next: 0}, extra);
const state = {
  blocking: section({state: '', timer: null}),
  summary: section({value: null}),
  history: section({points: []}),
  blocked: section({items: []}),
  clients: section({items: []}),
};
const ORDER = ['blocking', 'summary', 'history', 'blocked', 'clients'];
let error = null, failures = 0, busy = false, pending = null;
// The round in progress, so Pause and Resume wait for it and Pi-hole never gets two requests at once.
let current = Promise.resolve();

// Shown after a restart until the first read comes back, so the view isn't blank.
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  for (const name of ORDER) {
    const s = saved[name];
    if (!s || typeof s !== 'object' || !num(s.at)) continue;
    if (name === 'blocking' && typeof s.state === 'string') Object.assign(state.blocking, {state: s.state, timer: num(s.timer), at: s.at});
    if (name === 'summary' && s.value && typeof s.value === 'object') Object.assign(state.summary, {value: s.value, at: s.at});
    if (name === 'history' && Array.isArray(s.points)) Object.assign(state.history, {points: s.points.slice(-MAX_HISTORY), at: s.at});
    if ((name === 'blocked' || name === 'clients') && Array.isArray(s.items)) Object.assign(state[name], {items: s.items.slice(0, TOP), at: s.at});
  }
}

function snapshot() {
  const out = {connected: Boolean(connection), type: connection ? (connection.type || 'password') : '', error, pending};
  for (const name of ORDER) {
    const {next, ...rest} = state[name];
    out[name] = rest;
  }
  return out;
}
const publish = () => dashledge.emit(snapshot());

function remember() {
  const out = {};
  for (const name of ORDER) {
    const {next, error: e, ...rest} = state[name];
    out[name] = rest;
  }
  dashledge.storage.set('last', out);
}

const readers = {
  async blocking() { Object.assign(state.blocking, parseBlocking(await request('api/dns/blocking'))); return FAST; },
  async summary() { state.summary.value = parseSummary(await request('api/stats/summary')); return FAST; },
  async history() { state.history.points = parseHistory(await request('api/history')); return SLOW; },
  async blocked() { state.blocked.items = parseDomains(await request('api/stats/top_domains?blocked=true&count=' + TOP)); return SLOW; },
  async clients() { state.clients.items = parseClients(await request('api/stats/top_clients?count=' + TOP)); return SLOW; },
};

// Read every section that's due, one after another. A connection-wide failure stops the
// round and holds every section back, so a refused password isn't posted again and again.
function round() {
  if (!connection || busy) return current;
  busy = true;
  current = readDue();
  return current;
}

async function readDue() {
  try {
    for (const name of ORDER) {
      const s = state[name];
      if (s.next > Date.now()) continue;
      try {
        const every = await readers[name]();
        Object.assign(s, {at: Date.now(), error: null, next: Date.now() + every});
        error = null;
        failures = 0;
        remember();
      } catch (e) {
        const problem = {kind: e?.kind || 'unreachable', message: str(String(e?.message || e), 200)};
        if (CONNECTION_WIDE.includes(problem.kind)) {
          lastKind = problem.kind;
          failures += 1;
          error = problem;
          const wait = Date.now() + retryDelay(failures);
          for (const other of ORDER) state[other].next = Math.max(state[other].next, wait);
          break;
        }
        Object.assign(s, {error: problem, next: Date.now() + SLOW});
      } finally {
        publish();
      }
    }
  } finally {
    busy = false;
  }
}

// Retry: read everything now, forgetting the backoff.
dashledge.onCommand('refresh', () => {
  for (const name of ORDER) state[name].next = 0;
  failures = 0;
  round();
  return {ok: Boolean(connection)};
});

// Pause and Resume: the only writes. Pause takes only the durations the settings offer.
async function setBlocking(body, action) {
  if (!connection) return {ok: false, error: 'Choose a Pi-hole for this widget first.'};
  if (pending) return {ok: false, error: 'Pi-hole is still answering the last change.'};
  pending = {action, at: Date.now()};
  publish();
  await current;
  busy = true;
  try {
    const reply = parseBlocking(await request('api/dns/blocking', {
      method: 'POST',
      headers: {'content-type': 'application/json'},
      body: JSON.stringify(body),
    }));
    Object.assign(state.blocking, reply, {at: Date.now(), error: null, next: Date.now() + FAST});
    remember();
    return {ok: true, blocking: reply.state, timer: reply.timer};
  } catch (e) {
    return {ok: false, error: str(String(e?.message || e), 200)};
  } finally {
    busy = false;
    pending = null;
    publish();
  }
}

dashledge.onCommand('pause', args => {
  const minutes = Number(args?.minutes);
  if (!PAUSES.includes(minutes)) return {ok: false, error: 'Pause for 5, 30 or 60 minutes.'};
  return setBlocking({blocking: false, timer: minutes * 60}, 'pause');
});
dashledge.onCommand('resume', () => setBlocking({blocking: true, timer: null}, 'resume'));

publish();
round();
setInterval(() => {
  // A paused Pi-hole turns blocking back on by itself: look again when its timer runs out.
  const b = state.blocking;
  if (b.timer && b.at && Date.now() >= b.at + b.timer * 1000 + 2000) b.next = Math.min(b.next, Date.now());
  round();
}, TICK);
