// Ollama: what each machine has loaded and what it has installed.
//
// Each of the placement's connections is one Ollama server. Every few seconds the connector
// reads /api/ps (the models in memory), every minute /api/tags (the models on disk) and now
// and then /api/version, then emits every server together. Dashledge adds a connection's
// bearer token itself when the user gave one, for a reverse proxy; plain Ollama needs none.
//
// The only writes are Stop and Keep, which the view sends as commands. Both post to
// /api/generate with only a model and a keep_alive (0 unloads it, -1 keeps it loaded), and
// only for a model that server reported as loaded in its latest reply (Keep checks again just
// before it posts), so a view can never make Ollama load a model or run a prompt.

const PS_EVERY = 5000;           // loaded models, which change by the second
const TAGS_EVERY = 60000;        // installed models
const VERSION_EVERY = 600000;    // the server's version
const RETRY_MAX = 60000;         // the longest wait between tries at a server that is down
const SAVE_EVERY = 60000;        // how often the last good reading is stored for a restart
const MAX_RUNNING = 32;
const MAX_INSTALLED = 200;
const ACTION_TIMEOUT = 120;      // seconds: unloading a large model can take a while
const FOREVER = 20 * 365 * 86400000; // Ollama reports keep_alive -1 as an expiry ~292 years out
// What a model can do, as /api/tags reports it (Ollama 0.12 and later) and ollama.com's pills
// show it. Plain completion goes without saying.
const CAPS = ['tools', 'thinking', 'vision', 'embedding'];
// Ollama reports no request counts or speeds. What it does report: every request restarts a
// model's keep-alive timer, so an expires_at that jumps forward between two reads means the
// model just served a request. Together with models appearing and disappearing, and their
// sizes, that gives an honest hour of history.
const WINDOW = 60 * 60000;       // the history the view draws
const BUCKET = 60000;            // one memory sample per minute
const JUMP = 1500;               // an expiry later by more than this is a fresh request
const MAX_EVENTS = 24;
const GAP = 120000;              // after a gap this long, the next read sets a new baseline

const servers = (dashledge.connections || []).slice(0, 8).map((connection, i) => ({
  i,
  base: connection.address,
  name: connection.name || '',
  host: hostOf(connection.address),
  busy: false, again: false, timer: 0,
  ok: null, error: null, kind: null, failures: 0, at: 0, tried: 0,
  version: '', versionAt: 0,
  running: null, installed: null, installedAt: 0,
  restored: false,
  pending: null,
  history: [], events: [], active: {}, lastActive: 0, baseline: null,
}));
let savedAt = 0;

function hostOf(address) {
  const match = /^[a-z]+:\/\/([^/?#]+)/i.exec(address || '');
  return match ? match[1].replace(/^[^@]*@/, '') : '';
}

// ---- Reading a server ----------------------------------------------------------------------

class Problem extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}

async function get(server, path) {
  let r;
  try {
    r = await fetch(server.base + path, {connection: server.i, headers: {Accept: 'application/json'}});
  } catch {
    throw new Problem('unreachable', 'Can’t reach Ollama at ' + server.host + '.');
  }
  if (r.status === 401 || r.status === 403) throw new Problem('refused', 'The server refused the bearer token (HTTP ' + r.status + ').');
  if (r.status === 404) throw new Problem('notollama', 'There’s no Ollama at this address (HTTP 404). Check the port and any path.');
  if (!r.ok) throw new Problem('http', 'Ollama answered HTTP ' + r.status + '.');
  try { return await r.json(); } catch { throw new Problem('notollama', 'This address doesn’t answer like Ollama.'); }
}

const number = value => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const text = (value, max = 200) => (typeof value === 'string' ? value.slice(0, max) : '');

// Ollama writes times in its own zone with nanoseconds, such as
// 2026-12-01T10:04:32.418273011-08:00. Read them by hand so no engine's Date.parse has to
// cope with nine fractional digits.
function time(value) {
  const m = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.(\d+))?(Z|([+-])(\d\d):?(\d\d))$/.exec(typeof value === 'string' ? value : '');
  if (!m) return 0;
  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], m[7] ? +(m[7] + '00').slice(0, 3) : 0);
  const offset = m[8] === 'Z' ? 0 : (m[9] === '-' ? -1 : 1) * (+m[10] * 60 + +m[11]) * 60000;
  const t = ms - offset;
  return t > Date.UTC(2000, 0, 1) ? t : 0; // 0001-01-01 means "not set"
}

function details(d) {
  d = d && typeof d === 'object' ? d : {};
  return {family: text(d.family, 60), params: text(d.parameter_size, 20), quant: text(d.quantization_level, 20)};
}

