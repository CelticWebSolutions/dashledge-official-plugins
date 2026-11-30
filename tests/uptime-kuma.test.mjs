import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {loadConnector, loadViewScript, manifest, root, sample} from './harness.mjs';

// The replies in tests/uptime-kuma/ are written from Uptime Kuma's source and wiki, not
// recorded: no Uptime Kuma server was at hand. tests/uptime-kuma/SOURCES.md says which
// source each one follows.
const text = file => readFileSync(join(root, 'tests', 'uptime-kuma', file), 'utf8');
const METRICS = text('metrics.txt');
const METRICS_UP = text('metrics-all-up.txt');
const METRICS_OLD = text('metrics-1.23.txt');
const PAGE = sample('uptime-kuma', 'status-page.json');
const BEATS = sample('uptime-kuma', 'status-heartbeat.json');
const BEATS_UP = sample('uptime-kuma', 'status-heartbeat-all-up.json');
const MISSING = sample('uptime-kuma', 'status-page-missing.json');

const ADDRESS = 'http://kuma.test:3001/';
const START = Date.UTC(2026, 10, 27, 19);
const metricsConnection = [{address: ADDRESS, name: '', type: 'metrics'}];
const statusConnection = [{address: ADDRESS, name: '', type: 'status'}];

// Replies by route. `overrides` replaces one route's reply; a function is called.
const kuma = (overrides = {}) => (url, init) => {
  const route = url.slice(ADDRESS.length);
  const pick = (name, reply) => {
    const o = overrides[name];
    return o === undefined ? reply : typeof o === 'function' ? o(url, init) : o;
  };
  if (route === 'metrics') return pick('metrics', {text: METRICS, headers: {'content-type': 'text/plain; version=0.0.4'}});
  if (route === 'api/status-page/heartbeat/home') return pick('beats', {json: BEATS});
  if (route === 'api/status-page/home') return pick('page', {json: PAGE});
  if (route.startsWith('api/status-page/')) return {status: 404, json: MISSING};
  return {status: 404};
};

const metricsKuma = (options = {}) => loadConnector('uptime-kuma', {connections: metricsConnection, start: START, ...options});
const statusKuma = (options = {}) => loadConnector('uptime-kuma', {connections: statusConnection, start: START, ...options});
const gets = c => c.requests.filter(r => r.method === 'GET').map(r => r.url);
const byName = (list, name) => list.find(m => m.name === name);

// The view model, with each call's result copied out of its context as plain data.
function model() {
  const {UptimeKumaModel: m} = loadViewScript('uptime-kuma', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));
}
const PREFS = {slug: 'home', slugTyped: true, certDays: 14, showUp: true};

test('the manifest offers two read-only connection types and asks for nothing else', () => {
  const m = manifest('uptime-kuma');
  assert.equal(m.sources.max, 1);
  assert.deepEqual(m.sources.types.map(t => [t.id, t.auth, t.test]), [
    ['metrics', 'basic', ['api/entry-page']],
    ['status', 'none', ['api/entry-page']],
  ]);
  assert.ok(m.sources.types[0].setup.username.hint.includes('any word works'), 'the username Uptime Kuma ignores is explained');
  assert.equal(m.actions, undefined, 'no actions: nothing on the server changes');
  assert.deepEqual(m.connector.commands, ['refresh', 'watch']);
  assert.equal(m.connector.hosts, undefined, 'no host besides the connection');
  assert.deepEqual(m.permissions, ['settings', 'ui']);
  assert.deepEqual(m.settings.map(s => s.id), ['slug', 'certDays', 'showUp']);
});

