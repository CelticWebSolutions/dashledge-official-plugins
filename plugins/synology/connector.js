// Synology DSM: storage, load, drives and the DSM version of one Synology NAS.
//
// Dashledge signs in to DSM with the connection's username and password (SYNO.API.Auth,
// format=cookie) and puts DSM's `id` session cookie on every request to the connection.
// This file never sees the password or the session. It only reads, through DSM's Web API
// at webapi/<path>?api=…&version=…&method=…:
//   SYNO.API.Info                 query      where each API below lives, once at the start
//   SYNO.Core.System.Utilization  get        CPU, memory and network, every 5 seconds
//   SYNO.Storage.CGI.Storage      load_info  volumes, pools and drives, every minute
//   SYNO.DSM.Info                 getinfo    model, DSM version, temperature, uptime, every minute
//   SYNO.Core.System              info       the NAS's server name (type=network), every 10 minutes
//   SYNO.Core.Upgrade.Server      check      whether a DSM update is available, every 6 hours
// It never signs out (that would end the session Dashledge shares with every placement) and
// never calls a method that changes the NAS.
//
// DSM answers HTTP 200 even when it refuses: {"success": false, "error": {"code": …}}. So
// every reply's `success` is checked here.
// - 106, 107, 119 and 150 mean DSM ended the session. Dashledge signs in again only when a
//   server answers 401 or 403, which DSM never does, and this connector can't sign in
//   itself. So the view tells the user to open Settings → Widgets → Synology DSM and press
//   Test, which signs in afresh. Until then reads slow to once a minute. Recovering on its
//   own needs a Dashledge change: a "session expired" JSON check for `login` auth.
// - 105 means this account may not read that API: that section says so, the rest still work.
// - 102–104 mean this DSM doesn't offer the API: that section is left out.
// Sign-in itself (SYNO.API.Auth) is Dashledge's, so its error codes (400–410) never reach
// this file: Dashledge reports a failed sign-in as a fetch error, handled in get().
// When Dashledge's own sign-in fails (wrong password, 2-step verification), every read
// stops for 5 minutes, or until Retry. Polling on would make Dashledge post the sign-in
// form every 15 seconds, and DSM's auto block would soon lock this Mac out of the NAS.
//
// The view gets one object: {connected, at, problem, server, system, load, storage, update}.
// Each section keeps its last good data with when it was read and why the latest read
// failed, if it did. The last good storage, system, server and update survive a restart.

const TICK = 1000;
const EVERY = {load: 5 * 1000, storage: 60 * 1000, system: 60 * 1000, server: 10 * 60 * 1000, update: 6 * 60 * 60 * 1000};
const SESSION_EVERY = 60 * 1000;            // while DSM says the session ended
const PERMISSION_EVERY = 10 * 60 * 1000;    // a section this account may not read
const MISSING_EVERY = 6 * 60 * 60 * 1000;   // a section this DSM doesn't offer
const SIGNIN_HOLD = 5 * 60 * 1000;          // after Dashledge's sign-in failed
const INFO_EVERY = 60 * 60 * 1000;          // where the APIs live
const SAVE_EVERY = 60 * 1000;
const HISTORY = 72;                         // load samples kept for the trend lines (6 minutes)
const MAX_VOLUMES = 32;
const MAX_DISKS = 64;
const SECTIONS = ['load', 'storage', 'system', 'server', 'update'];

// What each section reads. `version` is the version this file understands; SYNO.API.Info
// may lower it to what the NAS offers.
const READS = {
  load: {api: 'SYNO.Core.System.Utilization', version: 1, method: 'get'},
  storage: {api: 'SYNO.Storage.CGI.Storage', version: 1, method: 'load_info'},
  system: {api: 'SYNO.DSM.Info', version: 2, method: 'getinfo'},
  server: {api: 'SYNO.Core.System', version: 1, method: 'info', extra: '&type=network'},
  update: {api: 'SYNO.Core.Upgrade.Server', version: 1, method: 'check'},
};

