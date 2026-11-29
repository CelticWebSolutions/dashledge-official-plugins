// Dispatcharr's tests. The replies in tests/dispatcharr/recorded/ were recorded from a real
// Dispatcharr 0.34.1 with scripts/record-dispatcharr.sh, which keeps the first 15 channels
// and their guide, and replaces provider addresses, credentials and viewers' addresses with
// placeholders. tests/dispatcharr/init.mp4 is the init segment (ftyp + moov) Dispatcharr
// sent for a 720p H.264 + AAC channel with output_format=fmp4.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {loadConnector, loadViewScript, manifest, root, sample} from './harness.mjs';

const ADDRESS = 'http://dispatcharr.test:9191/';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 10, 28, 22, 40);
const HAVE = existsSync(join(root, 'tests', 'dispatcharr', 'recorded', 'summary.json'));
const NO_RECORDING = !HAVE && 'no recording; run scripts/record-dispatcharr.sh';
const EMPTY = {summary: [], channels: [], streams: [], logos: [], grid: {data: []}, stats: {live: {channels: []}}, version: {version: '0.34.1'}};
const recorded = file => (HAVE ? sample('dispatcharr', 'recorded/' + file) : EMPTY[file.replace('.json', '')] ?? []);
const replies = {
  summary: recorded('summary.json'), channels: recorded('channels.json'), streams: recorded('streams.json'), logos: recorded('logos.json'), groups: recorded('groups.json'), profiles: recorded('profiles.json'),
  outputprofiles: recorded('outputprofiles.json'), epgdata: recorded('epgdata.json'), sources: recorded('sources.json'),
  version: recorded('version.json'), grid: recorded('grid.json'), stats: recorded('stats.json'),
  accounts: recorded('accounts.json'), recordings: recorded('recordings.json'),
};
// The recording's own time, so its guide is "now" in the tests.
const firstProgramme = Math.min(...replies.grid.data.map(p => Date.parse(p.start_time)));
const NOW = Number.isFinite(firstProgramme) ? firstProgramme + 45 * 60 * 1000 : START;
const route = url => url.slice(ADDRESS.length).split('?')[0];
const ROUTES = {
  'api/channels/channels/': 'channels', 'api/channels/logos/': 'logos', 'api/channels/groups/': 'groups', 'api/channels/profiles/': 'profiles',
  'api/core/outputprofiles/': 'outputprofiles', 'api/epg/epgdata/': 'epgdata', 'api/epg/sources/': 'sources',
  'api/core/version/': 'version', 'api/epg/grid/': 'grid', 'proxy/stats/': 'stats', 'api/m3u/accounts/': 'accounts',
  'api/channels/recordings/': 'recordings',
};

// A Dispatcharr that answers from the recorded replies. `overrides` replaces one route's reply.
function dispatcharr(overrides = {}) {
  return (url, init = {}) => {
    const r = route(url);
    if (r in overrides) return typeof overrides[r] === 'function' ? overrides[r](url, init) : overrides[r];
    if (r === 'api/channels/streams/by-ids/') return {json: replies.streams};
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
  assert.deepEqual(m.images, ['api/channels/logos/*/cache', 'api/epg/programs/*/poster', 'https://logos.json.schedulesdirect.org/stationLogos/*']);
  assert.deepEqual(m.connector.hosts, ['https://logos.json.schedulesdirect.org'], 'only Schedules Direct’s station logos, for guide logos');
  assert.deepEqual(m.settings.find(x => x.id === 'logos').options.map(o => o.value), ['channel', 'm3u', 'epg']);
  assert.deepEqual(m.connector.commands, ['watch', 'remember', 'stopChannel', 'stopClient', 'nextStream', 'refreshPlaylists', 'refreshGuide', 'record', 'cancelRecording', 'stopRecording', 'catalog', 'guide', 'details']);
  assert.ok(m.minAppVersion >= '0.12.0', 'HTTP streams arrive in Dashledge 0.12.0');
});

