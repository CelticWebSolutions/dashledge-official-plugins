// Speedtest Tracker: the latest speed test and the last week of results, from one server.
//
// Dashledge adds the API token (Authorization: Bearer) to every request to the connection,
// so this file never sees it. It reads one route, read-only, and may send one command:
//   api/v1/results?sort=-created_at&page[size]=1     the newest result, every minute
//                                                    (every 10 seconds while a test runs)
//   api/v1/results?sort=-created_at&page[size]=500   the last 7 days, every 10 minutes and
//                                                    whenever a new result appears
//   POST api/v1/speedtests/run                       only from the view's Run a test now
//
// The list is sorted newest first and windowed here, rather than with filter[start_at],
// because that filter changed meaning in Speedtest Tracker 1.15 and older 1.x releases
// read a bare date as "equal to". per_page is sent beside page[size] for the releases
// before 1.10 that took the page size from it. A server whose API_MAX_RESULTS is below 500
// refuses that size with 422; then the history is read at the server's own page size.
//
// A connector serves every placement on the connection, and placement settings reach only
// the view. So the connector always reads the widest window a placement may ask for (7
// days) and each view filters it and applies its own thresholds. Each result is slimmed to
// the few numbers the view draws: Speedtest Tracker's `data` holds the network's external
// and internal IP and MAC address, and none of that leaves this file.

const LATEST_EVERY = 60 * 1000;
const LATEST_RUNNING = 10 * 1000;
const HISTORY_EVERY = 10 * 60 * 1000;
const WINDOW = 7 * 24 * 60 * 60 * 1000;
const PAGE_SIZE = 500;
const MAX_PAGES = 2;
const MAX_ITEMS = 1000;
// At the server's own page size, after a 422: at most this many pages a read.
const MAX_SMALL_PAGES = 10;
// What the saved copy may take of the 256 KiB storage grant, leaving room to spare.
const STORE_BUDGET = 192 * 1024;
const RUN_HOLD = 5 * 60 * 1000;
const TICK = 1000;
const RUNNING = ['started', 'checking', 'running', 'benchmarking', 'waiting'];

const connection = dashledge.connection;
const base = connection ? connection.address : '';

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const int = v => (Number.isInteger(v) && v > 0 ? v : null);
const round = (v, places) => (v === null ? null : Math.round(v * 10 ** places) / 10 ** places);

// Why a read failed, for the view: `auth` (the token was refused or can't read results),
// `format` (not Speedtest Tracker's API v1, such as an older release or a sign-in page),
// or `unreachable` (no answer, or an HTTP error).
class ReadError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
const problem = error => ({kind: error?.kind || 'unreachable', message: str(String(error?.message || error), 160)});

async function get(path) {
  let response;
  try {
    response = await fetch(base + path, {headers: {accept: 'application/json'}});
  } catch (error) {
    throw new ReadError('unreachable', 'Speedtest Tracker didn’t answer. ' + str(String(error?.message || error), 120));
  }
  if (response.status === 401) throw new ReadError('auth', 'Speedtest Tracker refused the API token (HTTP 401).');
  if (response.status === 403) throw new ReadError('auth', 'This API token can’t read results. Create one with Read results ticked.');
  if (response.status === 404) throw new ReadError('format', 'This address has no Speedtest Tracker API v1. It needs Speedtest Tracker 1.2 or later.');
  if (response.status === 429) throw new ReadError('unreachable', 'Speedtest Tracker asked to slow down (HTTP 429).');
  if (!response.ok) {
    const error = new ReadError('unreachable', 'Speedtest Tracker answered HTTP ' + response.status + '.');
    error.status = response.status;
    throw error;
  }
  try {
    return await response.json();
  } catch {
    throw new ReadError('format', 'The address answered with something that isn’t Speedtest Tracker’s API. Check the address.');
  }
}

// "2026-11-27 18:00:02" in UTC, Speedtest Tracker's own time zone unless APP_TIMEZONE was
// changed (its docs say to leave it), as epoch milliseconds. ISO strings work too.
function when(v) {
  const s = str(v, 40);
  const m = s.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/);
  if (!m) return 0;
  const ms = Date.parse(m[1] + 'T' + m[2] + (m[3] || '') + (m[4] || 'Z'));
  return Number.isFinite(ms) ? ms : 0;
}

// Bytes per second, as Speedtest Tracker stores Ookla's bandwidth, in megabits per second.
const mbps = v => (num(v) === null || v < 0 ? null : round(v * 8 / 1e6, 2));

