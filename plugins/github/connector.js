// GitHub: pull requests that need you, and Actions runs that are going or just failed, from
// one to four GitHub accounts (github.com or GitHub Enterprise Server).
//
// Dashledge adds each connection's token, so this file never sees it. Every request names
// its connection ({connection: i}), because several fine-grained tokens all live at
// https://api.github.com/. Everything here only reads:
//   POST graphql            the pull request searches (a GraphQL query, never a mutation)
//   GET  user, user/orgs    who the token is, and its organizations, every 30 minutes
//   GET  user/repos         the most recently pushed repositories, every 10 minutes
//   GET  repos/…/actions/runs   each repository's latest runs (30 s while one runs, else
//                           3 min) and its failures in the window asked for (every 5 min)
//   GET  notifications      how many are unread, no more often than GitHub's X-Poll-Interval
//
// Polite by design: requests go one at a time per connection, REST reads send the last
// ETag so an unchanged reply is a free 304, and a rate-limit reply holds that connection
// until GitHub's reset time. Nothing is read while no view is watching.
//
// Settings reach only views, so each view sends `watch` with what it wants (owners, the
// failure window, repositories you only contribute to) every two minutes. The connector
// reads the union of what live watches ask for and forgets a watch after five minutes.

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const EVERY = {account: 30 * MINUTE, prs: MINUTE, repos: 10 * MINUTE, runsActive: 30 * SECOND, runsIdle: 3 * MINUTE, failures: 5 * MINUTE, notifications: MINUTE};
const LEASE = 5 * MINUTE;
const REPO_LIMIT = 10;          // the most recently pushed repositories whose runs are read
const REPOS_PAGE = 30;
const RUNS_PAGE = 20;
const SEARCH_FIRST = 25;
const LOW_REMAINING = 100;      // below this, only pull requests are read until the reset
const CACHE_MAX = 120;
const TICK = SECOND;
const HOURS = [6, 24, 72, 168];
const ACTIVE = new Set(['queued', 'in_progress', 'waiting', 'requested', 'pending']);

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const int = v => (Number.isInteger(v) && v > 0 ? v : null);
const time = v => { const t = typeof v === 'string' ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : 0; };
const login = v => (typeof v === 'string' && /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})(?:\[bot\])?$/.test(v) ? v : '');
const repoName = v => (typeof v === 'string' && /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/.test(v) && !/(^|\/)\.\.?$/.test(v) ? v : '');

// ---- Connections -------------------------------------------------------------------------

