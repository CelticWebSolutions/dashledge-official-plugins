import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

// Recorded with Dashledge Host Helper's scripts/record.sh, which replaces the host name and
// external volume names:
//   recorded/macos-arm64, recorded/linux-fedora-arm64   Host Helper 0.1.0, which has no
//                                                       v1/gpu or v1/sensors
//   recorded/main-5ea0dd4/macos-arm64                   the helper's main at 5ea0dd4 (GPU and
//                                                       sensors), on an Apple M5 Max
// assembled/linux-nvidia is not a recording: it is built by hand from the Linux NVIDIA
// readings dashledge-helper's pull request #5 reports. See its README.
const OLD_MAC = 'recorded/macos-arm64/', LINUX = 'recorded/linux-fedora-arm64/', MAC = 'recorded/main-5ea0dd4/macos-arm64/', NVIDIA = 'assembled/linux-nvidia/';
const S = (dir, name) => sample('system', dir + name + '.json');
const ADDRESS = 'https://helper.test:7820/';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 11, 7, 19);
const ROUTES = ['health', 'live', 'disks', 'system', 'gpu', 'sensors'];

// Recorded replies by route. A helper from before GPU and sensors answers those two with
// 404, as 0.1.0 does. `overrides` replaces one route's reply; a function is called.
function replies(dir) {
  const has = name => !(name === 'gpu' || name === 'sensors') || dir === MAC;
  return name => (has(name) ? {json: S(dir, name)} : {status: 404, json: {code: 'not_found', message: 'No such endpoint.'}});
}
const helper = (dir = MAC, overrides = {}, address = ADDRESS) => url => {
  const name = ROUTES.find(r => url === address + 'v1/' + r);
  if (!name) return {status: 404};
  const o = overrides[name];
  if (o !== undefined) return typeof o === 'function' ? o(url) : o;
  return replies(dir)(name);
};
// The Linux NVIDIA machine: the Fedora VM's CPU, memory, disks and network, with the GPUs and
// sensors from pull request #5.
const nvidia = (address = ADDRESS) => helper(LINUX, {gpu: {json: S(NVIDIA, 'gpu')}, sensors: {json: S(NVIDIA, 'sensors')}}, address);
const start = (options = {}) => loadConnector('system', {connections, start: START, ...options});
const count = (c, route, address = ADDRESS) => c.requests.filter(r => r.url === address + 'v1/' + route).length;
const first = c => c.last().machines[0];

function model() {
  const {SystemModel: m} = loadViewScript('system', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) => [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : f]));
}
const M = model();

test('the manifest: a bearer token per machine, up to eight machines, and the Machines choice', () => {
  const m = manifest('system');
  assert.equal(m.id, 'plugin.dashledge.system');
  assert.equal(m.version, '1.1.0');
  assert.doesNotMatch(m.description, /Windows/, 'no Windows helper yet');
  assert.ok(m.description.length <= 140);
  assert.equal(m.sources.auth, 'bearer');
  assert.equal(m.sources.max, 8);
  assert.equal(m.sources.setup.pairingCode, 'dashledge-helper');
  assert.deepEqual(m.sources.test, ['v1/system'], 'Test needs the token, so it checks the token too');
  assert.equal(m.displayName.serverField, 'system.hostName');
  assert.deepEqual(m.connector.commands, ['refresh', 'watch']);
  assert.equal(m.connector.hosts, undefined, 'no host besides the connections');
  assert.equal(m.actions, undefined);
  assert.deepEqual(m.permissions, ['settings', 'settings.choices', 'ui']);
  const machines = m.settings.find(s => s.id === 'machines');
  assert.deepEqual([machines.type, machines.dynamic, machines.ordered, machines.default], ['multi', true, true, []],
    'empty by default: a placement from 1.0.0 keeps showing its one machine');
  assert.deepEqual(m.settings.find(s => s.id === 'show').options.map(o => o.value), ['all', 'cpu', 'memory', 'gpu', 'disks', 'network', 'sensors']);
  assert.match(m.sources.setup.steps.join(' '), /dashledge-helper pair/);
});

