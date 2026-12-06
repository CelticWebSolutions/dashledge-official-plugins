import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

// tests/adguard-home/SOURCES.md says how each reply was recorded from a real AdGuard Home
// v1.0.0 (the official Docker image), and which gallery fixtures were derived from them.
const R = name => sample('adguard-home', name + '.json');
const A = 'http://adguard.test/', B = 'http://adguard-2.test/';
const one = [{address: A, name: '', type: ''}];
const two = [{address: A, name: 'Primary', type: ''}, {address: B, name: 'Backup', type: ''}];
const START = Date.parse('2026-12-02T04:49:30Z');
const ROUTES = {
  status: 'control/status', stats: 'control/stats', log: 'control/querylog?limit=20',
  upstreams: 'control/dns_info', clients: 'control/clients', statsConfig: 'control/stats/config', logConfig: 'control/querylog/config',
};
const FILES = {status: 'status', stats: 'stats', log: 'querylog', upstreams: 'dns-info', clients: 'clients', statsConfig: 'stats-config', logConfig: 'querylog-config'};

// Replies by route for server A (`a`) and B (`b`); a function override gets (url, init).
const adguard = (a = {}, b = {}) => (url, init) => {
  const second = url.startsWith(B);
  const o = second ? b : a;
  const path = url.slice((second ? B : A).length);
  if (o.all) return typeof o.all === 'function' ? o.all(url, init) : o.all;
  if (path === 'control/protection') return o.protection ? o.protection(url, init) : R('reply-pause');
  const name = Object.keys(ROUTES).find(k => ROUTES[k] === path);
  if (!name) return {status: 404};
  if (o[name] !== undefined) return typeof o[name] === 'function' ? o[name](url, init) : o[name];
  return {json: R(FILES[name])};
};
const start = (options = {}) => loadConnector('adguard-home', {connections: one, start: START, ...options});
const fail = text => () => { throw new Error(text); };

function model() {
  const {AdGuardModel: m} = loadViewScript('adguard-home', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : f]));
}

test('the manifest uses basic auth on the address as given, and asks for nothing else', () => {
  const m = manifest('adguard-home');
  assert.equal(m.sources.auth, 'basic');
  assert.equal(m.sources.address, 'path', 'AdGuard Home behind a reverse proxy at /adguard/ keeps its path');
  assert.deepEqual(m.sources.test, ['control/status']);
  assert.deepEqual([m.sources.min, m.sources.max], [1, 4]);
  assert.ok(m.sources.setup.intro && m.sources.setup.steps.length >= 2 && m.sources.setup.username && m.sources.setup.credential);
  assert.deepEqual(m.connector.commands, ['refresh', 'pause', 'resume']);
  assert.equal(m.connector.hosts, undefined, 'no host besides the connections');
  assert.deepEqual(m.permissions, ['settings', 'ui']);
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.settings.map(s => s.id), ['look', 'appearance', 'pauses', 'rows', 'first']);
  assert.deepEqual(m.settings[0].options.map(o => o.value), ['home', 'classic']);
  assert.deepEqual(m.settings[1].options.map(o => o.value), ['auto', 'light', 'dark']);
  assert.deepEqual(m.settings[2].options.map(o => o.value), ['1', '10', '60']);
});

