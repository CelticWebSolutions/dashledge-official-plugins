import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

// The replies in tests/audiobookshelf/*.json are written in Audiobookshelf v2.38.0's reply
// shapes, read from its source, with invented users, devices and addresses, because no
// Audiobookshelf server was at hand: see tests/audiobookshelf/SOURCES.md.
process.env.TZ = 'UTC';
const ADDRESS = 'http://abs.test:13378/';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 10, 27, 19);
const M_COVER = /^api\/items\/[A-Za-z0-9_-]+\/cover\?width=480$/;
const BOOKS = '4b5b5c2e-7f3a-4c51-9d0e-2a1f6b8c9d01', PODS = '8e2d1a6b-3c4f-4e7a-b9d2-5f6a7b8c9d02';
const R = f => ({json: sample('audiobookshelf', f + '.json')});
const BOOK = '0f1e2d3c-4b5a-4968-8776-000000000002', SHOW = '0f1e2d3c-4b5a-4968-8776-000000000101', EPISODE = '7a6b5c4d-3e2f-4a1b-8c9d-000000010312';
const SESSION = 'play_7c1e9a2b-0d4f-4e8a-9b3c-5d6e7f8a9b01';

// Recorded replies by route. `over` replaces one route's reply; a function is called.
const abs = (over = {}) => (url, init) => {
  const route = url.slice(ADDRESS.length).split('?')[0];
  const pick = (name, reply) => { const o = over[name]; return o === undefined ? reply : typeof o === 'function' ? o(url, init) : o; };
  if (over.all) return pick('all');
  switch (route) {
    case 'status': return pick('status', R('status'));
    case 'api/libraries': return pick('libraries', R('libraries'));
    case 'api/sessions/open': return pick('sessions', R('sessions-open'));
    case 'api/users/online': return pick('online', {status: 404});
    case 'api/me/items-in-progress': return pick('progress', R('items-in-progress'));
    case 'api/me/progress': return pick('positions', R('me-progress'));
    case 'api/me/listening-stats': return pick('listening', R('listening-stats'));
    case `api/libraries/${BOOKS}/stats`: return pick('statsBooks', R('stats-books'));
    case `api/libraries/${PODS}/stats`: return pick('statsPods', R('stats-podcasts'));
    case `api/libraries/${BOOKS}/items`: return pick('recent', R('items-recent'));
    case `api/libraries/${BOOKS}/search`: return pick('search', R('library-search'));
    case `api/libraries/${PODS}/recent-episodes`: return pick('episodes', R('recent-episodes'));
    case 'api/me/listening-sessions': return pick('devices', R('me-listening-sessions'));
    case `api/libraries/${BOOKS}/series`: return pick('series', R('library-series'));
    case `api/libraries/${BOOKS}/authors`: return pick('authors', R('library-authors'));
  }
  const method = init?.method || 'GET';
  if (route === `api/items/${BOOK}` && method === 'GET') return pick('book', R('item-book'));
  if (route === `api/items/${SHOW}` && method === 'GET') return pick('show', R('item-podcast'));
  if (/^api\/items\/[^/]+\/play(\/[^/]+)?$/.test(route) && method === 'POST') return pick('play', R('play-session'));
  if (/^api\/session\/[^/]+\/(sync|close)$/.test(route) && method === 'POST') return pick(route.endsWith('close') ? 'close' : 'sync', {json: {}});
  if (/^api\/me\/item\/[^/]+\/bookmark$/.test(route) && method === 'POST') return pick('bookmark', {json: {}});
  if (route.startsWith('api/me/progress/') && method === 'PATCH') return pick('finish', {json: {}});
  if (route === `api/me/bookmarks/${BOOK}`) return pick('me', {json: {bookmarks: [
    {libraryItemId: BOOK, time: 900, title: 'The ball', createdAt: 1}, {libraryItemId: BOOK, time: 120, title: 'Opening', createdAt: 2},
    {libraryItemId: SHOW, time: 5, title: 'Elsewhere', createdAt: 3}]}});
  if (/^api\/me\/item\/[^/]+\/bookmark(\/\d+)?$/.test(route) && (method === 'PATCH' || method === 'DELETE')) return pick('editMark', {json: {}});
  if (route.startsWith('api/me/item/listening-sessions/')) return pick('sessions', {json: {sessions: [
    {id: 's1', currentTime: 1000, timeListening: 600, updatedAt: START - 86400000, deviceInfo: {clientName: 'Abs Web', browserName: 'Safari', osName: 'macOS', ipAddress: '10.0.0.9'}},
    {id: 's2', currentTime: 2500, timeListening: 900, updatedAt: START - 3600000, deviceInfo: {clientName: 'Abs Android'}}]}});
  if (route === `api/me/progress/${BOOK}`) return pick('bookProgress', pick('one', R('progress-book')));
  if (route.startsWith('api/me/progress/')) return pick('one', {status: 404});
  return {status: 404};
};
const start = (options = {}) => loadConnector('audiobookshelf', {connections, start: START, ...options});
const routes = c => c.requests.map(r => r.url.slice(ADDRESS.length).split('?')[0]);
const count = (c, route) => routes(c).filter(r => r === route).length;

function model() {
  const {AbsModel: m} = loadViewScript('audiobookshelf', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));
}

test('the manifest is first-party and declares only what the connector reads', () => {
  const m = manifest('audiobookshelf');
  assert.equal(m.id, 'plugin.dashledge.audiobookshelf');
  assert.equal(m.sources.auth, 'bearer');
  assert.deepEqual(m.sources.test, ['api/libraries']);
  assert.deepEqual(m.images, ['api/items/*/cover', 'api/authors/*/image']);
  assert.equal(m.title, 'ChapterCue');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.commands, ['refresh', 'prepare', 'bookmark', 'finish', 'browse', 'related', 'nextInSeries', 'bookmarks',
    'editBookmark', 'history', 'restore', 'stream', 'books', 'series', 'authors', 'transcript']);
  assert.deepEqual(m.media, ['api/items/*/file/*', 'hls/*/*'], 'files as they are, or Audiobookshelf’s converted stream');
  assert.ok(m.permissions.includes('keyboard'), 'search types on Dashledge’s keyboard');
  assert.ok(m.permissions.includes('audio'), 'it plays through Dashledge’s player');

  assert.equal(m.connector.hosts, undefined, 'it reads only the connection');
  assert.ok(m.sources.setup.steps.some(s => s.includes('Settings → API Keys')));
  assert.ok(m.permissions.includes('settings.choices'), 'the Libraries setting is offered by the view');
});

