// Docker: the containers of one or more Docker Engines, grouped by Compose project, with each
// one's state, health, uptime, restarts, CPU and memory, and each host's counts, version and
// disk use. Start, Stop and Restart are the only writes.
//
// Each of the placement's connections is one Docker Engine, reached through a socket proxy
// (or a reverse proxy in front of one) on its own origin, never the raw socket. Per host, one
// request at a time, these unversioned Engine API routes under its address:
//   version                          engine and API version, OS and architecture     every 10 min
//   info                             host name, CPUs, memory, container counts        every 30 s
//   containers/json?all=1            every container, its state, labels and health   every 10 s
//   containers/<id>/json             restart count, start and finish times, exit     when it changes,
//                                    code, health                                     else every 2 min
//   containers/<id>/stats?stream=false&one-shot=true
//                                    CPU and memory counters (running ones)           every 15 s each
//   images/json                      which image each tag points at now               every 5 min
//   system/df                        disk used by images, containers, volumes, cache  every 10 min
// and, only from the view's Start, Stop and Restart buttons:
//   POST containers/<id>/start | stop | restart
//
// A one-shot stats read leaves precpu empty, so CPU comes from two of this connector's own
// samples. images/json and system/df are optional: a proxy that refuses them turns those
// readings off quietly. Every list is capped, and each round reads a bounded number of
// containers, so a host with hundreds of them costs the same per round as one with twenty.
//
// The view gets one object: {connected, pending, hosts: [...]}, one entry per connection,
// each keeping its last good data and when it was read.

const TICK = 1000;
const EVERY = {version: 10 * 60e3, info: 30e3, containers: 10e3, images: 5 * 60e3, df: 10 * 60e3};
const INSPECT_AGE = 2 * 60e3;
const STATS_AGE = 15e3;
// CPU history for the sparklines: per running container, and the host's total, one point
// per sample (about every 15 s), so 30 points are 7½ minutes and 60 are 15.
const TREND = 30;
const HOST_TREND = 60;
const PER_ROUND = 12;
const MAX_CONTAINERS = 300;
const MAX_IMAGES = 2000;
const OFF_FOR = 30 * 60e3;
const TIMEOUT = 20;
const ACTIONS = ['start', 'stop', 'restart'];
const ID = /^[0-9a-f]{12,64}$/;

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const count = v => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Math.round(Number(v)) : 0);
const time = v => { const t = Date.parse(str(v, 64)); return Number.isFinite(t) && t > 0 ? t : 0; };

// Why a read failed. Host-wide kinds hold every read of that host back until it answers:
//   unreachable  no answer
//   auth         the reverse proxy refused the username or password
//   notdocker    the address answers, but not with the Docker Engine API
//   refused      the proxy refuses the container list, which everything else needs
// and two that stay with their reading:
//   off          the proxy refuses an optional reading (images, disk use)
//   format       an answer this widget doesn't understand
const HOST_WIDE = ['unreachable', 'auth', 'notdocker', 'refused'];
class ReadError extends Error {
  constructor(kind, message, status = 0) { super(message); this.kind = kind; this.status = status; }
}
const MESSAGES = {
  auth: 'The proxy refused the username or password. Check the connection, then Retry.',
  notdocker: 'The address answers, but not like a Docker Engine. Use the socket proxy’s address, such as http://127.0.0.1:2375/.',
  refused: 'The socket proxy refuses the container list. Allow GET for containers/json, containers/…/json and containers/…/stats, as the setup steps show.',
};

