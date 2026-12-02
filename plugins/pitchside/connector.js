// Football connector. Everything that knows ESPN's reply shape lives in the adapter below;
// the view only ever sees Pitchside's own match shape.

// ── ESPN adapter ────────────────────────────────────────────────────────────────────
// `fav` names the placement setting that lists a league's followed clubs.
const LEAGUES = {
  'eng.1': {label: 'Premier League', short: 'EPL', fav: 'favEng'},
  'esp.1': {label: 'LaLiga', short: 'LIGA', fav: 'favEsp'},
  'ger.1': {label: 'Bundesliga', short: 'BUN', fav: 'favGer'},
  'ita.1': {label: 'Serie A', short: 'SA', fav: 'favIta'},
  'fra.1': {label: 'Ligue 1', short: 'L1', fav: 'favFra'},
  'usa.1': {label: 'MLS', short: 'MLS', fav: 'favUsa'},
  'uefa.champions': {label: 'Champions League', short: 'UCL'},
  'uefa.europa': {label: 'Europa League', short: 'UEL'},
};

const text = (value, max = 80) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const num = value => (value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value));
const color = value => (/^[0-9a-f]{6}$/i.test(value || '') ? '#' + value.toLowerCase() : '');
const crest = value => (typeof value === 'string' && /^https:\/\/a\.espncdn\.com\/i\/(team|league)logos\/soccer\/500(-dark)?\/\d+\.png$/.test(value) ? value : '');
const id = value => (/^\d{1,12}$/.test(String(value ?? '')) ? String(value) : '');
function safe(fn, fallback) { try { return fn() ?? fallback; } catch { return fallback; } }

// ESPN names a match's state; Pitchside keeps the few the view treats differently.
// `off`: postponed, cancelled, abandoned or suspended — not played, never "final".
function phaseOf(type = {}) {
  const name = text(type.name, 40);
  if (/POSTPONED|CANCELED|CANCELLED|ABANDONED|SUSPENDED|FORFEIT/.test(name)) return 'off';
  if (/HALFTIME|HALF_TIME/.test(name)) return 'half';
  if (/SHOOTOUT/.test(name)) return 'pens';
  if (/EXTRA_TIME|OVERTIME/.test(name) && type.state === 'in') return 'extra';
  if (type.state === 'in') return 'live';
  if (type.state === 'post') return type.completed === true ? 'final' : 'off';
  return 'pre';
}

function club(c) {
  const t = c?.team || {};
  return {
    id: id(t.id),
    abbr: text(t.abbreviation, 6),
    name: text(t.displayName, 60),
    short: text(t.shortDisplayName, 30),
    color: color(t.color),
    alt: color(t.alternateColor),
    logo: crest(t.logo),
    score: num(c?.score),
    shootout: num(c?.shootoutScore),
    winner: c?.winner === true,
    // ESPN's newest result last: "DLWWW" ends with the latest win.
    form: /^[WDL]{1,6}$/.test(c?.form || '') ? c.form : '',
    record: text(c?.records?.[0]?.summary, 12), // wins-draws-losses
  };
}

// Goals, own goals, penalties and red cards from the scoreboard's `details`: enough for the
// ticker and the spotlight without a summary request. Yellow cards stay out.
function moments(details, home, away) {
  const out = [];
  for (const d of Array.isArray(details) ? details : []) {
    const side = d?.team?.id === home.id ? 'home' : d?.team?.id === away.id ? 'away' : '';
    if (!side || d.shootout === true) continue;
    const kind = d.redCard === true ? 'red' : d.ownGoal === true ? 'own' : d.penaltyKick === true && d.scoringPlay === true ? 'pen'
      : d.scoringPlay === true ? 'goal' : '';
    if (!kind) continue;
    const who = d.athletesInvolved?.[0] || {};
    out.push({kind, side, minute: text(d.clock?.displayValue, 10), player: text(who.shortName || who.displayName, 40)});
  }
  return out.slice(0, 24);
}

