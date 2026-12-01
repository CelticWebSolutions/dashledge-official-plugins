import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

// tests/github/SOURCES.md says which replies were recorded from github.com (scrubbed) and
// which were written from GitHub's docs.
const S = name => sample('github', name + '.json');
const START = Date.UTC(2026, 10, 30, 4, 47);   // a minute after the replies were recorded
const API = 'https://api.github.com/';
const GHES = 'https://github.example.com/';
const one = [{address: API, name: '', type: 'github'}];
const EMPTY_RUNS = {status: 200, headers: {etag: 'W/"empty"'}, json: {total_count: 0, workflow_runs: []}};

// Recorded replies by route. `o` overrides a route: a reply, or a function of (url, init).
function github(o = {}, base = API, rest = base) {
  return (url, init = {}) => {
    const path = url.slice(rest.length);
    const pick = (name, reply) => {
      const v = o[name];
      return v === undefined ? reply : typeof v === 'function' ? v(url, init) : v;
    };
    if (url === (base === API ? API + 'graphql' : base + 'api/graphql')) return pick('graphql', S('graphql-review'));
    if (path === 'user') return pick('user', S('user'));
    if (path.startsWith('user/orgs')) return pick('orgs', S('orgs'));
    if (path.startsWith('user/repos')) return pick('repos', path.includes('collaborator') ? {json: [...S('repos').json, ...S('repos-collaborator').json]} : S('repos'));
    const org = path.match(/^orgs\/([^/]+)\/repos\?/);
    if (org) return pick('orgRepos', {json: S('repos').json.filter(r => r.owner.login === org[1])});
    if (path.startsWith('notifications')) return pick('notifications', S('notifications'));
    const m = path.match(/^repos\/([^/]+\/[^/]+)\/actions\/runs\?(.*)$/);
    if (m) {
      const name = m[1].split('/')[1];
      const failures = m[2].includes('status=failure');
      const file = (failures ? 'failures-' : 'runs-') + name;
      const known = ['gadgets', 'widgets', 'gizmos'].includes(name);
      return pick(failures ? 'failures' : 'runs', known ? S(file) : EMPTY_RUNS);
    }
    return {status: 404, json: {message: 'Not Found'}};
  };
}

function start(options = {}) {
  // The harness records url, method and body; this also keeps which connection each named.
  const seen = [];
  const respond = options.respond || github();
  const c = loadConnector('github', {connections: one, start: START, ...options, respond: (url, init = {}) => { seen.push({url, connection: init.connection}); return respond(url, init); }});
  c.seen = seen;
  c.drain = async () => { for (let i = 0; i < 40; i++) await c.settle(); };
  c.watch = async (args = {}) => { const answer = await c.command('watch', {id: 'p1', owners: ['*'], hours: 24, ...args}); await c.drain(); return answer; };
  return c;
}
const reads = (c, part) => c.requests.filter(r => r.url.includes(part));

function model() {
  const {GitHubModel: m} = loadViewScript('github', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));
}
const all = {owners: ['*'], contributed: false, hours: 24, counts: true, first: 'auto', appearance: 'auto'};

test('the manifest: a bearer token at the API origin, GitHub pages to open, and nothing else', () => {
  const m = manifest('github');
  assert.equal(m.sources.auth, 'bearer');
  assert.equal(m.sources.address, 'origin');
  assert.equal(m.sources.max, 4, 'one connection per fine-grained token owner');
  assert.deepEqual(m.sources.types.map(t => [t.id, t.test]), [['github', ['user']], ['enterprise', ['api/v3/user']]]);
  assert.deepEqual(m.links, ['https://github.com', 'connection']);
  assert.deepEqual(m.permissions, ['links', 'settings', 'settings.choices', 'ui']);
  assert.equal(m.connector.hosts, undefined, 'no host besides the connections');
  assert.deepEqual(m.connector.commands, ['refresh', 'watch']);
  assert.equal(m.minAppVersion, '0.20.1', 'the first Dashledge with links');
});

test('nothing is read until a view watches', async () => {
  const c = start();
  await c.advance(60 * 1000);
  assert.equal(c.requests.length, 0);
  assert.equal(c.last().watching, false);
  const M = model();
  assert.deepEqual(M.freshness(c.last(), START), {kind: 'loading', label: 'Connecting'}, 'loading before the first reply');
});

