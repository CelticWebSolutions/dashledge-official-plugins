// Sideout's connector. Everything that knows ESPN's reply shape lives in the adapter below;
// the view only ever sees Sideout's own match shape.

// ── ESPN adapter ────────────────────────────────────────────────────────────────────
const LEAGUES = {
  'womens-college-volleyball': {label: 'NCAA Women', fav: 'favWomen'},
  'mens-college-volleyball': {label: 'NCAA Men', fav: 'favMen'},
};

const text = (value, max = 80) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const num = value => {
  if (value && typeof value === 'object') value = value.value ?? value.displayValue; // schedule replies: {value, displayValue}
  return value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value);
};
const color = value => (/^[0-9a-f]{6}$/i.test(value || '') ? '#' + value.toLowerCase() : '');
const logoUrl = value => (typeof value === 'string' && /^https:\/\/a\.espncdn\.com\/i\/teamlogos\/ncaa\/500(-dark)?\/\d+\.png$/.test(value) ? value.replace('/500-dark/', '/500/') : '');
const id = value => (/^\d{1,12}$/.test(String(value ?? '')) ? String(value) : '');
function safe(fn, fallback) { try { return fn() ?? fallback; } catch { return fallback; } }

// ESPN's state → the few the view treats differently. `break`: between sets.
// `off`: postponed, cancelled, forfeited — not played, never "final".
function phaseOf(type = {}) {
  const name = text(type.name, 40);
  if (/POSTPONED|CANCELED|CANCELLED|ABANDONED|SUSPENDED|FORFEIT|DELAYED/.test(name) && type.state !== 'in') return 'off';
  if (type.state === 'in') return /END_PERIOD|INTERMISSION|HALFTIME/.test(name) ? 'break' : 'live';
  if (type.state === 'post') return type.completed === true ? 'final' : 'off';
  return 'pre';
}

// The NCAA tournament: women's "NCAA Women's Volleyball Championship - First Round", men's
// "NC Men's Volleyball Tournament - Regional Final". Conference tournaments don't match.
const TOURNEY = /^(NCAA|NC) (Women's|Men's) Volleyball (Championship|Tournament)\b/i;
const ROUNDS = [
  ['opening', /Opening Round/i, 'Opening Round'],
  ['first', /First Round/i, 'First Round'],
  ['second', /Second Round/i, 'Second Round'],
  ['quarter', /Quarterfinal/i, 'Quarterfinals'],
  ['regional-final', /Regional Final/i, 'Regional Finals'],
  ['regional', /Regional/i, 'Regionals'],
  ['semi', /Semifinal/i, 'Semifinals'],
  ['final', /National Championship|Championship Match|- Final$/i, 'National Final'],
];
const ORDER = ROUNDS.map(r => r[0]);
// A tournament headline → {key, label, place}; the final's headline has no round at all.
function roundOf(headline) {
  const h = text(headline, 120);
  if (!TOURNEY.test(h)) return null;
  const rest = h.split(' - ').slice(1).join(' - ');
  if (!rest) return {key: 'final', label: 'National Final', place: ''};
  for (const [key, re, label] of ROUNDS) if (re.test(rest) || re.test(' - ' + rest)) {
    const place = key === 'regional' ? text(rest.replace(/\s*Regional.*$/i, ''), 30) : '';
    return {key, label, place};
  }
  return {key: 'other', label: text(rest, 40), place: ''};
}

function team(c, tourney) {
  const t = c?.team || {};
  const rank = num(c?.curatedRank?.current ?? c?.rank);
  const placed = rank != null && rank >= 1 && rank < 99 ? rank : null;
  const record = Array.isArray(c?.records) ? c.records : Array.isArray(c?.record) ? c.record : [];
  return {
    id: id(t.id),
    abbr: text(t.abbreviation, 6),
    name: text(t.shortDisplayName || t.location || t.nickname, 30),
    full: text(t.displayName, 60),
    color: color(t.color),
    alt: color(t.alternateColor),
    logo: logoUrl(t.logo || t.logos?.[0]?.href),
    // In the NCAA tournament ESPN's curated rank is the bracket seed; elsewhere it's the poll.
    rank: tourney ? null : placed,
    seed: tourney ? placed : null,
    sets: num(c?.score),
    points: Array.isArray(c?.linescores) ? c.linescores.map(l => num(l?.value ?? l?.displayValue)).filter(v => v != null).slice(0, 5) : [],
    winner: c?.winner === true,
    record: text(record.find(r => r?.type === 'total' || r?.name === 'overall')?.summary || record[0]?.summary, 12),
  };
}