// "UEFA Champions League, League Phase" → "League Phase"; a plain league name says nothing.
function roundOf(comp) {
  const note = text(comp?.altGameNote, 80);
  const parts = note.split(', ');
  return parts.length > 1 ? parts.slice(1).join(', ') : '';
}

// One league's scoreboard reply → {league, season, matches[]}. Never throws on a strange
// event; that event is skipped and the rest kept.
function normalizeScoreboard(json, key) {
  const meta = LEAGUES[key];
  const matches = [];
  for (const event of Array.isArray(json?.events) ? json.events : []) {
    try {
      const comp = event.competitions?.[0];
      const sides = Array.isArray(comp?.competitors) ? comp.competitors : [];
      const homeRaw = sides.find(c => c.homeAway === 'home'), awayRaw = sides.find(c => c.homeAway === 'away');
      if (!homeRaw || !awayRaw) continue;
      const home = club(homeRaw), away = club(awayRaw);
      const status = event.status || comp.status || {};
      const type = status.type || {};
      const phase = phaseOf(type);
      const eventId = id(event.id);
      if (!eventId) continue;
      matches.push({
        id: `${key}:${eventId}`,
        league: key,
        label: meta.label,
        start: Date.parse(event.date) || null,
        state: ['pre', 'in', 'post'].includes(type.state) ? type.state : 'pre',
        phase,
        final: phase === 'final',
        // ESPN's own short status: "63'", "HT", "FT", "AET", "FT-Pens", "Postponed"…
        detail: text(type.shortDetail || type.detail, 24),
        clock: text(status.displayClock, 10),
        round: roundOf(comp),
        note: text(comp.notes?.[0]?.headline, 60),
        venue: text(event.venue?.displayName || comp.venue?.fullName, 60),
        broadcast: text(comp.broadcast || comp.broadcasts?.[0]?.names?.[0], 20),
        home, away,
        moments: moments(comp.details, home, away),
      });
    } catch {
      // Skip this event only.
    }
  }
  return {league: key, season: num(json?.season?.year ?? json?.leagues?.[0]?.season?.year), matches, days: matchDays(json)};
}

// The league's match days as YYYYMMDD, from a day-type calendar. Cup competitions list
// phases instead; their default scoreboard already shows the current round.
function matchDays(json) {
  const league = json?.leagues?.[0];
  if (league?.calendarType !== 'day' || !Array.isArray(league.calendar)) return [];
  return league.calendar.map(d => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(d) ? d.slice(0, 10).replace(/-/g, '') : ''))
    .filter(Boolean).slice(0, 400);
}

// One match's summary → the detail a tapped match shows. Every section is optional: a
// missing or strange part leaves that section empty, never the whole detail.
const media = value => (typeof value === 'string' && /^https:\/\/espnmedia-cdn\.akamaized\.net\/espn\/media\/[\w./-]+\.(jpg|mp4)$/.test(value) ? value : '');
const STATS = [
  ['possessionPct', 'possession'], ['totalShots', 'shots'], ['shotsOnTarget', 'onTarget'], ['wonCorners', 'corners'],
  ['foulsCommitted', 'fouls'], ['offsides', 'offsides'], ['yellowCards', 'yellow'], ['redCards', 'red'], ['saves', 'saves'], ['passPct', 'passing'],
];
const TIMELINE = {
  goal: 'goal', 'own-goal': 'own', 'penalty---scored': 'pen', 'yellow-card': 'yellow', 'red-card': 'red',
  'second-yellow-card': 'red', substitution: 'sub', halftime: 'half', 'end-regular-time': 'end',
};

function timelineKind(type) {
  const t = text(type, 40);
  if (TIMELINE[t]) return TIMELINE[t];
  if (t.startsWith('goal')) return 'goal'; // goal---header, goal---volley, goal---free-kick
  if (t.startsWith('penalty') && t.includes('scored')) return 'pen';
  if (t.includes('red-card')) return 'red';
  return '';
}