test('pull requests, runs and counts arrive in one object, from read-only requests', async () => {
  const c = start();
  await c.watch();
  for (const r of c.requests) {
    assert.ok(r.method === 'GET' || r.url === API + 'graphql', 'only GETs and the GraphQL query: ' + r.method + ' ' + r.url);
  }
  const q = JSON.parse(reads(c, 'graphql')[0].body);
  assert.ok(/^query /.test(q.query) && !/mutation/i.test(q.query), 'a query, never a mutation');
  assert.equal(q.variables.review, 'is:open is:pr review-requested:@me archived:false sort:updated-desc');

  const data = c.last();
  assert.equal(data.connected, true);
  assert.equal(data.account.login, 'octo-dev', 'displayName.serverField reads account.login');
  assert.equal(data.prs.review.length, 4);
  assert.equal(data.prs.mine.length, 15);
  assert.equal(data.prs.error, null);
  const conflict = data.prs.mine.find(p => p.number === 3027);
  assert.deepEqual([conflict.repo, conflict.mergeable, conflict.checks, conflict.ownerKey, conflict.url],
    ['octo-org/gizmos', 'CONFLICTING', 'SUCCESS', 'github.com/octo-org', 'https://github.com/octo-org/gizmos/pull/3027']);

  // Runs: the 8 most recently pushed repositories, one at a time.
  assert.equal(data.runs.repos, 8);
  assert.deepEqual(data.runs.active.map(r => [r.repo, r.workflow, r.status]).sort(), [
    ['octo-dev/gadgets', 'Tests', 'in_progress'], ['octo-dev/gadgets', 'Tests', 'in_progress'], ['octo-dev/widgets', 'Deploy preview', 'in_progress'],
  ].sort());
  assert.ok(data.runs.failed.length > 10);
  assert.ok(data.runs.failed.every(r => r.conclusion === 'failure'));
  const failure = reads(c, 'status=failure')[0].url;
  assert.match(failure, /created=%3E%3D2026-11-29&per_page=20$/, 'the window starts on a whole day, so the URL keeps its ETag');
  assert.deepEqual([data.counts.assigned, data.counts.notifications, data.counts.more], [3, 12, false]);
  assert.deepEqual(data.owners.map(o => o.value), ['github.com/octo-dev', 'github.com/octo-org', 'github.com/acme-shop']);
  assert.ok(c.seen.every(r => r.connection === 0), 'every request names its connection');
});

test('an unchanged reply comes back as a free 304 and reuses the last one', async () => {
  const seen = [];
  let calls = 0;
  const c = start({respond: github({runs: (url, init) => {
    if (!url.includes('/widgets/')) return EMPTY_RUNS;
    seen.push(init.headers?.['if-none-match'] || '');
    return calls++ === 0 ? S('runs-widgets') : S('runs-not-modified');
  }})});
  await c.watch();
  const before = c.last().runs.active.filter(r => r.repo === 'octo-dev/widgets').length;
  await c.advance(31 * 1000);
  await c.drain();
  assert.deepEqual(seen, ['', 'W/"etag-2"'], 'the second read sends the first one’s ETag');
  assert.equal(c.last().runs.active.filter(r => r.repo === 'octo-dev/widgets').length, before, 'the 304 keeps the runs');
});

test('runs are read every 30 seconds while one is going, else every 3 minutes', async () => {
  const c = start();
  await c.watch();
  const gadgets = () => reads(c, 'repos/octo-dev/gadgets/actions/runs?per_page').length;
  const docs = () => reads(c, 'repos/octo-dev/docs-site/actions/runs?per_page').length;
  assert.deepEqual([gadgets(), docs()], [1, 1]);
  await c.advance(31 * 1000); await c.drain();
  assert.deepEqual([gadgets(), docs()], [2, 1], 'a repository with a run going is read again; an idle one waits');
  await c.advance(150 * 1000); await c.drain();
  assert.equal(docs(), 2);
});

test('a placement chooses owners: the view filters, the connector reads only those repositories', async () => {
  const c = start();
  await c.watch({owners: ['github.com/octo-org']});
  const runRepos = new Set(reads(c, '/actions/runs').map(r => r.url.split('/repos/')[1].split('/actions')[0]));
  assert.deepEqual([...runRepos].sort(), ['octo-org/api-server', 'octo-org/gizmos']);
  const M = model();
  const prefs = M.settings({owners: ['github.com/octo-org'], hours: '24'});
  assert.ok(M.mineRows(c.last().prs.mine, prefs, START).every(r => r.repo.startsWith('octo-org/')));
  assert.deepEqual(M.settings({owners: ['*']}).owners, ['*']);
  assert.deepEqual(M.byOwner(c.last().prs.mine, ['github.com/gone-org']), [], 'a saved owner no longer offered matches nothing');
});

