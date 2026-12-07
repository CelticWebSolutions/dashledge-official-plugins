import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {loadConnector, loadViewScript, manifest, sample, root} from './harness.mjs';

// Recorded with scripts/record-omlx.sh from oMLX 0.8.5 on a Mac: idle-*.json with one model
// loaded, busy-*.json mid-generation (80.8 tok/s), and helper-*.json from Dashledge Host
// Helper on the same Mac, built from its main branch, which adds v1/gpu to the released 0.1.0.
// Request IDs, home folders and host names are placeholders.
const R = file => sample('omlx', 'recorded/' + file);
const OMLX = 'http://localhost:8000/';
const STUDIO = 'http://192.168.1.20:8000/';
const HELPER = 'https://192.168.1.20:7820/';
const START = Date.UTC(2026, 11, 7, 19);
const LOADED = 'Qwen3.8-Flash-Next-Abliterated-UD-IQ3_XXS';
const helperFile = name => (existsSync(join(root, 'tests/omlx/recorded/helper-' + name + '.json')) ? R('helper-' + name + '.json') : null);

// An oMLX server at `base` answering from recorded replies. `set` is 'idle' or 'busy';
// `overrides` maps a route to a reply, or a function of (url, init) returning one.
function omlx(base, set = 'idle', overrides = {}) {
  const routes = {'api/status': 'status', 'v1/models/status': 'models', 'admin/api/activity': 'activity', 'admin/api/usage?range=7d': 'usage'};
  return (url, init) => {
    if (!url.startsWith(base)) return null;
    const route = url.slice(base.length);
    if (route in overrides) { const o = overrides[route]; return typeof o === 'function' ? o(url, init) : o; }
    if (routes[route]) return {json: R(set + '-' + routes[route] + '.json')};
    return {status: 404};
  };
}
function helper(base, overrides = {}) {
  return url => {
    if (!url.startsWith(base)) return null;
    const route = url.slice(base.length);
    if (route in overrides) return overrides[route];
    const name = {'v1/health': 'health', 'v1/system': 'system', 'v1/gpu': 'gpu'}[route];
    return name ? {json: helperFile(name)} : {status: 404};
  };
}
const any = (...servers) => (url, init) => {
  for (const s of servers) { const r = s(url, init); if (r) return r; }
  throw new Error('No server at ' + url);
};
const start = options => loadConnector('omlx', {start: START, ...options});
// The connector sends at most one snapshot a second: let the first reads land.
const ready = async c => { await c.settle(); await c.advance(1000); };
const first = c => c.last().servers[0];

function model() {
  const {omlxModel: m} = loadViewScript('omlx', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) => [k, (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null')]));
}
const M = model();

test('the manifest: two connection types, the helper pairs with a code, and Load and Unload need a tap', () => {
  const m = manifest('omlx');
  assert.equal(m.id, 'plugin.dashledge.omlx');
  assert.equal(m.minAppVersion, '0.44.0');
  assert.equal(m.sources.max, 20);
  assert.deepEqual(m.sources.types.map(t => t.id), ['omlx', 'helper'], 'oMLX first: a connection saved without a type is an oMLX server');
  const [server, help] = m.sources.types;
  assert.deepEqual(server.test, ['api/status']);
  assert.equal(server.setup.credential.optional, true);
  assert.deepEqual(help.test, ['v1/system']);
  assert.equal(help.setup.pairingCode, 'dashledge-helper');
  assert.equal(server.setup.pairingCode, undefined);
  assert.deepEqual(m.connector.commands, ['refresh', 'load', 'unload']);
  assert.deepEqual(m.connector.touchCommands, ['load', 'unload']);
  assert.equal(m.connector.hosts, undefined, 'no host besides the connections');
  assert.ok(!m.collector, 'no collector');
});

test('an idle server: its loaded model, memory, session totals and a week of usage', async () => {
  const c = start({connections: [{address: OMLX, name: '', type: 'omlx'}], respond: any(omlx(OMLX))});
  assert.equal(c.last().servers[0].pending, true, 'connecting until the first read lands');
  assert.equal(c.last().servers[0].week, undefined);
  await ready(c);
  let s = first(c);
  assert.equal(s.address, OMLX);
  assert.equal(s.host, 'localhost');
  assert.equal(s.version, '0.8.5');
  assert.equal(s.models.length, 10);
  assert.equal(s.models[0].id, LOADED, 'loaded models first');
  assert.equal(s.models[0].loaded, true);
  assert.equal(s.models[0].actualBytes, 60922835736);
  assert.equal(s.models.filter(m => m.loaded).length, 1);
  assert.equal(s.liveDecode, 0, 'idle, not unknown');
  assert.equal(s.hitRate, 80.3);
  assert.equal(s.avgDecode, 102.3);
  assert.equal(s.pressure, 'ok');
  assert.equal(s.canControl, true);
  assert.equal(s.headroomBytes, 84282903371 - 62877183926);
  assert.equal(s.models.find(m => m.id === 'Inkling-2-Mini-oQ4e-mtp').loadFit, true);
  assert.equal(s.models.find(m => m.id === 'Qwen3.8-Flash-Next-UD-Q4_K_XL').loadFit, false);
  assert.equal(s.machine, null, 'no helper, no machine');
  assert.equal(M.activityState(s), 'idle');
  assert.ok(c.requests.every(r => r.method === 'GET'));

  await c.advance(1000);
  s = first(c);
  assert.equal(s.week.days.length, 7);
  assert.equal(s.week.offsetMinutes, -300);
  assert.deepEqual(s.week.speeds.map(x => x.rate), [...s.week.speeds.map(x => x.rate)].sort((a, b) => b - a));
  const grid = M.heatGrid(s.week, c.clock.now);
  assert.equal(grid.days.length, 7);
  assert.ok(grid.max > 0);
  const memory = M.memorySegments(s);
  assert.equal(memory.segments.length, 1);
  assert.equal(memory.segments[0].glyph, 'vision');
});

test('mid-generation: the live rate, the request and its tokens', async () => {
  const c = start({connections: [{address: OMLX, name: 'Studio', type: 'omlx'}], respond: any(omlx(OMLX, 'busy'))});
  await ready(c);
  const s = first(c);
  const busy = s.models.find(m => m.generating);
  assert.ok(busy, 'a model is generating');
  assert.ok(s.liveDecode > 50 && s.liveDecode < 200, 'decode ' + s.liveDecode);
  assert.equal(s.active, 1);
  assert.equal(M.activityState(s), 'generating');
  const rows = M.generations(s);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].tokens > 0);
  assert.equal(s.name, 'Studio');
});