function lineup(r) {
  const players = Array.isArray(r?.roster) ? r.roster : [];
  const player = p => ({
    name: text(p.athlete?.shortName || p.athlete?.displayName, 32),
    jersey: text(String(p.jersey ?? ''), 3),
    position: text(p.position?.abbreviation, 6),
    place: num(p.formationPlace),
    off: p.subbedOut === true,
    on: p.subbedIn === true,
  });
  return {
    formation: /^\d(-\d){1,4}$/.test(r?.formation || '') ? r.formation : '',
    xi: players.filter(p => p.starter === true).map(player).filter(p => p.name).sort((a, b) => (a.place ?? 99) - (b.place ?? 99)).slice(0, 11),
    bench: players.filter(p => p.starter !== true).map(player).filter(p => p.name).slice(0, 15),
  };
}

function normalizeSummary(json, key) {
  const comp = json?.header?.competitions?.[0] || {};
  const sides = Array.isArray(comp.competitors) ? comp.competitors : [];
  const sideOf = teamId => { const c = sides.find(s => s.team?.id === teamId || s.id === teamId); return c?.homeAway === 'home' ? 'home' : c?.homeAway === 'away' ? 'away' : ''; };
  const info = json?.gameInfo || {};
  return {
    league: key,
    timeline: safe(() => (json.keyEvents || []).map(k => {
      const kind = timelineKind(k.type?.type);
      if (!kind) return null;
      const names = (k.participants || []).map(p => text(p.athlete?.displayName, 32)).filter(Boolean);
      return {kind, side: sideOf(k.team?.id), minute: text(k.clock?.displayValue, 10), period: num(k.period?.number), players: names.slice(0, 2),
        text: text(k.shortText || k.type?.text, 80)};
    }).filter(Boolean).slice(-40), []),
    lineups: safe(() => Object.fromEntries((json.rosters || []).filter(r => ['home', 'away'].includes(r.homeAway)).map(r => [r.homeAway, lineup(r)])), {}),
    stats: safe(() => Object.fromEntries((json.boxscore?.teams || []).map(t => {
      const side = sideOf(t.team?.id);
      const byName = Object.fromEntries((t.statistics || []).map(s => [s.name, s.displayValue]));
      return [side, Object.fromEntries(STATS.map(([name, keyName]) => [keyName, num(byName[name])]).filter(([, v]) => v != null))];
    }).filter(([side]) => side)), {}),
    venue: safe(() => info.venue && {name: text(info.venue.fullName, 60), city: [text(info.venue.address?.city, 40), text(info.venue.address?.country, 30)].filter(Boolean).join(', ')}, null),
    attendance: num(info.attendance) || null,
    commentary: safe(() => (json.commentary || []).filter(c => text(c.text)).slice(-6).reverse()
      .map(c => ({minute: text(c.time?.displayValue, 10), text: text(c.text, 200)})), []),
    videos: safe(() => (json.videos || []).map(v => ({id: text(String(v.id ?? ''), 16), title: text(v.headline, 100), duration: num(v.duration),
      thumb: media(v.thumbnail), mp4: media(v.links?.source?.mezzanine?.href || v.links?.source?.href)})).filter(v => v.title && v.thumb && v.mp4).slice(0, 8), []),
    recap: safe(() => text(json.article?.headline, 140), ''),
  };
}

