// Rugby connector, union and league. Everything that knows ESPN's reply shape lives in the
// adapter below; the view only ever sees Gainline's own match shape.

// ── ESPN adapter ────────────────────────────────────────────────────────────────────
// `fav` names the placement setting that lists a competition's teams to follow. Nations
// share one list, filled from both international championships.
const COMPETITIONS = {
  'six-nations': {path: 'rugby/180659', code: 'union', label: 'Six Nations', short: '6N', fav: 'favNations'},
  'rugby-championship': {path: 'rugby/244293', code: 'union', label: 'Rugby Championship', short: 'TRC', fav: 'favNations'},
  'world-cup': {path: 'rugby/164205', code: 'union', label: 'Rugby World Cup', short: 'RWC'},
  tests: {path: 'rugby/289234', code: 'union', label: 'Test matches', short: 'TEST'},
  premiership: {path: 'rugby/267979', code: 'union', label: 'Premiership', short: 'PREM', fav: 'favPrem'},
  urc: {path: 'rugby/270557', code: 'union', label: 'URC', short: 'URC', fav: 'favUrc'},
  'top-14': {path: 'rugby/270559', code: 'union', label: 'Top 14', short: 'T14', fav: 'favTop14'},
  'super-rugby': {path: 'rugby/242041', code: 'union', label: 'Super Rugby Pacific', short: 'SRP', fav: 'favSuper'},
  'champions-cup': {path: 'rugby/271937', code: 'union', label: 'Champions Cup', short: 'ECC'},
  'challenge-cup': {path: 'rugby/272073', code: 'union', label: 'Challenge Cup', short: 'EPCC'},
  nrl: {path: 'rugby-league/3', code: 'league', label: 'NRL', short: 'NRL', fav: 'favNrl'},
};
// A yellow card is ten minutes in the sin-bin in both codes.
const SIN_BIN = 10;

const text = (value, max = 80) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const num = value => (value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value));
const color = value => (/^[0-9a-f]{6}$/i.test(value || '') ? '#' + value.toLowerCase() : '');
const crest = value => (typeof value === 'string' && /^https:\/\/a\.espncdn\.com\/i\/teamlogos\/rugby\/teams\/500\/\d+\.png$/.test(value) ? value : '');
const id = value => (/^\d{1,12}$/.test(String(value ?? '')) ? String(value) : '');
// "63'" → 63, "40'+3'" → 43. Null when there's no minute to read.
function minuteOf(value) {
  const m = /^(\d{1,3})'?(?:\s*\+\s*(\d{1,2}))?/.exec(text(value, 12));
  return m ? Number(m[1]) + Number(m[2] || 0) : null;
}

// ESPN names a match's state; Gainline keeps the few the view treats differently.
// `off`: postponed, cancelled, abandoned or suspended — not played, never "final".
function phaseOf(type = {}) {
  const name = text(type.name, 40);
  if (/POSTPONED|CANCELED|CANCELLED|ABANDONED|SUSPENDED|FORFEIT|DELAYED/.test(name)) return 'off';
  if (/HALFTIME|HALF_TIME/.test(name)) return 'half';
  if (/EXTRA_TIME|OVERTIME|GOLDEN/.test(name) && type.state === 'in') return 'extra';
  if (type.state === 'in') return 'live';
  if (type.state === 'post') return type.completed === true ? 'final' : 'off';
  return 'pre';
}

// ESPN's scoring and discipline events, by their words. Substitutions stay out.
function momentKind(type) {
  const t = text(type?.text, 40).toLowerCase();
  if (t === 'penalty try') return 'pentry';
  if (t === 'try') return 'try';
  if (t === 'conversion') return 'con';
  if (t === 'penalty goal' || t === 'penalty') return 'pen';
  if (t === 'drop goal' || t === 'field goal') return 'drop';
  if (t === 'yellow card') return 'yellow';
  if (t === 'red card') return 'red';
  return '';
}

function team(c) {
  const t = c?.team || {};
  return {
    id: id(t.id),
    abbr: text(t.abbreviation, 6),
    name: text(t.displayName, 60),
    short: text(t.shortDisplayName || t.displayName, 30),
    color: color(t.color),
    logo: crest(t.logo),
    score: num(c?.score),
    winner: c?.winner === true,
    // ESPN's newest result last: "LWWWW" ends with the latest win. "T" is a draw.
    form: /^[WLDT]{1,6}$/.test(c?.form || '') ? c.form.replace(/T/g, 'D') : '',
  };
}

