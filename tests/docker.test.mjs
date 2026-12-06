import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';
import {engine, MAC, UNRAID, START} from './docker/fake.mjs';

// tests/docker/SOURCES.md says how each reply was recorded from Docker Engine 29.9.3 (Docker
// Desktop) through wollomatic/socket-proxy, and which fixtures were derived from them.
const R = name => sample('docker', name + '.json');
const mac = [{address: MAC, name: '', type: 'socket-proxy'}];
const both = [{address: MAC, name: 'This Mac', type: 'socket-proxy'}, {address: UNRAID, name: '', type: 'socket-proxy'}];
const two = (a = {}, b = {}) => {
  const x = engine(sample, {host: 'mac', over: a}), y = engine(sample, {host: 'unraid', over: b});
  return (url, init) => (url.startsWith(UNRAID) ? y : x)(url, init);
};
const start = (options = {}) => loadConnector('docker', {connections: mac, start: START, respond: engine(sample), ...options});
const fail = text => () => { throw new Error(text); };
const path = r => r.url.replace(/^https?:\/\/[^/]+\//, '').replace(/[0-9a-f]{64}/, '<id>');
const byName = (d, name, host = 0) => d.hosts[host].containers.list.find(c => c.name === name);
const ID = name => R('containers').find(c => c.Names[0] === '/' + name).Id;

function model() {
  const {DockerModel: m} = loadViewScript('docker', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : f]));
}

test('the manifest: socket proxy without auth or behind a sign-in, touch-gated writes, nothing else', () => {
  const m = manifest('docker');
  assert.equal(m.id, 'plugin.dashledge.docker');
  assert.ok(m.description.length <= 140);
  assert.equal(m.minAppVersion, '0.30.0', 'connector.touchCommands arrives after Dashledge 0.29.0');
  assert.deepEqual([m.sources.min, m.sources.max, m.sources.address], [1, 4, 'path']);
  assert.deepEqual(m.sources.types.map(t => [t.id, t.auth, t.test]), [['socket-proxy', 'none', ['version']], ['reverse-proxy', 'basic', ['version']]]);
  assert.match(m.sources.types[0].setup.steps.join(' '), /wollomatic\/socket-proxy/);
  assert.equal(m.sources.setup.link.url, 'https://dashledge.com/docker-socket-proxy');
  // The copyable blocks: this Mac's command is the README's, the servers' answer only this Mac.
  const blocks = Object.fromEntries(m.sources.types[0].setup.commands.map(b => [b.label, b.text]));
  assert.deepEqual(Object.keys(blocks), ['Docker Desktop on this computer', 'Unraid: Post Arguments', 'Compose (TrueNAS, Synology, Portainer)', 'Terminal on a server']);
  for (const label of ['Unraid: Post Arguments', 'Compose (TrueNAS, Synology, Portainer)', 'Terminal on a server']) assert.ok(blocks[label].includes('-allowfrom={thisMac}'), label);
  assert.ok(blocks['Compose (TrueNAS, Synology, Portainer)'].includes('(start|stop|restart)$$'), 'compose writes $ as $$');
  assert.ok(m.sources.types[1].setup.commands.some(b => b.text.includes('-allowfrom=caddy')));
  // The command the form links to: only start, stop and restart may be posted, the socket read-only.
  const readme = readFileSync(new URL('../plugins/docker/README.md', import.meta.url), 'utf8');
  const command = /```sh\n(docker run[\s\S]*?)```/.exec(readme)[1];
  assert.equal(blocks['Docker Desktop on this computer'] + '\n', command, 'the form and the README give the same command');
  assert.ok(command.includes("'-allowPOST=^/(v1\\.[0-9]+/)?containers/[a-zA-Z0-9_.-]+/(start|stop|restart)$'"));
  assert.ok(command.includes('/var/run/docker.sock:/var/run/docker.sock:ro'));
  assert.ok(command.includes('-p 127.0.0.1:2375:2375'), 'on this Mac, only this Mac reaches it');
  assert.doesNotMatch(command, /POST=1|exec|logs/);
  assert.ok(m.sources.setup.intro);
  assert.deepEqual(m.connector.commands, ['refresh', 'start', 'stop', 'restart']);
  assert.deepEqual(m.connector.touchCommands, ['start', 'stop', 'restart'], 'writes need the widget on screen and a fresh touch');
  assert.equal(m.connector.hosts, undefined, 'no host besides the connections');
  assert.deepEqual(m.permissions, ['settings', 'ui']);
  assert.deepEqual(m.settings.map(s => s.id), ['look', 'appearance', 'stopped', 'controls']);
  assert.deepEqual(m.settings[0].options.map(o => o.value), ['command', 'stacks', 'table']);
  assert.equal(m.settings[0].default, 'command');
  assert.deepEqual(m.settings[1].options.map(o => o.value), ['auto', 'light', 'dark']);
});