// One competition (a scoreboard event, a schedule event or a summary's header) → a match.
// Throws on a shape it can't use; callers skip that one.
function matchOf(event, comp, key) {
  const sides = Array.isArray(comp?.competitors) ? comp.competitors : [];
  const homeRaw = sides.find(c => c.homeAway === 'home'), awayRaw = sides.find(c => c.homeAway === 'away');
  const eventId = id(event?.id ?? comp?.id);
  if (!homeRaw || !awayRaw || !eventId) throw new Error('not a match');
  const note = text(comp.notes?.[0]?.headline, 120);
  const round = roundOf(note);
  const status = comp.status || event.status || {};
  const type = status.type || {};
  const phase = phaseOf(type);
  const home = team(homeRaw, Boolean(round)), away = team(awayRaw, Boolean(round));
  const venue = comp.venue || event.venue || {};
  const state = ['pre', 'in', 'post'].includes(type.state) ? type.state : 'pre';
  return {
    id: `${key}:${eventId}`,
    league: key,
    start: Date.parse(comp.date || event.date) || null,
    state, phase,
    final: phase === 'final',
    set: state === 'pre' ? 0 : Math.max(0, Math.min(5, num(status.period) ?? 0)),
    bestOf: num(comp.format?.regulation?.periods) || 5,
    detail: text(type.shortDetail || type.detail, 30),
    round,
    note: round ? '' : text(note, 60),
    conference: comp.conferenceCompetition === true,
    venue: text(venue.fullName || venue.displayName, 60),
    city: [text(venue.address?.city, 30), text(venue.address?.state, 20)].filter(Boolean).join(', '),
    tv: text(comp.broadcast || comp.broadcasts?.[0]?.names?.[0] || comp.broadcasts?.[0]?.media?.shortName, 20),
    away, home,
  };
}

// One league's scoreboard → {league, day, matches, days}. A strange event is skipped.
function normalizeScoreboard(json, key) {
  const matches = [];
  for (const event of Array.isArray(json?.events) ? json.events : []) {
    try { matches.push(matchOf(event, event.competitions?.[0], key)); } catch { /* skip this event only */ }
  }
  const league = json?.leagues?.[0] || {};
  const days = Array.isArray(league.calendar) ? league.calendar.map(dayOfIso).filter(Boolean).slice(0, 400) : [];
  return {league: key, day: /^\d{4}-\d{2}-\d{2}$/.test(json?.day?.date || '') ? json.day.date.replace(/-/g, '') : '', matches, days,
    season: num(league.season?.year), seasonEnd: Date.parse(league.season?.endDate) || null};
}
const dayOfIso = d => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(d) ? d.slice(0, 10).replace(/-/g, '') : '');

// A team's schedule → its matches (no per-set points: ESPN leaves them out here).
function normalizeSchedule(json, key) {
  const matches = [];
  for (const event of Array.isArray(json?.events) ? json.events.slice(-80) : []) {
    try { matches.push(matchOf(event, event.competitions?.[0], key)); } catch { /* skip */ }
  }
  return matches;
}

// The league's poll: AVCA Top 25 (women) or Top 15 (men).
function normalizeRankings(json) {
  const poll = (Array.isArray(json?.rankings) ? json.rankings : [])[0];
  if (!poll) return null;
  const rows = [];
  for (const r of Array.isArray(poll.ranks) ? poll.ranks : []) {
    const t = r?.team || {};
    if (!id(t.id) || num(r.current) == null) continue;
    rows.push({
      rank: num(r.current), previous: num(r.previous) || null, points: num(r.points), firstPlace: num(r.firstPlaceVotes) || 0,
      record: text(r.recordSummary, 12),
      team: {id: id(t.id), abbr: text(t.abbreviation, 6), name: text(t.nickname || t.location || t.name, 30), color: color(t.color),
        logo: logoUrl(t.logos?.[0]?.href || t.logo)},
    });
  }
  rows.sort((a, b) => a.rank - b.rank);
  // "AVCA Division I Women's Top 25 Poll: Week 16" → "Week 16"
  const week = text((text(poll.headline, 120).split(': ')[1] || ''), 30);
  return {title: text(poll.shortName || poll.name, 60).replace(/ Division I/, '').replace(/ (Women's|Men's)/, ''), week,
    date: Date.parse(poll.date) || null, rows: rows.slice(0, 30)};
}

