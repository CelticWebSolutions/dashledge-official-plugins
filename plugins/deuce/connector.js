// Deuce connector: ESPN's ATP and WTA scoreboards. Everything that knows ESPN's reply shape
// lives in the adapter below; the view only ever sees Deuce's own event and match shapes.

// ── ESPN adapter ────────────────────────────────────────────────────────────────────
const TOURS = ['atp', 'wta'];
// The draws Deuce shows, by ESPN's grouping slug. Juniors, wheelchair and legends stay out.
const DRAWS = {
  'mens-singles': {tour: 'ATP', kind: 'singles'},
  'womens-singles': {tour: 'WTA', kind: 'singles'},
  'mens-doubles': {tour: 'ATP', kind: 'doubles'},
  'womens-doubles': {tour: 'WTA', kind: 'doubles'},
  'mixed-doubles': {tour: 'Mixed', kind: 'doubles'},
};

const text = (value, max = 80) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const num = value => (value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value));
const id = value => (/^-?[\w-]{1,24}$/.test(String(value ?? '')) ? String(value) : '');
const time = value => { const ms = Date.parse(value || ''); return Number.isFinite(ms) ? ms : null; };
// ESPN's flag images end in the country's three-letter code: …/countries/500/sui.png.
const country = flag => (String(flag?.href || '').match(/\/countries\/\d+\/([a-z]{3})\.png$/)?.[1] || '').toUpperCase();
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

// The court each tournament plays on, by ESPN tournament id. ESPN's scoreboard doesn't say, so
// this is a fixed table from the 2026 calendar (scripts/deuce/calendar.mjs lists it). Outdoor
// hard courts aren't listed: an unknown tournament shows as a hard court. Indoor clay is clay.
const SURFACE_IDS = {
  clay: [12, 22, 28, 42, 145, 172, 199, 228, 231, 237, 254, 299, 304, 306, 338, 375, 396, 400, 413, 414, 524, 525, 620,
    770, 867, 870, 871, 873, 874, 896, 897, 900, 904, 942, 947, 974, 995, 1002, 1007, 1017, 1019, 1037, 1038,
    1061, 1062, 1064, 1065, 1066, 1072, 1073, 1079, 1080, 1084, 7],
  grass: [27, 49, 129, 188, 227, 415, 444, 635, 636, 637, 866, 997, 1015, 1018],
  indoor: [4, 10, 13, 23, 29, 110, 148, 339, 440, 504, 708, 793, 795, 801, 836, 865, 1025, 1053, 1056, 1057, 1059, 1081],
};
const SURFACES = new Map(Object.entries(SURFACE_IDS).flatMap(([surface, ids]) => ids.map(n => [n, surface])));
const surfaceOf = tournament => SURFACES.get(tournament) || 'hard';

// ESPN's status → the few phases the view treats differently. A retirement and a walkover
// are finished but not "won in full"; a rain delay is live but paused.
function phaseOf(type = {}) {
  const name = text(type.name, 40);
  if (/WALKOVER/.test(name)) return 'wo';
  if (/RETIRED/.test(name)) return 'ret';
  if (/POSTPONED|CANCELED|CANCELLED/.test(name)) return 'off';
  if (/DELAY|SUSPENDED/.test(name)) return 'paused';
  if (type.state === 'in') return 'live';
  if (type.state === 'post') return type.completed === true ? 'final' : 'off';
  return 'pre';
}

// The point score in the current game, as ESPN may send it while a match is live. No
// recorded reply has held one yet, so only plain tennis values are accepted.
const POINT = /^(0|15|30|40|A|AD|\d{1,2})$/;
const pointOf = c => {
  const v = c?.currentPoint ?? c?.points ?? c?.gameScore;
  return v != null && POINT.test(String(v)) ? String(v) : null;
};

