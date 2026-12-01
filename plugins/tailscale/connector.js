// Tailscale: the devices in one tailnet, from the Tailscale API v2.
//
// Dashledge adds the access token (Authorization: Bearer) to every request to the
// connection, so this file never sees it. It reads one route, read-only:
//   api/v2/tailnet/-/devices?fields=all   every device the token can see, every minute
// `-` is the token's own tailnet. `fields=all` adds the advertised and approved routes,
// which the default fields leave out.
//
// The view gets one object: {connected, tailnet, devices: {items, total, at, error}}.
// Each device is trimmed to what the view shows: keys, endpoints (public IPs), posture
// serial numbers and the like never reach it. The last good list is stored, so a restart
// shows it at once, marked stale until Tailscale answers.

const EVERY = 60 * 1000;
const TICK = 1000;
const MAX_DEVICES = 500;
const connection = dashledge.connection;
const base = connection ? connection.address : '';
const ROUTE = 'api/v2/tailnet/-/devices?fields=all';

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const strings = (v, max = 64, count = 32) => (Array.isArray(v) ? v.filter(s => typeof s === 'string' && s).slice(0, count).map(s => s.slice(0, max)) : []);

// A time from the API in ms, or 0 for none. Tailscale sends Go's zero time,
// 0001-01-01T00:00:00Z, for "never", such as the expiry of a key that doesn't expire.
function time(v) {
  const ms = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

// Why a read failed, for the view: `auth` (the token was refused or has expired),
// `forbidden` (the token's user can't list devices), `missing` (no such tailnet),
// `limited` (too many requests), `format` (not the Tailscale API's JSON) or `unreachable`.
class ReadError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
const problem = error => ({kind: error?.kind || 'unreachable', message: str(String(error?.message || error), 200)});

async function get(path) {
  let response;
  try {
    response = await fetch(base + path, {headers: {accept: 'application/json'}});
  } catch (error) {
    throw new ReadError('unreachable', 'Tailscale didn’t answer. ' + str(String(error?.message || error), 120));
  }
  const s = response.status;
  if (s === 401) throw new ReadError('auth', 'Tailscale refused the access token (HTTP 401). Access tokens expire after 1 to 90 days: generate a new one.');
  if (s === 403) throw new ReadError('forbidden', 'This access token can’t list the tailnet’s devices (HTTP 403). Generate one as a user who can see them in the admin console.');
  if (s === 404) throw new ReadError('missing', 'Tailscale found no tailnet for this token (HTTP 404). Check the address is https://api.tailscale.com/.');
  if (s === 429) throw new ReadError('limited', 'Tailscale asked for fewer requests (HTTP 429). Trying again shortly.');
  if (!response.ok) throw new ReadError('unreachable', 'Tailscale answered HTTP ' + s + '.');
  try {
    return await response.json();
  } catch {
    throw new ReadError('format', 'The address answered with something that isn’t the Tailscale API. Check it is https://api.tailscale.com/.');
  }
}

const EXIT = new Set(['0.0.0.0/0', '::/0']);

// What the view needs about one device.
function device(d) {
  const advertised = strings(d.advertisedRoutes, 50, 64);
  const enabled = new Set(strings(d.enabledRoutes, 50, 64));
  const subnets = advertised.filter(r => !EXIT.has(r));
  const exitAdvertised = advertised.some(r => EXIT.has(r));
  const addresses = strings(d.addresses, 46, 8);
  return {
    id: str(d.nodeId, 40) || str(d.id, 40),
    name: str(d.hostname, 80) || str(d.name, 120).split('.')[0] || 'Unnamed device',
    dns: str(d.name, 160),
    os: str(d.os, 30),
    version: str(d.clientVersion, 40).split('-')[0],
    user: str(d.user, 120),
    tags: strings(d.tags, 60, 12),
    ipv4: addresses.find(a => !a.includes(':')) || '',
    ipv6: addresses.find(a => a.includes(':')) || '',
    // true, false, or null when the API doesn't say (older replies lack the field).
    online: typeof d.connectedToControl === 'boolean' ? d.connectedToControl : null,
    lastSeen: time(d.lastSeen),
    created: time(d.created),
    expires: d.keyExpiryDisabled === true ? 0 : time(d.expires),
    keyExpiryDisabled: d.keyExpiryDisabled === true,
    updateAvailable: d.updateAvailable === true,
    authorized: d.authorized !== false,
    external: d.isExternal === true,
    ephemeral: d.isEphemeral === true,
    multipleConnections: d.multipleConnections === true,
    lockError: str(d.tailnetLockError, 160),
    exitNode: exitAdvertised,
    exitApproved: exitAdvertised && advertised.filter(r => EXIT.has(r)).every(r => enabled.has(r)),
    subnets,
    subnetsPending: subnets.filter(r => !enabled.has(r)),
  };
}

function parse(json) {
  if (!json || typeof json !== 'object' || !Array.isArray(json.devices)) {
    throw new ReadError('format', 'Tailscale sent a device list this widget doesn’t understand.');
  }
  const all = json.devices.filter(d => d && typeof d === 'object');
  return {items: all.slice(0, MAX_DEVICES).map(device), total: all.length};
}

// The tailnet's DNS name, from the MagicDNS names of its own devices (shared-in ones
// carry another tailnet's suffix): "tail1234.ts.net" from "laptop.tail1234.ts.net".
function tailnetName(items) {
  const counts = new Map();
  for (const d of items) {
    if (d.external) continue;
    const suffix = d.dns.replace(/\.$/, '').split('.').slice(1).join('.');
    if (suffix) counts.set(suffix, (counts.get(suffix) || 0) + 1);
  }
  let best = '', most = 0;
  for (const [suffix, n] of counts) if (n > most) { best = suffix; most = n; }
  return best;
}

// After `failures` failures in a row: 15 s, 30 s, 1, 2, then 5 minutes. A 429 waits longer.
const retryDelay = (failures, kind) => (kind === 'limited' ? 120 : [15, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1]) * 1000;

const state = {items: [], total: 0, tailnet: '', at: 0, error: null, failures: 0, next: 0, busy: false};

// What's stored must stay under the manifest's `storage` (256 KiB), or Dashledge refuses the
// write. A device is stored without the fields that hold their usual value, and the list is
// cut to what fits in STORE_BUDGET, which leaves room for the rest of the object. The view's
// list after a restart is then at most a little shorter until Tailscale answers again.
const STORE_BUDGET = 240 * 1024;
const DEFAULTS = {
  dns: '', os: '', version: '', user: '', tags: [], ipv4: '', ipv6: '', online: null, lastSeen: 0, created: 0,
  expires: 0, keyExpiryDisabled: false, updateAvailable: false, authorized: true, external: false, ephemeral: false,
  multipleConnections: false, lockError: '', exitNode: false, exitApproved: false, subnets: [], subnetsPending: [],
};
const same = (a, b) => (Array.isArray(a) ? Array.isArray(b) && a.length === 0 && b.length === 0 : a === b);
function compact(d) {
  const out = {};
  for (const [k, v] of Object.entries(d)) if (!(k in DEFAULTS) || !same(v, DEFAULTS[k])) out[k] = v;
  return out;
}
const expand = d => ({...DEFAULTS, ...d});
const bytes = s => (typeof TextEncoder === 'function' ? new TextEncoder().encode(s).length : unescape(encodeURIComponent(s)).length);
// The devices to store: as many as fit in STORE_BUDGET, in the order the list has them.
function storable(items) {
  const out = [];
  let size = 0;
  for (const d of items) {
    const c = compact(d);
    const n = bytes(JSON.stringify(c)) + 1;
    if (size + n > STORE_BUDGET) break;
    out.push(c);
    size += n;
  }
  return out;
}

const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object' && Array.isArray(saved.items)) {
  const items = saved.items.filter(d => d && typeof d === 'object').slice(0, MAX_DEVICES).map(expand);
  Object.assign(state, {items, total: num(saved.total) ?? items.length, tailnet: str(saved.tailnet, 160), at: num(saved.at) ?? 0});
}

