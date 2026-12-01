// Jira: the issues assigned to you that aren't done, and one more list per placement, from one
// Jira Cloud site (REST API v3 and the Agile API 1.0).
//
// Dashledge adds the email and API token (Basic auth) to every request to the site, so this
// file never sees them. Every request is a GET; nothing in Jira changes:
//   rest/api/3/serverInfo                        the site's title, every 30 minutes
//   rest/api/3/search/jql                        My work, and each list a placement asked for,
//                                                every 2 minutes (the current search API; the
//                                                old rest/api/3/search was retired in 2025)
//   rest/agile/1.0/board?type=scrum              the Scrum boards, for the board setting, page by
//                                                page up to 64
//   rest/agile/1.0/board/{id}/sprint?state=active a board's active sprint
//
// Placement settings reach only the view, so each view leases the list it wants with `watch`
// ({id, query}: reported, watching, sprint:<board>, or jql:<text>). One search runs per
// distinct list, however many placements share it, and a list nobody renews is forgotten.
// The view gets {connected, site, server, mine, queries: {<query>: …}}. Each list keeps its
// last good issues and says when it was read and why the latest read failed, if it did.

const EVERY = 2 * 60 * 1000;
const SERVER_EVERY = 30 * 60 * 1000;
const BOARDS_EVERY = 10 * 60 * 1000;
const LEASE = 5 * 60 * 1000;
const FORGET = 15 * 60 * 1000;
const MAX_QUERIES = 8;
const MAX_ISSUES = 100;
const MAX_JQL = 500;
const MAX_BOARDS = 64;            // the most choices the board setting offers
const BOARDS_PAGE = 50;
const REFRESH_HOLD = 15 * 1000;
const TICK = 1000;
const FIELDS = 'summary,status,issuetype,priority,duedate,updated';
const OPEN = 'statusCategory != Done ORDER BY updated DESC';
const MINE = 'assignee = currentUser() AND ' + OPEN;

