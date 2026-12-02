// AdGuard Home: protection, the last 24 hours in figures and as a chart, top blocked domains
// and clients, upstreams and the latest queries, from one or more AdGuard Home servers.
//
// Each of the placement's connections is one AdGuard Home (the primary first). Dashledge adds
// the username and password as HTTP basic auth on that connection's own origin; this file
// never sees them. Every request is a GET except Pause, Resume and Turn off. Per server, one
// request at a time, these routes under its address:
//   control/status           protection on or off, a pause's time left, the version   every 10 s
//   control/querylog?limit=20 the latest queries                                       every 15 s
//   control/stats            totals, buckets, top lists, upstreams                     every 30 s
//   control/dns_info         the upstreams it is set to use                            every 5 min
//   control/clients          names for client addresses                                every 5 min
//   control/stats/config     whether statistics are on                                 every 5 min
//   control/querylog/config  whether the query log is on                               every 5 min
// and one route that changes the server, only from the view's Pause, Resume and Turn off:
//   POST control/protection {"enabled": false, "duration": 60000 | 600000 | 3600000}
//                           {"enabled": true} or {"enabled": false}
//
// AdGuard Home locks an address out for 15 minutes after five refused passwords (its
// auth_attempts and block_auth_min), and then refuses even the right one. So a 401 stops that
// server's reads until Retry: polling a wrong password would lock this Mac out of AdGuard Home.
//
// The view gets one object: {connected, pending, servers: [...]}, one entry per connection,
// each keeping its last good data and when it was read.

const STATUS = 10 * 1000;
const LOG = 15 * 1000;
const STATS = 30 * 1000;
const SLOW = 5 * 60 * 1000;
const TICK = 1000;
const TOP = 10;
const LOG_ROWS = 20;
const MAX_BUCKETS = 720;
const PAUSES = [1, 10, 60];

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const count = v => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : 0);

// Why a read failed. Server-wide kinds stop every read of that server until the retry:
//   auth         AdGuard Home refused the username or password (or has locked this Mac out)
//   notadguard   the address answers, but not with AdGuard Home's API
//   unreachable  no answer
// and one that stays with its section:
//   format       an answer this widget doesn't understand
const SERVER_WIDE = ['auth', 'notadguard', 'unreachable'];
class ReadError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
const MESSAGES = {
  auth: 'AdGuard Home refused the username or password. After five tries it locks this Mac out for 15 minutes, so the widget stopped asking. Check the connection, then Retry.',
  notadguard: 'The address doesn’t answer like AdGuard Home. Use the address you open its web interface at.',
};

const servers = (dashledge.connections || []).map((connection, i) => ({
  i,
  base: connection.address || '',
  name: str(connection.name, 120),
  host: str((connection.address || '').replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, ''), 120),
  error: null,
  failures: 0,
  stopped: false,
  busy: false,
  current: Promise.resolve(),
  status: {at: 0, next: 0, error: null, enabled: null, left: 0, version: '', running: true},
  log: {at: 0, next: 0, error: null, items: []},
  stats: {at: 0, next: 0, error: null, value: null},
  upstreams: {at: 0, next: 0, error: null, list: []},
  clients: {at: 0, next: 0, error: null, names: {}},
  config: {at: 0, next: 0, error: null, stats: true, log: true},
}));
const SECTIONS = ['status', 'stats', 'log', 'upstreams', 'clients', 'config'];
// A refusal is remembered for AdGuard Home's 15-minute lockout, so a restarted connector (a
// relaunch, a page turned away and back) doesn't ask again and add to the five tries.
const LOCKOUT = 15 * 60 * 1000;
function refusals() {
  const r = dashledge.storage.get('refused');
  return r && typeof r === 'object' && !Array.isArray(r) ? r : {};
}
function setRefused(s, refused) {
  const r = refusals();
  if (refused) r[s.base] = Date.now(); else delete r[s.base];
  for (const [k, at] of Object.entries(r)) if (!num(at) || Date.now() - at > LOCKOUT) delete r[k];
  try { dashledge.storage.set('refused', r); } catch { /* storage full: the in-memory stop still holds */ }
}
let pending = null;

