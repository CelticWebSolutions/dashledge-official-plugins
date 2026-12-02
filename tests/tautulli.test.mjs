import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

// The replies in tests/tautulli/*.json are written from Tautulli's own API source (docstrings
// and the code that builds each reply) with invented titles, users and addresses, because no
// Tautulli server was at hand: see tests/tautulli/SOURCES.md.
const R = f => sample('tautulli', f + '.json');
const ADDRESS = 'http://tautulli.test:8181/';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 10, 27, 19);
const STATS = ['top_movies', 'top_tv', 'top_music', 'top_users', 'top_platforms'];
const api = (cmd, extra = '') => ADDRESS + 'api/v2?cmd=' + cmd + extra;
const READS = [
  api('get_server_friendly_name'), api('get_tautulli_info'), api('server_status'), api('get_activity'),
  api('get_recently_added', '&count=24'), api('get_plays_by_date', '&time_range=30&y_axis=plays'),
  ...STATS.map(id => api('get_home_stats', '&stat_id=' + id + '&time_range=30&stats_type=plays&stats_count=5')),
];

// Recorded replies by command. `over[cmd]` replaces one command's reply; a function is called;
// `over.all` replaces every reply.
const tautulli = (over = {}) => url => {
  if (over.all) return typeof over.all === 'function' ? over.all(url) : over.all;
  const q = new URL(url).searchParams;
  const cmd = q.get('cmd');
  const o = over[cmd];
  if (o !== undefined) return typeof o === 'function' ? o(url) : o;
  switch (cmd) {
    case 'get_activity': return {json: R('activity')};
    case 'server_status': return {json: R('server-status')};
    case 'get_server_friendly_name': return {json: R('server-name')};
    case 'get_tautulli_info': return {json: R('tautulli-info')};
    case 'get_recently_added': return {json: R('recently-added')};
    case 'get_plays_by_date': return {json: R('plays-by-date')};
    case 'get_home_stats': return {json: R('stats-' + q.get('stat_id'))};
    default: return {status: 400, json: {response: {result: 'error', message: 'Unknown command: ' + cmd, data: {}}}};
  }
};
const start = (options = {}) => loadConnector('tautulli', {connections, start: START, respond: tautulli(), ...options});
const count = (c, cmd) => c.requests.filter(r => new URL(r.url).searchParams.get('cmd') === cmd).length;

// The view model, with each call's result copied out of its context as plain data.
function model() {
  const {TautulliModel: m} = loadViewScript('tautulli', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));
}

test('the manifest asks for an API-key connection, the image proxy alone, and Retry', () => {
  const m = manifest('tautulli');
  assert.deepEqual(m.sources.auth, {query: 'apikey'});
  assert.deepEqual(m.sources.test, ['api/v2?cmd=get_tautulli_info'], 'a local command that refuses a wrong key (401) or a disabled API (404)');
  assert.deepEqual(m.images, ['api/v2?cmd=pms_image_proxy'], 'the image grant is pinned to the proxy command');
  assert.deepEqual(m.permissions, ['images', 'settings', 'ui']);
  assert.deepEqual(m.connector.commands, ['refresh']);
  assert.equal(m.connector.hosts, undefined, 'no host besides the connection');
  assert.equal(m.actions, undefined, 'nothing that changes the server');
  assert.equal(m.displayName.serverField, 'server.name');
  assert.ok(m.sources.setup.steps.some(s => s.includes('Enable API')), 'the API must be turned on first');
  assert.deepEqual(m.settings.map(s => s.id), ['look', 'appearance', 'users']);
  assert.ok(m.description.length <= 140);
});

test('one read of each command, all read-only GETs of Tautulli’s API, arrive as one object', async () => {
  const c = start();
  await c.settle();
  assert.deepEqual(new Set(c.requests.map(r => r.url)), new Set(READS), 'exactly these commands');
  assert.ok(c.requests.every(r => r.method === 'GET'));
  assert.ok(c.requests.every(r => !r.url.includes('apikey')), 'Dashledge adds the key, not the connector');
  const data = c.last();
  assert.equal(data.connected, true);
  assert.deepEqual([data.server.name, data.server.version, data.status.plex], ['Basement Plex', 'v2.15.3', true]);
  assert.equal(data.activity.at, START);
  assert.deepEqual([data.activity.total, data.activity.counts], [4, {directplay: 2, directstream: 1, transcode: 1}]);
  assert.deepEqual(data.activity.bandwidth, {total: 36200, lan: 27800, wan: 8400}, 'kilobits a second, as Tautulli sums them');
});

