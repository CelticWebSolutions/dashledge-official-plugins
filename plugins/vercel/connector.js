// Vercel: deployments, projects and domains from every team the token can see.
//
// The connection's address is https://api.vercel.com (only its origin is used). Dashledge
// adds the token to every request to it as `Authorization: Bearer …`, so this file never
// sees it. Every request is a GET:
//   v2/user                     the account's name, and whether it has a personal scope
//   v2/teams                    the teams the token can see                every 10 minutes
//   v6/deployments              the latest 40 per scope: every 10 seconds while one
//                               builds or waits, else every 60 seconds
//   v10/projects                every project with its production target  every 5 minutes
//   v5/domains, v6/domains/<name>/config   which domains are misconfigured  every 30 minutes
// A scope is a team (its calls carry `teamId`) or, for an older account without a default
// team, the personal account (calls without `teamId`). One scope that refuses the token,
// such as a team a team-scoped token can't see, doesn't fail the others.
//
// A connector serves every placement on the connection, and placement settings reach only
// the view, so this reads every scope and each view filters by its own teams and projects.
// The view gets {connected, account, scopes, deployments, projects, domains}. Each section
// keeps its last good data and says when it was read and why the latest read failed.

const DEPLOY_ACTIVE = 10 * 1000;
const DEPLOY_IDLE = 60 * 1000;
const PROJECTS_EVERY = 5 * 60 * 1000;
const ACCOUNT_EVERY = 10 * 60 * 1000;
const DOMAINS_EVERY = 30 * 60 * 1000;
const PER_SCOPE = 40;
const MAX_SCOPES = 10;
const MAX_PROJECTS = 100;
const MAX_DOMAINS = 20;
const TICK = 1000;
const ACTIVE = ['BUILDING', 'QUEUED', 'INITIALIZING'];
const STATES = ['READY', 'ERROR', 'CANCELED', ...ACTIVE];

const connection = dashledge.connection;
const base = connection ? connection.address : '';

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
const id = v => (typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v) ? v : '');
// A hostname, so a domain's name can fill a path without stepping out of it.
const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,62}$/i;

// Why a read failed: `auth` (the token was refused), `rate` (Vercel's rate limit),
// `format` (not Vercel's JSON) or `unreachable` (no answer, or another HTTP error).
class ReadError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
const problem = error => ({kind: error?.kind || 'unreachable', message: str(String(error?.message || error), 160)});

async function get(path) {
  let response;
  try {
    response = await fetch(base + path, {headers: {accept: 'application/json'}});
  } catch (error) {
    throw new ReadError('unreachable', 'Vercel didn’t answer. ' + str(String(error?.message || error), 120));
  }
  if (response.status === 401 || response.status === 403) {
    throw new ReadError('auth', 'Vercel refused the token (HTTP ' + response.status + ').');
  }
  if (response.status === 429) throw new ReadError('rate', 'Vercel’s rate limit was reached. Trying again shortly.');
  if (!response.ok) throw new ReadError('unreachable', 'Vercel answered HTTP ' + response.status + '.');
  try {
    return await response.json();
  } catch {
    throw new ReadError('format', 'The address answered with something that isn’t Vercel’s API. Use https://api.vercel.com.');
  }
}

// A route with the scope's teamId, when it has one.
const scoped = (path, scope) => (scope.team ? path + (path.includes('?') ? '&' : '?') + 'teamId=' + encodeURIComponent(scope.id) : path);

// The first line of a commit message, from whichever Git provider made the deployment.
function commit(meta) {
  const m = meta && typeof meta === 'object' ? meta : {};
  const pick = key => str(m['github' + key] || m['gitlab' + key] || m['bitbucket' + key], 400);
  const sha = pick('CommitSha');
  return {branch: str(pick('CommitRef'), 120), message: pick('CommitMessage').split('\n')[0].trim().slice(0, 140),
    sha: /^[0-9a-f]{7,40}$/i.test(sha) ? sha.slice(0, 7).toLowerCase() : ''};
}
// A project's production domain, from `targets.production.alias` or else the project's `alias`
// list (production entries only): its first plain hostname, preferring one of its own domains
// over a *.vercel.app name. Shown as text only; rows still open the dashboard.
function domainOf(aliases) {
  const names = (Array.isArray(aliases) ? aliases : []).slice(0, 20)
    // The project's own `alias` list carries every environment's: keep production's.
    .filter(a => typeof a === 'string' || !a?.target || String(a.target).toLowerCase() === 'production')
    .map(a => (typeof a === 'string' ? a : a?.domain)).filter(a => typeof a === 'string' && HOSTNAME.test(a)).map(a => a.toLowerCase());
  return names.find(a => !a.endsWith('.vercel.app')) || names[0] || '';
}
// Who made it: a username or Git login, never an email.
const who = c => str(c?.username || c?.githubLogin || c?.gitlabLogin || c?.bitbucketLogin, 60);
// A deployment's host, only when it is one of Vercel's own (*.vercel.app).
const host = v => (typeof v === 'string' && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.vercel\.app$/i.test(v) ? v.toLowerCase() : '');
const inspector = v => (typeof v === 'string' && v.startsWith('https://vercel.com/') && v.length < 400 ? v : '');
const stateOf = v => { const s = str(v, 20).toUpperCase(); return STATES.includes(s) ? s : s ? 'UNKNOWN' : ''; };

