// Scores view. Lays out by the frame's real size, not by preset: a one-row strip, a stage
// with spotlight games over a rail, a tall column, or a small tile.
(() => {
  const D = window.Dashledge;
  const app = document.getElementById('app');
  const LEAGUE = {
    nfl: {label: 'NFL', logo: 'https://a.espncdn.com/i/teamlogos/leagues/500/nfl.png', periods: 4, unit: 'Q'},
    nba: {label: 'NBA', logo: 'https://a.espncdn.com/i/teamlogos/leagues/500/nba.png', periods: 4, unit: 'Q'},
    wnba: {label: 'WNBA', logo: 'https://a.espncdn.com/i/teamlogos/leagues/500/wnba.png', periods: 4, unit: 'Q'},
    mlb: {label: 'MLB', logo: 'https://a.espncdn.com/i/teamlogos/leagues/500/mlb.png', periods: 9, unit: 'inning'},
    nhl: {label: 'NHL', logo: 'https://a.espncdn.com/i/teamlogos/leagues/500/nhl.png', periods: 3, unit: 'P'},
    cfb: {label: 'NCAAF', logo: '', periods: 4, unit: 'Q'},
    cbb: {label: 'NCAAM', logo: '', periods: 2, unit: 'H'},
    wcbb: {label: 'NCAAW', logo: '', periods: 4, unit: 'Q'},
  };
  const dev = window.__SCORES_DEV || {};
  const state = {data: null, raw: null, error: null, paused: dev.paused === true, spot: 0, mode: '', w: 0, h: 0, seen: new Map(), now: () => Date.now(),
    settings: {leagues: ['nfl', 'nba', 'nhl', 'mlb'], college: 'ranked', finals: true, favoritesOnly: false}};
  const ALL = ['nfl', 'nba', 'wnba', 'nhl', 'mlb', 'cfb', 'cbb', 'wcbb'];
  const COLLEGE = new Set(['cfb', 'cbb', 'wcbb']);
  LEAGUE.fav = {label: 'Favorites'}; // the group a placement's favorite teams' games lead with

  // ── This placement's choices ──────────────────────────────────────────────────────
  const leaguesOf = s => {
    const list = Array.isArray(s?.leagues) ? s.leagues : [];
    return list.includes('*') ? ALL : list.filter(key => ALL.includes(key));
  };
  // Favorite teams, one setting per league (favNfl, favNba…), each value `<league>:<team id>`.
  const favSetting = key => 'fav' + key[0].toUpperCase() + key.slice(1);
  const favoritesOf = s => new Set(ALL.flatMap(key => (Array.isArray(s?.[favSetting(key)]) ? s[favSetting(key)] : [])
    .filter(v => typeof v === 'string' && v.startsWith(key + ':'))));
  const isFav = g => g.home.fav || g.away.fav;
  // What this placement shows of the connector's games: its leagues, college games with a
  // ranked team unless it asked for all, and finals unless it turned them off. A favorite
  // team's game always passes the college filter; "only favorites" keeps just those.
  function shown(raw) {
    if (!raw) return null;
    const mine = leaguesOf(state.settings);
    const college = key => COLLEGE.has(key);
    const favs = favoritesOf(state.settings);
    const mark = g => {
      const fav = t => Boolean(t.id) && favs.has(`${g.league}:${t.id}`);
      return {...g, home: {...g.home, fav: fav(g.home)}, away: {...g.away, fav: fav(g.away)}};
    };
    const onlyFavs = state.settings.favoritesOnly === true && favs.size > 0;
    const all = (raw.games || []).map(mark).filter(g => mine.includes(g.league)
      && (!college(g.league) || state.settings.college === 'all' || g.home.rank || g.away.rank || isFav(g))
      && (state.settings.finals !== false || g.state !== 'post'));
    const games = onlyFavs ? all.filter(isFav) : all;
    const favoritesHid = games.length < all.length; // other games are on: say so, not "no games
    const seasons = Object.fromEntries(Object.entries(raw.seasons || {}).filter(([key]) => mine.includes(key)));
    const errors = Object.keys(raw.errors || {}).filter(key => mine.includes(key));
    // Until the connector has polled every league this placement asked for, it's loading.
    const ready = mine.every(key => (raw.leagues || []).includes(key)) && (raw.updated || games.length);
    return {...raw, games, favoritesHid, seasons, failing: errors, leagues: mine, ready: Boolean(ready)};
  }
  // A score that went up since the last update flashes on that side for a few seconds.
  function markChanges(games) {
    const now = state.now();
    for (const g of games) {
      const before = state.seen.get(g.id);
      if (before && g.state === 'in') {
        if ((g.home.score ?? 0) > (before.home ?? 0)) before.flash = {side: 'home', until: now + 8000};
        else if ((g.away.score ?? 0) > (before.away ?? 0)) before.flash = {side: 'away', until: now + 8000};
      }
      const flash = before?.flash && before.flash.until > now ? before.flash : null;
      state.seen.set(g.id, {home: g.home.score, away: g.away.score, flash});
      if (flash) g.changed = flash.side;
    }
  }
  // Offer each league's teams to its Favorite teams setting. Pro leagues: every team, from
  // the connector's weekly team list. College: the teams playing today, ranked first.
  const offered = {};
  function offerFavorites(raw) {
    if (!raw || !D.settings?.offer) return;
    for (const key of ALL) {
      let options;
      if (raw.teams?.[key]?.length) {
        options = raw.teams[key].map(t => ({value: `${key}:${t.id}`, label: t.name, detail: t.abbr}));
      } else if (COLLEGE.has(key)) {
        const teams = new Map();
        for (const g of raw.games || []) if (g.league === key) for (const t of [g.away, g.home]) if (t.id) teams.set(t.id, t);
        options = [...teams.values()].sort((a, b) => (a.rank || 99) - (b.rank || 99) || String(a.name).localeCompare(b.name)).slice(0, 64)
          .map(t => ({value: `${key}:${t.id}`, label: t.name || t.abbr, detail: t.rank ? `No. ${t.rank} · ${t.abbr}` : t.abbr}));
      }
      if (!options?.length) continue;
      const sig = JSON.stringify(options);
      if (offered[key] === sig) continue;
      offered[key] = sig;
      D.settings.offer(favSetting(key), options).catch(() => { offered[key] = ''; });
    }
  }
  // Tell the connector which leagues to fetch. A lease, renewed every two minutes while
  // this view lives; leagues nobody shows aren't fetched at all.
  const viewId = Math.random().toString(36).slice(2, 12);
  const watch = () => D.command('watch', {id: viewId, leagues: leaguesOf(state.settings)}).catch(() => {});

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1;

  // ── Text ──────────────────────────────────────────────────────────────────────────
  const ordinal = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : n % 10] || 'th');
  function liveLabel(g) {
    if (/half|end|delay|intermission|suspend/i.test(g.detail)) return g.detail.replace(/^End of /i, 'End ');
    const L = LEAGUE[g.league] || {};
    const p = g.period || 0, clock = g.clock && g.clock !== '0:00' ? ' ' + g.clock : '';
    if (g.league === 'mlb') return g.detail || ordinal(p);
    if (p > L.periods) return (p - L.periods > 1 ? (p - L.periods) + 'OT' : 'OT') + clock;
    if (L.unit === 'Q') return 'Q' + p + clock;
    if (L.unit === 'P') return ordinal(p) + clock;
    if (L.unit === 'H') return ordinal(p) + ' half' + clock;
    return g.detail;
  }
  function startLabel(g, withDay) {
    if (!g.start) return g.detail || 'TBD';
    const d = new Date(g.start), now = new Date(state.now());
    const time = d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
    const sameDay = d.toDateString() === now.toDateString();
    return sameDay || !withDay ? time : d.toLocaleDateString([], {weekday: 'short'}) + ' ' + time;
  }
  function statusOf(g) {
    if (g.state === 'in') return {cls: 'live', text: liveLabel(g)};
    if (g.state === 'post') return {cls: 'final', text: /OT|SO/.test(g.detail) ? g.detail.replace(/\s+/g, '') : 'Final'};
    if (/postponed|canceled|cancelled|delayed/i.test(g.detail)) return {cls: '', text: g.detail};
    return {cls: '', text: startLabel(g, true)};
  }
  function subOf(g) {
    const s = g.situation;
    if (g.state === 'in' && s?.down) return {text: s.down, rz: s.redZone};
    if (g.state === 'in' && s?.outs != null) return {text: `${s.outs} out${s.outs === 1 ? '' : 's'}`};
    if (g.state === 'post') return {text: ''};
    return {text: g.broadcast || ''};
  }

  // ── Pieces ────────────────────────────────────────────────────────────────────────
  // Sized by the --logo of its row; the plate holds the space until the image arrives.
  function logo(t) {
    const plate = esc((t.abbr || '?').slice(0, 4));
    return `<span class="logo" style="--tc:${t.color || '#3a4048'};--ta:${t.alt || '#ffffff'}" data-src="${esc(t.logo)}"><img alt=""><span class="plate">${plate}</span></span>`;
  }
  const star = t => (t.fav ? '<i class="fav" aria-label="favorite"></i>' : '');
  function teamRow(g, side, flash) {
    const t = g[side], other = g[side === 'home' ? 'away' : 'home'];
    const result = g.state === 'post' ? (t.winner || (t.score ?? 0) > (other.score ?? 0) ? 'won' : 'lost') : '';
    const poss = g.state === 'in' && g.situation?.possession === side ? `<i class="poss${g.situation.redZone ? ' rz' : ''}" aria-label="has the ball"></i>` : '';
    const rank = t.rank ? `<span class="rank">${t.rank}</span>` : '';
    const score = g.state === 'pre' ? '' : esc(t.score ?? '');
    return `<div class="team ${result}${flash === side ? ' flash' : ''}">${logo(t)}<span class="abbr">${rank}${esc(t.abbr)}${star(t)}${poss}</span><span class="score">${score}</span></div>`;
  }
  function card(g) {
    const st = statusOf(g), sub = subOf(g);
    const style = `--away-c:${g.away.color || '#444'};--home-c:${g.home.color || '#444'}`;
    const label = `${g.away.name} ${g.away.score ?? ''} at ${g.home.name} ${g.home.score ?? ''}, ${st.text}`;
    return `<article class="card${g.state === 'in' ? ' is-live' : ''}" style="${style}" data-game="${esc(g.id)}" role="button" tabindex="0" aria-label="${esc(label)}, show details">
      <div class="teams">${teamRow(g, 'away', g.changed)}${teamRow(g, 'home', g.changed)}</div>
      <div class="side"><span class="status ${st.cls}">${esc(st.text)}</span>${sub.text ? `<span class="sub${sub.rz ? ' rz' : ''}">${esc(sub.text)}</span>` : ''}</div>
    </article>`;
  }
  function bug(key) {
    const L = LEAGUE[key] || {label: key.toUpperCase()};
    return `<div class="bug${key === 'fav' ? ' fav-bug' : ''}" aria-hidden="true">${L.logo ? `<img data-src="${esc(L.logo)}" alt="" hidden>` : ''}${key === 'fav' ? '<i class="fav"></i>' : ''}<span>${esc(L.label)}</span></div>`;
  }
  function spot(g) {
    const st = statusOf(g), sub = subOf(g);
    const side = s => {
      const t = g[s], other = g[s === 'home' ? 'away' : 'home'];
      const poss = g.state === 'in' && g.situation?.possession === s ? `<i class="poss${g.situation.redZone ? ' rz' : ''}" aria-label="has the ball"></i>` : '';
      return `<div class="side-team ${s}">${logo(t)}<span class="abbr">${t.rank ? `<span class="rank">${t.rank}</span>` : ''}${esc(t.abbr)}${star(t)}${poss}</span><span class="name">${esc(t.location || t.short)}</span>${t.record ? `<span class="rec">${esc(t.record)}</span>` : ''}</div>`;
    };
    const result = s => g.state === 'post' && !(g[s].winner || (g[s].score ?? 0) > (g[s === 'home' ? 'away' : 'home'].score ?? 0)) ? ' lost' : '';
    const scores = g.state === 'pre'
      ? `<div class="scoreline"><span class="score" style="font-size:calc(var(--S)*.2)">${esc(startLabel(g, true))}</span></div>`
      : `<div class="scoreline"><span class="team${result('away')}${g.changed === 'away' ? ' flash' : ''}"><span class="score">${esc(g.away.score ?? 0)}</span></span><i class="dash"></i><span class="team${result('home')}${g.changed === 'home' ? ' flash' : ''}"><span class="score">${esc(g.home.score ?? 0)}</span></span></div>`;
    // Widest score's digit count: the scoreline shrinks to fit 100+ (basketball) between the teams.
    const digits = g.state === 'pre' ? 2 : Math.max(2, ...['away', 'home'].map(s => String(g[s].score ?? 0).length));
    return `<section class="spot" style="--away-c:${g.away.color || '#444'};--home-c:${g.home.color || '#444'};--dg:${digits}" data-game="${esc(g.id)}" role="button" tabindex="0" aria-label="${esc(`${g.away.name} at ${g.home.name}, ${st.text}, show details`)}">
      <span class="league-tag">${esc(LEAGUE[g.league]?.label || '')}</span>
      ${side('away')}
      <div class="middle">${scores}${g.state === 'pre' ? '' : `<span class="status ${st.cls}">${esc(st.text)}</span>`}${sub.text ? `<span class="situ${sub.rz ? ' rz' : ''}">${esc(sub.text)}</span>` : g.broadcast ? `<span class="meta">${esc(g.broadcast)}</span>` : ''}</div>
      ${side('home')}
    </section>`;
  }

  // ── Ordering ──────────────────────────────────────────────────────────────────────
  const order = ALL;
  const stateRank = {in: 0, pre: 1, post: 2};
  // By league, live games first; a favorite team's games lead in a group of their own.
  function groups(games) {
    const by = new Map();
    for (const g of games) { const key = isFav(g) ? 'fav' : g.league; by.set(key, [...(by.get(key) || []), g]); }
    const rank = key => (key === 'fav' ? -1 : order.indexOf(key));
    return [...by].sort((a, b) => rank(a[0]) - rank(b[0]))
      .map(([key, list]) => [key, list.sort((a, b) => stateRank[a.state] - stateRank[b.state] || (a.start || 0) - (b.start || 0))]);
  }
  // Late, close, live games first: what a viewer most wants on the big screen.
  function spotlight(games) {
    const heat = g => {
      if (g.state !== 'in') return -1;
      const L = LEAGUE[g.league] || {periods: 4};
      const late = Math.min(1, (g.period || 0) / L.periods);
      const margin = Math.abs((g.home.score ?? 0) - (g.away.score ?? 0));
      const close = 1 / (1 + margin / ({nba: 6, wnba: 6, cbb: 6, wcbb: 6, nfl: 7, cfb: 7}[g.league] || 1));
      return late * 2 + close * 2 + (g.situation?.redZone ? .6 : 0) + (g.changed ? .4 : 0);
    };
    // A favorite team's game comes first: live, then next up.
    const fav = (a, b) => Number(isFav(b)) - Number(isFav(a));
    const live = games.filter(g => g.state === 'in').sort((a, b) => fav(a, b) || heat(b) - heat(a));
    if (live.length) return live;
    const next = games.filter(g => g.state === 'pre').sort((a, b) => fav(a, b) || a.start - b.start);
    return next.length ? next : games.filter(g => g.state === 'post');
  }

  // ── Layout ────────────────────────────────────────────────────────────────────────
  function pickMode(w, h) {
    if (w >= 900 && h < 330) return 'strip';
    if (w >= 900) return 'stage';
    if (h >= 400) return 'column';
    if (h < 160) return 'strip';
    return 'tile';
  }
  function railHtml(list, extra = '') {
    let inner = extra;
    for (const [key, games] of groups(list)) inner += bug(key) + games.map(card).join('');
    const season = seasonNote();
    if (season) inner += season;
    return inner;
  }
  function seasonNote() {
    return Object.entries(state.data?.seasons || {}).filter(([, s]) => s?.starts || s?.ended).map(([key, s]) => {
      if (!s.starts) return `${bug(key)}<div class="season">Between seasons</div>`;
      const date = new Date(s.starts).toLocaleDateString([], {month: 'short', day: 'numeric'});
      return `${bug(key)}<div class="season">Season starts <b>${esc(date)}</b></div>`;
    }).join('');
  }
  function staleNote() {
    const d = state.data;
    if (!d) return '';
    const age = state.now() - (d.updated || 0);
    const live = (d.games || []).some(g => g.state === 'in');
    if (!state.error && !d.failing?.length && !(live && age > 3 * 60_000)) return '';
    const mins = Math.max(1, Math.round(age / 60_000));
    return `<div class="notice">Updated ${mins} min ago<button type="button" data-act="retry">Retry</button></div>`;
  }

  function render() {
    const s = scale();
    const w = innerWidth / s, h = innerHeight / s;
    const mode = pickMode(w, h);
    state.mode = mode; state.w = w; state.h = h;
    const games = state.data?.games || [];
    app.className = `scores mode-${mode}${mode === 'strip' && h < 110 ? ' micro' : ''}${mode === 'column' && w < 430 ? ' narrow' : ''}${mode === 'strip' && h >= 200 ? ' crawling' : ''}`;
    app.style.setProperty('--H', `${h * s}px`);
    if (!leaguesOf(state.settings).length) {
      app.innerHTML = `<div class="empty"><h2>Choose leagues</h2><p>Pick the leagues to follow in this placement’s settings.</p><button type="button" class="choose" data-act="settings">Choose leagues</button></div>`;
      return;
    }
    if (!state.data?.ready) {
      app.innerHTML = state.data?.failing?.length
        ? `<div class="empty"><h2>Scores aren’t loading</h2><p>Scorebug tries again on its own.</p><button type="button" class="choose" data-act="retry">Retry</button></div>`
        : `<div class="empty"><h2>Scorebug</h2><p>Loading today’s games…</p></div>`;
      return;
    }
    if (!games.length && state.data.favoritesHid) {
      app.innerHTML = `<div class="empty"><h2>None of your favorites play today</h2><p>This placement shows only your favorite teams’ games.</p><button type="button" class="choose" data-act="settings">Change favorites</button></div>`;
      return;
    }
    if (!games.length) {
      app.innerHTML = `<div class="empty"><h2>No games today</h2><p>${esc(seasonText() || 'The next slate shows up here as soon as it’s scheduled.')}</p></div>`;
      return;
    }
    const gap = Math.max(10, Math.min(18, h * .03));
    app.style.setProperty('--gap', `${gap * s}px`);
    let html = '';
    if (mode === 'strip') {
      // A tall strip gets a headline crawl over the rail instead of oversized cards.
      const crawl = h >= 200;
      const crawlH = crawl ? Math.min(64, h * .24) : 0;
      const cardH = Math.min(crawl ? 150 : 999, (h - crawlH - (crawl ? gap : 0)) * .8);
      app.style.setProperty('--card-h', `${cardH * s}px`);
      app.style.setProperty('--crawl-h', `${crawlH * s}px`);
      html = (crawl ? crawlRow(games) : '') + rail(games, staleNote());
    } else if (mode === 'stage' || mode === 'tile') {
      const railH = mode === 'tile' ? Math.max(62, h * .26) : Math.max(110, Math.min(190, h * .3));
      const spotH = h - railH - gap * 3;
      app.style.setProperty('--rail-h', `${railH * s}px`);
      app.style.setProperty('--card-h', `${railH * s}px`);
      app.style.setProperty('--spot-h', `${spotH * s}px`);
      html = spotRow(games, w, spotH, mode) + rail(games, staleNote());
    } else {
      const live = games.filter(g => g.state === 'in').length;
      let inner = '';
      for (const [key, list] of groups(games)) {
        const L = LEAGUE[key] || {label: key};
        inner += `<div class="vhead${key === 'fav' ? ' fav-head' : ''}">${L.logo ? `<img data-src="${esc(L.logo)}" alt="" hidden>` : ''}${key === 'fav' ? '<i class="fav"></i>' : ''}${esc(L.label)}</div>` + list.map(card).join('');
      }
      html = `<header class="col-head"><h1>Scores</h1><span class="count">${live ? `<i class="dot" aria-hidden="true"></i>${live} live` : `${games.length} games`}</span></header>
        <div class="vrail"><div class="vtrack">${staleNote()}${inner}</div></div>`;
    }
    app.innerHTML = html + pauseButton();
    hydrate();
    animate();
  }
  function spotRow(games, w, spotH, mode) {
    const per = mode === 'tile' ? 1 : Math.max(1, Math.min(3, Math.floor(w / Math.max(560, spotH * 1.9))));
    const picks = spotlight(games);
    const pages = Math.max(1, Math.ceil(picks.length / per));
    const page = state.spot % pages;
    const shown = picks.slice(page * per, page * per + per);
    const dots = pages > 1 ? `<div class="dots" aria-hidden="true">${Array.from({length: pages}, (_, i) => `<i class="${i === page ? 'on' : ''}"></i>`).join('')}</div>` : '';
    state.spotH = spotH;
    return `<div class="spot-row" style="position:relative">${shown.map(spot).join('')}${dots}</div>`;
  }
  // The headline over a tall strip: the hottest game, in words.
  function crawlRow(games) {
    const picks = spotlight(games);
    const g = picks[state.spot % Math.max(1, picks.length)];
    if (!g) return '<div class="crawl"></div>';
    const st = statusOf(g), sub = subOf(g);
    const line = `${g.away.abbr} ${g.away.score ?? ''} · ${g.home.abbr} ${g.home.score ?? ''}`;
    return `<div class="crawl"><span class="crawl-tag ${st.cls}">${esc(g.state === 'in' ? 'Live' : g.state === 'pre' ? 'Next' : 'Final')}</span>
      <span class="crawl-league">${esc(LEAGUE[g.league]?.label || '')}</span>
      <span class="crawl-line">${logo(g.away)}<b>${esc(g.away.short || g.away.abbr)}</b><span class="n">${esc(g.away.score ?? '')}</span><i></i><span class="n">${esc(g.home.score ?? '')}</span><b>${esc(g.home.short || g.home.abbr)}</b>${logo(g.home)}</span>
      <span class="crawl-status">${esc(st.text)}</span>${sub.text ? `<span class="crawl-sub${sub.rz ? ' rz' : ''}">${esc(sub.text)}</span>` : ''}</div>`;
  }
  // Rotate the spotlight without touching the rail, so the marquee keeps its place.
  function nextSpot() {
    const crawl = app.querySelector('.crawl');
    if (crawl && state.data?.games?.length) {
      state.spot++;
      crawl.outerHTML = crawlRow(state.data.games);
      hydrate(app.querySelector('.crawl'));
      return;
    }
    const row = app.querySelector('.spot-row');
    if (!row || !state.data?.games?.length) return;
    state.spot++;
    row.outerHTML = spotRow(state.data.games, state.w, state.spotH, state.mode);
    hydrate(app.querySelector('.spot-row'));
  }
  function rail(games, extra) {
    return `<div class="rail"><div class="track">${railHtml(games, extra)}</div></div>`;
  }
  function seasonText() {
    return Object.entries(state.data?.seasons || {}).filter(([, s]) => s?.starts || s?.ended).map(([key, s]) => !s.starts
      ? `${LEAGUE[key]?.label || key} is between seasons.`
      : `${LEAGUE[key]?.label || key} season starts ${new Date(s.starts).toLocaleDateString([], {month: 'long', day: 'numeric'})}.`).join(' ');
  }
  const pauseButton = () => `<button class="pause" type="button" data-act="pause" aria-pressed="${state.paused}" aria-label="${state.paused ? 'Play ticker' : 'Pause ticker'}">${state.paused
    ? '<svg viewBox="0 0 24 24"><path d="M7 4l14 8-14 8z"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>'}</button>`;

  // Logos load through Dashledge (cached by Rust); the plate holds their space meanwhile.
  const KEEP = () => state.now() + 7 * 24 * 3600_000;
  function hydrate(root = app) {
    for (const el of root.querySelectorAll('[data-src]')) {
      const src = el.dataset.src;
      if (!src) continue;
      const img = el.tagName === 'IMG' ? el : el.querySelector('img');
      D.image(src, {keepUntil: Number(el.dataset.keep) || KEEP()}).then(url => {
        img.onload = () => { el.classList.add('loaded'); img.hidden = false; };
        img.src = url;
      }).catch(() => {});
    }
  }
  // Marquee: duplicate the content once and loop it, only when it overflows.
  function animate() {
    const railEl = app.querySelector('.rail, .vrail');
    if (!railEl) return;
    const track = railEl.firstElementChild;
    const vertical = railEl.classList.contains('vrail');
    const size = vertical ? track.scrollHeight : track.scrollWidth;
    const room = vertical ? railEl.clientHeight : railEl.clientWidth;
    if (size <= room + 4) return;
    track.innerHTML += track.innerHTML;
    hydrate();
    const speed = (vertical ? 34 : 70) * scale(); // px per second
    railEl.style.setProperty('--dur', `${(vertical ? track.scrollHeight : track.scrollWidth) / 2 / speed}s`);
    railEl.classList.add('moving');
    railEl.classList.toggle('paused', state.paused);
    if (dev.at) { // development screenshots: a static offset into the loop
      const shift = (vertical ? track.scrollHeight : track.scrollWidth) / 2 * dev.at;
      track.style.animation = 'none';
      track.style.transform = vertical ? `translateY(-${shift}px)` : `translateX(-${shift}px)`;
    }
  }

  app.addEventListener('click', e => {
    const game = e.target.closest('[data-game]');
    if (game && !e.target.closest('[data-act]')) { window.ScoresDetail?.open(game.dataset.game); return; }
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'pause') {
      state.paused = !state.paused;
      app.querySelector('.rail, .vrail')?.classList.toggle('paused', state.paused);
      btn.outerHTML = pauseButton();
    } else if (btn.dataset.act === 'retry') {
      D.command('refresh').catch(() => {});
    } else if (btn.dataset.act === 'settings') {
      D.settings?.open().catch(() => {});
    }
  });

  let timer = 0;
  const schedule = () => { cancelAnimationFrame(timer); timer = requestAnimationFrame(render); };
  addEventListener('resize', schedule);
  const apply = () => { offerFavorites(state.raw); state.data = shown(state.raw); if (state.data) markChanges(state.data.games); render(); };
  D.onData(({data, error}) => { state.raw = data; state.error = error; apply(); });
  // The first state may come before the placement's settings: lease only once they're
  // here, so a placement never makes the connector fetch a league it doesn't show.
  let settled = false;
  D.subscribe(next => {
    if (!next.settings) return;
    const before = settled ? leaguesOf(state.settings).join() : null;
    state.settings = {...state.settings, ...next.settings};
    settled = true;
    if (leaguesOf(state.settings).join() !== before) watch();
    apply();
  });
  setInterval(() => { if (settled) watch(); }, 2 * 60_000);
  setInterval(() => { if (!state.paused && (state.mode === 'stage' || state.mode === 'tile' || app.classList.contains('crawling'))) nextSpot(); }, 10_000);
  app.addEventListener('keydown', e => {
    const game = e.target.closest?.('[data-game]');
    if (game && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); window.ScoresDetail?.open(game.dataset.game); }
  });
  // Shared with detail.js.
  window.__scoresKit = {D, state, esc, logo, statusOf, subOf, startLabel, LEAGUE, scale, hydrate, ordinal, pickMode,
    pause: on => app.querySelector('.rail, .vrail')?.classList.toggle('held', on)};
  window.__scores = {state, render, shown};
  if (!state.data) render();
})();
