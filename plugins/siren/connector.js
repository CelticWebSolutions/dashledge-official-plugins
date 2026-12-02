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
  // ESPN's club list says which clubs have a crest for dark backgrounds.
  return {
    id: clubId,
    abbr: text(t.abbreviation, 6),
    name, nick, short: shortName(name, nick),
    color: color(t.color), alt: color(t.alternateColor),
    logo, dark: known.dark && logo && darkCrest(logo) === known.dark ? known.dark : '',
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
  // The plays: the worm, and each quarter's goals and behinds counted from them.
  const worm = [], fromPlays = {home: [], away: []};
  let h = 0, a = 0;
  for (const p of Array.isArray(json?.plays) ? json.plays : []) {
    const hs = num(p?.homeScore), as = num(p?.awayScore);
    if (hs == null || as == null) continue;
    const dh = hs - h, da = as - a;
    h = hs; a = as;
    const side = dh > 0 ? 'h' : da > 0 ? 'a' : '', value = dh || da;
    if (!side || (value !== 6 && value !== 1)) continue;
    const t = secs(p.clock?.displayValue), q = num(p.period?.number);
    if (t == null || q == null || q < 1 || q > 8) continue;
    const list = fromPlays[side === 'h' ? 'home' : 'away'];
    for (const k of ['home', 'away']) while (fromPlays[k].length < q) fromPlays[k].push({g: 0, b: 0});
    list[q - 1][value === 6 ? 'g' : 'b']++;
    const who = p.type?.type === 'rushed' ? 'Rushed' : text(p.participants?.[0]?.athlete?.shortName, 32);
    worm.push([q, t, hs - as, value, side, who]);
  }
  const out = {};
  for (const c of sides) {
    const key = c.homeAway === 'home' ? 'home' : c.homeAway === 'away' ? 'away' : '';
    if (!key) continue;
    // ESPN's line scores carry goals and behinds per quarter. Where they don't (a live reply
    // may send points only), the plays give the same count.
    let q = (Array.isArray(c.linescores) ? c.linescores : []).slice(0, 8).map(l => ({g: num(l.goals), b: num(l.behinds)}));
    if (!q.length || q.some(x => x.g == null || x.b == null)) q = fromPlays[key];
    if (!q.length) return null;
    out[key] = {q, g: q.reduce((n, x) => n + x.g, 0), b: q.reduce((n, x) => n + x.b, 0), pts: num(c.score)};
  }
  if (!out.home || !out.away) return null;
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

// The clubs, for Clubs to follow, nicknames and dark crests. ESPN's list carries a stray
// second "Sydney Swans" (GCFC): inactive clubs and repeated names are dropped.
function clubList(json) {
  const list = [], names = new Set();
  for (const entry of json?.sports?.[0]?.leagues?.[0]?.teams || []) {
    const t = entry?.team || {};
    const clubId = id(t.id), name = tidy(t.displayName);
    if (!clubId || !name || t.isActive === false || names.has(name)) continue;
    names.add(name);
    const dark = crest((t.logos || []).find(l => Array.isArray(l?.rel) && l.rel.includes('dark'))?.href?.replace('/500-dark/', '/500/'));
    const nick = tidy(t.nickname);
    const logo = crest((t.logos || []).find(l => Array.isArray(l?.rel) && l.rel.includes('default'))?.href);
    list.push({id: clubId, abbr: text(t.abbreviation, 6), name, nick, short: shortName(name, nick), color: color(t.color), alt: color(t.alternateColor), logo, dark: darkCrest(dark)});
  }
  return list.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 24);
}

