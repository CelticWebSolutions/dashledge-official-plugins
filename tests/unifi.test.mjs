import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

// Every reply in tests/unifi/ was written from Ubiquiti's official integration API
// documents (see tests/unifi/SOURCES.md), because no UniFi console was at hand.
const info = sample('unifi', 'info.json');
const sites = sample('unifi', 'sites.json');
const devices = sample('unifi', 'devices.json');
const devices93 = sample('unifi', 'devices-9.3.json');
const details = sample('unifi', 'device-details.json');
const statsGateway = sample('unifi', 'stats-gateway.json');
const statsSwitch = sample('unifi', 'stats-switch.json');
const statsAp = sample('unifi', 'stats-ap.json');
const clients = sample('unifi', 'clients.json');

const ADDRESS = 'https://192.0.2.1/';
const API = ADDRESS + 'proxy/network/integration/v1/';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 10, 27, 19);
const SITE = sites.data[0].id, SITE2 = sites.data[1].id;
const GW = devices.data[0].id, SW2 = devices.data[2].id, AP1 = devices.data[3].id, AP3 = devices.data[5].id, AP4 = devices.data[6].id;

// Replies by route. `o` replaces one route's reply by name; a function is called.
const unifi = (o = {}) => (url, init) => {
  assert.equal(init?.method || 'GET', 'GET', 'only GETs');
  assert.ok(!url.includes('/actions'), 'never an actions route');
  const route = url.slice(API.length).split('?')[0];
  const pick = (name, reply) => (o[name] === undefined ? reply : typeof o[name] === 'function' ? o[name](url) : o[name]);
  let m;
  if (route === 'info') return pick('info', {json: info});
  if (route === 'sites') return pick('sites', {json: sites});
  if ((m = route.match(/^sites\/([^/]+)\/devices$/))) return pick('devices', {json: m[1] === SITE ? devices : {...devices, data: [], count: 0, totalCount: 0}});
  if ((m = route.match(/^sites\/([^/]+)\/clients$/))) return pick('clients', {json: clients});
  if ((m = route.match(/^sites\/[^/]+\/devices\/([^/]+)\/statistics\/latest$/))) {
    const kind = devices.data.find(d => d.id === m[1]);
    const reply = {json: kind?.features.includes('gateway') ? statsGateway : kind?.features.includes('accessPoint') ? statsAp : statsSwitch};
    return pick(m[1] === GW ? 'gateway' : 'stats', reply);
  }
  if ((m = route.match(/^sites\/[^/]+\/devices\/([^/]+)$/))) return pick('details', {json: {...details, id: m[1], firmwareUpdatable: m[1] === SW2}});
  return {status: 404};
};

const start = (options = {}) => loadConnector('unifi', {connections, start: START, ...options});
const routes = c => c.requests.map(r => r.url.slice(API.length).split('?')[0]);
const count = (c, pattern) => routes(c).filter(r => pattern.test(r)).length;

function model() {
  const {UnifiModel: m} = loadViewScript('unifi', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));
}

test('the manifest asks for an X-API-KEY connection, a site setting and one command, and nothing else', () => {
  const m = manifest('unifi');
  assert.deepEqual(m.sources.auth, {header: 'X-API-KEY'});
  assert.deepEqual(m.sources.test, ['proxy/network/integration/v1/sites']);
  assert.deepEqual(m.permissions, ['settings', 'settings.choices', 'ui']);
  assert.deepEqual(m.connector.commands, ['watch']);
  assert.equal(m.connector.hosts, undefined, 'no host besides the connection');
  assert.equal(m.actions, undefined, 'no actions: it changes nothing on the console');
  assert.ok(m.description.length <= 140);
  assert.equal(m.minAppVersion, '0.11.0', 'the CA certificate field on plugin connections shipped in 0.11.0');
});

