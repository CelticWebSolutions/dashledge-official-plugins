import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

// The replies in tests/speedtest-tracker/ were written from Speedtest Tracker's source
// (v1.15.2) and its API docs, not recorded: no server and no API token were at hand.
// SOURCES.md says which file follows which source.
const NAME = 'speedtest-tracker';
const history = sample(NAME, 'results-history.json');
const latest = sample(NAME, 'results-latest.json');
const empty = sample(NAME, 'results-empty.json');
const latestFailed = sample(NAME, 'results-latest-failed.json');
const latestRunning = sample(NAME, 'results-latest-running.json');
const runCreated = sample(NAME, 'run-created.json');
const runForbidden = sample(NAME, 'run-forbidden.json');
const resultsForbidden = sample(NAME, 'results-forbidden.json');
const unauthenticated = sample(NAME, 'unauthenticated.json');

const ADDRESS = 'http://speedtest.test:8080/';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 10, 27, 19);   // an hour after the newest result
const MIN = 60 * 1000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const LATEST_URL = ADDRESS + 'api/v1/results?sort=-created_at&page%5Bsize%5D=1&per_page=1';
const HISTORY_URL = ADDRESS + 'api/v1/results?sort=-created_at&page%5Bsize%5D=500&per_page=500';

// Replies by request. `overrides.latest`/`history`/`run` replace one; a function is called.
const server = (overrides = {}) => (url, init) => {
  const pick = (name, reply) => {
    const o = overrides[name];
    return o === undefined ? reply : typeof o === 'function' ? o(url, init) : o;
  };
  if (url.startsWith(ADDRESS + 'api/v1/results?')) {
    return new URL(url).searchParams.get('page[size]') === '1' ? pick('latest', {json: latest}) : pick('history', {json: history});
  }
  if (url === ADDRESS + 'api/v1/speedtests/run') return pick('run', {status: 201, json: runCreated});
  return {status: 404, json: {message: 'Not Found'}};
};

const start = (options = {}) => loadConnector(NAME, {connections, start: START, ...options});
// The connector reads the newest result first, then the history on the next tick.
const ready = async c => { await c.settle(); await c.advance(1000); };

function model() {
  const {SpeedtestModel: m} = loadViewScript(NAME, 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));
}
const M = model();
const prefs = (values = {}) => M.settings(values);

test('the manifest asks for a bearer token, two commands and nothing else', () => {
  const m = manifest(NAME);
  assert.equal(m.sources.auth, 'bearer');
  assert.deepEqual(m.sources.test, ['api/v1/stats'], 'Test reads a route that needs Read results and answers on an empty install');
  assert.deepEqual(m.connector.commands, ['refresh', 'run']);
  assert.equal(m.connector.hosts, undefined, 'no host besides the connection');
  assert.deepEqual(m.permissions, ['settings', 'ui']);
  assert.equal(m.images, undefined);
  assert.ok(m.sources.setup.steps.some(s => s.includes('Settings → API Tokens') && s.includes('Create API token')));
  assert.ok(m.sources.setup.steps.some(s => s.includes('Read results')));
  assert.ok(!m.settings.some(s => /token|key|password/i.test(s.id)), 'no credential in a setting');
});

