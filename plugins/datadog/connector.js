// Datadog: monitor status, active incidents, SLOs with their error budget, and any metric
// query a placement asks for.
//
// The connection's address is the site's API origin, such as https://api.datadoghq.com
// (only its origin is used). Dashledge adds the access token to every request to it as
// `Authorization: Bearer …`, so this file never sees it. Every request is a GET:
//   api/v1/monitor/search   per monitor filter: the counts and up to 100 monitors, and
//                           the triggered ones (alert, warn, no data)     every 30 seconds
//   api/v2/incidents/search active and stable incidents, newest first    every 60 seconds
//   api/v1/slo/search       SLOs with their status and error budget       every 5 minutes
//   api/v1/query            per metric query: the last hour               every 60 seconds
//   api/v1/metrics          the metrics the org reported in the last day,
//                           so placements can offer them                  every 30 minutes
//
// A connector serves every placement on the connection, and placement settings reach only
// the view. So each view asks for its own monitor filter and metric query with the `watch`
// command, again every couple of minutes; this reads what was asked for in the last
// 10 minutes, keyed by the query, and forgets the rest. Every monitor (filter "") is always
// read. Each section keeps its last good data and says when it was read and why the latest
// read failed, so a token without `incident_read` still shows its monitors.

const MONITORS_EVERY = 30 * 1000;
const INCIDENTS_EVERY = 60 * 1000;
const SLOS_EVERY = 5 * 60 * 1000;
const METRIC_EVERY = 60 * 1000;
const METRIC_SPAN = 60 * 60;          // seconds of history for a metric
const FORGET = 10 * 60 * 1000;        // a filter or query nobody asked for in this long
const MAX_FILTERS = 8;                // monitor filters besides "every monitor"
const MAX_METRICS = 16;              // every placement's metrics together
const PER_VIEW = 5;                  // one placement's: four picked and a custom query
const AVAILABLE_EVERY = 30 * 60 * 1000;
const MAX_AVAILABLE = 2000;
const MAX_QUERY = 300;
const PER_PAGE = 100;
const MAX_INCIDENTS = 25;
const MAX_SLOS = 50;
const MAX_POINTS = 120;
const TICK = 1000;

const connection = dashledge.connection;
const base = connection ? connection.address : '';
// The address's host, such as api.datadoghq.com (the view maps it to the site's web app).
const site = (/^https:\/\/([a-z0-9.-]+)(?::\d+)?\//i.exec(base)?.[1] || '').toLowerCase();

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// Datadog sends times in seconds in some places and milliseconds in others: always ms.
const ms = v => { const n = num(v); return n && n > 0 ? (n < 1e11 ? n * 1000 : n) : 0; };
const iso = v => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : 0; };
const tags = v => (Array.isArray(v) ? v.filter(t => typeof t === 'string').slice(0, 24).map(t => t.slice(0, 120)) : []);
// A query a view sends: plain text, no control characters, trimmed to its limit.
const query = v => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_QUERY) : '');

// Why a read failed: `auth` (the token was refused or lacks the scope), `rate` (Datadog's
// rate limit), `query` (Datadog refused the query itself), `format` (not Datadog's JSON) or
// `unreachable` (no answer, or another HTTP error).
class ReadError extends Error {
  constructor(kind, message, status = 0) { super(message); this.kind = kind; this.status = status; }
}
const problem = error => ({kind: error?.kind || 'unreachable', message: str(String(error?.message || error), 200), status: error?.status || 0});

// Datadog's own words for an error, when it sends them: {"errors": ["…"]}.
async function reason(response) {
  try {
    const json = await response.json();
    const first = Array.isArray(json?.errors) ? json.errors[0] : null;
    return str(typeof first === 'string' ? first : first?.detail || first?.title || '', 160);
  } catch { return ''; }
}

