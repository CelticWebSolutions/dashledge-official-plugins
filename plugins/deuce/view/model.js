// Deuce's view model: pure functions from the connector's data and a placement's settings to
// what each look draws. No DOM here, so tests/deuce-model.test.mjs can run it.
(function (root) {
  const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
  const TOURS = ['atp', 'wta'];
  // The courts a tournament puts its biggest matches on: they lead the order of play.
  const SHOW_COURTS = /^(Centre Court|Center Court|Arthur Ashe|Philippe-Chatrier|Rod Laver|Central|Stadium 1|Court Central|Manolo Santana|Campo Centrale|Court Rainier)/i;
  const SECOND_COURTS = /^(No\. 1 Court|Louis Armstrong|Suzanne-Lenglen|Margaret Court|Stadium 2|Grandstand|Court 1\b|John Cain)/i;
  const SURFACES = ['hard', 'clay', 'grass', 'indoor'];

  const list = v => (Array.isArray(v) ? v : []);
  const live = m => m.phase === 'live' || m.phase === 'paused';
  const done = m => m.phase === 'final' || m.phase === 'ret' || m.phase === 'wo';

  function settingsOf(s = {}) {
    const tours = list(s.tours).includes('*') ? TOURS : list(s.tours).filter(t => TOURS.includes(t));
    return {
      look: ['centre', 'board', 'sheet'].includes(s.look) ? s.look : 'centre',
      tours: s.tours === undefined ? TOURS : tours,
      doubles: s.doubles === true,
      follow: new Set(list(s.follow).filter(v => typeof v === 'string')),
      followOnly: s.followOnly === true,
      results: s.results !== false,
      court: ['auto', ...SURFACES].includes(s.court) ? s.court : 'auto',
    };
  }

  // A match belongs to a placement when its tour is shown (mixed doubles with either tour).
  const tourShown = (m, tours) => (m.tour === 'Mixed' ? tours.length > 0 : tours.includes(m.tour.toLowerCase()));

  function shown(raw, settings) {
    const s = settings;
    const mark = m => ({...m, followed: m.sides.some(x => x.id && s.follow.has(x.id))});
    const all = list(raw?.matches).map(mark).filter(m => tourShown(m, s.tours)
      && (s.doubles || m.kind === 'singles')
      && (s.results || !done(m)));
    const onlyFollowed = s.followOnly && s.follow.size > 0;
    return {matches: onlyFollowed ? all.filter(m => m.followed) : all, hidden: onlyFollowed && all.some(m => !m.followed)};
  }

  // How close a live match is: the smaller the set and game gap, the closer.
  function closeness(m) {
    const sets = [0, 1].map(i => m.sets[i].filter((x, k) => k < m.sets[i].length - 1 && x.g > (m.sets[1 - i][k]?.g ?? 0)).length);
    const cur = m.sets[0].length - 1;
    const games = cur >= 0 ? Math.abs(m.sets[0][cur].g - m.sets[1][cur].g) : 0;
    return Math.abs(sets[0] - sets[1]) * 10 + games - (cur >= 2 ? 5 : 0);
  }
  const courtRank = name => (SHOW_COURTS.test(name || '') ? 0 : SECOND_COURTS.test(name || '') ? 1 : 2);

  // The match the big board shows: one the placement pinned, else a followed player's live
  // match, else the show court's, else the closest.
  function heroOf(matches, pinned) {
    const pin = pinned && matches.find(m => m.id === pinned);
    if (pin) return pin;
    const on = matches.filter(live);
    if (!on.length) return null;
    return [...on].sort((a, b) => (b.followed - a.followed) || (courtRank(a.court) - courtRank(b.court)) || (closeness(a) - closeness(b)) || (a.start - b.start))[0];
  }

  // The tournament a placement leads with: the one with live play, a Grand Slam, a followed
  // player, then the most matches.
  function leadEvent(events, matches) {
    const score = e => {
      const ms = matches.filter(m => m.event === e.id);
      return ms.filter(live).length * 1000 + (e.major ? 500 : 0) + ms.filter(m => m.followed).length * 50 + ms.length;
    };
    return [...events].sort((a, b) => score(b) - score(a) || (a.start ?? 0) - (b.start ?? 0))[0] || null;
  }

  // The stage of the tournament today: the round most of the lead tournament's remaining
  // matches play, as a heading ("Quarterfinals"). ESPN's calendar counts qualifying days, so a
  // "Day 4" from it would be wrong at a Grand Slam.
  function stageOf(matches) {
    const pool = matches.filter(m => live(m) || m.phase === 'pre');
    const from = pool.length ? pool : matches.filter(done);
    const count = new Map();
    for (const m of from) if (m.kind === 'singles' && m.round) count.set(m.round, (count.get(m.round) || 0) + 1);
    const round = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    return round.replace(/^Quarterfinal$/, 'Quarterfinals').replace(/^Semifinal$/, 'Semifinals');
  }

  // Order of play, court by court: live first, then what follows with its time, then results.
  function courtsOf(matches, now) {
    const by = new Map();
    for (const m of matches) {
      const name = m.court || 'Court to be announced';
      if (!by.has(name)) by.set(name, []);
      by.get(name).push(m);
    }
    const courts = [...by.entries()].map(([name, ms]) => ({
      name,
      live: ms.filter(live),
      next: ms.filter(m => m.phase === 'pre').sort((a, b) => a.start - b.start),
      done: ms.filter(done).sort((a, b) => b.start - a.start),
    }));
    const weight = c => (c.live.some(m => m.followed) || c.next.some(m => m.followed) ? -100 : 0) + courtRank(c.name) * 10 - Math.min(9, c.live.length * 3 + c.next.length);
    return courts.filter(c => c.live.length || c.next.length || c.done.some(m => now - m.start < DAY))
      .sort((a, b) => weight(a) - weight(b) || a.name.localeCompare(b.name, undefined, {numeric: true}));
  }

  // A side's score cells: games per set with the loser's tiebreak points, and which set is on.
  function rows(m) {
    const current = live(m) ? m.sets[0].length - 1 : -1;
    return m.sides.map((side, i) => ({
      side,
      sets: m.sets[i].map((x, k) => ({g: x.g, tb: x.tb, won: x.g > (m.sets[1 - i][k]?.g ?? 0) || x.won, current: k === current})),
      point: m.point ? (m.point[i] === 'A' ? 'AD' : m.point[i]) : null,
      serving: m.server === i,
      winner: m.winner === i,
    }));
  }

  function statusOf(m) {
    if (m.phase === 'ret') return 'ret.';
    if (m.phase === 'wo') return 'w/o';
    if (m.phase === 'final') return 'Final';
    if (m.phase === 'paused') return m.detail || 'Suspended';
    if (m.phase === 'live') return 'Live';
    if (m.phase === 'off') return m.detail || 'Cancelled';
    return '';
  }

  // A result line, winner first: "6-4 7-6⁴ 6-3".
  function scoreLine(m) {
    const w = m.winner >= 0 ? m.winner : 0, l = 1 - w;
    return m.sets[w].map((x, k) => {
      const y = m.sets[l][k] || {g: 0};
      const tb = x.tb ?? y.tb;
      return `${x.g}-${y.g}${tb != null ? `(${tb})` : ''}`;
    }).join(' ');
  }

  // Players to follow: who's on now, who's next and when, who's through.
  function followingOf(matches) {
    const out = [];
    const seen = new Set();
    const order = m => (live(m) ? 0 : m.phase === 'pre' ? 1 : 2);
    for (const m of [...matches].filter(x => x.followed).sort((a, b) => order(a) - order(b) || a.start - b.start)) {
      for (const [i, s] of m.sides.entries()) {
        if (!s.id || seen.has(s.id) || !m.followedIds?.has?.(s.id)) continue;
        seen.add(s.id);
        out.push({id: s.id, name: s.full, short: s.name, match: m.id,
          state: live(m) ? 'live' : m.phase === 'pre' ? 'next' : m.winner === i ? 'won' : m.winner >= 0 ? 'lost' : 'done',
          start: m.start, court: m.court, round: m.round});
      }
    }
    return out;
  }

  // Between events: the tour's next tournament, its dates and the defending champion.
  function nextOf(events, now, tours) {
    const ahead = events.filter(e => e.start != null && e.start > now).sort((a, b) => a.start - b.start);
    const e = ahead[0];
    if (!e) return null;
    const champions = list(e.champions).filter(c => c.tour === 'Mixed' || tours.includes(c.tour.toLowerCase()));
    return {id: e.id, name: e.name.replace(/\s+presented by .*$/i, '').replace(/\s+powered by .*$/i, ''), place: e.place, start: e.start, end: e.end,
      surface: e.surface, days: Math.max(0, Math.floor((e.start - now) / DAY)), champions, major: e.major};
  }

  // Everything a look needs. `pinned` is the match the user tapped, if any.
  function build(raw, rawSettings, now = Date.now(), pinned = null) {
    const settings = settingsOf(rawSettings);
    const base = {settings, look: settings.look};
    if (!settings.tours.length) return {...base, state: 'choose'};
    if (!raw) return {...base, state: 'loading'};
    const failing = Object.keys(raw.errors || {}).filter(t => settings.tours.includes(t));
    const ready = settings.tours.every(t => list(raw.tours).includes(t)) && (raw.updated || failing.length);
    if (!ready) return {...base, state: 'loading'};
    const {matches, hidden} = shown(raw, settings);
    for (const m of matches) m.followedIds = new Set(m.sides.map(s => s.id).filter(x => settings.follow.has(x)));
    const events = list(raw.events).filter(e => list(e.tours).some(t => settings.tours.includes(t)));
    const running = events.filter(e => matches.some(m => m.event === e.id));
    const event = leadEvent(running, matches);
    const surface = settings.court !== 'auto' ? settings.court : (event?.surface || nextOf(events, now, settings.tours)?.surface || 'hard');
    const stale = Boolean(raw.updated) && (failing.length > 0 || now - raw.updated > (matches.some(live) ? 10 * MIN : 3 * HOUR));
    const error = failing.length ? raw.errors[failing[0]] : null;
    if (!matches.length) {
      if (error && !raw.updated) return {...base, state: 'error', error, surface};
      if (hidden) return {...base, state: 'empty', hidden, surface, stale, error};
      const next = nextOf(events, now, settings.tours);
      return {...base, state: next ? 'between' : 'empty', next, surface, stale, error, hidden};
    }
    const hero = heroOf(matches, pinned);
    const own = event ? matches.filter(m => m.event === event.id) : matches;
    const others = running.filter(e => e !== event).map(e => ({id: e.id, name: e.short || e.name, live: matches.filter(m => m.event === e.id && live(m)).length}));
    return {
      ...base,
      state: matches.some(live) ? 'live' : 'today',
      stale, error, hidden, surface,
      event: event && {id: event.id, name: event.short || event.name, place: event.place, start: event.start, end: event.end, major: event.major, stage: stageOf(own)},
      others,
      hero,
      live: [...matches.filter(live)].sort((a, b) => (b.followed - a.followed) || courtRank(a.court) - courtRank(b.court) || closeness(a) - closeness(b)),
      courts: courtsOf(own, now),
      results: settings.results ? matches.filter(m => done(m) && now - m.start < DAY + 12 * HOUR).sort((a, b) => b.start - a.start) : [],
      upcoming: matches.filter(m => m.phase === 'pre').sort((a, b) => a.start - b.start),
      following: followingOf(matches),
      next: nextOf(events, now, settings.tours),
    };
  }

  // Players to offer for Players to follow: seeds first, everyone followed kept, at most 64.
  function followOptions(players, followed = []) {
    const keep = new Set(followed);
    const sorted = [...list(players)].sort((a, b) => (keep.has(b.id) - keep.has(a.id)) || (a.seed ?? 999) - (b.seed ?? 999) || a.name.localeCompare(b.name));
    return sorted.slice(0, 64).map(p => ({value: p.id, label: p.name, detail: [p.tour, p.seed ? `seed ${p.seed}` : ''].filter(Boolean).join(' · ')}));
  }

  root.DeuceModel = {build, settingsOf, shown, heroOf, rows, statusOf, scoreLine, courtsOf, stageOf, nextOf, followOptions, live, done, SURFACES};
})(typeof window !== 'undefined' ? window : globalThis);