// ── Polling ─────────────────────────────────────────────────────────────────────────
// ESPN is free and unauthenticated, so this is a polite guest: one shared poll however many
// placements show Siren, only while one is on screen, with jitter, a backoff ladder and
// Retry-After.
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const LEASE = 5 * MIN;             // views renew every 2 minutes
const BACKOFF = [1, 2, 5, 10, 15].map(m => m * MIN);
const BREAK = 8 * DAY;             // the next bounce further off than this: the off-season
const LADDER_TTL = 6 * HOUR, LADDER_TTL_OFF = DAY;
const LADDER_AFTER = 5 * MIN;      // the ladder is read again this long after a match ends
const CLUBS_TTL = 7 * DAY;
const PREMIERS_TTL = 7 * DAY;
const SCORING_KEEP = 14 * DAY;     // finished matches' goals and behinds, kept this long

const S = {leases: new Map(), board: null, scoring: {}, ladder: null, clubs: null, premiers: null, timer: 0, fails: 0,
  error: '', ladderDue: 0, refreshedAt: 0, details: new Map(), loading: new Set()};

function watched(now = Date.now()) {
  let any = false, ladder = false;
  for (const [lease, value] of S.leases) {
    if (value.until <= now) { S.leases.delete(lease); continue; }
    any = true;
    if (value.ladder) ladder = true;
  }
  return {any, ladder};
}

async function getJson(url) {
  const r = await fetch(url, {headers: {Accept: 'application/json'}});
  if (!r.ok) throw Object.assign(new Error(`The scores service answered ${r.status}`), {status: r.status, retry: r.headers.get('retry-after')});
  return r.json();
}
const clubsById = () => Object.fromEntries((S.clubs?.list || []).map(c => [c.id, c]));
const live = board => (board?.matches || []).some(m => m.state === 'in');

// The off-season: nothing in play or played in the current round, and its first bounce more
// than eight days off (or nothing scheduled at all).
function offSeason(board, now = Date.now()) {
  if (!board) return false;
  if (board.matches.some(m => m.state !== 'pre')) return false;
  const starts = board.matches.filter(m => m.phase !== 'off' && m.start).map(m => m.start);
  return !starts.length || Math.min(...starts) - now > BREAK;
}

// How long until the next scoreboard read, before jitter.
function interval(board, now = Date.now()) {
  if (!board) return HOUR;
  if (live(board)) return 30_000;
  if (offSeason(board, now)) return 12 * HOUR;
  const soonest = Math.min(...board.matches.filter(m => m.state === 'pre' && m.phase !== 'off' && m.start).map(m => m.start));
  if (!Number.isFinite(soonest)) return HOUR;
  const until = soonest - now - 15 * MIN;
  if (until <= 0) return 2 * MIN;
  return Math.max(2 * MIN, Math.min(until, soonest - now <= 12 * HOUR ? 15 * MIN : HOUR));
}
const jitter = ms => Math.round(ms * (1 + Math.random() * 0.2));

// Retry-After in seconds or as an HTTP date, kept between a minute and six hours.
function retryAfter(value, now = Date.now()) {
  if (!value) return null;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.min(6 * HOUR, Math.max(MIN, ms)) : null;
}

function schedule(ms) {
  clearTimeout(S.timer);
  S.timer = setTimeout(poll, ms);
}

// Each extra read runs once at a time; its failure is logged and never stops the scores.
async function once(name, fn) {
  if (S.loading.has(name)) return;
  S.loading.add(name);
  try { await fn(); } catch (error) { console.warn(`${name}: ${error.message}`); } finally { S.loading.delete(name); }
}

// A match's goals and behinds: a live match's on every read, a finished match's once.
async function readScoring(match) {
  const known = S.scoring[match.id];
  if (match.state === 'pre' || match.phase === 'off' || (known?.final && match.final)) return;
  const scoring = scoringOf(await getJson(`${SITE}/summary?event=${match.id}`));
  if (!scoring) return;
  S.scoring[match.id] = {...scoring, at: Date.now(), final: match.final && scoring.home.g * 6 + scoring.home.b === match.home.pts && scoring.away.g * 6 + scoring.away.b === match.away.pts};
}