test('the first site’s devices, clients and statistics arrive in one object, read with GETs only', async () => {
  const c = start({respond: unifi()});
  await c.settle();
  for (const r of c.requests) assert.ok(r.url.startsWith(API), 'only the integration API: ' + r.url);
  const data = c.last();
  assert.equal(data.connected, true);
  assert.equal(data.info.version, '10.0.162');
  assert.deepEqual(data.sites.items, [{id: SITE, name: 'Default'}, {id: SITE2, name: 'Workshop'}]);
  assert.deepEqual(Object.keys(data.detail), [SITE], 'before any view asks, only the first site');
  const site = data.detail[SITE];
  assert.equal(site.devices.items.length, 7);
  const gw = site.devices.items.find(d => d.id === GW);
  assert.deepEqual(gw, {id: GW, name: 'Cloud Gateway', model: 'UCG-Ultra', kind: 'gateway', state: 'ONLINE', firmware: '4.1.13', updatable: false});
  for (const d of site.devices.items) assert.ok(!('macAddress' in d) && !('ipAddress' in d), 'no MAC or IP addresses reach the view');
  assert.deepEqual(site.clients, {wired: 4, wireless: 5, vpn: 1, total: 10, partial: false, perDevice: {[AP1]: 3, [devices.data[4].id]: 2}, at: START, error: null});
  assert.deepEqual(site.stats[GW], {at: START, error: null, uptime: 1123200 + 4 * 3600, cpu: 12.4, memory: 58.1, rx: 412700000, tx: 18400000,
    history: [[START, 412700000, 18400000]]});
  assert.equal(site.stats[AP1].history, undefined, 'only the gateway keeps a throughput history');
  assert.equal(site.stats[AP3], undefined, 'an offline device’s statistics aren’t asked for');
  assert.equal(site.stats[AP4], undefined, 'nor an updating one’s');
  assert.equal(count(c, /\/statistics\/latest$/), 5, 'the five online devices');
  assert.equal(count(c, /^sites\/[^/]+\/devices\/[^/]+$/), 0, 'the list has firmware, so no details are read');
  assert.ok(c.requests.every(r => r.method === 'GET'));
});

test('a console listed with only switching, like a UDM Pro Max on Network 11.1, is still the gateway', async () => {
  const udm = {...devices.data[0], name: 'Dream Machine', model: 'UDM Pro Max', features: ['switching']};
  const c = start({respond: unifi({devices: {json: {...devices, data: [udm, ...devices.data.slice(1)]}}})});
  await c.settle();
  const site = c.last().detail[SITE];
  assert.equal(site.devices.items.find(d => d.id === GW).kind, 'gateway');
  assert.equal(site.devices.items.filter(d => d.kind === 'gateway').length, 1, 'switches stay switches');
  assert.equal(site.stats[GW].rx, 412700000, 'its uplink rates are read as the internet');
  assert.deepEqual(site.stats[GW].history, [[START, 412700000, 18400000]]);
  for (const model of ['UCK-G2-Plus', 'USW-Pro-24', 'U6-Pro', 'UXBSDM']) {
    const other = {...devices.data[1], model, features: ['switching']};
    const d = start({respond: unifi({devices: {json: {...devices, data: [other]}}})});
    await d.settle();
    assert.notEqual(d.last().detail[SITE].devices.items[0].kind, 'gateway', model + ' isn’t a gateway');
  }
});