const snapshot = () => ({
  connected: Boolean(connection),
  tailnet: state.tailnet,
  devices: {items: state.items, total: state.total, at: state.at, error: state.error},
});
const publish = () => dashledge.emit(snapshot());
// Storing is a convenience for the next restart: a refused write must never fail the read.
function remember() {
  try {
    dashledge.storage.set('last', {items: storable(state.items), total: state.total, tailnet: state.tailnet, at: state.at});
  } catch {
    try { dashledge.storage.set('last', null); } catch { /* nothing stored */ }
  }
}

async function read() {
  state.busy = true;
  try {
    const {items, total} = parse(await get(ROUTE));
    Object.assign(state, {items, total, tailnet: tailnetName(items) || state.tailnet, at: Date.now(), error: null, failures: 0, next: Date.now() + EVERY});
    remember();
  } catch (error) {
    // Keep the last good list: the view shows it as stale, with its age and the reason.
    state.failures += 1;
    state.error = problem(error);
    state.next = Date.now() + retryDelay(state.failures, state.error.kind);
  } finally {
    state.busy = false;
    publish();
  }
}

function due() {
  if (connection && !state.busy && state.next <= Date.now()) read();
}

// Retry: read now, forgetting the backoff.
dashledge.onCommand('refresh', () => {
  if (!state.busy) { state.next = 0; state.failures = 0; }
  due();
  return {ok: Boolean(connection)};
});

publish();
due();
setInterval(due, TICK);
