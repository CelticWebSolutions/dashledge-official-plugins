import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

// Every reply in tests/synology/ is written from Synology's DSM Login Web API Guide and
// the field names community libraries read, not recorded from a NAS: see SOURCES.md.
const s = file => sample('synology', file);
const ADDRESS = 'https://nas.test:5001/';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 10, 29, 18);

const API = {
  'SYNO.API.Info': 'info', 'SYNO.Core.System.Utilization': 'load', 'SYNO.Storage.CGI.Storage': 'storage',
  'SYNO.DSM.Info': 'system', 'SYNO.Core.System': 'server', 'SYNO.Core.Upgrade.Server': 'update',
};
const REPLIES = {
  info: {json: s('api-info.json')}, load: {json: s('utilization.json')}, storage: {json: s('storage.json')},
  system: {json: s('dsm-info.json')}, server: {json: s('system-network.json')}, update: {json: s('upgrade-available.json')},
};

// DSM's replies by API. `over` replaces one: a reply, or a function of (url, init).
const dsm = (over = {}) => (url, init) => {
  const query = new URL(url).searchParams;
  const name = API[query.get('api')];
  if (!name) return {status: 404};
  const o = over[name];
  return o === undefined ? REPLIES[name] : typeof o === 'function' ? o(url, init) : o;
};
const start = (options = {}) => loadConnector('synology', {connections, start: START, ...options});
const apisRead = c => c.requests.map(r => new URL(r.url).searchParams.get('api'));

function model() {
  const {SynologyModel: m} = loadViewScript('synology', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));
}

test('the manifest signs in to DSM with a cookie session and asks for nothing else', () => {
  const m = manifest('synology');
  assert.deepEqual(m.sources.auth, {login: {path: 'webapi/entry.cgi', fields: {
    api: 'SYNO.API.Auth', version: '6', method: 'login', account: '{user}', passwd: '{key}', session: 'Dashledge', format: 'cookie',
  }, session: 'cookie'}});
  assert.equal(m.sources.max, 1);
  assert.deepEqual(m.sources.test, ['webapi/entry.cgi?api=SYNO.DSM.Info&version=2&method=getinfo']);
  assert.equal(m.displayName.serverField, 'server.name');
  assert.deepEqual(m.connector.commands, ['refresh']);
  assert.equal(m.connector.hosts, undefined, 'no host besides the connection');
  assert.deepEqual(m.permissions, ['settings', 'ui']);
  assert.ok(m.description.length <= 140);
});

