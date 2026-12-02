// Victory Lane connector. Everything that knows ESPN's reply shapes lives in the adapter
// below; the view only ever sees Victory Lane's own race shape.

// ── ESPN adapter ────────────────────────────────────────────────────────────────────
const SERIES = {
  irl: {label: 'IndyCar Series', short: 'IndyCar', fav: 'followIrl'},
  'nascar-premier': {label: 'NASCAR Cup Series', short: 'Cup Series', fav: 'followCup'},
  'nascar-secondary': {label: "NASCAR O'Reilly Auto Parts Series", short: "O'Reilly Series", fav: 'followOreilly'},
  'nascar-truck': {label: 'NASCAR Truck Series', short: 'Truck Series', fav: 'followTruck'},
};
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const STALE_PRE = 6 * HOUR; // a "scheduled" race this far past its start never ran as listed

const text = (value, max = 80) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, max) : '');
const num = value => (value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value));
const id = value => (/^\d{1,14}$/.test(String(value ?? '')) ? String(value) : '');
const carNumber = value => (/^\d{1,3}[A-Za-z]?$/.test(String(value ?? '').trim()) ? String(value).trim() : '');

// ESPN writes some teams in capitals ("TRACKHOUSE RACING TEAM"); keep the rest as written.
function teamName(value) {
  const t = text(value, 48);
  if (!t || t !== t.toUpperCase() || !/[A-Z]/.test(t)) return t;
  return t.toLowerCase().replace(/(^|[\s\-/.])([a-z])/g, (_, a, b) => a + b.toUpperCase());
}

// "NASCAR Cup Series at Miami" → "Miami"; IndyCar names its races ("Grand Prix of Monterey").
function trackLabel(name, key) {
  const n = text(name, 80);
  const at = n.match(/ at (.+)$/);
  if (at && key.startsWith('nascar')) return at[1];
  return n;
}

// ESPN's status → the few states the view treats differently. `off`: postponed, cancelled,
// or a scheduled race long past its start (ESPN leaves those behind).
function stateOf(type = {}, start, now) {
  const name = text(type.name, 40);
  // A delay keeps the race: ESPN's detail says "Delayed" and the board waits with it.
  if (/POSTPONED|CANCELED|CANCELLED|ABANDONED|FORFEIT/.test(name) && type.state !== 'in') return 'off';
  if (type.state === 'in') return 'live';
  if (type.state === 'post') return type.completed === false ? 'off' : 'final';
  if (start && now - start > STALE_PRE) return 'off';
  return 'pre';
}

// One series' scoreboard → {season, calendar, race}. The race is ESPN's current one (its
// default board shows the latest or coming race); a strange event leaves race null.
function normalizeScoreboard(json, key, now = Date.now()) {
  const league = json?.leagues?.[0] || {};
  const calendar = (Array.isArray(league.calendar) ? league.calendar : [])
    .map(c => ({label: text(c?.label, 80), start: Date.parse(c?.startDate) || null})).filter(c => c.label && c.start).slice(0, 60);
  let race = null;
  const events = Array.isArray(json?.events) ? json.events : [];
  for (const event of events) {
    try {
      const comp = event.competitions?.[0] || {};
      const eventId = id(event.id);
      if (!eventId) continue;
      const start = Date.parse(event.date || comp.date) || null;
      const type = (event.status || comp.status || {}).type || {};
      const state = stateOf(type, start, now);
      const order = (Array.isArray(comp.competitors) ? comp.competitors : []).map(c => ({
        pos: num(c.order), id: id(c.id), name: text(c.athlete?.displayName, 48), short: text(c.athlete?.shortName, 32),
        winner: c.winner === true,
      })).filter(c => c.id && c.name).sort((a, b) => (a.pos ?? 999) - (b.pos ?? 999)).slice(0, 50);
      const candidate = {
        id: eventId, key, name: text(event.name, 80), track: trackLabel(event.name, key), start, state,
        detail: text(type.shortDetail || type.detail, 40),
        lap: state === 'live' || state === 'final' ? num((event.status || comp.status)?.period) : null,
        broadcast: text(comp.broadcast || comp.broadcasts?.[0]?.names?.join('/'), 24),
        order,
      };
      // Several events: a live race wins, then the soonest coming one, then the latest.
      if (!race || rank(candidate, now) < rank(race, now)) race = candidate;
    } catch {
      // Skip this event only.
    }
  }
  return {key, season: num(league.season?.year), calendar, race};
}
function rank(race, now) {
  if (race.state === 'live') return 0;
  if (race.state === 'pre') return 1 + Math.abs((race.start || now) - now) / 1e13;
  return 2 + (now - (race.start || 0)) / 1e13;
}

