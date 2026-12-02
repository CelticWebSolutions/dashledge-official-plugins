// Lights Out view model: what each pane shows, with no DOM, so tests run it in Node.
// view.js draws it. Every function that depends on the time takes `now`.
(function (root) {
  const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

  // Team colours: OpenF1's `team_colour` for 2026 (api.openf1.org/v1/drivers, recorded
  // 2026-12-01), keyed by Jolpica's constructorId. Short names as F1's graphics show them.
  const TEAMS = {
    mercedes: ['#00D7B6', 'Mercedes'],
    ferrari: ['#ED1131', 'Ferrari'],
    red_bull: ['#4781D7', 'Red Bull Racing'],
    mclaren: ['#F47600', 'McLaren'],
    rb: ['#6C98FF', 'Racing Bulls'],
    alpine: ['#00A1E8', 'Alpine'],
    haas: ['#9C9FA2', 'Haas'],
    audi: ['#F50537', 'Audi'],
    sauber: ['#01C00E', 'Kick Sauber'],
    williams: ['#1868DB', 'Williams'],
    aston_martin: ['#229971', 'Aston Martin'],
    cadillac: ['#909090', 'Cadillac'],
  };
  const NEUTRAL = '#8A8A94';
  const teamColor = team => TEAMS[team]?.[0] || NEUTRAL;
  const teamName = (team, fallback) => TEAMS[team]?.[1] || String(fallback || '').replace(/ F1 Team$/, '') || '';

  const SESSION = {fp1: 'Practice 1', fp2: 'Practice 2', fp3: 'Practice 3', sq: 'Sprint Qualifying', sprint: 'Sprint', qual: 'Qualifying', race: 'Race'};
  const SHORT = {fp1: 'FP1', fp2: 'FP2', fp3: 'FP3', sq: 'SQ', sprint: 'Sprint', qual: 'Quali', race: 'Race'};
  const LENGTH = {fp1: 60, fp2: 60, fp3: 60, sq: 45, sprint: 60, qual: 60, race: 120};
  const endOf = s => s.at + (LENGTH[s.kind] || 60) * MIN;
  // The race's week: from four days before its first session, the weekend view leads.
  const RACE_WEEK = 4 * DAY;
  // Results stay first for a day and a half after the race.
  const AFTERGLOW = 36 * HOUR;

  function settings(values) {
    return {
      appearance: ['light', 'dark'].includes(values?.appearance) ? values.appearance : 'auto',
      tv: values?.tv !== false,
      spoilers: values?.spoilers === true,
    };
  }
  function mode(prefs, theme) {
    if (prefs?.appearance === 'light' || prefs?.appearance === 'dark') return prefs.appearance;
    return theme?.mode === 'light' ? 'light' : 'dark';
  }

  // The race to show: the one under way or next, else the season's last.
  function targetRace(calendar, now) {
    const races = calendar?.races || [];
    return races.find(r => endOf(r.sessions.at(-1)) + 12 * HOUR > now) || races.at(-1) || null;
  }

  // The weekend's sessions from Jolpica's calendar, with ESPN's state and channels where
  // ESPN's weekend is the same one (each session within two hours of Jolpica's time).
  function weekend(data, now) {
    const race = targetRace(data?.calendar, now);
    if (!race) return null;
    const espn = data?.weekend?.sessions || [];
    const sessions = race.sessions.map(s => {
      const e = espn.find(x => x.kind === s.kind && Math.abs(x.at - s.at) < 2 * HOUR);
      const at = e ? e.at : s.at;
      const end = endOf({kind: s.kind, at});
      // ESPN's word when it has one, but a session past its start and not over is under way
      // even if ESPN's last reply (late, or stale) still calls it scheduled.
      const live = e ? e.state === 'in' || (e.state === 'pre' && at <= now && now < end) : at <= now && now < end;
      const done = e ? e.state === 'post' || (e.state !== 'in' && end <= now) : end <= now;
      return {kind: s.kind, name: SESSION[s.kind], short: SHORT[s.kind], at, end, tbc: Boolean(s.tbc) && !e,
        live, done: done && !live, tv: e?.tv || [], detail: e?.state === 'in' ? e.detail : '', order: e?.order || []};
    });
    const next = sessions.find(s => !s.done && !s.live) || null;
    for (const s of sessions) s.status = s.live ? 'live' : s.done ? 'done' : s === next ? 'next' : 'later';
    return {
      round: race.round, rounds: data.calendar.races.length, season: data.calendar.season,
      name: race.name, circuit: race.circuit, locality: race.locality, country: race.country,
      sessions, next, live: sessions.find(s => s.live) || null,
      starts: sessions[0].at, ends: sessions.at(-1).end,
    };
  }

  // What the placement leads with.
  //  connecting: nothing yet; unavailable: nothing and a source failing;
  //  live: a session running; weekend: the race's week; results: just after a race;
  //  far: the next race is more than a few days off; offseason: the season is over.
  function phase(data, now) {
    const w = weekend(data, now);
    if (!w) {
      const failing = Object.keys(data?.errors || {}).length > 0;
      return failing ? 'unavailable' : 'connecting';
    }
    if (w.live) return 'live';
    const seasonOver = w.sessions.every(s => s.done) && w.round === w.rounds;
    if (seasonOver) return now - w.ends < AFTERGLOW ? 'results' : 'offseason';
    const last = data.results;
    const lastRace = (data.calendar.races || []).find(r => r.round === last?.round);
    if (lastRace && now - endOf(lastRace.sessions.at(-1)) < AFTERGLOW && now < w.starts - DAY) return 'results';
    if (now >= w.starts - RACE_WEEK) return 'weekend';
    return 'far';
  }

  // The next race when the season is over: the first of next season's calendar, if out.
  function nextSeason(data) {
    const races = data?.nextSeason?.races || [];
    return races.length ? {season: data.nextSeason.season, rounds: races.length, race: races[0]} : null;
  }

  // Hours, minutes and seconds under a day; days, hours and minutes beyond.
  function countdown(target, now) {
    let s = Math.max(0, Math.floor((target - now) / 1000));
    const d = Math.floor(s / 86400); s -= d * 86400;
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60); s -= m * 60;
    const pad = n => String(n).padStart(2, '0');
    return d > 0
      ? {units: [[String(d), d === 1 ? 'Day' : 'Days'], [pad(h), 'Hrs'], [pad(m), 'Min']], days: d}
      : {units: [[pad(h), 'Hrs'], [pad(m), 'Min'], [pad(s), 'Sec']], days: 0};
  }
  const daysUntil = (at, now) => Math.max(0, Math.ceil((at - now) / DAY));

  // A race or sprint classification, as the timing tower shows it.
  const CLASSIFIED = /^\d+$/;
  const OUT = {R: 'DNF', D: 'DSQ', E: 'DSQ', W: 'DNS', N: 'NC', F: 'DNQ'};
  function raceRows(results) {
    const rows = results?.rows || [];
    const leadLaps = rows[0]?.laps ?? null;
    return rows.map((r, i) => {
      const classified = CLASSIFIED.test(r.pos);
      const behind = leadLaps != null && r.laps != null ? leadLaps - r.laps : 0;
      let gap;
      if (!classified) gap = OUT[r.pos] || 'DNF';
      else if (i === 0) gap = r.time || 'Winner';
      else if (behind > 0) gap = `+${behind} ${behind === 1 ? 'Lap' : 'Laps'}`;
      else gap = r.time || r.status || '';
      return {
        pos: classified ? r.pos : (OUT[r.pos] ? r.pos : 'R'), code: r.code, first: r.first, last: r.last, id: r.id,
        team: r.team, teamName: teamName(r.team, r.teamName), color: teamColor(r.team),
        gap, leader: i === 0 && classified, out: !classified, points: r.points || 0,
        fastest: Boolean(r.fastest), fastestTime: r.fastestTime || '', grid: r.grid, laps: r.laps,
      };
    });
  }

  const toMs = t => {
    const m = /^(?:(\d+):)?(\d+)\.(\d{3})$/.exec(t || '');
    return m ? ((+m[1] || 0) * 60 + +m[2]) * 1000 + +m[3] : NaN;
  };
  const fmtGap = ms => '+' + (ms / 1000).toFixed(3);

  // Qualifying: each driver's times, their best, the gap to pole for those who reached
  // Q3, and in which part the rest went out. Untimed (Jolpica not caught up): order only.
  function qualiRows(q) {
    const rows = q?.rows || [];
    const pole = toMs(rows[0]?.q3 || rows[0]?.q2 || rows[0]?.q1);
    return rows.map((r, i) => {
      const best = r.q3 || r.q2 || r.q1 || '';
      const reached = r.q3 ? 'q3' : r.q2 ? 'q2' : r.q1 ? 'q1' : '';
      const gap = i === 0 ? '' : reached === 'q3' && Number.isFinite(pole) ? fmtGap(toMs(best) - pole) : '';
      return {
        pos: r.pos, code: r.code, first: r.first, last: r.last, id: r.id, team: r.team, teamName: teamName(r.team, r.teamName),
        color: teamColor(r.team), q1: r.q1 || '', q2: r.q2 || '', q3: r.q3 || '', best, reached, gap, pole: i === 0,
      };
    });
  }
  // Who went out in Q1 and Q2, from the times.
  function knockedOut(rows) {
    return {q2: rows.filter(r => r.reached === 'q2'), q1: rows.filter(r => r.reached === 'q1')};
  }

  // The drivers who gained the most places from the grid, among the finishers.
  function placesGained(rows, n = 3) {
    return rows.filter(r => !r.out && r.grid > 0)
      .map(r => ({...r, gained: r.grid - Number(r.pos)}))
      .filter(r => r.gained > 0)
      .sort((a, b) => b.gained - a.gained || Number(a.pos) - Number(b.pos))
      .slice(0, n);
  }

  function driverRows(drivers) {
    const rows = drivers?.rows || [];
    const lead = Math.max(1, rows[0]?.points || 0);
    return rows.map(r => ({...r, teamName: teamName(r.team, r.teamName), color: teamColor(r.team), share: Math.max(0, Math.min(1, (r.points || 0) / lead))}));
  }
  function teamRows(teams) {
    const rows = teams?.rows || [];
    const lead = Math.max(1, rows[0]?.points || 0);
    return rows.map(r => ({...r, name: teamName(r.team, r.teamName), color: teamColor(r.team), share: Math.max(0, Math.min(1, (r.points || 0) / lead))}));
  }

  // A running session's order from ESPN, joined to teams by the connector.
  function liveRows(session) {
    return (session?.order || []).map((r, i) => ({
      pos: String(r.order ?? i + 1), code: r.code, first: r.first, last: r.last, id: r.id, name: r.name,
      team: r.team, teamName: teamName(r.team, r.teamName), color: teamColor(r.team),
    }));
  }

  // Older than this while a source fails, the data shows its age.
  function stale(data, now) {
    const failing = Object.keys(data?.errors || {});
    if (!failing.length || !data?.updated) return null;
    return {since: data.updated, minutes: Math.max(0, Math.round((now - data.updated) / MIN)), sources: failing};
  }

  // What spoiler-free covers, by round: a tap on it reveals that round until the next.
  function spoilerKey(data) {
    return ['results', 'qualifying', 'sprint', 'drivers', 'teams'].map(k => `${k}:${data?.[k]?.season || ''}/${data?.[k]?.round || ''}`).join('|');
  }

  root.LightsOutModel = {
    TEAMS, SESSION, teamColor, teamName, settings, mode, targetRace, weekend, phase, nextSeason, countdown, daysUntil,
    raceRows, qualiRows, knockedOut, placesGained, driverRows, teamRows, liveRows, stale, spoilerKey, toMs,
  };
})(typeof window === 'undefined' ? globalThis : window);
