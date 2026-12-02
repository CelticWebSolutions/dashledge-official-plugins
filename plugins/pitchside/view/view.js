// Pitchside's scores view. Lays out by the frame's real size, not by preset: a one-row
// strip, a stage with spotlight matches over a rail, a tall column, or a small tile.
// Football lists the home side first, so every row and spotlight does too.
(() => {
  const D = window.Dashledge;
  const T = window.PitchsideTerms;
  const app = document.getElementById('app');
  const LOGO = id => `https://a.espncdn.com/i/leaguelogos/soccer/500-dark/${id}.png`;
  const LEAGUE = {
    'eng.1': {label: 'Premier League', logo: LOGO(23), fav: 'favEng'},
    'esp.1': {label: 'LaLiga', logo: LOGO(15), fav: 'favEsp'},
    'ger.1': {label: 'Bundesliga', logo: LOGO(10), fav: 'favGer'},
    'ita.1': {label: 'Serie A', logo: LOGO(12), fav: 'favIta'},
    'fra.1': {label: 'Ligue 1', logo: LOGO(9), fav: 'favFra'},
    'usa.1': {label: 'MLS', logo: LOGO(19), fav: 'favUsa'},
    'uefa.champions': {label: 'Champions League', logo: LOGO(2)},
    'uefa.europa': {label: 'Europa League', logo: LOGO(2310)},
  };
  const ALL = Object.keys(LEAGUE);
  const dev = window.__PITCH_DEV || {};
  const state = {spotH: 0, data: null, raw: null, error: null, paused: dev.paused === true, spot: 0, mode: '', w: 0, h: 0, seen: new Map(), now: () => Date.now(),
    settings: {leagues: ['eng.1', 'uefa.champions'], terms: 'football', finals: true, favoritesOnly: false}, table: null};
  const words = () => T.terms(state.settings.terms);

  // ── This placement's choices ──────────────────────────────────────────────────────
  const leaguesOf = s => {
    const list = Array.isArray(s?.leagues) ? s.leagues : [];
    return list.includes('*') ? ALL : list.filter(key => ALL.includes(key));
  };
  // Clubs to follow, one setting per domestic league, each value `<league>:<club id>`.
  // ESPN gives a club one ID everywhere, so a followed club is marked in Europe too.
  const followed = s => new Set(ALL.filter(key => LEAGUE[key].fav).flatMap(key => (Array.isArray(s?.[LEAGUE[key].fav]) ? s[LEAGUE[key].fav] : [])
    .filter(v => typeof v === 'string' && v.startsWith(key + ':')).map(v => v.slice(key.length + 1))));
  const isFav = m => m.home.fav || m.away.fav;
  // What this placement shows of the connector's matches: its leagues, results unless it
  // turned them off, and only followed clubs' matches when it asked for that.
  function shown(raw) {
    if (!raw) return null;
    const mine = leaguesOf(state.settings);
    const favs = followed(state.settings);
    const mark = m => ({...m, home: {...m.home, fav: favs.has(m.home.id)}, away: {...m.away, fav: favs.has(m.away.id)}});
    const onlyFavs = state.settings.favoritesOnly === true && favs.size > 0;
    const all = (raw.matches || []).map(mark).filter(m => mine.includes(m.league) && (state.settings.finals !== false || m.state !== 'post' || m.phase === 'off'));
    const matches = onlyFavs ? all.filter(isFav) : all;
    const breaks = Object.fromEntries(Object.entries(raw.breaks || {}).filter(([key]) => mine.includes(key)));
    const failing = Object.keys(raw.errors || {}).filter(key => mine.includes(key));
    // Until the connector has polled every league this placement asked for, it's loading.
    const ready = mine.every(key => (raw.leagues || []).includes(key)) && (raw.updated || matches.length);
    return {...raw, matches, favoritesHid: matches.length < all.length, breaks, failing, leagues: mine, favs, ready: Boolean(ready)};
  }
  // A goal since the last update flashes on that side for a few seconds.
  function markChanges(matches) {
    const now = state.now();
    for (const m of matches) {
      const before = state.seen.get(m.id);
      if (before && m.state === 'in') {
        if ((m.home.score ?? 0) > (before.home ?? 0)) before.flash = {side: 'home', until: now + 8000};
        else if ((m.away.score ?? 0) > (before.away ?? 0)) before.flash = {side: 'away', until: now + 8000};
      }
      const flash = before?.flash && before.flash.until > now ? before.flash : null;
      state.seen.set(m.id, {home: m.home.score, away: m.away.score, flash});
      if (flash) m.changed = flash.side;
    }
  }
  // Offer each domestic league's clubs to its Clubs to follow setting.
  const offered = {};
  function offerClubs(raw) {
    if (!raw || !D.settings?.offer) return;
    for (const key of ALL) {
      const list = raw.clubs?.[key];
      if (!LEAGUE[key].fav || !list?.length) continue;
      const options = list.map(c => ({value: `${key}:${c.id}`, label: c.name, detail: c.abbr}));
      const sig = JSON.stringify(options);
      if (offered[key] === sig) continue;
      offered[key] = sig;
      D.settings.offer(LEAGUE[key].fav, options).catch(() => { offered[key] = ''; });
    }
  }
  // Tell the connector which leagues (and which table) to fetch. A lease, renewed every two
  // minutes while this view lives; leagues nobody shows aren't fetched at all.
  const viewId = Math.random().toString(36).slice(2, 12);
  const watch = () => D.command('watch', {id: viewId, leagues: leaguesOf(state.settings), tables: state.table ? [state.table] : []}).catch(() => {});

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1;

  // ── Text ──────────────────────────────────────────────────────────────────────────
  function kickoff(m, withDay) {
    if (!m.start) return m.detail || 'TBD';
    const d = new Date(m.start), now = new Date(state.now());
    const time = d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
    const sameDay = d.toDateString() === now.toDateString();
    return sameDay || !withDay ? time : d.toLocaleDateString([], {weekday: 'short'}) + ' ' + time;
  }
  function statusOf(m) {
    const w = words();
    if (m.state === 'in') return {cls: m.phase === 'half' ? 'half' : 'live', text: T.status(m, w)};
    if (m.phase === 'off') return {cls: 'off', text: T.status(m, w)};
    if (m.state === 'post') return {cls: 'final', text: T.status(m, w)};
    return {cls: '', text: kickoff(m, true)};
  }
  // "Saka 63', 71' (P)": a side's scorers, an own goal marked OG, a penalty P.
  function scorers(m, side) {
    const by = new Map();
    for (const x of m.moments || []) {
      if (x.side !== side || x.kind === 'red') continue;
      const mark = x.kind === 'own' ? ' (OG)' : x.kind === 'pen' ? ' (P)' : '';
      const name = x.player || '?';
      by.set(name, [...(by.get(name) || []), x.minute + mark]);
    }
    return [...by].map(([name, mins]) => ({name, mins: mins.join(', ')}));
  }
  const reds = (m, side) => (m.moments || []).filter(x => x.side === side && x.kind === 'red').length;
  // A line under a card: the latest goal while live, the round or venue otherwise.
  function subOf(m) {
    if (m.state === 'in') {
      const last = (m.moments || []).filter(x => x.kind !== 'red').at(-1);
      return last ? {text: `${last.player || ''} ${last.minute}`.trim(), goal: true} : {text: ''};
    }
    if (m.state === 'post') return {text: m.note || ''};
    return {text: m.note || m.round || m.broadcast || ''};
  }

  // ── Pieces ────────────────────────────────────────────────────────────────────────
  // Sized by the --logo of its row; the plate holds the space until the crest arrives.
  function logo(t) {
    const plate = esc((t.abbr || '?').slice(0, 4));
    // ESPN's dark-background crest first (navy crests vanish on the pitch), else the usual one.
    const dark = (t.logo || '').replace('/soccer/500/', '/soccer/500-dark/');
    return `<span class="logo" style="--tc:${t.color || '#3a4048'};--ta:${t.alt || '#ffffff'}" data-src="${esc(dark)}" data-alt="${esc(t.logo)}"><img alt=""><span class="plate">${plate}</span></span>`;
  }
  const star = t => (t.fav ? '<i class="fav" aria-label="followed"></i>' : '');
  // Red cards as little cards, not dots.
  const redMarks = (m, side) => Array.from({length: Math.min(3, reds(m, side))}, () => '<i class="red" aria-label="red card"></i>').join('');
  const outcome = (m, side) => {
    if (!m.final) return '';
    const t = m[side], o = m[side === 'home' ? 'away' : 'home'];
    if (t.winner || (t.score ?? 0) > (o.score ?? 0)) return 'won';
    return o.winner || (o.score ?? 0) > (t.score ?? 0) ? 'lost' : '';
  };
  // The scoreboard between the sides: two digit panels, or the kick-off time before.
  function board(m, cls = '') {
    if (m.state === 'pre' || m.phase === 'off') return `<span class="board when ${cls}">${esc(m.phase === 'off' ? statusOf(m).text : kickoff(m, false))}</span>`;
    const digit = side => `<span class="digit ${outcome(m, side)}${m.changed === side ? ' flash' : ''}">${esc(m[side].score ?? 0)}${m[side].shootout != null ? `<sup class="pens">${esc(m[side].shootout)}</sup>` : ''}</span>`;
    return `<span class="board ${cls}">${digit('home')}<i class="sep"></i>${digit('away')}</span>`;
  }
  // One fixture on a line, home first: crest HOME [2 – 1] AWAY crest, status beneath.
  function card(m) {
    const st = statusOf(m), sub = subOf(m);
    const style = `--home-c:${m.home.color || '#444'};--away-c:${m.away.color || '#444'}`;
    const label = `${m.home.name} ${m.home.score ?? ''}, ${m.away.name} ${m.away.score ?? ''}, ${st.text}`;
    const name = side => `<span class="club ${side} ${outcome(m, side)}">${side === 'home' ? logo(m.home) : ''}<span class="abbr">${esc(m[side].abbr)}</span>${star(m[side])}${redMarks(m, side)}${side === 'away' ? logo(m.away) : ''}</span>`;
    return `<article class="card ${m.state === 'in' ? 'is-live' : m.state}" style="${style}" data-match="${esc(m.id)}" role="button" tabindex="0" aria-label="${esc(label)}, show details">
      <div class="fx">${name('home')}${board(m)}${name('away')}</div>
      <div class="foot"><span class="status ${st.cls}">${esc(m.state === 'pre' ? (sameDay(m) ? words().kickoff : dateLine(m)) : st.text)}</span>${sub.text ? `<span class="sub">${sub.goal ? '<i class="ball" aria-label="goal"></i>' : ''}${esc(sub.text)}</span>` : ''}</div>
    </article>`;
  }
  const sameDay = m => m.start && new Date(m.start).toDateString() === new Date(state.now()).toDateString();
  const dateLine = m => new Date(m.start).toLocaleDateString([], {weekday: 'short', day: 'numeric', month: 'short'});
  // The league marker between groups. Tapping a league opens its table.
  function bug(key) {
    const L = LEAGUE[key] || {label: key};
    if (key === 'fav') return `<div class="bug fav-bug" aria-hidden="true"><i class="fav"></i><span>${esc(words().follow)}</span></div>`;
    return `<button type="button" class="bug" data-act="table" data-league="${esc(key)}" aria-label="${esc(`${L.label} ${words().table.toLowerCase()}`)}"><img data-src="${esc(L.logo)}" alt="" hidden><span>${esc(L.label)}</span></button>`;
  }
  // A featured match on a pitch: the halfway line through a centre circle that holds
  // the scoreboard, each side's crest and scorers in its own half.
  function spot(m) {
    const st = statusOf(m), w = words();
    const side = s => {
      const t = m[s];
      const goals = scorers(m, s).slice(0, 4).map(g => `<li><i class="ball" aria-hidden="true"></i><b>${esc(g.name)}</b> <span>${esc(g.mins)}</span></li>`).join('');
      const extra = m.state === 'pre' && t.form ? `<span class="form" aria-label="form ${esc(t.form)}">${[...t.form].map(r => `<i class="${r.toLowerCase()}">${r}</i>`).join('')}</span>`
        : goals ? `<ul class="goals">${goals}</ul>` : '';
      return `<div class="half ${s} ${outcome(m, s)}">${logo(t)}<span class="name">${esc(t.short || t.name)}${star(t)}${redMarks(m, s)}</span>${extra}</div>`;
    };
    const status = m.state === 'pre'
      ? `<span class="status pre">${esc(sameDay(m) ? w.kickoff : dateLine(m))}</span>`
      : `<span class="status ${st.cls}">${esc(m.state === 'in' && m.phase !== 'half' ? st.text : T.statusLong(m, w))}</span>`;
    const pens = m.home.shootout != null && m.away.shootout != null ? `<span class="meta">${esc(w.penalties)} ${esc(m.home.shootout)}–${esc(m.away.shootout)}</span>` : '';
    const where = m.round || m.note || m.venue;
    return `<section class="spot" data-match="${esc(m.id)}" role="button" tabindex="0" aria-label="${esc(`${m.home.name} v ${m.away.name}, ${st.text}, show details`)}">
      <i class="line" aria-hidden="true"></i><i class="circle" aria-hidden="true"></i>
      <span class="flag">${esc(LEAGUE[m.league]?.label || '')}</span>
      ${side('home')}
      <div class="middle">${status}${board(m, 'big')}${pens}${where ? `<span class="meta where">${esc(where)}</span>` : ''}</div>
      ${side('away')}
    </section>`;
  }

  // ── Ordering ──────────────────────────────────────────────────────────────────────
  const stateRank = {in: 0, pre: 1, post: 2};
  // By league, live matches first; followed clubs' matches lead in a group of their own.
  function groups(matches) {
    const by = new Map();
    for (const m of matches) { const key = isFav(m) ? 'fav' : m.league; by.set(key, [...(by.get(key) || []), m]); }
    const rank = key => (key === 'fav' ? -1 : ALL.indexOf(key));
    return [...by].sort((a, b) => rank(a[0]) - rank(b[0]))
      .map(([key, list]) => [key, list.sort((a, b) => stateRank[a.state] - stateRank[b.state] || (a.start || 0) - (b.start || 0))]);
  }
  // Late, close, live matches first: what a viewer most wants on the big screen.
  const minute = m => { const n = parseInt(m.clock || m.detail, 10); return Number.isFinite(n) ? n : 0; };
  function spotlight(matches) {
    const heat = m => {
      if (m.state !== 'in') return -1;
      const late = Math.min(1, minute(m) / 90);
      const margin = Math.abs((m.home.score ?? 0) - (m.away.score ?? 0));
      return late * 2 + 2 / (1 + margin) + (m.changed ? .5 : 0) + (m.phase === 'pens' ? 2 : 0);
    };
    const fav = (a, b) => Number(isFav(b)) - Number(isFav(a));
    const live = matches.filter(m => m.state === 'in').sort((a, b) => fav(a, b) || heat(b) - heat(a));
    if (live.length) return live;
    const next = matches.filter(m => m.state === 'pre' && m.phase !== 'off').sort((a, b) => fav(a, b) || a.start - b.start);
    return next.length ? next : matches.filter(m => m.final);
  }

  // ── Layout ────────────────────────────────────────────────────────────────────────
  function pickMode(w, h) {
    if (w >= 900 && h < 330) return 'strip';
    if (w >= 900) return 'stage';
    if (h >= 400) return 'column';
    if (h < 160) return 'strip';
    return 'tile';
  }
  const dateOf = ms => new Date(ms).toLocaleDateString([], {weekday: 'short', day: 'numeric', month: 'short'});
  function breakNote() {
    return Object.entries(state.data?.breaks || {}).filter(([, b]) => b?.back).map(([key, b]) =>
      `${bug(key)}<div class="season">${esc(words().back)} <b>${esc(dateOf(b.back))}</b></div>`).join('');
  }
  function breakText() {
    return Object.entries(state.data?.breaks || {}).filter(([, b]) => b?.back).map(([key, b]) =>
      `${LEAGUE[key]?.label || key}: ${words().back.toLowerCase()} ${dateOf(b.back)}.`).join(' ');
  }
  function staleNote() {
    const d = state.data;
    if (!d) return '';
    const age = state.now() - (d.updated || 0);
    const live = (d.matches || []).some(m => m.state === 'in');
    if (!state.error && !d.failing?.length && !(live && age > 3 * 60_000)) return '';
    const mins = Math.max(1, Math.round(age / 60_000));
    return `<div class="notice">Updated ${mins} min ago<button type="button" data-act="retry">Retry</button></div>`;
  }
  function railHtml(list, extra = '') {
    let inner = extra;
    for (const [key, matches] of groups(list)) inner += bug(key) + matches.map(card).join('');
    return inner + breakNote();
  }
  const rail = (matches, extra) => `<div class="rail"><div class="track">${railHtml(matches, extra)}</div></div>`;

  function render() {
    const s = scale();
    const w = innerWidth / s, h = innerHeight / s;
    const mode = pickMode(w, h);
    state.mode = mode; state.w = w; state.h = h;
    const W = words();
    const matches = state.data?.matches || [];
    app.className = `scores mode-${mode}${mode === 'strip' && h < 110 ? ' micro' : ''}${mode === 'column' && w < 430 ? ' narrow' : ''}${mode === 'strip' && h >= 200 ? ' crawling' : ''}`;
    app.style.setProperty('--H', `${h * s}px`);
    if (state.table && window.PitchsideTable?.render(state.table)) return;
    if (!leaguesOf(state.settings).length) {
      app.innerHTML = `<div class="empty"><h2>Choose leagues</h2><p>Pick the leagues to follow in this placement’s settings.</p><button type="button" class="choose" data-act="settings">Choose leagues</button></div>`;
      return;
    }
    if (!state.data?.ready) {
      app.innerHTML = state.data?.failing?.length
        ? `<div class="empty"><h2>Scores aren’t loading</h2><p>Pitchside tries again on its own.</p><button type="button" class="choose" data-act="retry">Retry</button></div>`
        : `<div class="empty"><h2>Pitchside</h2><p>Loading today’s ${esc(W.matches.toLowerCase())}…</p></div>`;
      return;
    }
    if (!matches.length && state.data.favoritesHid) {
      app.innerHTML = `<div class="empty"><h2>Your ${esc(W.clubs.toLowerCase())} aren’t playing</h2><p>This placement shows only the ${esc(W.clubs.toLowerCase())} you follow.</p><button type="button" class="choose" data-act="settings">Change ${esc(W.clubs.toLowerCase())}</button></div>`;
      return;
    }
    if (!matches.length) {
      app.innerHTML = `<div class="empty"><h2>${esc(W.noMatches)}</h2><p>${esc(breakText() || `The next ${W.fixtures.toLowerCase()} show up here as soon as they’re scheduled.`)}</p></div>`;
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
      html = (crawl ? crawlRow(matches) : '') + rail(matches, staleNote());
    } else if (mode === 'stage' || mode === 'tile') {
      const railH = mode === 'tile' ? Math.max(62, h * .26) : Math.max(110, Math.min(190, h * .3));
      const spotH = h - railH - gap * 3;
      app.style.setProperty('--rail-h', `${railH * s}px`);
      app.style.setProperty('--card-h', `${railH * s}px`);
      app.style.setProperty('--spot-h', `${spotH * s}px`);
      html = spotRow(matches, w, spotH, mode) + rail(matches, staleNote());
    } else {
      const live = matches.filter(m => m.state === 'in').length;
      let inner = '';
      for (const [key, list] of groups(matches)) {
        const L = LEAGUE[key];
        inner += key === 'fav'
          ? `<div class="vhead fav-head"><i class="fav"></i>${esc(W.follow)}</div>`
          : `<button type="button" class="vhead" data-act="table" data-league="${esc(key)}"><img data-src="${esc(L.logo)}" alt="" hidden>${esc(L.label)}<span class="go">${esc(W.table)}</span></button>`;
        inner += list.map(card).join('');
      }
      html = `<header class="col-head"><h1>${esc(W.sport)}</h1><span class="count">${live ? `<i class="dot" aria-hidden="true"></i>${live} ${esc(W.live.toLowerCase())}` : `${matches.length} ${esc(W.matches.toLowerCase())}`}</span></header>
        <div class="vrail"><div class="vtrack">${staleNote()}${inner}${breakNote()}</div></div>`;
    }
    app.innerHTML = html + pauseButton();
    hydrate();
    animate();
  }
  function spotRow(matches, w, spotH, mode) {
    const per = mode === 'tile' ? 1 : Math.max(1, Math.min(3, Math.floor(w / Math.max(600, spotH * 2))));
    const picks = spotlight(matches);
    const pages = Math.max(1, Math.ceil(picks.length / per));
    const page = state.spot % pages;
    const shownNow = picks.slice(page * per, page * per + per);
    const dots = pages > 1 ? `<div class="dots" aria-hidden="true">${Array.from({length: pages}, (_, i) => `<i class="${i === page ? 'on' : ''}"></i>`).join('')}</div>` : '';
    state.spotH = spotH;
    return `<div class="spot-row" style="position:relative">${shownNow.map(spot).join('')}${dots}</div>`;
  }
  // The headline over a tall strip: the hottest match, in words.
  function crawlRow(matches) {
    const picks = spotlight(matches);
    const m = picks[state.spot % Math.max(1, picks.length)];
    if (!m) return '<div class="crawl"></div>';
    const st = statusOf(m), W = words();
    const tag = m.state === 'in' ? W.live : m.state === 'pre' ? W.kickoff : W.fullTime;
    const last = subOf(m);
    return `<div class="crawl"><span class="crawl-tag ${m.state === 'in' ? 'live' : ''}">${esc(tag)}</span>
      <span class="crawl-league">${esc(LEAGUE[m.league]?.label || '')}</span>
      <span class="crawl-line">${logo(m.home)}<b>${esc(m.home.short || m.home.abbr)}</b>${board(m)}<b>${esc(m.away.short || m.away.abbr)}</b>${logo(m.away)}</span>
      <span class="crawl-status">${esc(st.text)}</span>${last.text ? `<span class="crawl-sub${last.goal ? ' goal' : ''}">${esc(last.text)}</span>` : ''}</div>`;
  }
  // Rotate the spotlight without touching the rail, so the marquee keeps its place.
  function nextSpot() {
    const crawl = app.querySelector('.crawl');
    if (crawl && state.data?.matches?.length) {
      state.spot++;
      crawl.outerHTML = crawlRow(state.data.matches);
      hydrate(app.querySelector('.crawl'));
      return;
    }
    const row = app.querySelector('.spot-row');
    if (!row || !state.data?.matches?.length) return;
    state.spot++;
    row.outerHTML = spotRow(state.data.matches, state.w, state.spotH, state.mode);
    hydrate(app.querySelector('.spot-row'));
  }
  const pauseButton = () => `<button class="pause" type="button" data-act="pause" aria-pressed="${state.paused}" aria-label="${state.paused ? 'Play ticker' : 'Pause ticker'}">${state.paused
    ? '<svg viewBox="0 0 24 24"><path d="M7 4l14 8-14 8z"/></svg>'
    : '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>'}</button>`;

  // Crests load through Dashledge (cached by Rust); the plate holds their space meanwhile.
  const KEEP = () => state.now() + 7 * 24 * 3600_000;
  function hydrate(root = app) {
    for (const el of root.querySelectorAll('[data-src]')) {
      const src = el.dataset.src;
      if (!src) continue;
      const img = el.tagName === 'IMG' ? el : el.querySelector('img');
      const load = (url, alt) => D.image(url, {keepUntil: Number(el.dataset.keep) || KEEP()}).then(blob => {
        img.onload = () => { el.classList.add('loaded'); img.hidden = false; };
        img.src = blob;
      }).catch(() => { if (alt && alt !== url) load(alt); });
      load(src, el.dataset.alt);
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

  // The table pane leases its league while it's open.
  function openTable(key) { state.table = key; watch(); render(); }
  function closeTable() { state.table = null; watch(); render(); }

  app.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    const match = e.target.closest('[data-match]');
    if (match && !btn) { window.PitchsideDetail?.open(match.dataset.match); return; }
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'pause') {
      state.paused = !state.paused;
      app.querySelector('.rail, .vrail')?.classList.toggle('paused', state.paused);
      btn.outerHTML = pauseButton();
    } else if (act === 'retry') {
      D.command('refresh').catch(() => {});
    } else if (act === 'settings') {
      D.settings?.open().catch(() => {});
    } else if (act === 'table' && LEAGUE[btn.dataset.league]) {
      openTable(btn.dataset.league);
    } else if (act === 'close-table') {
      closeTable();
    }
  });
  app.addEventListener('keydown', e => {
    const match = e.target.closest?.('[data-match]');
    if (match && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); window.PitchsideDetail?.open(match.dataset.match); }
    if (e.key === 'Escape' && state.table) closeTable();
  });

  let timer = 0;
  const schedule = () => { cancelAnimationFrame(timer); timer = requestAnimationFrame(render); };
  addEventListener('resize', schedule);
  const apply = () => { offerClubs(state.raw); state.data = shown(state.raw); if (state.data) markChanges(state.data.matches); render(); };
  D.onData(({data, error}) => { state.raw = data; state.error = error; apply(); });
  // The first state may come before the placement's settings: lease only once they're
  // here, so a placement never makes the connector fetch a league it doesn't show.
  let settled = false;
  D.subscribe(next => {
    if (!next.settings) return;
    const before = settled ? leaguesOf(state.settings).join() : null;
    state.settings = {...state.settings, ...next.settings};
    settled = true;
    if (state.table && !leaguesOf(state.settings).includes(state.table)) state.table = null;
    if (leaguesOf(state.settings).join() !== before) watch();
    apply();
  });
  setInterval(() => { if (settled) watch(); }, 2 * 60_000);
  setInterval(() => { if (!state.paused && !state.table && (state.mode === 'stage' || state.mode === 'tile' || app.classList.contains('crawling'))) nextSpot(); }, 10_000);

  // Shared with detail.js and table.js.
  window.__pitchKit = {D, T, state, words, esc, logo, statusOf, scorers, kickoff, LEAGUE, scale, hydrate, pickMode, render, closeTable,
    pause: on => app.querySelector('.rail, .vrail')?.classList.toggle('held', on)};
  if (!state.data) render();
})();
