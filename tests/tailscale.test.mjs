import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

// The replies in tests/tailscale/ are written from Tailscale's API v2 OpenAPI spec, not
// recorded: see tests/tailscale/SOURCES.md.
const devices = sample('tailscale', 'devices.json');
const empty = sample('tailscale', 'devices-empty.json');

const ADDRESS = 'https://api.tailscale.com/';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 10, 27, 19);
const READ = ADDRESS + 'api/v2/tailnet/-/devices?fields=all';
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

const start = (options = {}) => loadConnector('tailscale', {connections, start: START, ...options});
const ok = (reply = devices) => () => ({json: reply});

// The view model, with each call's result copied out of its context as plain data.
function model() {
  const {TailscaleModel: m} = loadViewScript('tailscale', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));
}
const M = model();
const prefs = M.settings({});
const byName = (list, name) => list.find(r => r.name === name);
const flagIds = row => row.flags.map(f => f.id);

test('the manifest asks for a bearer connection to the API origin and one command, and nothing else', () => {
  const m = manifest('tailscale');
  assert.equal(m.sources.auth, 'bearer');
  assert.equal(m.sources.address, 'origin');
  assert.deepEqual(m.sources.test, ['api/v2/tailnet/-/devices?fields=default']);
  assert.equal(m.sources.setup.address.placeholder, 'https://api.tailscale.com/');
  assert.match(m.sources.setup.credential.hint, /1 to 90 days/);
  assert.equal(m.displayName.serverField, 'tailnet');
  assert.deepEqual(m.connector.commands, ['refresh']);
  assert.equal(m.connector.hosts, undefined, 'no host besides the connection');
  assert.deepEqual(m.permissions, ['settings', 'ui']);
  assert.deepEqual(m.settings.map(x => x.id), ['expiryDays', 'quietDays', 'appearance', 'shared']);
  const appearance = m.settings.find(x => x.id === 'appearance');
  assert.deepEqual([appearance.type, appearance.default, appearance.options.map(o => [o.value, o.label])],
    ['choice', 'auto', [['auto', 'Automatic'], ['light', 'Light'], ['dark', 'Dark']]], 'Appearance: Automatic, Light or Dark');
  assert.ok(m.description.length <= 140);
});

test('it reads the device list once, read-only, and emits trimmed devices', async () => {
  const c = start({respond: ok()});
  await c.settle();
  assert.deepEqual(c.requests.map(r => [r.method, r.url]), [['GET', READ]]);
  const data = c.last();
  assert.equal(data.connected, true);
  assert.equal(data.tailnet, 'tailfe8c.ts.net', 'from its own devices, not the shared-in one');
  assert.deepEqual([data.devices.at, data.devices.error, data.devices.total, data.devices.items.length], [START, null, 7, 7]);

  const pangolin = data.devices.items.find(d => d.name === 'pangolin');
  assert.deepEqual(pangolin, {
    id: 'n292kg92CNTRL', name: 'pangolin', dns: 'pangolin.tailfe8c.ts.net', os: 'linux', version: '1.90.6',
    user: 'amelie@example.com', tags: [], ipv4: '100.87.74.78', ipv6: 'fd7a:115c:a1e0:ac82:4843:ca90:697d:c36e',
    online: true, lastSeen: 0, created: Date.parse('2026-03-01T05:23:30Z'), expires: Date.parse('2026-11-30T12:00:00Z'),
    keyExpiryDisabled: false, updateAvailable: false, authorized: true, external: false, ephemeral: false,
    multipleConnections: false, lockError: '', exitNode: true, exitApproved: true,
    subnets: ['192.168.1.0/24', '10.0.0.0/16'], subnetsPending: ['10.0.0.0/16'],
  });
  const text = JSON.stringify(data);
  for (const secret of ['nodekey:', 'mkey:', 'tlpub:', '199.9.14.201', 'CP74LFQJXM', 'latency']) assert.ok(!text.includes(secret), secret + ' never reaches the view');

  const runner = data.devices.items.find(d => d.name === 'build-runner');
  assert.deepEqual([runner.expires, runner.keyExpiryDisabled, runner.tags], [0, true, ['tag:ci', 'tag:server']], 'Go’s zero time is no expiry');
});

