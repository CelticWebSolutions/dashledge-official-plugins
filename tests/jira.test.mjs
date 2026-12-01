import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {loadConnector, loadViewScript, manifest, pluginDir, sample} from './harness.mjs';

// The replies in tests/jira/*.json are written from Atlassian's published OpenAPI specs (Jira
// Cloud REST v3 and Agile 1.0) with invented issues, because no Jira site was at hand. See
// tests/jira/SOURCES.md.
const ADDRESS = 'https://your-team.atlassian.net/';
const SITE = 'https://your-team.atlassian.net';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 10, 27, 19);
const TODAY = '2026-11-27';
const FIELDS = 'summary,status,issuetype,priority,duedate,updated';
const MINE = 'assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC';
const searchUrl = jql => ADDRESS + 'rest/api/3/search/jql?jql=' + encodeURIComponent(jql) + '&fields=' + FIELDS + '&maxResults=100';

const json = file => ({json: sample('jira', file)});

// Replies by route and search. `o` overrides one: mine, reported, watching, sprintSearch,
// jql, server, boards, sprints; a function is called with the URL.
const jira = (o = {}) => (url, init) => {
  const u = new URL(url);
  const path = u.pathname.slice(1);
  const pick = (name, reply) => (o[name] === undefined ? reply : typeof o[name] === 'function' ? o[name](url, init) : o[name]);
  if (path === 'rest/api/3/serverInfo') return pick('server', json('server-info.json'));
  if (path === 'rest/api/3/search/jql') {
    const jql = u.searchParams.get('jql');
    if (jql === MINE) return pick('mine', json('search-mine.json'));
    if (jql.startsWith('reporter = currentUser()')) return pick('reported', json('search-reported.json'));
    if (jql.startsWith('watcher = currentUser()')) return pick('watching', json('search-watching.json'));
    if (jql.startsWith('sprint in (')) return pick('sprintSearch', json('search-sprint.json'));
    return pick('jql', json('search-empty.json'));
  }
  if (path === 'rest/agile/1.0/board') return pick('boards', json('boards.json'));
  if (/^rest\/agile\/1\.0\/board\/\d+\/sprint$/.test(path)) return pick('sprints', json('board-sprints.json'));
  return {status: 404};
};

const start = (options = {}) => loadConnector('jira', {connections, start: START, ...options});
const gets = c => c.requests.filter(r => r.method === 'GET').map(r => r.url);

function model() {
  const {JiraModel: m} = loadViewScript('jira', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));
}

test('the manifest asks for a Basic connection, links to the site, settings and read-only commands', () => {
  const m = manifest('jira');
  assert.equal(m.sources.auth, 'basic');
  assert.equal(m.sources.address, 'origin', 'a pasted board or issue URL still reaches the API');
  assert.deepEqual(m.sources.test, ['rest/api/3/myself'], 'Test needs a valid token: serverInfo answers anonymously');
  assert.equal(m.displayName.serverField, 'server.title');
  assert.deepEqual(m.permissions, ['links', 'settings', 'settings.choices', 'ui']);
  assert.deepEqual(m.links, ['connection']);
  assert.deepEqual(m.connector.commands, ['watch', 'boards', 'refresh']);
  assert.equal(m.connector.hosts, undefined, 'no host besides the site');
  assert.equal(m.actions, undefined, 'nothing that changes Jira');
  assert.equal(m.minAppVersion, '0.20.1', 'the first Dashledge with links');
  assert.match(m.sources.setup.intro, /Jira Cloud/, 'Data Center lacks rest/api/3');
  assert.equal(m.settings.find(s => s.id === 'jql').maxLength, 500);
  assert.equal(m.settings.find(s => s.id === 'board').dynamic, true);
});

