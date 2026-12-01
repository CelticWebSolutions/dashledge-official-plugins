// Uptime Kuma: which monitors are down, pending, in maintenance or up, from one Uptime Kuma
// server, read one of two ways (the connection's type):
//
//   metrics  GET metrics, Uptime Kuma's Prometheus endpoint, with HTTP basic auth. Dashledge
//            adds the API key (any username), so this file never sees it. Every 30 seconds.
//            The reply is Prometheus text, so it needs code: this file parses it and keeps a
//            short history of each monitor's checks for the heartbeat bar.
//   status   GET api/status-page/<slug> (the page, its incidents and monitors, every 5 minutes)
//            and api/status-page/heartbeat/<slug> (each monitor's last 100 checks, every
//            minute), without a credential: what the status page shows the public.
//
// Uptime Kuma's own API is Socket.IO with a sign-in inside it, which a connector can't use
// because it never holds the password. Both routes here are read-only.
//
// The slug is a placement setting, and settings reach only the view. So a view asks for its
// page with the `watch` command, again every couple of minutes while it's open; this file
// reads each page somebody asked for and forgets one nobody has asked about for 10 minutes.
//
// The view gets one object: {connected, type, metrics, pages}. Each section keeps its last
// good data and says when it was read and why the latest read failed, if it did.

const METRICS_EVERY = 30 * 1000;
const PAGE_EVERY = 5 * 60 * 1000;
const BEATS_EVERY = 60 * 1000;
const FORGET_PAGE = 10 * 60 * 1000;
const MAX_PAGES = 8;
const MAX_MONITORS = 300;
const HISTORY = 40;
const MAX_TEXT = 4 * 1024 * 1024;
const TICK = 1000;

const connection = dashledge.connection;
const base = connection ? connection.address : '';
const type = connection && connection.type === 'status' ? 'status' : 'metrics';

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// Uptime Kuma's status codes, and what the view calls them.
const STATUS = {0: 'down', 1: 'up', 2: 'pending', 3: 'maintenance'};
const status = code => STATUS[code] || 'unknown';
// One letter per check for the view's heartbeat bar: up, down, pending, maintenance, or ? when
// the check said something else.
const BEAT = {up: 'u', down: 'd', pending: 'p', maintenance: 'm'};
const beat = name => BEAT[name] || '?';

// Why a read failed, for the view: `auth` (the key or password was refused), `missing` (no
// such status page, or no metrics endpoint), `format` (an answer that isn't Uptime Kuma's,
// such as a proxy's sign-in page) or `unreachable` (no answer, or another HTTP error).
class ReadError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
const problem = error => ({kind: error?.kind || 'unreachable', message: str(String(error?.message || error), 200)});

async function request(path, accept) {
  try {
    return await fetch(base + path, {headers: {accept}});
  } catch (error) {
    throw new ReadError('unreachable', 'Uptime Kuma didn’t answer. ' + str(String(error?.message || error), 120));
  }
}

// ---- Metrics ------------------------------------------------------------------------

// One Prometheus sample line: name{label="value",…} number. Values may escape \\, \" and \n.
function parseLine(line) {
  const m = line.match(/^([a-zA-Z_:][a-zA-Z0-9_:]*)(?:\{(.*)\})?\s+(\S+)/);
  if (!m) return null;
  const labels = {};
  if (m[2]) {
    const re = /([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"\s*,?\s*/gy;
    let part;
    while ((part = re.exec(m[2]))) labels[part[1]] = part[2].replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c));
  }
  const value = Number(m[3]);
  return Number.isFinite(value) ? {name: m[1], labels, value} : null;
}

// Labels Uptime Kuma fills with "null", or "https://" for a monitor without a URL, say nothing.
const label = v => (v && v !== 'null' && v !== 'undefined' && v !== 'https://' && v !== 'http://' ? str(v, 300) : '');
const WANTED = new Set(['monitor_status', 'monitor_response_time', 'monitor_cert_days_remaining', 'monitor_cert_is_valid', 'monitor_uptime_ratio']);