test('the view flags what needs attention and sorts online first', async () => {
  const c = start({respond: ok()});
  await c.settle();
  const rows = M.rows(c.last().devices.items, prefs, START);
  assert.deepEqual(rows.map(r => [r.name, r.status]), [
    ['build-runner', 'online'], ['office-mac', 'online'], ['pangolin', 'online'], ['relay', 'online'],
    ['nas', 'offline'], ['old-phone', 'offline'], ['tablet', 'offline'],
  ]);
  const pangolin = byName(rows, 'pangolin');
  assert.deepEqual(pangolin.flags.map(f => [f.text, f.tone, f.attention]), [
    ['Key expires in 2 days', 'warning', true],
    ['1 route awaiting approval', 'warning', true],
    ['Exit node', 'info', false],
    ['Subnet 192.168.1.0/24', 'info', false],
  ]);
  assert.equal(pangolin.ip, '100.87.74.78');
  assert.equal(pangolin.seen, 'Online');
  assert.equal(pangolin.os, 'Linux');
  assert.deepEqual(flagIds(byName(rows, 'office-mac')), ['update']);
  const runner = byName(rows, 'build-runner');
  assert.deepEqual([flagIds(runner), runner.owner, runner.attention], [[], 'ci, server', false], 'a tagged device shows its tags, and its key never expires');
  assert.deepEqual([runner.user, runner.tags, pangolin.user, pangolin.tags], ['ops@example.com', ['ci', 'server'], 'amelie@example.com', []], 'each row carries its owner and its tags, for the email and the tag pills');
  const nas = byName(rows, 'nas');
  assert.deepEqual(nas.flags.map(f => f.text), ['Key expired 2 days ago']);
  assert.equal(nas.seen, '20 min ago');
  assert.equal(nas.tone, 'danger');
  const phone = byName(rows, 'old-phone');
  assert.deepEqual(phone.flags.map(f => f.text), ['Not seen for 45 days', 'Update available']);
  const tablet = byName(rows, 'tablet');
  assert.deepEqual([flagIds(tablet), tablet.seen], [['approval', 'never'], 'Never']);
  const relay = byName(rows, 'relay');
  assert.deepEqual([flagIds(relay), relay.attention], [['shared'], false], 'a shared-in device isn’t ours to update or re-key');

  assert.deepEqual(M.counts(rows), {all: 7, online: 4, offline: 3, unknown: 0, attention: 5});
  assert.deepEqual(M.attention(rows).map(r => r.name), ['nas', 'pangolin', 'old-phone', 'tablet', 'office-mac'], 'most serious first');
  assert.equal(M.firstPane(rows), 'attention');
});

test('the settings move the expiry and quiet thresholds and hide shared devices', async () => {
  const c = start({respond: ok()});
  await c.settle();
  const items = c.last().devices.items;
  const tight = M.rows(items, M.settings({expiryDays: 1, quietDays: 60, shared: false}), START);
  assert.equal(byName(tight, 'relay'), undefined);
  assert.deepEqual(flagIds(byName(tight, 'pangolin')), ['routes-pending', 'exit', 'routes'], 'a key 2.7 days out is outside a 1-day window');
  assert.deepEqual(flagIds(byName(tight, 'old-phone')), ['update'], '45 days is inside a 60-day window');
  const wide = M.rows(items, M.settings({expiryDays: 90}), START);
  assert.ok(flagIds(byName(wide, 'office-mac')).every(id => id !== 'expiring'), 'April is beyond 90 days');
  assert.deepEqual(M.settings({expiryDays: 500, quietDays: 0, shared: 'yes'}), {expiryDays: 90, quietDays: 1, shared: true, appearance: 'auto'});
  assert.deepEqual(M.settings(undefined), {expiryDays: 14, quietDays: 30, shared: true, appearance: 'auto'});
  assert.equal(M.settings({appearance: 'sepia'}).appearance, 'auto', 'an unknown appearance falls back to Automatic');
  assert.equal(M.mode(M.settings({}), {mode: 'light'}), 'light', 'Automatic follows Dashledge’s theme');
  assert.equal(M.mode(M.settings({}), {mode: 'dark'}), 'dark');
  assert.equal(M.mode(M.settings({}), undefined), 'dark', 'dark until a theme arrives');
  assert.equal(M.mode(M.settings({appearance: 'dark'}), {mode: 'light'}), 'dark', 'a placement’s choice wins');
  assert.equal(M.mode(M.settings({appearance: 'light'}), {mode: 'dark'}), 'light');
});

