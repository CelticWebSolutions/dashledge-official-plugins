import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

// tests/pihole/SOURCES.md says which replies were recorded from a real Pi-hole 6 (only the
// unauthenticated ones) and which were written from its OpenAPI spec.
const R = name => sample('pihole', name + '.json');
const ADDRESS = 'http://pihole.test/';
const connections = [{address: ADDRESS, name: '', type: 'password'}];
// Just after the last bucket in history.json.
const START = 1764356400 * 1000 + 60 * 1000;
const ROUTES = {
  blocking: 'api/dns/blocking',
  summary: 'api/stats/summary',
  history: 'api/history',
  blocked: 'api/stats/top_domains?blocked=true&count=10',
  clients: 'api/stats/top_clients?count=10',
};

// Replies by route; `overrides` replaces one (a function is called with url and init).
const pihole = (overrides = {}) => (url, init) => {
  const route = url.slice(ADDRESS.length);
  const name = Object.keys(ROUTES).find(k => ROUTES[k] === route);
  const o = name && overrides[name];
  if (o !== undefined) return typeof o === 'function' ? o(url, init) : o;
  if (overrides.all) return typeof overrides.all === 'function' ? overrides.all(url, init) : overrides.all;
  switch (name) {
    case 'blocking': return init?.method === 'POST' ? {json: JSON.parse(init.body).blocking ? R('resume-reply') : R('pause-reply')} : {json: R('blocking-enabled')};
    case 'summary': return {json: R('summary')};
    case 'history': return {json: R('history')};
    case 'blocked': return {json: R('top-blocked')};
    case 'clients': return {json: R('top-clients')};
    default: return {status: 404};
  }
};
const start = (options = {}) => loadConnector('pihole', {connections, start: START, ...options});
const fail = text => () => { throw new Error(text); };

function model() {
  const {PiholeModel: m} = loadViewScript('pihole', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));
}

test('the manifest signs in with an app password into X-FTL-SID, and asks for nothing else', () => {
  const m = manifest('pihole');
  const [password, open] = m.sources.types;
  assert.equal(m.sources.address, 'origin', 'a pasted /admin/ address still reaches /api');
  assert.deepEqual(password.auth, {login: {path: 'api/auth', body: 'json', fields: {password: '{key}'}, session: {token: '/session/sid', header: 'X-FTL-SID'}}});
  assert.equal(open.auth, 'none');
  for (const t of m.sources.types) assert.deepEqual(t.test, ['api/dns/blocking']);
  assert.deepEqual(m.connector.commands, ['refresh', 'pause', 'resume']);
  assert.equal(m.connector.hosts, undefined, 'no host besides the connection');
  assert.deepEqual(m.permissions, ['settings', 'ui']);
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.settings.map(x => x.id), ['pauses', 'rows', 'first', 'appearance']);
  const appearance = m.settings.find(x => x.id === 'appearance');
  assert.deepEqual(appearance.options.map(o => o.value), ['auto', 'light', 'dark']);
  assert.equal(appearance.default, 'auto');
});