test('repositories you only contribute to are read when a placement asks', async () => {
  const c = start();
  await c.watch();
  assert.ok(!reads(c, 'user/repos')[0].url.includes('collaborator'));
  await c.command('watch', {id: 'p2', owners: ['*'], contributed: true, hours: 24});
  await c.drain();
  assert.ok(reads(c, 'user/repos').at(-1).url.endsWith('affiliation=owner,organization_member,collaborator'));
});

test('a failure fixed by a later successful run of the same workflow and branch is left out', async () => {
  const fixedRuns = JSON.parse(JSON.stringify(S('runs-gadgets')));
  const failure = S('failures-gadgets').json.workflow_runs[0];
  fixedRuns.json.workflow_runs.unshift(Object.assign({}, failure, {id: 1, conclusion: 'success', created_at: '2026-11-30T04:40:00Z', html_url: 'https://github.com/octo-dev/gadgets/actions/runs/1'}));
  const c = start({respond: github({runs: url => (url.includes('/gadgets/') ? fixedRuns : EMPTY_RUNS)})});
  await c.watch();
  const row = c.last().runs.failed.find(r => r.id === failure.id);
  assert.equal(row.fixed, true);
  const M = model();
  assert.ok(!M.failedRows(c.last().runs.failed, all, START).some(r => r.key === row.key));
});

test('a refused token is a failure with Check connection, not loading', async () => {
  const c = start({respond: github({graphql: S('bad-credentials'), user: S('bad-credentials')})});
  await c.watch();
  const data = c.last();
  assert.equal(data.prs.error.kind, 'auth');
  const M = model();
  assert.deepEqual(M.paneState(data.prs, START, M.MAX_AGE.prs),
    {kind: 'failed', error: 'GitHub refused the token (HTTP 401). It may have expired or been revoked.', auth: true, fix: 'connection'});
  assert.equal(reads(c, '/actions/runs').length, 0, 'no further reads with a refused token');
});

test('the rate limit holds the connection until GitHub’s reset, and Retry doesn’t break it', async () => {
  const c = start({respond: github({graphql: S('rate-limited')})});
  await c.watch();
  const data = c.last();
  assert.equal(data.prs.error.kind, 'rate');
  const reset = 1796015891 * 1000;
  assert.equal(data.accounts[0].hold, reset);
  const count = c.requests.length;
  await c.advance(10 * 60 * 1000); await c.drain();
  assert.equal(c.requests.length, count, 'nothing while held');
  await c.command('refresh', {}); await c.drain();
  assert.equal(c.requests.length, count, 'Retry waits for the reset too');
  const M = model();
  assert.equal(M.freshness(c.last(), START + 10 * 60 * 1000).label, 'Rate limited');
});

test('a secondary limit waits for Retry-After', async () => {
  let n = 0;
  const c = start({respond: github({graphql: () => (n++ === 0 ? S('secondary-limit') : S('graphql-review'))})});
  await c.watch();
  assert.equal(c.last().accounts[0].hold, START + 60 * 1000);
  await c.advance(61 * 1000); await c.drain();
  assert.equal(c.last().prs.error, null);
  assert.equal(c.last().prs.review.length, 4);
});

test('an organization behind SSO drops out with a note; the rest still shows', async () => {
  const c = start({respond: github({graphql: S('graphql-sso')})});
  await c.watch();
  const data = c.last();
  assert.equal(data.prs.sso, true);
  assert.equal(data.prs.error, null);
  assert.equal(data.prs.mine.length, 14, 'the protected one is null in the reply and left out');
});

test('a fine-grained token can’t read notifications: the count says why and isn’t asked for every minute', async () => {
  const c = start({respond: github({notifications: S('notifications-forbidden')})});
  await c.watch();
  assert.deepEqual([c.last().counts.notifications, c.last().counts.unavailable], [null, 'Notifications need a classic token.']);
  const n = reads(c, 'notifications').length;
  await c.advance(10 * 60 * 1000); await c.drain();
  assert.equal(reads(c, 'notifications').length, n);
  const M = model();
  assert.deepEqual(M.counts(c.last().counts, c.last().counts.web).map(t => [t.label, t.value, t.url]), [
    ['Assigned issues', '3', 'https://github.com/issues/assigned'], ['Notifications', '–', 'https://github.com/notifications']]);
});