test('the view model puts the internet first, then problems and the client split', async () => {
  const c = start({respond: unifi()});
  await c.settle();
  const site = c.last().detail[SITE];
  const M = model();
  const w = M.wan(site, START);
  assert.deepEqual([w.kind, w.label, w.down, w.up], ['online', 'Online', {value: '413', unit: 'Mbps'}, {value: '18', unit: 'Mbps'}]);
  assert.deepEqual(w.gateway, {name: 'Cloud Gateway', model: 'UCG-Ultra', uptime: '13 d 4 h', cpu: '12%', memory: '58%'});
  const rows = M.deviceRows(site, START);
  assert.deepEqual(rows.map(r => [r.name, r.flag]), [
    ['Garage AP', 'offline'], ['Rack Switch', 'update'], ['Cloud Gateway', ''], ['Office Switch', ''], ['Living Room AP', ''], ['Patio AP', ''], ['Upstairs AP', ''],
  ]);
  assert.equal(rows[1].note, 'Update available · now 7.0.50');
  assert.equal(rows.find(r => r.name === 'Living Room AP').clientsText, '3 clients');
  assert.equal(rows.find(r => r.name === 'Patio AP').tone, 'busy', 'updating isn’t a problem');
  assert.equal(rows.find(r => r.name === 'Living Room AP').detail, 'U6-Pro · Up 3 d 12 h · CPU 3% · Mem 68%');
  const n = M.counts(site, rows);
  assert.deepEqual([n.devices, n.online, n.offline, n.updates, n.wired, n.wireless, n.vpn, n.clients], [7, 5, 1, 1, 4, 5, 1, 10]);
  assert.deepEqual(M.summary(n).map(s => s.text), ['5 of 7 online', '1 offline', '1 update']);
  assert.deepEqual(M.problems(rows).map(r => r.name), ['Garage AP', 'Rack Switch']);
  assert.deepEqual(M.freshness(site, START), {kind: 'live', label: 'Live', note: ''});
  assert.deepEqual(M.offer(c.last().sites), [{value: SITE, label: 'Default'}, {value: SITE2, label: 'Workshop'}]);
  assert.equal(M.siteLabel(c.last().sites, c.last().sites.items[0]), 'Default', 'two sites, so the name says which');
});

test('rates read as bits per second, with room for a steady reading', () => {
  const M = model();
  assert.deepEqual(M.rate(0), {value: '0', unit: 'Mbps'});
  assert.deepEqual(M.rate(512_000), {value: '0.5', unit: 'Mbps'});
  assert.deepEqual(M.rate(9_400_000), {value: '9.4', unit: 'Mbps'});
  assert.deepEqual(M.rate(940_000_000), {value: '940', unit: 'Mbps'});
  assert.deepEqual(M.rate(2_350_000_000), {value: '2.4', unit: 'Gbps'});
  assert.deepEqual(M.rate(null), {value: '–', unit: 'Mbps'});
});

test('Network 9.3’s device list without firmware is completed from device details, read rarely', async () => {
  const c = start({respond: unifi({devices: {json: devices93}})});
  await c.settle();
  await c.advance(2000);
  const items = c.last().detail[SITE].devices.items;
  assert.equal(items.find(d => d.id === SW2).updatable, true);
  assert.equal(items.find(d => d.id === SW2).firmware, '7.0.50');
  assert.equal(items.find(d => d.id === GW).updatable, false);
  assert.equal(items.find(d => d.id === AP3).updatable, null, 'an offline device’s details aren’t read');
  const reads = count(c, /^sites\/[^/]+\/devices\/[^/]+$/);
  assert.equal(reads, 5);
  await c.advance(60 * 1000);
  assert.equal(count(c, /^sites\/[^/]+\/devices\/[^/]+$/), reads, 'details wait 30 minutes');
  assert.equal(c.last().detail[SITE].devices.items.find(d => d.id === SW2).updatable, true, 'a relisted device keeps what details said');
  const M = model();
  assert.equal(M.deviceRows(c.last().detail[SITE], c.clock.now).find(r => r.id === SW2).flag, 'update');
});

test('more than 200 clients are read page by page', async () => {
  const many = Array.from({length: 450}, (_, i) => ({...clients.data[i % 9], id: `9${String(i).padStart(7, '0')}-1111-4222-8333-444455556666`}));
  const offsets = [];
  const c = start({respond: unifi({clients: url => {
    const q = new URL(url).searchParams, offset = Number(q.get('offset')), limit = Number(q.get('limit'));
    offsets.push(offset);
    assert.equal(limit, 200);
    const data = many.slice(offset, offset + limit);
    return {json: {offset, limit, count: data.length, totalCount: many.length, data}};
  }})});
  await c.settle();
  assert.deepEqual(offsets, [0, 200, 400]);
  const cl = c.last().detail[SITE].clients;
  assert.equal(cl.wired + cl.wireless, 450);
  assert.equal(cl.total, 450);
  assert.equal(cl.partial, false);
});