test('metrics: every monitor from the Prometheus text, groups left out', async () => {
  const c = metricsKuma({respond: kuma()});
  await c.settle();
  assert.deepEqual(gets(c), [ADDRESS + 'metrics'], 'one read-only route');
  const data = c.last();
  assert.deepEqual([data.connected, data.type, data.metrics.at, data.metrics.error], [true, 'metrics', START, null]);
  const list = data.metrics.monitors;
  assert.deepEqual(list.map(m => m.name).sort(), ['Blog', 'DNS', 'Home Assistant', 'Mail "relay"', 'Nextcloud', 'Nightly backup', 'Plex', 'Router']);
  assert.equal(byName(list, 'Web apps'), undefined, 'the group is left out; its monitors are listed');
  const ha = byName(list, 'Home Assistant');
  assert.deepEqual([ha.key, ha.kind, ha.target, ha.status, ha.ms, ha.certDays, ha.certValid, ha.uptime], ['id:1', 'http', 'https://ha.example.com', 'up', 42, 61, true, 1]);
  const cloud = byName(list, 'Nextcloud');
  assert.deepEqual([cloud.status, cloud.ms, cloud.certDays, cloud.uptime], ['down', null, 9, 0.9583], 'a down monitor’s -1 ms is no reading');
  assert.deepEqual([byName(list, 'Plex').target, byName(list, 'Plex').port], ['plex.lan', '32400'], 'the "https://" Uptime Kuma gives a monitor without a URL is dropped');
  assert.equal(byName(list, 'Nightly backup').status, 'pending');
  assert.equal(byName(list, 'Mail "relay"').status, 'maintenance', 'escaped quotes in a label');
  assert.deepEqual([byName(list, 'Blog').certDays, byName(list, 'Blog').certValid], [-3, false]);
  assert.equal(byName(list, 'Router').certDays, null, 'no certificate for a ping');
  assert.deepEqual(ha.history, [42]);
});

test('metrics from Uptime Kuma 1.23, without monitor_id, key monitors by name', async () => {
  const c = metricsKuma({respond: kuma({metrics: {text: METRICS_OLD}})});
  await c.settle();
  const list = c.last().metrics.monitors;
  assert.deepEqual(list.map(m => m.key).sort(), ['name:Home Assistant', 'name:Nextcloud', 'name:Plex', 'name:Router']);
  assert.equal(byName(list, 'Router').uptime, null, 'no uptime ratio before 2.0');
});

test('metrics: response times build a history, and a status change starts a clock', async () => {
  let reply = METRICS;
  const c = metricsKuma({respond: kuma({metrics: () => ({text: reply})})});
  await c.settle();
  assert.equal(byName(c.last().metrics.monitors, 'Nextcloud').since, null, 'unknown until a change is seen');
  await c.advance(30000);
  reply = METRICS_UP;
  await c.advance(30000);
  const list = c.last().metrics.monitors;
  assert.equal(gets(c).length, 3, 'every 30 seconds');
  assert.deepEqual(byName(list, 'Home Assistant').history, [42, 42, 42]);
  assert.deepEqual(byName(list, 'Nextcloud').history, [null, null, 12], 'a failed check is a gap');
  assert.equal(byName(list, 'Nextcloud').since, START + 60000);
  assert.equal(byName(list, 'Home Assistant').since, null);
  for (let i = 0; i < 50; i++) await c.advance(30000);
  assert.equal(byName(c.last().metrics.monitors, 'Plex').history.length, 40, 'the last 40 checks');
});

test('metrics: a refused key, a missing endpoint, no answer and a page that isn’t Uptime Kuma', async () => {
  const M = model();
  const cases = [
    [{status: 401, text: 'Unauthorized'}, 'auth', /refused the API key \(HTTP 401\)/, true],
    [{status: 404, text: 'Not Found'}, 'missing', /Prometheus API/, true],
    [{status: 502, text: 'Bad Gateway'}, 'unreachable', /HTTP 502/, false],
    [() => { throw new Error('connect ECONNREFUSED'); }, 'unreachable', /didn’t answer\. connect ECONNREFUSED/, false],
    [{text: '<!doctype html><title>Sign in</title>'}, 'format', /isn’t Uptime Kuma’s metrics/, false],
  ];
  for (const [reply, kind, message, fix] of cases) {
    const c = metricsKuma({respond: kuma({metrics: reply})});
    await c.settle();
    const data = c.last();
    assert.equal(data.metrics.error.kind, kind);
    assert.match(data.metrics.error.message, message);
    const s = M.source(data, PREFS);
    assert.deepEqual([s.kind, s.fix], ['failed', fix]);
    assert.equal(M.freshness(s, START).kind, 'stale');
  }
});

test('metrics: a failure backs off, Retry reads again at once, and the reading recovers', async () => {
  let fail = true;
  const c = metricsKuma({respond: kuma({metrics: () => (fail ? {status: 503, text: ''} : {text: METRICS})})});
  await c.settle();
  await c.advance(9000);
  assert.equal(gets(c).length, 1, 'waits 10 s after the first failure');
  await c.advance(1000);
  assert.equal(gets(c).length, 2);
  fail = false;
  assert.deepEqual(await c.command('refresh'), {ok: true});
  await c.settle();
  assert.equal(gets(c).length, 3, 'Retry doesn’t wait for the backoff');
  const data = c.last();
  assert.deepEqual([data.metrics.error, data.metrics.at], [null, START + 10000]);
  assert.equal(model().source(data, PREFS).kind, 'ready');
});