test('the main reply: every route once, one at a time, GETs only, only what the view draws', async () => {
  let inFlight = 0, most = 0;
  const respond = adguard();
  const c = start({respond: async (url, init) => { inFlight++; most = Math.max(most, inFlight); await null; inFlight--; return respond(url, init); }});
  await c.settle();
  assert.equal(most, 1, 'one request at a time per server');
  assert.deepEqual(c.requests.map(r => r.url), ['status', 'stats', 'log', 'upstreams', 'clients', 'statsConfig', 'logConfig'].map(k => A + ROUTES[k]));
  assert.ok(c.requests.every(r => r.method === 'GET'));
  const d = c.last();
  assert.equal(d.connected, true);
  const s = d.servers[0];
  assert.equal(s.error, null);
  assert.deepEqual([s.status.enabled, s.status.left, s.status.version], [true, 0, 'v1.0.0']);
  const v = s.stats.value;
  assert.deepEqual([v.units, v.queries.length, v.total, v.blockedTotal], ['hours', 24, 1241, 224]);
  assert.equal(Math.round(v.avgMs * 1000) / 1000, 0.796, 'seconds in the API, milliseconds here');
  assert.deepEqual(v.topBlocked[0], {name: 'ads.linkedin.com', count: 30});
  assert.equal(v.topClients[0].id, '172.17.0.5');
  assert.deepEqual(v.upstreams[0].name, 'https://cloudflare-dns.com:443/dns-query');
  assert.ok(v.upstreams[0].avgMs > 1 && v.upstreams[0].avgMs < 100);
  assert.deepEqual(s.upstreams.list, [{address: 'https://cloudflare-dns.com/dns-query', only: ''}]);
  assert.equal(s.clients.names['172.17.0.5'], 'Living room TV');
  assert.ok(!('::1' in s.clients.names), 'only names the top list needs leave the connector');
  assert.equal(s.log.items.length, 20);
  assert.deepEqual(Object.keys(s.log.items[0]).sort(), ['at', 'cached', 'client', 'clientName', 'domain', 'label', 'ms', 'tone', 'type']);
  assert.deepEqual([s.config.stats, s.config.log], [true, true]);
});

test('sections refresh on their own clocks', async () => {
  const c = start({respond: adguard()});
  await c.settle();
  const n = c.requests.length;
  await c.advance(10_000);
  assert.deepEqual(c.requests.slice(n).map(r => r.url), [A + ROUTES.status]);
  await c.advance(20_000);
  const later = c.requests.slice(n).map(r => r.url.slice(A.length));
  assert.ok(later.includes(ROUTES.stats) && later.includes(ROUTES.log) && !later.includes(ROUTES.clients));
});

test('several connections: each read on its own connection, figures kept apart for the view', async () => {
  const c = start({connections: two, respond: adguard({}, {stats: {json: R('stats-fresh')}, log: {json: R('querylog-fresh')}})});
  await c.settle();
  const d = c.last();
  assert.equal(d.servers.length, 2);
  assert.deepEqual(d.servers.map(s => s.name), ['Primary', 'Backup']);
  assert.deepEqual(d.servers.map(s => s.stats.value.total), [1241, 0]);
  const m = model();
  const t = m.totals(d);
  assert.equal(t.total, 1241);
  assert.deepEqual(m.protection(d, START).kind, 'on');
  assert.equal(m.protection(d, START).detail, 'On for 2 servers');
  assert.deepEqual(m.chips(d, START, '').map(x => [x.label, x.kind]), [['Primary', 'on'], ['Backup', 'on']]);
});

test('a refused password stops that server for good, so AdGuard Home never locks this Mac out', async () => {
  const c = start({connections: two, respond: adguard({}, {all: R('reply-unauthorized')})});
  await c.settle();
  const refused = () => c.requests.filter(r => r.url.startsWith(B)).length;
  assert.equal(refused(), 1, 'one try, then stop');
  await c.advance(30 * 60 * 1000);
  assert.equal(refused(), 1, 'no more tries without Retry: five would lock this Mac out for 15 minutes');
  const d = c.last();
  assert.equal(d.servers[1].error.kind, 'auth');
  assert.equal(d.servers[1].stopped, true);
  assert.ok(d.servers[0].stats.value, 'the other server keeps going');
  const m = model();
  assert.equal(m.screen(d), 'ready');
  const f = m.freshness(d, c.clock.now);
  assert.deepEqual([f.kind, f.fix, f.label], ['stale', true, 'Backup: Password refused']);
  assert.deepEqual(m.chips(d, c.clock.now, '').map(x => x.kind), ['on', 'auth']);
  // Retry asks again, once.
  assert.deepEqual(await c.command('refresh', {}), {ok: true});
  await c.settle();
  assert.equal(refused(), 2);
});

