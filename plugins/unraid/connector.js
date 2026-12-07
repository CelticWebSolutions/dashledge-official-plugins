// Unraid: array health, disks, containers and server activity, from the Unraid Management
// Agent's REST API (a community plugin for Unraid that serves api/v1/ on port 8043).
//
// The connection's address is the agent's API base, such as http://tower.local:8043/api/v1/.
// Dashledge adds the agent's API token (Authorization: Bearer), if the user set one, to every
// request to the connection, so this file never sees it. Every request only reads:
//   GET system    hostname, Unraid version, CPU, memory, CPU temperature, uptime   every 10 s
//   GET array     state, capacity, parity and parity check                       every 15 s
//   GET network   the LAN interface's receive and send rates                      every 6 s
//   GET disks     every disk's role, health, temperature, spin and I/O counters   every 12 s
//   GET docker    running containers with their CPU and memory                    every 20 s
//
// The view gets one object, the shape Dashledge's bundled Unraid widget drew from:
//   sections   one per read: {value, at} after a good read, with `error` and `kind` while
//              its latest read fails (the last good value stays, so the view can mark it)
//   history    the LAN interface's rates over the last 5 minutes
//   trends     system: CPU and memory over 5 minutes; disk: array and pool read and write
//              rates over 30 minutes, from the agent's disk counters; docker: each running
//              container's CPU and memory over 5 minutes
// The sections and the shorter trends survive a restart, so the view isn't blank and its
// charts don't start over.

const SEC = 1000, MIN = 60 * SEC;
const EVERY = {system: 10 * SEC, array: 15 * SEC, network: 6 * SEC, disks: 12 * SEC, docker: 20 * SEC};
const SHORT = 5 * MIN, LONG = 30 * MIN;
// Two disk samples further apart than this make no rate: the agent samples every 5 minutes.
const SAMPLE_GAP = 660;
const MAX_DISKS = 128, MAX_CONTAINERS = 300;
const STORE_EVERY = 30 * SEC;

