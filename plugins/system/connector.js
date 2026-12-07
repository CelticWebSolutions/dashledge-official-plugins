// System: one machine's CPU, memory, disks and network, from Dashledge Host Helper running
// on it (https://github.com/dgruhin-hrizn/dashledge-helper, API version 1).
//
// Dashledge adds the helper's token (Authorization: Bearer …) to every request to the
// connection and checks the helper's certificate against the connection's saved CA, so
// this file never sees either. Every request only reads:
//   GET v1/health   the API version, before anything else     at start, and after a failure
//   GET v1/live     CPU, memory, network and disk activity      every second
//   GET v1/disks    volumes                                     every 30 s
//   GET v1/system   host name, OS, CPU model, memory size       every minute
//
// The view gets one object: the machine (`system`), its volumes (`disks`), the latest live
// reading (`live`), 90 seconds of history for the charts, and why the latest read failed if
// it did. The machine, its volumes and the last reading survive a restart, so the view
// shows them as stale until the helper answers again.

const SEC = 1000;
const EVERY = SEC, DISKS_EVERY = 30 * SEC, SYSTEM_EVERY = 60 * SEC, WINDOW = 90 * SEC;
const COLUMN = 3 * SEC, COLUMNS = 30, MAX_CORES = 256, MAX_VOLUMES = 32;
const API_VERSION = 1;

const connection = dashledge.connection;
const base = connection ? connection.address : '';

const str = (v, max = 120) => (typeof v === 'string' ? v.slice(0, max) : null);
const num = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const pct = v => (num(v) === null ? null : Math.min(100, v));

// Why a read failed: `auth` (the token was refused), `forbidden` (the helper doesn't accept
// this computer's address), `missing` (no helper at this address), `version` (a helper
// with an API this plugin doesn't know), `format` (not the helper's JSON) or `unreachable`
// (no answer, or another HTTP error). The view offers the connection's fix for the first
// five and Retry for the last.
class ReadError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

async function call(path) {
  let response;
  try {
    response = await fetch(base + path, {headers: {accept: 'application/json'}});
  } catch (error) {
    throw new ReadError('unreachable', 'Host Helper didn’t answer. Check the address, that port 7820 is open, and the CA certificate. ' + (str(String(error?.message || error)) || ''));
  }
  if (response.status === 401) throw new ReadError('auth', 'Host Helper refused the token. Pair again with dashledge-helper pair and enter the new token.');
  if (response.status === 403) throw new ReadError('forbidden', 'Host Helper doesn’t accept this computer’s address. Add its network to allow in the helper’s helper.toml.');
  if (response.status === 404) throw new ReadError('missing', 'This address has no Host Helper. Use the Address line from dashledge-helper pair.');
  if (response.status === 429) throw new ReadError('unreachable', 'Host Helper asked Dashledge to slow down (HTTP 429).');
  if (!response.ok) throw new ReadError('unreachable', 'Host Helper answered HTTP ' + response.status + '.');
  let body;
  try { body = await response.json(); } catch { body = null; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ReadError('format', 'This address answered with something that isn’t Host Helper.');
  return body;
}

// Interfaces whose traffic also crosses a physical one, or never leaves the machine:
// loopback, VPN tunnels, VM and container bridges. Leaving them out keeps traffic from
// being counted twice.
const VIRTUAL = /^(lo\d*$|loopback|utun|tun|tap|wg|tailscale|zt|awdl|llw|anpi|ap\d|bridge|gif|stf|pktap|nan\d|vmenet|vmnet|veth|docker|br-|virbr|vnet|cni|flannel|cali|kube|vEthernet|isatap|teredo)/i;
function physical(name) { return typeof name === 'string' && !VIRTUAL.test(name); }

function readSystem(body) {
  const os = body.os || {}, cpu = body.cpu || {};
  return {
    hostName: str(body.hostName, 80),
    model: str(body.model, 80),
    os: {name: str(os.name, 60), version: str(os.version, 60), longVersion: str(os.longVersion, 80), arch: str(os.arch, 20), distribution: str(os.distribution, 30)},
    cpu: {brand: str(cpu.brand, 80), physicalCores: num(cpu.physicalCores), logicalCores: num(cpu.logicalCores), frequencyMhz: num(cpu.frequencyMhz)},
    memory: {totalBytes: num(body.memory?.totalBytes)},
    bootTime: num(body.bootTime),
  };
}

function readDisks(body) {
  if (!Array.isArray(body.volumes)) throw new ReadError('format', 'This address answered with something that isn’t Host Helper.');
  return body.volumes.slice(0, MAX_VOLUMES).map(v => ({
    mount: str(v.mount, 200) || '?', fileSystem: str(v.fileSystem, 30), kind: str(v.kind, 10),
    removable: v.removable === true, totalBytes: num(v.totalBytes), usedBytes: num(v.usedBytes), availableBytes: num(v.availableBytes),
  })).filter(v => v.totalBytes > 0);
}

function readLive(body) {
  if (!body.cpu || !body.memory) throw new ReadError('format', 'This address answered with something that isn’t Host Helper.');
  const nics = Array.isArray(body.network) ? body.network.filter(n => physical(n?.name)) : [];
  const sum = key => nics.reduce((s, n) => s + (num(n[key]) ?? 0), 0);
  const load = body.cpu.load && typeof body.cpu.load === 'object' ? {one: num(body.cpu.load.one), five: num(body.cpu.load.five), fifteen: num(body.cpu.load.fifteen)} : null;
  return {
    sampledAt: num(body.sampledAt),
    cpu: pct(body.cpu.percent),
    cores: Array.isArray(body.cpu.cores) ? body.cpu.cores.slice(0, MAX_CORES).map(pct) : [],
    load,
    memory: {totalBytes: num(body.memory.totalBytes), usedBytes: num(body.memory.usedBytes), availableBytes: num(body.memory.availableBytes),
      swapTotalBytes: num(body.memory.swapTotalBytes), swapUsedBytes: num(body.memory.swapUsedBytes)},
    rx: nics.length ? sum('receivedBytesPerSecond') : null,
    tx: nics.length ? sum('transmittedBytesPerSecond') : null,
    read: num(body.disk?.readBytesPerSecond),
    write: num(body.disk?.writtenBytesPerSecond),
  };
}

const retryDelay = failures => [1, 5, 15, 30, 60][Math.min(Math.max(failures, 1), 5) - 1] * SEC;
let system = null, disks = null, live = null, sampleAt = null, error = null;
let checked = false, failures = 0, systemAt = 0, disksAt = 0, busy = false, next = 0, storedAt = 0;
// 90 s of {at, cpu, mem, rx, tx}, and the cores' load in 3-second columns for the heatmap.
let history = [], columns = [], column = null;

const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  if (saved.system && typeof saved.system === 'object') system = saved.system;
  if (Array.isArray(saved.disks)) disks = saved.disks;
  if (saved.live && typeof saved.live === 'object') { live = saved.live; sampleAt = num(saved.sampleAt); }
}