test('before the first reply the view hears it’s loading', async () => {
  const c = start({respond: unifi()});
  const first = c.emitted[0];
  assert.deepEqual([first.connected, first.sites.at, first.sites.error], [true, 0, null]);
  const M = model();
  assert.deepEqual(M.paneState(first.sites, START, M.MAX_AGE.sites), {kind: 'loading'});
  assert.equal(M.wan(undefined, START).kind, 'loading');
  await c.settle();
});

test('a site with no devices or clients is ready and empty, with no gateway to measure', async () => {
  const c = start({respond: unifi({devices: {json: {offset: 0, limit: 200, count: 0, totalCount: 0, data: []}}, clients: {json: {offset: 0, limit: 200, count: 0, totalCount: 0, data: []}}})});
  await c.settle();
  const site = c.last().detail[SITE];
  const M = model();
  assert.deepEqual(M.paneState(site.devices, START, M.MAX_AGE.devices), {kind: 'ready', stale: false, note: '', auth: false});
  assert.deepEqual(M.deviceRows(site, START), []);
  assert.equal(M.wan(site, START).kind, 'none');
  assert.deepEqual(M.summary(M.counts(site, [])).map(s => s.text), ['No devices']);
});

test('an offline gateway reads as the internet being down', () => {
  const M = model();
  const site = {devices: {at: START, items: [{id: GW, name: 'Cloud Gateway', model: 'UCG-Ultra', kind: 'gateway', state: 'OFFLINE', firmware: '', updatable: false}]}, stats: {}};
  const w = M.wan(site, START);
  assert.deepEqual([w.kind, w.label, w.down.value], ['offline', 'Offline', '–']);
  assert.match(w.note, /internet is likely down/);
});

test('a refused key, a missing API, a sign-in page and no answer are told apart', async () => {
  const M = model();
  const cases = [
    [{status: 401, text: ''}, 'auth', 'UniFi refused the API key (HTTP 401).'],
    [{status: 404, text: 'Not Found'}, 'missing', 'This address has no UniFi Network integration API. Use the console’s own address, with UniFi Network running on it.'],
    [{status: 200, text: '<!doctype html><title>UniFi OS</title>'}, 'format', 'The address answered with something that isn’t the UniFi Network API, such as a sign-in page. Check the address.'],
    [() => { throw new Error('certificate not trusted'); }, 'unreachable', 'The console didn’t answer. certificate not trusted'],
    [{status: 502, text: 'Bad Gateway'}, 'unreachable', 'The console answered HTTP 502.'],
  ];
  for (const [reply, kind, message] of cases) {
    const c = start({respond: unifi({info: reply, sites: reply})});
    await c.settle();
    const data = c.last();
    assert.deepEqual(data.sites.error, {kind, message}, kind);
    assert.deepEqual(M.paneState(data.sites, START, M.MAX_AGE.sites), {kind: 'failed', error: message, auth: kind === 'auth'});
    assert.deepEqual(data.detail, {}, 'no site is read without the sites');
  }
});

test('one device’s statistics failing leaves the rest, and the gateway’s rates go stale on their own', async () => {
  let gatewayFails = false;
  const c = start({respond: unifi({
    stats: url => (url.includes(AP1) ? {status: 500} : undefined) ?? {json: statsSwitch},
    gateway: () => (gatewayFails ? {status: 500} : {json: statsGateway}),
  })});
  await c.settle();
  let site = c.last().detail[SITE];
  assert.deepEqual(site.stats[AP1].error, {kind: 'unreachable', message: 'The console answered HTTP 500.'});
  assert.equal(site.devices.error, null);
  const M = model();
  const ap = M.deviceRows(site, START).find(r => r.id === AP1);
  assert.deepEqual([ap.uptime, ap.detail, ap.clientsText], ['', 'U6-Pro', '3 clients'], 'no figures, but still listed');
  gatewayFails = true;
  await c.advance(70 * 1000);
  site = c.last().detail[SITE];
  assert.equal(site.devices.error, null, 'the device list stays fresh');
  const w = M.wan(site, c.clock.now);
  assert.equal(w.kind, 'stale');
  assert.equal(w.down.value, '413', 'the last rates stay, marked stale');
  assert.match(w.note, /^Rates from 1 min ago · The console answered HTTP 500\.$/);
  assert.equal(M.freshness(site, c.clock.now).kind, 'live', 'the header follows devices and clients');
});