test('sessions keep Tautulli’s own decisions and both ends of each stream, and nothing that identifies a viewer', async () => {
  const c = start();
  await c.settle();
  const byId = Object.fromEntries(c.last().activity.items.map(s => [s.id, s]));
  const ep = byId[27];
  assert.deepEqual([ep.title, ep.subtitle, ep.kind, ep.user, ep.player, ep.platform, ep.remote], ['Harbor Lights', 'S2 · E3 — The Night Ferry', 'show', 'Maya', 'Living Room', 'tvOS', false]);
  assert.deepEqual([ep.poster, ep.backdrop], ['/library/metadata/5100/thumb/1763251300', '/library/metadata/5100/art/1763251300'], 'the show’s poster, by Plex’s path');
  assert.deepEqual([ep.offset, ep.duration, ep.bandwidth, ep.decision, ep.reasons, ep.quality], [1680000, 2712000, 12400, 'directplay', [], 'Original']);

  const movie = byId[31];
  assert.equal(movie.decision, 'transcode');
  assert.deepEqual(movie.reasons, ['Video HEVC 4K → H.264 1080p', 'Subtitles burned in (PGS)', 'Audio TrueHD 7.1 → AAC Stereo', 'Container MKV → MPEGTS']);
  assert.deepEqual([movie.video.hdr, movie.hardware, movie.hwTitle, movie.speed, movie.throttled, movie.remote], ['HDR10', true, 'Intel (VAAPI)', 2.1, false, true]);
  assert.deepEqual([movie.quality, movie.bitrate, movie.user], ['8 Mbps 1080p', 7656, 'Jordan']);

  const ds = byId[33];
  assert.deepEqual([ds.decision, ds.state, ds.throttled, ds.reasons], ['directstream', 'paused', true, ['Container MKV → MP4']]);
  const track = byId[35];
  assert.deepEqual([track.title, track.subtitle, track.square, track.kind, track.video.decision, track.audio.from], ['Ember Season', 'Glass Orchard — The Static Bloom', true, 'music', '', 'FLAC Stereo']);

  const text = JSON.stringify(c.last());
  for (const leak of ['192.168.', '203.0.113.', '198.51.100.', '@example', '/media/', 'machine_id', 'f00dfeed', 'plex.tv/users', 'k3l9x0q2', 'plex://', 'transcode/sessions']) {
    assert.equal(text.includes(leak), false, leak + ' stays in the connector');
  }
});

test('the card’s detail lines read as Tautulli’s activity card writes them', async () => {
  const c = start();
  await c.settle();
  const M = model();
  const {items, at} = c.last().activity;
  const rows = Object.fromEntries(M.sessionRows(items, {at, now: START}).map(r => [r.title, r.lines.map(l => l.label + ': ' + l.value)]));
  assert.deepEqual(rows['The Glass Meridian'], [
    'Product: Plex for Android (Mobile)', 'Player: Pixel 8 (Android)', 'Quality: 8 Mbps 1080p (7.7 Mbps)', 'Stream: Transcode (Speed: 2.1, HW)',
    'Container: Transcode (MKV → MPEGTS)', 'Video: Transcode (HEVC 4K HDR10 → H.264 1080p)', 'Audio: Transcode (TrueHD 7.1 → AAC Stereo)',
    'Subtitle: Burn (PGS)', 'Location: WAN · Secure', 'Bandwidth: 8.4 Mbps',
  ]);
  assert.deepEqual(rows['Harbor Lights'], [
    'Product: Plex for Apple TV', 'Player: Living Room (tvOS)', 'Quality: Original (10.4 Mbps)', 'Stream: Direct Play',
    'Container: Direct Play (MKV)', 'Video: Direct Play (H.264 1080p)', 'Audio: Direct Play (EAC3 5.1)', 'Location: LAN · Secure', 'Bandwidth: 12.4 Mbps',
  ]);
  assert.deepEqual(rows.Northbound.slice(2, 5), ['Quality: Original (12.0 Mbps)', 'Stream: Direct Stream', 'Container: Transcode (MKV → MP4)']);
  assert.deepEqual(rows['Ember Season'].filter(l => /^(Video|Audio)/.test(l)), ['Audio: Direct Play (FLAC Stereo)'], 'a track has no video line');
  // Stream always stays; the rest leave least telling first.
  const lines = M.sessionRows(items, {at, now: START})[0].lines;
  assert.equal(lines.find(l => l.id === 'stream').drop, -1);
  assert.deepEqual(lines.filter(l => l.drop >= 0).sort((a, b) => a.drop - b.drop).slice(0, 3).map(l => l.id), ['product', 'container', 'location']);
});

