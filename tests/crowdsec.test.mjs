import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

const ADDRESS = 'http://crowdsec.local:8080/';
const connections = [{address: ADDRESS, name: 'Home', type: ''}];

const START = Date.UTC(2026, 10, 27, 19);   // the harness clock's start, and the fixtures' "now"
const hoursAgo = value => START - Number(String(value || '0h').replace('h', '')) * 3600e3;

// Answers like LAPI: since/until filter on start_at, newest first, at most `limit`.
function lapi(alerts, url) {
  const q = new URL(url).searchParams;
  const from = hoursAgo(q.get('since')), to = q.get('until') ? hoursAgo(q.get('until')) : Infinity;
  return alerts.filter(a => Date.parse(a.start_at) >= from && Date.parse(a.start_at) <= to)
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, Number(q.get('limit')) || 100);
}

// Replies keyed by the query the connector asks for.
function server({fail = null, active = 'alerts-active.json', full = 'alerts-24h.json', recent = 'alerts-recent.json', tooLarge = false, day = null} = {}) {
  return url => {
    if (fail) return fail;
    const q = new URL(url).searchParams;
    assert.equal(q.get('include_capi'), 'false', 'every alert read leaves out community blocklists');
    if (q.get('has_active_decision') === 'true') return {json: sample('crowdsec', active)};
    if (q.get('since') === '30m') return {json: sample('crowdsec', recent)};
    if (/^\d+h$/.test(q.get('since') || '')) {
      if (tooLarge && Number(q.get('limit')) > 125) throw new Error('Response exceeds 8 MiB');
      return {json: lapi(day || sample('crowdsec', full), url)};
    }
    return {status: 404};
  };
}

