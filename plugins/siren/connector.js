// Siren's connector. Everything that knows ESPN's reply shape lives in the adapter below;
// the view only ever sees Siren's own match shape.

// ── ESPN adapter ────────────────────────────────────────────────────────────────────
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/australian-football/afl';
const TABLE = 'https://site.api.espn.com/apis/v2/sports/australian-football/afl';

const text = (value, max = 80) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const num = value => (value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value));
const color = value => (/^[0-9a-f]{6}$/i.test(value || '') ? '#' + value.toLowerCase() : '');
const id = value => (/^\d{1,12}$/.test(String(value ?? '')) ? String(value) : '');
function safe(fn, fallback) { try { return fn() ?? fallback; } catch { return fallback; } }

// Only ESPN's own AFL crests; the dark-background version sits beside each one, and the
// view falls back to the normal crest where ESPN has none.
const crest = value => (typeof value === 'string' && /^https:\/\/a\.espncdn\.com\/i\/teamlogos\/afl\/500\/[a-z]{1,6}\.png$/.test(value) ? value : '');
const darkCrest = value => (value ? value.replace('/500/', '/500-dark/') : '');

// ESPN writes some clubs in capitals ("GWS GIANTS", "Gold Coast SUNS"); a word of four or
// more capitals becomes a name, an initialism like GWS stays.
const tidy = value => text(value, 60).replace(/\b([A-Z])([A-Z]{3,})\b/g, (_, a, b) => a + b.toLowerCase());
// "Adelaide Crows" → "Adelaide". A remainder that's only a direction ("Western" from Western
// Bulldogs, "North" from North Melbourne Kangaroos) keeps the whole name.
function shortName(name, nick) {
  if (nick && name.toLowerCase().endsWith(' ' + nick.toLowerCase())) {
    const rest = name.slice(0, -nick.length - 1).trim();
    if (rest && !/^(north|south|east|west|western|eastern|northern|southern)$/i.test(rest)) return rest;
  }
  return name;
}

// ESPN's state, narrowed to what the view treats differently.
// `break`: quarter time or three-quarter time. `off`: postponed, cancelled or abandoned.
function phaseOf(type = {}) {
  const name = text(type.name, 40);
  if (/POSTPONED|CANCELED|CANCELLED|ABANDONED|SUSPENDED|FORFEIT|DELAYED/.test(name)) return type.state === 'in' ? 'live' : 'off';
  if (type.state === 'in') return /HALFTIME/.test(name) ? 'half' : /END_PERIOD|END_OF_PERIOD/.test(name) ? 'break' : 'live';
  if (type.state === 'post') return type.completed === true ? 'final' : 'off';
  return 'pre';
}

// The round's name from ESPN's week and its calendar: "Week 0"/OR → Opening Round, "Week 19"
// → Round 19; finals weeks keep their names ("Qualifying & Elimination Finals").
function roundOf(json) {
  const week = num(json?.week?.number), type = String(num(json?.season?.type) ?? '');
  const section = (json?.leagues?.[0]?.calendar || []).find(c => String(c?.value) === type);
  const entry = (section?.entries || []).find(e => num(e?.value) === week);
  const label = text(entry?.label, 40), alt = text(entry?.alternateLabel, 40);
  const finals = type === '3';
  let name = '';
  if (finals) name = label || 'Finals';
  else if (alt === 'OR' || week === 0) name = 'Opening Round';
  else if (week != null) name = `Round ${week}`;
  return {name, week, finals, season: num(json?.season?.year)};
}

function club(c, clubs = {}) {
  const t = c?.team || {};
  const clubId = id(t.id), known = clubs[clubId] || {};
  const name = tidy(t.displayName || t.name), nick = known.nick || tidy(t.nickname);
  const logo = crest(t.logo || t.logos?.[0]?.href);
  return {
    id: clubId,
    abbr: text(t.abbreviation, 6),
    name, nick, short: shortName(name, nick),
    color: color(t.color), alt: color(t.alternateColor),
    logo, dark: darkCrest(logo),
    pts: num(c?.score),
    g: null, b: null, q: [],
    winner: c?.winner === true,
  };
}

