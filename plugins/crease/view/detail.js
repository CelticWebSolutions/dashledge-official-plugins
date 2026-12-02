// A tapped game: the score by quarter at once, then its highlights from the connector, the
// 2-point goals marked. ESPN has no box score or play-by-play for lacrosse, so that's all.
(() => {
  const K = window.__creaseKit;
  const {D, M, esc, logo, lines, statusOf, teamStyle, hydrate} = K;
  const host = document.createElement('section');
  host.className = 'detail';
  host.hidden = true;
  host.setAttribute('role', 'dialog');
  host.setAttribute('aria-modal', 'true');
  document.body.append(host);
  // Clips play in their own layer, so a refresh that redraws the detail leaves them alone.
  const stage = document.createElement('section');
  stage.className = 'clip-layer';
  stage.hidden = true;
  stage.setAttribute('role', 'dialog');
  stage.setAttribute('aria-modal', 'true');
  stage.setAttribute('aria-label', 'Highlight');
  document.body.append(stage);
  const S = {id: null, data: null, error: '', timer: 0, idle: 0, player: null, playing: false};
  const IDLE = 120_000; // back to the scores after two minutes untouched

  const game = () => (K.state.data?.games || []).find(g => g.id === S.id);
  const keepFor = () => K.state.now() + 2 * 24 * 3600_000;

  function render() {
    const g = game();
    if (!g) { close(); return; }
    const st = statusOf(g);
    const side = s => {
      const t = g[s];
      return `<div class="d-side ${s}" style="${teamStyle(t)}">${logo(t)}<div class="d-nm"><b>${t.rank ? `<sup>${t.rank}</sup>` : ''}${esc(t.loc || t.abbr)}</b><span>${esc(t.short || t.name)}</span><em>${esc(t.record)}</em></div></div>`;
    };
    const score = g.state === 'pre' ? `<div class="d-score pre">${esc(K.when(g))}</div>`
      : `<div class="d-score"><span>${esc(g.away.score ?? 0)}</span><i class="dash"></i><span>${esc(g.home.score ?? 0)}</span></div>`;
    const d = S.data;
    const clips = d?.videos?.length
      ? `<div class="d-clips">${d.videos.map(v => `<button type="button" class="d-clip" data-video="${esc(v.id)}" aria-label="${esc('Play ' + v.title)}"><span class="thumb" data-src="${esc(v.thumb)}"><img alt=""></span>${v.twoPoint ? '<b class="chip">2PT</b>' : ''}<span class="t">${esc(v.title)}</span></button>`).join('')}</div>`
      : `<p class="d-none">${S.error ? esc(S.error) : d ? (g.state === 'pre' ? 'Highlights arrive after the game.' : 'No highlights yet.') : '<span class="dl-loading">Highlights</span>'}</p>`;
    const where = [d?.venue?.name, d?.venue?.city].filter(Boolean).join(', ');
    const facts = [g.tv && `On ${g.tv}`, where, d?.attendance && `${Number(d.attendance).toLocaleString()} fans`, d?.twoPoint ? `${d.twoPoint} two-pointer${d.twoPoint > 1 ? 's' : ''} in the highlights` : ''].filter(Boolean);
    host.innerHTML = `<div class="d-wrap">
      <header class="d-top"><span class="tag">${esc(g.short)}</span><span class="status ${st.cls}">${esc(st.text)}</span><span class="meta">${esc(g.note)}</span>
        <button type="button" class="d-close" data-close aria-label="Close">✕</button></header>
      <div class="d-head">${side('away')}${score}${side('home')}</div>
      ${g.state !== 'pre' ? lines(g) : ''}
      ${facts.length ? `<p class="d-facts">${facts.map(esc).join(' · ')}</p>` : ''}
      ${clips}
    </div>`;
    hydrate(host);
  }

  async function load() {
    const id = S.id;
    try {
      const data = await D.command('detail', {id});
      if (S.id !== id) return;
      S.data = data; S.error = '';
    } catch {
      if (S.id !== id) return;
      S.error = 'The scores service didn’t send this game’s highlights.';
    }
    render();
    clearTimeout(S.timer);
    if (game()?.state === 'in') S.timer = setTimeout(load, 30_000);
  }

  function touch() {
    clearTimeout(S.idle);
    S.idle = setTimeout(() => { if (!S.playing) close(); }, IDLE);
  }
  function play(videoId) {
    const v = (S.data?.videos || []).find(x => x.id === videoId);
    if (!v?.mp4 || !window.playClip) return;
    stopClip();
    stage.hidden = false;
    S.player = window.playClip(stage, v.mp4, {title: v.title, keepUntil: keepFor(),
      onState: s => { S.playing = s === 'playing' || s === 'loading'; if (s === 'ended') touch(); },
      onClose: () => { stopClip(); host.querySelector(`[data-video="${CSS.escape(videoId)}"]`)?.focus({preventScroll: true}); }});
    touch();
  }
  function stopClip() {
    S.player?.stop();
    S.player = null; S.playing = false;
    stage.hidden = true;
    stage.replaceChildren();
  }
  function open(id) {
    if (!(K.state.data?.games || []).some(g => g.id === id)) return;
    S.id = id; S.data = null; S.error = '';
    host.hidden = false;
    document.body.classList.add('has-detail');
    render();
    host.querySelector('[data-close]')?.focus({preventScroll: true});
    load();
    touch();
  }
  function close() {
    stopClip();
    clearTimeout(S.timer); clearTimeout(S.idle);
    S.id = null; S.data = null;
    host.hidden = true;
    host.replaceChildren();
    document.body.classList.remove('has-detail');
  }

  host.addEventListener('click', e => {
    touch();
    if (e.target.closest('[data-close]')) { close(); return; }
    const clip = e.target.closest('[data-video]');
    if (clip) play(clip.dataset.video);
  });
  addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (!stage.hidden) stopClip(); else if (!host.hidden) close();
  });
  D.onData(() => { if (S.id) setTimeout(render, 0); });

  window.CreaseDetail = {open, close};
})();