test('stream rows sort playing first and move between reads; names hide when the placement asks', async () => {
  const c = start();
  await c.settle();
  const M = model();
  const {items, at} = c.last().activity;
  const rows = M.sessionRows(items, {at, now: START + 60000});
  assert.deepEqual(rows.map(r => [r.title, r.phase, r.decision, r.who]), [
    ['Ember Season', 'Playing', 'Direct Play', 'Maya · Kitchen'],
    ['Harbor Lights', 'Playing', 'Direct Play', 'Maya · Living Room'],
    ['The Glass Meridian', 'Playing', 'Transcode', 'Jordan · Pixel 8'],
    ['Northbound', 'Paused', 'Direct Stream', 'Sam · Chrome'],
  ]);
  assert.equal(rows[1].elapsed, '29:00', 'a minute on from 28:00 while playing');
  assert.equal(rows[3].elapsed, '1:13:00', 'paused holds');
  assert.equal(rows[2].why, 'Video HEVC 4K → H.264 1080p · Subtitles burned in (PGS) · Audio TrueHD 7.1 → AAC Stereo · Container MKV → MPEGTS');
  const stale = M.sessionRows(items, {at, now: START + 10 * 60000});
  assert.equal(stale[1].elapsed, '28:00', 'a stale read holds its position');
  const hidden = M.sessionRows(items, {at, now: START, users: false});
  assert.deepEqual(hidden.map(r => [r.user, r.who]).slice(0, 2), [['', 'Kitchen'], ['', 'Living Room']]);
  assert.equal(M.statCards(c.last().stats, {users: false}).some(card => card.id === 'users'), false, 'Most Active Users leaves with the names');
  assert.equal(M.streamSummary(c.last().activity), '4 streams (2 direct plays, 1 direct stream, 1 transcode)');
  assert.equal(M.bandwidthSummary(c.last().activity), '36.2 Mbps (LAN: 27.8 Mbps, WAN: 8.4 Mbps)');
  assert.deepEqual(M.decisionShares(c.last().activity).map(s => [s.key, s.count]), [['directplay', 2], ['directstream', 1], ['transcode', 1]]);
});

test('artwork goes only through the pinned image proxy, by Plex’s own paths', () => {
  const M = model();
  assert.equal(M.image('/library/metadata/5100/thumb/1763251300'),
    'api/v2?cmd=pms_image_proxy&img=%2Flibrary%2Fmetadata%2F5100%2Fthumb%2F1763251300&width=300&height=450&fallback=poster&img_format=jpg');
  assert.equal(M.image('/library/metadata/5100/art/1763251300', 'art', 'f2f2f2'),
    'api/v2?cmd=pms_image_proxy&img=%2Flibrary%2Fmetadata%2F5100%2Fart%2F1763251300&width=800&height=450&blur=3&fallback=art&opacity=22&background=f2f2f2&img_format=jpg');
  for (const bad of ['https://plex.tv/users/x/avatar', '/library/metadata/1/../../x', '/library/parts/1/file.mkv', '', null]) assert.equal(M.image(bad), '', String(bad));
  assert.equal(M.image('/library/metadata/1/art/2', 'art', 'x;y').includes('background=282828'), true, 'only a hex page colour');
  // Every route fits the query a Dashledge image request may carry.
  const route = M.image('/library/metadata/123456789012/art/12345678901234', 'art', '282828');
  const query = route.split('?')[1];
  assert.ok(query.length <= 200 && /^[A-Za-z0-9\-_.~=&,:%+]+$/.test(query), route);
  assert.ok(query.startsWith('cmd=pms_image_proxy&'));
});