test('My work and the site’s title arrive in one object, read with the current search API', async () => {
  const c = start({respond: jira()});
  await c.settle();
  assert.deepEqual(new Set(gets(c)), new Set([ADDRESS + 'rest/api/3/serverInfo', searchUrl(MINE)]));
  assert.ok(gets(c).every(u => !u.includes('rest/api/3/search?')), 'never the retired /search');
  assert.ok(c.requests.every(r => r.method === 'GET'), 'reads only');
  const data = c.last();
  assert.equal(data.connected, true);
  assert.equal(data.site, SITE);
  assert.equal(data.server.title, 'Example Engineering');
  assert.equal(data.mine.at, START);
  assert.equal(data.mine.more, false);
  assert.equal(data.mine.issues.length, 7);
  const bug = data.mine.issues.find(i => i.key === 'ABC-123');
  assert.deepEqual(bug, {key: 'ABC-123', summary: 'Fix login timeout on the mobile app', status: 'In Progress', category: 'indeterminate',
    color: 'yellow', type: 'Bug', subtask: false, level: 0, priority: 'Highest', due: '2026-11-25', updated: Date.UTC(2026, 10, 27, 18, 40, 12)});
  assert.deepEqual(Object.keys(data.queries), [], 'no second list until a view asks');
});

test('Jira’s +0000 and -0500 offsets are read, which JavaScriptCore needs written with a colon', async () => {
  const c = start({respond: jira()});
  await c.settle();
  const epic = c.last().mine.issues.find(i => i.key === 'ABC-100');
  assert.equal(epic.updated, Date.UTC(2026, 9, 1, 17), '12:00 at -05:00');
  const src = readFileSync(join(pluginDir('jira'), 'connector.js'), 'utf8');
  assert.match(src, /replace\(\/\(\[\+-\]\\d\{2\}\)\(\\d\{2\}\)\$\/, '\$1:\$2'\)/);
});

test('the site’s default title "Jira" is dropped, so the name falls back to the host', async () => {
  const c = start({respond: jira({server: json('server-info-default.json')})});
  await c.settle();
  assert.equal(c.last().server.title, '');
});

test('search pages follow nextPageToken, stop at 100 issues and say there are more', async () => {
  const page1 = sample('jira', 'search-mine-page1.json'), page2 = sample('jira', 'search-mine-page2.json');
  const c = start({respond: jira({mine: url => (new URL(url).searchParams.get('nextPageToken') === 'CAEaAggD' ? {json: page2} : {json: page1})})});
  await c.settle();
  const reads = gets(c).filter(u => u.includes('search/jql'));
  assert.equal(reads.length, 2);
  assert.ok(reads[1].includes('&maxResults=96&nextPageToken=CAEaAggD'));
  assert.equal(c.last().mine.issues.length, 7);
  assert.equal(c.last().mine.more, false);

  const many = from => ({issues: Array.from({length: 60}, (_, i) => ({...page1.issues[0], key: 'BIG-' + (from + i)})), isLast: false, nextPageToken: 't' + from});
  const d = start({respond: jira({mine: url => ({json: many(new URL(url).searchParams.get('nextPageToken') ? 61 : 1)})})});
  await d.settle();
  assert.equal(d.last().mine.issues.length, 100);
  assert.equal(d.last().mine.more, true);
  assert.equal(model().count(d.last().mine), '100+');
});

test('an empty My work is ready, not loading', async () => {
  const c = start({respond: jira({mine: json('search-empty.json')})});
  const first = c.emitted[0];
  const M = model();
  assert.deepEqual(M.paneState(first.mine, START), {kind: 'loading'});
  await c.settle();
  const data = c.last();
  assert.deepEqual(M.paneState(data.mine, START), {kind: 'ready', stale: false, note: '', reason: ''});
  assert.deepEqual(M.stats(data.mine, TODAY), [{text: 'Nothing assigned to you', tone: ''}]);
  assert.deepEqual(M.groups(data.mine.issues, {today: TODAY, now: START, site: SITE}), []);
});

