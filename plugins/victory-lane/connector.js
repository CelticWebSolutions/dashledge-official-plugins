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
  if (/POSTPONED|CANCELED|CANCELLED|ABANDONED|SUSPENDED|DELAYED/.test(name) && type.state !== 'in') return 'off';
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