test('a Mac arrives as one snapshot, read only, after checking the API version', async () => {
  const c = start({respond: helper()});
  await c.settle();
  assert.ok(c.requests.every(r => r.method === 'GET'));
  assert.equal(c.requests[0].url, ADDRESS + 'v1/health', 'the version first');
  const {connected, machines} = c.last();
  assert.equal(connected, true);
  assert.equal(machines.length, 1);
  const {id, system, disks, live, error, history, gpus, sensors, gpuRoute} = machines[0];
  assert.equal(id, 'helper.test:7820');
  assert.equal(error, null);
  assert.equal(system.hostName, 'example-host');
  assert.equal(system.cpu.brand, 'Apple M5 Max');
  assert.deepEqual(system.missing, ['disks.smart', 'sensors.fans', 'sensors.power']);
  assert.deepEqual(disks.map(d => d.mount), ['/', '/Volumes/External']);
  assert.equal(live.cores.length, 18);
  // Only physical interfaces count, not loopback, tunnels or VM bridges.
  const nics = S(MAC, 'live').network.filter(n => !/^(lo|utun|bridge|anpi|ap|awdl|llw|gif|stf|vmenet)/.test(n.name));
  assert.equal(live.rx, nics.reduce((s, n) => s + n.receivedBytesPerSecond, 0));
  assert.equal(history.length, 1);
  assert.equal(gpuRoute, 'ok');
  assert.equal(gpus[0].model, 'Apple M5 Max');
  assert.equal(sensors.fans, null, 'the Mac can’t read fans');
  assert.equal(sensors.temperatures.length, 17);
});

test('Apple silicon’s GPU: load and shared memory, no temperature or power', async () => {
  const c = start({respond: helper()});
  await c.settle();
  const g = M.gpu(first(c));
  assert.equal(g.state, 'ok');
  assert.equal(M.gpuModel(g.model), 'M5 Max');
  assert.deepEqual([g.load, g.cores, g.shared, g.celsius, g.watts], [33, 40, true, null, null]);
  assert.equal(g.memTotal, 137438953472);
  assert.ok(M.available(first(c)).includes('gpu'));
});

test('the Mac’s sensors: the hottest of each kind, and a battery, but no fans or power', async () => {
  const c = start({respond: helper()});
  await c.settle();
  const s = M.sensors(first(c));
  assert.equal(s.state, 'ok');
  assert.deepEqual(s.temps.map(t => t.kind), ['cpu', 'disk', 'board', 'battery']);
  assert.deepEqual([s.temps[0].celsius, s.temps[0].count, s.temps[0].sensor], [65.2, 14, 'PMU tdie6'], 'the hottest of 14 CPU sensors');
  assert.equal(M.cpuTemp(first(c)), 65.2);
  assert.equal(s.fans, null);
  assert.equal(s.power, null);
  assert.equal(M.battery(s.batteries[0]), '80%');
});

test('a Linux NVIDIA machine: the working GPU first, its processes, and CPU, NVMe and board temperatures', async () => {
  const c = start({respond: nvidia()});
  await c.settle();
  const m = first(c);
  assert.equal(m.gpus.length, 2, 'the Intel iGPU is listed too');
  const g = M.gpu(m);
  assert.deepEqual([M.gpuModel(g.model), g.load, g.celsius, g.watts, g.shared, g.count], ['RTX 5060 Ti', 3, 41, 25.4, false, 2]);
  assert.deepEqual(g.processes.map(p => p.name), ['frigate.embeddings_manager', 'ffmpeg']);
  const s = M.sensors(m);
  assert.deepEqual(s.temps.map(t => [t.kind, t.celsius, t.critical]), [['cpu', 48, 100], ['disk', 38.9, 84.8], ['board', 27.8, null]]);
  assert.deepEqual([s.fans.count, s.power, s.batteries], [0, [], []], 'read, and nothing there');
  assert.equal(M.heatOf(s.temps[1]), 100 * 38.9 / 84.8, 'heat against the sensor’s own limit');
  const busy = M.gpu({gpus: S(NVIDIA, 'gpu-busy').gpus.map(x => ({...x, utilization: x.utilizationPercent}))});
  assert.deepEqual([busy.load, busy.celsius, busy.watts], [100, 65, 311]);
  assert.equal(M.text(M.gib(busy.memUsed)), '14.2 GiB');
});