test('a refusal outlives a restart for AdGuard Home’s 15-minute lockout, until Retry', async () => {
  const storage = {};
  const first = start({connections: two, storage, respond: adguard({}, {all: R('reply-unauthorized')})});
  await first.settle();
  // Restarted a minute later (a relaunch, or the page turned away and back): no new try at B.
  const c = start({connections: two, storage, start: START + 60_000, respond: adguard({}, {all: R('reply-unauthorized')})});
  await c.settle();
  await c.advance(5 * 60 * 1000);
  assert.equal(c.requests.filter(r => r.url.startsWith(B)).length, 0);
  assert.ok(c.requests.some(r => r.url.startsWith(A)), 'the other server is read');
  assert.equal(c.last().servers[1].error.kind, 'auth');
  // Retry clears it and asks once.
  await c.command('refresh', {});
  await c.settle();
  assert.equal(c.requests.filter(r => r.url.startsWith(B)).length, 1);
  // Past the lockout, a restart asks again on its own.
  const later = start({connections: two, storage, start: START + 60 * 60 * 1000, respond: adguard()});
  await later.settle();
  assert.ok(later.requests.some(r => r.url.startsWith(B)));
  assert.equal(later.last().servers[1].error, null);
});

test('upstream settings: comments, domain-specific lines and their “#” skip', async () => {
  const info = {...R('dns-info'), upstream_dns: ['# a comment', 'https://dns.example/dns-query tls://1.1.1.1', '[/lan/]192.168.1.1', '[/ads.example/]#']};
  const c = start({respond: adguard({upstreams: {json: info}})});
  await c.settle();
  assert.deepEqual(c.last().servers[0].upstreams.list, [
    {address: 'https://dns.example/dns-query', only: ''}, {address: 'tls://1.1.1.1', only: ''}, {address: '192.168.1.1', only: 'lan'}]);
});

test('a refused password on the only server shows the fix, not a blank widget', async () => {
  const c = start({respond: adguard({all: R('reply-unauthorized')})});
  await c.settle();
  const m = model();
  const d = c.last();
  assert.equal(m.screen(d), 'unavailable');
  const p = m.problem(d);
  assert.equal(p.kind, 'auth');
  assert.equal(p.fix, true);
  assert.match(p.message, /locks this computer out for 15 minutes/);
});

test('an address that isn’t AdGuard Home says so', async () => {
  const c = start({respond: adguard({status: {text: '<!doctype html><title>Router</title>', headers: {'content-type': 'text/html'}}})});
  await c.settle();
  assert.equal(c.last().servers[0].error.kind, 'notadguard');
  assert.equal(c.requests.length, 1, 'nothing else is read');
});

test('unreachable: backs off, then Retry reads again and recovers', async () => {
  let down = true;
  const ok = adguard();
  const c = start({respond: (url, init) => (down ? fail('The request timed out.')() : ok(url, init))});
  await c.settle();
  assert.equal(c.last().servers[0].error.kind, 'unreachable');
  assert.equal(model().screen(c.last()), 'unavailable');
  await c.advance(10_000);
  assert.equal(c.requests.length, 1, 'waits 15 s before trying again');
  await c.advance(6_000);
  assert.equal(c.requests.length, 2);
  down = false;
  await c.command('refresh', {});
  await c.settle();
  assert.equal(c.last().servers[0].error, null);
  assert.equal(model().screen(c.last()), 'ready');
});

test('Pause sends AdGuard Home’s JSON with its content type, then reads the status back', async () => {
  let state = 'status';
  const sent = [];
  const c = start({respond: adguard({
    protection: (_url, init) => {
      sent.push(init);
      const body = JSON.parse(init.body);
      state = body.enabled ? 'status' : body.duration ? 'status-paused' : 'status-off';
      return R('reply-pause');
    },
    status: () => ({json: R(state)}),
  })});
  await c.settle();
  const answer = await c.command('pause', {minutes: 10});
  assert.equal(answer.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].method, 'POST');
  assert.equal(sent[0].headers['content-type'], 'application/json', 'AdGuard Home refuses anything else with 415');
  assert.deepEqual(JSON.parse(sent[0].body), {enabled: false, duration: 600000});
  const s = c.last().servers[0];
  assert.deepEqual([s.status.enabled, s.status.left], [false, 599941]);
  const m = model();
  const p = m.protection(c.last(), c.clock.now);
  assert.equal(p.kind, 'paused');
  assert.match(p.detail, /^Paused · back on in 10:00$/);
  assert.deepEqual(m.controls(c.last(), m.settings({}), c.clock.now).map(x => x.action), ['resume']);
  // Only the offered durations.
  assert.equal((await c.command('pause', {minutes: 5})).ok, false);
  assert.equal(sent.length, 1);
  // Resume.
  await c.command('resume', {});
  assert.deepEqual(JSON.parse(sent[1].body), {enabled: true});
  assert.equal(m.protection(c.last(), c.clock.now).kind, 'on');
  // Nothing turns protection off without a duration.
  assert.ok(sent.every(i => { const b = JSON.parse(i.body); return b.enabled || b.duration > 0; }));
});