test('a view leases its second list: one search per list, renewed or forgotten', async () => {
  const c = start({respond: jira()});
  await c.settle();
  assert.deepEqual(await c.command('watch', {id: 'a', query: 'reported'}), {ok: true, query: 'reported'});
  assert.deepEqual(await c.command('watch', {id: 'b', query: 'reported'}), {ok: true, query: 'reported'});
  await c.settle();
  const reported = () => gets(c).filter(u => u.includes(encodeURIComponent('reporter = currentUser()'))).length;
  assert.equal(reported(), 1, 'two placements, one search');
  assert.equal(c.last().queries.reported.issues.length, 2);
  assert.equal(c.last().queries.reported.at, START);

  await c.command('watch', {id: 'c', query: 'watching'});
  await c.settle();
  assert.equal(c.last().queries.watching.issues[0].key, 'OPS-7');

  // Every two minutes while leased.
  await c.advance(2 * 60 * 1000);
  assert.equal(reported(), 2);
  // Nobody renews: after the 5-minute lease and 15 minutes more, the list is gone and not read.
  await c.advance(21 * 60 * 1000);
  assert.deepEqual(Object.keys(c.last().queries), []);
  const after = reported();
  await c.advance(5 * 60 * 1000);
  assert.equal(reported(), after);
  // My work kept running throughout.
  assert.ok(gets(c).filter(u => u === searchUrl(MINE)).length > 10);
});

test('a view can’t ask for anything but the known lists, and at most 8 at once', async () => {
  const c = start({respond: jira()});
  await c.settle();
  for (const query of ['', 'sprint:abc', 'jql:', 'jql:' + 'x'.repeat(501), 'jql:a\nb', 'mine', 'other']) {
    assert.deepEqual(await c.command('watch', {id: 'v', query}), {ok: true, query: ''}, JSON.stringify(query));
  }
  for (let i = 0; i < 8; i++) assert.equal((await c.command('watch', {id: 'v' + i, query: 'jql:project = P' + i})).ok, true);
  const ninth = await c.command('watch', {id: 'v9', query: 'jql:project = P9'});
  assert.equal(ninth.ok, false);
  assert.equal((await c.command('watch', {id: 'v10', query: 'jql:project = P3'})).ok, true, 'one already running is shared');
  await c.settle();
  assert.equal(Object.keys(c.last().queries).length, 8);
  // A custom search is sent as typed, encoded into the query string.
  assert.ok(gets(c).includes(searchUrl('project = P0')));
});

test('a refused search shows Jira’s reason in its pane, not an outage', async () => {
  const c = start({respond: jira({jql: {status: 400, json: sample('jira', 'search-error-jql.json')}})});
  await c.settle();
  await c.command('watch', {id: 'a', query: 'jql:project = ABC banana'});
  await c.settle();
  const q = c.last().queries['jql:project = ABC banana'];
  assert.equal(q.error.kind, 'jql');
  assert.match(q.error.message, /^Error in the JQL Query: Expecting operator but got 'banana'/);
  const M = model();
  const s = M.paneState(q, START);
  assert.equal(s.kind, 'failed');
  assert.equal(s.reason, 'jql');
  assert.equal(M.freshness(c.last().mine, q, START).kind, 'idle', 'a bad search isn’t an outage');
});

test('the current sprint: the board’s active sprint, then every issue in it', async () => {
  const c = start({respond: jira()});
  await c.settle();
  await c.command('watch', {id: 'a', query: 'sprint:84'});
  await c.settle();
  assert.ok(gets(c).includes(ADDRESS + 'rest/agile/1.0/board/84/sprint?state=active&maxResults=10'));
  assert.ok(gets(c).includes(searchUrl('sprint in (37) ORDER BY Rank ASC')));
  const q = c.last().queries['sprint:84'];
  assert.deepEqual(q.sprint, {id: 37, name: 'ABC Sprint 24', others: 0, start: Date.UTC(2026, 10, 18, 9), end: Date.UTC(2026, 11, 2, 17), goal: 'Ship the login fixes'});
  assert.equal(q.issues.length, 4);
  const M = model();
  assert.deepEqual(M.sprintSummary(q, TODAY, START), {todo: 1, doing: 1, done: 2, total: 4, ends: 'Ends in 5 days', overdue: false, others: '', goal: 'Ship the login fixes'});
  assert.equal(M.title({second: 'sprint'}, q), 'ABC Sprint 24');
  const rows = M.list(q.issues, {today: TODAY, now: START, site: SITE});
  assert.deepEqual(rows.map(r => r.key), ['ABC-151', 'ABC-152', 'ABC-153', 'ABC-150'], 'moving, waiting, then done');
  assert.equal(rows[2].due, '', 'no due date on done work');
});