// A day of LAPI-shaped alerts, every `minutes`, with long names to test the size budget.
function busyDay(count, minutes) {
  return Array.from({length: count}, (_, i) => {
    const t = START - i * minutes * 60e3;
    const ip = `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;
    return {
      id: 100000 - i, machine_id: 'agent-' + 'x'.repeat(40), created_at: new Date(t + 20e3).toISOString(), start_at: new Date(t).toISOString(),
      scenario: 'some-very-long-author-name/http-some-extremely-long-scenario-name-for-testing-' + (i % 20), events_count: 9, simulated: false,
      events: [], decisions: [{type: 'ban', origin: 'crowdsec', value: ip, duration: '4h', until: new Date(START + 4 * 3600e3).toISOString(), scenario: 'x'}],
      source: {scope: 'Ip', value: ip, ip, range: '10.0.0.0/8', as_number: '64512', as_name: 'A Very Long Autonomous System Name That Goes On And On Ltd'.padEnd(80, '.'), cn: 'NL', latitude: 52.37, longitude: 4.9},
    };
  });
}

test('the manifest signs in as a CrowdSec machine and tests a route that needs the token', () => {
  const m = manifest('crowdsec');
  assert.equal(m.id, 'plugin.dashledge.crowdsec');
  const login = m.sources.auth.login;
  assert.equal(login.path, 'v1/watchers/login');
  assert.equal(login.body, 'json');
  assert.deepEqual(login.fields, {machine_id: '{user}', password: '{key}'});
  assert.deepEqual(login.session, {token: '/token', format: 'Bearer {token}'});
  assert.match(m.sources.test[0], /^v1\/alerts\?.*include_capi=false/);
  assert.deepEqual(m.connector.commands.sort(), ['refresh', 'set-home', 'unban']);
  assert.ok(m.permissions.includes('keyboard'), 'the place search types on Dashledge\'s keyboard');
  assert.ok(!m.settings.some(x => /^home(Lat|Lon)$/.test(x.id)), 'no coordinates to type into settings');
  // 0.12.2 is the first Dashledge that sends a User-Agent; CrowdSec refuses a machine sign-in without one.
  const [major, minor, patch] = m.minAppVersion.split('.').map(Number);
  assert.ok(major > 0 || minor > 12 || (minor === 12 && patch >= 2), `minAppVersion ${m.minAppVersion} is older than 0.12.2`);
});

test('reads the last 24 hours and the active bans, and emits compact alerts newest first', async () => {
  const c = loadConnector('crowdsec', {respond: server(), connections});
  await c.settle();
  const out = c.last();
  assert.equal(out.status, 'ok');
  assert.deepEqual(out.alerts.map(a => a.id), [105, 104, 103, 102, 101]);
  const first = out.alerts[0];
  assert.deepEqual(first.geo, [39.91, 116.39]);
  assert.equal(first.cc, 'CN');
  assert.equal(first.as, 'Chinanet');
  assert.equal(first.scenario, 'crowdsecurity/http-probing');
  assert.equal(first.decision.type, 'ban');
  assert.equal(first.events, 6, 'only the event count leaves the server');
  // GeoIP's 0,0 means no answer.
  assert.equal(out.alerts.find(a => a.id === 103).geo, null);
  // An expired ban is kept as history, marked expired.
  assert.equal(out.alerts.find(a => a.id === 102).decision.expired, true);
  assert.deepEqual(out.bans.map(b => b.ip).sort(), ['198.51.100.23', '203.0.113.7']);
  const urls = c.requests.map(r => r.url);
  assert.ok(urls.some(u => u.includes('since=6h&limit=')), 'the newest slice');
  assert.ok(urls.some(u => u.includes('since=24h&until=18h')), 'the oldest slice');
  assert.ok(out.coveredFrom <= START - 24 * 3600e3, 'a day that fits covers 24 hours');
  assert.ok(urls.some(u => u.includes('has_active_decision=true')));
});

test('new alerts arrive on the next short poll', async () => {
  const c = loadConnector('crowdsec', {respond: server(), connections});
  await c.settle();
  await c.advance(10e3);
  const out = c.last();
  assert.equal(out.alerts[0].id, 106);
  assert.equal(out.alerts[0].cc, 'RU');
  assert.equal(out.alerts.length, 6);
});

test('a refused sign-in is shown as an error, and Retry recovers', async () => {
  let fail = {status: 401, json: {message: 'incorrect Username or Password'}};
  const c = loadConnector('crowdsec', {respond: url => server({fail})(url), connections});
  await c.settle();
  assert.equal(c.last().status, 'error');
  assert.match(c.last().error, /HTTP 401 · incorrect Username or Password/);
  fail = null;
  const answer = await c.command('refresh');
  assert.deepEqual(answer, {ok: true});
  assert.equal(c.last().status, 'ok');
  assert.equal(c.last().error, null);
});

test('a reply over the size cap halves the limit and asks again at once', async () => {
  const c = loadConnector('crowdsec', {respond: server({tooLarge: true}), connections});
  await c.settle();
  assert.match(c.logs.map(l => l.text).join('\n'), /full reply too large, limit now 250[\s\S]*limit now 125/);
  assert.equal(c.last().status, 'ok');
  assert.equal(c.last().alerts.length, 5);
});

test('a busy day reads in slices, and says how far back it reaches when it does not all fit', async () => {
  // 3000 alerts a day: each 6-hour slice holds 750, more than the 500 asked for.
  const day = busyDay(3000, 0.48);
  const c = loadConnector('crowdsec', {respond: server({day}), connections});
  await c.settle();
  const out = c.last();
  assert.equal(out.alerts.length, 500, 'only the newest slice, without a gap');
  assert.ok(out.coveredFrom > START - 6 * 3600e3 && out.coveredFrom < START - 3 * 3600e3);
  assert.match(c.logs.map(l => l.text).join('\n'), /more than 500 alerts between 6 and 0 hours ago/);

  // 1600 a day fits in four slices of 400.
  const c2 = loadConnector('crowdsec', {respond: server({day: busyDay(1600, 0.9)}), connections});
  await c2.settle();
  assert.equal(c2.last().alerts.length, 1600);
  assert.ok(c2.last().coveredFrom <= START - 24 * 3600e3);
});

test('what the connector emits and stores stays inside the 1 MiB limits', async () => {
  const c = loadConnector('crowdsec', {respond: server({day: busyDay(1910, 0.75)}), connections});
  await c.settle();
  const out = c.last();
  assert.equal(out.alerts.length, 1910, 'nearly the 2000 the connector keeps');
  assert.ok(JSON.stringify(out).length < 1024 * 1024, `emit is ${JSON.stringify(out).length} bytes`);
  const stored = Object.values(c.storage)[0];
  assert.ok(stored.length < 1024 * 1024, `storage is ${stored.length} bytes`);
});

test('a quiet server still reports in every minute, so the view never calls it stale', async () => {
  const c = loadConnector('crowdsec', {respond: server(), connections});
  await c.settle();
  const before = c.emitted.length;
  await c.advance(6 * 60e3);
  assert.ok(c.emitted.length >= before + 5, 'about one emit a minute without new alerts');
  assert.ok(Date.parse(new Date(c.last().at).toISOString()) >= START + 5 * 60e3);
  assert.equal(c.last().status, 'ok');
});

test('a restart shows the last window at once, marked stale until the server answers', async () => {
  const storage = {};
  const first = loadConnector('crowdsec', {respond: server(), connections, storage});
  await first.settle();
  const again = loadConnector('crowdsec', {respond: () => new Promise(() => {}), connections, storage});
  const restored = again.emitted[0];
  assert.equal(restored.status, 'stale');
  assert.equal(restored.alerts.length, 5);
});

test('unban deletes the decisions for that IP and drops it from the bans at once', async () => {
  const calls = [];
  const respond = (url, init) => {
    if (init.method === 'DELETE') { calls.push(url); return {json: {nbDeleted: '1'}}; }
    return server()(url);
  };
  const c = loadConnector('crowdsec', {respond, connections});
  await c.settle();
  const answer = await c.command('unban', {ip: '203.0.113.7'});
  assert.deepEqual(answer, {removed: 1});
  assert.deepEqual(calls, [ADDRESS + 'v1/decisions?ip=203.0.113.7']);
  assert.deepEqual(c.last().bans.map(b => b.ip), ['198.51.100.23']);
  await assert.rejects(c.command('unban', {ip: 'not an ip; drop'}), /Not an IP/);
});

test('the server\'s place is kept for the connection, survives a restart and can be cleared', async () => {
  const storage = {};
  const c = loadConnector('crowdsec', {respond: server(), connections, storage});
  await c.settle();
  assert.equal(c.last().home, null);
  const answer = await c.command('set-home', {name: 'Buffalo', region: 'New York', cc: 'US', lat: 42.8819, lon: -78.8819});
  assert.deepEqual(answer.home, {name: 'Buffalo', region: 'New York', cc: 'US', lat: 42.88, lon: -78.88});
  assert.deepEqual(c.last().home, answer.home, 'every placement hears it at once');
  const zip = await c.command('set-home', {name: 'Los Angeles', region: 'California', cc: 'US', lat: 34.1, lon: -118.41, zip: '90210', near: true});
  assert.deepEqual([zip.home.zip, zip.home.near], ['90210', true]);
  const bad = await c.command('set-home', {name: 'Buffalo', cc: 'US', lat: 42.9, lon: -78.89, zip: '14201; drop'});
  assert.equal(bad.home.zip, undefined, 'only a 5-digit ZIP is kept');
  const named = await c.command('set-home', {name: 'Buffalo', region: 'New York', cc: 'US', lat: 42.88, lon: -78.88, label: '  Home lab\u0007 '});
  assert.equal(named.home.label, 'Home lab', 'the user\'s own name for the place, trimmed and plain');
  assert.equal((await c.command('set-home', {name: 'Buffalo', lat: 42.88, lon: -78.88, label: 'x'.repeat(90)})).home.label.length, 60);
  assert.equal((await c.command('set-home', {name: 'Buffalo', lat: 42.88, lon: -78.88, label: {evil: 1}})).home.label, undefined, 'only text');
  assert.equal((await c.command('set-home', {name: 'Buffalo', lat: 42.88, lon: -78.88, label: '   '})).home.label, undefined, 'blank is no name');
  await c.command('set-home', {name: 'Buffalo', region: 'New York', cc: 'US', lat: 42.8819, lon: -78.8819});
  assert.equal(c.last().home.label, undefined, 'a new place starts without the old name');
  await assert.rejects(c.command('set-home', {name: 'Nowhere', lat: 123, lon: 0}), /Not a place/);
  await assert.rejects(c.command('set-home', {name: 'Nowhere', lat: 'x', lon: 0}), /Not a place/);

  const again = loadConnector('crowdsec', {respond: () => new Promise(() => {}), connections, storage});
  assert.deepEqual(again.emitted[0].home, answer.home, 'kept across a restart');
  await again.command('set-home', {clear: true});
  assert.equal(again.last().home, null);
});

test('without a connection the view is told to choose one', () => {
  const c = loadConnector('crowdsec', {connections: []});
  assert.equal(c.last().status, 'unconfigured');
});

// ── The view's model ──────────────────────────────────────────────────────────────────

const {CrowdModel: M} = loadViewScript('crowdsec', 'view/model.js');
const NOW = Date.UTC(2026, 10, 27, 19);
const at = minutes => NOW - minutes * 60e3;

test('scenario names read as people say them', () => {
  assert.equal(M.scenarioLabel('crowdsecurity/http-probing'), 'HTTP probing');
  assert.equal(M.scenarioLabel('crowdsecurity/ssh-slow-bf'), 'SSH slow BF');
  assert.equal(M.scenarioLabel('crowdsecurity/CVE-2017-9841'), 'CVE-2017-9841');
  assert.equal(M.scenarioLabel('crowdsecurity/thinkphp-cve-2018-20062'), 'Thinkphp CVE-2018-20062');
  assert.equal(M.scenarioLabel('LePresidente/http-generic-401-bf'), 'HTTP generic 401 BF');
  assert.equal(M.scenarioLabel(''), 'Unknown');
});

test('DEFCON follows the last hour against the day before it', () => {
  assert.equal(M.defcon(0, 100), 5);
  assert.equal(M.defcon(4, 92), 4);            // 4 an hour is the norm
  assert.equal(M.defcon(9, 92), 3);            // a bit over twice the norm
  assert.equal(M.defcon(20, 92), 2);
  assert.equal(M.defcon(40, 92), 1);
  assert.equal(M.defcon(5, 0), 3);             // a quiet server notices five
  assert.equal(M.defcon(2, 0), 4);             // but not two
  assert.equal(M.defcon(20, 92, 5), 4, 'a partial day compares against the hours it covers');
});

test('a window the connector could not fill says how far back it reaches', () => {
  const alerts = [{id: 1, ip: '1.1.1.1', cc: 'CN', geo: null, scenario: 'a/x', at: at(30)}];
  const m = M.build({alerts, bans: [], status: 'ok', coveredFrom: at(4 * 60)}, {hours: 24, now: NOW});
  assert.equal(m.partial, true);
  assert.equal(m.span, 'last 4 h');
  const whole = M.build({alerts, bans: [], status: 'ok', coveredFrom: at(25 * 60)}, {hours: 24, now: NOW});
  assert.equal(whole.partial, false);
  assert.equal(whole.span, '24 h');
});

test('build groups alerts by place, country, scenario and IP within the chosen hours', () => {
  const geo = {centroids: {NL: [52.2, 5.5]}};
  const alerts = [
    {id: 4, ip: '1.1.1.1', cc: 'CN', geo: [39.91, 116.39], as: 'Chinanet', scenario: 'a/x', at: at(5)},
    {id: 3, ip: '1.1.1.1', cc: 'CN', geo: [39.93, 116.41], as: 'Chinanet', scenario: 'a/y', at: at(20)},
    {id: 2, ip: '2.2.2.2', cc: 'NL', geo: null, as: '', scenario: 'a/x', at: at(90)},
    {id: 1, ip: '3.3.3.3', cc: 'US', geo: [40, -74], as: 'DO', scenario: 'a/x', at: at(60 * 7)},
    {id: 0, ip: '4.4.4.4', cc: 'US', geo: [40, -74], as: 'DO', scenario: 'a/x', at: at(10), simulated: true},
  ];
  const bans = [{ip: '1.1.1.1', until: NOW + 3600e3}, {ip: '9.9.9.9', until: NOW - 1}];
  const m = M.build({alerts, bans, status: 'ok'}, {hours: 6, now: NOW, geo});
  assert.equal(m.totals.alerts, 3, 'the 7-hour-old and simulated alerts are outside');
  assert.equal(m.totals.ips, 2);
  assert.equal(m.totals.bans, 1, 'expired bans are gone');
  const beijing = m.points.find(p => p.cc === 'CN');
  assert.equal(beijing.count, 2, 'nearby GeoIP points share a place');
  assert.equal(beijing.banned, true);
  const nl = m.points.find(p => p.cc === 'NL');
  assert.deepEqual([nl.lat, nl.lon, nl.precise], [52.2, 5.5, false]);
  assert.equal(m.countries[0].cc, 'CN');
  assert.equal(m.scenarios[0].scenario, 'a/x');
  assert.equal(m.attackers[0].ip, '1.1.1.1');
  assert.equal(m.buckets.length, 24);
  assert.equal(m.buckets.reduce((a, b) => a + b), 3);
  assert.equal(m.latest.id, 4);
  // DEFCON reads the whole day: 2 in the last hour, 2 before.
  assert.equal(m.totals.lastHour, 2);
});

test('an empty window is quiet, not broken', () => {
  const m = M.build({alerts: [], bans: [], status: 'ok'}, {hours: 24, now: NOW});
  assert.equal(m.totals.alerts, 0);
  assert.equal(m.defcon, 5);
  assert.equal(m.latest, null);
  assert.equal(m.points.length, 0);
});

const {CROWDSEC_PLACES: PLACES} = loadViewScript('crowdsec', 'view/places.js');
const {CROWDSEC_ZIPS: ZIPS} = loadViewScript('crowdsec', 'view/zips.js');
const labels = (query, n = 3) => M.searchPlaces(query, PLACES, n, ZIPS).map(M.placeLabel);

test('a typed city finds its place, with a region or country to tell twins apart', () => {
  assert.equal(labels('Buffalo')[0], 'Buffalo, New York');
  assert.equal(labels('buffalo, ny')[0], 'Buffalo, New York');
  assert.equal(labels('Springfield, MO')[0], 'Springfield, Missouri');
  assert.equal(labels('Springfield Illinois')[0], 'Springfield, Illinois');
  assert.equal(labels('Sao Paulo')[0], 'São Paulo, Brazil', 'accents are optional');
  assert.equal(labels('Berlin, DE')[0], 'Berlin, Germany');
  assert.equal(labels('Nowhereville').length, 0);
});

test('the user\'s name for the place is shown instead of the town', () => {
  const home = {name: 'Buffalo', region: 'New York', cc: 'US', lat: 42.88, lon: -78.88};
  assert.equal(M.placeLabel(home), 'Buffalo, New York');
  assert.equal(M.placeLabel({...home, label: 'Home lab'}), 'Home lab');
  assert.equal(M.placeLabel({...home, zip: '14201', label: 'Rack 2'}), 'Rack 2');
});

test('a US ZIP code finds its Census point and the town it belongs to', () => {
  const [buffalo] = M.searchPlaces('14201', PLACES, 8, ZIPS);
  assert.deepEqual([buffalo.zip, buffalo.lat, buffalo.lon, buffalo.near], ['14201', 42.9, -78.89, false]);
  assert.equal(M.placeLabel(buffalo), '14201 · Buffalo, New York');
  assert.equal(labels('14201-1234')[0], '14201 · Buffalo, New York', 'ZIP+4 works');
  assert.equal(labels('90210')[0], '90210 · near Los Angeles, California', 'a town too small to list is near the closest one');
  assert.equal(labels('00601')[0], '00601 · near Ponce, Puerto Rico', 'leading zeros are kept');
  assert.equal(labels('99999').length, 0);
  assert.equal(labels('99').length, 0, 'two digits are too few to list');
  assert.equal(M.searchPlaces('14201', PLACES, 8, null).length, 0, 'without the ZIP list, nothing');
});

test('typeahead finds places from their first letters, and forgives a typo', () => {
  assert.equal(labels('buffal')[0], 'Buffalo, New York', 'a name as it is being typed');
  assert.equal(labels('par')[0], 'Paris, Île-de-France, France', 'the biggest place first');
  assert.deepEqual([...labels('san fran', 2)], ['San Francisco, California', 'San Francisco de Macorís, Duarte, Dominican Republic']);
  assert.ok(labels('york', 5).includes('New York, United States'), 'a later word of the name');
  assert.equal(labels('bufalo')[0], 'Buffalo, New York', 'one letter missing');
  assert.equal(labels('new yrok')[0], 'New York, United States', 'two letters swapped');
  assert.equal(labels('Philadelpia')[0], 'Philadelphia, Pennsylvania');
  assert.equal(labels('ZÜRICH')[0], 'Zürich, Switzerland', 'case and accents');
  assert.equal(labels('Saint Louis')[0], 'St. Louis, Missouri', 'Saint and St. are the same');
  assert.equal(labels('springfield i')[0], 'Springfield, Illinois', 'a region as it is being typed');
  assert.equal(labels('qx').length, 0, 'too short to guess at');
  assert.equal(labels('Bfx').length, 0, 'three letters must match exactly');
});

test('the first digits of a US ZIP code list the codes they begin', () => {
  const found = M.searchPlaces('1420', PLACES, 8, ZIPS);
  assert.deepEqual([...found.slice(0, 3).map(p => p.zip)], ['14201', '14202', '14203'], 'in order');
  assert.ok(found.every(p => p.zip.startsWith('1420')));
  assert.equal(M.searchPlaces('142', PLACES, 8, ZIPS).length, 8, 'as many as asked for');
  assert.equal(M.searchPlaces('006', PLACES, 1, ZIPS)[0].zip, '00601', 'leading zeros count');
  assert.equal(labels('14201-12')[0], '14201 · Buffalo, New York', 'a ZIP+4 being typed');
  assert.equal(M.searchPlaces('142', PLACES, 8, null).length, 0);
});

test('pasted coordinates work, in decimal or with N/S/E/W', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(M.parseCoordinates('40.7128, -74.0060'))), {name: '', region: '', cc: '', lat: 40.71, lon: -74.01, coordinates: true});
  assert.deepEqual([M.parseCoordinates('33.87S 151.21E').lat, M.parseCoordinates('33.87S 151.21E').lon], [-33.87, 151.21]);
  assert.equal(M.parseCoordinates('95, 10'), null);
  assert.equal(labels('52.52, 13.40')[0], '52.52, 13.40');
});

test('this Mac\'s time zone gives a first guess', () => {
  const ny = M.zonePlace('America/New_York', PLACES);
  assert.equal(ny.name, 'New York');
  assert.equal(ny.fromZone, true);
  assert.deepEqual([ny.lat, ny.lon], [40.71, -74.01]);
  assert.equal(M.zonePlace('Europe/Berlin', PLACES).name, 'Berlin');
  assert.equal(M.zonePlace('Etc/UTC', PLACES), null, 'no city to guess');
});

test('times read plainly', () => {
  assert.equal(M.ago(at(0.2), NOW), 'now');
  assert.equal(M.ago(at(12), NOW), '12 min ago');
  assert.equal(M.ago(at(125), NOW), '2 h 5 min ago');
  assert.equal(M.remaining(NOW + 3 * 3600e3 + 20 * 60e3, NOW), '3 h 20 min');
  assert.equal(M.remaining(NOW + 72 * 3600e3, NOW), '3 days');
});
