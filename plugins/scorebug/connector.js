// Scores connector. Everything that knows ESPN's reply shape lives in the adapter below;
// the view only ever sees Dashledge's own game shape.

// ── ESPN adapter ────────────────────────────────────────────────────────────────────
const LEAGUES = {
  nfl: {sport: 'football', league: 'nfl', label: 'NFL', thumbs: 'nfl'},
  nba: {sport: 'basketball', league: 'nba', label: 'NBA', thumbs: 'nba'},
  wnba: {sport: 'basketball', league: 'wnba', label: 'WNBA', thumbs: 'wnba'},
  mlb: {sport: 'baseball', league: 'mlb', label: 'MLB', thumbs: 'mlb'},
  nhl: {sport: 'hockey', league: 'nhl', label: 'NHL', thumbs: 'nhl'},
  cfb: {sport: 'football', league: 'college-football', label: 'NCAAF', thumbs: 'ncaaf', query: 'groups=80&limit=400'},
  cbb: {sport: 'basketball', league: 'mens-college-basketball', label: 'NCAAM', thumbs: 'ncaam', query: 'groups=50&limit=400'},
  wcbb: {sport: 'basketball', league: 'womens-college-basketball', label: 'NCAAW', thumbs: 'ncaaw', query: 'groups=50&limit=400'},
};

const text = (value, max = 80) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const num = value => (value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value));
const color = value => (/^[0-9a-f]{6}$/i.test(value || '') ? '#' + value.toLowerCase() : '');
const https = value => (typeof value === 'string' && /^https:\/\/a\.espncdn\.com\/[\w./-]+\.png$/.test(value) ? value : '');

function team(c) {
  const t = c?.team || {};
  const rank = num(c?.curatedRank?.current);
  return {
    id: text(t.id, 12),
    abbr: text(t.abbreviation, 8),
    name: text(t.displayName),
    short: text(t.shortDisplayName, 40),
    location: text(t.location, 40),
    color: color(t.color),
    alt: color(t.alternateColor),
    // Dashledge is dark: ESPN's dark-background variant first.
    logo: https(t.logoDark) || https(t.logo),
    score: num(c?.score),
    record: text(c?.records?.[0]?.summary || c?.record, 16),
    winner: c?.winner === true,
    rank: rank && rank <= 25 ? rank : null,
    periods: Array.isArray(c?.linescores) ? c.linescores.map(l => num(l?.value)).filter(v => v != null).slice(0, 20) : [],
  };
}

function situation(s, home, away) {
  if (!s || typeof s !== 'object') return null;
  const possession = s.possession && s.possession === home.id ? 'home' : s.possession && s.possession === away.id ? 'away' : '';
  const out = {
    down: text(s.downDistanceText || s.shortDownDistanceText, 48),
    possession,
    redZone: s.isRedZone === true,
    balls: num(s.balls), strikes: num(s.strikes), outs: num(s.outs),
    bases: [s.onFirst === true, s.onSecond === true, s.onThird === true],
    lastPlay: text(s.lastPlay?.text, 140),
  };
  return out.down || out.possession || out.outs != null || out.lastPlay ? out : null;
}

// One league's scoreboard reply → {league, day, season, games[]}. Never throws on a
// strange event; that event is skipped and the rest kept.
function normalizeScoreboard(json, key) {
  const meta = LEAGUES[key];
  const games = [];
  for (const event of Array.isArray(json?.events) ? json.events : []) {
    try {
      const comp = event.competitions?.[0];
      const sides = Array.isArray(comp?.competitors) ? comp.competitors : [];
      const homeRaw = sides.find(c => c.homeAway === 'home'), awayRaw = sides.find(c => c.homeAway === 'away');
      if (!homeRaw || !awayRaw) continue;
      const home = team(homeRaw), away = team(awayRaw);
      const status = event.status || comp.status || {};
      const type = status.type || {};
      const state = ['pre', 'in', 'post'].includes(type.state) ? type.state : 'pre';
      games.push({
        id: `${key}:${text(event.id, 16)}`,
        league: key,
        label: meta.label,
        start: Date.parse(event.date) || null,
        state,
        detail: text(type.shortDetail || type.detail, 40),
        period: num(status.period),
        clock: text(status.displayClock, 10),
        final: type.completed === true,
        name: text(type.name, 32),
        broadcast: text(comp.broadcast || comp.broadcasts?.[0]?.names?.[0], 20),
        neutral: comp.neutralSite === true,
        note: text(comp.notes?.[0]?.headline, 80),
        home, away,
        situation: state === 'in' ? situation(comp.situation, home, away) : null,
      });
    } catch {
      // Skip this event only.
    }
  }
  // The end of the league's calendar: after it, ESPN keeps serving the season's last final.
  const seasonEnd = Date.parse(json?.leagues?.[0]?.calendarEndDate) || null;
  return {league: key, day: text(json?.day?.date, 10), season: num(json?.season?.year), seasonEnd, games};
}