// Every monitor in the reply, keyed by its id (Uptime Kuma 2) or else its name (1.23).
// Groups are left out: their own monitors are listed, and a group's status repeats theirs.
function parseMetrics(text) {
  if (typeof text !== 'string' || !/^# (HELP|TYPE) /m.test(text)) {
    throw new ReadError('format', 'The address answered with something that isn’t Uptime Kuma’s metrics. Check the address.');
  }
  const monitors = new Map();
  for (const line of text.split('\n')) {
    if (!line.startsWith('monitor_')) continue;
    const sample = parseLine(line);
    if (!sample || !WANTED.has(sample.name)) continue;
    const l = sample.labels;
    const name = label(l.monitor_name);
    const id = /^\d+$/.test(l.monitor_id || '') ? l.monitor_id : '';
    if (!name && !id) continue;
    const key = id ? 'id:' + id : 'name:' + name;
    let m = monitors.get(key);
    if (!m) {
      if (monitors.size >= MAX_MONITORS) continue;
      m = {key, name: name || 'Monitor ' + id, kind: str(l.monitor_type, 40), target: label(l.monitor_url) || label(l.monitor_hostname),
        port: label(l.monitor_port), status: 'unknown', ms: null, certDays: null, certValid: null, uptime: null};
      monitors.set(key, m);
    }
    if (sample.name === 'monitor_status') m.status = status(sample.value);
    else if (sample.name === 'monitor_response_time') m.ms = sample.value >= 0 ? sample.value : null;
    else if (sample.name === 'monitor_cert_days_remaining') m.certDays = Math.round(sample.value);
    else if (sample.name === 'monitor_cert_is_valid') m.certValid = sample.value === 1;
    else if (sample.name === 'monitor_uptime_ratio' && l.window === '1d') m.uptime = Math.min(1, Math.max(0, sample.value));
  }
  return [...monitors.values()].filter(m => m.kind !== 'group');
}

// ---- Status pages --------------------------------------------------------------------

const SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const cleanSlug = v => {
  const slug = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return SLUG.test(slug) ? slug : '';
};

