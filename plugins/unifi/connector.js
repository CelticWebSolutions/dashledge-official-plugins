// UniFi Network: the internet link, the devices and the client count of one UniFi site,
// from the official UniFi Network integration API on a UniFi OS console.
//
// Dashledge adds the API key (X-API-KEY) to every request to the connection, so this file
// never sees it. Every request is a GET under proxy/network/integration/v1/:
//   info                                     the Network version, every 10 minutes
//   sites                                    the console's sites, every 10 minutes
//   sites/{site}/devices                     adopted devices and their state, every 30 s
//   sites/{site}/clients                     connected clients, every 30 s
//   sites/{site}/devices/{id}/statistics/latest
//                                            uptime, CPU, memory and uplink rates: the
//                                            gateway every 10 s, other devices every 60 s
//   sites/{site}/devices/{id}                firmware, only on Network versions whose
//                                            device list leaves it out, every 30 minutes
// It never calls an `actions` route: it restarts, adopts and blocks nothing.
//
// One connector serves every placement on the connection, and the site a placement shows
// is its own setting, which only reaches the view. So views say which site they show with
// the `watch` command, and repeat it while on screen. Sites nobody has asked about for 10
// minutes are forgotten. Before any view asks, the first site is watched, and that default
// is forgotten like any other once 10 minutes pass with no view asking for it.

const API = 'proxy/network/integration/v1/';
const INFO_EVERY = 10 * 60 * 1000;
const SITES_EVERY = 10 * 60 * 1000;
const DEVICES_EVERY = 30 * 1000;
const CLIENTS_EVERY = 30 * 1000;
const GATEWAY_EVERY = 10 * 1000;
const DEVICE_STATS_EVERY = 60 * 1000;
const DETAILS_EVERY = 30 * 60 * 1000;
const FORGET_AFTER = 10 * 60 * 1000;
const TICK = 1000;
const PAGE = 200;              // the API's largest page
const MAX_PAGES = 10;          // 2,000 clients or devices per site
const MAX_SITES = 32;
const MAX_WATCHED = 4;
const MAX_STATS = 64;          // devices per site whose statistics are read
const IN_FLIGHT = 4;
// The gateway's recent rates, for the view's throughput line: one sample per read, at most
// 15 minutes of them (90 at one read every 10 s).
const HISTORY = 90;
const HISTORY_SPAN = 15 * 60 * 1000;
// What a restart can show is stored under the manifest's `connector.storage` (256 KiB),
// which Dashledge measures in UTF-8 bytes. Keep well under it.
const STORE_BUDGET = 200 * 1024;
const STORE_DEVICES = 300;     // devices per site kept for a restart

const connection = dashledge.connection;
const base = connection ? connection.address.replace(/\/?$/, '/') : '';

const str = (v, max = 120) => (typeof v === 'string' ? v.slice(0, max) : '');
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : null);
// Site and device IDs fill a path, so only UUIDs pass.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const id = v => (typeof v === 'string' && UUID.test(v) ? v.toLowerCase() : '');

// Why a read failed: `auth` (the key was refused), `format` (not the API's JSON, such as
// the console's sign-in page), `missing` (no integration API at this address), or
// `unreachable` (no answer, or another HTTP error).
class ReadError extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
const problem = error => ({kind: error?.kind || 'unreachable', message: str(String(error?.message || error), 160)});

// A small queue, so a big site never has more than IN_FLIGHT requests open at once.
let running = 0;
const waiting = [];
async function slot(work) {
  if (running >= IN_FLIGHT) await new Promise(resolve => waiting.push(resolve));
  running += 1;
  try { return await work(); } finally { running -= 1; waiting.shift()?.(); }
}

function get(path) {
  return slot(async () => {
    let response;
    try {
      response = await fetch(base + API + path, {headers: {accept: 'application/json'}});
    } catch (error) {
      throw new ReadError('unreachable', 'The console didn’t answer. ' + str(String(error?.message || error), 100));
    }
    if (response.status === 401 || response.status === 403) {
      throw new ReadError('auth', 'UniFi refused the API key (HTTP ' + response.status + ').');
    }
    if (response.status === 404) {
      throw new ReadError('missing', 'This address has no UniFi Network integration API. Use the console’s own address, with UniFi Network running on it.');
    }
    if (response.status === 429) throw new ReadError('unreachable', 'UniFi asked for fewer requests (HTTP 429). Trying again shortly.');
    if (!response.ok) throw new ReadError('unreachable', 'The console answered HTTP ' + response.status + '.');
    try {
      return await response.json();
    } catch {
      throw new ReadError('format', 'The address answered with something that isn’t the UniFi Network API, such as a sign-in page. Check the address.');
    }
  });
}