test('the newest result and the last week arrive slimmed, in Mbps, with nothing private', async () => {
  const c = start({respond: server()});
  await ready(c);
  assert.deepEqual(c.requests.map(r => [r.method, r.url]), [['GET', LATEST_URL], ['GET', HISTORY_URL]]);
  const data = c.last();
  assert.equal(data.connected, true);
  assert.equal(data.latest.at, START);
  assert.equal(data.latest.error, null);
  assert.equal(data.latest.total, 168);
  const item = data.latest.item;
  assert.equal(item.id, 1000);
  assert.equal(item.at, Date.UTC(2026, 10, 27, 18, 0, 2), 'created_at read as UTC');
  assert.equal(item.status, 'completed');
  assert.equal(item.down, 935.25, 'bytes per second × 8 ÷ 10⁶');
  assert.equal(item.up, 39.45);
  assert.equal(item.ping, 9.84);
  assert.equal(typeof item.jitter, 'number');
  assert.equal(item.loss, null, 'Ookla left out packet loss on this one');
  assert.deepEqual([item.server, item.location], ['Example Networks', 'Springfield, IL']);
  assert.deepEqual(item.bench.down, {passed: true, limit: 500});
  assert.equal(item.healthy, true);
  assert.equal(item.isp, 'Example Fiber', 'the newest result names its internet provider');
  assert.deepEqual([item.latDown, item.latUp], [24.1, 41.1], 'latency under load, each way');

  assert.equal(data.history.at, START + 1000);
  assert.equal(data.history.items.length, 168);
  assert.ok(data.history.items.every((i, n, all) => n === 0 || all[n - 1].at > i.at), 'newest first');
  assert.ok(data.history.items.every(i => i.isp === undefined), 'the history stays small: no provider on each result');
  const failed = data.history.items.find(i => i.status === 'failed');
  assert.equal(failed.down, null);
  assert.match(failed.error, /ConfigurationError/);
  const text = JSON.stringify(data);
  for (const secret of ['198.51.100.7', '172.17.0.2', '00:00:00:00:00:00', '192.0.2.10', 'speedtest.example.net', 'speedtest.net/result']) {
    assert.ok(!text.includes(secret), 'no ' + secret + ' reaches the view');
  }
});

test('the reading, details and status chip for a fresh result', async () => {
  const c = start({respond: server()});
  await ready(c);
  const data = c.last();
  const s = M.status(data, prefs(), START + 2000);
  assert.equal(s.kind, 'ready');
  assert.equal(s.interval, 60, 'hourly tests, worked out from the gaps');
  assert.deepEqual(s.chip, {kind: 'ok', label: 'Tested 1 hour ago', short: '1 hour ago', note: ''});
  assert.equal(s.reading.id, 1000);
  assert.deepEqual(M.speed(s.reading.down), {value: '935', unit: 'Mbps'});
  assert.deepEqual(M.speed(1210), {value: '1.21', unit: 'Gbps'});
  assert.deepEqual(M.speed(8.44), {value: '8.4', unit: 'Mbps'});
  assert.deepEqual(M.speed(null), {value: '–', unit: 'Mbps'});
  const details = M.details(s.reading, START, 0);
  assert.deepEqual(details.map(d => d.id), ['jitter', 'server', 'when']);
  assert.equal(details.find(d => d.id === 'when').value, '18:00 · 1 hour ago');
  assert.equal(details.find(d => d.id === 'server').value, 'Example Networks · Springfield, IL');
  assert.equal(M.clock(Date.UTC(2026, 10, 26, 18), START, 0), 'Thu 18:00', 'another day names it');
  assert.equal(M.clock(START, START, 300), '14:00', 'in the viewer’s zone');
});

test('thresholds: the placement’s own, else Speedtest Tracker’s benchmarks', async () => {
  const c = start({respond: server()});
  await ready(c);
  const items = c.last().history.items;
  const dip = items.find(i => i.down < 500);
  const lowUp = items.find(i => i.status === 'completed' && i.up < 20);
  // No settings: Speedtest Tracker's own thresholds (500 down, 20 up, 50 ms) decide.
  assert.deepEqual(M.low(dip, prefs()), {down: true, up: false, ping: false, any: true});
  assert.equal(M.low(lowUp, prefs()).up, true);
  assert.deepEqual(M.limits(items, prefs()), {down: 500, up: 20});
  // The placement expects 900 down: ordinary results below it are marked, a slow upload isn't
  // marked against Speedtest Tracker's 20 when the placement sets 10.
  const p = prefs({download: 900, upload: 10});
  assert.deepEqual(M.limits(items, p), {down: 900, up: 10});
  assert.equal(M.low(lowUp, p).up, false);
  const marked = items.filter(i => M.low(i, p).down).length;
  assert.ok(marked > 2 && marked < items.length / 2, 'some, not all, results fall below 900');
  assert.equal(M.low(items.find(i => i.status === 'failed'), p).any, false, 'a failed test is no reading');

  const day = M.summary(items, prefs(), START);
  assert.deepEqual([day.tests, day.failed, day.low], [24, 0, 2], 'the evening dip, twice');
  const week = M.summary(items, prefs({window: '7d'}), START);
  assert.deepEqual([week.tests, week.failed], [168, 2]);
  assert.ok(week.down > 850 && week.down < 950);
});