function readRunning(reply, now) {
  if (!reply || !Array.isArray(reply.models)) throw new Problem('notollama', 'Ollama sent no list of loaded models.');
  return reply.models.slice(0, MAX_RUNNING).map(m => {
    const expires = time(m.expires_at);
    return {
      name: text(m.name || m.model), digest: text(m.digest, 80).replace(/^sha256:/, '').slice(0, 12),
      size: number(m.size), vram: number(m.size_vram), context: number(m.context_length),
      expires: expires && expires - now > FOREVER ? -1 : expires,
      ...details(m.details),
    };
  }).filter(m => m.name);
}

function readInstalled(reply) {
  if (!reply || !Array.isArray(reply.models)) throw new Problem('notollama', 'Ollama sent no list of installed models.');
  return reply.models.slice(0, MAX_INSTALLED).map(m => ({
    name: text(m.name || m.model), digest: text(m.digest, 80).replace(/^sha256:/, '').slice(0, 12),
    size: number(m.size), modified: time(m.modified_at),
    cloud: Boolean(m.remote_host || m.remote_model),
    caps: Array.isArray(m.capabilities) ? CAPS.filter(c => m.capabilities.includes(c)) : [],
    ...details(m.details),
  })).filter(m => m.name);
}

async function read(server, {tags = false} = {}) {
  if (server.busy) { server.again = tags || server.again === 'tags' ? 'tags' : 'ps'; return; }
  server.busy = true;
  clearTimeout(server.timer);
  const now = Date.now();
  server.tried = now;
  try {
    if (!server.version || now - server.versionAt >= VERSION_EVERY || server.ok === false) {
      const v = await get(server, 'api/version');
      server.version = text(v && v.version, 40);
      server.versionAt = now;
    }
    const running = readRunning(await get(server, 'api/ps'), Date.now());
    track(server, running, Date.now());
    server.running = running;
    if (tags || !server.installedAt || server.restored || Date.now() - server.installedAt >= TAGS_EVERY) {
      server.installed = readInstalled(await get(server, 'api/tags'));
      server.installedAt = Date.now();
    }
    server.ok = true; server.error = null; server.kind = null; server.failures = 0;
    server.at = Date.now(); server.restored = false;
  } catch (error) {
    server.ok = false;
    server.kind = error.kind || 'http';
    server.error = String(error.message || error).slice(0, 200);
    server.failures++;
  } finally {
    server.busy = false;
  }
  save();
  emit();
  const again = server.again;
  server.again = false;
  if (again) return read(server, {tags: again === 'tags'});
  schedule(server);
}

function schedule(server) {
  clearTimeout(server.timer);
  const wait = server.ok === false ? Math.min(RETRY_MAX, PS_EVERY * 2 ** Math.min(server.failures, 4)) : PS_EVERY;
  server.timer = setTimeout(() => read(server), wait);
}

// The hour of history: a memory sample a minute, loads and unloads, and when each model last
// served a request. The first read after a start or a long gap only sets the baseline, so models
// that were already loaded don't count as just loaded.
function track(server, running, now) {
  const prev = server.baseline && now - server.baseline.at <= GAP ? server.baseline.models : null;
  if (prev) {
    for (const m of running) {
      const p = prev[m.name];
      if (!p) {
        server.events.push({t: now, kind: 'load', name: m.name});
        server.active[m.name] = now;
      } else if (m.expires > 0 && p.expires > 0 && m.expires > p.expires + JUMP) {
        server.active[m.name] = now;
      }
    }
    for (const name of Object.keys(prev)) {
      if (!running.some(m => m.name === name)) {
        server.events.push({t: now, kind: 'unload', name});
        delete server.active[name];
      }
    }
  }
  server.baseline = {at: now, models: Object.fromEntries(running.map(m => [m.name, {expires: m.expires}]))};
  for (const name of Object.keys(server.active)) if (!running.some(m => m.name === name)) delete server.active[name];
  server.lastActive = Math.max(server.lastActive, ...Object.values(server.active), 0);
  const t = Math.floor(now / BUCKET) * BUCKET;
  const sample = {t, m: running.map(m => [m.name, m.size, m.vram])};
  const last = server.history[server.history.length - 1];
  if (last && last.t === t) server.history[server.history.length - 1] = sample; else server.history.push(sample);
  server.history = server.history.filter(h => h.t > now - WINDOW - BUCKET);
  server.events = server.events.filter(e => e.t > now - WINDOW).slice(-MAX_EVENTS);
}

// ---- What the view gets -----------------------------------------------------------------------