// One round's scoreboard → {round, start, matches[]}. A strange event is skipped, never the
// whole reply.
function normalizeScoreboard(json, clubs) {
  const round = roundOf(json);
  const matches = [];
  for (const event of Array.isArray(json?.events) ? json.events : []) {
    try {
      const comp = event.competitions?.[0];
      const sides = Array.isArray(comp?.competitors) ? comp.competitors : [];
      const homeRaw = sides.find(c => c.homeAway === 'home'), awayRaw = sides.find(c => c.homeAway === 'away');
      const eventId = id(event.id);
      if (!homeRaw || !awayRaw || !eventId) continue;
      const status = event.status || comp.status || {};
      const type = status.type || {};
      const phase = phaseOf(type);
      const state = ['pre', 'in', 'post'].includes(type.state) ? type.state : 'pre';
      const home = club(homeRaw, clubs), away = club(awayRaw, clubs);
      if (state === 'pre') home.pts = away.pts = null; // ESPN sends "0" before the bounce
      // "QF1 - Dockers vs Hawks" → "QF1"; finals only.
      const note = text(comp.notes?.[0]?.headline, 60);
      matches.push({
        id: eventId,
        start: Date.parse(event.date) || null,
        state, phase,
        final: phase === 'final',
        quarter: state === 'in' ? num(status.period) : null,
        clock: state === 'in' ? text(status.displayClock, 8) : '',
        detail: text(type.shortDetail || type.detail, 30),
        round: round.name,
        code: round.finals ? (note.match(/^([A-Z]{1,3}\d?)\s+-\s/)?.[1] || '') : '',
        venue: text(comp.venue?.fullName || event.venue?.displayName, 60),
        home, away,
      });
    } catch {
      // Skip this event only.
    }
  }
  matches.sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
  return {round, matches, seasonStart: Date.parse(json?.leagues?.[0]?.season?.startDate) || null,
    finalsWeeks: safe(() => (json.leagues[0].calendar.find(c => String(c.value) === '3')?.entries || []).map(e => num(e.value)).filter(n => n != null), [])};
}

// A summary's scoring. Per-quarter goals and behinds from the header's line scores; the worm
// from the plays' running scores, so a rushed behind counts for whoever's score it moved.
// worm entries: [quarter, seconds into it, home − away, 6 or 1, 'h' or 'a', who].
const secs = value => { const m = /^(\d{1,3}):(\d{2})$/.exec(value || ''); return m ? +m[1] * 60 + +m[2] : null; };
function scoringOf(json) {
  const comp = json?.header?.competitions?.[0] || {};
  const sides = Array.isArray(comp.competitors) ? comp.competitors : [];
  const out = {};
  for (const c of sides) {
    const key = c.homeAway === 'home' ? 'home' : c.homeAway === 'away' ? 'away' : '';
    if (!key) continue;
    const q = (Array.isArray(c.linescores) ? c.linescores : []).slice(0, 8).map(l => ({g: num(l.goals), b: num(l.behinds)}));
    if (q.some(x => x.g == null || x.b == null)) return null;
    out[key] = {q, g: q.reduce((n, x) => n + x.g, 0), b: q.reduce((n, x) => n + x.b, 0), pts: num(c.score)};
  }
  if (!out.home || !out.away) return null;
  const worm = [];
  let h = 0, a = 0;
  for (const p of Array.isArray(json.plays) ? json.plays : []) {
    const hs = num(p?.homeScore), as = num(p?.awayScore);
    if (hs == null || as == null) continue;
    const dh = hs - h, da = as - a;
    h = hs; a = as;
    const side = dh > 0 ? 'h' : da > 0 ? 'a' : '', value = dh || da;
    if (!side || (value !== 6 && value !== 1)) continue;
    const t = secs(p.clock?.displayValue), q = num(p.period?.number);
    if (t == null || q == null) continue;
    const who = p.type?.type === 'rushed' ? 'Rushed' : text(p.participants?.[0]?.athlete?.shortName, 32);
    worm.push([q, t, hs - as, value, side, who]);
  }
  return {home: out.home, away: out.away, worm: worm.slice(-200)};
}

// The detail a tapped match shows. Every section is optional.
const STATS = ['disposals', 'kicks', 'handballs', 'marks', 'tackles', 'inside50s', 'totalClearances', 'contestedPossessions', 'hitouts', 'freesFor', 'goalAccuracy', 'disposalEfficiency'];
function normalizeSummary(json) {
  const comp = json?.header?.competitions?.[0] || {};
  const sideOf = teamId => { const c = (comp.competitors || []).find(s => s.team?.id === teamId || s.id === teamId); return c?.homeAway === 'home' ? 'home' : c?.homeAway === 'away' ? 'away' : ''; };
  const scoring = scoringOf(json);
  return {
    scoring,
    stats: safe(() => Object.fromEntries((json.boxscore?.teams || []).map(t => {
      const byName = Object.fromEntries((t.statistics || []).map(s => [s.name, num(s.displayValue)]));
      return [sideOf(t.team?.id), Object.fromEntries(STATS.filter(k => byName[k] != null).map(k => [k, byName[k]]))];
    }).filter(([side]) => side)), {}),
    leaders: safe(() => Object.fromEntries((json.leaders || []).map(t => [sideOf(t.team?.id),
      (t.leaders || []).slice(0, 4).map(l => ({stat: text(l.displayName, 24), name: text(l.leaders?.[0]?.athlete?.shortName, 32), value: text(l.leaders?.[0]?.displayValue, 8)})).filter(l => l.name)])
      .filter(([side]) => side)), {}),
    venue: text(json?.gameInfo?.venue?.fullName, 60),
    attendance: num(json?.gameInfo?.attendance) || null, // ESPN sends 0 when it doesn't know
  };
}