test('the chart: two lines, thresholds, low marks and failed ticks inside its box', async () => {
  const c = start({respond: server()});
  await ready(c);
  const items = c.last().history.items;
  const box = {width: 1400, height: 400, left: 64, right: 12, top: 12, bottom: 34, offset: 0};
  const week = M.chart(items, prefs({window: '7d', download: 900}), START, box);
  assert.equal(week.points, 166);
  assert.deepEqual(week.top, {down: 1000, up: 50});
  assert.match(week.down, /^M[\d.]+ [\d.]+(L[\d.]+ [\d.]+)+$/);
  assert.equal(week.down.split(/[ML]/).filter(Boolean).length, 166);
  assert.equal(week.failed.length, 2);
  assert.ok(week.limitDown > 12 && week.limitDown < 400 - 34);
  assert.ok(week.marks.length > 2);
  for (const p of [...week.marks, ...week.failed]) assert.ok(p.x >= 64 && p.x <= 1400 - 12);
  assert.deepEqual(week.ticks.map(t => [t.label, t.up]), [['0', '0'], ['500', '25'], ['1 G', '50']]);
  assert.deepEqual(week.times.map(t => t.label), ['Sat', 'Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri']);
  const day = M.chart(items, prefs(), START, box);
  assert.equal(day.points, 24);
  assert.deepEqual(day.times.map(t => t.label), ['00:00', '06:00', '12:00', '18:00']);
  assert.deepEqual(M.chart(items, prefs(), START, {...box, offset: 300}).times.map(t => t.label), ['18:00', '00:00', '06:00', '12:00'], 'the viewer’s own hours, 5 hours behind UTC');
  // A day with no tests breaks the line instead of drawing a ramp across it.
  const gappy = items.filter(i => i.at < START - 3 * DAY || i.at > START - 2 * DAY);
  assert.equal((M.chart(gappy, prefs({window: '7d'}), START, box).down.match(/M/g) || []).length, 2);
  const none = M.chart([], prefs(), START, box);
  assert.deepEqual([none.points, none.down, none.limitDown], [0, '', null]);
});

test('Speedtest Tracker with no results yet says so, not loading or an error', async () => {
  const c = start({respond: server({latest: {json: empty}, history: {json: empty}})});
  await ready(c);
  const data = c.last();
  assert.deepEqual([data.latest.item, data.latest.at, data.latest.error], [null, START, null]);
  assert.deepEqual(M.status(data, prefs(), START), {kind: 'empty'});
});

test('a first test that failed or is running is still “no results”, saying which', async () => {
  const failedOnly = {...empty, data: latestFailed.data};
  const c = start({respond: server({latest: {json: latestFailed}, history: {json: failedOnly}})});
  await ready(c);
  const s = M.status(c.last(), prefs(), START + 2000);
  assert.equal(s.kind, 'empty');
  assert.equal(s.latest.status, 'failed');
  assert.equal(s.latest.error, 'Ookla server selection failed: no servers available');
  assert.equal(s.chip.kind, 'failed');
  const r = start({respond: server({latest: {json: latestRunning}, history: {json: empty}})});
  await ready(r);
  const running = M.status(r.last(), prefs(), START + 2000);
  assert.deepEqual([running.kind, running.latest.status, running.chip.kind], ['empty', 'running', 'running']);
});

test('before the first reply the view hears it’s loading; with no connection, nothing is read', async () => {
  const c = start({respond: server()});
  assert.deepEqual(M.status(c.emitted[0], prefs(), START), {kind: 'loading'});
  await c.settle();
  const none = loadConnector(NAME, {respond: server(), start: START});
  await none.advance(60 * 1000);
  assert.equal(none.requests.length, 0);
  assert.deepEqual(M.status(none.last(), prefs(), START), {kind: 'unconnected'});
  assert.deepEqual(await none.command('run', {}), {ok: false, error: 'Choose a Speedtest Tracker server first.'});
  assert.equal(none.requests.length, 0);
});

