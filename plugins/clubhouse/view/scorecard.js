// A player's scorecard: every hole of every round, birdies circled, bogeys boxed, from the
// connector's `card` command. Opens as a sheet over the board from a tap on any look, and
// stays open beside the board on Yardage Book's full Edge.
(() => {
  const K = window.__clubhouse;
  if (!K) return;
  const {D, M, h, button} = K;
  const cache = new Map(); // `${tour}:${id}` → {at, card, error}
  const pending = new Set();
  let sheet = null, picked = '';

  const fresh = (entry, board) => entry && Date.now() - entry.at < (M.live(board) ? 60_000 : 10 * 60_000);
  function load(tour, id, board, done) {
    const key = `${tour}:${id}`;
    if (fresh(cache.get(key), board) || pending.has(key)) return;
    pending.add(key);
    D.command('card', {tour, player: id})
      .then(card => cache.set(key, {at: Date.now(), card}))
      .catch(error => cache.set(key, {at: Date.now(), error: String(error?.message || error || 'No scorecard')}))
      .finally(() => { pending.delete(key); done(); });
  }

  // The par of each hole on the host course; with two courses in play, rounds on the other
  // course still mark against ESPN's own score to par, so the marks stay right.
  function parsOf(board) {
    const c = board?.event?.courses?.find(x => x.host) || board?.event?.courses?.[0];
    return {course: c, par: n => c?.holes?.find(x => x.n === n)?.par ?? null, two: (board?.event?.courses?.length || 0) > 1};
  }

  function table(card, board, from) {
    const {par} = parsOf(board);
    const holes = Array.from({length: 9}, (_, i) => from + i);
    const pars = holes.map(par);
    const total = list => (list.every(v => v != null) ? list.reduce((s, v) => s + v, 0) : '');
    return h('table.sc-table', null,
      h('thead', null, h('tr', null, h('th.lab', null, 'Hole'), holes.map(n => h('th', null, n)), h('th.tot', null, from === 1 ? 'Out' : 'In'))),
      h('tbody', null,
        h('tr.par', null, h('td.lab', null, 'Par'), pars.map(p => h('td', null, p ?? '')), h('td.tot', null, total(pars))),
        card.rounds.map(r => {
          const hs = holes.map(n => r.holes.find(x => x.n === n));
          return h('tr', null, h('td.lab', null, 'R' + r.n),
            hs.map(x => h('td', null, x ? h('span.mark.num.' + (M.holeMark(x.rel) || 'par'), {'aria-label': `${x.strokes}${x.rel ? `, ${M.par(x.rel)}` : ''}`}, x.strokes) : '')),
            h('td.tot.num', null, hs.some(Boolean) ? hs.reduce((s, x) => s + (x?.strokes || 0), 0) : ''));
        })));
  }
  const legend = board => {
    const {course, two} = parsOf(board);
    return h('div.sc-legend', null,
      h('span', null, h('span.mark.birdie', null, '3'), ' Birdie'),
      h('span', null, h('span.mark.eagle', null, '2'), ' Eagle'),
      h('span', null, h('span.mark.bogey', null, '5'), ' Bogey'),
      h('span', null, h('span.mark.double', null, '6'), ' Double+'),
      course ? h('span.course', null, `Par for ${course.name}${two ? '; marks follow each round’s own course' : ''}`) : null);
  };

  // The card's body: loading, failure with Retry, not started yet, or the table.
  function body(tour, p, board, redraw) {
    const entry = cache.get(`${tour}:${p.id}`);
    if (p.state === 'pre' && !p.rounds.some(r => r.strokes)) return h('p.sc-note', null, p.tee ? `Tees off ${M.thru(p)}. Holes show here as they’re played.` : 'Holes show here as they’re played.');
    if (!entry) return h('p.sc-note.dl-loading', null, 'Fetching the card…');
    if (entry.error) return h('div.sc-note', null, h('p', null, 'No scorecard from the scores service yet.'),
      button('dl-button', 'Retry', () => { cache.delete(`${tour}:${p.id}`); load(tour, p.id, board, redraw); redraw(); }, 'Retry'));
    if (!entry.card.rounds.length) return h('p.sc-note', null, 'No holes played yet.');
    return h('div.sc-body', null, h('div.sc-halves', null, table(entry.card, board, 1), table(entry.card, board, 10)), legend(board));
  }
  const title = p => h('div.sc-who', null, h('b', null, p.name),
    h('span.num', null, [p.pos, M.par(p.toPar), p.rounds.filter(r => r.strokes).map(r => r.strokes).join('–')].filter(Boolean).join(' · ')));

  // ── The sheet ─────────────────────────────────────────────────────────────────────
  function close() { sheet?.remove(); sheet = null; }
  function open({tour, player, board}) {
    close();
    const draw = () => {
      if (!sheet) return;
      sheet.querySelector('.sc-content').replaceChildren(title(player), body(tour, player, board, draw));
    };
    sheet = h('div.sc-sheet', {role: 'dialog', 'aria-modal': 'true', 'aria-label': `${player.name}’s scorecard`, on: {click: e => { if (e.target === sheet) close(); }}},
      h('div.sc-panel', null, button('sc-close', 'Close', close, '×'), h('div.sc-content')));
    document.body.append(sheet);
    draw();
    load(tour, player.id, board, draw);
    sheet.querySelector('.sc-close').focus();
  }
  addEventListener('keydown', e => { if (e.key === 'Escape') close(); });

  // ── Inline, on Yardage Book's full Edge ──────────────────────────────────────────────
  function inline(slot, {tour, board, list}) {
    if (!slot) return;
    const mine = list.filter(f => f.player && f.tour === tour).map(f => f.player);
    const leaders = board.players.filter(p => p.pos).slice(0, 3);
    const choices = [...mine, ...leaders.filter(p => !mine.includes(p))].slice(0, 5);
    if (!choices.length) return; // keep the Following panel
    const current = choices.find(p => p.id === picked) || choices[0];
    const draw = () => {
      const fav = new Set(mine.map(p => p.id));
      slot.replaceChildren(
        h('div.sc-chips', {role: 'tablist'}, choices.map(p => button('sc-chip' + (p === current ? '.on' : '') + (fav.has(p.id) ? '.fav' : ''), `${p.name} scorecard`,
          () => { picked = p.id; inline(slot, {tour, board, list}); }, p.last || p.name, ' ', h('span.num.' + (M.parClass(p.toPar) || 'none'), null, M.par(p.toPar))))),
        title(current), body(tour, current, board, draw));
    };
    draw();
    load(tour, current.id, board, draw);
  }

  window.ClubhouseScorecard = {open, inline, close};
})();
