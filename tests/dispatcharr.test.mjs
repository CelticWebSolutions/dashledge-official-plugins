// Dispatcharr's tests. The replies in tests/dispatcharr/recorded/ were recorded from a real
// Dispatcharr 0.34.1 with scripts/record-dispatcharr.sh, which keeps the first 15 channels
// and their guide, and replaces provider addresses, credentials and viewers' addresses with
// placeholders. tests/dispatcharr/init.mp4 is the init segment (ftyp + moov) Dispatcharr
// sent for a 720p H.264 + AAC channel with output_format=fmp4.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {loadConnector, loadViewScript, manifest, root, sample} from './harness.mjs';

const ADDRESS = 'http://dispatcharr.test:9191/';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 10, 28, 22, 40);
const recorded = file => sample('dispatcharr', 'recorded/' + file);
const replies = {
  summary: recorded('summary.json'), groups: recorded('groups.json'), profiles: recorded('profiles.json'),
  outputprofiles: recorded('outputprofiles.json'), epgdata: recorded('epgdata.json'), sources: recorded('sources.json'),
  version: recorded('version.json'), grid: recorded('grid.json'), stats: recorded('stats.json'),
  accounts: recorded('accounts.json'), recordings: recorded('recordings.json'),
};
// The recording's own time, so its guide is "now" in the tests.
const firstProgramme = Math.min(...replies.grid.data.map(p => Date.parse(p.start_time)));
const NOW = Number.isFinite(firstProgramme) ? firstProgramme + 45 * 60 * 1000 : START;
const route = url => url.slice(ADDRESS.length).split('?')[0];
const ROUTES = {
  'api/channels/channels/summary/': 'summary', 'api/channels/groups/': 'groups', 'api/channels/profiles/': 'profiles',
  'api/core/outputprofiles/': 'outputprofiles', 'api/epg/epgdata/': 'epgdata', 'api/epg/sources/': 'sources',
  'api/core/version/': 'version', 'api/epg/grid/': 'grid', 'proxy/stats/': 'stats', 'api/m3u/accounts/': 'accounts',
  'api/channels/recordings/': 'recordings',
};

// A Dispatcharr that answers from the recorded replies. `overrides` replaces one route's reply.
function dispatcharr(overrides = {}) {
  return (url, init = {}) => {
    const r = route(url);
    if (r in overrides) return typeof overrides[r] === 'function' ? overrides[r](url, init) : overrides[r];
    if ((init.method || 'GET') !== 'GET') return {status: 200, json: {message: 'ok'}};
    if (r in ROUTES) return {json: replies[ROUTES[r]]};
    return {status: 404};
  };
}
const load = (options = {}) => loadConnector('dispatcharr', {connections, start: NOW, ...options});
async function watched(options = {}) {
  const c = load({respond: dispatcharr(options.overrides), ...options});
  await c.command('watch', {});
  return c;
}

function model() {
  const {DispatcharrModel: m} = loadViewScript('dispatcharr', 'view/model.js');
  return m;
}
const M = model();
const plain = value => JSON.parse(JSON.stringify(value));

// ---- Manifest -------------------------------------------------------------------------------

test('the manifest declares HTTP streams, the images and the commands the plugin uses, and no other host', () => {
  const m = manifest('dispatcharr');
  assert.equal(m.id, 'plugin.dashledge.dispatcharr');
  assert.deepEqual(m.sources.auth, {header: 'X-API-Key'});
  assert.deepEqual(m.sources.test, ['api/accounts/users/me/']);
  assert.deepEqual(m.streams.map(s => [s.id, s.transport]), [['tv', 'http'], ['tv-profile', 'http']]);
  for (const s of m.streams) assert.match(s.path, /^proxy\/ts\/stream\/\{channel\}\?output_format=\{format\}.*&skip_redirect=true$/);
  assert.deepEqual(m.images, ['api/channels/logos/*/cache', 'api/epg/programs/*/poster']);
  assert.equal(m.connector.hosts, undefined, 'no outside host');
  assert.deepEqual(m.connector.commands, ['watch', 'remember', 'stopChannel', 'stopClient', 'nextStream', 'refreshPlaylists', 'refreshGuide', 'record', 'cancelRecording']);
  assert.ok(m.minAppVersion >= '0.12.0', 'HTTP streams arrive in Dashledge 0.12.0');
});

// ---- Connector ------------------------------------------------------------------------------