// Every page of a list, up to MAX_PAGES. `partial` says some were left unread.
async function list(path) {
  const items = [];
  let total = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const json = await get(path + (path.includes('?') ? '&' : '?') + 'offset=' + page * PAGE + '&limit=' + PAGE);
    if (!json || !Array.isArray(json.data)) throw new ReadError('format', 'UniFi sent a list this widget doesn’t understand.');
    items.push(...json.data.filter(x => x && typeof x === 'object'));
    total = num(json.totalCount) ?? items.length;
    if (!json.data.length || items.length >= total) break;
  }
  return {items, total: Math.max(total, items.length), partial: items.length < total};
}

// ---- Shaping replies -------------------------------------------------------------------

// The list sends `features` as ["gateway", "switching"]; device details as {switching: {}}.
function features(value) {
  if (Array.isArray(value)) return value.filter(f => typeof f === 'string');
  if (value && typeof value === 'object') return Object.keys(value);
  return [];
}
// Some consoles leave `gateway` out of their features: Network 11.1 lists a UDM Pro Max
// with only ["switching"]. Gateway and console models count as the gateway too. A Cloud
// Key (UCK) is a console without routing, so it stays out.
const GATEWAY_MODEL = /^(UDM|UDR|UDW|UCG|UXG|USG|EFG|UX7?\b|Dream Machine|Dream Router|Cloud Gateway|Security Gateway|Gateway)/i;
function kindOf(feats, model = '') {
  if (feats.includes('gateway') || GATEWAY_MODEL.test(model)) return 'gateway';
  if (feats.includes('accessPoint')) return 'ap';
  if (feats.includes('switching')) return 'switch';
  return 'other';
}
const STATES = new Set(['ONLINE', 'OFFLINE', 'PENDING_ADOPTION', 'UPDATING', 'GETTING_READY', 'ADOPTING', 'DELETING', 'CONNECTION_INTERRUPTED', 'ISOLATED', 'U5G_INCORRECT_TOPOLOGY']);

// What the view needs about one device. MAC and IP addresses stay here.
function device(record) {
  const feats = features(record.features);
  const state = str(record.state, 40).toUpperCase();
  return {
    id: id(record.id),
    name: str(record.name, 80) || str(record.model, 40) || 'Unnamed device',
    model: str(record.model, 40),
    kind: kindOf(feats, str(record.model, 40)),
    state: STATES.has(state) ? state : 'UNKNOWN',
    firmware: str(record.firmwareVersion, 40),
    // Network 9.3 and older leave these out of the list; device details fill them in.
    updatable: typeof record.firmwareUpdatable === 'boolean' ? record.firmwareUpdatable : null,
  };
}

function stats(json) {
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new ReadError('format', 'UniFi sent statistics this widget doesn’t understand.');
  const pct = v => (num(v) === null ? null : Math.min(100, Math.max(0, v)));
  return {
    uptime: num(json.uptimeSec),
    cpu: pct(json.cpuUtilizationPct),
    memory: pct(json.memoryUtilizationPct),
    // Read as bits per second (`…RateBps`, like ports' `speedMbps`). UniFi's documents don't
    // say bits or bytes, and no real console has confirmed it: unverified. From the
    // gateway's side its uplink is the internet: rx is download, tx is upload.
    rx: num(json.uplink?.rxRateBps),
    tx: num(json.uplink?.txRateBps),
  };
}

// Connected clients, counted: wired, wireless, VPN and Teleport, and wireless per AP.
function clients({items, total, partial}) {
  const counts = {wired: 0, wireless: 0, vpn: 0, total, partial, perDevice: {}};
  for (const c of items) {
    const type = str(c.type, 20).toUpperCase();
    if (type === 'WIRED') counts.wired += 1;
    else if (type === 'WIRELESS') {
      counts.wireless += 1;
      const ap = id(c.uplinkDeviceId);
      if (ap) counts.perDevice[ap] = (counts.perDevice[ap] || 0) + 1;
    } else if (type === 'VPN' || type === 'TELEPORT') counts.vpn += 1;
  }
  return counts;
}

// ---- State -----------------------------------------------------------------------------

// After `failures` failures in a row: 10 s, 30 s, 1, 2, then 5 minutes.
const retryDelay = failures => [10, 30, 60, 120, 300][Math.min(Math.max(failures, 1), 5) - 1] * 1000;
const section = extra => Object.assign({at: 0, error: null, failures: 0, next: 0, busy: false}, extra);

