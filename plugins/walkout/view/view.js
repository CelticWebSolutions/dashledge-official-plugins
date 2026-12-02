// Walkout's view: a fight poster before the card, the bout in the cage while it runs, and
// the results after. Lays out by the frame's real size (see WalkoutModel.tier): the whole
// Edge, a featured tile, a third of a page, a strip or the smallest split.
(() => {
  const D = window.Dashledge;
  const M = window.WalkoutModel;
  const app = document.getElementById('app');
  const state = {data: null, error: null, settings: {leagues: ['ufc', 'pfl'], prelims: true, spoilers: false}, settled: false,
    pick: '', revealed: new Set(), now: () => Date.now()};

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dl-scale')) || 1;
  // CSS pixels per design unit (style.css's --u): the whole Edge is drawn on a 2560-wide
  // grid, three quarters of a Dashledge unit; every smaller tier uses Dashledge units.
  let unit = 1;
  const rowsFit = (used, row) => Math.floor((app.clientHeight / unit - used) / row);
  const day = ms => new Date(ms).toLocaleDateString([], {weekday: 'short', month: 'short', day: 'numeric'});
  const clockTime = ms => new Date(ms).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});

  // ── Leasing ─────────────────────────────────────────────────────────────────────
  // The connector fetches only what views on screen ask for: this placement's promotions,
  // and the tale of the tape for the card it shows. Renewed every two minutes.
  const viewId = Math.random().toString(36).slice(2, 12);
  let leased = '';
  function watch(force) {
    if (!state.settled) return;
    const card = chosen();
    const args = {id: viewId, leagues: M.leaguesOf(state.settings), tape: M.tapeIds(card).slice(0, 8)};
    const sig = JSON.stringify(args);
    if (!force && sig === leased) return;
    leased = sig;
    D.command('watch', args).catch(() => { leased = ''; });
  }

  // ── Which card ──────────────────────────────────────────────────────────────────
  const cards = () => M.cardsFor(state.data, state.settings);
  function chosen() {
    const list = cards();
    return list.find(c => c.id === state.pick) || list[0] || null;
  }
  const cardLabel = c => `${c.promotion} · ${M.modeOf(c) === 'results' ? 'Results' : M.modeOf(c) === 'live' ? 'Live' : day(c.start)}`;
  function switcher(list, current) {
    if (list.length < 2) return '';
    return `<div class="switch" role="group" aria-label="Cards">${list.map(c =>
      `<button data-act="pick" data-card="${esc(c.id)}" aria-pressed="${c.id === current.id}">${esc(cardLabel(c))}</button>`).join('')}</div>`;
  }
  // One button that steps to the next card, for the small tiers.
  function stepper(list, current) {
    if (list.length < 2) return '';
    const next = list[(list.findIndex(c => c.id === current.id) + 1) % list.length];
    return `<div class="switch"><button data-act="pick" data-card="${esc(next.id)}" aria-label="Show ${esc(cardLabel(next))}">${esc(cardLabel(next))} ›</button></div>`;
  }

  // ── Pieces ──────────────────────────────────────────────────────────────────────
  const SIL = '<svg viewBox="0 0 600 436" aria-hidden="true"><path d="M300 52c-54 0-90 42-90 102 0 46 19 81 46 100v28c-74 13-158 49-186 154h460c-28-105-112-141-186-154v-28c27-19 46-54 46-100 0-60-36-102-90-102z"/></svg>';
  const cut = (f, cls) => `<span class="cut ${cls}" data-photo="${esc(f.id)}" role="img" aria-label="${esc(f.name)}">${SIL}<img alt=""></span>`;
  // Past the posted start with no bout under way yet: a still line, not a clock stuck at zero.
  const countdownHtml = (target, units = 4) => {
    const t = M.countdown(target, state.now());
    if (t.past) return `<div class="verdict"><b>Walkouts soon</b><span>First bout set for ${esc(clockTime(target))}</span></div>`;
    const parts = [['d', 'DAYS'], ['h', 'HRS'], ['m', 'MIN'], ['s', 'SEC']].slice(0, units);
    return `<div class="clock" data-cd="${target}" data-units="${units}" aria-label="Starts ${esc(day(target))} ${esc(clockTime(target))}">${parts.map(([k, label], i) =>
      `${i && units === 4 ? '<div class="sep">:</div>' : ''}<div class="u"><b data-k="${k}">${M.pad(t[k])}</b><span>${label}</span></div>`).join('')}</div>`;
  };
  const billing = b => (b.billing ? `<span class="gold">${M.billingText(b)}</span> · ` : '');
  const covered = b => M.hidden(b, state.settings, state.revealed);
  // ESPN updates records once a bout is over, so a covered bout's records would give it away.
  const rec = (b, f) => (covered(b) ? '' : f.record);
  const methodClass = m => (m?.kind === 'ko' ? 'ko' : m?.kind === 'sub' ? 'sub' : '');
  // Who won, in result order: the winner first, or the red corner for a draw or no contest.
  const sides = b => { const w = M.winnerOf(b); return w ? [w, M.loserOf(b)] : b.fighters; };
  const promoLine = card => esc(card.series || card.promotion);

  function boutRow(b) {
    const [r, x] = b.fighters;
    return `<div class="bout"><div class="f">${esc(r.name)}<small>${esc(r.record)} · ${billing(b)}${esc(b.weight)}</small></div>
      <div class="x">vs</div><div class="f b">${esc(x.name)}<small>${esc(x.record)}</small></div></div>`;
  }
  function resultRow(b, cls = 'res') {
    if (b.state !== 'post') return '';
    const hide = covered(b);
    const [w, l] = sides(b);
    const won = M.winnerOf(b);
    const corner = !won || hide ? 'n' : b.fighters.indexOf(won) ? 'b' : '';
    const top = hide ? `${esc(b.fighters[0].name)} vs ${esc(b.fighters[1].name)}` : won ? esc(w.name) : `${esc(w.name)} – ${esc(l.name)}`;
    const sub = hide ? `${esc(b.weight)} · tap for the result` : won ? `def. ${esc(l.name)}<span>${esc(b.weight)}</span>` : `${esc(b.weight)}`;
    const how = hide ? '<b>Result</b><span>hidden</span>' : `<b class="${methodClass(b.method)}">${esc(M.methodText(b.method))}</b><span>${esc(M.resultLine(b))}</span>`;
    if (cls === 'mini') return `<button class="mini${hide ? ' covered' : ''}" data-act="reveal" data-bout="${esc(b.id)}"><div class="ellip"><div class="w">${top}</div><div class="l">${sub}</div></div><div class="m">${hide ? 'Hidden' : `<span class="${methodClass(b.method)}" style="margin:0;color:inherit">${esc(M.methodText(b.method))}</span>`}<span>${hide ? '' : esc(b.round ? `R${b.round} · ${b.clock}` : '')}</span></div></button>`;
    return `<button class="res${hide ? ' covered' : ''}" data-act="reveal" data-bout="${esc(b.id)}"><div class="bar ${corner}"></div><div class="ellip"><div class="w">${top}</div><div class="l">${sub}</div></div><div class="how">${how}</div></button>`;
  }
  function notice(card) {
    const err = state.data?.errors?.[card?.league];
    const old = card && M.stale(card, state.now());
    if (!err && !old) return '';
    const text = err ? `${err} · showing ${clockTime(card.at)}` : `Updated ${clockTime(card.at)}`;
    return `<div class="notice"><span>${esc(text)}</span><button data-act="retry">Retry</button></div>`;
  }

  // ── Layouts ─────────────────────────────────────────────────────────────────────
  function posterEdge(card, list) {
    const main = M.mainEvent(card), [r, b] = main.fighters;
    const segs = M.segments(card, state.settings.prelims !== false);
    const rows = Math.max(3, rowsFit(340, 58));
    return `<div class="poster">
      <div class="bill"><div class="spot"></div>${cut(r, 'l')}${cut(b, 'r mirror')}<div class="fade"></div>
        <div class="ev"><div class="t">${promoLine(card)}</div><div class="cap">${esc([card.venue, card.city].filter(Boolean).join(' · '))}</div></div>
        <div class="names" data-fit="132"><div class="nm">${esc(r.last)}</div><div class="vs">VS</div><div class="nm">${esc(b.last)}</div></div>
        <div class="recbar"><div class="rec corner-r num">${esc(r.record)}<div class="cap">${esc([r.first, r.country].filter(Boolean).join(' · '))}</div></div>
          <div class="wc"><b>${esc(main.weight)}</b><div class="cap">${main.rounds} rounds · main event</div></div>
          <div class="rec corner-b num">${esc(b.record)}<div class="cap">${esc([b.first, b.country].filter(Boolean).join(' · '))}</div></div></div>
      </div>
      <div class="side">
        <div class="top"><div><div class="cap lbl">${M.countdown(card.start, state.now()).past ? 'Fight night' : card.bouts.length > 1 ? 'First bout in' : 'Starts in'}</div>${countdownHtml(card.start)}</div>
          <div class="when">${switcher(list, card)}<div class="d">${esc(day(main.start || card.start))}</div>
            <div class="v">${esc(segs.length > 1 ? segs.slice().reverse().map(s => `${s.name} ${clockTime(s.bouts.at(-1).start)}`).join(' · ') : clockTime(card.start))}${card.broadcast ? '<br>' + esc(card.broadcast) : ''}</div></div></div>
        <div class="order" style="--cols:${Math.min(2, segs.length)}">${segs.slice(0, 2).map(s => `<div class="seg"><h4 class="cap"><span>${esc(s.name)}</span><span>${s.bouts.length} bouts</span></h4>
          ${s.bouts.slice(0, rows).map(boutRow).join('')}${s.bouts.length > rows ? `<div class="cap more">+ ${s.bouts.length - rows} more</div>` : ''}</div>`).join('')}</div>
      </div>${notice(card)}</div>`;
  }

  function posterWide(card, list) {
    const main = M.mainEvent(card), [r, b] = main.fighters;
    const next = M.segments(card, true)[0].bouts.filter(x => x !== main);
    const rows = Math.max(1, rowsFit(290, 58));
    return `<div class="wide">
      <div class="bill"><div class="spot"></div>${cut(r, 'l')}${cut(b, 'r mirror')}<div class="fade"></div>
        <div class="ev"><div class="t">${promoLine(card)}</div></div>
        <div class="names" data-fit="84"><div class="nm">${esc(r.last)}</div><div class="vs">VS</div><div class="nm">${esc(b.last)}</div></div>
        <div class="recbar"><div class="rec corner-r num">${esc(r.record)}</div><div class="wc"><b>${esc(main.weight)}</b></div><div class="rec corner-b num">${esc(b.record)}</div></div>
      </div>
      <div class="side"><div class="top"><div style="--cd:80"><div class="cap lbl">${M.countdown(card.start, state.now()).past ? 'Fight night' : 'First bout in'}</div>${countdownHtml(card.start)}</div>
        <div class="when"><div class="d">${esc(day(card.start))} · ${esc(clockTime(card.start))}</div>${stepper(list, card)}</div></div>
        <div class="order" style="--cols:1">${next.length ? `<div class="seg"><h4 class="cap"><span>Main card</span></h4>${next.slice(0, rows).map(boutRow).join('')}</div>` : ''}</div>
      </div>${notice(card)}</div>`;
  }

  function resultsEdge(card, list) {
    const main = M.mainEvent(card), [r, b] = main.fighters;
    const hide = covered(main);
    const rows = M.tapeRows(main, state.data?.tape || {}).filter(([k]) => !hide || !['Record', 'KO wins', 'Sub wins'].includes(k));
    const winBadge = f => (!hide && f.winner ? `<span class="badge" style="${f === r ? 'left' : 'right'}:${'calc(16 * var(--u))'}">WINNER</span>` : '');
    const segs = M.segments(card, state.settings.prelims !== false);
    const fit = Math.max(3, rowsFit(150, 70));
    const nick = f => (state.data?.tape?.[f.id]?.nickname ? `“${esc(state.data.tape[f.id].nickname)}”` : esc(f.country));
    return `<div class="results">
      <div class="tape"><div class="hd"><span class="cap gold">Main event${rows.length ? ' · tale of the tape' : ''}</span><span class="cap">${esc(main.weight)}</span></div>
        <div class="heads"><div class="spot"></div>${cut(r, 'l')}${cut(b, 'r mirror')}${winBadge(r)}${winBadge(b)}</div>
        <div class="nmrow"><div class="ellip">${esc(r.name)}<small>${nick(r)}</small></div><div class="ellip">${esc(b.name)}<small>${nick(b)}</small></div></div>
        <table class="tt">${(rows.length || hide ? rows : [['Record', r.record, b.record, -1]]).map(([k, x, y, e]) =>
          `<tr><td class="${e === 0 ? 'edge' : ''}">${esc(x)}</td><td>${esc(k)}</td><td class="${e === 1 ? 'edge' : ''}">${esc(y)}</td></tr>`).join('')}</table>
      </div>
      <div class="ledger"><header><span class="t ellip">${esc(card.name)}</span><span class="cap">${esc(day(card.start))}${card.city ? ' · ' + esc(card.city) : ''}</span>${switcher(list, card)}</header>
        <div class="grid" style="--cols:${Math.min(2, segs.length)}">${segs.slice(0, 2).map(s => `<div><div class="cap seglbl">${esc(s.name)}</div>${s.bouts.slice(0, fit).map(x => resultRow(x)).join('')}</div>`).join('')}</div>
      </div>${notice(card)}</div>`;
  }

  function resultsWide(card, list) {
    const main = M.mainEvent(card);
    const bouts = M.segments(card, true)[0].bouts;
    const fit = Math.max(2, rowsFit(110, 70));
    return `<div class="results" style="grid-template-columns:1fr">
      <div class="ledger"><header><span class="t ellip">${esc(card.title)}</span>${stepper(list, card)}</header>
        <div class="grid" style="--cols:1">${[main, ...bouts.filter(x => x !== main)].slice(0, fit).map(x => resultRow(x)).join('')}</div></div>${notice(card)}</div>`;
  }

  function liveEdge(card, list, wide) {
    const cur = M.current(card);
    const [r, b] = cur.fighters;
    const done = M.finished(card), next = M.upcoming(card).filter(x => x !== cur);
    const inCage = cur.state === 'in';
    const pips = Array.from({length: cur.rounds}, (_, i) => `<i class="${i + 1 < cur.round ? 'on' : i + 1 === cur.round ? 'now' : ''}"></i>`).join('');
    const stage = `<div class="stage"><div class="spot"></div>${cut(r, 'l')}${cut(b, 'r mirror')}
        <div class="topline">${inCage ? '<span class="pill"><i></i>LIVE</span>' : '<span class="pill" style="background:var(--wo-panel)">UP NEXT</span>'}
          <div class="cap">${esc([cur.segment, M.billingText(cur), cur.weight, `${cur.rounds} rounds`].filter(Boolean).join(' · '))}</div></div>
        ${inCage ? `<div class="rnd"><div class="big num"><small>ROUND</small>${cur.round || 1}</div><div class="pips">${pips}</div><div class="clk num">${esc(M.liveLine(cur, card.at, clockTime))}</div></div>` : ''}
        <div class="fn l"><span class="c"></span><b data-fit2><span>${esc(r.first)}</span><span>${esc(r.last)}</span></b><span class="rec num">${esc(r.record)}</span></div>
        <div class="fn r"><span class="c"></span><b data-fit2><span>${esc(b.first)}</span><span>${esc(b.last)}</span></b><span class="rec num">${esc(b.record)}</span></div>
      </div>`;
    if (wide) return `<div class="live" style="grid-template-columns:1fr 34%">${stage}<div class="col" style="border-right:0;border-left:1px solid var(--wo-line)"><h4 class="cap" style="display:flex;justify-content:space-between;align-items:center;margin:0 0 6px">Up next ${stepper(list, card)}</h4>
      ${next.slice(0, 4).map(x => `<div class="nx"><div class="f">${esc(x.fighters[0].last)}<small>${esc(x.fighters[0].record)}</small></div><div class="x">vs</div><div class="f b">${esc(x.fighters[1].last)}<small>${esc(x.fighters[1].record)}</small></div></div>`).join('')}</div>${notice(card)}</div>`;
    const fit = Math.max(3, rowsFit(80, 64));
    return `<div class="live">
      <div class="col"><h4 class="cap" style="display:flex;justify-content:space-between;margin:0 0 6px"><span>Results</span><span>${done.length} of ${card.bouts.length}</span></h4>
        ${done.slice(0, fit).map(x => resultRow(x, 'mini')).join('') || '<p class="cap" style="margin-top:20px">First bout under way</p>'}</div>
      ${stage}
      <div class="col"><h4 class="cap" style="display:flex;justify-content:space-between;align-items:center;margin:0 0 6px"><span>Up next</span>${switcher(list, card)}</h4>
        ${next.slice(0, Math.max(2, fit - 2)).map(x => `<div class="nx"><div class="f">${esc(x.fighters[0].last)}<small>${esc(x.fighters[0].record)}</small></div><div class="x">vs</div><div class="f b">${esc(x.fighters[1].last)}<small>${esc(x.fighters[1].record)}</small></div><div class="cap wt">${billing(x)}${esc(x.weight)}</div></div>`).join('') || '<p class="cap" style="margin-top:20px">Last bout of the night</p>'}</div>
      ${notice(card)}</div>`;
  }

  // The bout a small tier is about: the main event before and after, the cage while live.
  function focus(card) {
    const mode = M.modeOf(card);
    return mode === 'live' ? M.current(card) || M.mainEvent(card) : M.mainEvent(card);
  }
  function footFor(card, bout, units) {
    const mode = M.modeOf(card);
    if (mode === 'poster') return countdownHtml(card.start, units);
    if (mode === 'live' && bout.state === 'in') return `<div class="verdict"><span class="pill"><i></i>LIVE</span><span class="num">${esc(M.liveLine(bout, card.at, clockTime))}</span></div>`;
    if (mode === 'live') return `<div class="verdict"><b>Up next</b><span>${esc(bout.weight)}</span></div>`;
    if (covered(bout)) return `<button class="verdict" data-act="reveal" data-bout="${esc(bout.id)}" style="text-align:left;min-height:var(--dl-tap,44px)"><b>Result hidden</b><span>Tap to show</span></button>`;
    const w = M.winnerOf(bout);
    return `<div class="verdict ellip"><b class="ellip ${methodClass(bout.method)}">${esc(w ? `${w.last} · ${M.methodText(bout.method)}` : M.methodText(bout.method))}</b><span>${esc(M.resultLine(bout))}</span></div>`;
  }

  function tile(card, list) {
    const bout = focus(card), [r, b] = bout.fighters;
    const mode = M.modeOf(card);
    return `<div class="tile">
      <div class="top"><span class="cap">${promoLine(card)}</span>${stepper(list, card) || `<span class="cap gold">${esc(bout.weight)}</span>`}</div>
      <div class="face"><div class="spot"></div>${cut(r, 'l')}${cut(b, 'r mirror')}<div class="fade"></div><div class="vs">VS</div></div>
      <div class="nmz" data-fit="44"><div>${esc(r.last)}<small style="color:var(--wo-red)">${esc(rec(bout, r))}</small></div><div>${esc(b.last)}<small style="color:var(--wo-blue)">${esc(rec(bout, b))}</small></div></div>
      <div class="foot">${footFor(card, bout, 3)}${mode === 'poster' ? `<div class="w"><b>${esc(day(card.start))}</b>${esc(clockTime(card.start))}${card.city ? ' · ' + esc(card.city.split(',')[0]) : ''}</div>` : ''}</div>
      ${notice(card)}</div>`;
  }

  function strip(card, list, tiny) {
    const bout = focus(card), [r, b] = bout.fighters;
    const recs = !tiny;
    return `<div class="strip${tiny ? ' tiny' : ''}">
      <div class="top"><span class="cap">${promoLine(card)}${tiny ? '' : ' · ' + esc(bout.weight)}</span>${tiny ? '' : stepper(list, card)}</div>
      <div class="vsline" data-fit="${tiny ? 40 : 46}"><div class="nm">${esc(r.last)}${recs ? `<small>${esc(rec(bout, r))}</small>` : ''}</div><div class="vs">VS</div><div class="nm">${esc(b.last)}${recs ? `<small>${esc(rec(bout, b))}</small>` : ''}</div></div>
      <div class="foot">${footFor(card, bout, 3)}</div>
      ${tiny ? '' : notice(card)}</div>`;
  }

  // ── States ──────────────────────────────────────────────────────────────────────
  function stateView() {
    const mine = M.leaguesOf(state.settings);
    if (state.settled && !mine.length) return `<div class="state"><div class="t">Pick a promotion</div><p>Choose UFC, PFL or both for this placement.</p><button class="act" data-act="settings">Choose promotions</button></div>`;
    const errors = Object.entries(state.data?.errors || {}).filter(([k]) => mine.includes(k));
    if (state.error || (errors.length && errors.length === mine.length)) return `<div class="state"><div class="t">No card right now</div><p>${esc(errors[0]?.[1] || state.error?.message || 'The scores service didn’t answer')}. Walkout will try again shortly.</p><button class="act" data-act="retry">Retry</button></div>`;
    const loaded = state.data && mine.every(k => (state.data.leagues || []).includes(k));
    if (!loaded) return '<div class="state" aria-busy="true"><div class="cap">Loading the card…</div></div>';
    return `<div class="state"><div class="t">No event scheduled</div><p>The scores service lists no upcoming ${esc(mine.map(k => k.toUpperCase()).join(' or '))} card. Walkout checks twice a day.</p></div>`;
  }

  // ── Render ──────────────────────────────────────────────────────────────────────
  function render() {
    const list = cards();
    const card = chosen();
    if (!card) { app.innerHTML = stateView(); return; }
    const t = M.tier(app.clientWidth, app.clientHeight, scale());
    const mode = M.modeOf(card);
    app.dataset.tier = t;
    app.dataset.mode = mode;
    unit = scale() * (t === 'edge' ? .75 : 1);
    let html;
    if (t === 'edge') html = mode === 'poster' ? posterEdge(card, list) : mode === 'live' ? liveEdge(card, list) : resultsEdge(card, list);
    else if (t === 'wide') html = mode === 'poster' ? posterWide(card, list) : mode === 'live' ? liveEdge(card, list, true) : resultsWide(card, list);
    else if (t === 'tile') html = tile(card, list);
    else html = strip(card, list, t === 'tiny');
    app.innerHTML = html;
    fitNames();
    hydrate();
    watch();
  }

  // Names shrink to fit their row, never past half their size; a row still too long ends
  // in an ellipsis rather than leave its box.
  function fitNames() {
    for (const box of app.querySelectorAll('[data-fit]')) {
      const max = Number(box.dataset.fit) || 60;
      const nms = [...box.children].filter(el => !el.classList.contains('vs'));
      let fs = max;
      const set = () => nms.forEach(n => n.style.setProperty('--fs', fs));
      set();
      const over = () => box.scrollWidth > box.clientWidth + 1 || nms.some(n => n.scrollWidth > n.clientWidth + 1);
      while (over() && fs > max / 2) { fs -= Math.max(1, Math.round(max / 30)); set(); }
      if (over()) nms.forEach(n => { n.style.textOverflow = 'ellipsis'; });
    }
    for (const b of app.querySelectorAll('[data-fit2]')) {
      let fs = b.closest('.live[style]') ? 54 : 72;
      b.style.setProperty('--fs', fs);
      while ([...b.children].some(s => s.scrollWidth > b.clientWidth + 1) && fs > 36) { fs -= 3; b.style.setProperty('--fs', fs); }
    }
  }

  // Photos through Dashledge's image route; a fighter without one keeps the silhouette.
  const photos = new Map();
  function hydrate() {
    const keep = state.now() + 7 * 24 * 3600_000;
    for (const el of app.querySelectorAll('[data-photo]')) {
      const fid = el.dataset.photo;
      if (!/^\d+$/.test(fid)) continue;
      const show = url => { if (url) { el.querySelector('img').src = url; el.classList.add('has'); } };
      if (photos.has(fid)) { photos.get(fid).then(show); continue; }
      const p = D.image ? D.image(M.headshot(fid), {keepUntil: keep}).catch(() => '') : Promise.resolve('');
      photos.set(fid, p);
      p.then(show);
    }
  }

  // The countdown ticks in place: only its digits change, once a second.
  function tick() {
    for (const el of app.querySelectorAll('[data-cd]')) {
      const t = M.countdown(Number(el.dataset.cd), state.now());
      if (t.past) { render(); return; }
      for (const b of el.querySelectorAll('b[data-k]')) { const v = M.pad(t[b.dataset.k]); if (b.textContent !== v) b.textContent = v; }
    }
  }

  app.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'pick') { state.pick = btn.dataset.card; render(); }
    else if (act === 'reveal') { if (state.settings.spoilers) { state.revealed.add(btn.dataset.bout); render(); } }
    else if (act === 'retry') D.command('refresh').catch(() => {});
    else if (act === 'settings') D.settings?.open().catch(() => {});
  });

  let frame = 0;
  const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(render); };
  addEventListener('resize', schedule);
  D.onData(({data, error}) => { state.data = data; state.error = error || null; render(); });
  // The first state may come before the placement's settings: lease only once they're here,
  // so a placement never makes the connector fetch a promotion it doesn't show.
  D.subscribe(next => {
    if (!next.settings) return;
    state.settings = {...state.settings, ...next.settings};
    state.settled = true;
    render();
    watch(true);
  });
  setInterval(() => watch(true), 2 * 60_000);
  setInterval(tick, 1000);
  render();
})();
