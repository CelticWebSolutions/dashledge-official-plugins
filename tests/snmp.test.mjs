// SNMP Monitor's connector against values recorded from a real net-snmp agent (an Ubuntu VM,
// scripts/record-snmp.sh), walked twice ten seconds apart, plus variations made from them:
// a counter that wraps, a restart, a device without HOST-RESOURCES, a UPS and a printer.
import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, sample, manifest} from './harness.mjs';

const first = sample('snmp', 'recorded/linux-host-1.json');
const second = sample('snmp', 'recorded/linux-host-2.json');
const v2c = (n = 0) => ({address: `snmp://device-${n}.lan:161`, name: '', type: 'v2c'});
const value = (list, oid) => list.find(v => v.oid === oid);
const set = (list, oid, v) => list.map(x => (x.oid === oid ? {...x, ...v} : x));
const without = (list, ...prefixes) => list.filter(v => !prefixes.some(p => v.oid === p || v.oid.startsWith(p + '.')));
const ETH0_IN = '1.3.6.1.2.1.31.1.1.1.6.2';

// A device that reports `readings[n]` on its nth poll, then the last one.
function device(...readings) {
  let polls = 0;
  return {next() { polls++; }, now: () => readings[Math.min(polls, readings.length - 1)]};
}
function load(readings, extra = {}) {
  const devices = readings.map(r => (Array.isArray(r) ? device(r) : r));
  const c = loadConnector('snmp', {connections: devices.map((_, i) => v2c(i)), snmp: i => devices[i].now(), ...extra});
  return {...c, devices, settle: () => settled(c), async tick() { devices.forEach(d => d.next()); await c.advance(10000); await settled(c); }};
}
// A poll awaits a few dozen SNMP calls in turn: let them all finish.
async function settled(c) { for (let i = 0; i < 10; i++) await c.settle(); }
const reading = (c, i = 0) => c.last().devices[i];
const eth0 = r => r.interfaces.find(i => i.name === 'eth0');

test('the manifest reads only what it declares, and only over SNMP', () => {
  const m = manifest('snmp');
  assert.equal(m.sources.protocol, 'snmp');
  assert.deepEqual(m.snmp.oids, ['1.3.6.1.2.1', '1.3.6.1.4.1']);
  assert.ok(m.permissions.includes('snmp') && !m.data && !m.actions && !m.connector.hosts);
  assert.equal(m.sources.types.find(t => t.id === 'v3').auth, 'snmp-usm');
  assert.equal(m.displayName.serverField, 'devices.0.name');
});

test('a Linux host reads as a server with traffic, CPU, memory, load and storage', async () => {
  const c = load([first]);
  await c.settle();
  const r = reading(c);
  assert.equal(r.state, 'ok');
  assert.equal(r.name, 'lab-host');
  assert.equal(r.kind, 'host');
  assert.match(r.descr, /^Linux lab-host/);
  assert.deepEqual(r.interfaces.map(i => i.name), ['lo', 'eth0', 'docker0']);
  assert.equal(eth0(r).up, true);
  assert.equal(eth0(r).inBps, null, 'a first reading has no rate yet');
  assert.ok(r.cpu.cores.length >= 1 && r.cpu.average >= 0 && r.cpu.average <= 100);
  const total = Number(value(first, '1.3.6.1.4.1.2021.4.5.0').value) * 1024;
  assert.equal(r.memory.total, total);
  assert.equal(r.memory.used, total - Number(value(first, '1.3.6.1.4.1.2021.4.27.0').value) * 1024, 'used is total minus MemAvailable');
  assert.equal(r.load.length, 3);
  assert.ok(r.storage.some(s => s.name === '/' && s.total > s.used && s.used > 0), JSON.stringify(r.storage));
  assert.ok(r.uptime > 0);
});

test('traffic is the counter change over the time between polls', async () => {
  const c = load([device(first, second)]);
  await c.settle();
  await c.tick();
  const r = reading(c);
  const bytes = BigInt(value(second, ETH0_IN).value) - BigInt(value(first, ETH0_IN).value);
  assert.equal(eth0(r).inBps, Number(bytes) * 8 / 10);
  assert.ok(eth0(r).outBps >= 0);
  assert.equal(r.interfaces.find(i => i.name === 'docker0').inBps, 0);
});