// One game's summary reply → the detail a tapped game shows. Every section is optional:
// a missing or strange part leaves that section empty, never the whole detail.
const media = value => (typeof value === 'string' && /^https:\/\/espnmedia-cdn\.akamaized\.net\/[\w./-]+\.(jpg|png|mp4)$/.test(value) ? value : '');
const headshot = value => (typeof value === 'string' && /^https:\/\/a\.espncdn\.com\/i\/headshots\/[\w./-]+\.png$/.test(value) ? value : '');
function safe(fn, fallback) { try { return fn() ?? fallback; } catch { return fallback; } }

function normalizeSummary(json, key) {
  const comp = json?.header?.competitions?.[0] || {};
  const sides = Array.isArray(comp.competitors) ? comp.competitors : [];
  const sideOf = id => { const c = sides.find(s => s.team?.id === id || s.id === id); return c?.homeAway === 'home' ? 'home' : c?.homeAway === 'away' ? 'away' : ''; };
  const abbrOf = side => text(sides.find(s => s.homeAway === side)?.team?.abbreviation, 8);
  const info = json?.gameInfo || {};
  return {
    league: key,
    linescore: safe(() => Object.fromEntries(['away', 'home'].map(side => [side,
      (sides.find(s => s.homeAway === side)?.linescores || []).map(l => num(l.displayValue ?? l.value)).slice(0, 20)])), {away: [], home: []}),
    broadcasts: safe(() => [...new Set((comp.broadcasts || []).map(b => text(b.media?.shortName, 24)).filter(Boolean))].slice(0, 4), []),
    venue: safe(() => info.venue && {name: text(info.venue.fullName, 60), city: [text(info.venue.address?.city, 40), text(info.venue.address?.state, 20)].filter(Boolean).join(', '),
      indoor: info.venue.indoor === true}, null),
    attendance: num(info.attendance),
    weather: safe(() => info.weather && {temp: num(info.weather.temperature), rain: num(info.weather.precipitation), gust: num(info.weather.gust)}, null),
    leaders: safe(() => (json.leaders || []).flatMap(group => {
      const side = sideOf(group.team?.id);
      return (group.leaders || []).slice(0, 3).map(cat => {
        const top = cat.leaders?.[0] || {};
        return {side, abbr: text(group.team?.abbreviation, 8), category: text(cat.displayName || cat.name, 24), value: text(top.displayValue, 40),
          name: text(top.athlete?.shortName || top.athlete?.displayName, 32), position: text(top.athlete?.position?.abbreviation, 4),
          headshot: headshot(top.athlete?.headshot?.href)};
      }).filter(l => l.value && l.name);
    }).slice(0, 8), []),
    scoring: safe(() => {
      const plays = Array.isArray(json.scoringPlays) && json.scoringPlays.length ? json.scoringPlays : (json.plays || []).filter(p => p.scoringPlay);
      return plays.slice(-12).reverse().map(p => ({period: num(p.period?.number), clock: text(p.clock?.displayValue, 10),
        side: sideOf(p.team?.id), abbr: text(p.team?.abbreviation, 8) || abbrOf(sideOf(p.team?.id)), text: text(p.text, 160),
        type: text(p.type?.text || p.scoringType?.displayName, 32), away: num(p.awayScore), home: num(p.homeScore)}));
    }, []),
    recent: safe(() => (json.plays || []).filter(p => text(p.text)).slice(-5).reverse().map(p => ({period: num(p.period?.number), clock: text(p.clock?.displayValue, 10), text: text(p.text, 160)})), []),
    lastDrive: safe(() => { const d = json.drives?.current || json.drives?.previous?.at(-1); return d && {abbr: text(d.team?.abbreviation, 8), result: text(d.displayResult, 24), summary: text(d.description, 40)}; }, null),
    winProbability: safe(() => {
      const wp = (json.winprobability || []).map(p => num(p.homeWinPercentage)).filter(v => v != null);
      const step = Math.max(1, Math.ceil(wp.length / 60));
      const points = wp.filter((_, i) => i % step === 0 || i === wp.length - 1);
      return points.length > 1 ? points : [];
    }, []),
    videos: safe(() => (json.videos || []).map(v => ({id: text(String(v.id ?? ''), 16), title: text(v.headline, 100), duration: num(v.duration),
      thumb: media(v.thumbnail), mp4: media(v.links?.source?.mezzanine?.href || v.links?.source?.href)})).filter(v => v.title && v.thumb).slice(0, 8), []),
    odds: safe(() => { const o = json.pickcenter?.[0]; return o && (o.details || o.overUnder) ? {line: text(o.details, 24), total: num(o.overUnder), provider: text(o.provider?.name, 24)} : null; }, null),
    lastFive: safe(() => Object.fromEntries((json.lastFiveGames || []).map(g => [sideOf(g.team?.id) || text(g.team?.abbreviation, 8),
      (g.events || []).slice(0, 5).map(e => ({result: text(e.gameResult, 1), score: text(e.score, 12), opponent: text(e.opponent?.abbreviation, 8)}))])), {}),
    injuries: safe(() => Object.fromEntries((json.injuries || []).map(g => [sideOf(g.team?.id) || text(g.team?.abbreviation, 8),
      (g.injuries || []).slice(0, 6).map(i => ({name: text(i.athlete?.shortName || i.athlete?.displayName, 32), position: text(i.athlete?.position?.abbreviation, 4), status: text(i.status, 24)}))])), {}),
    series: safe(() => text(json.seasonseries?.[0]?.summary, 60), ''),
    recap: safe(() => text(json.article?.headline, 140), ''),
    teamStats: safe(() => Object.fromEntries((json.boxscore?.teams || []).map(t => [sideOf(t.team?.id),
      (t.statistics || []).map(s => ({label: text(s.label || s.displayName, 32), value: text(s.displayValue, 16)})).filter(s => s.label && s.value).slice(0, 14)])), {}),
  };
}

