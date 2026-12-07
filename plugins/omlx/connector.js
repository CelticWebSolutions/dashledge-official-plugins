// oMLX: live decode speed, loaded models, memory and usage from each of the placement's oMLX
// servers (https://github.com/jundot/omlx), with the Mac's chip and GPU from Dashledge Host
// Helper (https://github.com/dgruhin-hrizn/dashledge-helper) where one is paired.
//
// A placement holds up to 20 connections of two types:
//   omlx    an oMLX server. Dashledge adds its main API key (Authorization: Bearer …).
//           GET api/status, v1/models/status, admin/api/activity    every second
//           GET admin/api/usage?range=7d                             every minute
//           POST admin/api/models/<id>/load or /unload               only when the user taps Load or Unload
//   helper  Host Helper on the Mac that runs oMLX. Dashledge adds its token and checks its CA.
//           GET v1/health (the API version), v1/system every minute, v1/gpu every 2 s while a server uses it
// A connection saved before types existed, as the bundled widget's were, has no type and is an
// oMLX server.
//
// A helper belongs to the oMLX server on the same machine: the same host in both addresses,
// else the helper's host name matching the server's (studio.local and "Studio"), else, for an
// oMLX server on this computer (localhost), the one helper no other server took.
//
// The view gets {schema, at, servers}. Each server is what its last poll found (or `error`),
// `last`, the last good reading while it fails, `week`, its 7-day usage, and `machine`, its
// helper's reading. The last good readings survive a restart, so the view shows them as stale
// until the server answers again.

const SEC = 1000;
const POLL = SEC, WEEK_EVERY = 60 * SEC, SYSTEM_EVERY = 60 * SEC, GPU_EVERY = 2 * SEC, STORE_EVERY = 30 * SEC;
const MAX_SERVERS = 20, MAX_MODELS = 200, HELPER_API = 1;

const finite = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const positive = v => finite(v) || null;
const rows = v => (Array.isArray(v) ? v : []);
const label = v => (typeof v === 'string' ? v.slice(0, 500) : null);
const short = (v, max = 120) => (typeof v === 'string' ? v.slice(0, max) : null);

// The host of an address, lowercased, without brackets or a trailing dot. QuickJS has no URL.
function hostOf(address) {
  const m = /^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?(\[[^\]]*\]|[^:/?#]*)/i.exec(String(address || ''));
  return m ? m[1].replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase() : '';
}
const isLoopback = host => host === 'localhost' || host === '::1' || /^127\./.test(host);
const isIp = host => /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':');
const firstLabel = host => (isIp(host) ? host : host.split('.')[0]);

const connections = (dashledge.connections || []).map((c, index) => ({...c, index}));
const servers = connections.filter(c => c.type !== 'helper').slice(0, MAX_SERVERS).map(c => ({
  index: c.index, base: c.address, name: c.name || '', host: hostOf(c.address),
  result: null, last: null, week: undefined, weekAt: 0, busy: false, next: 0, failures: 0, acting: false,
}));
const helpers = connections.filter(c => c.type === 'helper').map(c => ({
  index: c.index, base: c.address, name: c.name || '', host: hostOf(c.address),
  checked: false, system: null, systemAt: 0, gpu: null, gpuAt: 0, gpuMissing: false, error: null, busy: false, next: 0, failures: 0,
}));

const retryDelay = failures => [1, 5, 15, 30, 60][Math.min(Math.max(failures, 1), 5) - 1] * SEC;

// ---- oMLX --------------------------------------------------------------------------

async function request(server, path, init = {}) {
  try {
    const response = await fetch(server.base + path, {headers: {accept: 'application/json'}, connection: server.index, ...init});
    if (!response.ok) return {status: response.status};
    let data = null;
    try { data = await response.json(); } catch { data = null; }
    return data && typeof data === 'object' ? {data} : {};
  } catch {
    return {network: 'Connection failed or timed out.'};
  }
}

