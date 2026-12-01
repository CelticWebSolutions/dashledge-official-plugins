import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

// The replies in tests/truenas/*.json were written from TrueNAS 25.10's API models, not
// recorded from a real server: see tests/truenas/SOURCES.md.
const S = name => sample('truenas', name + '.json');
const ADDRESS = 'https://nas.test/';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 10, 27, 19);

const ROUTES = {
  'api/v2.0/system/info': 'system-info', 'api/v2.0/pool': 'pools', 'api/v2.0/alert/list': 'alerts',
  'api/v2.0/reporting/netdata_get_data': 'reporting', 'api/v2.0/disk': 'disks', 'api/v2.0/disk/temperatures': 'temperatures',
  'api/v2.0/app': 'apps', 'api/v2.0/replication': 'replication', 'api/v2.0/cloudsync': 'cloudsync',
};
// Recorded replies by route. `overrides` replaces one route's reply; a function is called.
const DATASET = 'api/v2.0/pool/dataset/id/';
const truenas = (overrides = {}) => (url, init) => {
  const route = url.slice(ADDRESS.length).split('?')[0];
  // Each pool's root dataset: datasets.json holds one reply per pool.
  if (route.startsWith(DATASET)) {
    const o = overrides.datasets;
    if (o !== undefined) return typeof o === 'function' ? o(url, init) : o;
    const reply = S('datasets')[decodeURIComponent(route.slice(DATASET.length))];
    return reply ? {json: reply} : {status: 404};
  }
  const name = ROUTES[route];
  if (!name) return {status: 404};
  const o = overrides[name];
  if (o !== undefined) return typeof o === 'function' ? o(url, init) : o;
  return {json: S(name)};
};
const start = (options = {}) => loadConnector('truenas', {connections, start: START, ...options});

function model() {
  const {TrueNASModel: m} = loadViewScript('truenas', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));
}
const M = model();

test('the manifest asks for a bearer connection on the origin, read-only, and nothing else', () => {
  const m = manifest('truenas');
  assert.equal(m.sources.auth, 'bearer');
  assert.equal(m.sources.address, 'origin', 'a pasted …/ui/dashboard address still reaches the API');
  assert.deepEqual(m.sources.test, ['api/v2.0/system/info']);
  assert.equal(m.displayName.serverField, 'system.hostname');
  assert.deepEqual(m.connector.commands, ['refresh'], 'no command changes the server');
  assert.equal(m.connector.hosts, undefined, 'no host besides the connection');
  assert.equal(m.actions, undefined);
  assert.deepEqual(m.permissions, ['settings', 'ui']);
  assert.match(m.sources.setup.steps.join(' '), /My API Keys/);
  assert.match(m.sources.setup.address.placeholder, /^https:/);
});