// One team list per league → {id: slug}. Game Thumbs knows teams by ESPN's slug; scoreboards
// don't carry it.
function normalizeTeams(json) {
  const map = {};
  for (const entry of json?.sports?.[0]?.leagues?.[0]?.teams || []) {
    const id = text(entry?.team?.id, 12), slug = text(entry?.team?.slug, 64);
    if (id && /^[a-z0-9-]+$/.test(slug)) map[id] = slug;
  }
  return map;
}
// The same list as {id, abbr, name}, by name: the teams a placement can pick as favorites.
function teamList(json) {
  const list = [];
  for (const entry of json?.sports?.[0]?.leagues?.[0]?.teams || []) {
    const t = entry?.team || {};
    const id = text(t.id, 12), name = text(t.displayName, 64);
    if (/^\d+$/.test(id) && name) list.push({id, abbr: text(t.abbreviation, 8), name});
  }
  return list.sort((a, b) => a.name.localeCompare(b.name)).slice(0, 64);
}
// Pro leagues have a few dozen teams, all offered as favorites. College has hundreds: the
// view offers the teams playing today instead.
const PRO = new Set(['nfl', 'nba', 'wnba', 'nhl', 'mlb']);

// ── Polling ─────────────────────────────────────────────────────────────────────────
// Both sources are free and unauthenticated, so this is a polite guest: only leagues a
// view on screen asks for, each at most once per interval however many placements show
// it, with jitter, a backoff ladder and Retry-After.
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const LEASE = 5 * MIN;            // views renew every 2 minutes
const TEAMS_TTL = 7 * DAY;
const BACKOFF = [1, 2, 5, 10, 15].map(m => m * MIN);
const OFFSEASON = 8 * DAY;        // the soonest game further off than this: the season hasn't started
const STAGGER = 2000;
const API = 'https://site.api.espn.com/apis/site/v2/sports';

const S = {leases: new Map(), boards: {}, timers: {}, fails: {}, errors: {}, slugs: {}, teamsLoading: {}, details: new Map(), refreshedAt: 0};

function endpoint(key, path, query) {
  const L = LEAGUES[key];
  return `${API}/${L.sport}/${L.league}/${path}${query ? '?' + query : ''}`;
}

function watched(now = Date.now()) {
  const out = new Set();
  for (const [id, lease] of S.leases) {
    if (lease.until <= now) S.leases.delete(id);
    else lease.leagues.forEach(key => out.add(key));
  }
  return out;
}