// A heartbeat's time: "2026-11-27 18:59:30.000" in UTC, or an ISO string.
function when(v) {
  if (typeof v !== 'string') return null;
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(v) ? v.replace(' ', 'T') + (/[zZ]|[+-]\d{2}:?\d{2}$/.test(v) ? '' : 'Z') : v;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

function parsePage(json) {
  if (!json || typeof json !== 'object' || !json.config || !Array.isArray(json.publicGroupList)) {
    throw new ReadError('format', 'The address answered with something that isn’t an Uptime Kuma status page. Check the address.');
  }
  const showCert = json.config.showCertificateExpiry === true;
  const monitors = [];
  for (const group of json.publicGroupList) {
    for (const m of Array.isArray(group?.monitorList) ? group.monitorList : []) {
      if (!m || !Number.isInteger(m.id) || monitors.length >= MAX_MONITORS) continue;
      const days = num(m.certExpiryDaysRemaining);
      monitors.push({id: m.id, name: str(m.name) || 'Monitor ' + m.id, kind: str(m.type, 40), group: str(group.name, 120),
        target: m.sendUrl ? label(m.url) : '', certDays: showCert && days !== null ? Math.round(days) : null,
        certValid: showCert && days !== null ? m.validCert === true : null});
    }
  }
  // Uptime Kuma 2 lists `incidents`; 1.23 sends its one pinned incident as `incident`, or null.
  const listed = Array.isArray(json.incidents) ? json.incidents : json.incident && typeof json.incident === 'object' ? [json.incident] : [];
  const incidents = listed.filter(i => i && i.active !== false).slice(0, 3)
    .map(i => ({title: str(i.title, 200), content: str(i.content, 600), style: str(i.style, 20), at: when(i.lastUpdatedDate) ?? when(i.createdDate)}));
  const maintenance = (Array.isArray(json.maintenanceList) ? json.maintenanceList : []).slice(0, 3)
    .map(m => ({title: str(m?.title, 200), description: str(m?.description, 600)}));
  return {title: str(json.config.title, 120), description: str(json.config.description, 300), monitors, incidents, maintenance};
}

// Each monitor's latest status, its response times and how long it has been in that status.
function parseBeats(json) {
  if (!json || typeof json !== 'object' || !json.heartbeatList || typeof json.heartbeatList !== 'object') {
    throw new ReadError('format', 'Uptime Kuma sent heartbeats this widget doesn’t understand.');
  }
  const beats = {};
  for (const [id, list] of Object.entries(json.heartbeatList)) {
    if (!/^\d+$/.test(id) || !Array.isArray(list) || !list.length) continue;
    const valid = list.filter(b => b && typeof b === 'object');
    const last = valid[valid.length - 1];
    if (!last) continue;
    let since = when(last.time);
    for (let i = valid.length - 2; i >= 0 && valid[i].status === last.status; i--) since = when(valid[i].time) ?? since;
    // A run that fills the whole list started before it: say "at least".
    const whole = valid.every(b => b.status === last.status);
    beats[id] = {status: status(last.status), ms: num(last.ping), at: when(last.time), since, sinceAtLeast: whole,
      history: valid.slice(-HISTORY).map(b => (b.status === 1 ? num(b.ping) : null)),
      trail: valid.slice(-HISTORY).map(b => beat(status(b.status))).join('')};
  }
  const uptime = {};
  for (const [key, v] of Object.entries(json.uptimeList || {})) {
    const m = key.match(/^(\d+)_24$/);
    if (m && num(v) !== null) uptime[m[1]] = Math.min(1, Math.max(0, v));
  }
  return {beats, uptime};
}

// ---- State ---------------------------------------------------------------------------

// After `failures` failures in a row: 10 s, 30 s, 1, 2, then 5 minutes.
const retryDelay = failures => [10, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1] * 1000;

const section = () => ({at: 0, error: null, failures: 0, next: 0, busy: false, restored: false});
const metrics = Object.assign(section(), {monitors: []});
// Per monitor (metrics): its last response times, the status of each of those checks, and
// when its status last changed.
const histories = new Map(), trails = new Map(), changes = new Map();
// Per slug: {asked, page: section + data, beats: section + data}.
const pages = new Map();

function newPage(slug) {
  return {slug, asked: Date.now(), page: Object.assign(section(), {title: '', description: '', monitors: [], incidents: [], maintenance: []}),
    beats: Object.assign(section(), {beats: {}, uptime: {}})};
}

// Shown after a restart until the first read comes back, marked as restored.
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  if (type === 'metrics' && saved.metrics && Array.isArray(saved.metrics.monitors)) {
    Object.assign(metrics, {monitors: saved.metrics.monitors.slice(0, MAX_MONITORS), at: num(saved.metrics.at) ?? 0, restored: true});
    for (const [key, list] of Object.entries(saved.histories || {})) if (Array.isArray(list)) histories.set(key, list.slice(-HISTORY));
    for (const [key, trail] of Object.entries(saved.trails || {})) if (typeof trail === 'string') trails.set(key, trail.slice(-HISTORY));
    for (const [key, v] of Object.entries(saved.changes || {})) if (v && typeof v === 'object') changes.set(key, v);
  }
  if (type === 'status' && saved.pages && typeof saved.pages === 'object') {
    for (const [slug, p] of Object.entries(saved.pages)) {
      if (!cleanSlug(slug) || pages.size >= MAX_PAGES || !p) continue;
      const entry = newPage(slug);
      if (p.page) Object.assign(entry.page, p.page, {busy: false, error: null, failures: 0, next: 0, restored: true});
      if (p.beats) Object.assign(entry.beats, p.beats, {busy: false, error: null, failures: 0, next: 0, restored: true});
      // Read again now; forgotten in 10 minutes unless a view asks for it again.
      pages.set(slug, entry);
    }
  }
}

const sectionOut = s => ({at: s.at, error: s.error, restored: s.restored});

function metricsOut() {
  return Object.assign(sectionOut(metrics), {
    monitors: metrics.monitors.map(m => Object.assign({}, m, {
      history: histories.get(m.key) || [],
      trail: trails.get(m.key) || '',
      since: changes.get(m.key)?.since ?? null,
    })),
  });
}

function pageOut(entry) {
  const {page, beats} = entry;
  const monitors = page.monitors.map(m => {
    const b = beats.beats[String(m.id)];
    return Object.assign({}, m, {key: 'id:' + m.id, status: b ? b.status : 'unknown', ms: b ? b.ms : null,
      since: b ? b.since : null, sinceAtLeast: b ? b.sinceAtLeast : false, history: b ? b.history : [], trail: b ? b.trail || '' : '',
      uptime: beats.uptime[String(m.id)] ?? null});
  });
  // The page's state is its worse section: a missing page, then a failed read of either.
  const error = page.error || beats.error;
  return {title: page.title, description: page.description, incidents: page.incidents, maintenance: page.maintenance, monitors,
    at: page.at && beats.at ? Math.min(page.at, beats.at) : 0, error, restored: page.restored || beats.restored};
}

function snapshot() {
  const out = {connected: Boolean(connection), type};
  if (type === 'metrics') out.metrics = metricsOut();
  else out.pages = Object.fromEntries([...pages].map(([slug, entry]) => [slug, pageOut(entry)]));
  return out;
}

const publish = () => dashledge.emit(snapshot());