function deployment(d, scope) {
  const {branch, message, sha} = commit(d.meta);
  return {
    id: id(d.uid), scope: scope.id, project: str(d.name, 100), projectId: id(d.projectId),
    state: stateOf(d.state || d.readyState), target: d.target === 'production' ? 'production' : 'preview',
    branch, message, sha, creator: who(d.creator),
    created: num(d.created) || num(d.createdAt), buildingAt: num(d.buildingAt), ready: num(d.ready),
    url: host(d.url), inspector: inspector(d.inspectorUrl),
    error: d.state === 'ERROR' ? str(d.errorMessage || d.errorCode, 160) : '',
  };
}

function project(p, scope) {
  const prod = p.targets?.production;
  let production = null;
  if (prod && typeof prod === 'object' && id(prod.id)) {
    const {branch, message, sha} = commit(prod.meta);
    production = {
      id: id(prod.id), state: stateOf(prod.readyState), created: num(prod.createdAt), buildingAt: num(prod.buildingAt),
      ready: num(prod.readyAt), url: host(prod.url), branch, message, sha, creator: who(prod.creator),
    };
  }
  return {id: id(p.id), name: str(p.name, 100), scope: scope.id, framework: str(p.framework, 40), updated: num(p.updatedAt),
    domain: domainOf(prod?.alias) || domainOf(p.alias), production};
}

// After `failures` failures in a row: 10 s, 30 s, 1, 2, then 5 minutes. A rate limit waits longer.
const retryDelay = (failures, kind) => (kind === 'rate' ? 120 : [10, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1]) * 1000;

const section = extra => Object.assign({at: 0, error: null, failures: 0, next: 0, busy: false, scopes: {}}, extra);
const state = {
  account: section({name: '', username: '', list: []}),
  deployments: section({items: []}),
  projects: section({items: []}),
  domains: section({items: [], checked: 0}),
};

// Shown after a restart until the first read comes back, so the view isn't blank.
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  for (const name of Object.keys(state)) {
    const s = saved[name];
    if (s && typeof s === 'object') Object.assign(state[name], s, {error: null, failures: 0, next: 0, busy: false, scopes: {}});
  }
}

const scopes = () => state.account.list;

function snapshot() {
  const out = {connected: Boolean(connection), account: {name: state.account.name, username: state.account.username}};
  out.scopes = scopes().map(s => ({id: s.id, slug: s.slug, name: s.name, team: s.team}));
  for (const name of ['account', 'deployments', 'projects', 'domains']) {
    const s = state[name];
    out[name === 'account' ? 'accountState' : name] = Object.assign(
      name === 'account' ? {} : {items: s.items}, name === 'domains' ? {checked: s.checked} : {},
      {at: s.at, error: s.error, scopeErrors: s.scopes});
  }
  return out;
}

const publish = () => dashledge.emit(snapshot());

// What a restart shows until Vercel answers: the newest deployments and projects, trimmed
// until it fits well inside the manifest's 256 KiB of storage. Past that limit Dashledge
// refuses to store it, and that must never turn a good read into a failure.
const KEEP_BUDGET = 160 * 1024;
function keepable(limit) {
  const keep = {};
  for (const [name, s] of Object.entries(state)) {
    keep[name] = {at: s.at};
    for (const key of ['name', 'username', 'list', 'items', 'checked']) if (key in s) keep[name][key] = s[key];
  }
  keep.deployments.items = keep.deployments.items.slice(0, limit);
  keep.projects.items = keep.projects.items.slice().sort((a, b) => b.updated - a.updated).slice(0, limit);
  return keep;
}
function remember() {
  try {
    let limit = 200, keep = keepable(limit), text = JSON.stringify(keep);
    while (text.length > KEEP_BUDGET && limit > 1) {
      limit = Math.floor(limit / 2);
      keep = keepable(limit);
      text = JSON.stringify(keep);
    }
    dashledge.storage.set('last', keep);
  } catch (error) {
    console.warn('Couldn’t keep the last reading: ' + str(String(error?.message || error), 120));
  }
}

const building = () => state.deployments.items.some(d => ACTIVE.includes(d.state));

// Read every scope; one scope's failure is kept beside the others' data, and the section
// fails only when every scope does.
async function eachScope(read) {
  const results = [], errors = {};
  let failed = null;
  for (const scope of scopes()) {
    try { results.push(...await read(scope)); }
    catch (error) { errors[scope.id] = problem(error); failed = failed || error; }
  }
  if (failed && Object.keys(errors).length === scopes().length) throw failed;
  return {results, errors};
}