// One match's summary → the detail a tapped match shows. Each part is optional.
const media = value => (typeof value === 'string' && /^https:\/\/espnmedia-cdn\.akamaized\.net\/espn\/media\/[\w./-]+\.(jpg|mp4)$/.test(value) ? value : '');
function normalizeSummary(json, key) {
  const comp = json?.header?.competitions?.[0];
  const info = json?.gameInfo || {};
  return {
    league: key,
    match: safe(() => matchOf(json.header, comp, key), null),
    venue: safe(() => info.venue && {name: text(info.venue.fullName, 60), city: [text(info.venue.address?.city, 30), text(info.venue.address?.state, 20)].filter(Boolean).join(', ')}, null),
    attendance: num(info.attendance) || null,
    videos: safe(() => (json.videos || []).map(v => ({id: text(String(v.id ?? ''), 16), title: text(v.headline, 100), duration: num(v.duration),
      thumb: media(v.thumbnail), mp4: media(v.links?.source?.mezzanine?.href || v.links?.source?.href)})).filter(v => v.title && v.thumb && v.mp4).slice(0, 6), []),
    recap: safe(() => text(json.article?.headline, 140), ''),
  };
}

// ── Polling ─────────────────────────────────────────────────────────────────────────
// ESPN is free and unauthenticated, so this is a polite guest: only leagues a view on
// screen asks for, each at most once per interval however many placements show it, with
// jitter, a backoff ladder and Retry-After.
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const LEASE = 5 * MIN;            // views renew every 2 minutes
const BACKOFF = [1, 2, 5, 10, 15].map(m => m * MIN);
const BREAK = 8 * DAY;            // the next match further off than this: out of season
const RANK_TTL = 12 * HOUR;
const SCHEDULE_TTL = 3 * HOUR;    // a followed team's schedule
const FOLLOW_LIVE = MIN;          // a followed team's match the scoreboard leaves out, while it's on
const BRACKET_TTL = 12 * HOUR;    // a tournament day still to be played
const FOLLOW_MAX = 12;            // followed teams per league
const STAGGER = 2000;
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/volleyball';

const FORGET = DAY;               // a followed team no placement has asked about for a day
const S = {leases: new Map(), boards: {}, rankings: {}, days: {}, seasons: {}, schedules: {}, asked: {}, live: {}, known: {}, timers: {}, fails: {}, errors: {},
  loading: new Set(), details: new Map(), refreshedAt: 0};

// The leagues leased now, and which ask for the bracket and which teams they follow.
function watched(now = Date.now()) {
  const leagues = new Set(), bracket = new Set(), follow = {};
  for (const [lease, value] of S.leases) {
    if (value.until <= now) { S.leases.delete(lease); continue; }
    value.leagues.forEach(key => leagues.add(key));
    value.bracket.forEach(key => bracket.add(key));
    for (const [key, ids] of Object.entries(value.follow)) (follow[key] ||= new Set()) && ids.forEach(t => follow[key].add(t));
  }
  for (const key of Object.keys(follow)) follow[key] = [...follow[key]].slice(0, FOLLOW_MAX);
  return {leagues, bracket, follow};
}

async function getJson(url) {
  const r = await fetch(url, {headers: {Accept: 'application/json'}});
  if (!r.ok) throw Object.assign(new Error(`The scores service answered ${r.status}`), {status: r.status, retry: r.headers.get('retry-after')});
  return r.json();
}

// A match day as ESPN's calendar writes it: the US day, so 07:00 UTC starts it.
const dayOf = ms => new Date(ms - 7 * HOUR).toISOString().slice(0, 10).replace(/-/g, '');
const dayStart = day => Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8), 7);
const jitter = ms => Math.round(ms * (1 + Math.random() * 0.2));