function record(now) {
  const mem = live.memory.totalBytes ? 100 * live.memory.usedBytes / live.memory.totalBytes : null;
  history.push({at: now, cpu: live.cpu, mem, rx: live.rx, tx: live.tx});
  const slot = Math.floor(now / COLUMN);
  if (column && column.slot !== slot) { columns.push(averages(column)); column = null; }
  if (!column) column = {slot, sums: [], counts: []};
  live.cores.forEach((v, i) => { if (v !== null) { column.sums[i] = (column.sums[i] || 0) + v; column.counts[i] = (column.counts[i] || 0) + 1; } });
  column.width = live.cores.length;
}
const averages = c => Array.from({length: c.width}, (_, i) => (c.counts[i] ? c.sums[i] / c.counts[i] : null));
function gap(now) {
  history.push({at: now, cpu: null, mem: null, rx: null, tx: null});
  if (column) { columns.push(averages(column)); column = null; }
  columns.push([]);
}
function trim(now) {
  while (history.length && history[0].at < now - WINDOW) history.shift();
  if (columns.length > COLUMNS) columns = columns.slice(-COLUMNS);
}

const snapshot = () => ({connected: Boolean(connection), at: Date.now(), sampleAt, error, system, disks, live, history,
  cores: column ? [...columns, averages(column)].slice(-COLUMNS) : columns});
const publish = () => dashledge.emit(snapshot());

async function read() {
  busy = true;
  const now = Date.now();
  try {
    if (!checked) {
      const health = await call('v1/health');
      if (health.apiVersion !== API_VERSION) throw new ReadError('version', 'This Host Helper speaks API version ' + (num(health.apiVersion) ?? '?') + '. Update the System plugin or the helper so both use version 1.');
      checked = true;
    }
    const wantSystem = now - systemAt >= SYSTEM_EVERY, wantDisks = now - disksAt >= DISKS_EVERY;
    const [liveBody, systemBody, disksBody] = await Promise.all([
      call('v1/live'),
      wantSystem ? call('v1/system') : null,
      wantDisks ? call('v1/disks').catch(e => (disks ? null : Promise.reject(e))) : null,
    ]);
    live = readLive(liveBody);
    if (systemBody) { system = readSystem(systemBody); systemAt = now; }
    if (disksBody) { disks = readDisks(disksBody); disksAt = now; }
    sampleAt = Date.now();
    error = null;
    failures = 0;
    record(sampleAt);
    next = now + EVERY;
  } catch (e) {
    failures += 1;
    error = {kind: e?.kind || 'unreachable', message: str(String(e?.message || e), 240)};
    // Check the version again once the helper is back: it may have been updated.
    checked = false;
    gap(Date.now());
    next = Date.now() + retryDelay(failures);
  } finally {
    trim(Date.now());
    if (Date.now() - storedAt >= 30 * SEC) { dashledge.storage.set('last', {system, disks, live, sampleAt}); storedAt = Date.now(); }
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

publish();
due();
setInterval(due, 250);