// GitHub.com's API lives at api.github.com; Enterprise Server's under /api/v3/ and
// /api/graphql on the server's own origin, which is also where its pages are.
function endpoints(connection) {
  const address = connection.address.endsWith('/') ? connection.address : connection.address + '/';
  // No URL parser is promised in a connector, so the host comes from the text.
  const host = (address.match(/^https?:\/\/([^/?#]+)/i)?.[1] || '').toLowerCase();
  const cloud = host === 'api.github.com' || (connection.type !== 'enterprise' && host.endsWith('.github.com'));
  return cloud
    ? {kind: 'github', host: 'github.com', rest: address, graphql: address + 'graphql', web: 'https://github.com/'}
    : {kind: 'enterprise', host, rest: address + 'api/v3/', graphql: address + 'api/graphql', web: address};
}

const section = () => ({at: 0, error: null, failures: 0, next: 0});
const accounts = (dashledge.connections || []).map((connection, i) => Object.assign(endpoints(connection), {
  i, address: connection.address, type: str(connection.type, 40),
  login: '', orgs: [], sso: [], hold: 0, low: false, busy: false,
  account: section(), prs: Object.assign(section(), {review: [], mine: [], assigned: null}),
  repos: Object.assign(section(), {list: [], contributed: false}),
  notifications: Object.assign(section(), {count: null, more: false, unavailable: '', poll: EVERY.notifications}),
  runs: new Map(),               // full name → {latest, failures, latestAt, failuresAt, error, nextLatest, nextFailures}
  cache: new Map(),              // url → {etag, json}
}));

// ---- Watches -----------------------------------------------------------------------------

const leases = new Map();
function wanted(now = Date.now()) {
  for (const [id, l] of leases) if (l.until <= now) leases.delete(id);
  const all = [...leases.values()];
  const owners = all.some(l => l.owners === '*') ? '*' : new Set(all.flatMap(l => (l.owners === '*' ? [] : [...l.owners])));
  return {
    watching: all.length > 0,
    owners,
    contributed: all.some(l => l.contributed),
    hours: all.reduce((h, l) => Math.max(h, l.hours), 0) || 24,
  };
}
// An owner as a view's setting names it: host and login, so two servers' "octo-org" differ.
const ownerKey = (a, owner) => a.host + '/' + owner;
const ownerWanted = (w, a, owner) => w.owners === '*' || w.owners.has(ownerKey(a, owner));

// ---- Requests ----------------------------------------------------------------------------

// Why a read failed, for the view: auth (the token was refused), sso (an organization needs
// the token authorized), forbidden (the token lacks a permission), rate (rate limited; it
// says until when), missing (404), format (not GitHub's JSON) or unreachable.
class ReadError extends Error {
  constructor(kind, message, until = 0) { super(message); this.kind = kind; this.until = until; }
}
const problem = e => ({kind: e?.kind || 'unreachable', message: str(String(e?.message || e), 200), ...(e?.until ? {until: e.until} : {})});

const header = (r, name) => { try { return r.headers.get(name); } catch { return null; } };

// Read what GitHub says about the rate limit from any reply.
function noteRate(a, r) {
  const remaining = Number(header(r, 'x-ratelimit-remaining'));
  const reset = Number(header(r, 'x-ratelimit-reset')) * SECOND;
  if (header(r, 'x-ratelimit-remaining') !== null && Number.isFinite(remaining)) {
    a.low = remaining < LOW_REMAINING && reset > Date.now();
    a.lowUntil = a.low ? reset : 0;
  }
}

async function refusal(a, r) {
  let message = '';
  try { message = str((await r.json())?.message, 160); } catch { message = ''; }
  const now = Date.now();
  const retry = Number(header(r, 'retry-after'));
  const remaining = header(r, 'x-ratelimit-remaining');
  const reset = Number(header(r, 'x-ratelimit-reset')) * SECOND;
  if ((r.status === 403 || r.status === 429) && (remaining === '0' || Number.isFinite(retry) && retry > 0 || /rate limit/i.test(message))) {
    const until = remaining === '0' && reset > now ? reset : now + (Number.isFinite(retry) && retry > 0 ? retry * SECOND : MINUTE);
    a.hold = Math.max(a.hold, until);
    return new ReadError('rate', 'GitHub’s rate limit was reached. Reading again at its reset.', until);
  }
  if (r.status === 401) return new ReadError('auth', 'GitHub refused the token (HTTP 401). It may have expired or been revoked.');
  if (r.status === 403 && header(r, 'x-github-sso')) return new ReadError('sso', 'An organization needs this token authorized for single sign-on.');
  if (r.status === 403) return new ReadError('forbidden', 'The token can’t read this' + (message ? ': ' + message : '.'));
  if (r.status === 404) return new ReadError('missing', 'GitHub answered 404: gone, or not visible to this token.');
  return new ReadError('unreachable', 'GitHub answered HTTP ' + r.status + '.');
}

const HEADERS = {accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28'};

// A REST read with the last ETag: a 304 reuses the stored reply and costs nothing.
async function get(a, path) {
  const url = a.rest + path;
  const cached = a.cache.get(url);
  const headers = Object.assign({}, HEADERS, cached?.etag ? {'if-none-match': cached.etag} : {});
  let r;
  try {
    r = await fetch(url, {headers, connection: a.i});
  } catch (error) {
    throw new ReadError('unreachable', 'GitHub didn’t answer. ' + str(String(error?.message || error), 120));
  }
  noteRate(a, r);
  if (r.status === 304 && cached) {
    a.cache.delete(url); a.cache.set(url, cached);
    return {json: cached.json, response: r, fresh: false};
  }
  if (!r.ok) throw await refusal(a, r);
  let json;
  try { json = await r.json(); } catch { throw new ReadError('format', 'The address answered with something that isn’t GitHub’s API. Check it.'); }
  const etag = header(r, 'etag');
  if (etag) {
    a.cache.delete(url);
    a.cache.set(url, {etag, json});
    while (a.cache.size > CACHE_MAX) a.cache.delete(a.cache.keys().next().value);
  }
  return {json, response: r, fresh: true};
}

const PR_FIELDS = `
  id number title url isDraft createdAt updatedAt mergeable reviewDecision headRefName
  author { login }
  repository { nameWithOwner owner { login } isArchived }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }`;
const QUERY = `query DashledgeGitHub($review: String!, $mine: String!, $assigned: String!) {
  viewer { login }
  review: search(type: ISSUE, query: $review, first: ${SEARCH_FIRST}) { issueCount nodes { ... on PullRequest { ${PR_FIELDS} } } }
  mine: search(type: ISSUE, query: $mine, first: ${SEARCH_FIRST}) { issueCount nodes { ... on PullRequest { ${PR_FIELDS} } } }
  assigned: search(type: ISSUE, query: $assigned, first: 1) { issueCount }
  rateLimit { cost remaining resetAt }
}`;
const VARIABLES = {
  review: 'is:open is:pr review-requested:@me archived:false sort:updated-desc',
  mine: 'is:open is:pr author:@me archived:false sort:updated-desc',
  assigned: 'is:open is:issue assignee:@me archived:false',
};

// GraphQL answers 200 with `errors` beside partial `data`: an organization behind SAML
// single sign-on drops out with a FORBIDDEN error and the rest still arrives.
async function graphql(a) {
  let r;
  try {
    r = await fetch(a.graphql, {method: 'POST', headers: Object.assign({}, HEADERS, {'content-type': 'application/json'}), body: JSON.stringify({query: QUERY, variables: VARIABLES}), connection: a.i});
  } catch (error) {
    throw new ReadError('unreachable', 'GitHub didn’t answer. ' + str(String(error?.message || error), 120));
  }
  if (!r.ok) throw await refusal(a, r);
  let json;
  try { json = await r.json(); } catch { throw new ReadError('format', 'The address answered with something that isn’t GitHub’s API. Check it.'); }
  const errors = Array.isArray(json?.errors) ? json.errors : [];
  if (errors.some(e => e?.type === 'RATE_LIMITED')) {
    const until = Date.now() + 5 * MINUTE;
    a.hold = Math.max(a.hold, until);
    throw new ReadError('rate', 'GitHub’s rate limit was reached. Reading again at its reset.', until);
  }
  if (!json || typeof json.data !== 'object' || json.data === null) {
    throw new ReadError('format', errors.length ? 'GitHub said: ' + str(errors[0]?.message, 160) : 'GitHub sent pull requests this widget doesn’t understand.');
  }
  const sso = errors.filter(e => /SAML|single sign-on|SSO/i.test(String(e?.message || ''))).length > 0;
  return {data: json.data, sso, other: errors.filter(e => !/SAML|single sign-on|SSO/i.test(String(e?.message || ''))).map(e => str(e?.message, 160))};
}

// ---- Parsing -----------------------------------------------------------------------------

const CHECKS = new Set(['SUCCESS', 'FAILURE', 'ERROR', 'PENDING', 'EXPECTED']);
const MERGEABLE = new Set(['MERGEABLE', 'CONFLICTING', 'UNKNOWN']);
const REVIEW = new Set(['APPROVED', 'CHANGES_REQUESTED', 'REVIEW_REQUIRED']);

function pull(a, node) {
  const url = str(node?.url, 300);
  const repo = repoName(node?.repository?.nameWithOwner);
  if (!url.startsWith(a.web) && !url.startsWith('https://github.com/') || !repo || !int(node.number)) return null;
  const rollup = node.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state;
  const owner = login(node.repository?.owner?.login) || repo.split('/')[0];
  return {
    key: url, url, number: node.number, title: str(node.title, 200) || 'Untitled', repo, owner, ownerKey: ownerKey(a, owner),
    author: login(node.author?.login), draft: node.isDraft === true,
    mergeable: MERGEABLE.has(node.mergeable) ? node.mergeable : 'UNKNOWN',
    review: REVIEW.has(node.reviewDecision) ? node.reviewDecision : '',
    checks: CHECKS.has(rollup) ? rollup : '',
    branch: str(node.headRefName, 120), createdAt: time(node.createdAt), updatedAt: time(node.updatedAt), account: a.i,
  };
}
const pulls = (a, search) => (Array.isArray(search?.nodes) ? search.nodes : [])
  .filter(n => n && n.repository?.isArchived !== true).map(n => pull(a, n)).filter(Boolean);

function run(a, w) {
  const url = str(w?.html_url, 300);
  const repo = repoName(w?.repository?.full_name);
  if (!int(w?.id) || !repo || !url.startsWith(a.web) && !url.startsWith('https://github.com/')) return null;
  const owner = login(w.repository?.owner?.login) || repo.split('/')[0];
  return {
    key: url, url, id: w.id, repo, owner, ownerKey: ownerKey(a, owner),
    workflow: str(w.name, 120) || 'Workflow', workflowId: int(w.workflow_id) ?? 0, title: str(w.display_title, 200),
    branch: str(w.head_branch, 120), event: str(w.event, 40), actor: login(w.actor?.login),
    status: str(w.status, 20), conclusion: str(w.conclusion, 20), number: int(w.run_number) ?? 0, attempt: int(w.run_attempt) ?? 1,
    createdAt: time(w.created_at), startedAt: time(w.run_started_at) || time(w.created_at), updatedAt: time(w.updated_at), account: a.i,
  };
}
const runs = (a, json) => {
  if (!json || !Array.isArray(json.workflow_runs)) throw new ReadError('format', 'GitHub sent runs this widget doesn’t understand.');
  return json.workflow_runs.map(w => run(a, w)).filter(Boolean);
};

// ---- Readers -----------------------------------------------------------------------------

// The day the failure window starts, so the URL (and its ETag) stays the same all day.
function since(hours, now) { return new Date(now - hours * HOUR).toISOString().slice(0, 10); }

const readers = {
  async account(a) {
    const {json} = await get(a, 'user');
    if (!json || typeof json !== 'object' || !login(json.login)) throw new ReadError('format', 'GitHub sent an account this widget doesn’t understand.');
    a.login = login(json.login);
    // A fine-grained token may not list organizations: that isn't a failure.
    try {
      const orgs = (await get(a, 'user/orgs?per_page=100')).json;
      a.orgs = Array.isArray(orgs) ? orgs.map(o => login(o?.login)).filter(Boolean).slice(0, 60) : [];
    } catch (error) {
      if (error.kind === 'rate' || error.kind === 'unreachable') throw error;
      a.orgs = [];
    }
    return EVERY.account;
  },
  async prs(a) {
    const {data, sso, other} = await graphql(a);
    if (login(data.viewer?.login)) a.login = login(data.viewer.login);
    a.prs.review = pulls(a, data.review);
    a.prs.mine = pulls(a, data.mine);
    a.prs.reviewTotal = Number.isInteger(data.review?.issueCount) ? data.review.issueCount : a.prs.review.length;
    a.prs.mineTotal = Number.isInteger(data.mine?.issueCount) ? data.mine.issueCount : a.prs.mine.length;
    a.prs.assigned = Number.isInteger(data.assigned?.issueCount) ? data.assigned.issueCount : null;
    a.sso = sso ? ['graphql'] : [];
    a.prs.note = other.length ? other[0] : '';
    return EVERY.prs;
  },
  async notifications(a) {
    const {json, response} = await get(a, 'notifications?per_page=50');
    if (!Array.isArray(json)) throw new ReadError('format', 'GitHub sent notifications this widget doesn’t understand.');
    a.notifications.count = json.filter(n => n && n.unread !== false).length;
    a.notifications.more = json.length >= 50;
    a.notifications.unavailable = '';
    const poll = Number(header(response, 'x-poll-interval'));
    a.notifications.poll = Number.isFinite(poll) && poll > 0 ? Math.max(EVERY.notifications, poll * SECOND) : EVERY.notifications;
    return a.notifications.poll;
  },
  async repos(a, w) {
    const affiliation = 'owner,organization_member' + (w.contributed ? ',collaborator' : '');
    const {json} = await get(a, 'user/repos?sort=pushed&per_page=' + REPOS_PAGE + '&affiliation=' + affiliation);
    if (!Array.isArray(json)) throw new ReadError('format', 'GitHub sent repositories this widget doesn’t understand.');
    a.repos.list = json.filter(r => r && repoName(r.full_name) && r.archived !== true && r.disabled !== true)
      .map(r => ({repo: r.full_name, owner: login(r.owner?.login) || r.full_name.split('/')[0], pushedAt: time(r.pushed_at)}))
      .sort((x, y) => y.pushedAt - x.pushedAt);
    a.repos.contributed = w.contributed;
    return EVERY.repos;
  },
};

// The repositories whose runs are read: the most recently pushed of the owners asked for.
const chosen = (a, w) => a.repos.list.filter(r => ownerWanted(w, a, r.owner)).slice(0, REPO_LIMIT).map(r => r.repo);
const runState = (a, repo) => {
  if (!a.runs.has(repo)) a.runs.set(repo, {latest: [], failures: [], latestAt: 0, failuresAt: 0, error: null, failuresSince: '', nextLatest: 0, nextFailures: 0, fails: 0});
  return a.runs.get(repo);
};

async function readLatest(a, repo) {
  const s = runState(a, repo);
  try {
    s.latest = runs(a, (await get(a, 'repos/' + repo + '/actions/runs?per_page=' + RUNS_PAGE)).json);
    Object.assign(s, {latestAt: Date.now(), error: null, fails: 0});
    s.nextLatest = Date.now() + (s.latest.some(r => ACTIVE.has(r.status)) ? EVERY.runsActive : EVERY.runsIdle);
  } catch (error) {
    s.fails += 1;
    s.error = problem(error);
    s.nextLatest = Date.now() + (error.kind === 'missing' || error.kind === 'forbidden' ? HOUR : retryDelay(s.fails));
  }
}
async function readFailures(a, repo, w) {
  const s = runState(a, repo);
  const day = since(w.hours, Date.now());
  try {
    const list = runs(a, (await get(a, 'repos/' + repo + '/actions/runs?status=failure&created=%3E%3D' + day + '&per_page=' + RUNS_PAGE)).json);
    Object.assign(s, {failures: list, failuresAt: Date.now(), failuresSince: day, error: null, fails: 0, nextFailures: Date.now() + EVERY.failures});
  } catch (error) {
    s.fails += 1;
    s.error = problem(error);
    s.nextFailures = Date.now() + (error.kind === 'missing' || error.kind === 'forbidden' ? HOUR : retryDelay(s.fails));
  }
}

// After `failures` failures in a row: 15 s, 30 s, 1, 2, then 5 minutes.
const retryDelay = failures => [15, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1] * SECOND;

async function read(a, name, w) {
  const s = a[name];
  try {
    const every = await readers[name](a, w);
    Object.assign(s, {at: Date.now(), error: null, failures: 0, next: Date.now() + every});
  } catch (error) {
    s.failures += 1;
    s.error = problem(error);
    // A fine-grained token can't read notifications: say so once an hour, not every minute.
    if (name === 'notifications' && error.kind === 'forbidden') {
      Object.assign(s, {unavailable: 'Notifications need a classic token.', count: null, next: Date.now() + HOUR});
    } else {
      s.next = Date.now() + (error.kind === 'auth' ? 5 * MINUTE : retryDelay(s.failures));
    }
  }
}

// The next thing this connection should read, most important first, or null.
function nextJob(a, w, now) {
  if (a.hold > now) return null;
  if (a.account.next <= now) return () => read(a, 'account', w);
  if (a.prs.next <= now) return () => read(a, 'prs', w);
  // Close to the rate limit: only pull requests until the reset.
  if (a.low && (a.lowUntil || 0) > now) return null;
  if (a.account.error?.kind === 'auth') return null;
  if (a.notifications.next <= now) return () => read(a, 'notifications', w);
  if (a.repos.next <= now) return () => read(a, 'repos', w);
  if (!a.repos.at) return null;
  for (const repo of chosen(a, w)) {
    const s = runState(a, repo);
    if (s.nextLatest <= now) return () => readLatest(a, repo);
  }
  for (const repo of chosen(a, w)) {
    const s = runState(a, repo);
    if (s.nextFailures <= now) return () => readFailures(a, repo, w);
  }
  return null;
}

function due() {
  const now = Date.now();
  const w = wanted(now);
  if (!w.watching) return;
  for (const a of accounts) {
    if (a.busy) continue;
    const job = nextJob(a, w, now);
    if (!job) continue;
    a.busy = true;
    job().finally(() => {
      a.busy = false;
      remember();
      publish();
      // Requests go one after another, not all at once: GitHub penalizes bursts.
      due();
    });
  }
}

// ---- What the view gets ------------------------------------------------------------------

// A failure is fixed when a later run of the same workflow on the same branch succeeded.
function fixed(failure, latest) {
  return latest.some(r => r.workflowId === failure.workflowId && r.branch === failure.branch && r.createdAt > failure.createdAt && r.conclusion === 'success');
}

function merged(key, lists) {
  const seen = new Map();
  for (const item of lists.flat()) if (!seen.has(item[key])) seen.set(item[key], item);
  return [...seen.values()];
}

function snapshot() {
  const w = wanted();
  const now = Date.now();
  const active = [], failed = [];
  const ats = [];
  let runsError = null;
  for (const a of accounts) {
    const repos = a.repos.at ? chosen(a, w) : [...a.runs.keys()];
    for (const repo of repos) {
      const s = a.runs.get(repo);
      if (!s) continue;
      if (s.latestAt) ats.push(s.latestAt);
      if (s.error && !runsError) runsError = s.error;
      for (const r of s.latest) if (ACTIVE.has(r.status)) active.push(r);
      const fails = merged('id', [s.failures, s.latest.filter(r => r.conclusion === 'failure' || r.conclusion === 'timed_out' || r.conclusion === 'startup_failure')]);
      for (const r of fails) failed.push(Object.assign({}, r, {fixed: fixed(r, s.latest)}));
    }
    if (a.repos.error && !runsError) runsError = a.repos.error;
  }
  const first = accounts.find(a => a.prs.at) || null;
  const prsAt = accounts.filter(a => a.prs.at).reduce((m, a) => Math.min(m, a.prs.at), Infinity);
  const prsError = accounts.map(a => a.prs.error).find(Boolean) || null;
  const notified = accounts.filter(a => a.notifications.count !== null);
  return {
    connected: accounts.length > 0,
    watching: w.watching,
    account: {login: accounts[0]?.login || ''},
    accounts: accounts.map(a => ({
      i: a.i, kind: a.kind, host: a.host, web: a.web, login: a.login, orgs: a.orgs, sso: a.sso.length > 0,
      error: a.account.error || a.prs.error, hold: a.hold > now ? a.hold : 0, low: Boolean(a.low && a.lowUntil > now),
    })),
    owners: owners(),
    prs: {
      review: merged('key', accounts.map(a => a.prs.review)).sort((x, y) => y.updatedAt - x.updatedAt),
      mine: merged('key', accounts.map(a => a.prs.mine)).sort((x, y) => y.updatedAt - x.updatedAt),
      reviewTotal: accounts.reduce((n, a) => n + (a.prs.reviewTotal || 0), 0),
      mineTotal: accounts.reduce((n, a) => n + (a.prs.mineTotal || 0), 0),
      at: prsAt === Infinity ? 0 : prsAt, error: prsError, sso: accounts.some(a => a.sso.length > 0),
    },
    counts: {
      assigned: first ? accounts.reduce((n, a) => n + (a.prs.assigned || 0), 0) : null,
      notifications: notified.length ? notified.reduce((n, a) => n + a.notifications.count, 0) : null,
      more: notified.some(a => a.notifications.more),
      unavailable: accounts.map(a => a.notifications.unavailable).find(Boolean) || '',
      web: accounts[0]?.web || 'https://github.com/',
    },
    runs: {
      active: merged('key', [active]).sort((x, y) => y.startedAt - x.startedAt),
      failed: merged('key', [failed]).sort((x, y) => y.createdAt - x.createdAt),
      at: ats.length ? Math.min(...ats) : 0, error: runsError, hours: w.hours, repos: accounts.reduce((n, a) => n + (a.repos.at ? chosen(a, w).length : 0), 0),
    },
  };
}

// Owners a placement can choose: each account, its organizations and the owners of its
// repositories (a fine-grained token may list no organizations but still reach one's repos).
function owners() {
  const out = new Map();
  for (const a of accounts) {
    const add = (owner, detail) => { if (owner && !out.has(ownerKey(a, owner))) out.set(ownerKey(a, owner), {value: ownerKey(a, owner), label: owner, detail}); };
    const where = a.kind === 'github' ? '' : ' on ' + a.host;
    add(a.login, 'You' + where);
    for (const o of a.orgs) add(o, 'Organization' + where);
    for (const r of a.repos.list) add(r.owner, (r.owner === a.login ? 'You' : 'Owner') + where);
  }
  return [...out.values()].slice(0, 64);
}

const publish = () => dashledge.emit(snapshot());

// ---- Storage: the last good data, shown at once after a restart, marked stale ----------

const storeKey = a => a.i + '|' + a.address + '|' + a.type;
function remember() {
  const saved = {};
  for (const a of accounts) {
    saved[storeKey(a)] = {
      login: a.login, orgs: a.orgs,
      prs: {review: a.prs.review, mine: a.prs.mine, reviewTotal: a.prs.reviewTotal, mineTotal: a.prs.mineTotal, assigned: a.prs.assigned, at: a.prs.at},
      notifications: {count: a.notifications.count, more: a.notifications.more, at: a.notifications.at},
      repos: {list: a.repos.list.slice(0, REPOS_PAGE)},
      runs: [...a.runs].slice(0, REPO_LIMIT * 2).map(([repo, s]) => [repo, {latest: s.latest.slice(0, RUNS_PAGE), failures: s.failures.slice(0, RUNS_PAGE), latestAt: s.latestAt, failuresAt: s.failuresAt}]),
    };
  }
  try { dashledge.storage.set('last', saved); } catch (error) { console.warn('storage: ' + str(String(error?.message || error), 120)); }
}
function restore() {
  let saved;
  try { saved = dashledge.storage.get('last'); } catch { saved = null; }
  if (!saved || typeof saved !== 'object') return;
  for (const a of accounts) {
    const s = saved[storeKey(a)];
    if (!s || typeof s !== 'object') continue;
    a.login = login(s.login);
    a.orgs = Array.isArray(s.orgs) ? s.orgs.map(login).filter(Boolean) : [];
    if (s.prs && Array.isArray(s.prs.review) && Array.isArray(s.prs.mine)) {
      Object.assign(a.prs, {review: s.prs.review, mine: s.prs.mine, reviewTotal: s.prs.reviewTotal || 0, mineTotal: s.prs.mineTotal || 0, assigned: Number.isInteger(s.prs.assigned) ? s.prs.assigned : null, at: Number(s.prs.at) || 0});
    }
    if (s.notifications && Number.isInteger(s.notifications.count)) Object.assign(a.notifications, {count: s.notifications.count, more: Boolean(s.notifications.more), at: Number(s.notifications.at) || 0});
    if (s.repos && Array.isArray(s.repos.list)) a.repos.list = s.repos.list.filter(r => r && repoName(r.repo));
    if (Array.isArray(s.runs)) for (const [repo, r] of s.runs) {
      if (!repoName(repo) || !r) continue;
      Object.assign(runState(a, repo), {latest: Array.isArray(r.latest) ? r.latest : [], failures: Array.isArray(r.failures) ? r.failures : [], latestAt: Number(r.latestAt) || 0, failuresAt: Number(r.failuresAt) || 0});
    }
  }
}

// ---- Commands ----------------------------------------------------------------------------

// watch: {id, owners: ['*'] or ['github.com/octo-org', …], contributed, hours, refresh}.
// A view sends it when it appears and every two minutes while it's on screen.
dashledge.onCommand('watch', (args = {}) => {
  const id = str(String(args.id ?? ''), 64);
  if (!id) throw new Error('watch needs an id');
  const list = Array.isArray(args.owners) ? args.owners.filter(o => typeof o === 'string' && /^[A-Za-z0-9.:-]{1,100}\/[A-Za-z0-9-]{1,39}$/.test(o)).slice(0, 64) : [];
  const every = !Array.isArray(args.owners) || args.owners.includes('*');
  const hours = HOURS.includes(Number(args.hours)) ? Number(args.hours) : 24;
  const old = wanted();
  leases.set(id, {owners: every ? '*' : new Set(list), contributed: args.contributed === true, hours, until: Date.now() + LEASE});
  const next = wanted();
  // A wider failure window, or repositories you only contribute to, are read at once.
  for (const a of accounts) {
    if (next.contributed !== a.repos.contributed && a.repos.at) a.repos.next = 0;
    if (next.hours > old.hours) for (const s of a.runs.values()) s.nextFailures = 0;
  }
  if (args.refresh) refresh();
  due();
  publish();
  return {ok: accounts.length > 0};
});

// refresh: Retry. Reads everything now, forgetting the backoff, but never past a rate
// limit's reset; at most once every 15 seconds.
let refreshedAt = -Infinity;
function refresh() {
  const now = Date.now();
  if (now - refreshedAt < 15 * SECOND) return false;
  refreshedAt = now;
  for (const a of accounts) {
    for (const name of ['account', 'prs', 'notifications', 'repos']) Object.assign(a[name], {next: 0, failures: 0});
    for (const s of a.runs.values()) Object.assign(s, {nextLatest: 0, nextFailures: 0, fails: 0});
  }
  return true;
}
dashledge.onCommand('refresh', () => {
  const ok = refresh();
  due();
  return {ok: ok && accounts.length > 0};
});

restore();
publish();
setInterval(due, TICK);