test('reads every section and emits who is listening, Continue Listening, shelves and totals', async () => {
  const c = start({respond: abs()});
  await c.settle();
  await c.advance(2000);
  const d = c.last();
  assert.equal(d.connected, true);
  assert.equal(d.server.version, '2.38.0');
  assert.deepEqual(d.libraries.items.map(l => [l.name, l.type]), [['Audiobooks', 'book'], ['Podcasts', 'podcast']]);
  assert.equal(d.libraries.items[0].stats.items, 612);
  assert.equal(d.libraries.items[0].recent.length, 10);
  assert.equal(d.libraries.items[1].recent[0].episode, 'Night Trains and the People Who Ride Them');
  assert.equal(d.live.scope, 'all');
  assert.deepEqual(d.live.items.map(s => [s.user, s.state]), [['margaret', 'playing'], ['theo', 'playing'], ['root', 'paused']]);
  const monte = d.live.items[0];
  assert.equal(monte.title, 'The Count of Monte Cristo');
  assert.equal(monte.narrator, 'Bill Homewood');
  assert.deepEqual([monte.chapter.index, monte.chapter.count, monte.chapter.title], [9, 117, 'The Evening of the Betrothal']);
  assert.equal(monte.device, 'Abs Web · Safari on macOS');
  assert.equal(monte.method, 'directplay');
  assert.equal(monte.cover, 'api/items/0f1e2d3c-4b5a-4968-8776-000000000001/cover?width=480');
  const pod = d.live.items[2];
  assert.equal(pod.kind, 'podcast');
  assert.equal(pod.title, 'The Quiet Hour', 'a podcast session is named by its show');
  assert.equal(pod.episode, 'Night Trains and the People Who Ride Them');
  assert.equal(pod.device, 'Abs iOS · Kitchen iPad');
  assert.equal(d.progress.items.length, 6);
  assert.equal(d.progress.items[0].kind, 'podcast', 'last listened first');
  assert.equal(Math.round(d.progress.items[1].progress * 100), 62);
  assert.equal(d.progress.finished, 4);
  assert.equal(d.listening.today, 2460);
  assert.equal(d.listening.week.length, 7);
  assert.equal(d.listening.week.at(-1).date, '2026-11-27');
  assert.equal(d.listening.week.at(-2).seconds, 0, 'a day without listening is zero');
});

test('nothing that identifies a listener’s network or files leaves the connector', async () => {
  const c = start({respond: abs()});
  await c.settle();
  const text = JSON.stringify(c.emitted) + JSON.stringify(c.storage);
  for (const leak of ['192.168.', 'ipAddress', 'deviceId', '/audiobooks/', '/podcasts/', 'coverPath', 'feeds.example', 'description']) {
    assert.ok(!text.includes(leak), 'no ' + leak);
  }
});

test('reads only GET routes on the connection, and never a path built from a bad ID', async () => {
  const bad = R('libraries').json;
  const c = start({respond: abs({libraries: {json: {libraries: [...bad.libraries, {id: '../../etc', name: 'Sneaky', mediaType: 'book'}]}}})});
  await c.settle();
  assert.ok(c.requests.every(r => r.method === 'GET'), 'nothing but reads until something plays');
  assert.ok(c.requests.every(r => !r.url.includes('..')));
  assert.equal(c.last().libraries.items.length, 2);
});

test('polls open sessions every 5 seconds while someone listens, and every 15 when nobody does', async () => {
  const busy = start({respond: abs()});
  await busy.settle();
  const before = count(busy, 'api/sessions/open');
  await busy.advance(30_000);
  assert.equal(count(busy, 'api/sessions/open') - before, 6);
  const quiet = start({respond: abs({sessions: R('sessions-open-empty')})});
  await quiet.settle();
  const q = count(quiet, 'api/sessions/open');
  await quiet.advance(30_000);
  assert.equal(count(quiet, 'api/sessions/open') - q, 2);
  assert.deepEqual(quiet.last().live.items, []);
});

test('a session nobody has synced for a minute is paused, and one left open for hours is gone', async () => {
  const s = R('sessions-open').json;
  const c = start({respond: abs()});
  await c.settle();
  await c.advance(60_000);
  assert.ok(c.last().live.items.every(i => i.state === 'paused'), 'the recorded sessions stop syncing');
  const old = start({respond: abs({sessions: {json: {...s, sessions: [{...s.sessions[0], updatedAt: START - 3 * 3600 * 1000}]}}})});
  await old.settle();
  assert.deepEqual(old.last().live.items, []);
});

test('a key that isn’t an admin’s follows only its own listening', async () => {
  // api/sessions/open answers 404 to a non-admin; api/users/online answers 403.
  const recent = R('items-in-progress').json;
  const now = {json: {libraryItems: recent.libraryItems.map((i, n) => (n === 0 ? {...i, progressLastUpdate: START - 20_000} : i))}};
  const positions = R('me-progress').json;
  const moved = {json: {mediaProgress: positions.mediaProgress.map((p, n) => (n === 0 ? {...p, lastUpdate: START - 20_000} : p))}};
  const c = start({respond: abs({sessions: {status: 404}, online: {status: 403}, progress: now, positions: moved})});
  await c.settle();
  await c.advance(2000);
  const d = c.last();
  assert.equal(d.live.scope, 'self');
  assert.equal(d.live.error, null, 'not admin is not a failure');
  assert.deepEqual(d.live.items.map(i => [i.title, i.state, i.user]), [['The Quiet Hour', 'playing', '']]);
  // It asks again only now and then, in case the key gains admin.
  const asked = count(c, 'api/sessions/open');
  await c.advance(60_000);
  assert.equal(count(c, 'api/sessions/open'), asked);
  // A minute and a half without moving: nobody is listening.
  await c.advance(60_000);
  assert.deepEqual(c.last().live.items, []);
});

test('an older server without api/sessions/open lists sessions from api/users/online', async () => {
  const s = R('sessions-open').json;
  const online = {json: {usersOnline: [{id: s.sessions[1].userId, username: 'theo'}], openSessions: s.sessions.map(({user, ...rest}) => rest)}};
  const c = start({respond: abs({sessions: {status: 404}, online})});
  await c.settle();
  await c.advance(2000);
  assert.equal(c.last().live.scope, 'all');
  assert.deepEqual(c.last().live.items.map(i => i.user), ['', 'theo', ''], 'names only for users online');
});

test('an older server without api/me/progress reads each item’s own progress', async () => {
  const each = url => {
    const [, itemId, episodeId] = url.slice(ADDRESS.length).split('?')[0].match(/^api\/me\/progress\/([^/]+)(?:\/([^/]+))?$/);
    const p = R('me-progress').json.mediaProgress.find(m => m.libraryItemId === itemId && (m.episodeId || undefined) === episodeId);
    return p ? {json: p} : {status: 404};
  };
  const c = start({respond: abs({positions: {status: 404}, one: each})});
  await c.settle();
  const d = c.last();
  assert.equal(Math.round(d.progress.items[1].progress * 100), 62);
  assert.equal(d.progress.finished, null, 'finished is unknown without the full list');
  assert.equal(count(c, 'api/me/progress'), 1);
});

test('an empty server: no libraries, nothing started, nobody listening', async () => {
  const c = start({respond: abs({libraries: R('libraries-empty'), sessions: R('sessions-open-empty'), progress: R('items-in-progress-empty'), listening: R('listening-stats-empty')})});
  await c.settle();
  const d = c.last();
  assert.deepEqual(d.libraries.items, []);
  assert.deepEqual(d.progress.items, []);
  assert.equal(d.listening.today, 0);
  assert.ok(d.listening.week.every(w => w.seconds === 0));
  const M = model();
  assert.deepEqual(M.shelves(d, {now: START}), []);
  assert.deepEqual(M.totals(d, {}), []);
});

