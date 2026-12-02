// A tapped match: each quarter, every score with its player and time, the team stats and
// the leaders. The scoring comes with the match; stats and leaders come from the connector's
// `detail` command. One sheet at a time, in the look the placement uses.
(() => {
  const K = window.__siren;
  if (!K) return;
  const {D, M, esc, crest, hydrate} = K;
  const STATS = [
    ['disposals', 'Disposals'], ['kicks', 'Kicks'], ['handballs', 'Handballs'], ['marks', 'Marks'], ['tackles', 'Tackles'],
    ['inside50s', 'Inside 50s'], ['totalClearances', 'Clearances'], ['contestedPossessions', 'Contested possessions'],
    ['hitouts', 'Hitouts'], ['freesFor', 'Free kicks'], ['goalAccuracy', 'Goal accuracy %'], ['disposalEfficiency', 'Disposal efficiency %'],
  ];
  let open = null; // {id, detail, error, timer}
  const host = document.createElement('div');
  host.className = 'sheet-host';
  document.body.appendChild(host);

  const dark = () => !document.body.classList.contains('look-record');
  const club = t => crest(t, {dark: dark()});

  function timeline(m) {
    let h = 0, a = 0;
    const rows = (m.worm || []).map(([q, t, , value, side, who]) => {
      if (side === 'h') h += value; else a += value;
      const team = side === 'h' ? m.home : m.away;
      const kind = value === 6 ? 'Goal' : who === 'Rushed' ? 'Rushed' : 'Behind';
      return `<li class="${value === 6 ? 'goal' : 'behind'} ${side}"><span class="when">Q${q} ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}</span>${club(team)}<span class="what"><b>${kind}</b> ${who && who !== 'Rushed' ? esc(who) : ''}</span><span class="run">${h}–${a}</span></li>`;
    });
    return rows.length ? `<ol class="sh-tl">${rows.reverse().join('')}</ol>` : '<p class="sh-none">No scores yet.</p>';
  }
  function quarters(m) {
    const h = M.cumulative(m.home), a = M.cumulative(m.away);
    if (!h.length) return '';
    const n = Math.max(4, h.length);
    const cell = c => (c ? `${c.g}.${c.b} <small>(${c.pts})</small>` : '–');
    return `<table class="sh-q"><tr><th></th>${Array.from({length: n}, (_, i) => `<th>${i < 4 ? 'Q' + (i + 1) : 'ET'}</th>`).join('')}</tr>
      <tr><td>${esc(m.home.abbr)}</td>${Array.from({length: n}, (_, i) => `<td>${cell(h[i])}</td>`).join('')}</tr>
      <tr><td>${esc(m.away.abbr)}</td>${Array.from({length: n}, (_, i) => `<td>${cell(a[i])}</td>`).join('')}</tr></table>`;
  }
  function stats(d) {
    if (!d) return open?.error ? `<p class="sh-none">${esc(open.error)} <button type="button" class="sh-retry" data-sheet="retry">Retry</button></p>` : '<p class="sh-none">Loading the stats…</p>';
    const rows = STATS.filter(([k]) => d.stats?.home?.[k] != null && d.stats?.away?.[k] != null).map(([k, label]) => {
      const h = d.stats.home[k], a = d.stats.away[k], total = h + a || 1;
      return `<div class="sh-stat"><span class="v">${h}</span><span class="l">${label}</span><span class="v">${a}</span><span class="bar"><i style="width:${(h / total * 100).toFixed(1)}%"></i></span></div>`;
    }).join('');
    const leaders = ['home', 'away'].map(side => `<ul class="sh-lead">${(d.leaders?.[side] || []).map(l => `<li><span>${esc(l.stat)}</span><b>${esc(l.name)}</b><em>${esc(l.value)}</em></li>`).join('')}</ul>`).join('');
    return (rows || '<p class="sh-none">No team stats for this match.</p>') + (d.leaders?.home?.length ? `<h3>Leaders</h3><div class="sh-leads">${leaders}</div>` : '');
  }

  function render() {
    if (!open) { host.innerHTML = ''; return; }
    const m = K.matchById(open.id);
    if (!m) { close(); return; }
    const st = m.state === 'in' && m.phase === 'live' ? `Q${m.quarter} ${m.clock}` : M.phaseWords(m);
    const side = t => `<div class="sh-side">${club(t)}<div class="nm">${esc(t.name)}</div><div class="sc">${esc(M.scoreText(t)) || '–'}</div></div>`;
    const venue = [m.venue, open.detail?.attendance ? `${open.detail.attendance.toLocaleString()} there` : ''].filter(Boolean).join(' · ');
    // A narrow placement stacks the sections and scrolls the sheet as one.
    const narrow = innerWidth / (K.scale() * 0.75) < 1200;
    host.innerHTML = `<div class="sheet${narrow ? ' narrow' : ''}" role="dialog" aria-modal="true" aria-label="${esc(m.home.name)} v ${esc(m.away.name)}">
      <div class="sh-card"><header class="sh-head">${side(m.home)}<div class="sh-mid"><div class="t">${esc(M.title(m))}</div><div class="s">${esc(st)}</div><div class="v">${esc(venue)}</div></div>${side(m.away)}
        <button type="button" class="sh-close" data-sheet="close" aria-label="Close">✕</button></header>
      <div class="sh-body"><section class="sh-col">${m.state === 'pre' ? `<p class="sh-none">The first bounce is ${esc(M.phaseWords(m))}.</p>` : quarters(m) + '<h3>Scores</h3>' + timeline(m)}</section>
        ${m.state === 'pre' ? '' : `<section class="sh-col">${stats(open.detail)}</section>`}</div></div></div>`;
    hydrate(host);
  }

  async function load() {
    if (!open) return;
    const id = open.id;
    try {
      const d = await D.command('detail', {id});
      if (open?.id === id) { open.detail = d; open.error = ''; }
    } catch {
      if (open?.id === id && !open.detail) open.error = 'The scores service didn’t send the stats.';
    }
    render();
  }

  function close() {
    if (open?.timer) clearInterval(open.timer);
    open = null;
    host.innerHTML = '';
  }
  window.SirenDetail = {
    open(id) {
      close();
      const m = K.matchById(id);
      if (!m) return;
      open = {id, detail: null, error: ''};
      render();
      if (m.state !== 'pre') load();
      // A live match's stats refresh while the sheet is open.
      open.timer = setInterval(() => { const x = K.matchById(id); if (x?.state === 'in') load(); else render(); }, 30_000);
      host.querySelector('.sh-close')?.focus();
    },
    close,
  };
  host.addEventListener('click', e => {
    const act = e.target.closest('[data-sheet]')?.dataset.sheet;
    if (act === 'close' || e.target.classList.contains('sheet')) close();
    else if (act === 'retry') { open.error = ''; render(); load(); }
  });
  addEventListener('keydown', e => { if (e.key === 'Escape' && open) close(); });
  // New scores redraw an open sheet.
  D.onData(() => { if (open) requestAnimationFrame(render); });
})();
