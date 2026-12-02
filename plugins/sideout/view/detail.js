// Match detail: opens when a match is tapped, over the court. The score comes from the
// board's data, so it opens at once; venue, recap and highlights arrive from the summary.
(() => {
  const K = window.__sideoutKit;
  const {D, M, esc} = K;
  const host = document.createElement('section');
  host.className = 'dt';
  host.hidden = true;
  host.setAttribute('role', 'dialog');
  host.setAttribute('aria-modal', 'true');
  document.body.append(host);
  // Clips play in their own layer, so a refresh that redraws the detail leaves them alone.
  const stage = document.createElement('section');
  stage.className = 'dt-clip';
  stage.hidden = true;
  stage.setAttribute('role', 'dialog');
  stage.setAttribute('aria-label', 'Highlight');
  document.body.append(stage);
  const S = {id: null, data: null, error: '', refresh: 0, idle: 0, player: null};
  const IDLE = 120_000; // back to the court after two minutes untouched
  const fromBoard = () => (K.state.data?.matches || []).find(m => m.id === S.id)
    || Object.values(K.state.data?.bracket || {}).flatMap(b => b.rounds.flatMap(r => r.matches)).find(m => m.id === S.id);
  const match = () => { const b = fromBoard(); return b?.away?.points ? b : S.data?.match || b; };
  const keepFor = m => { const d = new Date(Math.max(m?.start || 0, K.state.now())); d.setHours(23, 59, 59, 0); return d.getTime(); };
  const mins = s => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '');

  function render() {
    const m = match();
    if (!S.id || !m) { close(); return; }
    const d = S.data;
    const mode = K.state.layout?.mode || 'edge';
    const team = s => {
      const t = m[s];
      const won = m.final ? (t.winner ? ' won' : ' lost') : '';
      return `<div class="dt-team${won}">${K.logo(t, K.darkCards())}<span class="dt-name">${K.plainMark(t) ? `<span class="mark">${esc(K.plainMark(t))}</span>` : ''}${esc(t.full || t.name)}</span>
        <span class="dt-rec">${esc(t.record || '')}</span><span class="dt-sets">${m.state === 'pre' ? '' : t.sets ?? 0}</span></div>`;
    };
    const s = M.status(m, K.state.now());
    const grid = m.away.points?.length ? K.setGrid(m) : '';
    const facts = [m.round ? m.round.label + (m.round.place ? ` · ${m.round.place}` : '') : '', d?.venue?.name || m.venue, d?.venue?.city || m.city, m.tv,
      d?.attendance ? `${d.attendance.toLocaleString()} fans` : ''].filter(Boolean);
    const videos = (d?.videos || []).map(v => `<button class="dt-video" data-video="${esc(v.id)}" aria-label="Play ${esc(v.title)}">
      <span class="dt-thumb" data-src="${esc(v.thumb)}"><img alt="" hidden><b></b></span><span class="dt-vt">${esc(v.title)}</span><small>${esc(mins(v.duration))}</small></button>`).join('');
    const side = mode === 'strip' || mode === 'tiny' ? '' : `<div class="dt-side">
      ${d?.recap ? `<p class="dt-recap">${esc(d.recap)}</p>` : ''}
      ${videos ? `<h3>Highlights</h3><div class="dt-videos">${videos}</div>` : d ? (m.state === 'post' ? '<p class="quiet">No highlights for this match.</p>' : '') : S.error ? `<p class="quiet">${esc(S.error)}</p>` : '<p class="quiet">Loading…</p>'}
    </div>`;
    host.innerHTML = `<header class="dt-top"><span class="tag ${s.cls}">${s.cls === 'live' ? '<i></i>' : ''}${esc(s.cls === 'live' ? `Live · ${s.text}` : s.cls === 'pre' ? `First serve ${s.text}` : s.text)}</span>
        <span class="where">${esc(facts.join(' · '))}</span><button class="dt-close" data-close aria-label="Close">✕</button></header>
      <div class="dt-body"><div class="dt-main">${team('away')}${team('home')}${grid}</div>${side}</div>`;
    host.hidden = false;
    K.hydrate(host);
  }

  async function load() {
    const id = S.id;
    try {
      const data = await D.command('detail', {id});
      if (S.id !== id) return;
      S.data = data; S.error = '';
    } catch {
      if (S.id !== id) return;
      S.error = 'The scores service didn’t send this match’s details.';
    }
    render();
  }
  function touch() {
    clearTimeout(S.idle);
    S.idle = setTimeout(() => { if (!S.player) close(); }, IDLE);
  }
  function play(videoId) {
    const v = (S.data?.videos || []).find(x => x.id === videoId);
    if (!v || !window.playClip) return;
    stopClip();
    stage.hidden = false;
    S.player = window.playClip(stage, v.mp4, {title: v.title, keepUntil: keepFor(match()),
      onState: state => { if (state === 'ended') touch(); },
      onClose: () => { stopClip(); host.querySelector(`[data-video="${CSS.escape(videoId)}"]`)?.focus({preventScroll: true}); }});
    touch();
  }
  function stopClip() {
    S.player?.stop();
    S.player = null;
    stage.hidden = true;
    stage.innerHTML = '';
  }
  function open(id) {
    S.id = id; S.data = null; S.error = '';
    render();
    host.querySelector('[data-close]')?.focus({preventScroll: true});
    load();
    clearInterval(S.refresh);
    S.refresh = setInterval(() => { if (match()?.state === 'in') load(); else render(); }, 30_000);
    touch();
  }
  function close() {
    stopClip();
    S.id = null; S.data = null;
    clearInterval(S.refresh); clearTimeout(S.idle);
    host.hidden = true; host.innerHTML = '';
  }
  host.addEventListener('click', e => {
    touch();
    if (e.target.closest('[data-close]')) { close(); return; }
    const v = e.target.closest('[data-video]');
    if (v) play(v.dataset.video);
  });
  addEventListener('keydown', e => { if (e.key === 'Escape' && S.id && !S.player) close(); });
  // A board refresh redraws the open detail's score.
  D.onData(() => { if (S.id) requestAnimationFrame(render); });
  window.SideoutDetail = {open, close};
})();