// A side: one player, or a doubles pair from ESPN's roster. ESPN marks an undecided side TBD.
function side(c) {
  const a = c?.athlete;
  const r = c?.roster;
  const base = {id: id(c?.id), seed: num(c?.curatedRank?.current), winner: c?.winner === true, tbd: false, players: []};
  if (r && Array.isArray(r.athletes)) {
    const players = r.athletes.slice(0, 2).map(p => ({name: text(p.shortName, 40), full: text(p.displayName || p.fullName, 60), country: country(p.flag)}));
    return {...base, name: players.map(p => p.name).join(' / '), full: text(r.displayName, 120), country: players.map(p => p.country).filter(Boolean).join('/'), players};
  }
  const full = text(a?.displayName || a?.fullName, 60);
  if (!full || full === 'TBD' || base.id.startsWith('-')) return {...base, id: '', name: '', full: '', country: '', tbd: true};
  return {...base, name: text(a.shortName, 40) || full, full, country: country(a.flag)};
}

// Games per set for both sides. ESPN gives the tiebreak to both sides; tennis writes only the
// set loser's points (7-6⁴), so the winner's is dropped.
function setsOf(a, b) {
  const la = Array.isArray(a?.linescores) ? a.linescores : [], lb = Array.isArray(b?.linescores) ? b.linescores : [];
  const n = Math.min(5, Math.max(la.length, lb.length));
  const out = [[], []];
  for (let i = 0; i < n; i++) {
    const x = la[i] || {}, y = lb[i] || {};
    const gx = num(x.value), gy = num(y.value);
    const tb = (mine, theirs, won) => (num(mine) != null && num(theirs) != null && !won ? num(mine) : null);
    out[0].push({g: gx ?? 0, tb: tb(x.tiebreak, y.tiebreak, x.winner === true || (gx ?? 0) > (gy ?? 0)), won: x.winner === true});
    out[1].push({g: gy ?? 0, tb: tb(y.tiebreak, x.tiebreak, y.winner === true || (gy ?? 0) > (gx ?? 0)), won: y.winner === true});
  }
  return out;
}

function match(c, event, draw) {
  const competitors = Array.isArray(c?.competitors) ? [...c.competitors].sort((x, y) => (num(x.order) ?? 9) - (num(y.order) ?? 9)) : [];
  if (competitors.length !== 2 || !id(c.id)) return null;
  const type = c.status?.type || {};
  const phase = phaseOf(type);
  const sides = competitors.map(side);
  const live = phase === 'live' || phase === 'paused';
  const points = live ? competitors.map(pointOf) : [null, null];
  const serving = live ? competitors.findIndex(x => x?.possession === true || x?.serving === true) : -1;
  return {
    id: id(c.id),
    event: event.id,
    tour: draw.tour,
    kind: draw.kind,
    round: text(c.round?.displayName, 40),
    court: text(c.venue?.court, 40),
    start: time(c.startDate || c.date),
    timeValid: c.timeValid !== false,
    state: text(type.state, 8) || 'pre',
    phase,
    detail: text(type.shortDetail || type.detail, 40),
    sides,
    sets: setsOf(competitors[0], competitors[1]),
    point: points[0] != null && points[1] != null ? points : null,
    server: serving >= 0 ? serving : null,
    winner: sides.findIndex(s => s.winner),
  };
}

function eventOf(e) {
  const champions = (Array.isArray(e.previousWinners) ? e.previousWinners : [])
    .filter(w => DRAWS[w?.type?.slug]?.kind === 'singles')
    .map(w => ({tour: DRAWS[w.type.slug].tour, name: text(w.displayName, 60)}));
  const days = Array.isArray(e.calendar?.calendar) ? e.calendar.calendar.map(time).filter(Boolean) : [];
  const tournament = num(e.groupings?.[0]?.competitions?.[0]?.tournamentId) ?? num(String(e.id).split('-')[0]);
  return {
    id: id(e.id),
    tournament,
    surface: surfaceOf(tournament),
    name: text(e.name, 90),
    short: text(e.shortName, 60),
    start: time(e.date),
    end: time(e.endDate),
    major: e.major === true,
    place: text(e.venue?.displayName, 60),
    state: text(e.status?.type?.state, 8) || (Array.isArray(e.groupings) && e.groupings.length ? 'in' : 'pre'),
    champions,
    days,
  };
}