// How long until this league's next poll, before jitter.
function interval(board, now = Date.now()) {
  if (board.starts || board.ended) return 12 * HOUR;
  const games = board.games;
  if (games.some(g => g.state === 'in')) return 30_000;
  const soonest = Math.min(...games.filter(g => g.state === 'pre' && g.start).map(g => g.start));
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

function withSlugs(board) {
  const map = S.slugs[board.league]?.map || {};
  for (const g of board.games) for (const side of ['home', 'away']) g[side].slug = map[g[side].id] || '';
  return board;
}

async function loadTeams(key, force = false) {
  const known = S.slugs[key];
  if (S.teamsLoading[key] || (!force && known?.list && Date.now() - known.at < TEAMS_TTL)) return;
  // A team missing from a fresh list stays missing: ask again tomorrow at the earliest.
  if (force && known && Date.now() - known.at < DAY) return;
  S.teamsLoading[key] = true;
  try {
    const r = await fetch(endpoint(key, 'teams', 'limit=1000'), {headers: {Accept: 'application/json'}});
    if (!r.ok) throw new Error(`The scores service answered ${r.status}`);
    const json = await r.json();
    S.slugs[key] = {at: Date.now(), map: normalizeTeams(json), list: PRO.has(key) ? teamList(json) : []};
    save('slugs:' + key, S.slugs[key]);
    if (S.boards[key]) { withSlugs(S.boards[key]); publish(); }
  } catch (error) {
    console.warn(`${key} teams: ${error.message}`);
  } finally {
    S.teamsLoading[key] = false;
  }
}

async function poll(key) {
  S.timers[key] = 0;
  if (!watched().has(key)) { publish(); return; } // nobody is looking: stop until a view asks again
  try {
    const L = LEAGUES[key];
    const r = await fetch(endpoint(key, 'scoreboard', L.query), {headers: {Accept: 'application/json'}});
    if (!r.ok) throw Object.assign(new Error(`The scores service answered ${r.status}`), {status: r.status, retry: r.headers.get('retry-after')});
    const board = normalizeScoreboard(await r.json(), key);
    const now = Date.now();
    const soonest = Math.min(...board.games.map(g => g.start || Infinity));
    board.starts = board.games.length && board.games.every(g => g.state === 'pre') && soonest - now > OFFSEASON ? soonest : null;
    // Between seasons ESPN answers with the last final, weeks old: that isn't today's score.
    const newest = Math.max(...board.games.map(g => g.start || 0));
    board.ended = !board.starts && board.games.length > 0 && board.games.every(g => g.state === 'post')
      && ((board.seasonEnd != null && board.seasonEnd < now) || now - newest > OFFSEASON);
    board.at = now;
    withSlugs(board);
    S.boards[key] = board;
    S.fails[key] = 0;
    delete S.errors[key];
    save('board:' + key, board);
    publish();
    if (board.games.some(g => (g.home.id && !g.home.slug) || (g.away.id && !g.away.slug))) loadTeams(key, Boolean(S.slugs[key]?.list));
    else loadTeams(key); // at most weekly: the names favorites are picked from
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
  const leagues = [...watched()];
  const games = [], seasons = {}, errors = {}, teams = {};
  let updated = 0;
  for (const key of leagues) {
    const board = S.boards[key];
    if (S.errors[key]) errors[key] = S.errors[key];
    if (S.slugs[key]?.list?.length) teams[key] = S.slugs[key].list;
    if (!board) continue;
    updated = Math.max(updated, board.at || 0);
    if (board.starts) seasons[key] = {starts: board.starts};
    else if (board.ended) seasons[key] = {ended: true};
    else games.push(...board.games);
  }
  dashledge.emit({leagues, games, seasons, errors, updated, teams});
}

function save(key, value) {
  try { dashledge.storage.set(key, value); } catch (error) { console.warn(`storage: ${error.message}`); }
}
function restore() {
  for (const key of Object.keys(LEAGUES)) {
    const board = dashledge.storage.get('board:' + key), slugs = dashledge.storage.get('slugs:' + key);
    if (slugs && typeof slugs === 'object' && slugs.map) S.slugs[key] = slugs;
    // Scores from earlier today show at once; older ones would mislead.
    if (board && Array.isArray(board.games) && Date.now() - board.at < 12 * HOUR) S.boards[key] = board;
  }
}

// ── Commands ────────────────────────────────────────────────────────────────────────
// watch: a view's leagues, renewed every two minutes. The connector serves every
// placement, and settings reach only views, so this is how it learns what to fetch.
dashledge.onCommand('watch', (args = {}) => {
  const id = text(String(args.id ?? ''), 40);
  if (!id) throw new Error('watch needs an id');
  const leagues = (Array.isArray(args.leagues) ? args.leagues : []).filter(key => LEAGUES[key]);
  const before = [...watched()].sort().join();
  if (leagues.length) S.leases.set(id, {leagues, until: Date.now() + LEASE});
  else S.leases.delete(id);
  start();
  if ([...watched()].sort().join() !== before) publish();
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
  if (!LEAGUES[key] || !/^\d{1,16}$/.test(event || '')) throw new Error('Not a game');
  const id = `${key}:${event}`;
  const cached = S.details.get(id);
  const live = S.boards[key]?.games.find(g => g.id === id)?.state === 'in';
  if (cached && Date.now() - cached.at < (live ? 25_000 : 10 * MIN)) return cached.data;
  const r = await fetch(endpoint(key, 'summary', 'event=' + event), {headers: {Accept: 'application/json'}});
  if (!r.ok) throw new Error(`The scores service answered ${r.status}`);
  const data = normalizeSummary(await r.json(), key);
  S.details.delete(id);
  S.details.set(id, {at: Date.now(), data});
  while (S.details.size > 12) S.details.delete(S.details.keys().next().value);
  return data;
});

restore();
publish();
