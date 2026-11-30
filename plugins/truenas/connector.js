// TrueNAS: pools, alerts, CPU and memory, disk temperatures, apps and data-protection tasks,
// from one TrueNAS server, read through its REST API (api/v2.0, TrueNAS 24.10 to 25.10).
//
// Dashledge adds the API key (Authorization: Bearer) to every request to the connection, so
// this file never sees it. Every request only reads. Two are POSTs because TrueNAS's REST API
// maps each middleware call to one, but both are queries that change nothing:
//   GET  api/v2.0/system/info              name, version, uptime, memory size   every minute
//   GET  api/v2.0/pool                     health, space, scrub                 every 30 s (10 s while scrubbing)
//   GET  api/v2.0/alert/list               alerts                               every 30 s
//   POST api/v2.0/reporting/netdata_get_data  CPU use and memory available (last 2 min)  every 15 s
//   GET  api/v2.0/disk?extra.pools=true    disk names, models and pools         every 10 min
//   POST api/v2.0/disk/temperatures        disk temperatures (TrueNAS caches them 5 min)  every 5 min
//   GET  api/v2.0/app                      apps and their state                 every minute
//   GET  api/v2.0/replication, api/v2.0/cloudsync   task state and last error   every 2 minutes
//
// Why not the JSON-RPC WebSocket (api/current) that TrueNAS 25.04 recommends: it signs in only
// with an in-band auth.login_ex message that carries the key, and a connector never sees the
// key. The socket upgrade ignores an Authorization header. See README → Needs from Dashledge.
//
// The view gets one object with a section per read. Each section keeps its last good data,
// when it was read, and why the latest read failed, if it did.

const SEC = 1000, MIN = 60 * SEC;
const EVERY = {
  system: MIN, pools: 30 * SEC, alerts: 30 * SEC, usage: 15 * SEC,
  disks: 10 * MIN, temps: 5 * MIN, apps: MIN, tasks: 2 * MIN,
};
const SCRUBBING = 10 * SEC;
const TICK = SEC;
const MAX_ITEMS = 64;

const connection = dashledge.connection;
const base = connection ? connection.address : '';

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const upper = (v, max = 40) => str(v, max).toUpperCase();

// TrueNAS sends dates as {"$date": milliseconds}; accept an ISO string or a number too.
function when(v) {
  if (v && typeof v === 'object' && '$date' in v) return num(v.$date) ?? 0;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'string') { const t = Date.parse(v); return Number.isNaN(t) ? 0 : t; }
  return 0;
}

// Why a read failed, for the view: `auth` (the key was refused, revoked or lacks a role),
// `missing` (no such route: an older TrueNAS, or TrueNAS 26+ without the REST API),
// `format` (not TrueNAS's JSON) or `unreachable` (no answer, or another HTTP error).
class ReadError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
const problem = error => ({kind: error?.kind || 'unreachable', message: str(String(error?.message || error), 200)});

async function call(path, body) {
  let response;
  const init = {headers: {accept: 'application/json'}};
  if (body !== undefined) Object.assign(init, {method: 'POST', body: JSON.stringify(body), headers: {accept: 'application/json', 'content-type': 'application/json'}});
  try {
    response = await fetch(base + path, init);
  } catch (error) {
    throw new ReadError('unreachable', 'TrueNAS didn’t answer. ' + str(String(error?.message || error), 120));
  }
  if (response.status === 401) throw new ReadError('auth', 'TrueNAS refused the API key (HTTP 401). It may have been revoked: TrueNAS revokes a key that was sent over http.');
  if (response.status === 403) throw new ReadError('auth', 'The API key’s user isn’t allowed to read this (HTTP 403). Use an admin or a Read-only Administrator.');
  if (response.status === 404) throw new ReadError('missing', 'This TrueNAS has no ' + path.split('?')[0] + '.');
  if (!response.ok) throw new ReadError('unreachable', 'TrueNAS answered HTTP ' + response.status + '.');
  try {
    return await response.json();
  } catch {
    throw new ReadError('format', 'The TrueNAS URL answered with something that isn’t TrueNAS’s API. Check the address.');
  }
}
const list = (json, what) => {
  if (!Array.isArray(json)) throw new ReadError('format', 'TrueNAS sent ' + what + ' this widget doesn’t understand.');
  return json.filter(x => x && typeof x === 'object');
};

// ---- Parsers: what the view needs from each reply, and nothing else.