// A benchmark from Speedtest Tracker's own thresholds: passed, and the value it tested.
function benchmark(b) {
  if (!b || typeof b !== 'object' || typeof b.passed !== 'boolean') return null;
  return {passed: b.passed, limit: num(b.benchmark_value)};
}

// What the view needs about one result, and nothing else.
function slim(r) {
  const data = r.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : {};
  const status = str(r.status, 20).toLowerCase() || 'completed';
  const bench = r.benchmarks && typeof r.benchmarks === 'object' && !Array.isArray(r.benchmarks) ? r.benchmarks : {};
  const item = {
    id: int(r.id) ?? 0,
    at: when(r.created_at),
    status,
    down: mbps(r.download),
    up: mbps(r.upload),
    ping: round(num(r.ping), 2),
    jitter: round(num(data.ping?.jitter), 2),
    loss: round(num(data.packetLoss), 2),
    scheduled: r.scheduled !== false,
    healthy: typeof r.healthy === 'boolean' ? r.healthy : null,
    bench: {down: benchmark(bench.download), up: benchmark(bench.upload), ping: benchmark(bench.ping)},
  };
  if (status === 'completed') {
    item.server = str(data.server?.name, 80);
    item.location = str(data.server?.location, 80);
  }
  if (status === 'failed') item.error = str(data.message, 160) || 'The test failed.';
  return item;
}

// The newest result only also carries what its gauge and footer show: the internet provider
// and the latency under load in each direction. Never an IP address or the MAC.
function extras(r) {
  const data = r?.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : {};
  if (str(r?.status, 20).toLowerCase() !== 'completed' && r?.status !== undefined) return {};
  const out = {};
  const isp = str(data.isp, 80);
  if (isp) out.isp = isp;
  const down = round(num(data.download?.latency?.iqm), 1), up = round(num(data.upload?.latency?.iqm), 1);
  if (down !== null) out.latDown = down;
  if (up !== null) out.latUp = up;
  return out;
}

function parsePage(json) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.data)) {
    throw new ReadError('format', 'Speedtest Tracker sent results this widget doesn’t understand.');
  }
  const items = json.data.filter(r => r && typeof r === 'object' && int(r.id)).map(slim).filter(i => i.at);
  return {items, last: int(json.meta?.last_page) ?? 1, total: num(json.meta?.total) ?? items.length};
}

// size 0 leaves the page size to the server.
const route = (size, page) => 'api/v1/results?sort=-created_at' + (size ? '&page%5Bsize%5D=' + size : '')
  + (page > 1 ? '&page%5Bnumber%5D=' + page : '') + (size ? '&per_page=' + size : '');

// After `failures` failures in a row: 10 s, 30 s, 1, 2, then 5 minutes.
const retryDelay = failures => [10, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1] * 1000;

const section = () => ({at: 0, error: null, failures: 0, next: 0, busy: false});
const state = {
  latest: Object.assign(section(), {item: null, total: 0}),
  history: Object.assign(section(), {items: []}),
};
const run = {at: 0, error: ''};
let runStarting = false;
// The history's page size: PAGE_SIZE, or 0 (the server's own) once it refused that with 422.
let pageSize = PAGE_SIZE;

// Shown after a restart until the first read comes back, so the view isn't blank.
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  if (saved.latest && typeof saved.latest === 'object') {
    Object.assign(state.latest, {item: saved.latest.item && typeof saved.latest.item === 'object' ? saved.latest.item : null,
      total: num(saved.latest.total) ?? 0, at: num(saved.latest.at) ?? 0});
  }
  if (saved.history && Array.isArray(saved.history.items)) {
    Object.assign(state.history, {items: saved.history.items.slice(0, MAX_ITEMS), at: num(saved.history.at) ?? 0});
  }
}

const inProgress = () => RUNNING.includes(state.latest.item?.status);

function snapshot() {
  const {latest, history} = state;
  return {
    connected: Boolean(connection),
    latest: {item: latest.item, total: latest.total, at: latest.at, error: latest.error},
    history: {items: history.items, at: history.at, error: history.error},
    run: {at: run.at, error: run.error, hold: RUN_HOLD},
  };
}

const publish = () => dashledge.emit(snapshot());