const state = {
  info: section({version: ''}),
  sites: section({items: []}),
};
// siteId → {devices, clients, stats: Map(deviceId → section), details: Map(deviceId → section)}
const sites = new Map();
// siteId (or '' for "the first site") → when a view last asked for it.
const watched = new Map([['', Date.now()]]);

const siteState = siteId => {
  if (!sites.has(siteId)) sites.set(siteId, {devices: section({items: [], total: 0, partial: false}), clients: section({wired: 0, wireless: 0, vpn: 0, total: 0, partial: false, perDevice: {}}), stats: new Map(), details: new Map()});
  return sites.get(siteId);
};

// Shown after a restart until the first reads come back, so the view isn't blank.
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  if (saved.info) Object.assign(state.info, {version: str(saved.info.version, 40), at: num(saved.info.at) ?? 0});
  if (saved.sites && Array.isArray(saved.sites.items)) Object.assign(state.sites, {items: saved.sites.items.slice(0, MAX_SITES), at: num(saved.sites.at) ?? 0});
  for (const [siteId, s] of Object.entries(saved.detail || {})) {
    if (!id(siteId) || !s) continue;
    const site = siteState(siteId);
    if (s.devices && Array.isArray(s.devices.items)) Object.assign(site.devices, {items: s.devices.items, total: num(s.devices.total) ?? 0, partial: s.devices.partial === true, at: num(s.devices.at) ?? 0});
    if (s.clients) Object.assign(site.clients, {wired: num(s.clients.wired) ?? 0, wireless: num(s.clients.wireless) ?? 0, vpn: num(s.clients.vpn) ?? 0, total: num(s.clients.total) ?? 0, partial: s.clients.partial === true, perDevice: s.clients.perDevice || {}, at: num(s.clients.at) ?? 0});
    for (const [deviceId, st] of Object.entries(s.stats || {})) {
      if (!id(deviceId) || !st) continue;
      const restored = Object.assign(section(), st, {error: null, next: 0});
      // A throughput line from before the restart only while it's recent.
      if ('history' in st) restored.history = trimHistory(st.history, Date.now());
      site.stats.set(deviceId, restored);
    }
  }
}

// The sites being watched, as IDs. '' means the first site, once the sites are known.
function watchedSites() {
  const first = state.sites.items[0]?.id || '';
  const out = new Set();
  for (const key of watched.keys()) {
    const siteId = key || first;
    if (siteId && state.sites.items.some(s => s.id === siteId)) out.add(siteId);
  }
  return [...out];
}

const pick = (s, ...keys) => Object.fromEntries(keys.map(k => [k, s[k]]));

// Samples within HISTORY_SPAN of `now`, oldest first, at most HISTORY of them. Restored
// samples from before a restart that are older than that are dropped.
function trimHistory(samples, now) {
  if (!Array.isArray(samples)) return [];
  return samples.filter(x => Array.isArray(x) && x.length === 3 && x.every(v => v === null || Number.isFinite(v)) && now - x[0] <= HISTORY_SPAN && x[0] <= now)
    .slice(-HISTORY);
}

function siteSnapshot(siteId) {
  const site = siteState(siteId);
  const statsOut = {};
  for (const [deviceId, s] of site.stats) {
    statsOut[deviceId] = pick(s, 'at', 'error', 'uptime', 'cpu', 'memory', 'rx', 'tx');
    if (s.history) statsOut[deviceId].history = s.history;
  }
  return {
    devices: pick(site.devices, 'items', 'total', 'partial', 'at', 'error'),
    clients: pick(site.clients, 'wired', 'wireless', 'vpn', 'total', 'partial', 'perDevice', 'at', 'error'),
    stats: statsOut,
  };
}

function snapshot() {
  const detail = {};
  for (const siteId of watchedSites()) detail[siteId] = siteSnapshot(siteId);
  return {
    connected: Boolean(connection),
    info: pick(state.info, 'version', 'at', 'error'),
    sites: pick(state.sites, 'items', 'at', 'error'),
    detail,
  };
}

const publish = () => dashledge.emit(snapshot());

// UTF-8 bytes of a string, as Dashledge counts storage. (TextEncoder may not exist here.)
function bytes(text) {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c < 0xdc00) { n += 4; i += 1; }
    else n += 3;
  }
  return n;
}

// The sites last stored, so a site nobody watches right now keeps what it last showed.
let stored = saved && typeof saved === 'object' && saved.detail && typeof saved.detail === 'object' ? saved.detail : {};

