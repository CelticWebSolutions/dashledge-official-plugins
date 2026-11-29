// CrowdSec connector: reads alerts from the Local API as a CrowdSec machine and emits a
// compact rolling window of the last 24 hours, plus the IPs under an active ban.
//
// Dashledge signs in (v1/watchers/login) and adds the Bearer token itself; this code never
// sees the machine password or the token.
//
// Every request sends include_capi=false: community blocklist alerts carry thousands of
// decisions each and would swamp both the reply cap and the map. LAPI always includes each
// alert's events, so replies grow with the limit; a reply over the cap halves the limit.

const WINDOW_MS = 24 * 3600e3;
const MAX_ALERTS = 2000;          // kept and emitted, newest first
const MAX_BANS = 400;
const RECENT_EVERY = 10e3;        // new alerts
const RECENT_SINCE = '30m';       // LAPI filters on start_at, and a slow bucket fires late
const FULL_EVERY = 10 * 60e3;     // reconcile the whole window: deleted alerts, unbans
const BANS_EVERY = 60e3;
const STORE_KEY = 'window-v1';
const HOME_KEY = 'home-v1';      // where this CrowdSec server is, chosen in the view

const base = () => dashledge.connection?.address || '';
const state = {
  alerts: new Map(),   // id → compact alert
  bans: [],            // [{ip, cc, scenario, type, until, origin}]
  home: null,          // {name, region, cc, lat, lon, zip?, near?, label?}: the server's place, for every placement
  status: 'loading',
  error: null,
  errorAt: null,
  syncedAt: null,      // last full window read
  okAt: null,          // last successful read of any kind
  coveredFrom: null,   // how far back the window reaches, when a busy day doesn't fit
  limit: {full: 500, recent: 100, bans: 300},
};

// ── Shaping LAPI replies ────────────────────────────────────────────────────────────────

const ms = value => { const t = Date.parse(value || ''); return Number.isFinite(t) ? t : null; };
const coord = (lat, lon) => {
  const a = Number(lat), o = Number(lon);
  // GeoIP leaves 0,0 when it has no answer.
  if (!Number.isFinite(a) || !Number.isFinite(o) || (a === 0 && o === 0)) return null;
  return [Math.round(a * 100) / 100, Math.round(o * 100) / 100];
};

// The ban (or other remediation) still in force for this alert, if any.
function activeDecision(decisions, now) {
  let best = null;
  for (const d of decisions || []) {
    const until = ms(d.until);
    if (until && until > now && !d.simulated && (!best || until > best.until)) {
      best = {type: String(d.type || 'ban'), until, origin: String(d.origin || '')};
    }
  }
  return best;
}

function compact(alert, now) {
  const s = alert.source || {};
  const ip = String(s.ip || s.value || '');
  if (!ip) return null;
  const at = ms(alert.start_at) ?? ms(alert.created_at) ?? now;
  const decision = activeDecision(alert.decisions, now);
  const anyDecision = (alert.decisions || [])[0];
  return {
    id: Number(alert.id),
    ip,
    scope: String(s.scope || 'Ip'),
    range: String(s.range || ''),
    cc: String(s.cn || '').toUpperCase().slice(0, 2),
    geo: coord(s.latitude, s.longitude),
    as: String(s.as_name || '').slice(0, 80),
    asn: String(s.as_number || ''),
    scenario: String(alert.scenario || anyDecision?.scenario || 'unknown').slice(0, 120),
    events: Number(alert.events_count) || 0,
    at,
    machine: String(alert.machine_id || '').slice(0, 64),
    decision: decision || (anyDecision ? {type: String(anyDecision.type || 'ban'), until: ms(anyDecision.until), origin: String(anyDecision.origin || ''), expired: true} : null),
    simulated: Boolean(alert.simulated),
  };
}

// ── Requests ────────────────────────────────────────────────────────────────────────────

async function readAlerts(query) {
  const r = await fetch(base() + 'v1/alerts?include_capi=false&' + query, {headers: {Accept: 'application/json'}});
  if (!r.ok) {
    let detail = '';
    try { detail = (await r.json())?.message || ''; } catch {}
    const error = new Error(`HTTP ${r.status}${detail ? ' · ' + detail : ''}`);
    error.status = r.status;
    throw error;
  }
  const body = await r.json();
  return Array.isArray(body) ? body : [];
}

