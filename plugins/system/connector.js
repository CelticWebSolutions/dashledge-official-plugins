// System: machines' CPU, memory, GPU, sensors, disks and network, from Dashledge Host Helper
// running on each (https://github.com/dgruhin-hrizn/dashledge-helper, API version 1).
//
// A placement holds up to eight Host Helper connections, one per machine. Dashledge adds each
// helper's token (Authorization: Bearer …) to the requests to its own connection and checks
// its certificate against that connection's saved CA, so this file never sees either. Every
// request only reads:
//   GET v1/health   the API version, before anything else     at start, and after a failure
//   GET v1/live     CPU, memory, network and disk activity      every second
//   GET v1/gpu      GPUs: load, memory, temperature, power      every 2 s
//   GET v1/sensors  temperatures, fans, power, batteries        every 2 s
//   GET v1/disks    volumes                                     every 30 s
//   GET v1/system   host name, OS, CPU model, memory size       every minute
//
// One connector serves every placement on the same connections, and settings reach only the
// views, so each view says which machines it shows with the `watch` command. A machine is
// read every second only while a view has asked for it in the last minute; until any view
// asks, only the first connection is. The others are read once a minute, for their names.
//
// Host Helper 0.1.0 has no v1/gpu or v1/sensors. Their 404 means "not offered by this
// helper", not a wrong address: the rest still reads, and those two are tried again every
// five minutes, in case the helper was updated.
//
// The view gets one object: each machine with its latest readings, 90 seconds of history for
// the charts, and why its latest read failed if it did. The machines' last readings survive a
// restart, so the view shows them as stale until each helper answers again.

const SEC = 1000;
const EVERY = SEC, EXTRA_EVERY = 2 * SEC, DISKS_EVERY = 30 * SEC, SYSTEM_EVERY = 60 * SEC, WINDOW = 90 * SEC;
const IDLE_EVERY = 60 * SEC, WATCH_FOR = 60 * SEC, OLD_HELPER_EVERY = 5 * 60 * SEC;
const COLUMN = 3 * SEC, COLUMNS = 30, MAX_CORES = 256, MAX_VOLUMES = 32, MAX_MACHINES = 8;
const MAX_GPUS = 8, MAX_PROCESSES = 8, MAX_TEMPS = 32, MAX_FANS = 16, MAX_POWER = 16, MAX_BATTERIES = 4;
const API_VERSION = 1;

const str = (v, max = 120) => (typeof v === 'string' ? v.slice(0, max) : null);
const num = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const pct = v => (num(v) === null ? null : Math.min(100, v));
const bool = v => (typeof v === 'boolean' ? v : null);
const list = (v, max, read) => (Array.isArray(v) ? v.slice(0, max).filter(x => x && typeof x === 'object').map(read) : null);

