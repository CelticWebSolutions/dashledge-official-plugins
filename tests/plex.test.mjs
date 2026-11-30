import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {loadConnector, loadViewScript, manifest, root, sample} from './harness.mjs';

// The replies in tests/plex/*.json are written from Plex's API documentation with invented
// titles, users and addresses, because no Plex server was at hand: see tests/plex/SOURCES.md.
// Replies recorded from a real server go in tests/plex/recorded/; the last test runs over them.
const server = sample('plex', 'server.json');
const sessions = sample('plex', 'sessions.json');
const sessionsEmpty = sample('plex', 'sessions-empty.json');
const recent = sample('plex', 'recently-added.json');
const recentEmpty = sample('plex', 'recently-added-empty.json');

const ADDRESS = 'http://plex.test:32400/';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 10, 27, 19);
const READS = {
  server: ADDRESS,
  sessions: ADDRESS + 'status/sessions',
  recent: ADDRESS + 'library/recentlyAdded?X-Plex-Container-Start=0&X-Plex-Container-Size=40',
};

// Recorded replies by route. `overrides` replaces one route's reply; a function is called.
const plex = (overrides = {}) => (url, init) => {
  const route = url.slice(ADDRESS.length).split('?')[0];
  const pick = (name, reply) => {
    const o = overrides[name];
    return o === undefined ? reply : typeof o === 'function' ? o(url, init) : o;
  };
  if (route === '') return pick('server', {json: server});
  if (route === 'status/sessions') return pick('sessions', {json: sessions});
  if (route === 'library/recentlyAdded') return pick('recent', {json: recent});
  return {status: 404};
};

const start = (options = {}) => loadConnector('plex', {connections, start: START, ...options});
const reads = c => new Set(c.requests.map(r => r.url));

// The view model, with each call's result copied out of its context as plain data.
function model() {
  const {PlexModel: m} = loadViewScript('plex', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));
}

test('the manifest asks for an X-Plex-Token connection, Plex artwork and Retry, and nothing else', () => {
  const m = manifest('plex');
  assert.deepEqual(m.sources.auth, {header: 'X-Plex-Token'});
  assert.deepEqual(m.sources.test, ['status/sessions'], 'a route that refuses a missing or shared token');
  assert.equal(m.displayName.serverField, 'server.name');
  assert.deepEqual(m.images, ['library/metadata/*/thumb/*', 'library/metadata/*/art/*']);
  assert.deepEqual(m.connector.commands, ['refresh']);
  assert.equal(m.connector.hosts, undefined, 'no host besides the connection');
  assert.equal(m.actions, undefined, 'nothing that changes the server');
  assert.deepEqual(m.permissions, ['images', 'settings', 'ui']);
  assert.ok(m.sources.setup.link.url.startsWith('https://support.plex.tv/'));
});