test('a failed refresh keeps the last devices as stale, backs off, and watch with refresh reads at once', async () => {
  let failing = false;
  const c = start({respond: unifi({devices: () => (failing ? {status: 503} : {json: devices})})});
  await c.settle();
  failing = true;
  await c.advance(30 * 1000);
  let site = c.last().detail[SITE];
  assert.deepEqual(site.devices.error, {kind: 'unreachable', message: 'The console answered HTTP 503.'});
  assert.equal(site.devices.items.length, 7, 'the last good list stays');
  const M = model();
  assert.equal(M.freshness(site, c.clock.now).kind, 'stale');
  const reads = () => count(c, /^sites\/[^/]+\/devices$/);
  const tries = reads();
  await c.advance(5 * 1000);
  assert.equal(reads(), tries, 'no retry within 10 seconds');
  failing = false;
  assert.deepEqual(await c.command('watch', {site: '', refresh: true}), {ok: true});
  await c.settle();
  assert.equal(reads(), tries + 1, 'Retry reads at once');
  site = c.last().detail[SITE];
  assert.equal(site.devices.error, null);
  assert.equal(M.freshness(site, c.clock.now).kind, 'live');
});

test('a view’s chosen site is read too, and forgotten when nobody asks for it', async () => {
  const c = start({respond: unifi()});
  await c.settle();
  await c.command('watch', {site: SITE2});
  await c.settle();
  assert.deepEqual(Object.keys(c.last().detail).sort(), [SITE, SITE2].sort());
  assert.deepEqual(c.last().detail[SITE2].devices.items, []);
  assert.ok(routes(c).includes('sites/' + SITE2 + '/clients'));
  await c.advance(11 * 60 * 1000);
  assert.deepEqual(Object.keys(c.last().detail), [], 'with no view asking, the first site is forgotten too');
  const M = model();
  assert.deepEqual(M.chooseSite(c.last().sites, '00000000-0000-4000-8000-000000000000'), {site: null, missing: true});
  // A site ID that isn't a UUID never reaches a path.
  await c.command('watch', {site: '../../info'});
  await c.settle();
  assert.ok(routes(c).every(r => !r.includes('..')));
});

test('after a restart the last data shows at once, marked stale until the console answers', async () => {
  const storage = {};
  const first = start({respond: unifi(), storage});
  await first.settle();
  assert.ok(storage.last, 'the last good data is stored');
  const later = START + 20 * 60 * 1000;
  const c = loadConnector('unifi', {connections, storage, start: later, respond: () => new Promise(() => {})});
  const data = c.emitted[0];
  const site = data.detail[SITE];
  assert.equal(site.devices.items.length, 7);
  assert.equal(site.clients.wireless, 5);
  const M = model();
  assert.equal(M.freshness(site, later).kind, 'stale');
  assert.equal(M.freshness(site, later).label, 'Updated 20 min ago');
  assert.equal(M.wan(site, later).kind, 'stale', 'old rates are marked stale');
});

