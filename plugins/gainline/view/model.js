// Gainline's view logic, free of the DOM so the tests can run it: which matches a placement
// shows and in what order, the featured match, sin-bin countdowns and the layout tier.
(function () {
  const COMPETITIONS = {
    'six-nations': {label: 'Six Nations', fav: 'favNations'},
    'rugby-championship': {label: 'Rugby Championship', fav: 'favNations'},
    'world-cup': {label: 'Rugby World Cup'},
    tests: {label: 'Test matches'},
    premiership: {label: 'Premiership', fav: 'favPrem'},
    urc: {label: 'URC', fav: 'favUrc'},
    'top-14': {label: 'Top 14', fav: 'favTop14'},
    'super-rugby': {label: 'Super Rugby Pacific', fav: 'favSuper'},
    'champions-cup': {label: 'Champions Cup'},
    'challenge-cup': {label: 'Challenge Cup'},
    nrl: {label: 'NRL', fav: 'favNrl'},
  };
  const ALL = Object.keys(COMPETITIONS);
  const FAVS = [...new Set(ALL.map(k => COMPETITIONS[k].fav).filter(Boolean))];
  const LOOKS = ['chalk', 'clubhouse', 'programme'];
  const DEFAULTS = {competitions: ['six-nations', 'premiership', 'urc', 'nrl'], look: 'chalk', finals: true, followOnly: false};

  // This placement's competitions, in the manifest's order. `["*"]` is every one.
  function competitionsOf(settings) {
    const list = Array.isArray(settings?.competitions) ? settings.competitions : DEFAULTS.competitions;
    return list.includes('*') ? ALL : ALL.filter(key => list.includes(key));
  }
  const lookOf = settings => (LOOKS.includes(settings?.look) ? settings.look : 'chalk');

  // Followed teams from every Teams to follow list. A team has one ESPN ID everywhere.
  function followed(settings) {
    const out = new Set();
    for (const fav of FAVS) for (const v of Array.isArray(settings?.[fav]) ? settings[fav] : []) if (/^\d{1,12}$/.test(String(v))) out.add(String(v));
    return out;
  }

  // Live first (followed teams' first), then the ones to come by kick-off, then results,
  // latest first. Off (postponed) matches sit with the ones to come.
  const rank = m => (m.state === 'in' ? 0 : m.state === 'pre' || m.phase === 'off' ? 1 : 2);
  function order(matches) {
    return [...matches].sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? (b.fav ? 1 : 0) - (a.fav ? 1 : 0) : 0)
      || (rank(a) === 2 ? (b.start || 0) - (a.start || 0) : (a.start || 0) - (b.start || 0)) || String(a.id).localeCompare(String(b.id)));
  }

  // Results stay this long after kick-off. ESPN's default board can still hold a competition's
  // last round months later (the Six Nations' March matches, in December), and those must
  // never pass for current.
  const RESULTS_FOR = 48 * 3_600_000;
  const fresh = (m, now) => m.state !== 'post' || !m.start || now - m.start < RESULTS_FOR;

  // What this placement shows of the connector's data: its competitions, recent results unless
  // it turned them off, and only followed teams' matches when it asked for that.
  function shown(raw, settings, now = Date.now()) {
    if (!raw) return null;
    const mine = competitionsOf(settings);
    const favs = followed(settings);
    const mark = m => ({...m, home: {...m.home, fav: favs.has(m.home.id)}, away: {...m.away, fav: favs.has(m.away.id)}, fav: favs.has(m.home.id) || favs.has(m.away.id)});
    const current = (raw.matches || []).filter(m => mine.includes(m.comp) && fresh(m, now));
    const all = current.filter(m => settings?.finals !== false || m.state !== 'post' || m.phase === 'off').map(mark);
    const onlyFavs = settings?.followOnly === true && favs.size > 0;
    const matches = order(onlyFavs ? all.filter(m => m.fav) : all);
    const breaks = Object.fromEntries(Object.entries(raw.breaks || {}).filter(([key]) => mine.includes(key)));
    const failing = Object.keys(raw.errors || {}).filter(key => mine.includes(key));
    // Polled, answering, with nothing current and no date to come back: between seasons, as
    // when ESPN hasn't published next season's fixtures yet.
    const between = mine.filter(key => (raw.competitions || []).includes(key) && !failing.includes(key) && !breaks[key] && !current.some(m => m.comp === key));
    // Until the connector has polled every competition this placement asked for, it's loading.
    const ready = mine.every(key => (raw.competitions || []).includes(key)) && Boolean(raw.updated || matches.length);
    return {matches, breaks, between, failing, competitions: mine, favs, ready, updated: raw.updated || 0, hidden: matches.length < all.length, tables: raw.tables || {}};
  }

  // The match the hero shows: a followed live match, any live match, the next to come within
  // a day (followed first), else the latest result.
  function featured(matches, now) {
    const live = matches.filter(m => m.state === 'in');
    if (live.length) return live.find(m => m.fav) || live[0];
    const soon = matches.filter(m => m.state === 'pre' && m.phase !== 'off' && m.start && m.start - now < 24 * 3_600_000);
    if (soon.length) return soon.find(m => m.fav) || soon[0];
    const done = matches.filter(m => m.state === 'post' && m.phase !== 'off');
    if (done.length) return done.find(m => m.fav) || done[0];
    return matches[0] || null;
  }

  // Matches by competition, in the order the list gives them; the featured match leaves the list
  // when the hero shows it.
  function groups(matches, skip) {
    const out = new Map();
    for (const m of matches) {
      if (skip && m.id === skip) continue;
      if (!out.has(m.comp)) out.set(m.comp, []);
      out.get(m.comp).push(m);
    }
    return [...out];
  }

  // A sin-bin's countdown at the match minute: minutes gone (of ten) and when he's back.
  function sinBin(bin, minute) {
    const gone = Math.max(0, Math.min(10, (minute ?? bin.from) - bin.from));
    return {gone, left: 10 - gone, back: bin.back};
  }

  // The layout for a placement of w × h reference pixels:
  //   edge   the whole Edge: the match, the round and the table side by side;
  //   wide   a big split: the match and the round;
  //   tile   the match, its field and the next two matches;
  //   column a tall narrow placement: the match over as many rows as fit;
  //   band   a wide strip: the score line and the round beside it;
  //   strip  the score line alone;
  //   tiny   abbreviations and the score.
  function tier(w, h) {
    if (w >= 1900 && h >= 480) return 'edge';
    if (w >= 1100 && h >= 420) return 'wide';
    if (w >= 1100) return 'band';
    if (h >= 400 && w >= 480) return 'tile';
    if (h >= 500) return 'column';
    if (w >= 520 && h >= 180) return 'strip';
    return 'tiny';
  }

  // Points a side scored, by kind, for the tally line. League's drop goals are field goals.
  const tallyLabels = code => (code === 'league' ? {T: 'T', C: 'G', P: 'PG', D: 'FG'} : {T: 'T', C: 'C', P: 'P', D: 'DG'});

  // "Exeter Chiefs" stays; "Bath Rugby" → "Bath"; in a narrow place, very long names fall back to
  // ESPN's abbreviation.
  function nameOf(t, room = 'wide') {
    const name = String(t?.short || t?.name || t?.abbr || '').replace(/\s+Rugby$/, '');
    if (room === 'narrow') return name.length > 20 ? (t?.abbr || name.slice(0, 18)) : name;
    return name;
  }

  // Kick-off in the viewer's own zone: "15:00" today, "Fri 19:45" this week, "4 Dec" further.
  function kickoff(start, now, locale) {
    if (!start) return 'TBC';
    const d = new Date(start), n = new Date(now);
    const time = d.toLocaleTimeString(locale, {hour: 'numeric', minute: '2-digit'});
    if (d.toDateString() === n.toDateString()) return time;
    if (start - now < 6 * 24 * 3_600_000 && start > now) return d.toLocaleDateString(locale, {weekday: 'short'}) + ' ' + time;
    return d.toLocaleDateString(locale, {day: 'numeric', month: 'short'});
  }

  // The status word for a match row.
  function statusOf(m) {
    if (m.phase === 'off') return {cls: 'off', text: m.detail || 'Off'};
    if (m.state === 'in') return {cls: 'live', text: m.phase === 'half' ? 'HT' : m.minute != null ? `${m.minute}'` : 'Live'};
    if (m.state === 'post') return {cls: 'final', text: m.detail && m.detail.length <= 4 ? m.detail : 'FT'};
    return {cls: 'pre', text: ''};
  }

  // The options each Teams to follow list offers, from the connector's team lists.
  function teamOptions(teams) {
    const out = {};
    for (const [fav, list] of Object.entries(teams || {})) {
      if (!FAVS.includes(fav) || !Array.isArray(list)) continue;
      out[fav] = list.filter(t => /^\d{1,12}$/.test(t?.id) && t.name).slice(0, 64).map(t => ({value: t.id, label: t.name, detail: t.abbr || ''}));
    }
    return out;
  }

  globalThis.GainlineModel = {COMPETITIONS, ALL, FAVS, LOOKS, DEFAULTS, RESULTS_FOR, competitionsOf, lookOf, followed, order, shown, featured, groups, sinBin, tier,
    tallyLabels, nameOf, kickoff, statusOf, teamOptions};
})();
