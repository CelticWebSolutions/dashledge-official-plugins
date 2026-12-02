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
function normalizeSummary(json, key) {
  const info = json?.gameInfo || {};
  const videos = safe(() => (json.videos || []).map(v => ({
    id: text(String(v.id ?? ''), 16), title: text(v.headline, 100), duration: num(v.duration),
    thumb: media(v.thumbnail), mp4: media(v.links?.source?.HD?.href || v.links?.source?.href),
    twoPoint: TWO_POINT.test(v.headline || ''),
  })).filter(v => v.title && v.thumb && v.mp4), []);
  // Twelve clips at most, in ESPN's order, but every 2-point goal makes the cut.
  const twos = videos.filter(v => v.twoPoint).length;
  let room = 12 - Math.min(twos, 12);
  const kept = videos.filter(v => v.twoPoint || room-- > 0).slice(0, 12);
  return {
    league: key,
    videos: kept,
    twoPoint: twos,
    venue: safe(() => info.venue && {name: text(info.venue.fullName, 60), city: [text(info.venue.address?.city, 40), text(info.venue.address?.state, 30)].filter(Boolean).join(', ')}, null),
    attendance: num(info.attendance) || null,
  };
}