test('a device without connectedToControl falls back to when it was last seen', () => {
  const base = {name: 'x', authorized: true, subnets: [], subnetsPending: []};
  assert.equal(M.online({...base, online: null, lastSeen: START - 2 * MIN}, START), true);
  assert.equal(M.online({...base, online: null, lastSeen: START - 30 * MIN}, START), false);
  assert.equal(M.online({...base, online: null, lastSeen: 0}, START), null);
  const [row] = M.rows([{...base, id: 'a', online: null, lastSeen: 0}], prefs, START);
  assert.deepEqual([row.status, row.seen, row.flags], ['unknown', '—', []]);
});

test('an empty tailnet is ready, not loading, with nothing needing attention', async () => {
  const c = start({respond: ok(empty)});
  await c.settle();
  const data = c.last();
  assert.deepEqual([data.devices.items, data.devices.total, data.devices.at, data.tailnet], [[], 0, START, '']);
  assert.deepEqual(M.listState(data.devices, START), {kind: 'ready', stale: false, note: '', auth: false});
  const rows = M.rows(data.devices.items, prefs, START);
  assert.deepEqual(M.counts(rows), {all: 0, online: 0, offline: 0, unknown: 0, attention: 0});
  assert.equal(M.firstPane(rows), 'all');
  assert.deepEqual(M.freshness(data.devices, START), {kind: 'live', label: 'Up to date', short: '', note: ''});
});

test('before the first reply the view hears it’s loading, and without a connection it says so', async () => {
  const c = start({respond: ok()});
  const first = c.emitted[0];
  assert.deepEqual([first.connected, first.devices.at, first.devices.error], [true, 0, null]);
  assert.deepEqual(M.listState(first.devices, START), {kind: 'loading'});
  await c.settle();
  const none = loadConnector('tailscale', {connections: [], start: START, respond: ok()});
  await none.settle();
  assert.equal(none.requests.length, 0);
  assert.equal(none.last().connected, false);
});

test('each failure is told apart, and a refused token offers the connection’s fix', async () => {
  const cases = [
    [{status: 401, json: sample('tailscale', 'error-401.json')}, 'auth', /refused the access token \(HTTP 401\)\. Access tokens expire after 1 to 90 days/],
    [{status: 403, json: {message: 'forbidden'}}, 'forbidden', /can’t list the tailnet’s devices \(HTTP 403\)/],
    [{status: 404, json: {message: 'not found'}}, 'missing', /no tailnet for this token \(HTTP 404\)/],
    [{status: 429, json: sample('tailscale', 'error-429.json')}, 'limited', /fewer requests \(HTTP 429\)/],
    [{status: 502, text: 'Bad gateway'}, 'unreachable', /^Tailscale answered HTTP 502\.$/],
    [() => { throw new Error('getaddrinfo ENOTFOUND'); }, 'unreachable', /^Tailscale didn’t answer\. getaddrinfo ENOTFOUND$/],
    [{status: 200, text: '<!doctype html><title>Tailscale</title>'}, 'format', /isn’t the Tailscale API/],
    [{json: {devices: 'nope'}}, 'format', /doesn’t understand/],
  ];
  for (const [reply, kind, message] of cases) {
    const c = start({respond: typeof reply === 'function' ? reply : () => reply});
    await c.settle();
    const {error} = c.last().devices;
    assert.equal(error.kind, kind, kind);
    assert.match(error.message, message);
    const s = M.listState(c.last().devices, START);
    assert.equal(s.kind, 'failed');
    assert.equal(s.auth, ['auth', 'forbidden', 'missing'].includes(kind), kind + ' offers Check connection');
    assert.equal(M.freshness(c.last().devices, START).kind, 'stale');
  }
});

test('a failed refresh keeps the last list as stale, backs off, and Retry reads at once', async () => {
  let failing = false;
  const c = start({respond: () => (failing ? {status: 500} : {json: devices})});
  await c.settle();
  const reads = () => c.requests.filter(r => r.url === READ).length;
  assert.equal(reads(), 1);
  await c.advance(59 * 1000);
  assert.equal(reads(), 1, 'once a minute');
  failing = true;
  await c.advance(1000);
  assert.equal(reads(), 2);
  let data = c.last();
  assert.deepEqual(data.devices.error, {kind: 'unreachable', message: 'Tailscale answered HTTP 500.'});
  assert.equal(data.devices.items.length, 7, 'the last good list stays');
  assert.equal(data.devices.at, START);
  const now = START + MIN;
  assert.deepEqual(M.listState(data.devices, now), {kind: 'ready', stale: true, note: 'Last updated 1 min ago · Tailscale answered HTTP 500.', auth: false});
  assert.deepEqual(M.freshness(data.devices, now), {kind: 'stale', label: 'Updated 1 min ago', short: '1 min ago', note: 'Last updated 1 min ago · Tailscale answered HTTP 500.', auth: false});
  await c.advance(14 * 1000);
  assert.equal(reads(), 2, 'no retry within 15 seconds');
  await c.advance(1000);
  assert.equal(reads(), 3, 'then a retry');
  await c.advance(29 * 1000);
  assert.equal(reads(), 3, 'the second wait is 30 seconds');
  failing = false;
  assert.deepEqual(await c.command('refresh', {}), {ok: true});
  await c.settle();
  assert.equal(reads(), 4, 'Retry reads now');
  data = c.last();
  assert.equal(data.devices.error, null);
  assert.equal(data.devices.at, c.clock.now);
});

