import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {loadConnector, loadViewScript, sample, root} from './harness.mjs';

// Replies recorded from the real status pages on 2 December 2026 around 05:00 UTC. Large
// pages are trimmed to fewer components and updates; nothing in them is personal. Where no
// page had an open incident that day (incident.io, Slack, Google Cloud), a test builds one
// from the recorded reply in the shape the format uses, and says so.
const START = Date.UTC(2026, 11, 2, 5, 0);
const R = file => sample('status-wall', file);
const bytes = file => readFileSync(join(root, 'tests', 'status-wall', file));
const MIN = 60_000;

const REPLIES = {
  'https://www.githubstatus.com/api/v2/summary.json': () => ({json: R('statuspage-github.json')}),
  'https://status.claude.com/api/v2/summary.json': () => ({json: R('statuspage-claude.json')}),
  'https://status.hashicorp.com/api/v2/summary.json': () => ({json: R('statuspage-hashicorp.json')}),
  'https://www.cloudflarestatus.com/api/v2/summary.json': () => ({json: R('statuspage-cloudflare.json')}),
  'https://status.openai.com/api/v2/summary.json': () => ({json: R('incidentio-openai-summary.json')}),
  'https://status.openai.com/proxy/status.openai.com': () => ({json: R('incidentio-openai.json')}),
  'https://status.supabase.com/api/v2/summary.json': () => ({json: R('incidentio-supabase-summary.json')}),
  'https://status.supabase.com/proxy/status.supabase.com': () => ({json: R('incidentio-supabase.json')}),
  'https://api.status.io/1.0/status/5b36dc6502d06804c08349f7': () => ({json: R('statusio-gitlab.json')}),
  'https://slack-status.com/api/v2.0.0/current': () => ({json: R('slack.json')}),
  'https://status.heroku.com/api/v4/current-status': () => ({json: R('heroku.json')}),
  'https://status.cloud.google.com/incidents.json': () => ({json: R('gcp-incidents.json')}),
  'https://health.aws.amazon.com/public/currentevents': () => ({bytes: bytes('aws-currentevents.utf16.json')}),
};
const respond = (over = {}) => url => (over[url] || REPLIES[url] || (() => ({status: 404, text: 'Not found'})))(url);
const load = (opts = {}) => loadConnector('status-wall', {start: START, respond: respond(opts.over), ...opts});
const watch = async (c, services, refresh) => { const answer = await c.command('watch', {services, refresh}); await c.advance(100); return answer; };
const service = (c, id) => c.last().services[id];