test('a connection saved by the bundled widget, with no type, is an oMLX server', async () => {
  const c = start({connections: [{address: OMLX, name: '', type: ''}], respond: any(omlx(OMLX))});
  await ready(c);
  assert.equal(c.last().servers.length, 1);
  assert.equal(first(c).version, '0.8.5');
});

test('a refused key says so, backs off, and Retry reads again at once', async () => {
  let refuse = true;
  const gate = (url, init) => (refuse ? {status: 401, json: {detail: 'API key required'}} : omlx(OMLX)(url, init));
  const c = start({connections: [{address: OMLX, name: '', type: 'omlx'}], respond: any(gate)});
  await ready(c);
  assert.equal(first(c).error, 'Check the oMLX API key.');
  assert.equal(first(c).errorKind, 'auth');
  const before = c.requests.length;
  await c.advance(3000);
  assert.ok(c.requests.length - before <= 3, 'backs off instead of polling every second');
  refuse = false;
  assert.deepEqual(await c.command('refresh'), {ok: true});
  await c.advance(1000);
  assert.equal(first(c).error, undefined);
  assert.equal(first(c).version, '0.8.5');
});

test('a server that stops answering keeps its last reading, marked as an error', async () => {
  let down = false;
  const gate = (url, init) => { if (down) throw new Error('connect ECONNREFUSED'); return omlx(OMLX)(url, init); };
  const c = start({connections: [{address: OMLX, name: '', type: 'omlx'}], respond: any(gate)});
  await ready(c);
  down = true;
  await c.advance(2500);
  const s = first(c);
  assert.equal(s.error, 'Connection failed or timed out.');
  assert.equal(s.errorKind, 'unreachable');
  assert.equal(s.last.version, '0.8.5', 'the view shows it as stale');
  // The connector keeps a heartbeat while it backs off, so the view can tell quiet from stopped.
  const count = c.emitted.length;
  await c.advance(12_000);
  assert.ok(c.emitted.length > count);
});

test('without the main key, live activity is missing and the view says why', async () => {
  const c = start({connections: [{address: OMLX, name: '', type: 'omlx'}], respond: any(omlx(OMLX, 'idle', {'admin/api/activity': {status: 401}}))});
  await ready(c);
  const s = first(c);
  assert.equal(s.notice, 'Live activity requires the main oMLX API key.');
  assert.equal(s.liveDecode, null);
  assert.equal(s.canControl, false);
  assert.equal(M.activityState(s), 'unavailable');
});

test('usage history turned off in oMLX', async () => {
  const c = start({connections: [{address: OMLX, name: '', type: 'omlx'}], respond: any(omlx(OMLX, 'idle', {'admin/api/usage?range=7d': {json: {enabled: false}}}))});
  await ready(c);
  assert.deepEqual(first(c).week, {disabled: true});
});