test('the main reply: blocking, the summary, the chart and both lists, read one at a time', async () => {
  let inFlight = 0, most = 0;
  const respond = pihole();
  const c = start({respond: async (url, init) => { inFlight++; most = Math.max(most, inFlight); await null; inFlight--; return respond(url, init); }});
  await c.settle();
  assert.equal(most, 1, 'never two requests at once, so Dashledge signs in once');
  assert.deepEqual(c.requests.map(r => r.url), Object.values(ROUTES).map(r => ADDRESS + r));
  assert.ok(c.requests.every(r => r.method === 'GET'), 'reads only');
  const d = c.last();
  assert.equal(d.connected, true);
  assert.equal(d.error, null);
  assert.deepEqual([d.blocking.state, d.blocking.timer, d.blocking.at], ['enabled', null, START]);
  assert.deepEqual([d.summary.value.total, d.summary.value.blocked, d.summary.value.clients.active], [48213, 9187, 14]);
  assert.equal(Math.round(d.summary.value.percent * 10) / 10, 19.1);
  assert.deepEqual(d.summary.value.gravity, {domains: 187342, updated: 1764120600});
  assert.ok(!('types' in d.summary.value) && !('replies' in d.summary.value), 'only what the view draws');
  assert.equal(d.history.points.length, 144);
  assert.ok(d.history.points.every((p, i, a) => !i || p[0] > a[i - 1][0]), 'oldest first');
  assert.equal(d.blocked.items[0].name, 'ads.example.com');
  assert.deepEqual(d.clients.items[2], {name: '', ip: '192.0.2.31', count: 7620});

  const M = model();
  const prefs = M.settings({});
  assert.deepEqual(prefs, {pauses: [5, 30], rows: 6, first: 'overview', appearance: 'auto'});
  assert.deepEqual(M.blocking(d.blocking, START), {kind: 'on', word: 'On', detail: 'Blocking ads and trackers', left: null});
  assert.deepEqual(M.readings(d.summary), {total: '48,213', blocked: '9,187', percent: '19.1', totalShort: '48.2K', blockedShort: '9,187', clients: '14 clients'});
  assert.equal(M.gravity(d.summary, START), '187,342 domains on blocklists · lists updated 3 days ago');
  assert.deepEqual(M.tiles(d.summary, START), {total: '48,213', blocked: '9,187', percent: '19.1', domains: '187,342',
    totalFoot: '14 active clients', blockedFoot: 'Last 24 hours', percentFoot: 'Of all queries', domainsFoot: 'Lists updated 3 days ago'});
  assert.equal(M.tiles(null, START), null);
  assert.deepEqual(M.controls(d.blocking, prefs, null).map(b => b.label), ['Pause 5 min', 'Pause 30 min']);
  const chart = M.bars(d.history.points);
  assert.equal(chart.bars.length, 144);
  assert.ok(chart.bars.every(b => b.total <= 1 && b.blocked <= b.total));
  const clients = M.list(d.clients, 'clients', 6, d.summary);
  assert.equal(clients.rows.length, 6);
  assert.deepEqual(clients.rows[0], {key: '192.0.2.10', label: 'living-room-tv.lan', sub: '192.0.2.10', count: '12,010', share: 1});
  assert.equal(clients.rows[2].label, '192.0.2.31', 'an unnamed client shows its address');
  assert.equal(M.freshness(d, START).kind, 'live');
  assert.equal(M.screen(d), 'ready');
});

test('polling stays light: blocking and the summary every 15 s, the rest every minute', async () => {
  const c = start({respond: pihole()});
  await c.settle();
  c.requests.length = 0;
  await c.advance(60 * 1000);
  const by = route => c.requests.filter(r => r.url === ADDRESS + route).length;
  assert.equal(by(ROUTES.blocking), 4);
  assert.equal(by(ROUTES.summary), 4);
  assert.equal(by(ROUTES.history), 1);
  assert.equal(by(ROUTES.blocked), 1);
  assert.equal(by(ROUTES.clients), 1);
});

test('before the first reply the view hears it’s loading; with no connection it asks for one', async () => {
  const c = start({respond: pihole()});
  const M = model();
  assert.equal(M.screen(c.emitted[0]), 'loading');
  assert.equal(M.freshness(c.emitted[0], START).label, 'Connecting');
  await c.settle();
  const none = loadConnector('pihole', {connections: [], start: START});
  await none.settle();
  assert.equal(M.screen(none.last()), 'unconnected');
  assert.equal(none.requests.length, 0);
});

