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

dashledge.emit({competitions: [], matches: []});