test('recently added, newest first, with each kind’s poster', async () => {
  const c = start();
  await c.settle();
  const items = c.last().recent.items;
  assert.equal(items.length, 8);
  assert.deepEqual(items.slice(0, 4).map(i => [i.title, i.subtitle, i.kind, i.square]), [
    ['Paper Lanterns', '', 'movie', false],
    ['Harbor Lights', 'S2 · E4 — Low Tide', 'show', false],
    ['Copper & Salt', 'Season 1', 'show', false],
    ['Night Cartography', 'The Lowland Choir', 'music', true],
  ]);
  assert.equal(items[1].poster, '/library/metadata/5100/thumb/1763251300', 'an episode shows its show’s poster');
  const M = model();
  assert.deepEqual(M.recentRows(items, START).slice(0, 3).map(r => [r.title, r.chip, r.fresh]), [
    ['Paper Lanterns', 'Just now', true], ['Harbor Lights', '1 h ago', true], ['Copper & Salt', '3 h ago', true]]);
});

test('watch statistics: one call per stat, ranked rows, and Most Watched Movies’ poster', async () => {
  const c = start();
  await c.settle();
  const s = c.last().stats;
  assert.deepEqual(s.movies.map(r => [r.name, r.plays]), [['The Glass Meridian', 14], ['Northbound', 11], ['Signal Fires', 8], ['Ironwood', 6], ['The Long Quiet', 4]]);
  assert.deepEqual(s.users.map(r => r.name), ['Maya', 'Jordan', 'Sam', 'Grandpa Lou', 'Theo'], 'display names only');
  assert.deepEqual(Object.keys(s.users[0]).sort(), ['name', 'plays', 'seconds']);
  assert.deepEqual(s.music, []);
  const M = model();
  const cards = M.statCards(s);
  assert.deepEqual(cards.map(card => card.title), ['Most Watched TV Shows', 'Most Watched Movies', 'Most Active Users', 'Most Active Platforms'], 'an empty card is left out');
  assert.deepEqual([cards[1].poster, cards[1].rows[0].time], ['/library/metadata/6200/thumb/1763000000', '28 hrs']);
  assert.equal(cards[0].poster, '/library/metadata/5100/thumb/1763000000');
});

test('plays by date: 30 days of stacked columns in Tautulli’s series, without its Total', async () => {
  const c = start();
  await c.settle();
  const plays = c.last().plays;
  assert.equal(plays.days.length, 30);
  assert.deepEqual([plays.days[0], plays.days[29]], ['2026-10-29', '2026-11-27']);
  assert.deepEqual(plays.series.map(s => s.name), ['TV', 'Movies', 'Music'], 'Total is summed by the view, not drawn twice');
  const M = model();
  const chart = M.playsChart(plays);
  const total = plays.series.flatMap(s => s.data).reduce((a, b) => a + b, 0);
  assert.equal(chart.total, total);
  assert.deepEqual(chart.legend.map(l => l.tone), ['tv', 'movies', 'music']);
  assert.ok(chart.columns.every(col => col.parts.reduce((n, p) => n + p.share, 0) <= 1 + 1e-9));
  assert.equal(chart.ticks.at(-1).text, 'Nov 27');
  assert.equal(chart.ticks.length, 5, 'a label each week');
  const empty = start({respond: tautulli({get_plays_by_date: {json: R('plays-by-date-empty')}})});
  await empty.settle();
  assert.deepEqual([M.playsChart(empty.last().plays).total, empty.last().plays.at], [0, START], 'no plays is ready, not failed');
});