test('a restart shows the last reading until the server answers', async () => {
  const storage = {};
  const one = start({connections: [{address: OMLX, name: '', type: 'omlx'}], respond: any(omlx(OMLX)), storage});
  await ready(one);
  await one.advance(31_000);
  assert.ok(storage.last, 'saved');
  const two = start({connections: [{address: OMLX, name: '', type: 'omlx'}], respond: () => new Promise(() => {}), storage});
  const s = two.emitted[0].servers[0];
  assert.equal(s.pending, true);
  assert.equal(s.last.version, '0.8.5');
});

test('Load and Unload: checked against the server, then posted with a long timeout', async () => {
  const posts = [];
  const record = reply => (url, init) => { posts.push({url, init}); return reply; };
  const routes = {
    'admin/api/models/Inkling-2-Mini-oQ4e-mtp/load': record({json: {status: 'ok'}}),
    ['admin/api/models/' + LOADED + '/unload']: record({status: 202, json: {}}),
  };
  const c = start({connections: [{address: OMLX, name: '', type: 'omlx'}], respond: any(omlx(OMLX, 'idle', routes))});
  await ready(c);
  assert.deepEqual(await c.command('load', {server: OMLX, model: 'Inkling-2-Mini-oQ4e-mtp'}), {ok: true, message: 'Model loaded.'});
  assert.equal(posts[0].init.method, 'POST');
  assert.equal(posts[0].init.timeout, 600);
  assert.deepEqual(await c.command('unload', {server: OMLX, model: LOADED}), {ok: true, message: 'Unload queued by oMLX.'});
  assert.equal(posts.length, 2);

  // Refused before anything is sent.
  const refused = [
    [{server: OMLX, model: 'Qwen3.8-Flash-Next-UD-Q4_K_XL'}, 'Not enough memory headroom. Unload a model first.'],
    [{server: OMLX, model: '../admin'}, 'Model controls unavailable for this server.'],
    [{server: 'http://elsewhere:8000/', model: 'Inkling-2-Mini-oQ4e-mtp'}, 'Model controls unavailable for this server.'],
    [{server: OMLX, model: 'not-a-model'}, 'Model controls unavailable for this server.'],
  ];
  for (const [args, message] of refused) assert.deepEqual(await c.command('load', args), {ok: false, message});
  assert.deepEqual(await c.command('unload', {server: OMLX, model: 'Inkling-2-Mini-oQ4e-mtp'}), {ok: true, message: 'Model is already unloaded.'});
  assert.equal(posts.length, 2);
});

test('an oMLX refusal is explained', async () => {
  const c = start({connections: [{address: OMLX, name: '', type: 'omlx'}],
    respond: any(omlx(OMLX, 'idle', {'admin/api/models/Inkling-2-Mini-oQ4e-mtp/load': {status: 507}}))});
  await ready(c);
  assert.deepEqual(await c.command('load', {server: OMLX, model: 'Inkling-2-Mini-oQ4e-mtp'}),
    {ok: false, message: 'The model cannot fit within the memory limit.'});
});

test('several servers in one placement, each with its own reading', async () => {
  const c = start({
    connections: [{address: OMLX, name: '', type: 'omlx'}, {address: STUDIO, name: 'Studio', type: 'omlx'}],
    respond: any(omlx(OMLX), omlx(STUDIO, 'busy')),
  });
  await ready(c);
  const [a, b] = c.last().servers;
  assert.equal(M.activityState(a), 'idle');
  assert.equal(M.activityState(b), 'generating');
  assert.equal(b.connection, 1);
});

// ---- Host Helper -------------------------------------------------------------------

test('a helper on the same host gives the server its chip, cores, memory and GPU load', async (t) => {
  if (!helperFile('gpu')) return t.skip('record helper-*.json with RECORD_HELPER=only bash scripts/record-omlx.sh');
  const c = start({
    connections: [{address: STUDIO, name: '', type: 'omlx'}, {address: HELPER, name: '', type: 'helper'}],
    respond: any(omlx(STUDIO), helper(HELPER)),
  });
  await ready(c);
  const m = first(c).machine;
  const system = helperFile('system'), gpu = helperFile('gpu').gpus[0];
  assert.equal(m.chip, system.cpu.brand);
  assert.equal(m.cpu, system.cpu.physicalCores);
  assert.equal(m.gpu, gpu.cores);
  assert.equal(m.memoryBytes, system.memory.totalBytes);
  assert.equal(m.gpuLoad, gpu.utilizationPercent);
  assert.equal(m.hostName, 'example-host');
  assert.equal(c.last().servers.length, 1, 'a helper is not a server');
  assert.ok(c.requests.some(r => r.url === HELPER + 'v1/health'), 'checks the API version first');
});

