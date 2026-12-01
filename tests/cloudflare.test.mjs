import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

// The replies in tests/cloudflare/*.json are written from Cloudflare's API v4 and GraphQL
// Analytics docs, with example IDs and names, because no Cloudflare token was at hand.
// tests/cloudflare/SOURCES.md lists the doc each one follows.
const S = file => sample('cloudflare', file);
const ADDRESS = 'https://api.cloudflare.com/';
const API = ADDRESS + 'client/v4/';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 10, 27, 19);
const A1 = '01a7362d577a6c3019a474fd6f485823', A2 = '9a7806061c88ada191ed06f989cc3dac';
const Z = {com: '023e105f4ecef8ad9ca31a8372d0c353', net: '3b1d6b0b9e1b4f7c8a2e5d6f7a8b9c0d', blog: '5c7e2a1d3f4b6a8c9e0d1f2a3b4c5d6e', dev: '7d9f3b2e4a5c6b7d8e9f0a1b2c3d4e5f', io: '9e0a4c3f5b6d7c8e9f0a1b2c3d4e5f6a'};

// Recorded replies by route. `overrides` replaces one route's reply; a function is called.
const cloudflare = (overrides = {}) => (url, init) => {
  const [route, query = ''] = url.slice(API.length).split('?');
  const params = new URLSearchParams(query);
  const pick = (name, reply) => {
    const o = overrides[name];
    return o === undefined ? reply : typeof o === 'function' ? o(url, init) : o;
  };
  if (route === 'zones') return pick('zones', {json: S(params.get('page') === '2' ? 'zones-page2.json' : 'zones-page1.json')});
  if (route === 'accounts') return pick('accounts', {json: S('accounts.json')});
  if (route === 'graphql') return pick('graphql', {json: S('graphql-traffic.json')});
  if (/^accounts\/[0-9a-f]{32}\/cfd_tunnel$/.test(route)) {
    return pick('tunnels', {json: route.includes(A1) ? S('tunnels.json') : S('tunnels-empty.json')});
  }
  if (/^accounts\/[0-9a-f]{32}\/pages\/projects$/.test(route)) {
    return pick('pages', {json: route.includes(A2) ? S('pages-projects.json') : S('pages-empty.json')});
  }
  return {status: 404, json: {success: false, errors: [{code: 7003, message: 'No route for that URI'}], result: null}};
};

const start = (options = {}) => loadConnector('cloudflare', {connections, start: START, ...options});

// The view model, with each call's result copied out of its context as plain data.
function model() {
  const {CloudflareModel: m} = loadViewScript('cloudflare', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));
}
const ALL = {accounts: ['*'], zones: ['*'], window: '24h', first: 'auto', appearance: 'auto'};

test('the manifest asks for a bearer token on Cloudflare’s API, links to the dashboard, and nothing else', () => {
  const m = manifest('cloudflare');
  assert.equal(m.sources.auth, 'bearer');
  assert.equal(m.sources.address, 'origin');
  assert.deepEqual(m.sources.test, ['client/v4/zones?per_page=1']);
  assert.equal(m.displayName.serverField, 'name');
  assert.deepEqual(m.links, ['https://dash.cloudflare.com', 'https://one.dash.cloudflare.com']);
  assert.deepEqual(m.permissions, ['links', 'settings', 'settings.choices', 'ui']);
  assert.deepEqual(m.connector.commands, ['refresh']);
  assert.equal(m.connector.hosts, undefined, 'no host besides the connection');
  assert.equal(m.minAppVersion, '0.20.1', 'links first shipped in Dashledge 0.20.1');
});