test('no active sprint, a Kanban board and a site without boards are empty states, not errors', async () => {
  const M = model();
  const cases = [
    [json('board-sprints-none.json'), 'The board has no active sprint right now.'],
    [{status: 400, json: sample('jira', 'agile-error-kanban.json')}, 'That board doesn’t use sprints. Choose a Scrum board.'],
    [{status: 404, text: ''}, 'Jira can’t find that board, or this site has no boards.'],
  ];
  for (const [reply, none] of cases) {
    const c = start({respond: jira({sprints: reply})});
    await c.settle();
    await c.command('watch', {id: 'a', query: 'sprint:92'});
    await c.settle();
    const q = c.last().queries['sprint:92'];
    assert.equal(q.error, null);
    assert.deepEqual(M.paneState(q, START), {kind: 'none', note: none});
    assert.ok(!gets(c).some(u => u.includes('sprint%20in')), 'no search without a sprint');
  }
});

test('boards come from the Agile API for the board setting', async () => {
  const c = start({respond: jira()});
  await c.settle();
  const answer = await c.command('boards', {});
  assert.deepEqual(answer, {ok: true, boards: [{id: 84, name: 'ABC board', project: 'ABC'}, {id: 92, name: 'Platform sprints', project: ''}]});
  assert.ok(gets(c).includes(ADDRESS + 'rest/agile/1.0/board?type=scrum&startAt=0&maxResults=50&orderBy=name'));
  await c.command('boards', {});
  assert.equal(gets(c).filter(u => u.includes('agile/1.0/board?')).length, 1, 'cached');
  assert.deepEqual(model().boardOptions(answer.boards), [{value: '84', label: 'ABC board', detail: 'ABC'}, {value: '92', label: 'Platform sprints'}]);
  const none = start({respond: jira({boards: {status: 404}})});
  await none.settle();
  assert.deepEqual(await none.command('boards', {}), {ok: true, boards: []}, 'no Jira Software: nothing to offer');
});

test('boards page through startAt until isLast, up to the 64 the setting keeps', async () => {
  const board = i => ({id: 1000 + i, name: 'Board ' + String(i).padStart(3, '0'), type: 'scrum'});
  const page = (startAt, total) => {
    const values = Array.from({length: Math.max(0, Math.min(50, total - startAt))}, (_, i) => board(startAt + i));
    return {json: {maxResults: 50, startAt, total, isLast: startAt + values.length >= total, values}};
  };
  for (const [total, pages, count] of [[70, 2, 64], [55, 2, 55], [2, 1, 2]]) {
    const c = start({respond: jira({boards: url => page(Number(new URL(url).searchParams.get('startAt')), total)})});
    await c.settle();
    const answer = await c.command('boards', {});
    const reads = gets(c).filter(u => u.includes('agile/1.0/board?'));
    assert.equal(reads.length, pages, total + ' boards');
    if (pages > 1) assert.ok(reads[1].includes('startAt=50&maxResults=50'));
    assert.equal(answer.boards.length, count);
    assert.equal(model().boardOptions(answer.boards).length, count);
    assert.equal(answer.boards.at(-1).id, 1000 + count - 1, 'in Jira’s order, past the first page');
  }
  // A Jira without isLast: a short page ends it.
  const d = start({respond: jira({boards: {json: {values: [board(1)]}}})});
  await d.settle();
  assert.equal((await d.command('boards', {})).boards.length, 1);
  assert.equal(gets(d).filter(u => u.includes('agile/1.0/board?')).length, 1);
});