// ---- Connector ------------------------------------------------------------------------------

test('a watched connector emits what’s streaming and the server’s state, and serves channels and the guide', {skip: NO_RECORDING}, async () => {
  const c = await watched();
  const s = c.last();
  assert.equal(s.error, null);
  assert.equal(s.admin, true);
  assert.equal(s.version, replies.version.version);
  assert.equal(s.count, replies.summary.length);
  assert.ok(s.catalogRev > 0 && s.guideRev > 0);
  assert.equal(s.channels, undefined, 'the channel list isn’t in every snapshot');
  assert.equal(s.guide, undefined, 'nor is the guide');
  const catalog = await c.command('catalog');
  const guide = await c.command('guide');
  assert.equal(catalog.rev, s.catalogRev);
  assert.equal(guide.rev, s.guideRev);
  assert.equal(catalog.channels.length, replies.summary.length);
  for (const ch of catalog.channels) {
    assert.match(ch.uuid, /^[0-9a-f-]{36}$/);
    assert.equal(typeof ch.name, 'string');
  }
  const numbers = catalog.channels.map(ch => ch.number ?? Infinity);
  assert.deepEqual(numbers, [...numbers].sort((a, b) => a - b), 'channels come in number order');
  // Every channel with programmes has them in time order, within the window.
  const ids = new Set(catalog.channels.map(ch => String(ch.id)));
  assert.ok(Object.keys(guide.guide).length > 0, 'the recorded guide maps onto channels');
  for (const [id, rows] of Object.entries(guide.guide)) {
    assert.ok(ids.has(id));
    for (let i = 0; i < rows.length; i++) {
      assert.equal(rows[i].length, 6);
      assert.ok(rows[i][1] > guide.from && rows[i][0] < guide.to);
      if (i) assert.ok(rows[i][0] >= rows[i - 1][0]);
    }
  }
  assert.equal(s.live.length, replies.stats.live.channels.length);
  for (const l of s.live) assert.ok(Array.isArray(l.clients) && typeof l.viewers === 'number');
  assert.equal(s.accounts.length, replies.accounts.length);
  assert.equal(s.sources.length, replies.sources.length);
  const text = JSON.stringify([s, catalog, guide]);
  for (const secret of ['recorded-user', 'recorded-pass', 'provider.example']) assert.ok(!text.includes(secret), secret + ' never reaches the view');
  // It read the guide for half an hour back to six hours ahead.
  const grid = c.requests.find(r => route(r.url) === 'api/epg/grid/');
  const params = new URL(grid.url).searchParams;
  assert.equal(Date.parse(params.get('end')) - Date.parse(params.get('start')), 6.5 * 60 * 60 * 1000);
});

test('each channel carries the logo its playlist and its guide give it, where Dashledge can load it', {skip: NO_RECORDING}, async () => {
  const c = await watched();
  const {channels} = await c.command('catalog');
  const cachedUrls = new Map(replies.logos.results.map(l => [l.url, l.id]));
  const streamLogo = new Map(replies.streams.map(st => [st.id, st.logo_url]));
  const icons = new Map(replies.epgdata.map(e => [e.id, e.icon_url]));
  for (const ch of channels) {
    const raw = replies.summary.find(x => x.uuid.toLowerCase() === ch.uuid);
    const m3u = streamLogo.get(raw.streams[0]);
    assert.equal(ch.m3uLogo, cachedUrls.get(m3u) ?? null, ch.name + ': the playlist logo, when Dispatcharr caches it');
    const icon = icons.get(raw.epg_data_id) || '';
    if (icon.startsWith('https://logos.json.schedulesdirect.org/')) assert.equal('https://logos.json.schedulesdirect.org/' + ch.epgArt, icon.split('?')[0]);
    else assert.equal(ch.epgArt, '');
  }
  assert.ok(channels.some(ch => ch.epgArt), 'the recording has Schedules Direct station logos');
  const requests = c.requests.map(r => [r.method, route(r.url)]);
  assert.ok(requests.some(([m, r]) => m === 'POST' && r === 'api/channels/streams/by-ids/'));
});