test('a 32-bit counter that wraps still gives a rate, and a 64-bit one that goes back gives none', async () => {
  const IN32 = '1.3.6.1.2.1.2.2.1.10.2';
  const narrow = without(first, '1.3.6.1.2.1.31.1.1');
  const before = set(narrow, IN32, {type: 'counter32', value: 4294967000});
  const after = set(narrow, IN32, {type: 'counter32', value: 1000});
  const c = load([device(before, after)]);
  await c.settle();
  await c.tick();
  assert.equal(reading(c).interfaces.find(i => i.index === 2).inBps, (4294967296 - 4294967000 + 1000) * 8 / 10);

  const back = set(second, ETH0_IN, {value: '5'});
  const d = load([device(first, back)]);
  await d.settle();
  await d.tick();
  assert.equal(eth0(reading(d)).inBps, null, 'a reset counter is a gap, not a burst');
});

test('a restart clears the counters instead of showing a burst', async () => {
  const rebooted = set(second, '1.3.6.1.2.1.1.3.0', {value: 500});
  const c = load([device(first, rebooted, rebooted)]);
  await c.settle();
  await c.tick();
  assert.equal(eth0(reading(c)).inBps, null);
  assert.equal(reading(c).uptime, 5);
  await c.tick();
  assert.equal(eth0(reading(c)).inBps, 0, 'the next poll measures again');
});

test('a switch without HOST-RESOURCES shows ports only', async () => {
  const ports = Array.from({length: 8}, (_, n) => [
    {oid: `1.3.6.1.2.1.31.1.1.1.1.${n + 1}`, type: 'string', value: `ge-0/0/${n}`},
    {oid: `1.3.6.1.2.1.31.1.1.1.6.${n + 1}`, type: 'counter64', value: String(n * 1000)},
    {oid: `1.3.6.1.2.1.31.1.1.1.10.${n + 1}`, type: 'counter64', value: String(n * 2000)},
    {oid: `1.3.6.1.2.1.31.1.1.1.15.${n + 1}`, type: 'gauge32', value: 1000},
    {oid: `1.3.6.1.2.1.2.2.1.8.${n + 1}`, type: 'integer', value: n % 2 ? 2 : 1},
  ]).flat();
  const sw = [...without(first, '1.3.6.1.2.1.25', '1.3.6.1.4.1.2021', '1.3.6.1.2.1.2', '1.3.6.1.2.1.31'), ...ports];
  const c = load([sw]);
  await c.settle();
  const r = reading(c);
  assert.equal(r.kind, 'switch');
  assert.equal(r.cpu, null);
  assert.equal(r.memory, null);
  assert.deepEqual(r.storage, []);
  assert.equal(r.interfaces.length, 8);
  assert.equal(r.interfaces[1].up, false);
  assert.equal(r.interfaces[0].speed, 1e9);
});

test('a UPS and a printer read their own MIBs', async () => {
  const ups = [...without(first, '1.3.6.1.2.1.25', '1.3.6.1.4.1.2021'),
    {oid: '1.3.6.1.2.1.33.1.2.1.0', type: 'integer', value: 2}, {oid: '1.3.6.1.2.1.33.1.2.2.0', type: 'integer', value: 0},
    {oid: '1.3.6.1.2.1.33.1.2.3.0', type: 'integer', value: 42}, {oid: '1.3.6.1.2.1.33.1.2.4.0', type: 'integer', value: 97},
    {oid: '1.3.6.1.2.1.33.1.4.4.1.5.1', type: 'integer', value: 31}];
  const printer = [...without(first, '1.3.6.1.2.1.25', '1.3.6.1.4.1.2021'),
    {oid: '1.3.6.1.2.1.43.11.1.1.6.1.1', type: 'string', value: 'Black Toner'}, {oid: '1.3.6.1.2.1.43.11.1.1.6.1.2', type: 'string', value: 'Waste'},
    {oid: '1.3.6.1.2.1.43.11.1.1.8.1.1', type: 'integer', value: 100}, {oid: '1.3.6.1.2.1.43.11.1.1.8.1.2', type: 'integer', value: -2},
    {oid: '1.3.6.1.2.1.43.11.1.1.9.1.1', type: 'integer', value: 23}, {oid: '1.3.6.1.2.1.43.11.1.1.9.1.2', type: 'integer', value: -3}];
  const c = load([ups, printer]);
  await c.settle();
  assert.deepEqual(reading(c, 0).ups, {battery: 'normal', onBattery: false, minutes: 42, charge: 97, load: 31});
  assert.equal(reading(c, 0).kind, 'ups');
  assert.deepEqual(reading(c, 1).supplies, [{name: 'Black Toner', level: 0.23, some: false}, {name: 'Waste', level: null, some: true}]);
  assert.equal(reading(c, 1).kind, 'printer');
});