// A core event → the cars and the track's id. Competitors carry only an athlete id, so the
// view joins them to names by that id.
function normalizeCore(json) {
  const comp = json?.competitions?.[0] || {};
  const cars = {};
  for (const c of Array.isArray(comp.competitors) ? comp.competitors : []) {
    const athlete = id(c?.id);
    if (!athlete) continue;
    const v = c.vehicle || {};
    cars[athlete] = {
      number: carNumber(v.number), team: teamName(v.team), make: text(v.manufacturer, 24), sponsor: text(v.sponsor, 40),
      start: num(c.startOrder) || null, pos: num(c.order) || null,
    };
  }
  const venue = id(String(json?.venues?.[0]?.$ref || '').match(/\/venues\/(\d+)/)?.[1]);
  return {cars, venue};
}

function normalizeVenue(json) {
  const name = text(json?.fullName, 60);
  if (!name) return null;
  // "Super Speedway Oval TURNS: 20 " → "Super Speedway Oval"; road and street courses say so too.
  const shape = text(String(json.shape || '').replace(/\s*TURNS:.*$/i, ''), 40);
  return {name, city: text(json.address?.city, 40), state: text(json.address?.state, 20), length: num(json.length), shape};
}

const STATS = {laps: 'laps', length: 'miles', cautionFlags: 'cautions', cautionLaps: 'cautionLaps', victoryMargin: 'margin',
  poleSpeed: 'poleSpeed', avgSpeed: 'avgSpeed'};
function normalizeStats(json) {
  const out = {};
  for (const cat of Array.isArray(json?.categories) ? json.categories : []) {
    for (const s of Array.isArray(cat?.stats) ? cat.stats : []) {
      const k = STATS[s?.name];
      const v = num(s?.value);
      if (k && v != null && v > 0) out[k] = v;
    }
  }
  return out;
}

// A series' points table → rows by rank.
function normalizeStandings(json) {
  const children = Array.isArray(json?.children) && json.children.length ? json.children : [json];
  const rows = [];
  for (const entry of children[0]?.standings?.entries || []) {
    try {
      const a = entry.athlete || {};
      if (!id(a.id)) continue;
      const stat = Object.fromEntries((entry.stats || []).filter(s => s?.name).map(s => [s.name, num(s.value)]));
      rows.push({rank: stat.rank, id: id(a.id), name: text(a.displayName, 48), short: text(a.shortName, 32), points: stat.championshipPts});
    } catch {
      // Skip this row only.
    }
  }
  rows.sort((a, b) => (a.rank ?? 999) - (b.rank ?? 999));
  return {rows: rows.slice(0, 64)};
}

// ── Polling ─────────────────────────────────────────────────────────────────────────
// ESPN is free and unauthenticated, so this is a polite guest: only series a view on screen
// asks for, each at most once per interval however many placements show it, with jitter, a
// backoff ladder and Retry-After.
const LEASE = 5 * MIN;            // views renew every 2 minutes
const BACKOFF = [1, 2, 5, 10, 15].map(m => m * MIN);
const BREAK = 8 * DAY;            // the next race further off than this: a break or the off-season
const TABLE_TTL = 6 * HOUR;
const TABLE_AFTER = 5 * MIN;      // points are read again this long after a race ends
const CORE_PRE = 30 * MIN;        // before the green, cars and the grid are read at most this often on race day
const STAGGER = 2000;
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/racing';
const TABLES = 'https://site.api.espn.com/apis/v2/sports/racing';
const CORE = 'https://sports.core.api.espn.com/v2/sports/racing/leagues';

const S = {leases: new Map(), boards: {}, cores: {}, tables: {}, timers: {}, fails: {}, errors: {}, tableDue: {}, loading: new Set(), refreshedAt: 0};

function watched(now = Date.now()) {
  const out = new Set();
  for (const [lease, value] of S.leases) {
    if (value.until <= now) S.leases.delete(lease);
    else value.series.forEach(key => out.add(key));
  }
  return out;
}

async function getJson(url) {
  const r = await fetch(url, {headers: {Accept: 'application/json'}});
  if (!r.ok) throw Object.assign(new Error(`The scores service answered ${r.status}`), {status: r.status, retry: r.headers.get('retry-after')});
  return r.json();
}

// The next race on the calendar after this one, if ESPN lists it yet.
function nextOnCalendar(board, now = Date.now()) {
  const after = Math.max(now, (board.race?.start || 0) + HOUR);
  return board.calendar.find(c => c.start > after) || null;
}