test('a watched connector emits channels, the guide, what’s streaming and the server’s state', async () => {
  const c = await watched();
  const s = c.last();
  assert.equal(s.error, null);
  assert.equal(s.admin, true);
  assert.equal(s.version, replies.version.version);
  assert.equal(s.channels.length, replies.summary.length);
  for (const ch of s.channels) {
    assert.match(ch.uuid, /^[0-9a-f-]{36}$/);
    assert.equal(typeof ch.name, 'string');
  }
  const numbers = s.channels.map(ch => ch.number ?? Infinity);
  assert.deepEqual(numbers, [...numbers].sort((a, b) => a - b), 'channels come in number order');
  // Every channel with programmes has them in time order, within the window.
  const ids = new Set(s.channels.map(ch => String(ch.id)));
  assert.ok(Object.keys(s.guide).length > 0, 'the recorded guide maps onto channels');
  for (const [id, rows] of Object.entries(s.guide)) {
    assert.ok(ids.has(id));
    for (let i = 0; i < rows.length; i++) {
      assert.equal(rows[i].length, 7);
      assert.ok(rows[i][1] > s.guideFrom && rows[i][0] < s.guideTo);
      if (i) assert.ok(rows[i][0] >= rows[i - 1][0]);
    }
  }
  assert.equal(s.live.length, replies.stats.live.channels.length);
  for (const l of s.live) assert.ok(Array.isArray(l.clients) && typeof l.viewers === 'number');
  assert.equal(s.accounts.length, replies.accounts.length);
  assert.equal(s.sources.length, replies.sources.length);
  const text = JSON.stringify(s);
  for (const secret of ['recorded-user', 'recorded-pass', 'provider.example']) assert.ok(!text.includes(secret), secret + ' never reaches the view');
  // It read the guide for half an hour back to six hours ahead.
  const grid = c.requests.find(r => route(r.url) === 'api/epg/grid/');
  const params = new URL(grid.url).searchParams;
  assert.equal(Date.parse(params.get('end')) - Date.parse(params.get('start')), 6.5 * 60 * 60 * 1000);
});

test('a guide channel uses its EPG data’s tvg_id, and a channel without EPG its own UUID', async () => {
  const c = load({respond: dispatcharr({
    'api/channels/channels/summary/': {json: [
      {id: 1, uuid: '00000000-0000-4000-8000-000000000001', name: 'With EPG', channel_number: 2, epg_data_id: 7},
      {id: 2, uuid: '00000000-0000-4000-8000-000000000002', name: 'Without', channel_number: 1, epg_data_id: null},
      {id: 3, uuid: '00000000-0000-4000-8000-000000000003', name: 'Dummy', channel_number: 3, epg_data_id: 8},
    ]},
    'api/epg/epgdata/': {json: [{id: 7, tvg_id: 'news.example', epg_source: 1}, {id: 8, tvg_id: 'dummy-key', epg_source: 2}]},
    'api/epg/sources/': {json: [{id: 1, name: 'XMLTV', source_type: 'xmltv'}, {id: 2, name: 'Dummy', source_type: 'dummy'}]},
    'api/epg/grid/': {json: {data: [
      {id: '11', tvg_id: 'news.example', title: 'News', start_time: new Date(NOW - 600000).toISOString(), end_time: new Date(NOW + 600000).toISOString(), is_new: true, is_live: false, is_premiere: false, is_finale: false},
      {id: 'dummy-2-x', tvg_id: '00000000-0000-4000-8000-000000000002', title: 'Placeholder', start_time: new Date(NOW).toISOString(), end_time: new Date(NOW + 3600000).toISOString(), is_new: false, is_live: false, is_premiere: false, is_finale: false},
      {id: '12', tvg_id: '00000000-0000-4000-8000-000000000003', title: 'Dummy', season: 2, episode: 5, sub_title: 'Pilot', start_time: new Date(NOW).toISOString(), end_time: new Date(NOW + 3600000).toISOString(), is_new: false, is_live: true, is_premiere: false, is_finale: false},
    ]}},
  })});
  await c.command('watch', {});
  {
    const s = c.last();
    assert.deepEqual(s.channels.map(ch => ch.name), ['Without', 'With EPG', 'Dummy']);
    assert.equal(s.guide[1][0][2], 'News');
    assert.equal(s.guide[1][0][5], 'n');
    assert.equal(s.guide[2][0][2], 'Placeholder');
    assert.equal(s.guide[2][0][6], '', 'a placeholder programme has no id to record or show a poster for');
    assert.deepEqual(s.guide[3][0].slice(2, 7), ['Dummy', 'Pilot · S2 E5', '', 'l', '12'], 'a dummy-EPG channel is keyed by its UUID');
  }
});