const readers = {
  async account() {
    let user = null, teams = null, userError = null;
    try {
      const json = await get('v2/user');
      user = json?.user && typeof json.user === 'object' ? json.user : null;
    } catch (error) { userError = error; }
    // With the user read, a token that may not list teams (401 or 403) still has the personal
    // scope. Anything else, such as a rate limit or no answer, fails this read, so the last
    // scopes stay and it's retried, instead of reporting a good token as one with no team.
    const json = await get('v2/teams?limit=' + MAX_SCOPES).catch(error => {
      if (!user) throw userError || error;
      if (error?.kind !== 'auth') throw error;
      return null;
    });
    if (json && !Array.isArray(json.teams)) throw new ReadError('format', 'Vercel sent a team list this widget doesn’t understand.');
    teams = (json?.teams || []).filter(t => t && id(t.id)).slice(0, MAX_SCOPES)
      .map(t => ({id: id(t.id), slug: str(t.slug, 100), name: str(t.name, 100) || str(t.slug, 100), team: true}));
    // An account with a default team keeps everything in teams; an older one has its own scope.
    const list = [...teams];
    if (user && !id(user.defaultTeamId) && list.length < MAX_SCOPES) {
      const username = str(user.username, 100);
      list.unshift({id: 'personal', slug: username, name: str(user.name, 100) || username || 'Personal account', team: false});
    }
    if (!list.length) throw new ReadError('auth', 'This token can’t see any team or account. Create one with a scope.');
    const name = str(user?.name, 100) || str(user?.username, 100) || (teams.length === 1 ? teams[0].name : '');
    Object.assign(state.account, {name, username: str(user?.username, 100), list});
    return ACCOUNT_EVERY;
  },
  async deployments() {
    const {results, errors} = await eachScope(async scope => {
      const json = await get(scoped('v6/deployments?limit=' + PER_SCOPE, scope));
      if (!json || !Array.isArray(json.deployments)) throw new ReadError('format', 'Vercel sent deployments this widget doesn’t understand.');
      return json.deployments.filter(d => d && id(d.uid)).slice(0, PER_SCOPE).map(d => deployment(d, scope));
    });
    const seen = new Set();
    state.deployments.items = results.filter(d => !seen.has(d.id) && seen.add(d.id)).sort((a, b) => b.created - a.created);
    state.deployments.scopes = errors;
    return building() ? DEPLOY_ACTIVE : DEPLOY_IDLE;
  },
  async projects() {
    const {results, errors} = await eachScope(async scope => {
      const json = await get(scoped('v10/projects?limit=' + MAX_PROJECTS, scope));
      if (!json || !Array.isArray(json.projects)) throw new ReadError('format', 'Vercel sent projects this widget doesn’t understand.');
      return json.projects.filter(p => p && id(p.id)).slice(0, MAX_PROJECTS).map(p => project(p, scope));
    });
    state.projects.items = results;
    state.projects.scopes = errors;
    return PROJECTS_EVERY;
  },
  async domains() {
    let checked = 0;
    const {results, errors} = await eachScope(async scope => {
      const json = await get(scoped('v5/domains?limit=' + MAX_DOMAINS, scope));
      if (!json || !Array.isArray(json.domains)) throw new ReadError('format', 'Vercel sent domains this widget doesn’t understand.');
      const found = [];
      for (const d of json.domains.slice(0, MAX_DOMAINS)) {
        const name = typeof d?.name === 'string' && HOSTNAME.test(d.name) ? d.name.toLowerCase() : '';
        if (!name || checked >= MAX_DOMAINS) continue;
        checked += 1;
        let misconfigured = null;
        try {
          const config = await get(scoped('v6/domains/' + name + '/config', scope));
          misconfigured = typeof config?.misconfigured === 'boolean' ? config.misconfigured : null;
        } catch (error) {
          if (error.kind === 'rate') throw error;
        }
        if (misconfigured || d.verified === false) found.push({name, scope: scope.id, misconfigured: misconfigured === true, verified: d.verified !== false});
      }
      return found;
    });
    Object.assign(state.domains, {items: results, scopes: errors, checked});
    return DOMAINS_EVERY;
  },
};

async function read(name) {
  const s = state[name];
  s.busy = true;
  try {
    const every = await readers[name]();
    Object.assign(s, {at: Date.now(), error: null, failures: 0, next: Date.now() + every});
    remember();
  } catch (error) {
    // Keep the last good data: the view shows it as stale, with its age and the reason.
    s.failures += 1;
    Object.assign(s, {error: problem(error), next: Date.now() + retryDelay(s.failures, error?.kind)});
  } finally {
    s.busy = false;
    publish();
  }
}

// The account comes first: the other reads need its scopes.
async function due() {
  if (!connection) return;
  const now = Date.now();
  const account = state.account;
  if (!account.busy && account.next <= now) await read('account');
  if (!scopes().length || (account.error && !account.at)) return;
  for (const name of ['deployments', 'projects', 'domains']) {
    if (!state[name].busy && state[name].next <= Date.now()) read(name);
  }
}

// Retry and Check now: read everything now, forgetting the backoff.
dashledge.onCommand('refresh', () => {
  for (const s of Object.values(state)) if (!s.busy) { s.next = 0; s.failures = 0; }
  due();
  return {ok: Boolean(connection)};
});

publish();
due();
setInterval(due, TICK);