test('nobody watching is ready and idle, and a small placement opens on Statistics', async () => {
  const c = start({respond: tautulli({get_activity: {json: R('activity-empty')}})});
  await c.settle();
  const data = c.last();
  assert.deepEqual([data.activity.items, data.activity.total, data.activity.bandwidth.total, data.activity.at], [[], 0, 0, START]);
  const M = model();
  assert.deepEqual(M.paneState(data.activity, START, M.MAX_AGE.activity), {kind: 'ready', stale: false, note: '', auth: false, plex: false});
  assert.deepEqual(M.freshness(data, START), {kind: 'idle', label: 'Up to date', note: ''});
  assert.equal(M.streamSummary(data.activity), 'Nothing playing');
  assert.equal(M.firstPane(data, M.layout('activity', 'tall')), 'stats');
  assert.equal(M.firstPane(c.last(), M.layout('overview', 'tall')), 'overview');
  const busy = start();
  await busy.settle();
  assert.equal(M.firstPane(busy.last(), M.layout('activity', 'tall')), 'activity');
});

test('Tautulli up but Plex down: activity fails with its own reason, the history still shows', async () => {
  const c = start({respond: tautulli({get_activity: {json: R('activity-no-plex')}, server_status: {json: R('server-status-down')}})});
  await c.settle();
  const data = c.last();
  assert.equal(data.activity.error.kind, 'plex');
  assert.match(data.activity.error.message, /can’t read Plex/);
  assert.equal(data.status.plex, false);
  assert.equal(data.stats.error, null);
  assert.equal(data.plays.error, null);
  const M = model();
  assert.deepEqual(M.plexState(data), {kind: 'down', label: 'Plex unreachable'});
  assert.equal(M.paneState(data.activity, START, M.MAX_AGE.activity).plex, true);
});

test('a refused key, a disabled API, an unreachable server and a page that isn’t Tautulli are told apart', async () => {
  const M = model();
  const cases = [
    [{status: 401, json: R('error-invalid-apikey')}, 'auth', 'Tautulli refused the API key (Invalid apikey). Copy it again from Settings → Web Interface.'],
    [{status: 404, json: R('error-api-disabled')}, 'auth', 'Tautulli’s API is turned off. Tick Enable API in Settings → Web Interface.'],
    [{status: 502, text: 'Bad Gateway'}, 'unreachable', 'Tautulli answered HTTP 502.'],
    [() => { throw new Error('connect ECONNREFUSED'); }, 'unreachable', 'Tautulli didn’t answer. connect ECONNREFUSED'],
    [{status: 200, text: '<!doctype html><title>Tautulli - Login</title>'}, 'format', 'The address answered with a web page, not Tautulli’s API. Check the address and port (usually 8181).'],
    [{status: 200, json: {ok: true}}, 'format', 'The address answered with something that isn’t Tautulli’s API. Check the address.'],
  ];
  for (const [reply, kind, message] of cases) {
    const c = start({respond: tautulli({all: reply})});
    await c.settle();
    const data = c.last();
    for (const name of ['server', 'status', 'activity', 'recent', 'stats', 'plays']) assert.deepEqual(data[name].error, {kind, message}, name + ' for ' + message);
    assert.deepEqual(M.paneState(data.activity, START, M.MAX_AGE.activity), {kind: 'failed', error: message, auth: kind === 'auth', plex: false});
  }
  // A command Tautulli answers with an error of its own.
  const c = start({respond: tautulli({get_recently_added: {status: 400, json: {response: {result: 'error', message: 'Check the logs for errors', data: {}}}}})});
  await c.settle();
  assert.deepEqual(c.last().recent.error, {kind: 'unreachable', message: 'Tautulli couldn’t answer get_recently_added: Check the logs for errors.'});
  assert.equal(c.last().activity.error, null);
});