test('the manifest declares every catalogue host and nothing else', () => {
  const m = JSON.parse(readFileSync(join(root, 'plugins', 'status-wall', 'widget.json'), 'utf8'));
  const source = readFileSync(join(root, 'plugins', 'status-wall', 'connector.js'), 'utf8');
  // status.io pages are read from its API host, not the page's own.
  const used = new Set([...source.matchAll(/url: '(https:\/\/[^/']+)\/', format: '(\w+)'/g)].filter(x => x[2] !== 'statusio').map(x => x[1]));
  used.add('https://api.status.io');
  assert.deepEqual([...m.connector.hosts].sort(), [...used].sort());
  assert.ok(m.connector.hosts.length <= 48);
  assert.equal(m.sources.min, 0, 'built-in services work without a connection');
  assert.equal(m.sources.auth, 'none', 'status pages are public: no credential is ever asked for');
});

test('Atlassian Statuspage: all clear, with components grouped', async () => {
  const c = load();
  await watch(c, ['github']);
  const gh = service(c, 'github');
  assert.equal(gh.format, 'statuspage');
  assert.equal(gh.status, 'operational');
  assert.equal(gh.name, 'GitHub');
  assert.equal(gh.incidents.length, 0);
  assert.equal(gh.components.total, 12);
  assert.equal(gh.components.affected, 0);
  assert.ok(gh.groups.every(g => g.status === 'operational'));
  assert.equal(c.requests[0].url, 'https://www.githubstatus.com/api/v2/summary.json');
  assert.ok(c.last().catalog.some(s => s.id === 'github' && s.color === '#24292f' && s.name === 'GitHub'));
});

test('Atlassian Statuspage: an open incident, with its latest update and components', async () => {
  const c = load();
  await watch(c, ['anthropic']);
  const claude = service(c, 'anthropic');
  assert.equal(claude.status, 'degraded', 'a minor incident on a page reads as degraded');
  assert.equal(claude.incidents.length, 1);
  const [incident] = claude.incidents;
  assert.match(incident.name, /Delays in the arrival of purchased Claude credits/);
  assert.equal(incident.impact, 'degraded');
  assert.ok(incident.message.length > 0 && !/[<*#]/.test(incident.message), 'plain text, no markup');
  assert.ok(Date.parse(incident.startedAt) < START);
});

test('Atlassian Statuspage: maintenance windows and an affected component', async () => {
  const c = load();
  await watch(c, ['hashicorp', 'cloudflare']);
  const hc = service(c, 'hashicorp');
  assert.equal(hc.maintenance.length, 1);
  assert.ok(['scheduled', 'in_progress'].includes(hc.maintenance[0].status));
  assert.equal(hc.maintenance[0].name, 'HCP Terraform Scheduled Maintenance');
  assert.equal(hc.maintenance[0].startsAt, null, 'this page gives no window: the view shows none');
  const cf = service(c, 'cloudflare');
  assert.equal(cf.status, 'partial', 'a partial outage on one component outranks a minor page indicator');
  assert.ok(cf.components.affected > 0);
  const europe = cf.groups.find(g => g.name === 'Europe');
  assert.equal(europe.status, 'partial');
  assert.ok(europe.components.some(x => x.status === 'maintenance'));
  assert.ok(cf.maintenance.length <= 8, 'a page with many windows keeps the next eight');
  const starts = cf.maintenance.map(m => Date.parse(m.startsAt));
  assert.deepEqual(starts, [...starts].sort((a, b) => a - b), 'soonest first');
});

test('incident.io: the Statuspage-style summary has no incidents, so its page data is read', async () => {
  const c = load();
  await watch(c, ['openai', 'supabase']);
  const openai = service(c, 'openai');
  assert.equal(openai.format, 'incidentio');
  assert.equal(openai.status, 'operational');
  assert.ok(openai.groups.some(g => g.name === 'APIs' && g.components.some(x => x.name === 'Chat Completions')));
  assert.ok(c.requests.some(r => r.url === 'https://status.openai.com/proxy/status.openai.com'));
  const supabase = service(c, 'supabase');
  assert.ok(supabase.maintenance.length >= 1);
  assert.equal(supabase.maintenance[0].status, 'scheduled');
  assert.match(supabase.maintenance[0].name, /Shared Pooler/);
  assert.equal(supabase.maintenance[0].startsAt, '2026-12-15T22:00:00.000Z');
});

test('incident.io: an ongoing incident and the component it hurts', async () => {
  // Built from the recorded page: one of OpenAI's components in a partial outage, with an
  // incident in incident.io's own shape (as its maintenance windows are on Supabase's page).
  const page = R('incidentio-openai.json');
  const chat = page.summary.components.find(x => x.name === 'Chat Completions');
  page.summary.affected_components = [{component_id: chat.id, status: 'partial_outage'}];
  page.summary.ongoing_incidents = [{
    id: '01INCIDENT', name: 'Elevated errors on Chat Completions', status: 'identified', current_worst_impact: 'partial_outage',
    published_at: '2026-12-02T04:20:00Z', type: 'incident',
    affected_components: [{component_id: chat.id, status: 'partial_outage', current_status: 'partial_outage'}],
    updates: [{published_at: '2026-12-02T04:41:00Z', message_string: 'We have identified the cause and are rolling out a fix.'}],
  }];
  const c = load({over: {'https://status.openai.com/proxy/status.openai.com': () => ({json: page})}});
  await watch(c, ['openai']);
  const openai = service(c, 'openai');
  assert.equal(openai.status, 'partial');
  assert.deepEqual(openai.incidents.map(i => [i.name, i.impact, i.status]), [['Elevated errors on Chat Completions', 'partial', 'identified']]);
  assert.deepEqual(openai.incidents[0].components, ['Chat Completions']);
  assert.equal(openai.incidents[0].message, 'We have identified the cause and are rolling out a fix.');
  assert.equal(openai.groups.find(g => g.name === 'APIs').status, 'partial');
});

test('status.io (GitLab), Slack and Heroku', async () => {
  const c = load();
  await watch(c, ['gitlab', 'slack', 'heroku']);
  const gitlab = service(c, 'gitlab');
  assert.equal(gitlab.format, 'statusio');
  assert.equal(gitlab.status, 'operational');
  assert.ok(gitlab.components.total > 5);
  assert.equal(service(c, 'slack').status, 'operational');
  const heroku = service(c, 'heroku');
  assert.equal(heroku.status, 'operational');
  assert.deepEqual(heroku.groups[0].components.map(x => x.name), ['Apps', 'Data', 'Tools']);
  assert.equal(heroku.maintenance.length, 0, 'finished windows Heroku still lists as upcoming are left out');
});

test('Slack: an active incident with its latest note', async () => {
  // Built from the recorded reply, in the shape Slack's API documents.
  const reply = {...R('slack.json'), status: 'active', active_incidents: [{
    id: 2741, date_created: '2026-12-02T03:58:00-08:00', date_updated: '2026-12-02T04:30:00-08:00', title: 'Some users can’t upload files',
    type: 'incident', status: 'active', url: 'https://slack-status.com/2026-12/abc', services: ['Files'],
    notes: [{date_created: '2026-12-02T04:30:00-08:00', body: 'We’re still investigating.'}, {date_created: '2026-12-02T04:00:00-08:00', body: 'Investigating.'}],
  }]};
  const c = load({over: {'https://slack-status.com/api/v2.0.0/current': () => ({json: reply})}});
  await watch(c, ['slack']);
  const slack = service(c, 'slack');
  assert.equal(slack.status, 'partial');
  assert.equal(slack.incidents[0].message, 'We’re still investigating.');
  assert.deepEqual(slack.groups[0].components, [{name: 'Files', status: 'partial'}]);
});

test('Google Cloud: only incidents without an end are open', async () => {
  const c = load();
  await watch(c, ['gcp']);
  assert.equal(service(c, 'gcp').status, 'operational', 'every incident in the recorded feed has ended');
  // The same feed with its latest incident still open.
  const feed = R('gcp-incidents.json');
  delete feed[0].end;
  const d = load({over: {'https://status.cloud.google.com/incidents.json': () => ({json: feed})}});
  await watch(d, ['gcp']);
  const gcp = service(d, 'gcp');
  assert.equal(gcp.incidents.length, 1);
  assert.equal(gcp.incidents[0].name, feed[0].external_desc);
  assert.ok(gcp.incidents[0].components.length > 0);
  assert.notEqual(gcp.status, 'operational');
});

test('AWS: its UTF-16 reply is decoded and each open event is an incident', async () => {
  const c = load();
  await watch(c, ['aws']);
  const aws = service(c, 'aws');
  assert.equal(aws.format, 'aws');
  assert.equal(aws.status, 'major');
  assert.equal(aws.incidents.length, 2);
  assert.match(aws.incidents[0].name, /^Multiple services in (UAE|Bahrain): Region Availability$/);
  assert.ok(aws.incidents[0].components.includes('Amazon CloudWatch Synthetics'));
  assert.ok(aws.groups.some(g => g.components.some(x => x.name === 'UAE')));
});

// --- The user's own status pages --------------------------------------------------------

const BETTER = 'https://status.betterstack.com/';
const INSTATUS = 'https://instatus.instatus.com/';
const own = {
  [BETTER + 'index.json']: () => ({json: R('betterstack.json')}),
  [INSTATUS + 'summary.json']: () => ({json: R('instatus-summary.json')}),
  [INSTATUS + 'v2/components.json']: () => ({json: R('instatus-components.json')}),
};

test('your own page: Better Stack and Instatus, each read in its format', async () => {
  const c = load({over: own, connections: [{address: BETTER, name: 'Better Stack', type: 'betterstack'}, {address: INSTATUS, name: '', type: 'instatus'}]});
  await c.advance(100);
  const catalog = c.last().catalog.filter(s => s.own);
  assert.deepEqual(catalog.map(s => s.id), ['page:status.betterstack.com', 'page:instatus.instatus.com']);
  await watch(c, ['page:status.betterstack.com', 'page:instatus.instatus.com']);
  const better = service(c, 'page:status.betterstack.com');
  assert.equal(better.format, 'betterstack');
  assert.equal(better.name, 'Better Stack', 'the connection’s own name');
  assert.equal(better.status, 'operational');
  assert.equal(better.incidents.length, 0, 'its resolved reports aren’t open incidents');
  assert.ok(better.components.total >= 5);
  const inst = service(c, 'page:instatus.instatus.com');
  assert.equal(inst.format, 'instatus');
  assert.equal(inst.name, 'testing-sms', 'no connection name: the page’s own');
  assert.equal(inst.incidents.length, 2);
  assert.deepEqual(inst.incidents.map(i => i.impact).sort(), ['degraded', 'partial']);
  assert.equal(inst.status, 'partial');
  assert.ok(inst.groups.some(g => g.name === 'IT Dept'));
});

test('your own page: the format is found when the chosen type is wrong, and remembered', async () => {
  const c = load({over: own, connections: [{address: BETTER, name: '', type: 'statuspage'}]});
  await watch(c, ['page:status.betterstack.com']);
  assert.equal(service(c, 'page:status.betterstack.com').format, 'betterstack');
  const tried = c.requests.map(r => r.url);
  assert.deepEqual(tried, [BETTER + 'api/v2/summary.json', BETTER + 'summary.json', BETTER + 'index.json']);
  // The next read goes straight to the format that worked.
  c.requests.length = 0;
  await c.advance(3 * MIN + 20_000);
  assert.deepEqual(c.requests.map(r => r.url), [BETTER + 'index.json']);
});

test('your own page: a page in no known format says so', async () => {
  const page = 'https://status.example.com/';
  const c = load({connections: [{address: page, name: 'Example', type: 'statuspage'}],
    over: {[page + 'api/v2/summary.json']: () => ({text: '<html>Status</html>', headers: {'content-type': 'text/html'}})}});
  await watch(c, ['page:status.example.com']);
  const e = service(c, 'page:status.example.com');
  assert.equal(e.status, 'unknown');
  assert.equal(e.error.kind, 'format');
  assert.match(e.error.message, /Statuspage, incident\.io, Instatus or Better Stack/);
});

test('a page reached only through Dashledge: other hosts are refused', async () => {
  const c = load();
  const answer = await watch(c, ['page:evil.example.com', 'github', 'nonsense']);
  assert.deepEqual(answer.services, ['github'], 'only built-in services and saved connections are watched');
  assert.ok(c.requests.every(r => r.url.startsWith('https://www.githubstatus.com/')));
});

// --- Polling, failures and restarts -----------------------------------------------------

test('polls politely: every three minutes, only what views asked for, and forgets the rest', async () => {
  const c = load();
  await watch(c, ['github']);
  assert.equal(c.requests.length, 1);
  await c.advance(2 * MIN);
  assert.equal(c.requests.length, 1, 'not again within three minutes');
  await c.advance(MIN + 20_000);
  assert.equal(c.requests.length, 2);
  // Nobody asks again: after 15 minutes the service is dropped and no longer read.
  await c.advance(16 * MIN);
  const before = c.requests.length;
  await c.advance(10 * MIN);
  assert.equal(c.requests.length, before);
  assert.equal(c.last().services.github, undefined);
});

test('a failure backs off, keeps the last good reading, and a refresh retries', async () => {
  let down = false;
  const c = load({over: {'https://www.githubstatus.com/api/v2/summary.json': () => (down ? {status: 503, text: 'Service Unavailable'} : {json: R('statuspage-github.json')})}});
  await watch(c, ['github']);
  const good = service(c, 'github');
  down = true;
  await c.advance(3 * MIN + 20_000);
  const stale = service(c, 'github');
  assert.equal(stale.status, 'operational', 'the last good reading stays');
  assert.equal(stale.checkedAt, good.checkedAt);
  assert.deepEqual(stale.error, {kind: 'unreachable', message: 'The status page answered HTTP 503.'});
  const reads = () => c.requests.filter(r => r.url.includes('githubstatus')).length;
  const after = reads();
  await c.advance(5 * MIN);
  assert.equal(reads(), after, 'backs off: six minutes after one failure');
  await c.advance(MIN + 20_000);
  assert.equal(reads(), after + 1);
  down = false;
  await watch(c, ['github'], true);
  assert.equal(service(c, 'github').error, null, 'Retry reads at once');
});

test('a page that never answered shows as unavailable, not operational', async () => {
  const c = load({over: {'https://www.githubstatus.com/api/v2/summary.json': () => { throw new Error('offline'); }}});
  await watch(c, ['github']);
  const e = service(c, 'github');
  assert.equal(e.status, 'unknown');
  assert.equal(e.checkedAt, null);
  assert.equal(e.error.kind, 'unreachable');
});

test('a restart shows the last readings at once, then reads them again', async () => {
  const c = load();
  await watch(c, ['github', 'anthropic']);
  await c.advance(6_000);
  const storage = c.storage;
  assert.ok(storage.entries && storage.asked);
  const d = loadConnector('status-wall', {start: START + 2 * MIN, respond: respond(), storage});
  await d.advance(100);
  assert.equal(d.emitted[0].services.anthropic.status, 'degraded', 'before any request');
  await d.settle();
  assert.ok(d.requests.some(r => r.url.includes('status.claude.com')));
});

// --- The view's logic -------------------------------------------------------------------

const M = loadViewScript('status-wall', 'view/model.js').StatusWall;
const CATALOG = [{id: 'github', name: 'GitHub'}, {id: 'slack', name: 'Slack'}, {id: 'page:status.example.com', name: 'Example', own: true, url: 'https://status.example.com/'}];

test('view: which services a placement shows', () => {
  assert.deepEqual(M.shown(M.settingsOf({services: ['slack', 'github']}), CATALOG), ['slack', 'github', 'page:status.example.com']);
  assert.deepEqual(M.shown(M.settingsOf({services: ['slack'], ownPages: false}), CATALOG), ['slack']);
  assert.deepEqual(M.shown(M.settingsOf({services: ['*'], ownPages: false}), CATALOG), ['github', 'slack', 'page:status.example.com']);
  assert.deepEqual(M.shown(M.settingsOf({services: ['page:status.example.com', 'github']}), CATALOG), ['page:status.example.com', 'github'], 'a ticked own page keeps its place');
  assert.deepEqual(M.shown(M.settingsOf({services: [], ownPages: false}), CATALOG), []);
  assert.equal(M.settingsOf({look: 'bogus'}).look, 'board');
  assert.deepEqual(JSON.parse(JSON.stringify(M.options(CATALOG)))[2], {value: 'page:status.example.com', label: 'Example', detail: 'Your status page · status.example.com'});
});

test('view: the verdict and each service’s line', () => {
  const now = START;
  const ok = {checkedAt: new Date(now).toISOString(), status: 'operational', incidents: [], maintenance: [], components: {total: 3, affected: 0}};
  const bad = {...ok, status: 'partial', incidents: [{name: 'API errors', impact: 'partial'}]};
  const maint = {...ok, status: 'operational', maintenance: [{name: 'DB upgrade', status: 'scheduled', startsAt: new Date(now + 864e5).toISOString()}]};
  assert.equal(M.summary([ok, ok], now).verdict, 'All systems operational');
  assert.equal(M.summary([ok, bad], now).verdict, '1 service has issues');
  assert.equal(M.summary([ok, bad], now).worst, 'partial');
  assert.equal(M.summary([undefined, undefined], now).verdict, 'Checking services…');
  assert.equal(M.summary([], now).verdict, 'No services chosen');
  assert.equal(M.note(bad, now), 'API errors');
  assert.match(M.note(maint, now), /^Maintenance /);
  assert.equal(M.statusOf(undefined), 'checking');
  assert.equal(M.statusOf({error: {message: 'x'}, checkedAt: null}), 'unknown');
  assert.equal(M.stale(ok, now + 10 * MIN), false);
  assert.equal(M.stale(ok, now + 16 * MIN), true);
  assert.equal(M.stale({...ok, error: {kind: 'unreachable'}}, now), true);
  assert.equal(M.initials('1Password'), '1');
  assert.equal(M.initials('Google Cloud'), 'G');
});

test('view: a board fits its space, roomiest first, and scrolls only as chips', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(M.fit(14, 2512, 570, 4 / 3))), {density: 'full', cols: 7, rows: 2, scroll: false}, 'the whole Edge');
  assert.equal(M.fit(14, 1226, 440, 1).density, 'compact', 'a featured section');
  assert.equal(M.fit(14, 591, 440, 1).density, 'chip', 'one of three');
  assert.equal(M.fit(14, 345, 200, 1).scroll, true, 'a small split scrolls its chips');
  assert.equal(M.fit(3, 591, 440, 1).cols, 2, 'no empty columns past the count');
});

test('view: the detail sheet opens problem groups, problems first', () => {
  const groups = M.groupsOf({groups: [
    {name: 'Calm', status: 'operational', components: [{name: 'a', status: 'operational'}]},
    {name: 'Hurt', status: 'partial', components: [{name: 'ok', status: 'operational'}, {name: 'down', status: 'partial'}]},
  ]});
  assert.deepEqual(groups.map(g => [g.name, g.open]), [['Hurt', true], ['Calm', false]]);
  assert.deepEqual(groups[0].components.map(x => x.name), ['down', 'ok']);
});