function loadClubs(now = Date.now()) {
  if (S.clubs && now - S.clubs.at < CLUBS_TTL) return;
  return once('clubs', async () => {
    const list = clubList(await getJson(`${SITE}/teams`));
    if (!list.length) throw new Error('no clubs in the reply');
    S.clubs = {at: Date.now(), list};
    save('clubs', S.clubs);
  });
}

// The ladder only while a view shows it: every six hours (a day in the off-season), and once
// more a few minutes after a match ends.
function loadLadder(now = Date.now()) {
  if (!watched(now).ladder) return;
  const ttl = offSeason(S.board, now) ? LADDER_TTL_OFF : LADDER_TTL;
  const due = S.ladderDue && S.ladderDue <= now && (!S.ladder || S.ladder.at < S.ladderDue);
  if (S.ladder && now - S.ladder.at < ttl && !due) return;
  return once('ladder', async () => {
    const ladder = normalizeLadder(await getJson(`${TABLE}/standings`));
    if (!ladder.rows.length) throw new Error('no ladder in the reply');
    S.ladder = {at: Date.now(), ...ladder};
    S.ladderDue = 0;
    save('ladder', S.ladder);
    publish();
  });
}

// In the off-season, last season's premiers: the previous season's last finals week.
function loadPremiers(board, now = Date.now()) {
  if (!offSeason(board, now) || !board.round.season || !board.finalsWeeks.length) return;
  const season = board.round.season - 1;
  if (S.premiers && S.premiers.season === season && now - S.premiers.at < PREMIERS_TTL) return;
  return once('premiers', async () => {
    const week = Math.max(...board.finalsWeeks);
    const finals = normalizeScoreboard(await getJson(`${SITE}/scoreboard?week=${week}&seasontype=3&dates=${season}`), clubsById());
    const match = finals.matches.find(m => m.final);
    if (!match) throw new Error('no finished grand final');
    await readScoring(match);
    S.premiers = {...match, season, at: Date.now()};
    save('premiers', S.premiers);
    publish();
  });
}

async function poll() {
  S.timer = 0;
  if (!watched().any) { publish(); return; } // nobody is looking: stop until a view asks again
  try {
    await loadClubs();
    const board = normalizeScoreboard(await getJson(`${SITE}/scoreboard`), clubsById());
    const before = new Map((S.board?.matches || []).map(m => [m.id, m.final]));
    // A summary that fails leaves that match in points only; the scores still show.
    for (const m of board.matches) await once('summary:' + m.id, () => readScoring(m));
    const now = Date.now();
    // A match that has just ended moves the ladder: read it a few minutes later.
    if (board.matches.some(m => m.final && before.get(m.id) === false)) {
      S.ladderDue = now + LADDER_AFTER;
      setTimeout(() => loadLadder(), LADDER_AFTER + 1000);
    }
    board.at = now;
    S.board = board;
    S.fails = 0;
    S.error = '';
    forget(now);
    save('board', board);
    save('scoring', S.scoring);
    publish();
    loadLadder(now);
    loadPremiers(board, now);
    schedule(jitter(interval(board, now)));
  } catch (error) {
    const n = S.fails = S.fails + 1;
    let wait = BACKOFF[Math.min(n, BACKOFF.length) - 1];
    if (error.status === 429 || error.status === 503) wait = retryAfter(error.retry) ?? 15 * MIN;
    S.error = error.status ? `The scores service answered ${error.status}` : 'The scores service didn’t answer';
    console.warn(`scoreboard: ${error.message}; next try in ${Math.round(wait / 1000)} s`);
    publish();
    schedule(wait);
  }
}

// Scoring for matches no longer on the board or the premiers' card, after two weeks.
function forget(now = Date.now()) {
  const keep = new Set([...(S.board?.matches || []).map(m => m.id), S.premiers?.id]);
  for (const [matchId, s] of Object.entries(S.scoring)) if (!keep.has(matchId) && now - s.at > SCORING_KEEP) delete S.scoring[matchId];
}