// A reply over Dashledge's cap fails the request: ask for fewer next time.
function shrink(kind, error) {
  if (/exceeds|too large/i.test(String(error?.message || error))) {
    state.limit[kind] = Math.max(25, Math.floor(state.limit[kind] / 2));
    console.warn(`${kind} reply too large, limit now ${state.limit[kind]}`);
    return true;
  }
  return false;
}

function ok() {
  state.status = 'ok';
  state.error = null;
  state.okAt = Date.now();
}

function fail(error) {
  state.status = 'error';
  state.error = String(error?.message || error).slice(0, 200);
  state.errorAt = Date.now();
}

function merge(list, now) {
  for (const raw of list) {
    const a = compact(raw, now);
    if (a && Number.isFinite(a.id)) state.alerts.set(a.id, a);
  }
}

function prune(now) {
  for (const [id, a] of state.alerts) if (a.at < now - WINDOW_MS) state.alerts.delete(id);
  if (state.alerts.size > MAX_ALERTS) {
    const keep = [...state.alerts.values()].sort((a, b) => b.at - a.at || b.id - a.id).slice(0, MAX_ALERTS);
    state.alerts = new Map(keep.map(a => [a.id, a]));
    state.coveredFrom = Math.max(state.coveredFrom || 0, keep[keep.length - 1].at);
  }
}

// The day in four 6-hour slices, newest first, so a busy server's day isn't cut to its
// newest few hundred alerts. A slice that still comes back full holds more than one reply
// can carry: keep what arrived, stop there rather than leave a gap, and say how far back
// the window reaches (coveredFrom), so totals and DEFCON don't pretend to cover 24 hours.
const SLICES = [[6, 0], [12, 6], [18, 12], [24, 18]];
async function full() {
  const now = Date.now();
  const next = new Map();
  let coveredFrom = now - WINDOW_MS;
  for (const [since, until] of SLICES) {
    let list = null;
    for (let attempt = 0; attempt < 4 && !list; attempt++) {
      try {
        list = await readAlerts(`since=${since}h${until ? `&until=${until}h` : ''}&limit=${state.limit.full}`);
      } catch (error) {
        if (!shrink('full', error)) { fail(error); return; }
      }
    }
    if (!list) { fail(new Error('CrowdSec’s replies are too large to read')); return; }
    for (const raw of list) {
      const a = compact(raw, now);
      if (a && Number.isFinite(a.id)) next.set(a.id, a);
    }
    if (list.length >= state.limit.full) {
      coveredFrom = Math.min(...list.map(r => ms(r.start_at) ?? now));
      console.warn(`more than ${state.limit.full} alerts between ${since} and ${until} hours ago; showing back to ${new Date(coveredFrom).toISOString()}`);
      break;
    }
  }
  // Replace, so alerts deleted on the server (cscli alerts delete) leave the map.
  state.alerts = next;
  state.coveredFrom = coveredFrom;
  state.syncedAt = now;
  ok();
}

async function recent() {
  const now = Date.now();
  try {
    merge(await readAlerts(`since=${RECENT_SINCE}&limit=${state.limit.recent}`), now);
    ok();
  } catch (error) {
    if (!shrink('recent', error)) fail(error);
  }
}

async function bans() {
  const now = Date.now();
  try {
    const list = await readAlerts(`has_active_decision=true&limit=${state.limit.bans}`);
    const byIp = new Map();
    for (const raw of list) {
      const a = compact(raw, now);
      if (!a?.decision || a.decision.expired) continue;
      const known = byIp.get(a.ip);
      if (!known || a.decision.until > known.until) {
        byIp.set(a.ip, {ip: a.ip, cc: a.cc, geo: a.geo, as: a.as, scenario: a.scenario, type: a.decision.type, until: a.decision.until, origin: a.decision.origin});
      }
    }
    state.bans = [...byIp.values()].sort((a, b) => b.until - a.until).slice(0, MAX_BANS);
    if (state.status !== 'error') ok();
  } catch (error) {
    if (!shrink('bans', error)) fail(error);
  }
}

// ── Emitting ────────────────────────────────────────────────────────────────────────────