// Followed teams' matches the scoreboard leaves out: from their schedules, the live ones
// from each match's summary. Only today's and the next few days'.
function followExtras(key, now = Date.now()) {
  const onBoard = new Set((S.boards[key]?.matches || []).map(m => m.id));
  const out = new Map();
  for (const teamId of watched(now).follow[key] || []) {
    const sched = S.schedules[key]?.[teamId];
    if (!sched) continue;
    const mine = sched.matches.filter(m => !onBoard.has(m.id) && m.phase !== 'off' && m.start);
    const today = mine.filter(m => dayOf(m.start) === dayOf(now));
    const next = mine.filter(m => m.state === 'pre' && m.start > now && dayOf(m.start) !== dayOf(now)).sort((a, b) => a.start - b.start)[0];
    const last = mine.filter(m => m.final && now - m.start < 2 * DAY && dayOf(m.start) !== dayOf(now)).sort((a, b) => b.start - a.start)[0];
    for (const m of [...today, next, last]) if (m) out.set(m.id, S.live[m.id]?.match || m);
  }
  return [...out.values()];
}
// A followed match due now or on, but not yet final.
const followDue = (key, now) => followExtras(key, now).filter(m => !m.final && m.phase !== 'off' && m.start - 10 * MIN <= now && now - m.start < 5 * HOUR);

// How long until this league's next poll, before jitter.
function interval(board, now = Date.now()) {
  const matches = board.matches.concat(followExtras(board.league, now));
  if (matches.some(m => m.state === 'in')) return 30_000;
  if (followDue(board.league, now).length) return FOLLOW_LIVE;
  const soonest = Math.min(...matches.filter(m => m.state === 'pre' && m.phase !== 'off' && m.start).map(m => m.start));
  if (Number.isFinite(soonest)) {
    if (soonest - now > BREAK) return 12 * HOUR;
    const until = soonest - now - 15 * MIN;
    if (until <= 0) return 2 * MIN;
    return Math.max(2 * MIN, Math.min(until, soonest - now <= 12 * HOUR ? 15 * MIN : HOUR));
  }
  const next = board.days.find(d => d > dayOf(now));
  if (!next || dayStart(next) - now > BREAK) return 12 * HOUR;
  return HOUR;
}

// Out of season: nothing live or today, and the next match more than BREAK away.
function offseason(board, now = Date.now()) {
  if (board.matches.some(m => m.state === 'in' || (m.start && dayOf(m.start) === dayOf(now)))) return null;
  const starts = board.matches.filter(m => m.state === 'pre' && m.start).map(m => m.start);
  const next = starts.length ? Math.min(...starts) : (board.days.find(d => d > dayOf(now)) ? dayStart(board.days.find(d => d > dayOf(now))) : null);
  if (next && next - now <= BREAK) return null;
  return {back: next};
}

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

// Each extra read runs once at a time per kind.
async function once(name, fn) {
  if (S.loading.has(name)) return;
  S.loading.add(name);
  try { await fn(); } catch (error) { console.warn(`${name}: ${error.message}`); } finally { S.loading.delete(name); }
}

// Teams the view can offer to follow: ranked first, then any seen in a reply.
function remember(key, t, rank) {
  if (!t?.id || !t.name) return;
  const known = S.known[key] ||= {};
  known[t.id] = {id: t.id, abbr: t.abbr, name: t.name, ...(rank ? {rank} : {})};
}

function loadRankings(key, now = Date.now()) {
  const known = S.rankings[key];
  if (known && now - known.at < RANK_TTL) return;
  return once('rankings:' + key, async () => {
    const poll = normalizeRankings(await getJson(`${SITE}/${key}/rankings`));
    if (!poll?.rows.length) throw new Error('no poll in the reply');
    S.rankings[key] = {at: Date.now(), ...poll};
    poll.rows.forEach(r => remember(key, r.team, r.rank));
    save('rankings:' + key, S.rankings[key]);
    publish();
  });
}