// The saved copy keeps the newest results that fit STORE_BUDGET: a week of five-minute
// tests is more than the storage grant holds. It's only shown until the first read after a
// restart, so a shorter chart for those seconds is fine. A storage failure never fails a read.
function savedCopy(items) {
  const {latest, history} = state;
  return {latest: {item: latest.item, total: latest.total, at: latest.at}, history: {items, at: history.at}};
}
function remember() {
  try {
    let items = state.history.items;
    let text = JSON.stringify(savedCopy(items));
    while (text.length > STORE_BUDGET && items.length) {
      items = items.slice(0, Math.floor(items.length * Math.min(0.9, STORE_BUDGET / text.length)));
      text = JSON.stringify(savedCopy(items));
    }
    dashledge.storage.set('last', savedCopy(items));
  } catch {
    // Nothing saved this time; the next good read tries again.
  }
}

const readers = {
  async latest() {
    const before = state.latest.item;
    const page = await get(route(1, 1));
    const {items, total} = parsePage(page);
    const item = items[0] ? Object.assign(items[0], extras(page.data[0])) : null;
    Object.assign(state.latest, {item, total: item ? total : 0});
    // A new or finished result: read the history again so the chart and reading agree.
    const changed = (item?.id || 0) !== (before?.id || 0) || (item?.status || '') !== (before?.status || '');
    if (changed && state.history.at) state.history.next = Math.min(state.history.next, Date.now());
    return inProgress() ? LATEST_RUNNING : LATEST_EVERY;
  },
  async history() {
    const now = Date.now();
    let items = [];
    for (let page = 1; page <= (pageSize ? MAX_PAGES : MAX_SMALL_PAGES); page++) {
      let result;
      try {
        result = parsePage(await get(route(pageSize, page)));
      } catch (error) {
        // API_MAX_RESULTS is below our page size: start again at the server's own.
        if (error.status !== 422 || !pageSize) throw error;
        pageSize = 0;
        items = [];
        page = 0;
        continue;
      }
      items = items.concat(result.items);
      const oldest = result.items[result.items.length - 1];
      if (page >= result.last || !oldest || oldest.at < now - WINDOW || items.length >= MAX_ITEMS) break;
    }
    const seen = new Set();
    state.history.items = items.filter(i => i.at >= now - WINDOW && !seen.has(i.id) && seen.add(i.id))
      .sort((a, b) => b.at - a.at).slice(0, MAX_ITEMS);
    return HISTORY_EVERY;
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
  // The newest result first, so the history it may ask for starts after it.
  if (!state.latest.busy && state.latest.next <= now) read('latest');
  if (!state.history.busy && state.history.next <= now && !state.latest.busy) read('history');
}

// Retry: read everything now, forgetting the backoff.
dashledge.onCommand('refresh', () => {
  for (const s of Object.values(state)) if (!s.busy) { s.next = 0; s.failures = 0; }
  due();
  return {ok: Boolean(connection)};
});

// Run a test now. It needs a token with Run speedtest, and a test fills the connection
// for about half a minute, so it's refused while one runs and held for five minutes.
dashledge.onCommand('run', async () => {
  if (!connection) return {ok: false, error: 'Choose a Speedtest Tracker server first.'};
  if (inProgress()) return {ok: false, error: 'A test is already running.'};
  if (runStarting || (run.at && Date.now() - run.at < RUN_HOLD)) return {ok: false, error: 'A test was started a moment ago.'};
  // Held from before the request goes out, so a second tap can't send a second one.
  runStarting = true;
  let response;
  try {
    response = await fetch(base + 'api/v1/speedtests/run', {
      method: 'POST',
      headers: {'content-type': 'application/json', accept: 'application/json'},
      body: '{}',
    });
  } catch (error) {
    runStarting = false;
    run.error = 'Speedtest Tracker didn’t answer. ' + str(String(error?.message || error), 120);
    publish();
    return {ok: false, error: run.error};
  }
  runStarting = false;
  if (!response.ok) {
    run.error = response.status === 403 ? 'This API token can’t run tests. Create one with Run speedtest ticked.'
      : response.status === 401 ? 'Speedtest Tracker refused the API token (HTTP 401).'
      : response.status === 404 ? 'This Speedtest Tracker can’t run tests from its API. It needs 1.6 or later.'
      : 'Speedtest Tracker answered HTTP ' + response.status + '.';
    publish();
    return {ok: false, error: run.error};
  }
  Object.assign(run, {at: Date.now(), error: ''});
  // The queued test shows up as the newest result: look for it soon.
  state.latest.next = Math.min(state.latest.next, Date.now() + 2000);
  publish();
  return {ok: true, at: run.at};
});

publish();
due();
setInterval(due, TICK);