async function get(path, scope) {
  let response;
  try {
    response = await fetch(base + path, {headers: {accept: 'application/json'}});
  } catch (error) {
    throw new ReadError('unreachable', 'Datadog didn’t answer. ' + str(String(error?.message || error), 120));
  }
  if (response.status === 401) throw new ReadError('auth', 'Datadog refused the token. It may have expired or been revoked.', 401);
  if (response.status === 403) {
    throw new ReadError('auth', 'The token can’t read this' + (scope ? ': it needs the ' + scope + ' scope.' : '.'), 403);
  }
  if (response.status === 429) throw new ReadError('rate', 'Datadog’s rate limit was reached. Trying again shortly.', 429);
  if (response.status === 400) throw new ReadError('query', (await reason(response)) || 'Datadog couldn’t read that query.', 400);
  if (response.status === 404) throw new ReadError('format', 'This address doesn’t answer like Datadog’s API. Use your site’s API address, such as https://api.datadoghq.com.', 404);
  if (!response.ok) throw new ReadError('unreachable', 'Datadog answered HTTP ' + response.status + '.', response.status);
  try {
    return await response.json();
  } catch {
    throw new ReadError('format', 'The address answered with something that isn’t Datadog’s API. Use your site’s API address, such as https://api.datadoghq.com.');
  }
}

// ---- Monitors -------------------------------------------------------------------------

const STATUSES = {'alert': 'alert', 'warn': 'warn', 'no data': 'nodata', 'ok': 'ok', 'ignored': 'ignored', 'skipped': 'skipped', 'unknown': 'unknown'};
const statusOf = v => STATUSES[str(v, 20).toLowerCase()] || 'unknown';
const TRIGGERED = 'status:(alert OR warn OR "no data")';

function monitor(m) {
  return {
    id: num(m.id) || 0, name: str(m.name, 300), status: statusOf(m.status), type: str(m.type, 40),
    // When it entered its current state; older replies have only when it last triggered.
    tags: tags(m.tags), since: ms(m.overall_state_modified) || ms(m.last_triggered_ts),
    priority: num(m.priority) && m.priority >= 1 && m.priority <= 5 ? m.priority : 0,
  };
}

function counts(json) {
  const out = {alert: 0, warn: 0, nodata: 0, ok: 0, muted: 0, total: 0};
  for (const c of Array.isArray(json?.counts?.status) ? json.counts.status : []) {
    const key = statusOf(c?.name), n = num(c?.count);
    if (n && n > 0 && key in out) out[key] += n;
  }
  for (const c of Array.isArray(json?.counts?.muted) ? json.counts.muted : []) {
    if (c?.name === true || c?.name === 'true') out.muted += num(c.count) || 0;
  }
  out.total = num(json?.metadata?.total_count) ?? out.alert + out.warn + out.nodata + out.ok;
  return out;
}

const search = q => 'api/v1/monitor/search?query=' + encodeURIComponent(q) + '&per_page=' + PER_PAGE + '&page=0';

async function readMonitors(filter) {
  const all = await get(search(filter), 'monitors_read');
  if (!all || !Array.isArray(all.monitors)) throw new ReadError('format', 'Datadog sent monitors this widget doesn’t understand.');
  // The triggered ones on their own, so a large org's alerts are never past the first page.
  // If Datadog won't run that search, the first page's own triggered monitors still show.
  let triggered = null;
  try {
    triggered = await get(search((filter ? filter + ' ' : '') + TRIGGERED), 'monitors_read');
  } catch (error) {
    if (error?.kind !== 'query' && error?.kind !== 'format') throw error;
  }
  const seen = new Set(), items = [];
  for (const m of [...(Array.isArray(triggered?.monitors) ? triggered.monitors : []), ...all.monitors]) {
    const item = m && typeof m === 'object' ? monitor(m) : null;
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    items.push(item);
  }
  return {counts: counts(all), items: items.slice(0, PER_PAGE * 2)};
}