test('a key that isn’t an Admin user’s still shows channels and the guide, without admin data', async () => {
  const forbidden = {status: 403, json: {detail: 'You do not have permission to perform this action.'}};
  const c = await watched({overrides: {'proxy/stats/': forbidden, 'api/m3u/accounts/': forbidden, 'api/channels/recordings/': forbidden}});
  const s = c.last();
  assert.equal(s.error, null);
  assert.equal(s.admin, false);
  assert.ok(s.channels.length > 0);
  assert.deepEqual(s.live, []);
  await assert.rejects(c.command('stopChannel', {channel: s.channels[0].uuid}), /Admin/);
  // It stops asking for admin routes.
  const before = c.requests.filter(r => route(r.url) === 'proxy/stats/').length;
  await c.advance(30 * 1000);
  assert.equal(c.requests.filter(r => route(r.url) === 'proxy/stats/').length, before);
});

test('an unreachable server or a refused key is the snapshot’s error, and a retry clears it', async () => {
  let down = true;
  const c = load({respond: (url, init) => { if (down) throw new Error('connection refused'); return dispatcharr()(url, init); }});
  await c.command('watch', {});
  assert.equal(c.last().error.kind, 'unreachable');
  down = false;
  await c.command('watch', {refresh: true});
  assert.equal(c.last().error, null);
  assert.ok(c.last().channels.length > 0);

  const refused = await watched({overrides: {'api/channels/channels/summary/': {status: 401, json: {detail: 'Invalid API key'}}}});
  assert.equal(refused.last().error.kind, 'auth');
});

test('it polls stats every 3 seconds while watched, and stops when nobody watches', async () => {
  const c = await watched();
  const count = () => c.requests.filter(r => route(r.url) === 'proxy/stats/').length;
  const first = count();
  await c.advance(9 * 1000);
  assert.ok(count() >= first + 2, 'stats every few seconds');
  await c.advance(5 * 60 * 1000);
  const idle = count();
  await c.advance(60 * 1000);
  assert.equal(count(), idle, 'no polling with nobody watching');
  await c.command('watch', {});
  assert.ok(count() > idle);
});

test('admin commands send Dispatcharr’s own requests and refuse anything malformed', async () => {
  const c = await watched();
  const uuid = c.last().channels[0].uuid, id = c.last().channels[0].id;
  const sent = () => c.requests.filter(r => r.method !== 'GET').map(r => [r.method, route(r.url), r.body ? JSON.parse(r.body) : null]);
  await c.command('stopChannel', {channel: uuid});
  await c.command('stopClient', {channel: uuid, client: 'client_1764369309123_4821'});
  await c.command('nextStream', {channel: uuid});
  await c.command('refreshPlaylists', {});
  await c.command('refreshPlaylists', {account: 3});
  await c.command('refreshGuide', {source: 2});
  await c.command('record', {channel: id, start: NOW + 60000, end: NOW + 3600000, title: 'Show', program: '42'});
  await c.command('cancelRecording', {id: 9});
  const requests = sent();
  assert.deepEqual(requests.slice(0, 6), [
    ['POST', 'proxy/ts/stop/' + uuid, null],
    ['POST', 'proxy/ts/stop_client/' + uuid, {client_id: 'client_1764369309123_4821'}],
    ['POST', 'proxy/ts/next_stream/' + uuid, null],
    ['POST', 'api/m3u/refresh/', null],
    ['POST', 'api/m3u/refresh/3/', null],
    ['POST', 'api/epg/import/', {id: 2}],
  ]);
  const [method, path, body] = requests[6];
  assert.deepEqual([method, path, body.channel, body.start_time, body.end_time], ['POST', 'api/channels/recordings/', id, new Date(NOW + 60000).toISOString(), new Date(NOW + 3600000).toISOString()]);
  assert.equal(body.custom_properties.program.title, 'Show');
  assert.equal(body.custom_properties.program.id, 42);
  assert.deepEqual(requests[7], ['DELETE', 'api/channels/recordings/9/', null]);

  for (const [command, args] of [['stopChannel', {channel: '../api/core/settings'}], ['stopClient', {channel: uuid, client: 'a b'}],
    ['refreshGuide', {source: -1}], ['record', {channel: id, start: NOW + 10, end: NOW}], ['record', {channel: id, start: NOW - 7200000, end: NOW - 3600000}],
    ['cancelRecording', {id: '9/../1'}]]) {
    await assert.rejects(c.command(command, args), undefined, command + ' ' + JSON.stringify(args));
  }
  assert.equal(sent().length, 8, 'nothing malformed was sent');
});

test('a failed command says Dispatcharr’s reason', async () => {
  const c = await watched({overrides: {['proxy/ts/stop/' + replies.summary[0].uuid]: {status: 404, json: {error: 'Channel not found'}}}});
  await assert.rejects(c.command('stopChannel', {channel: c.last().channels.find(ch => ch.uuid === replies.summary[0].uuid.toLowerCase()).uuid}), /Channel not found/);
});