async function request(server, path, init) {
  let response;
  try {
    response = await fetch(server.base + path, {...init, connection: server.i, headers: {accept: 'application/json', ...(init?.headers || {})}});
  } catch (error) {
    throw new ReadError('unreachable', 'AdGuard Home didn’t answer. ' + str(String(error?.message || error), 120));
  }
  if (response.status === 401 || response.status === 403) throw new ReadError('auth', MESSAGES.auth);
  if (response.status === 404 && path === 'control/status') throw new ReadError('notadguard', MESSAGES.notadguard);
  if (!response.ok) throw new ReadError('format', 'AdGuard Home answered HTTP ' + response.status + '.');
  return response;
}

async function json(server, path) {
  const response = await request(server, path);
  try {
    const body = await response.json();
    if (!body || typeof body !== 'object') throw new Error('not an object');
    return body;
  } catch {
    throw new ReadError(path === 'control/status' ? 'notadguard' : 'format',
      path === 'control/status' ? MESSAGES.notadguard : 'AdGuard Home sent something this widget doesn’t understand.');
  }
}

// ---- Parsers: only what the view draws, so nothing else reaches it.
function parseStatus(body) {
  if (typeof body.protection_enabled !== 'boolean') throw new ReadError('notadguard', MESSAGES.notadguard);
  return {
    enabled: body.protection_enabled,
    // Milliseconds left of a pause, as of this read.
    left: body.protection_enabled ? 0 : count(body.protection_disabled_duration),
    version: str(body.version, 40),
    running: body.running !== false,
  };
}

// AdGuard's top lists are arrays of one-key objects: [{"example.com": 12}, …].
function pairs(list, max = TOP) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const [name] = Object.keys(entry);
    if (!name) continue;
    out.push({name: str(name, 253), value: num(entry[name]) ?? 0});
    if (out.length >= max) break;
  }
  return out;
}
const series = list => (Array.isArray(list) ? list.slice(-MAX_BUCKETS).map(count) : []);

function parseStats(body) {
  if (!Array.isArray(body.dns_queries)) throw new ReadError('format', 'AdGuard Home sent statistics this widget doesn’t understand.');
  const times = new Map(pairs(body.top_upstreams_avg_time, 20).map(p => [p.name, p.value]));
  return {
    units: body.time_units === 'days' ? 'days' : 'hours',
    queries: series(body.dns_queries),
    blocked: series(body.blocked_filtering),
    threats: series(body.replaced_safebrowsing),
    adult: series(body.replaced_parental),
    total: count(body.num_dns_queries),
    blockedTotal: count(body.num_blocked_filtering),
    threatsTotal: count(body.num_replaced_safebrowsing),
    adultTotal: count(body.num_replaced_parental),
    safeSearch: count(body.num_replaced_safesearch),
    // Seconds in the API, milliseconds here.
    avgMs: (num(body.avg_processing_time) ?? 0) * 1000,
    topBlocked: pairs(body.top_blocked_domains).map(p => ({name: p.name, count: count(p.value)})),
    topClients: pairs(body.top_clients).map(p => ({id: str(p.name, 120), count: count(p.value)})),
    upstreams: pairs(body.top_upstreams_responses, 20).map(p => ({
      name: str(p.name, 200), count: count(p.value), avgMs: times.has(p.name) ? (num(times.get(p.name)) ?? 0) * 1000 : null,
    })),
  };
}

// Upstream lines may be comments, domain-specific ([/lan/]10.0.0.1) or several per line.
function parseUpstreams(body) {
  if (!Array.isArray(body.upstream_dns)) throw new ReadError('format', 'AdGuard Home sent DNS settings this widget doesn’t understand.');
  const out = [];
  for (const line of body.upstream_dns) {
    const text = str(line, 400).trim();
    if (!text || text.startsWith('#')) continue;
    const specific = /^\[\/.*?\/\]/.exec(text);
    const rest = specific ? text.slice(specific[0].length) : text;
    for (const part of rest.split(/\s+/).filter(p => p && p !== '#')) {
      out.push({address: str(part, 200), only: specific ? str(specific[0].slice(2, -2), 200) : ''});
      if (out.length >= 20) return {list: out, mode: str(body.upstream_mode, 40)};
    }
  }
  return {list: out, mode: str(body.upstream_mode, 40)};
}