function activityModel(model, activity, wasLoaded) {
  const loading = Boolean(activity?.is_loading ?? model.is_loading);
  const loaded = activity && !loading ? true : Boolean(model.loaded ?? wasLoaded);
  const measured = loaded ? positive(activity?.actual_size) ?? positive(model.actual_size) : null;
  const estimate = positive(model.resident_estimated_size) ?? positive(activity?.estimated_size) ?? positive(model.estimated_size);
  const generating = rows(activity?.generating);
  const prefilling = rows(activity?.prefilling);
  const rates = generating.map(row => finite(row.tokens_per_second)).filter(rate => rate !== null);
  return {
    id: model.id,
    name: label(model.model_alias) || model.id,
    type: label(model.model_type ?? model.engine_type),
    loading,
    loaded,
    controllable: typeof model.loaded === 'boolean',
    pinned: Boolean(activity?.pinned ?? model.pinned),
    distributed: Boolean(activity?.cluster || model.cluster || model.distributed),
    actualBytes: measured,
    estimatedBytes: estimate,
    context: positive(model.max_context_window ?? model.model_context_length),
    active: finite(activity?.active_requests),
    queued: finite(activity?.waiting_requests),
    idleTtl: finite(activity?.ttl_remaining_seconds),
    idleSeconds: finite(activity?.idle_seconds),
    decode: activity ? (rates.length ? rates.reduce((sum, rate) => sum + rate, 0) : generating.length ? null : 0) : null,
    loadingElapsed: finite(activity?.loading_elapsed_seconds),
    loadingRemaining: finite(activity?.loading_remaining_seconds_estimate),
    generating: generating.length,
    generations: generating.map(row => ({
      id: label(row.request_id), tokens: finite(row.generated_tokens), elapsed: finite(row.elapsed_seconds), rate: finite(row.tokens_per_second),
    })),
    prefilling: prefilling.map(row => ({done: finite(row.processed), total: finite(row.total), rate: finite(row.speed), eta: finite(row.eta)})),
  };
}