// A whole scoreboard, cut down to what a view can show: every live match, and the matches of
// the window around `now` (yesterday's results, today's and tomorrow's order of play). A Grand
// Slam reply holds its whole tournament, 600+ matches; the window keeps it small.
function normalizeScoreboard(json, tour, now = Date.now()) {
  const events = [], matches = [];
  const from = now - DAY, to = now + 2 * DAY;
  for (const e of Array.isArray(json?.events) ? json.events : []) {
    try {
      if (!e || !id(e.id)) continue;
      const event = eventOf(e);
      events.push(event);
      for (const g of Array.isArray(e.groupings) ? e.groupings : []) {
        const draw = DRAWS[g?.grouping?.slug];
        if (!draw) continue;
        for (const c of Array.isArray(g.competitions) ? g.competitions : []) {
          const m = safe(() => match(c, event, draw), null);
          if (!m) continue;
          const keep = m.state === 'in' || (m.start != null && m.start >= from && m.start < to);
          if (keep) matches.push(m);
        }
      }
    } catch (error) { console.warn(`skipped an event: ${error.message}`); }
  }
  return {tour, events, matches};
}
function safe(fn, fallback) { try { return fn() ?? fallback; } catch { return fallback; } }

// Singles players a placement can follow: everyone in this week's draws, seeds first.
function playersOf(matches) {
  const out = new Map();
  for (const m of matches) {
    if (m.kind !== 'singles') continue;
    for (const s of m.sides) if (s.id && !s.tbd && !out.has(s.id)) out.set(s.id, {id: s.id, name: s.full, tour: m.tour, seed: s.seed});
  }
  return [...out.values()].sort((a, b) => (a.seed ?? 999) - (b.seed ?? 999) || a.name.localeCompare(b.name));
}

// ── Polling ─────────────────────────────────────────────────────────────────────────
// ESPN's API is free and keyless; Deuce asks only for the tours a placement on screen shows.
const LEASE = 5 * MIN;           // views renew every 2 minutes
const BACKOFF = [1, 2, 5, 10, 15].map(m => m * MIN);
const BREAK = 8 * DAY;           // the next tournament further off than this: the off-season
const STAGGER = 2000;
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/tennis';
const S = {leases: new Map(), boards: {}, timers: {}, fails: {}, errors: {}, refreshedAt: 0};

function watched(now = Date.now()) {
  const out = new Set();
  for (const [lease, value] of S.leases) {
    if (value.until <= now) S.leases.delete(lease);
    else value.tours.forEach(key => out.add(key));
  }
  return out;
}

async function getJson(url) {
  const r = await fetch(url, {headers: {Accept: 'application/json'}});
  if (!r.ok) throw Object.assign(new Error(`The scores service answered ${r.status}`), {status: r.status, retry: r.headers.get('retry-after')});
  return r.json();
}