// Each read's counts, for the last two hours: the trend under each count in the view.
const HISTORY_SPAN = 2 * 60 * 60 * 1000;
const HISTORY_MAX = 240;
function withHistory(s, result) {
  const now = Date.now(), c = result.counts;
  const kept = (Array.isArray(s.history) ? s.history : []).filter(h => Array.isArray(h) && h[0] > now - HISTORY_SPAN);
  kept.push([now, c.alert, c.warn, c.nodata, c.ok]);
  return Object.assign(result, {history: kept.slice(-HISTORY_MAX)});
}

// ---- Incidents ------------------------------------------------------------------------

const SEVERITIES = ['SEV-0', 'SEV-1', 'SEV-2', 'SEV-3', 'SEV-4', 'SEV-5'];
function incident(entry) {
  const i = entry?.data && typeof entry.data === 'object' ? entry.data : entry;
  const a = i?.attributes && typeof i.attributes === 'object' ? i.attributes : {};
  const severity = str(a.severity, 12).toUpperCase();
  return {
    id: str(i?.id, 64), publicId: num(a.public_id) && a.public_id > 0 ? a.public_id : 0, title: str(a.title, 300),
    severity: SEVERITIES.includes(severity) ? severity : 'UNKNOWN', state: str(a.state, 20).toLowerCase(),
    created: iso(a.created) || iso(a.declared), detected: iso(a.detected), customerImpacted: a.customer_impacted === true,
  };
}

async function readIncidents() {
  const json = await get('api/v2/incidents/search?query=' + encodeURIComponent('state:(active OR stable)') +
    '&sort=-created&page[size]=' + MAX_INCIDENTS, 'incident_read');
  const list = json?.data?.attributes?.incidents;
  if (!Array.isArray(list)) throw new ReadError('format', 'Datadog sent incidents this widget doesn’t understand.');
  return list.map(incident).filter(i => i.id && ['active', 'stable'].includes(i.state)).slice(0, MAX_INCIDENTS);
}

// ---- SLOs -----------------------------------------------------------------------------

const TIMEFRAMES = ['7d', '30d', '90d', 'custom'];
const SLO_STATES = ['ok', 'warning', 'breached', 'no_data'];
function slo(entry) {
  const s = entry?.data && typeof entry.data === 'object' ? entry.data : entry;
  const a = s?.attributes && typeof s.attributes === 'object' ? s.attributes : {};
  const thresholds = Array.isArray(a.thresholds) ? a.thresholds : [];
  const primary = thresholds[0] || {};
  const timeframe = TIMEFRAMES.includes(primary.timeframe) ? primary.timeframe : '';
  // overall_status has one entry per threshold: take the one for the primary timeframe.
  const statuses = Array.isArray(a.overall_status) ? a.overall_status : [];
  const status = statuses.find(o => o?.timeframe === timeframe) || statuses[0] || {};
  const sli = num(status.status) ?? num(a.status?.sli);
  const budget = num(status.error_budget_remaining) ?? num(a.status?.error_budget_remaining);
  const state = str(status.state || a.status?.state, 20).toLowerCase();
  return {
    id: str(s?.id, 64), name: str(a.name, 300), type: str(a.slo_type, 20), tags: tags(a.all_tags || a.tags),
    timeframe: str(status.timeframe, 8) || timeframe, target: num(status.target) ?? num(primary.target),
    warning: num(primary.warning), sli, budget, state: SLO_STATES.includes(state) ? state : sli === null ? 'no_data' : '',
  };
}

async function readSlos() {
  const json = await get('api/v1/slo/search?page[size]=' + MAX_SLOS + '&page[number]=0', 'slos_read');
  const list = json?.data?.attributes?.slos;
  if (!Array.isArray(list)) throw new ReadError('format', 'Datadog sent SLOs this widget doesn’t understand.');
  return list.map(slo).filter(s => s.id && s.name).slice(0, MAX_SLOS);
}

// ---- Metrics --------------------------------------------------------------------------

