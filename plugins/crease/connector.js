// Lacrosse connector. Everything that knows ESPN's reply shape lives in the adapter below;
// the view only ever sees Crease's own game shape.

// ── ESPN adapter ────────────────────────────────────────────────────────────────────
// `fav` names the placement setting that lists a league's followed teams. `college`
// leagues have a poll and no teams list or standings at ESPN.
const LEAGUES = {
  pll: {label: 'Premier Lacrosse League', short: 'PLL', fav: 'favPll'},
  nll: {label: 'National Lacrosse League', short: 'NLL', fav: 'favNll'},
  'mens-college-lacrosse': {label: "NCAA Men's Lacrosse", short: 'NCAA M', fav: 'favMcl', college: true},
  'womens-college-lacrosse': {label: "NCAA Women's Lacrosse", short: 'NCAA W', fav: 'favWcl', college: true},
};

const text = (value, max = 80) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const num = value => (value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value));
const color = value => (/^[0-9a-f]{6}$/i.test(value || '') ? '#' + value.toLowerCase() : '');
const id = value => (/^\d{1,12}$/.test(String(value ?? '')) ? String(value) : '');
const LOGO = /^https:\/\/a\.espncdn\.com\/i\/teamlogos\/(pll\/500(\/scoreboard)?|nll\/500(-dark)?|ncaa\/500(-dark)?)\/\d+\.png$/;
const logo = value => (typeof value === 'string' && LOGO.test(value) ? value : '');
const media = value => (typeof value === 'string' && /^https:\/\/espnmedia-cdn\.akamaized\.net\/espn\/media\/[\w-]+\/wsc\/\d{4}\/\d{4}\/[\w-]+\/[\w-]+\.(jpg|mp4)$/.test(value) ? value : '');
function safe(fn, fallback) { try { return fn() ?? fallback; } catch { return fallback; } }

// A team colour dark enough to vanish on a dark ground falls back to the alternate, so the
// stripe beside its name still shows.
function lum(hex) {
  const n = parseInt(hex.slice(1), 16);
  return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
}

// ESPN names a game's state; Crease keeps the few the view treats differently.
// `off`: postponed, cancelled, suspended or forfeited — not played, never "final".
// `break`: between quarters. `ot`: in play past regulation.
function phaseOf(type = {}, period, regulation = 4) {
  const name = text(type.name, 40);
  if (/POSTPONED|CANCELED|CANCELLED|SUSPENDED|FORFEIT|DELAYED|ABANDONED/.test(name)) return 'off';
  if (type.state === 'post') return type.completed === true ? 'final' : 'off';
  if (type.state !== 'in') return 'pre';
  if (/HALFTIME|HALF_TIME/.test(name)) return 'half';
  if (/END_PERIOD|END_OF_PERIOD|END_QUARTER/.test(name)) return 'break';
  if (period > regulation) return 'ot';
  return 'live';
}

function team(c) {
  const t = c?.team || {};
  const main = color(t.color), alt = color(t.alternateColor);
  const rank = num(c?.curatedRank?.current);
  return {
    id: id(t.id),
    abbr: text(t.abbreviation, 6),
    name: text(t.displayName, 60),
    short: text(t.shortDisplayName || t.name, 30),
    loc: text(t.location, 40),
    color: main || '#3a4252',
    ink: main && lum(main) < 0.12 && alt ? alt : main || '#8892a6',
    logo: logo(t.logo),
    score: num(c?.score),
    lines: Array.isArray(c?.linescores) ? c.linescores.map(l => num(l?.value)).filter(v => v != null).slice(0, 8) : [],
    record: text(c?.records?.[0]?.summary, 12),
    rank: rank && rank < 99 ? rank : null, // ESPN marks the unranked 99
    winner: c?.winner === true,
  };
}

