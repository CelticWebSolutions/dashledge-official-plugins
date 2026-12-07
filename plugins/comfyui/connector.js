// ComfyUI: render queues, worker activity and hardware for up to two ComfyUI servers, with GPU
// load from Dashledge Host Helper running on the machines that render.
//
// A placement's connections are of two types (sources.types): `comfyui`, a ComfyUI server, and
// `helper`, a Dashledge Host Helper (https://github.com/dgruhin-hrizn/dashledge-helper, API 1).
// A connection saved before types existed has none and is a ComfyUI server. Dashledge adds each
// connection's token itself and checks a helper's certificate against its saved CA, so this file
// never sees either. Every request only reads:
//
//   ComfyUI   GET queue              the running and pending jobs       every 3 s rendering, 8 s idle
//             GET system_stats       devices, RAM, Torch                every 30 s
//             GET history            recent jobs and the latest output  every 30 s, and when a job ends
//             GET dashledge/device   the Dashledge observer node's chip report, on Apple silicon
//             WS  ws                 node progress, and Crystools' GPU load where it's installed
//   Helper    GET v1/health          the API version, before anything else
//             GET v1/gpu             each GPU's load and memory         every 3 s
//             GET v1/system          the machine's name                 every 5 min
//
// The socket asks to observe (`feature_flags`): with the Dashledge observer node installed,
// ComfyUI then reports every job's progress, including jobs queued from its web page. Sampler
// previews are binary frames on the same socket; the connector drops them, since the view opens
// its own stream for them while it is on screen (view/model.js decodes them).
//
// The view gets {at, workers, helpers}. The latest output is a path the view loads through the
// `images` route; which helper reads which worker's GPU is the view's choice, per placement.
// Each worker's last hardware, history and output survive a restart, shown as stale until the
// server answers again.

const SEC = 1000;
const QUEUE_BUSY = 3 * SEC, QUEUE_IDLE = 8 * SEC, STATS_EVERY = 30 * SEC, HISTORY_EVERY = 30 * SEC;
const GPU_EVERY = 3 * SEC, SYSTEM_EVERY = 5 * 60 * SEC, OBSERVER_RETRY = 5 * 60 * SEC;
const STREAM_FRESH = 15 * SEC, MAX_WORKERS = 2, MAX_HELPERS = 6, MAX_PENDING = 20, MAX_RECENT = 5;
const HELPER_API = 1;

const all = dashledge.connections || [];
const isHelper = c => c && c.type === 'helper';