test('every section arrives in one object, from read-only requests', async () => {
  const c = start({respond: truenas()});
  await c.settle();
  const posts = c.requests.filter(r => r.method === 'POST');
  assert.deepEqual(posts.map(r => r.url).sort(), [ADDRESS + 'api/v2.0/disk/temperatures', ADDRESS + 'api/v2.0/reporting/netdata_get_data']);
  const usage = JSON.parse(posts.find(r => r.url.includes('reporting')).body);
  assert.deepEqual(usage.graphs, [{name: 'cpu'}, {name: 'memory'}]);
  assert.equal(usage.query.end - usage.query.start, 120, 'only the last two minutes');
  assert.equal(usage.query.end, START / 1000);
  assert.deepEqual(JSON.parse(posts.find(r => r.url.includes('temperatures')).body), {}, 'every release’s defaults: 24.10 and 25.04 refuse 25.10’s argument names');
  assert.ok(c.requests.some(r => r.url === ADDRESS + 'api/v2.0/disk?extra.pools=true'));
  const datasets = c.requests.filter(r => r.url.startsWith(ADDRESS + DATASET)).map(r => decodeURIComponent(r.url.slice(ADDRESS.length)));
  assert.deepEqual(datasets.sort(), ['backup', 'tank'].map(n => DATASET + n + '?extra.retrieve_children=false&extra.properties=["used","available"]'),
    'each pool’s root dataset alone, after the pool list');
  assert.equal(c.requests.filter(r => r.method === 'GET').length, 9);

  const d = c.last();
  assert.equal(d.connected, true);
  assert.equal(d.system.hostname, 'nas-test', 'displayName.serverField reads this');
  assert.equal(d.system.version, '25.10.1');
  assert.equal(d.pools.items.length, 2);
  const tank = d.pools.items.find(p => p.name === 'tank');
  assert.deepEqual([tank.status, tank.healthy, tank.scan.function, tank.scan.state, tank.scan.end], ['ONLINE', true, 'SCRUB', 'FINISHED', 1795428000000]);
  assert.equal(d.alerts.items.length, 4, 'the dismissed alert is left out');
  assert.ok(!d.alerts.items.some(a => /<a/.test(a.text)), 'markup in an alert is stripped');
  assert.equal(d.alerts.items.find(a => a.klass === 'HasUpdate').text, 'A system update is available. Go to System → Update to download and apply the update.');
  assert.equal(Math.round(d.usage.cpu * 10), 126, 'the newest row with a value');
  assert.equal(d.usage.available, 24696061952);
  assert.deepEqual(d.space.values, {tank: {used: 5435817984000, available: 3196962816000}, backup: {used: 7046447267840, available: 690195578880}});
  assert.equal(d.temps.values.sdc, 52);
  assert.equal(d.disks.items.find(x => x.name === 'sdc').pool, 'backup');
  assert.equal(d.apps.items.length, 4);
  assert.deepEqual(d.tasks.items.map(t => [t.kind, t.state]), [['replication', 'ERROR'], ['replication', 'FINISHED'], ['cloudsync', 'SUCCESS']]);
  for (const name of ['system', 'pools', 'space', 'alerts', 'usage', 'disks', 'temps', 'apps', 'tasks']) {
    assert.equal(d[name].at, START, name + ' read');
    assert.equal(d[name].error, null);
  }
});

test('pools come first: health, how full, and the scrub or resilver', () => {
  const now = START;
  const rows = M.poolRows(S('pools').map(p => ({...p, status: p.status, healthy: p.healthy, warning: p.warning, detail: p.status_detail || '',
    scan: p.scan && {function: p.scan.function, state: p.scan.state, percentage: p.scan.percentage, errors: p.scan.errors,
      start: p.scan.start_time?.$date || 0, end: p.scan.end_time?.$date || 0, secondsLeft: p.scan.total_secs_left}})), now);
  assert.deepEqual(rows.map(r => r.name), ['backup', 'tank'], 'the pool that needs attention first');
  const [backup, tank] = rows;
  assert.deepEqual([backup.tone, backup.health, backup.percent, backup.space], ['warning', 'Degraded', '91', 'danger']);
  assert.equal(backup.status, 'DEGRADED', 'ZFS’s own word for the pill');
  assert.equal(backup.scan.text, 'Resilver 41% · 2 h 30 min left');
  assert.equal(backup.scan.active, true);
  assert.match(backup.detail, /label is missing/);
  assert.deepEqual([tank.tone, tank.health, tank.percent, tank.used, tank.size, tank.free], ['ok', 'Healthy', '62', '6.8 TiB', '10.9 TiB', '4.1 TiB free']);
  assert.equal(tank.status, 'ONLINE');
  assert.equal(tank.available, '4.1 TiB', 'Available, as the pool card labels it');
  assert.equal(tank.scan.text, 'Last scrub 4 days ago · no errors');
  assert.equal(tank.scan.tone, 'ok');
  assert.deepEqual(M.poolVerdict(rows), {text: 'backup degraded', tone: 'warning'});
  assert.deepEqual(M.poolVerdict([tank]), {text: 'Pool healthy', tone: 'ok'});
});

