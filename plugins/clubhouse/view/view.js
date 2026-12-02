// Clubhouse's view. One render for every look: the look setting picks a stylesheet skin
// (looks/*.css) and a few layout choices, and the frame's size picks the layout.
// Everything from ESPN goes in as text through h(); nothing is parsed as HTML.
(() => {
  const D = window.Dashledge;
  const M = window.ClubhouseModel;
  const app = document.getElementById('app');
  const LOOKS = ['board', 'dusk', 'yardage'];
  const ORDER = ['pga', 'lpga', 'liv', 'eur'];
  const FINAL_FOR = 36 * 3_600_000; // a finished board stays up this long, then the next events
  const dev = window.__CLUBHOUSE_DEV || {};
  const state = {raw: null, error: null, settings: {tours: ['pga'], look: 'board', follow: [], followNames: ''}, chosen: '', card: null,
    now: () => (dev.now ? dev.now : Date.now())};

  // ── Building nodes ──────────────────────────────────────────────────────────────
  function h(tag, attrs, ...kids) {
    const [name, ...classes] = tag.split('.');
    const el = document.createElement(name || 'div');
    if (classes.length) el.className = classes.join(' ');
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className += (el.className ? ' ' : '') + v;
      else if (k === 'on') for (const [ev, fn] of Object.entries(v)) el.addEventListener(ev, fn);
      else if (k === 'style') el.style.cssText = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    return el;
  }
  const button = (cls, label, onTap, ...kids) => h('button.' + cls, {type: 'button', 'aria-label': label, on: {click: onTap}}, ...kids);

  // ── This placement's choices ────────────────────────────────────────────────────
  const toursOf = s => {
    const list = Array.isArray(s?.tours) ? s.tours : [];
    return list.includes('*') ? ORDER : ORDER.filter(t => list.includes(t));
  };
  const lookOf = s => (LOOKS.includes(s?.look) ? s.look : 'board');
  const followIds = s => (Array.isArray(s?.follow) ? s.follow.filter(v => /^\d{1,12}$/.test(v)) : []);

  const viewId = Math.random().toString(36).slice(2, 12);
  const watch = () => D.command('watch', {id: viewId, tours: toursOf(state.settings), follow: followIds(state.settings)}).catch(() => {});

  let offered = '';
  function offerPlayers(raw) {
    if (!raw?.boards || !D.settings?.offer) return;
    const options = M.choices(raw.boards, toursOf(state.settings));
    // Offer again only when who's listed changes, not each time a score moves.
    const sig = JSON.stringify(options.map(o => [o.value, o.label]));
    if (!options.length || sig === offered) return;
    offered = sig;
    D.settings.offer('follow', options).catch(() => { offered = ''; });
  }

  // ── Sizes ───────────────────────────────────────────────────────────────────────
  // One unit is a pixel of the 2560 × 720 Edge: --dl-scale × 0.75.
  const unit = () => (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dl-scale')) || 1) * 0.75;
  function layoutNow() {
    const u = unit();
    return M.layout(innerWidth / u, innerHeight / u);
  }

  // ── Pieces ──────────────────────────────────────────────────────────────────────
  const tourName = t => M.TOURS[t] || '';
  const parSpan = (n, cls = '') => h('span.num.' + (M.parClass(n) || 'none'), {class: cls}, h('span', null, M.par(n)));

  function header(board, layout, tours) {
    const e = board.event;
    const host = e.courses.find(c => c.host) || e.courses[0];
    const w = M.winner(board);
    const tabs = tours.length > 1 ? tourTabs(tours, board.tour) : null;
    if (layout !== 'edge') {
      return h('header.line', null,
        h('span.tour', null, tourName(board.tour)),
        h('span.name', null, e.name),
        h('span.status', null, M.status(e)),
        layout === 'wide' ? tabs : null);
    }
    return h('header.plaque', null,
      h('div.tour', null, tourName(board.tour)),
      h('h1', null, e.name),
      h('div.course', null, e.courses.map(c => h('div', null, c.name)), host?.city ? h('div', null, host.city) : null),
      h('div.status', null,
        h('div.round', null, M.status(e)),
        w ? h('div.meta', null, `${w.name} wins${e.playoff ? ' in a playoff' : ''} at ${M.par(w.toPar)}`) : null,
        h('div.meta', null, [M.dates(e), host?.par ? `Par ${host.par}` : '', host?.yards ? `${host.yards.toLocaleString('en-US')} yds` : ''].filter(Boolean).join(' · ')),
        (e.purse || e.weather) ? h('div.meta', null, [e.purse ? `Purse ${e.purse}` : '', e.weather?.text ? `${e.weather.text}${e.weather.high != null ? ` ${e.weather.high}°` : ''}${e.weather.wind != null ? `, wind ${e.weather.wind} ${e.weather.dir}` : ''}` : ''].filter(Boolean).join(' · ')) : null),
      tabs);
  }

  function tourTabs(tours, current) {
    return h('nav.tabs', {'aria-label': 'Tours'}, tours.map(t => button('tab' + (t === current ? '.on' : ''), tourName(t), () => { state.chosen = t; render(); }, M.TOURS[t].replace(/ (Tour|Golf)$/, ''))));
  }

  // The columns a row shows, by look and layout.
  function columns(look, layout, rounds) {
    if (layout === 'strip') return ['pos', 'name', 'par', 'thru'];
    const base = ['pos', 'name', 'par', 'today', 'thru'];
    if (look === 'board' && (layout === 'edge' || layout === 'wide')) return [...base, ...Array.from({length: rounds}, (_, i) => 'r' + (i + 1))];
    return base;
  }
  const HEAD = {pos: 'Pos', name: 'Player', par: 'To par', today: 'Today', thru: 'Thru'};
  const headLabel = (c, look, e) => (c[0] === 'r' && c !== 'r' ? 'R' + c.slice(1) : look !== 'board' && c === 'par' ? 'Total' : look === 'yardage' && c === 'today' ? 'R' + (e?.round || 1) : HEAD[c]);

  // Column widths in Edge pixels, per look; the name takes what's left.
  const WIDTH = {
    board: {pos: 96, par: 120, today: 110, thru: 130, r: 74},
    dusk: {pos: 76, par: 96, today: 88, thru: 120},
    yardage: {pos: 68, par: 90, today: 80, thru: 110},
  };
  function template(cols, look, compact) {
    const w = WIDTH[look], k = compact ? 0.86 : 1;
    return cols.map(c => (c === 'name' ? 'minmax(0, 1fr)' : `calc(${Math.round((w[c.replace(/\d/, '')] || w.r) * k)} * var(--u))`)).join(' ');
  }
  function headRow(cols, look, e) {
    return h('div.bhead', null, cols.map(c => h('div.c-' + c.replace(/\d/, ''), null, headLabel(c, look, e))));
  }
  function playerRow(p, cols, look, favs, tour, compact) {
    const cells = cols.map(c => {
      switch (c) {
        case 'pos': return h('div.c-pos.num', null, p.pos);
        case 'name': {
          const [first, ...rest] = p.name.split(' ');
          const name = compact && look === 'board' ? p.last || p.name : p.name;
          return h('div.c-name', null, look === 'dusk' && !compact ? [first + ' ', h('b', null, rest.join(' '))] : name, p.amateur ? h('span.am', {title: 'Amateur'}, ' (a)') : null);
        }
        case 'par': return h('div.c-par', null, parSpan(p.toPar));
        case 'today': return h('div.c-today.num.' + (M.parClass(p.today) || 'none'), null, M.par(p.today));
        case 'thru': return h('div.c-thru.num', null, M.thru(p));
        default: {
          // A round still being played has no total yet.
          const n = Number(c.slice(1));
          return h('div.c-r.num', null, p.state === 'on' && n === p.round ? '' : p.rounds.find(r => r.n === n)?.strokes ?? '');
        }
      }
    });
    return button('brow' + (favs.has(p.id) ? '.fav' : ''), `${p.name}, ${p.pos || ''} ${M.par(p.toPar)}. Open scorecard`, () => openCard(tour, p), cells);
  }
  const cutRow = label => h('div.cutline', {role: 'separator'}, h('span', null, label));

  // Fill one or more columns with rows until each is full; nothing is cut by its edge.
  function fillColumns(cols, items, build) {
    let i = 0;
    for (const col of cols) {
      while (i < items.length) {
        const node = build(items[i]);
        col.append(node);
        if (node.offsetTop + node.offsetHeight > col.clientHeight + 1) { node.remove(); break; }
        i++;
      }
    }
    // A cut line never ends a column on its own.
    for (const col of cols) if (col.lastElementChild?.classList.contains('cutline')) col.lastElementChild.remove();
  }

  function leaderboard(board, look, layout, favs) {
    const e = board.event;
    const cols = columns(look, layout, e.rounds);
    const items = M.rows(board, 80);
    const compact = layout !== 'edge';
    const build = it => (it.cut ? cutRow(it.label) : playerRow(it.player, cols, look, favs, board.tour, compact));
    if (look === 'dusk' && layout === 'edge') {
      const a = h('div.rows'), b = h('div.rows');
      const section = h('section.board.split', {style: `--tpl:${template(cols, look, false)}`}, h('div.col', null, headRow(cols, look, e), a), h('div.col', null, headRow(cols, look, e), b));
      return {node: section, fill: () => fillColumns([a, b], items, build)};
    }
    const rows = h('div.rows');
    return {node: h('section.board', {style: `--tpl:${template(cols, look, compact)}`}, headRow(cols, look, e), rows), fill: () => fillColumns([rows], items, build)};
  }

  function teeSheet(board, layout, favs) {
    const groups = M.teeGroups(board);
    const e = board.event;
    const first = groups[0]?.tee || e.firstTee;
    const rows = h('div.tee-rows');
    const section = h('section.board.teesheet', null,
      h('div.bhead.wide', null, h('div', null, `Tee times · Round ${e.round || 1}${first ? ' · ' + new Date(first).toLocaleDateString('en-US', {weekday: 'long', month: 'long', day: 'numeric'}) : ''}`)),
      rows);
    const build = g => h('div.tee', null,
      h('div.time.num', null, M.clock(g.tee) + (g.backNine ? '*' : '')),
      h('div.group', null, g.players.flatMap((p, i) => [i ? h('span.dot', null, ' · ') : null, h('span' + (favs.has(p.id) ? '.fav' : ''), null, layout === 'edge' ? p.name : p.last || p.name)])));
    return {node: section, fill: () => {
      // Two columns when there's room for them.
      if (layout === 'edge' || layout === 'wide') {
        const a = h('div.tee-col'), b = h('div.tee-col');
        rows.append(a, b);
        fillColumns([a, b], groups, build);
      } else {
        const a = h('div.tee-col');
        rows.append(a);
        fillColumns([a], groups, build);
      }
    }};
  }

  function followPanel(list) {
    return h('section.card.follow', null, h('h2', null, 'Following'),
      list.length ? h('div.frows', null, list.slice(0, 8).map(f => {
        const p = f.player;
        if (!p) return h('div.frow', null, h('div.c-name', null, f.name), h('div.na', null, 'Not in the field'));
        if (p.state === 'pre') return h('div.frow', null, h('div.c-name', null, f.name), h('div.na.num', null, `Tees off ${M.thru(p)}`));
        return h('div.frow', null, h('div.c-name', null, f.name), h('div.c-pos.num', null, p.pos || (p.state === 'cut' ? 'MC' : '–')), h('div.c-par', null, parSpan(p.toPar)), h('div.c-thru.num', null, M.thru(p)));
      })) : h('div.hint', null, h('p', null, 'Pick players to follow and they show here, wherever they play.'),
        button('dl-button', 'Choose players', () => D.settings.open().catch(() => {}), 'Choose players')));
  }
  function cutCard(board) {
    const c = M.cutSummary(board);
    if (!c) return null;
    return h('section.card.cutcard', null, h('div.big.num.' + (c.cls || 'none'), null, c.big), h('div', null, h('div.lbl', null, c.title), h('div.sub', null, c.detail)));
  }

  // Between events: a card per tour with its next event or a finished season.
  function between(raw, tours, layout) {
    const now = state.now();
    const cards = tours.map(t => {
      const b = raw.boards[t];
      const e = b?.event;
      const next = e && e.phase === 'pre' ? {name: e.name, start: e.firstTee || e.start, course: e.courses[0]?.name, city: e.courses[0]?.city, field: b.players.length, tee: Boolean(e.firstTee)} : b?.next ? {name: b.next.name, start: b.next.start} : null;
      if (next) {
        // A calendar date has no time: count days. A first tee time counts down to the minute.
        const left = next.tee ? M.until(next.start, now) : M.daysUntil(next.start, now);
        return h('section.offcard.next', null,
          h('div.tour', null, `${tourName(t)} · Next`), h('h3', null, next.name),
          next.course ? h('div.where', null, [next.course, next.city].filter(Boolean).join(', ')) : h('div.where', null, M.day(next.start, {weekday: 'long', month: 'long', day: 'numeric'})),
          h('div.count', null, h('span.n.num', null, left.unit === 'tomorrow' ? '' : left.n || ''), h('span.u', null, left.unit === 'now' ? 'Under way' : left.unit === 'tomorrow' ? 'Starts tomorrow' : `${left.unit} to ${next.tee ? 'the first tee' : 'go'}`)),
          next.tee ? h('div.when', null, `First tee ${new Date(next.start).toLocaleDateString('en-US', {weekday: 'short'})} ${M.clock(next.start)}${next.field ? ` · ${next.field} players` : ''}`) : null);
      }
      const w = b && M.winner(b);
      return h('section.offcard.done', null, h('div.tour', null, tourName(t)), h('h3', null, 'Season complete'),
        e ? h('div.where', null, `Last: ${e.name}`, w ? h('br') : null, w ? `${w.name} won at ${M.par(w.toPar)}` : null) : null,
        h('div.when', null, 'The next schedule isn’t out yet.'));
    });
    if (layout !== 'edge') return h('main.ch.between.L-' + layout, null, h('header.line', null, h('span.name', null, 'Between events')), h('div.offwrap', null, cards.slice(0, layout === 'wide' ? 2 : 1)));
    return h('main.ch.between.L-edge', null,
      h('header.plaque', null, h('div.tour', null, 'Clubhouse'), h('h1', null, 'Between events'), h('div.course', null, 'No tour you follow is on the course today.'),
        h('div.status', null, h('div.meta', null, new Date(now).toLocaleDateString('en-US', {weekday: 'long', month: 'long', day: 'numeric'})))),
      h('div.offwrap', {style: `--n:${cards.length}`}, cards));
  }

  // ── States ──────────────────────────────────────────────────────────────────────
  function message(kind, title, detail, action) {
    return h('main.ch.msg.' + kind, null, h('div.dl-' + kind, null, h('h2', null, title), detail ? h('p', null, detail) : null, action || null));
  }

  // ── Scorecard (scorecard.js draws it) ─────────────────────────────────────────────
  function openCard(tour, p) {
    if (!window.ClubhouseScorecard) return;
    window.ClubhouseScorecard.open({tour, player: p, look: lookOf(state.settings), board: state.raw?.boards?.[tour]});
  }

  // ── Render ──────────────────────────────────────────────────────────────────────
  function render() {
    const look = lookOf(state.settings);
    const layout = layoutNow();
    const tours = toursOf(state.settings);
    document.body.dataset.look = look;
    document.body.dataset.layout = layout;
    const vs = M.viewState(state.raw, tours, state.now());
    let main, fill = null;
    if (vs === 'empty') main = message('empty', 'Choose a tour', 'Pick the tours this placement shows.', button('dl-button', 'Choose tours', () => D.settings.open().catch(() => {}), 'Choose tours'));
    else if (vs === 'loading') main = message('loading', 'Checking the leaderboard…', '');
    else if (vs === 'error') main = message('error', 'The scores service isn’t answering', Object.values(state.raw?.errors || {})[0] || '', button('dl-button', 'Retry', () => D.command('refresh').catch(() => {}), 'Retry'));
    else {
      const raw = state.raw;
      const shown = tours.filter(t => raw.boards[t]?.event);
      const now = state.now();
      // A tour is "on" while its event is upcoming, under way, or finished in the last day and a half.
      const on = shown.filter(t => { const e = raw.boards[t].event; return e.phase !== 'canceled' && (e.phase !== 'final' || now - (e.end || 0) < FINAL_FOR); });
      const tour = M.pickTour(raw.boards, on, state.chosen);
      if (!tour) main = between(raw, tours, layout);
      else {
        const board = raw.boards[tour];
        const list = M.following(raw.boards, tours, followIds(state.settings), state.settings.followNames, raw.names);
        const favs = M.followSet(list);
        const body = board.event.phase === 'pre' ? teeSheet(board, layout, favs) : leaderboard(board, look, layout, favs);
        fill = body.fill;
        const side = layout === 'edge' ? h('aside.side', null, look === 'yardage' ? h('section.card.scorecard-slot', null, followPanel(list)) : followPanel(list), cutCard(board))
          : layout === 'wide' ? h('aside.side', null, followPanel(list)) : null;
        main = h('main.ch.L-' + layout + '.P-' + board.event.phase, null, header(board, layout, on), body.node, side,
          layout === 'tile' && on.length > 1 ? tourTabs(on, tour) : null);
        state.shown = {tour, board, list};
      }
    }
    if (vs === 'stale' && main) main.append(h('div.stale', {role: 'status'}, `Last update ${M.clock(Math.max(...Object.values(state.raw.boards).map(b => b.at || 0)))}`));
    app.replaceChildren(main);
    if (fill) fill();
    if (look === 'yardage' && layout === 'edge' && state.shown?.board && window.ClubhouseScorecard) window.ClubhouseScorecard.inline(app.querySelector('.scorecard-slot'), state.shown);
  }

  let frame = 0;
  const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(render); };
  addEventListener('resize', schedule);
  D.onData(({data, error}) => { state.raw = data; state.error = error; offerPlayers(data); schedule(); });
  let settled = false;
  D.subscribe(next => {
    if (!next.settings) return;
    const before = settled ? toursOf(state.settings).join() + '|' + followIds(state.settings).join() : null;
    state.settings = {...state.settings, ...next.settings};
    settled = true;
    if (toursOf(state.settings).join() + '|' + followIds(state.settings).join() !== before) watch();
    schedule();
  });
  setInterval(() => { if (settled) watch(); }, 60_000);
  setInterval(schedule, 60_000); // countdowns and staleness
  window.__clubhouse = {D, M, h, button, state, render, lookOf, parSpan};
  render();
})();