test('the gateway keeps 15 minutes of rates for the throughput line, bounded, and failed reads add nothing', async () => {
  let fails = false, n = 0;
  const c = start({respond: unifi({gateway: () => (fails ? {status: 500} : {json: {...statsGateway, uplink: {rxRateBps: 1e8 + 1e6 * (n++ % 7), txRateBps: 2e7}}})})});
  await c.settle();
  for (let t = 0; t < 20; t += 2) {
    await c.command('watch', {site: ''});
    await c.advance(2 * 60 * 1000);
  }
  let h = c.last().detail[SITE].stats[GW].history;
  assert.ok(h.length >= 80 && h.length <= 90, 'at most 90 samples: ' + h.length);
  assert.ok(c.clock.now - h[0][0] <= 15 * 60 * 1000, 'none older than 15 minutes');
  assert.ok(h.every((x, i) => i === 0 || x[0] > h[i - 1][0]), 'oldest first');
  const before = h.length, last = h.at(-1)[0];
  fails = true;
  await c.advance(60 * 1000);
  h = c.last().detail[SITE].stats[GW].history;
  assert.equal(h.at(-1)[0], last, 'a failed read adds no sample');
  assert.ok(h.length <= before);
  const M = model();
  const line = M.sparkline(h, c.clock.now, 300, 100);
  assert.match(line.down, /^M[\d. ,ML-]+$/, 'a path for download');
  assert.match(line.up, /^M/, 'and for upload');
  assert.equal(M.sparkline([], c.clock.now, 300, 100).down, '', 'no samples, no line');
});

test('a restart days later doesn’t draw an old throughput line as if it were live', async () => {
  const storage = {};
  const first = start({respond: unifi(), storage});
  await first.settle();
  const later = START + 3 * 24 * 3600 * 1000;
  const c = loadConnector('unifi', {connections, storage, start: later, respond: () => new Promise(() => {})});
  assert.deepEqual(c.emitted[0].detail[SITE].stats[GW].history, []);
});

test('appearance follows Dashledge’s theme unless the placement chooses light or dark', () => {
  const M = model();
  const setting = manifest('unifi').settings.find(s => s.id === 'appearance');
  assert.deepEqual([setting.type, setting.default, setting.options.map(o => o.value)], ['choice', 'auto', ['auto', 'light', 'dark']]);
  assert.equal(M.settings({}).appearance, 'auto');
  assert.equal(M.settings({appearance: 'neon'}).appearance, 'auto', 'an unknown value falls back');
  assert.deepEqual(['auto', 'light', 'dark'].map(a => M.mode(a, 'dark')), ['dark', 'light', 'dark']);
  assert.deepEqual(['auto', 'light', 'dark'].map(a => M.mode(a, 'light')), ['light', 'light', 'dark']);
  assert.equal(M.mode('auto', undefined), 'light', 'UniFi’s own default is light');
});

test('the client ring, the busiest access points and the chart’s round scale', async () => {
  const M = model();
  const arcs = M.ring({wireless: 5, wired: 4, vpn: 1});
  assert.deepEqual(arcs.map(a => a.kind), ['wireless', 'wired', 'vpn']);
  assert.deepEqual(arcs.map(a => a.offset), [0, -50, -90]);
  assert.ok(Math.abs(arcs.reduce((t, a) => t + a.length, 0) - (100 - 3 * 1.2)) < 0.05, 'arcs and gaps make the circle');
  assert.deepEqual(M.ring({wireless: 3, wired: 0, vpn: 0}), [{kind: 'wireless', count: 3, length: 100, offset: 0}], 'one kind is a whole ring');
  assert.deepEqual(M.ring({}), []);
  assert.deepEqual([M.niceTop(684e6), M.niceTop(90e6), M.niceTop(0)], [1e9, 1e8, 0]);
  assert.equal(M.niceTop(450e6), 5e8);
  const c = start({respond: unifi()});
  await c.settle();
  const rows = M.deviceRows(c.last().detail[SITE], START);
  assert.deepEqual(M.busiestAps(rows).map(r => [r.name, r.clients]), [['Living Room AP', 3], ['Upstairs AP', 2]], 'online APs only, busiest first');
  const h = [[START - 20e3, 100e6, 10e6], [START - 10e3, 300e6, 20e6], [START, 200e6, 30e6]];
  const up = M.sparkline(h, START, 300, 100, 'up');
  assert.equal(up.down, '', 'upload only');
  assert.equal(up.top, 5e7, 'scaled to upload’s own peak');
  assert.equal(M.sparkline(h, START, 300, 100).top, 5e8);
});