const hosts = (dashledge.connections || []).map((connection, i) => ({
  i,
  base: connection.address || '',
  name: str(connection.name, 120),
  address: str((connection.address || '').replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, ''), 120),
  error: null,
  failures: 0,
  busy: false,
  current: Promise.resolve(),
  version: {at: 0, next: 0, error: null, version: '', api: '', os: '', arch: ''},
  info: {at: 0, next: 0, error: null, name: '', os: '', cpus: 0, memory: 0, running: 0, paused: 0, stopped: 0, images: 0},
  containers: {at: 0, next: 0, error: null, list: []},
  images: {at: 0, next: 0, error: null, off: false, tags: {}},
  df: {at: 0, next: 0, error: null, off: false, images: null, containers: null, volumes: null, cache: null, reclaimable: null},
  inspected: new Map(),
  sampled: new Map(),
  trend: [],
  trendAt: 0,
}));
const SECTIONS = ['version', 'info', 'containers', 'images', 'df'];
let pending = null;

async function request(host, path, init = {}) {
  let response;
  try {
    response = await fetch(host.base + path, {timeout: TIMEOUT, ...init, connection: host.i, headers: {accept: 'application/json', ...(init.headers || {})}});
  } catch (error) {
    throw new ReadError('unreachable', 'Docker didn’t answer. ' + str(String(error?.message || error), 120));
  }
  if (response.status === 401) throw new ReadError('auth', MESSAGES.auth, 401);
  return response;
}

async function json(host, path, init) {
  const response = await request(host, path, init);
  if (response.status === 403) throw new ReadError('refused', 'The socket proxy refused ' + path.replace(/\?.*$/, '') + '.', 403);
  if (!response.ok) {
    let message = '';
    try { message = str((await response.json())?.message, 200); } catch { /* not JSON */ }
    throw new ReadError(path === 'version' && response.status === 404 ? 'notdocker' : 'format',
      path === 'version' && response.status === 404 ? MESSAGES.notdocker : 'Docker answered HTTP ' + response.status + (message ? ': ' + message : '.'), response.status);
  }
  try {
    const body = await response.json();
    if (!body || typeof body !== 'object') throw new Error('not an object');
    return body;
  } catch {
    throw new ReadError(path === 'version' ? 'notdocker' : 'format',
      path === 'version' ? MESSAGES.notdocker : 'Docker sent something this widget doesn’t understand.');
  }
}

// ---- Parsers: only what the view draws, so nothing else reaches it.
function parseVersion(body) {
  if (!str(body.ApiVersion) || !str(body.Version)) throw new ReadError('notdocker', MESSAGES.notdocker);
  return {version: str(body.Version, 40), api: str(body.ApiVersion, 12), os: str(body.Os, 40), arch: str(body.Arch, 40)};
}

function parseInfo(body) {
  return {
    name: str(body.Name, 120), os: str(body.OperatingSystem, 120), cpus: count(body.NCPU), memory: count(body.MemTotal),
    running: count(body.ContainersRunning), paused: count(body.ContainersPaused), stopped: count(body.ContainersStopped), images: count(body.Images),
  };
}

// "Up 3 hours (healthy)", "Up 2 seconds (health: starting)": older engines have no Health field.
// A stopped container keeps its last health result; it only counts while running.
function healthOf(c) {
  if (c?.State !== 'running') return '';
  const h = str(c?.Health?.Status, 20);
  if (['healthy', 'unhealthy', 'starting'].includes(h)) return h;
  const s = str(c?.Status, 120);
  if (/\(unhealthy\)/.test(s)) return 'unhealthy';
  if (/\(healthy\)/.test(s)) return 'healthy';
  if (/\(health: starting\)/.test(s)) return 'starting';
  return '';
}