test('a failed refresh keeps the last data as stale, and Retry reads at once', async () => {
  let failing = false;
  const c = start({respond: github({graphql: () => (failing ? {status: 502, text: 'Bad gateway'} : S('graphql-review'))})});
  await c.watch();
  failing = true;
  await c.advance(61 * 1000); await c.drain();
  let data = c.last();
  assert.deepEqual(data.prs.error, {kind: 'unreachable', message: 'GitHub answered HTTP 502.'});
  assert.equal(data.prs.review.length, 4, 'the last good pull requests stay');
  const M = model();
  const pane = M.paneState(data.prs, START + 61 * 1000, M.MAX_AGE.prs);
  assert.deepEqual([pane.kind, pane.stale, pane.note], ['ready', true, 'GitHub answered HTTP 502.']);
  assert.equal(M.freshness(data, START + 61 * 1000).kind, 'stale');
  failing = false;
  assert.deepEqual(await c.command('refresh', {}), {ok: true});
  await c.drain();
  data = c.last();
  assert.equal(data.prs.error, null);
  assert.equal(data.prs.at, START + 61 * 1000);
});

test('the last good data survives a restart, marked stale until GitHub answers', async () => {
  const storage = {};
  const before = start({storage});
  await before.watch();
  // Storage is written at most once a minute: let the trailing write land.
  await before.advance(61 * 1000); await before.drain();
  const later = before.clock.now + 2 * 60 * 60 * 1000;
  const after = start({storage, start: later, respond: () => { throw new Error('offline'); }});
  const shown = after.emitted[0];
  assert.equal(shown.prs.review.length, 4, 'shown at once from storage');
  const unfixed = d => d.runs.failed.filter(r => !r.fixed).map(r => r.key).sort();
  assert.deepEqual(unfixed(shown), unfixed(before.last()), 'the failures the view shows');
  assert.equal(shown.runs.active.length, before.last().runs.active.length);
  assert.equal(shown.account.login, 'octo-dev');
  const M = model();
  const pane = M.paneState(shown.prs, later, M.MAX_AGE.prs);
  assert.deepEqual([pane.kind, pane.stale, pane.note], ['ready', true, 'Last updated 2 h ago']);
  await after.watch();
  assert.equal(after.last().prs.review.length, 4, 'a failed read after the restart keeps them');
  assert.equal(after.last().prs.error.kind, 'unreachable');
});

test('a placement that names an owner reads that owner’s repositories, however many newer ones others have', async () => {
  // 30 newer octo-dev repositories fill user/repos, so octo-org's never appear in it.
  const crowd = Array.from({length: 30}, (_, i) => Object.assign({}, S('repos').json[0], {
    id: 9000 + i, name: 'busy-' + i, full_name: 'octo-dev/busy-' + i, pushed_at: new Date(START - i * 60e3).toISOString()}));
  const c = start({respond: github({repos: {json: crowd}})});
  await c.watch({owners: ['github.com/octo-org']});
  assert.ok(reads(c, 'orgs/octo-org/repos?sort=pushed&per_page=30').length === 1, 'the organization’s own list');
  assert.equal(reads(c, 'affiliation=owner&').length + reads(c, 'affiliation=owner,').length, 1, 'only the general list: octo-dev wasn’t named');
  const runRepos = new Set(reads(c, '/actions/runs').map(r => r.url.split('/repos/')[1].split('/actions')[0]));
  assert.deepEqual([...runRepos].sort(), ['octo-org/api-server', 'octo-org/gizmos']);
  assert.equal(c.last().runs.repos, 2);
  assert.ok(c.last().owners.some(o => o.value === 'github.com/octo-org'), 'the owner stays on offer');

  // Naming yourself reads your own repositories; changing the choice re-reads at once.
  await c.command('watch', {id: 'p1', owners: ['github.com/octo-org', 'github.com/octo-dev'], hours: 24});
  await c.drain();
  assert.equal(reads(c, 'user/repos?sort=pushed&per_page=30&affiliation=owner').filter(r => !r.url.includes(',')).length, 1);
  // An organization the token can’t read is a note, not a failed pane.
  const d = start({respond: github({orgRepos: {status: 403, headers: {'x-github-sso': 'required; url=https://github.com/orgs/octo-org/sso'}, json: {message: 'Resource protected by organization SAML enforcement.'}}})});
  await d.watch({owners: ['github.com/octo-org', 'github.com/octo-dev']});
  assert.equal(d.last().runs.error, null);
  assert.deepEqual(d.last().runs.problems.map(p => [p.repo, p.kind]), [['octo-org', 'sso']]);
  assert.match(model().runsNote(d.last().runs), /^octo-org: needs the token authorized for single sign-on$/);
});

