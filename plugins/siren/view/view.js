// Siren's view. Lays out by the frame's real size: the full Edge, a wide or tall placement,
// a strip or a small tile. Each look renders the same model; this file holds the shared
// shell (data, settings, crests, the worm, states) and the Big Ground look.
(() => {
  const D = window.Dashledge;
  const M = window.SirenModel;
  const app = document.getElementById('app');
  const state = {raw: null, error: null, settled: false, now: () => Date.now(),
    settings: {look: 'ground', follow: [], followOnly: false, ladder: true}};
  const LOOKS = {};

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dl-scale')) || 1;
  const follow = () => (Array.isArray(state.settings.follow) ? state.settings.follow : []).map(String);
  const lookOf = () => (LOOKS[state.settings.look] ? state.settings.look : 'ground');

  // ── Pieces every look uses ────────────────────────────────────────────────────────
  // A club's crest through Dashledge's image cache; the plate holds its space meanwhile.
  // Dark looks ask for ESPN's dark-background crest first and fall back to the usual one.
  function crest(team, {dark = true} = {}) {
    const src = dark ? team.dark || team.logo : team.logo;
    return `<span class="crest" style="--tc:${esc(team.color || '#444')};--ta:${esc(team.alt || '#fff')}"${src ? ` data-src="${esc(src)}" data-alt="${esc(team.logo)}"` : ''}><img hidden alt=""><b class="plate">${esc(team.abbr)}</b></span>`;
  }
  const blobs = new Map(); // crest URL → blob URL, or false when ESPN has none
  const KEEP = () => state.now() + 7 * 24 * 3_600_000;
  function hydrate(root = app) {
    for (const el of root.querySelectorAll('.crest[data-src]')) {
      const img = el.querySelector('img');
      const show = url => { img.onload = () => { el.classList.add('loaded'); img.hidden = false; }; img.src = url; };
      const load = (url, alt) => {
        const known = blobs.get(url);
        if (known) return show(known);
        if (known === false) { if (alt && alt !== url) load(alt); return; }
        D.image(url, {keepUntil: KEEP()}).then(blob => { blobs.set(url, blob); show(blob); })
          .catch(() => { blobs.set(url, false); if (alt && alt !== url) load(alt); });
      };
      load(el.dataset.src, el.dataset.alt);
    }
  }
  // The red leather ball, drawn here: an oval with its seam and laces.
  const ball = (w = 64) => `<svg class="ball" width="${(w * scale() * 0.75).toFixed(1)}" height="${(w * 0.62 * scale() * 0.75).toFixed(1)}" viewBox="0 0 100 62" aria-hidden="true"><ellipse cx="50" cy="31" rx="47" ry="28.5" fill="#a8241c" stroke="#5e120d" stroke-width="2.5"/><path d="M8 31 Q50 18 92 31" fill="none" stroke="#5e120d" stroke-width="2"/><path d="M36 21 v7 M41 20.5 v7 M46 20.2 v7 M51 20.2 v7 M56 20.4 v7 M61 20.8 v7" stroke="#f3e6cf" stroke-width="1.6"/><path d="M35 24.6 H62" stroke="#f3e6cf" stroke-width="1.4"/></svg>`;

  // The worm is drawn after layout, at its box's real size, so its dots stay round.
  // colors: {line, home, away, grid, label}
  function drawWorms(root = app) {
    for (const el of root.querySelectorAll('.worm[data-match]')) {
      const m = matchById(el.dataset.match);
      const w = el.clientWidth, h = el.clientHeight;
      if (!m || w < 220 || h < 60) { el.innerHTML = ''; el.hidden = true; continue; }
      const c = getComputedStyle(el);
      const col = k => c.getPropertyValue('--worm-' + k).trim();
      const pad = Math.min(16, h * 0.12);
      const p = M.worm(m, w, h - pad * 2);
      const r = Math.max(2.5, Math.min(4.5, h / 34));
      el.innerHTML = `<svg viewBox="0 ${-pad} ${w} ${h}" role="img" aria-label="Margin through the match">
        <line x1="0" x2="${w}" y1="${p.mid}" y2="${p.mid}" stroke="${col('grid')}" stroke-width="1.5"/>
        ${p.quarters.map(x => `<line x1="${x}" x2="${x}" y1="${-pad}" y2="${h - pad}" stroke="${col('grid')}" stroke-width="1"/>`).join('')}
        <path d="${p.d}" fill="none" stroke="${col('line')}" stroke-width="${Math.max(2, h / 60).toFixed(1)}" stroke-linejoin="round"/>
        ${p.goals.map(g => `<circle cx="${g.x}" cy="${g.y}" r="${r.toFixed(1)}" fill="${g.side === 'h' ? col('home') : col('away')}"/>`).join('')}
        <text x="4" y="${-pad + 13}">${esc(m.home.abbr)} AHEAD</text><text x="4" y="${h - pad - 3}">${esc(m.away.abbr)} AHEAD</text></svg>`;
    }
  }
  // Lists show whole rows only: a row that doesn't fit is left out, never cut.
  function fitRows(root = app) {
    for (const list of root.querySelectorAll('[data-fit]')) {
      const bottom = list.getBoundingClientRect().bottom + 0.5;
      let shown = 0;
      for (const row of list.children) { const out = row.getBoundingClientRect().bottom > bottom; row.classList.toggle('fit-hidden', out); if (!out) shown++; }
      // A panel with no whole row to show is left out altogether.
      list.closest('.g-panel, [data-panel]')?.classList.toggle('fit-hidden', shown === 0 && list.children.length > 0);
    }
  }

  const all = () => state.raw?.matches || [];
  const matchById = matchId => [...all(), state.raw?.premiers].find(m => m && m.id === matchId);
  const roundDates = matches => {
    const starts = matches.map(m => m.start).filter(Boolean);
    if (!starts.length) return '';
    const a = new Date(Math.min(...starts)), b = new Date(Math.max(...starts));
    const fmt = (d, o) => d.toLocaleDateString([], o);
    if (a.toDateString() === b.toDateString()) return fmt(a, {weekday: 'short', day: 'numeric', month: 'short'});
    const mon = d => fmt(d, {month: 'short'});
    return a.getMonth() === b.getMonth() ? `${a.getDate()}–${b.getDate()} ${mon(b)}` : `${a.getDate()} ${mon(a)} – ${b.getDate()} ${mon(b)}`;
  };

  // What every look renders from.
  function context() {
    const data = state.raw, now = state.now();
    const w = app.clientWidth, h = app.clientHeight;
    const tier = M.tier(w, h, scale() * 0.75);
    const f = follow();
    const matches = M.shown(data?.matches, {follow: f, followOnly: state.settings.followOnly === true});
    const off = data?.offSeason === true;
    const firstBounce = off ? Math.min(...(data.matches || []).map(m => m.start).filter(Boolean)) : null;
    return {
      data, now, tier, follow: f, off,
      pieces: M.pieces(tier, state.settings.ladder !== false && !!data?.ladder),
      matches, all: data?.matches || [],
      feat: off ? null : M.featured(matches, f, now),
      round: data?.round?.name || '', dates: roundDates(data?.matches || []),
      ladder: M.ladder(data?.ladder, f), season: data?.ladder?.season,
      days: off && Number.isFinite(firstBounce) ? M.daysTo(firstBounce, now) : null,
      first: off ? (data.matches || []).filter(m => m.start === firstBounce)[0] : null,
      premiers: off ? data.premiers : null,
      mine: m => f.length > 0 && (f.includes(m.home.id) || f.includes(m.away.id)),
      liveCount: (data?.matches || []).filter(m => m.state === 'in').length,
    };
  }

  // ── States ────────────────────────────────────────────────────────────────────────
  function stateView(kind, text, sub, action) {
    return `<div class="state ${kind}">${ball(kind === 'loading' ? 80 : 96)}<p>${esc(text)}</p>${sub ? `<small>${esc(sub)}</small>` : ''}${action ? `<button class="act" type="button" data-act="${action.act}">${esc(action.label)}</button>` : ''}</div>`;
  }
  function ago(t) {
    const min = Math.round((state.now() - t) / 60_000);
    return min < 60 ? `${min} min ago` : `${Math.round(min / 60)} h ago`;
  }

  // ── Render ────────────────────────────────────────────────────────────────────────
  let renderTimer = 0;
  function render() {
    cancelAnimationFrame(renderTimer);
    const look = lookOf();
    document.body.className = 'look-' + look;
    const data = state.raw;
    let html, staleNow = false;
    if (!data && !state.error) html = stateView('loading', 'Finding the footy…');
    else if (!data || (!data.matches?.length && data.error)) html = stateView('error', data?.error || 'Siren can’t reach the scores service', 'Scores come from a free public sports feed.', {act: 'retry', label: 'Retry'});
    else {
      const ctx = context();
      if (!ctx.off && !ctx.feat && !ctx.matches.length) {
        html = state.settings.followOnly && ctx.follow.length && ctx.all.length
          ? stateView('empty', `None of your clubs play in ${ctx.round || 'this round'}.`, 'Turn off “Only clubs I follow” to see every match.', {act: 'settings', label: 'Settings'})
          : stateView('empty', 'No AFL matches on the scoreboard right now.', '', {act: 'retry', label: 'Check again'});
      } else {
        html = LOOKS[look].render(ctx);
        if (data.error || M.stale(data, state.now())) staleNow = true;
        if (staleNow) html += `<button class="stale" type="button" data-act="retry" aria-label="Scores are old: retry">${data.error ? esc(data.error) : 'Updated ' + ago(data.updated)} · Retry</button>`;
      }
    }
    app.innerHTML = html;
    app.classList.toggle('is-stale', staleNow);
    hydrate();
    fitRows();
    drawWorms();
    stampClocks();
  }
  const schedule = () => { cancelAnimationFrame(renderTimer); renderTimer = requestAnimationFrame(render); };

  // A live clock runs on between ESPN's reads (it counts up), at most 90 seconds past
  // the last one, so it never runs on into a break ESPN hasn't reported yet.
  function stampClocks() {
    for (const el of app.querySelectorAll('[data-clock]')) {
      const [mm, ss] = el.dataset.clock.split(':').map(Number);
      el.dataset.base = String(mm * 60 + ss);
    }
    tickClocks();
  }
  function tickClocks() {
    // Old or failing scores keep ESPN's last clock: a running one would claim it's live.
    const old = app.classList.contains('is-stale');
    const since = old ? 0 : Math.max(0, Math.min(90, Math.floor((state.now() - (state.raw?.updated || state.now())) / 1000)));
    for (const el of app.querySelectorAll('[data-base]')) {
      const s = Number(el.dataset.base) + since;
      el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    }
  }
  setInterval(tickClocks, 1000);

  // ── Taps ──────────────────────────────────────────────────────────────────────────
  app.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (btn) {
      if (btn.dataset.act === 'retry') D.command('refresh').catch(() => {});
      else if (btn.dataset.act === 'settings') D.settings?.open().catch(() => {});
      return;
    }
    const match = e.target.closest('[data-match]');
    if (match && match.tagName === 'BUTTON') window.SirenDetail?.open(match.dataset.match);
  });

  // ── Data, settings and the lease ──────────────────────────────────────────────────
  let offered = '';
  function offerClubs() {
    const clubs = state.raw?.clubs || [];
    if (!clubs.length || !D.settings?.offer) return;
    const options = clubs.map(c => ({value: c.id, label: c.name, detail: c.abbr}));
    const sig = JSON.stringify(options);
    if (sig === offered) return;
    offered = sig;
    D.settings.offer('follow', options).catch(() => { offered = ''; });
  }
  D.settings?.onRefresh?.(() => { offered = ''; offerClubs(); });
  // Tell the connector this view is on screen, and whether it shows the ladder. A lease,
  // renewed every two minutes while this view lives.
  const viewId = Math.random().toString(36).slice(2, 12);
  const watch = () => D.command('watch', {id: viewId, ladder: state.settings.ladder !== false}).catch(() => {});

  addEventListener('resize', schedule);
  D.onData(({data, error}) => { state.raw = data; state.error = error; offerClubs(); schedule(); });
  D.subscribe(next => {
    if (!next.settings) return;
    const before = state.settled ? String(state.settings.ladder !== false) : null;
    state.settings = {...state.settings, ...next.settings};
    state.settled = true;
    if (String(state.settings.ladder !== false) !== before) watch();
    schedule();
  });
  setInterval(() => { if (state.settled) watch(); }, 2 * 60_000);
  setInterval(() => { if (state.raw) schedule(); }, 60_000); // kick-off words and the stale chip

  // Shared with the other looks and detail.js.
  window.__siren = {D, M, state, LOOKS, esc, crest, ball, hydrate, render, schedule, matchById, scale};

  // ════════ Big Ground ═════════════════════════════════════════════════════════════
  function groundHead(m, ctx, compact) {
    const title = M.title(m, ctx.round);
    let right;
    if (m.state === 'in' && m.phase === 'live') right = `<span class="siren" aria-hidden="true"></span><span class="qtr">${compact ? 'Q' + m.quarter : esc(M.ordinal(m.quarter)) + ' qtr'}</span><span class="clk" data-clock="${esc(m.clock)}">${esc(m.clock)}</span>`;
    else right = `<span class="qtr${m.state === 'pre' ? ' dim' : ''}">${esc(M.phaseWords(m, ctx.now))}</span>`;
    return `<div class="g-head"><span class="round">${esc(title)}</span><span class="venue">${esc(m.venue)}</span><span class="sp"></span>${right}</div>`;
  }
  function groundRows(m, ctx, {nick = true, tiny = false} = {}) {
    const mg = M.margin(m);
    return ['home', 'away'].map(k => {
      const t = m[k];
      const lead = mg.leader === k || mg.leader === null;
      const fig = (v, cls = '') => `<div class="fig ${cls}${v == null ? ' none' : ''}">${v == null ? '–' : v}</div>`;
      const plate = `<div class="g-plate"><span class="bar"></span>${ctx.pieces.crests ? crest(t) : ''}<div class="nm"><div class="club">${esc(tiny ? t.abbr : t.name)}</div>${nick && t.nick ? `<div class="nick">${esc(t.nick)}</div>` : ''}</div></div>`;
      const figs = tiny ? `<div class="gb">${esc(M.gb(t) || '')}</div>${fig(t.pts, 'pts')}` : `${fig(t.g)}${fig(t.b)}${fig(t.pts, 'pts')}`;
      return `<div class="g-row ${lead ? 'lead' : 'trail'}${ctx.follow.includes(t.id) ? ' mine' : ''}" style="--tc:${esc(t.color || '#555')};--ta:${esc(t.alt || '#ddd')}">${plate}${figs}</div>`;
    }).join('');
  }
  function groundQuarters(m) {
    const h = M.cumulative(m.home), a = M.cumulative(m.away);
    const cell = (c, i) => (c[i] ? `<td class="${m.state === 'in' && i === m.quarter - 1 ? 'now' : ''}">${c[i].g}.${c[i].b}<small>${c[i].pts}</small></td>` : '<td class="none">–</td>');
    return `<table class="g-q" aria-label="Score at each quarter"><tr><th></th><th>Q1</th><th>Q2</th><th>Q3</th><th>Q4</th></tr>
      <tr><td>${esc(m.home.abbr)}</td>${[0, 1, 2, 3].map(i => cell(h, i)).join('')}</tr><tr><td>${esc(m.away.abbr)}</td>${[0, 1, 2, 3].map(i => cell(a, i)).join('')}</tr></table>`;
  }
  function groundFoot(m, ctx) {
    if (m.state === 'pre') return `<div class="g-foot solo"><div class="g-margin">${ball(70)}<div><div class="who">First bounce</div><div class="by">${esc(M.kickoff(m.start, ctx.now).time)}<small>${esc(M.kickoff(m.start, ctx.now).day)}</small></div></div></div></div>`;
    const mg = M.margin(m);
    const by = `<div><div class="who">${mg.leader ? esc(m[mg.leader].short) + (m.state === 'post' ? ' won by' : '') : 'Scores level'}</div><div class="by">${mg.by ?? '–'}<small>PTS</small></div></div>`;
    const worm = ctx.pieces.worm && m.worm?.length ? `<div class="worm" data-match="${esc(m.id)}" style="--worm-line:#f6efe0;--worm-home:#ffbf3c;--worm-away:#f6efe0;--worm-grid:rgba(246,239,224,.14)"></div>` : '';
    const quarters = ctx.pieces.quarters && m.home.q?.length ? groundQuarters(m) : '';
    return `<div class="g-foot${quarters ? '' : ' solo'}">${quarters}<div class="g-margin">${ball(70)}${by}${worm}</div></div>`;
  }
  function groundBoard(m, ctx) {
    return `<button type="button" class="g-panel g-board" data-match="${esc(m.id)}" aria-label="${esc(m.home.name)} ${esc(M.scoreText(m.home))}, ${esc(m.away.name)} ${esc(M.scoreText(m.away))}. Open match detail">
      ${groundHead(m, ctx)}<div class="g-cols" aria-hidden="true"><span></span><span>Goals</span><span>Behinds</span><span>Points</span></div>
      ${groundRows(m, ctx, {nick: ctx.pieces.nicknames})}${groundFoot(m, ctx)}</button>`;
  }
  function groundOffBoard(ctx, compact) {
    const p = ctx.premiers;
    const premiers = p ? (() => {
      const w = p.home.winner ? p.home : p.away, l = w === p.home ? p.away : p.home;
      return `<div class="g-prem"><div class="cap">${esc(p.season)}<br>Premiers</div><div class="res">${crest(w)}<span class="nm">${esc(w.name)}</span><span class="sc">${esc(M.gb(w))} <small>(${w.pts})</small></span>${crest(l)}<span class="nm lost">${esc(l.name)}</span><span class="sc lost">${esc(M.gb(l))} <small>(${l.pts})</small></span></div></div>`;
    })() : '';
    const first = ctx.first ? `${esc(ctx.first.home.short)} v ${esc(ctx.first.away.short)} · ${esc(ctx.first.venue)}` : '';
    return `<section class="g-panel g-board"><div class="g-head"><span class="round">Off-season</span>${compact ? '' : `<span class="venue">Season ${esc(ctx.data.round?.season || '')}</span>`}<span class="sp"></span>${ctx.first ? `<span class="qtr dim">Back ${esc(new Date(ctx.first.start).toLocaleDateString([], {weekday: 'short', day: 'numeric', month: 'short'}))}</span>` : ''}</div>
      <div class="g-off">${ctx.days != null ? `<div class="g-count"><span class="n fig">${ctx.days}</span><div class="l">${ctx.days === 1 ? 'Day' : 'Days'} to the first bounce<small>${first}</small></div></div>` : '<div></div>'}${premiers}</div></section>`;
  }
  function groundFixtures(ctx) {
    const rows = ctx.matches.map(m => {
      const st = M.status(m, ctx.now), done = m.state !== 'pre' && m.home.pts != null;
      const hw = done && m.home.pts >= m.away.pts, aw = done && m.away.pts > m.home.pts;
      const side = (t, win) => `<span class="s${win ? '' : ' l'}"><b>${t.pts}</b>${M.gb(t) ? `<span class="gb">${esc(M.gb(t))}</span>` : ''}</span>`;
      return `<button type="button" class="g-fx${ctx.mine(m) ? ' me' : ''}${m.state === 'in' ? ' on' : ''}${ctx.feat?.id === m.id ? ' sel' : ''}" data-match="${esc(m.id)}" aria-label="${esc(m.home.name)} v ${esc(m.away.name)}">
        <span class="st ${st.cls}">${esc(st.line1)}<br>${st.line2 ? `<span${m.state === 'in' && m.phase === 'live' && m.clock ? ` data-clock="${esc(m.clock)}"` : ''}>${esc(st.line2)}</span>` : ''}</span>
        <span class="t">${crest(m.home)}${esc(m.home.abbr)}</span>${done ? side(m.home, hw) + side(m.away, aw) : `<span class="ven">${esc(m.venue)}</span>`}<span class="t r">${crest(m.away)}${esc(m.away.abbr)}</span></button>`;
    }).join('');
    return `<section class="g-panel"><h2>${esc(m0(ctx))}<span>${esc(ctx.off ? 'Fixtures' : ctx.dates)}</span></h2><div class="g-list" data-fit>${rows}</div></section>`;
  }
  const m0 = ctx => (ctx.off && ctx.round ? `${ctx.round} · ${ctx.data.round?.season || ''}` : ctx.round || 'This round');
  function groundLadder(ctx) {
    const rows = ctx.ladder.map(r => `<div class="g-lad ${r.cut}${r.me ? ' me' : ''}" style="--tc:${esc(clubOf(r.id, ctx)?.color || '#666')}"><span class="rk">${r.rank}</span><span class="nm"><i></i>${esc(shortOf(r, ctx))}</span><span>${r.played ?? ''}</span><span>${r.won ?? ''}</span><span>${esc(r.pctText)}</span><span class="pt">${r.points ?? ''}</span></div>`).join('');
    return `<section class="g-panel"><h2>Ladder<span>${ctx.off ? 'Final · ' + esc(ctx.season || '') : esc(ctx.season || '')}</span></h2>
      <div class="g-lad hd" aria-hidden="true"><span></span><span>Club</span><span>P</span><span>W</span><span>%</span><span>Pts</span></div><div class="g-list ladder" data-fit>${rows}</div>
      <div class="g-key"><span><i></i>Finals</span><span><i class="w"></i>Wildcard</span></div></section>`;
  }
  // The ladder's club: ESPN's club list, else the round's own copy.
  function clubOf(id, ctx) {
    return (ctx.data.clubs || []).find(c => c.id === id) || ctx.all.concat(ctx.premiers ? [ctx.premiers] : []).flatMap(m => [m.home, m.away]).find(t => t.id === id);
  }
  const shortOf = (r, ctx) => clubOf(r.id, ctx)?.short || r.name;
  function groundStrip(ctx, tiny) {
    if (ctx.off) return `<div class="gs${tiny ? ' tiny' : ''}">${groundOffBoard(ctx, true).replace('class="g-panel g-board"', 'class="g-board" style="display:contents"')}</div>`;
    const m = ctx.feat, mg = M.margin(m);
    const others = ctx.matches.filter(x => x.state === 'in' && x.id !== m.id).length;
    const foot = m.state === 'pre' ? `<span>${esc(m.venue)}</span>` : mg.leader ? `<span>${esc(m[mg.leader].abbr)} ${m.state === 'post' ? 'won by' : 'by'}</span><b>${mg.by}</b>` : '<span>Scores level</span>';
    return `<button type="button" class="gs${tiny ? ' tiny' : ''}" data-match="${esc(m.id)}" aria-label="Open match detail">${groundHead(m, ctx, true)}${groundRows(m, ctx, {nick: false, tiny})}
      <div class="g-sfoot">${ball(tiny ? 40 : 48)}${foot}${!tiny && others ? `<span class="more">+${others} more live</span>` : ''}</div></button>`;
  }
  LOOKS.ground = {
    render(ctx) {
      const t = ctx.tier, p = ctx.pieces;
      if (t === 'strip' || t === 'tiny') return groundStrip(ctx, t === 'tiny');
      const board = ctx.off ? groundOffBoard(ctx) : groundBoard(ctx.feat || ctx.matches[0], ctx);
      const parts = [board];
      if (p.fixtures) parts.push(groundFixtures(ctx));
      if (p.ladder && ctx.ladder.length) parts.push(groundLadder(ctx));
      const cls = t === 'tall' ? 'tall cols-1' : `${t} cols-${parts.length}`;
      return `<div class="g ${cls}">${parts.join('')}</div>`;
    },
  };

  // ════════ The Oval ═══════════════════════════════════════════════════════════════
  // A night match from the top deck: the ground under lights, a goal square at each end,
  // each club at its own end. The oval stretches to its box; strokes keep their width.
  function ovalSvg() {
    const W = 1360, H = 672, cx = W / 2, cy = H / 2, rx = W / 2 - 8, ry = H / 2 - 8;
    const stripes = Array.from({length: 9}, (_, i) => `<rect x="${(i * W / 9).toFixed(1)}" y="0" width="${(W / 18).toFixed(1)}" height="${H}" fill="var(--sr-turf2)"/>`).join('');
    const arc = s => { const x0 = cx + s * rx, r = ry * .72; return `<path d="M${x0} ${cy - r} A ${r * .95} ${r} 0 0 ${s > 0 ? 0 : 1} ${x0} ${cy + r}" class="ln"/>`; };
    const posts = s => { const x0 = cx + s * rx; return [-21, -7, 7, 21].map((o, i) => `<line x1="${x0}" x2="${x0 + s * (i === 1 || i === 2 ? 26 : 16)}" y1="${cy + o}" y2="${cy + o}" class="post${i === 1 || i === 2 ? ' goal' : ''}"/>`).join('') + `<rect x="${s > 0 ? x0 - 30 : x0}" y="${cy - 21}" width="30" height="42" class="ln"/>`; };
    return `<svg class="ov-ground" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><defs><clipPath id="sr-ov"><ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"/></clipPath></defs>
      <ellipse cx="${cx}" cy="${cy}" rx="${rx + 6}" ry="${ry + 6}" fill="var(--sr-fence)"/><g clip-path="url(#sr-ov)"><rect width="${W}" height="${H}" fill="var(--sr-turf)"/>${stripes}</g>
      <ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" class="ln b"/><rect x="${cx - 70}" y="${cy - 70}" width="140" height="140" class="ln"/><ellipse cx="${cx}" cy="${cy}" rx="46" ry="46" class="ln"/>
      ${arc(-1)}${arc(1)}${posts(-1)}${posts(1)}</svg>`;
  }
  function ovalEnd(t, side, ctx, {score = true} = {}) {
    return `<div class="ov-end ${side}${ctx.follow.includes(t.id) ? ' mine' : ''}">${ctx.pieces.crests ? crest(t) : ''}<div class="club">${esc(ctx.tier === 'tiny' ? t.abbr : t.short)}</div>
      ${score ? `<div class="pts fig">${t.pts ?? '–'}</div><div class="gb">${esc(M.gb(t))}</div>` : ''}</div>`;
  }
  function ovalGround(ctx) {
    const small = ctx.tier === 'strip' || ctx.tier === 'tiny';
    if (ctx.off) {
      const p = ctx.premiers;
      const first = ctx.first ? new Date(ctx.first.start).toLocaleDateString([], {weekday: 'short', day: 'numeric', month: 'short'}) : '';
      return `<section class="ov">${ovalSvg()}${p ? ovalEnd(p.home, 'h', ctx) + ovalEnd(p.away, 'aw', ctx) : ''}
        <div class="ov-mid"><div class="q">Off-season${first ? ' · back ' + esc(first) : ''}</div>${ctx.days != null ? `<div class="ck fig">${ctx.days}</div><div class="sub">${ctx.days === 1 ? 'day' : 'days'} to the first bounce</div>` : ''}</div>
        ${p && !small ? `<div class="ov-tag">${esc(p.season)} Grand Final · ${esc((p.home.winner ? p.home : p.away).short)} premiers</div>` : ''}</section>`;
    }
    const m = ctx.feat, mg = M.margin(m), live = m.state === 'in' && m.phase === 'live';
    const q = live ? `<i class="dot"></i>${small ? 'Q' + m.quarter : esc(M.ordinal(m.quarter)) + ' quarter'}` : esc(M.phaseWords(m, ctx.now));
    const tag = m.state === 'pre' ? esc(m.venue) : mg.leader ? `${ball(small ? 36 : 44)}${esc(m[mg.leader][small ? 'abbr' : 'short'])} ${m.state === 'post' ? 'won by' : 'by'} ${mg.by}` : 'Scores level';
    return `<button type="button" class="ov" data-match="${esc(m.id)}" aria-label="${esc(m.home.name)} ${esc(M.scoreText(m.home))}, ${esc(m.away.name)} ${esc(M.scoreText(m.away))}. Open match detail">${ovalSvg()}
      ${ovalEnd(m.home, 'h', ctx, {score: m.state !== 'pre'})}${ovalEnd(m.away, 'aw', ctx, {score: m.state !== 'pre'})}
      <div class="ov-mid"><div class="q">${q}${small || ctx.tier === 'tall' ? '' : ' · ' + esc(m.venue)}</div>${live ? `<div class="ck fig" data-clock="${esc(m.clock)}">${esc(m.clock)}</div>` : ''}</div>
      ${ctx.pieces.worm && m.worm?.length ? `<div class="worm" data-match="${esc(m.id)}" style="--worm-line:#fff;--worm-home:#f4c95d;--worm-away:#fff;--worm-grid:rgba(255,255,255,.18)"></div>` : ''}
      <div class="ov-tag">${tag}</div></button>`;
  }
  function ovalFixtures(ctx) {
    const rows = ctx.matches.map(m => {
      const st = M.status(m, ctx.now), done = m.state !== 'pre' && m.home.pts != null;
      return `<button type="button" class="o-fx${m.state === 'in' ? ' on' : ''}${ctx.mine(m) ? ' me' : ''}" data-match="${esc(m.id)}" aria-label="${esc(m.home.name)} v ${esc(m.away.name)}"><span class="st ${st.cls}">${esc(st.line1)}<br>${st.line2 ? `<span${m.state === 'in' && m.phase === 'live' && m.clock ? ` data-clock="${esc(m.clock)}"` : ''}>${esc(st.line2)}</span>` : ''}</span>
        <span class="t">${crest(m.home)}${esc(m.home.abbr)}</span>${done ? `<span class="s${m.home.pts >= m.away.pts ? '' : ' l'}">${m.home.pts}</span><span class="s${m.away.pts > m.home.pts ? '' : ' l'}">${m.away.pts}</span>` : '<span class="s v">v</span>'}<span class="t r">${crest(m.away)}${esc(m.away.abbr)}</span></button>`;
    }).join('');
    return `<section class="o-panel"><h2>${esc(m0(ctx))}<span>${esc(ctx.off ? 'Fixtures' : ctx.dates)}</span></h2><div class="o-list" data-fit>${rows}</div></section>`;
  }
  function ovalLadder(ctx) {
    const rows = ctx.ladder.map(r => { const t = clubOf(r.id, ctx); return `<div class="o-lad ${r.cut}${r.me ? ' me' : ''}"><span class="rk">${r.rank}</span><span class="nm">${t ? crest(t) : ''}${esc(t?.short || r.name)}</span><span>${r.played ?? ''}</span><span>${esc(r.pctText)}</span><span class="pt">${r.points ?? ''}</span></div>`; }).join('');
    return `<section class="o-panel" data-panel><h2>Ladder<span>${ctx.off ? 'Final · ' : ''}${esc(ctx.season || '')}</span></h2><div class="o-lad hd" aria-hidden="true"><span></span><span>Club</span><span>P</span><span>%</span><span>Pts</span></div><div class="o-list ladder" data-fit>${rows}</div></section>`;
  }
  LOOKS.oval = {
    render(ctx) {
      const t = ctx.tier, p = ctx.pieces;
      if (t === 'strip' || t === 'tiny') return `<div class="o small ${t}">${ovalGround(ctx)}</div>`;
      const parts = [];
      if (t === 'edge' && p.fixtures) parts.push(ovalFixtures(ctx));
      parts.push(ovalGround(ctx));
      if (t !== 'edge' && p.fixtures) parts.push(ovalFixtures(ctx));
      if (p.ladder && ctx.ladder.length) parts.push(ovalLadder(ctx));
      return `<div class="o ${t} parts-${parts.length}">${parts.join('')}</div>`;
    },
  };

  // ════════ Match-day Record ═══════════════════════════════════════════════════════
  // The printed program: cream stock, black type, red leather ink, the score set as a
  // results page sets it, 14.6 (90). Light by design, whatever Dashledge's theme.
  const light = t => crest(t, {dark: false});
  function recordScore(t) {
    if (t.pts == null) return '<span class="sc none">–</span>';
    return `<span class="sc">${M.gb(t) ? `${esc(M.gb(t))} <small>(${t.pts})</small>` : t.pts}</span>`;
  }
  function recordMain(ctx) {
    const small = ctx.tier === 'strip' || ctx.tier === 'tiny', tiny = ctx.tier === 'tiny';
    if (ctx.off) {
      const p = ctx.premiers, w = p && (p.home.winner ? p.home : p.away), l = p && (w === p.home ? p.away : p.home);
      const first = ctx.first ? new Date(ctx.first.start).toLocaleDateString([], {weekday: 'long', day: 'numeric', month: 'long'}) : '';
      return `<section class="r-main"><div class="r-mast"><span class="k">Off-season</span>${small ? '' : `<span class="v">the ${esc(ctx.data.round?.season || '')} season opens ${esc(first)}</span>`}</div>
        ${ctx.days != null ? `<div class="r-count"><span class="n">${ctx.days}</span><span class="l">${ctx.days === 1 ? 'day' : 'days'} to the first bounce${!small && ctx.first ? `<small>${esc(ctx.first.home.name)} v ${esc(ctx.first.away.name)}, ${esc(ctx.first.venue)}</small>` : ''}</span></div>` : ''}
        ${p ? `<div class="r-prem"><span class="t">${esc(p.season)} premiers</span><span class="w">${tiny ? esc(w.abbr) : esc(w.name)} ${esc(M.gb(w))} (${w.pts})</span><span class="d">${tiny ? 'd' : 'defeated'} ${tiny ? esc(l.abbr) : esc(l.name)} ${esc(M.gb(l))} (${l.pts})</span></div>` : ''}</section>`;
    }
    const m = ctx.feat, mg = M.margin(m), live = m.state === 'in' && m.phase === 'live';
    const q = live ? `<i></i>${small ? 'Q' + m.quarter : esc(M.ordinal(m.quarter)) + ' quarter'} <b data-clock="${esc(m.clock)}">${esc(m.clock)}</b>` : esc(M.phaseWords(m, ctx.now));
    const lines = ['home', 'away'].map(k => {
      const t = m[k];
      return `<div class="r-line ${mg.leader && mg.leader !== k ? 'trail' : ''}${ctx.follow.includes(t.id) ? ' mine' : ''}">${ctx.pieces.crests ? light(t) : ''}<div class="nm"><div class="club">${esc(tiny ? t.abbr : small ? t.short : t.name)}</div>${ctx.pieces.nicknames && t.nick ? `<div class="nick">${esc(t.nick)}</div>` : ''}</div>${recordScore(t)}</div>`;
    }).join('');
    let foot = '';
    if (small) foot = `<div class="r-sf">${ball(tiny ? 34 : 40)}${m.state === 'pre' ? esc(m.venue) : mg.leader ? `${esc(m[mg.leader].abbr)} ${m.state === 'post' ? 'won by' : 'by'} <b>${mg.by}</b>` : 'Scores level'}</div>`;
    else if (m.state === 'pre') foot = `<div class="r-foot solo"><div class="r-stamp">${ball(96)}<div><div class="t">First bounce</div><div class="m">${esc(M.kickoff(m.start, ctx.now).day)} ${esc(M.kickoff(m.start, ctx.now).time)}</div></div></div></div>`;
    else {
      const h = M.cumulative(m.home), a = M.cumulative(m.away);
      const cell = (c, i) => (c[i] ? `<td class="${m.state === 'in' && i === m.quarter - 1 ? 'now' : ''}">${c[i].g}.${c[i].b} (${c[i].pts})</td>` : '<td class="none">—</td>');
      const table = ctx.pieces.quarters && m.home.q?.length ? `<table class="r-q"><tr><th></th>${[1, 2, 3, 4].map(i => `<th>${esc(M.ordinal(i))}</th>`).join('')}</tr>
        <tr><td>${esc(m.home.short)}</td>${[0, 1, 2, 3].map(i => cell(h, i)).join('')}</tr><tr><td>${esc(m.away.short)}</td>${[0, 1, 2, 3].map(i => cell(a, i)).join('')}</tr></table>` : '';
      const stamp = `<div class="r-stamp">${ball(96)}<div><div class="t">${mg.leader ? esc(m[mg.leader].short) + (m.state === 'post' ? ' won by' : ' lead by') : 'Scores'}</div><div class="m">${mg.leader ? `${mg.by} ${mg.by === 1 ? 'point' : 'points'}` : 'level'}</div></div></div>`;
      foot = `<div class="r-foot${table ? '' : ' solo'}">${table}${stamp}</div>`;
    }
    const mast = `<div class="r-mast"><span class="k">${esc(M.title(m, ctx.round))}</span>${small ? '' : `<span class="v">at the ${esc(m.venue)}</span>`}<span class="sp"></span><span class="q">${q}</span></div>`;
    return `<button type="button" class="r-main" data-match="${esc(m.id)}" aria-label="${esc(m.home.name)} ${esc(M.scoreText(m.home))}, ${esc(m.away.name)} ${esc(M.scoreText(m.away))}. Open match detail">${mast}${lines}${foot}</button>`;
  }
  function recordFixtures(ctx) {
    const rows = ctx.matches.map(m => {
      const st = M.status(m, ctx.now), done = m.state !== 'pre' && m.home.pts != null, hw = done && m.home.pts >= m.away.pts;
      return `<button type="button" class="r-fx${ctx.mine(m) ? ' me' : ''}" data-match="${esc(m.id)}" aria-label="${esc(m.home.name)} v ${esc(m.away.name)}"><span class="st ${st.cls}">${esc(st.line1)}<br>${st.line2 ? `<span${m.state === 'in' && m.phase === 'live' && m.clock ? ` data-clock="${esc(m.clock)}"` : ''}>${esc(st.line2)}</span>` : ''}</span>
        <span class="tt"><span class="${done ? (hw ? 'w' : 'l') : ''}">${esc(m.home.short)}</span> <i>v</i> <span class="${done ? (hw ? 'l' : 'w') : ''}">${esc(m.away.short)}</span></span>
        <span class="ss">${done ? `<b>${m.home.pts}</b>–<b>${m.away.pts}</b>` : esc(m.venue)}</span></button>`;
    }).join('');
    return `<section class="r-col"><h2>${esc(m0(ctx))}<span>${esc(ctx.off ? 'Fixtures' : ctx.dates)}</span></h2><div class="r-list" data-fit>${rows}</div></section>`;
  }
  function recordLadder(ctx) {
    const rows = ctx.ladder.map(r => `<div class="r-lad ${r.cut}${r.me ? ' me' : ''}"><span class="rk">${r.rank}</span><span class="nm">${esc(shortOf(r, ctx))}</span><span>${r.played ?? ''}</span><span>${esc(r.pctText)}</span><span class="pt">${r.points ?? ''}</span></div>`).join('');
    return `<section class="r-col" data-panel><h2>Ladder<span>${ctx.off ? 'Final · ' : ''}${esc(ctx.season || '')}</span></h2><div class="r-lad hd" aria-hidden="true"><span></span><span>Club</span><span>P</span><span>%</span><span>Pts</span></div><div class="r-list ladder" data-fit>${rows}</div></section>`;
  }
  LOOKS.record = {
    render(ctx) {
      const t = ctx.tier, p = ctx.pieces;
      if (t === 'strip' || t === 'tiny') return `<div class="rec small ${t}">${recordMain(ctx)}</div>`;
      const parts = [recordMain(ctx)];
      if (p.fixtures) parts.push(recordFixtures(ctx));
      if (p.ladder && ctx.ladder.length) parts.push(recordLadder(ctx));
      return `<div class="rec ${t} parts-${parts.length}">${parts.join('')}</div>`;
    },
  };

  if (!state.raw) render();
})();