const connection = dashledge.connection;
const base = connection ? connection.address : '';

const str = (v, max = 120) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = v => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
};

// ---- Requests -------------------------------------------------------------------------

// Why a read failed: `signin` (Dashledge couldn't sign in), `session` (DSM ended it),
// `permission` (105), `missing` (102–104), `format` (not DSM's JSON), `unreachable`, `api`.
class DsmError extends Error {
  constructor(kind, message, code) { super(message); this.kind = kind; this.code = code ?? null; }
}
const problem = error => ({kind: error?.kind || 'unreachable', code: error?.code ?? null, message: str(String(error?.message || error), 320)});

const CODES = {
  102: ['missing', 'This DSM doesn’t offer this reading.'],
  103: ['missing', 'This DSM doesn’t offer this reading.'],
  104: ['missing', 'This DSM doesn’t offer this reading.'],
  105: ['permission', 'This DSM account may not read this. Add it to the administrators group.'],
  106: ['session', 'DSM ended the session after a timeout.'],
  107: ['session', 'DSM ended the session: the account signed in somewhere else.'],
  119: ['session', 'DSM no longer knows the session, as after a restart.'],
  150: ['session', 'DSM ended the session: this computer’s address changed.'],
  // No sign-in codes (400–410): those are SYNO.API.Auth's, which only Dashledge calls. Other
  // APIs reuse numbers in the 400s for their own errors, which stay plain `api` errors.
};
function refused(code) {
  const [kind, message] = CODES[code] || ['api', 'DSM refused the request'];
  return new DsmError(kind, message + (code ? ' (DSM error ' + code + ')' : ''), code);
}

// Where each API lives: {api: {path, version}}. Filled from SYNO.API.Info.
let apis = null, apisAt = 0;
// The kind of the latest failure, and whether any signed-in read has worked since the start.
let lastKind = null, everRead = false;

async function get(url) {
  let response;
  try {
    response = await fetch(url, {headers: {accept: 'application/json'}});
  } catch (error) {
    const message = str(String(error?.message || error), 160);
    // Dashledge's own sign-in errors: "Sign-in didn’t start a session…", "Sign-in was
    // refused…", "Sign-in failed a moment ago…". Right after the NAS didn't answer, the last
    // one only repeats that failure, so it stays `unreachable`.
    if (/sign-in (didn|was|failed)/i.test(message)) {
      if (/a moment ago/i.test(message) && lastKind === 'unreachable') throw new DsmError('unreachable', 'The NAS didn’t answer. ' + message);
      throw new DsmError('signin', message);
    }
    throw new DsmError('unreachable', 'The NAS didn’t answer. ' + message);
  }
  if (response.status === 401 || response.status === 403) {
    throw new DsmError('signin', 'DSM refused the sign-in (HTTP ' + response.status + ').');
  }
  if (!response.ok) throw new DsmError('unreachable', 'The NAS answered HTTP ' + response.status + '.');
  let body;
  try {
    body = await response.json();
  } catch {
    throw new DsmError('format', 'The address answered with something that isn’t DSM’s API. Check it’s the DSM address, such as https://nas.local:5001/.');
  }
  if (!body || typeof body !== 'object' || typeof body.success !== 'boolean') {
    throw new DsmError('format', 'The address answered with JSON that isn’t DSM’s API.');
  }
  if (!body.success) throw refused(num(body.error?.code));
  return body.data && typeof body.data === 'object' ? body.data : {};
}

