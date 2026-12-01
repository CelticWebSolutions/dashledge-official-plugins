// Cloudflare: your zones with their status and traffic, and your Cloudflare Tunnels and
// Pages builds, from Cloudflare's API v4 with a read-only API token.
//
// The connection's address is https://api.cloudflare.com/ ("address": "origin"), and
// Dashledge adds the token as `Authorization: Bearer …` to requests for it only, so this
// file never sees it. It reads, and never writes:
//   GET  client/v4/zones                              every 2 minutes (Zone → Zone → Read)
//   GET  client/v4/accounts                           with the zones (Account Settings → Read)
//   GET  client/v4/accounts/{id}/cfd_tunnel           every minute (Cloudflare Tunnel → Read)
//   GET  client/v4/accounts/{id}/pages/projects       every 5 minutes (Cloudflare Pages → Read)
//   POST client/v4/graphql                            every 5 minutes (Zone → Analytics → Read)
// The GraphQL POST is a query (Cloudflare's Analytics API only takes queries over POST),
// built here from fixed text with only zone IDs and times filled in, never a mutation.
//
// A connector serves every placement on the connection, and placement settings reach only
// the view. So it reads every zone and account the token can see, and the widest traffic
// window a placement may ask for (72 hours, hourly), and each view filters and sums its own.
// Optional sections (accounts, tunnels, Pages) that the token may not cover say so, and
// the rest still works.

const ZONES_EVERY = 2 * 60 * 1000;
const TUNNELS_EVERY = 60 * 1000;
const PAGES_EVERY = 5 * 60 * 1000;
const ANALYTICS_EVERY = 5 * 60 * 1000;
// A denied optional section is asked again now and then, in case the token gains it.
const DENIED_EVERY = 30 * 60 * 1000;
// Cloudflare's 1-hour groups; some plans keep less than 3 days of them.
const SPAN_WIDE = 72;
const SPAN_NARROW = 24;
const NARROW_FOR = 6 * 60 * 60 * 1000;
const ZONE_PAGES = 4;          // 50 zones a page: up to 200 zones
const ANALYTICS_ZONES = 100;   // at most 10 zones per GraphQL query, so 10 queries
const CHUNK = 10;
const MAX_ACCOUNTS = 10;
const PAGES_PAGES = 5;
const TICK = 1000;
const HOUR = 60 * 60 * 1000;

