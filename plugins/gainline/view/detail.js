// A tapped match: its scoring and cards by half, and both line-ups from ESPN's summary. One
// sheet at a time, inside this view's own frame; it closes with its button or Escape.
(() => {
  const K = window.__gainline;
  if (!K) return;
  const {D, M, state, esc, crest, label, hydrate, clockOf} = K;
  const app = document.getElementById('app');
  const WORDS = {
    union: {try: 'Try', pentry: 'Penalty try', con: 'Conversion', pen: 'Penalty', drop: 'Drop goal', yellow: 'Yellow card', red: 'Red card'},
    league: {try: 'Try', pentry: 'Penalty try', con: 'Goal', pen: 'Penalty goal', drop: 'Field goal', yellow: 'Sin bin', red: 'Sent off'},
  };
  let open = null, sheet = null, lineups = null, failed = false, timer = 0, asked = 0;

  const match = () => state.data?.matches?.find(m => m.id === open) || state.raw?.matches?.find(m => m.id === open) || null;

  function moment(m, x) {
    const word = (WORDS[m.code] || WORDS.union)[x.kind] || '';
    const mark = x.kind === 'try' || x.kind === 'pentry' ? '<svg viewBox="0 0 20 34" aria-hidden="true"><path d="M3 0V34M17 0V34M3 17H17"/></svg>'
      : x.kind === 'yellow' || x.kind === 'red' ? `<span class="card ${x.kind}" aria-hidden="true"></span>` : `<span class="kick ${x.kind}" aria-hidden="true"></span>`;
    return `<li class="${x.side} ${x.kind}"><span class="min">${x.minute ?? ''}’</span><span class="ico">${mark}</span><span class="what"><b>${esc(word)}</b> ${esc(x.player)}</span><span class="team">${esc(m[x.side]?.abbr || '')}</span></li>`;
  }

  function timeline(m) {
    if (m.state === 'pre') return `<p class="quiet">Kick-off ${esc(M.kickoff(m.start, state.now()))}${m.venue ? ` at ${esc(m.venue)}` : ''}.</p>`;
    if (!m.moments.length) return '<p class="quiet">ESPN hasn’t listed this match’s scoring.</p>';
    const first = m.moments.filter(x => (x.minute ?? 0) <= 40), second = m.moments.filter(x => (x.minute ?? 0) > 40);
    const half = (title, list) => (list.length ? `<h3>${title}</h3><ol>${list.map(x => moment(m, x)).join('')}</ol>` : '');
    return half('First half', first) + half('Second half', second);
  }

  function side(which) {
    if (failed) return '';
    const l = lineups?.[which];
    if (!lineups) return '<p class="quiet">Reading the line-ups…</p>';
    if (!l?.starting?.length) return '<p class="quiet">No line-up yet.</p>';
    const player = p => `<li><span class="no">${p.jersey ?? ''}</span>${esc(p.name)}</li>`;
    return `<ol class="xv">${l.starting.map(player).join('')}</ol>${l.bench?.length ? `<h4>Bench</h4><ol class="bench">${l.bench.map(player).join('')}</ol>` : ''}`;
  }

  function render() {
    const m = match();
    if (!sheet || !m) { if (sheet && !m) close(); return; }
    const t = m.home, u = m.away;
    sheet.innerHTML = `<header>
        <button type="button" class="dclose" data-act="close-detail" aria-label="Close match">×</button>
        <span class="cap">${esc([label(m.comp), m.venue].filter(Boolean).join(' · '))}</span>${clockOf(m)}
      </header>
      <div class="dscore">${crest(t)}<span class="dn h">${esc(M.nameOf(t))}</span><b>${t.score ?? ''}</b><i></i><b>${u.score ?? ''}</b><span class="dn a">${esc(M.nameOf(u))}</span>${crest(u)}</div>
      <div class="dbody">
        <section class="dtime">${timeline(m)}</section>
        <section class="dline home"><h3>${esc(M.nameOf(t))}</h3>${side('home')}</section>
        <section class="dline away"><h3>${esc(M.nameOf(u))}</h3>${side('away')}</section>
      </div>
      ${failed ? '<div class="notice">Line-ups unavailable<button type="button" data-act="detail-retry">Retry</button></div>' : ''}`;
    hydrate(sheet);
  }

  function load() {
    const id = open, n = ++asked;
    failed = false;
    D.command('detail', {id}).then(data => { if (open === id && n === asked) { lineups = data?.lineups || {}; render(); } })
      .catch(() => { if (open === id && n === asked) { failed = true; render(); } });
  }

  function close() {
    open = null; lineups = null; failed = false;
    clearInterval(timer);
    sheet?.remove(); sheet = null;
    app.removeAttribute('aria-hidden');
  }

  window.GainlineDetail = {
    open(id) {
      close();
      open = String(id);
      if (!match()) { open = null; return; }
      sheet = document.createElement('div');
      sheet.className = 'detail';
      sheet.setAttribute('role', 'dialog');
      sheet.setAttribute('aria-label', 'Match detail');
      document.body.append(sheet);
      app.setAttribute('aria-hidden', 'true');
      render();
      load();
      // The scoring moves on with the connector's data; redraw it while the sheet is open.
      timer = setInterval(render, 15_000);
      sheet.querySelector('.dclose')?.focus();
    },
    close,
    refresh: () => { if (sheet) render(); },
  };

  document.addEventListener('click', e => {
    const btn = e.target.closest?.('.detail [data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'close-detail') close();
    else if (btn.dataset.act === 'detail-retry') { failed = false; lineups = null; render(); load(); }
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && sheet) close(); });
})();