test('stats count live channels, viewers and each playlist’s connections in use, without its patterns', {skip: NO_RECORDING}, async () => {
  const c = await watched();
  const s = c.last();
  const live = replies.stats.live.channels;
  assert.equal(s.totals.channels, live.length);
  assert.equal(s.totals.viewers, live.reduce((n, x) => n + x.client_count, 0));
  for (const a of s.accounts) {
    const raw = replies.accounts.find(x => x.id === a.id);
    const mine = new Set(raw.profiles.filter(p => p.is_active !== false).map(p => p.id));
    assert.equal(a.inUse, live.filter(x => mine.has(x.m3u_profile_id)).length, a.name);
    const caps = raw.profiles.filter(p => p.is_active !== false).map(p => p.max_streams);
    assert.equal(a.capacity, caps.length && caps.every(Boolean) ? caps.reduce((x, y) => x + y, 0) : caps.length ? null : raw.max_streams || null);
  }
  const text = JSON.stringify(s);
  assert.ok(!text.includes('recorded-pattern') && !text.includes('recorded-replace'), 'connection patterns never reach the view');
  assert.ok(s.live.every(l => !('bytes' in l)), 'raw byte counts stay in the connector');
});

test('a channel’s bitrate is measured between changes of its byte count, and a stalled count reads 0', async () => {
  const uuid = '00000000-0000-4000-8000-000000000001';
  let bytes = 0, at = NOW / 1000;
  const reply = () => ({json: {timestamp: at, live: {channels: [{channel_id: uuid, channel_name: 'News', client_count: 2, total_bytes: bytes, avg_bitrate_kbps: 3000, m3u_profile_id: 5, clients: []}]},
    vod: {vod_connections: [{content_type: 'episode', content_name: 'Pilot', content_metadata: {series_name: 'A Show', season_number: 1, episode_number: 2, episode_name: 'Pilot', duration_secs: 1800}, m3u_profile_id: 5, position_seconds: 600, client_ip: '192.0.2.5', user_agent: 'Kodi', connected_at: at - 60}]},
    catchup: {timeshift_sessions: [{channel_uuid: uuid, channel_name: 'News', programme_start: '2026-11-28T20:00:00Z', paused: true, avg_bitrate_kbps: 2500, m3u_profile_id: 6, ip_address: '192.0.2.6', user_agent: 'TiviMate', connected_at: at - 30}]}}});
  const c = await watched({overrides: {
    'proxy/stats/': () => reply(),
    'api/m3u/accounts/': {json: [{id: 1, name: 'Provider', is_active: true, max_streams: 0, profiles: [
      {id: 5, name: 'Line 1', max_streams: 1, is_active: true, search_pattern: 'user:secret'}, {id: 6, name: 'Line 2', max_streams: 1, is_active: true}]}]},
  }});
  const readings = [];
  // The count moves every 5 seconds by 2.5 MB (4 Mb/s); readings come every 3.
  for (let t = 3; t <= 30; t += 3) {
    at = NOW / 1000 + t;
    bytes = Math.floor(t / 5) * 2500000;
    await c.advance(3000);
    readings.push(c.last().live[0].rate);
  }
  const live = c.last().live[0];
  assert.ok(live.history.length >= 4, 'a reading per change of the count');
  for (const kbps of live.history.slice(1)) assert.ok(Math.abs(kbps - 4000) <= 1400, 'about 4 Mb/s: ' + kbps);
  assert.ok(!readings.slice(2).includes(0), 'no zero between changes');
  const s = c.last();
  assert.deepEqual(s.vod.map(v => [v.kind, v.title, v.detail, v.position, v.length]), [['episode', 'A Show', 'S1 E2 · Pilot', 600, 1800]]);
  assert.deepEqual(s.catchup.map(t => [t.name, t.paused, t.kbps, t.start]), [['News', true, 2500, Date.parse('2026-11-28T20:00:00Z')]]);
  assert.equal(s.accounts[0].inUse, 3, 'live, on demand and catch-up each hold a connection');
  assert.equal(s.accounts[0].capacity, 2);
  assert.equal(s.totals.viewers, 4);
  assert.ok(!JSON.stringify(s).includes('secret'));
  // The count stops moving: after 20 seconds the channel reads 0.
  for (let t = 33; t <= 60; t += 3) { at = NOW / 1000 + t; await c.advance(3000); }
  assert.equal(c.last().live[0].rate, 0);
});