test('storage, load, the system and an available update arrive in one object', async () => {
  const c = start({respond: dsm()});
  await c.settle();
  assert.deepEqual(apisRead(c), ['SYNO.API.Info', 'SYNO.Core.System.Utilization', 'SYNO.Storage.CGI.Storage', 'SYNO.DSM.Info', 'SYNO.Core.System', 'SYNO.Core.Upgrade.Server'],
    'where the APIs live first, then one read at a time');
  assert.ok(c.requests.every(r => r.method === 'GET' && r.url.startsWith(ADDRESS + 'webapi/entry.cgi?')));
  assert.ok(c.requests.some(r => r.url.includes('api=SYNO.DSM.Info&version=2&method=getinfo')), 'DSM.Info at the highest version both understand');
  const d = c.last();
  assert.equal(d.connected, true);
  assert.equal(d.problem, null);
  assert.equal(d.server.name, 'ExampleNAS', 'displayName.serverField reads server.name');
  assert.equal(JSON.stringify(d).includes('192.0.2'), false, 'nothing of the network settings but the name');

  assert.deepEqual(d.storage.volumes.map(v => [v.name, v.raid, v.fs, v.status, v.description]), [
    ['Volume 1', 'SHR', 'btrfs', 'normal', ''], ['Volume 2', 'Basic', 'btrfs', 'normal', 'Fast'],
  ]);
  assert.equal(d.storage.volumes[0].total, 15519713624064, 'DSM’s string sizes become numbers');
  assert.deepEqual(d.storage.volumes[0].pool.disks, ['sata1', 'sata2', 'sata3']);
  assert.deepEqual(d.storage.disks.map(x => [x.name, x.temp, x.status, x.smart]), [
    ['Drive 1', 34, 'normal', 'normal'], ['Drive 2', 35, 'normal', 'normal'], ['Drive 3', 37, 'normal', 'normal'], ['Drive 4', 31, 'normal', 'normal'],
  ]);
  assert.equal(d.storage.disks[3].life, 97);
  assert.equal('serial' in d.storage.disks[0], false);

  assert.deepEqual(d.load.cpu, {total: 18, user: 11, system: 5, other: 2, load1: 0.52});
  assert.deepEqual(d.load.memory, {percent: 31, total: 3920972 * 1024, used: Math.round(3920972 * 1024 * 0.31)});
  assert.deepEqual(d.load.network, {rx: 1834522, tx: 412790}, 'the "total" interface, in bytes per second');
  assert.deepEqual(d.load.history.cpu, [18]);
  assert.deepEqual(d.load.history.memory, [31], 'memory has its own trend, for its chart');

  assert.deepEqual(d.system, {at: START, error: null, restored: false, model: 'DS920+', ram: 4096, temperature: 41, temperatureWarn: false, uptime: 1094520, version: 'DSM 7.2.2-72806 Update 2'});
  assert.deepEqual([d.update.available, d.update.version], [true, 'DSM 7.2.2-72806 Update 3']);
});

test('each section keeps its own pace: load every 5 s, storage every minute, updates every 6 h', async () => {
  const c = start({respond: dsm()});
  await c.settle();
  const count = api => apisRead(c).filter(a => a === api).length;
  await c.advance(60 * 1000);
  assert.equal(count('SYNO.Core.System.Utilization'), 13);
  assert.equal(count('SYNO.Storage.CGI.Storage'), 2);
  assert.equal(count('SYNO.Core.Upgrade.Server'), 1);
  assert.equal(count('SYNO.API.Info'), 1);
  assert.equal(c.last().load.history.cpu.length, 13);
  assert.equal(c.last().load.history.memory.length, 13);
  await c.advance(10 * 60 * 1000);
  assert.ok(c.last().load.history.cpu.length <= 72, 'the trend keeps 6 minutes');
});

test('only read methods, and never a sign-out', async () => {
  const c = start({respond: dsm()});
  await c.settle();
  await c.advance(61 * 1000);
  await c.command('refresh');
  const methods = new Set(c.requests.map(r => new URL(r.url).searchParams.get('method')));
  assert.deepEqual([...methods].sort(), ['check', 'get', 'getinfo', 'info', 'load_info', 'query']);
  assert.equal(apisRead(c).includes('SYNO.API.Auth'), false);
});

test('a 105 in one section says so there, and the others still read', async () => {
  const c = start({respond: dsm({load: {json: s('error-105-permission.json')}, update: {json: s('error-105-permission.json')}})});
  await c.settle();
  const d = c.last();
  assert.equal(d.problem, null);
  assert.equal(d.load.error.kind, 'permission');
  assert.match(d.load.error.message, /administrators/);
  assert.equal(d.storage.error, null);
  assert.equal(d.storage.volumes.length, 2);
  const before = apisRead(c).filter(a => a === 'SYNO.Core.System.Utilization').length;
  await c.advance(60 * 1000);
  assert.equal(apisRead(c).filter(a => a === 'SYNO.Core.System.Utilization').length, before, 'a refused section waits 10 minutes');
  const m = model();
  assert.equal(m.sectionState(d.load, START, m.MAX_AGE.load).kind, 'permission');
});