test('paused, off, failed and unknown blocking are told apart, and a pause counts down', async () => {
  const M = model();
  const c = start({respond: pihole({blocking: {json: R('blocking-paused')}})});
  await c.settle();
  const b = c.last().blocking;
  assert.deepEqual(M.blocking(b, START), {kind: 'paused', word: 'Paused', detail: 'Resumes in 5:00', left: 300});
  assert.equal(M.blocking(b, START + 61 * 1000).detail, 'Resumes in 3:59');
  assert.equal(M.blocking(b, START + 301 * 1000).detail, 'Resuming…');
  assert.deepEqual(M.controls(b, M.settings({}), null).map(x => x.action), ['resume']);
  // When the timer runs out the connector looks again, and finds blocking back on.
  c.requests.length = 0;
  await c.advance(14 * 1000);
  assert.equal(c.requests.filter(r => r.url.endsWith(ROUTES.blocking)).length, 0);
  const later = start({respond: pihole({blocking: {json: R('blocking-disabled')}})});
  await later.settle();
  assert.equal(M.blocking(later.last().blocking, START).kind, 'off');
  const failed = start({respond: pihole({blocking: {json: R('blocking-failed')}})});
  await failed.settle();
  assert.equal(M.blocking(failed.last().blocking, START).kind, 'failed');
  assert.deepEqual(M.controls(failed.last().blocking, M.settings({}), null), [], 'nothing to press while Pi-hole can’t change it');
  assert.equal(M.blocking({state: 'unknown', at: 1}, START).kind, 'unknown');
});

test('pause and resume send exactly Pi-hole’s blocking body, and only the offered durations', async () => {
  const c = start({respond: pihole()});
  await c.settle();
  c.requests.length = 0;
  assert.deepEqual(await c.command('pause', {minutes: 7}), {ok: false, error: 'Pause for 5, 30 or 60 minutes.'});
  assert.deepEqual(await c.command('pause', {minutes: '300'}), {ok: false, error: 'Pause for 5, 30 or 60 minutes.'});
  assert.equal(c.requests.length, 0, 'a refused duration sends nothing');

  const paused = await c.command('pause', {minutes: 5});
  assert.deepEqual(paused, {ok: true, blocking: 'disabled', timer: 300});
  assert.deepEqual(c.requests.map(r => [r.method, r.url, r.body]), [['POST', ADDRESS + ROUTES.blocking, '{"blocking":false,"timer":300}']]);
  assert.equal(c.last().blocking.state, 'disabled');
  assert.equal(c.last().pending, null);
  assert.ok(c.emitted.some(e => e.pending?.action === 'pause'), 'the view hears it’s pausing');

  c.requests.length = 0;
  assert.deepEqual(await c.command('resume', {}), {ok: true, blocking: 'enabled', timer: null});
  assert.deepEqual(c.requests.map(r => [r.method, r.body]), [['POST', '{"blocking":true,"timer":null}']]);

  await c.command('pause', {minutes: 60});
  assert.equal(c.requests.at(-1).body, '{"blocking":false,"timer":3600}');
  const M = model();
  assert.deepEqual(M.controls({state: 'enabled', at: 1}, M.settings({pauses: ['60']}), null).map(b => b.label), ['Pause 1 h']);
  assert.ok(M.controls({state: 'enabled', at: 1}, M.settings({}), {action: 'pause'}).every(b => b.disabled));
});

test('a failed pause says why and changes nothing', async () => {
  const c = start({respond: pihole()});
  await c.settle();
  const before = c.last().blocking;
  const c2 = start({respond: pihole({blocking: (url, init) => (init?.method === 'POST' ? {status: 400, json: {error: {key: 'body_error'}}} : {json: R('blocking-enabled')})})});
  await c2.settle();
  const answer = await c2.command('pause', {minutes: 5});
  assert.equal(answer.ok, false);
  assert.match(answer.error, /HTTP 400/);
  assert.equal(c2.last().blocking.state, before.state);
});