test('metrics: a failed refresh keeps the last reading, marked stale', async () => {
  let fail = false;
  const c = metricsKuma({respond: kuma({metrics: () => (fail ? {status: 500, text: ''} : {text: METRICS})})});
  await c.settle();
  fail = true;
  await c.advance(30000);
  const M = model();
  const data = c.last();
  const s = M.source(data, PREFS);
  assert.equal(s.kind, 'ready');
  assert.equal(s.monitors.length, 8, 'the last good monitors stay');
  const f = M.freshness(s, START + 30000);
  assert.deepEqual([f.kind, f.label], ['stale', 'Updated just now']);
  assert.match(f.note, /HTTP 500/);
  assert.equal(M.freshness(M.source(data, PREFS), START + 5 * 60000).label, 'Updated 5 min ago');
});

test('metrics: after a restart the saved reading shows at once, stale until Uptime Kuma answers', async () => {
  const storage = {};
  const first = metricsKuma({respond: kuma(), storage});
  await first.settle();
  await first.advance(30000);
  let answer;
  const gate = new Promise(r => { answer = r; });
  const second = metricsKuma({respond: async () => { await gate; return {text: METRICS}; }, storage, start: START + 3600000});
  const M = model();
  const restored = second.emitted[0];
  assert.equal(restored.metrics.restored, true);
  assert.equal(restored.metrics.monitors.length, 8);
  assert.deepEqual(byName(restored.metrics.monitors, 'Home Assistant').history, [42, 42], 'the sparkline survives');
  const f = M.freshness(M.source(restored, PREFS), START + 3600000);
  assert.deepEqual([f.kind, f.label], ['stale', 'Updated 1 h ago']);
  assert.match(f.note, /restarted/);
  answer();
  await second.settle();
  const fresh = second.last();
  assert.equal(fresh.metrics.restored, false);
  assert.deepEqual(byName(fresh.metrics.monitors, 'Home Assistant').history, [42, 42, 42]);
  assert.equal(M.freshness(M.source(fresh, PREFS), START + 3600000).kind, 'live');
});

test('no connection: the view asks for a server', async () => {
  const c = loadConnector('uptime-kuma', {connections: [], start: START});
  await c.settle();
  assert.equal(c.requests.length, 0);
  assert.equal(c.last().connected, false);
  assert.equal(model().source(c.last(), PREFS).kind, 'unconnected');
});

test('status page: nothing is read until a placement asks for its page', async () => {
  const c = statusKuma({respond: kuma()});
  await c.settle();
  assert.equal(c.requests.length, 0);
  const M = model();
  assert.deepEqual(M.source(c.last(), PREFS), {kind: 'loading'});
  assert.deepEqual(M.source(c.last(), {...PREFS, slug: '', slugTyped: false}), {kind: 'needs-slug', typed: false});
  assert.deepEqual(await c.command('watch', {slug: '../admin'}), {ok: false, error: 'A status page slug is letters, digits and hyphens, such as home.'});
  assert.equal(c.requests.length, 0, 'a slug can’t step out of the route');
});