test('the main read: each route, one request at a time, GETs only, only what the view draws', async () => {
  let inFlight = 0, most = 0;
  const respond = engine(sample);
  const c = start({respond: async (url, init) => { inFlight++; most = Math.max(most, inFlight); await null; inFlight--; return respond(url, init); }});
  await c.settle();
  assert.equal(most, 1, 'one request at a time per host');
  assert.ok(c.requests.every(r => r.method === 'GET'));
  assert.deepEqual(c.requests.slice(0, 5).map(path), ['version', 'info', 'containers/json?all=1', 'images/json', 'system/df']);
  assert.ok(c.requests.some(r => /containers\/[0-9a-f]{64}\/json$/.test(r.url)));
  assert.ok(c.requests.some(r => /containers\/[0-9a-f]{64}\/stats\?stream=false&one-shot=true$/.test(r.url)));
  const d = c.last();
  assert.equal(d.connected, true);
  const h = d.hosts[0];
  assert.equal(h.error, null);
  assert.deepEqual([h.version.version, h.version.api, h.info.name, h.info.cpus], ['29.9.3', '1.56', 'docker-desktop', 4]);
  assert.equal(h.containers.list.length, 9);
  const api = byName(d, 'shop-api-1');
  assert.deepEqual([api.state, api.health, api.project, api.service], ['running', 'unhealthy', 'shop', 'api']);
  assert.equal(byName(d, 'shop-web-1').health, 'healthy');
  assert.equal(byName(d, 'pihole').project, '', 'a template container has no Compose project');
  assert.equal(byName(d, 'shop-worker-1').restarts, 4, 'from containers/<id>/json');
  assert.ok(byName(d, 'shop-web-1').memory > 0, 'memory from the first sample');
  assert.equal(byName(d, 'shop-web-1').cpu, null, 'CPU needs a second sample');
  assert.deepEqual(Object.keys(api).sort(), ['created', 'cpu', 'exit', 'finished', 'health', 'id', 'image', 'imageId', 'limit', 'memory', 'name', 'newer',
    'oneoff', 'oom', 'ports', 'project', 'proxy', 'restarts', 'service', 'started', 'state', 'status', 'streak', 'trend'].sort());
  assert.deepEqual([h.df.images, h.df.cache], [3975931506, 872495558], 'API 1.52 summaries');
});

test('CPU comes from two of the connector’s own one-shot samples, as docker stats computes it', async () => {
  const c = start();
  await c.settle();
  await c.advance(16_000);
  const web = byName(c.last(), 'shop-web-1');
  // Recorded: two samples while the container served 3000 requests.
  const a = R('stats-web-1').cpu_stats, b = R('stats-web-2').cpu_stats;
  const want = (b.cpu_usage.total_usage - a.cpu_usage.total_usage) / (b.system_cpu_usage - a.system_cpu_usage) * b.online_cpus * 100;
  assert.equal(web.cpu, Math.round(want * 100) / 100);
  assert.ok(web.cpu > 0 && web.cpu < 5);
  const m = R('stats-web-2').memory_stats;
  assert.equal(web.memory, m.usage - m.stats.inactive_file, 'without the page cache');
  assert.equal(byName(c.last(), 'shop-migrate-1').cpu, null, 'an exited container has no stats');
  assert.ok(!c.requests.some(r => r.url.includes(ID('shop-migrate-1') + '/stats')), 'and none are read');
});