test('a refused key fails every section as auth, and Retry reads again once it works', async () => {
  let refused = true;
  const c = start({respond: (url, init) => (refused ? {status: 401, text: 'Unauthorized'} : abs()(url, init))});
  await c.settle();
  const d = c.last();
  assert.equal(d.live.error.kind, 'auth');
  assert.match(d.live.error.message, /refused the API key/);
  const M = model();
  assert.deepEqual(M.unavailable(d, START), {error: d.live.error.message, auth: true});
  refused = false;
  assert.deepEqual(await c.command('refresh'), {ok: true});
  await c.settle();
  assert.equal(c.last().live.error, null);
  assert.equal(c.last().live.items.length, 3);
  assert.equal(M.unavailable(c.last(), START), null);
});

test('a web page instead of the API is a format error, and failures back off', async () => {
  const c = start({respond: () => ({text: '<!doctype html><title>Sign in</title>'})});
  await c.settle();
  assert.equal(c.last().live.error.kind, 'format');
  const asked = count(c, 'api/sessions/open');
  await c.advance(9_000);
  assert.equal(count(c, 'api/sessions/open'), asked, 'waits 10 s after the first failure');
  await c.advance(2_000);
  assert.equal(count(c, 'api/sessions/open'), asked + 1);
});

test('an unreachable server keeps the last good data, marked stale', async () => {
  let up = true;
  const c = start({respond: (url, init) => { if (!up) throw new Error('connect ECONNREFUSED'); return abs()(url, init); }});
  await c.settle();
  up = false;
  await c.advance(60_000);
  const d = c.last();
  assert.equal(d.live.items.length, 3, 'kept');
  assert.equal(d.live.error.kind, 'unreachable');
  const M = model();
  const f = M.freshness(d, START + 60_000);
  assert.equal(f.kind, 'stale');
  assert.match(f.note, /didn’t answer/);
});

test('the last good data survives a restart', async () => {
  const storage = {};
  const before = start({respond: abs(), storage});
  await before.settle();
  await before.advance(2000);
  const after = start({respond: () => { throw new Error('offline'); }, storage, start: START + 3600_000});
  const shown = after.emitted[0];
  assert.equal(shown.live.items.length, 3, 'shown at once from storage');
  assert.equal(shown.progress.items.length, 6);
  assert.equal(shown.libraries.items[0].stats.items, 612);
  assert.equal(shown.libraries.items[0].recent.length, 10);
  assert.equal(shown.live.at, START);
  const M = model();
  assert.equal(M.paneState(shown.live, START + 3600_000, M.MAX_AGE.live).stale, true);
  await after.settle();
  assert.equal(after.last().live.items.length, 3, 'a failed read after the restart keeps them');
});

test('without a connection it reads nothing and says so', async () => {
  const c = loadConnector('audiobookshelf', {connections: [], start: START, respond: abs()});
  await c.settle();
  await c.advance(30_000);
  assert.equal(c.requests.length, 0);
  assert.equal(c.last().connected, false);
});

// ---- View model ------------------------------------------------------------------------

test('settings default to the Now Playing look, Automatic, every library and listener names', () => {
  const M = model();
  const D = {rewind: true, goal: 30};
  assert.deepEqual(M.settings({}), {look: 'player', appearance: 'auto', libraries: null, users: true, ...D});
  assert.deepEqual(M.settings({look: 'library', appearance: 'black', libraries: [PODS], users: false, rewind: false, goal: '60'}),
    {look: 'library', appearance: 'black', libraries: [PODS], users: false, rewind: false, goal: 60});
  assert.deepEqual(M.settings({look: 'nope', appearance: 'sepia', libraries: ['*'], goal: '7'}), {look: 'player', appearance: 'auto', libraries: null, users: true, ...D});
  const looks = manifest('audiobookshelf').settings.find(x => x.id === 'look');
  assert.deepEqual(looks.options.map(o => o.value), ['player', 'library'], 'the manifest offers the looks the view draws');
  assert.equal(M.mode('auto', 'light'), 'light');
  assert.equal(M.mode('auto', 'dark'), 'dark');
  assert.equal(M.mode('black', 'light'), 'black');
});

test('times read as Audiobookshelf writes them', () => {
  const M = model();
  assert.equal(M.clock(13930), '3:52:10');
  assert.equal(M.clock(65), '1:05');
  assert.equal(M.left(48 * 3600 + 39 * 60), '48 h 39 min left');
  assert.equal(M.left(21 * 60), '21 min left');
  assert.equal(M.hours(6_712_340.5 + 2_101_442.2), '2,448 h');
  assert.equal(M.bytes(1_073_661_546_496), '1.1 TB');
  assert.equal(M.addedLabel(START - 86400000 * 1.5, START), 'Yesterday');
});

test('only cover paths the manifest allows are drawn', () => {
  const M = model();
  assert.equal(M.isCover('api/items/0f1e2d3c-4b5a-4968-8776-000000000001/cover?width=480'), true);
  assert.equal(M.isCover('api/items/../cover?width=480'), false);
  assert.equal(M.isCover('https://evil.example/cover.jpg'), false);
});

test('listener rows hide names when asked, and give the chapter’s place and time left', async () => {
  const c = start({respond: abs()});
  await c.settle();
  const M = model();
  const rows = M.liveRows(c.last().live, {users: false});
  assert.ok(rows.every(r => r.who === ''));
  assert.equal(rows[0].chapter.elapsed, '16:42');
  assert.equal(rows[0].chapter.remaining, '-10:13');
  assert.equal(rows[0].left, '48 h 39 min left');
  assert.equal(M.liveRows(c.last().live, {libraries: [PODS]}).length, 1, 'a placement’s libraries filter listeners too');
  assert.equal(M.firstPane(rows), 'listen');
  assert.equal(M.firstPane([]), 'home');
});

test('the Library rails: Continue, New books and New episodes', async () => {
  const c = start({respond: abs()});
  await c.settle();
  await c.advance(2000);
  const M = model();
  const d = c.last();
  assert.deepEqual(M.shelves(d, {now: START}).map(s => [s.label, s.items.length]), [['Continue', 6], ['New books', 10], ['New episodes', 5]]);
  assert.deepEqual(M.shelves(d, {libraries: [PODS], now: START}).map(s => s.label), ['Continue', 'New episodes']);
  assert.deepEqual(M.totals(d, {}).map(t => t.value + ' ' + t.label), ['612 books', '214 authors', '23 podcasts', '2,448 hours', '1.1 TB']);
  assert.deepEqual(M.totals(d, {libraries: [PODS]}).map(t => t.key), ['podcasts', 'hours', 'size']);
  assert.deepEqual(M.libraryOptions(d), [{value: BOOKS, label: 'Audiobooks'}, {value: PODS, label: 'Podcasts'}]);
  const w = M.week(d.listening);
  assert.equal(w.bars.length, 7);
  assert.equal(w.bars.at(-1).today, true);
  assert.equal(w.bars.at(-1).day, 'Fri');
  assert.equal(w.today, '41 min');
});

test('the Player look features the chosen listener, else one playing, else Continue Listening', async () => {
  const c = start({respond: abs()});
  await c.settle();
  const M = model();
  const rows = M.liveRows(c.last().live, {});
  assert.equal(M.featured(rows, 'play_3', []).row.id, 'play_3');
  assert.equal(M.featured(rows, 'gone', []).row.id, 'play_1');
  const going = M.progressRows(c.last().progress, {now: START});
  assert.deepEqual(M.featured([], '', going), {kind: 'resume', row: going[0]});
  assert.equal(M.featured([], '', []), null);
});