test('protection turned off in AdGuard Home itself shows as off, with Resume', async () => {
  const c = start({respond: adguard({status: {json: R('status-off')}})});
  await c.settle();
  const m = model();
  const p = m.protection(c.last(), c.clock.now);
  assert.deepEqual([p.kind, p.detail], ['off', 'Protection is off']);
  assert.deepEqual(m.controls(c.last(), m.settings({}), c.clock.now).map(x => x.action), ['resume']);
});

test('a pause that runs out is read again, as AdGuard Home turns protection back on by itself', async () => {
  let paused = true;
  const c = start({respond: adguard({status: () => ({json: R(paused ? 'status-paused' : 'status')})})});
  await c.settle();
  assert.equal(model().protection(c.last(), c.clock.now).kind, 'paused');
  paused = false;
  await c.advance(9_000);
  const before = c.requests.length;
  await c.advance(600_000);
  assert.ok(c.requests.slice(before).some(r => r.url === A + ROUTES.status));
  assert.equal(model().protection(c.last(), c.clock.now).kind, 'on');
});

test('Pause on two servers changes both and reports one that refused', async () => {
  const c = start({connections: two, respond: adguard({}, {protection: () => ({status: 500, text: 'internal error'})})});
  await c.settle();
  const answer = await c.command('pause', {minutes: 1});
  assert.equal(answer.ok, false);
  assert.match(answer.error, /^Not every AdGuard Home made the change/);
  assert.deepEqual(answer.results.map(r => r.ok), [true, false]);
  const one = c.requests.filter(r => r.method === 'POST');
  assert.deepEqual(one.map(r => r.url), [A + 'control/protection', B + 'control/protection']);
});

test('one server paused and one on is "mixed"', () => {
  const m = model();
  const d = {connected: true, servers: [
    {i: 0, name: 'A', status: {at: START, enabled: true, left: 0}},
    {i: 1, name: 'B', status: {at: START, enabled: false, left: 60000}},
  ]};
  const p = m.protection(d, START + 1000);
  assert.deepEqual([p.kind, p.detail], ['mixed', '1 of 2 protecting']);
  assert.deepEqual(m.controls(d, m.settings({}), START).map(x => x.action), ['resume']);
});

test('a restart shows the last reading until AdGuard Home answers, marked stale', async () => {
  const storage = {};
  const first = start({respond: adguard(), storage});
  await first.settle();
  const later = START + 10 * 60 * 1000;
  const c = start({respond: fail('Server unreachable'), storage, start: later});
  await c.settle();
  const d = c.last();
  assert.equal(d.servers[0].stats.value.total, 1241);
  const m = model();
  assert.equal(m.screen(d), 'ready');
  const f = m.freshness(d, later);
  assert.deepEqual([f.kind, f.label], ['stale', 'Updated 10 min ago']);
});

test('statistics and the query log turned off are said so, not shown as empty', async () => {
  const c = start({respond: adguard({stats: {json: R('stats-fresh')}, log: {json: R('querylog-fresh')},
    statsConfig: {json: R('stats-config-disabled')}, logConfig: {json: R('querylog-config-disabled')}})});
  await c.settle();
  const m = model();
  const d = c.last();
  assert.equal(m.totals(d).disabled, true);
  assert.equal(m.topBlocked(d, 5).note, 'Statistics are turned off in AdGuard Home.');
  assert.equal(m.log(d, 10, '').note, 'The query log is turned off in AdGuard Home.');
});