test('graphs, ffmpeg speed and connection use read as shown', () => {
  assert.deepEqual(plain(M.sparkPath([1000])), {line: '', area: ''});
  const path = plain(M.sparkPath([0, 2000, 0, 2000]));
  assert.match(path.line, /^M0 [0-9.]+L/);
  assert.ok(path.area.endsWith('L100 30L0 30Z'));
  assert.deepEqual(plain(M.speed(1.01)), {text: '1.01×', slow: false});
  assert.equal(M.speed(0.8).slow, true);
  assert.equal(M.speed(undefined).text, '');
  assert.deepEqual(plain(M.usage({inUse: 2, capacity: 14})), {text: '2 of 14 in use', share: 2 / 14, full: false});
  assert.equal(M.usage({inUse: 2, capacity: 2}).full, true);
  assert.deepEqual(plain(M.usage({inUse: 1, capacity: null})), {text: '1 in use · no limit', share: null, full: false});
  assert.equal(M.settings({layout: 'stats'}).layout, 'stats');
});

test('a logo comes from the chosen source, else the channel’s own', () => {
  const ch = {logo: 5, m3uLogo: 7, epgLogo: null, epgArt: 'stationLogos/s1_dark_360w_270h.png'};
  assert.equal(M.logoPath(ch, 'channel'), 'api/channels/logos/5/cache');
  assert.equal(M.logoPath(ch, 'm3u'), 'api/channels/logos/7/cache');
  assert.equal(M.logoPath(ch, 'epg'), 'https://logos.json.schedulesdirect.org/stationLogos/s1_dark_360w_270h.png');
  assert.equal(M.logoPath({...ch, epgArt: '', epgLogo: 9}, 'epg'), 'api/channels/logos/9/cache');
  assert.equal(M.logoPath({...ch, epgArt: '', m3uLogo: null}, 'epg'), 'api/channels/logos/5/cache');
  assert.equal(M.logoPath({...ch, m3uLogo: null}, 'm3u'), 'api/channels/logos/5/cache');
  assert.equal(M.logoPath({logo: null}, 'channel'), '');
  assert.equal(M.settings({logos: 'epg'}).logos, 'epg');
  assert.equal(M.settings({logos: 'nope'}).logos, 'channel');
});