test('a 0.1.0 helper without GPU and sensors still reads everything else, and is asked again every five minutes', async () => {
  const c = start({respond: helper(OLD_MAC)});
  await c.settle();
  let m = first(c);
  assert.equal(m.error, null, 'their 404 isn’t a wrong address');
  assert.equal(m.live.cpu, 10.8);
  assert.equal(m.gpuRoute, 'old');
  assert.equal(m.gpus, undefined);
  assert.equal(M.gpu(m).state, 'old');
  assert.match(M.gpu(m).note, /Update Host Helper/);
  assert.equal(M.sensors(m).state, 'old');
  assert.deepEqual(M.available(m), ['cpu', 'memory', 'disks', 'network'], 'no empty GPU or sensors panel');
  await c.advance(4 * 60_000);
  assert.equal(count(c, 'gpu'), 1);
  await c.advance(61_000);
  assert.equal(count(c, 'gpu'), 2, 'tried again after five minutes, in case it was updated');
  m = first(c);
  assert.equal(m.error, null);
});

test('a GPU the helper can’t read, a machine with none, and one not read yet are told apart', () => {
  assert.equal(M.gpu({gpus: null}).state, 'unread');
  assert.equal(M.gpu({gpus: []}).state, 'none');
  assert.match(M.gpu({gpus: []}).note, /No GPU/);
  assert.equal(M.gpu({}).state, 'loading');
  assert.equal(M.sensors({sensors: {temperatures: null, fans: null, power: null, batteries: null}}).state, 'unread');
  assert.equal(M.sensors({sensors: {temperatures: [], fans: [], power: [], batteries: []}}).state, 'none');
  // Fans and power, as Linux's hwmon gives them: the fastest fan, the largest draw first.
  const s = M.sensors({sensors: {temperatures: [], batteries: null,
    fans: [{label: 'fan1', rpm: 1200, minRpm: 0, maxRpm: 2400}, {label: 'fan2', rpm: 0, minRpm: 0, maxRpm: 2000}],
    power: [{label: 'PPT', kind: 'cpu', watts: 18.5}, {label: 'amdgpu', kind: 'gpu', watts: 142}]}});
  assert.deepEqual([s.state, s.fans.count, s.fans.spinning, s.fans.fastest.label], ['ok', 2, 1, 'fan1']);
  assert.deepEqual(s.power.map(p => p.watts), [142, 18.5]);
  assert.equal(M.text(M.watts(142)), '142 W');
  assert.equal(M.battery({percent: 40, charging: true, minutesToFull: 75}), '40% · full in 1h 15m');
  assert.equal(M.battery({percent: 40, charging: false, pluggedIn: false, minutesToEmpty: 30}), '40% · 30m left');
});