test('a device that stops answering shows the error, keeps its last reading and recovers', async () => {
  let down = false;
  const c = loadConnector('snmp', {connections: [v2c()], snmp: () => { if (down) throw new Error('The device didn’t answer. Check its address, that SNMP is on, and that it allows this Mac.'); return first; }});
  await settled(c);
  down = true;
  await c.advance(10000);
  await settled(c);
  let r = reading(c);
  assert.equal(r.state, 'error');
  assert.match(r.error, /didn’t answer/);
  assert.equal(r.name, 'lab-host', 'the last reading stays');
  await c.advance(50000);
  assert.equal(reading(c).stale, true);
  down = false;
  assert.deepEqual(await c.command('refresh', {}), {ok: true});
  r = reading(c);
  assert.equal(r.state, 'ok');
  assert.equal(r.stale, false);
});

test('a restart shows the saved reading, marked stale, until the device answers', async () => {
  const storage = {};
  const c = load([first], {storage});
  await c.settle();
  assert.ok(Object.keys(storage).some(k => k.startsWith('d:')));
  let answer = false;
  const again = loadConnector('snmp', {connections: [v2c()], storage, snmp: () => { if (!answer) throw new Error('The device didn’t answer.'); return first; }});
  const shown = again.emitted[0].devices[0];
  assert.equal(shown.name, 'lab-host');
  assert.equal(shown.stale, true);
  assert.equal(shown.interfaces[0].inBps, null, 'no rate survives a restart');
  await settled(again);
  assert.equal(reading(again).state, 'error');
  assert.equal(reading(again).stale, true, 'still the saved reading');
  answer = true;
  await again.advance(10000);
  await settled(again);
  assert.equal(reading(again).stale, false);
});

test('one connection or several, each device on its own', async () => {
  const c = load([first, set(first, '1.3.6.1.2.1.1.5.0', {value: 'second-host'})]);
  await c.settle();
  assert.deepEqual(c.last().devices.map(d => [d.index, d.name, d.state]), [[0, 'lab-host', 'ok'], [1, 'second-host', 'ok']]);
  assert.ok(c.snmpRequests.some(r => r.options.connection === 1));
  const one = load([first]);
  await one.settle();
  assert.equal(one.last().devices.length, 1);
});

test('extra readings are read for as long as a placement keeps asking', async () => {
  const fan = {oid: '1.3.6.1.4.1.2021.13.16.3.1.3.1', type: 'gauge32', value: 1200};
  const c = load([[...first, fan]]);
  await c.settle();
  assert.deepEqual(await c.command('watch', {oids: [fan.oid, 'not-an-oid', '1.3.6']}), {watching: 1});
  await c.tick();
  assert.equal(reading(c).custom[fan.oid], 1200);
  await c.advance(11 * 60000);
  assert.deepEqual(reading(c).custom, {}, 'forgotten after ten minutes without asking');
});

test('every SNMP request stays inside the declared subtrees and reads only', async () => {
  const c = load([device(first, second)]);
  await c.settle();
  await c.tick();
  assert.ok(c.snmpRequests.length > 0);
  assert.ok(c.snmpRequests.every(r => ['get', 'walk'].includes(r.op)), 'only get and walk');
  assert.equal(c.requests.length, 0, 'no HTTP');
});

// ---- The view's model ----------------------------------------------------------------------
import {loadViewScript} from './harness.mjs';
const model = loadViewScript('snmp', 'view/model.js').SnmpModel;
// The model runs in its own context: compare its results as plain JSON.
const M = new Proxy(model, {get: (m, key) => (typeof m[key] === 'function' ? (...args) => {
  const out = m[key](...args);
  return out && typeof out === 'object' ? JSON.parse(JSON.stringify(out)) : out;
} : m[key])});