// A machine's ID: its address without the scheme, as a settings value (1–128 of letters,
// digits and . _ : @ / -), so a placement's choice follows the machine, not its position.
function machineId(address) {
  const bare = String(address || '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  return bare.replace(/[^a-z0-9._:@/-]/g, '-').slice(0, 128) || 'machine';
}
const hostOf = address => String(address || '').replace(/^https?:\/\//i, '').replace(/[/:].*$/, '').replace(/^\[|\]$/g, '');

// Why a read failed: `auth` (the token was refused), `forbidden` (the helper doesn't accept
// this computer's address), `missing` (no helper at this address), `version` (a helper
// with an API this plugin doesn't know), `format` (not the helper's JSON) or `unreachable`
// (no answer, or another HTTP error). The view offers the connection's fix for the first
// five and Retry for the last.
class ReadError extends Error {
  constructor(kind, message, status) { super(message); this.kind = kind; this.status = status; }
}

async function call(base, path) {
  let response;
  try {
    response = await fetch(base + path, {headers: {accept: 'application/json'}});
  } catch (error) {
    throw new ReadError('unreachable', 'Host Helper didn’t answer. Check the address, that port 7820 is open, and the CA certificate. ' + (str(String(error?.message || error)) || ''));
  }
  if (response.status === 401) throw new ReadError('auth', 'Host Helper refused the token. Pair again with dashledge-helper pair and enter the new token.', 401);
  if (response.status === 403) throw new ReadError('forbidden', 'Host Helper doesn’t accept this computer’s address. Add its network to allow in the helper’s helper.toml.', 403);
  if (response.status === 404) throw new ReadError('missing', 'This address has no Host Helper. Use the Address line from dashledge-helper pair.', 404);
  if (response.status === 429) throw new ReadError('unreachable', 'Host Helper asked Dashledge to slow down (HTTP 429).', 429);
  if (!response.ok) throw new ReadError('unreachable', 'Host Helper answered HTTP ' + response.status + '.', response.status);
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
    // What this machine can't give: `sensors.fans`, `gpu` and the like.
    missing: (list(body.missing, 16, m => str(m.reading, 40)) || []).filter(Boolean),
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

// GPUs, the working one first (the helper lists NVIDIA, then AMD, then Intel). `null` when
// the helper can't read GPUs on this machine; an empty list when it found none.
const VENDORS = ['apple', 'nvidia', 'amd', 'intel', 'other'];
function readGpu(body) {
  if (!('gpus' in body)) throw new ReadError('format', 'This address answered with something that isn’t Host Helper.');
  return list(body.gpus, MAX_GPUS, g => ({
    vendor: VENDORS.includes(g.vendor) ? g.vendor : 'other', model: str(g.model, 80), cores: num(g.cores),
    utilization: pct(g.utilizationPercent), memoryUsedBytes: num(g.memoryUsedBytes), memoryTotalBytes: num(g.memoryTotalBytes),
    sharedMemory: bool(g.sharedMemory), celsius: num(g.celsius), watts: num(g.watts),
    processes: list(g.processes, MAX_PROCESSES, p => ({name: str(p.name, 64) || '?', memoryBytes: num(p.memoryBytes)})),
  }));
}

// Sensors, each list `null` when the helper can't read it here and empty when there is none.
const KINDS = ['cpu', 'gpu', 'memory', 'disk', 'battery', 'board', 'system', 'other'];
const kind = k => (KINDS.includes(k) ? k : 'other');
function readSensors(body) {
  if (!('temperatures' in body)) throw new ReadError('format', 'This address answered with something that isn’t Host Helper.');
  return {
    temperatures: list(body.temperatures, MAX_TEMPS, t => ({label: str(t.label, 64), kind: kind(t.kind), celsius: num(t.celsius), criticalCelsius: num(t.criticalCelsius)})),
    fans: list(body.fans, MAX_FANS, f => ({label: str(f.label, 64), rpm: num(f.rpm), minRpm: num(f.minRpm), maxRpm: num(f.maxRpm)})),
    power: list(body.power, MAX_POWER, p => ({label: str(p.label, 64), kind: kind(p.kind), watts: num(p.watts)})),
    batteries: list(body.batteries, MAX_BATTERIES, b => ({label: str(b.label, 64), percent: pct(b.percent), charging: bool(b.charging), pluggedIn: bool(b.pluggedIn),
      minutesToEmpty: num(b.minutesToEmpty), minutesToFull: num(b.minutesToFull), cycleCount: num(b.cycleCount), healthPercent: pct(b.healthPercent)})),
  };
}

const retryDelay = failures => [1, 5, 15, 30, 60][Math.min(Math.max(failures, 1), 5) - 1] * SEC;

const machines = (dashledge.connections?.length ? dashledge.connections : dashledge.connection ? [dashledge.connection] : [])
  .filter(c => c && typeof c.address === 'string' && c.address)
  .slice(0, MAX_MACHINES)
  .map((connection, index) => ({
    index, id: machineId(connection.address), name: str(connection.name, 80) || '', host: hostOf(connection.address),
    base: connection.address.endsWith('/') ? connection.address : connection.address + '/',
    system: null, disks: null, live: null, gpus: undefined, sensors: undefined, sampleAt: null, error: null,
    // `undefined` until read; `old` for a helper without the route (0.1.0).
    gpuRoute: null, sensorsRoute: null,
    checked: false, failures: 0, busy: false, next: 0, systemAt: 0, disksAt: 0, gpuAt: 0, sensorsAt: 0,
    askedAt: 0, history: [], columns: [], column: null,
  }))
  // Two connections to the same helper are one machine.
  .filter((m, i, all) => all.findIndex(o => o.id === m.id) === i);

// The last readings of every machine, by ID, trimmed to fit storage.
const saved = dashledge.storage.get('machines');
if (saved && typeof saved === 'object') {
  for (const m of machines) {
    const s = saved[m.id];
    if (!s || typeof s !== 'object') continue;
    if (s.system && typeof s.system === 'object') m.system = s.system;
    if (Array.isArray(s.disks)) m.disks = s.disks;
    if (s.live && typeof s.live === 'object') { m.live = s.live; m.sampleAt = num(s.sampleAt); }
    if (s.gpus === null || Array.isArray(s.gpus)) m.gpus = s.gpus;
    if (s.sensors === null || (s.sensors && typeof s.sensors === 'object')) m.sensors = s.sensors;
  }
}
let storedAt = 0, lastAsk = 0, dirty = true;

function stored() {
  const out = {};
  for (const m of machines) {
    if (!m.system && !m.live) continue;
    const topTemps = m.sensors?.temperatures ? [...m.sensors.temperatures].sort((a, b) => (b.celsius ?? -1) - (a.celsius ?? -1)).slice(0, 12) : m.sensors?.temperatures;
    out[m.id] = {
      system: m.system, disks: m.disks?.slice(0, 8) ?? null, sampleAt: m.sampleAt,
      live: m.live ? {...m.live, cores: []} : null,
      gpus: Array.isArray(m.gpus) ? m.gpus.slice(0, 2).map(g => ({...g, processes: null})) : m.gpus ?? undefined,
      sensors: m.sensors ? {...m.sensors, temperatures: topTemps, fans: m.sensors.fans?.slice(0, 4) ?? null, power: m.sensors.power?.slice(0, 4) ?? null} : m.sensors ?? undefined,
    };
  }
  return out;
}
function store(now) {
  if (now - storedAt < 30 * SEC) return;
  storedAt = now;
  try { dashledge.storage.set('machines', stored()); } catch { /* A full store keeps the last good save. */ }
}

// A machine is read every second while a view shows it, else once a minute for its name.
const watched = (m, now) => (lastAsk && now - lastAsk < WATCH_FOR ? now - m.askedAt < WATCH_FOR : m.index === 0);

function gpuLoad(gpus) { return Array.isArray(gpus) && gpus[0] ? gpus[0].utilization : null; }
function record(m, now) {
  const mem = m.live.memory.totalBytes ? 100 * m.live.memory.usedBytes / m.live.memory.totalBytes : null;
  m.history.push({at: now, cpu: m.live.cpu, mem, rx: m.live.rx, tx: m.live.tx, gpu: gpuLoad(m.gpus)});
  const slot = Math.floor(now / COLUMN);
  if (m.column && m.column.slot !== slot) { m.columns.push(averages(m.column)); m.column = null; }
  if (!m.column) m.column = {slot, sums: [], counts: []};
  m.live.cores.forEach((v, i) => { if (v !== null) { m.column.sums[i] = (m.column.sums[i] || 0) + v; m.column.counts[i] = (m.column.counts[i] || 0) + 1; } });
  m.column.width = m.live.cores.length;
}
const averages = c => Array.from({length: c.width}, (_, i) => (c.counts[i] ? c.sums[i] / c.counts[i] : null));
function gap(m, now) {
  m.history.push({at: now, cpu: null, mem: null, rx: null, tx: null, gpu: null});
  if (m.column) { m.columns.push(averages(m.column)); m.column = null; }
  m.columns.push([]);
}
function trim(m, now) {
  while (m.history.length && m.history[0].at < now - WINDOW) m.history.shift();
  if (m.columns.length > COLUMNS) m.columns = m.columns.slice(-COLUMNS);
}
// A machine no view shows keeps no charts: they would only be stale when it's shown again.
function forget(m) { m.history = []; m.columns = []; m.column = null; }

// v1/gpu and v1/sensors: their reply, or `old` when this helper predates them. Any other
// failure keeps the last reading; the live read says what's wrong with the machine.
async function optional(m, route, read) {
  try { return {value: read(await call(m.base, route))}; } catch (e) {
    if (e.status === 404) return {old: true};
    return null;
  }
}

async function readMachine(m) {
  m.busy = true;
  const now = Date.now(), watching = watched(m, now);
  try {
    if (!m.checked) {
      const health = await call(m.base, 'v1/health');
      if (health.apiVersion !== API_VERSION) throw new ReadError('version', 'This Host Helper speaks API version ' + (num(health.apiVersion) ?? '?') + '. Update the System plugin or the helper so both use version 1.');
      m.checked = true;
    }
    if (!watching) {
      // Not shown anywhere: the machine's name and what it runs, for the Machines setting.
      m.system = readSystem(await call(m.base, 'v1/system'));
      m.systemAt = now;
      m.error = null;
      m.failures = 0;
      m.next = now + IDLE_EVERY;
      return;
    }
    const due = (at, every) => now - at >= every;
    const extraEvery = route => (m[route] === 'old' ? OLD_HELPER_EVERY : EXTRA_EVERY);
    const wantSystem = due(m.systemAt, SYSTEM_EVERY), wantDisks = due(m.disksAt, DISKS_EVERY);
    const wantGpu = due(m.gpuAt, extraEvery('gpuRoute')), wantSensors = due(m.sensorsAt, extraEvery('sensorsRoute'));
    const [liveBody, systemBody, disksBody, gpu, sensors] = await Promise.all([
      call(m.base, 'v1/live'),
      wantSystem ? call(m.base, 'v1/system') : null,
      wantDisks ? call(m.base, 'v1/disks').catch(e => (m.disks ? null : Promise.reject(e))) : null,
      wantGpu ? optional(m, 'v1/gpu', readGpu) : null,
      wantSensors ? optional(m, 'v1/sensors', readSensors) : null,
    ]);
    m.live = readLive(liveBody);
    if (systemBody) { m.system = readSystem(systemBody); m.systemAt = now; }
    if (disksBody) { m.disks = readDisks(disksBody); m.disksAt = now; }
    if (wantGpu) m.gpuAt = now;
    if (gpu) { m.gpuRoute = gpu.old ? 'old' : 'ok'; m.gpus = gpu.old ? undefined : gpu.value; }
    if (wantSensors) m.sensorsAt = now;
    if (sensors) { m.sensorsRoute = sensors.old ? 'old' : 'ok'; m.sensors = sensors.old ? undefined : sensors.value; }
    m.sampleAt = Date.now();
    m.error = null;
    m.failures = 0;
    record(m, m.sampleAt);
    m.next = now + EVERY;
  } catch (e) {
    m.failures += 1;
    m.error = {kind: e?.kind || 'unreachable', message: str(String(e?.message || e), 240)};
    // Check the version again once the helper is back: it may have been updated.
    m.checked = false;
    if (watching) gap(m, Date.now());
    m.next = Date.now() + retryDelay(m.failures);
  } finally {
    trim(m, Date.now());
    m.busy = false;
    dirty = true;
    // One emit for the machines read together, once the last of them answers.
    if (!machines.some(x => x.busy)) { store(Date.now()); publish(); }
  }
}

const view = (m, now) => ({
  id: m.id, name: m.name, host: m.host, watched: watched(m, now),
  sampleAt: m.sampleAt, error: m.error, system: m.system, disks: m.disks, live: m.live,
  // undefined (not read yet, or a helper without the route) is left out of the JSON.
  gpus: m.gpus, sensors: m.sensors,
  gpuRoute: m.gpuRoute, sensorsRoute: m.sensorsRoute,
  history: m.history,
  cores: m.column ? [...m.columns, averages(m.column)].slice(-COLUMNS) : m.columns,
});
const snapshot = () => {
  const now = Date.now();
  return {connected: machines.length > 0, at: now, machines: machines.map(m => view(m, now))};
};
function publish() { dirty = false; dashledge.emit(snapshot()); }

function tick() {
  const now = Date.now();
  for (const m of machines) {
    if (!watched(m, now) && m.history.length) { forget(m); dirty = true; }
    // A machine just asked for is read at once, not at its next idle read.
    if (!m.busy && (m.next <= now || (watched(m, now) && m.next - now > EVERY && !m.error))) readMachine(m);
  }
  if (dirty) { store(now); publish(); }
}

// Retry: read now, forgetting the backoff. With `machine`, that one only.
dashledge.onCommand('refresh', (args = {}) => {
  for (const m of machines) if (!args?.machine || m.id === args.machine) { m.next = 0; m.failures = 0; }
  tick();
  return {ok: machines.length > 0};
});

// A view names the machines it shows: those are read every second for the next minute.
dashledge.onCommand('watch', (args = {}) => {
  const ids = Array.isArray(args?.machines) ? args.machines.filter(id => typeof id === 'string').slice(0, MAX_MACHINES) : [];
  const now = Date.now();
  let known = 0;
  for (const m of machines) if (ids.includes(m.id)) { m.askedAt = now; known++; }
  if (known) lastAsk = now;
  tick();
  return {ok: known > 0, watching: known};
});

publish();
tick();
setInterval(tick, 250);