// One league's scoreboard reply → {league, season, games[], days[]}. Never throws on a strange
// event; that event is skipped and the rest kept.
function normalizeScoreboard(json, key) {
  const meta = LEAGUES[key];
  const games = [];
  for (const event of Array.isArray(json?.events) ? json.events : []) {
    try {
      const comp = event.competitions?.[0];
      const sides = Array.isArray(comp?.competitors) ? comp.competitors : [];
      const homeRaw = sides.find(c => c.homeAway === 'home'), awayRaw = sides.find(c => c.homeAway === 'away');
      const eventId = id(event.id);
      if (!homeRaw || !awayRaw || !eventId) continue;
      const status = event.status || comp.status || {};
      const type = status.type || {};
      const period = num(status.period) || 0;
      const regulation = num(comp.format?.regulation?.periods) || 4;
      const phase = phaseOf(type, period, regulation);
      games.push({
        id: `${key}:${eventId}`,
        league: key,
        short: meta.short,
        start: Date.parse(event.date) || null,
        state: ['pre', 'in', 'post'].includes(type.state) ? type.state : 'pre',
        phase,
        final: phase === 'final',
        period, regulation,
        clock: text(status.displayClock, 10),
        // ESPN's own short status: "Final", "Final/OT", "7:42 - 3rd", "Postponed"…
        detail: text(type.shortDetail || type.detail, 24),
        note: text(comp.notes?.[0]?.headline, 60),
        venue: text(comp.venue?.fullName, 60),
        tv: text(comp.broadcast || comp.broadcasts?.[0]?.names?.[0], 20),
        home: team(homeRaw), away: team(awayRaw),
      });
    } catch {
      // Skip this event only.
    }
  }
  return {league: key, season: num(json?.leagues?.[0]?.season?.year), games, days: gameDays(json)};
}

// The league's game days as YYYYMMDD, from its day calendar.
function gameDays(json) {
  const league = json?.leagues?.[0];
  if (league?.calendarType !== 'day' || !Array.isArray(league.calendar)) return [];
  return league.calendar.map(d => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(d) ? d.slice(0, 10).replace(/-/g, '') : ''))
    .filter(Boolean).slice(0, 400);
}

// A pro league's standings (apis/v2) → {groups: [{name, rows}]}. Conferences, when ESPN
// splits them, become one group each.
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
          id: id(t.id), abbr: text(t.abbreviation, 6), name: text(t.displayName, 60), short: text(t.shortDisplayName || t.name, 30),
          logo: logo(t.logos?.[0]?.href),
          won: stat.wins, lost: stat.losses, pct: stat.winPercent, gf: stat.pointsFor, ga: stat.pointsAgainst, diff: stat.pointDifferential,
          seed: stat.playoffSeed ?? null,
        });
      } catch {
        // Skip this row only.
      }
    }
    // ESPN lists the table unsorted early in a season: wins, then goal difference.
    rows.sort((a, b) => (a.seed ?? 99) - (b.seed ?? 99) || (b.won ?? 0) - (a.won ?? 0) || (a.lost ?? 0) - (b.lost ?? 0) || (b.diff ?? 0) - (a.diff ?? 0));
    if (rows.length) groups.push({name: children.length > 1 ? text(child.name, 40) : '', rows: rows.slice(0, 40)});
  }
  return {groups};
}

// A college league's first poll → {name, week, rows}. "trend" is ESPN's own "+3", "-2" or "-".
function normalizeRankings(json) {
  const poll = (Array.isArray(json?.rankings) ? json.rankings : []).find(r => Array.isArray(r?.ranks) && r.ranks.length);
  if (!poll) return null;
  const rows = [];
  for (const r of poll.ranks) {
    const t = r?.team || {};
    const rank = num(r?.current);
    if (!id(t.id) || !rank) continue;
    rows.push({
      rank, id: id(t.id), abbr: text(t.abbreviation, 6), name: text(t.location || t.nickname, 40), short: text(t.name, 30),
      logo: logo(t.logo), record: text(r.recordSummary, 12),
      trend: /^([+-]\d{1,2}|-)$/.test(r.trend || '') ? r.trend : '', firstPlace: num(r.firstPlaceVotes) || 0,
    });
  }
  const headline = text(poll.headline, 120);
  return {
    name: text(poll.name, 80).replace(/^\d{4}\s+/, ''),
    week: (headline.match(/Week \d+|Preseason|Final/i) || [''])[0],
    rows: rows.sort((a, b) => a.rank - b.rank).slice(0, 25),
  };
}

// A pro league's team list → [{id, abbr, name}] by name, for Teams to follow.
function teamList(json) {
  const list = [];
  for (const entry of json?.sports?.[0]?.leagues?.[0]?.teams || []) {
    const t = entry?.team || {};
    const teamId = id(t.id), name = text(t.displayName, 60);
    if (teamId && name && t.isActive !== false) list.push({id: teamId, abbr: text(t.abbreviation, 6), name});
  }
  return list.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 60);
}