async function locate(now) {
  if (apis && now - apisAt < INFO_EVERY) return;
  const query = SECTIONS.map(s => READS[s].api).join(',');
  let data;
  try {
    data = await get(base + 'webapi/entry.cgi?api=SYNO.API.Info&version=1&method=query&query=' + query);
  } catch (error) {
    if (error.kind === 'signin' || error.kind === 'unreachable') throw error;
    data = null;   // An older or unusual DSM: fall back to entry.cgi and the versions above.
  }
  const found = {};
  for (const section of SECTIONS) {
    const read = READS[section];
    const info = data && data[read.api];
    if (data && !info) { found[read.api] = null; continue; }
    const path = info && /^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*\.cgi$/.test(String(info.path)) ? info.path : 'entry.cgi';
    const max = num(info?.maxVersion), min = num(info?.minVersion);
    let version = read.version;
    if (max !== null) version = Math.min(version, max);
    if (min !== null && version < min) { found[read.api] = null; continue; }
    found[read.api] = {path, version};
  }
  apis = found;
  apisAt = now;
}

function call(section) {
  const read = READS[section];
  const where = apis ? apis[read.api] : {path: 'entry.cgi', version: read.version};
  if (!where) return Promise.reject(new DsmError('missing', 'This DSM doesn’t offer ' + read.api + '.', 102));
  return get(base + 'webapi/' + where.path + '?api=' + read.api + '&version=' + where.version + '&method=' + read.method + (read.extra || ''));
}

// ---- Shaping DSM's replies -------------------------------------------------------------

const pct = v => { const n = num(v); return n === null ? null : Math.max(0, Math.min(100, n)); };

function shapeLoad(data) {
  const cpu = data.cpu || {};
  const user = pct(cpu.user_load), system = pct(cpu.system_load), other = pct(cpu.other_load);
  const total = user === null && system === null ? null : Math.min(100, (user || 0) + (system || 0) + (other || 0));
  const m = data.memory || {};
  const kb = num(m.total_real) || num(m.memory_size);
  const avail = num(m.avail_real);
  let percent = pct(m.real_usage);
  if (percent === null && kb && avail !== null) percent = pct((1 - avail / kb) * 100);
  const memoryTotal = kb ? kb * 1024 : null;
  const nets = Array.isArray(data.network) ? data.network : [];
  const totalNet = nets.find(n => n && n.device === 'total');
  const rx = totalNet ? num(totalNet.rx) : nets.reduce((sum, n) => sum + (num(n?.rx) || 0), 0);
  const tx = totalNet ? num(totalNet.tx) : nets.reduce((sum, n) => sum + (num(n?.tx) || 0), 0);
  return {
    cpu: {total, user, system, other, load1: num(cpu['1min_load']) === null ? null : num(cpu['1min_load']) / 100},
    memory: {percent, total: memoryTotal, used: memoryTotal !== null && percent !== null ? Math.round(memoryTotal * percent / 100) : null},
    network: {rx: rx === null ? null : Math.max(0, rx), tx: tx === null ? null : Math.max(0, tx)},
  };
}

const RAID = {
  basic: 'Basic', jbod: 'JBOD', raid_0: 'RAID 0', raid_1: 'RAID 1', raid_5: 'RAID 5', raid_6: 'RAID 6', raid_10: 'RAID 10',
  raid_f1: 'RAID F1', shr_without_disk_protect: 'SHR', shr_with_1_disk_protect: 'SHR', shr_with_2_disk_protect: 'SHR-2',
  shr: 'SHR', shr2: 'SHR-2', shr_2: 'SHR-2', raid_linear: 'JBOD',
};
const raidLabel = type => {
  const key = str(type, 40).toLowerCase();
  if (!key) return '';
  return RAID[key] || key.replace(/_/g, ' ').replace(/^raid /, 'RAID ').replace(/^./, c => c.toUpperCase());
};

