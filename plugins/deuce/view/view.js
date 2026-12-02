// Deuce's view: wires the SDK, keeps this placement's settings and lease, picks a size and
// hands the model to the chosen look (centre.js, board.js, sheet.js).
(() => {
  const D = window.Dashledge;
  const M = window.DeuceModel;
  const {esc} = window.DeuceKit;
  const app = document.getElementById('app');
  const state = {raw: null, error: null, settings: {}, settled: false, pinned: null, now: () => Date.now()};
  const dev = window.__DEUCE_DEV || {};
  if (dev.now) state.now = () => dev.now;

  // The lease: which tours this placement shows, renewed every two minutes.
  const viewId = Math.random().toString(36).slice(2, 12);
  const toursOf = () => M.settingsOf(state.settings).tours;
  const watch = () => D.command('watch', {id: viewId, tours: toursOf()}).catch(() => {});

  // Players to follow: offered when the list changes; a followed player stays saved.
  let offered = '';
  function offer() {
    if (!state.raw?.players?.length || !D.settings?.offer) return;
    const options = M.followOptions(state.raw.players, M.settingsOf(state.settings).follow ? [...M.settingsOf(state.settings).follow] : []);
    const key = options.map(o => o.value).join();
    if (key === offered) return;
    offered = key;
    D.settings.offer('follow', options).catch(() => { offered = ''; });
  }

  // The frame's size in CSS pixels at Dashledge's scale, in five bands.
  function size() {
    const s = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1;
    const w = innerWidth / s, h = innerHeight / s;
    if (h < 330) return w >= 560 ? 'strip' : 'tiny';
    if (w >= 1600) return 'wide';
    if (w >= 1000) return 'mid';
    return 'col';
  }

  function message({title, text = '', act = '', label = ''}) {
    return `<div class="dc-state"><h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}${act ? `<button class="dc-btn" data-act="${act}">${esc(label)}</button>` : ''}</div>`;
  }

  function render() {
    const now = state.now();
    const v = M.build(state.raw, state.settings, now, state.pinned);
    const band = size();
    app.className = `deuce s-${v.surface || 'hard'} z-${band} look-${v.look}`;
    if (!state.settled || v.state === 'loading') { app.innerHTML = '<div class="dl-loading" role="status" aria-label="Loading scores"></div>'; return; }
    if (v.state === 'choose') { app.innerHTML = message({title: 'Pick a tour', text: 'Choose ATP, WTA or both in this placement’s settings.', act: 'settings', label: 'Settings'}); return; }
    if (v.state === 'error') { app.innerHTML = message({title: 'No scores right now', text: `${v.error}. Deuce tries again on its own.`, act: 'retry', label: 'Retry'}); return; }
    if (v.state === 'empty') {
      app.innerHTML = v.hidden
        ? message({title: 'None of your players today', text: 'Other matches are on. Turn off “Only players I follow” to see them.', act: 'settings', label: 'Settings'})
        : message({title: 'No tennis right now', text: 'No tournament is scheduled for these tours yet.'});
      return;
    }
    const looks = window.DeuceLooks || {};
    const look = looks[v.look] || looks.centre;
    if (!look) { app.innerHTML = message({title: 'Deuce', text: 'This look is still loading.'}); return; }
    const stale = v.stale && state.raw?.updated
      ? `<div class="dc-stale" role="status">${v.error ? 'Scores aren’t loading · ' : ''}Updated ${esc(new Date(state.raw.updated).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}))}${v.error ? ` <button class="dc-link" data-act="retry">Retry</button>` : ''}</div>`
      : '';
    app.innerHTML = look(v, {band, now}) + stale;
  }

  app.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (btn?.dataset.act === 'retry') { D.command('refresh').catch(() => {}); return; }
    if (btn?.dataset.act === 'settings') { D.settings?.open().catch(() => {}); return; }
    const match = e.target.closest('[data-match]');
    if (match) { state.pinned = state.pinned === match.dataset.match ? null : match.dataset.match; render(); }
  });
  app.addEventListener('keydown', e => {
    const match = e.target.closest?.('[data-match]');
    if (match && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); match.click(); }
  });

  let frame = 0;
  addEventListener('resize', () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(render); });
  D.onData(({data, error}) => { state.raw = data; state.error = error; offer(); render(); });
  // Lease only once the placement's settings are here, so it never fetches a tour it hides.
  D.subscribe(next => {
    if (!next.settings) return;
    const before = state.settled ? toursOf().join() : null;
    state.settings = {...next.settings};
    state.settled = true;
    if (toursOf().join() !== before) watch();
    offer();
    render();
  });
  setInterval(() => { if (state.settled) watch(); }, 2 * 60_000);
  setInterval(render, 30_000); // times and "updated" labels
  window.__deuce = {state, render};
  render();
})();