async function pollServer(server) {
  const [statusResponse, modelsResponse, activityResponse] = await Promise.all([
    request(server, 'api/status'),
    request(server, 'v1/models/status'),
    request(server, 'admin/api/activity'),
  ]);
  const status = statusResponse.data?.status === 'ok' ? statusResponse.data : null;
  const inventory = Array.isArray(modelsResponse.data?.models) ? modelsResponse.data.models : null;
  const candidate = activityResponse.data?.active_models;
  const activity = Array.isArray(candidate?.models) ? candidate : null;
  if (!status && !inventory && !activity) {
    const responses = [statusResponse, modelsResponse, activityResponse];
    const auth = responses.some(({status}) => status === 401 || status === 403);
    return {
      error: auth ? 'Check the oMLX API key.' :
        responses.some(({status}) => status === 503) ? 'oMLX is starting or unavailable.' :
        statusResponse.network ?? 'oMLX metrics are unavailable at this address.',
      errorKind: auth ? 'auth' : 'unreachable',
    };
  }
  const identified = new Map();
  const resident = new Set(rows(status?.loaded_models));
  for (const id of resident) if (label(id)) identified.set(id, {model: {id}});
  for (const model of inventory ?? []) {
    if (label(model?.id) && !model.source_model_id && model.source_type !== 'builtin') identified.set(model.id, {model});
  }
  for (const live of activity?.models ?? []) {
    if (label(live?.id)) identified.set(live.id, {model: identified.get(live.id)?.model ?? {id: live.id}, live});
  }
  const models = [...identified.values()]
    .map(({model, live}) => activityModel(model, live, resident.has(model.id)))
    .sort((a, b) => Number(b.loaded || b.loading) - Number(a.loaded || a.loading) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .slice(0, MAX_MODELS);
  const decode = models.filter(model => model.decode !== null).reduce((sum, model) => sum + model.decode, 0);
  const hasDecode = models.some(model => model.decode !== null && model.generating > 0);
  const hasActivity = Boolean(activity);
  const pressure = activity?.memory_pressure;
  const poolBytes = finite(status?.model_memory_used ?? modelsResponse.data?.current_model_memory);
  const processBytes = pressure?.enabled ? finite(pressure.current_bytes) : null;
  const accountedBytes = poolBytes ?? (processBytes === null ? finite(activity?.model_memory_used) : null);
  const limit = positive(activity?.model_memory_max) ?? positive(status?.model_memory_max) ?? positive(modelsResponse.data?.final_ceiling);
  const used = Math.max(accountedBytes ?? 0, processBytes ?? 0);
  const headroomBytes = limit !== null && (accountedBytes !== null || processBytes !== null) ? Math.max(0, limit - used) : null;
  for (const model of models) {
    model.loadFit = !model.loaded && !model.loading && model.estimatedBytes !== null && headroomBytes !== null
      ? model.estimatedBytes <= headroomBytes : null;
  }
  return {
    at: Date.now(),
    version: label(status?.version),
    uptime: finite(status?.uptime_seconds),
    discovered: finite(status?.models_discovered) ?? (inventory ? models.length : null),
    loaded: finite(status?.models_loaded) ?? models.filter(model => model.loaded).length,
    models,
    canControl: Boolean(inventory && activity),
    poolBytes: accountedBytes,
    processBytes,
    limit,
    headroomBytes,
    pressure: pressure?.enabled ? label(pressure.pressure_level) : null,
    active: finite(activity?.total_active_requests ?? status?.active_requests),
    queued: finite(activity?.total_waiting_requests ?? status?.waiting_requests),
    liveDecode: hasActivity && (hasDecode || !models.some(model => model.generating > 0)) ? decode : null,
    avgDecode: finite(status?.avg_generation_tps),
    avgPrefill: finite(status?.avg_prefill_tps),
    requests: finite(status?.total_requests),
    input: finite(status?.total_prompt_tokens),
    output: finite(status?.total_completion_tokens),
    cached: finite(status?.total_cached_tokens),
    hitRate: positive(status?.total_prompt_tokens) ? finite(status?.cache_efficiency) : null,
    notice: !hasActivity ? ([401, 403].includes(activityResponse.status)
      ? 'Live activity requires the main oMLX API key.' : 'Live activity is unavailable on this server.') :
      !status ? 'Session totals are unavailable on this server.' : null,
  };
}

// `undefined` until the first answer lands, so the view can say it is loading; null when the
// server has no usage history; {disabled} when oMLX's usage history is turned off.
async function weeklyUsage(server) {
  const {data} = await request(server, 'admin/api/usage?range=7d');
  if (data?.enabled === false) return {disabled: true};
  if (!data || data.available === false || !Array.isArray(data.heatmap) || !Array.isArray(data.models)) return null;
  // `end` is the server's next local midnight with its UTC offset.
  const zone = typeof data.end === 'string' ? /([+-])(\d{2}):(\d{2})$/.exec(data.end) : null;
  return {
    offsetMinutes: zone ? (zone[1] === '-' ? -1 : 1) * (Number(zone[2]) * 60 + Number(zone[3])) : null,
    days: data.heatmap.filter(day => /^\d{4}-\d{2}-\d{2}$/.test(day?.date) && Array.isArray(day.tokens) && day.tokens.length === 24)
      .slice(-7).map(day => ({date: day.date, tokens: day.tokens.map(finite)})),
    speeds: data.models.filter(model => label(model?.model_id) && finite(model.generation_tps) !== null)
      .map(model => ({name: label(model.model_id), rate: model.generation_tps}))
      .sort((a, b) => b.rate - a.rate).slice(0, 40),
  };
}

async function readServer(server) {
  server.busy = true;
  const now = Date.now();
  try {
    const result = await pollServer(server);
    server.result = result;
    if (result.error) {
      server.failures += 1;
      server.next = Date.now() + retryDelay(server.failures);
    } else {
      server.last = result;
      server.failures = 0;
      server.next = now + POLL;
      if (now >= server.weekAt) {
        server.weekAt = now + WEEK_EVERY;
        weeklyUsage(server).then(week => { server.week = week; dirty = true; });
      }
    }
  } finally {
    server.busy = false;
    dirty = true;
  }
}

// ---- Host Helper -------------------------------------------------------------------

// A route this helper doesn't serve yet (v1/gpu before Host Helper 0.2): its reading is simply absent.
const MISSING = Symbol('missing');

async function helperGet(helper, path, optional = false) {
  let response;
  try {
    response = await fetch(helper.base + path, {headers: {accept: 'application/json'}, connection: helper.index});
  } catch {
    throw Object.assign(new Error('Host Helper didn’t answer.'), {kind: 'unreachable'});
  }
  if (response.status === 401) throw Object.assign(new Error('Host Helper refused the token. Pair again.'), {kind: 'auth'});
  if (response.status === 403) throw Object.assign(new Error('Host Helper doesn’t accept this computer’s address.'), {kind: 'forbidden'});
  if (optional && response.status === 404) return MISSING;
  if (!response.ok) throw Object.assign(new Error('Host Helper answered HTTP ' + response.status + '.'), {kind: 'unreachable'});
  let body = null;
  try { body = await response.json(); } catch { body = null; }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw Object.assign(new Error('This address isn’t Host Helper.'), {kind: 'format'});
  return body;
}

function readSystem(body) {
  const cpu = body.cpu || {};
  return {
    hostName: short(body.hostName, 80),
    model: short(body.model, 80),
    os: short(body.os?.longVersion, 80),
    chip: short(cpu.brand, 80),
    cpu: positive(cpu.physicalCores) ?? positive(cpu.logicalCores),
    memoryBytes: positive(body.memory?.totalBytes),
  };
}

// The GPU doing the work: the helper lists it first.
function readGpu(body) {
  const gpu = Array.isArray(body.gpus) ? body.gpus.find(g => g && typeof g === 'object') : null;
  if (!gpu) return null;
  return {
    model: short(gpu.model, 80),
    cores: positive(gpu.cores),
    load: finite(gpu.utilizationPercent) === null ? null : Math.min(100, gpu.utilizationPercent),
    memoryUsedBytes: finite(gpu.memoryUsedBytes),
    memoryTotalBytes: positive(gpu.memoryTotalBytes),
    shared: typeof gpu.sharedMemory === 'boolean' ? gpu.sharedMemory : null,
  };
}

async function readHelper(helper, wantGpu) {
  helper.busy = true;
  const now = Date.now();
  try {
    if (!helper.checked) {
      const health = await helperGet(helper, 'v1/health');
      if (health.apiVersion !== HELPER_API) throw Object.assign(new Error('This Host Helper speaks another API version.'), {kind: 'version'});
      helper.checked = true;
    }
    const wantSystem = now - helper.systemAt >= SYSTEM_EVERY;
    // A helper without v1/gpu is asked again once a minute, in case it was updated.
    const gpuDue = wantGpu && now - helper.gpuAt >= (helper.gpuMissing ? SYSTEM_EVERY : GPU_EVERY);
    const [system, gpu] = await Promise.all([wantSystem ? helperGet(helper, 'v1/system') : null, gpuDue ? helperGet(helper, 'v1/gpu', true) : null]);
    if (system) { helper.system = readSystem(system); helper.systemAt = now; }
    if (gpu === MISSING) { helper.gpu = null; helper.gpuMissing = true; helper.gpuAt = now; }
    else if (gpu) { helper.gpu = readGpu(gpu); helper.gpuMissing = false; helper.gpuAt = now; }
    helper.error = null;
    helper.failures = 0;
    // Every 2 s: v1/system only once a minute, v1/gpu only while a server uses this helper.
    helper.next = now + GPU_EVERY;
  } catch (e) {
    helper.failures += 1;
    helper.checked = false;
    helper.error = {kind: e?.kind || 'unreachable', message: short(String(e?.message || e), 160)};
    helper.next = Date.now() + retryDelay(helper.failures);
  } finally {
    helper.busy = false;
    dirty = true;
  }
}

// Which helper reads the machine each server runs on.
function matchHelpers() {
  const owner = new Map();
  const claimed = new Set();
  for (const server of servers) {
    const same = helpers.find(h => h.host && h.host === server.host);
    const named = !same && !isIp(server.host) && !isLoopback(server.host)
      ? helpers.find(h => h.system?.hostName && firstLabel(h.system.hostName.toLowerCase().replace(/\.$/, '')) === firstLabel(server.host))
      : null;
    const helper = same || named;
    if (helper) { owner.set(server, helper); claimed.add(helper); }
  }
  for (const server of servers) {
    if (owner.has(server) || !isLoopback(server.host)) continue;
    const local = helpers.find(h => isLoopback(h.host));
    const free = helpers.filter(h => !claimed.has(h));
    const helper = local || (free.length === 1 ? free[0] : null);
    if (helper) owner.set(server, helper);
  }
  return owner;
}

function machineFor(helper) {
  if (!helper) return null;
  const s = helper.system, g = helper.gpu;
  if (!s && !g) return {name: helper.name || null, error: helper.error};
  return {
    name: helper.name || null,
    hostName: s?.hostName ?? null,
    model: s?.model ?? null,
    chip: s?.chip ?? g?.model ?? null,
    os: s?.os ?? null,
    cpu: s?.cpu ?? null,
    gpu: g?.cores ?? null,
    memoryBytes: s?.memoryBytes ?? null,
    gpuLoad: g?.load ?? null,
    gpuModel: g?.model ?? null,
    at: Math.max(helper.systemAt, helper.gpuAt) || null,
    error: helper.error,
  };
}

// ---- Commands: load and unload a model -----------------------------------------------

const MODEL_TIMEOUT = 600;
const actionMessages = {
  400: 'Model state changed. Try again after it refreshes.',
  401: 'The main oMLX API key is required.',
  403: 'The main oMLX API key is required.',
  404: 'Model no longer available.',
  409: 'Model is busy or unavailable.',
  507: 'The model cannot fit within the memory limit.',
};

async function modelAction(action, args) {
  const address = args && typeof args.server === 'string' ? args.server : null;
  const id = args && typeof args.model === 'string' ? args.model : '';
  if (!id || id.length > 500 || /[\/\\]/.test(id) || id === '.' || id === '..') return {ok: false, message: 'Model controls unavailable for this server.'};
  const server = servers.find(s => s.base === address);
  const current = server?.result && !server.result.error ? server.result : null;
  const model = current?.models.find(m => m.id === id);
  if (!server || !current?.canControl || !model?.controllable) return {ok: false, message: 'Model controls unavailable for this server.'};
  if (server.acting || model.loading) return {ok: false, message: 'A model action is already in progress.'};
  if (model.loaded === (action === 'load')) return {ok: true, message: 'Model is already ' + (model.loaded ? 'loaded.' : 'unloaded.')};
  if (action === 'load' && model.loadFit === false) return {ok: false, message: 'Not enough memory headroom. Unload a model first.'};
  server.acting = true;
  try {
    const response = await fetch(server.base + 'admin/api/models/' + encodeURIComponent(id) + '/' + action,
      {method: 'POST', connection: server.index, timeout: MODEL_TIMEOUT});
    if (response.status === 202) return {ok: true, message: 'Unload queued by oMLX.'};
    if (response.ok) return {ok: true, message: action === 'load' ? 'Model loaded.' : 'Model unloaded.'};
    return {ok: false, message: actionMessages[response.status] ?? 'oMLX rejected the action (HTTP ' + response.status + ').'};
  } catch {
    return {ok: false, message: 'Action response lost. Check the model’s current state.'};
  } finally {
    server.acting = false;
    server.next = 0;
    due();
  }
}
dashledge.onCommand('load', args => modelAction('load', args));
dashledge.onCommand('unload', args => modelAction('unload', args));

// Retry: read every server and helper now, forgetting the backoff.
dashledge.onCommand('refresh', () => {
  for (const s of servers) { s.next = 0; s.failures = 0; }
  for (const h of helpers) { h.next = 0; h.failures = 0; }
  due();
  return {ok: servers.length > 0};
});

// ---- Publishing --------------------------------------------------------------------

let dirty = true, storedAt = 0, emittedAt = 0;
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  for (const server of servers) {
    const last = saved[server.base];
    if (last && typeof last === 'object' && Array.isArray(last.models)) server.last = last;
  }
}