// "/volume1" → "Volume 1".
function volumeName(v) {
  const path = str(v.vol_path, 60) || str(v.id, 60);
  const match = /(\d+)$/.exec(path);
  return match ? 'Volume ' + match[1] : path.replace(/^\//, '') || 'Volume';
}

// An SSD's remaining life in percent. DSM sends a number (-1 when it doesn't know), and
// DSM 7.2 may send {trustable, value}; an untrustable value counts as unknown.
function remainLife(v) {
  const raw = v && typeof v === 'object' ? (v.trustable === false ? null : v.value) : v;
  const n = num(raw);
  return n !== null && n >= 0 ? Math.min(100, n) : null;
}

function shapeStorage(data) {
  const pools = new Map((Array.isArray(data.storagePools) ? data.storagePools : []).map(p => [str(p?.id, 60), p]));
  const volumes = (Array.isArray(data.volumes) ? data.volumes : []).slice(0, MAX_VOLUMES).map(v => {
    const pool = pools.get(str(v.pool_path, 60)) || null;
    const type = str(v.device_type, 40) || str(pool?.device_type, 40);
    return {
      id: str(v.id, 60), name: volumeName(v), description: str(v.description || v.desc, 80),
      status: str(v.status, 40).toLowerCase() || 'unknown', raid: raidLabel(type), protection: type,
      fs: str(v.fs_type, 20), total: num(v.size?.total), used: num(v.size?.used),
      pool: pool ? {status: str(pool.status, 40).toLowerCase(), disks: Array.isArray(pool.disks) ? pool.disks.map(d => str(d, 30)).slice(0, MAX_DISKS) : []} : null,
    };
  }).sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true}));
  const disks = (Array.isArray(data.disks) ? data.disks : []).slice(0, MAX_DISKS).map(d => ({
    id: str(d.id, 30), name: str(d.longName || d.name, 60) || str(d.id, 30), model: str(d.model, 60).trim(),
    ssd: d.isSsd === true, size: num(d.size_total), temp: num(d.temp),
    status: str(d.status, 40).toLowerCase(), smart: str(d.smart_status, 40).toLowerCase(), overview: str(d.overview_status, 40).toLowerCase(),
    badSectors: d.exceed_bad_sector_thr === true, lowLife: d.below_remain_life_thr === true,
    life: remainLife(d.remain_life),
  })).sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true}));
  return {volumes, disks};
}

function shapeSystem(data) {
  return {
    model: str(data.model, 40), ram: num(data.ram), temperature: num(data.temperature),
    temperatureWarn: data.temperature_warn === true, uptime: num(data.uptime),
    version: str(data.version_string, 60),
  };
}

function shapeUpdate(data) {
  const u = data.update && typeof data.update === 'object' ? data.update : data;
  const version = str(u.version, 60);
  return {available: u.available === true, version: version && !/^DSM /.test(version) ? 'DSM ' + version : version, reboot: str(u.reboot, 20)};
}

const SHAPE = {
  load: shapeLoad,
  storage: shapeStorage,
  system: shapeSystem,
  server: data => ({name: str(data.server_name, 80)}),
  update: shapeUpdate,
};

// ---- State ----------------------------------------------------------------------------

const saved = dashledge.storage.get('last') || {};
const state = {};
for (const section of SECTIONS) {
  const keep = section !== 'load' && saved[section] && typeof saved[section] === 'object' ? saved[section] : null;
  state[section] = {at: keep ? num(keep.at) : null, error: null, restored: !!keep, data: keep ? keep.data : null, next: 0};
}
const history = {cpu: [], memory: [], rx: [], tx: []};
let hold = null;          // {kind, message, until} while every read waits
let busy = false, again = false, savedAt = 0;

function push(list, value) {
  list.push(value === null ? null : Math.round(value * 10) / 10);
  if (list.length > HISTORY) list.splice(0, list.length - HISTORY);
}

function save(now) {
  savedAt = now;
  const last = {};
  for (const section of ['storage', 'system', 'server', 'update']) {
    const s = state[section];
    if (s.data && s.at) last[section] = {at: s.at, data: s.data};
  }
  try { dashledge.storage.set('last', last); } catch { /* storage full: keep going without it */ }
}

function view(section) {
  const s = state[section];
  return {at: s.at, error: s.error, restored: s.restored, ...(s.data || {})};
}