test('status page: the page, its incidents and each monitor’s heartbeats', async () => {
  const c = statusKuma({respond: kuma()});
  assert.deepEqual(await c.command('watch', {slug: 'Home'}), {ok: true, slug: 'home'});
  await c.settle();
  assert.deepEqual(gets(c), [ADDRESS + 'api/status-page/home', ADDRESS + 'api/status-page/heartbeat/home']);
  const page = c.last().pages.home;
  assert.equal(page.title, 'Home services');
  assert.equal(page.at, START);
  assert.deepEqual(page.incidents.map(i => [i.title, i.style]), [['Nextcloud upgrade', 'warning']]);
  assert.deepEqual(page.monitors.map(m => [m.name, m.group, m.status]), [
    ['Home Assistant', 'Services', 'up'], ['Nextcloud', 'Services', 'down'], ['Plex', 'Services', 'up'],
    ['Router', 'Network', 'up'], ['DNS', 'Network', 'down'],
  ]);
  const cloud = byName(page.monitors, 'Nextcloud');
  assert.equal(cloud.since, Date.UTC(2026, 10, 27, 18, 54, 30), 'the first of the 6 down checks');
  assert.equal(cloud.sinceAtLeast, false);
  assert.deepEqual([cloud.certDays, cloud.certValid, cloud.uptime], [9, true, 0.9583]);
  assert.equal(cloud.history.length, 40);
  assert.deepEqual(cloud.history.slice(-6), [null, null, null, null, null, null]);
  const ha = byName(page.monitors, 'Home Assistant');
  assert.equal(ha.sinceAtLeast, true, 'up for every check the page sent');
  assert.equal(ha.ms, BEATS.heartbeatList['1'].at(-1).ping);
  assert.deepEqual([byName(page.monitors, 'Plex').certDays, byName(page.monitors, 'Plex').certValid], [null, null], 'no certificate for a port check');

  const M = model();
  const s = M.source(c.last(), PREFS);
  assert.equal(s.kind, 'ready');
  const h = M.headline(s.monitors, PREFS, START);
  assert.deepEqual([h.tone, h.value, h.unit, h.title], ['down', '2', 'down', 'Monitors down']);
  assert.deepEqual(h.lines, [{name: 'Nextcloud', note: 'for 6 min'}, {name: 'DNS', note: 'for 2 min'}], 'longest down first');
  assert.equal(h.rest, '3 up');
});

test('status page: the page every 5 minutes, heartbeats every minute', async () => {
  const c = statusKuma({respond: kuma()});
  await c.command('watch', {slug: 'home'});
  await c.settle();
  for (let i = 0; i < 5; i++) { await c.command('watch', {slug: 'home'}); await c.advance(60000); }
  const urls = gets(c);
  assert.equal(urls.filter(u => u.endsWith('api/status-page/home')).length, 2);
  assert.equal(urls.filter(u => u.includes('heartbeat')).length, 6);
});

test('status page: a wrong slug says so, and asks no heartbeats', async () => {
  const c = statusKuma({respond: kuma()});
  await c.command('watch', {slug: 'nope'});
  await c.settle();
  assert.deepEqual(gets(c), [ADDRESS + 'api/status-page/nope']);
  const page = c.last().pages.nope;
  assert.equal(page.error.kind, 'missing');
  const s = model().source(c.last(), {...PREFS, slug: 'nope'});
  assert.deepEqual([s.kind, s.fix], ['failed', true]);
  assert.match(s.error, /no status page “nope”/);
});

test('status page: one nobody asks about is forgotten, and at most 8 are read', async () => {
  const c = statusKuma({respond: kuma()});
  await c.command('watch', {slug: 'home'});
  await c.settle();
  await c.advance(10 * 60000);
  assert.equal(c.last().pages.home, undefined, 'forgotten after 10 minutes');
  for (let i = 0; i < 10; i++) await c.command('watch', {slug: 'page-' + i});
  await c.settle();
  assert.deepEqual(Object.keys(c.last().pages), ['page-2', 'page-3', 'page-4', 'page-5', 'page-6', 'page-7', 'page-8', 'page-9']);
});

test('status page: after a restart the saved page shows at once, then refreshes', async () => {
  const storage = {};
  const first = statusKuma({respond: kuma(), storage});
  await first.command('watch', {slug: 'home'});
  await first.settle();
  const second = statusKuma({respond: kuma({beats: {json: BEATS_UP}}), storage, start: START + 600000});
  const restored = second.emitted[0].pages.home;
  assert.equal(restored.restored, true);
  assert.equal(byName(restored.monitors, 'Nextcloud').status, 'down');
  await second.settle();
  const fresh = second.last().pages.home;
  assert.equal(fresh.restored, false);
  const M = model();
  const h = M.headline(fresh.monitors, PREFS, START + 600000);
  assert.deepEqual([h.tone, h.value, h.title], ['up', '5', 'All up']);
});