// Store what a restart shows, bounded to fit the storage limit. Storing is a convenience:
// if it still fails, the live data carries on without it.
function remember() {
  try {
    // A deep copy, so trimming never touches live state.
    const snap = JSON.parse(JSON.stringify(snapshot()));
    for (const site of Object.values(snap.detail)) for (const s of Object.values(site.stats)) delete s.error;
    delete snap.info.error; delete snap.sites.error;
    // Keep earlier sites that still exist but aren't watched now, after the watched ones.
    for (const [siteId, s] of Object.entries(stored)) {
      if (!(siteId in snap.detail) && state.sites.items.some(x => x.id === siteId)) snap.detail[siteId] = JSON.parse(JSON.stringify(s));
    }
    for (const site of Object.values(snap.detail)) {
      if (!site || !site.devices || !site.clients) continue;
      delete site.devices.error; delete site.clients.error;
      if (Array.isArray(site.devices.items) && site.devices.items.length > STORE_DEVICES) {
        site.devices.items = site.devices.items.slice(0, STORE_DEVICES);
        site.devices.partial = true;
      }
      const keep = new Set((site.devices.items || []).map(d => d.id));
      for (const deviceId of Object.keys(site.stats || {})) if (!keep.has(deviceId)) delete site.stats[deviceId];
      const per = site.clients.perDevice || {};
      for (const deviceId of Object.keys(per)) if (!keep.has(deviceId)) delete per[deviceId];
    }
    // Still too big: drop sites from the end, then trim the first site's devices.
    const ids = Object.keys(snap.detail);
    while (ids.length > 1 && bytes(JSON.stringify({last: snap})) > STORE_BUDGET) delete snap.detail[ids.pop()];
    const only = snap.detail[ids[0]];
    while (Array.isArray(only?.devices?.items) && only.devices.items.length && bytes(JSON.stringify({last: snap})) > STORE_BUDGET) {
      only.devices.items = only.devices.items.slice(0, Math.floor(only.devices.items.length / 2));
      only.devices.partial = true;
    }
    if (bytes(JSON.stringify({last: snap})) > STORE_BUDGET) snap.detail = {};
    dashledge.storage.set('last', snap);
    stored = snap.detail;
  } catch {
    // Storage full or unavailable: keep polling and publishing without it.
  }
}

// Run one read for a section: on success merge what it returns and schedule the next,
// on failure keep the last good data, note why, and back off.
async function run(s, every, reader) {
  s.busy = true;
  try {
    Object.assign(s, await reader());
    Object.assign(s, {at: Date.now(), error: null, failures: 0, next: Date.now() + every});
    return true;
  } catch (error) {
    s.failures += 1;
    Object.assign(s, {error: problem(error), next: Date.now() + retryDelay(s.failures)});
    return false;
  } finally {
    s.busy = false;
  }
}

const isDue = s => !s.busy && s.next <= Date.now();

async function readInfo() {
  await run(state.info, INFO_EVERY, async () => {
    const json = await get('info');
    if (!json || typeof json !== 'object' || Array.isArray(json)) throw new ReadError('format', 'UniFi sent an answer this widget doesn’t understand.');
    return {version: str(json.applicationVersion, 40)};
  });
}

async function readSites() {
  const ok = await run(state.sites, SITES_EVERY, async () => {
    const {items} = await list('sites');
    return {items: items.map(s => ({id: id(s.id), name: str(s.name, 80) || 'Unnamed site'})).filter(s => s.id).slice(0, MAX_SITES)};
  });
  if (ok) {
    for (const siteId of sites.keys()) if (!state.sites.items.some(s => s.id === siteId)) sites.delete(siteId);
    remember();
  }
}

async function readDevices(siteId) {
  const site = siteState(siteId);
  const ok = await run(site.devices, DEVICES_EVERY, async () => {
    const page = await list('sites/' + siteId + '/devices');
    const items = page.items.map(device).filter(d => d.id);
    // Keep firmware learned from device details while the list leaves it out.
    for (const d of items) {
      const known = site.details.get(d.id);
      if (d.updatable === null && known?.at) Object.assign(d, {updatable: known.updatable, firmware: d.firmware || known.firmware});
    }
    return {items, total: page.total, partial: page.partial};
  });
  if (!ok) return;
  const ids = new Set(site.devices.items.map(d => d.id));
  for (const map of [site.stats, site.details]) for (const deviceId of map.keys()) if (!ids.has(deviceId)) map.delete(deviceId);
  remember();
}

async function readClients(siteId) {
  const site = siteState(siteId);
  if (await run(site.clients, CLIENTS_EVERY, async () => clients(await list('sites/' + siteId + '/clients')))) remember();
}

