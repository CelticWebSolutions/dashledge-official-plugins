// Game detail: opens when a game is tapped, over the ticker, arranged for the frame's size.
// Sections appear only when the summary has them; the scoreboard alone already fills the
// header, so the view opens at once and the rest arrives from the connector.
(() => {
  const K = window.__scoresKit;
  const {D, esc} = K;
  const host = document.createElement('section');
  host.className = 'detail';
  host.hidden = true;
  host.setAttribute('role', 'dialog');
  host.setAttribute('aria-modal', 'true');
  document.body.append(host);
  // Highlights play over the detail in their own layer, so a refresh that redraws the
  // detail leaves the clip alone.
  const stage = document.createElement('section');
  stage.className = 'd-clip-layer';
  stage.hidden = true;
  stage.setAttribute('role', 'dialog');
  stage.setAttribute('aria-modal', 'true');
  stage.setAttribute('aria-label', 'Highlight');
  document.body.append(stage);
  const S = {id: null, data: null, tab: 0, timer: 0, refresh: 0, idle: 0, player: null, playing: false};
  const IDLE = 120_000; // back to the ticker after two minutes untouched
  const GT = 'https://game-thumbs.swvn.io';
  const THUMBS = {nfl: 'nfl', nba: 'nba', mlb: 'mlb', nhl: 'nhl', cfb: 'ncaaf', cbb: 'ncaam', wnba: 'wnba', wcbb: 'ncaaw'};

  const dev = window.__SCORES_DEV || {};
  const game = () => (K.state.data?.games || []).find(g => g.id === S.id);
  const other = side => (side === 'home' ? 'away' : 'home');
  const fmt = n => (n == null ? '' : Number(n).toLocaleString());
  const periodName = (g, p) => {
    const L = K.LEAGUE[g.league] || {periods: 4};
    if (p > L.periods) return p - L.periods > 1 ? `${p - L.periods}OT` : 'OT';
    return L.unit === 'Q' ? `Q${p}` : L.unit === 'H' ? `${K.ordinal(p)}` : K.ordinal(p);
  };

  // ── Sections ─────────────────────────────────────────────────────────────────────
  function art(g) {
    const a = g.away.slug, h = g.home.slug, lg = THUMBS[g.league];
    if (!a || !h || !lg || !/^[a-z0-9-]+$/.test(a + h)) return '';
    return `${GT}/${lg}/${a}/${h}/thumb.png?aspect=16-9&style=6&logo=true&fallback=true`;
  }
  // Kept until the end of the game's day (local time), or an hour past now while it runs on.
  function keepFor(g) {
    const end = new Date(g.start || Date.now()); end.setHours(23, 59, 59, 0);
    return Math.max(end.getTime(), g.state === 'in' ? Date.now() + 3600_000 : 0);
  }
  function hero(g, compact) {
    const st = K.statusOf(g), sub = K.subOf(g);
    const won = s => g.state === 'post' && (g[s].winner || (g[s].score ?? 0) > (g[other(s)].score ?? 0));
    const side = s => {
      const t = g[s];
      const poss = g.state === 'in' && g.situation?.possession === s ? `<i class="poss${g.situation.redZone ? ' rz' : ''}" aria-label="has the ball"></i>` : '';
      return `<div class="d-team ${s}${g.state === 'post' && !won(s) ? ' lost' : ''}">${K.logo(t)}
        <span class="abbr">${t.rank ? `<span class="rank">${t.rank}</span>` : ''}${esc(t.abbr)}${poss}</span>
        ${compact ? '' : `<span class="d-name">${esc(t.location || t.short)}</span>`}${t.record ? `<span class="d-rec">${esc(t.record)}</span>` : ''}</div>`;
    };
    const score = s => `<span class="score${g.state === 'post' && !won(s) ? ' dim' : ''}${g.changed === s ? ' flash' : ''}">${esc(g[s].score ?? '')}</span>`;
    const middle = g.state === 'pre'
      ? `<span class="d-when">${esc(K.startLabel(g, true))}</span>`
      : `<div class="d-scores">${score('away')}<i class="dash"></i>${score('home')}</div>`;
    return `<div class="d-hero" style="--away-c:${g.away.color || '#444'};--home-c:${g.home.color || '#444'}">
      ${side('away')}
      <div class="d-mid">${middle}<span class="status ${st.cls}">${esc(g.state === 'pre' ? (g.broadcast || 'Upcoming') : st.text)}</span>${sub.text && g.state === 'in' ? `<span class="situ${sub.rz ? ' rz' : ''}">${esc(sub.text)}</span>` : ''}</div>
      ${side('home')}
    </div>`;
  }
  // Two stacked team rows, for narrow scoreboards (the small tile).
  function heroRows(g) {
    const st = K.statusOf(g), sub = K.subOf(g);
    const row = s => {
      const t = g[s], lost = g.state === 'post' && (t.score ?? 0) < (g[other(s)].score ?? 0);
      const poss = g.state === 'in' && g.situation?.possession === s ? `<i class="poss${g.situation.redZone ? ' rz' : ''}" aria-label="has the ball"></i>` : '';
      return `<div class="d-row${lost ? ' lost' : ''}${g.changed === s ? ' flash' : ''}">${K.logo(t)}<span class="abbr">${t.rank ? `<span class="rank">${t.rank}</span>` : ''}${esc(t.abbr)}${poss}</span><span class="score">${g.state === 'pre' ? '' : esc(t.score ?? '')}</span></div>`;
    };
    return `<div class="d-rows"><span class="status ${st.cls}">${esc(g.state === 'pre' ? K.startLabel(g, true) : st.text)}</span>${row('away')}${row('home')}${sub.text ? `<span class="d-rows-sub${sub.rz ? ' rz' : ''}">${esc(sub.text)}</span>` : ''}</div>`;
  }
  function section(title, body, cls = '') {
    return body ? `<section class="d-sec ${cls}"><h3>${esc(title)}</h3>${body}</section>` : '';
  }
  function linescore(g, d) {
    const ls = d?.linescore;
    const n = Math.max(ls?.away?.length || 0, ls?.home?.length || 0);
    if (!n) return '';
    const head = Array.from({length: n}, (_, i) => `<th>${esc(periodName(g, i + 1))}</th>`).join('');
    const row = s => `<tr class="${g.state === 'post' && (g[s].score ?? 0) < (g[other(s)].score ?? 0) ? 'lost' : ''}"><th>${K.logo(g[s])}<span class="abbr">${esc(g[s].abbr)}</span></th>${Array.from({length: n}, (_, i) => `<td>${esc(ls[s][i] ?? '')}</td>`).join('')}<td class="t">${esc(g[s].score ?? '')}</td></tr>`;
    return section('Line score', `<table class="d-ls"><thead><tr><th></th>${head}<th class="t">T</th></tr></thead><tbody>${row('away')}${row('home')}</tbody></table>`, 'ls');
  }
  function info(g, d) {
    const chips = [];
    const tv = d?.broadcasts?.length ? d.broadcasts : g.broadcast ? [g.broadcast] : [];
    if (tv.length) chips.push(`<span class="chip tv"><b>TV</b>${tv.map(esc).join(' · ')}</span>`);
    if (d?.venue?.name) chips.push(`<span class="chip">${esc(d.venue.name)}${d.venue.city ? ` · ${esc(d.venue.city)}` : ''}</span>`);
    if (d?.attendance) chips.push(`<span class="chip">Attendance ${fmt(d.attendance)}</span>`);
    if (d?.weather?.temp != null && g.state !== 'post') chips.push(`<span class="chip">${esc(d.weather.temp)}°${d.weather.rain ? ` · ${esc(d.weather.rain)}% rain` : ''}${d.weather.gust ? ` · gusts ${esc(d.weather.gust)} mph` : ''}</span>`);
    if (d?.odds?.line && g.state !== 'post') chips.push(`<span class="chip">${esc(d.odds.line)}${d.odds.total ? ` · O/U ${esc(d.odds.total)}` : ''}</span>`);
    if (d?.series) chips.push(`<span class="chip">${esc(d.series)}</span>`);
    return chips.length ? section('Game info', `<div class="chips">${chips.join('')}</div>`, 'info') : '';
  }
  function recap(g, d) {
    return d?.recap ? `<section class="d-sec recap"><h3>${g.state === 'pre' ? 'Preview' : g.state === 'post' ? 'Recap' : 'Storyline'}</h3><p>${esc(d.recap)}</p></section>` : '';
  }
  function winProb(g, d) {
    const wp = d?.winProbability;
    if (!wp?.length) return '';
    const W = 300, H = 90, n = wp.length - 1;
    const pts = wp.map((v, i) => `${(i / n * W).toFixed(1)},${((1 - v) * H).toFixed(1)}`).join(' ');
    const last = wp.at(-1), lead = last >= .5 ? 'home' : 'away', pct = Math.round((lead === 'home' ? last : 1 - last) * 100);
    const body = `<div class="d-wp" style="--away-c:${g.away.color || '#888'};--home-c:${g.home.color || '#888'}">
      <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
        <defs><clipPath id="wp-top"><rect width="${W}" height="${H / 2}"/></clipPath><clipPath id="wp-bot"><rect y="${H / 2}" width="${W}" height="${H / 2}"/></clipPath></defs>
        <polygon class="home" clip-path="url(#wp-top)" points="0,${H / 2} ${pts} ${W},${H / 2}"/>
        <polygon class="away" clip-path="url(#wp-bot)" points="0,${H / 2} ${pts} ${W},${H / 2}"/>
        <line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}"/><polyline points="${pts}"/></svg>
      <div class="d-wp-labels"><span class="pct">${K.logo(g[lead])}<b>${esc(g[lead].abbr)}</b> ${pct}%</span>
        <span class="key"><i style="background:${g.home.color || '#888'}"></i>${esc(g.home.abbr)} above<i style="background:${g.away.color || '#888'}"></i>${esc(g.away.abbr)} below</span></div>
    </div>`;
    return section(g.state === 'post' ? 'Win probability' : 'Win probability · live', body, 'wp');
  }
  function leaders(g, d, side) {
    const rows = (d?.leaders || []).filter(l => !side || l.side === side);
    if (!rows.length) return '';
    const html = rows.map(l => `<div class="d-leader" style="--tc:${g[l.side]?.color || '#555'}">
      <span class="shot" data-src="${esc(l.headshot)}"><img alt="" hidden><span>${esc((l.name || '?').split(' ').pop().slice(0, 2))}</span></span>
      <span class="who"><b>${esc(l.name)}</b><small>${esc([l.abbr, l.position].filter(Boolean).join(' · '))}</small><span class="cat">${esc(l.category)}</span></span>
      <span class="val">${esc(l.value)}</span></div>`).join('');
    return section(side ? `${g[side].abbr} leaders` : g.state === 'pre' ? 'Season leaders' : 'Game leaders', `<div class="d-leaders">${html}</div>`, 'leaders');
  }
  function scoring(g, d, max = 12) {
    const rows = (d?.scoring || []).slice(0, max);
    if (!rows.length) return '';
    const html = rows.map(p => `<div class="d-play" style="--tc:${g[p.side]?.color || '#555'}">
      <span class="when">${esc(periodName(g, p.period || 1))}<small>${esc(p.clock)}</small></span>
      ${p.side ? K.logo(g[p.side]) : '<span></span>'}
      <span class="what"><b>${esc(p.type)}</b>${esc(p.text)}</span>
      <span class="sc"><span class="${p.side === 'away' ? 'hit' : ''}">${esc(p.away ?? '')}</span>–<span class="${p.side === 'home' ? 'hit' : ''}">${esc(p.home ?? '')}</span></span></div>`).join('');
    return section(g.league === 'nhl' ? 'Goals' : 'Scoring', `<div class="d-plays">${html}</div>`, 'scoring');
  }
  function videos(g, d, max = 8) {
    const list = (d?.videos || []).filter(v => v.mp4).slice(0, max);
    if (!list.length) return '';
    const dur = s => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '');
    const html = list.map(v => `<button type="button" class="d-video" data-act="video" data-video="${esc(v.id)}" aria-label="Play highlight: ${esc(v.title)}">
      <span class="thumb" data-src="${esc(v.thumb)}"><img alt="" hidden><i class="play" aria-hidden="true"></i>${v.duration ? `<span class="dur">${dur(v.duration)}</span>` : ''}</span>
      <span class="title">${esc(v.title)}</span></button>`).join('');
    return section('Highlights', `<div class="d-videos">${html}</div>`, 'videos');
  }
  function form(g, d) {
    const lf = d?.lastFive || {};
    if (!lf.away && !lf.home) return '';
    const row = s => lf[s] ? `<div class="d-form">${K.logo(g[s])}<span class="abbr">${esc(g[s].abbr)}</span><span class="wl">${lf[s].map(e => `<i class="${e.result === 'W' ? 'w' : e.result === 'L' ? 'l' : 't'}" title="${esc(`${e.result} ${e.score} ${e.opponent}`)}">${esc(e.result)}</i>`).join('')}</span></div>` : '';
    return section('Last five', row('away') + row('home'), 'form');
  }
  function injuries(g, d) {
    const inj = d?.injuries || {};
    const col = s => (inj[s]?.length ? `<div class="d-inj"><h4>${K.logo(g[s])}<span class="abbr">${esc(g[s].abbr)}</span></h4>${inj[s].slice(0, 4).map(i => `<p><b>${esc(i.name)}</b> ${esc(i.position)}<span>${esc(i.status)}</span></p>`).join('')}</div>` : '');
    const body = col('away') + col('home');
    return body ? section('Injuries', `<div class="d-injs">${body}</div>`, 'injuries') : '';
  }
  function teamStats(g, d) {
    const ts = d?.teamStats || {};
    if (!ts.away?.length || !ts.home?.length) return '';
    const want = /total yards|turnovers|possession|field goal %|3pt %|rebounds|shots|power play|faceoff|hits|1st downs|penalties|assists/i;
    const rows = ts.away.filter(s => want.test(s.label)).slice(0, 6).map(s => {
      const h = ts.home.find(x => x.label === s.label);
      if (!h) return '';
      const a = parseFloat(s.value) || 0, b = parseFloat(h.value) || 0, sum = a + b || 1;
      return `<div class="d-stat"><span class="v">${esc(s.value)}</span><span class="bar"><i style="--w:${(a / sum * 100).toFixed(1)}%;background:${g.away.color || '#888'}"></i><i style="--w:${(b / sum * 100).toFixed(1)}%;background:${g.home.color || '#888'}"></i></span><span class="v">${esc(h.value)}</span><span class="lbl">${esc(s.label)}</span></div>`;
    }).join('');
    return rows ? section('Team stats', `<div class="d-stats"><div class="d-stat head"><span class="v">${esc(g.away.abbr)}</span><span></span><span class="v">${esc(g.home.abbr)}</span></div>${rows}</div>`, 'stats') : '';
  }
  function artPanel(g) {
    const url = art(g);
    return url ? `<div class="d-art" data-src="${esc(url)}" data-keep="${keepFor(g)}"><img alt="" hidden><div class="d-art-plate"></div></div>` : '';
  }

  // Tabs for the smaller layouts: only those with something in them.
  function tabs(g, d) {
    const list = [
      ['Summary', [linescore(g, d), info(g, d), recap(g, d), winProb(g, d)]],
      ['Highlights', [videos(g, d)]],
      ['Plays', [scoring(g, d)]],
      ['Leaders', [leaders(g, d, 'away'), leaders(g, d, 'home')]],
      ['Matchup', [form(g, d), injuries(g, d)]],
      ['Stats', [teamStats(g, d)]],
    ].map(([name, parts]) => [name, parts.filter(Boolean)]).filter(([, parts]) => parts.length);
    return list.length ? list : [['Summary', ['<p class="d-wait">Loading game details…</p>']]];
  }
  function tabBar(list) {
    return `<nav class="d-tabs" role="tablist">${list.map(([name], i) => `<button type="button" role="tab" data-act="tab" data-tab="${i}" aria-selected="${i === S.tab % list.length}">${esc(name)}</button>`).join('')}</nav>`;
  }
  const back = () => `<button type="button" class="d-back" data-act="back" aria-label="Back to scores"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>`;
  function topBar(g, d, withScore) {
    const st = K.statusOf(g);
    const won = sd => g.state === 'post' && (g[sd].score ?? 0) >= (g[other(sd)].score ?? 0);
    const score = withScore && g.state !== 'pre'
      ? `<span class="d-topscore">${K.logo(g.away)}<span class="abbr">${esc(g.away.abbr)}</span><span class="score${g.state === 'post' && !won('away') ? ' dim' : ''}">${esc(g.away.score ?? '')}</span><i class="dash"></i><span class="score${g.state === 'post' && !won('home') ? ' dim' : ''}">${esc(g.home.score ?? '')}</span><span class="abbr">${esc(g.home.abbr)}</span>${K.logo(g.home)}</span>`
      : withScore ? `<span class="d-topscore">${K.logo(g.away)}<span class="abbr">${esc(g.away.abbr)}</span><span class="at">at</span><span class="abbr">${esc(g.home.abbr)}</span>${K.logo(g.home)}<span class="d-when-sm">${esc(K.startLabel(g, true))}</span></span>` : '';
    const tv = (d?.broadcasts?.length ? d.broadcasts : g.broadcast ? [g.broadcast] : []).slice(0, 2);
    return `<header class="d-top">${back()}<span class="d-league">${esc(K.LEAGUE[g.league]?.label || '')}</span>${score}
      ${withScore && g.state !== 'pre' ? `<span class="status ${st.cls}">${esc(st.text)}</span>` : ''}${g.state === 'in' && withScore && K.subOf(g).text ? `<span class="situ${K.subOf(g).rz ? ' rz' : ''}">${esc(K.subOf(g).text)}</span>` : ''}<span class="d-fill"></span>
      ${tv.length ? `<span class="chip tv"><b>TV</b>${tv.map(esc).join(' · ')}</span>` : ''}
      ${d?.venue?.name ? `<span class="d-venue">${esc(d.venue.name)}</span>` : ''}</header>`;
  }

  // ── Layouts ──────────────────────────────────────────────────────────────────────
  function render() {
    const g = game();
    if (!g) return close();
    const d = S.data;
    const s = K.scale(), w = innerWidth / s, h = innerHeight / s;
    const mode = K.pickMode(w, h);
    const wide = mode === 'stage' && w >= 1500;
    host.className = `detail d-${wide ? 'full' : mode}${mode === 'strip' && h < 150 ? ' d-micro' : ''}${dev.detail ? ' still' : ''}`;
    host.style.setProperty('--away-c', g.away.color || '#444');
    host.style.setProperty('--home-c', g.home.color || '#444');
    host.setAttribute('aria-label', `${g.away.name} at ${g.home.name}`);
    const list = tabs(g, d);
    const t = S.tab % list.length;
    let html;
    if (wide) {
      // Full page: matchup art and line score | win probability and leaders | highlights and scoring.
      const hasPlay = d?.scoring?.length || d?.videos?.length;
      // Four columns: matchup art and game info | line score and win probability (or form) |
      // leaders | highlights and scoring (or injuries and the preview).
      const artHtml = artPanel(g);
      html = `${topBar(g, d, !!artHtml)}<div class="d-grid">
        <div class="d-col">${artHtml ? `<div class="d-artwrap">${artHtml}</div>` : hero(g)}${info(g, d)}</div>
        <div class="d-col">${linescore(g, d)}${winProb(g, d) || form(g, d)}${g.state === 'post' ? recap(g, d) : ''}</div>
        <div class="d-col">${leaders(g, d)}</div>
        <div class="d-col">${hasPlay ? videos(g, d, 2) + scoring(g, d, 6) : injuries(g, d) + recap(g, d)}</div>
      </div>`;
    } else if (mode === 'stage') {
      html = `${topBar(g, d)}${hero(g)}${tabBar(list)}<div class="d-panel two">${list[t][1].join('')}</div>`;
    } else if (mode === 'column') {
      html = `${topBar(g, d)}${hero(g, true)}${tabBar(list)}<div class="d-panel">${list[t][1].join('')}</div>`;
    } else if (mode === 'tile') {
      html = `<div class="d-tile-left">${back()}${heroRows(g)}</div><div class="d-tile-right">${tabBar(list)}<div class="d-panel">${list[t][1][0]}</div></div>`;
    } else {
      // Strip: a ribbon of panels that scrolls sideways.
      const parts = [linescore(g, d), winProb(g, d), (d?.scoring?.length ? scoring(g, d, 3) : ''), videos(g, d, 3), leaders(g, d), info(g, d), form(g, d)].filter(Boolean);
      html = `${back()}<div class="d-ribbon">${hero(g, true)}${parts.join('')}</div>`;
    }
    host.innerHTML = html;
    host.hidden = false;
    K.hydrate(host); // logos, headshots, highlight stills and matchup art, through Dashledge
    fitTables(host);
  }
  // A line score with overtimes or extra innings can be wider than its panel. Never let it
  // spill: drop the logos and close up the cells, then leave out the earliest periods (each
  // column keeps its label, and the total stays), and only then shrink what's left a little.
  const MIN_ZOOM = .85;
  function fitTables(root) {
    for (const table of root.querySelectorAll('.d-ls')) {
      table.style.zoom = '';
      table.classList.remove('tight');
      const box = table.parentElement, pad = getComputedStyle(box);
      const room = box.clientWidth - parseFloat(pad.paddingLeft) - parseFloat(pad.paddingRight);
      if (room <= 0 || table.scrollWidth <= room) continue;
      table.classList.add('tight');
      const rows = [...table.rows], periods = rows[0].cells.length - 2;
      for (let hide = 1; hide < periods && table.scrollWidth * MIN_ZOOM > room; hide++) {
        for (const row of rows) row.cells[hide].hidden = true;
      }
      if (table.scrollWidth > room) table.style.zoom = String(Math.floor(room / table.scrollWidth * 100) / 100);
    }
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
    const g = game(), v = (S.data?.videos || []).find(x => x.id === videoId);
    if (!g || !v?.mp4) return;
    stopClip();
    stage.hidden = false;
    S.player = window.playClip(stage, v.mp4, {title: v.title, keepUntil: keepFor(g),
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
    S.refresh = setInterval(() => { if (game()?.state === 'in') load(); }, 30_000);
    touch();
    host.querySelector('.d-back')?.focus({preventScroll: true});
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
  D.onData(() => { if (S.id) render(); });
  window.ScoresDetail = {open, close};
  // Development screenshots: ?detail=<game id> opens it straight away, ?tab=N picks a tab.
  if (dev.detail) { open(dev.detail); S.tab = dev.tab || 0; render(); }
  if (dev.detail && dev.clip) setTimeout(() => play((S.data?.videos || []).find(v => v.mp4)?.id), 0);
})();