test('sessions, recently added and the server’s name arrive in one object, asked for as JSON', async () => {
  const seen = [];
  const c = start({respond: (url, init) => { seen.push(init.headers?.accept); return plex()(url, init); }});
  await c.settle();
  assert.deepEqual(reads(c), new Set(Object.values(READS)), 'exactly the three read-only routes');
  assert.ok(c.requests.every(r => r.method === 'GET'), 'only GETs');
  assert.deepEqual([...new Set(seen)], ['application/json'], 'Plex answers XML without it');
  const data = c.last();
  assert.equal(data.connected, true);
  // displayName.serverField reads this path from what the connector emits.
  assert.deepEqual([data.server.name, data.server.version, data.server.platform], ['Basement Plex', '1.41.2.9200-c6bbc1b53', 'Linux']);
  assert.equal(JSON.stringify(data).includes('owner@example.com'), false, 'the owner’s plex.tv name stays out');

  assert.equal(data.sessions.at, START);
  assert.equal(data.sessions.total, 4);
  const byId = Object.fromEntries(data.sessions.items.map(s => [s.id, s]));
  const episode = byId.a1b2c3d4e5f60001;
  assert.deepEqual([episode.title, episode.subtitle, episode.kind], ['Harbor Lights', 'S2 · E3 — The Night Ferry', 'show']);
  assert.deepEqual([episode.poster, episode.backdrop], ['library/metadata/5100/thumb/1763251300', 'library/metadata/5100/art/1763251300'], 'the show’s poster, without the leading slash');
  assert.deepEqual([episode.user, episode.player, episode.product, episode.state, episode.remote], ['maya', 'Living Room', 'Plex for Apple TV', 'playing', false]);
  assert.deepEqual([episode.offset, episode.duration, episode.bandwidth], [1680000, 2712000, 6400]);
  assert.deepEqual([episode.decision, episode.reasons, episode.hardware], ['directplay', [], false]);

  const movie = byId.a1b2c3d4e5f60002;
  assert.equal(movie.decision, 'transcode');
  assert.deepEqual(movie.reasons, ['Video HEVC → H.264', 'Subtitles burned in', 'Audio TrueHD → AAC']);
  assert.deepEqual([movie.source.resolution, movie.target.resolution, movie.hardware, movie.speed], ['4K', '1080p', true, 1.8]);
  assert.deepEqual([movie.remote, movie.bandwidth, movie.player], [true, 8400, 'Pixel 8']);

  const stream = byId.a1b2c3d4e5f60003;
  assert.deepEqual([stream.decision, stream.reasons, stream.state, stream.throttled], ['directstream', ['Audio EAC3 → AAC', 'Container MKV → MP4'], 'paused', true]);

  const track = byId.a1b2c3d4e5f60004;
  assert.deepEqual([track.title, track.subtitle, track.square, track.kind, track.decision], ['Ember Season', 'The Static Bloom — Glass Orchard', true, 'music', 'directplay']);
  assert.equal(track.poster, 'library/metadata/7101/thumb/1763424100', 'the album’s cover');

  // Nothing that places a viewer on a network reaches the view.
  const text = JSON.stringify(data.sessions);
  for (const leak of ['192.0.2.', '203.0.113.', 'machineIdentifier', '00000000-0000', '/data/', 'plex.tv/users', 'transcode/sessions']) {
    assert.equal(text.includes(leak), false, leak + ' stays in the connector');
  }

  assert.equal(data.recent.at, START);
  assert.equal(data.recent.items.length, 8);
  const [first, season, album, ep] = data.recent.items;
  assert.deepEqual([first.title, first.kind, first.added], ['The Lantern Keeper', 'movie', START - 2 * 3600 * 1000]);
  assert.deepEqual([season.title, season.subtitle, season.poster], ['Harbor Lights', 'Season 2', 'library/metadata/5101/thumb/' + (START / 1000 - 5 * 3600)]);
  assert.deepEqual([album.title, album.subtitle, album.square, album.kind], ['Glass Orchard', 'The Static Bloom', true, 'music']);
  assert.deepEqual([ep.title, ep.subtitle, ep.poster.split('/')[2]], ['North of Quiet', 'S1 · E12 — Low Tide', '5200']);
  const tidewater = data.recent.items.find(i => i.title === 'Tidewater');
  assert.equal(tidewater.poster, '', 'an agent URL is not a path the manifest allows');
  assert.equal(data.recent.items.find(i => i.title === 'Midnight Ferry').poster, '', 'no artwork at all');
});

test('nobody watching is ready and idle, not loading, and recently added still fills the space', async () => {
  const c = start({respond: plex({sessions: {json: sessionsEmpty}})});
  await c.settle();
  const data = c.last();
  assert.deepEqual([data.sessions.items, data.sessions.total, data.sessions.at], [[], 0, START]);
  const M = model();
  assert.deepEqual(M.paneState(data.sessions, START, M.MAX_AGE.sessions), {kind: 'ready', stale: false, note: '', auth: false});
  assert.deepEqual(M.freshness(data, START), {kind: 'idle', label: 'Up to date', note: ''});
  assert.equal(M.headerSummary([]), 'Nobody’s watching');
  assert.equal(M.firstPane([]), 'recent', 'a small placement opens on Recently added');
  assert.equal(M.recentRows(data.recent.items, {now: START})[0].title, 'The Lantern Keeper', 'the idle card features the newest arrival');
});

test('an empty library is ready, with its own message, and the view offers to change what’s shown', async () => {
  const c = start({respond: plex({recent: {json: recentEmpty}})});
  await c.settle();
  const data = c.last();
  assert.deepEqual([data.recent.items, data.recent.at], [[], START]);
  const M = model();
  assert.deepEqual(M.paneState(data.recent, START, M.MAX_AGE.recent), {kind: 'ready', stale: false, note: '', auth: false});
  assert.deepEqual(M.recentRows(data.recent.items, {now: START}), []);
});

test('before the first reply the view hears it’s loading', async () => {
  const c = start({respond: plex()});
  const first = c.emitted[0];
  assert.deepEqual([first.connected, first.sessions.at, first.sessions.error, first.recent.at], [true, 0, null, 0]);
  const M = model();
  assert.deepEqual(M.paneState(first.sessions, START, M.MAX_AGE.sessions), {kind: 'loading'});
  assert.deepEqual(M.freshness(first, START), {kind: 'loading', label: 'Connecting', note: ''});
  await c.settle();
});