test('the channels last watched survive a restart', async () => {
  const storage = {};
  const first = await watched({storage});
  const [a, b] = first.last().channels;
  await first.command('remember', {panes: [a.uuid, b.uuid, 'not-a-uuid']});
  const second = await watched({storage});
  assert.deepEqual(second.last().panes, [a.uuid, b.uuid]);
});

test('no connection says so', () => {
  const c = loadConnector('dispatcharr', {connections: []});
  assert.equal(c.last().error.kind, 'unconnected');
});

// ---- View model -----------------------------------------------------------------------------

test('the init segment Dispatcharr sends gives the codecs to play it with', () => {
  const init = new Uint8Array(readFileSync(join(root, 'tests', 'dispatcharr', 'init.mp4')));
  const found = plain(M.initSegment(init));
  assert.deepEqual(found, {complete: true, end: init.length, codecs: ['avc1.640028', 'mp4a.40.2'], unsupported: [], mime: 'video/mp4; codecs="avc1.640028,mp4a.40.2"'});
  assert.equal(M.initSegment(init.subarray(0, 700)).complete, false, 'waits for all of moov');
  assert.equal(M.isMp4(init), true);
  assert.equal(M.isTransportStream(init), false);
});

test('MPEG-TS is recognised and cut where a video frame starts', () => {
  const packet = (pusi, video) => {
    const p = new Uint8Array(188).fill(0xff);
    p[0] = 0x47; p[1] = pusi ? 0x40 : 0; p[2] = 0x44; p[3] = 0x10;
    if (pusi) p.set([0, 0, 1, video ? 0xe0 : 0xc0], 4);
    return p;
  };
  const ts = new Uint8Array(188 * 5);
  [packet(true, true), packet(false), packet(true, false), packet(true, true), packet(false)].forEach((p, i) => ts.set(p, i * 188));
  assert.equal(M.isTransportStream(ts), true);
  assert.equal(M.lastVideoStart(ts), 3 * 188);
  assert.equal(M.lastVideoStart(ts.subarray(0, 188 * 3)), 0);
  assert.equal(M.lastVideoStart(ts.subarray(188, 188 * 3)), -1);
});

test('refused streams say why, and retry only where it helps', () => {
  const at = (status, message) => plain(M.streamProblem(status, message));
  assert.equal(at(429).state, 'limit');
  assert.equal(at(429).retry, 30000);
  assert.equal(at(403).retry, 0);
  assert.equal(at(302).state, 'refused');
  assert.equal(at(502).state, 'unavailable');
  assert.equal(at(0, 'Stream limit: this placement may keep at most 4 streams open.').state, 'capped');
  assert.equal(at(0, 'Server unreachable').state, 'reconnecting');
});

test('a placement shows all channels or one profile’s, and what’s on now', () => {
  const data = {channels: [{id: 1, uuid: 'a'}, {id: 2, uuid: 'b'}, {id: 3, uuid: 'c'}], profiles: [{id: 5, name: 'Kids', channels: [3, 1]}]};
  assert.deepEqual(plain(M.visibleChannels(data, 'all')).map(c => c.id), [1, 2, 3]);
  assert.deepEqual(plain(M.visibleChannels(data, '5')).map(c => c.id), [1, 3]);
  assert.deepEqual(plain(M.visibleChannels(data, '9')).map(c => c.id), [1, 2, 3], 'a deleted profile shows everything');
  const rows = [[0, 100, 'A'], [100, 200, 'B'], [200, 300, 'C']];
  const on = plain(M.nowAndNext(rows, 150));
  assert.equal(on.now[2], 'B');
  assert.equal(on.next[2], 'C');
  assert.equal(on.progress, 0.5);
  assert.equal(M.nowAndNext(undefined, 1).now, null);
  const placed = plain(M.timeline(rows, 50, 250, 200));
  assert.deepEqual(placed.map(p => [p.row[2], p.x, p.w, p.cut]), [['A', 0, 50, true], ['B', 50, 100, false], ['C', 150, 50, false]]);
  const w = plain(M.guideWindow(Date.UTC(2026, 0, 1, 10, 44), 3 * 3600000));
  assert.equal(w.from, Date.UTC(2026, 0, 1, 10, 0));
  assert.equal(M.settings({layout: 'nope'}).layout, 'guide');
  assert.equal(M.bitrate(4200), '4.2 Mb/s');
  assert.equal(M.duration(3725), '1 h 02 min');
});