// The NCAA bracket, while a view shows it: one request per tournament day. A day already
// played is read once; one still to come every twelve hours; today's comes from the board.
// The first tournament day is found by stepping back through the calendar from the board.
const compact = m => ({id: m.id, league: m.league, start: m.start, state: m.state, phase: m.phase, final: m.final, set: m.set, round: m.round,
  venue: m.venue, city: m.city, tv: m.tv,
  away: {id: m.away.id, abbr: m.away.abbr, name: m.away.name, logo: m.away.logo, color: m.away.color, seed: m.away.seed, sets: m.away.sets, winner: m.away.winner},
  home: {id: m.home.id, abbr: m.home.abbr, name: m.home.name, logo: m.home.logo, color: m.home.color, seed: m.home.seed, sets: m.home.sets, winner: m.home.winner}});
function bracketDays(key) {
  const board = S.boards[key];
  if (!board) return [];
  const days = S.days[key] ||= {};
  const tourney = d => days[d]?.matches.some(m => m.round);
  const today = board.day || dayOf(Date.now());
  if (board.matches.some(m => m.round)) days[today] = {at: board.at, done: false, matches: board.matches.filter(m => m.round).map(compact)};
  // The days of this tournament: contiguous back from the board, then every later calendar day.
  const cal = board.days;
  const before = cal.filter(d => d < today).reverse(), after = cal.filter(d => d > today);
  const wanted = [];
  if (!tourney(today) && !Object.keys(days).some(d => tourney(d))) return wanted;
  for (const d of before.slice(0, 12)) { if (days[d] && !tourney(d)) break; wanted.push(d); if (!days[d]) break; }
  for (const d of after.slice(0, 12)) wanted.push(d);
  return wanted;
}
async function loadBracket(key, now = Date.now()) {
  if (!watched(now).bracket.has(key)) return;
  const days = S.days[key] ||= {};
  for (const day of bracketDays(key)) {
    const known = days[day];
    if (known?.done || (known && now - known.at < BRACKET_TTL)) continue;
    await once(`day:${key}:${day}`, async () => {
      const board = normalizeScoreboard(await getJson(`${SITE}/${key}/scoreboard?dates=${day}`), key);
      const matches = board.matches.filter(m => m.round).map(compact);
      days[day] = {at: Date.now(), done: matches.length > 0 && matches.every(m => m.final || m.phase === 'off') || (!matches.length && day < dayOf(Date.now())), matches};
      saveDays(key);
    });
  }
  publish();
}

// A followed team's schedule every three hours, and while one of its matches the board
// leaves out is on, that match's summary every minute.
async function loadFollows(key, now = Date.now()) {
  const ids = watched(now).follow[key] || [];
  const onBoard = new Set((S.boards[key]?.matches || []).flatMap(m => [m.home.id, m.away.id]));
  for (const teamId of ids) {
    const known = S.schedules[key]?.[teamId];
    if (known && now - known.at < SCHEDULE_TTL) continue;
    if (onBoard.has(teamId) && known) continue;
    await once(`schedule:${key}:${teamId}`, async () => {
      const json = await getJson(`${SITE}/${key}/teams/${teamId}/schedule`);
      remember(key, {id: teamId, abbr: text(json?.team?.abbreviation, 6), name: text(json?.team?.location || json?.team?.displayName, 30)});
      const matches = normalizeSchedule(json, key).filter(m => m.start && Math.abs(m.start - Date.now()) < 10 * DAY).map(compact);
      (S.schedules[key] ||= {})[teamId] = {at: Date.now(), matches};
      saveSchedules(key);
    });
  }
  for (const m of followDue(key, now)) {
    if (S.live[m.id] && now - S.live[m.id].at < FOLLOW_LIVE - 5000) continue;
    await once('live:' + m.id, async () => {
      const event = m.id.split(':')[1];
      const detail = normalizeSummary(await getJson(`${SITE}/${key}/summary?event=${event}`), key);
      if (detail.match) S.live[m.id] = {at: Date.now(), match: detail.match};
    });
  }
  for (const [mid, v] of Object.entries(S.live)) if (now - v.at > DAY) delete S.live[mid];
}

// The poll's side reads, after the board's next poll is already set.
async function extras(key, now) {
  await loadRankings(key, now);
  await loadFollows(key, now);
  await loadBracket(key, now);
  publish();
}