test('CPU history: a capped trend per running container and one for the host', async () => {
  const c = start();
  await c.settle();
  assert.deepEqual(byName(c.last(), 'shop-web-1').trend, [], 'no CPU yet after one sample');
  await c.advance(16_000);
  assert.equal(byName(c.last(), 'shop-web-1').trend.length, 1);
  await c.advance(40 * 16_000);
  const web = byName(c.last(), 'shop-web-1');
  assert.equal(web.trend.length, 30, 'capped at 30 points');
  assert.equal(web.trend.at(-1), web.cpu);
  assert.deepEqual(byName(c.last(), 'shop-migrate-1').trend, [], 'an exited container has none');
  const host = c.last().hosts[0].trend;
  assert.ok(host.length >= 30 && host.length <= 60, 'the host keeps up to 60 points: ' + host.length);
  assert.ok(host.every(v => typeof v === 'number' && v >= 0));
});

test('cadence: the list every 10 s, info every 30 s, version and disk use seldom', async () => {
  const c = start();
  await c.settle();
  const n = p => c.requests.filter(r => path(r) === p).length;
  await c.advance(60_000);
  assert.ok(n('containers/json?all=1') >= 6 && n('containers/json?all=1') <= 8);
  assert.ok(n('info') >= 2 && n('info') <= 3);
  assert.equal(n('version'), 1);
  assert.equal(n('system/df'), 1);
  assert.equal(n('images/json'), 1);
});

test('a big host costs the same per round: at most 12 inspects and 12 stats', async () => {
  const many = Array.from({length: 120}, (_, i) => ({...R('containers')[2], Id: (i + 1).toString(16).padStart(64, 'a'), Names: ['/svc-' + i]}));
  const c = start({respond: engine(sample, {over: {containers: {json: many}}})});
  await c.settle();
  const inspects = c.requests.filter(r => /\/json$/.test(r.url) && r.url.includes('/containers/a')).length;
  const stats = c.requests.filter(r => r.url.includes('/stats?')).length;
  assert.equal(inspects, 12);
  assert.equal(stats, 12);
  await c.advance(3 * 60_000);
  assert.ok(c.last().hosts[0].containers.list.every(x => x.restarts !== null), 'everything is inspected within minutes');
  const many2 = Array.from({length: 400}, (_, i) => ({...many[0], Id: (i + 1).toString(16).padStart(64, 'b'), Names: ['/x' + i]}));
  const d = start({respond: engine(sample, {over: {containers: {json: many2}}})});
  await d.settle();
  assert.equal(d.last().hosts[0].containers.list.length, 300, 'the list is capped');
});

test('a stopped container’s last health result isn’t its health', async () => {
  const list = R('containers').map(c => (c.Names[0] === '/shop-api-1' ? {...c, State: 'exited', Status: 'Exited (143) 2 hours ago'} : c));
  const c = start({respond: engine(sample, {over: {containers: {json: list}}})});
  await c.settle();
  const api = byName(c.last(), 'shop-api-1');
  assert.equal(R('containers').find(x => x.Names[0] === '/shop-api-1').Health.Status, 'unhealthy', 'Docker still lists it');
  assert.equal(api.health, '');
  assert.equal(model().problem({...api, exit: 143}, START), '');
});

test('a restart loop: the restarting state and its restart count', async () => {
  const list = R('containers-restarting');
  const worker = list.find(c => c.Names[0] === '/shop-worker-1');
  const c = start({respond: engine(sample, {over: {containers: {json: list}, inspect: (u, i, id) => (id === worker.Id ? {json: R('inspect-worker-restarting')} : undefined)}})});
  await c.settle();
  const w = byName(c.last(), 'shop-worker-1');
  assert.deepEqual([w.state, w.restarts, w.exit], ['restarting', 10, 1]);
  const M = model();
  const row = M.row(w, START, null, 0);
  assert.deepEqual([row.issue, row.tone, row.actions], ['Restarting', 'bad', ['stop']]);
});