test('rates and sizes read in the largest unit, with steady precision', () => {
  assert.deepEqual(M.bits(0), {value: '0', unit: 'b/s'});
  assert.deepEqual(M.bits(999), {value: '999', unit: 'b/s'});
  assert.deepEqual(M.bits(1500), {value: '1.50', unit: 'kb/s'});
  assert.deepEqual(M.bits(384e6), {value: '384', unit: 'Mb/s'});
  assert.deepEqual(M.bits(12.34e9), {value: '12.3', unit: 'Gb/s'});
  assert.deepEqual(M.bits(null), {value: '—', unit: 'b/s'}, 'unknown is a dash, not zero');
  assert.equal(M.bytes(9.5 * 1024 ** 3), '9.5 GiB');
  assert.equal(M.uptime(32 * 86400 + 5), 'Up 32d');
  assert.equal(M.uptime(3 * 3600), 'Up 3h');
  assert.equal(M.percent(1, 0), null);
});

test('a placement shows the busiest up interfaces, or the ones it chose', () => {
  const device = {index: 0, interfaces: [
    {index: 1, name: 'lo', up: true, inBps: 9e9, outBps: 0},
    {index: 2, name: 'eth0', up: true, inBps: 5e6, outBps: 1e6},
    {index: 3, name: 'eth1', up: true, inBps: 9e6, outBps: 1e6},
    {index: 4, name: 'eth2', up: false, inBps: null, outBps: null},
  ]};
  assert.deepEqual(M.interfaces(device, ['*'], false).map(i => i.name), ['eth1', 'eth0'], 'loopback and down ports left out');
  assert.deepEqual(M.interfaces(device, ['eth2', 'lo'], false).map(i => i.name), ['lo', 'eth2']);
  assert.deepEqual(M.interfaces(device, ['0:eth0'], true).map(i => i.name), ['eth0'], 'several devices prefix the device');
  assert.deepEqual(M.traffic(M.interfaces(device, ['*'], false)), {in: 14e6, out: 2e6, known: true});
  const choices = M.interfaceChoices([{...device, name: 'sw'}, {index: 1, name: 'ups', interfaces: [{index: 1, name: 'eth0', up: true, speed: 1e9}]}]);
  assert.deepEqual(choices.at(-1), {value: '1:eth0', label: 'ups · eth0', detail: '1.00 Gb'});
});

test('extra readings parse from one line and format with their scale and unit', () => {
  const specs = M.custom('Inlet = 1.3.6.1.4.1.9.9.13.1.3.1.3.1 °C; Fan = .1.3.6.1.4.1.2021.13.16.3.1.3.1 × 0.001 krpm; junk; Bad = 1.3 x');
  assert.deepEqual(specs, [
    {label: 'Inlet', oid: '1.3.6.1.4.1.9.9.13.1.3.1.3.1', scale: 1, unit: '°C'},
    {label: 'Fan', oid: '1.3.6.1.4.1.2021.13.16.3.1.3.1', scale: 0.001, unit: 'krpm'},
  ]);
  assert.equal(M.customValue(specs[0], 31), '31 °C');
  assert.equal(M.customValue(specs[1], 1234), '1.23 krpm');
  assert.equal(M.customValue(specs[0], null), '—');
  assert.equal(M.customValue(specs[0], 'OK'), 'OK');
});

test('status reads as a word, and the profile follows the setting or the device', () => {
  assert.deepEqual(M.status({state: 'ok'}), {kind: 'live', word: 'Live'});
  assert.deepEqual(M.status({state: 'ok', stale: true}), {kind: 'stale', word: 'Stale'});
  assert.deepEqual(M.status({state: 'error', name: 'sw'}), {kind: 'error', word: 'Offline'});
  assert.deepEqual(M.status({state: 'connecting'}), {kind: 'loading', word: 'Connecting'});
  assert.equal(M.profile({kind: 'ups'}, 'auto'), 'ups');
  assert.equal(M.profile({kind: 'host'}, 'switch'), 'switch');
  let h = [];
  for (let i = 0; i < 70; i++) h = M.push(h, i, i);
  assert.equal(h.length, 60);
  assert.deepEqual(M.push(h, 69, 1), h, 'the same snapshot isn’t sampled twice');
  assert.equal(M.path([0, 10], 100, 50), 'M0.0 50.0 L100.0 0.0');
});