test('an API this DSM lacks is left out, not an error for the widget', async () => {
  const info = structuredClone(s('api-info.json'));
  delete info.data['SYNO.Core.Upgrade.Server'];
  const c = start({respond: dsm({info: {json: info}})});
  await c.settle();
  assert.equal(apisRead(c).includes('SYNO.Core.Upgrade.Server'), false);
  const d = c.last();
  assert.equal(d.update.error.kind, 'missing');
  assert.equal(d.problem, null);
  assert.equal(model().update(d), null);
});

test('when DSM ends the session (HTTP 200, code 119) every section waits and the view says to press Test', async () => {
  let expired = false;
  const gone = {json: s('error-119-session.json')};
  const c = start({respond: dsm(Object.fromEntries(['load', 'storage', 'system', 'server', 'update'].map(k => [k, (url) => (expired ? gone : REPLIES[k])])))});
  await c.settle();
  assert.equal(c.last().problem, null);
  expired = true;
  await c.advance(5 * 1000);
  const d = c.last();
  assert.equal(d.problem.kind, 'session');
  assert.match(d.problem.message, /no longer knows the session/);
  assert.equal(d.storage.error.kind, 'session');
  assert.equal(d.storage.volumes.length, 2, 'the last good storage stays');
  const m = model();
  assert.equal(m.freshness(d, START + 5000).label, 'Signed out');
  assert.match(m.problemText(d.problem), /open Settings → Widgets → Synology DSM and press Test/);
  assert.equal(m.sectionState(d.storage, START + 5000, m.MAX_AGE.storage).kind, 'stale');
  // Slowed to once a minute while signed out.
  const n = c.requests.length;
  await c.advance(59 * 1000);
  assert.equal(c.requests.length, n);
  await c.advance(2 * 1000);
  assert.equal(c.requests.length, n + 1, 'one read a minute until the session comes back');
  // The user pressed Test: Dashledge signed in again, and the next read works.
  expired = false;
  await c.advance(60 * 1000);
  assert.equal(c.last().problem, null);
  assert.equal(c.last().storage.error, null);
});

test('a session DSM refuses before any read worked says to check the account, and never to weaken DSM', async () => {
  const c = start({respond: dsm(Object.fromEntries(['load', 'storage', 'system', 'server', 'update'].map(k => [k, {json: s('error-119-session.json')}])))});
  await c.settle();
  const d = c.last();
  assert.equal(d.problem.kind, 'session');
  assert.equal(d.problem.early, true);
  const text = model().problemText(d.problem);
  assert.match(text, /Check the account in Settings → Widgets → Synology DSM/);
  assert.match(text, /SynoToken/);
  assert.doesNotMatch(text, /turn off|disable|switch off|untick/i);
  assert.doesNotMatch(text, /press Test/);
});

test('a NAS that was off at the start isn’t taken for a wrong password', async () => {
  let calls = 0;
  const c = start({respond: () => { calls++; throw new Error(calls === 1 ? 'Server unreachable' : 'Sign-in failed a moment ago. Check the username and password, then try again.'); }});
  await c.settle();
  await c.advance(6 * 1000);
  assert.equal(c.last().problem, null);
  assert.equal(c.last().load.error.kind, 'unreachable');
});

test('a failed sign-in stops every read for 5 minutes, or until Retry', async () => {
  let password = 'wrong';
  const respond = url => {
    if (password === 'wrong') throw new Error('Sign-in didn’t start a session. Check the username and password.');
    return dsm()(url);
  };
  const c = start({respond});
  await c.settle();
  assert.equal(c.requests.length, 1, 'the first refusal stops the cycle');
  const d = c.last();
  assert.equal(d.problem.kind, 'signin');
  assert.equal(d.problem.until, START + 5 * 60 * 1000);
  const m = model();
  assert.equal(m.freshness(d, START).kind, 'problem');
  assert.match(m.problemText(d.problem), /couldn’t sign in.*Retry/);
  await c.advance(4 * 60 * 1000);
  assert.equal(c.requests.length, 1, 'no sign-in storm that would trip DSM’s auto block');
  password = 'right';
  const answer = await c.command('refresh');
  assert.deepEqual(answer, {ok: true, error: null});
  assert.equal(c.last().problem, null);
  assert.equal(c.last().storage.volumes.length, 2);
});

