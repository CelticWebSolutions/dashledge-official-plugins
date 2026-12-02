// Cricket connector. Everything that knows ESPN's reply shape lives in the adapter below;
// the view only ever sees Pavilion's own match shape.

// ── ESPN adapter ────────────────────────────────────────────────────────────────────
// The setting's competitions. Internationals are found by ESPN's class of match, so each new
// tour is picked up as it starts; leagues keep one ESPN ID from season to season.
const COMPETITIONS = ['tests', 'odis', 't20is', 'women', 'ipl', 'bbl', 'hundred', 'county', 'franchise'];
const LEAGUE_IDS = {
  8048: 'ipl', 8044: 'bbl', 19601: 'hundred', 21376: 'hundred',
  8052: 'county', 8204: 'county', 8053: 'county', 8335: 'county', 23079: 'county',
  21275: 'franchise', 8623: 'franchise', 21266: 'franchise', 20921: 'franchise', 21282: 'franchise',
};
const LEAGUE_NAMES = [
  [/indian premier league/i, 'ipl'], [/big bash/i, 'bbl'], [/\bthe hundred\b/i, 'hundred'],
  [/county championship|vitality blast|t20 blast|twenty20 cup \(england\)|one-day cup/i, 'county'],
  [/\bsa20\b|pakistan super league|caribbean premier league|major league cricket|international league t20|women's premier league/i, 'franchise'],
];
// The twelve Test nations, always offered in Teams to follow. ESPN gives each one ID in every series.
const TEST_NATIONS = [
  ['1', 'England'], ['2', 'Australia'], ['3', 'South Africa'], ['4', 'West Indies'], ['5', 'New Zealand'], ['6', 'India'],
  ['7', 'Pakistan'], ['8', 'Sri Lanka'], ['9', 'Zimbabwe'], ['25', 'Bangladesh'], ['29', 'Ireland'], ['40', 'Afghanistan'],
];

const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", nbsp: ' '};
// ESPN's text arrives with entities (`inns &amp; 68 runs`) and, in commentary, markup. Both
// become plain text here, so the view only ever sets textContent.
const text = (value, max = 80) => (typeof value === 'string' || typeof value === 'number'
  ? String(value).replace(/<[^>]*>/g, '').replace(/&(#?\w+);/g, (m, e) => ENTITIES[e] ?? (/^#\d+$/.test(e) ? String.fromCharCode(+e.slice(1)) : m))
    .replace(/\s+/g, ' ').trim().slice(0, max)
  : '');
const num = value => (value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value));
const id = value => (/^\d{1,12}$/.test(String(value ?? '')) ? String(value) : '');
const color = value => (/^#?[0-9a-f]{6}$/i.test(value || '') ? '#' + value.replace('#', '').toLowerCase() : '');
const badge = value => (typeof value === 'string' && /^https:\/\/a\.espncdn\.com\/i\/teamlogos\/cricket\/500\/\d+\.png$/.test(value) ? value : '');
function safe(fn, fallback) { try { return fn() ?? fallback; } catch { return fallback; } }
// ESPN's grouped stats → {name: displayValue}.
const statsOf = obj => Object.fromEntries((obj?.categories || []).flatMap(c => (Array.isArray(c?.stats) ? c.stats : []))
  .filter(s => typeof s?.name === 'string').map(s => [s.name, s.displayValue ?? s.value]));
// "49.1" overs at 6 balls an over → 295 balls.
function ballsOf(overs, bpo = 6) {
  const [o, b = '0'] = String(overs ?? '0').split('.');
  return (Number(o) || 0) * bpo + (Number(b) || 0);
}

// The kind of match, from ESPN's class: how the board counts and what it calls it.
function formatOf(cls = {}, leagueName = '') {
  const card = text(cls.generalClassCard, 30), intl = num(cls.internationalClassId) || 0;
  const women = /women/i.test(card) || [8, 9, 10].includes(intl) || /women/i.test(leagueName);
  if (intl === 1 || intl === 8) return {kind: 'test', label: 'Test', women};
  if (intl === 2 || intl === 9) return {kind: 'odi', label: 'ODI', women};
  if (intl === 3 || intl === 10) return {kind: 't20', label: 'T20I', women};
  if (/hundred/i.test(leagueName)) return {kind: 'hundred', label: 'The Hundred', women};
  if (/first-class/i.test(card) || /youth test/i.test(card)) return {kind: 'test', label: 'First-class', women};
  if (/list a|\bod\b|one-day/i.test(card)) return {kind: 'odi', label: 'One-day', women};
  if (/t20|twenty20/i.test(card)) return {kind: 't20', label: 'T20', women};
  return {kind: 'other', label: card || 'Match', women};
}

// Which of the setting's competitions a match belongs to, or '' for what Pavilion leaves out
// (youth, A-team, street and minor domestic cricket).
function competitionOf(leagueId, leagueName, cls = {}) {
  const intl = num(cls.internationalClassId) || 0;
  if (intl === 1) return 'tests';
  if (intl === 2) return 'odis';
  if (intl === 3) return 't20is';
  if ([8, 9, 10].includes(intl)) return 'women';
  if (LEAGUE_IDS[leagueId]) return LEAGUE_IDS[leagueId];
  if (/under-19|u19|\bstreet\b|\bA tour\b/i.test(leagueName)) return '';
  return LEAGUE_NAMES.find(([re]) => re.test(leagueName))?.[1] || '';
}

// "93/3 (8.5/16 ov, target 93)" → {score: '93/3', overs: '8.5', limit: 16, target: 93}
function scoreParts(score) {
  const s = text(score, 60);
  const m = /^(.*?)\s*\((.*)\)\s*$/.exec(s);
  const main = (m ? m[1] : s).trim(), inner = m ? m[2] : '';
  const ov = /([\d.]+)(?:\/(\d+))?\s*ov/.exec(inner);
  return {score: main, overs: ov ? ov[1] : '', limit: ov?.[2] ? +ov[2] : null, target: num(/target (\d+)/.exec(inner)?.[1])};
}

function side(c) {
  const t = c?.team || {};
  const parts = scoreParts(c?.score);
  return {
    id: id(t.id), name: text(t.displayName || t.name, 60), short: text(t.shortDisplayName || t.abbreviation, 30), abbr: text(t.abbreviation, 8),
    logo: badge(t.logo || t.logos?.[0]?.href), color: color(t.color),
    winner: c?.winner === true || c?.winner === 'true',
    score: parts.score, overs: parts.overs, limit: parts.limit, target: parts.target,
    batting: (c?.linescores || []).some(l => l?.isBatting && Number(l?.isCurrent) === 1),
  };
}

// One match as the score panel lists it: enough for the ledger, the ticker and the board's
// headline, with no summary request.
function panelMatch(event, league) {
  const comp = event?.competitions?.[0] || {};
  const leagueId = id(league?.id), leagueName = text(league?.name, 80);
  const eventId = id(event?.id);
  const sides = Array.isArray(comp.competitors) ? comp.competitors : [];
  if (!eventId || !leagueId || sides.length !== 2) return null;
  const competition = competitionOf(+leagueId, leagueName, comp.class);
  const format = formatOf(comp.class, leagueName);
  const status = event.status || comp.status || {};
  const state = ['pre', 'in', 'post'].includes(status.type?.state) ? status.type.state : 'pre';
  const teams = sides.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map(side);
  const match = {
    id: `${leagueId}:${eventId}`, series: {id: leagueId, name: leagueName.replace(/\s+20\d\d(\/\d\d)?$/, ''), short: text(league?.abbreviation, 40)},
    competition, format, title: text(comp.description, 40), descr: text(event.description, 120),
    venue: text(comp.venue?.fullName, 60), start: Date.parse(event.date) || null, end: Date.parse(event.endDate) || null,
    state, status: text(status.summary, 100), teams,
  };
  match.chase = chaseOf(match);
  return match;
}

// A limited-overs chase from the batting side's line: target, runs and balls to go, the rate.
// ESPN doesn't send the required rate; DLS revises the target and the limit, which the line carries.
function chaseOf(m) {
  if (m.state !== 'in' || m.format.kind === 'test') return null;
  const bat = m.teams.find(t => t.batting);
  if (!bat?.target || !bat.limit) return null;
  const bpo = m.format.kind === 'hundred' ? 5 : 6;
  const runs = num(/^(\d+)/.exec(bat.score)?.[1]) ?? 0;
  const need = Math.max(0, bat.target - runs), balls = Math.max(0, bat.limit * bpo - ballsOf(bat.overs, bpo));
  return {target: bat.target, runs: need, balls, bpo, rrr: balls ? Math.round(need / balls * bpo * 100) / 100 : null};
}

// The score panel → [{series, matches}], only what belongs to one of the competitions.
function normalizePanel(json) {
  const out = [];
  for (const group of Array.isArray(json?.scores) ? json.scores : []) {
    const league = group?.leagues?.[0];
    for (const event of Array.isArray(group?.events) ? group.events : []) {
      const m = safe(() => panelMatch(event, league), null);
      if (m && m.competition) out.push(m);
    }
  }
  return out.slice(0, 120);
}

// ── The board's match, from its summary ─────────────────────────────────────────────
function inningsOf(l) {
  const st = statsOf(l?.statistics);
  const bpo = num(st.bpo) || 6;
  const fow = (Array.isArray(l?.fow) ? l.fow : []).map(f => ({n: num(f.wicketNumber), at: num(f.runs), over: text(f.wicketOver, 6),
    name: text(f.athlete?.displayName, 40), made: num(f.runsScored), faced: num(f.ballsFaced)}));
  const pship = (Array.isArray(l?.partnerships) ? l.partnerships : []).at(-1);
  return {
    n: num(l?.period) || 0, runs: num(l?.runs) ?? 0, wkts: num(l?.wickets) ?? 0, overs: text(l?.overs, 6) || '0',
    balls: num(st.balls) ?? ballsOf(l?.overs, bpo), bpo, ballLimit: num(st.ballLimit) || 0, overLimit: num(st.overLimit) || 0,
    target: num(l?.target) || num(st.target) || 0, rr: num(st.runRate),
    declared: /\d+d\b/.test(l?.score || ''), allOut: num(l?.wickets) === 10, followOn: Number(l?.followOn) === 1,
    current: Number(l?.isCurrent) === 1,
    perOver: (Array.isArray(l?.statistics?.overs?.[0]) ? l.statistics.overs[0] : []).slice(0, 200)
      .map(o => ({runs: num(o?.runs) ?? 0, w: Array.isArray(o?.wicket) ? Math.min(o.wicket.length, 6) : 0})),
    lastWicket: fow.filter(f => f.name).at(-1) || null,
    pship: pship ? {runs: num(pship.runs) ?? 0, overs: text(pship.overs, 6)} : null,
  };
}

const playerStats = (p, period) => {
  const l = (Array.isArray(p?.linescores) ? p.linescores : []).find(x => x?.period === period);
  return statsOf(l?.linescores?.[0]?.statistics || l?.statistics);
};
const batter = (p, s, striker) => ({name: text(p.athlete?.displayName, 40), short: text(p.athlete?.battingName || p.athlete?.shortName, 30), striker,
  runs: num(s.runs) ?? 0, balls: num(s.ballsFaced) ?? 0, fours: num(s.fours) ?? 0, sixes: num(s.sixes) ?? 0});
const bowler = (p, s) => ({name: text(p.athlete?.displayName, 40), overs: text(s.overs, 6) || '0', maidens: num(s.maidens) ?? 0, runs: num(s.conceded) ?? 0, wkts: num(s.wickets) ?? 0});

// Who is in and who is bowling. ESPN marks them in the rosters while play is on; between
// sessions and at stumps it drops the marks, and the not-out batters of the innings are in.
function crease(json, period, live) {
  const out = {batters: [], bowler: null, lastBowler: null};
  const players = (json?.rosters || []).flatMap(r => (Array.isArray(r?.roster) ? r.roster : []));
  for (const p of players) {
    const role = text(p?.activeName, 20);
    if (role === 'striker' || role === 'non-striker') out.batters.push(batter(p, playerStats(p, period), role === 'striker'));
    else if (role === 'current bowler') out.bowler = bowler(p, playerStats(p, period));
    else if (role === 'previous bowler') out.lastBowler = bowler(p, playerStats(p, period));
  }
  if (!out.batters.length && live) for (const p of players) {
    const s = playerStats(p, period);
    if (s.dismissalCard === 'not out' && String(s.batted) === '1') out.batters.push(batter(p, s, false));
  }
  out.batters = out.batters.sort((a, b) => b.striker - a.striker).slice(0, 2);
  return out;
}

// Days of a multi-day match from the notes: "1,2,3,4 December 2026 (4-day match)" and one
// close-of-play line per day, filled in as each day ends.
function daysOf(json, comp, state, now) {
  const notes = Array.isArray(json?.notes) ? json.notes : [];
  const closes = notes.filter(n => n?.type === 'closeofplay');
  const played = closes.filter(n => / - /.test(n.text || '')).map(n => ({day: num(n.dayNumber), text: text(String(n.text).split(' - ').slice(1).join(' - '), 140)}));
  const days = num(/\((\d+)-day/.exec(notes.find(n => n?.type === 'matchdays')?.text || '')?.[1]) || closes.length || 5;
  // Each day's play starts at the first day's hour; before it, the last day is at stumps.
  const start = Date.parse(comp?.date) || 0;
  const stumps = state === 'in' && played.length > 0 && now < start + played.length * 86_400_000;
  const day = Math.min(days, Math.max(1, played.length + (state === 'in' && !stumps ? 1 : 0)));
  return {day, days, stumps, session: text(comp?.status?.session, 20), closes: played.slice(-5)};
}

function normalizeSummary(json, now = Date.now()) {
  const comp = json?.header?.competitions?.[0];
  if (!comp || !Array.isArray(comp.competitors)) throw new Error('not a match summary');
  const leagueName = text(json.header?.league?.name, 80);
  const format = formatOf(comp.class, leagueName);
  const status = comp.status || {};
  const state = ['pre', 'in', 'post'].includes(status.type?.state) ? status.type.state : 'pre';
  const teams = comp.competitors.slice(0, 2).sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map(c => ({
    ...side(c), id: id(c.id || c.team?.id), winner: c.winner === true || c.winner === 'true',
    innings: (Array.isArray(c.linescores) ? c.linescores : []).filter(l => l?.isBatting && (l.score || num(l.runs) || Number(l.isCurrent) === 1)).map(inningsOf),
  }));
  const all = teams.flatMap((t, i) => t.innings.map(x => ({...x, team: i}))).sort((a, b) => a.n - b.n);
  const current = all.find(x => x.current) || all.at(-1) || null;
  const period = num(status.period) || current?.n || 0;
  const multi = format.kind === 'test' ? daysOf(json, comp, state, now) : null;
  let chase = null;
  if (current && current.target > 0 && format.kind !== 'test' && state === 'in') {
    const limit = current.ballLimit || ballsOf(current.overLimit, current.bpo);
    const runs = Math.max(0, current.target - current.runs), balls = Math.max(0, limit - current.balls);
    chase = {target: current.target, runs, balls, bpo: current.bpo, rrr: balls ? Math.round(runs / balls * current.bpo * 100) / 100 : null};
  }
  const notes = Array.isArray(json.notes) ? json.notes : [];
  const potm = (status.featuredAthletes || []).find(f => f?.name === 'playerOfTheMatch')?.athlete;
  return {
    state, format, status: text(status.summary, 100), session: text(status.session, 20),
    battingTeam: current ? current.team : null, teams, chase, multi,
    ...crease(json, period, state === 'in'),
    toss: text(notes.find(n => n?.type === 'toss')?.text, 100).replace(/ ,/g, ','),
    series: text(notes.find(n => n?.type === 'seriesnote')?.text, 80),
    potm: potm ? text(potm.displayName, 40) : '',
    venue: text(json.gameInfo?.venue?.fullName, 60),
  };
}