test('without a connection it says so and reads nothing', async () => {
  const c = loadConnector('unifi', {connections: [], respond: unifi()});
  await c.settle();
  assert.equal(c.last().connected, false);
  assert.equal(c.requests.length, 0);
});

test('a placement that watches another site lets the first site go after 10 minutes', async () => {
  const c = start({respond: unifi()});
  await c.settle();
  const reads = id => routes(c).filter(r => r.startsWith('sites/' + id + '/')).length;
  // The view on screen repeats its watch for site B every 2 minutes.
  for (let t = 0; t < 12; t += 2) {
    await c.command('watch', {site: SITE2});
    await c.advance(2 * 60 * 1000);
  }
  await c.command('watch', {site: SITE2});
  await c.settle();
  assert.deepEqual(Object.keys(c.last().detail), [SITE2], 'only the site a view asks for');
  const a = reads(SITE), b = reads(SITE2);
  for (let t = 0; t < 4; t += 2) {
    await c.command('watch', {site: SITE2});
    await c.advance(2 * 60 * 1000);
  }
  assert.equal(reads(SITE), a, 'site A is no longer read');
  assert.ok(reads(SITE2) > b, 'site B still is');
  // A view with no site chosen asks for '' and brings the first site back.
  await c.command('watch', {site: ''});
  await c.settle();
  assert.ok(Object.keys(c.last().detail).includes(SITE));
});

test('what a restart shows is bounded to the storage limit, and storage failing never stops the widget', async () => {
  const limit = manifest('unifi').connector.storage;
  // Worst case, built in code: four watched sites, 2,000 devices each, long non-ASCII names.
  const siteIds = Array.from({length: 4}, (_, i) => `5${i}000000-1111-4222-8333-444455556666`);
  const big = siteId => Array.from({length: 2000}, (_, i) => ({...devices.data[1],
    id: `${siteId.slice(0, 2)}${String(i).padStart(6, '0')}-aaaa-4bbb-8ccc-dddddddddddd`, name: '漢'.repeat(80), state: 'OFFLINE'}));
  const lists = Object.fromEntries(siteIds.map(s => [s, big(s)]));
  const page = (items, url) => {
    const q = new URL(url).searchParams, offset = Number(q.get('offset')), limit = Number(q.get('limit'));
    const data = items.slice(offset, offset + limit);
    return {json: {offset, limit, count: data.length, totalCount: items.length, data}};
  };
  const respond = unifi({
    sites: {json: {offset: 0, limit: 200, count: 4, totalCount: 4, data: siteIds.map((id, i) => ({id, internalReference: 'site' + i, name: '現場'.repeat(30)}))}},
    devices: url => page(lists[url.slice(API.length).split('/')[1]], url),
  });
  const storage = {};
  const c = start({respond, storage});
  await c.settle();
  for (const s of siteIds.slice(1)) await c.command('watch', {site: s});
  await c.settle();
  await c.advance(31 * 1000);
  assert.equal(Object.keys(c.last().detail).length, 4, 'all four sites are live');
  assert.ok(storage.last, 'something is stored');
  const size = Buffer.byteLength(JSON.stringify({last: JSON.parse(storage.last)}));
  assert.ok(size <= limit, `stored ${size} bytes, limit ${limit}`);
  assert.ok(Object.keys(JSON.parse(storage.last).detail).length >= 1, 'at least one site survives a restart');

  // Storage that refuses every write, as Dashledge does past the limit.
  const unhandled = [];
  const onUnhandled = e => unhandled.push(e);
  process.on('unhandledRejection', onUnhandled);
  try {
    const refusing = new Proxy({}, {set() { throw new Error('Storage is limited to 262144 bytes.'); }});
    const d = start({respond: unifi(), storage: refusing});
    await d.settle();
    const before = d.emitted.length;
    await d.advance(31 * 1000);
    await new Promise(r => setImmediate(r));
    assert.ok(d.emitted.length > before, 'it keeps publishing');
    assert.equal(d.last().detail[SITE].devices.items.length, 7);
    assert.deepEqual(unhandled, [], 'no unhandled rejection');
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
});