test('a refused token is told apart from an unreachable server, XML and a page that isn’t Plex', async () => {
  const M = model();
  const cases = [
    [{status: 401, text: '<html><head><title>Unauthorized</title></head></html>'}, 'auth', 'Plex refused the token (HTTP 401). Use the server owner’s X-Plex-Token.'],
    [{status: 503, text: 'Service Unavailable'}, 'unreachable', 'Plex answered HTTP 503.'],
    [() => { throw new Error('connect ECONNREFUSED'); }, 'unreachable', 'Plex didn’t answer. connect ECONNREFUSED'],
    [{status: 200, text: '<?xml version="1.0" encoding="UTF-8"?>\n<MediaContainer size="0"></MediaContainer>'}, 'format', 'Plex answered in XML instead of JSON. Check that the address is your Plex Media Server.'],
    [{status: 200, text: '<!doctype html><title>Sign in</title>'}, 'format', 'The address answered with a web page, not Plex’s API. Check the address and port (usually 32400).'],
    [{status: 200, json: {ok: true}}, 'format', 'Plex sent a reply this widget doesn’t understand.'],
  ];
  for (const [reply, kind, message] of cases) {
    const c = start({respond: plex({server: reply, sessions: reply, recent: reply})});
    await c.settle();
    const data = c.last();
    for (const name of ['server', 'sessions', 'recent']) assert.deepEqual(data[name].error, {kind, message}, name + ' for ' + kind);
    assert.deepEqual(M.paneState(data.sessions, START, M.MAX_AGE.sessions), {kind: 'failed', error: message, auth: kind === 'auth'});
  }
});

test('a failed refresh keeps the last sessions as stale, backs off, and Retry reads at once', async () => {
  let failing = false;
  const c = start({respond: plex({sessions: () => (failing ? {status: 500} : {json: sessions})})});
  await c.settle();
  failing = true;
  await c.advance(5 * 1000);
  let data = c.last();
  assert.deepEqual(data.sessions.error, {kind: 'unreachable', message: 'Plex answered HTTP 500.'});
  assert.equal(data.sessions.items.length, 4, 'the last good sessions stay');
  assert.equal(data.sessions.at, START);
  const M = model();
  assert.deepEqual(M.paneState(data.sessions, START + 5000, M.MAX_AGE.sessions),
    {kind: 'ready', stale: true, note: 'Last updated just now · Plex answered HTTP 500.', auth: false});
  assert.equal(M.freshness(data, START + 5000).kind, 'stale');
  const sessionReads = () => c.requests.filter(r => r.url === READS.sessions).length;
  const tries = sessionReads();
  await c.advance(9 * 1000);
  assert.equal(sessionReads(), tries, 'no retry within 10 seconds');
  failing = false;
  assert.deepEqual(await c.command('refresh', {}), {ok: true});
  await c.settle();
  assert.equal(sessionReads(), tries + 1, 'Retry reads now');
  data = c.last();
  assert.equal(data.sessions.error, null);
  assert.equal(data.sessions.at, START + 14 * 1000);
});

test('sessions are read every 5 seconds while someone watches, every 20 when idle', async () => {
  let reply = {json: sessions};
  const c = start({respond: plex({sessions: () => reply})});
  await c.settle();
  const count = () => c.requests.filter(r => r.url === READS.sessions).length;
  await c.advance(5 * 1000);
  assert.equal(count(), 2);
  reply = {json: sessionsEmpty};
  await c.advance(5 * 1000);
  assert.equal(count(), 3);
  await c.advance(15 * 1000);
  assert.equal(count(), 3, 'idle: not yet');
  await c.advance(5 * 1000);
  assert.equal(count(), 4);
  assert.equal(c.requests.filter(r => r.url === READS.recent).length, 1, 'recently added waits 10 minutes');
  assert.equal(c.requests.filter(r => r.url === READS.server).length, 1, 'the server’s name waits 10 minutes');
  await c.advance(10 * 60 * 1000);
  assert.equal(c.requests.filter(r => r.url === READS.recent).length, 2);
});

test('the last good data survives a restart', async () => {
  const storage = {};
  const before = start({respond: plex(), storage});
  await before.settle();
  const after = start({respond: () => { throw new Error('offline'); }, storage, start: START + 60 * 60 * 1000});
  const shown = after.emitted[0];
  assert.equal(shown.sessions.items.length, 4, 'shown at once from storage');
  assert.equal(shown.recent.items.length, 8);
  assert.equal(shown.server.name, 'Basement Plex');
  assert.equal(shown.sessions.at, START);
  const M = model();
  assert.deepEqual(M.paneState(shown.sessions, START + 60 * 60 * 1000, M.MAX_AGE.sessions),
    {kind: 'ready', stale: true, note: 'Last updated 1 hour ago', auth: false}, 'hour-old sessions are stale');
  await after.settle();
  assert.equal(after.last().sessions.items.length, 4, 'a failed read after the restart keeps them');
  assert.equal(after.last().sessions.error.kind, 'unreachable');
});