// Names for client addresses: persistent clients by each of their ids, then runtime ones.
function parseClients(body) {
  const names = {};
  let n = 0;
  const add = (id, name) => { if (n < 4000 && !(id in names)) n += 1; if (n <= 4000) names[id] = name; };
  for (const c of Array.isArray(body.auto_clients) ? body.auto_clients : []) {
    if (c && str(c.ip) && str(c.name)) add(str(c.ip, 120), str(c.name, 120));
  }
  for (const c of Array.isArray(body.clients) ? body.clients : []) {
    if (!c || !str(c.name)) continue;
    for (const id of Array.isArray(c.ids) ? c.ids : []) if (str(id)) add(str(id, 120), str(c.name, 120));
  }
  return names;
}

// "FilteredBlackList" and friends, in AdGuard Home's own query log words.
const REASONS = {
  FilteredBlackList: ['blocked', 'Blocked'],
  FilteredBlockedService: ['blocked', 'Blocked service'],
  FilteredSafeBrowsing: ['threat', 'Blocked threat'],
  FilteredParental: ['adult', 'Blocked by Parental Control'],
  FilteredSafeSearch: ['rewritten', 'Safe search'],
  FilteredInvalid: ['blocked', 'Invalid'],
  Rewrite: ['rewritten', 'Rewritten'],
  RewriteEtcHosts: ['rewritten', 'Rewritten'],
  RewriteRule: ['rewritten', 'Rewritten'],
  NotFilteredWhiteList: ['allowed', 'Allowed'],
};
function parseLog(body) {
  if (!Array.isArray(body.data)) throw new ReadError('format', 'AdGuard Home sent a query log this widget doesn’t understand.');
  return body.data.slice(0, LOG_ROWS).map(e => {
    const [tone, label] = REASONS[e?.reason] || ['processed', 'Processed'];
    const time = Date.parse(str(e?.time, 64));
    return {
      at: Number.isFinite(time) ? time : 0,
      domain: str(e?.question?.name, 253),
      type: str(e?.question?.type, 12),
      client: str(e?.client, 120),
      clientName: str(e?.client_info?.name, 120),
      tone, label,
      ms: num(Number(e?.elapsedMs)) ?? null,
      cached: e?.cached === true,
    };
  }).filter(e => e.domain);
}

// After `failures` failures in a row: 15 s, 30 s, 1, 2, then 5 minutes.
const retryDelay = failures => [15, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1] * 1000;

// Shown after a restart until the first read comes back, so the view isn't blank.
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object' && Array.isArray(saved.servers)) {
  for (const s of servers) {
    const old = saved.servers.find(o => o && o.base === s.base);
    if (!old) continue;
    for (const name of SECTIONS) {
      const o = old[name];
      if (o && typeof o === 'object' && num(o.at)) Object.assign(s[name], o, {next: 0, error: null});
    }
  }
}

// Servers refused within the lockout stay stopped until Retry.
{
  const r = refusals();
  for (const s of servers) {
    if (num(r[s.base]) && Date.now() - r[s.base] < LOCKOUT) Object.assign(s, {stopped: true, error: {kind: 'auth', message: MESSAGES.auth}});
  }
}

// Only the client names the top list needs leave the connector: a big network has thousands.
function needed(s) {
  const all = s.clients.names, out = {};
  for (const c of s.stats.value?.topClients || []) if (all[c.id]) out[c.id] = all[c.id];
  return out;
}

function view(s) {
  const out = {i: s.i, name: s.name, host: s.host, error: s.error, stopped: s.stopped};
  for (const name of SECTIONS) {
    const {next, ...rest} = s[name];
    out[name] = name === 'clients' ? {...rest, names: needed(s)} : rest;
  }
  return out;
}
const snapshot = () => ({connected: servers.length > 0, pending, servers: servers.map(view)});
const publish = () => dashledge.emit(snapshot());

function remember() {
  dashledge.storage.set('last', {servers: servers.map(s => {
    const out = {base: s.base};
    for (const name of SECTIONS) {
      const {next, error, ...rest} = s[name];
      out[name] = name === 'clients' ? {...rest, names: needed(s)} : rest;
    }
    return out;
  })});
}

const readers = {
  async status(s) { Object.assign(s.status, parseStatus(await json(s, 'control/status'))); return STATUS; },
  async stats(s) { s.stats.value = parseStats(await json(s, 'control/stats')); return STATS; },
  async log(s) { s.log.items = parseLog(await json(s, 'control/querylog?limit=' + LOG_ROWS)); return LOG; },
  async upstreams(s) { Object.assign(s.upstreams, parseUpstreams(await json(s, 'control/dns_info'))); return SLOW; },
  async clients(s) { s.clients.names = parseClients(await json(s, 'control/clients')); return SLOW; },
  async config(s) {
    const stats = await json(s, 'control/stats/config');
    const log = await json(s, 'control/querylog/config');
    Object.assign(s.config, {stats: stats.enabled !== false, log: log.enabled !== false});
    return SLOW;
  },
};