// How long until this series' next poll, before jitter.
function interval(board, now = Date.now()) {
  const race = board.race;
  if (race?.state === 'live') return 30_000;
  if (race?.state === 'pre' && race.start) {
    const until = race.start - now;
    if (until <= 15 * MIN) return 2 * MIN;
    if (until <= 12 * HOUR) return Math.max(2 * MIN, Math.min(until - 15 * MIN, 15 * MIN));
    if (until <= BREAK) return HOUR;
  }
  const next = nextOnCalendar(board, now);
  if (!next || next.start - now > BREAK) return 12 * HOUR;
  return HOUR;
}
const jitter = ms => Math.round(ms * (1 + Math.random() * 0.2));

// Retry-After in seconds or as an HTTP date, kept between a minute and six hours.
function retryAfter(value, now = Date.now()) {
  if (!value) return null;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.min(6 * HOUR, Math.max(MIN, ms)) : null;
}

function schedule(key, ms) {
  clearTimeout(S.timers[key]);
  S.timers[key] = setTimeout(() => poll(key), ms);
}

// Each extra read runs once at a time per kind and series.
async function once(name, fn) {
  if (S.loading.has(name)) return;
  S.loading.add(name);
  try { await fn(); } catch (error) { console.warn(`${name}: ${error.message}`); } finally { S.loading.delete(name); }
}

// Cars, teams, the grid and the track: once per race, again on race day until the green
// (the grid is set by qualifying), at the green, and once the race is final.
function coreDue(race, known, now = Date.now()) {
  if (!race || race.state === 'off') return false;
  if (!known || known.race !== race.id) return true;
  if (known.state !== race.state) return race.state !== 'pre';
  return race.state === 'pre' && race.start - now < DAY && now - known.at > CORE_PRE;
}
function loadCore(key, race, now = Date.now()) {
  if (!coreDue(race, S.cores[key], now)) return;
  return once('core:' + key, async () => {
    const base = `${CORE}/${key}/events/${race.id}`;
    const core = normalizeCore(await getJson(base));
    const known = S.cores[key]?.race === race.id ? S.cores[key] : {};
    let venue = known.venue || null, stats = known.stats || {};
    if (core.venue && venue?.id !== core.venue) {
      const v = normalizeVenue(await getJson(`${CORE}/${key}/venues/${core.venue}`));
      venue = v && {id: core.venue, ...v};
    }
    // The lap total can change at the green (a shortened race) and is final at the flag.
    if (race.state === 'final' || !known.at || known.state !== race.state) stats = normalizeStats(await getJson(`${base}/competitions/${race.id}/statistics`));
    S.cores[key] = {race: race.id, state: race.state, at: Date.now(), cars: core.cars, venue, stats};
    save('core:' + key, S.cores[key]);
    publish();
  });
}

// Points while a series is watched: at most every six hours, and once more a few minutes
// after a race ends.
function loadTable(key, now = Date.now()) {
  const known = S.tables[key];
  const due = S.tableDue[key] && S.tableDue[key] <= now && (!known || known.at < S.tableDue[key]);
  if (known && now - known.at < TABLE_TTL && !due) return;
  return once('table:' + key, async () => {
    const table = normalizeStandings(await getJson(`${TABLES}/${key}/standings`));
    if (!table.rows.length) throw new Error('no points in the reply');
    S.tables[key] = {at: Date.now(), ...table};
    delete S.tableDue[key];
    save('table:' + key, S.tables[key]);
    publish();
  });
}

async function poll(key) {
  S.timers[key] = 0;
  const now = Date.now();
  if (!watched(now).has(key)) { publish(); return; } // nobody is looking: stop until a view asks again
  try {
    const board = normalizeScoreboard(await getJson(`${SITE}/${key}/scoreboard`), key, Date.now());
    const before = S.boards[key]?.race;
    if (board.race?.state === 'final' && before?.id === board.race.id && before.state !== 'final') {
      S.tableDue[key] = Date.now() + TABLE_AFTER;
      setTimeout(() => loadTable(key), TABLE_AFTER + 1000);
    }
    board.at = Date.now();
    S.boards[key] = board;
    S.fails[key] = 0;
    delete S.errors[key];
    save('board:' + key, board);
    publish();
    await loadCore(key, board.race, board.at);
    await loadTable(key, board.at);
    schedule(key, jitter(interval(board, board.at)));
  } catch (error) {
    const n = S.fails[key] = (S.fails[key] || 0) + 1;
    let wait = BACKOFF[Math.min(n, BACKOFF.length) - 1];
    if (error.status === 429 || error.status === 503) wait = retryAfter(error.retry) ?? 15 * MIN;
    S.errors[key] = error.status ? `The scores service answered ${error.status}` : 'The scores service didn’t answer';
    console.warn(`${key}: ${error.message}; next try in ${Math.round(wait / 1000)} s`);
    publish();
    schedule(key, wait);
  }
}