// College teams to follow: ESPN lists none, so gather them from the poll and the games seen,
// keeping the ones already known. At most 120, by name.
function collegeTeams(known, games, poll) {
  const byId = new Map((known || []).map(t => [t.id, t]));
  for (const t of poll?.rows || []) if (t.id && t.name) byId.set(t.id, {id: t.id, abbr: t.abbr, name: t.name});
  for (const g of games || []) for (const t of [g.home, g.away]) if (t.id && t.loc) byId.set(t.id, {id: t.id, abbr: t.abbr, name: t.loc});
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 120);
}

// One game's summary → what a tapped game shows. ESPN has no box score or play-by-play for
// lacrosse, so this is the clips, and their 2-point goals: ESPN carries no two-point field,
// only clip titles such as "Jared Conners fires in a 2 point goal".
const TWO_POINT = /\b(2|two)[- ]point/i;
// At most `n` clips, in ESPN's order, but every 2-point goal makes the cut.
function pickClips(videos, n) {
  let room = n - Math.min(videos.filter(v => v.twoPoint).length, n);
  return videos.filter(v => v.twoPoint || room-- > 0).slice(0, n);
}
function normalizeSummary(json, key) {
  const info = json?.gameInfo || {};
  const videos = safe(() => (json.videos || []).map(v => ({
    id: text(String(v.id ?? ''), 16), title: text(v.headline, 100), duration: num(v.duration),
    thumb: media(v.thumbnail), mp4: media(v.links?.source?.HD?.href || v.links?.source?.href),
    twoPoint: TWO_POINT.test(v.headline || ''),
  })).filter(v => v.title && v.thumb && v.mp4), []);
  return {
    league: key,
    videos: pickClips(videos, 12),
    twoPoint: videos.filter(v => v.twoPoint).length,
    venue: safe(() => info.venue && {name: text(info.venue.fullName, 60), city: [text(info.venue.address?.city, 40), text(info.venue.address?.state, 30)].filter(Boolean).join(', ')}, null),
    attendance: num(info.attendance) || null,
  };
}

// ── Polling ─────────────────────────────────────────────────────────────────────────
// ESPN is free and unauthenticated, so this is a polite guest: only leagues a view on
// screen asks for, each at most once per interval however many placements show it, with
// jitter, a backoff ladder and Retry-After.
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const LEASE = 5 * MIN;            // views renew every 2 minutes
const BACKOFF = [1, 2, 5, 10, 15].map(m => m * MIN);
const BREAK = 8 * DAY;            // the next game day further off than this: a break or the off-season
const NEXT_TTL = 6 * HOUR;        // the next game day's fixtures: start times rarely move
const PANEL_TTL = 6 * HOUR;       // standings and polls
const PANEL_AFTER = 5 * MIN;      // read again this long after a game in the league ends
const TEAMS_TTL = 7 * DAY;
const STAGGER = 2000;
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/lacrosse';
const TABLES = 'https://site.api.espn.com/apis/v2/sports/lacrosse';

const S = {leases: new Map(), boards: {}, next: {}, tables: {}, polls: {}, teams: {}, clips: {}, timers: {}, fails: {}, errors: {},
  panelDue: {}, loading: new Set(), details: new Map(), refreshedAt: 0};

// The leagues every live lease asks for under `field`: leagues, panels or clips.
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

// A game day as ESPN's calendar writes it: the US day, so 07:00 UTC starts it.
const dayOf = ms => new Date(ms - 7 * HOUR).toISOString().slice(0, 10).replace(/-/g, '');
const dayStart = day => Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8), 7);
const upcoming = board => board.games.some(g => (g.state === 'pre' && g.phase !== 'off') || g.state === 'in');

// Out of season: nothing left on the board and no game day within eight days.
function resting(board, now = Date.now()) {
  if (upcoming(board)) return false;
  const today = dayOf(now);
  const day = board.days.find(d => d > today);
  return !day || dayStart(day) - now > BREAK;
}