test('scrub lines: never, overdue, with errors, and a faulted pool', () => {
  const now = START;
  assert.equal(M.scanLine(null, now).text, 'Never scrubbed');
  const old = M.scanLine({function: 'SCRUB', state: 'FINISHED', errors: 0, end: now - 40 * 86400000}, now);
  assert.equal(old.tone, 'warning', 'past the 35-day default schedule');
  assert.equal(M.scanLine({function: 'SCRUB', state: 'FINISHED', errors: 3, end: now - 86400000}, now).tone, 'danger');
  assert.equal(M.scanLine({function: 'SCRUB', state: 'SCANNING', percentage: 12.5, secondsLeft: 600}, now).text, 'Scrub 12% · 10 min left');
  assert.deepEqual(M.poolHealth({status: 'FAULTED'}), {tone: 'danger', label: 'Faulted'});
  assert.deepEqual(M.poolHealth({status: 'ONLINE', healthy: false}), {tone: 'warning', label: 'Needs attention'});
});

test('alerts: critical and warning counts, worst first, and the newest', () => {
  const items = S('alerts').filter(a => !a.dismissed).map(a => ({id: a.uuid, level: a.level, text: a.formatted, at: a.last_occurrence.$date}));
  const sum = M.alertSummary(items, START);
  assert.deepEqual([sum.critical, sum.warning, sum.info, sum.total], [2, 1, 1, 4]);
  assert.deepEqual(sum.rows.map(r => r.tone), ['critical', 'critical', 'warning', 'info']);
  assert.equal(sum.latest.text.slice(0, 19), 'Space usage for poo');
  assert.equal(M.alertSummary([], START).total, 0);
  assert.equal(M.levelTone('ERROR'), 'critical');
});

test('CPU, memory, disks, apps and tasks', () => {
  const u = M.usage({cpu: 12.6, available: 24696061952}, {physmem: 68719476736, cores: 16});
  assert.deepEqual([u.cpu, u.memory, u.memoryText, u.cores], ['13', '64', '41.0 GiB of 64.0 GiB', '16 threads']);
  assert.equal(M.usage(null, {physmem: 68719476736}).memory, '–', 'unavailable, not zero');

  const disks = S('disks').map(d => ({name: d.name, model: d.model, type: d.type, pool: d.pool}));
  const rows = M.diskRows(disks, S('temperatures'), {units: 'c', hot: 50});
  assert.deepEqual(rows.map(r => [r.name, r.value, r.tone]), [['sdc', '52', 'hot'], ['nvme0n1', '44', 'ok'], ['sdb', '37', 'ok'], ['sda', '36', 'ok']]);
  assert.equal(M.diskRows(disks, {sda: 36}, {units: 'f', hot: 50}).find(r => r.name === 'sda').value, '97');
  assert.equal(M.diskRows(disks, {}, {units: 'c', hot: 50})[0].tone, 'idle', 'no temperature is not zero');

  const apps = M.appSummary(S('apps').map(a => ({name: a.name, state: a.state, upgrade: a.upgrade_available, title: a.metadata.title || ''})));
  assert.deepEqual([apps.running, apps.stopped, apps.crashed, apps.upgrades], [2, 1, 1, 1]);
  assert.equal(apps.rows[0].name, 'home-dns', 'a crashed app first');

  const tasks = M.taskSummary([
    {kind: 'replication', id: 'r1', name: 'offsite', state: 'ERROR', error: 'Connection refused', at: START - 3600000, enabled: true},
    {kind: 'cloudsync', id: 'c1', name: 'B2', state: 'SUCCESS', at: START, enabled: true},
  ], START);
  assert.equal(tasks.text, '1 task failed');
  assert.equal(tasks.failed[0].error, 'Connection refused');
  assert.equal(M.taskSummary([], START).text, 'No replication or cloud sync tasks');
});

test('states: loading, not set up, ready, stale', () => {
  assert.equal(M.overall(null, START).kind, 'loading');
  assert.equal(M.overall({connected: false}, START).kind, 'unconnected');
  assert.equal(M.overall({connected: true, system: {at: 0}, pools: {at: 0}}, START).kind, 'loading');
  const ready = {connected: true, system: {at: START}, pools: {at: START, items: []}, alerts: {at: START}};
  assert.equal(M.overall(ready, START).kind, 'ready');
  assert.equal(M.freshness(ready, START).kind, 'live');
  const later = START + 10 * 60000;
  const f = M.freshness(ready, later);
  assert.deepEqual([f.kind, f.label], ['stale', 'Updated 10 min ago']);
  assert.match(M.systemLine({at: START, version: '25.10.1', uptimeSeconds: 3600}, START + 60000), /^25\.10\.1 · up 1 h 01 min$/);
});