function snapshot() {
  const owners = matchHelpers();
  return {
    schema: 1,
    at: Date.now(),
    helpers: helpers.length,
    servers: servers.map(server => {
      const identity = {address: server.base, name: server.name, host: server.host, connection: server.index,
        week: server.week, machine: machineFor(owners.get(server))};
      if (!server.result) return {...identity, pending: true, ...(server.last ? {last: server.last} : {})};
      if (server.result.error) return {...identity, error: server.result.error, errorKind: server.result.errorKind, ...(server.last ? {last: server.last} : {})};
      return {...identity, ...server.result};
    }),
  };
}

function store() {
  const last = {};
  for (const server of servers) if (server.last) last[server.base] = server.last;
  try { dashledge.storage.set('last', last); } catch { /* too large: keep the previous save */ }
  storedAt = Date.now();
}

function due() {
  const now = Date.now();
  for (const server of servers) if (!server.busy && server.next <= now) readServer(server);
  const owners = new Set(matchHelpers().values());
  for (const helper of helpers) if (!helper.busy && helper.next <= now) readHelper(helper, owners.has(helper));
}

function tick() {
  due();
  // At most one snapshot a second: the view draws its charts from one-second samples.
  // and at least every 5 s while every server is backing off, so the view can tell stale from quiet.
  const since = Date.now() - emittedAt;
  if ((dirty && since >= 900) || since >= 5 * SEC) { dirty = false; emittedAt = Date.now(); dashledge.emit(snapshot()); }
  if (Date.now() - storedAt >= STORE_EVERY && servers.some(s => s.result && !s.result.error)) store();
}

dashledge.emit(snapshot());
dirty = false;
emittedAt = Date.now();
due();
setInterval(tick, 250);
