// Match centre: opens when a match is tapped, over the ticker, arranged for the frame's
// size. The scoreboard comes from the ticker's data, so it opens at once; the timeline,
// line-ups, stats and highlights arrive from the connector's summary.
(() => {
  const K = window.__pitchKit;
  const {D, T, esc} = K;
  const host = document.createElement('section');
  host.className = 'mc';
  host.hidden = true;
  host.setAttribute('role', 'dialog');
  host.setAttribute('aria-modal', 'true');
  document.body.append(host);
  // Highlights play over the match centre in their own layer, so a refresh that redraws it
  // leaves the clip alone.
  const stage = document.createElement('section');
  stage.className = 'mc-clip';
  stage.hidden = true;
  stage.setAttribute('role', 'dialog');
  stage.setAttribute('aria-modal', 'true');
  stage.setAttribute('aria-label', 'Highlight');
  document.body.append(stage);
  const S = {id: null, data: null, tab: 0, refresh: 0, idle: 0, player: null, playing: false};
  const IDLE = 120_000; // back to the ticker after two minutes untouched
  const dev = window.__PITCH_DEV || {};
  const match = () => (K.state.data?.matches || []).find(m => m.id === S.id);
  const W = () => K.words();
  const fmt = n => (n == null ? '' : Number(n).toLocaleString());
  // Clips and stills are kept until the end of the match's day.
  const keepFor = m => { const d = new Date(Math.max(m.start || 0, K.state.now())); d.setHours(23, 59, 59, 0); return d.getTime(); };

  // ── Pieces ───────────────────────────────────────────────────────────────────────
  function hero(m, compact) {
    const st = K.statusOf(m);
    const side = s => {
      const t = m[s];
      const goals = K.scorers(m, s).map(g => `<li><i class="ball" aria-hidden="true"></i><b>${esc(g.name)}</b> ${esc(g.mins)}</li>`).join('');
      return `<div class="mc-team ${s}">${K.logo(t)}<span class="name">${esc(t.short || t.name)}</span>${!compact && goals ? `<ul class="mc-goals">${goals}</ul>` : ''}</div>`;
    };
    const status = m.state === 'pre' ? `<span class="status pre">${esc(W().kickoff)}</span>`
      : `<span class="status ${st.cls}">${esc(m.state === 'in' && m.phase !== 'half' ? st.text : T.statusLong(m, W()))}</span>`;
    const board = m.state === 'pre' || m.phase === 'off'
      ? `<span class="board when">${esc(m.phase === 'off' ? st.text : K.kickoff(m, true))}</span>`
      : `<span class="board"><span class="digit">${esc(m.home.score ?? 0)}</span><i class="sep"></i><span class="digit">${esc(m.away.score ?? 0)}</span></span>`;
    const pens = m.home.shootout != null ? `<span class="meta">${esc(W().penalties)} ${esc(m.home.shootout)}–${esc(m.away.shootout)}</span>` : '';
    return `<div class="mc-hero${compact ? ' compact' : ''}">${side('home')}<div class="mc-mid">${status}${board}${pens}</div>${side('away')}</div>`;
  }
  function section(title, body, cls = '') {
    return body ? `<section class="mc-sec ${cls}"><h3>${esc(title)}</h3>${body}</section>` : '';
  }
  const ICON = {goal: 'ball', pen: 'ball', own: 'ball own', yellow: 'bk yellow', red: 'bk red', sub: 'swap', half: '', end: ''};
  // Events down the middle: minute in the centre, home's on the left, away's on the right.
  function events(d, max = 40) {
    const list = (d?.timeline || []).filter(e => e.kind !== 'end');
    if (!list.length) return d ? '' : '<p class="mc-wait">Loading…</p>';
    const row = e => {
      if (e.kind === 'half') return `<li class="mc-ht"><span>${esc(W().halfTime)}</span></li>`;
      const mark = e.kind === 'pen' ? ' (P)' : e.kind === 'own' ? ' (OG)' : '';
      const who = e.kind === 'sub'
        ? `<b>${esc(e.players[0] || '')}</b><small>${esc(e.players[1] || '')}</small>`
        : `<b>${esc((e.players[0] || '') + mark)}</b>${e.players[1] && e.kind === 'goal' ? `<small>${esc(e.players[1])}</small>` : ''}`;
      const body = `<span class="ev ${e.kind}"><i class="${ICON[e.kind]}" aria-hidden="true"></i><span class="who">${who}</span></span>`;
      return `<li class="${e.side}"><span class="l">${e.side === 'home' ? body : ''}</span><span class="min">${esc(e.minute)}</span><span class="r">${e.side === 'away' ? body : ''}</span></li>`;
    };
    return `<ol class="mc-events">${list.slice(-max).map(row).join('')}</ol>`;
  }

  // A side's starting eleven placed on its half of the pitch, by formation. Rows come from
  // the formation (4-2-3-1: four, two, three, one); ESPN's positions decide who goes in which
  // row (defenders before midfielders before forwards) and left from right.
  const depth = p => {
    const a = p.position || '';
    if (a === 'G' || a === 'GK') return 0;
    if (/^(CD|LB|RB|D|SW|LWB|RWB|CB)/.test(a)) return 1;
    if (/^DM/.test(a)) return 2;
    if (/^AM/.test(a)) return 4;
    if (/^(CF|F|LF|RF|ST|S|LW|RW)/.test(a)) return 5;
    return 3;
  };
  const lateral = p => { const a = p.position || ''; return /(^L|-L$)/.test(a) ? -1 : /(^R|-R$)/.test(a) ? 1 : 0; };
  function rows(lineup) {
    const xi = lineup?.xi || [];
    if (xi.length !== 11) return null;
    const counts = (lineup.formation || '').split('-').map(Number);
    if (!counts.length || counts.some(n => !n) || counts.reduce((a, b) => a + b, 0) !== 10) return null;
    const sorted = [...xi].sort((a, b) => depth(a) - depth(b));
    const out = [[sorted[0]]];
    let i = 1;
    for (const n of counts) { out.push(sorted.slice(i, i + n).sort((a, b) => lateral(a) - lateral(b))); i += n; }
    return out;
  }
  // White or near-black numbers, whichever reads on the shirt colour.
  const ink = hex => {
    const n = parseInt(String(hex || '').slice(1), 16);
    if (!Number.isFinite(n)) return '#fff';
    const [r, g, b] = [n >> 16 & 255, n >> 8 & 255, n & 255].map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
    return .2126 * r + .7152 * g + .0722 * b > .4 ? '#06120b' : '#fff';
  };
  const surname = name => String(name || '').replace(/^[A-Z]\.\s*/, '');
  function pitch(m, d) {
    const L = d?.lineups;
    if (!L?.home || !L?.away) return d ? '' : '<p class="mc-wait">Loading…</p>';
    const home = rows(L.home), away = rows(L.away);
    if (!home || !away) return lineupList(m, d);
    // Home attacks to the right from the left goal, away to the left from the right goal.
    // Facing right, a player's left is the top of the pitch; facing left, the bottom.
    const place = (r, side) => r.flatMap((row, ri) => row.map((p, pi) => {
      const x = 7 + ri * (37 / (r.length - 1 || 1));
      const y = (pi + 1) / (row.length + 1) * 100;
      return `<span class="mc-p ${side}${p.off ? ' off' : ''}" style="left:${side === 'home' ? x : 100 - x}%;top:${side === 'home' ? y : 100 - y}%"><i>${esc(p.jersey)}</i><b>${esc(surname(p.name))}</b></span>`;
    })).join('');
    const label = s => `<span class="mc-form ${s}">${K.logo(m[s])}<b>${esc(m[s].abbr)}</b>${esc(L[s].formation)}</span>`;
    return `<div class="mc-pitchwrap">${label('home')}${label('away')}<div class="mc-pitch" style="--home-c:${m.home.color || '#ddd'};--away-c:${m.away.color || '#444'};--home-t:${ink(m.home.color || '#ddd')};--away-t:${ink(m.away.color || '#444')}">
      <i class="half-line"></i><i class="centre"></i><i class="box l"></i><i class="box r"></i>${place(home, 'home')}${place(away, 'away')}</div></div>`;
  }
  function lineupList(m, d) {
    const side = s => `<div class="mc-xi"><h4>${K.logo(m[s])}${esc(m[s].abbr)} <span>${esc(d.lineups[s].formation)}</span></h4>${(d.lineups[s].xi || []).map(p =>
      `<p><i>${esc(p.jersey)}</i>${esc(p.name)}${p.off ? ' <small>↓</small>' : ''}</p>`).join('')}</div>`;
    return `<div class="mc-xis">${side('home')}${side('away')}</div>`;
  }
  const STATS = ['possession', 'shots', 'onTarget', 'corners', 'fouls', 'offsides', 'saves', 'yellow', 'red', 'passing'];
  function stats(m, d, max = 10) {
    const h = d?.stats?.home, a = d?.stats?.away;
    if (!h || !a) return d ? '' : '<p class="mc-wait">Loading…</p>';
    const pct = (key, v) => (key === 'passing' ? `${Math.round(v * 100)}%` : key === 'possession' ? `${Math.round(v)}%` : fmt(v));
    const rowsHtml = STATS.filter(k => h[k] != null && a[k] != null).slice(0, max).map(k => {
      const sum = (h[k] || 0) + (a[k] || 0);
      const share = sum ? h[k] / sum * 100 : 50;
      return `<div class="mc-stat"><span class="v">${esc(pct(k, h[k]))}</span><span class="lbl">${esc(W()[k])}</span><span class="v">${esc(pct(k, a[k]))}</span>
        <span class="bar" style="--h:${share.toFixed(1)}%"><i class="h"></i><i class="a"></i></span></div>`;
    }).join('');
    return rowsHtml ? `<div class="mc-stats" style="--home-c:${m.home.color || '#ddd'};--away-c:${m.away.color || '#888'}">${rowsHtml}</div>` : '';
  }
  function videos(m, d, max = 6) {
    const list = (d?.videos || []).slice(0, max);
    if (!list.length) return '';
    const dur = s => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '');
    return `<div class="mc-videos">${list.map(v => `<button type="button" class="mc-video" data-act="video" data-video="${esc(v.id)}" aria-label="${esc(`Play ${v.title}`)}">
      <span class="thumb" data-src="${esc(v.thumb)}" data-keep="${keepFor(m)}"><img alt="" hidden><i class="play"></i>${v.duration ? `<span class="dur">${esc(dur(v.duration))}</span>` : ''}</span>
      <span class="title">${esc(v.title)}</span></button>`).join('')}</div>`;
  }
  function commentary(d, max = 6) {
    const list = (d?.commentary || []).slice(0, max);
    return list.length ? `<ol class="mc-comm">${list.map(c => `<li><span class="min">${esc(c.minute)}</span><span>${esc(c.text)}</span></li>`).join('')}</ol>` : '';
  }
  function facts(m, d) {
    const items = [
      d?.venue?.name ? [W().venue, d.venue.name + (d.venue.city ? `, ${d.venue.city}` : '')] : m.venue ? [W().venue, m.venue] : null,
      d?.attendance ? [W().attendance, fmt(d.attendance)] : null,
      m.round ? [K.LEAGUE[m.league]?.label || '', m.round] : null,
      m.note ? ['', m.note] : null,
    ].filter(Boolean);
    const recap = d?.recap ? `<p class="mc-recap">${esc(d.recap)}</p>` : '';
    return items.length || recap ? `${recap}<dl class="mc-facts">${items.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : '';
  }

  function tabs(m, d) {
    const w = W();
    const list = [
      ['Events', events(d)],
      [w.lineups, pitch(m, d)],
      ['Stats', stats(m, d)],
      [w.highlights, videos(m, d)],
      [w.commentary, commentary(d)],
      ['Info', facts(m, d)],
    ].filter(([, body]) => body);
    return list.length ? list : [['Events', '<p class="mc-wait">Loading…</p>']];
  }
  const tabBar = list => `<nav class="mc-tabs" role="tablist">${list.map(([name], i) =>
    `<button type="button" role="tab" data-act="tab" data-tab="${i}" aria-selected="${i === S.tab % list.length}">${esc(name)}</button>`).join('')}</nav>`;
  const back = () => `<button type="button" class="mc-back" data-act="back" aria-label="Back to the scores"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>`;
  // A tile has no room for the hero: the score rides in the top bar instead.
  function topBar(m, mini) {
    const score = mini ? `<span class="mini">${K.logo(m.home)}<b>${esc(m.home.abbr)}</b>${m.state === 'pre' ? `<span class="board when">${esc(K.kickoff(m, true))}</span>`
      : `<span class="board"><span class="digit">${esc(m.home.score ?? 0)}</span><i class="sep"></i><span class="digit">${esc(m.away.score ?? 0)}</span></span>`}<b>${esc(m.away.abbr)}</b>${K.logo(m.away)}<span class="status ${K.statusOf(m).cls}">${esc(K.statusOf(m).text)}</span></span>` : '';
    return `<header class="mc-top">${back()}${mini ? score : `<span class="flag">${esc(K.LEAGUE[m.league]?.label || '')}</span>${m.round ? `<span class="round">${esc(m.round)}</span>` : ''}`}<span class="fill"></span>
      ${m.broadcast && !mini ? `<span class="tv">${esc(m.broadcast)}</span>` : ''}</header>`;
  }

  // ── Layouts ──────────────────────────────────────────────────────────────────────
  function render() {
    const m = match();
    if (!m) return close();
    const d = S.data;
    const s = K.scale(), w = innerWidth / s, h = innerHeight / s;
    const mode = K.pickMode(w, h);
    const wide = mode === 'stage' && w >= 1500;
    host.className = `mc mc-${wide ? 'full' : mode}${dev.detail ? ' still' : ''}`;
    host.setAttribute('aria-label', `${m.home.name} v ${m.away.name}`);
    const list = tabs(m, d);
    const t = S.tab % list.length;
    let html;
    if (wide) {
      // The whole Edge: the score and facts | events | the line-ups on a pitch | stats and highlights.
      html = `${topBar(m)}<div class="mc-grid">
        <div class="mc-col">${hero(m)}${facts(m, d)}</div>
        <div class="mc-col">${section('Events', events(d, 18))}</div>
        <div class="mc-col">${section(W().lineups, pitch(m, d))}</div>
        <div class="mc-col">${section('Stats', stats(m, d, 6))}${section(W().highlights, videos(m, d, 2))}</div>
      </div>`;
    } else if (mode === 'strip') {
      html = `${back()}<div class="mc-ribbon">${hero(m, true)}${section('Events', events(d, 6))}${section('Stats', stats(m, d, 4))}${section(W().highlights, videos(m, d, 2))}</div>`;
    } else if (mode === 'tile') {
      html = `${topBar(m, true)}${tabBar(list)}<div class="mc-panel">${list[t][1]}</div>`;
    } else {
      html = `${topBar(m)}${hero(m, mode !== 'stage')}${tabBar(list)}<div class="mc-panel">${list[t][1]}</div>`;
    }
    host.innerHTML = html;
    host.hidden = false;
    K.hydrate(host);
  }

  // ── Open, refresh, close ─────────────────────────────────────────────────────────
  async function load() {
    const id = S.id;
    try {
      const data = await D.command('detail', {id});
      if (S.id === id) { S.data = data; render(); }
    } catch { /* keep what's shown; the next refresh tries again */ }
  }
  function touch() {
    clearTimeout(S.idle);
    // Never back to the ticker in the middle of a highlight.
    S.idle = setTimeout(() => (S.playing ? touch() : close()), IDLE);
  }
  function play(videoId) {
    const m = match(), v = (S.data?.videos || []).find(x => x.id === videoId);
    if (!m || !v?.mp4) return;
    stopClip();
    stage.hidden = false;
    S.player = window.playClip(stage, v.mp4, {title: v.title, keepUntil: keepFor(m),
      onState: state => { S.playing = state === 'playing' || state === 'loading'; if (state === 'ended') touch(); },
      onClose: () => { stopClip(); host.querySelector(`[data-video="${CSS.escape(videoId)}"]`)?.focus({preventScroll: true}); }});
    stage.querySelector('[data-close]')?.focus({preventScroll: true});
    touch();
  }
  function stopClip() {
    S.player?.stop();
    S.player = null; S.playing = false;
    stage.hidden = true;
    stage.replaceChildren();
  }
  function open(id) {
    S.id = id; S.data = null; S.tab = 0;
    K.pause(true);
    render();
    load();
    clearInterval(S.refresh);
    S.refresh = setInterval(() => { if (match()?.state === 'in') load(); }, 30_000);
    touch();
    host.querySelector('.mc-back')?.focus({preventScroll: true});
  }
  function close() {
    stopClip();
    S.id = null; S.data = null;
    clearInterval(S.refresh); clearTimeout(S.idle);
    host.hidden = true; host.innerHTML = '';
    K.pause(false);
  }
  host.addEventListener('click', e => {
    touch();
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    if (btn.dataset.act === 'back') close();
    else if (btn.dataset.act === 'tab') { S.tab = Number(btn.dataset.tab); render(); }
    else if (btn.dataset.act === 'video') play(btn.dataset.video);
  });
  stage.addEventListener('pointerdown', touch);
  host.addEventListener('scroll', touch, true);
  addEventListener('keydown', e => {
    if (e.key !== 'Escape') return;
    if (S.player) stopClip(); else if (S.id) close();
  });
  addEventListener('resize', () => { if (S.id) render(); });
  // A new scoreboard redraws the header with the latest score.
  D.onData(() => { if (S.id) setTimeout(render, 0); });
  window.PitchsideDetail = {open, close};
  // Development screenshots: __PITCH_DEV.detail opens a match straight away.
  if (dev.detail) setTimeout(() => { open(dev.detail); S.tab = dev.tab || 0; }, 0);
})();