const str = (v, max = 120) => (typeof v === 'string' ? v.slice(0, max) : null);
const num = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const pct = v => (num(v) === null ? null : Math.min(100, v));
const count = v => (Number.isInteger(v) && v > 0 && v < 10000 ? v : null);
const backoff = failures => Math.min(30 * SEC, 5 * SEC * Math.max(1, failures));
// The connector's runtime has no URL class: the host[:port] between the scheme and the path.
const hostOf = address => (/^[a-z][a-z0-9+.-]*:\/\/(?:[^/?#@]*@)?([^/?#]+)/i.exec(String(address || '')) || [])[1]?.toLowerCase() || '';
const withSlash = address => String(address || '').replace(/\/*$/, '/');

// Why a read failed: `auth` (the token was refused), `missing` (nothing of that kind at the
// address), `version` (a helper with another API), `format` (not the server's JSON) or
// `unreachable`. The view offers the connection's fix for the first four and Retry for the last.
class ReadError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

async function getJSON(url, connection, what) {
  let response;
  try {
    response = await fetch(url, {headers: {accept: 'application/json'}, connection});
  } catch {
    throw new ReadError('unreachable', what + ' didn’t answer. Check the address and that this computer can reach it.');
  }
  if (response.status === 401 || response.status === 403) throw new ReadError('auth', what + ' refused the token (HTTP ' + response.status + ').');
  if (response.status === 404) throw new ReadError('missing', 'This address has no ' + what + ' (HTTP 404).');
  if (!response.ok) throw new ReadError('unreachable', what + ' answered HTTP ' + response.status + '.');
  let body;
  try { body = await response.json(); } catch { body = null; }
  if (!body || typeof body !== 'object') throw new ReadError('format', 'This address answered with something that isn’t ' + what + '.');
  return body;
}

// ---- Publishing ------------------------------------------------------------------------

let publishTimer = null;
const workers = [], helpers = [];
function snapshot() {
  return {at: Date.now(), workers: workers.map(w => w.state), helpers: helpers.map(h => h.state)};
}
function publish() {
  if (publishTimer) return;
  publishTimer = setTimeout(() => {
    publishTimer = null;
    dashledge.emit(snapshot());
  }, 200);
}

// What survives a restart: per worker its last hardware, history and output, keyed by address.
const saved = (() => { const s = dashledge.storage.get('workers'); return s && typeof s === 'object' && !Array.isArray(s) ? s : {}; })();
function store() {
  const next = {};
  for (const w of workers) {
    const s = w.state;
    if (s.at) next[w.address] = {at: s.at, devices: s.devices, hardware: s.hardware, apple: s.apple, recent: s.recent, output: s.output};
  }
  try { dashledge.storage.set('workers', next); } catch { /* Too big to keep; the next reading replaces it. */ }
}

// ---- ComfyUI ---------------------------------------------------------------------------

// A queue entry is [number, prompt_id, workflow graph, extra data, outputs to run].
function job(tuple) {
  const graph = tuple && typeof tuple[2] === 'object' && tuple[2] ? tuple[2] : {};
  const nodes = {};
  for (const [id, n] of Object.entries(graph).slice(0, 2000)) nodes[id] = str(n?.class_type, 80) || 'Node';
  return {id: String(tuple?.[1] ?? ''), steps: Object.keys(graph).length, nodes};
}

// What the Dashledge observer's /dashledge/device says about an Apple silicon worker, kept to the
// fields and sizes the view shows. Anything else from the server is dropped.
function appleReport(r) {
  const cpu = Array.isArray(r.cpu) ? r.cpu.slice(0, 3).map(c => ({name: str(c?.name, 24), cores: count(c?.cores)})) : undefined;
  const gpu = r.gpu && typeof r.gpu === 'object' ? {load: pct(r.gpu.load), memory: num(r.gpu.memory)} : undefined;
  return {chip: str(r.chip, 60), gpuCores: count(r.gpuCores), metal: str(r.metal, 20), os: str(r.os, 20), model: str(r.model, 20),
    memory: num(r.memory), memoryUsed: num(r.memoryUsed), gpu, cpu};
}

// The newest output image in history, as {id, filename, subfolder, path}. `path` is the view's
// `images` route: ComfyUI's /view, asking for a JPEG of the image.
const strict = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
function latestOutput(items) {
  for (const [id, h] of items) {
    for (const o of Object.values(h?.outputs || {})) {
      const image = (Array.isArray(o?.images) ? o.images : []).find(i => i?.type === 'output' && typeof i.filename === 'string' && i.filename);
      if (!image) continue;
      const filename = image.filename.slice(0, 255), subfolder = typeof image.subfolder === 'string' ? image.subfolder.slice(0, 255) : '';
      const path = 'view?filename=' + strict(filename) + '&subfolder=' + strict(subfolder) + '&type=output&preview=jpeg%3B75';
      if (path.length > 1000) continue;
      return {id: String(id), filename, subfolder, path};
    }
  }
  return null;
}

function makeWorker(connection, index) {
  const base = withSlash(connection.address);
  const keep = saved[base] && typeof saved[base] === 'object' ? saved[base] : null;
  const state = {
    connection: index, name: str(connection.name, 80) || hostOf(base), host: hostOf(base),
    status: 'Connecting', at: null, active: null, pending: [], queued: null, recent: keep?.recent || [],
    devices: keep?.devices, hardware: keep?.hardware, apple: keep?.apple, output: keep?.output || null,
    savedAt: keep?.at || null, gpuLoad: null, error: null, errorKind: null,
  };
  const w = {address: base, state, index};
  let ws = null, nodes = {}, lastJob, failures = 0, statsAt = 0, historyAt = 0, observerAt = 0, streamAt = 0, timer = null;
  const get = (path, what = 'ComfyUI') => getJSON(base + path, index, what);

  function socket() {
    if (ws) return;
    let s;
    try { s = new WebSocket(base.replace(/^http/, 'ws') + 'ws'); } catch { return; }
    ws = s;
    s.binaryType = 'arraybuffer';
    s.onopen = () => { try { s.send(JSON.stringify({type: 'feature_flags', data: {observer: true, supports_preview_metadata: true}})); } catch {} };
    s.onclose = () => { if (ws === s) ws = null; };
    s.onerror = () => { try { s.close(); } catch {} };
    s.onmessage = e => {
      // Sampler previews: the view's own stream shows them.
      if (typeof e.data !== 'string') return;
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      const d = msg?.data;
      if (msg?.type === 'crystools.monitor' && Array.isArray(d?.gpus)) {
        const loads = d.gpus.map(g => pct(g?.gpu_utilization)).filter(v => v !== null);
        if (loads.length && state.status !== 'Offline') {
          streamAt = Date.now();
          state.gpuLoad = {percent: Math.max(...loads), at: streamAt, source: 'Crystools'};
          publish();
        }
        return;
      }
      if (!d || !state.active || state.active.id !== String(d.prompt_id)) return;
      if (msg.type === 'executing' && d.node != null) {
        state.active.node = nodes[d.node] || 'Node ' + str(String(d.node), 40);
        state.active.progress = null;
        publish();
      } else if (msg.type === 'progress' && Number.isFinite(d.value) && d.max > 0) {
        if (d.node != null) state.active.node = nodes[d.node] || 'Node ' + str(String(d.node), 40);
        state.active.progress = [Math.min(d.value, d.max), d.max];
        publish();
      }
    };
  }

  async function observe(now) {
    // Only an Apple silicon worker running the Dashledge observer node answers.
    if (!state.devices?.some(d => String(d.type).toLowerCase() === 'mps') || now < observerAt) return;
    try {
      const r = await get('dashledge/device', 'the Dashledge observer');
      if (r?.platform !== 'macOS') { observerAt = now + OBSERVER_RETRY; return; }
      state.apple = appleReport(r);
      const load = state.apple.gpu?.load;
      // The observer's ioreg reading counts only while Crystools is silent.
      if (load != null && now - streamAt > STREAM_FRESH) state.gpuLoad = {percent: load, at: now, source: 'Dashledge observer'};
      observerAt = now + GPU_EVERY;
    } catch (e) {
      observerAt = now + (e.kind === 'missing' ? 60 * SEC : 30 * SEC);
    }
  }

  async function stats(now) {
    if (now < statsAt) return;
    statsAt = now + STATS_EVERY;
    try {
      const body = await get('system_stats');
      const system = body.system || {};
      state.hardware = {ram: num(system.ram_total), ramFree: num(system.ram_free), torch: str(system.pytorch_version, 40), version: str(system.comfyui_version, 40)};
      state.devices = (Array.isArray(body.devices) ? body.devices : []).slice(0, 8).map(d => ({
        name: str(d?.name, 120), type: str(d?.type, 20), index: Number.isInteger(d?.index) ? d.index : null, total: num(d?.vram_total), free: num(d?.vram_free)}));
    } catch { /* The queue stays usable without the hardware; ask again in 30 s. */ }
  }

  async function history(now) {
    if (now < historyAt) return;
    historyAt = now + HISTORY_EVERY;
    try {
      const body = await get('history?max_items=8');
      const items = Object.entries(body).sort((a, b) => (b[1]?.prompt?.[0] || 0) - (a[1]?.prompt?.[0] || 0));
      state.recent = items.slice(0, MAX_RECENT).map(([id, h]) => ({id: String(id), status: str(h?.status?.status_str, 30) || 'Recorded'}));
      state.output = latestOutput(items);
    } catch { /* The queue stays usable without history; ask again in 30 s. */ }
  }

  async function poll() {
    timer = null;
    const now = Date.now();
    try {
      const q = await get('queue');
      if (!Array.isArray(q.queue_running) || !Array.isArray(q.queue_pending)) throw new ReadError('format', 'This address answered with something that isn’t ComfyUI.');
      const j = q.queue_running.length ? job(q.queue_running[0]) : null;
      if (j?.id !== lastJob) {
        // A job started or ended: its output, if any, is in history now.
        historyAt = 0;
        nodes = j?.nodes || {};
        state.active = j ? {id: j.id, steps: j.steps, node: null, progress: null} : null;
        lastJob = j?.id;
      }
      state.pending = q.queue_pending.slice(0, MAX_PENDING).map(t => ({id: String(t?.[1] ?? ''), steps: job(t).steps}));
      state.queued = q.queue_pending.length;
      state.status = j ? 'Rendering' : 'Idle';
      state.error = state.errorKind = null;
      failures = 0;
      socket();
      await Promise.all([stats(now), history(now)]);
      await observe(now);
      if (state.gpuLoad && Date.now() - state.gpuLoad.at > STREAM_FRESH) state.gpuLoad = null;
      state.at = Date.now();
      state.savedAt = null;
      store();
    } catch (e) {
      failures++;
      state.status = 'Offline';
      state.error = e.message;
      state.errorKind = e.kind || 'unreachable';
      state.active = null; lastJob = undefined; nodes = {};
      state.pending = []; state.queued = null; state.gpuLoad = null;
      statsAt = historyAt = 0; streamAt = 0;
      if (ws) { try { ws.close(); } catch {} ws = null; }
    }
    publish();
    schedule(failures ? backoff(failures) : state.active ? QUEUE_BUSY : QUEUE_IDLE);
  }
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(poll, ms); }
  w.start = () => poll();
  w.refresh = () => { failures = 0; statsAt = historyAt = 0; schedule(0); };
  return w;
}

// ---- Host Helper -----------------------------------------------------------------------

function readGpu(g) {
  const vendor = ['apple', 'nvidia', 'amd', 'intel'].includes(g?.vendor) ? g.vendor : 'other';
  return {vendor, model: str(g?.model, 80), cores: count(g?.cores), load: pct(g?.utilizationPercent),
    memoryUsed: num(g?.memoryUsedBytes), memoryTotal: num(g?.memoryTotalBytes), shared: g?.sharedMemory === true,
    celsius: num(g?.celsius), watts: num(g?.watts)};
}

function makeHelper(connection, index) {
  const base = withSlash(connection.address);
  const state = {connection: index, key: hostOf(base), name: str(connection.name, 80) || null, host: hostOf(base),
    hostName: null, gpus: null, sampledAt: null, at: null, error: null, errorKind: null};
  const h = {address: base, state};
  let checked = false, failures = 0, systemAt = 0, timer = null;
  const get = path => getJSON(base + path, index, 'Host Helper');

  async function poll() {
    timer = null;
    const now = Date.now();
    try {
      if (!checked) {
        const health = await get('v1/health');
        if (health.apiVersion !== HELPER_API) throw new ReadError('version', 'This Host Helper speaks API version ' + (num(health.apiVersion) ?? '?') + '. Update the plugin or the helper so both use version 1.');
        checked = true;
      }
      const [gpu, system] = await Promise.all([get('v1/gpu'), now >= systemAt ? get('v1/system') : null]);
      if (system) { state.hostName = str(system.hostName, 80); systemAt = now + SYSTEM_EVERY; }
      // `gpus: null` is a helper that can't read this machine's GPUs; [] found none.
      state.gpus = Array.isArray(gpu.gpus) ? gpu.gpus.slice(0, 8).map(readGpu) : null;
      state.sampledAt = num(gpu.sampledAt);
      state.at = Date.now();
      state.error = state.errorKind = null;
      failures = 0;
    } catch (e) {
      failures++;
      if (e.kind !== 'unreachable') checked = false;
      state.error = e.message;
      state.errorKind = e.kind || 'unreachable';
      state.gpus = null;
    }
    publish();
    schedule(failures ? backoff(failures) : GPU_EVERY);
  }
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(poll, ms); }
  h.start = () => poll();
  h.refresh = () => { failures = 0; checked = false; systemAt = 0; schedule(0); };
  return h;
}

// ---- Start -----------------------------------------------------------------------------

all.forEach((c, i) => {
  if (isHelper(c)) { if (helpers.length < MAX_HELPERS) helpers.push(makeHelper(c, i)); }
  else if (workers.length < MAX_WORKERS) workers.push(makeWorker(c, i));
});
dashledge.onCommand('refresh', () => {
  for (const x of [...workers, ...helpers]) x.refresh();
  return true;
});
dashledge.emit(snapshot());
for (const x of [...workers, ...helpers]) x.start();