test('a 429 waits two minutes before trying again', async () => {
  let limited = true;
  const c = start({respond: () => (limited ? {status: 429, json: {message: 'too many requests'}} : {json: devices})});
  await c.settle();
  const reads = () => c.requests.length;
  await c.advance(119 * 1000);
  assert.equal(reads(), 1);
  limited = false;
  await c.advance(1000);
  assert.equal(reads(), 2);
  assert.equal(c.last().devices.error, null);
});

test('after a restart the stored list shows at once, stale, until Tailscale answers', async () => {
  const storage = {};
  const first = start({respond: ok(), storage});
  await first.settle();
  assert.ok(storage.last, 'the list is stored');
  assert.ok(storage.last.length < 262144, 'within the declared storage');
  assert.ok(!storage.last.includes('nodekey:'), 'trimmed before it’s stored');

  const later = START + 2 * 60 * MIN;
  let answer;
  const pending = new Promise(resolve => { answer = resolve; });
  const second = loadConnector('tailscale', {connections, storage, start: later, respond: () => pending});
  const shown = second.emitted[0];
  assert.equal(shown.devices.at, START);
  assert.equal(shown.devices.items.length, 7);
  assert.equal(shown.tailnet, 'tailfe8c.ts.net');
  assert.deepEqual(M.freshness(shown.devices, later), {kind: 'stale', label: 'Updated 2 hours ago', short: '2 hours ago', note: 'Last updated 2 hours ago', auth: false});
  answer({json: devices});
  await second.settle();
  assert.equal(second.last().devices.at, later);
  assert.equal(M.freshness(second.last().devices, later).kind, 'live');
});

test('a list older than three minutes is stale even without an error', () => {
  const section = {items: [], total: 0, at: START, error: null};
  assert.equal(M.listState(section, START + 3 * MIN).stale, false);
  assert.equal(M.listState(section, START + 3 * MIN + 1).stale, true);
});

test('times read the way people say them', () => {
  assert.equal(M.ago(START - 30 * 1000, START), 'just now');
  assert.equal(M.ago(START - 90 * MIN, START), '2 hours ago');
  assert.equal(M.ago(START - 45 * DAY, START), '45 days ago');
  assert.equal(M.ago(START - 400 * DAY, START), '13 months ago');
  assert.equal(M.ago(START - 800 * DAY, START), '2 years ago');
  assert.equal(M.until(START + 30 * MIN, START), 'within the hour');
  assert.equal(M.until(START + 5 * 60 * MIN, START), 'today');
  assert.equal(M.until(START + 1.5 * DAY, START), 'tomorrow');
  assert.equal(M.until(START + 80 * DAY, START), 'in 3 months');
  assert.equal(M.osLabel('macOS'), 'macOS');
  assert.equal(M.osLabel('windows'), 'Windows');
  assert.equal(M.osLabel('plan9'), 'plan9');
});

test('a very large tailnet is capped for the view but counted in full', async () => {
  const many = {devices: Array.from({length: 520}, (_, i) => ({...devices.devices[1], nodeId: 'n' + i, hostname: 'host-' + i, name: 'host-' + i + '.tailfe8c.ts.net'}))};
  const c = start({respond: ok(many)});
  await c.settle();
  assert.deepEqual([c.last().devices.items.length, c.last().devices.total], [500, 520]);
});

// Dashledge refuses a storage write once the whole stored object passes the manifest's
// `storage`, measured as its JSON in bytes. This stands in for that limit.
function limitedStorage(limit) {
  const target = {};
  return new Proxy(target, {
    set(t, key, value) {
      const next = {...Object.fromEntries(Object.entries(t).map(([k, v]) => [k, JSON.parse(v)])), [key]: JSON.parse(value)};
      if (Buffer.byteLength(JSON.stringify(next)) > limit) throw new Error('Storage is limited to ' + limit + ' bytes.');
      t[key] = value;
      return true;
    },
  });
}
const storedBytes = storage => Buffer.byteLength(JSON.stringify(Object.fromEntries(Object.entries(storage).map(([k, v]) => [k, JSON.parse(v)]))));