const connection = dashledge.connection;
const base = connection ? connection.address : '';
// The site's origin, for links to issues. The view builds https://<site>/browse/<KEY>.
const site = (String(base).match(/^https?:\/\/[^/?#@\s]+/i) || [''])[0].toLowerCase();

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const int = v => (Number.isInteger(v) && v > 0 ? v : null);

// Jira's timestamps end in +0000. JavaScriptCore, which runs this file in Dashledge, doesn't
// read an offset without its colon, so write it as +00:00 first.
function time(v) {
  if (typeof v !== 'string') return 0;
  const ms = Date.parse(v.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isFinite(ms) ? ms : 0;
}
const day = v => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');

// Why a read failed, for the view: `auth` (the email or token was refused), `forbidden` (the
// account may not read this), `jql` (Jira refused the search, with its reason), `rate` (Jira
// asked us to slow down), `missing` (no such route or board), `format` (not Jira's JSON, such
// as a sign-in page) or `unreachable`.
class ReadError extends Error {
  constructor(kind, message, wait = 0) { super(message); this.kind = kind; this.wait = wait; }
}
const problem = error => ({kind: error?.kind || 'unreachable', message: str(String(error?.message || error), 200)});

// Jira's own reason, from {errorMessages: [...], errors: {...}}.
async function reason(response) {
  try {
    const json = await response.json();
    const list = [...(Array.isArray(json?.errorMessages) ? json.errorMessages : []), ...Object.values(json?.errors || {})];
    return str(list.find(t => typeof t === 'string' && t.trim()) || '', 200).trim();
  } catch {
    return '';
  }
}

async function get(path) {
  let response;
  try {
    response = await fetch(base + path, {headers: {accept: 'application/json'}});
  } catch (error) {
    throw new ReadError('unreachable', 'Jira didn’t answer. ' + str(String(error?.message || error), 120));
  }
  if (response.status === 401) {
    throw new ReadError('auth', 'Jira refused the email or API token (HTTP 401). API tokens expire: make a new one if it’s old.');
  }
  // 403 is a signed-in account without permission (or Jira holding sign-ins after failures),
  // not a bad token: a new token wouldn't help, so the view offers Retry, not the connection.
  if (response.status === 403) {
    throw new ReadError('forbidden', 'Jira says this account doesn’t have permission to read this (HTTP 403). Ask a Jira admin, or try again later.');
  }
  if (response.status === 429) {
    const seconds = Number(response.headers.get('retry-after'));
    throw new ReadError('rate', 'Jira asked to slow down. Trying again shortly.', Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 900) * 1000 : 0);
  }
  if (response.status === 400) throw new ReadError('jql', (await reason(response)) || 'Jira refused the search (HTTP 400).');
  if (response.status === 404) throw new ReadError('missing', (await reason(response)) || 'Jira has no such page (HTTP 404).');
  if (!response.ok) throw new ReadError('unreachable', 'Jira answered HTTP ' + response.status + '.');
  try {
    return await response.json();
  } catch {
    throw new ReadError('format', 'The Jira site answered with something that isn’t Jira’s API. Check the address.');
  }
}

// What the view needs about one issue.
function issue(raw) {
  const f = raw.fields || {};
  const category = str(f.status?.statusCategory?.key, 20);
  return {
    key: str(raw.key, 40),
    summary: str(f.summary, 240) || '(No summary)',
    status: str(f.status?.name, 60) || 'Unknown',
    category: ['new', 'indeterminate', 'done'].includes(category) ? category : 'new',
    color: str(f.status?.statusCategory?.colorName, 30),
    type: str(f.issuetype?.name, 40),
    subtask: f.issuetype?.subtask === true,
    level: Number.isInteger(f.issuetype?.hierarchyLevel) ? f.issuetype.hierarchyLevel : 0,
    priority: str(f.priority?.name, 30),
    due: day(f.duedate),
    updated: time(f.updated),
  };
}

// Up to MAX_ISSUES issues, following nextPageToken. `more` says Jira has others past that.
async function search(jql) {
  const issues = [];
  let token = '', more = false;
  for (let page = 0; page < 5; page++) {
    const json = await get('rest/api/3/search/jql?jql=' + encodeURIComponent(jql) + '&fields=' + FIELDS
      + '&maxResults=' + (MAX_ISSUES - issues.length) + (token ? '&nextPageToken=' + encodeURIComponent(token) : ''));
    if (!json || !Array.isArray(json.issues)) throw new ReadError('format', 'Jira sent search results this widget doesn’t understand.');
    for (const raw of json.issues) if (raw && typeof raw === 'object' && typeof raw.key === 'string') issues.push(issue(raw));
    token = typeof json.nextPageToken === 'string' ? json.nextPageToken : '';
    more = json.isLast === false && Boolean(token);
    if (!more || issues.length >= MAX_ISSUES) break;
  }
  return {issues: issues.slice(0, MAX_ISSUES), more};
}

// A query key from a view, checked: reported, watching, sprint:<board id> or jql:<text>.
function parseQuery(query) {
  const q = typeof query === 'string' ? query : '';
  if (q === 'reported' || q === 'watching') return q;
  if (/^sprint:\d{1,12}$/.test(q)) return q;
  if (q.startsWith('jql:')) {
    const jql = q.slice(4).trim();
    // eslint-disable-next-line no-control-regex
    if (jql && jql.length <= MAX_JQL && !/[\u0000-\u001f\u007f]/.test(jql)) return 'jql:' + jql;
  }
  return '';
}

// A board's active sprint (or sprints, when it runs several), then every issue in it.
async function sprint(board) {
  let json;
  try {
    json = await get('rest/agile/1.0/board/' + board + '/sprint?state=active&maxResults=10');
  } catch (error) {
    // Not an outage: the site has no Jira Software (404), or the board has no sprints (400,
    // a Kanban board). The view says so instead of showing an error.
    if (error.kind === 'missing') return {issues: [], more: false, sprint: null, none: 'Jira can’t find that board, or this site has no boards.'};
    if (error.kind === 'jql') return {issues: [], more: false, sprint: null, none: 'That board doesn’t use sprints. Choose a Scrum board.'};
    throw error;
  }
  const active = (Array.isArray(json?.values) ? json.values : []).filter(s => s && int(s.id) && s.state === 'active');
  if (!active.length) return {issues: [], more: false, sprint: null, none: 'The board has no active sprint right now.'};
  const first = active[0];
  const found = await search('sprint in (' + active.map(s => s.id).join(',') + ') ORDER BY Rank ASC');
  return {
    ...found, none: '',
    sprint: {
      id: first.id, name: str(first.name, 80) || 'Sprint ' + first.id, others: active.length - 1,
      start: time(first.startDate), end: time(first.endDate), goal: str(first.goal, 200),
    },
  };
}

const readQuery = key => {
  if (key === 'mine') return search(MINE);
  if (key === 'reported') return search('reporter = currentUser() AND ' + OPEN);
  if (key === 'watching') return search('watcher = currentUser() AND ' + OPEN);
  if (key.startsWith('sprint:')) return sprint(key.slice(7));
  return search(key.slice(4));
};

// After `failures` failures in a row: 15 s, 30 s, 1, 2, then 5 minutes, or what Jira asked.
const retryDelay = (failures, wait) => Math.max(wait || 0, [15, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1] * 1000);

const section = () => ({at: 0, error: null, failures: 0, next: 0, busy: false, issues: [], more: false, sprint: null, none: '', asked: 0});
const state = {
  server: {at: 0, error: null, failures: 0, next: 0, busy: false, title: ''},
  lists: new Map([['mine', section()]]),
};
const leases = new Map();
let boards = {at: 0, list: null, error: null};
let refreshedAt = -Infinity;

// The last good lists, shown after a restart until Jira answers, marked stale by their age.
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  if (saved.server) Object.assign(state.server, {title: str(saved.server.title, 80), at: Number(saved.server.at) || 0});
  for (const [key, s] of Object.entries(saved.lists || {})) {
    if ((key !== 'mine' && !parseQuery(key)) || !s || !Array.isArray(s.issues)) continue;
    // A remembered list waits for a lease like any other; it's forgotten if none comes.
    state.lists.set(key, Object.assign(section(), {issues: s.issues.slice(0, MAX_ISSUES), more: s.more === true,
      sprint: s.sprint || null, none: str(s.none, 200), at: Number(s.at) || 0, asked: Date.now()}));
  }
}

function snapshot() {
  const queries = {};
  for (const [key, s] of state.lists) {
    if (key === 'mine') continue;
    queries[key] = {issues: s.issues, more: s.more, sprint: s.sprint, none: s.none, at: s.at, error: s.error};
  }
  const mine = state.lists.get('mine');
  return {
    connected: Boolean(connection),
    site,
    server: {title: state.server.title, at: state.server.at, error: state.server.error},
    mine: {issues: mine.issues, more: mine.more, at: mine.at, error: mine.error},
    queries,
  };
}

const publish = () => dashledge.emit(snapshot());

function remember() {
  const lists = {};
  for (const [key, s] of state.lists) {
    if (s.at) lists[key] = {issues: s.issues, more: s.more, sprint: s.sprint, none: s.none, at: s.at};
  }
  try {
    dashledge.storage.set('last', {server: {title: state.server.title, at: state.server.at}, lists});
  } catch (error) {
    console.warn('storage: ' + str(String(error?.message || error), 120));
  }
}

// The site's own title, unless it's Jira's default, so the name falls back to the site's host.
async function readServer() {
  const json = await get('rest/api/3/serverInfo');
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new ReadError('format', 'Jira sent server details this widget doesn’t understand.');
  const title = str(json.serverTitle, 80).trim();
  state.server.title = /^jira$/i.test(title) ? '' : title;
}

async function read(key) {
  const s = key === 'server' ? state.server : state.lists.get(key);
  if (!s) return;
  s.busy = true;
  try {
    if (key === 'server') await readServer();
    else Object.assign(s, await readQuery(key));
    Object.assign(s, {at: Date.now(), error: null, failures: 0, next: Date.now() + (key === 'server' ? SERVER_EVERY : EVERY)});
    remember();
  } catch (error) {
    // Keep the last good issues: the view shows them as stale, with their age and the reason.
    s.failures += 1;
    Object.assign(s, {error: problem(error), next: Date.now() + retryDelay(s.failures, error?.wait)});
  } finally {
    s.busy = false;
    publish();
  }
}

// Which lists some view still wants. A list without a lease for a while is dropped.
function tidy(now) {
  for (const [id, lease] of leases) if (lease.until <= now) leases.delete(id);
  const wanted = new Set([...leases.values()].map(l => l.key));
  let dropped = false;
  for (const [key, s] of state.lists) {
    if (key === 'mine') continue;
    if (wanted.has(key)) s.asked = now;
    else if (now - s.asked >= FORGET) { state.lists.delete(key); dropped = true; }
  }
  if (dropped) { remember(); publish(); }
  return wanted;
}

function due() {
  if (!connection) return;
  const now = Date.now();
  const wanted = tidy(now);
  if (!state.server.busy && state.server.next <= now) read('server');
  for (const [key, s] of state.lists) {
    if ((key === 'mine' || wanted.has(key)) && !s.busy && s.next <= now) read(key);
  }
}

// watch: the list a view shows beside My work, renewed every two minutes. An empty query
// ends the view's lease. At most MAX_QUERIES different lists run at once.
dashledge.onCommand('watch', (args = {}) => {
  const id = str(String(args?.id ?? ''), 40);
  if (!id) return {ok: false, error: 'watch needs an id'};
  const key = parseQuery(args?.query);
  if (!key) { leases.delete(id); return {ok: true, query: ''}; }
  const others = new Set([...leases].filter(([lid]) => lid !== id).map(([, l]) => l.key));
  if (!others.has(key) && others.size >= MAX_QUERIES) return {ok: false, error: 'Too many different lists at once. Use fewer searches across placements.'};
  leases.set(id, {key, until: Date.now() + LEASE});
  if (!state.lists.has(key)) { state.lists.set(key, Object.assign(section(), {asked: Date.now()})); publish(); }
  due();
  return {ok: true, query: key};
});

// boards: the Scrum boards, for the view to offer in the board setting. Cached 10 minutes.
// Jira pages them 50 at a time: follow startAt until isLast, up to the 64 a setting offers.
async function readBoards() {
  const list = [];
  for (let startAt = 0, page = 0; list.length < MAX_BOARDS && page < 4; page++) {
    const json = await get('rest/agile/1.0/board?type=scrum&startAt=' + startAt + '&maxResults=' + BOARDS_PAGE + '&orderBy=name');
    const values = Array.isArray(json?.values) ? json.values : [];
    for (const b of values) {
      if (!b || !int(b.id) || list.some(x => x.id === b.id)) continue;
      list.push({id: b.id, name: str(b.name, 80) || 'Board ' + b.id, project: str(b.location?.projectKey, 20) || str(b.location?.displayName, 60)});
    }
    // Some Jira versions leave out isLast: a short page is the last one too.
    if (json?.isLast !== false || !values.length) break;
    startAt += values.length;
  }
  return list.slice(0, MAX_BOARDS);
}
dashledge.onCommand('boards', async () => {
  if (!connection) return {ok: false, error: 'No Jira site is chosen.'};
  if (boards.list && Date.now() - boards.at < BOARDS_EVERY) return {ok: true, boards: boards.list};
  try {
    const list = await readBoards();
    boards = {at: Date.now(), list, error: null};
    return {ok: true, boards: list};
  } catch (error) {
    // A site without Jira Software has no boards to offer: not a failure worth an alarm.
    if (error.kind === 'missing') { boards = {at: Date.now(), list: [], error: null}; return {ok: true, boards: []}; }
    return {ok: false, error: problem(error).message};
  }
});

// refresh: Retry. Reads everything now, forgetting the backoff; at most every 15 seconds.
dashledge.onCommand('refresh', () => {
  const now = Date.now();
  if (now - refreshedAt < REFRESH_HOLD) return {ok: false};
  refreshedAt = now;
  for (const s of [state.server, ...state.lists.values()]) if (!s.busy) { s.next = 0; s.failures = 0; }
  due();
  return {ok: Boolean(connection)};
});

publish();
due();
setInterval(due, TICK);