// What's stored must stay under the manifest's `storage` (256 KiB), or Dashledge refuses the
// write. STORE_BUDGET leaves room to spare. When everything doesn't fit, response-time
// histories go first, then monitors that are up, then whole pages, least recently asked first.
const STORE_BUDGET = 240 * 1024;
const bytes = v => unescape(encodeURIComponent(JSON.stringify(v))).length;
const WORST = {down: 0, pending: 1, maintenance: 2, unknown: 3, up: 4};
// The longest start of `list` whose JSON fits in `budget` bytes.
function fitting(list, budget) {
  const out = [];
  let size = 2;
  for (const item of list) {
    const n = bytes(item) + 1;
    if (size + n > budget) break;
    out.push(item);
    size += n;
  }
  return out;
}

function storedMetrics() {
  const monitors = metrics.monitors.slice().sort((a, b) => (WORST[a.status] ?? 3) - (WORST[b.status] ?? 3));
  const at = metrics.at;
  for (const keep of [HISTORY, 10, 0]) {
    const kept = {}, keptTrails = {};
    if (keep) for (const [key, list] of histories) kept[key] = list.slice(-keep);
    if (keep) for (const [key, trail] of trails) keptTrails[key] = trail.slice(-keep);
    const value = {metrics: {monitors, at}, histories: kept, trails: keptTrails, changes: Object.fromEntries(changes)};
    if (bytes(value) <= STORE_BUDGET) return value;
  }
  // Still too much: as many monitors as fit, worst first, with their status changes.
  const kept = fitting(monitors, STORE_BUDGET / 2);
  const keys = new Set(kept.map(m => m.key));
  const changed = Object.fromEntries([...changes].filter(([key]) => keys.has(key)));
  return {metrics: {monitors: kept, at}, histories: {}, trails: {}, changes: changed};
}

// One page to store: in full, else without histories, else as many monitors as fit, worst first.
function storedPage({page, beats}, budget) {
  const build = (monitors, keep) => {
    const ids = new Set(monitors.map(m => String(m.id)));
    const pick = list => Object.fromEntries(Object.entries(list).filter(([id]) => ids.has(id)));
    const beatsOut = Object.fromEntries(Object.entries(pick(beats.beats)).map(([id, b]) => [id, {...b, history: keep ? (b.history || []).slice(-keep) : [], trail: keep ? (b.trail || '').slice(-keep) : ''}]));
    return {
      page: {at: page.at, title: page.title, description: page.description, monitors, incidents: page.incidents, maintenance: page.maintenance},
      beats: {at: beats.at, beats: beatsOut, uptime: pick(beats.uptime)},
    };
  };
  for (const keep of [HISTORY, 0]) {
    const value = build(page.monitors, keep);
    if (bytes(value) <= budget) return value;
  }
  const worst = id => WORST[beats.beats[String(id)]?.status] ?? 3;
  const value = build(fitting(page.monitors.slice().sort((a, b) => worst(a.id) - worst(b.id)), budget / 2), 0);
  return bytes(value) <= budget ? value : null;
}

function storedPages() {
  const out = {};
  let size = 20;
  const recent = [...pages.values()].filter(e => e.page.at).sort((a, b) => b.asked - a.asked);
  for (const entry of recent) {
    const room = STORE_BUDGET - size;
    const value = storedPage(entry, room);
    if (!value) continue;
    out[entry.slug] = value;
    size += bytes(value) + entry.slug.length + 4;
  }
  return {pages: out};
}

// Storing is a convenience for the next restart: a refused write must never fail the read.
function remember() {
  try {
    dashledge.storage.set('last', type === 'metrics' ? storedMetrics() : storedPages());
  } catch {
    try { dashledge.storage.set('last', null); } catch { /* nothing stored */ }
  }
}

// ---- Reads ---------------------------------------------------------------------------