test('a NAS that doesn’t answer, then answers on Retry', async () => {
  let down = true;
  const c = start({respond: url => { if (down) throw new Error('Server unreachable'); return dsm()(url); }});
  await c.settle();
  const d = c.last();
  assert.equal(d.problem, null, 'unreachable isn’t a sign-in problem');
  assert.equal(d.storage.error.kind, 'unreachable');
  assert.equal(d.load.error.kind, 'unreachable');
  assert.equal(model().sectionState(d.storage, START, 0).kind, 'failed');
  down = false;
  await c.command('refresh');
  assert.equal(c.last().storage.error, null);
  assert.equal(model().freshness(c.last(), START).kind, 'live');
});

test('an address that isn’t DSM says so', async () => {
  const c = start({respond: () => ({text: '<html>Sign in</html>'})});
  await c.settle();
  const d = c.last();
  assert.equal(d.storage.error.kind, 'format');
  assert.match(d.storage.error.message, /isn’t DSM’s API/);
});

test('a restart shows the last storage at once, marked stale until DSM answers', async () => {
  const storage = {};
  const first = start({respond: dsm(), storage});
  await first.settle();
  assert.ok(storage.last, 'saved after the first good read');
  const second = start({respond: () => { throw new Error('Server unreachable'); }, storage, start: START + 3600 * 1000});
  const d = second.emitted[0];
  assert.equal(d.storage.restored, true);
  assert.equal(d.storage.volumes.length, 2);
  assert.equal(d.system.model, 'DS920+');
  assert.equal(d.load.at, null, 'load is never restored: an old reading would mislead');
  const m = model();
  assert.equal(m.sectionState(d.storage, START + 3600 * 1000, m.MAX_AGE.storage).kind, 'stale');
  assert.equal(m.freshness(d, START + 3600 * 1000).label, 'Updated 1 hour ago');
});

test('no connection: the view asks for one', async () => {
  const c = loadConnector('synology', {connections: [], respond: dsm(), start: START});
  await c.settle();
  assert.equal(c.requests.length, 0);
  assert.equal(c.last().connected, false);
  assert.equal(model().freshness(c.last(), START).label, 'Not set up');
});

test('the model: volumes, drives and readings', async () => {
  const m = model();
  const c = start({respond: dsm()});
  await c.settle();
  const d = c.last();
  const volumes = m.volumeRows(d.storage);
  assert.deepEqual(volumes.map(v => [v.name, v.reading, v.kind, v.amount, v.free, v.status, v.tone]), [
    ['Volume 1', '74', 'SHR · Btrfs', '10.4 TB of 14.1 TB', '3.7 TB free', 'Healthy', 'ok'],
    ['Volume 2', '26', 'Basic · Btrfs', '112 GB of 429 GB', '317 GB free', 'Healthy', 'ok'],
  ]);
  const disks = m.diskRows(d.storage, 'c');
  assert.deepEqual(disks.map(x => [x.name, x.temp, x.health]), [['Drive 1', '34 °C', 'Healthy'], ['Drive 2', '35 °C', 'Healthy'], ['Drive 3', '37 °C', 'Healthy'], ['Drive 4', '31 °C', 'Healthy']]);
  assert.equal(disks[3].life, '97 % life');
  assert.equal(m.diskRows(d.storage, 'f')[0].temp, '93 °F');
  assert.equal(m.drivesSummary(disks), '4 drives, all healthy');
  assert.deepEqual(volumes.map(v => [v.word, v.note]), [['Healthy', ''], ['Healthy', '']]);
  assert.deepEqual(disks.map(x => x.word), ['Healthy', 'Healthy', 'Healthy', 'Healthy']);
  assert.deepEqual(m.health(volumes, disks), {word: 'Healthy', tone: 'ok'});
  assert.deepEqual(m.facts(d, 'c').map(f => f.text), ['DS920+', 'DSM 7.2.2-72806 Update 2', 'Up 12 d 16 h', '41 °C']);
  assert.deepEqual(m.update(d), {label: 'Update available', detail: 'DSM 7.2.2-72806 Update 3'});
  const v = m.vitals(d.load, 'bytes');
  assert.deepEqual([v.cpu.value, v.memory.value, v.memory.detail, v.down, v.up], ['18', '31', '1.2 GB of 3.7 GB', {value: '1.7', unit: 'MB/s'}, {value: '403', unit: 'KB/s'}]);
  assert.deepEqual(m.vitals(d.load, 'bits').down, {value: '14.7', unit: 'Mbps'});
  assert.equal(m.freshness(d, START).kind, 'live');
});