test('a failed refresh keeps the last activity as stale, backs off, and Retry reads at once', async () => {
  let failing = false;
  const c = start({respond: tautulli({get_activity: () => (failing ? {status: 500, text: 'oops'} : {json: R('activity')})})});
  await c.settle();
  failing = true;
  await c.advance(5 * 1000);
  let data = c.last();
  assert.deepEqual(data.activity.error, {kind: 'unreachable', message: 'Tautulli answered HTTP 500.'});
  assert.equal(data.activity.items.length, 4, 'the last good sessions stay');
  const M = model();
  assert.deepEqual(M.paneState(data.activity, START + 5000, M.MAX_AGE.activity),
    {kind: 'ready', stale: true, note: 'Last updated just now · Tautulli answered HTTP 500.', auth: false, plex: false});
  assert.equal(M.freshness(data, START + 5000).kind, 'stale');
  const tries = count(c, 'get_activity');
  await c.advance(9 * 1000);
  assert.equal(count(c, 'get_activity'), tries, 'no retry within 10 seconds');
  failing = false;
  assert.deepEqual(await c.command('refresh', {}), {ok: true});
  await c.settle();
  assert.equal(count(c, 'get_activity'), tries + 1, 'Retry reads now');
  data = c.last();
  assert.deepEqual([data.activity.error, data.activity.at], [null, START + 14 * 1000]);
});

test('activity every 5 seconds while someone watches and 15 when idle; the rest far less often', async () => {
  let reply = {json: R('activity')};
  const c = start({respond: tautulli({get_activity: () => reply})});
  await c.settle();
  await c.advance(5 * 1000);
  assert.equal(count(c, 'get_activity'), 2);
  reply = {json: R('activity-empty')};
  await c.advance(5 * 1000);
  assert.equal(count(c, 'get_activity'), 3);
  await c.advance(10 * 1000);
  assert.equal(count(c, 'get_activity'), 3, 'idle: not yet');
  await c.advance(5 * 1000);
  assert.equal(count(c, 'get_activity'), 4);
  assert.equal(count(c, 'server_status'), 1, 'Plex’s status waits 30 seconds');
  await c.advance(10 * 1000);
  assert.equal(count(c, 'server_status'), 2);
  assert.deepEqual([count(c, 'get_recently_added'), count(c, 'get_home_stats'), count(c, 'get_plays_by_date'), count(c, 'get_tautulli_info')], [1, 5, 1, 1]);
  await c.advance(10 * 60 * 1000);
  assert.deepEqual([count(c, 'get_recently_added'), count(c, 'get_home_stats'), count(c, 'get_plays_by_date')], [2, 5, 1]);
  await c.advance(5 * 60 * 1000);
  assert.equal(count(c, 'get_home_stats'), 10, 'stats every 15 minutes');
});

test('one stat failing keeps the others and marks the section stale', async () => {
  let fail = false;
  const c = start({respond: tautulli({get_home_stats: url => (fail && url.includes('top_users') ? {status: 500, text: ''} : {json: R('stats-' + new URL(url).searchParams.get('stat_id'))})})});
  await c.settle();
  fail = true;
  await c.advance(15 * 60 * 1000);
  const s = c.last().stats;
  assert.equal(s.users.length, 5, 'the last users stay');
  assert.equal(s.movies.length, 5);
  assert.equal(s.error.kind, 'unreachable');
});

test('the last good data survives a restart', async () => {
  const storage = {};
  const before = start({storage});
  await before.settle();
  const after = start({respond: () => { throw new Error('offline'); }, storage, start: START + 60 * 60 * 1000});
  const shown = after.emitted[0];
  assert.equal(shown.activity.items.length, 4, 'shown at once from storage');
  assert.deepEqual([shown.recent.items.length, shown.stats.movies.length, shown.plays.days.length, shown.server.name], [8, 5, 30, 'Basement Plex']);
  const M = model();
  assert.deepEqual(M.paneState(shown.activity, START + 60 * 60 * 1000, M.MAX_AGE.activity),
    {kind: 'ready', stale: true, note: 'Last updated 1 hour ago', auth: false, plex: false}, 'hour-old activity is stale');
  await after.settle();
  assert.equal(after.last().activity.items.length, 4, 'a failed read after the restart keeps it');
  assert.equal(after.last().activity.error.kind, 'unreachable');
});