// The match's events from the scoreboard's `details`, in minute order, enough for the field,
// the tallies and the sin-bin without a summary request.
function moments(details, home, away) {
  const out = [];
  for (const d of Array.isArray(details) ? details : []) {
    const side = d?.team?.id === home.id ? 'home' : d?.team?.id === away.id ? 'away' : '';
    const kind = momentKind(d?.type);
    if (!side || !kind) continue;
    const who = d.athletesInvolved?.[0] || {};
    out.push({kind, side, minute: minuteOf(d.clock?.displayValue), player: text(who.shortName || who.displayName, 40)});
  }
  return out.sort((a, b) => (a.minute ?? 0) - (b.minute ?? 0)).slice(0, 80);
}

// Tries, conversions, penalties and drop (field) goals per side. A penalty try counts as a
// try. ESPN's score stays the score: details sometimes miss an event.
function tally(list, side) {
  const n = kind => list.filter(x => x.side === side && x.kind === kind).length;
  return {T: n('try') + n('pentry'), C: n('con'), P: n('pen'), D: n('drop')};
}

// Players in the sin-bin: a yellow card while its ten minutes run. A later red for the same
// player (a second yellow) sends him off instead.
function sinBins(list, minute) {
  if (minute == null) return [];
  return list.filter(x => x.kind === 'yellow' && x.minute != null && x.minute <= minute && x.minute + SIN_BIN > minute
    && !list.some(r => r.kind === 'red' && r.player === x.player && r.side === x.side && (r.minute ?? 0) >= x.minute))
    .map(x => ({side: x.side, player: x.player, from: x.minute, back: x.minute + SIN_BIN}));
}

// One competition's scoreboard reply → {comp, matches[], days[]}. Never throws on a strange
// event; that event is skipped and the rest kept.
function normalizeScoreboard(json, key) {
  const meta = COMPETITIONS[key];
  const matches = [];
  for (const event of Array.isArray(json?.events) ? json.events : []) {
    try {
      const comp = event.competitions?.[0];
      const sides = Array.isArray(comp?.competitors) ? comp.competitors : [];
      const homeRaw = sides.find(c => c.homeAway === 'home'), awayRaw = sides.find(c => c.homeAway === 'away');
      const eventId = id(event.id);
      if (!homeRaw || !awayRaw || !eventId) continue;
      const home = team(homeRaw), away = team(awayRaw);
      const status = event.status || comp.status || {};
      const type = status.type || {};
      const phase = phaseOf(type);
      const state = ['pre', 'in', 'post'].includes(type.state) ? type.state : 'pre';
      const list = state === 'pre' ? [] : moments(comp.details, home, away);
      // ESPN's clock is only meaningful in play; a finished match reads "1'".
      const minute = state === 'in' ? (phase === 'half' ? 40 : minuteOf(status.displayClock)) : null;
      home.tally = tally(list, 'home');
      away.tally = tally(list, 'away');
      if (state === 'pre') home.score = away.score = null;
      matches.push({
        id: `${key}:${eventId}`,
        comp: key,
        code: meta.code,
        label: meta.label,
        start: Date.parse(event.date) || null,
        state, phase,
        final: phase === 'final',
        // ESPN's own short status: "FT", "HT", "Postponed"…
        detail: text(type.shortDetail || type.detail, 24),
        minute,
        period: num(status.period),
        round: num(event.week?.number) ?? null,
        note: text(comp.notes?.[0]?.headline, 60),
        venue: text(comp.venue?.fullName, 60),
        city: text(comp.venue?.address?.city, 40),
        neutral: comp.neutralSite === true,
        home, away,
        moments: list,
        sinbins: state === 'in' ? sinBins(list, minute) : [],
      });
    } catch {
      // Skip this event only.
    }
  }
  return {comp: key, matches, days: matchDays(json)};
}

// The competition's match days as YYYYMMDD, from a day-type calendar.
function matchDays(json) {
  const league = json?.leagues?.[0];
  if (league?.calendarType !== 'day' || !Array.isArray(league.calendar)) return [];
  return league.calendar.map(d => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(d) ? d.slice(0, 10).replace(/-/g, '') : ''))
    .filter(Boolean).slice(0, 400);
}