async function poll(key) {
  S.timers[key] = 0;
  if (!watched().leagues.has(key)) { publish(); return; } // nobody is looking: stop until a view asks again
  try {
    const board = normalizeScoreboard(await getJson(`${SITE}/${key}/scoreboard`), key);
    const now = Date.now();
    board.at = now;
    // A new season starts a new bracket.
    if (board.season && S.seasons[key] && S.seasons[key] !== board.season) { S.days[key] = {}; saveDays(key); }
    if (board.season) S.seasons[key] = board.season;
    S.boards[key] = board;
    S.fails[key] = 0;
    delete S.errors[key];
    board.matches.forEach(m => { remember(key, m.away, m.away.rank); remember(key, m.home, m.home.rank); });
    save('board:' + key, board);
    save('known:' + key, S.known[key] || {});
    schedule(key, jitter(interval(board, now)));
    publish();
    extras(key, now);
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

// Start any watched league that isn't polling: right away when its last scores are due,
// otherwise when they would have been. New leagues are staggered.
function start() {
  let n = 0;
  const now = Date.now();
  for (const key of watched(now).leagues) {
    if (S.timers[key]) continue;
    const board = S.boards[key];
    const due = board ? board.at + interval(board, board.at) - now : 0;
    schedule(key, Math.max(due, 0) + (due > 0 ? 0 : STAGGER * n++));
  }
}

function bracketOf(key) {
  const byRound = new Map();
  for (const [day, value] of Object.entries(S.days[key] || {}).sort(([a], [b]) => a.localeCompare(b))) {
    for (const m of value.matches) {
      if (!m.round) continue;
      const r = byRound.get(m.round.key) || {key: m.round.key, label: m.round.label, places: [], days: [], matches: []};
      if (!r.days.includes(day)) r.days.push(day);
      if (m.round.place && !r.places.includes(m.round.place)) r.places.push(m.round.place);
      const live = S.boards[key]?.matches.find(x => x.id === m.id);
      r.matches.push(live ? compact(live) : m);
      byRound.set(m.round.key, r);
    }
  }
  const rounds = [...byRound.values()].sort((a, b) => ORDER.indexOf(a.key) - ORDER.indexOf(b.key));
  return rounds.length ? {rounds} : null;
}

function teamsOf(key) {
  const list = Object.values(S.known[key] || {});
  return list.sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99) || a.name.localeCompare(b.name)).slice(0, 200);
}

function publish() {
  const now = Date.now();
  const w = watched(now);
  const leagues = [...w.leagues];
  const matches = [], off = {}, errors = {}, rankings = {}, bracket = {}, teams = {};
  let updated = 0;
  for (const key of leagues) {
    const board = S.boards[key];
    if (S.errors[key]) errors[key] = S.errors[key];
    if (S.rankings[key]) rankings[key] = S.rankings[key];
    if (S.known[key]) teams[key] = teamsOf(key);
    if (w.bracket.has(key)) { const b = bracketOf(key); if (b) bracket[key] = b; }
    if (!board) continue;
    updated = Math.max(updated, board.at || 0);
    const season = offseason(board, now);
    if (season) off[key] = season;
    else matches.push(...board.matches);
    matches.push(...followExtras(key, now).map(m => ({...m, followed: true})));
  }
  dashledge.emit({leagues, matches, offseason: off, errors, updated, rankings, bracket, teams});
}

// The bracket's days and the followed teams' schedules, one key per league each.
function saveDays(key) { save('bracket:' + key, {season: S.seasons[key] || null, days: S.days[key] || {}}); }
function saveSchedules(key) { save('schedules:' + key, {schedules: S.schedules[key] || {}, asked: S.asked[key] || {}}); }
// Teams no placement has followed for a day are forgotten, schedule and all.
function forget(now = Date.now()) {
  for (const key of Object.keys(LEAGUES)) {
    const asked = S.asked[key] || {};
    let changed = false;
    for (const teamId of Object.keys({...asked, ...(S.schedules[key] || {})})) {
      if ((asked[teamId] || 0) > now - FORGET) continue;
      delete asked[teamId];
      if (S.schedules[key]) delete S.schedules[key][teamId];
      changed = true;
    }
    if (changed) saveSchedules(key);
  }
}