// A league's standings → {groups: [{name, rows}]}. Leagues with conferences (MLS) have one
// group each; zone notes keep ESPN's colour so the view can stripe the places.
function normalizeStandings(json) {
  const groups = [];
  const children = Array.isArray(json?.children) && json.children.length ? json.children : [json];
  for (const child of children.slice(0, 4)) {
    const rows = [];
    for (const entry of child?.standings?.entries || []) {
      try {
        const stat = Object.fromEntries((entry.stats || []).map(s => [s.name, num(s.value)]));
        const t = entry.team || {};
        if (!id(t.id)) continue;
        rows.push({
          rank: stat.rank, id: id(t.id), abbr: text(t.abbreviation, 6), name: text(t.displayName || t.name, 60), short: text(t.shortDisplayName, 30),
          logo: crest(t.logos?.[0]?.href),
          played: stat.gamesPlayed, won: stat.wins, drawn: stat.ties, lost: stat.losses,
          gf: stat.pointsFor, ga: stat.pointsAgainst, gd: stat.pointDifferential, points: stat.points,
          zone: entry.note ? {label: text(entry.note.description, 80), color: /^#[0-9a-f]{6}$/i.test(entry.note.color || '') ? entry.note.color.toLowerCase() : ''} : null,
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

// A league's club list → [{id, abbr, name}] by name, for Clubs to follow.
function clubList(json) {
  const list = [];
  for (const entry of json?.sports?.[0]?.leagues?.[0]?.teams || []) {
    const t = entry?.team || {};
    const clubId = id(t.id), name = text(t.displayName, 60);
    if (clubId && name) list.push({id: clubId, abbr: text(t.abbreviation, 6), name});
  }
  return list.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 40);
}

// ── Polling ─────────────────────────────────────────────────────────────────────────
// ESPN is free and unauthenticated, so this is a polite guest: only leagues a view on
// screen asks for, each at most once per interval however many placements show it, with
// jitter, a backoff ladder and Retry-After.
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const LEASE = 5 * MIN;            // views renew every 2 minutes
const BACKOFF = [1, 2, 5, 10, 15].map(m => m * MIN);
const BREAK = 8 * DAY;            // the next match day further off than this: a break or the off-season
const NEXT_TTL = 6 * HOUR;        // the next match day's fixtures: kick-off times rarely move
const TABLE_TTL = 6 * HOUR;
const TABLE_AFTER = 5 * MIN;      // a table is read again this long after a match in its league ends
const CLUBS_TTL = 7 * DAY;
const STAGGER = 2000;
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const TABLES = 'https://site.api.espn.com/apis/v2/sports/soccer';

const S = {leases: new Map(), boards: {}, next: {}, tables: {}, clubs: {}, timers: {}, fails: {}, errors: {}, tableDue: {},
  loading: new Set(), details: new Map(), refreshedAt: 0};

function watched(now = Date.now(), field = 'leagues') {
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

// How long until this league's next poll, before jitter.
function interval(board, now = Date.now()) {
  const next = S.next[board.league];
  if (!upcoming(board) && next?.day && dayStart(next.day) - now > BREAK) return 12 * HOUR;
  const matches = board.matches;
  if (matches.some(m => m.state === 'in')) return 30_000;
  const soonest = Math.min(...matches.filter(m => m.state === 'pre' && m.phase !== 'off' && m.start).map(m => m.start));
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

// Each extra read runs once at a time per kind and league.
async function once(name, fn) {
  if (S.loading.has(name)) return;
  S.loading.add(name);
  try { await fn(); } catch (error) { console.warn(`${name}: ${error.message}`); } finally { S.loading.delete(name); }
}

// On a day with nothing left to play, the ticker shows the league's next match day.
function loadNext(key, board, now = Date.now()) {
  const today = dayOf(now);
  const day = board.days.find(d => d > today);
  if (!day) { delete S.next[key]; return; }
  const known = S.next[key];
  if (known?.day === day && now - known.at < NEXT_TTL) return;
  return once('next:' + key, async () => {
    const next = normalizeScoreboard(await getJson(`${SITE}/${key}/scoreboard?dates=${day}`), key);
    S.next[key] = {day, at: Date.now(), matches: next.matches.filter(m => m.state === 'pre')};
    save('next:' + key, S.next[key]);
    publish();
  });
}

// The clubs a placement can follow, once a week.
function loadClubs(key) {
  if (!LEAGUES[key].fav) return;
  const known = S.clubs[key];
  if (known && Date.now() - known.at < CLUBS_TTL) return;
  return once('clubs:' + key, async () => {
    const list = clubList(await getJson(`${SITE}/${key}/teams`));
    if (!list.length) throw new Error('no clubs in the reply');
    S.clubs[key] = {at: Date.now(), list};
    save('clubs:' + key, S.clubs[key]);
    publish();
  });
}

// A table only while one is on screen: at most every six hours, and once more a few
// minutes after a match in its league ends.
function loadTable(key, now = Date.now()) {
  if (!watched(now, 'tables').has(key)) return;
  const known = S.tables[key];
  const due = S.tableDue[key] && S.tableDue[key] <= now && (!known || known.at < S.tableDue[key]);
  if (known && now - known.at < TABLE_TTL && !due) return;
  return once('table:' + key, async () => {
    const table = normalizeStandings(await getJson(`${TABLES}/${key}/standings`));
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
    const board = normalizeScoreboard(await getJson(`${SITE}/${key}/scoreboard`), key);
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
    loadClubs(key);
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

// Start any watched league that isn't polling: right away when its last scores are due,
// otherwise when they would have been. New leagues are staggered.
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
  const leagues = [...watched(now)];
  const shown = watched(now, 'tables');
  const matches = [], breaks = {}, errors = {}, clubs = {}, tables = {};
  let updated = 0;
  for (const key of leagues) {
    const board = S.boards[key], next = S.next[key];
    if (S.errors[key]) errors[key] = S.errors[key];
    if (S.clubs[key]?.list?.length) clubs[key] = S.clubs[key].list;
    if (shown.has(key) && S.tables[key]) tables[key] = S.tables[key];
    if (!board) continue;
    updated = Math.max(updated, board.at || 0);
    matches.push(...board.matches);
    if (!upcoming(board) && next?.day) {
      // A break (international or between seasons): say when the league is back instead.
      const starts = next.matches.map(m => m.start).filter(Boolean);
      if (dayStart(next.day) - now > BREAK) breaks[key] = {back: starts.length ? Math.min(...starts) : dayStart(next.day)};
      else matches.push(...next.matches);
    }
  }
  dashledge.emit({leagues, matches, breaks, errors, updated, clubs, tables});
}

function save(key, value) {
  try { dashledge.storage.set(key, value); } catch (error) { console.warn(`storage: ${error.message}`); }
}
function restore() {
  const now = Date.now();
  for (const key of Object.keys(LEAGUES)) {
    const board = dashledge.storage.get('board:' + key), next = dashledge.storage.get('next:' + key);
    const clubs = dashledge.storage.get('clubs:' + key), table = dashledge.storage.get('table:' + key);
    // Scores from earlier today show at once; older ones would mislead.
    if (board && Array.isArray(board.matches) && now - board.at < 12 * HOUR) S.boards[key] = {days: [], ...board};
    if (next && Array.isArray(next.matches) && /^\d{8}$/.test(next.day || '')) S.next[key] = next;
    if (clubs && Array.isArray(clubs.list)) S.clubs[key] = clubs;
    if (table && Array.isArray(table.groups)) S.tables[key] = table;
  }
}

// ── Commands ────────────────────────────────────────────────────────────────────────
// watch: a view's leagues and the tables it shows, renewed every two minutes. The
// connector serves every placement, and settings reach only views, so this is how it
// learns what to fetch.
dashledge.onCommand('watch', (args = {}) => {
  const lease = text(String(args.id ?? ''), 40);
  if (!lease) throw new Error('watch needs an id');
  const leagues = (Array.isArray(args.leagues) ? args.leagues : []).filter(key => LEAGUES[key]);
  const tables = (Array.isArray(args.tables) ? args.tables : []).filter(key => leagues.includes(key));
  const before = [...watched()].sort().join() + '|' + [...watched(Date.now(), 'tables')].sort().join();
  if (leagues.length) S.leases.set(lease, {leagues, tables, until: Date.now() + LEASE});
  else S.leases.delete(lease);
  start();
  for (const key of tables) if (S.boards[key]) loadTable(key);
  if ([...watched()].sort().join() + '|' + [...watched(Date.now(), 'tables')].sort().join() !== before) publish();
  return {leagues: [...watched()]};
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