test('a wrong password, a 2FA prompt, no free sessions and no password are told apart from an unreachable Pi-hole', async () => {
  const M = model();
  const cases = [
    ['Sign-in was refused (HTTP 401). Check the username and password.', 'auth', true],
    ['Sign-in was refused (HTTP 400). Check the username and password.', 'totp', true],
    ['Sign-in was refused (HTTP 429). Check the username and password.', 'seats', false],
    ['Sign-in didn’t return a session token. Check the username and password.', 'nopassword', true],
    ['Sign-in was refused (HTTP 404). Check the username and password.', 'notpihole', true],
    ['Sign-in was refused (HTTP 405). Check the username and password.', 'notpihole', true],
    ['Sign-in didn’t return JSON.', 'notpihole', true],
    ['Sign-in was refused (HTTP 502). Check the username and password.', 'unreachable', false],
    ['Server unreachable', 'unreachable', false],
    ['Connection interrupted', 'unreachable', false],
  ];
  for (const [text, kind, fix] of cases) {
    const c = start({respond: fail(text)});
    await c.settle();
    const d = c.last();
    assert.equal(d.error.kind, kind, text);
    assert.equal(c.requests.length, 1, 'a connection problem stops the round: ' + text);
    assert.equal(M.screen(d), 'unavailable');
    assert.equal(M.problem(d.error).fix, fix, text);
    assert.ok(!d.error.message.includes('username'), 'Pi-hole has no username');
  }
});

test('Dashledge’s “failed a moment ago” keeps the real reason, so a down Pi-hole never reads as a wrong password', async () => {
  let reply = fail('Server unreachable');
  const c = start({respond: (...a) => reply(...a)});
  await c.settle();
  assert.equal(c.last().error.kind, 'unreachable');
  reply = fail('Sign-in failed a moment ago. Check the username and password, then try again.');
  await c.advance(16 * 1000);
  assert.equal(c.last().error.kind, 'unreachable');

  let pw = fail('Sign-in was refused (HTTP 401). Check the username and password.');
  const d = start({respond: (...a) => pw(...a)});
  await d.settle();
  pw = fail('Sign-in failed a moment ago. Check the username and password, then try again.');
  await d.advance(16 * 1000);
  assert.equal(d.last().error.kind, 'auth');

  let v5 = fail('Sign-in was refused (HTTP 404). Check the username and password.');
  const e = start({respond: (...a) => v5(...a)});
  await e.settle();
  v5 = fail('Sign-in failed a moment ago. Check the username and password, then try again.');
  await e.advance(16 * 1000);
  assert.equal(e.last().error.kind, 'notpihole');
});

test('Pause waits for a read in flight, so Pi-hole never gets two requests at once', async () => {
  let release, inFlight = 0, most = 0;
  const ok = pihole();
  let hold = true;
  const c = start({respond: async (url, init) => {
    inFlight++; most = Math.max(most, inFlight);
    if (hold && url.endsWith(ROUTES.history)) await new Promise(r => { release = r; });
    inFlight--;
    return ok(url, init);
  }});
  await c.settle();
  assert.ok(release, 'the round is held at the history read');
  const paused = c.command('pause', {minutes: 5});
  await c.settle();
  assert.ok(!c.requests.some(r => r.method === 'POST'), 'the pause waits');
  hold = false;
  release();
  assert.deepEqual(await paused, {ok: true, blocking: 'disabled', timer: 300});
  assert.equal(most, 1);
  assert.equal(c.requests.at(-1).method, 'POST');
});

test('a refused session after renewal is a password problem; with “Without a password” it asks for one', async () => {
  const unauthorized = sample('pihole', 'recorded-unauthorized.json');
  const c = start({respond: () => unauthorized});
  await c.settle();
  assert.equal(c.last().error.kind, 'auth');
  const open = loadConnector('pihole', {connections: [{address: ADDRESS, name: '', type: 'open'}], start: START, respond: () => unauthorized});
  await open.settle();
  assert.equal(open.last().error.kind, 'needspassword');
  assert.equal(open.last().type, 'open');
});

test('an address that isn’t Pi-hole 6 says so, per section', async () => {
  const c = start({respond: pihole({history: {text: '<html>Pi-hole v5</html>'}, blocked: {status: 404, text: 'Not Found'}})});
  await c.settle();
  const d = c.last();
  assert.equal(d.error, null, 'the rest still works');
  assert.equal(d.history.error.kind, 'format');
  assert.match(d.blocked.error.message, /HTTP 404/);
  const M = model();
  assert.equal(M.list(d.blocked, 'blocked', 6, d.summary).state, 'failed');
});