test('disk use from an engine before API 1.52 sums its lists', async () => {
  const c = start({respond: engine(sample, {over: {df: {json: R('df-legacy')}}})});
  await c.settle();
  const df = c.last().hosts[0].df;
  assert.equal(df.images, R('df-legacy').LayersSize);
  assert.equal(df.volumes, 2147483648, 'a volume of unknown size (-1) counts as nothing');
  assert.equal(df.reclaimable, null, 'only the summaries say what is reclaimable');
});

test('a proxy that refuses images or disk use turns those off quietly', async () => {
  const no = {status: 403, text: 'Forbidden'};
  const c = start({respond: engine(sample, {over: {images: no, df: no}})});
  await c.settle();
  const h = c.last().hosts[0];
  assert.equal(h.error, null);
  assert.deepEqual([h.df.off, h.images.off], [true, true]);
  assert.equal(h.containers.list.length, 9);
  const n = p => c.requests.filter(r => path(r) === p).length;
  await c.advance(10 * 60_000);
  assert.equal(n('system/df'), 1, 'not asked again for half an hour');
});

test('a refused container list, an address that isn’t Docker, a refused sign-in', async () => {
  const refused = start({respond: engine(sample, {over: {containers: {status: 403, text: 'Forbidden'}}})});
  await refused.settle();
  assert.equal(refused.last().hosts[0].error.kind, 'refused');
  assert.match(refused.last().hosts[0].error.message, /containers\/json/);

  const other = start({respond: engine(sample, {over: {version: {status: 404, text: 'Not found'}}})});
  await other.settle();
  assert.equal(other.last().hosts[0].error.kind, 'notdocker');
  assert.equal(other.requests.length, 1, 'nothing else is read');

  const html = start({respond: engine(sample, {over: {version: {text: '<html>'}}})});
  await html.settle();
  assert.equal(html.last().hosts[0].error.kind, 'notdocker');

  const auth = start({respond: () => ({status: 401}), connections: [{address: MAC, name: '', type: 'reverse-proxy'}]});
  await auth.settle();
  assert.equal(auth.last().hosts[0].error.kind, 'auth');
});

test('unreachable: backoff, then Retry reads at once', async () => {
  let down = true;
  const ok = engine(sample);
  const c = start({respond: (u, i) => (down ? fail('connection refused')() : ok(u, i))});
  await c.settle();
  assert.equal(c.last().hosts[0].error.kind, 'unreachable');
  assert.equal(c.requests.length, 1);
  await c.advance(5_000);
  assert.equal(c.requests.length, 1, 'waits 10 s after the first failure');
  await c.advance(6_000);
  assert.equal(c.requests.length, 2);
  await c.advance(20_000);
  assert.equal(c.requests.length, 2, 'then 30 s');
  down = false;
  assert.deepEqual(await c.command('refresh'), {ok: true});
  await c.settle();
  assert.equal(c.last().hosts[0].error, null);
  assert.equal(c.last().hosts[0].containers.list.length, 9);
});

test('two hosts: each read on its own, one failing leaves the other', async () => {
  const c = start({connections: both, respond: two({}, {version: fail('down'), info: fail('down'), containers: fail('down')})});
  await c.settle();
  const [a, b] = c.last().hosts;
  assert.equal(a.error, null);
  assert.equal(a.name, 'This Mac');
  assert.equal(b.error.kind, 'unreachable');
  assert.equal(b.address, 'tower.test:2375');
  const ok = start({connections: both, respond: two()});
  await ok.settle();
  assert.equal(ok.last().hosts[1].info.name, 'Tower');
  assert.equal(ok.last().hosts[1].containers.list.length, 13);
  assert.ok(ok.requests.filter(r => r.url.startsWith(UNRAID)).length > 0);
});

test('a restart shows the last containers until the first read', async () => {
  const storage = {};
  const c = start({storage});
  await c.settle();
  const later = start({storage, respond: fail('down'), start: START + 10 * 60_000});
  assert.equal(later.emitted[0].hosts[0].containers.list.length, 9, 'from storage, before any reply');
  await later.settle();
  const h = later.last().hosts[0];
  assert.equal(h.error.kind, 'unreachable');
  assert.equal(h.containers.list.length, 9, 'kept while the host is down');
  assert.equal(h.containers.at, START);
  assert.ok(JSON.stringify(storage).length < 262144);
});