test('zones across pages, accounts, tunnels, Pages and traffic arrive in one object', async () => {
  const c = start({respond: cloudflare()});
  await c.settle();
  const data = c.last();
  assert.equal(data.connected, true);
  assert.equal(data.name, 'Example Account', 'displayName.serverField reads this');

  assert.equal(data.zones.at, START);
  assert.equal(data.zones.total, 5);
  assert.deepEqual(data.zones.items.map(z => z.name), ['example.com', 'example.net', 'blog.example.org', 'old.example.dev', 'new.example.io']);
  const blog = data.zones.items.find(z => z.id === Z.blog);
  assert.deepEqual([blog.status, blog.paused, blog.plan, blog.accountId, blog.accountName], ['active', true, 'Free Website', A2, 'Side Projects']);
  for (const z of data.zones.items) assert.deepEqual(Object.keys(z).sort(), ['accountId', 'accountName', 'id', 'name', 'paused', 'plan', 'status', 'type'], 'no name servers, owners or permissions');
  assert.deepEqual(data.zones.accounts, [{id: A1, name: 'Example Account'}, {id: A2, name: 'Side Projects'}]);

  assert.equal(data.tunnels.at, START);
  assert.equal(data.tunnels.denied, false);
  assert.deepEqual(data.tunnels.items.map(t => [t.name, t.status]), [['home-lab', 'healthy'], ['nas', 'down'], ['office', 'degraded'], ['spare', 'inactive']]);
  const lab = data.tunnels.items[0];
  assert.deepEqual([lab.connections, lab.colos, lab.version], [4, ['ams01', 'fra08', 'ams06'].concat('fra15'), '2026.11.0']);
  assert.ok(!JSON.stringify(data.tunnels).includes('198.51.100.7'), 'origin IPs never reach the view');
  assert.equal(data.tunnels.items[1].inactiveAt, Date.UTC(2026, 10, 27, 17));

  assert.deepEqual(data.pages.items.map(p => [p.name, p.status, p.stage, p.branch, p.accountId]),
    [['docs-site', 'failure', 'build', 'main', A2], ['landing', 'success', 'deploy', 'main', A2]]);
  assert.ok(!JSON.stringify(data.pages).includes('SECRET_LOOKING'), 'no environment variables reach the view');

  assert.equal(data.analytics.at, START);
  assert.equal(data.analytics.span, 72);
  const com = data.analytics.zones[Z.com];
  assert.equal(com.hours.length, 72);
  assert.equal(com.day.requests, com.hours.slice(-24).reduce((a, b) => a + b, 0), 'the last 24 hours');
  assert.equal(com.wide.requests, com.hours.reduce((a, b) => a + b, 0), 'all 72');
  assert.ok(com.day.cachedRequests > 0 && com.day.threats > 0 && com.day.bytes > 0);
  assert.equal(data.analytics.zones[Z.dev], null, 'a zone the reply leaves out has no analytics');
});