// Read every section of one server that's due, one after another. A server-wide failure
// stops the round and holds that server's sections back; a refused password stops it for good.
function round(s) {
  if (s.busy || s.stopped) return s.current;
  s.busy = true;
  s.current = readDue(s);
  return s.current;
}

async function readDue(s) {
  try {
    for (const name of SECTIONS) {
      const section = s[name];
      if (section.next > Date.now()) continue;
      try {
        const every = await readers[name](s);
        Object.assign(section, {at: Date.now(), error: null, next: Date.now() + every});
        s.error = null;
        s.failures = 0;
        remember();
      } catch (e) {
        const problem = {kind: e?.kind || 'unreachable', message: str(String(e?.message || e), 300)};
        if (SERVER_WIDE.includes(problem.kind)) {
          s.failures += 1;
          s.error = problem;
          if (problem.kind === 'auth') { s.stopped = true; setRefused(s, true); }
          const wait = Date.now() + retryDelay(s.failures);
          for (const other of SECTIONS) s[other].next = Math.max(s[other].next, wait);
          break;
        }
        Object.assign(section, {error: problem, next: Date.now() + STATS});
      } finally {
        publish();
      }
    }
  } finally {
    s.busy = false;
  }
}

// Retry: read everything now, forgetting the backoff and a refused password.
dashledge.onCommand('refresh', () => {
  for (const s of servers) {
    for (const name of SECTIONS) s[name].next = 0;
    s.failures = 0;
    if (s.stopped) setRefused(s, false);
    s.stopped = false;
    round(s);
  }
  return {ok: servers.length > 0};
});

// Pause, Resume and Turn off: the only writes, to every server this placement shows (or the
// one asked for) that isn't refusing the password. Each then reads its status again.
async function setProtection(body, action, only) {
  if (!servers.length) return {ok: false, error: 'Choose an AdGuard Home for this widget first.'};
  if (pending) return {ok: false, error: 'AdGuard Home is still answering the last change.'};
  const targets = servers.filter(s => !s.stopped && (only === undefined || s.i === only));
  if (!targets.length) return {ok: false, error: 'No AdGuard Home here is answering.'};
  pending = {action, at: Date.now()};
  publish();
  const results = await Promise.all(targets.map(async s => {
    await s.current;
    s.busy = true;
    try {
      await request(s, 'control/protection', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify(body),
      });
      Object.assign(s.status, parseStatus(await json(s, 'control/status')), {at: Date.now(), error: null, next: Date.now() + STATUS});
      return {i: s.i, ok: true};
    } catch (e) {
      if (e?.kind === 'auth') { s.stopped = true; s.error = {kind: 'auth', message: MESSAGES.auth}; setRefused(s, true); }
      return {i: s.i, ok: false, error: str(String(e?.message || e), 300)};
    } finally {
      s.busy = false;
    }
  }));
  remember();
  pending = null;
  publish();
  const failed = results.filter(r => !r.ok);
  return failed.length
    ? {ok: false, results, error: failed.length === results.length ? failed[0].error : 'Not every AdGuard Home made the change. ' + failed[0].error}
    : {ok: true, results};
}

const target = args => (Number.isInteger(args?.connection) ? args.connection : undefined);
dashledge.onCommand('pause', args => {
  const minutes = Number(args?.minutes);
  if (!PAUSES.includes(minutes)) return {ok: false, error: 'Pause for 1 minute, 10 minutes or 1 hour.'};
  return setProtection({enabled: false, duration: minutes * 60 * 1000}, 'pause', target(args));
});
dashledge.onCommand('resume', args => setProtection({enabled: true}, 'resume', target(args)));
dashledge.onCommand('disable', args => setProtection({enabled: false}, 'disable', target(args)));

publish();
for (const s of servers) round(s);
setInterval(() => {
  for (const s of servers) {
    // A paused AdGuard Home turns protection back on by itself: look again when it should have.
    const st = s.status;
    if (st.left && st.at && Date.now() >= st.at + st.left + 1500) st.next = Math.min(st.next, Date.now());
    round(s);
  }
}, TICK);