test('the model: a degraded, nearly full volume and a failing, hot drive', () => {
  const m = model();
  const [volume] = m.volumeRows({volumes: [{id: 'v', name: 'Volume 1', status: 'degraded', raid: 'RAID 5', fs: 'ext4', total: 100, used: 93}]});
  assert.deepEqual([volume.status, volume.statusTone, volume.fill, volume.tone, volume.reading], ['Degraded', 'warning', 'danger', 'danger', '93']);
  assert.equal(m.volumeRows({volumes: [{id: 'v', name: 'V', status: 'crashed', total: 0, used: 0}]})[0].reading, '–');
  const disks = m.diskRows({disks: [
    {id: 'a', name: 'Drive 1', status: 'normal', smart: 'normal', temp: 52},
    {id: 'b', name: 'Drive 2', status: 'crashed', smart: 'failing', temp: 40},
    {id: 'c', name: 'Drive 3', status: 'normal', smart: 'normal', badSectors: true, temp: 38},
    {id: 'd', name: 'Drive 4', status: 'not_use', temp: null},
  ]}, 'c');
  assert.deepEqual(disks.map(x => [x.health, x.tone, x.tempTone]), [
    ['Healthy', 'ok', 'warning'], ['Failing', 'danger', 'ok'], ['Bad sectors', 'warning', 'ok'], ['Not in use', 'muted', 'ok'],
  ]);
  assert.equal(m.drivesSummary(disks), '3 drives need a look');
  // Storage Manager's headline words, with the condition beside them.
  assert.deepEqual([volume.word, volume.note], ['Warning', 'Degraded']);
  assert.equal(m.volumeRows({volumes: [{id: 'v', name: 'V', status: 'crashed'}]})[0].word, 'Crashed');
  assert.equal(m.volumeRows({volumes: [{id: 'v', name: 'V', status: 'read_only'}]})[0].word, 'Critical');
  assert.deepEqual(m.volumeRows({volumes: [{id: 'v', name: 'V', status: 'data_scrubbing'}]}).map(v => [v.word, v.note]), [['Healthy', 'Scrubbing']]);
  assert.deepEqual(disks.map(x => x.word), ['Healthy', 'Crashed', 'Warning', 'Not in use']);
  assert.equal(m.diskRows({disks: [{id: 'e', name: 'Drive 5', status: 'normal', smart: 'failing'}]}, 'c')[0].word, 'Critical');
  assert.deepEqual(m.health([volume], []), {word: 'Critical', tone: 'danger'}, 'a 93 % full volume is critical');
  assert.deepEqual(m.health([], disks.slice(0, 1)), {word: 'Warning', tone: 'warning'}, 'a hot drive is a warning');
  assert.deepEqual(m.health([], disks.slice(2, 3)), {word: 'Warning', tone: 'warning'});
  assert.equal(m.health([], []), null);
  assert.equal(m.drivesSummary(disks.slice(1, 2)), 'Drive 2: failing');
  assert.equal(m.drivesSummary(disks.slice(0, 1)), 'Drive 1: running hot');
});

