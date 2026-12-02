// Home Assistant connector. It polls the REST API (Dashledge adds the long-lived access
// token; this script never sees it) and emits one model for every placement on the
// connection:
// - `catalog`: every entity's ID, name and area, so a view can offer them in its settings;
// - `entities`: the current state of the entities views asked for with `watch`;
// - `history`: the last 24 hours of the number sensors among them.
// Views ask with `watch` for what their placement shows, and the connector forgets entities
// nobody has asked about for WATCH_TTL. Service calls (`call`) are checked against SERVICES,
// a short list of what the view's controls do, and only for entities a view is watching.

const POLL = 5 * 1000;           // states while a view watches something
const IDLE_POLL = 60 * 1000;     // states while nobody does, to keep the catalog fresh
const AREAS_EVERY = 10 * 60 * 1000;
const HISTORY_EVERY = 5 * 60 * 1000;
const WATCH_TTL = 10 * 60 * 1000;
const RETRY = [5, 15, 30, 60, 120].map(s => s * 1000);
const MAX_WATCH = 64;
const MAX_CATALOG = 2000;
const HISTORY_POINTS = 48;
const DAY = 24 * 3600 * 1000;

// Every area's name and each entity's area (area_id() also follows the entity's device).
// Rendering a template needs an administrator's token; without one, views group by domain.
const AREAS_TEMPLATE = "{% set ns = namespace(a={}, e={}) %}{% for id in areas() %}{% set ns.a = dict(ns.a, **{id: area_name(id)}) %}{% endfor %}{% for s in states %}{% set x = area_id(s.entity_id) %}{% if x %}{% set ns.e = dict(ns.e, **{s.entity_id: x}) %}{% endif %}{% endfor %}{{ {'areas': ns.a, 'entities': ns.e} | tojson }}";

const ENTITY = /^[a-z0-9_]+\.[a-z0-9_]+$/;
const num = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
const rgb = v => Array.isArray(v) && v.length === 3 && v.every(c => int(c, 0, 255));
const word = v => typeof v === 'string' && /^[a-z_]{1,32}$/.test(v);

// domain → service → {data key: check}. Nothing else reaches Home Assistant.
const ONOFF = {turn_on: {}, turn_off: {}, toggle: {}};
const SERVICES = {
  light: {turn_on: {brightness_pct: v => int(v, 1, 100), rgb_color: rgb, color_temp_kelvin: v => int(v, 1000, 12000)}, turn_off: {}, toggle: {}},
  switch: ONOFF,
  input_boolean: ONOFF,
  fan: {...ONOFF, set_percentage: {percentage: v => int(v, 0, 100)}},
  climate: {
    set_temperature: {temperature: v => num(v, -50, 100), target_temp_low: v => num(v, -50, 100), target_temp_high: v => num(v, -50, 100)},
    set_hvac_mode: {hvac_mode: word}, turn_on: {}, turn_off: {},
  },
  cover: {open_cover: {}, close_cover: {}, stop_cover: {}, set_cover_position: {position: v => int(v, 0, 100)}},
  lock: {lock: {}, unlock: {}, open: {}},
  media_player: {
    media_play_pause: {}, media_next_track: {}, media_previous_track: {}, turn_on: {}, turn_off: {},
    volume_set: {volume_level: v => num(v, 0, 1)}, volume_mute: {is_volume_muted: v => typeof v === 'boolean'},
  },
  scene: {turn_on: {}},
  script: {turn_on: {}},
  button: {press: {}},
  input_button: {press: {}},
};

// What a view needs from each domain's attributes; the rest stays behind.
const KEEP = ['friendly_name', 'icon', 'unit_of_measurement', 'device_class', 'state_class', 'supported_features',
  'brightness', 'color_mode', 'supported_color_modes', 'rgb_color', 'hs_color', 'color_temp_kelvin', 'min_color_temp_kelvin', 'max_color_temp_kelvin',
  'percentage', 'current_temperature', 'temperature', 'target_temp_high', 'target_temp_low', 'target_temp_step', 'min_temp', 'max_temp',
  'hvac_modes', 'hvac_action', 'current_humidity', 'current_position', 'media_title', 'media_artist', 'media_album_name', 'media_series_title',
  'app_name', 'source', 'volume_level', 'is_volume_muted', 'media_duration', 'media_position', 'media_position_updated_at'];

let states = new Map();       // entity_id → raw state from Home Assistant
let watched = new Map();      // entity_id → when a view last asked for it
let history = {};             // entity_id → {points, from, to}
let areas = null;             // {areas: {id: name}, entities: {entity_id: area id}} or null
let areasAt = 0, historyAt = 0, historyKey = '';
let server = {name: '', version: ''};
let status = 'connecting', error = null, fix = null, lastOk = null;
let attempt = 0, timer = null, busy = false, refused = false;