function publish() {
  dashledge.emit({
    connected: !!connection,
    at: Date.now(),
    problem: hold ? {kind: hold.kind, message: hold.message, until: hold.until} : sessionProblem(),
    server: view('server'),
    system: view('system'),
    load: Object.assign(view('load'), {history}),
    storage: view('storage'),
    update: view('update'),
  });
}

// While DSM has ended the session, every section says so; the first one's message stands for all.
function sessionProblem() {
  const s = SECTIONS.map(name => state[name].error).find(e => e && e.kind === 'session');
  return s ? {kind: 'session', message: s.message, until: null, early: !!s.early} : null;
}

// ---- Polling --------------------------------------------------------------------------

async function cycle(force) {
  if (!connection) return;
  if (busy) { again = again || force; return; }
  const now = Date.now();
  if (hold && now < hold.until && !force) return;
  if (hold && (force || now >= hold.until)) hold = null;
  const due = SECTIONS.filter(name => force || now >= state[name].next);
  if (!due.length) return;
  busy = true;
  let changed = false;
  try {
    await locate(now);
    // One read at a time: a first sign-in must not be posted several times at once.
    for (const name of due) {
      const s = state[name];
      try {
        const data = SHAPE[name](await call(name));
        s.data = data; s.at = Date.now(); s.error = null; s.restored = false;
        everRead = true; lastKind = null;
        s.next = Date.now() + EVERY[name];
        if (name === 'load') { push(history.cpu, data.cpu.total); push(history.memory, data.memory.percent); push(history.rx, data.network.rx); push(history.tx, data.network.tx); }
      } catch (error) {
        // A session refused before any read worked isn't an expired one: the sign-in only
        // looked like it worked, or DSM wants a CSRF token (SynoToken) that Dashledge's
        // sign-in sessions can't send yet. Say what to check; never suggest weakening DSM's
        // protections.
        if (error.kind === 'session' && !everRead) {
          error.message = 'DSM refused the session at sign-in (error ' + error.code + '). Check the account in Settings → Widgets → Synology DSM. DSM’s CSRF protection may need SynoToken, which Dashledge lacks (see README).';
          error.early = true;
        }
        s.error = problem(error);
        if (error.early) s.error.early = true;
        lastKind = error.kind;
        s.next = Date.now() + (error.kind === 'session' ? SESSION_EVERY : error.kind === 'permission' ? PERMISSION_EVERY
          : error.kind === 'missing' ? MISSING_EVERY : Math.min(EVERY[name], SESSION_EVERY));
        if (name === 'load') { push(history.cpu, null); push(history.memory, null); push(history.rx, null); push(history.tx, null); }
        if (error.kind === 'signin') throw error;
        // DSM ended the session: the other sections would say the same, so wait for all of them.
        if (error.kind === 'session') {
          for (const other of SECTIONS) if (other !== name) { state[other].error = s.error; state[other].next = s.next; }
          changed = true;
          break;
        }
      }
      changed = true;
    }
  } catch (error) {
    const p = problem(error);
    lastKind = p.kind;
    if (p.kind === 'signin') {
      hold = {kind: 'signin', message: p.message, until: Date.now() + SIGNIN_HOLD};
      for (const name of SECTIONS) { state[name].error = p; state[name].next = hold.until; }
    } else {
      // SYNO.API.Info didn't answer: nothing could be read this time.
      for (const name of due) { state[name].error = p; state[name].next = Date.now() + Math.min(EVERY[name], SESSION_EVERY); }
    }
    changed = true;
  } finally {
    busy = false;
  }
  if (changed) {
    if (Date.now() - savedAt >= SAVE_EVERY && ['storage', 'system'].some(n => state[n].at && !state[n].restored)) save(Date.now());
    publish();
  }
  if (again) { again = false; await cycle(true); }
}

// Retry: read everything now, and sign in again if the sign-in had failed.
dashledge.onCommand('refresh', async () => {
  apis = null;
  await cycle(true);
  return {ok: !hold, error: hold ? hold.message : null};
});

publish();
cycle(false);
setInterval(() => cycle(false), TICK);