async function readMetrics() {
  const response = await request('metrics', 'text/plain');
  if (response.status === 401 || response.status === 403) {
    throw new ReadError('auth', 'Uptime Kuma refused the API key (HTTP ' + response.status + '). Check it under Settings → API Keys.');
  }
  if (response.status === 404) {
    throw new ReadError('missing', 'Uptime Kuma has no metrics at this address. In Uptime Kuma 3, turn on Settings → General → Prometheus API.');
  }
  if (!response.ok) throw new ReadError('unreachable', 'Uptime Kuma answered HTTP ' + response.status + '.');
  const text = await response.text();
  if (text.length > MAX_TEXT) throw new ReadError('format', 'Uptime Kuma’s metrics are larger than this widget reads.');
  const list = parseMetrics(text);
  const now = Date.now(), seen = new Set();
  for (const m of list) {
    seen.add(m.key);
    const history = histories.get(m.key) || [];
    history.push(m.status === 'up' ? m.ms : null);
    histories.set(m.key, history.slice(-HISTORY));
    trails.set(m.key, ((trails.get(m.key) || '') + beat(m.status)).slice(-HISTORY));
    // When a status starts is known only once it changes while this connector watches.
    const before = changes.get(m.key);
    if (!before) changes.set(m.key, {status: m.status, since: null});
    else if (before.status !== m.status) changes.set(m.key, {status: m.status, since: now});
  }
  for (const key of [...histories.keys()]) if (!seen.has(key)) histories.delete(key);
  for (const key of [...trails.keys()]) if (!seen.has(key)) trails.delete(key);
  for (const key of [...changes.keys()]) if (!seen.has(key)) changes.delete(key);
  metrics.monitors = list;
  return METRICS_EVERY;
}

async function readJSON(path, what) {
  const response = await request(path, 'application/json');
  if (response.status === 404) {
    throw new ReadError('missing', 'Uptime Kuma has no status page “' + what + '”. Check the slug in this placement’s settings.');
  }
  if (!response.ok) throw new ReadError('unreachable', 'Uptime Kuma answered HTTP ' + response.status + '.');
  try {
    return await response.json();
  } catch {
    throw new ReadError('format', 'The address answered with something that isn’t Uptime Kuma. Check the address.');
  }
}

async function read(s, reader) {
  s.busy = true;
  try {
    const every = await reader();
    Object.assign(s, {at: Date.now(), error: null, failures: 0, next: Date.now() + every, restored: false});
    remember();
  } catch (error) {
    // Keep the last good data: the view shows it as stale, with its age and the reason.
    s.failures += 1;
    Object.assign(s, {error: problem(error), next: Date.now() + retryDelay(s.failures)});
  } finally {
    s.busy = false;
    publish();
    // A page just read lets its heartbeats go now, not at the next tick.
    if (type === 'status') due();
  }
}

const pageReader = entry => async () => {
  Object.assign(entry.page, parsePage(await readJSON('api/status-page/' + entry.slug, entry.slug)));
  return PAGE_EVERY;
};
const beatsReader = entry => async () => {
  Object.assign(entry.beats, parseBeats(await readJSON('api/status-page/heartbeat/' + entry.slug, entry.slug)));
  return BEATS_EVERY;
};

function due() {
  if (!connection) return;
  const now = Date.now();
  if (type === 'metrics') {
    if (!metrics.busy && metrics.next <= now) read(metrics, readMetrics);
    return;
  }
  let forgot = false;
  for (const [slug, entry] of pages) {
    if (now - entry.asked >= FORGET_PAGE) { pages.delete(slug); forgot = true; continue; }
    if (!entry.page.busy && entry.page.next <= now) read(entry.page, pageReader(entry));
    // Heartbeats wait until the page has been read once, and stop while it's missing, so a
    // wrong slug costs one request, not two (Uptime Kuma answers an empty list for it).
    if (!entry.beats.busy && entry.beats.next <= now && entry.page.at && entry.page.error?.kind !== 'missing') read(entry.beats, beatsReader(entry));
  }
  if (forgot) { remember(); publish(); }
}

// A view asks for its status page, and again now and then while it's open.
dashledge.onCommand('watch', args => {
  if (type !== 'status') return {ok: true, type};
  const slug = cleanSlug(args?.slug);
  if (!slug) return {ok: false, error: 'A status page slug is letters, digits and hyphens, such as home.'};
  let entry = pages.get(slug);
  if (!entry) {
    if (pages.size >= MAX_PAGES) {
      // Make room by forgetting the page asked about longest ago.
      const oldest = [...pages.values()].sort((a, b) => a.asked - b.asked)[0];
      pages.delete(oldest.slug);
    }
    entry = newPage(slug);
    pages.set(slug, entry);
    publish();
  }
  entry.asked = Date.now();
  due();
  return {ok: true, slug};
});

// Retry: read everything now, forgetting the backoff.
dashledge.onCommand('refresh', () => {
  const all = type === 'metrics' ? [metrics] : [...pages.values()].flatMap(e => [e.page, e.beats]);
  for (const s of all) if (!s.busy) { s.next = 0; s.failures = 0; }
  due();
  return {ok: Boolean(connection)};
});

publish();
due();
setInterval(due, TICK);