test('one repository failing is a note; the pane fails only when every one does', async () => {
  const M = model();
  const c = start({respond: github({runs: url => (url.includes('/gizmos/') ? {status: 500, json: {}} : github()(url))})});
  await c.watch();
  const runs = c.last().runs;
  assert.equal(runs.error, null, 'the others were read');
  assert.equal(runs.at, START, 'when the readable ones were read');
  assert.deepEqual(runs.problems.map(p => [p.repo, p.kind]), [['octo-org/gizmos', 'unreachable']]);
  assert.equal(M.runsNote(runs), 'octo-org/gizmos: GitHub answered HTTP 500.');
  assert.equal(M.paneState(runs, START, M.MAX_AGE.runs).stale, false);
  assert.equal(M.freshness(c.last(), START).kind, 'live', 'the header isn’t stale for one repository');

  const d = start({respond: github({runs: {status: 500, json: {}}, failures: {status: 500, json: {}}})});
  await d.watch();
  assert.equal(d.last().runs.error.kind, 'unreachable');
  assert.equal(M.paneState(d.last().runs, START, M.MAX_AGE.runs).kind, 'failed');

  // A successful failures read doesn’t hide a failing latest read.
  const e = start({respond: github({runs: url => (url.includes('/gadgets/') ? {status: 502, json: {}} : github()(url))})});
  await e.watch();
  assert.ok(e.last().runs.problems.some(p => p.repo === 'octo-dev/gadgets'));
});

test('an SSO-protected or forbidden repository is asked again in an hour, not a minute', async () => {
  const sso = {status: 403, headers: {'x-github-sso': 'required; url=https://github.com/orgs/octo-org/sso'}, json: {message: 'Resource protected by organization SAML enforcement.'}};
  const c = start({respond: github({runs: url => (url.includes('/gizmos/') ? sso : github()(url)), failures: url => (url.includes('/gizmos/') ? sso : github()(url))})});
  await c.watch();
  assert.deepEqual(c.last().runs.problems.map(p => p.kind), ['sso']);
  const gizmos = () => reads(c, 'repos/octo-org/gizmos/actions/runs').length;
  const n = gizmos();
  // The placement stays on screen, renewing its watch every two minutes.
  const wait = async minutes => { for (let i = 0; i < minutes; i += 2) { await c.advance(2 * 60 * 1000); await c.watch(); } };
  await wait(30);
  assert.equal(gizmos(), n, 'nothing for half an hour');
  await wait(32);
  assert.ok(gizmos() > n, 'asked again after an hour');
});

test('stored data stays small with four accounts, and is written only when it changes', async () => {
  const storage = {};
  const four = Array.from({length: 4}, () => ({address: API, name: '', type: 'github'}));
  const c = start({connections: four, storage, respond: github({runs: () => S('runs-widgets'), failures: () => S('failures-gizmos')})});
  await c.command('watch', {id: 'p', owners: ['*'], hours: 168});
  await c.drain();
  await c.advance(61 * 1000); await c.drain();
  // Every repository full of failures and runs going: the most it can store.
  const bytes = Buffer.byteLength(storage.last);
  assert.ok(bytes < 512 * 1024 / 2, 'four busy accounts in under half the 512 KiB: ' + bytes);
  const saved = JSON.parse(storage.last);
  for (const a of Object.values(saved)) assert.ok(a.runs.length <= 10, 'only the chosen repositories');

  // Unchanged replies write nothing; the times alone don’t count as a change.
  let writes = 0;
  const counting = {};
  Object.defineProperty(counting, 'last', {get: () => storage.last, set: v => { writes++; storage.last = v; }, enumerable: true});
  const d = start({storage: counting, respond: github()});
  await d.watch();
  await d.advance(61 * 1000); await d.drain();
  const settled = writes;
  await d.advance(5 * 60 * 1000); await d.drain();
  const requests = d.requests.length;
  for (let i = 0; i < 5; i++) { await d.advance(60 * 1000); await d.watch(); }
  assert.ok(d.requests.length > requests + 10, 'it kept reading');
  assert.equal(writes, settled, 'nothing changed, so nothing was written');
});

