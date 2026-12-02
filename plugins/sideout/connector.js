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
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/volleyball';
const S = {leases: new Map(), boards: {}, errors: {}};

async function getJson(url) {
  const r = await fetch(url, {headers: {Accept: 'application/json'}});
  if (!r.ok) throw Object.assign(new Error(`ESPN answered ${r.status}`), {status: r.status, retry: r.headers.get('retry-after')});
  return r.json();
}

function watched() {
  const out = new Set();
  for (const value of S.leases.values()) value.leagues.forEach(key => out.add(key));
  return out;
}

async function poll(key) {
  try {
    S.boards[key] = {...normalizeScoreboard(await getJson(`${SITE}/${key}/scoreboard`), key), at: Date.now()};
    delete S.errors[key];
  } catch (error) {
    S.errors[key] = error.status ? `ESPN answered ${error.status}` : 'ESPN didn’t answer';
  }
  publish();
}

function publish() {
  const leagues = [...watched()];
  const matches = leagues.flatMap(key => S.boards[key]?.matches || []);
  dashledge.emit({leagues, matches, errors: Object.fromEntries(leagues.filter(k => S.errors[k]).map(k => [k, S.errors[k]]))});
}

dashledge.onCommand('watch', async (args = {}) => {
  const lease = text(String(args.id ?? ''), 40);
  if (!lease) throw new Error('watch needs an id');
  const leagues = (Array.isArray(args.leagues) ? args.leagues : []).filter(key => LEAGUES[key]);
  S.leases.set(lease, {leagues});
  for (const key of leagues) if (!S.boards[key]) await poll(key);
  return {leagues: [...watched()]};
});
dashledge.onCommand('refresh', () => ({ok: true}));
dashledge.onCommand('detail', () => null);

publish();