test('an empty TrueNAS: no pools, no alerts, no apps, no tasks', async () => {
  const c = start({respond: truenas({pools: {json: []}, alerts: {json: []}, apps: {json: []}, replication: {json: []}, cloudsync: {json: []}})});
  await c.settle();
  const d = c.last();
  assert.deepEqual([d.pools.items, d.alerts.items, d.apps.items, d.tasks.items], [[], [], [], []]);
  assert.equal(d.pools.error, null);
  assert.equal(M.paneState(d.pools, START, M.MAX_AGE.pools).kind, 'ready');
  assert.deepEqual(M.poolVerdict([]), {text: 'No pools', tone: 'warning'});
});

test('a refused or revoked key is an auth failure, and Retry reads again', async () => {
  let refuse = true;
  const auth = () => (refuse ? {status: 401} : undefined);
  const overrides = Object.fromEntries(Object.values(ROUTES).map(n => [n, (u, i) => auth() ?? {json: S(n)}]));
  const c = start({respond: truenas(overrides)});
  await c.settle();
  let d = c.last();
  assert.equal(d.system.error.kind, 'auth');
  assert.match(d.system.error.message, /revoke/);
  const o = M.overall(d, START);
  assert.deepEqual([o.kind, o.auth], ['unavailable', true]);

  refuse = false;
  await c.command('refresh', {});
  await c.settle();
  d = c.last();
  assert.equal(d.system.error, null);
  assert.equal(d.pools.items.length, 2);
  assert.equal(M.overall(d, START).kind, 'ready');
});

test('no REST API (TrueNAS 26.04 and later) says so instead of a bare 404', async () => {
  const c = start({respond: () => ({status: 404})});
  await c.settle();
  const d = c.last();
  assert.equal(d.system.error.kind, 'missing');
  const o = M.overall(d, START);
  assert.equal(o.kind, 'noapi');
  assert.match(o.text, /TrueNAS 26\.04/);
  assert.equal(M.freshness(d, START).kind, 'stale', 'never Live when nothing answered');
  // A route that's missing is asked about again only now and then, not every few seconds.
  const before = c.requests.length;
  await c.advance(5 * 60000);
  assert.equal(c.requests.filter(r => r.url.endsWith('system/info')).length, c.requests.slice(0, before).filter(r => r.url.endsWith('system/info')).length);
});

test('an unreachable server keeps the last good data, marked stale, and backs off', async () => {
  let down = false;
  const fail = name => (u, i) => { if (down) throw new Error('connection refused'); return {json: S(name)}; };
  const c = start({respond: truenas(Object.fromEntries(Object.values(ROUTES).map(n => [n, fail(n)])))});
  await c.settle();
  down = true;
  await c.advance(31000);
  const d = c.last();
  assert.equal(d.pools.items.length, 2, 'the pools stay');
  assert.equal(d.pools.error.kind, 'unreachable');
  const s = M.paneState(d.pools, c.clock.now, M.MAX_AGE.pools);
  assert.equal(s.stale, true);
  assert.match(s.note, /^Last updated/);
  assert.equal(M.freshness(d, c.clock.now).kind, 'stale');
});

test('one missing section (apps on an older TrueNAS) leaves the rest working', async () => {
  const c = start({respond: truenas({apps: {status: 404}, cloudsync: {status: 403}})});
  await c.settle();
  const d = c.last();
  assert.equal(d.apps.error.kind, 'missing');
  assert.equal(M.paneState(d.apps, START, M.MAX_AGE.apps).kind, 'missing');
  assert.equal(d.tasks.error, null, 'replication answered, so tasks still count');
  assert.equal(d.tasks.items.length, 2);
  assert.equal(M.overall(d, START).kind, 'ready');
});

test('something that isn’t TrueNAS (a sign-in page) is a format error', async () => {
  const c = start({respond: () => ({text: '<html>Sign in</html>'})});
  await c.settle();
  assert.equal(c.last().system.error.kind, 'format');
});