function parseSystem(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json) || typeof json.version !== 'string') {
    throw new ReadError('format', 'TrueNAS sent system information this widget doesn’t understand.');
  }
  return {
    hostname: str(json.hostname, 80), version: str(json.version, 60), model: str(json.model, 80),
    cores: num(json.cores) ?? 0, physmem: num(json.physmem) ?? 0,
    uptimeSeconds: num(json.uptime_seconds) ?? 0, product: str(json.system_product, 80),
  };
}

function parseScan(scan) {
  if (!scan || typeof scan !== 'object' || !scan.function) return null;
  return {
    function: upper(scan.function, 20), state: upper(scan.state, 20),
    percentage: num(scan.percentage), errors: num(scan.errors) ?? 0,
    start: when(scan.start_time), end: when(scan.end_time), secondsLeft: num(scan.total_secs_left),
  };
}

function parsePools(json) {
  return list(json, 'pools').slice(0, MAX_ITEMS).map(p => ({
    id: num(p.id) ?? 0, name: str(p.name, 60) || 'Pool',
    status: upper(p.status, 20) || 'UNKNOWN', healthy: p.healthy === true, warning: p.warning === true,
    detail: str(p.status_detail, 200),
    size: num(p.size), allocated: num(p.allocated), free: num(p.free),
    scan: parseScan(p.scan),
  }));
}

function parseAlerts(json) {
  return list(json, 'alerts').filter(a => a.dismissed !== true).map(a => ({
    id: str(a.uuid || a.id, 80), level: upper(a.level, 12) || 'INFO', klass: str(a.klass, 60),
    text: str(a.formatted || a.text, 400).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim(),
    at: when(a.last_occurrence) || when(a.datetime),
  })).sort((a, b) => b.at - a.at).slice(0, MAX_ITEMS);
}

// The newest row of a netdata reply with a value in `column`, or null.
function latest(graph, pick) {
  if (!graph || !Array.isArray(graph.data) || !Array.isArray(graph.legend)) return null;
  for (let i = graph.data.length - 1; i >= 0; i--) {
    const row = graph.data[i];
    if (!Array.isArray(row)) continue;
    const value = pick(graph.legend, row);
    if (value !== null) return value;
  }
  return null;
}
// CPU: the "cpu" column (all cores), else the mean of the per-core columns.
const cpuOf = (legend, row) => {
  const at = legend.indexOf('cpu');
  if (at > 0) return num(row[at]);
  const values = row.slice(1).map(num).filter(v => v !== null);
  return values.length ? values.reduce((s, v) => s + v, 0) / values.length : null;
};
const availableOf = (legend, row) => num(row[legend.indexOf('available') > 0 ? legend.indexOf('available') : 1]);

function parseUsage(json) {
  const graphs = list(json, 'reporting data');
  const cpu = latest(graphs.find(g => g.name === 'cpu'), cpuOf);
  const available = latest(graphs.find(g => g.name === 'memory'), availableOf);
  return {cpu: cpu === null ? null : Math.min(100, Math.max(0, cpu)), available};
}

function parseDisks(json) {
  return list(json, 'disks').slice(0, MAX_ITEMS).map(d => ({
    name: str(d.name, 40), model: str(d.model, 60), type: upper(d.type, 10),
    pool: str(d.pool, 60), size: num(d.size),
  })).filter(d => d.name);
}

function parseTemps(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new ReadError('format', 'TrueNAS sent disk temperatures this widget doesn’t understand.');
  const temps = {};
  for (const [name, value] of Object.entries(json).slice(0, MAX_ITEMS)) {
    // With thresholds TrueNAS sends [temperature, critical]; without, the number.
    const t = Array.isArray(value) ? num(value[0]) : num(value);
    temps[str(name, 40)] = t;
  }
  return temps;
}

function parseApps(json) {
  return list(json, 'apps').slice(0, MAX_ITEMS).map(a => ({
    name: str(a.name || a.id, 60), state: upper(a.state, 20) || 'UNKNOWN',
    upgrade: a.upgrade_available === true || a.image_updates_available === true,
    title: str(a.metadata?.title, 60),
  })).sort((a, b) => a.name.localeCompare(b.name));
}

function replicationTask(r) {
  const s = r.state && typeof r.state === 'object' ? r.state : {};
  return {
    kind: 'replication', id: 'r' + (num(r.id) ?? 0), name: str(r.name, 80) || 'Replication',
    enabled: r.enabled !== false, state: upper(s.state, 20) || 'PENDING',
    error: str(s.error, 300), at: when(s.datetime),
  };
}
function cloudTask(c) {
  const j = c.job && typeof c.job === 'object' ? c.job : {};
  return {
    kind: 'cloudsync', id: 'c' + (num(c.id) ?? 0), name: str(c.description, 80) || 'Cloud sync',
    enabled: c.enabled !== false, state: upper(j.state, 20) || 'PENDING',
    error: str(j.error, 300), at: when(j.time_finished) || when(j.time_started),
  };
}