test('a helper without v1/gpu (Host Helper 0.1.0) still gives the chip, and is asked again a minute later', async (t) => {
  if (!helperFile('system')) return t.skip('record helper-*.json first');
  const c = start({
    connections: [{address: STUDIO, name: '', type: 'omlx'}, {address: HELPER, name: '', type: 'helper'}],
    respond: any(omlx(STUDIO), helper(HELPER, {'v1/gpu': {status: 404}})),
  });
  await ready(c);
  const m = first(c).machine;
  assert.equal(m.error, null);
  assert.equal(m.chip, helperFile('system').cpu.brand);
  assert.equal(m.gpu ?? null, null);
  assert.equal(m.gpuLoad ?? null, null);
  const asked = () => c.requests.filter(r => r.url === HELPER + 'v1/gpu').length;
  const before = asked();
  await c.advance(30_000);
  assert.equal(asked(), before, 'not every 2 s');
  await c.advance(31_000);
  assert.equal(asked(), before + 1, 'again after a minute');
});

test('matching: by host name, and a localhost server takes the one helper left over', async (t) => {
  if (!helperFile('gpu')) return t.skip('record helper-*.json first');
  const named = start({
    connections: [{address: 'http://example-host.local:8000/', name: '', type: 'omlx'}, {address: HELPER, name: '', type: 'helper'}],
    respond: any(omlx('http://example-host.local:8000/'), helper(HELPER)),
  });
  await ready(named);
  assert.ok(named.last().servers[0].machine?.chip, 'example-host.local matches the helper whose host name is example-host');

  const local = start({
    connections: [{address: OMLX, name: '', type: 'omlx'}, {address: HELPER, name: '', type: 'helper'}],
    respond: any(omlx(OMLX), helper(HELPER)),
  });
  await ready(local);
  assert.ok(local.last().servers[0].machine?.chip, 'the only helper is this Mac');

  // Two helpers and nothing ties either to localhost: show none rather than guess.
  const other = 'https://192.168.1.30:7820/';
  const two = start({
    connections: [{address: OMLX, name: '', type: 'omlx'}, {address: HELPER, name: '', type: 'helper'}, {address: other, name: '', type: 'helper'}],
    respond: any(omlx(OMLX), helper(HELPER), helper(other)),
  });
  await ready(two);
  assert.equal(two.last().servers[0].machine, null);
});

test('a helper that refuses its token leaves the server’s reading alone', async (t) => {
  if (!helperFile('gpu')) return t.skip('record helper-*.json first');
  const c = start({
    connections: [{address: STUDIO, name: '', type: 'omlx'}, {address: HELPER, name: '', type: 'helper'}],
    respond: any(omlx(STUDIO), helper(HELPER, {'v1/system': {status: 401}, 'v1/gpu': {status: 401}})),
  });
  await ready(c);
  const s = first(c);
  assert.equal(s.version, '0.8.5');
  assert.equal(s.machine.error.kind, 'auth');
  assert.equal(s.machine.chip, undefined);
});

test('only a helper and no oMLX server: an empty list the view turns into setup', async () => {
  const c = start({connections: [{address: HELPER, name: '', type: 'helper'}], respond: any(helper(HELPER))});
  await ready(c);
  assert.deepEqual(c.last().servers, []);
  assert.equal(c.last().helpers, 1);
});

// ---- The view's pure logic -----------------------------------------------------------

test('layouts follow the reference-canvas size', () => {
  assert.equal(M.layoutFor(2560, 720, 4 / 3), 'full');
  assert.equal(M.layoutFor(1280, 720, 4 / 3), 'compact');
  assert.equal(M.layoutFor(640, 720, 4 / 3), 'narrow');
  assert.equal(M.layoutFor(1280, 360, 4 / 3), 'short');
  assert.equal(M.layoutFor(2560, 360, 4 / 3), 'strip');
});

test('model types and countdowns', () => {
  assert.equal(M.glyphType('audio_tts'), 'speech');
  assert.equal(M.glyphType('reranker'), 'reranker');
  assert.equal(M.glyphType('batched'), 'language');
  assert.equal(M.typeLabel('audio_stt'), 'Speech to text');
  assert.deepEqual(M.countdown({loaded: true, idleTtl: 30, idleSeconds: 90, generating: 0}), {remaining: 30, total: 120, fraction: .25, expiring: false});
  assert.equal(M.countdown({loaded: true, pinned: true, idleTtl: 30}), null);
});