let lastSignature = '';
function publish(force) {
  const now = Date.now();
  prune(now);
  state.bans = state.bans.filter(b => b.until > now);
  const alerts = [...state.alerts.values()].sort((a, b) => b.at - a.at || b.id - a.id);
  const payload = {
    at: now,
    status: state.status,
    error: state.error,
    errorAt: state.errorAt,
    syncedAt: state.syncedAt,
    okAt: state.okAt,
    coveredFrom: state.coveredFrom,
    windowMs: WINDOW_MS,
    alerts,
    bans: state.bans,
    home: state.home,
  };
  const signature = [JSON.stringify(state.home), state.status, state.error, alerts.length, alerts[0]?.id, alerts[0]?.at, state.bans.length, state.bans[0]?.until, state.coveredFrom,
    // At least once a minute, so a quiet server doesn't look stale.
    Math.floor((state.okAt || 0) / 60e3)].join('|');
  if (force || signature !== lastSignature) {
    lastSignature = signature;
    dashledge.emit(payload);
    try { dashledge.storage.set(STORE_KEY, JSON.stringify({alerts: alerts.slice(0, 1000), bans: state.bans, syncedAt: state.syncedAt})); } catch (error) { console.warn('storage', error.message); }
  }
}

// ── Schedule ────────────────────────────────────────────────────────────────────────────

let busy = false;
async function run(job) {
  if (busy) return;
  busy = true;
  try { await job(); } finally { busy = false; publish(); }
}

function restore() {
  try { state.home = JSON.parse(dashledge.storage.get(HOME_KEY) || 'null'); } catch {}
  try {
    const saved = JSON.parse(dashledge.storage.get(STORE_KEY) || 'null');
    if (!saved) return;
    for (const a of saved.alerts || []) state.alerts.set(a.id, a);
    state.bans = saved.bans || [];
    state.syncedAt = saved.syncedAt || null;
    state.status = 'stale';
  } catch {}
}

dashledge.onCommand('refresh', () => run(async () => { await full(); await bans(); }).then(() => ({ok: state.status === 'ok'})));

// {name, region, cc, lat, lon, zip?, near?, label?}. The server's place belongs to the connection, not to one placement: every placement on
// this CrowdSec server draws attacks landing in the same spot. {clear: true} forgets it, and
// the view falls back to this Mac's time zone.
const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max);
dashledge.onCommand('set-home', (args = {}) => {
  if (args.clear) {
    state.home = null;
  } else {
    const lat = Number(args.lat), lon = Number(args.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new Error('Not a place on Earth.');
    state.home = {
      name: text(args.name, 80), region: text(args.region, 80),
      cc: /^[A-Z]{2}$/.test(args.cc || '') ? args.cc : '',
      lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100,
    };
    // A US ZIP code the user typed, shown with the place; `near` when its town is only the closest one listed.
    if (/^\d{5}$/.test(args.zip || '')) Object.assign(state.home, {zip: args.zip, near: Boolean(args.near)});
    // The user's own name for the place, such as "Home lab", shown instead of the town's. It
    // isn't the server's name (the homeName setting); a new place starts without one.
    const label = typeof args.label === 'string' ? text(args.label, 60).trim() : '';
    if (label) state.home.label = label;
  }
  try { dashledge.storage.set(HOME_KEY, JSON.stringify(state.home)); } catch (error) { console.warn('storage', error.message); }
  publish(true);
  return {home: state.home};
});

dashledge.onCommand('unban', async ({ip} = {}) => {
  const value = String(ip || '');
  if (!/^[0-9a-fA-F:.]{2,45}(\/\d{1,3})?$/.test(value)) throw new Error('Not an IP address.');
  const param = value.includes('/') ? 'range' : 'ip';
  const r = await fetch(base() + `v1/decisions?${param}=${encodeURIComponent(value)}`, {method: 'DELETE', headers: {Accept: 'application/json'}});
  if (!r.ok) throw new Error(`CrowdSec refused: HTTP ${r.status}`);
  const body = await r.json().catch(() => ({}));
  state.bans = state.bans.filter(b => b.ip !== value);
  for (const a of state.alerts.values()) if (a.ip === value && a.decision && !a.decision.expired) a.decision = {...a.decision, expired: true, until: Date.now()};
  publish(true);
  return {removed: Number(body.nbDeleted) || 0};
});

if (dashledge.connection) {
  restore();
  publish(true);
  run(async () => { await full(); await bans(); });
  setInterval(() => run(recent), RECENT_EVERY);
  setInterval(() => run(full), FULL_EVERY);
  setInterval(() => run(bans), BANS_EVERY);
} else {
  dashledge.emit({status: 'unconfigured', alerts: [], bans: []});
}