async function readStats(siteId, d) {
  const site = siteState(siteId);
  if (!site.stats.has(d.id)) site.stats.set(d.id, section({uptime: null, cpu: null, memory: null, rx: null, tx: null}));
  const s = site.stats.get(d.id);
  const ok = await run(s, d.kind === 'gateway' ? GATEWAY_EVERY : DEVICE_STATS_EVERY, async () => stats(await get('sites/' + siteId + '/devices/' + d.id + '/statistics/latest')));
  // The gateway's rates are the main reading, so a restart keeps the latest, and the
  // recent ones draw its throughput line. A failed read adds nothing.
  if (ok && d.kind === 'gateway') {
    s.history = trimHistory([...(s.history || []), [s.at, s.rx, s.tx]], s.at);
    remember();
  }
}

async function readDetails(siteId, d) {
  const site = siteState(siteId);
  if (!site.details.has(d.id)) site.details.set(d.id, section({updatable: null, firmware: ''}));
  const s = site.details.get(d.id);
  const ok = await run(s, DETAILS_EVERY, async () => {
    const json = await get('sites/' + siteId + '/devices/' + d.id);
    if (!json || typeof json !== 'object') throw new ReadError('format', 'UniFi sent device details this widget doesn’t understand.');
    return {updatable: typeof json.firmwareUpdatable === 'boolean' ? json.firmwareUpdatable : null, firmware: str(json.firmwareVersion, 40)};
  });
  if (ok) {
    const item = site.devices.items.find(x => x.id === d.id);
    if (item && item.updatable === null) Object.assign(item, {updatable: s.updatable, firmware: item.firmware || s.firmware});
  }
}

// Statistics for devices the site lists as online, the gateway first, and details for
// those whose firmware the list leaves out.
function deviceWork(siteId) {
  const site = siteState(siteId);
  const work = [];
  const online = site.devices.items.filter(d => d.state === 'ONLINE')
    .sort((a, b) => (a.kind === 'gateway' ? 0 : 1) - (b.kind === 'gateway' ? 0 : 1)).slice(0, MAX_STATS);
  for (const d of online) {
    const s = site.stats.get(d.id);
    if (!s || isDue(s)) work.push(readStats(siteId, d));
    const det = site.details.get(d.id);
    if (d.updatable === null && (!det || isDue(det))) work.push(readDetails(siteId, d));
  }
  return work;
}

// One pass: start whatever is due. Each finished read publishes.
let polling = null;
async function poll() {
  if (!connection) return;
  if (polling) return polling;
  polling = (async () => {
    const now = Date.now();
    // '' (the first site, before any view chose) expires like any other key.
    for (const [key, at] of watched) if (now - at > FORGET_AFTER) watched.delete(key);
    const work = [];
    if (isDue(state.info)) work.push(readInfo());
    // The sites come first: the watched site's reads need its ID.
    if (isDue(state.sites)) await readSites();
    for (const siteId of watchedSites()) {
      const site = siteState(siteId);
      // Statistics follow a fresh device list, so a new device is read in the same pass.
      if (isDue(site.devices)) work.push(readDevices(siteId).then(publish).then(() => Promise.all(deviceWork(siteId).map(p => p.then(publish)))));
      else work.push(...deviceWork(siteId));
      if (isDue(site.clients)) work.push(readClients(siteId));
    }
    publish();
    // Not awaited: a slow device mustn't hold up the next pass. Each read is marked busy,
    // so a pass never starts it twice.
    for (const p of work) p.then(publish);
  })();
  try { await polling; } finally { polling = null; }
}

// A view on screen says which site it shows ('' for the first), and repeats it every few
// minutes. Retry asks with `refresh`, which reads everything for that site now.
dashledge.onCommand('watch', async ({site, refresh} = {}) => {
  const key = id(site);
  watched.set(key, Date.now());
  if (watched.size > MAX_WATCHED) {
    const oldest = [...watched].filter(([k]) => k !== key).sort((a, b) => a[1] - b[1])[0];
    if (oldest) watched.delete(oldest[0]);
  }
  if (refresh) {
    for (const s of [state.info, state.sites]) if (!s.busy) Object.assign(s, {next: 0, failures: 0});
    for (const siteId of watchedSites()) {
      const st = siteState(siteId);
      for (const s of [st.devices, st.clients, ...st.stats.values()]) if (!s.busy) Object.assign(s, {next: 0, failures: 0});
    }
  }
  await poll();
  return {ok: Boolean(connection)};
});

publish();
poll();
setInterval(poll, TICK);