test('a failed newest test: the chip says so, the reading stays on the last good one', async () => {
  const c = start({respond: server({latest: {json: latestFailed}})});
  await ready(c);
  const s = M.status(c.last(), prefs(), START + 2000);
  assert.equal(s.chip.kind, 'failed');
  assert.equal(s.chip.label, 'Last test failed');
  assert.equal(s.chip.note, 'Ookla server selection failed: no servers available');
  assert.equal(s.reading.id, 1000, 'the newest completed result');
  assert.equal(s.latest.id, 1001);
});

test('a running test is read every 10 seconds, and the chip says it’s testing', async () => {
  let running = true;
  const c = start({respond: server({latest: () => ({json: running ? latestRunning : latest})})});
  await ready(c);
  assert.equal(M.status(c.last(), prefs(), START + 2000).chip.kind, 'running');
  const count = () => c.requests.filter(r => r.url === LATEST_URL).length;
  const before = count();
  await c.advance(10 * 1000);
  assert.equal(count(), before + 1, 'again after 10 s while it runs');
  running = false;
  const histories = c.requests.filter(r => r.url === HISTORY_URL).length;
  await c.advance(12 * 1000);
  assert.ok(c.requests.filter(r => r.url === HISTORY_URL).length > histories, 'a changed newest result reads the history again');
  const n = count();
  await c.advance(30 * 1000);
  assert.equal(count(), n, 'then back to once a minute');
  await c.advance(31 * 1000);
  assert.equal(count(), n + 1);
});

test('overdue: a result older than twice the schedule, worked out or chosen', async () => {
  const c = start({respond: server()});
  await ready(c);
  const data = c.last();
  // Freshly read, but the newest test is 3 hours old: tests run hourly.
  const later = {...data, latest: {...data.latest, at: START + 2 * HOUR}};
  const s = M.status(later, prefs(), START + 2 * HOUR + 1000);
  assert.equal(s.chip.kind, 'overdue');
  assert.equal(s.chip.label, 'No test for 3 hours');
  assert.equal(s.chip.note, 'Tests run every hour. The newest is 3 hours ago.');
  // The placement says tests run every 6 hours: 3 hours is fine.
  assert.equal(M.status(later, prefs({schedule: '360'}), START + 2 * HOUR + 1000).chip.kind, 'ok');
  assert.equal(M.interval([]), null);
  assert.equal(M.interval(data.history.items.filter(i => i.at > START - 3 * HOUR)), null, 'too few gaps to tell');
});

test('a refused token is told apart from one without Read results, an old release and an unreachable server', async () => {
  const cases = [
    [{status: 401, json: unauthenticated}, 'auth', 'Speedtest Tracker refused the API token (HTTP 401).'],
    [{status: 403, json: resultsForbidden}, 'auth', 'This API token can’t read results. Create one with Read results ticked.'],
    [{status: 404, text: '<html>Not Found</html>'}, 'format', 'This address has no Speedtest Tracker API v1. It needs Speedtest Tracker 1.2 or later.'],
    [{status: 200, text: '<!doctype html><title>Sign in</title>'}, 'format', 'The address answered with something that isn’t Speedtest Tracker’s API. Check the address.'],
    [{status: 503, text: 'Service Unavailable'}, 'unreachable', 'Speedtest Tracker answered HTTP 503.'],
    [() => { throw new Error('connect ECONNREFUSED'); }, 'unreachable', 'Speedtest Tracker didn’t answer. connect ECONNREFUSED'],
  ];
  for (const [reply, kind, message] of cases) {
    const c = start({respond: server({latest: reply, history: reply})});
    await ready(c);
    const data = c.last();
    assert.deepEqual(data.latest.error, {kind, message});
    const s = M.status(data, prefs(), START);
    assert.deepEqual(s, {kind: 'unavailable', error: message, auth: kind === 'auth'});
  }
});