// Start polling when a view is watching and nothing is scheduled: right away when the last
// scores are due, otherwise when they would have been.
function start() {
  if (S.timer) return;
  const now = Date.now();
  const due = S.board ? S.board.at + interval(S.board, S.board.at) - now : 0;
  schedule(Math.max(due, 0));
}

// A match with its goals and behinds, when the summary agrees with the scoreboard's points.
// While a live summary lags a score, the points still show and the goals wait.
function withScoring(match) {
  const s = S.scoring[match.id];
  if (!s || match.state === 'pre') return match;
  const side = (team, x) => (x.g * 6 + x.b === team.pts ? {...team, g: x.g, b: x.b, q: x.q} : team);
  return {...match, home: side(match.home, s.home), away: side(match.away, s.away), worm: s.worm};
}

function publish() {
  const board = S.board, now = Date.now();
  const off = offSeason(board, now);
  dashledge.emit({
    round: board?.round || null,
    offSeason: off,
    seasonStart: board?.seasonStart || null,
    matches: (board?.matches || []).map(withScoring),
    premiers: off && S.premiers ? withScoring(S.premiers) : null,
    ladder: watched(now).ladder && S.ladder ? S.ladder : null,
    clubs: S.clubs?.list || [],
    error: S.error,
    updated: board?.at || 0,
  });
}

function save(key, value) {
  try { dashledge.storage.set(key, value); } catch (error) { console.warn(`storage: ${error.message}`); }
}
function restore() {
  const now = Date.now();
  const board = dashledge.storage.get('board'), scoring = dashledge.storage.get('scoring');
  const ladder = dashledge.storage.get('ladder'), clubs = dashledge.storage.get('clubs'), premiers = dashledge.storage.get('premiers');
  // A board from the last 12 hours shows at once; an older one would mislead.
  if (board && Array.isArray(board.matches) && now - board.at < 12 * HOUR) S.board = {finalsWeeks: [], ...board};
  if (scoring && typeof scoring === 'object') S.scoring = scoring;
  if (ladder && Array.isArray(ladder.rows)) S.ladder = ladder;
  if (clubs && Array.isArray(clubs.list)) S.clubs = clubs;
  if (premiers && premiers.home && premiers.away) S.premiers = premiers;
}

// ── Commands ────────────────────────────────────────────────────────────────────────
// watch: a view is on screen, and whether it shows the ladder; renewed every two minutes.
// The connector serves every placement, and settings reach only views, so this is how it
// learns what to fetch.
dashledge.onCommand('watch', (args = {}) => {
  const lease = text(String(args.id ?? ''), 40);
  if (!lease) throw new Error('watch needs an id');
  const wanted = watched().ladder;
  S.leases.set(lease, {ladder: args.ladder !== false, until: Date.now() + LEASE});
  start();
  if (!wanted && watched().ladder) { loadLadder(); publish(); }
  return {ok: true};
});

// refresh: the Retry button. Resets the backoff once; at most every 30 seconds.
dashledge.onCommand('refresh', () => {
  const now = Date.now();
  if (now - S.refreshedAt < 30_000) return {ok: false};
  S.refreshedAt = now;
  S.fails = 0;
  schedule(0);
  return {ok: true};
});

// detail: one match's summary when it's tapped, cached while it's open.
dashledge.onCommand('detail', async (args = {}) => {
  const event = typeof args.id === 'string' || typeof args.id === 'number' ? id(args.id) : '';
  if (!event) throw new Error('Not a match');
  const cached = S.details.get(event);
  const isLive = S.board?.matches.find(m => m.id === event)?.state === 'in';
  if (cached && Date.now() - cached.at < (isLive ? 25_000 : 10 * MIN)) return cached.data;
  const data = normalizeSummary(await getJson(`${SITE}/summary?event=${event}`));
  S.details.delete(event);
  S.details.set(event, {at: Date.now(), data});
  while (S.details.size > 12) S.details.delete(S.details.keys().next().value);
  return data;
});

restore();
publish();
