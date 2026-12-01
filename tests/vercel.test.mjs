import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

// tests/vercel/SOURCES.md says which replies were recorded from Vercel's API (scrubbed) and
// which states are derived from them here, such as a deployment that is still building.
const user = sample('vercel', 'user.json');
const teams = sample('vercel', 'teams.json');
const deployments = sample('vercel', 'deployments.json');
const projects = sample('vercel', 'projects.json');
const domains = sample('vercel', 'domains.json');
const domainConfig = sample('vercel', 'domain-config.json');

const ADDRESS = 'https://api.vercel.com/';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 10, 27, 19);
const TEAM = 'team_test0001', OTHER = 'team_test0002';
const empty = {deployments: {json: {deployments: [], pagination: {count: 0, next: null, prev: null}}},
  projects: {json: {projects: [], pagination: {count: 0, next: null, prev: null}}}, domains: {json: {domains: [], pagination: {count: 0}}}};

const copy = v => JSON.parse(JSON.stringify(v));
// A recorded deployment turned into another state: building (no `ready` yet), queued or canceled.
function derived(state, {from = 0, project = null, created = START - 60 * 1000, target = 'production'} = {}) {
  const d = copy(deployments.deployments[from]);
  Object.assign(d, {uid: 'dpl_derived' + state + from, state, readyState: state, created, createdAt: created, target,
    buildingAt: state === 'BUILDING' ? created + 1000 : null, ready: state === 'CANCELED' ? created + 5000 : null});
  if (project) Object.assign(d, {name: project.name, projectId: project.id});
  d.inspectorUrl = 'https://vercel.com/acme/' + d.name + '/' + d.uid.slice(4);
  return d;
}

// Replies by route and team. `overrides[route]` replaces one; a function is called with the URL.
const vercel = (overrides = {}) => url => {
  const u = new URL(url);
  const route = u.pathname.slice(1);
  const team = u.searchParams.get('teamId');
  const pick = (name, reply) => {
    const o = overrides[name];
    return o === undefined ? reply : typeof o === 'function' ? o(url, team) : o;
  };
  if (route === 'v2/user') return pick('user', {json: user});
  if (route === 'v2/teams') return pick('teams', {json: teams});
  // The second team was not recorded: it answers with nothing, as an empty team does.
  if (route === 'v6/deployments') return pick('deployments', team === TEAM ? {json: deployments} : empty.deployments);
  if (route === 'v10/projects') return pick('projects', team === TEAM ? {json: projects} : empty.projects);
  if (route === 'v5/domains') return pick('domains', team === TEAM ? {json: domains} : empty.domains);
  if (/^v6\/domains\/[^/]+\/config$/.test(route)) return pick('config', {json: domainConfig});
  return {status: 404};
};

const start = (options = {}) => loadConnector('vercel', {connections, start: START, ...options});
const reads = (c, route) => c.requests.filter(r => new URL(r.url).pathname === '/' + route);

function model() {
  const {VercelModel: m} = loadViewScript('vercel', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));
}
const ALL = {teams: null, projects: null, targets: 'production'};

test('the manifest asks for a bearer connection to the API origin, two link origins and one command', () => {
  const m = manifest('vercel');
  assert.equal(m.sources.auth, 'bearer');
  assert.equal(m.sources.address, 'origin');
  assert.deepEqual(m.sources.test, ['v2/teams?limit=1']);
  assert.deepEqual(m.links, ['https://vercel.com', 'https://*.vercel.app']);
  assert.deepEqual(m.permissions, ['links', 'settings', 'settings.choices', 'ui']);
  assert.deepEqual(m.connector.commands, ['refresh'], 'no redeploy, promote or cancel');
  assert.equal(m.connector.hosts, undefined, 'nothing but the connection');
  assert.equal(m.minAppVersion, '0.20.1', 'links first shipped in Dashledge 0.20.1');
  assert.deepEqual(m.settings.filter(s => s.dynamic).map(s => s.id), ['teams', 'projects']);
});