const connection = dashledge.connection;
const base = connection ? connection.address.replace(/\/*$/, '/') + 'client/v4/' : '';

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const id32 = v => (typeof v === 'string' && /^[0-9a-f]{32}$/i.test(v) ? v.toLowerCase() : '');
const tunnelId = v => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v.toLowerCase() : '');
const time = v => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : 0; };

// Why a read failed, for the view: `auth` (the token was refused), `denied` (the token
// works but lacks this permission), `rate` (too many requests), `format` (not Cloudflare's
// JSON), or `unreachable` (no answer, or an HTTP error).
class ReadError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
const problem = error => ({kind: error?.kind || 'unreachable', message: str(String(error?.message || error), 200)});
// Cloudflare's codes for a missing, malformed or revoked token. Its "Authentication error"
// (10000) also comes with a 403 when a good token lacks a permission, so a 403 is `denied`.
const AUTH_CODES = new Set([6003, 6111, 9106, 9109]);
const firstError = json => (Array.isArray(json?.errors) ? json.errors.find(e => e && typeof e === 'object') : null);

async function call(path, init) {
  let response;
  try {
    response = await fetch(base + path, init);
  } catch (error) {
    throw new ReadError('unreachable', 'Cloudflare didn’t answer. ' + str(String(error?.message || error), 120));
  }
  let json = null;
  try { json = await response.json(); } catch { json = null; }
  const first = firstError(json);
  const said = str(first?.message, 120);
  if (response.status === 403) throw new ReadError('denied', 'The API token doesn’t allow this' + (said ? ': ' + said : '.'));
  if (response.status === 401 || (!response.ok && AUTH_CODES.has(first?.code))) {
    throw new ReadError('auth', 'Cloudflare refused the API token' + (said ? ': ' + said : ' (HTTP ' + response.status + ').'));
  }
  if (response.status === 429) throw new ReadError('rate', 'Cloudflare asked Dashledge to slow down (HTTP 429).');
  if (!response.ok) throw new ReadError('unreachable', 'Cloudflare answered HTTP ' + response.status + (said ? ': ' + said : '.'));
  if (!json || typeof json !== 'object') {
    throw new ReadError('format', 'The address answered with something that isn’t Cloudflare’s API. Use https://api.cloudflare.com/.');
  }
  return json;
}

// A REST read: Cloudflare's envelope {success, errors, result, result_info}.
async function get(path) {
  const json = await call(path, {headers: {accept: 'application/json'}});
  if (json.success === false) {
    throw new ReadError('unreachable', 'Cloudflare said: ' + (str(firstError(json)?.message, 160) || 'the request failed.'));
  }
  if (!('result' in json)) throw new ReadError('format', 'Cloudflare sent a reply this widget doesn’t understand.');
  return json;
}

// ---- Parsing: only what the view needs. No IP addresses, tokens or settings pass.

function zoneItem(z) {
  return {
    id: id32(z.id),
    name: str(z.name, 253),
    status: str(z.status, 20).toLowerCase() || 'unknown',
    paused: z.paused === true,
    type: str(z.type, 20),
    plan: str(z.plan?.name, 60),
    accountId: id32(z.account?.id),
    accountName: str(z.account?.name, 120),
  };
}

function tunnelItem(t, accountId) {
  const conns = Array.isArray(t.connections) ? t.connections.filter(c => c && typeof c === 'object') : [];
  const colos = [...new Set(conns.map(c => str(c.colo_name, 12)).filter(Boolean))].slice(0, 6);
  return {
    id: tunnelId(t.id),
    name: str(t.name, 120) || 'Unnamed tunnel',
    status: str(t.status, 20).toLowerCase() || 'unknown',
    accountId,
    activeAt: time(t.conns_active_at),
    inactiveAt: time(t.conns_inactive_at),
    createdAt: time(t.created_at),
    // Cloudflare is retiring the connections list, so a tunnel may report none.
    connections: conns.length || null,
    colos,
    version: str(conns.find(c => c.client_version)?.client_version, 30),
  };
}

function pagesItem(p, accountId) {
  const d = p.latest_deployment && typeof p.latest_deployment === 'object' ? p.latest_deployment : null;
  return {
    name: str(p.name, 120),
    accountId,
    stage: str(d?.latest_stage?.name, 20),
    status: str(d?.latest_stage?.status, 20).toLowerCase(),
    at: time(d?.latest_stage?.ended_on) || time(d?.modified_on) || time(d?.created_on),
    branch: str(d?.deployment_trigger?.metadata?.branch, 80),
    environment: str(d?.environment, 20),
  };
}

// ---- Analytics: hourly groups per zone, summed here for 24 h and 72 h.

const METRICS = ['requests', 'cachedRequests', 'bytes', 'cachedBytes', 'threats'];
const isoHour = ms => new Date(Math.floor(ms / HOUR) * HOUR).toISOString().replace('.000Z', 'Z');
const isoNow = ms => new Date(Math.floor(ms / 1000) * 1000).toISOString().replace('.000Z', 'Z');

// Fixed text with only checked zone IDs and times in it, so nothing else can reach it.
function trafficQuery(zones, since, until, span) {
  const tags = zones.map(z => '"' + id32(z) + '"').join(', ');
  return 'query DashledgeTraffic {\n'
    + '  viewer {\n'
    + '    zones(filter: {zoneTag_in: [' + tags + ']}) {\n'
    + '      zoneTag\n'
    + '      httpRequests1hGroups(limit: ' + (span + 2) + ', orderBy: [datetime_ASC], filter: {datetime_geq: "' + since + '", datetime_lt: "' + until + '"}) {\n'
    + '        dimensions { datetime }\n'
    + '        sum { requests cachedRequests bytes cachedBytes threats }\n'
    + '      }\n'
    + '    }\n'
    + '  }\n'
    + '}';
}

// One zone's groups as {hours: [requests per hour, oldest first], day: totals for the
// last 24 hours, wide: totals for the whole span or null when the span is only 24 hours}.
function zoneTraffic(groups, now, span) {
  const start = Math.floor(now / HOUR) * HOUR - (span - 1) * HOUR;
  const hours = new Array(span).fill(0);
  const blank = () => Object.fromEntries(METRICS.map(m => [m, 0]));
  const day = blank(), wide = blank();
  for (const g of Array.isArray(groups) ? groups : []) {
    const at = time(g?.dimensions?.datetime);
    const slot = Math.floor((at - start) / HOUR);
    if (!at || slot < 0 || slot >= span) continue;
    const sum = g.sum || {};
    hours[slot] += num(sum.requests) ?? 0;
    for (const m of METRICS) {
      const v = num(sum[m]) ?? 0;
      wide[m] += v;
      if (slot >= span - 24) day[m] += v;
    }
  }
  return {hours, day, wide: span > 24 ? wide : null};
}

// ---- State, restored after a restart so the view isn't blank.

const section = extra => Object.assign({at: 0, error: null, failures: 0, next: 0, busy: false}, extra);
const state = {
  zones: section({items: [], accounts: [], total: 0, accountsError: null}),
  tunnels: section({items: [], denied: false}),
  pages: section({items: [], denied: false}),
  analytics: section({zones: {}, span: SPAN_WIDE, until: 0, skipped: 0, partialError: null}),
};
let narrowUntil = 0;

const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  const z = saved.zones, t = saved.tunnels, p = saved.pages, a = saved.analytics;
  if (z && Array.isArray(z.items)) Object.assign(state.zones, {items: z.items, accounts: Array.isArray(z.accounts) ? z.accounts : [], total: num(z.total) ?? z.items.length, at: num(z.at) ?? 0});
  if (t && Array.isArray(t.items)) Object.assign(state.tunnels, {items: t.items, at: num(t.at) ?? 0, denied: t.denied === true});
  if (p && Array.isArray(p.items)) Object.assign(state.pages, {items: p.items, at: num(p.at) ?? 0, denied: p.denied === true});
  if (a && a.zones && typeof a.zones === 'object') Object.assign(state.analytics, {zones: a.zones, span: num(a.span) ?? SPAN_WIDE, until: num(a.until) ?? 0, at: num(a.at) ?? 0});
}

function snapshot() {
  const {zones, tunnels, pages, analytics} = state;
  return {
    connected: Boolean(connection),
    // displayName.serverField: the first account's name, when the connection has none.
    name: zones.accounts[0]?.name || zones.items[0]?.accountName || '',
    zones: {items: zones.items, accounts: zones.accounts, total: zones.total, at: zones.at, error: zones.error, accountsError: zones.accountsError},
    tunnels: {items: tunnels.items, at: tunnels.at, error: tunnels.error, denied: tunnels.denied},
    pages: {items: pages.items, at: pages.at, error: pages.error, denied: pages.denied},
    analytics: {zones: analytics.zones, span: analytics.span, until: analytics.until, skipped: analytics.skipped, at: analytics.at, error: analytics.error, partialError: analytics.partialError},
  };
}

const publish = () => dashledge.emit(snapshot());

function remember() {
  const {zones, tunnels, pages, analytics} = state;
  try {
    dashledge.storage.set('last', {
      zones: {items: zones.items, accounts: zones.accounts, total: zones.total, at: zones.at},
      tunnels: {items: tunnels.items, at: tunnels.at, denied: tunnels.denied},
      pages: {items: pages.items, at: pages.at, denied: pages.denied},
      analytics: {zones: analytics.zones, span: analytics.span, until: analytics.until, at: analytics.at},
    });
  } catch (error) {
    console.warn('Couldn’t keep the last reading: ' + str(String(error?.message || error), 120));
  }
}

// The accounts to read tunnels and Pages for: those listed, else those the zones name.
function accounts() {
  const list = state.zones.accounts.length ? state.zones.accounts
    : [...new Map(state.zones.items.filter(z => z.accountId).map(z => [z.accountId, {id: z.accountId, name: z.accountName}])).values()];
  return list.slice(0, MAX_ACCOUNTS);
}

// Read a list across its pages, up to `max` pages.
async function pages(path, max) {
  const all = [];
  let total = 0;
  for (let page = 1; page <= max; page++) {
    const json = await get(path + (path.includes('?') ? '&' : '?') + 'page=' + page);
    if (!Array.isArray(json.result)) throw new ReadError('format', 'Cloudflare sent a list this widget doesn’t understand.');
    all.push(...json.result.filter(r => r && typeof r === 'object'));
    total = num(json.result_info?.total_count) ?? all.length;
    const last = num(json.result_info?.total_pages) ?? 1;
    if (page >= last || !json.result.length) break;
  }
  return {all, total};
}

const readers = {
  async zones() {
    const {all, total} = await pages('zones?per_page=50&order=name&direction=asc', ZONE_PAGES).catch(error => {
      if (error.kind === 'denied') throw new ReadError('auth', 'The API token can’t list zones. Give it Zone → Zone → Read.');
      throw error;
    });
    const items = all.map(zoneItem).filter(z => z.id && z.name);
    let list = [], accountsError = null;
    try {
      list = (await pages('accounts?per_page=50', 1)).all
        .map(a => ({id: id32(a.id), name: str(a.name, 120)})).filter(a => a.id);
    } catch (error) {
      // Without Account Settings → Read, the zones still name their accounts.
      accountsError = problem(error);
    }
    Object.assign(state.zones, {items, total, accounts: list, accountsError});
    return ZONES_EVERY;
  },

  async tunnels() {
    const list = accounts();
    if (!state.zones.at) return 5000;
    const items = [];
    let denied = 0;
    for (const account of list) {
      try {
        const json = await get('accounts/' + account.id + '/cfd_tunnel?is_deleted=false&per_page=100');
        if (!Array.isArray(json.result)) throw new ReadError('format', 'Cloudflare sent a tunnel list this widget doesn’t understand.');
        items.push(...json.result.filter(t => t && typeof t === 'object').map(t => tunnelItem(t, account.id)).filter(t => t.id));
      } catch (error) {
        if (error.kind !== 'denied') throw error;
        denied += 1;
      }
    }
    const all = list.length > 0 && denied === list.length;
    Object.assign(state.tunnels, {items, denied: all});
    return all ? DENIED_EVERY : TUNNELS_EVERY;
  },

  async pages() {
    const list = accounts();
    if (!state.zones.at) return 5000;
    const items = [];
    let denied = 0;
    for (const account of list) {
      try {
        const {all} = await pages('accounts/' + account.id + '/pages/projects', PAGES_PAGES);
        items.push(...all.map(p => pagesItem(p, account.id)).filter(p => p.name));
      } catch (error) {
        if (error.kind !== 'denied') throw error;
        denied += 1;
      }
    }
    const all = list.length > 0 && denied === list.length;
    Object.assign(state.pages, {items, denied: all});
    return all ? DENIED_EVERY : PAGES_EVERY;
  },

  async analytics() {
    if (!state.zones.at) return 5000;
    // Active zones first: a pending or moved zone has no traffic to show.
    const zones = state.zones.items.slice().sort((a, b) => (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1));
    const asked = zones.slice(0, ANALYTICS_ZONES).map(z => z.id);
    const now = Date.now();
    const out = {};
    let span = now < narrowUntil ? SPAN_NARROW : SPAN_WIDE, failed = null;
    const missed = [];
    for (let i = 0; i < asked.length; i += CHUNK) {
      const chunk = asked.slice(i, i + CHUNK);
      let reply;
      try {
        reply = await traffic(chunk, now, span);
      } catch (error) {
        // A rate limit or a refused token stops here; another batch's failure doesn't stop the rest.
        if (error?.kind === 'rate' || error?.kind === 'auth') { failed = error; missed.push(...asked.slice(i)); break; }
        reply = {error};
      }
      // Some plans keep less than 3 days of hourly data: ask for 24 hours instead.
      if (reply.error && span > SPAN_NARROW && /older than|duration|time range|retention/i.test(reply.error.message)) {
        span = SPAN_NARROW;
        narrowUntil = now + NARROW_FOR;
        for (const k of Object.keys(out)) delete out[k];
        missed.length = 0;
        failed = null;
        i = -CHUNK;
        continue;
      }
      if (reply.error) { failed = failed || reply.error; missed.push(...chunk); continue; }
      Object.assign(out, reply.zones);
      // A zone the reply left out (no analytics for it) is null: shown as unavailable.
      for (const zone of chunk) if (!(zone in out)) out[zone] = null;
    }
    if (failed && !Object.keys(out).length) throw failed;
    // Zones whose batch failed keep their last reading when it covers the same span, else
    // are left out, so the view says their traffic didn't load rather than that they have none.
    const before = state.analytics.span === span ? state.analytics.zones : {};
    for (const zone of missed) if (before[zone]) out[zone] = before[zone];
    Object.assign(state.analytics, {zones: out, span, until: now, skipped: Math.max(0, zones.length - asked.length),
      partialError: failed ? problem(failed) : null});
    return ANALYTICS_EVERY;
  },
};

// One GraphQL query for up to 10 zones. Cloudflare answers 200 with `errors` when a plan or
// permission doesn't cover a dataset, sometimes beside partial data.
async function traffic(chunk, now, span) {
  const until = isoNow(now), since = isoHour(now - (span - 1) * HOUR);
  let json;
  try {
    json = await call('graphql', {
      method: 'POST',
      headers: {'content-type': 'application/json', accept: 'application/json'},
      body: JSON.stringify({query: trafficQuery(chunk, since, until, span)}),
    });
  } catch (error) {
    if (error.kind === 'denied') return {error: new ReadError('denied', 'The API token can’t read analytics. Give it Zone → Analytics → Read.')};
    throw error;
  }
  const list = json?.data?.viewer?.zones;
  const said = str(firstError(json)?.message, 160);
  if (!Array.isArray(list)) return {error: new ReadError('analytics', 'Cloudflare’s analytics said: ' + (said || 'no data.'))};
  const zones = {};
  for (const z of list) {
    const tag = id32(z?.zoneTag);
    if (!tag || !chunk.includes(tag)) continue;
    zones[tag] = Array.isArray(z.httpRequests1hGroups) ? zoneTraffic(z.httpRequests1hGroups, now, span) : null;
  }
  // Errors beside data name the zones they cover; those zones stay unavailable.
  if (said && !Object.values(zones).some(Boolean)) return {error: new ReadError('analytics', 'Cloudflare’s analytics said: ' + said)};
  return {zones};
}

// After `failures` failures in a row: 15 s, 30 s, 1, 2, then 5 minutes.
const retryDelay = failures => [15, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1] * 1000;

async function read(name) {
  const s = state[name];
  s.busy = true;
  try {
    const every = await readers[name]();
    // A reader waiting for the zones returns early: that isn't a reading.
    if (name === 'zones' || state.zones.at) Object.assign(s, {at: Date.now(), error: null, failures: 0});
    s.next = Date.now() + every;
    remember();
  } catch (error) {
    // Keep the last good data: the view shows it as stale, with its age and the reason.
    s.failures += 1;
    const wait = error?.kind === 'rate' ? Math.max(retryDelay(s.failures), 5 * 60 * 1000) : retryDelay(s.failures);
    Object.assign(s, {error: problem(error), next: Date.now() + wait});
  } finally {
    s.busy = false;
    publish();
    // The zones' first reply lets the others start at once.
    if (name === 'zones') due();
  }
}

function due() {
  if (!connection) return;
  const now = Date.now();
  for (const name of Object.keys(state)) {
    const s = state[name];
    if (s.busy || s.next > now) continue;
    // Everything else waits for the zones' first reply.
    if (name !== 'zones' && !state.zones.at) continue;
    read(name);
  }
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
