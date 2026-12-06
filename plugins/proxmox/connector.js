// Proxmox VE: a cluster's nodes, running VMs and containers, and its CPU and memory load
// over the last ten minutes, from one Proxmox VE node's API (api2/json).
//
// Dashledge adds the API token (Authorization: PVEAPIToken=…) to every request to the
// connection, so this file never sees it. Both requests only read, and a PVEAuditor token
// is enough:
//   GET api2/json/cluster/resources   nodes, VMs and containers with their load   every 5 s
//   GET api2/json/cluster/status      the cluster's name and quorum               every 30 s
//
// The view gets one object: the latest summary (`data`), when it was read, why the latest
// read failed if it did, and the ten-minute history of cluster CPU and memory. The history
// survives a restart, so the trend doesn't start over.

const SEC = 1000, MIN = 60 * SEC;
const EVERY = 5 * SEC, STATUS_EVERY = 30 * SEC, WINDOW = 10 * MIN;
const MAX_NODES = 64, MAX_VMS = 500;

const connection = dashledge.connection;
const base = connection ? connection.address : '';

const str = (v, max = 120) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

// Why a read failed: `auth` (the token was refused), `permission` (the token can't see the
// cluster), `missing` (no Proxmox API at this address), `format` (not Proxmox's JSON) or
// `unreachable` (no answer, or another HTTP error). The view offers the connection's fix
// for the first three and Retry for the rest.
class ReadError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

async function call(path) {
  let response;
  try {
    response = await fetch(base + 'api2/json/' + path, {headers: {accept: 'application/json'}});
  } catch (error) {
    throw new ReadError('unreachable', 'Proxmox didn’t answer. Check the address and its certificate. ' + str(String(error?.message || error)));
  }
  if (response.status === 401) throw new ReadError('auth', 'Proxmox refused the API token (HTTP 401). Check the token ID and secret.');
  if (response.status === 403) throw new ReadError('permission', 'The API token can’t read the cluster (HTTP 403). Give it the PVEAuditor role on /.');
  if (response.status === 404 || response.status === 501) throw new ReadError('missing', 'This address has no Proxmox VE API. Use a node’s address, usually on port 8006.');
  if (!response.ok) throw new ReadError('unreachable', 'Proxmox answered HTTP ' + response.status + '.');
  let body;
  try { body = await response.json(); } catch { body = null; }
  if (!body || !Array.isArray(body.data)) throw new ReadError('format', 'This address answered with something that isn’t the Proxmox VE API.');
  return body.data;
}

// The cluster from cluster/resources and, when it answered, cluster/status. Throws when
// the token sees no nodes, which means it lacks PVEAuditor.
function summarize(resources, status) {
  const guests = resources.filter(r => (r.type === 'qemu' || r.type === 'lxc') && !Number(r.template));
  const runningVMs = guests
    .filter(g => g.type === 'qemu' && g.status === 'running')
    .map(g => ({
      id: num(g.vmid), name: str(g.name) || 'VM ' + g.vmid, node: str(g.node),
      cpu: num(g.cpu), cores: num(g.maxcpu), used: num(g.mem), capacity: num(g.maxmem),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true}) || a.id - b.id)
    .slice(0, MAX_VMS);
  const nodes = resources.filter(r => r.type === 'node').map(r => ({
    name: str(r.node), online: r.status === 'online', cpu: num(r.cpu), cores: num(r.maxcpu),
    used: num(r.mem), capacity: num(r.maxmem), uptime: num(r.uptime),
    vms: guests.filter(g => g.node === r.node && g.type === 'qemu' && g.status === 'running').length,
  })).sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true})).slice(0, MAX_NODES);
  if (!nodes.length) throw new ReadError('permission', 'The API token sees no nodes. Give it the PVEAuditor role on /.');
  const online = nodes.filter(n => n.online);
  const cores = online.reduce((s, n) => s + (n.cores ?? 0), 0);
  const cpu = cores && online.every(n => n.cores > 0 && n.cpu !== null)
    ? online.reduce((s, n) => s + n.cores * n.cpu, 0) / cores : null;
  const memoryKnown = online.length > 0 && online.every(n => n.capacity > 0 && n.used !== null);
  const cluster = Array.isArray(status) ? status.find(r => r.type === 'cluster') : null;
  return {
    // The name the cluster reports, else its only node's; null lets the view use the host.
    name: str(cluster?.name) || (nodes.length === 1 ? nodes[0].name : null),
    quorum: cluster?.quorate == null ? null : Boolean(Number(cluster.quorate)),
    nodes, cpu, online: online.length,
    used: memoryKnown ? online.reduce((s, n) => s + n.used, 0) : null,
    capacity: memoryKnown ? online.reduce((s, n) => s + n.capacity, 0) : null,
    runningVMs, running: runningVMs.length,
    containers: guests.filter(g => g.type === 'lxc' && g.status === 'running').length,
    total: guests.filter(g => g.type === 'qemu').length,
  };
}

const retryDelay = failures => [EVERY / SEC, 15, 30, 60, 120][Math.min(Math.max(failures, 1), 5) - 1] * SEC;
let data = null, sampleAt = null, error = null, failures = 0, status = null, statusAt = 0, busy = false, next = 0;
let history = [], storedAt = 0;

// After a restart: the last reading (shown as stale until the next) and the trend.
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  if (saved.data && typeof saved.data === 'object' && Array.isArray(saved.data.nodes)) { data = saved.data; sampleAt = num(saved.sampleAt); }
  if (Array.isArray(saved.history)) history = saved.history.filter(p => p && num(p.at));
}

function trim(now) {
  while (history.length && history[0].at < now - WINDOW) history.shift();
}
const snapshot = () => ({connected: Boolean(connection), at: Date.now(), sampleAt, error, data, history});
const publish = () => dashledge.emit(snapshot());

async function read() {
  busy = true;
  const now = Date.now();
  try {
    const wantStatus = now - statusAt >= STATUS_EVERY;
    const [resources, latest] = await Promise.all([call('cluster/resources'),
      wantStatus ? call('cluster/status').catch(() => status) : Promise.resolve(status)]);
    if (wantStatus) { status = latest; statusAt = now; }
    data = summarize(resources, status);
    sampleAt = Date.now();
    error = null;
    failures = 0;
    history.push({at: sampleAt, cpu: data.cpu, ram: data.capacity ? data.used / data.capacity : null});
    next = Date.now() + EVERY;
  } catch (e) {
    failures += 1;
    error = {kind: e?.kind || 'unreachable', message: str(String(e?.message || e), 200)};
    // A gap in the trend where the cluster didn't answer.
    history.push({at: Date.now(), cpu: null, ram: null});
    next = Date.now() + retryDelay(failures);
  } finally {
    trim(Date.now());
    // Kept for a restart; every 30 s is plenty for a ten-minute trend.
    if (Date.now() - storedAt >= 30 * SEC) { dashledge.storage.set('last', {data, sampleAt, history}); storedAt = Date.now(); }
    busy = false;
    publish();
  }
}

function due() {
  if (connection && !busy && next <= Date.now()) read();
}

// Retry: read now, forgetting the backoff.
dashledge.onCommand('refresh', () => {
  next = 0;
  failures = 0;
  due();
  return {ok: Boolean(connection)};
});

trim(Date.now());
publish();
due();
setInterval(due, SEC);