test('a failed refresh keeps the last data, marks it offline, backs off, and Retry reads at once', async () => {
  let down = false;
  const c = start({respond: server({latest: () => (down ? {status: 502, text: 'Bad Gateway'} : {json: latest})})});
  await ready(c);
  down = true;
  await c.advance(60 * 1000);
  const data = c.last();
  assert.equal(data.latest.item.id, 1000, 'the last good result stays');
  assert.equal(data.latest.error.message, 'Speedtest Tracker answered HTTP 502.');
  const s = M.status(data, prefs(), c.clock.now);
  assert.equal(s.kind, 'ready');
  assert.deepEqual([s.chip.kind, s.chip.label, s.chip.note], ['offline', 'Updated 1 min ago', 'Speedtest Tracker answered HTTP 502.']);
  const count = () => c.requests.filter(r => r.url === LATEST_URL).length;
  const n = count();
  // The failed read was a second before the clock now: the next is 10 s after it.
  await c.advance(8 * 1000);
  assert.equal(count(), n, 'waits 10 s after the first failure');
  await c.advance(1000);
  assert.equal(count(), n + 1);
  await c.advance(28 * 1000);
  assert.equal(count(), n + 1, 'then 30 s');
  down = false;
  assert.deepEqual(await c.command('refresh', {}), {ok: true});
  await c.settle();
  assert.equal(count(), n + 2, 'Retry reads now');
  assert.equal(c.last().latest.error, null);
  assert.equal(M.status(c.last(), prefs(), c.clock.now).chip.kind, 'ok');
});

test('the last good data survives a restart, marked offline until Speedtest Tracker answers', async () => {
  const storage = {};
  const first = start({respond: server(), storage});
  await ready(first);
  const stored = JSON.stringify(storage);
  assert.ok(stored.length < 256 * 1024, 'within the declared storage');
  assert.ok(!stored.includes('198.51.100.7'));
  const later = START + 3 * HOUR;
  const second = loadConnector(NAME, {connections, storage, start: later, respond: () => { throw new Error('connect ETIMEDOUT'); }});
  const restored = second.emitted[0];
  assert.equal(restored.latest.item.id, 1000);
  assert.equal(restored.history.items.length, 168);
  assert.equal(restored.latest.at, START);
  const s = M.status(restored, prefs(), later);
  assert.deepEqual([s.kind, s.chip.kind, s.chip.label], ['ready', 'offline', 'Updated 3 hours ago']);
  await second.settle();
  assert.equal(second.last().latest.error.kind, 'unreachable');
  assert.equal(second.last().latest.item.id, 1000);
});

test('the history reads a second page only while it’s still inside the week', async () => {
  // A 15-minute schedule: 500 results reach back only about five days.
  const page = (from, count, number) => ({json: {data: Array.from({length: count}, (_, i) => ({
    ...latest.data[0], id: 5000 - from - i,
    created_at: new Date(Date.UTC(2026, 10, 27, 18) - (from + i) * 15 * MIN).toISOString().slice(0, 19).replace('T', ' '),
  })), meta: {current_page: number, last_page: 3, total: 1500}}});
  const c = start({respond: server({history: url => (new URL(url).searchParams.get('page[number]') === '2' ? page(500, 500, 2) : page(0, 500, 1))})});
  await ready(c);
  const urls = c.requests.map(r => r.url);
  assert.ok(urls.includes(HISTORY_URL));
  assert.ok(urls.includes(ADDRESS + 'api/v1/results?sort=-created_at&page%5Bsize%5D=500&page%5Bnumber%5D=2&per_page=500'));
  assert.equal(urls.filter(u => u.includes('page%5Bnumber%5D=3')).length, 0, 'never past the week');
  const items = c.last().history.items;
  assert.ok(items.every(i => i.at >= START + 1000 - 7 * DAY), 'only the last 7 days');
  assert.equal(items.length, 668, 'every 15 minutes, back to a week before the read');
  assert.equal(M.interval(items), 15);
});