// A competition's standings → {groups: [{name, rows}]}. Pool competitions (the Champions
// Cup, the World Cup) have one group per pool.
function normalizeStandings(json) {
  const groups = [];
  const children = Array.isArray(json?.children) && json.children.length ? json.children : [json];
  for (const child of children.slice(0, 8)) {
    const rows = [];
    for (const entry of child?.standings?.entries || []) {
      try {
        const stat = Object.fromEntries((entry.stats || []).map(s => [s.name, s.name === 'overall' ? s.displayValue : num(s.value)]));
        const t = entry.team || {};
        if (!id(t.id)) continue;
        rows.push({
          rank: stat.rank, id: id(t.id), abbr: text(t.abbreviation, 6), name: text(t.displayName || t.name, 60), short: text(t.shortDisplayName || t.displayName, 30),
          logo: crest(t.logos?.[0]?.href),
          played: stat.gamesPlayed, won: stat.gamesWon, drawn: stat.gamesDrawn, lost: stat.gamesLost, byes: stat.gamesBye,
          pf: stat.pointsFor, pa: stat.pointsAgainst, pd: stat.pointsDifference, tf: stat.triesFor, bp: stat.bonusPoints, points: stat.points,
          form: /^[WLDT]{1,6}$/.test(stat.overall || '') ? stat.overall.replace(/T/g, 'D') : '',
        });
      } catch {
        // Skip this row only.
      }
    }
    rows.sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
    if (rows.length) groups.push({name: children.length > 1 ? text(child.name, 40) : '', rows: rows.slice(0, 40)});
  }
  return {groups};
}

// A competition's team list → [{id, abbr, name}] by name, for Teams to follow.
function teamList(json) {
  const list = [];
  for (const entry of json?.sports?.[0]?.leagues?.[0]?.teams || []) {
    const t = entry?.team || {};
    const teamId = id(t.id), name = text(t.displayName, 60);
    if (teamId && name) list.push({id: teamId, abbr: text(t.abbreviation, 6), name});
  }
  return list.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 60);
}

// One match's summary → the line-ups a tapped match shows: starters by jersey, then the bench.
// ESPN's `starter` flag is false for everyone, so the jersey decides: 1–15 start in union,
// 1–13 in league.
function normalizeSummary(json, key) {
  const lineups = {};
  const starters = COMPETITIONS[key]?.code === 'league' ? 13 : 15;
  for (const r of Array.isArray(json?.rosters) ? json.rosters : []) {
    if (!['home', 'away'].includes(r?.homeAway)) continue;
    const players = (Array.isArray(r.roster) ? r.roster : []).map(p => ({
      name: text(p.athlete?.shortName || p.athlete?.displayName, 32),
      jersey: num(p.jersey),
      position: text(p.position?.abbreviation, 6),
      starter: p.starter === true || (num(p.jersey) != null && num(p.jersey) <= starters),
    })).filter(p => p.name).sort((a, b) => (a.jersey ?? 99) - (b.jersey ?? 99));
    lineups[r.homeAway] = {starting: players.filter(p => p.starter).slice(0, 15), bench: players.filter(p => !p.starter).slice(0, 12)};
  }
  const info = json?.gameInfo || {};
  return {
    comp: key,
    lineups,
    venue: info.venue ? {name: text(info.venue.fullName, 60), city: text(info.venue.address?.city, 40)} : null,
    attendance: num(info.attendance) || null,
  };
}


// ── Polling ─────────────────────────────────────────────────────────────────────────
// ESPN is free and unauthenticated, so this is a polite guest: only competitions a view on
// screen asks for, each at most once per interval however many placements show it, with
// jitter, a backoff ladder and Retry-After.
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const LEASE = 5 * MIN;            // views renew every 2 minutes
const BACKOFF = [1, 2, 5, 10, 15].map(m => m * MIN);
const BREAK = 8 * DAY;            // the next match day further off than this: a break or the off-season
const NEXT_TTL = 6 * HOUR;        // the next match day's fixtures: kick-off times rarely move
const TABLE_TTL = 6 * HOUR;
const TABLE_AFTER = 5 * MIN;      // a table is read again this long after a match in it ends
const TEAMS_TTL = 7 * DAY;
const STAGGER = 2000;
const SITE = 'https://site.api.espn.com/apis/site/v2/sports';
const TABLES = 'https://site.api.espn.com/apis/v2/sports';

const S = {leases: new Map(), boards: {}, next: {}, tables: {}, teams: {}, timers: {}, fails: {}, errors: {}, tableDue: {},
  loading: new Set(), details: new Map(), refreshedAt: 0};

function watched(now = Date.now(), field = 'competitions') {
  const out = new Set();
  for (const [lease, value] of S.leases) {
    if (value.until <= now) S.leases.delete(lease);
    else value[field].forEach(key => out.add(key));
  }
  return out;
}