test('the model: units, uptime and trend lines', () => {
  const m = model();
  assert.equal(m.size(15519713624064), '14.1 TB');
  assert.equal(m.size(null), '–');
  assert.equal(m.size(1012 * 1024 ** 3), '1.0 TB', 'never four digits');
  assert.deepEqual(m.rate(0, 'bytes'), {value: '0', unit: 'B/s'});
  assert.deepEqual(m.rate(125000000, 'bits'), {value: '1.0', unit: 'Gbps'});
  assert.equal(m.uptime(1094520), '12 d 16 h');
  assert.equal(m.uptime(3 * 3600 + 120), '3 h 2 min');
  assert.equal(m.uptime(30), '1 min');
  assert.equal(m.temperature(41, 'f'), '106 °F');
  assert.equal(m.trend([10], 300, 60, 100), '');
  assert.equal(m.trend([0, 50, null, 100], 300, 60, 100), 'M0.0 60.0L100.0 30.0M300.0 0.0');
  assert.ok(m.networkScale({rx: [1e6], tx: [2e6]}) > 2e6);
  assert.equal(m.area([0, 50, null, 100], 300, 60, 100), 'M0.0 60L0.0 60.0L100.0 30.0L100.0 60ZM300.0 60L300.0 0.0L300.0 60Z');
  assert.equal(m.area([10], 300, 60, 100), '');
  assert.deepEqual(m.settings({temperature: 'f', network: 'bits', appearance: 'light'}), {temperature: 'f', network: 'bits', appearance: 'light'});
  assert.deepEqual(m.settings({appearance: 'sepia'}), {temperature: 'c', network: 'bytes', appearance: 'auto'});
});

test('Appearance: Automatic follows Dashledge, Light and Dark keep the placement in one', () => {
  const m = model();
  assert.equal(m.mode(m.settings({}), {mode: 'light'}), 'light');
  assert.equal(m.mode(m.settings({}), {mode: 'dark'}), 'dark');
  assert.equal(m.mode(m.settings({}), undefined), 'dark');
  assert.equal(m.mode(m.settings({appearance: 'dark'}), {mode: 'light'}), 'dark');
  assert.equal(m.mode(m.settings({appearance: 'light'}), {mode: 'dark'}), 'light');
});

test('DSM codes in the 400s from a read are the API’s own errors, not a failed sign-in', async () => {
  const c = start({respond: dsm({update: {json: {success: false, error: {code: 400}}}})});
  await c.settle();
  const d = c.last();
  assert.equal(d.problem, null, 'no sign-in hold');
  assert.equal(d.update.error.kind, 'api');
  assert.equal(d.storage.error, null, 'the other sections still read');
  await c.advance(6 * 1000);
  assert.ok(c.requests.length > 6, 'reads carry on');
});

test('an SSD’s remaining life reads as a number or as DSM 7.2’s {trustable, value}', async () => {
  const storage = s('storage.json');
  const withLife = life => ({json: {...storage, data: {...storage.data, disks: storage.data.disks.map(d => (d.isSsd ? {...d, remain_life: life} : d))}}});
  for (const [life, want] of [[97, 97], [{trustable: true, value: 88}, 88], [{trustable: false, value: 88}, null], [{trustable: true, value: -1}, null], [-1, null]]) {
    const c = start({respond: dsm({storage: withLife(life)})});
    await c.settle();
    assert.equal(c.last().storage.disks[3].life, want, JSON.stringify(life));
  }
});

test('a session DSM ended offers no settings button that can’t fix it', async () => {
  const m = model();
  const state = m.sectionState({at: null, error: {kind: 'session', message: 'x'}}, START, m.MAX_AGE.storage);
  assert.equal(state.fix, false);
});
