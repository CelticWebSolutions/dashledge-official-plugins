import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {loadConnector, loadViewScript, manifest, pluginDir, sample} from './harness.mjs';

// tests/ollama/SOURCES.md says where each reply comes from.
const R = name => sample('ollama', name + '.json');
const A = 'http://192.168.1.212:11434/';
const B = 'http://192.168.1.100:11434/';
// 2026-12-01 18:00:00 UTC, which is 10:00 in the replies' −08:00.
const START = Date.UTC(2026, 11, 1, 18);
const one = [{address: A, name: '', type: ''}];
const two = [{address: A, name: 'gpu-212', type: ''}, {address: B, name: '', type: ''}];

// Replies per server; `over[address]` replaces a route's reply (a function is called).
const ollama = (over = {}) => (url, init) => {
  const base = [A, B].find(a => url.startsWith(a));
  const o = over[base] || {};
  const route = url.slice(base.length);
  if (o.all) return o.all(url, init);
  if (o[route] !== undefined) return typeof o[route] === 'function' ? o[route](url, init) : o[route];
  switch (route) {
    case 'api/version': return {json: R('version')};
    case 'api/ps': return {json: R('ps')};
    case 'api/tags': return {json: R('tags')};
    case 'api/generate': return {json: JSON.parse(init.body).keep_alive === 0 ? R('stop-reply') : R('keep-reply')};
    default: return {status: 404};
  }
};
const start = (options = {}) => loadConnector('ollama', {connections: one, start: START, ...options});
const fail = () => { throw new Error('offline'); };
const routes = c => c.requests.map(r => r.method + ' ' + r.url.replace(/^http:\/\/[^/]+\//, ''));

// The model's functions, with results copied into this realm so deepEqual compares values.
function model() {
  const {OllamaModel: m} = loadViewScript('ollama', 'view/model.js');
  const copy = v => (v === undefined ? v : JSON.parse(JSON.stringify(v, (k, x) => (x === Infinity ? 'Infinity' : x))));
  return Object.fromEntries(Object.entries(m).map(([k, f]) => [k, (...a) => copy(f(...a))]));
}

test('the manifest: several servers, an optional bearer token, setup steps and only what it uses', () => {
  const m = manifest('ollama');
  assert.equal(m.id, 'plugin.dashledge.ollama');
  assert.deepEqual([m.sources.min, m.sources.max], [1, 8]);
  assert.equal(m.sources.auth, 'bearer');
  assert.equal(m.sources.setup.credential.optional, true, 'plain Ollama has no credential');
  assert.deepEqual(m.sources.test, ['api/version']);
  assert.equal(m.sources.address, 'path', 'a reverse proxy may serve Ollama under a path');
  assert.ok(m.sources.setup.steps.some(s => s.includes('OLLAMA_HOST=0.0.0.0')));
  assert.ok(m.sources.setup.steps.every(s => s.length <= 240));
  assert.ok(m.sources.setup.intro.length <= 300);
  assert.equal(m.connector.hosts, undefined, 'no host besides the connections');
  assert.deepEqual(m.connector.commands, ['refresh', 'stop', 'keep']);
  assert.deepEqual(m.permissions, ['settings', 'ui']);
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.settings.map(s => s.id), ['look', 'first', 'sort', 'controls', 'appearance']);
  assert.deepEqual(m.settings[0].options.map(o => o.value), ['dashboard', 'library', 'terminal']);
  assert.equal(m.settings[0].default, 'dashboard');
  const appearance = m.settings.find(s => s.id === 'appearance');
  assert.deepEqual([appearance.options.map(o => o.value), appearance.default], [['auto', 'light', 'dark'], 'auto']);
});

test('the main reply: version, loaded models with their memory split and expiry, and installed models', async () => {
  const c = start({respond: ollama()});
  await c.settle();
  assert.deepEqual(routes(c), ['GET api/version', 'GET api/ps', 'GET api/tags']);
  const [s] = c.last().servers;
  assert.equal(c.last().connected, true);
  assert.deepEqual([s.ok, s.error, s.version, s.host, s.at], [true, null, '0.12.6', '192.168.1.212:11434', START]);
  const [gemma, qwen] = s.running;
  assert.deepEqual(gemma, {name: 'gemma3:27b', digest: '1eb26b6b360b', size: 21436907520, vram: 21436907520, context: 8192,
    expires: START + 4 * 60000 + 32418, family: 'gemma3', params: '27.4B', quant: 'Q4_K_M', active: 0});
  assert.equal(qwen.expires, -1, 'keep_alive -1 (an expiry in 2318) reads as kept loaded');
  assert.equal(qwen.vram, 13958857728);
  assert.equal(s.installed.length, 8);
  const cloud = s.installed.find(m => m.name === 'gpt-oss:120b-cloud');
  assert.equal(cloud.cloud, true);
  assert.equal(s.installed.filter(m => m.cloud).length, 1);
  assert.equal(s.installed[0].modified, Date.parse('2026-11-29T05:14:09.553Z'));
});

test('polling stays light: loaded models every 5 s, installed every minute, the version every 10 minutes', async () => {
  const c = start({respond: ollama()});
  await c.settle();
  c.requests.length = 0;
  await c.advance(60_000);
  const r = routes(c);
  assert.equal(r.filter(x => x === 'GET api/ps').length, 12);
  assert.equal(r.filter(x => x === 'GET api/tags').length, 1);
  assert.equal(r.filter(x => x === 'GET api/version').length, 0);
  assert.ok(r.every(x => x.startsWith('GET ')), 'reads only');
  c.requests.length = 0;
  await c.advance(600_000);
  assert.equal(routes(c).filter(x => x === 'GET api/version').length, 1);
});

test('several servers are read on their own connections, and one that is down doesn’t hide the other', async () => {
  const c = start({connections: two, respond: ollama({[B]: {all: fail}})});
  await c.settle();
  assert.deepEqual(c.requests.map(r => r.url.slice(0, 26)).filter((u, i, a) => a.indexOf(u) === i), [A.slice(0, 26), B.slice(0, 26)]);
  const [a, b] = c.last().servers;
  assert.deepEqual([a.ok, a.name, a.running.length], [true, 'gpu-212', 2]);
  assert.deepEqual([b.ok, b.kind, b.error, b.running], [false, 'unreachable', 'Can’t reach Ollama at 192.168.1.100:11434.', null]);
  // A server that is down is tried less often, up to once a minute.
  c.requests.length = 0;
  await c.advance(120_000);
  const tries = c.requests.filter(r => r.url.startsWith(B)).length;
  assert.ok(tries >= 2 && tries <= 8, 'backs off: ' + tries);
});

test('a refused token, a wrong address and a reply that isn’t Ollama are told apart', async () => {
  for (const [reply, kind, text] of [
    [{status: 401}, 'refused', 'The server refused the bearer token (HTTP 401).'],
    [{status: 403}, 'refused', 'The server refused the bearer token (HTTP 403).'],
    [{status: 404}, 'notollama', 'There’s no Ollama at this address (HTTP 404). Check the port and any path.'],
    [{text: '<html>Sign in</html>'}, 'notollama', 'This address doesn’t answer like Ollama.'],
    [{status: 502}, 'http', 'Ollama answered HTTP 502.'],
  ]) {
    const c = start({respond: () => reply});
    await c.settle();
    const [s] = c.last().servers;
    assert.deepEqual([s.ok, s.kind, s.error], [false, kind, text]);
  }
});

test('nothing loaded and nothing installed are empty lists, not failures', async () => {
  const c = start({respond: ollama({[A]: {'api/ps': {json: R('ps-empty')}, 'api/tags': {json: R('tags-empty')}}})});
  await c.settle();
  const [s] = c.last().servers;
  assert.deepEqual([s.ok, s.running, s.installed], [true, [], []]);
});

test('a model wholly in system memory, and one whose keep-alive ran out', async () => {
  const c = start({respond: ollama({[A]: {'api/ps': {json: R('ps-cpu')}}})});
  await c.settle();
  const [m] = c.last().servers[0].running;
  assert.equal(m.vram, 0);
  assert.ok(m.expires < START);
  const M = model();
  assert.equal(M.processor(m.size, m.vram).cli, '100% CPU');
  assert.equal(M.until(m.expires, START).cli, 'Stopping...');
});

test('Stop and Keep post only a model and a keep_alive, and only for a model that server has loaded', async () => {
  const c = start({connections: two, respond: ollama()});
  await c.settle();
  c.requests.length = 0;
  assert.deepEqual(await c.command('stop', {server: 0, model: 'gemma3:27b'}), {ok: true});
  assert.deepEqual(await c.command('keep', {server: 1, model: 'gemma3:27b'}), {ok: true});
  const posts = c.requests.filter(r => r.method === 'POST');
  assert.deepEqual(posts.map(r => [r.url, JSON.parse(r.body)]), [
    [A + 'api/generate', {model: 'gemma3:27b', keep_alive: 0}],
    [B + 'api/generate', {model: 'gemma3:27b', keep_alive: -1}],
  ]);
  // Each answer re-reads that server's loaded models at once.
  assert.ok(c.requests.findIndex(r => r.url === A + 'api/ps') > c.requests.indexOf(posts[0]));

  c.requests.length = 0;
  for (const args of [{server: 0, model: 'llama3:70b'}, {server: 0, model: ''}, {server: 7, model: 'gemma3:27b'},
    {server: '0', model: 'gemma3:27b'}, {server: 0, model: {toString: () => 'gemma3:27b'}}, null]) {
    const answer = await c.command('stop', args);
    assert.equal(answer.ok, false, JSON.stringify(args));
  }
  assert.deepEqual(c.requests.filter(r => r.method === 'POST'), [], 'nothing reaches Ollama for a model it hasn’t loaded');
});

test('Keep asks Ollama again first, and never posts for a model it no longer holds or that has run out', async () => {
  let ps = R('ps');
  const c = start({respond: ollama({[A]: {'api/ps': () => ({json: ps})}})});
  await c.settle();
  // Unloaded since the last poll: the fresh read lacks it, so nothing is posted.
  ps = R('ps-empty');
  c.requests.length = 0;
  assert.deepEqual(await c.command('keep', {server: 0, model: 'gemma3:27b'}), {ok: false, error: 'gemma3:27b isn’t loaded any more.'});
  assert.deepEqual(routes(c).filter(r => r.startsWith('POST')), []);
  assert.equal(c.last().servers[0].pending, null);
  assert.deepEqual(c.last().servers[0].running, []);
  // Past its expiry, Ollama is unloading it: Keep would load it again, so it is refused too.
  ps = R('ps-cpu');
  await c.command('refresh', {});
  c.requests.length = 0;
  assert.equal((await c.command('keep', {server: 0, model: 'llama3.2:3b'})).ok, false);
  assert.deepEqual(routes(c).filter(r => r.startsWith('POST')), []);
  // Still loaded and counting down: Keep posts.
  ps = R('ps');
  await c.command('refresh', {});
  c.requests.length = 0;
  assert.deepEqual(await c.command('keep', {server: 0, model: 'gemma3:27b'}), {ok: true});
  assert.deepEqual(routes(c).slice(0, 2), ['GET api/ps', 'POST api/generate']);
});

test('replies recorded from a real Ollama 0.35.1 read cleanly', async () => {
  const rec = name => sample('ollama', 'recorded/' + name + '.json');
  const c = start({respond: (url, init) => {
    const route = url.slice(A.length);
    if (route === 'api/version') return {json: rec('version')};
    if (route === 'api/ps') return {json: rec('ps-empty')};
    if (route === 'api/tags') return {json: rec('tags-empty')};
    if (route === 'api/generate') return {status: 404, json: rec('generate-not-found')};
    return {status: 404, text: '404 page not found'};
  }});
  await c.settle();
  const [s] = c.last().servers;
  assert.deepEqual([s.ok, s.version, s.running, s.installed], [true, '0.35.1', [], []]);
  assert.deepEqual(Object.keys(rec('generate-not-found')), Object.keys(R('not-found')));
});

test('replies recorded from a real Ollama with a model loaded: on the GPU, kept, on the CPU, then stopped', async () => {
  const rec = name => sample('ollama', 'recorded/' + name + '.json');
  const at = Date.UTC(2026, 11, 2, 5, 19, 6, 500); // just after the recorded load
  let ps = rec('ps-loaded');
  const posts = [];
  const c = start({start: at, respond: (url, init) => {
    const route = url.slice(A.length);
    if (route === 'api/version') return {json: rec('version')};
    if (route === 'api/ps') return {json: ps};
    if (route === 'api/tags') return {json: rec('tags')};
    if (route === 'api/generate') {
      const body = JSON.parse(init.body);
      posts.push(body);
      if (body.keep_alive === 0) { ps = rec('ps-after-stop'); return {json: rec('stop-reply')}; }
      ps = rec('ps-kept');
      return {json: rec('keep-reply')};
    }
    return {status: 404, text: '404 page not found'};
  }});
  await c.settle();
  const M = model();
  let [s] = c.last().servers;
  const [m] = s.running;
  assert.deepEqual([m.name, m.digest, m.params, m.quant, m.family, m.context], ['smollm2:135m', '9077fe9d2ae1', '134.52M', 'F16', 'llama', 8192]);
  assert.equal(M.processor(m.size, m.vram).cli, '100% GPU');
  assert.equal(m.expires, Date.UTC(2026, 11, 2, 5, 24, 6, 462), 'a -05:00 time with microseconds');
  assert.equal(M.until(m.expires, at).cli, '4 minutes from now');
  const [installed] = s.installed;
  assert.deepEqual([installed.name, installed.size, installed.cloud, installed.caps], ['smollm2:135m', 270898672, false, []],
    'completion alone isn’t worth a pill');
  assert.equal(M.bytes(installed.size), '270 MB');

  assert.deepEqual(await c.command('keep', {server: 0, model: 'smollm2:135m'}), {ok: true});
  [s] = c.last().servers;
  assert.equal(s.running[0].expires, -1, 'Ollama’s keep_alive -1 is an expiry in 2319');
  assert.equal(M.until(s.running[0].expires, at).cli, 'Forever');

  assert.deepEqual(await c.command('stop', {server: 0, model: 'smollm2:135m'}), {ok: true});
  assert.deepEqual(c.last().servers[0].running, []);
  assert.deepEqual(posts, [{model: 'smollm2:135m', keep_alive: -1}, {model: 'smollm2:135m', keep_alive: 0}]);

  ps = rec('ps-cpu');
  await c.command('refresh', {});
  const cpu = c.last().servers[0].running[0];
  assert.deepEqual([cpu.vram, M.processor(cpu.size, cpu.vram).label], [0, '100% CPU']);
});

test('capabilities become pills, without plain completion', async () => {
  const c = start({respond: ollama()});
  await c.settle();
  const caps = Object.fromEntries(c.last().servers[0].installed.map(m => [m.name, m.caps]));
  assert.deepEqual(caps['gpt-oss:120b-cloud'], ['tools', 'thinking']);
  assert.deepEqual(caps['nomic-embed-text:latest'], ['embedding']);
  assert.deepEqual(caps['hf.co/bartowski/Qwen2.5-Coder-14B-Instruct-GGUF:Q5_K_M'], [], 'an older Ollama sends none');
});

// An hour of Ollama, driven by when each model last served a request: Ollama sets a model's
// expiry to five minutes after its last request.
function hour({plan, end = START}) {
  const ps = R('ps');
  const model = name => JSON.parse(JSON.stringify(ps.models.find(m => m.name === name) || {...ps.models[0], name, model: name}));
  let c;
  const loaded = now => plan.flatMap(p => {
    if (p.kept) return (end - now) / 60000 <= p.from ? [{...model(p.name), expires_at: '2318-03-11T05:47:16.854775807-08:00'}] : [];
    const ago = (end - now) / 60000;
    const last = p.requests.filter(r => r >= ago).pop();
    if (last === undefined) return [];
    const expires = end - last * 60000 + 5 * 60000;
    return expires > now ? [{...model(p.name), expires_at: new Date(expires).toISOString()}] : [];
  });
  c = start({start: end - 60 * 60000, respond: url => {
    const route = url.slice(A.length);
    return route === 'api/ps' ? {json: {models: loaded(c.clock.now)}} : route === 'api/tags' ? {json: R('tags')} : {json: R('version')};
  }});
  return c;
}

test('an hour: a memory sample a minute, loads and unloads, and requests seen from the keep-alive timer', async () => {
  const c = hour({plan: [
    {name: 'qwen3-coder:30b', kept: true, from: 60},
    {name: 'gemma3:27b', requests: [50, 48, 45, 20, 10, 2, 0.5]},
  ]});
  await c.settle();
  await c.advance(60 * 60000);
  const [s] = c.last().servers;
  assert.ok(s.history.length >= 60 && s.history.length <= 61, 'one sample a minute: ' + s.history.length);
  assert.ok(s.history.every((h, i, a) => !i || h.t - a[i - 1].t === 60000));
  const at = mins => s.history.find(h => h.t === START - mins * 60000).m.map(([name]) => name);
  assert.deepEqual(at(55), ['qwen3-coder:30b']);
  assert.deepEqual(at(46), ['qwen3-coder:30b', 'gemma3:27b']);
  assert.deepEqual(at(35), ['qwen3-coder:30b'], 'gemma3 unloaded five minutes after its request at 45');
  // Requests more than five minutes apart let it unload in between. The kept model was already
  // loaded at the first read, so it never counts as just loaded.
  assert.deepEqual(s.events.map(e => [e.kind, e.name, Math.round((START - e.t) / 60000)]), [
    ['load', 'gemma3:27b', 50], ['unload', 'gemma3:27b', 40], ['load', 'gemma3:27b', 20], ['unload', 'gemma3:27b', 15],
    ['load', 'gemma3:27b', 10], ['unload', 'gemma3:27b', 5], ['load', 'gemma3:27b', 2]]);
  const gemma = s.running.find(m => m.name === 'gemma3:27b'), qwen = s.running.find(m => m.name === 'qwen3-coder:30b');
  assert.ok(START - gemma.active <= 35000, 'the request half a minute ago was seen within a poll');
  assert.equal(qwen.active, 0, 'a kept model’s timer never moves, so its requests can’t be seen');
  assert.equal(s.lastActive, gemma.active);
  const M = model();
  assert.equal(M.isActive(gemma, START), true);
  assert.equal(M.isActive(gemma, START + 120000), false);
});

test('a restart keeps the hour, and its first read sets a baseline rather than reporting loads', async () => {
  const storage = {};
  const c = hour({plan: [{name: 'gemma3:27b', requests: [30, 27, 24, 21]}]});
  await c.settle();
  await c.advance(60 * 60000);
  const kept = JSON.parse(c.storage.servers)[A];
  assert.deepEqual(kept.events.map(e => e.kind), ['load', 'unload']);
  assert.ok(kept.history.length > 30);
  Object.assign(storage, c.storage);
  const again = start({storage, start: START + 60000, respond: ollama({[A]: {'api/ps': {json: {models: []}}}})});
  await again.settle();
  const [s] = again.last().servers;
  assert.ok(s.history.length > 30, 'the stored hour is back');
  assert.deepEqual(s.events.map(e => e.kind), ['load', 'unload'], 'nothing invented across the restart');
});

test('the dashboard model: colours by first appearance, the hour as stacked bands, short times and the ring', () => {
  const M = model();
  const t0 = START - 10 * 60000;
  const history = [
    {t: t0, m: [['a', 10, 10]]},
    {t: t0 + 60000, m: [['a', 10, 10], ['b', 5, 0]]},
    {t: t0 + 120000, m: [['b', 5, 0]]},
  ];
  // colors is a Map, so read it from the script itself.
  const {OllamaModel: raw} = loadViewScript('ollama', 'view/model.js');
  const colors = JSON.parse(JSON.stringify([...raw.colors({history, running: [{name: 'c'}, {name: 'a'}]})]));
  assert.deepEqual(colors, [['a', 'var(--ol-s0)'], ['b', 'var(--ol-s1)'], ['c', 'var(--ol-s2)']]);
  const c = M.chart(history, [{t: t0 + 60000, kind: 'load', name: 'b'}, {t: START - 2 * 3600000, kind: 'load', name: 'old'}], START);
  assert.deepEqual([c.any, c.samples, c.max, c.slots], [true, 3, 15, 60]);
  const a = c.bands.find(b => b.name === 'a'), b = c.bands.find(b => b.name === 'b');
  // The last of the 60 slots is this minute, so ten minutes ago is slot 49.
  assert.deepEqual(a.runs, [[[49, 0, 10], [50, 0, 10]]]);
  assert.deepEqual(b.runs, [[[50, 10, 15], [51, 0, 5]]], 'b sits on a while both are loaded, then alone');
  assert.equal(c.marks.length, 1, 'events older than the hour are left out');
  assert.ok(Math.abs(c.marks[0].x - 50 / 60) < 1e-9);
  assert.deepEqual([0, 59000, 61000, 7200000, 200000000].map(M.short), ['0 s', '59 s', '1 min', '2 h', '2 d']);
  assert.deepEqual([M.ringText(-1, START), M.ringText(START + 257000, START), M.ringText(START - 1, START), M.ringText(0, START)], ['Kept', '4:17', 'Unloading', '']);
});

test('a Stop that fails says why, and the pending mark clears', async () => {
  const c = start({respond: ollama({[A]: {'api/generate': {status: 404, json: R('not-found')}}})});
  await c.settle();
  const answer = await c.command('stop', {server: 0, model: 'gemma3:27b'});
  assert.deepEqual(answer, {ok: false, error: 'gemma3:27b isn’t on this server any more.'});
  assert.equal(c.last().servers[0].pending, null);
  const down = start({respond: ollama({[A]: {'api/generate': fail}})});
  await down.settle();
  assert.equal((await down.command('keep', {server: 0, model: 'gemma3:27b'})).error, 'Can’t reach Ollama at 192.168.1.212:11434.');
});

test('the view hears a Stop is under way while Ollama unloads', async () => {
  let release;
  const c = start({respond: ollama({[A]: {'api/generate': () => new Promise(r => { release = () => r({json: R('stop-reply')}); })}})});
  await c.settle();
  const done = c.command('stop', {server: 0, model: 'gemma3:27b'});
  await c.settle();
  assert.deepEqual(c.last().servers[0].pending, {model: 'gemma3:27b', action: 'stop'});
  assert.equal((await c.command('keep', {server: 0, model: 'qwen3-coder:30b'})).ok, false, 'one change at a time per server');
  release();
  assert.deepEqual(await done, {ok: true});
});

test('refresh reads every server again, installed models included', async () => {
  const c = start({connections: two, respond: ollama()});
  await c.settle();
  c.requests.length = 0;
  assert.deepEqual(await c.command('refresh', {}), {ok: true});
  assert.equal(c.requests.filter(r => r.url.endsWith('api/tags')).length, 2);
});

test('a failure and its retry: the server comes back on the next try', async () => {
  let down = true;
  const c = start({respond: (url, init) => (down ? fail() : ollama()(url, init))});
  await c.settle();
  assert.equal(c.last().servers[0].ok, false);
  down = false;
  await c.command('refresh', {});
  const [s] = c.last().servers;
  assert.deepEqual([s.ok, s.error, s.running.length, s.installed.length], [true, null, 2, 8]);
});

test('a restart shows the last good reading, marked stale, until the server answers', async () => {
  const storage = {};
  const first = start({respond: ollama(), storage});
  await first.settle();
  assert.ok(storage.servers, 'the reading is stored');
  const later = START + 10 * 60000;
  const c = start({respond: fail, storage, start: later});
  await c.settle();
  const [s] = c.last().servers;
  assert.deepEqual([s.ok, s.restored, s.at, s.running.length, s.installed.length], [false, true, START, 2, 8]);
  const st = model().serverState(s, later);
  assert.equal(st.kind, 'stale');
  assert.equal(st.label, 'Not answering · seen 10 minutes ago');
  // Back up: fresh data, and installed models are read again.
  const back = start({respond: ollama(), storage, start: later});
  await back.settle();
  assert.deepEqual([back.last().servers[0].restored, back.last().servers[0].ok], [false, true]);
  assert.ok(routes(back).includes('GET api/tags'));
});

test('stored readings stay inside the connector’s storage with eight full servers', async () => {
  const many = Array.from({length: 8}, (_, i) => ({address: 'http://10.0.0.' + (i + 1) + ':11434/', name: '', type: ''}));
  const big = {models: Array.from({length: 200}, (_, i) => ({...R('tags').models[7], name: 'hf.co/someone/Some-Very-Long-Model-Name-GGUF:Q' + i}))};
  const storage = {};
  const c = loadConnector('ollama', {connections: many, start: START, storage, respond: url => {
    const r = url.replace(/^http:\/\/[^/]+\//, '');
    return r === 'api/tags' ? {json: big} : r === 'api/ps' ? {json: R('ps')} : {json: R('version')};
  }});
  await c.settle();
  await c.advance(61_000);
  assert.ok(storage.servers);
  assert.ok(Buffer.byteLength(JSON.stringify(storage)) <= manifest('ollama').connector.storage);
  assert.equal(c.logs.filter(l => l.level === 'warn').length, 0);
});

test('with no connection the view hears there is nothing to show', async () => {
  const c = start({connections: []});
  await c.settle();
  assert.deepEqual(c.last(), {connected: false, servers: []});
  assert.equal(model().screen(c.last()), 'unconnected');
  assert.equal(model().screen(null), 'loading');
  assert.equal(model().screen(null, 'boom'), 'stopped');
  assert.equal(model().status(null).label, 'Connecting');
});

test('the CLI’s own words: sizes, processor, until and modified', () => {
  const M = model();
  assert.deepEqual([21436907520, 26842034176, 3555652608, 7816589186, 274302450, 2019393189, 999, 0].map(M.bytes),
    ['21 GB', '26 GB', '3.6 GB', '7.8 GB', '274 MB', '2.0 GB', '999 B', '0 B']);
  assert.equal(M.processor(100, 100).cli, '100% GPU');
  assert.equal(M.processor(26842034176, 13958857728).cli, '48%/52% CPU/GPU');
  assert.equal(M.processor(26842034176, 13958857728).label, '52% GPU · 48% CPU');
  assert.equal(M.processor(100, 0).cli, '100% CPU');
  assert.equal(M.processor(100, 200).cli, 'Unknown');
  const t = START;
  assert.deepEqual(M.until(t + 272418, t), {kind: 'counting', cli: '4 minutes from now', label: 'Unloads in 4:33', left: 272418});
  assert.equal(M.until(t + 61000, t).cli, 'About a minute from now');
  assert.equal(M.until(t + 30000, t).cli, '30 seconds from now');
  assert.equal(M.until(t + 2 * 3600000, t).label, 'Unloads in 2:00:00');
  assert.equal(M.until(-1, t).cli, 'Forever');
  assert.equal(M.until(-1, t).label, 'Kept loaded');
  assert.equal(M.until(0, t).kind, 'unknown');
  assert.equal(M.ago(t - 2 * 86400000, t), '2 days ago');
  assert.equal(M.ago(t - 30 * 86400000, t), '4 weeks ago');
  assert.equal(M.ago(t - 100 * 86400000, t), '3 months ago');
  assert.deepEqual([8192, 32768, 131072, 4096, 2000, 0].map(M.context), ['8K', '32K', '128K', '4K', '2K', '']);
  assert.deepEqual(M.nameParts('hf.co/bartowski/Qwen2.5-Coder-14B-Instruct-GGUF:Q5_K_M'),
    {base: 'hf.co/bartowski/Qwen2.5-Coder-14B-Instruct-GGUF', tag: 'Q5_K_M', short: 'Qwen2.5-Coder-14B-Instruct-GGUF'});
  assert.equal(M.nameParts('nomic-embed-text:latest').tag, '', 'ollama.com leaves :latest off');
});

test('the view model: settings, appearance, sort and the header’s status', () => {
  const M = model();
  assert.deepEqual(M.settings({}), {look: 'dashboard', first: 'running', sort: 'recent', controls: true, appearance: 'auto'});
  assert.deepEqual(M.settings({look: 'terminal', first: 'installed', sort: 'size', controls: false, appearance: 'light'}),
    {look: 'terminal', first: 'installed', sort: 'size', controls: false, appearance: 'light'});
  assert.equal(M.settings({look: 'neon'}).look, 'dashboard');
  assert.equal(M.mode(M.settings({}), {mode: 'light'}), 'light');
  assert.equal(M.mode(M.settings({appearance: 'dark'}), {mode: 'light'}), 'dark');
  const s = {running: [{name: 'gemma3:27b'}], installed: [
    {name: 'b', size: 5, modified: 1}, {name: 'a', size: 9, modified: 3}, {name: 'gemma3:27b', size: 1, modified: 2}, {name: 'c', size: 900, cloud: true, modified: 0}]};
  assert.deepEqual(M.installed(s, 'recent').map(m => m.name), ['a', 'gemma3:27b', 'b', 'c']);
  assert.deepEqual(M.installed(s, 'size').map(m => m.name), ['a', 'b', 'gemma3:27b', 'c'], 'a cloud model takes no disk');
  assert.deepEqual(M.installed(s, 'name').map(m => m.name), ['a', 'b', 'c', 'gemma3:27b']);
  assert.equal(M.installed(s, 'name').find(m => m.name === 'gemma3:27b').loaded, true);
  const ok = {ok: true, at: START, running: []}, down = {ok: false, kind: 'unreachable', error: 'x', at: 0};
  assert.equal(M.status({servers: [ok]}, START).kind, 'live');
  assert.deepEqual(M.status({servers: [ok, down]}, START), {kind: 'stale', label: '1 of 2 not answering', fix: false});
  assert.equal(M.status({servers: [{ok: false, kind: 'refused', error: 'x', at: 0}]}, START).fix, true);
  assert.equal(M.screen({connected: true, servers: [down]}), 'unavailable');
  assert.equal(M.screen({connected: true, servers: [ok, down]}), 'ready');
  assert.equal(M.serverSummary({running: [{size: 2e9}, {size: 3e9}]}), '2 loaded · 5 GB');
  assert.equal(M.serverSummary({running: []}), 'Nothing loaded');
});

test('the view has no gradients and no network, and builds text as text', () => {
  const dir = join(pluginDir('ollama'), 'view');
  const css = readFileSync(join(dir, 'style.css'), 'utf8');
  const js = ['view.js', 'model.js', 'dashboard.js'].map(f => readFileSync(join(dir, f), 'utf8')).join('\n');
  assert.doesNotMatch(css, /gradient\(/);
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|fetch\(|XMLHttpRequest|WebSocket|shadowBlur/);
});