test('a sprint ends on the viewer’s own day, and yesterday isn’t today', () => {
  const M = model();
  const sprint = end => ({issues: [], sprint: {id: 1, name: 'S', others: 0, start: 0, end, goal: ''}});
  const ends = (end, now, offset) => M.sprintSummary(sprint(end), M.localDay(now, offset), now, offset).ends;
  // 02:00 UTC on the 28th is 21:00 on the 27th for a viewer at UTC−5 (offset +300).
  const end = Date.UTC(2026, 10, 28, 2);
  assert.equal(ends(end, Date.UTC(2026, 10, 27, 19), 300), 'Ends today', 'UTC−5: it ends tonight');
  assert.equal(ends(end, Date.UTC(2026, 10, 27, 19), 0), 'Ends tomorrow', 'UTC: it ends after midnight');
  assert.equal(ends(end, Date.UTC(2026, 10, 28, 3), 300), 'Ended today');
  assert.equal(ends(end, Date.UTC(2026, 10, 29, 3), 300), 'Ended yesterday', 'never “Ended today” a day late');
  assert.equal(ends(end, Date.UTC(2026, 10, 30, 15), 300), 'Ended 3 days ago');
  assert.equal(ends(Date.UTC(2026, 11, 2, 17), START, 300), 'Ends in 5 days');
  assert.equal(M.sprintSummary(sprint(end), '2026-11-27', Date.UTC(2026, 10, 27, 19)).ends, 'Ends tomorrow', 'no offset is UTC');
});

test('a refused token, an outage and a page that isn’t Jira are told apart', async () => {
  const M = model();
  const cases = [
    [{status: 401, text: ''}, 'auth', /^Jira refused the email or API token \(HTTP 401\)/],
    [{status: 403, text: ''}, 'forbidden', /^Jira says this account doesn’t have permission to read this \(HTTP 403\)/],
    [{status: 503, text: 'Service Unavailable'}, 'unreachable', /^Jira answered HTTP 503\.$/],
    [() => { throw new Error('getaddrinfo ENOTFOUND'); }, 'unreachable', /^Jira didn’t answer\. getaddrinfo ENOTFOUND$/],
    [{status: 200, text: '<!doctype html><title>Log in with Atlassian account</title>'}, 'format', /isn’t Jira’s API/],
  ];
  for (const [reply, kind, message] of cases) {
    const c = start({respond: jira({mine: reply, server: reply})});
    await c.settle();
    const data = c.last();
    assert.equal(data.mine.error.kind, kind);
    assert.match(data.mine.error.message, message);
    const pane = M.paneState(data.mine, START);
    assert.equal(pane.kind, 'failed');
    assert.equal(pane.reason, kind);
    assert.equal(M.freshness(data.mine, null, START).auth, kind === 'auth', 'only a refused token offers Check connection');
  }
});

test('a 429 waits as long as Jira’s Retry-After asks', async () => {
  let limited = true;
  const c = start({respond: jira({mine: () => (limited ? {status: 429, headers: {'Retry-After': '90'}, text: ''} : json('search-mine.json'))})});
  await c.settle();
  assert.equal(c.last().mine.error.kind, 'rate');
  const reads = () => gets(c).filter(u => u === searchUrl(MINE)).length;
  limited = false;
  await c.advance(85 * 1000);
  assert.equal(reads(), 1, 'not before 90 seconds');
  await c.advance(6 * 1000);
  assert.equal(reads(), 2);
  assert.equal(c.last().mine.error, null);
});