// The ladder. ESPN sends no finals zones: the line under 6th (straight into the finals) and
// 10th (the wildcard round) is the view's, from the 2026 format.
function normalizeLadder(json) {
  const group = Array.isArray(json?.children) && json.children.length ? json.children[0] : json;
  const rows = [];
  for (const entry of group?.standings?.entries || []) {
    try {
      const stat = Object.fromEntries((entry.stats || []).map(s => [s.name, s]));
      const v = name => num(stat[name]?.value);
      const t = entry.team || {};
      if (!id(t.id)) continue;
      rows.push({rank: v('rank'), id: id(t.id), abbr: text(t.abbreviation, 6), name: tidy(t.displayName),
        played: v('gamesPlayed'), won: v('wins'), lost: v('losses'), drawn: v('ties'),
        pct: num(stat.percentage?.displayValue) ?? v('percentage'), points: v('points'),
        form: /^[WLD]{1,30}$/.test(stat.form?.displayValue || '') ? stat.form.displayValue.slice(-5) : ''});
    } catch {
      // Skip this row only.
    }
  }
  rows.sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  return {season: num(group?.standings?.season ?? json?.season?.year), rows: rows.slice(0, 24)};
}

// The clubs, for Clubs to follow and nicknames. ESPN's list carries a stray inactive copy of
// a club (GCFC "Sydney Swans"): inactive clubs and repeated names are dropped.
function clubList(json) {
  const list = [], names = new Set();
  for (const entry of json?.sports?.[0]?.leagues?.[0]?.teams || []) {
    const t = entry?.team || {};
    const clubId = id(t.id), name = tidy(t.displayName);
    if (!clubId || !name || t.isActive === false || names.has(name)) continue;
    names.add(name);
    list.push({id: clubId, abbr: text(t.abbreviation, 6), name, nick: tidy(t.nickname)});
  }
  return list.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 24);
}

// ── State ───────────────────────────────────────────────────────────────────────────
const S = {leases: new Map(), board: null, scoring: {}, ladder: null, clubs: null, premiers: null, error: '', updated: 0};

async function getJson(url) {
  const r = await fetch(url, {headers: {Accept: 'application/json'}});
  if (!r.ok) throw Object.assign(new Error(`ESPN answered ${r.status}`), {status: r.status, retry: r.headers.get('retry-after')});
  return r.json();
}
const clubsById = () => Object.fromEntries((S.clubs?.list || []).map(c => [c.id, c]));

// A match with its goals and behinds, when the summary agrees with the scoreboard's points.
// While a live summary lags a score, the points still show and the goals wait.
function withScoring(match) {
  const s = S.scoring[match.id];
  if (!s || match.state === 'pre') return match;
  const side = (team, x) => (x.pts === team.pts && x.g * 6 + x.b === team.pts ? {...team, g: x.g, b: x.b, q: x.q} : team);
  return {...match, home: side(match.home, s.home), away: side(match.away, s.away), worm: s.worm};
}

function publish() {
  const board = S.board;
  dashledge.emit({
    round: board?.round || null,
    seasonStart: board?.seasonStart || null,
    matches: (board?.matches || []).map(withScoring),
    premiers: S.premiers ? withScoring(S.premiers) : null,
    ladder: S.ladder,
    clubs: S.clubs?.list || [],
    error: S.error,
    updated: S.updated,
  });
}

async function readSummary(match) {
  const scoring = scoringOf(await getJson(`${SITE}/summary?event=${match.id}`));
  if (scoring) S.scoring[match.id] = {...scoring, at: Date.now(), final: match.final};
}

async function poll() {
  try {
    if (!S.clubs) S.clubs = {at: Date.now(), list: clubList(await getJson(`${SITE}/teams`))};
    S.board = normalizeScoreboard(await getJson(`${SITE}/scoreboard`), clubsById());
    for (const m of S.board.matches) if (m.state !== 'pre' && !S.scoring[m.id]?.final) await readSummary(m);
    S.ladder = normalizeLadder(await getJson(`${TABLE}/standings`));
    S.error = '';
    S.updated = Date.now();
  } catch (error) {
    S.error = error.status ? `ESPN answered ${error.status}` : 'ESPN didn’t answer';
  }
  publish();
}

// ── Commands ────────────────────────────────────────────────────────────────────────
dashledge.onCommand('watch', async (args = {}) => {
  const lease = text(String(args.id ?? ''), 40);
  if (!lease) throw new Error('watch needs an id');
  S.leases.set(lease, {ladder: args.ladder !== false, until: Date.now() + 5 * 60_000});
  await poll();
  return {ok: true};
});

dashledge.onCommand('refresh', async () => { await poll(); return {ok: true}; });

dashledge.onCommand('detail', async (args = {}) => {
  const event = id(args.id);
  if (!event) throw new Error('Not a match');
  return normalizeSummary(await getJson(`${SITE}/summary?event=${event}`));
});

publish();
