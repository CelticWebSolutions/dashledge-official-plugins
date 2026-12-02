// Crease's scores view. One set of markup for every look: `body[data-look]` picks the
// stylesheet, and the frame's size picks which whole pieces show (CreaseModel.tier).
(() => {
  const D = window.Dashledge;
  const M = window.CreaseModel;
  const app = document.getElementById('app');
  const state = {raw: null, data: null, error: null, w: 0, h: 0, tier: '', now: () => Date.now(),
    settings: {leagues: ['pll', 'nll'], look: 'crease', side: 'auto', finals: true, followedOnly: false}};
  const LOOKS = ['crease', 'paper', 'stick'];

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1;
  const colorOk = c => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#3a4252');

  // ── This placement's lease ────────────────────────────────────────────────────────
  // Which leagues, side panels and highlight reels to fetch: renewed every two minutes while
  // this view lives, so nothing nobody shows is fetched.
  const viewId = Math.random().toString(36).slice(2, 12);
  function lease() {
    const leagues = M.leaguesOf(state.settings);
    const pieces = M.PIECES[state.tier] || M.PIECES.edge;
    return {
      id: viewId, leagues,
      panels: pieces.panel ? M.panelLeagues(state.settings.side, leagues) : [],
      clips: pieces.clips ? leagues : [],
    };
  }
  let leased = '', settled = false;
  function watch(force) {
    if (!settled) return;
    const args = lease();
    const sig = JSON.stringify(args);
    if (!force && sig === leased) return;
    leased = sig;
    D.command('watch', args).catch(() => { leased = ''; });
  }

  // Teams to follow: each league's list, offered to its setting.
  const offered = {};
  function offerTeams(raw) {
    if (!raw || !D.settings?.offer) return;
    for (const key of M.ALL) {
      const list = raw.teams?.[key];
      if (!list?.length) continue;
      const options = list.map(t => ({value: `${key}:${t.id}`, label: t.name, detail: t.abbr}));
      const sig = JSON.stringify(options);
      if (offered[key] === sig) continue;
      offered[key] = sig;
      D.settings.offer(M.LEAGUES[key].fav, options).catch(() => { offered[key] = ''; });
    }
  }

  // ── Text ──────────────────────────────────────────────────────────────────────────
  function when(g, withDay = true) {
    if (!g.start) return 'TBD';
    const d = new Date(g.start), now = new Date(state.now());
    const time = d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
    if (d.toDateString() === now.toDateString() || !withDay) return time;
    const days = (d - now) / 86400_000;
    return (days > -6 && days < 6 ? d.toLocaleDateString([], {weekday: 'short'}) : d.toLocaleDateString([], {month: 'short', day: 'numeric'})) + ' ' + time;
  }
  const dayLine = ms => new Date(ms).toLocaleDateString([], {weekday: 'short', month: 'short', day: 'numeric'});
  function statusOf(g) {
    if (g.phase === 'off') return {cls: 'off', text: g.detail || 'Postponed'};
    if (g.state === 'in') {
      if (g.phase === 'half' || g.phase === 'break') return {cls: 'break', text: M.periodLabel(g)};
      return {cls: 'live', text: `${g.clock} · ${M.periodName(g.period, g.regulation)}`};
    }
    if (g.state === 'post') return {cls: 'final', text: M.periodLabel(g)};
    return {cls: 'pre', text: when(g)};
  }
  const lost = (g, side) => g.final && (g[side].score ?? 0) < (g[side === 'home' ? 'away' : 'home'].score ?? 0);
  const lead = (g, side) => {
    if (g.state === 'pre') return '';
    const a = g[side].score ?? 0, b = g[side === 'home' ? 'away' : 'home'].score ?? 0;
    return a > b ? 'lead' : a < b ? 'trail' : '';
  };

  // ── Pieces ────────────────────────────────────────────────────────────────────────
  // A logo loads through Dashledge; the plate holds its space until it arrives, or for good.
  function logo(t) {
    const plate = esc((t.abbr || '?').slice(0, 4));
    return `<span class="logo" style="--tc:${colorOk(t.color)}" data-src="${esc(t.logo || '')}"><img alt=""><span class="plate">${plate}</span></span>`;
  }
  const star = t => (t.fav ? '<i class="fav" aria-label="followed"></i>' : '');
  const rank = t => (t.rank ? `<sup class="rk">${t.rank}</sup>` : '');
  const teamStyle = t => `--c:${colorOk(t.color)};--ink:${colorOk(t.ink || t.color)}`;

  // Quarter by quarter: a column per period played or to come, the current one lit.
  function lines(g) {
    const periods = Math.max(g.regulation || 4, g.period || 0, g.home.lines.length, g.away.lines.length);
    const head = Array.from({length: periods}, (_, i) => `<span class="h">${i < (g.regulation || 4) ? 'Q' + (i + 1) : M.periodName(i + 1, g.regulation)}</span>`).join('');
    const row = side => {
      const t = g[side];
      const cells = Array.from({length: periods}, (_, i) => (i < t.lines.length
        ? `<span class="${g.state === 'in' && i === g.period - 1 ? 'cur' : ''}">${esc(t.lines[i])}</span>` : '<span class="na">–</span>')).join('');
      return `<span class="t" style="${teamStyle(t)}"><i></i>${esc(t.abbr)}</span>${cells}<span class="tot">${esc(t.score ?? 0)}</span>`;
    };
    return `<div class="lines" style="--n:${periods}" role="table" aria-label="Score by quarter"><span class="h"></span>${head}<span class="h tot">T</span>${row('away')}${row('home')}</div>`;
  }

  // The featured game. Away on the left, as lacrosse lists it ("OUT @ RED").
  function feature(g, pieces) {
    const st = statusOf(g);
    const side = s => {
      const t = g[s];
      return `<div class="side ${s} ${lead(g, s)} ${lost(g, s) ? 'lost' : ''}" style="${teamStyle(t)}">
        ${logo(t)}
        <div class="nm"><b class="loc">${esc(t.loc || t.abbr)}</b><span class="short">${rank(t)}${esc(t.short || t.name)}</span><span class="abbr">${rank(t)}${esc(t.abbr)}</span><span class="full">${esc(t.name)}</span></div>
        <div class="rec">${esc(t.record)}${star(t)}</div>
        <span class="sc">${g.state === 'pre' ? '' : esc(t.score ?? 0)}</span>
      </div>`;
    };
    const big = g.state === 'pre'
      ? `<div class="score pre"><span class="when">${esc(when(g, false))}</span></div>`
      : `<div class="score"><span class="n ${lead(g, 'away')}">${esc(g.away.score ?? 0)}</span><i class="dash"></i><span class="n ${lead(g, 'home')}">${esc(g.home.score ?? 0)}</span></div>`;
    const clock = g.state === 'in' && g.phase !== 'half' && g.phase !== 'break'
      ? `<div class="clock live">${esc(g.clock)}<small>${esc(M.periodLabel(g))}</small></div>`
      : `<div class="clock ${st.cls}">${esc(g.state === 'pre' ? (new Date(g.start).toDateString() === new Date(state.now()).toDateString() ? 'Today' : dayLine(g.start)) : st.text)}</div>`;
    const tag = g.state === 'in' ? '<span class="status live">Live</span>' : g.final ? '<span class="status final">Final</span>' : g.state === 'pre' ? '<span class="status pre">Next</span>' : `<span class="status off">${esc(st.text)}</span>`;
    const meta = [g.tv, g.note].filter(Boolean).slice(0, 1).join(' · ');
    const label = `${g.away.name} ${g.away.score ?? ''} at ${g.home.name} ${g.home.score ?? ''}, ${st.text}, show details`;
    return `<section class="feat ${g.state === 'in' ? 'is-live' : g.state}" data-game="${esc(g.id)}" role="button" tabindex="0" aria-label="${esc(label)}">
      <i class="net l" aria-hidden="true"></i><i class="net r" aria-hidden="true"></i><i class="ring" aria-hidden="true"></i>
      <header class="top"><span class="tag">${esc(g.short)}</span>${tag}<span class="meta">${esc(meta)}</span></header>
      <div class="mid">${side('away')}<div class="core">${big}${clock}</div>${side('home')}</div>
      ${pieces.lines && g.state !== 'pre' ? lines(g) : '<div class="lines none"></div>'}
    </section>`;
  }

  // A smaller game: status, then away over home.
  function card(g, clips) {
    const st = statusOf(g);
    const row = s => {
      const t = g[s];
      return `<div class="row ${lost(g, s) ? 'lost' : ''}" style="${teamStyle(t)}"><span class="rk">${t.rank || ''}</span>${logo(t)}<span class="ab">${esc(t.abbr)}${star(t)}</span><span class="lo">${esc(t.short)}</span><span class="sc">${g.state === 'pre' ? '' : esc(t.score ?? 0)}</span></div>`;
    };
    const two = clips?.game === g.id && clips.twoPoint ? `<span class="chip" title="Counted from the highlight titles">2PT ×${clips.twoPoint}</span>` : '';
    const right = two || (g.state === 'post' ? esc(g.home.loc || '') : esc(g.tv || g.short));
    const shaft = colorOk((lost(g, 'home') ? g.away : g.home).ink);
    return `<article class="card ${g.state === 'in' ? 'is-live' : g.state}" data-game="${esc(g.id)}" role="button" tabindex="0" style="--c:${shaft}"
      aria-label="${esc(`${g.away.name} ${g.away.score ?? ''} at ${g.home.name} ${g.home.score ?? ''}, ${st.text}, show details`)}">
      <i class="shaft" aria-hidden="true"></i>
      <div class="st"><span class="status ${st.cls}">${esc(st.text)}</span><span class="right">${right}</span></div>
      ${row('away')}${row('home')}
    </article>`;
  }

  // The newest result's highlights, 2-point goals marked: ESPN carries no two-point stat,
  // only clip titles that say so.
  function reel(clips, games) {
    const g = games.find(x => x.id === clips?.game);
    if (!g || !clips.videos?.length) return '';
    return `<article class="card clips" data-game="${esc(g.id)}" role="button" tabindex="0" aria-label="${esc(`Highlights, ${g.away.name} at ${g.home.name}`)}">
      <div class="st"><span>Highlights · ${esc(g.away.abbr)} ${esc(g.away.score)}–${esc(g.home.score)} ${esc(g.home.abbr)}</span><span class="right">${clips.videos.length} clips</span></div>
      <div class="reel">${clips.videos.slice(0, 3).map(v => `<div class="clip"><span class="thumb" data-src="${esc(v.thumb)}"><img alt=""></span>${v.twoPoint ? '<b class="chip">2PT</b>' : ''}<span class="t">${esc(v.title)}</span></div>`).join('')}</div>
    </article>`;
  }

  // A resting league as a card: its season's last word and when it's back.
  function restCard(line) {
    const back = line.back ? `Back ${dayLine(line.back)}` : 'Off-season';
    const top = line.top ? `<div class="row">${logo(line.top)}<span class="ab">${esc(line.top.name)}</span><span class="sc small">${esc(line.top.record)}</span></div>` : '';
    const last = line.last ? `<div class="row dim"><span class="ab">${esc(line.last.away.abbr)} ${esc(line.last.away.score)}–${esc(line.last.home.score)} ${esc(line.last.home.abbr)}</span><span class="when">${esc(dayLine(line.last.start))}</span></div>` : '';
    return `<article class="card rest"><div class="st"><span class="status">${esc(line.short)} · ${esc(back)}</span>${line.top ? '<span class="right">No. 1</span>' : ''}</div>${top || last || `<div class="row dim"><span class="ab">${esc(line.label)}</span></div>`}${top ? last : ''}</article>`;
  }

  function table(p) {
    const followed = state.data?.favs || new Set();
    const rows = (p.data?.groups?.[0]?.rows || []).slice(0, 12);
    if (!rows.length) return `<div class="table empty"><span class="dl-loading">Standings</span></div>`;
    return `<div class="table" role="table" aria-label="Standings"><div class="tr th"><span></span><span></span><span>Team</span><span class="r">W</span><span class="r">L</span><span class="r">+/−</span></div>
      ${rows.map((r, i) => `<div class="tr ${followed.has(`${p.league}:${r.id}`) ? 'is-fav' : ''}"><span class="rk">${i + 1}</span>${logo(r)}<span class="nm">${esc(r.name)}</span><span class="r">${esc(r.won ?? '')}</span><span class="r">${esc(r.lost ?? '')}</span><span class="r">${r.diff > 0 ? '+' : ''}${esc(r.diff ?? '')}</span></div>`).join('')}</div>`;
  }
  function pollTable(p) {
    const rows = p.data?.rows || [];
    if (!rows.length) return `<div class="table empty"><span class="dl-loading">Poll</span></div>`;
    const followed = state.data?.favs || new Set();
    const tr = r => {
      const tcls = r.trend.startsWith('+') ? 'up' : r.trend.startsWith('-') && r.trend !== '-' ? 'down' : '';
      return `<div class="tr ${followed.has(`${p.league}:${r.id}`) ? 'is-fav' : ''} ${r.rank <= 4 ? 'hot' : ''}"><span class="rk">${r.rank}</span>${logo(r)}<span class="nm">${esc(r.name)}</span><span class="r">${esc(r.record)}</span><span class="r trend ${tcls}">${r.trend === '-' || !r.trend ? '–' : esc(r.trend)}</span></div>`;
    };
    const top = rows.slice(0, 20);
    return `<div class="table poll" role="table" aria-label="${esc(p.data.name)}"><div class="pc">${top.slice(0, 10).map(tr).join('')}</div><div class="pc">${top.slice(10, 20).map(tr).join('')}</div></div>`;
  }
  function panelPiece(p) {
    if (!p) return '';
    const L = M.LEAGUES[p.league];
    // "Inside Lacrosse Division I Men's Lacrosse Poll" is the Inside Lacrosse Poll to anyone who follows it.
    const name = p.data?.name || 'Poll';
    const title = p.kind === 'poll' ? (/Inside Lacrosse/i.test(name) ? 'Inside Lacrosse Poll' : name) : 'Standings';
    const sub = p.kind === 'poll' ? p.data?.week || L.short : L.short;
    return `<section class="col panel ${p.kind}"><header class="hd"><span>${esc(title)}</span><em>${esc(sub)}</em></header>${p.kind === 'poll' ? pollTable(p) : table(p)}</section>`;
  }

  // ── States ────────────────────────────────────────────────────────────────────────
  function message(kind, title, body, action) {
    const btn = action ? `<button type="button" class="act" data-act="${action.act}">${esc(action.label)}</button>` : '';
    return `<section class="msg ${kind}"><i class="ring" aria-hidden="true"></i><div><h2>${esc(title)}</h2>${body ? `<p>${esc(body)}</p>` : ''}${btn}</div></section>`;
  }

  function render() {
    const s = scale();
    state.w = app.clientWidth / s; state.h = app.clientHeight / s;
    const tier = M.tier(state.w, state.h);
    if (tier !== state.tier) { state.tier = tier; watch(); }
    const pieces = M.PIECES[tier];
    const look = LOOKS.includes(state.settings.look) ? state.settings.look : 'crease';
    document.body.dataset.look = look;
    document.body.dataset.tier = tier;
    const v = state.data;
    const leagues = M.leaguesOf(state.settings);
    let html;
    if (!leagues.length) {
      html = message('empty', 'Pick a league', 'Choose the PLL, the NLL or college lacrosse in this placement’s settings.', {act: 'settings', label: 'Settings'});
    } else if (!v || (!v.ready && !v.failing.length)) {
      html = `<section class="msg loading"><i class="ring" aria-hidden="true"></i><span class="dl-loading">Loading scores</span></section>`;
    } else if (!v.games.length && v.failing.length && !Object.keys(v.offseason).length) {
      html = message('error', 'Scores aren’t loading', v.errors[v.failing[0]] + '. Crease tries again on its own.', {act: 'retry', label: 'Retry'});
    } else {
      html = board(v, pieces);
    }
    app.className = `crease t-${tier}${v?.stale ? ' stale' : ''}`;
    app.innerHTML = html;
    hydrate();
  }

  function board(v, pieces) {
    const now = state.now();
    const resting = v.leagues.map(k => M.restingLine(v, k, now)).filter(Boolean);
    const live = v.games.filter(g => !(v.offseason[g.league] && g.state === 'post'));
    const feat = M.featured(live, now);
    if (!feat) {
      // Every league between seasons, or nothing on the board.
      if (!resting.length) return message('empty', 'No games scheduled', v.hidden ? 'Your teams have nothing on. Turn off “Only teams I follow” to see every game.' : 'Crease checks again later.', v.hidden ? {act: 'settings', label: 'Settings'} : null);
      return offseason(v, resting, pieces);
    }
    const rest = M.others(live, feat);
    const panel = pieces.panel ? M.panel(state.settings.side, v, feat) : null;
    const clips = pieces.clips ? Object.values(v.clips).find(c => v.games.some(g => g.id === c.game)) : null;
    const reelHtml = clips ? reel(clips, v.games) : '';
    const room = Math.max(0, pieces.cards - (reelHtml ? 2 : 0) - (resting.length ? 1 : 0));
    const shownCards = [...rest.slice(0, room).map(g => card(g, v.clips[g.league])), ...(pieces.cards ? resting.slice(0, 1).map(restCard) : [])];
    // An odd card out spans its row rather than leave a hole beside it.
    if (shownCards.length % 2 === 1 && (shownCards.length > 1 || reelHtml)) shownCards[shownCards.length - 1] = shownCards.at(-1).replace('<article class="card ', '<article class="card span ');
    const cards = shownCards.join('') + reelHtml;
    // Rows fill the column: a reel takes a whole row, games two to a row.
    const count = Math.min(room, rest.length) + (pieces.cards && resting.length ? 1 : 0);
    const want = Math.ceil(count / 2) + (reelHtml ? 1 : 0);
    const rows = state.tier === 'edge' ? Math.min(3, Math.max(2, want)) : state.tier === 'wide' ? 2 : 1;
    const head = pieces.cards ? `<section class="col games"><header class="hd"><span>${esc(dayLine(now))}</span><em>${rest.length > room ? `${rest.length - room} more` : v.hidden ? 'Your teams' : ''}</em></header><div class="cards" style="grid-template-rows:repeat(${rows},minmax(0,1fr));grid-template-columns:repeat(${count > 1 || reelHtml ? 2 : 1},minmax(0,1fr))">${cards}</div></section>` : '';
    const warn = v.failing.length ? `<div class="warn" role="status"><span class="why">${esc(v.errors[v.failing[0]])}</span><button type="button" data-act="retry">Retry</button></div>` : '';
    // The warning rides in the featured panel's empty top-right corner, over nothing live.
    return `${feature(feat, pieces).replace(/<\/section>\s*$/, warn + '</section>')}${head}${panelPiece(panel)}`;
  }

  // Between seasons: the newest result or No. 1 as the hero, the poll beside it.
  function offseason(v, resting, pieces) {
    const line = resting[0];
    const top = line.top, last = line.last;
    const hero = `<section class="feat rest">
      <i class="net l" aria-hidden="true"></i><i class="net r" aria-hidden="true"></i><i class="ring" aria-hidden="true"></i>
      <header class="top"><span class="tag">${esc(line.short)}</span><span class="status">Off-season</span><span class="meta">${esc(line.back ? 'Back ' + dayLine(line.back) : 'Back when the schedule is out')}</span></header>
      <div class="mid${last ? '' : ' rest'}">${last
        ? `<div class="side away ${lead(last, 'away')}" style="${teamStyle(last.away)}">${logo(last.away)}<div class="nm"><b class="loc">${esc(last.away.loc || last.away.abbr)}</b><span class="short">${esc(last.away.short)}</span><span class="abbr">${esc(last.away.abbr)}</span><span class="full">${esc(last.away.name)}</span></div><span class="sc">${esc(last.away.score)}</span></div>
          <div class="core"><div class="score"><span class="n ${lead(last, 'away')}">${esc(last.away.score)}</span><i class="dash"></i><span class="n ${lead(last, 'home')}">${esc(last.home.score)}</span></div><div class="clock">Season over<small>${esc(M.periodLabel(last))} · ${esc(dayLine(last.start))}</small></div></div>
          <div class="side home ${lead(last, 'home')}" style="${teamStyle(last.home)}">${logo(last.home)}<div class="nm"><b class="loc">${esc(last.home.loc || last.home.abbr)}</b><span class="short">${esc(last.home.short)}</span><span class="abbr">${esc(last.home.abbr)}</span><span class="full">${esc(last.home.name)}</span></div><span class="sc">${esc(last.home.score)}</span></div>`
        : top ? `<div class="side away">${logo(top)}</div><div class="core"><div class="score small"><sup>1</sup>${esc(top.name)}</div><div class="clock">${esc(top.record)}<small>Final poll</small></div></div>`
        : `<div class="core"><div class="score small">${esc(line.label)}</div></div>`}</div>
      <div class="lines none"></div>
    </section>`;
    const panel = pieces.panel ? M.panel(state.settings.side, v, {league: line.league}) : null;
    const more = pieces.cards ? `<section class="col games"><header class="hd"><span>Between seasons</span><em></em></header><div class="cards">${resting.map(restCard).join('')}</div></section>` : '';
    return hero + more + panelPiece(panel);
  }

  // Logos and thumbnails load through Dashledge (cached by Rust); kept a week.
  const KEEP = () => state.now() + 7 * 24 * 3600_000;
  function hydrate(root = app) {
    for (const el of root.querySelectorAll('[data-src]')) {
      const src = el.dataset.src;
      if (!src) continue;
      const img = el.querySelector('img');
      D.image(src, {keepUntil: KEEP()}).then(blob => {
        img.onload = () => el.classList.add('loaded');
        img.src = blob;
      }).catch(() => {});
    }
  }

  app.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (btn) {
      if (btn.dataset.act === 'retry') D.command('refresh').catch(() => {});
      if (btn.dataset.act === 'settings') D.settings?.open().catch(() => {});
      return;
    }
    const game = e.target.closest('[data-game]');
    if (game) window.CreaseDetail?.open(game.dataset.game);
  });
  app.addEventListener('keydown', e => {
    const game = e.target.closest?.('[data-game]');
    if (game && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); window.CreaseDetail?.open(game.dataset.game); }
  });

  let frame = 0;
  const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(render); };
  addEventListener('resize', schedule);
  const apply = () => { offerTeams(state.raw); state.data = M.shown(state.raw, state.settings, state.now()); render(); };
  D.onData(({data, error}) => { state.raw = data; state.error = error; apply(); });
  // The first state may come before the placement's settings: lease only once they're
  // here, so a placement never makes the connector fetch a league it doesn't show.
  D.subscribe(next => {
    if (!next.settings) return;
    state.settings = {...state.settings, ...next.settings};
    settled = true;
    watch();
    apply();
  });
  setInterval(() => { if (settled) watch(true); }, 2 * 60_000);
  // Times and "Today" move on without new data.
  setInterval(() => { if (state.data) render(); }, 60_000);

  window.__creaseKit = {D, M, state, esc, logo, lines, statusOf, when, dayLine, colorOk, teamStyle, hydrate, render};
  render();
})();