test('a failed refresh keeps the last issues as stale, backs off, and Retry reads at once', async () => {
  let failing = false;
  const c = start({respond: jira({mine: () => (failing ? {status: 500} : json('search-mine.json'))})});
  await c.settle();
  failing = true;
  await c.advance(2 * 60 * 1000);
  const data = c.last();
  assert.deepEqual(data.mine.error, {kind: 'unreachable', message: 'Jira answered HTTP 500.'});
  assert.equal(data.mine.issues.length, 7, 'the last good issues stay');
  const M = model();
  const now = START + 2 * 60 * 1000;
  assert.deepEqual(M.paneState(data.mine, now), {kind: 'ready', stale: true, note: 'Last updated 2 min ago · Jira answered HTTP 500.', reason: 'unreachable'});
  const f = M.freshness(data.mine, null, now);
  assert.deepEqual([f.kind, f.label, f.short], ['stale', 'Updated 2 min ago', '2 min ago']);
  const reads = () => gets(c).filter(u => u === searchUrl(MINE)).length;
  const tries = reads();
  await c.advance(10 * 1000);
  assert.equal(reads(), tries, 'no retry within 15 seconds');
  failing = false;
  assert.deepEqual(await c.command('refresh', {}), {ok: true});
  await c.settle();
  assert.equal(reads(), tries + 1);
  assert.equal(c.last().mine.error, null);
  assert.deepEqual(await c.command('refresh', {}), {ok: false}, 'at most every 15 seconds');
});

test('after a restart the last lists show at once, stale until Jira answers', async () => {
  const storage = {};
  const first = start({respond: jira(), storage});
  await first.settle();
  await first.command('watch', {id: 'a', query: 'reported'});
  await first.settle();
  const later = START + 60 * 60 * 1000;
  const second = loadConnector('jira', {connections, storage, start: later, respond: () => new Promise(() => {})});
  const data = second.emitted[0];
  assert.equal(data.mine.issues.length, 7);
  assert.equal(data.mine.at, START);
  assert.equal(data.queries.reported.issues.length, 2);
  assert.equal(data.server.title, 'Example Engineering');
  const M = model();
  assert.equal(M.paneState(data.mine, later).stale, true);
  assert.equal(M.freshness(data.mine, data.queries.reported, later).label, 'Updated 1 hour ago');
});

test('without a connection nothing is read', async () => {
  const c = loadConnector('jira', {connections: [], start: START});
  await c.settle();
  assert.equal(c.requests.length, 0);
  assert.equal(c.last().connected, false);
  assert.deepEqual(await c.command('boards', {}), {ok: false, error: 'No Jira site is chosen.'});
});

test('My work groups by status, moving work first, overdue and urgent issues on top', () => {
  const M = model();
  const issues = sample('jira', 'search-mine.json').issues;
  // The connector's shape, from a real run of it.
  const c = start({respond: jira()});
  return c.settle().then(() => {
    const mine = c.last().mine;
    const groups = M.groups(mine.issues, {today: TODAY, now: START, site: SITE});
    assert.deepEqual(groups.map(g => [g.name, g.label, g.count]), [['In Progress', 'In progress', 2], ['In Review', 'In progress', 1], ['To Do', 'To do', 3], ['Backlog', 'To do', 1]]);
    const todo = groups[2].rows;
    assert.deepEqual(todo.map(r => r.key), ['XYZ-51', 'ABC-131', 'XYZ-42'], 'due today, then by priority');
    const [bug, retry] = groups[0].rows;
    assert.deepEqual([bug.key, bug.due, bug.dueTone, bug.priorityTone, bug.typeTone, bug.updated, bug.url],
      ['ABC-123', 'Overdue · 2 days', 'overdue', 'top', 'bug', '19 min ago', SITE + '/browse/ABC-123']);
    assert.deepEqual([retry.due, retry.dueTone], ['Due tomorrow', 'soon']);
    assert.equal(groups[3].rows[0].typeTone, 'epic');
    assert.equal(todo[1].typeTone, 'subtask');
    assert.deepEqual(M.stats(mine, TODAY), [
      {text: '7 assigned', tone: ''}, {text: '1 overdue', tone: 'overdue'}, {text: '2 due this week', tone: 'soon'}, {text: '3 in progress', tone: ''}]);
    assert.equal(issues.length, 7);
  });
});