test('a restart restores each stored device exactly as it was emitted', async () => {
  const storage = {};
  const first = start({respond: ok(), storage});
  await first.settle();
  const second = loadConnector('tailscale', {connections, storage, start: START + MIN, respond: () => new Promise(() => {})});
  assert.deepEqual(second.emitted[0].devices.items, first.last().devices.items);
});

test('what’s stored stays under the manifest’s storage with 520 devices, and the read still succeeds', async () => {
  const limit = manifest('tailscale').connector.storage;
  // Long, real-looking names and every optional field filled, so each device is near its largest.
  const long = (i, tail) => 'kubernetes-worker-node-' + String(i).padStart(4, '0') + '-' + tail;
  const many = {devices: Array.from({length: 520}, (_, i) => ({
    ...devices.devices[0], nodeId: 'nLongNodeId' + i + 'CNTRL', id: String(1e15 + i),
    hostname: long(i, 'eu-central-1a-production-cluster'), name: long(i, 'eu-central-1a-production-cluster') + '.tailfe8c.ts.net',
    user: 'platform-engineering-on-call-rotation-' + i + '@a-rather-long-company-domain.example.com',
    tags: ['tag:k8s-worker', 'tag:production', 'tag:eu-central-1', 'tag:monitoring-agent'],
    advertisedRoutes: ['0.0.0.0/0', '::/0', '10.' + (i % 250) + '.0.0/16', '172.16.' + (i % 250) + '.0/24'],
    enabledRoutes: ['0.0.0.0/0', '::/0'],
    updateAvailable: true, multipleConnections: true, tailnetLockError: 'This node is not signed by a trusted tailnet lock key.',
  }))};
  const storage = limitedStorage(limit);
  const c = start({respond: ok(many), storage});
  await c.settle();
  const data = c.last();
  assert.equal(data.devices.error, null, 'storing never fails the read');
  assert.deepEqual([data.devices.items.length, data.devices.total], [500, 520]);
  assert.ok(storage.last, 'a list is stored');
  const size = storedBytes(storage);
  assert.ok(size <= limit, size + ' bytes stored, limit ' + limit);
  const stored = JSON.parse(storage.last);
  assert.ok(stored.items.length > 0 && stored.items.length <= 500);
  assert.equal(stored.total, 520);

  // A restart shows what was stored, as full devices.
  const second = loadConnector('tailscale', {connections, storage, start: START + MIN, respond: () => new Promise(() => {})});
  const shown = second.emitted[0].devices;
  assert.equal(shown.items.length, stored.items.length);
  assert.deepEqual(shown.items[0], data.devices.items[0]);
});

test('a storage write Dashledge refuses leaves the read a success', async () => {
  const storage = new Proxy({}, {set() { throw new Error('Storage is limited to 10 bytes.'); }});
  const c = start({respond: ok(), storage});
  await c.settle();
  assert.equal(c.last().devices.error, null);
  assert.equal(c.last().devices.items.length, 7);
  await c.advance(60 * 1000);
  assert.equal(c.requests.length, 2, 'it keeps reading once a minute');
  assert.equal(c.last().devices.error, null);
});

test('a refused token names itself on the chip, and offers the connection’s fix', async () => {
  const c = start({respond: () => ({status: 401, json: sample('tailscale', 'error-401.json')})});
  await c.settle();
  const f = M.freshness(c.last().devices, START);
  assert.deepEqual([f.kind, f.label, f.short, f.auth], ['stale', 'Token refused', 'Token refused', true]);
  const forbidden = M.freshness({items: [], total: 0, at: 0, error: {kind: 'forbidden', message: 'x'}}, START);
  assert.deepEqual([forbidden.short, forbidden.auth], ['No access', true]);
  const down = M.freshness({items: [], total: 0, at: 0, error: {kind: 'unreachable', message: 'x'}}, START);
  assert.deepEqual([down.label, down.short, down.auth], ['Unavailable', 'Offline', false]);
  // With an older list still on screen, the chip names the problem rather than the age.
  const stale = M.freshness({items: [], total: 0, at: START - 5 * MIN, error: {kind: 'auth', message: 'refused'}}, START);
  assert.deepEqual([stale.label, stale.short, stale.auth], ['Token refused · 5 min ago', 'Token refused', true]);
});