test('deployments, projects and domains arrive for every team, in one object, with only GETs', async () => {
  const c = start({respond: vercel()});
  await c.settle();
  assert.ok(c.requests.every(r => r.method === 'GET'), 'read-only');
  assert.equal(reads(c, 'v2/user').length, 1);
  assert.equal(reads(c, 'v2/teams').length, 1);
  const teamsRead = new Set(reads(c, 'v6/deployments').map(r => new URL(r.url).searchParams.get('teamId')));
  assert.deepEqual(teamsRead, new Set([TEAM, OTHER]), 'each team, and no personal scope for an account with a default team');
  const data = c.last();
  assert.equal(data.connected, true);
  assert.equal(data.account.name, 'Sam Dev', 'displayName.serverField reads account.name');
  assert.deepEqual(data.scopes.map(s => [s.id, s.slug, s.team]), [[TEAM, 'acme', true], [OTHER, 'side-projects', true]]);
  assert.equal(data.deployments.at, START);
  assert.equal(data.deployments.items.length, 20);
  const first = data.deployments.items[0];
  assert.deepEqual([first.project, first.state, first.target, first.branch, first.message, first.creator],
    ['storefront', 'READY', 'production', 'main', 'Update dependencies', 'sam-dev']);
  assert.equal(first.url, 'storefront-9e3779b1-acme.vercel.app');
  assert.equal(first.inspector, 'https://vercel.com/acme/storefront/test0001Ab9e3779b1');
  const preview = data.deployments.items.find(d => d.branch === 'feature/search');
  assert.equal(preview.target, 'preview', 'a null target is a preview');
  assert.equal(preview.message, 'Add pricing page copy', 'the first line of the commit only');
  const failed = data.deployments.items.find(d => d.state === 'ERROR');
  assert.equal(failed.error, 'Command "npm run build" exited with 1');
  assert.ok(!JSON.stringify(data).includes('sam@example.com'), 'no email reaches the view');
  assert.equal(data.projects.items.length, 6);
  assert.equal(data.projects.items[0].production.state, 'READY');
  assert.deepEqual([data.domains.items, data.domains.checked], [[], 4], 'four domains checked, none misconfigured');
});

test('the view lists building first, then production deployments, each opening an allowed page', async () => {
  const building = derived('BUILDING', {project: {name: 'docs-site', id: 'prj_test0002'}});
  const queued = derived('QUEUED', {created: START - 10 * 1000, target: null});
  const json = copy(deployments);
  json.deployments.unshift(queued, building);
  const c = start({respond: vercel({deployments: (url, team) => (team === TEAM ? {json} : empty.deployments)})});
  await c.settle();
  const data = c.last();
  const M = model();
  const rows = M.deploymentRows(data.deployments.items, {now: START, prefs: ALL, scopes: data.scopes});
  assert.deepEqual(rows.active.map(r => [r.project, r.label, r.targetLabel]), [['docs-site', 'Building', 'Production'], ['storefront', 'Queued', 'Preview']]);
  assert.equal(rows.active[0].duration, '59s', 'time so far, from when the build started');
  assert.equal(rows.active[1].duration, '', 'a queued one has no build time yet');
  assert.ok(rows.recent.every(r => r.target === 'production'), 'production only by default');
  assert.equal(rows.recent.length, 14);
  assert.deepEqual([rows.recent[0].age, rows.recent[0].duration, rows.recent[0].creator], ['5m ago', '9s', 'sam-dev']);
  const error = rows.recent.find(r => r.failed);
  assert.deepEqual([error.tone, error.label], ['error', 'Error']);
  for (const row of [...rows.active, ...rows.recent]) {
    assert.match(row.link, /^https:\/\/(vercel\.com\/|[a-z0-9-]+\.vercel\.app)/, 'only the manifest’s link origins');
  }
  const withPreviews = M.deploymentRows(data.deployments.items, {now: START, prefs: {...ALL, targets: 'all'}, scopes: data.scopes});
  assert.equal(withPreviews.recent.length, 20);
  assert.deepEqual(M.stats(rows, M.projectRows(data.projects.items, data.deployments.items, {now: START, prefs: ALL, scopes: data.scopes})).map(s => s.text),
    ['2 building', '6 projects']);
});