test('before the first reply the view hears it’s loading', async () => {
  const c = start();
  const first = c.emitted[0];
  assert.deepEqual([first.connected, first.activity.at, first.activity.error, first.recent.at], [true, 0, null, 0]);
  const M = model();
  assert.deepEqual(M.freshness(first, START), {kind: 'loading', label: 'Connecting', note: ''});
  assert.deepEqual(M.plexState(first), {kind: 'unknown', label: ''});
  await c.settle();
});

test('a placement with no connection reads nothing and says so', async () => {
  const c = loadConnector('tautulli', {connections: [], start: START, respond: tautulli()});
  await c.settle();
  assert.equal(c.requests.length, 0);
  assert.equal(c.last().connected, false);
  assert.deepEqual(await c.command('refresh', {}), {ok: false});
});

test('settings, light and dark, and which panes share the screen at each size', () => {
  const M = model();
  assert.deepEqual(M.settings({}), {look: 'activity', appearance: 'auto', users: true});
  assert.deepEqual(M.settings({look: 'overview', appearance: 'light', users: false}), {look: 'overview', appearance: 'light', users: false});
  assert.equal(M.settings({look: 'nope'}).look, 'activity');
  assert.equal(M.mode({appearance: 'auto'}, {mode: 'light'}), 'light');
  assert.equal(M.mode({appearance: 'dark'}, {mode: 'light'}), 'dark');
  assert.equal(M.mode({appearance: 'auto'}, null), 'dark', 'Tautulli’s own look by default');
  // The Edge is 2560 × 720 at a scale of 4/3; the splits are reference pixels.
  assert.deepEqual([[2560, 720, 4 / 3], [1266, 540, 1], [631, 540, 1], [631, 263, 1], [373, 263, 1]].map(([w, h, s]) => M.sizeOf(w, h, s)),
    ['edge', 'wide', 'tall', 'strip', 'tiny']);
  assert.deepEqual(M.layout('activity', 'edge').tabs.map(t => t.panes), [['activity', 'stats'], ['activity', 'recent']], 'Activity stays on the Edge');
  assert.equal(M.layout('activity', 'tall').form, 'cards');
  assert.equal(M.layout('activity', 'strip').form, 'rows');
  assert.deepEqual(M.layout('overview', 'edge').tabs[0].panes, ['overview', 'plays', 'stats', 'activity']);
  assert.deepEqual(M.layout('overview', 'tiny').tabs.map(t => t.id), ['overview', 'activity', 'plays']);
});

test('numbers as Tautulli prints them', () => {
  const M = model();
  assert.deepEqual([M.mbps(36200), M.mbps(900), M.mbps(0), M.mbps(0, '0 Mbps'), M.mbps(123456)], ['36.2 Mbps', '900 kbps', '', '0 Mbps', '123 Mbps']);
  assert.deepEqual(M.rate(8400), {value: '8.4', unit: 'Mbps'});
  assert.deepEqual(M.rate(0), {value: '0', unit: 'Mbps'});
  assert.deepEqual([M.hours(1800), M.hours(101340), M.hours(400000), M.hours(0)], ['30 mins', '28 hrs', '5 days', '']);
  assert.deepEqual([M.clock(1680000), M.clock(9876000), M.left(9876000 - 2214000)], ['28:00', '2:44:36', '2 h 08 min left']);
});

test('the artwork cache asks once per route, and again after a failure has had time to clear', async () => {
  const {TautulliModel: M} = loadViewScript('tautulli', 'view/model.js');
  let now = 0, calls = 0, fail = true;
  const cache = M.artCache({load: () => { calls += 1; return fail ? Promise.reject(new Error('x')) : Promise.resolve('blob:1'); }, now: () => now});
  assert.equal(await cache.get('a'), null);
  assert.equal(await cache.get('a'), null);
  assert.equal(calls, 1, 'a failure isn’t asked again at once');
  fail = false;
  now = 3 * 60000;
  assert.equal(await cache.get('a'), 'blob:1');
  assert.equal(await cache.get('a'), 'blob:1');
  assert.equal(calls, 2);
});
