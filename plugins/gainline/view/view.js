// Gainline's scores view. Lays out by the frame's real size: the whole Edge shows the
// featured match, the round and a table; smaller placements leave out the table, then the
// round, then the field, before anything shrinks. Rugby lists the home side first.
(() => {
  const D = window.Dashledge;
  const M = window.GainlineModel;
  const app = document.getElementById('app');
  const state = {raw: null, data: null, error: null, settings: {...M.DEFAULTS}, table: null, pool: null, shownPool: 0, tier: '', w: 0, h: 0, now: () => Date.now()};

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1;
  const label = key => M.COMPETITIONS[key]?.label || key;

  // ── Talking to the connector ─────────────────────────────────────────────────────
  // A lease on this placement's competitions (and the table it shows), renewed every two
  // minutes while the view lives. Competitions nobody shows aren't fetched at all.
  const viewId = Math.random().toString(36).slice(2, 12);
  const tableKey = () => state.table || (state.tier === 'edge' ? M.featured(state.data?.matches || [], state.now())?.comp || M.competitionsOf(state.settings)[0] : null) || null;
  let leased = '';
  function watch(force) {
    const competitions = M.competitionsOf(state.settings);
    const tables = tableKey() ? [tableKey()] : [];
    const sig = competitions.join() + '|' + tables.join();
    if (!force && sig === leased) return;
    leased = sig;
    D.command('watch', {id: viewId, competitions, tables}).catch(() => { leased = ''; });
  }
  // Offer each Teams to follow list the teams ESPN lists.
  const offered = {};
  function offerTeams(raw) {
    if (!raw || !D.settings?.offer) return;
    for (const [fav, options] of Object.entries(M.teamOptions(raw.teams))) {
      const sig = JSON.stringify(options);
      if (!options.length || offered[fav] === sig) continue;
      offered[fav] = sig;
      D.settings.offer(fav, options).catch(() => { offered[fav] = ''; });
    }
  }

  // ── Pieces ───────────────────────────────────────────────────────────────────────
  // A crest: the team's initials on a plate hold its space until ESPN's image arrives.
  function crest(t, cls = '') {
    const initials = esc((t.abbr || t.short || '?').slice(0, 3));
    return `<span class="crest ${cls}" ${t.logo ? `data-src="${esc(t.logo)}"` : ''}><span class="plate">${initials}</span><img alt="" hidden></span>`;
  }
  const followMark = t => (t.fav ? '<span class="fav" role="img" aria-label="followed"></span>' : '');
  const card = kind => `<span class="mini-card ${kind}" aria-hidden="true"></span>`;

  function clockOf(m) {
    if (m.state === 'in') {
      const half = m.phase === 'half' ? 'Half-time' : m.minute > 80 ? 'Extra time' : m.minute > 40 ? '2nd half' : '1st half';
      return `<span class="clock live"><b>${m.phase === 'half' ? 'HT' : m.minute != null ? m.minute + '’' : 'Live'}</b><small>${half}</small></span>`;
    }
    if (m.phase === 'off') return `<span class="clock off"><b>${esc(m.detail || 'Off')}</b></span>`;
    if (m.state === 'post') return `<span class="clock"><b>${esc(M.statusOf(m).text)}</b><small>Full time</small></span>`;
    const day = M.kickoff(m.start, state.now());
    const time = m.start ? new Date(m.start).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}) : '';
    return `<span class="clock"><b>${esc(day.includes(time) ? day : `${day} · ${time}`)}</b><small>Kick-off</small></span>`;
  }

  function tallyHtml(m, side) {
    const t = m[side];
    if (m.state === 'pre') return t.form ? `<div class="form" aria-label="Form">${[...t.form].map(r => `<i class="r-${r}">${r}</i>`).join('')}</div>` : '';
    const L = M.tallyLabels(m.code);
    const parts = ['T', 'C', 'P', 'D'].filter(k => k !== 'D' || t.tally?.D).map(k => `<span><b>${t.tally?.[k] ?? 0}</b>${L[k]}</span>`);
    return `<div class="tally">${parts.join('')}</div>`;
  }

  function binChip(m, bin) {
    const s = M.sinBin(bin, m.minute);
    const marks = Array.from({length: 10}, (_, i) => `<i class="${i < s.gone ? 'gone' : ''}"></i>`).join('');
    return `<div class="sinbin ${bin.side}" role="status"><span class="card yellow" aria-hidden="true"></span><span class="who">${esc(bin.player)} sin-binned</span><span class="marks" aria-hidden="true">${marks}</span><span class="back">back ${s.back}’</span></div>`;
  }

  // The match as the length of a pitch, kick-off to 80' (longer in extra time). Home's
  // events stand above the halfway line, away's below; tries are posts with the scorer.
  function field(m) {
    const end = Math.max(80, (m.minute || 0) + 2, ...m.moments.map(x => (x.minute || 0) + 2));
    const X = t => `${(Math.max(0, Math.min(end, t)) / end * 100).toFixed(3)}%`;
    const now = m.state === 'in' ? (m.minute ?? 0) : m.state === 'post' ? end : 0;
    let html = `<div class="axis"></div><div class="played" style="width:${X(now)}"></div>`;
    for (const t of [0, 40, 80]) if (t <= end) html += `<i class="post-line${t === 40 ? ' half' : ''}" style="left:${X(t)}"></i>`;
    for (const t of [10, 20, 30, 50, 60, 70]) html += `<i class="tick" style="left:${X(t)}"></i>`;
    if (m.state === 'in') html += `<i class="now" style="left:${X(now)}"></i>`;
    const lastLabel = {home: [-99, -99], away: [-99, -99]};
    for (const x of m.moments) {
      if (x.minute == null) continue;
      const at = X(x.minute);
      if (x.kind === 'try' || x.kind === 'pentry') {
        // Two labels close together take turns on two rows.
        const pct = x.minute / end * 100;
        const rows = lastLabel[x.side];
        const row = pct - rows[0] >= 9 ? 0 : pct - rows[1] >= 9 ? 1 : 0;
        rows[row] = pct;
        const who = x.kind === 'pentry' ? 'Penalty try' : (x.player || '').split(' ').slice(-1)[0];
        html += `<span class="ev try ${x.side}" style="left:${at}"><svg viewBox="0 0 20 34" aria-hidden="true"><path d="M3 0V34M17 0V34M3 17H17"/></svg>`
          + `<em class="row${row}">${esc(who)} ${x.minute}’</em></span>`;
      } else if (x.kind === 'con' || x.kind === 'pen' || x.kind === 'drop') {
        html += `<span class="ev kick ${x.kind} ${x.side}" style="left:${at}" title="${esc(x.player)}"></span>`;
      } else if (x.kind === 'yellow' || x.kind === 'red') {
        html += `<span class="ev card ${x.kind} ${x.side}" style="left:${at}"></span>`;
      }
    }
    html += `<span class="mark k">Kick-off</span><span class="mark h" style="left:${X(40)}">Half-time</span><span class="mark f">${end > 82 ? end - 2 : 80}’</span>`;
    return `<div class="field" aria-hidden="true">${html}</div>`;
  }

  function hero(m, tier) {
    const where = [label(m.comp), m.note, [m.venue, m.city && m.city !== m.venue ? m.city : ''].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
    const narrow = tier === 'tile' || tier === 'strip' ? 'narrow' : 'wide';
    const id = side => {
      const name = M.nameOf(m[side], narrow);
      return `<div class="id ${side}">${crest(m[side])}<span class="tname${name.length > 13 ? ' long' : ''}">${esc(name)}${followMark(m[side])}</span></div>`;
    };
    const pre = m.state === 'pre';
    const hs = m.home.score, as = m.away.score;
    const lead = (a, b) => (m.state === 'pre' ? '' : a >= b ? 'lead' : 'trail');
    const score = pre
      ? `<div class="score when">${esc(M.kickoff(m.start, state.now()))}</div>`
      : `<div class="score"><span class="n ${lead(hs, as)}">${hs ?? '–'}</span><span class="dash"></span><span class="n ${lead(as, hs)}">${as ?? '–'}</span></div>`;
    const bins = (m.sinbins || []).filter(b => M.sinBin(b, m.minute).left > 0);
    return `<section class="hero ${m.state}" data-match="${esc(m.id)}" role="button" tabindex="0" aria-label="${esc(m.home.name)} ${hs ?? ''} ${esc(m.away.name)} ${as ?? ''}, open match">
      <div class="top"><span class="cap where">${esc(where)}</span>${clockOf(m)}</div>
      <div class="duel">${id('home')}${id('away')}${bins.map(b => binChip(m, b)).join('')}</div>
      <div class="line"><div class="side home">${tallyHtml(m, 'home')}</div>${score}<div class="side away">${tallyHtml(m, 'away')}</div></div>
      ${pre ? `<div class="preview">${esc(m.venue ? `At ${m.venue}${m.city ? ', ' + m.city : ''}` : '')}</div>` : field(m)}
    </section>`;
  }

  function row(m) {
    const st = M.statusOf(m);
    const pre = m.state === 'pre' && m.phase !== 'off';
    const bins = side => (m.sinbins || []).filter(b => b.side === side && M.sinBin(b, m.minute).left > 0).map(() => card('yellow')).join('');
    const lost = side => (m.state === 'post' && m.phase !== 'off' && m[side].score < m[side === 'home' ? 'away' : 'home'].score ? ' lost' : '');
    const mid = pre ? `<span class="s when">${esc(M.kickoff(m.start, state.now()))}</span>` : m.phase === 'off' ? '<span class="s when">–</span>'
      : `<span class="s">${m.home.score ?? 0}<i>–</i>${m.away.score ?? 0}</span>`;
    return `<button type="button" class="row ${m.state}${m.fav ? ' followed' : ''}" data-match="${esc(m.id)}">
      <span class="h${lost('home')}">${bins('home')}${esc(M.nameOf(m.home))}${followMark(m.home)}</span>${mid}
      <span class="a${lost('away')}">${esc(M.nameOf(m.away))}${followMark(m.away)}${bins('away')}</span>
      <span class="st ${st.cls}">${esc(st.text)}</span></button>`;
  }

  const dateOf = ms => new Date(ms).toLocaleDateString([], {weekday: 'short', day: 'numeric', month: 'short'});
  // Matches by competition. A competition in a break or between seasons says when it's back,
  // under its results when it has some.
  function round(matches, skip, limit = Infinity) {
    let html = '', n = 0;
    const breaks = Object.fromEntries(Object.entries(state.data?.breaks || {}).filter(([, b]) => b?.back));
    const back = key => (breaks[key] ? `<div class="season">Back <b>${esc(dateOf(breaks[key].back))}</b></div>` : '');
    const groups = M.groups(matches, skip);
    for (const [key, list] of groups) {
      if (n >= limit) break;
      const live = list.filter(m => m.state === 'in').length;
      html += `<div class="group"><button type="button" class="cap comp" data-act="table" data-comp="${esc(key)}" aria-label="${esc(label(key))} table">${esc(label(key))}${live ? `<span class="live-count">${live} live</span>` : ''}</button>`;
      for (const m of list) { if (n++ >= limit) break; html += row(m); }
      if (limit === Infinity) html += back(key);
      html += '</div>';
    }
    if (limit !== Infinity && n) return html;
    for (const key of state.data?.between || []) {
      html += `<div class="group"><button type="button" class="cap comp" data-act="table" data-comp="${esc(key)}" aria-label="${esc(label(key))} table">${esc(label(key))}</button><div class="season">Between seasons</div></div>`;
    }
    for (const key of Object.keys(breaks)) {
      if (groups.some(([k]) => k === key)) continue;
      html += `<div class="group"><button type="button" class="cap comp" data-act="table" data-comp="${esc(key)}" aria-label="${esc(label(key))} table">${esc(label(key))}</button>${back(key)}</div>`;
    }
    return html;
  }

  // The table: rank, team, played, won, points difference, bonus points, points. Pools page
  // with arrows; the pool with a followed or featured team opens first.
  function table(key, focus) {
    const t = state.data?.tables?.[key];
    const head = `<header><button type="button" class="tclose" data-act="close-table" aria-label="Close table" ${state.table && state.tier !== 'edge' ? '' : 'hidden'}>×</button><h2>${esc(label(key))}</h2>`;
    if (!t?.groups?.length) return `<section class="table">${head}</header><div class="state small">${state.data?.failing?.includes(key) ? 'Table unavailable' : 'Reading the table…'}</div></section>`;
    const want = t.groups.findIndex(g => g.rows.some(r => state.data.favs.has(r.id) || focus?.has(r.id)));
    const pool = Math.max(0, Math.min(t.groups.length - 1, state.pool ?? (want >= 0 ? want : 0)));
    state.shownPool = pool;
    const g = t.groups[pool];
    const pager = t.groups.length > 1 ? `<span class="pager"><button type="button" data-act="pool" data-step="-1" aria-label="Previous pool" ${pool ? '' : 'disabled'}>‹</button><span>${esc(g.name)}</span><button type="button" data-act="pool" data-step="1" aria-label="Next pool" ${pool < t.groups.length - 1 ? '' : 'disabled'}>›</button></span>` : '';
    const league = M.COMPETITIONS[key] && key === 'nrl';
    const rows = g.rows.map(r => `<tr class="${state.data.favs.has(r.id) ? 'me' : ''} ${focus?.has(r.id) ? 'focus' : ''}"><td class="r">${r.rank ?? ''}</td><td class="t">${esc(M.nameOf(r))}</td>`
      + `<td class="dim">${r.played ?? ''}</td><td>${r.won ?? ''}</td><td class="dim">${r.pd > 0 ? '+' : ''}${r.pd ?? ''}</td>${league ? '' : `<td class="dim">${r.bp ?? ''}</td>`}<td class="pts">${r.points ?? ''}</td></tr>`).join('');
    return `<section class="table">${head}${pager}</header><table><thead><tr><th></th><th>${t.groups.length > 1 ? '' : 'Team'}</th><th>P</th><th>W</th><th class="pd">PD</th>${league ? '' : '<th>BP</th>'}<th class="pts">Pts</th></tr></thead><tbody>${rows}</tbody></table></section>`;
  }

  // ── Render ───────────────────────────────────────────────────────────────────────
  // Chalk's try line down the Edge, with the posts standing on it.
  const TRYLINE = '<i class="tryline" aria-hidden="true"><svg viewBox="0 0 68 150"><path d="M10 0V150M58 0V150M10 92H58"/></svg></i>';
  const stateBox = (title, text, act, button) => `<div class="state"><h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}${act ? `<button type="button" class="action" data-act="${act}">${esc(button)}</button>` : ''}</div>`;
  function notice() {
    const d = state.data;
    if (!d?.failing?.length) return '';
    const mins = Math.max(1, Math.round((state.now() - (d.updated || state.now())) / 60_000));
    return `<div class="notice">${d.updated ? `Updated ${mins} min ago` : 'Scores aren’t loading'}<button type="button" data-act="retry">Retry</button></div>`;
  }

  function render() {
    const s = scale();
    const w = innerWidth / s, h = innerHeight / s;
    const tier = M.tier(w, h);
    state.tier = tier; state.w = w; state.h = h;
    document.body.className = `look-${M.lookOf(state.settings)}`;
    app.className = `gainline t-${tier}`;
    const d = state.data;
    if (!M.competitionsOf(state.settings).length) {
      app.innerHTML = stateBox('Choose competitions', 'Pick the rugby to follow in this placement’s settings.', 'settings', 'Choose competitions');
      return;
    }
    if (!d || (!d.ready && !d.matches.length)) {
      const failing = d?.failing?.length && d.failing.length >= d.competitions.length;
      app.innerHTML = failing || (state.error && !d) ? stateBox('Scores aren’t loading', 'Gainline will try again shortly.', 'retry', 'Retry') : stateBox('Reading the scoreboard…', '', '', '');
      app.firstElementChild.classList.toggle('loading', !failing);
      return;
    }
    if (state.table && tier !== 'edge') {
      app.innerHTML = table(state.table, null) + notice();
      hydrate();
      return;
    }
    const top = M.featured(d.matches, state.now());
    if (!top) {
      const breaks = Object.keys(d.breaks || {}).length + (d.between || []).length;
      app.innerHTML = breaks ? `<section class="round only">${round([], null)}</section>`
        : stateBox(d.hidden ? 'No matches for your teams' : 'No matches', d.hidden ? 'Your teams aren’t playing. Turn off Only teams I follow to see the rest.' : 'Nothing on in your competitions right now.', 'settings', 'Settings');
      return;
    }
    const focus = new Set([top.home.id, top.away.id]);
    let html = '';
    const rest = round(d.matches, top.id);
    if (!rest && (tier === 'edge' || tier === 'wide' || tier === 'band')) app.classList.add('solo');
    if (tier === 'edge') html = hero(top, tier) + (rest ? `<section class="round">${rest}</section>` : '') + table(tableKey(), focus) + TRYLINE;
    else if (tier === 'wide') html = hero(top, tier) + (rest ? `<section class="round">${rest}</section>` : '');
    else if (tier === 'band') html = hero(top, 'strip') + (rest ? `<section class="round">${rest}</section>` : '');
    else if (tier === 'tile') html = hero(top, tier) + `<section class="round more">${round(d.matches, top.id, 2)}</section>`;
    else if (tier === 'column') html = hero(top, 'tile') + (rest ? `<section class="round">${rest}</section>` : '');
    else if (tier === 'strip') html = hero(top, tier);
    else html = tiny(top);
    app.innerHTML = html + notice();
    // With a match on screen, the notice sits in its header line, clear of the rows and table.
    const header = app.querySelector('.hero .top'), note = app.querySelector(':scope > .notice');
    if (header && note) { note.classList.add('inline'); header.insertBefore(note, header.lastElementChild); }
    fit();
    hydrate();
  }

  // Leave out whole rows (and then empty groups) that would run past a list's bottom.
  function fit() {
    for (const list of app.querySelectorAll('.round')) {
      const box = list.getBoundingClientRect(), css = getComputedStyle(list);
      const bottom = box.bottom - parseFloat(css.paddingBottom || 0), right = box.right - parseFloat(css.paddingRight || 0);
      let out = false;
      for (const el of list.querySelectorAll('.row, .season, .comp')) {
        const r = el.getBoundingClientRect();
        if (!out && (r.bottom > bottom + 1 || r.right > right + 1)) out = true;
        if (out) el.classList.add('cut');
      }
      for (const g of list.querySelectorAll('.group')) if (!g.querySelector('.row:not(.cut), .season:not(.cut)')) g.classList.add('cut');
    }
    // A table longer than its panel shows the rows that fit, keeping the featured and followed
    // teams in view: from the top when they're near it, otherwise a window around them.
    for (const t of app.querySelectorAll('.table')) {
      const rows = [...t.querySelectorAll('tbody tr')];
      if (!rows.length) continue;
      const bottom = t.getBoundingClientRect().bottom - parseFloat(getComputedStyle(t).paddingBottom || 0);
      const fits = rows.filter(r => r.getBoundingClientRect().bottom <= bottom + 1).length;
      if (fits >= rows.length) continue;
      const want = rows.findIndex(r => r.classList.contains('focus') || r.classList.contains('me'));
      const start = want < fits ? 0 : Math.min(rows.length - fits, want - Math.floor(fits / 2));
      rows.forEach((r, i) => r.classList.toggle('cut', i < start || i >= start + fits));
    }
  }

  function tiny(m) {
    const st = M.statusOf(m);
    const mid = m.state === 'pre' ? `<b class="when">${esc(M.kickoff(m.start, state.now()))}</b>` : `<b>${m.home.score ?? 0}</b><i></i><b>${m.away.score ?? 0}</b>`;
    return `<section class="tiny" data-match="${esc(m.id)}" role="button" tabindex="0"><span class="cap">${esc(label(m.comp))}</span>
      <div class="tl">${crest(m.home)}<span class="ab">${esc(m.home.abbr)}</span><span class="sc">${mid}</span><span class="ab">${esc(m.away.abbr)}</span>${crest(m.away)}</div>
      <span class="st ${st.cls}">${esc(st.text || (m.state === 'pre' ? 'Kick-off' : ''))}</span></section>`;
  }

  // Crests load through Dashledge (cached by Rust); the plate holds their space meanwhile.
  function hydrate(root = app) {
    for (const el of root.querySelectorAll('[data-src]')) {
      const img = el.querySelector('img');
      D.image(el.dataset.src, {keepUntil: state.now() + 7 * 86_400_000}).then(url => {
        img.onload = () => { el.classList.add('loaded'); img.hidden = false; };
        img.src = url;
      }).catch(() => {});
    }
  }

  // ── Events ───────────────────────────────────────────────────────────────────────
  app.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    const match = e.target.closest('[data-match]');
    if (btn) {
      const act = btn.dataset.act;
      if (act === 'retry') D.command('refresh').catch(() => {});
      else if (act === 'settings') D.settings?.open().catch(() => {});
      else if (act === 'table' && M.COMPETITIONS[btn.dataset.comp]) { state.table = btn.dataset.comp; state.pool = null; watch(); render(); }
      else if (act === 'close-table') { state.table = null; state.pool = null; watch(); render(); }
      else if (act === 'pool') { const t = state.data?.tables?.[tableKey()]; state.pool = Math.max(0, Math.min((t?.groups.length || 1) - 1, state.shownPool + Number(btn.dataset.step))); render(); }
      return;
    }
    if (match) window.GainlineDetail?.open(match.dataset.match);
  });
  app.addEventListener('keydown', e => {
    const match = e.target.closest?.('[data-match]');
    if (match && (e.key === 'Enter' || e.key === ' ') && !e.target.closest('button')) { e.preventDefault(); window.GainlineDetail?.open(match.dataset.match); }
    if (e.key === 'Escape' && state.table) { state.table = null; watch(); render(); }
  });

  let frame = 0, settled = false;
  const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(render); };
  addEventListener('resize', schedule);
  const apply = () => { offerTeams(state.raw); state.data = M.shown(state.raw, state.settings, state.now()); if (settled) watch(); render(); window.GainlineDetail?.refresh(); };
  D.onData(({data, error}) => { state.raw = data; state.error = error; apply(); });
  // The first state may come before the placement's settings: lease only once they're
  // here, so a placement never makes the connector fetch a competition it doesn't show.
  D.subscribe(next => {
    if (!next.settings) return;
    state.settings = {...state.settings, ...next.settings};
    settled = true;
    if (state.table && !M.competitionsOf(state.settings).includes(state.table)) state.table = null;
    apply();
  });
  setInterval(() => { if (settled) watch(true); }, 2 * 60_000);
  // Minutes in "Updated 3 min ago" and kick-off days move on without new data.
  setInterval(schedule, 60_000);

  window.__gainline = {D, M, state, esc, crest, label, hydrate, render, clockOf};
  render();
})();