test('a new server with nothing yet is empty, in its own words', async () => {
  const c = start({respond: adguard({stats: {json: R('stats-fresh')}, log: {json: R('querylog-fresh')}, upstreams: {json: R('dns-info-fresh')}})});
  await c.settle();
  const m = model();
  const d = c.last();
  assert.equal(m.chart(m.totals(d)).empty, true);
  assert.equal(m.topBlocked(d, 5).note, 'Nothing blocked in the last 24 hours.');
  assert.equal(m.log(d, 10, '').note, 'No queries yet.');
  assert.deepEqual(m.upstreams(d).map(u => [u.name, u.state]), [['cloudflare-dns.com', 'quiet']]);
});

test('the model: figures, the chart, top lists, upstreams and the log from the recording', async () => {
  const c = start({respond: adguard()});
  await c.settle();
  const m = model();
  const d = c.last();
  const t = m.totals(d);
  assert.deepEqual([t.period, t.total, t.blocked, m.pct(t.blockedPct)], ['Last 24 hours', 1241, 224, '18']);
  assert.deepEqual(m.cards(t).map(x => [x.label, x.text, x.pct]), [
    ['DNS queries', '1,241', ''], ['Blocked ads', '224', '18'], ['Blocked threats', '0', '0'], ['Blocked adult websites', '0', '0']]);
  assert.equal(m.ms(t.avgMs), '0.80');
  const chart = m.chart(t);
  assert.deepEqual([chart.from, chart.half, chart.empty], ['24 h ago', '12 h ago', false]);
  assert.ok(chart.top >= Math.max(...t.series.queries));
  const blocked = m.topBlocked(d, 3);
  assert.deepEqual(blocked.rows.map(r => [r.label, r.count]), [['ads.linkedin.com', '30'], ['googleadservices.com', '28'], ['doubleclick.net', '27']]);
  const clients = m.topClients(d, 3);
  assert.deepEqual(clients.rows.map(r => [r.label, r.sub]), [['Living room TV', '172.17.0.5'], ['Office MacBook', '172.17.0.4'], ['172.17.0.6', '']]);
  const ups = m.upstreams(d);
  assert.deepEqual(ups.map(u => [u.name, u.state, u.pct]), [['cloudflare-dns.com', 'answering', '100%']]);
  assert.match(ups[0].time, /^\d+(\.\d+)? ms$/);
  const log = m.log(d, 30, '');
  assert.equal(log.state, 'ready');
  assert.ok(log.rows.some(r => r.tone === 'blocked' && r.label === 'Blocked'));
  assert.ok(log.rows.every((r, i, a) => !i || r.time <= a[i - 1].time || r.time.length === 8));
});

test('statistics kept for 30 days count in days', async () => {
  const c = start({respond: adguard({stats: {json: R('stats-month')}})});
  await c.settle();
  const m = model();
  const t = m.totals(c.last());
  assert.deepEqual([t.units, t.period], ['days', 'Last 30 days']);
  assert.deepEqual([m.chart(t).from, m.chart(t).per], ['30 days ago', 'per day']);
  const week = m.totals({servers: [{i: 0, stats: {at: 1, value: {...c.last().servers[0].stats.value, units: 'hours', queries: new Array(168).fill(1), blocked: [], threats: [], adult: []}}}]});
  assert.equal(week.period, 'Last 7 days');
});

test('settings are tidied, and Automatic follows Dashledge', () => {
  const m = model();
  assert.deepEqual(m.settings({}), {look: 'home', appearance: 'auto', pauses: [1, 10, 60], rows: 5, first: 'overview'});
  assert.deepEqual(m.settings({look: 'classic', pauses: ['60', '7'], rows: 40, first: 'log'}), {look: 'classic', appearance: 'auto', pauses: [60], rows: 10, first: 'log'});
  assert.deepEqual(m.settings({pauses: ['*']}).pauses, [1, 10, 60]);
  assert.equal(m.mode({appearance: 'auto'}, {mode: 'light'}), 'light');
  assert.equal(m.mode({appearance: 'dark'}, {mode: 'light'}), 'dark');
  assert.equal(m.mode({appearance: 'auto'}, undefined), 'dark');
});

test('nothing set up, and nothing yet', () => {
  const m = model();
  assert.equal(m.screen(null), 'loading');
  assert.equal(m.screen({connected: false, servers: []}), 'unconnected');
  assert.equal(m.screen({connected: true, servers: [{i: 0, status: {at: 0}, stats: {at: 0}}]}), 'loading');
});