test('a running scrub reads the pools every 30 seconds; otherwise every minute', async () => {
  const c = start({respond: truenas()});
  await c.settle();
  const count = () => c.requests.filter(r => r.url === ADDRESS + 'api/v2.0/pool').length;
  await c.advance(30500);
  assert.equal(count(), 2, 'the backup pool is resilvering');
  const idle = start({respond: truenas({pools: {json: S('pools').slice(0, 1)}})});
  await idle.settle();
  await idle.advance(30500);
  assert.equal(idle.requests.filter(r => r.url === ADDRESS + 'api/v2.0/pool').length, 1);
  await idle.advance(30000);
  assert.equal(idle.requests.filter(r => r.url === ADDRESS + 'api/v2.0/pool').length, 2);
});

test('after a restart the last data shows until the first read', async () => {
  const storage = {};
  const first = start({respond: truenas(), storage});
  await first.settle();
  const again = start({respond: () => new Promise(() => {}), storage, start: START + 60000});
  await again.settle();
  const d = again.emitted[0];
  assert.equal(d.pools.items.length, 2);
  assert.equal(d.pools.at, START);
  assert.equal(d.system.hostname, 'nas-test');
  assert.equal(M.paneState(d.pools, START + 60000, M.MAX_AGE.pools).kind, 'ready');
});

test('without a connection it asks for one and reads nothing', async () => {
  const c = loadConnector('truenas', {connections: [], start: START});
  await c.settle();
  assert.equal(c.requests.length, 0);
  assert.equal(c.last().connected, false);
  assert.equal(M.overall(c.last(), START).kind, 'unconnected');
});

test('settings are tidied', () => {
  assert.deepEqual(M.settings({}), {units: 'c', hot: 50, first: 'storage', appearance: 'auto'});
  assert.deepEqual(M.settings({units: 'f', hot: 200, first: 'system', appearance: 'light'}), {units: 'f', hot: 80, first: 'system', appearance: 'light'});
  assert.equal(M.settings({appearance: 'sepia'}).appearance, 'auto');
});

test('Appearance: Automatic follows Dashledge’s theme; Light and Dark keep the placement in one', () => {
  assert.equal(M.mode(M.settings({}), {mode: 'light'}), 'light');
  assert.equal(M.mode(M.settings({}), {mode: 'dark'}), 'dark');
  assert.equal(M.mode(M.settings({}), undefined), 'dark');
  assert.equal(M.mode(M.settings({appearance: 'dark'}), {mode: 'light'}), 'dark');
  assert.equal(M.mode(M.settings({appearance: 'light'}), {mode: 'dark'}), 'light');
});

test('pool space is usable space from each pool’s root dataset; without it, raw figures say so', () => {
  const pools = S('pools').map(p => ({id: p.id, name: p.name, status: p.status, healthy: p.healthy, warning: p.warning, size: p.size, allocated: p.allocated, free: p.free, scan: null}));
  const values = Object.fromEntries(Object.entries(S('datasets')).map(([n, d]) => [n, {used: d.used.parsed, available: d.available.parsed}]));
  const tank = M.poolRows(pools, START, values).find(r => r.name === 'tank');
  assert.deepEqual([tank.percent, tank.used, tank.size, tank.free, tank.raw], ['63', '4.9 TiB', '7.9 TiB', '2.9 TiB free', false], 'net of parity, as TrueNAS’s Storage page shows it');
  assert.equal(tank.available, '2.9 TiB');
  const raw = M.poolRows(pools, START, {}).find(r => r.name === 'tank');
  assert.deepEqual([raw.percent, raw.used, raw.size, raw.raw], ['62', '6.8 TiB', '10.9 TiB', true], 'the zpool’s raw size, marked raw');
  assert.equal(M.poolRows(pools, START, {tank: {used: null, available: 5}}).find(r => r.name === 'tank').raw, true, 'half a reading is no reading');
});