// How long until this league's next poll, before jitter.
function interval(board, now = Date.now()) {
  if (resting(board, now)) return 12 * HOUR;
  const games = board.games;
  if (games.some(g => g.state === 'in')) return 30_000;
  const soonest = Math.min(...games.filter(g => g.state === 'pre' && g.phase !== 'off' && g.start).map(g => g.start));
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

// On a day with nothing left to play, the board shows the league's next game day; when that
// is more than eight days off, the view says when the league is back instead.
function loadNext(key, board, now = Date.now()) {
  const today = dayOf(now);
  const day = board.days.find(d => d > today);
  if (!day) { delete S.next[key]; return; }
  const known = S.next[key];
  if (known?.day === day && now - known.at < NEXT_TTL) return;
  if (dayStart(day) - now > BREAK) { S.next[key] = {day, at: now, games: []}; return; }
  return once('next:' + key, async () => {
    const next = normalizeScoreboard(await getJson(`${SITE}/${key}/scoreboard?dates=${day}`), key);
    S.next[key] = {day, at: Date.now(), games: next.games.filter(g => g.state === 'pre')};
    save('next:' + key, S.next[key]);
    publish();
  });
}

// The teams a placement can follow. Pro leagues: ESPN's list, once a week. College: ESPN
// lists none, so the poll's teams and every team seen on a board, kept between runs.
function loadTeams(key) {
  if (LEAGUES[key].college) {
    const list = collegeTeams(S.teams[key]?.list, S.boards[key]?.games, S.polls[key]);
    if (list.length !== (S.teams[key]?.list?.length || 0)) {
      S.teams[key] = {at: Date.now(), list};
      save('teams:' + key, S.teams[key]);
    }
    return;
  }
  const known = S.teams[key];
  if (known && Date.now() - known.at < TEAMS_TTL) return;
  return once('teams:' + key, async () => {
    const list = teamList(await getJson(`${SITE}/${key}/teams`));
    if (!list.length) throw new Error('no teams in the reply');
    S.teams[key] = {at: Date.now(), list};
    save('teams:' + key, S.teams[key]);
    publish();
  });
}

// The side panel, only while one is on screen: standings for the pros, the poll for
// college. At most every six hours, and once more a few minutes after a game ends.
function loadPanel(key, now = Date.now()) {
  if (!watched(now, 'panels').has(key)) return;
  const college = LEAGUES[key].college;
  const known = college ? S.polls[key] : S.tables[key];
  const due = S.panelDue[key] && S.panelDue[key] <= now && (!known || known.at < S.panelDue[key]);
  if (known && now - known.at < PANEL_TTL && !due) return;
  return once('panel:' + key, async () => {
    if (college) {
      const poll = normalizeRankings(await getJson(`${SITE}/${key}/rankings`));
      if (!poll) throw new Error('no poll in the reply');
      S.polls[key] = {at: Date.now(), ...poll};
      save('poll:' + key, S.polls[key]);
      loadTeams(key);
    } else {
      const table = normalizeStandings(await getJson(`${TABLES}/${key}/standings`));
      if (!table.groups.length) throw new Error('no standings in the reply');
      S.tables[key] = {at: Date.now(), ...table};
      save('table:' + key, S.tables[key]);
    }
    delete S.panelDue[key];
    publish();
  });
}

// The newest finished game's clips, for a view that shows a highlights reel: one summary per
// finished game, read once.
function loadClips(key, now = Date.now()) {
  if (!watched(now, 'clips').has(key)) return;
  const last = (S.boards[key]?.games || []).filter(g => g.final).sort((a, b) => (b.start || 0) - (a.start || 0))[0];
  if (!last || S.clips[key]?.game === last.id) return;
  return once('clips:' + key, async () => {
    const summary = normalizeSummary(await getJson(`${SITE}/${key}/summary?event=${last.id.split(':')[1]}`), key);
    S.clips[key] = {game: last.id, at: Date.now(), videos: pickClips(summary.videos, 6), twoPoint: summary.twoPoint};
    save('clips:' + key, S.clips[key]);
    publish();
  });
}

async function poll(key) {
  S.timers[key] = 0;
  if (!watched().has(key)) { publish(); return; } // nobody is looking: stop until a view asks again
  try {
    const board = normalizeScoreboard(await getJson(`${SITE}/${key}/scoreboard`), key);
    const now = Date.now();
    // A game that has just ended moves the standings and the poll: read them again soon.
    const before = new Map((S.boards[key]?.games || []).map(g => [g.id, g.final]));
    if (board.games.some(g => g.final && before.get(g.id) === false)) {
      S.panelDue[key] = now + PANEL_AFTER;
      setTimeout(() => loadPanel(key), PANEL_AFTER + 1000);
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
    loadPanel(key, now);
    loadClips(key, now);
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
  const panels = watched(now, 'panels'), clipped = watched(now, 'clips');
  const games = [], offseason = {}, errors = {}, teams = {}, tables = {}, polls = {}, clips = {};
  let updated = 0;
  for (const key of leagues) {
    const board = S.boards[key], next = S.next[key];
    if (S.errors[key]) errors[key] = S.errors[key];
    if (S.teams[key]?.list?.length) teams[key] = S.teams[key].list;
    if (panels.has(key) && S.tables[key]) tables[key] = S.tables[key];
    if (panels.has(key) && S.polls[key]) polls[key] = S.polls[key];
    if (clipped.has(key) && S.clips[key]) clips[key] = S.clips[key];
    if (!board) continue;
    updated = Math.max(updated, board.at || 0);
    games.push(...board.games);
    if (resting(board, now)) {
      // Between seasons: when the league is back, if ESPN's calendar knows yet.
      offseason[key] = {back: next?.day && dayStart(next.day) > now ? dayStart(next.day) : null, season: board.season};
    } else if (!upcoming(board) && next?.games?.length) {
      games.push(...next.games);
    }
  }
  dashledge.emit({leagues, games, offseason, errors, updated, teams, tables, polls, clips});
}

function save(key, value) {
  try { dashledge.storage.set(key, value); } catch (error) { console.warn(`storage: ${error.message}`); }
}
function restore() {
  const now = Date.now();
  for (const key of Object.keys(LEAGUES)) {
    const get = name => dashledge.storage.get(name + ':' + key);
    const board = get('board'), next = get('next'), teams = get('teams'), table = get('table'), poll = get('poll'), clips = get('clips');
    // Scores from earlier today show at once; older ones would mislead.
    if (board && Array.isArray(board.games) && now - board.at < 12 * HOUR) S.boards[key] = {days: [], ...board};
    if (next && Array.isArray(next.games) && /^\d{8}$/.test(next.day || '')) S.next[key] = next;
    if (teams && Array.isArray(teams.list)) S.teams[key] = teams;
    if (table && Array.isArray(table.groups)) S.tables[key] = table;
    if (poll && Array.isArray(poll.rows)) S.polls[key] = poll;
    if (clips && Array.isArray(clips.videos)) S.clips[key] = clips;
  }
}

// ── Commands ────────────────────────────────────────────────────────────────────────
// watch: a view's leagues, the side panels and highlight reels it shows, renewed every two
// minutes. The connector serves every placement, and settings reach only views, so this is
// how it learns what to fetch.
dashledge.onCommand('watch', (args = {}) => {
  const lease = text(String(args.id ?? ''), 40);
  if (!lease) throw new Error('watch needs an id');
  const leagues = (Array.isArray(args.leagues) ? args.leagues : []).filter(key => LEAGUES[key]);
  const panels = (Array.isArray(args.panels) ? args.panels : []).filter(key => leagues.includes(key));
  const clips = (Array.isArray(args.clips) ? args.clips : []).filter(key => leagues.includes(key));
  const shape = () => ['leagues', 'panels', 'clips'].map(f => [...watched(Date.now(), f)].sort().join()).join('|');
  const before = shape();
  if (leagues.length) S.leases.set(lease, {leagues, panels, clips, until: Date.now() + LEASE});
  else S.leases.delete(lease);
  start();
  for (const key of panels) if (S.boards[key]) loadPanel(key);
  for (const key of clips) if (S.boards[key]) loadClips(key);
  if (shape() !== before) publish();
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

// detail: one game's summary when it's tapped, cached while it's open.
dashledge.onCommand('detail', async (args = {}) => {
  const [key, event] = String(args.id ?? '').split(':');
  if (!LEAGUES[key] || !/^\d{1,12}$/.test(event || '')) throw new Error('Not a game');
  const gameId = `${key}:${event}`;
  const cached = S.details.get(gameId);
  const live = S.boards[key]?.games.find(g => g.id === gameId)?.state === 'in';
  if (cached && Date.now() - cached.at < (live ? 25_000 : 10 * MIN)) return cached.data;
  const data = normalizeSummary(await getJson(`${SITE}/${key}/summary?event=${event}`), key);
  S.details.delete(gameId);
  S.details.set(gameId, {at: Date.now(), data});
  while (S.details.size > 12) S.details.delete(S.details.keys().next().value);
  return data;
});

restore();
publish();
