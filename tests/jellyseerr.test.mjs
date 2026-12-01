import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readdirSync} from 'node:fs';
import {join} from 'node:path';
import {loadConnector, loadViewScript, manifest, root, sample} from './harness.mjs';

// tests/jellyseerr/SOURCES.md says which replies were recorded from a real server and
// which were written from the API docs and source. No test here talks to a server.
const status = sample('jellyseerr', 'status.json');
const settingsPublic = sample('jellyseerr', 'settings-public.json');
const refused = sample('jellyseerr', 'count-401.json');
const counts = sample('jellyseerr', 'request-count.json');
const countsEmpty = sample('jellyseerr', 'request-count-empty.json');
const pending = sample('jellyseerr', 'requests-pending.json');
const recent = sample('jellyseerr', 'requests-recent.json');
const empty = sample('jellyseerr', 'requests-empty.json');
const details = Object.fromEntries(readdirSync(join(root, 'tests', 'jellyseerr', 'details'))
  .map(f => [f.replace('.json', '').replace('-', '/'), sample('jellyseerr', 'details/' + f)]));

const ADDRESS = 'http://jellyseerr.test:5055/';
const connections = [{address: ADDRESS, name: '', type: 'jellyseerr'}];
const START = Date.UTC(2026, 10, 27, 19);
const READS = {
  pub: ADDRESS + 'api/v1/settings/public',
  status: ADDRESS + 'api/v1/status',
  count: ADDRESS + 'api/v1/request/count',
  pending: ADDRESS + 'api/v1/request?take=50&skip=0&filter=pending&sort=added',
  recent: ADDRESS + 'api/v1/request?take=30&skip=0&filter=all&sort=modified',
};

// Replies by route. `overrides` replaces one route's reply; a function is called.
const seerr = (overrides = {}) => (url, init) => {
  const [route, query] = url.slice(ADDRESS.length).split('?');
  const pick = (name, reply) => {
    const o = overrides[name];
    return o === undefined ? reply : typeof o === 'function' ? o(url, init) : o;
  };
  if (route === 'api/v1/settings/public') return pick('pub', {json: settingsPublic});
  if (route === 'api/v1/status') return pick('status', {json: status});
  if (route === 'api/v1/request/count') return pick('count', {json: counts});
  if (route === 'api/v1/request' && /filter=pending/.test(query)) return pick('pending', {json: pending});
  if (route === 'api/v1/request') return pick('recent', {json: recent});
  const one = route.match(/^api\/v1\/request\/(\d+)$/);
  if (one) return pick('one', {json: {id: Number(one[1]), status: 1}});
  const action = route.match(/^api\/v1\/request\/(\d+)\/(approve|decline)$/);
  if (action) return pick('answer', {json: {id: Number(action[1]), status: action[2] === 'approve' ? 2 : 3}});
  const detail = route.match(/^api\/v1\/(movie|tv)\/(\d+)$/);
  if (detail) {
    const key = detail[1] + '/' + detail[2];
    return pick('detail', details[key] ? {json: details[key]} : {status: 404, json: {message: 'Unable to retrieve movie.'}});
  }
  return {status: 404};
};

const start = (options = {}) => loadConnector('jellyseerr', {connections, start: START, ...options});
const gets = c => c.requests.filter(r => r.method === 'GET').map(r => r.url);
const posts = c => c.requests.filter(r => r.method === 'POST');

function model() {
  const {JellyseerrModel: m} = loadViewScript('jellyseerr', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));
}

// Does a URL fit one of the manifest's image patterns, `*` within one path segment?
const fits = (pattern, url) => new RegExp('^' + pattern.split('*').map(p => p.replace(/[.?+^$()[\]{}|\\]/g, '\\$&')).join('[^/]+') + '$').test(url);

test('the manifest: an X-Api-Key connection for each product, TMDB posters, and three commands', () => {
  const m = manifest('jellyseerr');
  assert.deepEqual(m.sources.types.map(t => t.id), ['jellyseerr', 'overseerr']);
  for (const t of m.sources.types) {
    assert.deepEqual(t.auth, {header: 'X-Api-Key'});
    // status and settings/public answer without a key, so Test must use a route that doesn't.
    assert.deepEqual(t.test, ['api/v1/request/count']);
    assert.ok(t.setup.steps.length >= 2 && t.setup.link.url.startsWith('https://'));
  }
  assert.equal(m.displayName.serverField, 'server.title');
  assert.deepEqual(m.connector.hosts, ['https://image.tmdb.org']);
  assert.deepEqual(m.images, ['https://image.tmdb.org/t/p/w300/*']);
  assert.deepEqual(m.connector.commands, ['approve', 'decline', 'refresh']);
  assert.deepEqual(m.permissions, ['images', 'settings', 'ui']);
  assert.ok(m.description.length <= 140);
});