test('Start, Stop and Restart: one POST to the container, then a fresh read', async () => {
  const c = start();
  await c.settle();
  const id = ID('shop-cache-1');
  c.requests.length = 0;
  assert.deepEqual(await c.command('stop', {connection: 0, id}), {ok: true});
  assert.equal(c.requests[0].method, 'POST');
  assert.equal(c.requests[0].url, MAC + 'containers/' + id + '/stop');
  assert.ok(c.requests.slice(1).some(r => path(r) === 'containers/json?all=1'), 'the list is read again');
  assert.ok(c.requests.slice(1).some(r => r.url === MAC + 'containers/' + id + '/json'), 'and that container inspected again');
  assert.equal(c.last().pending, null);
  for (const action of ['start', 'restart']) {
    c.requests.length = 0;
    assert.deepEqual(await c.command(action, {connection: 0, id}), {ok: true});
    assert.equal(c.requests[0].url, MAC + 'containers/' + id + '/' + action);
  }
  // 304: already in that state.
  const same = start({respond: engine(sample, {over: {action: {status: 304}}})});
  await same.settle();
  assert.deepEqual(await same.command('start', {id}), {ok: true});
});

test('the commands refuse what isn’t a known container, and won’t stop the proxy', async () => {
  const c = start();
  await c.settle();
  c.requests.length = 0;
  for (const id of ['', '../../info', 'zz'.repeat(32), 'abc', ID('shop-cache-1') + '/kill']) {
    const r = await c.command('stop', {connection: 0, id});
    assert.equal(r.ok, false, id);
  }
  assert.equal((await c.command('stop', {connection: 0, id: 'f'.repeat(64)})).error, 'Docker no longer lists this container.');
  assert.equal((await c.command('stop', {connection: 3, id: ID('shop-cache-1')})).ok, false, 'no such host');
  assert.match((await c.command('stop', {connection: 0, id: ID('socket-proxy')})).error, /proxy/);
  assert.equal(c.requests.filter(r => r.method === 'POST').length, 0);
  assert.deepEqual(await c.command('restart', {connection: 0, id: ID('socket-proxy')}), {ok: true}, 'restarting it is fine');
});

test('a proxy that refuses the change, and Docker’s own error, come back as the error', async () => {
  const id = ID('shop-cache-1');
  const no = start({respond: engine(sample, {over: {action: {status: 403, text: 'Forbidden'}}})});
  await no.settle();
  assert.match((await no.command('restart', {id})).error, /doesn’t allow restarting containers/);
  const err = start({respond: engine(sample, {over: {action: {status: 500, json: {message: 'cannot stop container: permission denied'}}}})});
  await err.settle();
  assert.equal((await err.command('stop', {id})).error, 'Docker couldn’t stop shop-cache-1: cannot stop container: permission denied');
  const gone = start({respond: engine(sample, {over: {action: {status: 404}}})});
  await gone.settle();
  assert.equal((await gone.command('start', {id})).error, 'Docker no longer has this container.');
});

test('one change at a time, shown as pending while Docker answers', async () => {
  let release;
  const ok = engine(sample);
  const c = start({respond: (u, i) => (i.method === 'POST' ? new Promise(r => { release = () => r({status: 204}); }) : ok(u, i))});
  await c.settle();
  const first = c.command('stop', {id: ID('shop-cache-1')});
  await c.settle();
  assert.deepEqual([c.last().pending.action, c.last().pending.id], ['stop', ID('shop-cache-1')]);
  assert.equal((await c.command('start', {id: ID('backup-job')})).error, 'Docker is still answering the last change.');
  release();
  assert.deepEqual(await first, {ok: true});
  assert.equal(c.last().pending, null);
});

test('a newer image pulled for a container’s tag is flagged', async () => {
  const images = R('images');
  const tagged = images.find(i => i.RepoTags.includes('redis:alpine'));
  const c = start({respond: engine(sample, {over: {images: {json: images.map(i => (i === tagged ? {...i, Id: 'sha256:' + '9'.repeat(64)} : i))}}})});
  await c.settle();
  assert.equal(byName(c.last(), 'shop-cache-1').newer, true);
  assert.equal(byName(c.last(), 'shop-web-1').newer, false);
  const same = start();
  await same.settle();
  assert.ok(same.last().hosts[0].containers.list.every(x => !x.newer), 'the recorded host has none');
});