test('Run a test now: one POST, refused while a test runs, held for five minutes, and a token without the ability is explained', async () => {
  const c = start({respond: server()});
  await ready(c);
  assert.ok(c.requests.every(r => r.method === 'GET'), 'nothing but reads until asked');
  const answer = await c.command('run', {});
  assert.equal(answer.ok, true);
  const posts = c.requests.filter(r => r.method !== 'GET');
  assert.deepEqual(posts, [{url: ADDRESS + 'api/v1/speedtests/run', method: 'POST', body: '{}'}]);
  assert.deepEqual(await c.command('run', {}), {ok: false, error: 'A test was started a moment ago.'});
  assert.equal(c.requests.filter(r => r.method !== 'GET').length, 1);
  assert.deepEqual(M.runState(c.last(), prefs({run: true}), c.clock.now), {shown: true, enabled: false, label: 'Started'});
  assert.deepEqual(M.runState(c.last(), prefs(), c.clock.now), {shown: false}, 'off unless the placement turns it on');

  const busy = start({respond: server({latest: {json: latestRunning}})});
  await ready(busy);
  assert.deepEqual(await busy.command('run', {}), {ok: false, error: 'A test is already running.'});
  assert.ok(busy.requests.every(r => r.method === 'GET'));

  const readOnly = start({respond: server({run: {status: 403, json: runForbidden}})});
  await ready(readOnly);
  assert.deepEqual(await readOnly.command('run', {}), {ok: false, error: 'This API token can’t run tests. Create one with Run speedtest ticked.'});
  const r = M.runState(readOnly.last(), prefs({run: true}), readOnly.clock.now);
  assert.deepEqual([r.enabled, r.error], [true, 'This API token can’t run tests. Create one with Run speedtest ticked.']);
});

// A week of results every `every` minutes, newest first, as pages of `size`.
const week = (every, size = 500) => url => {
  const number = Number(new URL(url).searchParams.get('page[number]') || 1);
  const all = Math.floor(7 * DAY / (every * MIN)) + 10;
  const from = (number - 1) * size;
  return {json: {data: Array.from({length: Math.max(0, Math.min(size, all - from))}, (_, i) => ({
    ...latest.data[0], id: 90000 - from - i,
    created_at: new Date(Date.UTC(2026, 10, 27, 18) - (from + i) * every * MIN).toISOString().slice(0, 19).replace('T', ' '),
  })), meta: {current_page: number, last_page: Math.ceil(all / size), total: all}}};
};

test('a week of five-minute tests is saved within the 256 KiB storage grant', async () => {
  const LIMIT = manifest(NAME).connector.storage;
  assert.equal(LIMIT, 256 * 1024);
  // Storage that refuses a value past the grant, as Dashledge does.
  const storage = new Proxy({}, {set(target, key, value) {
    if (value.length > LIMIT) throw new Error('Storage is full');
    target[key] = value;
    return true;
  }});
  const c = start({respond: server({history: week(5)}), storage});
  await ready(c);
  const data = c.last();
  assert.equal(data.history.error, null, 'the read succeeds');
  assert.equal(data.history.items.length, 1000, 'the view gets every result read');
  assert.ok(JSON.stringify(data.history.items).length > LIMIT, 'more than the grant holds');
  const saved = JSON.parse(storage.last);
  assert.ok(storage.last.length <= 192 * 1024, 'saved with room to spare: ' + storage.last.length);
  assert.ok(saved.history.items.length > 300 && saved.history.items.length < 1000, saved.history.items.length + ' saved');
  assert.deepEqual(saved.history.items.map(i => i.id), data.history.items.slice(0, saved.history.items.length).map(i => i.id), 'the newest');

  // After a restart the saved results show until the first read.
  const again = loadConnector(NAME, {connections, storage, start: START + HOUR, respond: () => { throw new Error('connect ETIMEDOUT'); }});
  assert.equal(again.emitted[0].history.items.length, saved.history.items.length);
});

test('storage that fails never fails a read', async () => {
  const storage = new Proxy({}, {set() { throw new Error('Storage is full'); }});
  const c = start({respond: server(), storage});
  await ready(c);
  assert.equal(c.last().latest.error, null);
  assert.equal(c.last().history.error, null);
  assert.equal(c.last().history.items.length, 168);
  await c.advance(MIN);
  assert.equal(c.last().latest.error, null, 'and the next read too');
});