function view(server) {
  return {
    i: server.i, name: server.name, host: server.host, version: server.version,
    ok: server.ok, error: server.error, kind: server.kind, at: server.at, tried: server.tried,
    restored: server.restored, installed: server.installed, pending: server.pending,
    running: server.running && server.running.map(m => ({...m, active: server.active[m.name] || 0})),
    history: server.history, events: server.events, lastActive: server.lastActive,
  };
}

function emit() {
  dashledge.emit({connected: servers.length > 0, servers: servers.map(view)});
}

// The last good reading of each server, by address, so a restart shows it (marked stale)
// until the server answers again.
function save() {
  const now = Date.now();
  if (now - savedAt < SAVE_EVERY) return;
  savedAt = now;
  const kept = {};
  for (const s of servers) {
    if (!s.at || s.restored) continue;
    kept[s.base] = {at: s.at, version: s.version, running: s.running, installed: (s.installed || []).slice(0, 80),
      history: s.history, events: s.events, lastActive: s.lastActive};
  }
  try {
    dashledge.storage.set('servers', kept);
  } catch {
    // Too big for the connector's storage: keep what was loaded, which matters most.
    for (const k of Object.values(kept)) { k.installed = null; k.history = []; }
    try { dashledge.storage.set('servers', kept); } catch (error) { console.warn('Not saved:', String(error.message || error)); }
  }
}

function restore() {
  let kept;
  try { kept = dashledge.storage.get('servers'); } catch { kept = null; }
  if (!kept || typeof kept !== 'object') return;
  for (const s of servers) {
    const k = kept[s.base];
    if (!k || typeof k.at !== 'number') continue;
    Object.assign(s, {at: k.at, version: text(k.version, 40), running: Array.isArray(k.running) ? k.running : null,
      installed: Array.isArray(k.installed) ? k.installed : null, restored: true,
      history: Array.isArray(k.history) ? k.history.filter(h => h && typeof h.t === 'number' && Array.isArray(h.m)) : [],
      events: Array.isArray(k.events) ? k.events.filter(e => e && typeof e.t === 'number') : [],
      lastActive: typeof k.lastActive === 'number' ? k.lastActive : 0});
  }
}

// ---- Stop and Keep ------------------------------------------------------------------------------

async function act(action, args) {
  const server = servers[Number.isInteger(args && args.server) ? args.server : -1];
  const model = args && typeof args.model === 'string' ? args.model : '';
  if (!server) return {ok: false, error: 'That server isn’t part of this widget.'};
  if (!server.ok || !(server.running || []).some(m => m.name === model)) {
    return {ok: false, error: model ? model + ' isn’t loaded on this server.' : 'Choose a loaded model.'};
  }
  if (server.pending) return {ok: false, error: 'Wait for ' + server.pending.model + ' first.'};
  server.pending = {model, action};
  emit();
  let answer;
  try {
    // Keep loaded with an empty prompt loads a model Ollama no longer holds, so ask again
    // right before: only a model still loaded, and not past its expiry, may be kept.
    if (action === 'keep') {
      const now = Date.now();
      const fresh = readRunning(await get(server, 'api/ps'), now).find(m => m.name === model);
      if (!fresh || (fresh.expires !== -1 && fresh.expires <= now)) {
        server.pending = null;
        await read(server);
        return {ok: false, error: model + ' isn’t loaded any more.'};
      }
    }
    const r = await fetch(server.base + 'api/generate', {
      method: 'POST', connection: server.i, timeout: ACTION_TIMEOUT,
      headers: {'Content-Type': 'application/json', Accept: 'application/json'},
      body: JSON.stringify({model, keep_alive: action === 'stop' ? 0 : -1}),
    });
    if (r.status === 401 || r.status === 403) answer = {ok: false, error: 'The server refused the bearer token (HTTP ' + r.status + ').'};
    else if (r.status === 404) answer = {ok: false, error: model + ' isn’t on this server any more.'};
    else if (!r.ok) answer = {ok: false, error: 'Ollama answered HTTP ' + r.status + '.'};
    else answer = {ok: true};
  } catch (error) {
    answer = {ok: false, error: error instanceof Problem ? error.message : 'Can’t reach Ollama at ' + server.host + '.'};
  }
  server.pending = null;
  await read(server);
  return answer;
}

dashledge.onCommand('stop', args => act('stop', args));
dashledge.onCommand('keep', args => act('keep', args));
dashledge.onCommand('refresh', async () => {
  await Promise.all(servers.map(s => read(s, {tags: true})));
  return {ok: true};
});

restore();
emit();
for (const s of servers) read(s);