const base = () => {
  const address = String(dashledge.connection?.address || '');
  return address.endsWith('/') ? address : address + '/';
};

async function request(path, init = {}) {
  let reply;
  try {
    reply = await fetch(base() + path, {...init, headers: {'Content-Type': 'application/json', ...(init.headers || {})}, timeout: 20});
  } catch (e) {
    throw Object.assign(new Error('Home Assistant didn’t answer. Check that it’s running and the address is right.'), {kind: 'unreachable'});
  }
  if (reply.status === 401 || reply.status === 403) {
    throw Object.assign(new Error('Home Assistant refused the token (HTTP ' + reply.status + '). Create a new long-lived access token and save it with this connection.'), {kind: 'refused', status: reply.status});
  }
  if (!reply.ok) throw Object.assign(new Error('Home Assistant answered HTTP ' + reply.status + '.'), {kind: 'http', status: reply.status});
  return reply;
}

function compact(raw) {
  const attributes = {};
  for (const key of KEEP) if (raw.attributes && raw.attributes[key] !== undefined) attributes[key] = raw.attributes[key];
  return {id: raw.entity_id, state: String(raw.state), changed: Date.parse(raw.last_changed) || null, attributes};
}

const areaOf = id => (areas && areas.entities[id]) || null;

function catalog() {
  const list = [];
  for (const raw of states.values()) {
    if (list.length >= MAX_CATALOG) break;
    const name = String(raw.attributes?.friendly_name || raw.entity_id).slice(0, 64);
    list.push([raw.entity_id, name, areaOf(raw.entity_id)]);
  }
  return list.sort((a, b) => a[0].localeCompare(b[0]));
}

function emit() {
  const entities = {};
  for (const id of watched.keys()) {
    const raw = states.get(id);
    entities[id] = raw ? {...compact(raw), area: areaOf(id)} : null;
  }
  const out = {};
  for (const id of watched.keys()) if (history[id]) out[id] = history[id];
  dashledge.emit({
    status, error, fix, at: Date.now(), lastOk, server, count: states.size,
    areas: areas ? areas.areas : null,
    catalog: catalog(), entities, history: out,
  });
}

// Forget entities no view has asked about for a while.
function prune(now) {
  for (const [id, at] of watched) if (now - at > WATCH_TTL) watched.delete(id);
  for (const id of Object.keys(history)) if (!watched.has(id)) delete history[id];
}

const numeric = raw => raw && raw.entity_id.startsWith('sensor.') && raw.state !== '' && Number.isFinite(Number(raw.state)) &&
  (raw.attributes?.unit_of_measurement || raw.attributes?.state_class);

// Home Assistant's minimal_response history, averaged into HISTORY_POINTS buckets.
function buckets(series, from, to) {
  const sums = new Array(HISTORY_POINTS).fill(0), counts = new Array(HISTORY_POINTS).fill(0);
  const span = to - from;
  let carry = null;
  for (const point of series) {
    const t = Date.parse(point.last_changed || point.last_updated), v = Number(point.state);
    if (!Number.isFinite(t) || !Number.isFinite(v)) continue;
    if (t < from) { carry = v; continue; }
    const i = Math.min(HISTORY_POINTS - 1, Math.max(0, Math.floor((t - from) / span * HISTORY_POINTS)));
    sums[i] += v;
    counts[i]++;
  }
  // A bucket with no change holds the reading before it.
  const points = [];
  let last = carry;
  for (let i = 0; i < HISTORY_POINTS; i++) {
    if (counts[i]) last = Math.round(sums[i] / counts[i] * 100) / 100;
    points.push(last);
  }
  return points;
}

async function loadHistory(now) {
  const ids = [...watched.keys()].filter(id => numeric(states.get(id))).sort();
  const key = ids.join(',');
  if (!ids.length) { historyKey = key; return; }
  if (key === historyKey && now - historyAt < HISTORY_EVERY) return;
  const from = now - DAY;
  const reply = await request('api/history/period/' + new Date(from).toISOString() +
    '?filter_entity_id=' + ids.join(',') + '&end_time=' + encodeURIComponent(new Date(now).toISOString()) + '&minimal_response&no_attributes');
  const lists = await reply.json();
  const next = {};
  for (const series of Array.isArray(lists) ? lists : []) {
    const id = series?.[0]?.entity_id;
    if (ids.includes(id)) next[id] = {points: buckets(series, from, now), from, to: now};
  }
  history = next;
  historyAt = now;
  historyKey = key;
}