test('a guide channel uses its EPG data’s tvg_id, and a channel without EPG its own UUID', async () => {
  const c = load({respond: dispatcharr({
    'api/channels/channels/': {json: [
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
  const {channels} = await c.command('catalog');
  const {guide} = await c.command('guide');
  assert.deepEqual(channels.map(ch => ch.name), ['Without', 'With EPG', 'Dummy']);
  assert.equal(channels[0].tvg, undefined, 'only what the view uses');
  assert.equal(guide[1][0][2], 'News');
  assert.equal(guide[1][0][4], 'n');
  assert.equal(guide[2][0][2], 'Placeholder');
  assert.equal(guide[2][0][5], '', 'a placeholder programme has no id to record or show a poster for');
  assert.deepEqual(guide[3][0].slice(2, 6), ['Dummy', 'Pilot · S2 E5', 'l', '12'], 'a dummy-EPG channel is keyed by its UUID');
  assert.deepEqual(await c.command('details', {channel: 1, start: NOW - 600000}), {description: ''});
});

test('a key that isn’t an Admin user’s still shows channels and the guide, without admin data', {skip: NO_RECORDING}, async () => {
  const forbidden = {status: 403, json: {detail: 'You do not have permission to perform this action.'}};
  const c = await watched({overrides: {'proxy/stats/': forbidden, 'api/m3u/accounts/': forbidden, 'api/channels/recordings/': forbidden}});
  const s = c.last();
  assert.equal(s.error, null);
  assert.equal(s.admin, false);
  assert.ok(s.count > 0);
  assert.deepEqual(s.live, []);
  await assert.rejects(c.command('stopChannel', {channel: (await c.command('catalog')).channels[0].uuid}), /Admin/);
  // It stops asking for admin routes.
  const before = c.requests.filter(r => route(r.url) === 'proxy/stats/').length;
  await c.advance(30 * 1000);
  assert.equal(c.requests.filter(r => route(r.url) === 'proxy/stats/').length, before);
});

test('an unreachable server or a refused key is the snapshot’s error, and a retry clears it', {skip: NO_RECORDING}, async () => {
  let down = true;
  const c = load({respond: (url, init) => { if (down) throw new Error('connection refused'); return dispatcharr()(url, init); }});
  await c.command('watch', {});
  assert.equal(c.last().error.kind, 'unreachable');
  down = false;
  await c.command('watch', {refresh: true});
  assert.equal(c.last().error, null);
  assert.ok(c.last().count > 0);

  const refused = await watched({overrides: {'api/channels/channels/': {status: 401, json: {detail: 'Invalid API key'}}}});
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

test('admin commands send Dispatcharr’s own requests and refuse anything malformed', {skip: NO_RECORDING}, async () => {
  const c = await watched();
  const first = (await c.command('catalog')).channels[0];
  const uuid = first.uuid, id = first.id;
  // Reading stream logos is a POST too; only the changes count here.
  const sent = () => c.requests.filter(r => r.method !== 'GET' && route(r.url) !== 'api/channels/streams/by-ids/').map(r => [r.method, route(r.url), r.body ? JSON.parse(r.body) : null]);
  await c.command('stopChannel', {channel: uuid});
  await c.command('stopClient', {channel: uuid, client: 'client_1764369309123_4821'});
  await c.command('nextStream', {channel: uuid});
  await c.command('refreshPlaylists', {});
  await c.command('refreshPlaylists', {account: 3});
  await c.command('refreshGuide', {source: 2});
  await c.command('record', {channel: id, start: NOW + 60000, end: NOW + 3600000, title: 'Show', program: '42'});
  await c.command('cancelRecording', {id: 9});
  await c.command('stopRecording', {id: 10});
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
  assert.deepEqual(requests[8], ['POST', 'api/channels/recordings/10/stop/', null], 'a recording under way stops and keeps what it has');

  for (const [command, args] of [['stopChannel', {channel: '../api/core/settings'}], ['stopClient', {channel: uuid, client: 'a b'}],
    ['refreshGuide', {source: -1}], ['record', {channel: id, start: NOW + 10, end: NOW}], ['record', {channel: id, start: NOW - 7200000, end: NOW - 3600000}],
    ['cancelRecording', {id: '9/../1'}]]) {
    await assert.rejects(c.command(command, args), undefined, command + ' ' + JSON.stringify(args));
  }
  assert.equal(sent().length, 9, 'nothing malformed was sent');
});

test('a failed command says Dispatcharr’s reason', {skip: NO_RECORDING}, async () => {
  const uuid = replies.summary[0].uuid.toLowerCase();
  const c = await watched({overrides: {['proxy/ts/stop/' + uuid]: {status: 404, json: {error: 'Channel not found'}}}});
  await assert.rejects(c.command('stopChannel', {channel: uuid}), /Channel not found/);
});

test('the channels last watched survive a restart', {skip: NO_RECORDING}, async () => {
  const storage = {};
  const first = await watched({storage});
  const [a, b] = (await first.command('catalog')).channels;
  await first.command('remember', {panes: [a.uuid, b.uuid, 'not-a-uuid']});
  const second = await watched({storage});
  assert.deepEqual(second.last().panes, [a.uuid, b.uuid]);
});

test('a large lineup stays under Dashledge’s 1 MiB limit in every snapshot and reply', async () => {
  const uuid = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
  const summary = Array.from({length: 1500}, (_, i) => ({id: i + 1, uuid: uuid(i + 1), name: 'A rather long channel name number ' + (i + 1), channel_number: i + 1, epg_data_id: null, logo_id: i + 1}));
  const data = [];
  for (const ch of summary) for (let k = 0; k < 30; k++) {
    data.push({id: String(ch.id * 100 + k), tvg_id: ch.uuid, title: 'A programme with a long enough title ' + k, sub_title: 'And an episode name', description: 'x'.repeat(400),
      start_time: new Date(NOW - 30 * 60000 + k * 15 * 60000).toISOString(), end_time: new Date(NOW - 15 * 60000 + k * 15 * 60000).toISOString(), is_new: k % 3 === 0, is_live: false, is_premiere: false, is_finale: false});
  }
  const c = await watched({overrides: {'api/channels/channels/': {json: summary}, 'api/epg/grid/': {json: {data}}, 'api/epg/epgdata/': {json: []}}});
  const size = value => JSON.stringify(value).length;
  const catalog = await c.command('catalog');
  const guide = await c.command('guide');
  assert.equal(catalog.channels.length, 1500, 'every channel fits');
  assert.ok(size(catalog) < 1024 * 1024, 'catalog ' + size(catalog));
  assert.ok(size(guide) < 1024 * 1024, 'guide ' + size(guide));
  assert.ok(guide.to - guide.from >= 60 * 60 * 1000, 'at least the next hour fits');
  assert.ok(Object.keys(guide.guide).length > 1000, 'for the whole lineup');
  for (const snapshot of c.emitted) assert.ok(size(snapshot) < 64 * 1024, 'snapshot ' + size(snapshot));
  assert.equal((await c.command('details', {channel: 1, start: NOW - 30 * 60000})).description.length, 280);
});

test('without the EPG data list, a channel’s own tvg_id keys its guide, and the guide says why', async () => {
  const c = await watched({overrides: {
    'api/channels/channels/': {json: [{id: 1, uuid: '00000000-0000-4000-8000-000000000001', name: 'News', channel_number: 1, epg_data_id: 7, tvg_id: 'news.example'}]},
    'api/epg/epgdata/': {status: 500, json: {detail: 'boom'}},
    'api/epg/grid/': {json: {data: [{id: '1', tvg_id: 'news.example', title: 'Headlines', start_time: new Date(NOW - 60000).toISOString(), end_time: new Date(NOW + 60000).toISOString(), is_new: false, is_live: false, is_premiere: false, is_finale: false}]}},
  }});
  assert.equal((await c.command('guide')).guide[1][0][2], 'Headlines');
  assert.equal(c.last().errors.epgdata.status, 500);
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

test('the picture is a <video> imported from its template, never cloned', async () => {
  // WebKit gives a <video> cloned out of a template's inert document no video layer: it
  // decodes and plays, and shows black. importNode creates it in the page's own document.
  const {readFile} = await import('node:fs/promises');
  const view = await readFile(new URL('../plugins/dispatcharr/view/view.js', import.meta.url), 'utf8');
  const html = await readFile(new URL('../plugins/dispatcharr/view/index.html', import.meta.url), 'utf8');
  assert.match(view, /document\.importNode\(\$\('paneTemplate'\)\.content\.firstElementChild, true\)/);
  assert.doesNotMatch(view, /\.content\.[\w.]*cloneNode\(/);
  assert.doesNotMatch(html, /<canvas/);
});