test('a placement with no connection reads nothing and says so', async () => {
  const c = loadConnector('plex', {connections: [], start: START, respond: plex()});
  await c.settle();
  assert.equal(c.requests.length, 0);
  assert.equal(c.last().connected, false);
  assert.deepEqual(await c.command('refresh', {}), {ok: false});
  assert.equal(c.requests.length, 0);
});

test('session cards: playing first, how each streams and why, and progress that moves between reads', async () => {
  const c = start({respond: plex()});
  await c.settle();
  const M = model();
  const {items, at} = c.last().sessions;
  const rows = M.sessionRows(items, {at, now: START});
  assert.deepEqual(rows.map(r => [r.title, r.phase, r.decision, r.tone, r.why, r.who, r.percent]), [
    ['A Quiet Reckoning on the Far Side of an Unreasonably Long Title', 'Playing', 'Transcode', 'transcode', 'Video HEVC → H.264 · Subtitles burned in · Audio TrueHD → AAC', 'jonah on Pixel 8', '14%'],
    ['Ember Season', 'Playing', 'Direct Play', 'direct', '', 'sam on Studio Mac', '24%'],
    ['Harbor Lights', 'Playing', 'Direct Play', 'direct', '', 'maya on Living Room', '61%'],
    ['Paper Harbor', 'Paused', 'Direct Stream', 'stream', 'Audio EAC3 → AAC · Container MKV → MP4', 'maya on Chrome', '80%'],
  ]);
  const movie = rows[0];
  assert.deepEqual([movie.meta, movie.quality, movie.hardware, movie.remote], ['Plex for Android (Mobile) · Remote · 8.4 Mbps', '4K → 1080p', true, true]);
  assert.deepEqual([movie.elapsed, movie.length, movie.left], ['21:08', '2:21:00', '2 h 00 min left']);
  assert.equal(movie.poster, 'library/metadata/6200/thumb/1763337700');
  assert.equal(rows[2].subtitle, 'S2 · E3 — The Night Ferry');
  assert.equal(rows[1].meta, 'Plexamp · Local · 1.1 Mbps');

  // Thirty seconds later a playing card has moved on and a paused one hasn't.
  const later = M.sessionRows(items, {at, now: START + 30 * 1000});
  assert.equal(later[2].elapsed, '28:30');
  assert.equal(later[3].elapsed, rows[3].elapsed);
  // Never past the end, even a track nearly done.
  assert.equal(M.sessionRows(items, {at, now: START + 110 * 1000}).find(r => r.title === 'Ember Season').percent, '67%');
  assert.equal(M.sessionRows([{...items[3], offset: 250000}], {at, now: START + 60 * 1000})[0].percent, '100%');
  // Stale sessions hold their last known position rather than creeping on.
  const stale = M.sessionRows(items, {at, now: START + 10 * 60 * 1000});
  assert.deepEqual(stale.map(r => r.elapsed), rows.map(r => r.elapsed));

  // Users can be kept off a shared screen.
  assert.deepEqual(M.sessionRows(items, {at, now: START, users: false}).map(r => r.who), ['Pixel 8', 'Studio Mac', 'Living Room', 'Chrome']);
});

test('the header’s figures: streams, transcodes, total and WAN bandwidth', async () => {
  const c = start({respond: plex()});
  await c.settle();
  const M = model();
  const {items} = c.last().sessions;
  assert.deepEqual(M.totals(items), {count: 4, playing: 3, transcodes: 1, bandwidth: 26100, wan: 8400, remote: 1});
  assert.deepEqual(M.headerStats(items), [
    {text: '4 streams', tone: ''}, {text: '1 transcoding', tone: 'warning'}, {text: '26.1 Mbps', tone: ''}, {text: 'WAN 8.4 Mbps', tone: 'remote'},
  ]);
  assert.equal(M.headerSummary(items.filter(i => !i.remote).slice(0, 1)), '1 stream · 6.4 Mbps · WAN 0 Mbps');
  assert.equal(M.firstPane(items), 'playing');
  assert.deepEqual(M.freshness(c.last(), START), {kind: 'live', label: 'Live', note: ''});
  assert.deepEqual([0, 640, 6400, 152000].map(M.mbps), ['', '640 kbps', '6.4 Mbps', '152 Mbps']);
});