test('the status chip: connecting, listening, up to date, stale and stopped', async () => {
  const M = model();
  assert.equal(M.freshness(null, START).kind, 'loading');
  const c = start({respond: abs()});
  await c.settle();
  assert.equal(M.freshness(c.last(), START).kind, 'live');
  const idle = start({respond: abs({sessions: R('sessions-open-empty')})});
  await idle.settle();
  assert.equal(M.freshness(idle.last(), START).kind, 'idle');
  assert.equal(M.freshness(c.last(), START + 10 * 60_000).kind, 'stale');
  assert.equal(M.freshness(c.last(), START, 'boom').kind, 'stopped');
});

test('the cover cache asks once per path and again after a failure', async () => {
  const {AbsModel: M} = loadViewScript('audiobookshelf', 'view/model.js');
  let t = 0, calls = 0, fail = true;
  const cache = M.artCache({load: async () => { calls += 1; if (fail) throw new Error('404'); return 'blob:x'; }, now: () => t});
  assert.equal(await cache.get('a'), null);
  assert.equal(await cache.get('a'), null);
  assert.equal(calls, 1, 'a failed cover waits before asking again');
  fail = false;
  t = 3 * 60_000;
  assert.equal(await cache.get('a'), 'blob:x');
  assert.equal(await cache.get('a'), 'blob:x');
  assert.equal(calls, 2);
});

