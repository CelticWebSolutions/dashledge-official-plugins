// Crease's view logic, kept apart from the DOM so tests can load it: which games this
// placement shows, which one is featured, how the rest are ordered, what the side panel
// holds and which whole pieces fit the frame.
(() => {
  const LEAGUES = {
    pll: {label: 'Premier Lacrosse League', short: 'PLL', fav: 'favPll'},
    nll: {label: 'National Lacrosse League', short: 'NLL', fav: 'favNll'},
    'mens-college-lacrosse': {label: "NCAA Men's Lacrosse", short: 'NCAA M', fav: 'favMcl', college: true},
    'womens-college-lacrosse': {label: "NCAA Women's Lacrosse", short: 'NCAA W', fav: 'favWcl', college: true},
  };
  const ALL = Object.keys(LEAGUES);
  const DAY = 24 * 3600_000;

  const leaguesOf = s => {
    const list = Array.isArray(s?.leagues) ? s.leagues : [];
    return list.includes('*') ? ALL : list.filter(key => ALL.includes(key));
  };
  // Teams to follow, one setting per league, each value `<league>:<team id>`.
  const followed = s => new Set(ALL.flatMap(key => (Array.isArray(s?.[LEAGUES[key].fav]) ? s[LEAGUES[key].fav] : [])
    .filter(v => typeof v === 'string' && v.startsWith(key + ':') && /^\d{1,12}$/.test(v.slice(key.length + 1)))));
  const isFav = g => Boolean(g.home.fav || g.away.fav);

  // What this placement shows of the connector's data: its leagues, results unless it turned
  // them off, and only followed teams' games when it asked for that.
  function shown(raw, settings, now) {
    if (!raw) return null;
    const mine = leaguesOf(settings);
    const favs = followed(settings);
    const mark = g => ({...g, home: {...g.home, fav: favs.has(`${g.league}:${g.home.id}`)}, away: {...g.away, fav: favs.has(`${g.league}:${g.away.id}`)}});
    const all = (raw.games || []).map(mark).filter(g => mine.includes(g.league) && (settings?.finals !== false || g.state !== 'post' || g.phase === 'off'));
    const onlyFavs = settings?.followedOnly === true && favs.size > 0;
    const games = onlyFavs ? all.filter(isFav) : all;
    const pick = obj => Object.fromEntries(Object.entries(obj || {}).filter(([key]) => mine.includes(key)));
    const offseason = pick(raw.offseason);
    // Until the connector has polled every league this placement asked for, it's loading.
    const ready = mine.length > 0 && mine.every(key => (raw.leagues || []).includes(key)) && Boolean(raw.updated || games.length);
    return {
      leagues: mine, games, favs, hidden: games.length < all.length, ready,
      offseason, failing: Object.keys(pick(raw.errors)), errors: pick(raw.errors),
      tables: pick(raw.tables), polls: pick(raw.polls), clips: pick(raw.clips), teams: pick(raw.teams),
      updated: raw.updated || 0, stale: Boolean(raw.updated && now - raw.updated > 30 * 60_000 && games.some(g => g.state === 'in')),
      resting: mine.length > 0 && mine.every(key => offseason[key]) && !games.some(g => g.state !== 'post'),
    };
  }

  // The featured game: a followed team live, any game live (best-ranked first), a followed
  // team's next game within a day, its latest result, then the soonest game, then the latest.
  function featured(games, now) {
    if (!games?.length) return null;
    const rank = g => Math.min(g.home.rank || 99, g.away.rank || 99);
    const live = games.filter(g => g.state === 'in');
    const pre = games.filter(g => g.state === 'pre' && g.phase !== 'off').sort((a, b) => (a.start || 0) - (b.start || 0));
    const post = games.filter(g => g.state === 'post' && g.phase !== 'off').sort((a, b) => (b.start || 0) - (a.start || 0));
    return live.find(isFav)
      || live.sort((a, b) => rank(a) - rank(b) || (a.start || 0) - (b.start || 0))[0]
      || pre.find(g => isFav(g) && (g.start || 0) - now < DAY)
      || post.find(g => isFav(g) && now - (g.start || 0) < DAY)
      || pre.find(g => (g.start || 0) - now < DAY)
      || post[0] || pre[0] || games[0];
  }

  // The rest: followed first, then live, upcoming by start, results newest first; ranked
  // college games ahead of unranked ones within each.
  function others(games, feature) {
    const stateRank = {in: 0, pre: 1, post: 2};
    const ranked = g => (g.home.rank || g.away.rank ? 0 : 1);
    return (games || []).filter(g => g !== feature && g.id !== feature?.id).sort((a, b) =>
      (isFav(b) - isFav(a)) || stateRank[a.state] - stateRank[b.state] || ranked(a) - ranked(b)
      || (a.state === 'post' ? (b.start || 0) - (a.start || 0) : (a.start || 0) - (b.start || 0)));
  }

  // The side panel: off, standings (a pro league), or a college poll. Automatic follows the
  // featured game's league, else the first league that has one.
  function panel(choice, view, feature) {
    if (!view || choice === 'off') return null;
    const has = key => (LEAGUES[key].college ? view.polls[key] : view.tables[key]);
    const kind = key => (LEAGUES[key].college ? 'poll' : 'table');
    const order = feature ? [feature.league, ...view.leagues.filter(k => k !== feature.league)] : view.leagues;
    const want = choice === 'standings' ? order.filter(k => !LEAGUES[k].college) : choice === 'rankings' ? order.filter(k => LEAGUES[k].college) : order;
    const key = want.find(has) || want[0];
    return key ? {league: key, kind: kind(key), data: has(key) || null} : null;
  }
  // Leagues whose panel this placement shows, for the watch lease.
  function panelLeagues(choice, leagues) {
    if (choice === 'off') return [];
    if (choice === 'standings') return leagues.filter(k => !LEAGUES[k].college).slice(0, 2);
    if (choice === 'rankings') return leagues.filter(k => LEAGUES[k].college).slice(0, 2);
    return leagues;
  }

  // "1st"… "4th", "OT", "2OT"; halftime and the breaks between quarters by name.
  const ORD = ['1st', '2nd', '3rd', '4th'];
  function periodName(period, regulation = 4) {
    if (!period) return '';
    if (period <= regulation) return ORD[period - 1] || `${period}th`;
    const ot = period - regulation;
    return ot === 1 ? 'OT' : `${ot}OT`;
  }
  function periodLabel(g) {
    if (!g) return '';
    if (g.phase === 'half') return 'Halftime';
    if (g.phase === 'break') return `End of ${periodName(g.period, g.regulation)}`;
    if (g.phase === 'final') return g.period > (g.regulation || 4) ? `Final/${periodName(g.period, g.regulation)}` : 'Final';
    if (g.phase === 'off') return g.detail || 'Postponed';
    if (g.state === 'in') return periodName(g.period, g.regulation) + (g.period <= (g.regulation || 4) ? ' quarter' : '');
    return '';
  }

  // Which whole pieces fit, from the frame's size in reference pixels (CSS pixels over the
  // display scale). Small frames leave pieces out; they never shrink the score.
  function tier(w, h) {
    if (w >= 1800 && h >= 500) return 'edge';     // featured, cards, panel, clips
    if (w >= 1000 && h >= 420) return 'wide';     // featured and cards
    if (w >= 560 && h >= 420) return 'tall';      // featured over a few cards
    if (w >= 520 && h >= 220) return 'strip';     // featured alone
    return 'tiny';                                // one line of score
  }
  const PIECES = {
    edge: {cards: 6, panel: true, clips: true, lines: true},
    wide: {cards: 4, panel: false, clips: false, lines: true},
    tall: {cards: 2, panel: false, clips: false, lines: false},
    strip: {cards: 0, panel: false, clips: false, lines: false},
    tiny: {cards: 0, panel: false, clips: false, lines: false},
  };

  // A resting league's line: when it's back (if ESPN's calendar knows) and its best team.
  function restingLine(view, key, now) {
    const off = view?.offseason?.[key];
    if (!off) return null;
    const poll = view.polls?.[key];
    const last = (view.games || []).filter(g => g.league === key && g.final).sort((a, b) => (b.start || 0) - (a.start || 0))[0];
    return {
      league: key, label: LEAGUES[key].label, short: LEAGUES[key].short,
      back: off.back && off.back > now ? off.back : null,
      top: poll?.rows?.[0] || null, pollName: poll?.name || '',
      last: last || null,
    };
  }

  globalThis.CreaseModel = {LEAGUES, ALL, leaguesOf, followed, isFav, shown, featured, others, panel, panelLeagues, periodName, periodLabel, tier, PIECES, restingLine};
})();