test('runs of a repository nobody asks about any more are dropped from memory and storage', async () => {
  const storage = {};
  const c = start({storage});
  await c.watch();
  await c.advance(61 * 1000); await c.drain();
  const repos = () => JSON.parse(storage.last)[Object.keys(JSON.parse(storage.last))[0]].runs.map(([r]) => r);
  assert.ok(repos().includes('octo-dev/gadgets'));
  await c.command('watch', {id: 'p1', owners: ['github.com/octo-org'], hours: 24});
  await c.drain();
  for (let i = 0; i < 4; i++) { await c.advance(2 * 60 * 1000); await c.command('watch', {id: 'p1', owners: ['github.com/octo-org'], hours: 24}); }
  await c.advance(61 * 1000); await c.drain();
  assert.deepEqual(repos().sort(), ['octo-org/api-server', 'octo-org/gizmos'], 'storage keeps the chosen repositories');
  for (let i = 0; i < 16; i++) { await c.advance(2 * 60 * 1000); await c.command('watch', {id: 'p1', owners: ['github.com/octo-org'], hours: 24}); }
  await c.drain();
  // Snapshot still has only the chosen; the connector forgot the rest (restored state is gone too).
  const restart = start({storage, respond: () => new Promise(() => {})});
  assert.ok(restart.last().runs.failed.length > 0, 'the chosen repositories’ runs survive');
  assert.ok([...restart.last().runs.active, ...restart.last().runs.failed].every(r => r.repo.startsWith('octo-org/')));
});