test('pending, recent and counts arrive in one object, with titles joined in', async () => {
  const c = start({respond: seerr()});
  await c.settle();
  const read = new Set(gets(c));
  for (const url of Object.values(READS)) assert.ok(read.has(url), 'reads ' + url);
  for (const url of read) {
    assert.ok(!/settings\/main|auth\/me|\/user/.test(url), 'never a route with the key or an email: ' + url);
    assert.ok(url.startsWith(ADDRESS), 'only the connection: ' + url);
  }
  const data = c.last();
  assert.equal(data.connected, true);
  assert.equal(data.product, 'jellyseerr');
  // displayName.serverField reads this path.
  assert.equal(data.server.title, 'Jellyseerr (recorded)');
  assert.equal(data.server.version, '3.5.2');
  const r = data.requests;
  assert.equal(r.at, START);
  assert.equal(r.error, null);
  assert.deepEqual(r.counts, {total: 64, movie: 41, tv: 23, pending: 3, approved: 38, declined: 6, processing: 9, available: 29, completed: 2});
  assert.equal(r.pendingTotal, 3);
  assert.deepEqual(r.pending.map(i => [i.id, i.type, i.title, i.year, i.is4k, i.by]), [
    [43, 'movie', 'Inception', 2010, true, 'jordan'],
    [42, 'tv', 'Game of Thrones', 2011, false, 'sam'],
    [41, 'movie', 'Fight Club', 1999, false, 'alex'],
  ]);
  assert.deepEqual(r.pending[1].seasons, [1, 2, 3]);
  assert.equal(r.pending[0].poster, '/oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg');
  assert.equal(r.pending[2].created, '2026-11-25T09:00:00.000Z');
  // Recent skips what's pending, and keeps each request's own and its media's status.
  assert.deepEqual(r.recent.map(i => [i.id, i.status, i.media]), [
    [40, 'approved', 'processing'], [39, 'completed', 'available'], [38, 'declined', 'unknown'],
    [37, 'approved', 'processing'], [36, 'failed', 'unknown'], [35, 'approved', 'partial'], [34, 'approved', 'deleted'],
  ]);
  assert.equal(r.recent.find(i => i.id === 37).is4k, true, 'a 4K request reads status4k');

  const text = JSON.stringify(data);
  for (const leak of ['@example.com', 'email', 'avatar', 'plexToken', 'rootFolder', '/data/media']) assert.ok(!text.includes(leak), 'no ' + leak + ' reaches the view');
});