const STATES = ['created', 'running', 'paused', 'restarting', 'removing', 'exited', 'dead'];
function parseContainers(body) {
  if (!Array.isArray(body)) throw new ReadError('format', 'Docker sent a container list this widget doesn’t understand.');
  const out = [];
  for (const c of body) {
    const id = str(c?.Id, 64);
    if (!ID.test(id)) continue;
    const labels = c.Labels && typeof c.Labels === 'object' ? c.Labels : {};
    const name = str(Array.isArray(c.Names) ? c.Names[0] : '', 200).replace(/^\//, '');
    const state = STATES.includes(c.State) ? c.State : 'created';
    const ports = [];
    for (const p of Array.isArray(c.Ports) ? c.Ports : []) {
      if (!num(p?.PublicPort)) continue;
      const text = p.PublicPort + ':' + count(p.PrivatePort);
      if (!ports.includes(text)) ports.push(text);
      if (ports.length >= 4) break;
    }
    out.push({
      id, name: name || id.slice(0, 12),
      image: str(c.Image, 200), imageId: str(c.ImageID, 80),
      state, status: str(c.Status, 120), health: healthOf(c),
      created: count(c.Created) * 1000,
      project: str(labels['com.docker.compose.project'], 120),
      service: str(labels['com.docker.compose.service'], 120),
      oneoff: labels['com.docker.compose.oneoff'] === 'True',
      ports,
    });
    if (out.length >= MAX_CONTAINERS) break;
  }
  return out;
}

function parseInspect(body) {
  const st = body?.State && typeof body.State === 'object' ? body.State : {};
  return {
    restarts: count(body.RestartCount),
    started: time(st.StartedAt), finished: time(st.FinishedAt),
    exit: num(st.ExitCode) ?? 0, oom: st.OOMKilled === true,
    streak: count(st.Health?.FailingStreak),
  };
}

// CPU % between two one-shot samples, as `docker stats` computes it; memory without the page cache.
function parseStats(body, before) {
  const cpu = body?.cpu_stats || {};
  const total = num(cpu.cpu_usage?.total_usage), system = num(cpu.system_cpu_usage);
  const cpus = num(cpu.online_cpus) || (Array.isArray(cpu.cpu_usage?.percpu_usage) ? cpu.cpu_usage.percpu_usage.length : 1);
  let percent = null;
  if (before && total !== null && system !== null && system > before.system && total >= before.total)
    percent = Math.min((total - before.total) / (system - before.system) * cpus * 100, cpus * 100);
  const mem = body?.memory_stats || {};
  const usage = num(mem.usage);
  const cache = num(mem.stats?.inactive_file) ?? num(mem.stats?.total_inactive_file) ?? num(mem.stats?.cache) ?? 0;
  return {
    sample: total !== null && system !== null ? {total, system} : null,
    cpu: percent === null ? null : Math.round(percent * 100) / 100,
    memory: usage === null ? null : Math.max(0, usage - cache),
    limit: num(mem.limit),
  };
}

function parseImages(body) {
  if (!Array.isArray(body)) throw new ReadError('format', 'Docker sent an image list this widget doesn’t understand.');
  const tags = {};
  for (const image of body.slice(0, MAX_IMAGES)) {
    const id = str(image?.Id, 80);
    for (const tag of Array.isArray(image?.RepoTags) ? image.RepoTags.slice(0, 20) : []) if (str(tag) && tag !== '<none>:<none>') tags[str(tag, 200)] = id;
  }
  return tags;
}

// Engines from API 1.52 sum it up; older ones list everything.
function parseDf(body) {
  const usage = name => (body[name] && num(body[name].TotalSize) !== null ? body[name] : null);
  const sum = (list, f) => (Array.isArray(list) ? list.reduce((t, x) => t + Math.max(0, num(f(x)) ?? 0), 0) : null);
  const images = usage('ImageUsage')?.TotalSize ?? num(body.LayersSize) ?? sum(body.Images, x => x?.Size);
  const containers = usage('ContainerUsage')?.TotalSize ?? sum(body.Containers, x => x?.SizeRw);
  const volumes = usage('VolumeUsage')?.TotalSize ?? sum(body.Volumes, x => x?.UsageData?.Size);
  const cache = usage('BuildCacheUsage')?.TotalSize ?? sum(body.BuildCache, x => x?.Size);
  const parts = ['ImageUsage', 'ContainerUsage', 'VolumeUsage', 'BuildCacheUsage'].map(usage).filter(Boolean);
  return {images, containers, volumes, cache, reclaimable: parts.length ? parts.reduce((t, u) => t + (num(u.Reclaimable) ?? 0), 0) : null};
}

// After `failures` failures in a row: 10 s, 30 s, 1, 2, then 5 minutes.
const retryDelay = failures => [10, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1] * 1000;

// A container that probably is the proxy this widget reaches Docker through: stopping it
// would cut the widget off from the host, so that button is left out.
const isProxy = c => /socket-proxy|docker-proxy|dockerproxy/i.test(c.image + ' ' + c.name);

function container(h, c) {
  const seen = h.inspected.get(c.id), s = h.sampled.get(c.id);
  const current = h.images.tags[c.image];
  return {
    ...c,
    restarts: seen ? seen.restarts : null,
    started: seen ? seen.started : 0, finished: seen ? seen.finished : 0,
    exit: seen ? seen.exit : null, oom: seen ? seen.oom : false, streak: seen ? seen.streak : 0,
    cpu: c.state === 'running' && s ? s.cpu : null,
    memory: c.state === 'running' && s ? s.memory : null,
    limit: s ? s.limit : null,
    trend: c.state === 'running' && s?.trend ? s.trend : [],
    newer: Boolean(current && c.imageId && current !== c.imageId && !/^sha256:/.test(c.image) && !/@sha256:/.test(c.image)),
    proxy: isProxy(c),
  };
}

function view(h) {
  const {next: _v, ...version} = h.version, {next: _i, ...info} = h.info;
  const {next: _d, ...df} = h.df;
  return {
    i: h.i, name: h.name, address: h.address, error: h.error,
    version, info, df,
    images: {at: h.images.at, off: h.images.off},
    trend: h.trend,
    containers: {at: h.containers.at, error: h.containers.error, list: h.containers.list.map(c => container(h, c))},
  };
}
const snapshot = () => ({connected: hosts.length > 0, pending, hosts: hosts.map(view)});
const publish = () => dashledge.emit(snapshot());

// Shown after a restart until the first read comes back, so the view isn't blank.
function remember() {
  try {
    dashledge.storage.set('last', {hosts: hosts.map(h => ({
      base: h.base,
      version: {...h.version, next: 0, error: null}, info: {...h.info, next: 0, error: null}, df: {...h.df, next: 0, error: null},
      containers: {at: h.containers.at, list: h.containers.list},
      inspected: [...h.inspected].map(([id, v]) => [id, {...v, at: 0}]),
    }))});
  } catch { /* storage full: the next read fills it in again */ }
}
{
  const saved = dashledge.storage.get('last');
  for (const h of hosts) {
    const old = Array.isArray(saved?.hosts) ? saved.hosts.find(o => o && o.base === h.base) : null;
    if (!old) continue;
    for (const name of ['version', 'info', 'df']) if (old[name] && num(old[name].at)) Object.assign(h[name], old[name], {next: 0, error: null});
    if (old.containers && num(old.containers.at) && Array.isArray(old.containers.list)) Object.assign(h.containers, {at: old.containers.at, list: old.containers.list.slice(0, MAX_CONTAINERS)});
    for (const [id, v] of Array.isArray(old.inspected) ? old.inspected.slice(0, MAX_CONTAINERS) : []) if (ID.test(id) && v) h.inspected.set(id, v);
  }
}

const key = c => c.state + '|' + c.health + '|' + c.created;

// Inspect what changed first, then the oldest; at most PER_ROUND a round.
async function readInspect(h) {
  const now = Date.now();
  const list = h.containers.list;
  const ids = new Set(list.map(c => c.id));
  for (const id of h.inspected.keys()) if (!ids.has(id)) h.inspected.delete(id);
  const due = list.filter(c => { const seen = h.inspected.get(c.id); return !seen || seen.key !== key(c) || now - seen.at >= INSPECT_AGE; })
    .sort((a, b) => (h.inspected.get(a.id)?.key === key(a) ? 1 : 0) - (h.inspected.get(b.id)?.key === key(b) ? 1 : 0)
      || (h.inspected.get(a.id)?.at || 0) - (h.inspected.get(b.id)?.at || 0))
    .slice(0, PER_ROUND);
  for (const c of due) {
    try {
      h.inspected.set(c.id, {...parseInspect(await json(h, 'containers/' + c.id + '/json')), key: key(c), at: Date.now()});
    } catch (e) {
      if (e?.status === 404) { h.inspected.delete(c.id); continue; }
      if (HOST_WIDE.includes(e?.kind) && e.kind !== 'refused') throw e;
      h.inspected.set(c.id, {...(h.inspected.get(c.id) || {restarts: null, started: 0, finished: 0, exit: null, oom: false, streak: 0}), key: key(c), at: Date.now()});
    }
  }
  return due.length;
}

// Sample running containers whose last sample is oldest; at most PER_ROUND a round.
async function readStats(h) {
  const now = Date.now();
  const running = h.containers.list.filter(c => c.state === 'running');
  const ids = new Set(running.map(c => c.id));
  for (const id of h.sampled.keys()) if (!ids.has(id)) h.sampled.delete(id);
  const due = running.filter(c => now - (h.sampled.get(c.id)?.at || 0) >= STATS_AGE)
    .sort((a, b) => (h.sampled.get(a.id)?.at || 0) - (h.sampled.get(b.id)?.at || 0)).slice(0, PER_ROUND);
  for (const c of due) {
    const before = h.sampled.get(c.id);
    try {
      const s = parseStats(await json(h, 'containers/' + c.id + '/stats?stream=false&one-shot=true'), before?.sample);
      // The first sample gives memory only; CPU needs the second.
      const trend = before?.trend ? before.trend.slice(-(TREND - 1)) : [];
      if (s.cpu !== null) trend.push(Math.round(s.cpu * 100) / 100);
      h.sampled.set(c.id, {...s, cpu: s.cpu ?? (before ? before.cpu : null), trend, at: Date.now()});
    } catch (e) {
      if (HOST_WIDE.includes(e?.kind) && e.kind !== 'refused') throw e;
      h.sampled.set(c.id, {...(before || {sample: null, cpu: null, memory: null, limit: null, trend: []}), at: Date.now()});
    }
  }
  // The host's total, once per stats period, from every running container's latest reading.
  if (Date.now() - h.trendAt >= STATS_AGE) {
    let total = 0, any = false;
    for (const v of h.sampled.values()) if (typeof v.cpu === 'number') { total += v.cpu; any = true; }
    if (any) {
      h.trend = [...h.trend.slice(-(HOST_TREND - 1)), Math.round(total * 100) / 100];
      h.trendAt = Date.now();
    }
  }
  return due.length;
}

const readers = {
  async version(h) { Object.assign(h.version, parseVersion(await json(h, 'version'))); },
  async info(h) { Object.assign(h.info, parseInfo(await json(h, 'info'))); },
  async containers(h) {
    try {
      h.containers.list = parseContainers(await json(h, 'containers/json?all=1'));
    } catch (e) {
      if (e?.kind === 'refused') throw new ReadError('refused', MESSAGES.refused, 403);
      throw e;
    }
  },
  async images(h) { h.images.tags = parseImages(await json(h, 'images/json')); },
  async df(h) { Object.assign(h.df, parseDf(await json(h, 'system/df', {timeout: 60}))); },
};

function round(h) {
  if (h.busy) return h.current;
  h.busy = true;
  h.current = readDue(h);
  return h.current;
}

async function readDue(h) {
  let read = false;
  try {
    for (const name of SECTIONS) {
      const section = h[name];
      if (section.next > Date.now()) continue;
      read = true;
      try {
        await readers[name](h);
        Object.assign(section, {at: Date.now(), error: null, next: Date.now() + EVERY[name]});
        if ('off' in section) section.off = false;
        h.error = null;
        h.failures = 0;
      } catch (e) {
        const problem = {kind: e?.kind || 'unreachable', message: str(String(e?.message || e), 300)};
        // An optional reading the proxy refuses is turned off, not shown as a fault.
        if (problem.kind === 'refused' && (name === 'images' || name === 'df')) {
          Object.assign(section, {off: true, error: null, next: Date.now() + OFF_FOR});
          if (name === 'images') section.tags = {};
          continue;
        }
        if (HOST_WIDE.includes(problem.kind) && !(problem.kind === 'refused' && name !== 'containers')) {
          h.failures += 1;
          h.error = problem;
          const wait = Date.now() + retryDelay(h.failures);
          for (const other of SECTIONS) h[other].next = Math.max(h[other].next, wait);
          publish();
          return;
        }
        Object.assign(section, {error: problem, next: Date.now() + EVERY.containers * 3});
      }
    }
    if (read) publish();
    if (h.containers.at && !h.error) {
      try {
        read = (await readInspect(h)) + (await readStats(h)) > 0 || read;
      } catch (e) {
        h.failures += 1;
        h.error = {kind: e?.kind || 'unreachable', message: str(String(e?.message || e), 300)};
        const wait = Date.now() + retryDelay(h.failures);
        for (const other of SECTIONS) h[other].next = Math.max(h[other].next, wait);
      }
      if (read) publish();
    }
    if (read) remember();
  } finally {
    h.busy = false;
  }
}

// Retry: read everything now, forgetting the backoff.
dashledge.onCommand('refresh', () => {
  for (const h of hosts) {
    for (const name of SECTIONS) h[name].next = 0;
    h.failures = 0;
    round(h);
  }
  return {ok: hosts.length > 0};
});

// Start, Stop and Restart: one container on one host, one change at a time. Dashledge's
// bridge only lets them through while the widget is on screen, right after a tap in it.
const VERBS = {start: 'starting', stop: 'stopping', restart: 'restarting'};
async function act(action, args) {
  const h = hosts.find(x => x.i === (Number.isInteger(args?.connection) ? args.connection : 0));
  // The whole value must be an ID: never cut it to length first, or "<id>/kill" would pass.
  const id = typeof args?.id === 'string' && args.id.length <= 64 ? args.id : '';
  if (!h) return {ok: false, error: 'Choose a Docker host for this widget first.'};
  if (!ID.test(id)) return {ok: false, error: 'That isn’t a container.'};
  const c = h.containers.list.find(x => x.id === id);
  if (!c) return {ok: false, error: 'Docker no longer lists this container.'};
  if (action === 'stop' && isProxy(c)) return {ok: false, error: 'This looks like the proxy Dashledge reaches Docker through, so the widget won’t stop it.'};
  if (pending) return {ok: false, error: 'Docker is still answering the last change.'};
  pending = {connection: h.i, id, action, at: Date.now()};
  publish();
  await h.current;
  h.busy = true;
  let result;
  try {
    const response = await request(h, 'containers/' + id + '/' + action, {method: 'POST', timeout: 60});
    if (response.ok || response.status === 304) result = {ok: true};
    else if (response.status === 403) result = {ok: false, error: 'The socket proxy doesn’t allow ' + VERBS[action] + ' containers. Allow POST for containers/…/start, stop and restart, as the setup steps show.'};
    else if (response.status === 404) result = {ok: false, error: 'Docker no longer has this container.'};
    else {
      let message = '';
      try { message = str((await response.json())?.message, 200); } catch { /* not JSON */ }
      result = {ok: false, error: 'Docker couldn’t ' + action + ' ' + c.name + (message ? ': ' + message : '.')};
    }
  } catch (e) {
    result = {ok: false, error: str(String(e?.message || e), 300)};
  } finally {
    h.busy = false;
  }
  pending = null;
  h.containers.next = 0;
  h.info.next = 0;
  h.inspected.delete(id);
  h.sampled.delete(id);
  await round(h);
  return result;
}
for (const action of ACTIONS) dashledge.onCommand(action, args => act(action, args));

publish();
for (const h of hosts) round(h);
setInterval(() => { for (const h of hosts) round(h); }, TICK);