test('a long rate-limit hold doesn’t drop the runs a placement still shows', async () => {
  let held = false;
  const reset = Math.floor((START + 45 * 60 * 1000) / 1000);
  const limit = {status: 403, headers: {'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset)}, json: {message: 'API rate limit exceeded'}};
  const c = start({respond: github({graphql: () => (held ? limit : S('graphql-review'))})});
  await c.watch();
  assert.ok(c.last().runs.active.length > 0 && c.last().runs.failed.length > 0);
  held = true;
  for (let i = 0; i < 20; i++) { await c.advance(2 * 60 * 1000); await c.watch(); }
  assert.ok(c.last().accounts[0].hold > 0, 'still held');
  assert.ok(c.last().runs.active.length > 0, 'runs going stay');
  assert.ok(c.last().runs.failed.length > 0, 'failures stay');
});

test('lists GitHub cut at 25 count with a +', async () => {
  const big = JSON.parse(JSON.stringify(S('graphql-review')));
  big.json.data.review.issueCount = 40;
  const c = start({respond: github({graphql: big})});
  await c.watch();
  const M = model();
  assert.equal(c.last().prs.reviewMore, true);
  assert.equal(c.last().prs.mineMore, false);
  const review = M.reviewRows(c.last().prs.review, all, START);
  assert.equal(M.countLabel(review.length, c.last().prs.reviewMore), '4+');
  assert.equal(M.stats({review, mine: [], active: [], failed: []}, {review: true})[0].text, '4+ to review');
  assert.equal(M.countLabel(25, false), '25');
  assert.equal(M.countLabel(0, true), '0');
});

test('counts link each site’s own pages when connections span GitHub.com and a server', async () => {
  const conn = [{address: API, name: '', type: 'github'}, {address: GHES, name: '', type: 'enterprise'}];
  const rewrite = reply => JSON.parse(JSON.stringify(reply).replaceAll('https://github.com/', GHES));
  const cloud = github(), server = github({}, GHES, GHES + 'api/v3/');
  const c = start({connections: conn, respond: (url, init) => (url.startsWith(GHES) ? rewrite(server(url, init)) : cloud(url, init))});
  await c.watch();
  const M = model();
  const tiles = M.counts(c.last().counts, c.last().counts.web);
  assert.deepEqual(tiles.map(t => [t.label, t.value, t.url]), [
    ['Assigned issues · github.com', '3', 'https://github.com/issues/assigned'], ['Notifications · github.com', '12', 'https://github.com/notifications'],
    ['Assigned issues · github.example.com', '3', GHES + 'issues/assigned'], ['Notifications · github.example.com', '12', GHES + 'notifications']]);
  // Two GitHub.com tokens share github.com’s pages: one unlabelled pair.
  const two = start({connections: [one[0], {address: API, name: 'Org', type: 'github'}]});
  await two.watch();
  assert.deepEqual(M.counts(two.last().counts, two.last().counts.web).map(t => t.label), ['Assigned issues', 'Notifications']);
});

test('no connection: nothing read, and the view offers to choose one', async () => {
  const c = loadConnector('github', {connections: [], start: START, respond: github()});
  await c.command('watch', {id: 'p', owners: ['*']});
  await c.advance(5000);
  assert.equal(c.requests.length, 0);
  assert.equal(c.last().connected, false);
});

test('several fine-grained tokens: each request names its connection, and results merge', async () => {
  const two = [{address: API, name: 'Me', type: 'github'}, {address: API, name: 'Org', type: 'github'}];
  const c = start({connections: two, respond: (url, init) => {
    if (init.connection === 1 && url.endsWith('graphql')) return S('graphql-review');
    if (init.connection === 1 && url.endsWith('/user/orgs?per_page=100')) return {status: 403, json: {message: 'Resource not accessible by personal access token'}};
    return github()(url, init);
  }});
  await c.watch();
  assert.ok(c.seen.every(r => r.connection === 0 || r.connection === 1));
  assert.ok(c.seen.some(r => r.connection === 1) && c.seen.some(r => r.connection === 0));
  const data = c.last();
  assert.equal(data.prs.review.length, 4, 'the same pull requests from two tokens are listed once');
  assert.equal(data.accounts.length, 2);
  assert.deepEqual(data.accounts[1].orgs, [], 'a token that can’t list organizations isn’t a failure');
});

test('GitHub Enterprise Server: the REST and GraphQL routes under the server, links on it', async () => {
  const conn = [{address: GHES, name: '', type: 'enterprise'}];
  const rewrite = reply => JSON.parse(JSON.stringify(reply).replaceAll('https://github.com/', GHES));
  const base = github({}, GHES, GHES + 'api/v3/');
  const c = start({connections: conn, respond: (url, init) => rewrite(base(url, init))});
  await c.watch();
  assert.ok(c.requests.some(r => r.url === GHES + 'api/graphql'));
  assert.ok(c.requests.some(r => r.url === GHES + 'api/v3/user'));
  const data = c.last();
  assert.equal(data.prs.mine[0].url.startsWith(GHES), true);
  assert.equal(data.owners[0].value, 'github.example.com/octo-dev');
  assert.equal(data.owners[0].detail, 'You on github.example.com');
  const M = model();
  assert.equal(M.linkable(data.prs.mine[0].url, data.accounts), true);
  assert.equal(M.linkable('https://evil.example.com/x', data.accounts), false);
  assert.equal(M.linkable('https://github.com/octo-org/gizmos/pull/1', []), true);
  assert.equal(M.linkable('javascript:alert(1)', []), false);
  assert.deepEqual(M.counts(data.counts, data.counts.web).map(t => t.url), [GHES + 'issues/assigned', GHES + 'notifications']);
});

test('watches expire: with no view left, reading stops', async () => {
  const c = start();
  await c.watch();
  const n = c.requests.length;
  await c.advance(6 * 60 * 1000); await c.drain();
  const during = c.requests.length;
  assert.ok(during > n, 'still read while the watch is live');
  await c.advance(10 * 60 * 1000); await c.drain();
  assert.equal(c.requests.length, during, 'nothing after the watch lapsed');
});

test('rows: your failing and conflicting pull requests first, badges and checks as GitHub says', async () => {
  const c = start();
  await c.watch();
  const M = model();
  const mine = M.mineRows(c.last().prs.mine, all, START);
  assert.deepEqual(mine.slice(0, 2).map(r => [r.number, r.checks, r.badges.map(b => b.label)]), [['#3193', 'fail', []], ['#3027', 'pass', ['Conflicts']]]);
  assert.ok(mine.slice(-4).every(r => r.draft), 'drafts last');
  assert.ok(!mine.some(r => r.badges.some(b => b.label === 'Conflicts') && r.number === '#168'), 'UNKNOWN isn’t a conflict');
  const review = M.reviewRows(c.last().prs.review, all, START);
  assert.equal(review.length, 4);
  assert.deepEqual(review.map(r => r.badges.map(b => b.label).join()).sort(), ['', 'Changes requested', 'Review required', 'Review required']);
  assert.match(review[0].meta, / · (mona|hubot|teammate-1)$/, 'a review request names its author');
  assert.deepEqual(M.checks('PENDING'), {tone: 'pending', label: 'Checks running'});
  assert.deepEqual(M.checks(''), {tone: 'none', label: 'No checks'});
  assert.equal(M.firstPane('auto', {review, mine, active: [], failed: []}), 'review');
  assert.equal(M.firstPane('auto', {review: [], mine, active: [], failed: []}), 'mine');
  assert.equal(M.firstPane('actions', {review, mine, active: [], failed: []}), 'actions');
  const stats = M.stats({review, mine, active: [1, 2, 3], failed: [1]});
  assert.deepEqual(stats.map(s => s.text), ['4 to review', '1 failing', '3 running', '1 failed run']);
});

test('run rows: running time in whole minutes, failures with when and how long', async () => {
  const c = start();
  await c.watch();
  const M = model();
  const active = M.activeRows(c.last().runs.active, all, START);
  assert.deepEqual(active.map(r => [r.workflow, r.state, r.when]),
    [['Deploy preview', 'running', '<1 min'], ['Tests', 'running', '1 min'], ['Tests', 'running', '2 min']]);
  assert.match(active[0].meta, /^octo-dev\/widgets · feature\/branch-\d+ · \S+$/);
  const failed = M.failedRows(c.last().runs.failed, all, START);
  assert.ok(failed.length > 5);
  assert.deepEqual([failed[0].state, failed[0].phase], ['failed', 'Failed']);
  assert.ok(failed.every(r => r.when && r.detail !== undefined));
  const day = M.failedRows(c.last().runs.failed, Object.assign({}, all, {hours: 6}), START);
  assert.ok(day.length < failed.length, 'a shorter window shows fewer');
  assert.deepEqual([45e3, 12 * 60e3, 7500e3, 93784e3, -1].map(M.duration), ['45 s', '12 min', '2 h 05 min', '1 d 2 h', '']);
  assert.deepEqual([30e3, 59e3, 61e3, 3 * 3600e3].map(M.elapsed), ['<1 min', '<1 min', '1 min', '3 h 00 min']);
  assert.deepEqual([10e3, 5 * 60e3, 3 * 3600e3, 2 * 86400e3].map(M.ago), ['just now', '5 min ago', '3 h ago', '2 d ago']);
});

test('the empty state: nobody waiting, nothing open, nothing running', async () => {
  const c = start({respond: github({graphql: S('graphql-empty'), runs: EMPTY_RUNS, failures: EMPTY_RUNS})});
  await c.watch();
  const data = c.last();
  const M = model();
  assert.deepEqual([data.prs.review, data.prs.mine, data.runs.active, data.runs.failed], [[], [], [], []]);
  assert.deepEqual(M.paneState(data.prs, START, M.MAX_AGE.prs), {kind: 'ready', stale: false, note: '', auth: false});
  assert.deepEqual(M.freshness(data, START), {kind: 'idle', label: 'Up to date'});
  assert.deepEqual(M.stats({review: [], mine: [], active: [], failed: []}).map(s => s.text), ['0 to review']);
});

test('the owners offered fit Dashledge’s rules for dynamic choices', async () => {
  const c = start();
  await c.watch();
  const M = model();
  const offered = M.offer(c.last().owners);
  assert.ok(offered.length >= 2 && offered.length <= 64);
  for (const o of offered) assert.match(o.value, /^[A-Za-z0-9.:\/@_-]{1,128}$/);
  assert.deepEqual(offered[0], {value: 'github.com/octo-dev', label: 'octo-dev', detail: 'You'});
});

test('Appearance: Automatic follows Dashledge, Light and Dark keep theirs, and only redraws', () => {
  const M = model();
  const setting = manifest('github').settings.find(s => s.id === 'appearance');
  assert.deepEqual([setting.type, setting.default, setting.options.map(o => o.value)], ['choice', 'auto', ['auto', 'light', 'dark']]);
  assert.equal(M.settings({}).appearance, 'auto');
  assert.equal(M.settings({appearance: 'sepia'}).appearance, 'auto', 'an unknown choice is Automatic');
  assert.equal(M.mode(M.settings({}), {mode: 'light'}), 'light');
  assert.equal(M.mode(M.settings({}), {mode: 'dark'}), 'dark');
  assert.equal(M.mode(M.settings({}), undefined), 'dark', 'dark until Dashledge says otherwise');
  assert.equal(M.mode(M.settings({appearance: 'light'}), {mode: 'dark'}), 'light');
  assert.equal(M.mode(M.settings({appearance: 'dark'}), {mode: 'light'}), 'dark');
  // What the connector is asked for doesn't change with the appearance or the display settings.
  assert.deepEqual(M.watched(M.settings({appearance: 'light', counts: false, first: 'mine'})), M.watched(M.settings({})));
  assert.deepEqual(M.watched(M.settings({hours: '72'})), {owners: ['*'], contributed: false, hours: 72});
});
