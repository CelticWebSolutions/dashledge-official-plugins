import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

// Recorded from a two-node Proxmox VE 9 cluster with scripts/record-proxmox.sh, which
// replaces node, guest, storage and cluster names with placeholders.
const S = name => sample('proxmox', 'recorded/' + name + '.json');
const ADDRESS = 'https://pve.test:8006/';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 11, 6, 19);
const ROUTES = {'api2/json/cluster/resources': 'resources', 'api2/json/cluster/status': 'status'};

// Recorded replies by route. `overrides` replaces one route's reply; a function is called.
const proxmox = (overrides = {}) => url => {
  const name = ROUTES[url.slice(ADDRESS.length)];
  if (!name) return {status: 404};
  const o = overrides[name];
  if (o !== undefined) return typeof o === 'function' ? o(url) : o;
  return {json: S(name)};
};
const start = (options = {}) => loadConnector('proxmox', {connections, start: START, ...options});
const count = (c, route) => c.requests.filter(r => r.url === ADDRESS + 'api2/json/' + route).length;

function model() {
  const {ProxmoxModel: m} = loadViewScript('proxmox', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) => [k, (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null')]));
}
const M = model();

test('the manifest asks for a PVE token on the cluster path, read-only, and nothing else', () => {
  const m = manifest('proxmox');
  assert.equal(m.id, 'plugin.dashledge.proxmox');
  assert.equal(m.sources.auth, 'pve-token');
  // The bundled Proxmox widget saved its connections with `path`; the hand-off finds the
  // saved token only at the same base.
  assert.equal(m.sources.address, 'path');
  assert.deepEqual(m.sources.test, ['api2/json/cluster/resources']);
  assert.equal(m.displayName.serverField, 'data.name');
  assert.deepEqual(m.connector.commands, ['refresh'], 'no command changes the cluster');
  assert.equal(m.connector.hosts, undefined, 'no host besides the connection');
  assert.equal(m.actions, undefined);
  assert.deepEqual(m.permissions, ['ui']);
  assert.match(m.sources.setup.steps.join(' '), /PVEAuditor/);
  assert.match(m.sources.setup.steps.join(' '), /pve-root-ca\.pem/);
});

test('the cluster arrives as one summary, from two read-only requests', async () => {
  const c = start({respond: proxmox()});
  await c.settle();
  assert.ok(c.requests.every(r => r.method === 'GET'));
  assert.deepEqual([...new Set(c.requests.map(r => r.url))].sort(), [ADDRESS + 'api2/json/cluster/resources', ADDRESS + 'api2/json/cluster/status']);
  const {data, error, history, connected} = c.last();
  assert.equal(connected, true);
  assert.equal(error, null);
  assert.equal(data.name, 'Homelab');
  assert.equal(data.quorum, true);
  assert.deepEqual(data.nodes.map(n => [n.name, n.online, n.cores, n.vms]), [['node1', true, 24, 4], ['node2', true, 24, 3]]);
  assert.equal(data.online, 2);
  assert.equal(data.running, 7);
  assert.equal(data.total, 11, 'the 9 templates are left out');
  assert.equal(data.containers, 0);
  // Cluster CPU weights each node by its cores; memory adds up the online nodes.
  const [a, b] = S('resources').data.filter(r => r.type === 'node').sort((x, y) => x.node.localeCompare(y.node));
  assert.ok(Math.abs(data.cpu - (a.cpu * 24 + b.cpu * 24) / 48) < 1e-12);
  assert.equal(data.used, a.mem + b.mem);
  assert.equal(data.capacity, a.maxmem + b.maxmem);
  // Running VMs, sorted by name the way people number them.
  assert.deepEqual(data.runningVMs.map(vm => vm.name), ['VM 9100', 'VM 9102', 'VM 9104', 'VM 9508', 'VM 19100', 'VM 19102', 'VM 19508']);
  assert.equal(history.length, 1);
});

test('the cluster is read every 5 seconds, its name and quorum every 30', async () => {
  const c = start({respond: proxmox()});
  await c.settle();
  await c.advance(60_000);
  assert.equal(count(c, 'cluster/resources'), 13);
  assert.equal(count(c, 'cluster/status'), 3);
  assert.equal(c.last().history.length, 13);
});

test('the trend keeps ten minutes, and a restart brings back the trend and the last reading', async () => {
  const storage = {};
  const c = start({respond: proxmox(), storage});
  await c.settle();
  await c.advance(15 * 60_000);
  const {history} = c.last();
  assert.ok(history[0].at >= START + 5 * 60_000 - 5_000, 'older samples go');
  assert.ok(history.length >= 119 && history.length <= 121);
  // A new connector starts from what was stored, before its first read answers.
  const again = start({storage, start: START + 15 * 60_000 + 1_000, respond: () => new Promise(() => {})});
  const first = again.emitted[0];
  assert.equal(first.data.name, 'Homelab');
  assert.ok(first.history.length >= 110, 'the trend survives the restart');
  assert.ok(first.sampleAt > START, 'the reading keeps its time, so the view shows it as stale');
});

test('a refused token says so, keeps the last reading and backs off', async () => {
  let refuse = false;
  const c = start({respond: proxmox({resources: () => (refuse ? {status: 401} : {json: S('resources')})})});
  await c.settle();
  refuse = true;
  await c.advance(5_000);
  const {data, error, history} = c.last();
  assert.equal(error.kind, 'auth');
  assert.match(error.message, /refused the API token/);
  assert.equal(data.name, 'Homelab', 'the last reading stays');
  assert.deepEqual(history.at(-1), {at: START + 5_000, cpu: null, ram: null}, 'a gap in the trend');
  // Backing off: the next tries come 5 s, then 15 s, then 30 s after each failure.
  await c.advance(55_000);
  const reads = c.requests.filter(r => r.url.endsWith('cluster/resources')).length;
  assert.equal(reads, 5, 'at 0, 5, 10, 25 and 55 s');
  assert.deepEqual(c.emitted.slice(2).map(e => (e.at - START) / 1000), [5, 10, 25, 55]);
});

test('Retry reads at once and clears the error', async () => {
  let refuse = true;
  const c = start({respond: proxmox({resources: () => (refuse ? {status: 503} : {json: S('resources')})})});
  await c.settle();
  assert.equal(c.last().error.kind, 'unreachable');
  assert.equal(c.last().data, null);
  refuse = false;
  assert.deepEqual(await c.command('refresh'), {ok: true});
  await c.settle();
  assert.equal(c.last().error, null);
  assert.equal(c.last().data.running, 7);
});

test('a token without PVEAuditor, a wrong address and an answer that isn’t Proxmox each say what to fix', async () => {
  const noNodes = {json: {data: S('resources').data.filter(r => r.type !== 'node')}};
  for (const [reply, kind, text] of [
    [{status: 403}, 'permission', /PVEAuditor/],
    [noNodes, 'permission', /sees no nodes/],
    [{status: 404}, 'missing', /no Proxmox VE API/],
    [{text: '<html>login</html>'}, 'format', /isn’t the Proxmox VE API/],
  ]) {
    const c = start({respond: proxmox({resources: reply})});
    await c.settle();
    assert.equal(c.last().error.kind, kind);
    assert.match(c.last().error.message, text);
  }
});

test('without cluster/status, a lone node names the cluster and quorum is unknown', async () => {
  const one = {json: {data: S('resources').data.filter(r => r.node === 'node1')}};
  const c = start({respond: proxmox({resources: one, status: {status: 500}})});
  await c.settle();
  assert.equal(c.last().data.name, 'node1');
  assert.equal(c.last().data.quorum, null);
  assert.equal(c.last().error, null);
});

test('a placement with no connection reads nothing and says so', async () => {
  const c = loadConnector('proxmox', {connections: [], start: START, respond: proxmox()});
  await c.settle();
  assert.equal(c.requests.length, 0);
  assert.equal(c.last().connected, false);
  assert.equal(M.status(c.last(), START).kind, 'unconnected');
});

test('the view tells loading, live, stale and failure apart', () => {
  const data = {name: 'Homelab', nodes: []};
  assert.equal(M.status(null).kind, 'loading');
  assert.equal(M.status({connected: true, data: null, error: null}).kind, 'loading');
  const failed = M.status({connected: true, data: null, error: {kind: 'auth', message: 'Refused.'}});
  assert.deepEqual([failed.kind, failed.fix, failed.notice], ['error', true, 'Refused.']);
  assert.equal(M.status({connected: true, data, sampleAt: START, error: null}, START + 4_000).kind, 'live');
  const old = M.status({connected: true, data, sampleAt: START, error: null}, START + 60_000);
  assert.deepEqual([old.kind, old.fix], ['stale', false]);
  const down = M.status({connected: true, data, sampleAt: START, error: {kind: 'unreachable', message: 'No answer.'}}, START + 6_000);
  assert.deepEqual([down.kind, down.fix, down.notice], ['stale', false, 'No answer. Showing the last reading.']);
  const bare = M.status({connected: true, data, sampleAt: START, error: {kind: 'unreachable', message: 'Proxmox didn’t answer. No route to host'}}, START + 6_000);
  assert.equal(bare.notice, 'Proxmox didn’t answer. No route to host. Showing the last reading.');
});

test('the trend draws gaps as gaps and keeps only ten minutes', () => {
  const at = START + 600_000;
  const paths = M.trend([
    {at: START - 1_000, cpu: 0.9, ram: 0.9},
    {at: START + 300_000, cpu: 0.5, ram: 0.25},
    {at: START + 305_000, cpu: 0.5, ram: null},
    {at: START + 310_000, cpu: null, ram: null},
    {at: at, cpu: 1, ram: 0},
  ], at);
  assert.equal(paths.cpu, 'M250.0 44.0 L254.2 44.0 M500.0 1.0');
  assert.equal(paths.ram, 'M250.0 65.5 M500.0 87.0');
  assert.equal(paths.area, 'M250.0 44.0 L254.2 44.0 L254.2 88 L250.0 88 Z M500.0 1.0 L500.0 88 L500.0 88 Z');
});

test('node and VM cards, including an offline node and memory past its balloon', () => {
  const on = M.nodeCard({name: 'node1', online: true, cpu: 0.25, cores: 24, used: 2 ** 33, capacity: 2 ** 35, uptime: 3 * 86400 + 5, vms: 1});
  assert.deepEqual(on, {name: 'node1', online: true, state: 'Online', busy: true, cpu: 0.25, cpuText: '25% · 24 cores',
    ram: 0.25, ramText: '8 GiB / 32 GiB · 25%', vms: '1 running VM', uptime: 'Up 3d'});
  const off = M.nodeCard({name: 'node2', online: false, cpu: null, cores: null, used: null, capacity: null, uptime: null, vms: 0});
  assert.deepEqual([off.state, off.cpuText, off.ramText, off.vms, off.uptime], ['Offline', '—', '—', 'VM count unavailable', '—']);
  const vm = M.vmCard({id: 9508, name: 'VM 9508', node: 'node1', cpu: 0.0058, cores: 8, used: 34429403136, capacity: 34359738368});
  assert.deepEqual([vm.where, vm.cpuText, vm.cores, vm.ramText, vm.memory], ['node1 · VM 9508', '1%', '8 vCPU', '100%', '32.1 GiB / 32 GiB']);
  assert.equal(M.guests({total: 20, containers: 0}), '20 VMs total · 0 LXC running');
});

test('each placement size gets its composition', () => {
  assert.equal(M.layoutFor(2560, 720, 4 / 3), 'full');
  assert.equal(M.layoutFor(1280, 720, 4 / 3), 'wide');
  assert.equal(M.layoutFor(640, 720, 4 / 3), 'tall');
  assert.equal(M.layoutFor(1280, 360, 4 / 3), 'strip');
  assert.equal(M.layoutFor(320, 180, 4 / 3), 'tiny');
});