test('recently added: newest first, of the kinds chosen, with when it arrived', async () => {
  const c = start({respond: plex()});
  await c.settle();
  const M = model();
  const {items} = c.last().recent;
  const all = M.recentRows(items, {...M.settings({}), now: START});
  assert.deepEqual(all.map(r => [r.title, r.subtitle, r.chip, r.fresh]), [
    ['The Lantern Keeper', '2026', '2 h ago', true],
    ['Harbor Lights', 'Season 2', '5 h ago', true],
    ['Glass Orchard', 'The Static Bloom', 'Yesterday', false],
    ['North of Quiet', 'S1 · E12 — Low Tide', '2 days ago', false],
    ['A Quiet Reckoning on the Far Side of an Unreasonably Long Title', '2024', '3 days ago', false],
    ['Tidewater', '2025', '4 days ago', false],
    ['Midnight Ferry', '2025', '6 days ago', false],
    ['IMG_0001', '', '8 days ago', false],
  ]);
  assert.equal(all[2].square, true, 'an album is square');
  const movies = M.recentRows(items, {...M.settings({libraries: ['movie']}), now: START});
  assert.deepEqual(movies.map(r => r.title), ['The Lantern Keeper', 'A Quiet Reckoning on the Far Side of an Unreasonably Long Title', 'Tidewater', 'Midnight Ferry'], 'photos only when everything is chosen');
  assert.deepEqual(M.recentRows(items, {...M.settings({libraries: []}), now: START}), []);
  assert.deepEqual(M.settings({libraries: ['music', 'show'], users: false}), {kinds: ['show', 'music'], all: false, users: false});
  assert.deepEqual(M.settings(undefined), {kinds: ['movie', 'show', 'music'], all: true, users: true});
});

test('the view asks only for artwork paths the manifest allows', () => {
  const M = model();
  assert.equal(M.isArt('library/metadata/5100/thumb/1763251300'), true);
  assert.equal(M.isArt('library/metadata/5100/art/1763251300'), true);
  for (const bad of ['/library/metadata/5100/thumb/1763251300', 'library/metadata/../thumb/1', 'https://metadata-static.plex.tv/x.jpg',
    'library/metadata/5100/file?url=upload%3A%2F%2Fposters', 'photo/:/transcode?url=/library/metadata/1/thumb/1', '', null]) {
    assert.equal(M.isArt(bad), false, String(bad));
  }
  const rows = M.sessionRows([{id: 'x', title: 'Live', poster: 'https://provider.example/poster.jpg', backdrop: '../art', state: 'playing'}], {});
  assert.deepEqual([rows[0].poster, rows[0].backdrop, rows[0].title, rows[0].phase], ['', '', 'Live', 'Playing']);
});

test('the model’s clocks and labels', () => {
  const M = model();
  assert.deepEqual([0, 65000, 1394000, 4868000, -1, null].map(M.clock), ['0:00', '1:05', '23:14', '1:21:08', '', '']);
  assert.deepEqual([45000, 1260000, 3900000].map(M.left), ['45 s left', '21 min left', '1 h 05 min left']);
  const hour = 3600 * 1000;
  assert.deepEqual([START - 10 * 60000, START - 3 * hour, START - 30 * hour, START - 5 * 24 * hour, START - 30 * 24 * hour, 0].map(t => M.addedLabel(t, START)),
    ['Just now', '3 h ago', 'Yesterday', '5 days ago', '4 weeks ago', '']);
});

// Replies recorded from a real server, when present: tests/plex/recorded/{server,sessions,recently-added}.json.
const recorded = join(root, 'tests', 'plex', 'recorded');
test('recorded replies from a real Plex parse into rows', {skip: !existsSync(join(recorded, 'sessions.json')) && 'no recorded replies yet'}, async () => {
  const read = file => sample('plex', 'recorded/' + file);
  const replies = {server: {json: read('server.json')}, sessions: {json: read('sessions.json')}, recent: {json: read('recently-added.json')}};
  const c = start({respond: plex(replies), start: Date.now()});
  await c.settle();
  const data = c.last();
  for (const name of ['server', 'sessions', 'recent']) assert.equal(data[name].error, null, name);
  const M = model();
  for (const row of M.sessionRows(data.sessions.items, {at: data.sessions.at, now: Date.now()})) assert.ok(row.title && row.decision && row.who, JSON.stringify(row));
  for (const row of M.recentRows(data.recent.items, {now: Date.now()})) assert.ok(row.title && row.chip, JSON.stringify(row));
});