test('the Now Playing tint takes the cover’s most common vivid colour, flat, per theme', () => {
  const M = model();
  // 24 × 24 pixels: mostly navy, a little gold, and grey that doesn't count.
  const px = [];
  for (let i = 0; i < 576; i++) px.push(...(i < 400 ? [24, 46, 92, 255] : i < 450 ? [222, 186, 110, 255] : [128, 128, 128, 255]));
  const dark = M.tint(px, 'dark'), light = M.tint(px, 'light');
  assert.match(dark.backdrop, /^#[0-9a-f]{6}$/);
  const lum = hex => parseInt(hex.slice(1, 3), 16) + parseInt(hex.slice(3, 5), 16) + parseInt(hex.slice(5, 7), 16);
  assert.ok(lum(dark.backdrop) < 120, 'dark: a deep backdrop under light text');
  assert.ok(lum(light.backdrop) > 600, 'light: a pale backdrop under dark text');
  assert.ok(parseInt(dark.backdrop.slice(5, 7), 16) > parseInt(dark.backdrop.slice(1, 3), 16), 'keeps the navy’s blue');
  assert.equal(M.tint(Array(576 * 4).fill(128), 'dark'), null, 'a grey cover gives no tint');
  const rgbOf = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const [r, g, b] = rgbOf(dark.glow);
  assert.ok(r > b && r > 180, 'the accent is the gold, not the navy: ' + dark.glow);
  const navy = [];
  for (let i = 0; i < 576; i++) navy.push(...(i < 570 ? [24, 46, 92, 255] : [222, 186, 110, 255]));
  const [r2, , b2] = rgbOf(M.tint(navy, 'dark').glow);
  assert.ok(b2 > r2, 'a speck of gold doesn’t make the accent');
  assert.equal(M.initials('margaret'), 'M');
  assert.equal(M.initials('theo.lin'), 'TL');
  assert.equal(M.initials(''), '?');
});

// ---- Playing on this Mac --------------------------------------------------------------------

const playing = (over = {}) => ({status: 'playing', position: 26610, duration: 42900.4, rate: 1, key: BOOK + '/', listened: 12, sleep: null, error: '', ...over});
const posts = c => c.requests.filter(r => r.method !== 'GET').map(r => [r.method, r.url.slice(ADDRESS.length), r.body ? JSON.parse(r.body) : null]);

test('prepare reads a book’s tracks, chapters and place, and starts nothing on the server', async () => {
  const c = start({respond: abs()});
  await c.settle();
  const before = c.requests.length;
  const p = await c.command('prepare', {itemId: BOOK});
  assert.equal(p.key, BOOK + '/');
  assert.deepEqual(p.tracks.map(t => t.path), [9000000101, 9000000102, 9000000103].map(n => `api/items/${BOOK}/file/${n}`),
    'paths under the manifest’s media route, without the server’s leading slash');
  assert.equal(Math.round(p.duration), 42900);
  assert.equal(p.position, 26598, 'it resumes where Audiobookshelf says the listener is');
  assert.deepEqual([p.meta.title, p.meta.artist, p.meta.chapters.length, p.meta.chapters[0].title], ['Pride and Prejudice', 'Jane Austen', 6, 'Chapter 1']);
  assert.ok(c.requests.slice(before).every(r => r.method === 'GET'));
  assert.ok(!JSON.stringify(p).includes('/audiobooks/'), 'no file path on the server leaves the connector');
});

test('prepare reads one podcast episode, and starts a book never begun at the top', async () => {
  const c = start({respond: abs({bookProgress: {status: 404}})});
  await c.settle();
  const ep = await c.command('prepare', {itemId: SHOW, episodeId: EPISODE});
  assert.equal(ep.key, SHOW + '/' + EPISODE);
  assert.deepEqual(ep.tracks, [{path: `api/items/${SHOW}/file/9000001312`, duration: 3120}]);
  assert.deepEqual([ep.meta.title, ep.meta.album, ep.position], ['Night Trains and the People Who Ride Them', 'The Quiet Hour', 0]);
  const book = await c.command('prepare', {itemId: BOOK});
  assert.equal(book.position, 0);
});

test('prepare marks what Dashledge can’t play as it is for converting, and refuses a path outside the media route', async () => {
  const item = R('item-book').json;
  const c0 = start({respond: abs()});
  await c0.settle();
  assert.equal((await c0.command('prepare', {itemId: BOOK})).convert, false, 'MP3 plays as it is');
  for (const change of [t => { t.mimeType = 'audio/x-ms-wma'; }, t => { t.codec = 'wmav2'; }, t => { t.metadata.ext = '.mka'; }]) {
    const odd = JSON.parse(JSON.stringify(item));
    change(odd.media.tracks[1]);
    const c = start({respond: abs({book: {json: odd}})});
    await c.settle();
    assert.equal((await c.command('prepare', {itemId: BOOK})).convert, true);
  }
  const mkv = JSON.parse(JSON.stringify(item));
  mkv.media.audioFiles[0].format = 'Matroska / WebM';
  const m = start({respond: abs({book: {json: mkv}})});
  await m.settle();
  assert.equal((await m.command('prepare', {itemId: BOOK})).convert, true, 'a Matroska file is converted, whatever its extension');
  const sneaky = JSON.parse(JSON.stringify(item));
  sneaky.media.tracks[0].contentUrl = '/api/items/../../etc/file/1';
  const d = start({respond: abs({book: {json: sneaky}})});
  await d.settle();
  await assert.rejects(d.command('prepare', {itemId: BOOK}), /stream/);
  await assert.rejects(d.command('prepare', {itemId: '../etc'}), /No item/);
  const based = JSON.parse(JSON.stringify(item));
  for (const t of based.media.tracks) t.contentUrl = '/audiobookshelf' + t.contentUrl;
  const e = start({respond: abs({book: {json: based}})});
  await e.settle();
  assert.equal((await e.command('prepare', {itemId: BOOK})).tracks[0].path, `api/items/${BOOK}/file/9000000101`, 'a base path in front is dropped');
});

test('playing opens one Audiobookshelf session, syncs it as Dashledge reports, and closes it when stopped', async () => {
  const c = start({respond: abs()});
  await c.settle();
  await c.audio(playing({status: 'loading', listened: 0}));
  await c.audio(playing());
  await c.audio(playing({position: 26625, listened: 15}));
  await c.audio(playing({status: 'paused', position: 26630, listened: 5}));
  await c.audio(playing({status: 'stopped', position: 26630, listened: 0}));
  const sent = posts(c);
  assert.equal(sent.filter(([, u]) => u.startsWith(`api/items/${BOOK}/play`)).length, 1, 'one session for the book');
  const [, , open] = sent[0];
  assert.equal(open.forceDirectPlay, true);
  assert.equal(open.deviceInfo.clientName, 'Dashledge');
  assert.equal(open.deviceInfo.model, 'Dashledge', 'named for Dashledge on every system, not a Mac');
  assert.equal(open.deviceInfo.manufacturer, undefined);
  assert.ok(open.supportedMimeTypes.includes('audio/mpeg'));
  const syncs = sent.filter(([, u]) => u === `api/session/${SESSION}/sync`).map(([, , b]) => b);
  assert.deepEqual(syncs.map(b => [b.currentTime, b.timeListening]), [[26610, 12], [26625, 15], [26630, 5]],
    'each report carries where it is and the seconds heard since the last');
  const close = sent.filter(([, u]) => u === `api/session/${SESSION}/close`);
  assert.equal(close.length, 1);
  assert.equal(c.storage.playback, undefined, 'nothing left open to close after a restart');
});

test('a session the server forgot is opened again, and time not synced goes with the next report', async () => {
  let sync = {status: 404};
  const c = start({respond: abs({sync: () => sync})});
  await c.settle();
  await c.audio(playing({listened: 10}));
  assert.equal(JSON.parse(c.storage.playback).listened, 10, 'unsynced seconds kept');
  sync = {json: {}};
  await c.audio(playing({position: 26640, listened: 15}));
  const sent = posts(c);
  assert.equal(sent.filter(([, u]) => u.startsWith(`api/items/${BOOK}/play`)).length, 2, 'reopened after the 404');
  const last = sent.filter(([, u]) => u.endsWith('/sync')).pop()[2];
  assert.equal(last.timeListening, 25);
});

test('a session left open by a restart is closed when the next book plays', async () => {
  const storage = {};
  const c = start({respond: abs(), storage});
  await c.settle();
  await c.audio(playing());
  const d = start({respond: abs(), storage});
  await d.settle();
  await d.audio(playing({key: SHOW + '/' + EPISODE, position: 100, duration: 3120, listened: 3}));
  const sent = posts(d);
  assert.equal(sent[0][1], `api/session/${SESSION}/close`, 'the old book’s session closes first');
  assert.ok(sent.some(([, u]) => u === `api/items/${SHOW}/play/${EPISODE}`));
});

test('a player error closes the session where it stopped', async () => {
  const c = start({respond: abs()});
  await c.settle();
  await c.audio(playing());
  await c.audio(playing({status: 'error', listened: 2, error: 'The file stopped answering.'}));
  assert.ok(posts(c).some(([, u]) => u === `api/session/${SESSION}/close`));
  assert.equal(c.storage.playback, undefined);
});

test('a stop before anything played opens no session; a bad key is ignored', async () => {
  const c = start({respond: abs()});
  await c.settle();
  await c.audio(playing({status: 'stopped', listened: 0}));
  await c.audio(playing({key: '../etc/'}));
  assert.deepEqual(posts(c), []);
});

test('bookmark and finish write to the listener’s own Audiobookshelf', async () => {
  const c = start({respond: abs()});
  await c.settle();
  await c.command('bookmark', {itemId: BOOK, time: 1234.8, title: 'Chapter 3'});
  await c.command('finish', {itemId: SHOW, episodeId: EPISODE});
  assert.deepEqual(posts(c), [
    ['POST', `api/me/item/${BOOK}/bookmark`, {time: 1234, title: 'Chapter 3'}],
    ['PATCH', `api/me/progress/${SHOW}/${EPISODE}`, {isFinished: true}],
  ]);
});

test('the stage reads Dashledge’s player: chapter, time left, speed and sleep', () => {
  const M = model();
  const chapters = sample('audiobookshelf', 'item-book.json').media.chapters;
  const r = M.localRow(playing({rate: 1.5, sleep: 600, meta: {title: 'Pride and Prejudice', artist: 'Jane Austen', chapters}}));
  assert.deepEqual([r.itemId, r.title, r.author, r.state], [BOOK, 'Pride and Prejudice', 'Jane Austen', 'playing']);
  assert.deepEqual([r.chapter.index, r.chapter.count], [4, 6]);
  assert.equal(r.left, '4 h 32 min left');
  assert.deepEqual([r.rateLabel, r.sleepLabel], ['1.5×', '10 min']);
  assert.equal(r.cover, `api/items/${BOOK}/cover?width=480`);
  assert.ok(M.isCover(r.cover));
  assert.equal(M.localRow(playing({status: 'stopped'})), null);
  assert.equal(M.localRow(null), null);
  const ep = M.localRow(playing({key: SHOW + '/' + EPISODE, meta: {title: 'Night Trains', album: 'The Quiet Hour'}}));
  assert.deepEqual([ep.title, ep.episode], ['The Quiet Hour', 'Night Trains']);
});

test('chapter buttons, speed and sleep step as Audiobookshelf’s player does', () => {
  const M = model();
  const ch = [{start: 0, end: 100, title: 'A'}, {start: 100, end: 200, title: 'B'}, {start: 200, end: 300, title: 'C'}];
  assert.equal(M.chapterJump(ch, 150, 1), 200);
  assert.equal(M.chapterJump(ch, 150, -1), 100, 'back to this chapter’s start');
  assert.equal(M.chapterJump(ch, 101, -1), 0, 'within 3 seconds of its start: the chapter before');
  assert.equal(M.chapterJump(ch, 250, 1), null, 'no next after the last');
  assert.equal(M.chapterJump([], 10, 1), null);
  assert.deepEqual([1, 1.25, 2, 2.5].map(M.nextRate), [1.25, 1.5, 2.5, 0.75], 'up to 2.5×, which Dashledge’s player allows');
  assert.deepEqual([null, 15 * 60, 14 * 60, 60 * 60].map(M.nextSleep), [15, 30, 30, null]);
  assert.equal(M.sleepLabel(null), 'Sleep');
});

test('this Mac’s own session isn’t listed again beside it', async () => {
  const c = start({respond: abs()});
  await c.settle();
  const M = model();
  const rows = M.liveRows(c.last().live, {});
  const first = rows[0];
  assert.ok(first.itemId, 'rows carry the item they play');
  const local = M.localRow(playing({key: first.itemId + '/' + (first.episodeId || '')}));
  assert.deepEqual(M.withoutLocal(rows, local).map(r => r.id), rows.slice(1).map(r => r.id));
  assert.equal(M.withoutLocal(rows, null).length, rows.length);
  const going = M.progressRows(c.last().progress, {now: START});
  assert.equal(M.playKey(going.find(g => g.episodeId)), SHOW + '/' + EPISODE);
});

test('browse pages through a book library by title, and searches it', async () => {
  const c = start({respond: abs()});
  await c.settle();
  const page = await c.command('browse', {libraryId: BOOKS, page: 1});
  const asked = c.requests.at(-1).url.slice(ADDRESS.length);
  assert.equal(asked, `api/libraries/${BOOKS}/items?minified=1&sort=media.metadata.title&limit=48&page=1`);
  assert.ok(page.items.length > 0 && page.items.every(i => i.itemId && M_COVER.test(i.cover) && i.title));
  assert.equal(page.page, 1);
  const found = await c.command('browse', {libraryId: BOOKS, query: 'moby dick & co'});
  assert.equal(c.requests.at(-1).url.slice(ADDRESS.length), `api/libraries/${BOOKS}/search?limit=24&q=moby%20dick%20%26%20co`);
  assert.equal(found.items.length, 2);
  assert.equal(found.more, false);
  await assert.rejects(c.command('browse', {libraryId: '../admin'}), /No library/);
  assert.equal(posts(c).length, 0, 'browsing writes nothing');
});

test('browsed books carry Continue listening progress; chapters list with the current one marked; a stopped book stays', () => {
  const M = model();
  const going = [{id: 'b1/', itemId: 'b1', title: 'Dracula', progress: 0.4, left: '3 h left'}];
  const rows = M.browseRows([{id: 'b1/', itemId: 'b1', title: 'Dracula', cover: 'api/items/b1/cover?width=480'},
    {id: 'b2/', itemId: 'b2', title: 'Emma', duration: 3600, cover: 'nope'}], going);
  assert.deepEqual(rows.map(r => [r.id, r.progress, r.left]), [['b1/', 0.4, '3 h left'], ['b2/', 0, '']]);
  assert.equal(rows[1].cover, '', 'only cover paths the manifest allows');
  const libs = M.bookLibraries({libraries: {items: [{id: 'a', type: 'book', name: 'Books'}, {id: 'p', type: 'podcast'}, {id: 'k', type: 'book', name: 'Kids'}]}});
  assert.deepEqual(libs, [{id: 'a', label: 'All books · Books'}, {id: 'k', label: 'All books · Kids'}]);
  assert.deepEqual(M.bookLibraries({libraries: {items: [{id: 'a', type: 'book'}]}}), [{id: 'a', label: 'All books'}]);
  const list = M.chapterList([{start: 0, end: 600, title: 'Opening'}, {start: 600, end: 1500, title: ''}], 700);
  assert.deepEqual(list.map(c => [c.index, c.title, c.at, c.current]), [[1, 'Opening', '0:00', false], [2, 'Chapter 2', '10:00', true]]);
  const local = M.localRow(playing({meta: {title: 'Pride and Prejudice', artist: 'Jane Austen'}}));
  const kept = M.stoppedRow(local);
  assert.deepEqual([kept.id, kept.itemId, kept.title, kept.progress > 0], [`${BOOK}/`, BOOK, 'Pride and Prejudice', true]);
  assert.equal(M.stoppedRow(null), null);
});

test('stream opens a session Audiobookshelf converts, plays its HLS playlist, and reuses that session', async () => {
  const hls = {...R('play-session').json, id: 'play_hls1', playMethod: 2, currentTime: 321,
    audioTracks: [{index: 1, startOffset: 0, duration: 42900.4, contentUrl: '/audiobookshelf/hls/play_hls1/output.m3u8', mimeType: 'application/vnd.apple.mpegurl'}]};
  const c = start({respond: abs({play: {json: hls}})});
  await c.settle();
  const s = await c.command('stream', {itemId: BOOK, position: 300});
  assert.deepEqual(s.tracks, [{path: 'hls/play_hls1/output.m3u8', duration: 42900.4}]);
  assert.equal(s.position, 321);
  const [method, path, body] = posts(c).at(-1);
  assert.deepEqual([method, path, body.forceTranscode, body.forceDirectPlay, body.supportedMimeTypes], ['POST', `api/items/${BOOK}/play`, true, false, []]);
  await c.audio(playing({status: 'playing', position: 330}));
  await c.settle();
  assert.equal(posts(c).filter(([, p]) => p.endsWith('/play')).length, 1, 'the converted session is the one this Mac reports to');
  assert.ok(posts(c).some(([, p]) => p === 'api/session/play_hls1/sync'));
  const bad = start({respond: abs({play: {json: {...hls, audioTracks: [{contentUrl: '/etc/passwd', duration: 5}]}}})});
  await bad.settle();
  await assert.rejects(bad.command('stream', {itemId: BOOK}), /didn’t start converting/);
  assert.ok(posts(bad).some(([, p]) => p === 'api/session/play_hls1/close'), 'a session it can’t use is closed');
});

test('related books: a series in order, an author, a narrator; and the next in the series', async () => {
  const item = R('item-book').json;
  const series = JSON.parse(JSON.stringify(item));
  Object.assign(series.media.metadata, {series: [{id: 'ser1', name: 'Austen Novels', sequence: '2'}], authors: [{id: 'aut1', name: 'Jane Austen'}], narrators: ['Karen Savage']});
  const recent = R('items-recent').json;
  const inSeries = {...recent, results: recent.results.slice(0, 3).map((r, i) => ({...r, id: [`${BOOK}`, 'b3', 'b1'][i],
    media: {...r.media, metadata: {...r.media.metadata, seriesName: 'Austen Novels #' + [2, 3, 1][i]}}}))};
  const seen = [];
  const c = start({respond: abs({book: {json: series}, recent: url => { seen.push(url); return {json: inSeries}; }})});
  await c.settle();
  const r = await c.command('related', {itemId: BOOK, by: 'series'});
  assert.equal(r.label, 'Austen Novels');
  assert.deepEqual(r.items.map(i => i.itemId), ['b1', BOOK, 'b3'], 'by sequence');
  assert.ok(seen.at(-1).includes('filter=' + encodeURIComponent('series.' + Buffer.from('ser1').toString('base64'))));
  await c.command('related', {itemId: BOOK, by: 'narrator'});
  assert.ok(seen.at(-1).includes('filter=' + encodeURIComponent('narrators.' + Buffer.from('Karen Savage').toString('base64'))));
  assert.equal((await c.command('related', {itemId: BOOK, by: 'author'})).label, 'By Jane Austen');
  const next = await c.command('nextInSeries', {itemId: BOOK});
  assert.deepEqual([next.series, next.item.itemId], ['Austen Novels', 'b3']);
  await assert.rejects(c.command('related', {itemId: BOOK, by: 'genre'}), /No book/);
  const p = await c.command('prepare', {itemId: BOOK});
  const {description, year, genres, publisher, ...who} = p.about;
  assert.deepEqual(who, {libraryId: series.libraryId, series: {id: 'ser1', name: 'Austen Novels', sequence: '2'}, author: {id: 'aut1', name: 'Jane Austen'}, narrator: 'Karen Savage'});
});

test('bookmarks list by time, rename and remove; history lists where sessions stopped; restore sets the place', async () => {
  const c = start({respond: abs()});
  await c.settle();
  assert.deepEqual((await c.command('bookmarks', {itemId: BOOK})).map(b => [b.time, b.title]), [[120, 'Opening'], [900, 'The ball']]);
  await c.command('editBookmark', {itemId: BOOK, time: 900.6, title: 'The Netherfield ball'});
  await c.command('editBookmark', {itemId: BOOK, time: 120, remove: true});
  await assert.rejects(c.command('editBookmark', {itemId: BOOK, time: 5}), /No bookmark/);
  const h = await c.command('history', {itemId: BOOK});
  assert.deepEqual(h.map(x => x.at), [2500, 1000], 'newest first');
  assert.ok(!JSON.stringify(h).includes('10.0.0.9'), 'no listener address');
  await c.command('restore', {itemId: BOOK, time: 1000});
  assert.deepEqual(posts(c), [
    ['PATCH', `api/me/item/${BOOK}/bookmark`, {time: 900, title: 'The Netherfield ball'}],
    ['DELETE', `api/me/item/${BOOK}/bookmark/120`, {}],
    ['PATCH', `api/me/progress/${BOOK}`, {currentTime: 1000, isFinished: false}],
  ]);
});

test('resume rewinds after time away, never past the chapter; chapter sleep; streak and goal', async () => {
  const M = model();
  const ch = [{start: 0, end: 600, title: 'A'}, {start: 600, end: 1200, title: 'B'}];
  assert.deepEqual([60, 600, 7200, 200000].map(M.rewindFor), [0, 10, 20, 30]);
  assert.equal(M.resumeAt(900, ch, 60), 900, 'a minute away: no rewind');
  assert.equal(M.resumeAt(900, ch, 200000), 870);
  assert.equal(M.resumeAt(610, ch, 200000), 600, 'not past the chapter’s start');
  assert.equal(Math.round(M.chapterSleep(ch, 900, 1.5) * 60), 200, 'three hundred seconds at 1.5× is 200 seconds');
  assert.equal(M.chapterSleep([], 900, 1), null);
  const days = {}; const now = START;
  const fmt = ms => { const d = new Date(ms); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  for (const back of [1, 2, 3, 5]) days[fmt(now - back * 86400000)] = 1200;
  const c = start({respond: abs({listening: {json: {days, today: 0, totalTime: 4800}}})});
  await c.settle();
  await c.advance(2000);
  assert.equal(c.last().listening.streak, 3, 'yesterday and the two days before: today hasn’t started');
  const w = M.week({week: [{date: '2026-12-01', seconds: 1200}, {date: '2026-12-02', seconds: 2400}], today: 2400, streak: 4}, 30);
  assert.deepEqual([w.streak, w.goal.minutes, w.goal.met, w.goal.height], [4, 30, true, 0.75]);
  assert.equal(M.week({week: [{date: '2026-12-02', seconds: 60}], today: 60}, 0).goal, null);
});

test('each book says where it last played, newest session first, and nothing about the device’s network', async () => {
  const c = start({respond: abs()});
  await c.settle();
  await c.advance(2000);
  const items = Object.fromEntries(c.last().progress.items.map(i => [i.id, i]));
  const pride = items['0f1e2d3c-4b5a-4968-8776-000000000002/'];
  assert.equal(pride.lastDevice, 'Abs Android · Pixel 8', 'the newest of its two sessions');
  assert.equal(pride.lastAt, START - 3600000);
  assert.equal(items['0f1e2d3c-4b5a-4968-8776-000000000003/'].lastDevice, 'Dashledge');
  assert.equal(items['0f1e2d3c-4b5a-4968-8776-000000000101/7a6b5c4d-3e2f-4a1b-8c9d-000000010312'].lastDevice, 'Abs iOS · Kitchen iPad', 'per episode');
  assert.equal(items['0f1e2d3c-4b5a-4968-8776-000000000005/'].lastDevice, undefined);
  const text = JSON.stringify(c.emitted) + JSON.stringify(c.storage);
  assert.ok(!/192\.168\.|a1b2c3|ipAddress/.test(text));
  assert.equal(count(c, 'api/me/listening-sessions'), 1);
  await c.advance(5 * 60 * 1000);
  assert.equal(count(c, 'api/me/listening-sessions'), 1, 'read every 10 minutes, not with each progress read');
});

test('series and authors list a page at a time; a series or author opens its books', async () => {
  const c = start({respond: abs()});
  await c.settle();
  const s = await c.command('series', {libraryId: BOOKS});
  assert.deepEqual(s.items.map(x => [x.name, x.count]), [['Gothic Classics', 3], ['Wells', 1]], 'a bad ID is dropped');
  assert.equal(Math.round(s.items[0].duration), 96301);
  assert.ok(s.items[0].covers.every(x => M_COVER.test(x)));
  assert.equal(s.items[0].first.title, 'Frankenstein');
  assert.equal(s.more, false);
  const a = await c.command('authors', {libraryId: BOOKS, page: 0});
  assert.deepEqual(a.items.map(x => [x.name, x.books, x.image]), [['Jane Austen', 4, 'api/authors/aut_austen/image?width=320'], ['Bram Stoker', 1, '']]);
  assert.ok(!JSON.stringify(a).includes('/metadata/'), 'no file path leaves');
  const recent = R('items-recent').json;
  const seen = [];
  const c2 = start({respond: abs({recent: url => { seen.push(url); return {json: {...recent, results: recent.results.slice(0, 2).map((r, i) => ({...r, series: {id: 'ser_gothic', name: 'Gothic Classics', sequence: ['2', '1'][i]}}))}}; }})});
  await c2.settle();
  const b = await c2.command('books', {libraryId: BOOKS, by: 'series', id: 'ser_gothic', name: 'Gothic Classics'});
  assert.deepEqual(b.items.map(i => i.sequence), ['1', '2'], 'the place a series filter puts on the item');
  assert.ok(seen.at(-1).includes('sort=sequence'));
  assert.ok(seen.at(-1).includes('filter=' + encodeURIComponent('series.' + Buffer.from('ser_gothic').toString('base64'))));
  await c2.command('books', {libraryId: BOOKS, by: 'author', id: 'aut_austen', name: 'Jane Austen'});
  assert.ok(seen.at(-1).includes('filter=' + encodeURIComponent('authors.' + Buffer.from('aut_austen').toString('base64'))));
  await assert.rejects(c2.command('books', {libraryId: BOOKS, by: 'series', id: '../x'}), /No series/);
  await assert.rejects(c2.command('series', {libraryId: '../x'}), /No library/);
});

test('a book’s description comes as plain text, its markup and entities resolved', async () => {
  const item = JSON.parse(JSON.stringify(R('item-book').json));
  Object.assign(item.media.metadata, {publishedYear: '1813', genres: ['Classics', 'Romance', 'Fiction', 'Extra'],
    description: '<p>It is a truth <b>universally</b> acknowledged&hellip;</p><p>Elizabeth &amp; Darcy.<br>Fin&#8217;</p><script>alert(1)</script>'});
  const c = start({respond: abs({book: {json: item}})});
  await c.settle();
  const a = (await c.command('prepare', {itemId: BOOK})).about;
  assert.equal(a.description, 'It is a truth universally acknowledged…\n\nElizabeth & Darcy.\n\nFin’', 'a script’s text is dropped too');
  assert.ok(!/[<>]/.test(a.description));
  assert.equal(a.year, '1813');
  assert.deepEqual(a.genres, ['Classics', 'Romance', 'Fiction']);
});

test('ChapterCue: the rail starts a stack, screens open on top, Back goes down; the goal ring; series, authors and facts', () => {
  const M = model();
  let s = M.navigate(null, {name: 'library'});
  assert.deepEqual(s, [{name: 'library'}]);
  s = M.navigate(s, {name: 'book', id: 'b1'});
  s = M.navigate(s, {name: 'book', id: 'b1'});
  assert.equal(s.length, 2, 'the same screen twice is one entry');
  s = M.navigate(s, {name: 'books', by: 'series', id: 'ser1'});
  assert.equal(M.railOf(s), 'library');
  assert.deepEqual(M.back(s).at(-1), {name: 'book', id: 'b1'});
  assert.deepEqual(M.back([{name: 'now'}]), [{name: 'now'}]);
  assert.deepEqual(M.navigate(s, {name: 'series'}), [{name: 'series'}], 'a rail button starts again');
  let deep = [{name: 'now'}];
  for (let i = 0; i < 30; i++) deep = M.navigate(deep, {name: 'book', id: 'b' + i});
  assert.equal(deep.length, 12);
  const r = M.ring({today: 45 * 60, streak: 5}, 30);
  assert.deepEqual([r.minutes, r.met, r.fraction, r.dash, r.streak], [45, true, 1, r.length, 5]);
  assert.equal(M.ring({today: 15 * 60}, 30).dash, +(r.length / 2).toFixed(2));
  assert.equal(M.ring({today: 600}, 0).dash, 0, 'no goal, no arc');
  assert.deepEqual(M.seriesRows([{id: 's', name: 'Gothic', count: 3, duration: 96300, covers: ['api/items/a/cover?width=480', '../x']}])[0],
    {id: 's', libraryId: '', name: 'Gothic', count: 3, covers: ['api/items/a/cover?width=480'], detail: '3 books · 26 h 45 min'});
  assert.deepEqual(M.authorRows([{id: 'a', name: 'Jane Austen', books: 1, image: 'api/authors/a/image?width=320'}])[0],
    {id: 'a', libraryId: '', name: 'Jane Austen', image: 'api/authors/a/image?width=320', initials: 'JA', detail: '1 book'});
  assert.equal(M.big('api/items/a/cover?width=480'), 'api/items/a/cover?width=1024');
  assert.equal(M.big('http://evil/x'), '');
  assert.deepEqual(M.bookFacts({length: '11 h 55 min', progress: 0.5, left: '4 h left'}, {series: {name: 'Austen', sequence: '2'}, year: '1813', genres: ['Classics']}),
    [['Length', '11 h 55 min'], ['Series', 'Austen · 2'], ['Left', '4 h'], ['Genre', 'Classics']]);
  const going = M.progressRows({items: [{id: 'x/', itemId: 'x', cover: '', title: 'T', duration: 100, position: 50, progress: 0.5, lastDevice: 'Abs Android · Pixel 8', lastAt: START - 7200000}]}, {now: START});
  assert.match(going[0].where, /^Pixel 8 · 2 h/);
});

test('read along: a transcript per part, offset to where the part starts; one LRC for a whole book; plain text, a window at a time', async () => {
  const item = JSON.parse(JSON.stringify(R('item-book').json));
  const file = (ino, filename) => ({ino, metadata: {filename, ext: filename.slice(filename.lastIndexOf('.')), path: '/audiobooks/Austen/' + filename, size: 100}, fileType: 'unknown'});
  item.libraryFiles = [file('9000000201', 'Pride and Prejudice - Part 1.vtt'), file('9000000202', 'Pride and Prejudice - Part 2.srt'), file('9000000203', 'notes.txt'), file('../x', 'Evil.vtt')];
  const vtt = 'WEBVTT\n\n1\n00:00:01.000 --> 00:00:04.500\nIt is a truth <i>universally</i> acknowledged,\n\n00:00:04.500 --> 00:00:08.000\nthat a single man &amp; his fortune\n';
  const srt = '1\r\n00:00:02,000 --> 00:00:05,250\r\nPart two begins<script>x</script>\r\n\r\n2\r\n00:00:05,250 --> 00:00:09,000\r\nwith a ball.\r\n';
  const asked = [];
  const respond = abs({book: {json: item}});
  const c = start({respond: (url, init) => {
    const route = url.slice(ADDRESS.length).split('?')[0];
    if (route.endsWith('/file/9000000201')) { asked.push(route); return {text: vtt}; }
    if (route.endsWith('/file/9000000202')) { asked.push(route); return {text: srt}; }
    return respond(url, init);
  }});
  await c.settle();
  const p = await c.command('prepare', {itemId: BOOK});
  assert.equal(p.readAlong, true);
  const t = await c.command('transcript', {itemId: BOOK, from: 0, to: 20000});
  assert.deepEqual(t.cues, [[1, 4.5, 'It is a truth universally acknowledged,'], [4.5, 8, 'that a single man & his fortune']]);
  assert.equal(t.total, 4);
  assert.ok(!asked.some(r => r.includes('..')) && asked.length === 2, 'only the transcripts, never a bad ID or the notes');
  const w = await c.command('transcript', {itemId: BOOK, from: 14000, to: 99999});
  assert.equal(w.to, 14000 + 1800, 'at most 30 minutes at a time');
  assert.deepEqual(w.cues, [[14302.1, 14305.35, 'Part two begins'], [14305.35, 14309.1, 'with a ball.']], 'part two, from where part two starts');
  assert.equal(asked.length, 2, 'parsed once, then windows from memory');

  const single = JSON.parse(JSON.stringify(R('item-book').json));
  single.libraryFiles = [file('9000000301', 'book.lrc')];
  const r2 = abs({book: {json: single}});
  const c2 = start({respond: (url, init) => (url.includes('/file/9000000301') ? {text: '[ar:Austen]\n[00:01.50]First line\n[00:03]Second\n[60:00.00]Much later'} : r2(url, init))});
  await c2.settle();
  const l = await c2.command('transcript', {itemId: BOOK, from: 0, to: 1800});
  assert.deepEqual(l.cues, [[1.5, 3, 'First line'], [3, 18, 'Second']], 'one LRC beside the book covers it; an hour later is outside the window');

  const none = start({respond: abs()});
  await none.settle();
  assert.equal((await none.command('prepare', {itemId: BOOK})).readAlong, false);
  assert.deepEqual(await none.command('transcript', {itemId: BOOK}), {available: false, cues: [], from: 0, to: 0});
});

test('the view has no gradients, no network and no markup sinks', async () => {
  const {readFileSync} = await import('node:fs');
  const dir = new URL('../plugins/audiobookshelf/view/', import.meta.url);
  const css = (readFileSync(new URL('style.css', dir), 'utf8') + readFileSync(new URL('cue.css', dir), 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(!/gradient\(/.test(css), 'no CSS gradient anywhere: progress moves over these surfaces');
  const js = ['view.js', 'model.js', 'cue.js'].map(f => readFileSync(new URL(f, dir), 'utf8')).join('\n');
  assert.ok(!/\bfetch\(|XMLHttpRequest|WebSocket/.test(js), 'no network from the view');
  assert.ok(!/innerHTML|insertAdjacentHTML|outerHTML/.test(js), 'text goes in as text');
  assert.ok(!/createLinearGradient|createRadialGradient|shadowBlur/.test(js));
});