test('two taps on Run a test now at once send one POST, and a failed one can be tried again', async () => {
  let release, reply = {status: 201, json: runCreated};
  const held = new Promise(r => { release = r; });
  let hold = true;
  const c = start({respond: server({run: async () => { if (hold) await held; return reply; }})});
  await ready(c);
  const first = c.command('run', {});
  await c.settle();
  assert.deepEqual(await c.command('run', {}), {ok: false, error: 'A test was started a moment ago.'});
  release();
  assert.equal((await first).ok, true);
  assert.equal(c.requests.filter(r => r.method === 'POST').length, 1);

  // A failure clears the hold, so the next tap tries again.
  hold = false;
  reply = {status: 500, json: {message: 'Server Error'}};
  const other = start({respond: server({run: () => reply})});
  await ready(other);
  assert.deepEqual(await other.command('run', {}), {ok: false, error: 'Speedtest Tracker answered HTTP 500.'});
  reply = {status: 201, json: runCreated};
  assert.equal((await other.command('run', {})).ok, true);
  assert.equal(other.requests.filter(r => r.method === 'POST').length, 2);
  const failing = start({respond: server({run: () => { throw new Error('connect ECONNREFUSED'); }})});
  await ready(failing);
  assert.equal((await failing.command('run', {})).ok, false);
  assert.match((await failing.command('run', {})).error, /didn’t answer/, 'tried again, not held');
});

test('a server with a lower API_MAX_RESULTS: on 422 the history is read at its own page size', async () => {
  const SMALL = ADDRESS + 'api/v1/results?sort=-created_at';
  const c = start({respond: server({history: url => (new URL(url).searchParams.has('page[size]')
    ? {status: 422, json: {message: 'The page.size field must not be greater than 100.'}}
    : week(60, 25)(url))})});
  await ready(c);
  const urls = c.requests.map(r => r.url);
  assert.equal(urls.filter(u => u === HISTORY_URL).length, 1, 'asked for 500 once');
  assert.ok(urls.includes(SMALL), 'then the server’s own size');
  assert.ok(urls.includes(SMALL + '&page%5Bnumber%5D=2'));
  const data = c.last();
  assert.equal(data.history.error, null);
  assert.ok(data.history.items.length >= 167 && data.history.items.length <= 168, data.history.items.length + ' results, a week hourly');
  assert.ok(urls.filter(u => u.startsWith(SMALL) && !u.includes('size')).length <= 10, 'at most 10 pages');
  // Ten minutes on, it doesn't ask for 500 again.
  await c.advance(10 * MIN);
  assert.equal(c.requests.filter(r => r.url === HISTORY_URL).length, 1);
  assert.ok(c.requests.filter(r => r.url === SMALL).length >= 2, 'read again at the small size');
});

test('settings are tidied', () => {
  assert.deepEqual(prefs(), {window: '24h', down: 0, up: 0, schedule: null, run: false, appearance: 'auto'});
  assert.deepEqual(prefs({window: '7d', download: '950', upload: -3, schedule: '60', run: true, appearance: 'light'}), {window: '7d', down: 950, up: 0, schedule: 60, run: true, appearance: 'light'});
  assert.equal(prefs({appearance: 'sepia'}).appearance, 'auto');
  assert.equal(prefs({schedule: '7'}).schedule, null);
  assert.equal(M.niceTop(935 * 1.05), 1000);
  assert.equal(M.niceTop(41), 50);
});

test('the gauge maps a speed onto its non-linear marks, and widens past 1 Gbps', () => {
  const g = M.gauge(500);
  assert.deepEqual(g.ticks.map(t => t.label), ['0', '5', '10', '50', '100', '250', '500', '750', '1000']);
  assert.equal(g.frac, 6 / 8, '500 sits on its mark');
  assert.equal(M.gauge(0).frac, 0);
  assert.equal(M.gauge(1000).frac, 1);
  assert.equal(M.gauge(7.5).frac, 1.5 / 8, 'halfway between 5 and 10');
  let last = -1;
  for (const v of [0, 1, 5, 9, 10, 40, 100, 249, 250, 600, 999, 1000]) { const f = M.gauge(v).frac; assert.ok(f >= last, 'never runs backwards at ' + v); last = f; }
  const big = M.gauge(2500);
  assert.equal(big.ticks.at(-1).label, '10G');
  assert.equal(big.frac, 5 / 8);
  assert.equal(M.gauge(50000).frac, 1, 'clamped at the top');
  assert.deepEqual([M.gauge(null).frac, M.gauge(null).known, M.gauge(-4).known], [0, false, false]);
});

test('the manifest offers Appearance: automatic, light or dark', () => {
  const s = manifest(NAME).settings.find(x => x.id === 'appearance');
  assert.equal(s.type, 'choice');
  assert.deepEqual(s.options.map(o => o.value), ['auto', 'light', 'dark']);
  assert.equal(s.default, 'auto');
});