test('pool space: names that can’t fill a path are skipped, a failed read keeps the last values, and a gone pool is dropped', async () => {
  const odd = [...S('pools'), {...S('pools')[0], id: 3, name: '../etc'}, {...S('pools')[0], id: 4, name: 'a%2fb'}];
  let fail = false;
  const c = start({respond: truenas({pools: {json: odd}, datasets: url => {
    const name = decodeURIComponent(url.slice((ADDRESS + DATASET).length).split('?')[0]);
    if (fail && name === 'tank') return {status: 500};
    if (fail && name === 'backup') return {status: 404};
    const reply = S('datasets')[name];
    return reply ? {json: reply} : {status: 404};
  }})});
  await c.settle();
  const asked = c.requests.filter(r => r.url.startsWith(ADDRESS + DATASET)).map(r => r.url.slice((ADDRESS + DATASET).length).split('?')[0]);
  assert.deepEqual(asked.sort(), ['backup', 'tank'], 'no path steps or escapes');
  fail = true;
  await c.command('refresh', {});
  await c.settle();
  const d = c.last();
  assert.equal(d.space.error.kind, 'unreachable');
  assert.deepEqual(Object.keys(d.space.values), ['tank'], 'tank keeps its last reading; backup is gone');
});

test('TrueNAS 24.10’s netdata columns: CPU is 100 − idle, memory available is free + cached + buffers in MiB', async () => {
  const c = start({respond: truenas({reporting: {json: S('reporting-24.10')}})});
  await c.settle();
  const u = c.last().usage;
  assert.equal(u.cpu, 13, 'idle 87%');
  assert.equal(u.available, (17920.5 + 4950 + 509.5) * 1024 * 1024);
  const shown = M.usage(u, {physmem: 64500 * 1024 * 1024, cores: 8});
  assert.deepEqual([shown.cpu, shown.memory], ['13', '64']);
});

test('reads are spaced out, to keep TrueNAS’s daily REST usage count low', async () => {
  const c = start({respond: truenas({pools: {json: S('pools').slice(0, 1)}})});
  await c.settle();
  const before = c.requests.length;
  await c.advance(10 * 60000);
  const perMinute = (c.requests.length - before) / 10;
  assert.ok(perMinute <= 6, perMinute + ' reads a minute with one idle pool');
  const every = path => c.requests.filter(r => r.url.split('?')[0] === ADDRESS + path).length;
  assert.deepEqual([every('api/v2.0/system/info'), every('api/v2.0/app'), every('api/v2.0/replication')], [3, 3, 3], 'every 5 minutes');
  assert.equal(every('api/v2.0/reporting/netdata_get_data'), 21, 'every 30 seconds');
});

test('TrueNAS’s REST usage warning is marked as including this widget’s reads', () => {
  const items = [
    {id: 'r', level: 'WARNING', klass: M.REST_ALERT, text: 'The deprecated REST API was used to authenticate 7200 times in the last 24 hours from the following IP addresses: 192.0.2.10.', at: START},
    {id: 's', level: 'WARNING', klass: 'SMART', text: 'Device: /dev/sdc', at: START},
  ];
  const rows = M.alertSummary(items, START).rows;
  assert.deepEqual(rows.map(r => r.note), ['Includes this widget’s own reads', '']);
  assert.equal(M.REST_ALERT, 'RESTAPIUsage', 'RESTAPIUsageAlertClass, named as TrueNAS names alert classes');
});

test('a stopped connector wins the status chip and says why', () => {
  const ready = {connected: true, system: {at: START}, pools: {at: START, items: []}, alerts: {at: START}};
  assert.deepEqual(M.freshness(ready, START, 'Script error'),
    {kind: 'stopped', label: 'Connector stopped', short: 'Stopped', note: 'The TrueNAS connector stopped: Script error', auth: false});
  assert.equal(M.freshness(ready, START, '').kind, 'live');
});

test('an alert’s <br> becomes a space, not words run together', async () => {
  const rest = {uuid: 'r', klass: 'RESTAPIUsage', level: 'WARNING', dismissed: false, last_occurrence: {$date: START},
    formatted: 'The deprecated REST API was used to authenticate 12 times in the last 24 hours from the following IP addresses:<br>192.0.2.10.<br>The REST API will be removed in version 26.04.'};
  const c = start({respond: truenas({alerts: {json: [rest]}})});
  await c.settle();
  assert.equal(c.last().alerts.items[0].text, 'The deprecated REST API was used to authenticate 12 times in the last 24 hours from the following IP addresses: 192.0.2.10. The REST API will be removed in version 26.04.');
});