// ---- The view model.
test('model: problems, groups and their order', async () => {
  const c = start({connections: both, respond: two()});
  await c.settle();
  await c.advance(16_000);
  const M = model();
  const m = M.model(c.last(), {now: START + 16_000, prefs: M.settings({})});
  assert.equal(m.state, 'ready');
  const [macHost, tower] = m.hosts;
  assert.equal(macHost.title, 'This Mac');
  assert.equal(tower.title, 'Tower', 'the engine’s host name when the connection has none');
  assert.deepEqual(macHost.groups.map(g => g.name), ['shop', 'Standalone containers']);
  const shop = macHost.groups[0];
  assert.deepEqual(shop.rows.slice(0, 2).map(r => [r.service, r.issue]), [['api', 'Unhealthy'], ['worker', 'Restarted']]);
  assert.equal(shop.summary, '5 of 6 running');
  assert.equal(shop.tone, 'bad');
  assert.deepEqual(tower.groups.map(g => g.name), ['nextcloud', 'immich', 'Standalone containers'], 'problems first, then projects, then standalone');
  assert.deepEqual([macHost.counts.running, macHost.counts.stopped, macHost.counts.problems], [7, 2, 2]);
  assert.equal(macHost.cpu.of, '400%');
  assert.match(macHost.cpu.text, /^\d+\.\d\d%$/);
  assert.deepEqual(M.attention(m).map(a => a.name), ['shop-api-1', 'shop-worker-1', 'nextcloud-db-1']);
  const proxy = macHost.groups[1].rows.find(r => r.name === 'socket-proxy');
  assert.deepEqual(proxy.actions, ['restart'], 'no Stop for the proxy itself');
  assert.deepEqual(shop.rows.find(r => r.service === 'migrate').actions, ['start']);
});

test('model: running only keeps problems; empty; setup; loading, stale and failed hosts', async () => {
  const M = model();
  const c = start();
  await c.settle();
  const only = M.model(c.last(), {now: START, prefs: M.settings({stopped: false})});
  const names = only.hosts[0].groups.flatMap(g => g.rows.map(r => r.name));
  assert.ok(!names.includes('shop-migrate-1') && !names.includes('backup-job'));
  assert.equal(M.model(null).state, 'loading');
  assert.equal(M.model({connected: false, hosts: []}).state, 'setup');
  const fresh = M.model({connected: true, hosts: [{i: 0, error: null, containers: {at: 0, list: []}}]}, {now: START});
  assert.equal(fresh.hosts[0].state, 'loading');
  const old = JSON.parse(JSON.stringify(c.last()));
  const stale = M.model(old, {now: START + 5 * 60_000});
  assert.equal(stale.hosts[0].state, 'stale');
  assert.equal(stale.hosts[0].age, '5 minutes');
  const down = start({respond: fail('down')});
  await down.settle();
  const failed = M.model(down.last(), {now: START});
  assert.equal(failed.hosts[0].state, 'failed');
  assert.match(failed.hosts[0].error, /didn’t answer/);
  const empty = start({respond: engine(sample, {over: {containers: {json: []}}})});
  await empty.settle();
  assert.equal(M.model(empty.last(), {now: START}).hosts[0].empty, 'No containers on this host yet.');
});