// Start any watched series that isn't polling: right away when its board is due, otherwise
// when it would have been. New series are staggered.
function start() {
  let n = 0;
  const now = Date.now();
  for (const key of watched(now)) {
    if (S.timers[key]) continue;
    const board = S.boards[key];
    const due = board ? board.at + interval(board, board.at) - now : 0;
    schedule(key, Math.max(due, 0) + (due > 0 ? 0 : STAGGER * n++));
  }
}

// One series as the view sees it: the race with its cars joined in, the next race, points.
function view(key, now) {
  const board = S.boards[key], meta = SERIES[key];
  const core = board?.race && S.cores[key]?.race === board.race.id ? S.cores[key] : null;
  const cars = core?.cars || {};
  const car = athlete => cars[athlete] || {};
  let race = null;
  if (board?.race) {
    const r = board.race;
    const order = r.order.map(o => ({...o, number: car(o.id).number || '', team: car(o.id).team || '', make: car(o.id).make || '', start: car(o.id).start || null}));
    // Before the green ESPN may list no entries on the scoreboard; the core entry list has them.
    const known = new Set(order.map(o => o.id));
    const table = new Map((S.tables[key]?.rows || []).map(t => [t.id, t]));
    for (const [athlete, c] of Object.entries(cars)) {
      if (known.has(athlete)) continue;
      const t = table.get(athlete);
      if (t) order.push({pos: null, id: athlete, name: t.name, short: t.short, winner: false, number: c.number, team: c.team, make: c.make, start: c.start});
    }
    race = {...r, order, venue: core?.venue || null, stats: core?.stats || {}};
  }
  const next = board ? nextOnCalendar(board, now) : null;
  const latestCars = new Map(Object.entries(cars));
  const standings = S.tables[key] ? {at: S.tables[key].at, rows: S.tables[key].rows.map(row => {
    const c = latestCars.get(row.id) || {};
    return {...row, number: c.number || '', team: c.team || '', make: c.make || ''};
  })} : null;
  return {
    key, label: meta.label, short: meta.short, season: board?.season ?? null, at: board?.at || 0,
    race, next: next && (!race || race.state !== 'pre' || next.start > race.start + HOUR) ? next : null,
    // The calendar is done: the season's last race is behind us and the next isn't listed.
    seasonDone: !!board && !next && (!race || race.state !== 'pre' && race.state !== 'live'),
    standings,
  };
}

function publish() {
  const now = Date.now();
  const keys = [...watched(now)];
  const series = {}, errors = {};
  let updated = 0;
  for (const key of keys) {
    if (S.errors[key]) errors[key] = S.errors[key];
    if (!S.boards[key] && !S.tables[key]) continue;
    series[key] = view(key, now);
    updated = Math.max(updated, series[key].at);
  }
  dashledge.emit({watched: keys, series, errors, updated});
}

function save(key, value) {
  try { dashledge.storage.set(key, value); } catch (error) { console.warn(`storage: ${error.message}`); }
}
function restore() {
  const now = Date.now();
  for (const key of Object.keys(SERIES)) {
    const board = dashledge.storage.get('board:' + key), core = dashledge.storage.get('core:' + key), table = dashledge.storage.get('table:' + key);
    // A board from the last day shows at once; a live one older than that would mislead.
    if (board && Array.isArray(board.calendar) && now - board.at < DAY) S.boards[key] = board;
    if (core && core.cars && typeof core.cars === 'object') S.cores[key] = core;
    if (table && Array.isArray(table.rows)) S.tables[key] = table;
  }
}

// ── Commands ────────────────────────────────────────────────────────────────────────
// watch: a view's series, renewed every two minutes. The connector serves every placement,
// and settings reach only views, so this is how it learns what to fetch.
dashledge.onCommand('watch', (args = {}) => {
  const lease = text(String(args.id ?? ''), 40);
  if (!lease) throw new Error('watch needs an id');
  const series = (Array.isArray(args.series) ? args.series : []).filter(key => SERIES[key]).slice(0, 4);
  const before = [...watched()].sort().join();
  if (series.length) S.leases.set(lease, {series, until: Date.now() + LEASE});
  else S.leases.delete(lease);
  start();
  if ([...watched()].sort().join() !== before) publish();
  return {series: [...watched()]};
});

// refresh: the Retry button. Resets the backoff once; at most every 30 seconds.
dashledge.onCommand('refresh', () => {
  const now = Date.now();
  if (now - S.refreshedAt < 30_000) return {ok: false};
  S.refreshedAt = now;
  let n = 0;
  for (const key of watched(now)) { S.fails[key] = 0; schedule(key, STAGGER * n++); }
  return {ok: true};
});

restore();
publish();