async function readMetric(q) {
  const to = Math.floor(Date.now() / 1000);
  const json = await get('api/v1/query?from=' + (to - METRIC_SPAN) + '&to=' + to + '&query=' + encodeURIComponent(q), 'timeseries_query');
  if (!json || !Array.isArray(json.series)) throw new ReadError('format', 'Datadog sent a metric this widget doesn’t understand.');
  if (json.status === 'error') throw new ReadError('query', str(json.error, 160) || 'Datadog couldn’t read that query.');
  const series = json.series[0];
  if (!series) return {name: '', unit: '', points: [], series: 0};
  let points = (Array.isArray(series.pointlist) ? series.pointlist : [])
    .filter(p => Array.isArray(p) && num(p[0]) !== null && num(p[1]) !== null).map(p => [ms(p[0]), p[1]]);
  // Keep the shape of the hour in at most MAX_POINTS, always with the newest point.
  if (points.length > MAX_POINTS) {
    const step = points.length / MAX_POINTS;
    points = Array.from({length: MAX_POINTS}, (_, i) => points[Math.min(points.length - 1, Math.round((i + 1) * step) - 1)]);
  }
  const unit = Array.isArray(series.unit) ? series.unit.find(u => u && typeof u === 'object') : null;
  return {name: str(series.display_name || series.expression || series.metric, 200), points, series: json.series.length,
    unit: str(unit?.short_name || unit?.plural || unit?.name, 20), unitFamily: str(unit?.family, 20), scale: num(unit?.scale_factor) || 1};
}

// ---- What can be graphed ---------------------------------------------------------------

// Every metric the org reported in the last day (needs metrics_read): only plain names.
async function readAvailable() {
  const json = await get('api/v1/metrics?from=' + (Math.floor(Date.now() / 1000) - 24 * 60 * 60), 'metrics_read');
  if (!json || !Array.isArray(json.metrics)) throw new ReadError('format', 'Datadog sent a metric list this widget doesn’t understand.');
  return {names: json.metrics.filter(n => typeof n === 'string' && /^[A-Za-z0-9_.]{1,128}$/.test(n)).slice(0, MAX_AVAILABLE)};
}

// ---- State ----------------------------------------------------------------------------

// After `failures` failures in a row: 10 s, 30 s, 1, 2, then 5 minutes. A rate limit waits
// longer, and a refused query or scope doesn't hammer Datadog either.
const retryDelay = (failures, kind) => (kind === 'rate' ? 120 : kind === 'query' || kind === 'auth' ? 300
  : [10, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1]) * 1000;

const section = extra => Object.assign({at: 0, error: null, failures: 0, next: 0, busy: false, asked: Date.now()}, extra);
const state = {
  monitors: new Map([['', section({counts: null, items: [], history: []})]]),
  incidents: section({items: []}),
  slos: section({items: []}),
  available: section({names: []}),
  metrics: new Map(),
};

// Shown after a restart until the first read comes back, so the view isn't blank.
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  const restore = (s, from) => { if (from && typeof from === 'object') Object.assign(s, {at: num(from.at) || 0, items: Array.isArray(from.items) ? from.items : [], counts: from.counts || s.counts, history: Array.isArray(from.history) ? from.history : s.history}); };
  restore(state.monitors.get(''), saved.monitors);
  restore(state.incidents, saved.incidents);
  restore(state.slos, saved.slos);
}

const view = s => ({at: s.at, error: s.error});
function snapshot() {
  const monitors = {}, metrics = {};
  for (const [filter, s] of state.monitors) monitors[filter] = Object.assign(view(s), {counts: s.counts, items: s.items, history: s.history});
  for (const [q, s] of state.metrics) metrics[q] = Object.assign(view(s), {name: s.name, unit: s.unit, unitFamily: s.unitFamily, scale: s.scale, points: s.points, series: s.series});
  return {connected: Boolean(connection), site, monitors, metrics,
    incidents: Object.assign(view(state.incidents), {items: state.incidents.items}),
    slos: Object.assign(view(state.slos), {items: state.slos.items}),
    available: Object.assign(view(state.available), {names: state.available.names})};
}
const publish = () => dashledge.emit(snapshot());