test('titles: one lookup each, a bad poster path is dropped, a missing one falls back and is retried later', async () => {
  const c = start({respond: seerr()});
  await c.settle();
  const lookups = gets(c).filter(u => /api\/v1\/(movie|tv)\//.test(u));
  assert.equal(lookups.length, new Set(lookups).size, 'each title once');
  assert.equal(lookups.length, 10);
  const r = c.last().requests;
  assert.equal(r.recent.find(i => i.id === 36).title, 'Pulp Fiction');
  assert.equal(r.recent.find(i => i.id === 36).poster, '', 'a poster path that isn’t TMDB’s shape is dropped');
  assert.equal(r.recent.find(i => i.id === 35).poster, '', 'no poster');
  assert.equal(r.recent.find(i => i.id === 34).title, '', 'a failed lookup leaves the title empty');

  // A minute on, the lists are read again but no title is asked for twice, and the miss waits.
  await c.advance(60 * 1000);
  assert.equal(gets(c).filter(u => /api\/v1\/(movie|tv)\//.test(u)).length, 10);
  await c.advance(10 * 60 * 1000);
  assert.equal(gets(c).filter(u => u.endsWith('api/v1/movie/999999')).length, 2, 'the miss is tried again after 10 minutes');
});

test('backdrops: a TMDB-shaped path is kept beside the poster, any other shape is dropped', async () => {
  const c = start({respond: seerr({detail: url => {
    const [, type, id] = url.match(/api\/v1\/(movie|tv)\/(\d+)$/);
    const d = details[type + '/' + id];
    if (!d) return {status: 404};
    return {json: id === '550' ? {...d, backdropPath: '../../etc/passwd'} : id === '13' ? {...d, backdropPath: null} : d};
  }})});
  await c.settle();
  const r = c.last().requests;
  assert.equal(r.pending.find(i => i.id === 43).backdrop, '/backdrop27205.jpg');
  assert.equal(r.pending.find(i => i.id === 41).backdrop, '', 'a path outside TMDB’s shape is dropped');
  for (const item of [...r.pending, ...r.recent]) assert.ok(item.backdrop === '' || /^\/[A-Za-z0-9_-]+\.jpg$/.test(item.backdrop));
  const M = model();
  const rows = M.pendingRows(r.pending, START);
  assert.equal(rows.find(x => x.id === 43).backdrop, 'https://image.tmdb.org/t/p/w300/backdrop27205.jpg');
  assert.equal(rows.find(x => x.id === 41).backdrop, '');
  const images = manifest('jellyseerr').images;
  for (const row of [...rows, ...M.recentRows(r.recent, START)]) if (row.backdrop) assert.ok(images.some(p => fits(p, row.backdrop)), 'declared: ' + row.backdrop);
});

test('the title cache survives a restart and forgets what nobody has listed for 30 days', async () => {
  const storage = {};
  const before = start({respond: seerr(), storage});
  await before.settle();
  assert.ok(JSON.parse(storage.titles)['movie:550'], 'stored');

  // A restart a day later: the last lists show at once, titled, before anything is read.
  const after = start({respond: seerr(), storage, start: START + 24 * 60 * 60 * 1000});
  const shown = after.emitted[0];
  assert.equal(shown.requests.pending[2].title, 'Fight Club');
  assert.equal(shown.requests.at, START);
  const M = model();
  assert.equal(M.paneState(shown.requests, START + 24 * 60 * 60 * 1000).stale, true, 'a day-old list is stale');
  await after.settle();
  assert.equal(gets(after).filter(u => /api\/v1\/(movie|tv)\//.test(u)).length, 1, 'only the title that failed is asked again');

  // 32 days on with nothing pending or recent: every title is forgotten.
  const later = start({respond: seerr({pending: {json: empty}, recent: {json: empty}, count: {json: countsEmpty}}), storage, start: START + 32 * 24 * 60 * 60 * 1000});
  await later.settle();
  assert.deepEqual(JSON.parse(storage.titles), {});
});

test('a refused key: the real 401 reply says so and offers Check connection', async () => {
  const c = start({respond: seerr({count: {status: 401, json: refused}, pending: {status: 401, json: refused}, recent: {status: 401, json: refused}})});
  await c.settle();
  const data = c.last();
  assert.equal(data.requests.at, 0);
  assert.deepEqual(data.requests.error, {kind: 'auth', message: 'Jellyseerr refused the API key (HTTP 401).'});
  assert.equal(data.server.title, 'Jellyseerr (recorded)', 'the public title still arrives');
  const M = model();
  assert.deepEqual(M.paneState(data.requests, START), {kind: 'failed', error: 'Jellyseerr refused the API key (HTTP 401).', auth: true});
  assert.equal(M.freshness(data, START).kind, 'stale');
});

test('unreachable, then Retry reads again now', async () => {
  let down = true;
  const c = start({respond: seerr({count: () => { if (down) throw new Error('connect ECONNREFUSED'); return {json: counts}; }})});
  await c.settle();
  assert.equal(c.last().requests.error.kind, 'unreachable');
  assert.match(c.last().requests.error.message, /^Jellyseerr didn’t answer\. /);
  const tries = () => gets(c).filter(u => u === READS.count).length;
  assert.equal(tries(), 1);
  await c.advance(9 * 1000);
  assert.equal(tries(), 1, 'backs off 10 seconds');
  await c.advance(1000);
  assert.equal(tries(), 2);
  down = false;
  assert.deepEqual(await c.command('refresh', {}), {ok: true});
  await c.settle();
  assert.equal(tries(), 3, 'Retry reads now');
  assert.equal(c.last().requests.error, null);
  assert.equal(c.last().requests.pending.length, 3);
});

test('a page that isn’t the API, such as a proxy’s sign-in, is a format error', async () => {
  const c = start({respond: seerr({count: {text: '<!doctype html><title>Sign in</title>'}})});
  await c.settle();
  assert.equal(c.last().requests.error.kind, 'format');
});

test('stale data after a failed refresh keeps the last lists', async () => {
  let fail = false;
  const c = start({respond: seerr({pending: () => (fail ? {status: 502} : {json: pending})})});
  await c.settle();
  fail = true;
  await c.advance(60 * 1000);
  const data = c.last();
  assert.equal(data.requests.pending.length, 3, 'kept');
  assert.equal(data.requests.error.message, 'Jellyseerr answered HTTP 502.');
  const M = model();
  const f = M.freshness(data, START + 60 * 1000);
  assert.equal(f.kind, 'stale');
  assert.equal(f.label, 'Updated 1 min ago');
  assert.equal(f.note, 'Last updated 1 min ago · Jellyseerr answered HTTP 502.');
});

test('nothing waiting: empty lists and zero counts', async () => {
  const c = start({respond: seerr({pending: {json: empty}, recent: {json: empty}, count: {json: countsEmpty}})});
  await c.settle();
  const data = c.last();
  assert.deepEqual([data.requests.pending, data.requests.recent, data.requests.pendingTotal], [[], [], 0]);
  const M = model();
  assert.deepEqual(M.freshness(data, START), {kind: 'idle', label: 'All answered', short: '', note: ''});
  assert.deepEqual(M.countReadings(data.requests.counts).map(r => r.value), ['0', '0', '0', '0']);
  assert.equal(M.firstPane('auto', data.requests.pending), 'recent');
});

test('a placement with no connection reads nothing and changes nothing', async () => {
  const c = loadConnector('jellyseerr', {connections: [], start: START, respond: seerr()});
  await c.settle();
  assert.equal(c.requests.length, 0);
  assert.equal(c.last().connected, false);
  assert.deepEqual(await c.command('refresh', {}), {ok: false});
  assert.equal((await c.command('approve', {id: 41})).ok, false);
  assert.equal(c.requests.length, 0);
});

test('Approve and Decline reach only a request listed as pending, once at a time', async () => {
  let reply = {json: {id: 41, status: 2}};
  const c = start({respond: seerr({answer: () => reply})});
  await c.settle();
  for (const id of [40, 39, 999, -1, '41', undefined, 0]) {
    assert.equal((await c.command('approve', {id})).ok, false, 'refused: ' + id);
    assert.equal((await c.command('decline', {id})).ok, false, 'refused: ' + id);
  }
  assert.equal(posts(c).length, 0, 'nothing sent for a request that isn’t pending');

  assert.deepEqual(await c.command('approve', {id: 41}), {ok: true});
  assert.deepEqual(posts(c).map(p => [p.url, p.body]), [[ADDRESS + 'api/v1/request/41/approve', undefined]]);
  // It leaves the list at once, and the lists are read again straight away.
  assert.ok(c.emitted.some(e => e.requests.pending.length === 2 && !e.requests.pending.some(i => i.id === 41) && e.requests.counts.pending === 2),
    'taken off the list and the count before the re-read');
  await c.settle();
  assert.equal(gets(c).filter(u => u === READS.pending).length, 2, 're-read after the change');

  assert.deepEqual(await c.command('decline', {id: 43}), {ok: true});
  assert.equal(posts(c).at(-1).url, ADDRESS + 'api/v1/request/43/decline');

  // Someone else got there first.
  reply = {status: 409, json: {message: 'Request is not pending.'}};
  assert.deepEqual(await c.command('approve', {id: 42}), {ok: false, error: 'That request isn’t waiting any more.'});
  reply = {status: 403, json: {message: 'You do not have permission'}};
  await c.settle();
  assert.deepEqual(await c.command('decline', {id: 42}), {ok: false, error: 'Jellyseerr refused the API key (HTTP 403).'});
});

test('a list read while an answer lands doesn’t bring the answered card back', async () => {
  let release, held = null;
  let list = pending;
  const c = start({respond: seerr({pending: async () => { if (held) await held; return {json: list}; }})});
  await c.settle();
  // The minute's read goes out and waits, still listing 41 as pending.
  held = new Promise(r => { release = r; });
  await c.advance(60 * 1000);
  assert.deepEqual(await c.command('approve', {id: 41}), {ok: true});
  release();
  held = null;
  await c.settle();
  const shown = c.emitted.filter(e => e.requests.at === START + 60 * 1000);
  assert.ok(shown.length, 'the held read landed');
  for (const e of shown.concat(c.last())) {
    assert.ok(!e.requests.pending.some(i => i.id === 41), 'the answered card stays off');
  }
  assert.equal(c.last().requests.pendingTotal, 2);
  assert.equal(c.last().requests.counts.pending, 2);
  // A read that started after the answer is the server’s word: if it still lists 41, it shows.
  await c.advance(60 * 1000);
  assert.ok(c.last().requests.pending.some(i => i.id === 41), 'a later read is trusted');
  list = {...pending, results: pending.results.filter(r => r.id !== 41)};
  await c.advance(60 * 1000);
  assert.deepEqual(c.last().requests.pending.map(i => i.id), [43, 42]);
});

test('Overseerr: the request is read before the change, and one answered elsewhere is left alone', async () => {
  let current = {id: 41, status: 1};
  const c = loadConnector('jellyseerr', {connections: [{address: ADDRESS, name: '', type: 'overseerr'}], start: START,
    respond: seerr({one: () => ({json: current})})});
  await c.settle();
  // Someone approved it a moment ago; this list is older than that.
  current = {id: 41, status: 2};
  assert.deepEqual(await c.command('decline', {id: 41}), {ok: false, error: 'That request isn’t waiting any more.'});
  assert.deepEqual(gets(c).filter(u => u === ADDRESS + 'api/v1/request/41'), [ADDRESS + 'api/v1/request/41']);
  assert.equal(posts(c).length, 0, 'no change sent');
  assert.deepEqual(c.last().acting, {});

  // Still pending: the change goes out after the check.
  current = {id: 43, status: 1};
  assert.deepEqual(await c.command('approve', {id: 43}), {ok: true});
  assert.deepEqual(posts(c).map(p => p.url), [ADDRESS + 'api/v1/request/43/approve']);
  const order = c.requests.map(r => r.url);
  assert.ok(order.lastIndexOf(ADDRESS + 'api/v1/request/43') < order.indexOf(ADDRESS + 'api/v1/request/43/approve'), 'read before the POST');

  // The check itself fails: nothing is sent, and the reason is the key's.
  const refusedOne = loadConnector('jellyseerr', {connections: [{address: ADDRESS, name: '', type: 'overseerr'}], start: START,
    respond: seerr({one: {status: 403, json: {message: 'Forbidden'}}})});
  await refusedOne.settle();
  assert.deepEqual(await refusedOne.command('approve', {id: 42}), {ok: false, error: 'Overseerr refused the API key (HTTP 403).'});
  assert.equal(posts(refusedOne).length, 0);
});

test('Jellyseerr sends the change without reading the request first', async () => {
  const c = start({respond: seerr()});
  await c.settle();
  assert.deepEqual(await c.command('approve', {id: 41}), {ok: true});
  assert.ok(!gets(c).includes(ADDRESS + 'api/v1/request/41'));
});

test('two taps on Approve send one change', async () => {
  let release;
  const held = new Promise(r => { release = r; });
  const c = start({respond: seerr({answer: async () => { await held; return {json: {id: 41, status: 2}}; }})});
  await c.settle();
  const first = c.command('approve', {id: 41});
  await c.settle();
  assert.deepEqual(c.last().acting, {41: 'approve'}, 'the view hears it’s in flight');
  assert.deepEqual(await c.command('decline', {id: 41}), {ok: false, error: 'That request is already being answered.'});
  release();
  assert.deepEqual(await first, {ok: true});
  assert.equal(posts(c).length, 1);
  assert.deepEqual(c.last().acting, {});
});

test('Overseerr numbers DELETED as 6; Seerr and Jellyseerr as 7, after BLOCKLISTED', async () => {
  const one = (status) => ({json: {pageInfo: {results: 1}, results: [{...recent.results[1], media: {...recent.results[1].media, status}}]}});
  const over = loadConnector('jellyseerr', {connections: [{address: ADDRESS, name: '', type: 'overseerr'}], start: START, respond: seerr({recent: one(6)})});
  await over.settle();
  assert.equal(over.last().product, 'overseerr');
  assert.equal(over.last().requests.recent[0].media, 'deleted');
  const jelly = start({respond: seerr({recent: one(6)})});
  await jelly.settle();
  assert.equal(jelly.last().requests.recent[0].media, 'blocklisted');
  const M = model();
  assert.equal(M.productName('overseerr'), 'Overseerr');
  assert.equal(M.productName(''), 'Jellyseerr');
});

test('the model: rows, statuses, seasons, 4K and posters on the declared pattern', async () => {
  const c = start({respond: seerr()});
  await c.settle();
  const M = model();
  const r = c.last().requests;
  const rows = M.pendingRows(r.pending, START, {42: 'decline'});
  assert.deepEqual(rows.map(x => [x.title, x.year, x.kind, x.is4k, x.by, x.ago, x.busy]), [
    ['Inception', '2010', 'Movie', true, 'jordan', '20 min ago', ''],
    ['Game of Thrones', '2011', 'Series · Seasons 1–3', false, 'sam', '2 h ago', 'decline'],
    ['Fight Club', '1999', 'Movie', false, 'alex', '2 days ago', ''],
  ]);
  const images = manifest('jellyseerr').images;
  for (const row of [...rows, ...M.recentRows(r.recent, START)]) {
    if (row.poster) assert.ok(images.some(p => fits(p, row.poster)), 'declared: ' + row.poster);
  }
  assert.equal(rows[0].poster, 'https://image.tmdb.org/t/p/w300/oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg');
  assert.equal(M.posterUrl('../../etc/passwd'), '');
  assert.equal(M.posterUrl('/a/b.jpg'), '');

  assert.deepEqual(M.recentRows(r.recent, START).map(x => [x.title, x.status, x.tone, x.line]), [
    ['The Matrix', 'Processing', 'processing', 'by alex · 1 h ago'],
    ['Breaking Bad', 'Available', 'available', 'by sam · 4 h ago'],
    ['Forrest Gump', 'Declined', 'declined', 'by jordan · 7 h ago'],
    ['The Dark Knight', 'Processing', 'processing', 'by alex · 23 h ago'],
    ['Pulp Fiction', 'Failed', 'failed', 'by sam · yesterday'],
    ['Stranger Things', 'Partially Available', 'available', 'by alex · 2 days ago'],
    ['Movie (TMDB 999999)', 'Deleted', 'gone', 'by sam · Oct 12'],
  ]);
  assert.equal(M.recentRows(r.recent, START)[5].kind, 'Series · Seasons 1, 2, 4');
  assert.deepEqual(M.statusOf({status: 'approved', media: 'pending'}), {label: 'Approved', tone: 'approved'});
  assert.deepEqual(M.statusOf({status: 'approved', media: 'blocklisted'}), {label: 'Blocklisted', tone: 'gone'});
  assert.deepEqual([[0], [3], [1, 2, 3, 5, 8], []].map(M.seasonsLabel), ['Specials', 'Season 3', '5 seasons', '']);
  assert.equal(M.since('2025-03-04T10:00:00Z', START), 'Mar 4, 2025');

  assert.deepEqual(M.countReadings(r.counts), [
    {id: 'pending', label: 'Pending', value: '3'}, {id: 'approved', label: 'Approved', value: '38'},
    {id: 'processing', label: 'Processing', value: '9'}, {id: 'available', label: 'Available', value: '29'},
  ]);
  assert.deepEqual(M.countReadings(null).map(x => x.value), ['', '', '', '']);
  assert.deepEqual(M.freshness(c.last(), START), {kind: 'waiting', label: '3 waiting', short: '', note: ''});
  assert.equal(M.freshness(null, START).kind, 'loading');
  assert.equal(M.firstPane('auto', r.pending), 'pending');
  assert.equal(M.firstPane('recent', r.pending), 'recent');
  assert.deepEqual(M.settings({}), {first: 'auto', actions: true});
  assert.deepEqual(M.settings({first: 'recent', actions: false}), {first: 'recent', actions: false});
});

// Replies recorded from a real server with scripts/record-jellyseerr.sh, when present.
const recorded = join(root, 'tests', 'jellyseerr', 'recorded');
test('recorded replies from a real server parse into rows', {skip: !existsSync(join(recorded, 'requests-pending.json')) && 'no recorded request lists yet'}, async () => {
  const read = file => sample('jellyseerr', 'recorded/' + file);
  const c = start({respond: seerr({
    count: {json: read('request-count.json')}, pending: {json: read('requests-pending.json')}, recent: {json: read('requests-recent.json')},
    detail: url => { const [, type, id] = url.match(/(movie|tv)\/(\d+)$/); const f = join(recorded, 'details', type + '-' + id + '.json'); return existsSync(f) ? {json: read('details/' + type + '-' + id + '.json')} : {status: 404}; },
  }), start: Date.now()});
  await c.settle();
  const data = c.last();
  assert.equal(data.requests.error, null);
  const M = model();
  for (const row of M.pendingRows(data.requests.pending, Date.now())) assert.ok(row.title && row.by, JSON.stringify(row));
  for (const row of M.recentRows(data.requests.recent, Date.now())) assert.ok(row.title && row.status, JSON.stringify(row));
});