async function loadAreas(now) {
  if (areas !== null && now - areasAt < AREAS_EVERY) return;
  areasAt = now;
  try {
    const reply = await request('api/template', {method: 'POST', body: JSON.stringify({template: AREAS_TEMPLATE})});
    const parsed = JSON.parse(await reply.text());
    if (parsed && typeof parsed.areas === 'object' && typeof parsed.entities === 'object') areas = {areas: parsed.areas, entities: parsed.entities};
  } catch (e) {
    // A token from a user who isn't an administrator can't render templates: no areas.
    if (e.kind === 'refused' || e.kind === 'http') { areas = {areas: {}, entities: {}}; return; }
    throw e;
  }
}

async function poll() {
  clearTimeout(timer);
  timer = null;
  if (busy || refused) return;
  busy = true;
  const now = Date.now();
  try {
    prune(now);
    if (!server.version) {
      const config = await (await request('api/config')).json();
      server = {name: String(config.location_name || '').slice(0, 80), version: String(config.version || '').slice(0, 32)};
    }
    const list = await (await request('api/states')).json();
    states = new Map((Array.isArray(list) ? list : []).filter(s => s && ENTITY.test(s.entity_id)).map(s => [s.entity_id, s]));
    await loadAreas(now);
    status = 'ok'; error = null; fix = null; lastOk = now; attempt = 0;
    try { await loadHistory(now); } catch (e) { /* a missing history line shouldn't hide the tiles */ }
    dashledge.storage.set('last', {server, lastOk});
  } catch (e) {
    error = e.message || 'Home Assistant didn’t answer.';
    if (e.kind === 'refused') {
      // Wrong tokens can get this Mac's address banned (http: ip_ban_enabled): wait for Retry.
      refused = true;
      status = 'refused';
      fix = 'connection';
    } else {
      status = lastOk ? 'stale' : 'error';
      fix = null;
      attempt++;
    }
  } finally {
    busy = false;
  }
  emit();
  schedule();
}

function schedule() {
  clearTimeout(timer);
  if (refused) return;
  const wait = status === 'ok' ? (watched.size ? POLL : IDLE_POLL) : RETRY[Math.min(attempt - 1, RETRY.length - 1)] || POLL;
  timer = setTimeout(poll, wait);
}

// Merge the states a service call changed, so the tile updates before the next poll.
function merge(list) {
  if (!Array.isArray(list)) return;
  for (const s of list) if (s && ENTITY.test(s.entity_id)) states.set(s.entity_id, s);
}

dashledge.onCommand('refresh', async () => {
  refused = false;
  attempt = 0;
  await poll();
  return {status, error};
});

dashledge.onCommand('watch', ({ids} = {}) => {
  if (!Array.isArray(ids)) throw new Error('Send a list of entity IDs.');
  const now = Date.now(), fresh = [];
  for (const id of ids.slice(0, MAX_WATCH)) {
    if (typeof id !== 'string' || !ENTITY.test(id)) continue;
    if (!watched.has(id)) fresh.push(id);
    watched.set(id, now);
  }
  // Something new: read it now rather than at the next poll.
  if (fresh.length && status === 'ok' && !busy) { clearTimeout(timer); timer = setTimeout(poll, 0); }
  else if (fresh.length) emit();
  return {watching: watched.size};
});

dashledge.onCommand('call', async ({entity, service, data} = {}) => {
  if (typeof entity !== 'string' || !ENTITY.test(entity)) throw new Error('Unknown entity.');
  if (!watched.has(entity)) throw new Error('This entity isn’t on this widget.');
  const domain = entity.split('.')[0];
  const allowed = SERVICES[domain]?.[service];
  if (!allowed) throw new Error('That action isn’t available for this entity.');
  const body = {entity_id: entity};
  for (const [key, value] of Object.entries(data && typeof data === 'object' ? data : {})) {
    if (!allowed[key] || !allowed[key](value)) throw new Error('That value isn’t allowed.');
    body[key] = value;
  }
  // A climate mode must be one the entity offers.
  if (domain === 'climate' && body.hvac_mode && !(states.get(entity)?.attributes?.hvac_modes || []).includes(body.hvac_mode)) {
    throw new Error('That mode isn’t available for this entity.');
  }
  const reply = await request('api/services/' + domain + '/' + service, {method: 'POST', body: JSON.stringify(body)});
  try { merge(await reply.json()); } catch (e) { /* an empty reply is fine */ }
  emit();
  // Devices report their new state a moment later; look again soon.
  clearTimeout(timer);
  timer = setTimeout(poll, 1500);
  return {ok: true};
});

// After a restart, show the last good read's time and the server's name while connecting.
const saved = dashledge.storage.get('last');
if (saved && typeof saved === 'object') {
  server = {name: String(saved.server?.name || ''), version: ''};
  lastOk = Number(saved.lastOk) || null;
}
emit();
poll();

// For the tests.
globalThis.__hass = {buckets, SERVICES, AREAS_TEMPLATE};
