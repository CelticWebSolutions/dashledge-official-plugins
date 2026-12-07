import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

// Recorded from Dashledge Host Helper 0.1.0 on a Mac and a Fedora 45 VM with its
// scripts/record.sh, which replaces the host name and external volume names.
const MAC = 'recorded/macos-arm64/', LINUX = 'recorded/linux-fedora-arm64/';
const S = (dir, name) => sample('system', dir + name + '.json');
const ADDRESS = 'https://helper.test:7820/';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 11, 7, 19);
const ROUTES = ['health', 'live', 'disks', 'system'];

// Recorded replies by route. `overrides` replaces one route's reply; a function is called.
const helper = (dir = MAC, overrides = {}) => url => {
  const name = ROUTES.find(r => url === ADDRESS + 'v1/' + r);
  if (!name) return {status: 404};
  const o = overrides[name];
  if (o !== undefined) return typeof o === 'function' ? o(url) : o;
  return {json: S(dir, name)};
};
const start = (options = {}) => loadConnector('system', {connections, start: START, ...options});
const count = (c, route) => c.requests.filter(r => r.url === ADDRESS + 'v1/' + route).length;

function model() {
  const {SystemModel: m} = loadViewScript('system', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) => [k, (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null')]));
}
const M = model();

test('the manifest asks for a bearer token, tests with a token, and grants nothing else', () => {
  const m = manifest('system');
  assert.equal(m.id, 'plugin.dashledge.system');
  assert.equal(m.sources.auth, 'bearer');
  assert.deepEqual(m.sources.test, ['v1/system'], 'Test needs the token, so it checks the token too');
  assert.equal(m.displayName.serverField, 'system.hostName');
  assert.deepEqual(m.connector.commands, ['refresh']);
  assert.equal(m.connector.hosts, undefined, 'no host besides the connection');
  assert.equal(m.actions, undefined);
  assert.deepEqual(m.permissions, ['settings', 'ui']);
  assert.match(m.sources.setup.steps.join(' '), /dashledge-helper pair/);
  assert.match(m.sources.setup.steps.join(' '), /CA certificate/);
});

test('a Mac arrives as one snapshot, read only, after checking the API version', async () => {
  const c = start({respond: helper()});
  await c.settle();
  assert.ok(c.requests.every(r => r.method === 'GET'));
  assert.equal(c.requests[0].url, ADDRESS + 'v1/health', 'the version first');
  const {system, disks, live, error, connected, history} = c.last();
  assert.equal(connected, true);
  assert.equal(error, null);
  assert.equal(system.hostName, 'example-host');
  assert.equal(system.cpu.brand, 'Apple M5 Max');
  assert.equal(system.os.longVersion, 'macOS 27.2.1');
  assert.deepEqual(disks.map(d => d.mount), ['/', '/Volumes/External']);
  assert.equal(live.cpu, 10.8);
  assert.equal(live.cores.length, 18);
  assert.equal(live.memory.usedBytes, 124240756736);
  // Only physical interfaces count: en0 and en7, not loopback, tunnels or VM bridges.
  const nics = S(MAC, 'live').network.filter(n => n.name === 'en0' || n.name === 'en7');
  assert.equal(live.rx, nics.reduce((s, n) => s + n.receivedBytesPerSecond, 0));
  assert.equal(live.tx, nics.reduce((s, n) => s + n.transmittedBytesPerSecond, 0));
  assert.equal(history.length, 1);
});

test('a Linux VM: its load, its one network card, and every volume', async () => {
  const c = start({respond: helper(LINUX)});
  await c.settle();
  const {system, disks, live} = c.last();
  assert.equal(system.os.distribution, 'fedora');
  assert.equal(live.cores.length, 8);
  assert.ok(live.load.one >= 0);
  assert.equal(live.rx, S(LINUX, 'live').network.find(n => n.name === 'enp0s5').receivedBytesPerSecond);
  assert.equal(disks.length, S(LINUX, 'disks').volumes.length);
  const v = M.volumes(disks);
  assert.equal(v[0].mount, '/', 'the startup volume first');
  assert.equal(v[0].name, 'System disk');
  assert.equal(new Set(v.map(x => x.key)).size, v.length, 'volumes with the same mount still get their own key');
});

test('live every second, volumes every 30 s, the machine every minute', async () => {
  const c = start({respond: helper()});
  await c.settle();
  await c.advance(120_000);
  assert.equal(count(c, 'health'), 1);
  assert.ok(Math.abs(count(c, 'live') - 121) <= 1, 'about one a second: ' + count(c, 'live'));
  assert.equal(count(c, 'disks'), 5);
  assert.equal(count(c, 'system'), 3);
  const {history, cores} = c.last();
  assert.ok(history.length >= 89 && history.length <= 92, '90 seconds of history: ' + history.length);
  assert.equal(cores.length, 30, '30 columns of three seconds');
  assert.equal(cores.at(-1).length, 18);
});

test('a refused token says so, keeps the last reading, leaves a gap and backs off', async () => {
  let refuse = false;
  const c = start({respond: helper(MAC, {live: () => (refuse ? {status: 401} : {json: S(MAC, 'live')})})});
  await c.settle();
  refuse = true;
  await c.advance(1_000);
  const {live, error, history} = c.last();
  assert.equal(error.kind, 'auth');
  assert.match(error.message, /refused the token/);
  assert.equal(live.cpu, 10.8, 'the last reading stays');
  assert.equal(history.at(-1).cpu, null, 'a gap in the history');
  assert.equal(M.status(c.last(), START + 1_000).kind, 'stale');
  assert.equal(M.status(c.last(), START + 1_000).fix, true);
  // Backing off: after failing at 1 s, tries at 2, 7, 22 and 52 s, each checking the version again.
  await c.advance(60_000);
  assert.equal(count(c, 'live'), 6, 'at 0, 1, 2, 7, 22 and 52 s');
});

test('a helper with another API version is refused before anything is read', async () => {
  const c = start({respond: helper(MAC, {health: {json: {...S(MAC, 'health'), apiVersion: 2}}})});
  await c.settle();
  assert.equal(c.last().error.kind, 'version');
  assert.match(c.last().error.message, /API version 2/);
  assert.equal(count(c, 'live'), 0);
  assert.equal(M.status(c.last()).kind, 'error');
});

test('a refused address, a wrong address and an answer that isn’t the helper each say what to fix', async () => {
  for (const [reply, kind, text] of [
    [{status: 403}, 'forbidden', /helper\.toml/],
    [{status: 404}, 'missing', /no Host Helper/],
    [{text: '<html>router login</html>'}, 'format', /isn’t Host Helper/],
  ]) {
    const c = start({respond: helper(MAC, {health: reply})});
    await c.settle();
    assert.equal(c.last().error.kind, kind);
    assert.match(c.last().error.message, text);
    assert.equal(M.status(c.last()).fix, true);
  }
});

test('Retry reads at once and clears the error', async () => {
  let down = true;
  const c = start({respond: url => (down ? Promise.reject(new Error('Connection refused')) : helper()(url))});
  await c.settle();
  assert.equal(c.last().error.kind, 'unreachable');
  assert.equal(M.status(c.last()).fix, false, 'Retry, not the connection');
  down = false;
  assert.deepEqual(await c.command('refresh'), {ok: true});
  await c.settle();
  assert.equal(c.last().error, null);
  assert.equal(c.last().live.cpu, 10.8);
});

test('a restart shows the last machine and reading as stale until the helper answers', async () => {
  const storage = {};
  const c = start({respond: helper(), storage});
  await c.settle();
  await c.advance(31_000);
  const again = start({storage, start: START + 40_000, respond: () => new Promise(() => {})});
  const first = again.emitted[0];
  assert.equal(first.system.hostName, 'example-host');
  assert.equal(first.disks.length, 2);
  assert.equal(first.live.cpu, 10.8);
  assert.equal(M.status(first, START + 40_000).kind, 'stale');
});

test('a placement with no connection reads nothing and says so', async () => {
  const c = loadConnector('system', {connections: [], start: START, respond: helper()});
  await c.settle();
  assert.equal(c.requests.length, 0);
  assert.equal(M.status(c.last()).kind, 'unconnected');
});

test('the view tells loading, live, stale and failure apart', () => {
  const live = {cpu: 1};
  assert.equal(M.status(null).kind, 'loading');
  assert.equal(M.status({connected: true, live: null, error: null}).kind, 'loading');
  assert.equal(M.status({connected: true, live, sampleAt: START, error: null}, START + 2_000).kind, 'live');
  assert.equal(M.status({connected: true, live, sampleAt: START, error: null}, START + 10_000).kind, 'stale');
  const down = M.status({connected: true, live, sampleAt: START, error: {kind: 'unreachable', message: 'No answer.'}}, START + 2_000);
  assert.deepEqual([down.kind, down.fix, down.notice], ['stale', false, 'No answer. Showing the last reading.']);
});

test('readings, units and the machine line', () => {
  assert.deepEqual(M.percent(10.8), {number: '11', unit: '%'});
  assert.deepEqual(M.percent(null), {number: '—', unit: '%'});
  assert.deepEqual(M.gib(124240756736), {number: '115.7', unit: 'GiB'});
  assert.deepEqual(M.gib(512 * 2 ** 20), {number: '512.0', unit: 'MiB'});
  assert.deepEqual(M.gib(2 * 2 ** 40), {number: '2.0', unit: 'TiB'});
  assert.deepEqual(M.bytes(1347934195241), {number: '1.3', unit: 'TB'});
  assert.deepEqual(M.rate(445788), {number: '445.8', unit: 'KB/s'});
  assert.deepEqual(M.rate(82), {number: '82', unit: 'B/s'});
  assert.equal(M.text(M.rate(null)), '—');
  assert.equal(M.uptime(START - (2 * 86400 + 3 * 3600) * 1000, START), 'Up 2d 3h');
  assert.equal(M.uptime(START - 5 * 60_000, START), 'Up 5m');
  assert.equal(M.machine({os: {longVersion: 'macOS 27.2.1'}, cpu: {brand: 'Apple M5 Max'}, bootTime: START - 3600_000}, START), 'macOS 27.2.1 · Apple M5 Max · Up 1h');
  assert.equal(M.volumeName('C:\\'), 'Local disk (C:)');
  assert.equal(M.volumeName('/Volumes/External'), 'External');
  assert.equal(M.volumeName('~/Mounts/Photos'), 'Photos');
  const mem = M.memory({totalBytes: 100, usedBytes: 40, availableBytes: 60, swapTotalBytes: 0, swapUsedBytes: 0});
  assert.deepEqual([mem.pct, mem.swapPct], [40, null], 'no swap is not 0 % of swap');
});

test('charts: gaps stay gaps and the heatmap keeps 30 columns, newest at the right', () => {
  const end = START + 90_000;
  const b = M.buckets([{at: START - 5_000, cpu: 99}, {at: START + 45_000, cpu: 50}, {at: end, cpu: 10}], 'cpu', 3, end);
  assert.deepEqual(b, [null, 50, 10]);
  const h = M.heat([[0, 100], [50, null]], 30);
  assert.equal(h.rows, 2);
  assert.equal(h.cells.length, 30);
  assert.deepEqual(h.cells[0], [null, null], 'nothing measured yet on the left');
  assert.deepEqual(h.cells.at(-2), [0, 6]);
  assert.deepEqual(h.cells.at(-1), [3, null]);
});

test('each placement size gets its composition', () => {
  assert.equal(M.layoutFor(2560, 720, 4 / 3), 'full');
  assert.equal(M.layoutFor(1266, 540, 1), 'full', 'four bundled-tile-sized panels');
  assert.equal(M.layoutFor(900, 540, 1), 'grid');
  assert.equal(M.layoutFor(631, 540, 1), 'grid');
  assert.equal(M.layoutFor(1266, 263, 1), 'strip');
  assert.equal(M.layoutFor(373, 263, 1), 'tiny');
  assert.equal(M.layoutFor(631, 263, 1, 'network'), 'single');
  assert.deepEqual(M.panelsFor('disks'), ['disks']);
  assert.deepEqual(M.panelsFor('nonsense'), ['cpu', 'memory', 'disks', 'network']);
});