test('a Linux VM: its load, its one network card, and every volume', async () => {
  const c = start({respond: helper(LINUX)});
  await c.settle();
  const {system, disks, live} = first(c);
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

test('live every second, GPU and sensors every 2 s, volumes every 30 s, the machine every minute', async () => {
  const c = start({respond: helper()});
  await c.settle();
  await c.advance(120_000);
  assert.equal(count(c, 'health'), 1);
  assert.ok(Math.abs(count(c, 'live') - 121) <= 1, 'about one a second: ' + count(c, 'live'));
  assert.ok(Math.abs(count(c, 'gpu') - 61) <= 1, 'every 2 s: ' + count(c, 'gpu'));
  assert.ok(Math.abs(count(c, 'sensors') - 61) <= 1);
  assert.equal(count(c, 'disks'), 5);
  assert.equal(count(c, 'system'), 3);
  const {history, cores} = first(c);
  assert.ok(history.length >= 89 && history.length <= 92, '90 seconds of history: ' + history.length);
  assert.equal(history.at(-1).gpu, 33, 'GPU load in the history');
  assert.equal(cores.length, 30, '30 columns of three seconds');
  assert.equal(cores.at(-1).length, 18);
});

// Several machines: each its own connection and token.
const A = 'https://studio.test:7820/', B = 'https://nas.test:7820/', C = 'https://render.test:7820/';
const three = [{address: A, name: 'Studio', type: ''}, {address: B, name: '', type: ''}, {address: C, name: '', type: ''}];
const fleet = (overrides = {}) => url => (url.startsWith(A) ? helper(MAC, overrides.a, A) : url.startsWith(B) ? helper(OLD_MAC, overrides.b, B) : nvidia(C))(url);

test('several machines: until a view asks, the first is read every second and the rest once a minute', async () => {
  const c = start({connections: three, respond: fleet()});
  await c.settle();
  await c.advance(30_000);
  const {machines} = c.last();
  assert.deepEqual(machines.map(m => m.id), ['studio.test:7820', 'nas.test:7820', 'render.test:7820']);
  assert.ok(count(c, 'live', A) >= 30);
  assert.equal(count(c, 'live', B), 0);
  assert.equal(count(c, 'system', B), 1, 'once, for its name');
  assert.equal(machines[1].system.hostName, 'example-host');
  assert.equal(machines[1].watched, false);
  // What the Machines setting lists.
  assert.deepEqual(M.offers(machines).map(o => o.label), ['Studio', 'example-host', 'example-host']);
  assert.match(M.offers(machines)[2].detail, /Fedora/);
});

test('a view’s watch reads its machines every second, and forgets one nobody asks about for a minute', async () => {
  const c = start({connections: three, respond: fleet()});
  await c.settle();
  assert.deepEqual(await c.command('watch', {machines: ['nas.test:7820', 'render.test:7820', 'elsewhere:1']}), {ok: true, watching: 2});
  await c.advance(10_000);
  const liveA = count(c, 'live', A);
  assert.ok(count(c, 'live', B) >= 10 && count(c, 'live', C) >= 10);
  let {machines} = c.last();
  assert.equal(machines[0].history.length, 0, 'a machine no view shows keeps no chart');
  assert.equal(machines[2].gpus[0].vendor, 'nvidia');
  assert.equal(machines[1].gpuRoute, 'old');
  await c.advance(30_000);
  assert.equal(count(c, 'live', A), liveA, 'the first isn’t read while no view shows it');
  // Nobody asks again: after a minute it goes back to the first machine only.
  await c.advance(31_000);
  const liveB = count(c, 'live', B);
  await c.advance(10_000);
  assert.equal(count(c, 'live', B), liveB);
  assert.ok(count(c, 'live', A) > liveA);
  ({machines} = c.last());
  assert.equal(machines[1].watched, false);
});

test('one machine failing leaves the others reading, and Retry can name it', async () => {
  let down = true;
  const c = start({connections: three, respond: fleet({b: {live: () => (down ? Promise.reject(new Error('No route to host')) : {json: S(OLD_MAC, 'live')})}})});
  await c.settle();
  await c.command('watch', {machines: ['studio.test:7820', 'nas.test:7820']});
  await c.advance(3_000);
  let [a, b] = c.last().machines;
  assert.equal(a.error, null);
  assert.equal(b.error.kind, 'unreachable');
  assert.equal(M.status(b).kind, 'error');
  down = false;
  assert.deepEqual(await c.command('refresh', {machine: 'nas.test:7820'}), {ok: true});
  await c.settle();
  [a, b] = c.last().machines;
  assert.equal(b.error, null);
  assert.equal(b.live.cpu, 10.8);
});

test('two connections to the same helper are one machine', async () => {
  const c = start({connections: [{address: A, name: 'One', type: ''}, {address: A.slice(0, -1), name: 'Two', type: ''}], respond: fleet()});
  await c.settle();
  assert.equal(c.last().machines.length, 1);
});

test('a refused token says so, keeps the last reading, leaves a gap and backs off', async () => {
  let refuse = false;
  const c = start({respond: helper(MAC, {live: () => (refuse ? {status: 401} : {json: S(MAC, 'live')})})});
  await c.settle();
  const cpu = first(c).live.cpu;
  refuse = true;
  await c.advance(1_000);
  const {live, error, history} = first(c);
  assert.equal(error.kind, 'auth');
  assert.match(error.message, /refused the token/);
  assert.equal(live.cpu, cpu, 'the last reading stays');
  assert.equal(history.at(-1).cpu, null, 'a gap in the history');
  assert.equal(M.status(first(c), START + 1_000).kind, 'stale');
  assert.equal(M.status(first(c), START + 1_000).fix, true);
  // Backing off: after failing at 1 s, tries at 2, 7, 22 and 52 s, each checking the version again.
  await c.advance(60_000);
  assert.equal(count(c, 'live'), 6, 'at 0, 1, 2, 7, 22 and 52 s');
});

test('a helper with another API version is refused before anything is read', async () => {
  const c = start({respond: helper(MAC, {health: {json: {...S(MAC, 'health'), apiVersion: 2}}})});
  await c.settle();
  assert.equal(first(c).error.kind, 'version');
  assert.match(first(c).error.message, /API version 2/);
  assert.equal(count(c, 'live'), 0);
  assert.equal(M.status(first(c)).kind, 'error');
});

test('a refused address, a wrong address and an answer that isn’t the helper each say what to fix', async () => {
  for (const [reply, kind, text] of [
    [{status: 403}, 'forbidden', /helper\.toml/],
    [{status: 404}, 'missing', /no Host Helper/],
    [{text: '<html>router login</html>'}, 'format', /isn’t Host Helper/],
  ]) {
    const c = start({respond: helper(MAC, {health: reply})});
    await c.settle();
    assert.equal(first(c).error.kind, kind);
    assert.match(first(c).error.message, text);
    assert.equal(M.status(first(c)).fix, true);
  }
});

test('Retry reads at once and clears the error', async () => {
  let down = true;
  const c = start({respond: url => (down ? Promise.reject(new Error('Connection refused')) : helper()(url))});
  await c.settle();
  assert.equal(first(c).error.kind, 'unreachable');
  assert.equal(M.status(first(c)).fix, false, 'Retry, not the connection');
  down = false;
  assert.deepEqual(await c.command('refresh'), {ok: true});
  await c.settle();
  assert.equal(first(c).error, null);
  assert.equal(first(c).gpus[0].utilization, 33);
});

test('a restart shows each machine’s last reading as stale until its helper answers', async () => {
  const storage = {};
  const c = start({connections: three, respond: fleet(), storage});
  await c.settle();
  await c.command('watch', {machines: ['studio.test:7820', 'nas.test:7820', 'render.test:7820']});
  await c.advance(31_000);
  const again = start({connections: three, storage, start: START + 40_000, respond: () => new Promise(() => {})});
  const [a, b, r] = again.emitted[0].machines;
  assert.equal(a.system.hostName, 'example-host');
  assert.equal(a.disks.length, 2);
  assert.ok(a.live.cpu > 0);
  assert.equal(a.gpus[0].model, 'Apple M5 Max');
  assert.equal(M.cpuTemp(a), 65.2, 'the hottest sensors are kept');
  assert.equal(b.live.cpu, 10.8);
  assert.equal(r.gpus[0].watts, 25.4);
  assert.equal(M.status(a, START + 40_000).kind, 'stale');
});

test('eight machines’ last readings fit the connector’s storage', async () => {
  const eight = Array.from({length: 8}, (_, i) => ({address: 'https://m' + i + '.test:7820/', name: '', type: ''}));
  const respond = url => {
    const address = eight.find(e => url.startsWith(e.address)).address;
    return (address.startsWith('https://m1') ? nvidia(address) : helper(MAC, {}, address))(url);
  };
  const storage = {};
  const c = start({connections: eight, respond, storage});
  await c.settle();
  await c.command('watch', {machines: eight.map(e => e.address.slice(8, -1))});
  await c.advance(31_000);
  assert.ok(storage.machines, 'saved');
  assert.equal(Object.keys(JSON.parse(storage.machines)).length, 8);
  assert.ok(Buffer.byteLength(storage.machines) < 64 * 1024, Buffer.byteLength(storage.machines) + ' bytes');
});

test('a placement with no connection reads nothing and says so', async () => {
  const c = loadConnector('system', {connections: [], start: START, respond: helper()});
  await c.settle();
  assert.equal(c.requests.length, 0);
  assert.deepEqual(c.last().machines, []);
  assert.equal(M.status(c.last()).kind, 'unconnected');
});

test('the Machines setting: empty is the placement’s own machine, and a list keeps its order', () => {
  const ms = [{id: 'a'}, {id: 'b'}, {id: 'c'}];
  assert.deepEqual(M.chosen(ms, []).map(m => m.id), ['a']);
  assert.deepEqual(M.chosen(ms, undefined).map(m => m.id), ['a']);
  assert.deepEqual(M.chosen(ms, ['*']).map(m => m.id), ['a', 'b', 'c']);
  assert.deepEqual(M.chosen(ms, ['c', 'a']).map(m => m.id), ['c', 'a']);
  assert.deepEqual(M.chosen(ms, ['gone']).map(m => m.id), ['a'], 'a machine no longer connected falls back to the placement’s own');
  assert.deepEqual(M.chosen([], ['a']), []);
  assert.equal(M.machineName({name: '', system: {hostName: 'studio'}, host: 'x'}), 'studio');
  assert.equal(M.machineName({name: 'Closet', system: {hostName: 'studio'}}), 'Closet');
  assert.equal(M.machineName({name: '', system: null, host: '10.0.0.4'}), '10.0.0.4');
});

test('the view tells loading, live, stale and failure apart', () => {
  const live = {cpu: 1};
  assert.equal(M.status(null).kind, 'loading');
  assert.equal(M.status({live: null, error: null}).kind, 'loading');
  assert.equal(M.status({live: null, error: null, watched: false}).kind, 'loading');
  assert.equal(M.status({live, sampleAt: START, error: null}, START + 2_000).kind, 'live');
  assert.equal(M.status({live, sampleAt: START, error: null}, START + 10_000).kind, 'stale');
  const down = M.status({live, sampleAt: START, error: {kind: 'unreachable', message: 'No answer.'}}, START + 2_000);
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
  assert.equal(M.text(M.celsius(65.2)), '65°C');
  assert.equal(M.uptime(START - (2 * 86400 + 3 * 3600) * 1000, START), 'Up 2d 3h');
  assert.equal(M.uptime(START - 5 * 60_000, START), 'Up 5m');
  assert.equal(M.machine({os: {longVersion: 'macOS 27.2.1'}, cpu: {brand: 'Apple M5 Max'}, bootTime: START - 3600_000}, START), 'macOS 27.2.1 · Apple M5 Max · Up 1h');
  assert.equal(M.volumeName('C:\\'), 'Local disk (C:)');
  assert.equal(M.volumeName('/Volumes/External'), 'External');
  assert.equal(M.volumeName('~/Mounts/Photos'), 'Photos');
  assert.equal(M.gpuModel('NVIDIA GeForce RTX 4090'), 'RTX 4090');
  assert.equal(M.gpuModel('AMD Radeon RX 7900 XTX'), 'RX 7900 XTX');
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

test('each placement size gets its composition, and leaves out the panels that don’t fit', () => {
  assert.equal(M.layoutFor(2560, 720, 4 / 3), 'full');
  assert.equal(M.layoutFor(1266, 540, 1), 'full');
  assert.equal(M.layoutFor(900, 540, 1), 'grid');
  assert.equal(M.layoutFor(1266, 263, 1), 'strip');
  assert.equal(M.layoutFor(373, 263, 1), 'tiny');
  assert.equal(M.layoutFor(631, 263, 1, 'network'), 'single');
  const all = [...M.PANELS], plain = ['cpu', 'memory', 'disks', 'network'];
  assert.deepEqual(M.panelsFor('all', 'full', all, 1920, 1), {panels: all, cols: 6}, 'six panels on the whole Edge');
  assert.deepEqual(M.panelsFor('all', 'full', plain, 1920, 1), {panels: plain, cols: 4}, 'no GPU or sensors panel without readings');
  assert.deepEqual(M.panelsFor('all', 'full', all, 1266, 1).panels, ['cpu', 'memory', 'gpu', 'disks'], 'sensors and network give way first');
  assert.deepEqual(M.panelsFor('all', 'grid', all, 900, 1), {panels: all, cols: 3});
  assert.deepEqual(M.panelsFor('all', 'grid', all, 631, 1), {panels: ['cpu', 'memory', 'gpu', 'disks'], cols: 2});
  assert.deepEqual(M.panelsFor('all', 'tiny', all, 373, 1).panels, ['cpu', 'memory']);
  assert.deepEqual(M.panelsFor('gpu', 'single', plain).panels, ['gpu'], 'a GPU placement says why it has none');
});

test('several machines get as many cards as fit at a readable size', () => {
  assert.deepEqual(M.fleetFor(1920, 480, 1, 2), {cols: 2, rows: 1, shown: 2});
  assert.deepEqual(M.fleetFor(1920, 480, 1, 8), {cols: 4, rows: 2, shown: 8});
  assert.deepEqual(M.fleetFor(631, 480, 1, 3), {cols: 1, rows: 3, shown: 3});
  const small = M.fleetFor(373, 220, 1, 5);
  assert.ok(small.shown < 5 && small.shown >= 1, 'a small section shows fewer cards, not smaller ones: ' + JSON.stringify(small));
});