const connection = dashledge.connection;
const base = connection ? connection.address.replace(/\/*$/, '/') : '';
// The server's host, to find the interface that carries the agent's address.
const host = (/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?(\[[^\]]*\]|[^:/?#]*)/i.exec(base) || [])[1] || '';

const str = (v, max = 120) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const bool = v => (typeof v === 'boolean' ? v : undefined);
// Copies only the named fields, each through its type, leaving out what's missing.
function select(object, fields) {
  const out = {};
  for (const [key, type] of Object.entries(fields)) {
    const value = type(object[key]);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

// The agent's timestamps carry nanoseconds, such as 2026-12-07T12:34:07.892844049-05:00.
// Keep milliseconds, which every Date.parse reads.
function time(v) {
  if (typeof v !== 'string') return NaN;
  return Date.parse(v.replace(/(\.\d{3})\d+/, '$1'));
}

// Which group a disk belongs to. view/assignments.js has the same rule for the view.
function assignment(d) {
  if (/^disk\d+$/i.test(d.name)) return 'Array data';
  if (/^parity\d*$/i.test(d.name)) return 'Array parity';
  if (d.role === 'cache' || d.role === 'pool' || (d.device && /^\/mnt\/[^/]+$/.test(d.mount_point || '')
    && !['/mnt/user', '/mnt/user0', '/mnt/disks', '/mnt/remotes'].includes(d.mount_point))) return 'Pool devices';
  return 'Other devices';
}

// Why a read failed: `auth` (the token was refused or is needed), `missing` (no such route:
// not the agent's API base), `format` (not the agent's JSON) or `unreachable`.
class ReadError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

async function call(path) {
  let response;
  try {
    response = await fetch(base + path, {headers: {accept: 'application/json'}});
  } catch (error) {
    throw new ReadError('unreachable', 'Server unreachable');
  }
  if (response.status === 401 || response.status === 403) throw new ReadError('auth', 'Access denied');
  if (response.status === 404) throw new ReadError('missing', 'Not the agent’s API address');
  if (!response.ok) throw new ReadError('unreachable', 'HTTP ' + response.status);
  try {
    return await response.json();
  } catch {
    throw new ReadError('format', 'Not the agent’s API address');
  }
}
const object = (json, what) => {
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new ReadError('format', 'Unreadable ' + what);
  return json;
};
const list = (json, what) => {
  if (!Array.isArray(json)) throw new ReadError('format', 'Unreadable ' + what);
  return json.filter(x => x && typeof x === 'object');
};

// ---- Parsers: what the view needs from each reply, and nothing else.

const parsers = {
  system: json => select(object(json, 'system'), {
    hostname: v => str(v, 80), version: v => str(v, 40), cpu_usage_percent: num, ram_usage_percent: num,
    cpu_temp_celsius: num, uptime_seconds: num,
  }),
  array: json => select(object(json, 'array'), {
    state: v => str(v, 40), used_percent: num, free_bytes: num, total_bytes: num, parity_valid: bool,
    parity_check_status: v => str(v, 60), parity_check_progress: num, num_data_disks: num, num_parity_disks: num,
  }),
  network(json) {
    const nics = list(json, 'network');
    const nic = (host && nics.find(n => n.ip_address === host)) || nics.find(n => n.name === 'br0');
    if (!nic) throw new ReadError('format', 'LAN interface unavailable');
    return select(nic, {name: v => str(v, 40), rx_bytes_per_sec: num, tx_bytes_per_sec: num, errors_received: num, errors_sent: num});
  },
  disks: json => list(json, 'disks').slice(0, MAX_DISKS).map(d => select(d, {
    name: v => str(v, 60) || '', model: v => str(v, 80), mount_point: v => str(v, 120), device: v => str(v, 40),
    role: v => str(v, 30), status: v => str(v, 30), temperature_celsius: num, smart_status: v => str(v, 30),
    smart_errors: num, spin_state: v => str(v, 30), used_bytes: num, free_bytes: num,
  })).filter(d => d.name),
  docker: json => list(json, 'docker').filter(c => c.state === 'running').slice(0, MAX_CONTAINERS).map(c => select(c, {
    name: v => str(v, 120), image: v => str(v, 200), state: v => str(v, 30), status: v => str(v, 120),
    cpu_percent: num, memory_usage_bytes: num,
  })).filter(c => c.name),
};

// ---- Trends.

function append(series, point, now, windowMs = SHORT) {
  if (point && (!series.length || point.at > series[series.length - 1].at)) series.push(point);
  while (series.length && series[0].at < now - windowMs) series.shift();
}

// Disk I/O from the agent's cumulative read and write counters: each new disk sample, against
// the one before, gives a rate per device, summed for the array and for the pools. A device
// that changed, was reset or went too long between samples gives no rate this time.
let previousDisks = new Map(), latestDisk = 0;
function sampleDisks(raw) {
  const devices = new Map();
  for (const d of raw) {
    if (typeof d.name !== 'string') continue;
    const group = assignment(d);
    if (group === 'Other devices' || !d.device || devices.has(d.device) || num(d.read_bytes) === undefined || num(d.write_bytes) === undefined) continue;
    const at = time(d.timestamp);
    if (Number.isFinite(at)) devices.set(d.device, {at, r: d.read_bytes, w: d.write_bytes, id: d.id ?? d.name, group, name: d.name});
  }
  const at = Math.max(0, ...[...devices.values()].map(d => d.at));
  if (at <= latestDisk) return null;
  const point = {at, start: latestDisk || at, read: null, write: null, poolRead: null, poolWrite: null, devices: {}};
  for (const [device, d] of devices) {
    const old = previousDisks.get(device), dt = (d.at - old?.at) / SEC;
    if (!old || old.id !== d.id || old.group !== d.group || !(dt > 0 && dt <= SAMPLE_GAP) || d.r < old.r || d.w < old.w) continue;
    const read = (d.r - old.r) / dt, write = (d.w - old.w) / dt;
    point.devices[d.name] = {read, write};
    const pool = d.group === 'Pool devices';
    point[pool ? 'poolRead' : 'read'] += read;
    point[pool ? 'poolWrite' : 'write'] += write;
  }
  previousDisks = devices;
  latestDisk = at;
  return point;
}

// ---- State.

let sections = {}, history = [], trends = {system: [], disk: [], docker: {}};
const due = {}, busy = {}, failures = {};
let storedAt = 0;

// After a restart: the last good readings (shown as stale until the next) and the trends.
// A disk point keeps its per-device rates only for the newest, which the inspector shows.
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  if (saved.sections && typeof saved.sections === 'object') {
    for (const name of Object.keys(EVERY)) {
      const s = saved.sections[name];
      if (s && typeof s === 'object' && num(s.at) && 'value' in s) sections[name] = {at: s.at, value: s.value};
    }
  }
  const points = v => (Array.isArray(v) ? v.filter(p => p && num(p.at)) : []);
  history = points(saved.history);
  if (saved.trends && typeof saved.trends === 'object') {
    trends.system = points(saved.trends.system);
    trends.disk = points(saved.trends.disk);
    if (saved.trends.docker && typeof saved.trends.docker === 'object') {
      for (const [name, series] of Object.entries(saved.trends.docker)) trends.docker[name] = points(series);
    }
  }
}

function trim(now) {
  while (history.length && history[0].at < now - SHORT) history.shift();
  append(trends.system, null, now);
  append(trends.disk, null, now, LONG);
  for (const [name, series] of Object.entries(trends.docker)) {
    append(series, null, now);
    if (!series.length) delete trends.docker[name];
  }
}

const snapshot = () => ({kind: 'unraid', connected: Boolean(connection), at: Date.now(), sections, history, trends});
const publish = () => dashledge.emit(snapshot());
function remember(now) {
  if (now - storedAt < STORE_EVERY) return;
  storedAt = now;
  const disk = trends.disk.map((p, i) => (i === trends.disk.length - 1 ? p : Object.assign({}, p, {devices: {}})));
  // A server with hundreds of containers can outgrow the storage: keep the rest without
  // their trends, and never let a failed write stop the view's update.
  try {
    dashledge.storage.set('last', {sections, history, trends: {system: trends.system, disk, docker: trends.docker}});
  } catch {
    try { dashledge.storage.set('last', {sections, history, trends: {system: trends.system, disk, docker: {}}}); } catch {}
  }
}

// After `n` failures in a row: the section's own interval, capped at 30 s, as the bundled
// widget did; then 1 and 2 minutes, so a server that's off isn't asked every few seconds.
const retryDelay = (name, n) => (n <= 3 ? Math.min(EVERY[name], 30 * SEC) : n <= 6 ? MIN : 2 * MIN);

async function read(name) {
  busy[name] = true;
  const now = Date.now();
  try {
    const raw = await call(name);
    const value = parsers[name](raw);
    const at = Date.now();
    if (name === 'system') append(trends.system, {at, cpu: value.cpu_usage_percent ?? null, mem: value.ram_usage_percent ?? null}, at);
    if (name === 'network') history.push({at, rx: value.rx_bytes_per_sec ?? null, tx: value.tx_bytes_per_sec ?? null});
    if (name === 'disks') append(trends.disk, sampleDisks(list(raw, 'disks').slice(0, MAX_DISKS)), at, LONG);
    if (name === 'docker') {
      const running = new Set(value.map(c => c.name));
      for (const key of Object.keys(trends.docker)) if (!running.has(key)) delete trends.docker[key];
      for (const c of value) {
        if (!trends.docker[c.name]) trends.docker[c.name] = [];
        append(trends.docker[c.name], {at, cpu: c.cpu_percent ?? null, mem: c.memory_usage_bytes ?? null}, at);
      }
    }
    sections[name] = {at, value};
    failures[name] = 0;
    due[name] = at + EVERY[name];
  } catch (error) {
    failures[name] = (failures[name] || 0) + 1;
    const message = str(String(error?.message || error), 120) || 'Server unreachable';
    sections[name] = Object.assign({}, sections[name], {error: message, kind: error?.kind || 'unreachable'});
    due[name] = now + retryDelay(name, failures[name]);
  } finally {
    busy[name] = false;
    const at = Date.now();
    trim(at);
    remember(at);
    publish();
  }
}

function tick() {
  if (!connection) return;
  const now = Date.now();
  for (const name of Object.keys(EVERY)) if (!busy[name] && !(due[name] > now)) read(name);
}

// Retry: read everything now, forgetting the backoff.
dashledge.onCommand('refresh', () => {
  for (const name of Object.keys(EVERY)) { due[name] = 0; failures[name] = 0; }
  tick();
  return {ok: Boolean(connection)};
});

trim(Date.now());
publish();
tick();
setInterval(tick, SEC);