test('it only reads: GETs, and one GraphQL query per 10 zones that is never a mutation', async () => {
  const c = start({respond: cloudflare()});
  await c.settle();
  await c.advance(30 * 60 * 1000);
  const writes = c.requests.filter(r => r.method !== 'GET');
  assert.ok(writes.length > 0);
  for (const r of writes) {
    assert.equal(r.method, 'POST');
    assert.equal(r.url, API + 'graphql');
    const {query, ...rest} = JSON.parse(r.body);
    assert.deepEqual(rest, {});
    assert.match(query, /^query DashledgeTraffic \{/);
    assert.doesNotMatch(query, /mutation/i);
  }
  const first = JSON.parse(writes[0].body).query;
  for (const id of Object.values(Z)) assert.ok(first.includes('"' + id + '"'), 'every zone, at most 10 to a query');
  assert.match(first, /datetime_geq: "2026-11-24T20:00:00Z", datetime_lt: "2026-11-27T19:00:00Z"/);
  // Over 30 minutes: analytics every 5 minutes, tunnels every minute, zones every 2.
  assert.equal(writes.length, 7);
  assert.ok(c.requests.filter(r => r.url.includes('/cfd_tunnel')).length >= 60);
});

test('more than 10 zones split into queries of 10', async () => {
  const many = Array.from({length: 23}, (_, i) => ({...S('zones-page1.json').result[0], id: i.toString(16).padStart(32, 'a'), name: 'z' + i + '.example.com'}));
  const c = start({respond: cloudflare({zones: {json: {success: true, errors: [], result: many, result_info: {page: 1, total_pages: 1, total_count: 23}}}})});
  await c.settle();
  const queries = c.requests.filter(r => r.method === 'POST').map(r => (JSON.parse(r.body).query.match(/"[0-9a-f]{32}"/g) || []).length);
  assert.deepEqual(queries, [10, 10, 3]);
});

test('a plan that keeps less than 3 days falls back to 24 hours', async () => {
  const c = start({respond: cloudflare({graphql: (url, init) => ({json: S(JSON.parse(init.body).query.includes('limit: 74') ? 'graphql-too-old.json' : 'graphql-traffic-24h.json')})})});
  await c.settle();
  const data = c.last();
  assert.equal(data.analytics.span, 24);
  assert.equal(data.analytics.error, null);
  assert.equal(data.analytics.zones[Z.com].wide, null);
  assert.ok(data.analytics.zones[Z.com].day.requests > 0);
  const M = model();
  const rows = M.zoneRows(data, {...ALL, window: '72h'});
  assert.ok(rows.find(r => r.id === Z.com).requests, 'a 3-day placement shows the 24 hours there are');
});

test('a 3-day placement on a plan that keeps 24 hours says “in 24 h”, not “in 3 days”', async () => {
  const c = start({respond: cloudflare({graphql: (url, init) => ({json: S(JSON.parse(init.body).query.includes('limit: 74') ? 'graphql-too-old.json' : 'graphql-traffic-24h.json')})})});
  await c.settle();
  const M = model();
  const prefs = {...ALL, window: '72h'};
  const rows = M.zoneRows(c.last(), prefs);
  assert.ok(rows.filter(r => r.traffic === 'ready').every(r => r.span === 24), 'each row knows the span its figures cover');
  assert.match(M.stats(rows, []).find(s => / requests in /.test(s.text)).text, / requests in 24 h$/);
  const wide = start({respond: cloudflare()});
  await wide.settle();
  assert.match(M.stats(M.zoneRows(wide.last(), prefs), []).find(s => / requests in /.test(s.text)).text, / requests in 3 days$/);
  assert.match(M.stats(M.zoneRows(wide.last(), ALL), []).find(s => / requests in /.test(s.text)).text, / requests in 24 h$/);
});

test('a refused token reads “Token refused” with Check connection, never “Offline”', async () => {
  const M = model();
  const c = start({respond: cloudflare({zones: {status: 401, json: S('error-auth.json')}})});
  await c.settle();
  const f = M.freshness(c.last(), START);
  assert.deepEqual([f.kind, f.label, f.short, f.auth], ['stale', 'Token refused', 'Token refused', true]);
  // Refused after a good read: still named, not shown as merely old.
  let refuse = false;
  const d = start({respond: cloudflare({zones: url => (refuse ? {status: 401, json: S('error-auth.json')} : {json: S(url.includes('page=2') ? 'zones-page2.json' : 'zones-page1.json')})})});
  await d.settle();
  refuse = true;
  await d.advance(3 * 60 * 1000);
  const g = M.freshness(d.last(), START + 3 * 60 * 1000);
  assert.deepEqual([g.label, g.short, g.auth], ['Token refused', 'Token refused', true]);
  assert.match(g.note, /Last updated/);
  // Unreachable stays "Offline": it's a network problem.
  const u = start({respond: () => { throw new Error('ECONNREFUSED'); }});
  await u.settle();
  assert.equal(M.freshness(u.last(), START).short, 'Offline');
});

test('when one batch of zones’ traffic fails, the rest still show, and the section is stale with Retry', async () => {
  const many = Array.from({length: 23}, (_, i) => ({...S('zones-page1.json').result[0], id: i.toString(16).padStart(32, 'a'), name: 'z' + i + '.example.com'}));
  const group = S('graphql-traffic.json').data.viewer.zones[0].httpRequests1hGroups;
  const bad = many[12].id;
  let failing = false;
  // Each query is answered for the zones it names, except the batch with `bad` while failing.
  const graphql = (url, init) => {
    const tags = (JSON.parse(init.body).query.match(/"[0-9a-f]{32}"/g) || []).map(t => t.slice(1, -1));
    if (failing && tags.includes(bad)) return {status: 502, json: {success: false, errors: [{code: 10000, message: 'Bad gateway'}]}};
    return {json: {data: {viewer: {zones: tags.map(zoneTag => ({zoneTag, httpRequests1hGroups: group}))}}, errors: null}};
  };
  const c = start({respond: cloudflare({zones: {json: {success: true, errors: [], result: many, result_info: {page: 1, total_pages: 1, total_count: 23}}}, graphql})});
  await c.settle();
  const M = model();
  assert.equal(c.last().analytics.partialError, null);
  assert.ok(M.zoneRows(c.last(), ALL).every(r => r.traffic === 'ready'));

  // The next read loses the middle batch: its zones keep their last reading.
  failing = true;
  await c.advance(5 * 60 * 1000);
  let data = c.last();
  assert.equal(data.analytics.error, null, 'not a failed read: most zones were read');
  assert.deepEqual(data.analytics.partialError, {kind: 'unreachable', message: 'Cloudflare answered HTTP 502: Bad gateway'});
  assert.equal(data.analytics.at, START + 5 * 60 * 1000);
  assert.ok(M.zoneRows(data, ALL).every(r => r.traffic === 'ready'), 'the failed batch keeps its last reading');
  const now = data.analytics.at;
  const pane = M.paneState(data.analytics, now, M.MAX_AGE.analytics);
  assert.deepEqual([pane.kind, pane.stale, pane.partial], ['ready', true, true]);
  assert.match(pane.note, /Bad gateway/);
  const f = M.freshness(data, now);
  assert.deepEqual([f.kind, f.label, f.short], ['stale', 'Traffic incomplete', 'Retry']);

  // Without an earlier reading, those zones say their traffic didn't load, not that they have none.
  const fresh = start({respond: cloudflare({zones: {json: {success: true, errors: [], result: many, result_info: {page: 1, total_pages: 1, total_count: 23}}}, graphql})});
  await fresh.settle();
  data = fresh.last();
  const rows = M.zoneRows(data, ALL);
  assert.equal(rows.filter(r => r.traffic === 'failed').length, 10);
  assert.equal(rows.find(r => r.id === bad).traffic, 'failed');
  assert.equal(rows.filter(r => r.traffic === 'ready').length, 13);

  // Retry, with the batch back, clears it.
  failing = false;
  await fresh.command('refresh', {});
  await fresh.settle();
  data = fresh.last();
  assert.equal(data.analytics.partialError, null);
  assert.equal(M.freshness(data, data.analytics.at).kind, 'idle');
});

test('a zone the analytics don’t cover shows its status without traffic', async () => {
  const c = start({respond: cloudflare({graphql: {json: S('graphql-no-access.json')}})});
  await c.settle();
  const data = c.last();
  assert.equal(data.analytics.at, 0, 'nothing to show is a failure');
  assert.match(data.analytics.error.message, /does not have access to the path/);
  const M = model();
  // The zones still list; their traffic reads as loading until analytics answer.
  const rows = M.zoneRows(data, ALL);
  assert.equal(rows.length, 5);
  assert.ok(rows.every(r => r.traffic === 'loading'));
  // With analytics for one zone and not another, the other is unavailable.
  const partial = {...data, analytics: {at: START, span: 24, zones: {[Z.com]: {hours: [5], day: {requests: 5, cachedRequests: 1, bytes: 10, cachedBytes: 0, threats: 0}, wide: null}, [Z.net]: null}}};
  const r = M.zoneRows(partial, ALL);
  assert.equal(r.find(x => x.id === Z.com).traffic, 'ready');
  assert.equal(r.find(x => x.id === Z.net).traffic, 'unavailable');
  assert.equal(r.find(x => x.id === Z.io).traffic, 'none', 'a pending zone has no traffic yet');
  assert.equal(M.freshness(data, START).label, 'Traffic unavailable');
});

test('a token without Tunnel or Pages permission still shows zones', async () => {
  const denied = {status: 403, json: S('error-denied.json')};
  const c = start({respond: cloudflare({tunnels: denied, pages: denied, accounts: denied})});
  await c.settle();
  const data = c.last();
  assert.equal(data.zones.at, START);
  assert.equal(data.zones.accountsError.kind, 'denied');
  assert.deepEqual(data.zones.accounts, [], 'accounts come from the zones instead');
  assert.equal(data.name, 'Example Account');
  assert.deepEqual([data.tunnels.denied, data.tunnels.error, data.pages.denied], [true, null, true]);
  // Tunnels were asked for each account the zones name.
  assert.equal(new Set(c.requests.filter(r => r.url.includes('/cfd_tunnel')).map(r => r.url)).size, 2);
  const M = model();
  assert.deepEqual(M.paneState(data.tunnels, START, M.MAX_AGE.tunnels), {kind: 'denied'});
  assert.equal(M.offers(data).accounts.length, 2);
  // A denied section is asked again only every half hour.
  const before = c.requests.filter(r => r.url.includes('/cfd_tunnel')).length;
  await c.advance(10 * 60 * 1000);
  assert.equal(c.requests.filter(r => r.url.includes('/cfd_tunnel')).length, before);
});

test('a refused token is told apart from a missing permission, an unreachable API and a page that isn’t Cloudflare', async () => {
  const M = model();
  const cases = [
    [{status: 401, json: S('error-auth.json')}, 'auth', 'Cloudflare refused the API token: Invalid access token'],
    [{status: 400, json: {success: false, errors: [{code: 6003, message: 'Invalid request headers'}], result: null}}, 'auth', 'Cloudflare refused the API token: Invalid request headers'],
    [{status: 403, json: S('error-denied.json')}, 'auth', 'The API token can’t list zones. Give it Zone → Zone → Read.'],
    [{status: 429, json: S('error-rate.json')}, 'rate', 'Cloudflare asked Dashledge to slow down (HTTP 429).'],
    [{status: 503, text: 'Service Unavailable'}, 'unreachable', 'Cloudflare answered HTTP 503.'],
    [() => { throw new Error('getaddrinfo ENOTFOUND'); }, 'unreachable', 'Cloudflare didn’t answer. getaddrinfo ENOTFOUND'],
    [{status: 200, text: '<html>Sign in</html>'}, 'format', 'The address answered with something that isn’t Cloudflare’s API. Use https://api.cloudflare.com/.'],
  ];
  for (const [reply, kind, message] of cases) {
    const c = start({respond: cloudflare({zones: reply})});
    await c.settle();
    const data = c.last();
    assert.deepEqual(data.zones.error, {kind, message}, message);
    assert.equal(data.zones.at, 0);
    const s = M.paneState(data.zones, START, M.MAX_AGE.zones);
    assert.deepEqual([s.kind, s.auth], ['failed', kind === 'auth']);
    assert.equal(c.requests.filter(r => r.url.includes('cfd_tunnel') || r.method === 'POST').length, 0, 'nothing else is read before the zones');
  }
});

test('a failed refresh keeps the last data, marked stale, and Retry reads again at once', async () => {
  let down = false;
  const c = start({respond: cloudflare({zones: url => (down ? {status: 502, text: ''} : {json: S(url.includes('page=2') ? 'zones-page2.json' : 'zones-page1.json')})})});
  await c.settle();
  down = true;
  await c.advance(2 * 60 * 1000);
  const data = c.last();
  assert.equal(data.zones.items.length, 5, 'the last good zones stay');
  assert.equal(data.zones.error.message, 'Cloudflare answered HTTP 502.');
  const M = model();
  const now = START + 2 * 60 * 1000;
  assert.equal(M.paneState(data.zones, now, M.MAX_AGE.zones).stale, true);
  const f = M.freshness(data, now);
  assert.deepEqual([f.kind, f.label], ['stale', 'Updated 2 min ago']);

  down = false;
  const before = c.requests.length;
  assert.deepEqual(await c.command('refresh', {}), {ok: true});
  await c.settle();
  assert.ok(c.requests.length > before);
  assert.equal(c.last().zones.error, null);
  assert.equal(M.freshness(c.last(), now).kind, 'idle');
});

test('after a restart the stored reading shows at once, stale until Cloudflare answers', async () => {
  const storage = {};
  const first = start({respond: cloudflare(), storage});
  await first.settle();
  assert.ok(storage.last);

  const later = START + 3 * 60 * 60 * 1000;
  const second = loadConnector('cloudflare', {connections, start: later, storage, respond: () => { throw new Error('offline'); }});
  const shown = second.emitted[0];
  assert.equal(shown.zones.items.length, 5);
  assert.equal(shown.tunnels.items.length, 4);
  assert.equal(shown.analytics.zones[Z.com].hours.length, 72);
  const M = model();
  assert.equal(M.freshness(shown, later).kind, 'stale');
  assert.equal(M.freshness(shown, later).label, 'Updated 3 hours ago');
  await second.settle();
  assert.equal(second.last().zones.error.kind, 'unreachable');
  assert.equal(second.last().zones.items.length, 5, 'still the stored zones');
});

test('without a connection it says so and reads nothing', async () => {
  const c = loadConnector('cloudflare', {connections: [], start: START});
  await c.settle();
  assert.equal(c.last().connected, false);
  assert.equal(c.requests.length, 0);
});

test('the view puts zones and tunnels in trouble first and links each to its dashboard page', async () => {
  const c = start({respond: cloudflare()});
  await c.settle();
  const data = c.last();
  const M = model();
  const zones = M.zoneRows(data, ALL);
  assert.deepEqual(zones.map(z => [z.name, z.tone, z.label]), [
    ['old.example.dev', 'failed', 'Moved'],
    ['blog.example.org', 'warning', 'Paused'],
    ['new.example.io', 'warning', 'Pending'],
    ['example.com', 'ok', 'Active'],
    ['example.net', 'ok', 'Active'],
  ], 'problems, then the busiest zone');
  const com = zones.find(z => z.name === 'example.com');
  assert.equal(com.url, 'https://dash.cloudflare.com/' + A1 + '/example.com');
  assert.match(com.requests, /^\d+(\.\d)?k$/);
  assert.equal(com.cached, '64%');
  assert.equal(com.hours.length, 24);
  assert.equal(M.zoneRows(data, {...ALL, window: '72h'}).find(z => z.name === 'example.com').hours.length, 72);

  const tunnels = M.tunnelRows(data, ALL, START);
  assert.deepEqual(tunnels.map(t => [t.kind, t.name, t.tone, t.label]), [
    ['tunnel', 'nas', 'failed', 'Down'],
    ['pages', 'docs-site', 'failed', 'Build failed'],
    ['tunnel', 'office', 'warning', 'Degraded'],
    ['tunnel', 'home-lab', 'ok', 'Healthy'],
    ['tunnel', 'spare', 'muted', 'Inactive'],
  ], 'a tunnel that never ran is not down; a successful Pages build is not listed');
  assert.equal(tunnels[0].detail, 'No connections for 2 h');
  assert.equal(tunnels[3].detail, '4 connections · AMS01, FRA08, AMS06, FRA15');
  assert.equal(tunnels[0].url, 'https://one.dash.cloudflare.com/' + A1 + '/networks/tunnels');
  assert.equal(tunnels[1].url, 'https://dash.cloudflare.com/' + A2 + '/pages/view/docs-site');

  const stats = M.stats(zones, tunnels, ALL);
  assert.deepEqual(stats.slice(0, 5).map(s => [s.text, s.tone]), [
    ['1 tunnel down', 'failed'], ['1 tunnel degraded', 'warning'], ['1 Pages build failed', 'failed'], ['3 zones need attention', 'warning'], ['5 zones', undefined],
  ]);
  assert.match(stats[5].text, / requests in 24 h$/);
  assert.ok(stats.filter(s => s.traffic).length === 2, 'the traffic figures are marked, so the full Edge can leave them to the overview');

  // The Analytics overview adds up the zones whose traffic is in, hour by hour.
  const o = M.overview(zones);
  const measured = zones.filter(z => z.traffic === 'ready');
  assert.equal(o.zones, measured.length);
  assert.equal(o.requests, M.count(measured.reduce((n, z) => n + z.requestsValue, 0)));
  assert.equal(o.cached, M.percent(measured.reduce((n, z) => n + z.cachedValue, 0), measured.reduce((n, z) => n + z.requestsValue, 0)));
  assert.equal(o.served, M.bytes(measured.reduce((n, z) => n + z.bytesValue, 0)));
  assert.equal(o.hours.length, 24);
  assert.equal(o.hours.at(-1), measured.reduce((n, z) => n + z.hours.at(-1), 0));
  assert.equal(M.overview(zones.filter(z => z.traffic !== 'ready')), null, 'no measured zone, no overview');
  assert.equal(M.firstPane('auto', tunnels), 'tunnels', 'a small placement opens where the trouble is');
  assert.equal(M.firstPane('auto', tunnels.filter(t => t.tone === 'ok')), 'zones');
});

test('settings filter by account and zone, and offer what the token sees', async () => {
  const c = start({respond: cloudflare()});
  await c.settle();
  const data = c.last();
  const M = model();
  const side = {...ALL, accounts: [A2]};
  assert.deepEqual(M.zoneRows(data, side).map(z => z.name), ['old.example.dev', 'blog.example.org']);
  assert.deepEqual(M.tunnelRows(data, side, START).map(t => t.name), ['docs-site'], 'only that account’s tunnels and Pages');
  assert.deepEqual(M.zoneRows(data, {...ALL, zones: [Z.net]}).map(z => z.name), ['example.net']);
  assert.deepEqual(M.zoneRows(data, {...ALL, zones: ['ffffffffffffffffffffffffffffffff']}), [], 'a saved zone that is gone shows the empty state');

  const o = M.offers(data);
  assert.deepEqual(o.accounts, [{value: A1, label: 'Example Account', detail: '3 zones'}, {value: A2, label: 'Side Projects', detail: '2 zones'}]);
  assert.deepEqual(o.zones.map(z => z.label), ['blog.example.org', 'example.com', 'example.net', 'new.example.io', 'old.example.dev']);
  for (const opt of [...o.accounts, ...o.zones]) assert.match(opt.value, /^[A-Za-z0-9._:@/-]{1,128}$/);

  assert.deepEqual(M.settings({}), ALL);
  assert.deepEqual(M.settings({accounts: [A1], zones: [], window: '72h', first: 'tunnels'}), {accounts: [A1], zones: ['*'], window: '72h', first: 'tunnels', appearance: 'auto'});
  assert.equal(M.settings({appearance: 'light'}).appearance, 'light');
  assert.equal(M.settings({appearance: 'sepia'}).appearance, 'auto');
});

test('Appearance picks light or dark, and Automatic follows Dashledge', () => {
  const M = model();
  assert.equal(M.mode(M.settings({}), {mode: 'light'}), 'light');
  assert.equal(M.mode(M.settings({}), {mode: 'dark'}), 'dark');
  assert.equal(M.mode(M.settings({}), null), 'dark');
  assert.equal(M.mode(M.settings({appearance: 'light'}), {mode: 'dark'}), 'light');
  assert.equal(M.mode(M.settings({appearance: 'dark'}), {mode: 'light'}), 'dark');
});

test('dashboard links take only names and IDs Cloudflare could have sent', () => {
  const M = model();
  assert.equal(M.zoneUrl(A1, 'Example.COM'), 'https://dash.cloudflare.com/' + A1 + '/example.com');
  assert.equal(M.zoneUrl(A1, '../settings'), '');
  assert.equal(M.zoneUrl('not-an-id', 'example.com'), '');
  assert.equal(M.pagesUrl(A1, 'a/b'), '');
  assert.equal(M.tunnelsUrl('x'), '');
});

test('numbers and the hourly bars', () => {
  const M = model();
  assert.deepEqual([M.count(845), M.count(12345), M.count(1250000), M.count(0)], ['845', '12.3k', '1.3M', '0']);
  assert.deepEqual([M.bytes(0), M.bytes(1234), M.bytes(5.2e9)], ['0 B', '1.2 KB', '5.2 GB']);
  assert.deepEqual([M.percent(64, 100), M.percent(0, 0)], ['64%', '–']);
  assert.equal(M.sparkPath([0, 0], 120, 32), '');
  assert.equal(M.sparkPath([1, 2], 100, 10), 'M0.00 10h35.00v-5.00h-35.00zM50.00 10h35.00v-10.00h-35.00z');
});