// How long until this tour's next poll, before jitter: 30 s while a match is live, 2 min in
// the 15 minutes before the next start, every 15 minutes when play is later today, hourly
// during an event, and twice a day when the next tournament is more than 8 days off.
function interval(board, now = Date.now()) {
  const matches = board.matches;
  if (matches.some(m => m.state === 'in')) return 30_000;
  const soonest = Math.min(...matches.filter(m => m.phase === 'pre' && m.start && m.start > now - 3 * HOUR).map(m => m.start));
  if (Number.isFinite(soonest)) {
    const until = soonest - now - 15 * MIN;
    if (until <= 0) return 2 * MIN;
    return Math.max(2 * MIN, Math.min(until, soonest - now <= 12 * HOUR ? 15 * MIN : HOUR));
  }
  const running = board.events.some(e => e.start != null && e.start <= now && (e.end == null || e.end > now));
  const next = Math.min(...board.events.map(e => e.start).filter(t => t != null && t > now));
  if (!running && (!Number.isFinite(next) || next - now > BREAK)) return 12 * HOUR;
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

function schedule(tour, ms) {
  clearTimeout(S.timers[tour]);
  S.timers[tour] = setTimeout(() => poll(tour), ms);
}

async function poll(tour) {
  S.timers[tour] = 0;
  if (!watched().has(tour)) { publish(); return; } // nobody is looking: stop until a view asks again
  try {
    const now = Date.now();
    const board = normalizeScoreboard(await getJson(`${SITE}/${tour}/scoreboard`), tour, now);
    board.at = now;
    S.boards[tour] = board;
    S.fails[tour] = 0;
    delete S.errors[tour];
    save('board:' + tour, board);
    publish();
    schedule(tour, jitter(interval(board, now)));
  } catch (error) {
    const n = S.fails[tour] = (S.fails[tour] || 0) + 1;
    let wait = BACKOFF[Math.min(n, BACKOFF.length) - 1];
    if (error.status === 429 || error.status === 503) wait = retryAfter(error.retry) ?? 15 * MIN;
    S.errors[tour] = error.status ? `The scores service answered ${error.status}` : 'The scores service didn’t answer';
    console.warn(`${tour}: ${error.message}; next try in ${Math.round(wait / 1000)} s`);
    publish();
    schedule(tour, wait);
  }
}

// Start any watched tour that isn't polling: right away when its last scores are due,
// otherwise when they would have been. A second tour waits a moment.
function start() {
  let n = 0;
  const now = Date.now();
  for (const tour of watched(now)) {
    if (S.timers[tour]) continue;
    const board = S.boards[tour];
    const due = board ? board.at + interval(board, board.at) - now : 0;
    schedule(tour, Math.max(due, 0) + (due > 0 ? 0 : STAGGER * n++));
  }
}

// One list for every placement: a Grand Slam comes back from both tours with the same ids.
function publish() {
  const tours = [...watched()];
  const events = new Map(), matches = new Map(), errors = {};
  let updated = 0;
  for (const tour of tours) {
    const board = S.boards[tour];
    if (S.errors[tour]) errors[tour] = S.errors[tour];
    if (!board) continue;
    updated = Math.max(updated, board.at || 0);
    for (const e of board.events) events.set(e.id, {...events.get(e.id), ...e, tours: [...new Set([...(events.get(e.id)?.tours || []), tour])]});
    for (const m of board.matches) matches.set(m.id, m);
  }
  const list = [...matches.values()];
  dashledge.emit({tours, events: [...events.values()], matches: list, players: playersOf(list), errors, updated});
}

function save(key, value) {
  try { dashledge.storage.set(key, value); } catch (error) { console.warn(`storage: ${error.message}`); }
}
// Scores from the last 12 hours show at once after a restart; older ones would mislead.
function restore() {
  const now = Date.now();
  for (const tour of TOURS) {
    const board = dashledge.storage.get('board:' + tour);
    if (board && Array.isArray(board.matches) && Array.isArray(board.events) && now - board.at < 12 * HOUR) S.boards[tour] = board;
  }
}

// ── Commands ────────────────────────────────────────────────────────────────────────
// watch: a placement's tours, renewed every two minutes. Settings reach only views, so
// this is how the connector learns what to fetch.
dashledge.onCommand('watch', (args = {}) => {
  const lease = text(String(args.id ?? ''), 40);
  if (!lease) throw new Error('watch needs an id');
  const tours = (Array.isArray(args.tours) ? args.tours : []).filter(key => TOURS.includes(key));
  const before = [...watched()].sort().join();
  if (tours.length) S.leases.set(lease, {tours, until: Date.now() + LEASE});
  else S.leases.delete(lease);
  start();
  if ([...watched()].sort().join() !== before) publish();
  return {tours: [...watched()]};
});

// refresh: the Retry button. Resets the backoff once; at most every 30 seconds.
dashledge.onCommand('refresh', () => {
  const now = Date.now();
  if (now - S.refreshedAt < 30_000) return {ok: false};
  S.refreshedAt = now;
  let n = 0;
  for (const tour of watched(now)) { S.fails[tour] = 0; schedule(tour, STAGGER * n++); }
  return {ok: true};
});

restore();
publish();
