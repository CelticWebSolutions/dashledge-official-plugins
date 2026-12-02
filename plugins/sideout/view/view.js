// Sideout's scores view. One markup for every look: the look's CSS arranges the court
// (Hardwood and Sand stack the two teams across a net; Arena Night puts them side by side).
// The frame's real size picks which pieces show: court, rail, side panel.
(() => {
  const D = window.Dashledge;
  const M = window.SideoutModel;
  const app = document.getElementById('app');
  const W = 'womens-college-volleyball', MEN = 'mens-college-volleyball';
  const LEAGUE = {[W]: {label: 'NCAA Women', short: 'Women', fav: 'favWomen'}, [MEN]: {label: 'NCAA Men', short: 'Men', fav: 'favMen'}};
  const ALL = Object.keys(LEAGUE);
  const LOOKS = ['hardwood', 'sand', 'arena'];
  let settled = false; // the placement's settings have arrived
  const dev = window.__SIDEOUT_DEV || {};
  const state = {raw: null, data: null, error: null, tab: null, pollLeague: null, now: () => (dev.now ? dev.now : Date.now()),
    settings: {leagues: [W], look: 'hardwood', finals: true, favWomen: [], favMen: [], followOnly: false, panel: 'auto'}, layout: null};

  // ── This placement's choices ──────────────────────────────────────────────────────
  const leaguesOf = s => (Array.isArray(s?.leagues) ? s.leagues : []).filter(key => ALL.includes(key));
  const followsOf = s => Object.fromEntries(ALL.map(key => [key, (Array.isArray(s?.[LEAGUE[key].fav]) ? s[LEAGUE[key].fav] : [])
    .map(String).filter(v => /^\d{1,12}$/.test(v))]).filter(([, ids]) => ids.length));
  const lookOf = s => (LOOKS.includes(s?.look) ? s.look : 'hardwood');

  function shown(raw) {
    if (!raw) return null;
    const mine = leaguesOf(state.settings);
    const follows = followsOf(state.settings);
    const fav = m => new Set(follows[m.league] || []);
    const mark = m => { const f = fav(m); return {...m, home: {...m.home, fav: f.has(m.home.id)}, away: {...m.away, fav: f.has(m.away.id)}}; };
    const seen = new Set();
    const all = (raw.matches || []).filter(m => mine.includes(m.league) && !seen.has(m.id) && seen.add(m.id)).map(mark)
      .filter(m => state.settings.finals !== false || m.state !== 'post' || m.home.fav || m.away.fav);
    const any = Object.values(follows).some(ids => ids.length);
    const matches = state.settings.followOnly === true && any ? all.filter(m => m.home.fav || m.away.fav) : all;
    const offseason = Object.fromEntries(Object.entries(raw.offseason || {}).filter(([key]) => mine.includes(key)));
    const failing = Object.keys(raw.errors || {}).filter(key => mine.includes(key));
    const ready = mine.every(key => (raw.leagues || []).includes(key)) && Boolean(raw.updated || matches.length || failing.length);
    return {...raw, matches: M.order(matches), offseason, failing, leagues: mine, follows, ready};
  }

  // Offer each league's teams to its Teams to follow setting: followed teams first, then
  // ranked, then the rest Sideout has seen, up to Dashledge's 64.
  const offered = {};
  function offerTeams(raw) {
    if (!raw || !D.settings?.offer) return;
    for (const key of ALL) {
      const list = raw.teams?.[key];
      if (!list?.length) continue;
      const picked = new Set(followsOf(state.settings)[key] || []);
      const sorted = [...list.filter(t => picked.has(t.id)), ...list.filter(t => !picked.has(t.id))];
      const options = sorted.slice(0, 64).map(t => ({value: t.id, label: t.name, detail: t.rank ? `#${t.rank} · ${t.abbr}` : t.abbr}));
      const sig = JSON.stringify(options);
      if (offered[key] === sig) continue;
      offered[key] = sig;
      D.settings.offer(LEAGUE[key].fav, options).catch(() => { offered[key] = ''; });
    }
  }

  // The side panel: the placement's choice, or the bracket while the tournament is on.
  const tournament = () => (state.data?.matches || []).some(m => m.round) || Object.keys(state.raw?.bracket || {}).length > 0;
  function panel() {
    if (state.tab) return state.tab;
    const p = state.settings.panel;
    if (['top25', 'bracket', 'following'].includes(p)) return p;
    return tournament() ? 'bracket' : 'top25';
  }

  // Tell the connector which leagues, bracket and teams to fetch: a lease, renewed every two
  // minutes while this view lives. The bracket only while the side panel can show it.
  const viewId = Math.random().toString(36).slice(2, 12);
  const wantBracket = () => (state.layout?.side && (panel() === 'bracket' || state.settings.panel === 'auto' || !state.settings.panel) ? leaguesOf(state.settings) : []);
  const watch = () => D.command('watch', {id: viewId, leagues: leaguesOf(state.settings), bracket: wantBracket(), follow: followsOf(state.settings)}).catch(() => {});

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

  // ── Pieces ─────────────────────────────────────────────────────────────────────────
  // ESPN's dark-background logo on a dark surface; the plate (the abbreviation in the team's
  // colour) shows until it loads, or if it never does.
  function logo(t, dark) {
    const url = dark ? (t.logo || '').replace('/500/', '/500-dark/') : t.logo || '';
    return `<span class="logo" style="--tc:${t.color || '#555'}" data-src="${esc(url)}" data-alt="${esc(t.logo || '')}"><img alt="" hidden><b>${esc((t.abbr || '?').slice(0, 4))}</b></span>`;
  }
  const darkCourt = () => lookOf(state.settings) === 'arena';
  const darkCards = () => lookOf(state.settings) !== 'sand';
  const mark = t => { const m = M.mark(t); return m ? `<span class="mark">${esc(m)}</span>` : ''; };
  const star = t => (t.fav ? '<i class="fav" aria-label="followed"></i>' : '');
  const pips = (m, side) => `<span class="pips" aria-label="${m[side].sets ?? 0} sets">${M.pips(m, side).map(on => `<i class="${on ? 'on' : ''}"></i>`).join('')}</span>`;
  const where = m => [m.round ? m.round.label + (m.round.place ? ` · ${m.round.place}` : '') : m.note || LEAGUE[m.league]?.label, m.venue].filter(Boolean).join(' · ');
  const teamColor = (t, o) => (t.color && o.color && t.color === o.color && t.alt ? t.alt : t.color || '#555');
  // A pale team colour (white, gold) takes dark text on Arena Night's slabs.
  const pale = hex => { const n = parseInt(String(hex).slice(1), 16); if (!Number.isFinite(n)) return false;
    const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= .04 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
    return .2126 * r + .7152 * g + .0722 * b > .45; };

  function tag(m) {
    const s = M.status(m, state.now());
    const dot = s.cls === 'live' ? '<i></i>' : '';
    const word = s.cls === 'live' ? `Live · ${s.text}` : s.cls === 'pre' ? `First serve ${s.text}` : s.text;
    return `<span class="tag ${s.cls}">${dot}${esc(word)}</span>`;
  }

  function big(m, side) {
    if (m.state === 'pre') return '';
    return `<span class="big">${m.state === 'in' ? M.current(m, side) : m[side].sets ?? 0}</span>`;
  }

  function court(m, L) {
    const side = s => {
      const t = m[s], o = m[s === 'home' ? 'away' : 'home'];
      const won = m.final && t.winner ? ' won' : m.final ? ' lost' : '';
      const tc = teamColor(t, o);
      return `<div class="side ${s}${won}${pale(tc) ? ' pale' : ''}" style="--tc:${tc}"><span class="slab"></span>${logo(t, darkCourt())}
        <span class="who"><b>${mark(t)}${esc(t.name || t.abbr)}${star(t)}</b><small>${esc(t.record)}</small></span>${pips(m, s)}${big(m, s)}</div>`;
    };
    const grid = L.grid && m.state !== 'pre' ? setGrid(m) : '';
    const p = M.point(m);
    const pointText = p ? `${p.kind === 'match' ? 'Match point' : 'Set point'} · ${m[p.side].name}` : '';
    let left;
    if (m.state === 'in') left = pointText || (m.phase === 'break' ? `${m.away.abbr} ${m.away.sets}–${m.home.sets} ${m.home.abbr} after ${M.ORD[m.set]} set` : `${M.ORD[m.set]} set`);
    else if (m.final) { const w = m.home.winner ? m.home : m.away.winner ? m.away : null; left = w ? `${w.name} win${/s$/.test(w.name) ? '' : 's'}` : 'Final'; }
    else left = [m.tv, m.city].filter(Boolean).join(' · ') || 'Up next';
    const right = m.state === 'pre' ? '' : `<span class="num">${esc(m.away.abbr)} ${m.away.sets ?? 0}–${m.home.sets ?? 0} ${esc(m.home.abbr)}</span>`;
    return `<section class="court ${p ? 'pointed' : ''} ${m.state}" data-match="${esc(m.id)}" role="button" tabindex="0" aria-label="${esc(m.away.name)} at ${esc(m.home.name)}">
      <header class="court-top">${tag(m)}<span class="where">${esc(where(m))}</span></header>
      <div class="floor">${side('away')}<div class="net" aria-hidden="true"></div>${side('home')}${m.state === 'pre' ? `<span class="serve-time">${esc(M.startText(m.start, state.now()))}</span>` : ''}</div>
      ${grid}
      <footer class="callout ${p ? p.kind : ''}"><span>${esc(left)}</span>${right}</footer>
    </section>`;
  }

  function setGrid(m) {
    const n = m.bestOf || 5;
    const cell = (s, i) => {
      const v = m[s].points[i];
      const won = M.setWinner(m, i) === s ? ' w' : '';
      const now = m.state === 'in' && i === m.set - 1 ? ' now' : '';
      return `<span class="cell${won}${now}">${v ?? ''}</span>`;
    };
    const row = s => `<div class="row"><span class="lbl">${esc(m[s].abbr)}</span>${Array.from({length: n}, (_, i) => cell(s, i)).join('')}</div>`;
    return `<div class="sets" role="table" aria-label="Set scores"><div class="row head"><span class="lbl">Set</span>${Array.from({length: n}, (_, i) => `<span class="cell">${i + 1}</span>`).join('')}</div>${row('away')}${row('home')}</div>`;
  }

  function card(m) {
    const s = M.status(m, state.now());
    const row = side => {
      const t = m[side], o = m[side === 'home' ? 'away' : 'home'];
      const pts = t.points.map((p, i) => `<span class="${M.setWinner(m, i) === side ? 'w' : ''}${m.state === 'in' && i === m.set - 1 ? ' now' : ''}">${p}</span>`).join('');
      const lost = m.final && !t.winner && o.winner ? ' lost' : '';
      return `<div class="cr${lost}">${logo(t, darkCards())}<span class="ab">${mark(t)}${esc(t.abbr)}${star(t)}</span><span class="pts">${pts}</span><span class="sw">${m.state === 'pre' ? '' : t.sets ?? 0}</span></div>`;
    };
    const right = m.state === 'pre' ? m.tv : m.round ? m.round.label : (m.city || '').split(',')[0];
    return `<article class="card ${s.cls}${m.home.fav || m.away.fav ? ' faved' : ''}" data-match="${esc(m.id)}" role="button" tabindex="0">
      ${row('away')}${row('home')}<div class="st"><span class="${s.cls}">${s.cls === 'live' ? '● ' : ''}${esc(s.text)}</span><span>${esc(right || '')}</span></div></article>`;
  }

  function rail(list, L) {
    const day = state.data.matches.some(m => m.state === 'in') ? 'Live and today' : 'Matches';
    const leagues = state.data.leagues.map(k => LEAGUE[k].label).join(' · ');
    return `<section class="rail ${L.mode}"><h2><span>${esc(day)} · ${esc(leagues)}</span><span>${list.length ? `${list.length} more` : ''}</span></h2>
      <div class="cards">${list.length ? list.map(card).join('') : `<p class="quiet">No other matches today.</p>`}</div></section>`;
  }

  // ── Side panel ────────────────────────────────────────────────────────────────────
  function tabs(current) {
    const t = (id, label) => `<button class="tab${current === id ? ' on' : ''}" data-act="tab" data-tab="${id}" aria-pressed="${current === id}">${label}</button>`;
    return `<nav class="tabs">${t('top25', 'Top 25')}${t('bracket', 'Bracket')}${t('following', 'Following')}</nav>`;
  }
  function pollPanel() {
    const leagues = state.data.leagues.filter(k => state.data.rankings?.[k]);
    const key = leagues.includes(state.pollLeague) ? state.pollLeague : leagues[0];
    const poll = state.data.rankings?.[key];
    if (!poll) return `<p class="quiet">${state.data.failing.length ? 'The poll isn’t loading.' : 'Loading the poll…'}</p>`;
    const off = state.data.offseason[key];
    const switcher = leagues.length > 1 ? `<button class="chip" data-act="poll" aria-label="Show the other league's poll">${esc(LEAGUE[key].short)}</button>` : '';
    const rows = poll.rows.map(r => {
      const moved = r.previous && r.previous !== r.rank ? (r.previous > r.rank ? `<span class="mv up">▲${r.previous - r.rank}</span>` : `<span class="mv down">▼${r.rank - r.previous}</span>`) : `<span class="mv">${esc(r.record)}</span>`;
      const fav = (state.data.follows[key] || []).includes(r.team.id);
      return `<div class="pr${fav ? ' faved' : ''}"><span class="n">${r.rank}</span>${logo(r.team, darkCards())}<span class="t">${esc(r.team.name)}${fav ? '<i class="fav"></i>' : ''}</span>${moved}</div>`;
    }).join('');
    const title = `${esc(poll.title || 'Poll')}${poll.week ? ` · ${esc(poll.week)}` : ''}${off ? ' · final' : ''}`;
    return `<div class="panel-head"><span>${title}</span>${switcher}</div><div class="poll" style="--rows:${Math.ceil(poll.rows.length / 2)}">${rows}</div>`;
  }
  function bracketPanel() {
    const key = state.data.leagues.find(k => state.data.bracket?.[k]);
    const rounds = key ? M.rounds(state.data.bracket[key], state.now()) : [];
    if (!rounds.length) return `<p class="quiet">The NCAA bracket shows here once the tournament starts.</p>`;
    const current = rounds.find(r => r.status === 'now') || rounds.find(r => r.status === 'next') || rounds[rounds.length - 1];
    const steps = rounds.map(r => `<div class="step ${r.status}"><i></i><span>${esc(r.title)}</span><small>${esc(r.when)}</small></div>`).join('');
    const seed = t => (t.seed ? `<em>${t.seed}</em>` : '<em></em>');
    const pairs = [...current.matches].sort((a, b) => (Math.min(a.home.seed || 99, a.away.seed || 99) - Math.min(b.home.seed || 99, b.away.seed || 99)))
      .slice(0, 16).map(m => {
        const t = s => `<span class="${m.final && !m[s].winner ? 'lost' : ''}">${seed(m[s])}${esc(m[s].abbr)}${m.state === 'pre' ? '' : `<b>${m[s].sets ?? 0}</b>`}</span>`;
        return `<div class="pair ${m.state === 'in' ? 'live' : ''}" data-match="${esc(m.id)}" role="button" tabindex="0">${t('home')}${t('away')}</div>`;
      }).join('');
    return `<div class="panel-head"><span>NCAA ${esc(LEAGUE[key].short)} · ${esc(current.title)}</span></div><div class="ladder">${steps}</div><div class="pairs">${pairs}</div>`;
  }
  function followingPanel() {
    const any = Object.values(state.data.follows).some(ids => ids.length);
    if (!any) return `<div class="empty-panel"><p>Follow your teams and their matches lead here and on the court.</p><button class="act" data-act="settings">Choose teams</button></div>`;
    const mine = state.data.matches.filter(m => m.home.fav || m.away.fav);
    if (!mine.length) return `<p class="quiet">Your teams have no match today or in the next few days.</p>`;
    return `<div class="panel-head"><span>Your teams</span></div><div class="mine">${mine.slice(0, 6).map(card).join('')}</div>`;
  }
  function side() {
    const p = panel();
    const body = p === 'bracket' ? bracketPanel() : p === 'following' ? followingPanel() : pollPanel();
    return `<aside class="side-panel">${tabs(p)}<div class="panel">${body}</div></aside>`;
  }

  // ── States ────────────────────────────────────────────────────────────────────────
  const dateOf = ms => new Date(ms).toLocaleDateString([], {weekday: 'short', month: 'short', day: 'numeric'});
  function emptyCourt() {
    const d = state.data;
    const off = Object.entries(d.offseason).filter(([, o]) => o);
    if (off.length) {
      return `<section class="court quietcourt"><div class="state"><h1>Between seasons</h1>
        <p>${off.map(([k, o]) => (o.back ? `${esc(LEAGUE[k].label)} is back ${esc(dateOf(o.back))}.` : `The ${esc(LEAGUE[k].label)} season is over.`)).join(' ')}</p></div></section>`;
    }
    if (d.failing.length) {
      return `<section class="court quietcourt"><div class="state"><h1>Scores aren’t loading</h1><p>${esc(d.errors[d.failing[0]] || '')}. Sideout tries again on its own.</p>
        <button class="act" data-act="retry">Retry</button></div></section>`;
    }
    const filtered = state.settings.followOnly === true && Object.values(d.follows).some(x => x.length);
    return `<section class="court quietcourt"><div class="state"><h1>${filtered ? 'Your teams are off today' : 'No matches today'}</h1>
      <p>${filtered ? 'Turn off Only teams I follow to see every match.' : 'The next matches show here as soon as they’re scheduled.'}</p></div></section>`;
  }
  function staleNote() {
    const d = state.data;
    const age = state.now() - (d.updated || 0);
    const live = d.matches.some(m => m.state === 'in');
    if (!d.updated || age < (live ? 3 : 90) * 60_000) return '';
    return `<div class="stale" role="status">Updated ${Math.round(age / 60_000)} min ago${d.failing.length ? ' · the scores service isn’t answering' : ''}</div>`;
  }

  // ── Small layouts: the court in one line, or just the points ──────────────────────
  function strip(m) {
    const t = s => `<div class="ln ${s}${m.final && !m[s].winner ? ' lost' : ''}" style="--tc:${teamColor(m[s], m[s === 'home' ? 'away' : 'home'])}">${logo(m[s], darkCourt())}<b>${mark(m[s])}${esc(m[s].abbr)}${star(m[s])}</b>${pips(m, s)}${big(m, s) || '<span class="big"></span>'}</div>`;
    const p = M.point(m);
    return `<section class="court strip-court ${m.state}" data-match="${esc(m.id)}" role="button" tabindex="0"><header class="court-top">${tag(m)}${p ? `<span class="where">${p.kind === 'match' ? 'Match point' : 'Set point'}</span>` : ''}</header>
      ${t('away')}<div class="net" aria-hidden="true"></div>${t('home')}</section>`;
  }

  // ── Render ────────────────────────────────────────────────────────────────────────
  let timer = 0;
  function render() {
    // Lay out in Dashledge units: the Edge is 1920 × 540 of them at its native scale.
    const k = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1;
    const L = M.layout(innerWidth / k, innerHeight / k);
    const layoutChanged = state.layout?.side !== L.side;
    state.layout = L;
    document.body.className = `so-${lookOf(state.settings)} so-${L.mode}`;
    if (layoutChanged && settled) watch();
    const d = state.data;
    if (!d || !d.ready) {
      app.innerHTML = state.error ? `<section class="court quietcourt"><div class="state"><h1>Sideout can’t load</h1><p>${esc(state.error)}</p><button class="act" data-act="retry">Retry</button></div></section>`
        : `<section class="court quietcourt"><div class="state loading"><span class="ball" aria-hidden="true"></span><p>Warming up…</p></div></section>`;
      return;
    }
    const top = M.featured(d.matches);
    if (!top) { app.innerHTML = emptyCourt() + (L.side ? side() : ''); hydrate(); return; }
    if (L.mode === 'strip' || L.mode === 'tiny') { app.innerHTML = strip(top) + staleNote(); hydrate(); return; }
    const rest = d.matches.filter(m => m !== top);
    app.innerHTML = court(top, L) + (L.rail ? rail(rest, L) : '') + (L.side ? side() : '') + staleNote();
    hydrate();
  }
  const schedule = () => { cancelAnimationFrame(timer); timer = requestAnimationFrame(render); };

  const KEEP = () => state.now() + 7 * 24 * 3600_000;
  function hydrate(root = app) {
    for (const el of root.querySelectorAll('[data-src]')) {
      const img = el.querySelector('img');
      const load = (url, alt) => (url ? D.image(url, {keepUntil: KEEP()}).then(blob => {
        img.onload = () => { el.classList.add('loaded'); img.hidden = false; };
        img.src = blob;
      }).catch(() => { if (alt && alt !== url) load(alt); }) : null);
      load(el.dataset.src, el.dataset.alt);
    }
  }

  app.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    const match = e.target.closest('[data-match]');
    if (!btn && match) { window.SideoutDetail?.open(match.dataset.match); return; }
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'tab') { state.tab = btn.dataset.tab; watch(); render(); }
    else if (act === 'poll') {
      const leagues = state.data.leagues.filter(k => state.data.rankings?.[k]);
      const i = leagues.indexOf(state.pollLeague);
      state.pollLeague = leagues[(i + 1) % leagues.length];
      render();
    } else if (act === 'retry') D.command('refresh').catch(() => {});
    else if (act === 'settings') D.settings?.open().catch(() => {});
  });
  app.addEventListener('keydown', e => {
    const match = e.target.closest?.('[data-match]');
    if (match && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); window.SideoutDetail?.open(match.dataset.match); }
  });

  addEventListener('resize', schedule);
  const apply = () => { offerTeams(state.raw); state.data = shown(state.raw); render(); };
  D.onData(({data, error}) => { state.raw = data; state.error = error; apply(); });
  // Lease only once the placement's settings are here, so the connector never fetches a
  // league this placement doesn't show.
  D.subscribe(next => {
    if (!next.settings) return;
    const before = settled ? JSON.stringify([leaguesOf(state.settings), followsOf(state.settings), state.settings.panel]) : null;
    state.settings = {...state.settings, ...next.settings};
    settled = true;
    if (JSON.stringify([leaguesOf(state.settings), followsOf(state.settings), state.settings.panel]) !== before) { state.tab = null; watch(); }
    apply();
  });
  setInterval(() => { if (settled) watch(); }, 2 * 60_000);
  setInterval(() => { if (state.data) render(); }, 60_000); // start times and "updated" ages

  window.__sideoutKit = {D, M, state, esc, logo, setGrid, mark, LEAGUE, hydrate, render, darkCards};
  window.__sideoutKit.plainMark = t => M.mark(t);
  render();
})();