test('backoff, then Retry reads everything again at once', async () => {
  let down = true;
  const ok = pihole();
  const c = start({respond: (url, init) => (down ? fail('Server unreachable')() : ok(url, init))});
  await c.settle();
  assert.equal(c.requests.length, 1);
  await c.advance(10 * 1000);
  assert.equal(c.requests.length, 1, 'waits 15 s before trying again');
  await c.advance(6 * 1000);
  assert.equal(c.requests.length, 2);
  await c.advance(20 * 1000);
  assert.equal(c.requests.length, 2, 'then 30 s');
  down = false;
  assert.deepEqual(await c.command('refresh', {}), {ok: true});
  await c.settle();
  assert.equal(c.last().error, null);
  assert.equal(c.last().blocking.state, 'enabled');
  assert.equal(c.requests.length, 2 + 5);
});

test('empty lists: nothing blocked, no history, or hidden by Pi-hole’s privacy level', async () => {
  const M = model();
  const c = start({respond: pihole({history: {json: R('history-empty')}, blocked: {json: R('top-blocked-empty')}, clients: {json: R('top-clients-empty')}})});
  await c.settle();
  const d = c.last();
  assert.equal(M.bars(d.history.points).max, 0);
  assert.equal(M.list(d.blocked, 'blocked', 6, d.summary).note, 'Pi-hole’s privacy level hides these.');
  assert.equal(M.list(d.clients, 'clients', 6, d.summary).note, 'Pi-hole’s privacy level hides these.');
  const quiet = {value: {total: 0, blocked: 0}};
  assert.equal(M.list(d.blocked, 'blocked', 6, quiet).note, 'Nothing blocked in the last 24 hours.');
  assert.equal(M.list(d.clients, 'clients', 6, quiet).note, 'No queries in the last 24 hours.');
});

test('a restart shows the last data at once, stale until Pi-hole answers', async () => {
  const storage = {};
  const first = start({respond: pihole(), storage});
  await first.settle();
  const LATER = START + 10 * 60 * 1000;
  const second = loadConnector('pihole', {connections, storage, start: LATER, respond: fail('Server unreachable')});
  const shown = second.emitted[0];
  assert.equal(shown.summary.value.total, 48213);
  assert.equal(shown.blocking.state, 'enabled');
  assert.equal(shown.history.points.length, 144);
  assert.equal(shown.clients.items.length, 7);
  const M = model();
  assert.equal(M.screen(shown), 'ready');
  assert.deepEqual(M.freshness(shown, LATER), {kind: 'stale', label: 'Updated 10 min ago', short: '10 min ago', note: 'Waiting for Pi-hole to answer.'});
  await second.settle();
  const f = M.freshness(second.last(), LATER);
  assert.equal(f.kind, 'stale');
  assert.equal(f.label, 'Unreachable · 10 min ago');
  assert.equal(M.screen(second.last()), 'ready', 'old data still shows, marked stale');
});

test('figures read the same everywhere and keep their width', () => {
  const M = model();
  assert.equal(M.grouped(1234567), '1,234,567');
  assert.equal(M.compact(950), '950');
  assert.equal(M.compact(123456), '123K');
  assert.equal(M.compact(2345678), '2.35M');
  assert.equal(M.clock(3723), '1:02:03');
  assert.equal(M.clock(59.2), '1:00');
  assert.equal(M.percent(0), '0.0');
  assert.deepEqual(M.settings({pauses: ['*'], rows: 99, first: 'top', appearance: 'light'}), {pauses: [5, 30, 60], rows: 10, first: 'top', appearance: 'light'});
  assert.equal(M.settings({appearance: 'sepia'}).appearance, 'auto');
  // Automatic follows Dashledge's theme; Light and Dark override it.
  assert.equal(M.mode(M.settings({}), {mode: 'light'}), 'light');
  assert.equal(M.mode(M.settings({}), {mode: 'dark'}), 'dark');
  assert.equal(M.mode(M.settings({}), undefined), 'dark');
  assert.equal(M.mode(M.settings({appearance: 'dark'}), {mode: 'light'}), 'dark');
  assert.equal(M.mode(M.settings({appearance: 'light'}), {mode: 'dark'}), 'light');
});