test('the view model orders monitors worst first and words each row', () => {
  const M = model();
  const monitors = [
    {key: 'a', name: 'Zeta', status: 'up', ms: 12, history: [10, 12], certDays: 3, certValid: true},
    {key: 'b', name: 'Alpha', status: 'up', ms: 1534, history: [1500, null, 1534]},
    {key: 'c', name: 'Mail', status: 'maintenance', ms: 18, target: 'mail.example.com', port: '587'},
    {key: 'd', name: 'Backup', status: 'pending', ms: null, since: START - 90000},
    {key: 'e', name: 'DNS', status: 'down', ms: null, since: START - 3 * 3600000, sinceAtLeast: true, target: 'https://dns.example.com/'},
    {key: 'f', name: 'Odd', status: 'weird'},
  ];
  const rows = M.rows(monitors, PREFS, START);
  assert.deepEqual(rows.map(r => [r.name, r.label]), [['DNS', 'Down'], ['Backup', 'Pending'], ['Mail', 'Maintenance'], ['Odd', 'No data'], ['Zeta', 'Up'], ['Alpha', 'Up']],
    'a soon-expiring certificate puts an up monitor first among the up');
  assert.deepEqual([rows[0].since, rows[0].detail, rows[0].ms], ['for over 3 h', 'dns.example.com', '—']);
  assert.deepEqual([rows[1].since, rows[2].detail, rows[2].ms], ['for 2 min', 'mail.example.com:587', '18 ms']);
  assert.deepEqual(rows[4].cert, {text: '3 d', tone: 'warn', long: 'Certificate: 3 days left'});
  assert.equal(rows[5].ms, '1.53 s');
  assert.match(rows[5].spark, /^M0\.0 [\d.]+M100\.0 [\d.]+$/, 'a gap where a check failed');
  assert.deepEqual(M.rows(monitors, {...PREFS, showUp: false}, START).map(r => r.name), ['DNS', 'Backup', 'Mail', 'Odd']);
  assert.deepEqual(M.counts(monitors), {down: 1, pending: 1, maintenance: 1, unknown: 1, up: 2, total: 6});
});

test('the reading: red when down, amber when pending, calm when all up, and empty', () => {
  const M = model();
  const up = [{name: 'A', status: 'up', ms: 40, certDays: 30}, {name: 'B', status: 'up', ms: 60, certDays: 10}];
  const allUp = M.headline(up, PREFS, START);
  assert.deepEqual([allUp.tone, allUp.value, allUp.unit, allUp.title], ['up', '2', 'up', 'All up']);
  assert.deepEqual(allUp.lines, [{name: 'Average response', note: '50 ms'}, {name: 'Next certificate', note: 'B · 10 d', tone: 'warn'}]);
  const pending = M.headline([...up, {name: 'C', status: 'pending'}, {name: 'D', status: 'maintenance'}], PREFS, START);
  assert.deepEqual([pending.tone, pending.value, pending.unit, pending.rest], ['pending', '1', 'pending', '1 in maintenance · 2 up']);
  const down = M.headline([...up, {name: 'C', status: 'down'}, {name: 'D', status: 'down'}, {name: 'E', status: 'down'}, {name: 'F', status: 'down'}], PREFS, START);
  assert.deepEqual([down.tone, down.value, down.more, down.rest], ['down', '4', 1, '2 up']);
  assert.equal(M.headline([{name: 'A', status: 'down'}], PREFS, START).title, 'Everything is down');
  assert.deepEqual([M.headline([], PREFS, START).tone, M.headline([], PREFS, START).title], ['empty', 'No monitors']);
});

test('the view model reads settings and certificates forgivingly', () => {
  const M = model();
  assert.deepEqual(M.settings({slug: ' https://kuma.example.com/status/Home/ ', certDays: 300, showUp: false}), {slug: 'home', slugTyped: true, certDays: 90, showUp: false});
  assert.deepEqual(M.settings({slug: 'not a slug'}), {slug: '', slugTyped: true, certDays: 14, showUp: true});
  assert.deepEqual(M.settings(undefined), {slug: '', slugTyped: false, certDays: 14, showUp: true});
  assert.equal(M.cert({certDays: null}, 14), null);
  assert.deepEqual(M.cert({certDays: -1, certValid: false}, 14), {text: 'Expired', tone: 'bad', long: 'Certificate expired 1 day ago'});
  assert.deepEqual(M.cert({certDays: 40, certValid: false}, 14), {text: 'Invalid', tone: 'bad', long: 'Certificate invalid'});
  assert.deepEqual(M.cert({certDays: 14, certValid: true}, 14).tone, 'ok');
  assert.deepEqual([M.ms(0.4), M.ms(999), M.ms(12345), M.ms(-1), M.ms(null)], ['0 ms', '999 ms', '12.3 s', '—', '—']);
  assert.deepEqual([M.percent(1), M.percent(0.99996), M.percent(0.95834), M.percent(null)], ['100%', '100%', '95.83%', '']);
  assert.equal(M.spark([5]), '', 'one point is no line');
});