test('while something builds the deployments are read every 10 seconds, else every minute', async () => {
  let active = true;
  const c = start({respond: vercel({deployments: (url, team) => {
    if (team !== TEAM) return empty.deployments;
    const json = copy(deployments);
    if (active) json.deployments.unshift(derived('BUILDING'));
    return {json};
  }})});
  await c.settle();
  const count = () => reads(c, 'v6/deployments').filter(r => r.url.includes(TEAM)).length;
  const before = count();
  await c.advance(10 * 1000);
  assert.equal(count(), before + 1, 'again after 10 seconds');
  active = false;
  await c.advance(10 * 1000);
  const idle = count();
  await c.advance(50 * 1000);
  assert.equal(count(), idle, 'nothing for 50 seconds once nothing builds');
  await c.advance(10 * 1000);
  assert.equal(count(), idle + 1, 'then once a minute');
  assert.equal(reads(c, 'v10/projects').filter(r => r.url.includes(TEAM)).length, 1, 'projects stay on their 5 minutes');
});

test('projects show their latest production state, newer deployments overlaid, failures first', async () => {
  const failed = derived('ERROR', {project: {name: 'blog', id: 'prj_test0006'}, created: START - 2 * 60 * 1000});
  failed.errorMessage = 'Build failed';
  const json = copy(deployments);
  json.deployments.unshift(failed);
  const c = start({respond: vercel({deployments: (url, team) => (team === TEAM ? {json} : empty.deployments)})});
  await c.settle();
  const data = c.last();
  const M = model();
  const rows = M.projectRows(data.projects.items, data.deployments.items, {now: START, prefs: ALL, scopes: data.scopes});
  assert.deepEqual(rows.map(r => r.name), ['blog', 'storefront', 'docs-site', 'dashboard', 'marketing', 'api-edge']);
  assert.deepEqual([rows[0].tone, rows[0].label, rows[0].age], ['error', 'Error', '2m ago'], 'the newer failed deployment wins');
  assert.ok(rows.every(r => /^https:\/\/vercel\.com\//.test(r.link)));
  assert.equal(M.stats(M.deploymentRows(data.deployments.items, {now: START, prefs: ALL, scopes: data.scopes}), rows)[0].text, '1 production failing');
});

test('a placement’s teams and projects filter what it shows, and the settings are offered', async () => {
  const c = start({respond: vercel()});
  await c.settle();
  const data = c.last();
  const M = model();
  const prefs = M.settings({teams: [OTHER], projects: ['*'], targets: 'all'});
  assert.deepEqual(prefs, {teams: [OTHER], projects: null, targets: 'all', appearance: 'auto'});
  assert.equal(M.deploymentRows(data.deployments.items, {now: START, prefs, scopes: data.scopes}).recent.length, 0);
  const one = M.settings({teams: ['*'], projects: ['prj_test0002']});
  assert.deepEqual(M.projectRows(data.projects.items, data.deployments.items, {now: START, prefs: one, scopes: data.scopes}).map(r => r.name), ['docs-site']);
  const offers = M.offers(data);
  assert.deepEqual(offers.teams, [{value: TEAM, label: 'Acme', detail: 'acme'}, {value: OTHER, label: 'Side Projects', detail: 'side-projects'}]);
  assert.equal(offers.projects.length, 6);
  assert.deepEqual(offers.projects[0], {value: 'prj_test0005', label: 'api-edge', detail: 'Acme'});
  for (const o of [...offers.teams, ...offers.projects]) assert.match(o.value, /^[A-Za-z0-9._:@/-]{1,128}$/, 'a dynamic value Dashledge accepts');
});

test('a misconfigured domain is listed; a domain name that could step out of its path is never read', async () => {
  const json = copy(domains);
  json.domains.push({name: '../v2/user', verified: true});
  const c = start({respond: vercel({domains: (url, team) => (team === TEAM ? {json} : empty.domains),
    config: url => ({json: {...domainConfig, misconfigured: url.includes('example-2.com')}})})});
  await c.settle();
  const data = c.last();
  assert.deepEqual(data.domains.items, [{name: 'example-2.com', scope: TEAM, misconfigured: true, verified: true}]);
  assert.ok(c.requests.every(r => !r.url.includes('..')));
  const M = model();
  assert.deepEqual(M.domainRows(data.domains.items, {prefs: ALL, scopes: data.scopes}), [{key: 'example-2.com', name: 'example-2.com', team: 'Acme', problem: 'Misconfigured DNS'}]);
});

test('an older account without a default team also reads its personal scope', async () => {
  const legacy = copy(user);
  delete legacy.user.defaultTeamId;
  const c = start({respond: vercel({user: {json: legacy}})});
  await c.settle();
  const data = c.last();
  assert.deepEqual(data.scopes.map(s => s.id), ['personal', TEAM, OTHER]);
  assert.ok(reads(c, 'v6/deployments').some(r => !r.url.includes('teamId')), 'a call without teamId');
  const M = model();
  const d = {id: 'dpl_abc123', scope: 'personal', project: 'site', inspector: '', url: 'site-abc.vercel.app'};
  assert.equal(M.link(d, data.scopes), 'https://vercel.com/sam-dev/site/abc123', 'built from the username when Vercel sends no inspector URL');
  assert.equal(M.link({...d, project: 'has space'}, data.scopes), 'https://site-abc.vercel.app', 'else the deployment itself');
  assert.equal(M.link({...d, project: 'x y', url: 'evil.example.com'}, data.scopes), '', 'never another origin');
});

test('a team that refuses the token doesn’t fail the others, and a team-scoped token works without v2/user', async () => {
  const c = start({respond: vercel({user: {status: 403, json: {error: {code: 'forbidden'}}},
    deployments: (url, team) => (team === TEAM ? {json: deployments} : {status: 403, json: {error: {code: 'forbidden'}}})})});
  await c.settle();
  const data = c.last();
  assert.equal(data.accountState.error, null);
  assert.equal(data.account.name, '', 'two teams and no user: Dashledge falls back to the connection name or host');
  assert.equal(data.deployments.error, null);
  assert.equal(data.deployments.items.length, 20);
  assert.deepEqual(data.deployments.scopeErrors, {[OTHER]: {kind: 'auth', message: 'Vercel refused the token (HTTP 403).'}});
  const M = model();
  const f = M.freshness(data, START);
  assert.equal(f.note, 'Side Projects: Vercel refused the token (HTTP 403).');
  assert.deepEqual([f.kind, f.label, f.short, f.auth], ['stale', '1 team refused the token', 'Team refused', true], 'on screen, never “Up to date”');
  const pane = M.paneState(data.deployments, START, M.MAX_AGE.deployments);
  assert.deepEqual([pane.kind, pane.stale, pane.partial], ['ready', true, true], 'the section is stale for that team');
});

test('a refused token, a rate limit, an unreachable API and a page that isn’t Vercel are told apart', async () => {
  const M = model();
  const cases = [
    [{status: 401, json: {error: {code: 'forbidden'}}}, 'auth', 'Vercel refused the token (HTTP 401).', 'Token refused', 'Token refused'],
    [{status: 429, json: {error: {code: 'rate_limited'}}}, 'rate', 'Vercel’s rate limit was reached. Trying again shortly.', 'Rate limited', 'Rate limited'],
    [{status: 503, text: 'Service Unavailable'}, 'unreachable', 'Vercel answered HTTP 503.', 'Unavailable', 'Offline'],
    [() => { throw new Error('getaddrinfo ENOTFOUND'); }, 'unreachable', 'Vercel didn’t answer. getaddrinfo ENOTFOUND', 'Unavailable', 'Offline'],
    [{status: 200, text: '<!doctype html><title>Vercel</title>'}, 'format', 'The address answered with something that isn’t Vercel’s API. Use https://api.vercel.com.', 'Not Vercel’s API', 'Wrong address'],
  ];
  for (const [reply, kind, message, label, short] of cases) {
    const c = start({respond: vercel({user: reply, teams: reply})});
    await c.settle();
    const data = c.last();
    assert.deepEqual(data.accountState.error, {kind, message}, kind);
    assert.equal(data.deployments.at, 0);
    assert.equal(reads(c, 'v6/deployments').length, 0, 'nothing else is read without the account');
    assert.deepEqual(M.freshness(data, START), {kind: 'stale', label, short, note: message, auth: kind === 'auth'}, 'a refused token never reads as offline');
  }
});

test('a failed refresh keeps the last data as stale, backs off, and Retry reads at once', async () => {
  let failing = false;
  const c = start({respond: vercel({deployments: (url, team) => (failing ? {status: 500} : team === TEAM ? {json: deployments} : empty.deployments)})});
  await c.settle();
  failing = true;
  await c.advance(60 * 1000);
  let data = c.last();
  assert.deepEqual(data.deployments.error, {kind: 'unreachable', message: 'Vercel answered HTTP 500.'});
  assert.equal(data.deployments.items.length, 20, 'the last good list stays');
  const M = model();
  assert.deepEqual(M.paneState(data.deployments, START + 60 * 1000, M.MAX_AGE.deployments),
    {kind: 'ready', stale: true, note: 'Last updated 1 min ago · Vercel answered HTTP 500.', auth: false});
  assert.equal(M.freshness(data, START + 60 * 1000).kind, 'stale');
  const tries = reads(c, 'v6/deployments').length;
  await c.advance(9 * 1000);
  assert.equal(reads(c, 'v6/deployments').length, tries, 'no retry within 10 seconds');
  failing = false;
  assert.deepEqual(await c.command('refresh', {}), {ok: true});
  await c.settle();
  data = c.last();
  assert.equal(data.deployments.error, null);
  assert.equal(M.freshness(data, Date.UTC(2026, 10, 27, 19, 1, 9)).kind, 'idle');
});

test('before the first reply the view hears it’s loading; empty teams are ready, not loading', async () => {
  const c = start({respond: vercel({deployments: empty.deployments, projects: empty.projects, domains: empty.domains})});
  const first = c.emitted[0];
  const M = model();
  assert.deepEqual(M.paneState(first.deployments, START, M.MAX_AGE.deployments), {kind: 'loading'});
  assert.deepEqual(M.freshness(first, START), {kind: 'loading', label: 'Connecting', note: ''});
  await c.settle();
  const data = c.last();
  assert.deepEqual(M.paneState(data.deployments, START, M.MAX_AGE.deployments), {kind: 'ready', stale: false, note: '', auth: false});
  assert.deepEqual(M.deploymentRows(data.deployments.items, {now: START, prefs: ALL, scopes: data.scopes}), {active: [], recent: []});
  assert.deepEqual(M.stats({active: [], recent: []}, []), []);
});

test('without a connection it says so and reads nothing', async () => {
  const c = loadConnector('vercel', {connections: [], start: START});
  await c.settle();
  assert.equal(c.last().connected, false);
  assert.equal(c.requests.length, 0);
});

test('after a restart the last data shows at once, stale until Vercel answers', async () => {
  const storage = {};
  const one = start({respond: vercel(), storage});
  await one.settle();
  const later = START + 2 * 60 * 60 * 1000;
  const two = loadConnector('vercel', {connections, start: later, storage, respond: () => { throw new Error('offline'); }});
  const first = two.emitted[0];
  assert.equal(first.deployments.items.length, 20);
  assert.equal(first.deployments.at, START);
  assert.equal(first.scopes.length, 2);
  assert.equal(first.account.name, 'Sam Dev');
  const M = model();
  assert.equal(M.paneState(first.deployments, later, M.MAX_AGE.deployments).stale, true);
  assert.equal(M.freshness(first, later).label, 'Updated 2 hours ago');
  await two.settle();
});

test('a big account’s last reading is trimmed to fit storage, and a refused store never fails the read', async () => {
  // Ten teams, each with 40 deployments and 100 projects carrying long commit messages.
  const many = {teams: Array.from({length: 10}, (_, i) => ({id: 'team_big' + i, slug: 'team-' + i, name: 'Team ' + i}))};
  const long = 'Refactor the checkout flow so that every payment provider shares one retry policy '.repeat(3);
  const deploys = team => ({deployments: Array.from({length: 40}, (_, i) => {
    const d = copy(deployments.deployments[i % deployments.deployments.length]);
    Object.assign(d, {uid: 'dpl_' + team.slice(5) + 'd' + i, created: START - i * 60 * 1000, name: 'a-project-with-a-rather-long-name-' + i});
    d.meta = {...d.meta, githubCommitMessage: long, githubCommitRef: 'feature/' + 'very-long-branch-name-'.repeat(4)};
    return d;
  })});
  const projs = team => ({projects: Array.from({length: 100}, (_, i) => {
    const p = copy(projects.projects[i % projects.projects.length]);
    Object.assign(p, {id: 'prj_' + team.slice(5) + 'p' + i, name: 'a-project-with-a-rather-long-name-' + i, updatedAt: START - i * 1000});
    if (p.targets?.production) p.targets.production.meta = {...p.targets.production.meta, githubCommitMessage: long};
    return p;
  })});
  const LIMIT = manifest('vercel').connector.storage;
  // Storage that refuses a value past the manifest's limit, as Dashledge does.
  const refusing = () => new Proxy({}, {set(target, key, value) {
    if (value.length > LIMIT) throw new Error('Storage limit reached');
    target[key] = value;
    return true;
  }});
  const respond = vercel({teams: {json: many}, deployments: (url, team) => ({json: deploys(team)}),
    projects: (url, team) => ({json: projs(team)}), domains: empty.domains});
  const storage = refusing();
  const c = start({respond, storage});
  await c.settle();
  const data = c.last();
  assert.equal(data.deployments.items.length, 400, 'the view still gets everything');
  assert.equal(data.projects.items.length, 1000);
  for (const name of ['accountState', 'deployments', 'projects']) assert.equal(data[name].error, null, name + ' read fine');
  assert.ok(storage.last, 'something was kept');
  assert.ok(storage.last.length <= LIMIT, 'within the limit: ' + storage.last.length);
  const kept = JSON.parse(storage.last);
  assert.ok(kept.deployments.items.length > 0 && kept.deployments.items.length < 400);
  assert.equal(kept.deployments.items[0].id, data.deployments.items[0].id, 'the newest first');
  const again = loadConnector('vercel', {connections, start: START + 60 * 60 * 1000, storage, respond: () => { throw new Error('offline'); }});
  assert.equal(again.emitted[0].deployments.items.length, kept.deployments.items.length, 'a restart shows what was kept');
  await again.settle();

  // Even when nothing fits, the read stays good and the reason is logged.
  const full = new Proxy({}, {set() { throw new Error('Storage limit reached'); }});
  const d = start({respond: vercel(), storage: full});
  await d.settle();
  assert.equal(d.last().deployments.error, null);
  assert.equal(d.last().deployments.items.length, 20);
  assert.ok(d.logs.some(l => l.level === 'warn' && l.text.includes('Storage limit reached')));
});

test('a brief failure listing teams is retried, not reported as a token without teams', async () => {
  const cases = [
    [{status: 429, json: {error: {code: 'rate_limited'}}}, 'rate'],
    [{status: 503, text: 'Service Unavailable'}, 'unreachable'],
    [() => { throw new Error('socket hang up'); }, 'unreachable'],
  ];
  for (const [reply, kind] of cases) {
    const c = start({respond: vercel({teams: reply})});
    await c.settle();
    const data = c.last();
    assert.equal(data.accountState.error?.kind, kind, kind);
    assert.doesNotMatch(data.accountState.error.message, /can’t see any team/);
  }
  // A good account whose teams fail later keeps its teams and goes on reading them.
  let failing = false;
  const c = start({respond: vercel({teams: () => (failing ? {status: 500} : {json: teams})})});
  await c.settle();
  failing = true;
  await c.advance(10 * 60 * 1000);
  const data = c.last();
  assert.equal(data.accountState.error.kind, 'unreachable');
  assert.deepEqual(data.scopes.map(s => s.id), [TEAM, OTHER], 'the last teams stay');
  assert.equal(data.deployments.error, null, 'deployments still read');
  // A token that may not list teams, on an account without a default team, keeps its own scope.
  const legacy = copy(user);
  delete legacy.user.defaultTeamId;
  const p = start({respond: vercel({user: {json: legacy}, teams: {status: 403, json: {error: {code: 'forbidden'}}}})});
  await p.settle();
  assert.equal(p.last().accountState.error, null);
  assert.deepEqual(p.last().scopes.map(s => s.id), ['personal']);
});

test('each deployment carries its short commit SHA, and each project its production domain', async () => {
  // The recorded projects had their aliases dropped (SOURCES.md): these are derived, in Vercel's shape.
  const json = copy(projects);
  json.projects[0].targets.production.alias = ['storefront-acme.vercel.app', 'www.example-1.com', 'example-1.com'];
  // The project's own list, in the documented shape: a preview branch's alias never passes for production.
  json.projects[1].alias = [{domain: 'docs-git-feature-acme.vercel.app', target: 'PREVIEW'}, {domain: 'docs-site.vercel.app', target: 'PRODUCTION'}];
  json.projects[2].targets.production.alias = ['../etc/passwd', 'not a host', 42];
  const bad = copy(deployments);
  bad.deployments[1].meta.githubCommitSha = 'not-a-sha!';
  const c = start({respond: vercel({projects: (url, team) => (team === TEAM ? {json} : empty.projects),
    deployments: (url, team) => (team === TEAM ? {json: bad} : empty.deployments)})});
  await c.settle();
  const data = c.last();
  assert.equal(data.deployments.items[0].sha, '9e3779b', 'seven characters of the recorded SHA');
  assert.equal(data.deployments.items[1].sha, '', 'a SHA that isn’t hex is dropped');
  assert.equal(data.projects.items[0].production.sha, '9e3779b');
  assert.deepEqual(data.projects.items.slice(0, 4).map(p => p.domain), ['www.example-1.com', 'docs-site.vercel.app', '', ''],
    'its own domain before a vercel.app name; anything that isn’t a hostname is dropped');
  const M = model();
  const rows = M.projectRows(data.projects.items, data.deployments.items, {now: START, prefs: ALL, scopes: data.scopes});
  const storefront = rows.find(r => r.name === 'storefront');
  assert.equal(storefront.domain, 'www.example-1.com');
  assert.equal(storefront.sha, '9e3779b');
  assert.equal(rows.find(r => r.name === 'dashboard').domain, '', 'no domain rather than the hashed deployment host');
  const recent = M.deploymentRows(data.deployments.items, {now: START, prefs: ALL, scopes: data.scopes}).recent;
  assert.equal(recent[0].sha, '9e3779b');
});

test('a project shows its build in progress, on any target, with the time so far', async () => {
  const json = copy(deployments);
  const preview = derived('BUILDING', {target: null, created: START - 90 * 1000});
  json.deployments.unshift(preview);
  const c = start({respond: vercel({deployments: (url, team) => (team === TEAM ? {json} : empty.deployments)})});
  await c.settle();
  const data = c.last();
  const M = model();
  const rows = M.projectRows(data.projects.items, data.deployments.items, {now: START, prefs: ALL, scopes: data.scopes});
  const storefront = rows.find(r => r.name === 'storefront');
  assert.equal(storefront.tone, 'ready', 'a preview build leaves production’s state alone');
  assert.deepEqual([storefront.building.label, storefront.building.targetLabel, storefront.building.duration], ['Building', 'Preview', '1m 29s']);
  assert.equal(rows.find(r => r.name === 'docs-site').building, null);
  // A production build leaves the live production showing beside it, and sorts the project ahead.
  json.deployments.unshift(derived('BUILDING', {project: {name: 'docs-site', id: 'prj_test0002'}, created: START - 30 * 1000}));
  const c2 = start({respond: vercel({deployments: (url, team) => (team === TEAM ? {json} : empty.deployments)})});
  await c2.settle();
  const two = M.projectRows(c2.last().projects.items, c2.last().deployments.items, {now: START, prefs: ALL, scopes: c2.last().scopes});
  const docs = two.find(r => r.name === 'docs-site');
  assert.deepEqual([docs.tone, docs.label, docs.building.label, docs.building.targetLabel], ['ready', 'Ready', 'Building', 'Production']);
  assert.deepEqual(two.slice(0, 2).map(r => r.name).sort(), ['docs-site', 'storefront'], 'projects with a build come first');
});

test('Appearance follows Dashledge’s theme unless the placement picks light or dark', () => {
  const M = model();
  assert.equal(M.mode(M.settings({}), {mode: 'light'}), 'light');
  assert.equal(M.mode(M.settings({}), {mode: 'dark'}), 'dark');
  assert.equal(M.mode(M.settings({}), undefined), 'dark', 'dark until a theme arrives');
  assert.equal(M.mode(M.settings({appearance: 'dark'}), {mode: 'light'}), 'dark');
  assert.equal(M.mode(M.settings({appearance: 'light'}), {mode: 'dark'}), 'light');
  assert.equal(M.settings({appearance: 'sepia'}).appearance, 'auto');
  const setting = manifest('vercel').settings.find(s => s.id === 'appearance');
  assert.deepEqual([setting.type, setting.default, setting.options.map(o => o.value)], ['choice', 'auto', ['auto', 'light', 'dark']]);
});