// Every monitor, the incidents and the SLOs: what a restart shows until Datadog answers.
function remember() {
  const all = state.monitors.get('');
  try {
    dashledge.storage.set('last', {
      monitors: {at: all.at, counts: all.counts, items: all.items.slice(0, 120), history: all.history},
      incidents: {at: state.incidents.at, items: state.incidents.items},
      slos: {at: state.slos.at, items: state.slos.items},
    });
  } catch (error) {
    console.warn('Couldn’t keep the last reading: ' + str(String(error?.message || error), 120));
  }
}

async function read(s, work, every) {
  s.busy = true;
  try {
    Object.assign(s, await work(), {at: Date.now(), error: null, failures: 0, next: Date.now() + every});
    remember();
  } catch (error) {
    // Keep the last good data: the view shows it as stale, with its age and the reason.
    s.failures += 1;
    Object.assign(s, {error: problem(error), next: Date.now() + retryDelay(s.failures, error?.kind)});
  } finally {
    s.busy = false;
    publish();
  }
}

function forget() {
  const now = Date.now();
  let gone = false;
  for (const map of [state.monitors, state.metrics]) {
    for (const [key, s] of map) if (key && now - s.asked > FORGET) { map.delete(key); gone = true; }
  }
  if (gone) publish();
}

function due() {
  if (!connection) return;
  forget();
  const now = Date.now();
  for (const [filter, s] of state.monitors) if (!s.busy && s.next <= now) read(s, async () => withHistory(s, await readMonitors(filter)), MONITORS_EVERY);
  if (!state.incidents.busy && state.incidents.next <= now) read(state.incidents, async () => ({items: await readIncidents()}), INCIDENTS_EVERY);
  if (!state.slos.busy && state.slos.next <= now) read(state.slos, async () => ({items: await readSlos()}), SLOS_EVERY);
  if (!state.available.busy && state.available.next <= now) read(state.available, readAvailable, AVAILABLE_EVERY);
  for (const [q, s] of state.metrics) if (!s.busy && s.next <= now) read(s, async () => readMetric(q), METRIC_EVERY);
}

// Keep one filter or query watched; the oldest unasked one makes room for a new one.
function ask(map, key, limit, make) {
  const now = Date.now();
  if (map.has(key)) { map.get(key).asked = now; return true; }
  const extra = [...map.keys()].filter(k => k);
  if (extra.length >= limit) {
    const oldest = extra.sort((a, b) => map.get(a).asked - map.get(b).asked)[0];
    if (now - map.get(oldest).asked < 60 * 1000) return false;
    map.delete(oldest);
  }
  map.set(key, make());
  return true;
}

// A view's filter and query. Answers whether each is being read.
dashledge.onCommand('watch', (args = {}) => {
  const filter = query(args?.monitors);
  // `metrics` is a list of queries; `metric`, one (older views).
  const metrics = [...new Set([...(Array.isArray(args?.metrics) ? args.metrics : []), args?.metric].map(query).filter(Boolean))].slice(0, PER_VIEW);
  const out = {monitors: true, metric: true, metrics: {}};
  if (filter) out.monitors = ask(state.monitors, filter, MAX_FILTERS, () => section({counts: null, items: [], history: []}));
  for (const q of metrics) {
    out.metrics[q] = ask(state.metrics, q, MAX_METRICS, () => section({name: '', unit: '', unitFamily: '', scale: 1, points: [], series: 0}));
    if (!out.metrics[q]) out.metric = false;
  }
  due();
  return out;
});

// Retry and Check now: read everything now, forgetting the backoff.
dashledge.onCommand('refresh', () => {
  const all = [...state.monitors.values(), state.incidents, state.slos, state.available, ...state.metrics.values()];
  for (const s of all) if (!s.busy) { s.next = 0; s.failures = 0; }
  due();
  return {ok: Boolean(connection)};
});

publish();
due();
setInterval(due, TICK);