test('model: stack cards across hosts, and sparkline paths', async () => {
  const c = start({connections: both, respond: two()});
  await c.settle();
  await c.advance(5 * 60_000);
  const M = model();
  const m = M.model(c.last(), {now: c.clock.now, prefs: M.settings({look: 'stacks'})});
  const cards = M.stacks(m);
  assert.deepEqual(cards.slice(0, 2).map(k => [k.name, k.host]), [['shop', 'This Mac'], ['nextcloud', 'Tower']], 'stacks with problems first, the busier first');
  assert.equal(new Set(cards.map(k => k.key)).size, cards.length, 'each host’s standalone containers get their own card');
  assert.ok(cards.every(k => k.rows.length && typeof k.cpuValue === 'number'));
  const web = m.hosts[0].groups[0].rows.find(r => r.service === 'web');
  assert.ok(web.trend.length >= 10, 'rows carry their trend');
  assert.ok(web.memShare > 0 && web.memShare < 1);
  assert.ok(m.hosts[0].trend.length >= 10, 'the host carries its own');
  assert.deepEqual(M.spark([], 100, 20), {line: '', area: ''});
  assert.deepEqual(M.spark([5], 100, 20), {line: '', area: ''}, 'one point draws nothing');
  const p = M.spark([0, 10, 5], 100, 20, 1);
  assert.equal(p.line, 'M0.0 18.0L50.0 2.0L100.0 10.0');
  assert.equal(p.area, p.line + 'L100 20L0 20Z');
  assert.equal(M.spark([0.1, 0.2], 100, 20, 1).line, 'M0.0 16.4L100.0 14.8', 'an idle series stays near the bottom');
});

test('model: words and numbers as Docker Desktop shows them', () => {
  const M = model();
  assert.deepEqual([M.bytes(8531968), M.bytes(33599193088), M.bytes(512), M.bytes(null)], ['8.53 MB', '33.6 GB', '512 B', '–']);
  assert.deepEqual([M.percent(0.3694), M.percent(124.5), M.percent(null)], ['0.37%', '125%', '–']);
  assert.deepEqual([M.span(47e3), M.span(3 * 3600e3), M.span(12 * 86400e3)], ['47 seconds', '3 hours', '12 days']);
  const now = START;
  const base = {state: 'running', health: '', status: 'Up 3 hours', started: now - 3 * 3600e3, restarts: 0, exit: 0, oom: false, oneoff: false, ports: [], image: 'docker.io/library/redis:alpine'};
  assert.equal(M.stateText(base, now), 'Up 3 hours');
  assert.equal(M.row(base, now, null, 0).image, 'redis:alpine');
  assert.equal(M.stateText({...base, health: 'healthy'}, now), 'Up 3 hours (healthy)');
  assert.equal(M.row({...base, health: 'healthy'}, now, null, 0).status, 'Up 3 hours', 'the table shows health as a badge');
  assert.equal(M.stateText({...base, state: 'exited', exit: 137, finished: now - 2 * 86400e3}, now), 'Exited (137) 2 days ago');
  assert.equal(M.problem({...base, state: 'exited', exit: 1}, now), 'Exited (1)');
  for (const code of [137, 143, 130]) assert.equal(M.problem({...base, state: 'exited', exit: code}, now), '', 'stopped or killed by hand: ' + code);
  assert.equal(M.problem({...base, state: 'exited', exit: 1, oneoff: true}, now), '', 'a one-off run may fail');
  assert.equal(M.problem({...base, state: 'exited', exit: 0}, now), '');
  assert.equal(M.problem({...base, restarts: 3, started: now - 60e3}, now), 'Restarted');
  assert.equal(M.problem({...base, restarts: 3, started: now - 86400e3}, now), '', 'old restarts aren’t a problem');
  assert.equal(M.problem({...base, oom: true, state: 'exited', exit: 137}, now), 'Out of memory');
  assert.deepEqual(M.row({...base, state: 'paused'}, now, null, 0).actions, []);
  assert.equal(M.row(base, now, {connection: 0, id: 'x', action: 'stop'}, 0).busy, '', 'pending is for one container');
  assert.equal(M.row({...base, id: 'x'}, now, {connection: 0, id: 'x', action: 'stop'}, 0).busy, 'stop');
  assert.deepEqual(M.settings({look: 'nope', appearance: 'dark', stopped: false}), {look: 'command', appearance: 'dark', stopped: false, controls: true});
  assert.equal(M.settings({look: 'tiles'}).look, 'command', '1.0’s Tiles opens as Command center');
  assert.equal(M.settings({look: 'table'}).look, 'table');
  assert.equal(M.settings({look: 'stacks'}).look, 'stacks');
  assert.equal(M.mode(M.settings({}), {mode: 'light'}), 'light');
  assert.equal(M.mode(M.settings({appearance: 'dark'}), {mode: 'light'}), 'dark');
});