// ---- State: one section per read, with its own schedule and backoff.

// After `failures` failures in a row: 10 s, 30 s, 1, 2, then 5 minutes.
const retryDelay = failures => [10, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1] * SEC;
const section = extra => Object.assign({at: 0, error: null, failures: 0, next: 0, busy: false}, extra);
const state = {
  system: section({hostname: '', version: '', model: '', cores: 0, physmem: 0, uptimeSeconds: 0, product: ''}),
  pools: section({items: []}),
  alerts: section({items: []}),
  usage: section({cpu: null, available: null}),
  disks: section({items: []}),
  temps: section({values: {}}),
  apps: section({items: []}),
  tasks: section({items: []}),
};
const DATA = {
  system: ['hostname', 'version', 'model', 'cores', 'physmem', 'uptimeSeconds', 'product'],
  pools: ['items'], alerts: ['items'], usage: ['cpu', 'available'], disks: ['items'],
  temps: ['values'], apps: ['items'], tasks: ['items'],
};
const pick = (name, s) => Object.fromEntries(DATA[name].map(k => [k, s[k]]));

// Shown after a restart until the first read comes back, so the view isn't blank.
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  for (const name of Object.keys(state)) {
    const s = saved[name];
    if (!s || typeof s !== 'object' || !num(s.at)) continue;
    for (const key of DATA[name]) if (key in s) state[name][key] = s[key];
    state[name].at = s.at;
  }
}

function snapshot() {
  const out = {connected: Boolean(connection)};
  for (const [name, s] of Object.entries(state)) out[name] = Object.assign(pick(name, s), {at: s.at, error: s.error});
  return out;
}
const publish = () => dashledge.emit(snapshot());
function remember() {
  const out = {};
  for (const [name, s] of Object.entries(state)) out[name] = Object.assign(pick(name, s), {at: s.at});
  dashledge.storage.set('last', out);
}

const scrubbing = () => state.pools.items.some(p => p.scan && p.scan.state === 'SCANNING');

const readers = {
  async system() {
    Object.assign(state.system, parseSystem(await call('api/v2.0/system/info')));
    return EVERY.system;
  },
  async pools() {
    state.pools.items = parsePools(await call('api/v2.0/pool'));
    return scrubbing() ? SCRUBBING : EVERY.pools;
  },
  async alerts() {
    state.alerts.items = parseAlerts(await call('api/v2.0/alert/list'));
    return EVERY.alerts;
  },
  async usage() {
    const end = Math.floor(Date.now() / SEC);
    const json = await call('api/v2.0/reporting/netdata_get_data', {
      graphs: [{name: 'cpu'}, {name: 'memory'}],
      query: {start: end - 120, end, aggregate: false},
    });
    Object.assign(state.usage, parseUsage(json));
    return EVERY.usage;
  },
  async disks() {
    state.disks.items = parseDisks(await call('api/v2.0/disk?extra.pools=true'));
    return EVERY.disks;
  },
  async temps() {
    state.temps.values = parseTemps(await call('api/v2.0/disk/temperatures', {name: [], include_thresholds: false}));
    return EVERY.temps;
  },
  async apps() {
    state.apps.items = parseApps(await call('api/v2.0/app'));
    return EVERY.apps;
  },
  async tasks() {
    // Either list may be missing or refused on its own; one that answers still counts.
    const [replication, cloud] = await Promise.allSettled([call('api/v2.0/replication'), call('api/v2.0/cloudsync')]);
    if (replication.status === 'rejected' && cloud.status === 'rejected') throw replication.reason;
    const items = [];
    if (replication.status === 'fulfilled') items.push(...list(replication.value, 'replication tasks').map(replicationTask));
    if (cloud.status === 'fulfilled') items.push(...list(cloud.value, 'cloud sync tasks').map(cloudTask));
    state.tasks.items = items.slice(0, MAX_ITEMS);
    return EVERY.tasks;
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
    // A route this TrueNAS doesn't have won't appear, so look again only now and then.
    s.failures += 1;
    const missing = error?.kind === 'missing';
    Object.assign(s, {error: problem(error), next: Date.now() + (missing ? 10 * MIN : retryDelay(s.failures))});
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