function save(key, value) {
  try { dashledge.storage.set(key, value); } catch (error) { console.warn(`storage: ${error.message}`); }
}
function restore() {
  const now = Date.now();
  for (const key of Object.keys(LEAGUES)) {
    const board = dashledge.storage.get('board:' + key), rankings = dashledge.storage.get('rankings:' + key), known = dashledge.storage.get('known:' + key);
    // Scores from earlier today show at once; older ones would mislead.
    if (board && Array.isArray(board.matches) && now - board.at < 12 * HOUR) S.boards[key] = {days: [], ...board};
    if (rankings && Array.isArray(rankings.rows)) S.rankings[key] = rankings;
    if (known && typeof known === 'object') S.known[key] = known;
    const bracket = dashledge.storage.get('bracket:' + key), follows = dashledge.storage.get('schedules:' + key);
    if (bracket && bracket.days && typeof bracket.days === 'object') { S.days[key] = bracket.days; if (bracket.season) S.seasons[key] = bracket.season; }
    if (follows && typeof follows.schedules === 'object') { S.schedules[key] = follows.schedules; S.asked[key] = follows.asked || {}; }
  }
  forget(now);
}
// ── Commands ────────────────────────────────────────────────────────────────────────
// watch: a view's leagues, whether it shows the bracket, and the teams it follows, renewed
// every two minutes. Settings reach only views, so this is how the connector learns them.
dashledge.onCommand('watch', (args = {}) => {
  const lease = text(String(args.id ?? ''), 40);
  if (!lease) throw new Error('watch needs an id');
  const leagues = (Array.isArray(args.leagues) ? args.leagues : []).filter(key => LEAGUES[key]);
  const bracket = (Array.isArray(args.bracket) ? args.bracket : []).filter(key => leagues.includes(key));
  const follow = {};
  for (const key of leagues) {
    const ids = (Array.isArray(args.follow?.[key]) ? args.follow[key] : []).map(v => id(v)).filter(Boolean);
    if (ids.length) follow[key] = [...new Set(ids)].slice(0, FOLLOW_MAX);
  }
  const sig = () => { const w = watched(); return JSON.stringify([[...w.leagues].sort(), [...w.bracket].sort(), w.follow]); };
  const before = sig();
  if (leagues.length) S.leases.set(lease, {leagues, bracket, follow, until: Date.now() + LEASE});
  else S.leases.delete(lease);
  const now = Date.now();
  for (const key of leagues) for (const t of follow[key] || []) (S.asked[key] ||= {})[t] = now;
  forget(now);
  start();
  if (sig() !== before) {
    // A newly asked-for bracket or team is read now, not at the league's next poll.
    for (const key of leagues) if (S.boards[key] && !S.timers[key + ':extra']) {
      S.timers[key + ':extra'] = setTimeout(() => { S.timers[key + ':extra'] = 0; extras(key, Date.now()); }, 500);
    }
    publish();
  }
  return {leagues: [...watched().leagues]};
});

// refresh: the Retry button. Resets the backoff once; at most every 30 seconds.
dashledge.onCommand('refresh', () => {
  const now = Date.now();
  if (now - S.refreshedAt < 30_000) return {ok: false};
  S.refreshedAt = now;
  let n = 0;
  for (const key of watched(now).leagues) { S.fails[key] = 0; schedule(key, STAGGER * n++); }
  return {ok: true};
});

// detail: one match's summary when it's tapped, cached while it's open.
dashledge.onCommand('detail', async (args = {}) => {
  const [key, event] = String(args.id ?? '').split(':');
  if (!LEAGUES[key] || !/^\d{1,12}$/.test(event || '')) throw new Error('Not a match');
  const matchId = `${key}:${event}`;
  const cached = S.details.get(matchId);
  const live = S.boards[key]?.matches.find(m => m.id === matchId)?.state === 'in';
  if (cached && Date.now() - cached.at < (live ? 25_000 : 10 * MIN)) return cached.data;
  const data = normalizeSummary(await getJson(`${SITE}/${key}/summary?event=${event}`), key);
  S.details.delete(matchId);
  S.details.set(matchId, {at: Date.now(), data});
  while (S.details.size > 12) S.details.delete(S.details.keys().next().value);
  return data;
});

restore();
publish();