async function getJson(url) {
  const r = await fetch(url, {headers: {Accept: 'application/json'}});
  if (!r.ok) throw Object.assign(new Error(`The scores service answered ${r.status}`), {status: r.status, retry: r.headers.get('retry-after')});
  return r.json();
}

// A match day as ESPN's calendar writes it: the US day, so 07:00 UTC starts it.
const dayOf = ms => new Date(ms - 7 * HOUR).toISOString().slice(0, 10).replace(/-/g, '');
const dayStart = day => Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8), 7);
const upcoming = board => board.matches.some(m => (m.state === 'pre' && m.phase !== 'off') || m.state === 'in');

// How long until this competition's next poll, before jitter.
function interval(board, now = Date.now()) {
  const matches = board.matches;
  if (matches.some(m => m.state === 'in')) return 30_000;
  const soonest = Math.min(...matches.filter(m => m.state === 'pre' && m.phase !== 'off' && m.start).map(m => m.start));
  const nextDay = S.next[board.comp]?.day;
  const away = Number.isFinite(soonest) ? soonest - now : nextDay ? dayStart(nextDay) - now : Infinity;
  if (away > BREAK) return 12 * HOUR; // between seasons or in a break
  if (Number.isFinite(soonest)) {
    const until = soonest - now - 15 * MIN;
    if (until <= 0) return 2 * MIN;
    return Math.max(2 * MIN, Math.min(until, soonest - now <= 12 * HOUR ? 15 * MIN : HOUR));
  }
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

// Each extra read runs once at a time per kind and competition.
async function once(name, fn) {
  if (S.loading.has(name)) return;
  S.loading.add(name);
  try { await fn(); } catch (error) { console.warn(`${name}: ${error.message}`); } finally { S.loading.delete(name); }
}

// On a day with nothing left to play, the round shows the competition's next match day.
function loadNext(key, board, now = Date.now()) {
  const today = dayOf(now);
  const day = board.days.find(d => d > today);
  if (!day) { delete S.next[key]; return; }
  const known = S.next[key];
  if (known?.day === day && now - known.at < NEXT_TTL) return;
  return once('next:' + key, async () => {
    const next = normalizeScoreboard(await getJson(`${SITE}/${COMPETITIONS[key].path}/scoreboard?dates=${day}`), key);
    S.next[key] = {day, at: Date.now(), matches: next.matches.filter(m => m.state === 'pre')};
    save('next:' + key, S.next[key]);
    publish();
  });
}

// The teams a placement can follow, once a week.
function loadTeams(key) {
  if (!COMPETITIONS[key].fav) return;
  const known = S.teams[key];
  if (known && Date.now() - known.at < TEAMS_TTL) return;
  return once('teams:' + key, async () => {
    const list = teamList(await getJson(`${SITE}/${COMPETITIONS[key].path}/teams`));
    if (!list.length) throw new Error('no teams in the reply');
    S.teams[key] = {at: Date.now(), list};
    save('teams:' + key, S.teams[key]);
    publish();
  });
}

// A table only while one is on screen: at most every six hours, and once more a few
// minutes after a match in its competition ends.
function loadTable(key, now = Date.now()) {
  if (!watched(now, 'tables').has(key)) return;
  const known = S.tables[key];
  const due = S.tableDue[key] && S.tableDue[key] <= now && (!known || known.at < S.tableDue[key]);
  if (known && now - known.at < TABLE_TTL && !due) return;
  return once('table:' + key, async () => {
    const table = normalizeStandings(await getJson(`${TABLES}/${COMPETITIONS[key].path}/standings`));
    if (!table.groups.length) throw new Error('no table in the reply');
    S.tables[key] = {at: Date.now(), ...table};
    delete S.tableDue[key];
    save('table:' + key, S.tables[key]);
    publish();
  });
}

async function poll(key) {
  S.timers[key] = 0;
  if (!watched().has(key)) { publish(); return; } // nobody is looking: stop until a view asks again
  try {
    const board = normalizeScoreboard(await getJson(`${SITE}/${COMPETITIONS[key].path}/scoreboard`), key);
    const now = Date.now();
    // A match that has just ended moves the table: read it a few minutes later.
    const before = new Map((S.boards[key]?.matches || []).map(m => [m.id, m.final]));
    if (board.matches.some(m => m.final && before.get(m.id) === false)) {
      S.tableDue[key] = now + TABLE_AFTER;
      setTimeout(() => loadTable(key), TABLE_AFTER + 1000);
    }
    board.at = now;
    S.boards[key] = board;
    S.fails[key] = 0;
    delete S.errors[key];
    save('board:' + key, board);
    if (upcoming(board)) delete S.next[key];
    else await loadNext(key, board, now);
    publish();
    loadTeams(key);
    loadTable(key, now);
    schedule(key, jitter(interval(board, now)));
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

// Start any watched competition that isn't polling: right away when its last scores are
// due, otherwise when they would have been. New competitions are staggered.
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

function publish() {
  const now = Date.now();
  const competitions = [...watched(now)];
  const shown = watched(now, 'tables');
  const matches = [], breaks = {}, errors = {}, teams = {}, tables = {};
  let updated = 0;
  for (const key of competitions) {
    const board = S.boards[key], next = S.next[key], fav = COMPETITIONS[key].fav;
    if (S.errors[key]) errors[key] = S.errors[key];
    // Nations come from both championships: one list, each team once.
    if (fav && S.teams[key]?.list?.length) {
      const byId = new Map((teams[fav] || []).map(t => [t.id, t]));
      for (const t of S.teams[key].list) byId.set(t.id, t);
      teams[fav] = [...byId.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 64);
    }
    if (shown.has(key) && S.tables[key]) tables[key] = S.tables[key];
    if (!board) continue;
    updated = Math.max(updated, board.at || 0);
    matches.push(...board.matches);
    if (!upcoming(board) && next?.day) {
      // A break or the off-season: say when the competition is back instead.
      const starts = next.matches.map(m => m.start).filter(Boolean);
      if (dayStart(next.day) - now > BREAK) breaks[key] = {back: starts.length ? Math.min(...starts) : dayStart(next.day)};
      else matches.push(...next.matches);
    }
  }
  dashledge.emit({competitions, matches, breaks, errors, updated, teams, tables});
}

function save(key, value) {
  try { dashledge.storage.set(key, value); } catch (error) { console.warn(`storage: ${error.message}`); }
}
function restore() {
  const now = Date.now();
  for (const key of Object.keys(COMPETITIONS)) {
    const board = dashledge.storage.get('board:' + key), next = dashledge.storage.get('next:' + key);
    const teams = dashledge.storage.get('teams:' + key), table = dashledge.storage.get('table:' + key);
    // Scores from earlier today show at once; older ones would mislead.
    if (board && Array.isArray(board.matches) && now - board.at < 12 * HOUR) S.boards[key] = {days: [], ...board};
    if (next && Array.isArray(next.matches) && /^\d{8}$/.test(next.day || '')) S.next[key] = next;
    if (teams && Array.isArray(teams.list)) S.teams[key] = teams;
    if (table && Array.isArray(table.groups)) S.tables[key] = table;
  }
}

// ── Commands ────────────────────────────────────────────────────────────────────────
// watch: a view's competitions and the tables it shows, renewed every two minutes. The
// connector serves every placement, and settings reach only views, so this is how it
// learns what to fetch.
const signature = () => [...watched()].sort().join() + '|' + [...watched(Date.now(), 'tables')].sort().join();
dashledge.onCommand('watch', (args = {}) => {
  const lease = text(String(args.id ?? ''), 40);
  if (!lease) throw new Error('watch needs an id');
  const competitions = (Array.isArray(args.competitions) ? args.competitions : []).filter(key => Object.hasOwn(COMPETITIONS, key));
  const tables = (Array.isArray(args.tables) ? args.tables : []).filter(key => competitions.includes(key));
  const before = signature();
  if (competitions.length) S.leases.set(lease, {competitions, tables, until: Date.now() + LEASE});
  else S.leases.delete(lease);
  start();
  for (const key of tables) if (S.boards[key]) loadTable(key);
  if (signature() !== before) publish();
  return {competitions: [...watched()]};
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

// detail: one match's line-ups when it's tapped, cached while it's open.
dashledge.onCommand('detail', async (args = {}) => {
  const [key, event] = String(args.id ?? '').split(':');
  if (!Object.hasOwn(COMPETITIONS, key) || !/^\d{1,12}$/.test(event || '')) throw new Error('Not a match');
  const matchId = `${key}:${event}`;
  const cached = S.details.get(matchId);
  const live = S.boards[key]?.matches.find(m => m.id === matchId)?.state === 'in';
  if (cached && Date.now() - cached.at < (live ? 25_000 : 10 * MIN)) return cached.data;
  const data = normalizeSummary(await getJson(`${SITE}/${COMPETITIONS[key].path}/summary?event=${event}`), key);
  S.details.delete(matchId);
  S.details.set(matchId, {at: Date.now(), data});
  while (S.details.size > 12) S.details.delete(S.details.keys().next().value);
  return data;
});

restore();
publish();