test('due dates, ages, priorities and settings read as people say them', () => {
  const M = model();
  assert.deepEqual(M.dueLabel('2026-11-26', TODAY), {text: 'Overdue · 1 day', tone: 'overdue'});
  assert.deepEqual(M.dueLabel('2026-11-27', TODAY), {text: 'Due today', tone: 'soon'});
  assert.deepEqual(M.dueLabel('2026-12-01', TODAY), {text: 'Due Tue', tone: ''});
  assert.deepEqual(M.dueLabel('2026-12-10', TODAY), {text: 'Due Dec 10', tone: ''});
  assert.deepEqual(M.dueLabel('2027-01-04', TODAY), {text: 'Due Jan 4, 2027', tone: ''});
  assert.deepEqual(M.dueLabel('', TODAY), {text: '', tone: ''});
  assert.equal(M.updatedLabel(START - 3 * 3600e3, START, TODAY), '3 h ago');
  assert.equal(M.updatedLabel(START - 20 * 86400e3, START, TODAY), 'Nov 7');
  assert.equal(M.priority('Blocker').tone, 'top');
  assert.deepEqual(M.priority('P2 - Urgent'), {label: 'P2 - Urgent', rank: 2.5, tone: 'medium', glyph: '•'}, 'a custom priority shows as text');
  assert.equal(M.typeTone({type: 'Feature', level: 0}), 'other');
  assert.equal(M.typeTone({type: 'Initiative', level: 2}), 'epic');

  assert.deepEqual(M.settings({}), {second: 'reported', board: '', jql: '', jqlTitle: '', first: 'mine', appearance: 'auto'});
  assert.equal(M.settings({appearance: 'sepia'}).appearance, 'auto');
  assert.equal(M.mode(M.settings({}), {mode: 'light'}), 'light');
  assert.equal(M.mode(M.settings({}), {mode: 'dark'}), 'dark');
  assert.equal(M.mode(M.settings({}), undefined), 'dark');
  assert.equal(M.mode(M.settings({appearance: 'light'}), {mode: 'dark'}), 'light');
  assert.equal(M.mode(M.settings({appearance: 'dark'}), {mode: 'light'}), 'dark');
  assert.deepEqual(M.query(M.settings({second: 'sprint'})), {query: '', need: 'board'});
  assert.deepEqual(M.query(M.settings({second: 'sprint', board: '84'})), {query: 'sprint:84', need: ''});
  assert.deepEqual(M.query(M.settings({second: 'jql', jql: '  '})), {query: '', need: 'jql'});
  assert.deepEqual(M.query(M.settings({second: 'jql', jql: ' project = ABC '})), {query: 'jql:project = ABC', need: ''});
  assert.deepEqual(M.query(M.settings({second: 'none'})), {query: '', need: ''});
  assert.equal(M.title(M.settings({second: 'jql', jqlTitle: 'Team bugs'})), 'Team bugs');
  assert.equal(M.title(M.settings({second: 'jql'})), 'Custom search');
});

test('rows open only a real issue key on the site, from the tap itself', () => {
  const M = model();
  assert.equal(M.browseUrl(SITE, 'ABC-123'), SITE + '/browse/ABC-123');
  for (const key of ['abc-1', 'ABC-1/../../x', '../ABC-1', 'ABC-', 'ABC-1?x', '']) assert.equal(M.browseUrl(SITE, key), '', key);
  for (const site of ['', 'javascript:alert(1)', 'https://a.atlassian.net/evil', 'https://user@a.atlassian.net']) assert.equal(M.browseUrl(site, 'ABC-1'), '', site);
  // The tap handler calls openLink before anything awaits, so Dashledge sees the tap.
  const view = readFileSync(join(pluginDir('jira'), 'view/view.js'), 'utf8');
  const handler = view.slice(view.indexOf("document.addEventListener('click'"));
  assert.match(handler, /^document\.addEventListener\('click', event => \{\n\s+const target = [^\n]+\n\s+if \(!target\) return;\n[^\n]*\n\s+if \(target\.classList\.contains\('open'\)\) \{\n\s+if \(target\.dataset\.url\) D\.openLink\(target\.dataset\.url\)/);
  assert.ok(!/fetch\(|XMLHttpRequest|innerHTML\s*=(?!\s*markup)/.test(view.replace("t.innerHTML = markup.trim()", '')), 'no network and no HTML from data');
});
