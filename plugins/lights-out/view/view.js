// Lights Out view. The model (model.js) decides what to show; this draws it for the frame's
// real size. Text goes in escaped; images come through Dashledge.
(() => {
  const D = window.Dashledge;
  const M = window.LightsOutModel;
  const app = document.getElementById('app');
  const dev = window.__LO_DEV || {};
  const state = {
    data: null, error: null, settings: M.settings({}), theme: null,
    tab: null, tabPhase: '', results: 'race', standings: 'drivers', revealed: '', logo: '', logoUrl: '',
    now: () => (dev.now ? dev.now + (Date.now() - dev.started) : Date.now()),
  };
  if (dev.now) dev.started = Date.now();

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const day = at => new Date(at).toLocaleDateString([], {weekday: 'short'});
  const date = at => new Date(at).toLocaleDateString([], {day: 'numeric'});
  const month = at => new Date(at).toLocaleDateString([], {month: 'short'});
  const time = at => new Date(at).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
  const longDate = at => `${day(at)} ${month(at)} ${date(at)}`;
  const gpName = name => String(name || '').replace(/ Grand Prix$/, '');
  const tvText = s => (state.settings.tv && s?.tv?.length ? s.tv.join(', ') : '');
  const tv = s => (tvText(s) ? ` · <span class="tv">${esc(tvText(s))}</span>` : '');

  // ── Pieces ──────────────────────────────────────────────────────────────────────
  const logo = (cls = '') => `<div class="logo ${cls}" role="img" aria-label="Formula 1"><img alt="" ${state.logoUrl ? `src="${esc(state.logoUrl)}"` : 'hidden'}></div>`;

  function countBlock(w, {label = true, when = true} = {}) {
    const n = w.next;
    if (!n) return '';
    const c = M.countdown(n.at, state.now());
    return `<div class="pane count">${label ? `<div class="label">${esc(n.name)} starts in</div>` : ''}
      <div class="digits" data-count="${n.at}">${digits(c)}</div>
      ${when ? `<div class="when">${esc(longDate(n.at))} · ${n.tbc ? 'time to be confirmed' : esc(time(n.at))}${tv(n)}</div>` : ''}</div>`;
  }
  const digits = c => c.units.map(([v, l], i) => `${i ? '<div class="colon">:</div>' : ''}<div class="unit"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('');

  function schedule(w, {onlyAhead = false} = {}) {
    const rows = w.sessions.filter(s => !onlyAhead || !s.done);
    return `<div class="sched">${rows.map(s => `<div class="srow ${s.status}">
      <div class="day"><b>${esc(date(s.at))}</b><span>${esc(day(s.at))}</span></div>
      <div class="nm">${esc(s.name)}<small>${s.tbc ? 'Time to be confirmed' : esc(time(s.at))}${tv(s)}</small></div>
      <div class="st">${s.status === 'done' ? '<i class="dot"></i>Done' : s.status === 'live' ? '<span class="live-badge">Live</span>' : s.status === 'next' ? 'Next' : ''}</div></div>`).join('')}</div>`;
  }

  // Spoiler-free: results and standings stay covered until tapped, round by round.
  const covered = () => state.settings.spoilers && state.revealed !== M.spoilerKey(state.data);
  const cover = what => `<button class="cover" type="button" data-act="reveal" aria-label="Show ${esc(what)}"><b>${esc(what)} hidden</b><span>Tap to show them</span></button>`;

  function miniStandings(n) {
    if (covered()) return cover('Standings');
    const rows = M.driverRows(state.data.drivers).slice(0, n);
    if (!rows.length) return '<p class="note">Standings come after the first race.</p>';
    return `<div class="list">${rows.map(r => `<div class="strow mini ${r.pos === '1' ? 'lead' : ''}" style="--tc:${r.color}">
      <div class="p">${esc(r.pos)}</div><div class="bar"></div><div class="who"><b>${esc(r.last)}</b><small>${esc(r.teamName)}</small></div><div class="pts">${r.points}</div></div>`).join('')}</div>`;
  }

  // A tower of rows in `cols` columns.
  const tower = (rows, cols, cell, per) => {
    per = per || Math.ceil(rows.length / cols);
    return `<div class="tower" style="grid-template-rows:repeat(${per},auto);grid-template-columns:repeat(${cols},minmax(0,1fr))">${rows.map(cell).join('')}</div>`;
  };
  const RACE_COLS = 'calc(54*var(--u)) calc(6*var(--u)) calc(76*var(--u)) minmax(0,1fr) auto calc(150*var(--u)) calc(56*var(--u))';
  const raceCell = r => `<div class="trow ${r.out ? 'out' : ''}" style="--tc:${r.color};grid-template-columns:${RACE_COLS}">
    <div class="p">${esc(r.pos)}</div><div class="bar"></div><div class="code">${esc(r.code)}</div><div class="name">${esc(r.teamName)}</div>
    ${r.fastest ? '<div class="tag fl">Fastest lap</div>' : '<div></div>'}
    ${r.out ? `<div class="tag out">${esc(r.gap)}</div>` : `<div class="gap ${r.leader ? 'lead' : ''}">${esc(r.gap)}</div>`}
    <div class="pts">${r.points ? '+' + r.points : ''}</div></div>`;
  const QUALI_COLS = 'calc(54*var(--u)) calc(6*var(--u)) calc(76*var(--u)) minmax(0,1fr) repeat(3,calc(112*var(--u))) calc(92*var(--u))';
  const qualiCell = r => `<div class="trow" style="--tc:${r.color};grid-template-columns:${QUALI_COLS}">
    <div class="p">${esc(r.pos)}</div><div class="bar"></div><div class="code">${esc(r.code)}</div><div class="name">${esc(r.last)}</div>
    ${['q1', 'q2', 'q3'].map(q => `<div class="q ${r[q] && r[q] === r.best ? 'best' : ''}">${esc(r[q] || '—')}</div>`).join('')}
    <div class="gap ${r.pole ? 'lead' : ''}" style="font-size:calc(21*var(--u))">${r.pole && r.best ? 'Pole' : esc(r.gap)}</div></div>`;
  const ORDER_COLS = 'calc(54*var(--u)) calc(6*var(--u)) calc(76*var(--u)) minmax(0,1fr)';
  const orderCell = r => `<div class="trow" style="--tc:${r.color};grid-template-columns:${ORDER_COLS}">
    <div class="p">${esc(r.pos)}</div><div class="bar"></div><div class="code">${esc(r.code)}</div><div class="name">${esc(r.last || r.name)}${r.teamName ? ' · ' + esc(r.teamName) : ''}</div></div>`;

  // Which classification the Results pane can show, newest first.
  function resultSets() {
    const d = state.data, w = M.weekend(d, state.now());
    const sets = [];
    if (d.results) sets.push({key: 'race', label: 'Race', round: d.results.round, name: d.results.name});
    if (d.qualifying) sets.push({key: 'qualifying', label: 'Qualifying', round: d.qualifying.round, name: d.qualifying.name});
    // A sprint shows only while it belongs to the newest round shown.
    const newest = Math.max(0, ...sets.map(s => s.round || 0));
    if (d.sprint && d.sprint.round >= newest) sets.push({key: 'sprint', label: 'Sprint', round: d.sprint.round, name: d.sprint.name});
    // ESPN has this weekend's order before Jolpica: a provisional race or qualifying.
    for (const kind of ['race', 'qual']) {
      const s = w?.sessions.find(x => x.kind === kind && x.done && x.order.length);
      const key = kind === 'race' ? 'race' : 'qualifying';
      const set = sets.find(x => x.key === key);
      if (s && (!set || set.round < w.round)) {
        const entry = {key, label: kind === 'race' ? 'Race' : 'Qualifying', round: w.round, name: w.name, provisional: s};
        if (set) Object.assign(set, entry); else sets.push(entry);
      }
    }
    return sets;
  }

  function resultsPane(cols, {cards = true} = {}) {
    const sets = resultSets();
    if (!sets.length) return `<div class="pane" style="flex:1"><div class="state"><h2>No results yet</h2><p>The season’s first results show here after its first session.</p></div></div>`;
    const pick = sets.find(s => s.key === state.results) || sets[0];
    const seg = sets.length > 1 ? `<div class="seg" role="group" aria-label="Session">${sets.map(s => `<button type="button" data-act="results" data-key="${s.key}" aria-pressed="${s === pick}">${esc(s.label)}</button>`).join('')}</div>` : '';
    const head = (title, cap) => `<div class="pane-head"><h2>${esc(title)}</h2><span class="cap">${esc(cap)}</span>${seg}</div>`;
    if (covered()) return `<div class="pane" style="flex:1">${head(pick.label, gpName(pick.name))}${cover('Results')}</div>`;
    if (pick.provisional) {
      const rows = M.liveRows(pick.provisional);
      return `<div class="pane" style="flex:1">${head(pick.label, `${gpName(pick.name)} · Provisional · times to come`)}${tower(rows, cols, orderCell)}</div>`;
    }
    if (pick.key === 'qualifying') {
      const q = state.data.qualifying, rows = M.qualiRows(q);
      const side = cards && q.timed ? qualiCards(rows) : '';
      return `<div class="pane" style="flex:${cards ? 4.2 : 1}">${head('Qualifying', `${gpName(q.name)} · ${q.timed ? 'Q1 · Q2 · Q3 · gap to pole' : 'Order · times to come'}`)}
        ${tower(rows, cols, q.timed ? qualiCell : orderCell)}</div>${side}`;
    }
    const set = pick.key === 'sprint' ? state.data.sprint : state.data.results;
    const rows = M.raceRows(set);
    const laps = rows[0]?.laps ? `${rows[0].laps} laps · ` : '';
    return `<div class="pane" style="flex:${cards ? 3 : 1}">${head(pick.key === 'sprint' ? 'Sprint' : 'Race', `${gpName(set.name)} · ${laps}Final`)}${tower(rows, cols, raceCell)}</div>${cards ? raceCards(rows) : ''}`;
  }

  function raceCards(rows) {
    const win = rows[0], fl = rows.find(r => r.fastest), gains = M.placesGained(rows);
    return `<div class="cards" style="flex:1">
      <div class="card team" style="--tc:${win.color}"><div class="cap">Winner</div><div class="big">${esc(win.last)}</div>
        <div class="line"><span class="sw" style="--tc:${win.color}"></span>${esc(win.teamName)} · <b>${esc(win.gap)}</b></div></div>
      ${fl ? `<div class="card"><div class="cap fl-cap">Fastest lap</div><div class="kv"><span><span class="sw" style="--tc:${fl.color}"></span>${esc(fl.first)} ${esc(fl.last)}</span><b>${esc(fl.fastestTime)}</b></div></div>` : ''}
      ${gains.length ? `<div class="card"><div class="cap">Places gained</div><div class="kv">${gains.map(g => `<span><span class="sw" style="--tc:${g.color}"></span>${esc(g.last)} <small>P${g.grid} → P${esc(g.pos)}</small></span><b class="up">+${g.gained}</b>`).join('')}</div></div>` : ''}
    </div>`;
  }
  function qualiCards(rows) {
    const pole = rows[0], out = M.knockedOut(rows);
    return `<div class="cards" style="flex:1">
      <div class="card team" style="--tc:${pole.color}"><div class="cap">Pole position</div><div class="big">${esc(pole.last)}</div>
        <div class="line"><span class="sw" style="--tc:${pole.color}"></span>${esc(pole.teamName)} · <b>${esc(pole.best)}</b></div></div>
      <div class="card"><div class="cap">Front row</div><div class="kv">${rows.slice(0, 2).map(r => `<span><span class="sw" style="--tc:${r.color}"></span>P${esc(r.pos)} ${esc(r.first)} ${esc(r.last)}</span><b>${esc(r.best)}</b>`).join('')}</div></div>
      ${out.q2.length || out.q1.length ? `<div class="card"><div class="cap">Knocked out</div><div class="kv">
        ${out.q2.length ? `<span>Q2</span><b>${out.q2.map(r => esc(r.code)).join(' ')}</b>` : ''}${out.q1.length ? `<span>Q1</span><b>${out.q1.map(r => esc(r.code)).join(' ')}</b>` : ''}</div></div>` : ''}
    </div>`;
  }

  function standingsPane({both = true} = {}) {
    const d = state.data;
    const drivers = M.driverRows(d.drivers), teams = M.teamRows(d.teams);
    if (!drivers.length && !teams.length) return `<div class="pane" style="flex:1"><div class="state"><h2>No standings yet</h2><p>The championship table appears after the season’s first race.</p></div></div>`;
    const season = d.drivers?.season || d.teams?.season || '';
    const seg = both ? '' : `<div class="seg" role="group" aria-label="Championship"><button type="button" data-act="standings" data-key="drivers" aria-pressed="${state.standings === 'drivers'}">Drivers</button><button type="button" data-act="standings" data-key="teams" aria-pressed="${state.standings === 'teams'}">Teams</button></div>`;
    const driverRow = r => `<div class="strow ${r.pos === '1' ? 'lead' : ''}" style="--tc:${r.color}"><div class="p">${esc(r.pos)}</div><div class="bar"></div>
      <div class="who">${esc(r.first)} <b>${esc(r.last)}</b><small>${esc(r.teamName)}</small></div><div class="meter"><i style="width:${(r.share * 100).toFixed(1)}%"></i></div><div class="pts">${r.points}</div></div>`;
    const teamRow = r => `<div class="strow ${r.pos === '1' ? 'lead' : ''}" style="--tc:${r.color};min-height:calc(48*var(--u))"><div class="p">${esc(r.pos)}</div><div class="bar"></div>
      <div class="who"><b>${esc(r.name)}</b></div><div class="meter"><i style="width:${(r.share * 100).toFixed(1)}%"></i></div><div class="pts">${r.points}</div></div>`;
    const after = d.drivers?.round ? `After round ${d.drivers.round}` : season;
    if (covered()) return `<div class="pane" style="flex:1"><div class="pane-head"><h2>Standings</h2><span class="cap">${esc(after)}</span>${seg}</div>${cover('Standings')}</div>`;
    if (!both) {
      const rows = state.standings === 'teams' ? teams : drivers;
      return `<div class="pane" style="flex:1"><div class="pane-head"><h2>${state.standings === 'teams' ? 'Teams' : 'Drivers'}</h2><span class="cap">${esc(after)}</span>${seg}</div>
        <div class="list">${rows.map(state.standings === 'teams' ? teamRow : driverRow).join('')}</div></div>`;
    }
    const per = Math.ceil(drivers.length / 2);
    return `<div class="pane" style="flex:2.3"><div class="pane-head"><h2>Drivers</h2><span class="cap">${esc(season)} · ${esc(after)}</span></div>
        ${tower(drivers, 2, driverRow, per).replace('class="tower"', 'class="tower" data-gap="tight"')}</div>
      <div class="pane" style="flex:1"><div class="pane-head"><h2>Teams</h2><span class="cap">${esc(season)} · points</span></div><div class="list">${teams.map(teamRow).join('')}</div></div>`;
  }

  // The Weekend pane for each phase.
  function weekendPanes(phase, w) {
    const d = state.data, now = state.now();
    if (phase === 'live') {
      const s = w.live, rows = M.liveRows(s);
      return `<div class="pane" style="flex:1.2;justify-content:center">
          <div class="label">${esc(s.name)}</div>
          <div style="display:flex;align-items:center;gap:calc(16*var(--u));margin:calc(14*var(--u)) 0"><span class="live-badge" style="font-size:calc(28*var(--u))">Live</span>
            <span style="font-size:calc(40*var(--u));font-weight:900">${esc(s.detail || 'Under way')}</span></div>
          <div class="when" style="font-size:calc(26*var(--u));color:var(--lo-sub);font-weight:600">Started ${esc(time(s.at))}${tv(s)}</div></div>
        <div class="pane" style="flex:1.6"><div class="pane-head"><h2>Running order</h2><span class="cap">Live order · no gaps until it’s over</span></div>
          ${rows.length ? (covered() ? cover('Running order') : tower(rows, 2, orderCell, 11)) : '<p class="note">The order shows once the sessions feed has it.</p>'}</div>
        <div class="pane" style="flex:1"><div class="pane-head"><h2>Weekend</h2></div>${schedule(w)}</div>`;
    }
    if (phase === 'far' || phase === 'offseason') {
      const next = phase === 'offseason' ? M.nextSeason(d) : {race: M.targetRace(d.calendar, now), season: d.calendar.season};
      const champion = phase === 'offseason' && !covered() ? M.driverRows(d.drivers)[0] : null;
      const teamChampion = phase === 'offseason' && !covered() ? M.teamRows(d.teams)[0] : null;
      const left = next?.race ? (() => {
        const race = next.race, raceAt = race.sessions.at(-1).at, days = M.daysUntil(raceAt, now);
        return `<div class="pane next-race" style="flex:1.6"><div class="label">Next race · ${esc(next.season)} round ${race.round}</div>
          <div class="gp">${esc(race.name)}</div><div class="circ">${esc(race.circuit)} · ${esc(race.locality)}, ${esc(race.country)}</div>
          <div class="days"><b>${days}</b><span>${days === 1 ? 'day' : 'days'}</span><em>Lights out ${esc(longDate(raceAt))} · ${esc(time(raceAt))}</em></div></div>`;
      })() : `<div class="pane next-race" style="flex:1.6"><div class="label">${esc(d.calendar.season)} season complete</div>
          <div class="gp">See you next season</div><div class="circ">The ${esc(String(+d.calendar.season + 1 || ''))} calendar isn’t out yet. It shows here as soon as it is.</div></div>`;
      const right = phase === 'offseason'
        ? `<div class="cards" style="flex:1;justify-content:center">${champion ? `<div class="card team" style="--tc:${champion.color}"><div class="cap">${esc(d.drivers.season)} Drivers’ Champion</div><div class="big">${esc(champion.last)}</div><div class="line">${esc(champion.teamName)} · <b>${champion.points} pts</b></div></div>` : ''}
            ${teamChampion ? `<div class="card team" style="--tc:${teamChampion.color}"><div class="cap">${esc(d.teams.season)} Teams’ Champion</div><div class="big">${esc(teamChampion.name)}</div><div class="line"><b>${teamChampion.points} pts</b></div></div>` : ''}
            ${covered() ? cover('Champions') : ''}</div>`
        : (() => {
          const races = d.calendar.races.filter(r => r.round >= next.race.round).slice(0, 7);
          return `<div class="pane" style="flex:1.25"><div class="pane-head"><h2>Calendar</h2><span class="cap">${esc(d.calendar.season)}</span></div><div class="sched">${races.map((r, i) => {
            const at = r.sessions.at(-1).at;
            return `<div class="srow ${i ? '' : 'next'}" style="min-height:calc(76*var(--u))"><div class="day"><b>${esc(date(at))}</b><span>${esc(month(at))}</span></div>
              <div class="nm">${esc(gpName(r.name))}<small>${esc(r.circuit)}</small></div><div class="st">R${r.round}</div></div>`;
          }).join('')}</div></div>`;
        })();
      return left + right;
    }
    // Race week, or just after a race when the user picked Weekend.
    return `<div style="flex:1.25;display:flex;align-items:center;min-width:0">${w.next ? countBlock(w) : `<div class="pane count"><div class="label">Weekend complete</div><div class="when">The next race shows here soon.</div></div>`}</div>
      <div class="pane" style="flex:1"><div class="pane-head"><h2>Weekend</h2><span class="cap">${state.settings.tv ? 'Your time · US TV' : 'Your time'}</span></div>${schedule(w)}</div>
      <div class="pane" style="flex:.9"><div class="pane-head"><h2>Championship</h2><span class="cap">${state.data.drivers?.round ? `After round ${state.data.drivers.round}` : ''}</span></div>${miniStandings(10)}</div>`;
  }

  function rail(w, phase, tab) {
    const race = phase === 'offseason' ? null : w;
    const round = race ? `Round ${race.round} of ${race.rounds}` : `${esc(state.data.calendar?.season || '')} season`;
    const name = race ? race.name : (M.nextSeason(state.data)?.race?.name || 'Formula 1');
    const where = race ? `${esc(race.circuit)}<br>${esc(race.locality)}, ${esc(race.country)}` : 'Season complete';
    const nm = String(name).endsWith(' Grand Prix') ? `${esc(gpName(name))}<br><span class="gp">Grand Prix</span>` : esc(name);
    return `<aside class="rail">${logo()}<div class="chequer" aria-hidden="true"></div>
      <div class="round"><b>${round}</b></div><h1>${nm}</h1><div class="where">${where}</div>
      <nav class="nav" aria-label="Views">${[['weekend', phase === 'live' ? 'Live' : 'Weekend'], ['results', 'Results'], ['standings', 'Standings']]
        .map(([key, label]) => `<button type="button" data-act="tab" data-key="${key}" aria-pressed="${tab === key}">${label}</button>`).join('')}</nav>
      ${staleNote()}</aside>`;
  }

  function staleNote(short = false) {
    const s = M.stale(state.data, state.now());
    // The connector itself stopped after sending data: what's shown is all there is.
    const stopped = state.error && state.data ? state.error : '';
    if (!s && !stopped) return '';
    const minutes = s ? s.minutes : Math.max(0, Math.round((state.now() - (state.data.updated || state.now())) / 60_000));
    const age = minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
    const why = stopped ? 'Lights Out stopped' : `${s.sources.map(k => (k === 'espn' ? 'the sessions feed' : 'Jolpica')).join(' and ')} not answering`;
    if (short) return `<button class="btn stale-chip" type="button" data-act="retry" aria-label="Updated ${esc(age)}. ${esc(why)}. Retry">${esc(minutes < 60 ? `${Math.max(1, minutes)} min old` : `${Math.round(minutes / 60)} h old`)} · Retry</button>`;
    return `<div class="stale">Updated ${esc(age)} · ${esc(why)} <button class="btn" type="button" data-act="retry">Retry</button></div>`;
  }

  // ── Layout ──────────────────────────────────────────────────────────────────────
  function pickTab(phase) {
    const fallback = phase === 'results' ? 'results' : 'weekend';
    // A tap holds until the phase changes; then the phase's own view leads again.
    if (state.tabPhase !== phase) { state.tab = null; state.tabPhase = phase; }
    return state.tab || fallback;
  }

  function stateScreen(phase) {
    if (phase === 'connecting') return `<div class="state"><div class="spinner" aria-hidden="true"></div><h2>Loading</h2><p>Asking the data sources for the season.</p></div>`;
    const errors = Object.values(state.data?.errors || {});
    return `<div class="state"><h2>F1 data unavailable</h2><p>${esc(errors.join(' · ') || state.error || 'The data sources didn’t answer.')}</p>
      <button class="btn primary" type="button" data-act="retry">Retry</button></div>`;
  }

  function wide(phase, w) {
    const tab = pickTab(phase);
    let panes;
    if (tab === 'results') panes = resultsPane(2);
    else if (tab === 'standings') panes = standingsPane();
    else panes = weekendPanes(phase, w);
    return rail(w, phase, tab) + `<div class="main" ${tab === 'standings' ? 'style="padding-block:calc(26*var(--u))"' : ''}>${panes}</div>`;
  }

  // The size in design units (the full Edge is 2560 × 720 of them), whatever the placement.
  function size() {
    const unit = 0.75 * (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1);
    return {w: innerWidth / unit, h: innerHeight / unit};
  }
  function pickLayout() {
    const {w, h} = size();
    if (w >= 2300 && h >= 640) return 'wide';
    if (w >= 1400 && h >= 600) return 'medium';
    if (h >= 560 && w >= 700) return 'compact';
    if (w >= 700) return 'strip';
    return 'tiny';
  }

  // A smaller placement shows one view; whole rows that don't fit are left out.
  function onePane(phase, w, tab) {
    if (tab === 'results') return resultsPane(1, {cards: false});
    if (tab === 'standings') return standingsPane({both: false});
    if (phase === 'live') {
      const s = w.live, rows = M.liveRows(s);
      return `<div class="pane" style="flex:1"><div class="pane-head"><span class="live-badge">Live</span><h2>${esc(s.name)}</h2><span class="cap">${esc(s.detail)}${tvText(s) ? ' · ' + esc(tvText(s)) : ''}</span></div>
        ${rows.length ? (covered() ? cover('Running order') : `${tower(rows, 1, orderCell)}`) : `<p class="note">Started ${esc(time(s.at))}. The order shows once the sessions feed has it.</p>${schedule(w, {onlyAhead: true})}`}</div>`;
    }
    if (phase === 'far' || phase === 'offseason') {
      const next = phase === 'offseason' ? M.nextSeason(state.data) : {race: M.targetRace(state.data.calendar, state.now()), season: state.data.calendar.season};
      if (!next?.race) return `<div class="pane next-race" style="flex:1"><div class="label">${esc(state.data.calendar.season)} season complete</div><div class="gp">See you next season</div><div class="circ">The next calendar isn’t out yet.</div></div>`;
      const raceAt = next.race.sessions.at(-1).at, days = M.daysUntil(raceAt, state.now());
      return `<div class="pane next-race" style="flex:1"><div class="label">Next race · round ${next.race.round}</div><div class="gp">${esc(next.race.name)}</div>
        <div class="circ">${esc(next.race.circuit)}</div><div class="days"><b>${days}</b><span>${days === 1 ? 'day' : 'days'}</span><em>${esc(longDate(raceAt))}</em></div></div>`;
    }
    return `<div class="pane" style="flex:1">${w.next ? countBlock(w) : '<div class="label">Weekend complete</div>'}${schedule(w, {onlyAhead: true})}</div>`;
  }

  function header(w, phase, {tabs = true, sub = ''} = {}) {
    const race = phase === 'offseason' ? null : w;
    const title = race ? race.name : 'Formula 1';
    const line = sub || (race ? `Round ${race.round} of ${race.rounds}` : `${state.data.calendar?.season || ''} season complete`);
    const tab = pickTab(phase);
    return `<header class="top">${logo('small')}<div class="t"><b>${esc(title)}</b><span>${esc(line)}</span></div>${staleNote(true)}<div class="chequer" aria-hidden="true"></div></header>
      ${tabs ? `<div class="seg tabs" role="group" aria-label="Views">${[['weekend', phase === 'live' ? 'Live' : 'Weekend'], ['results', 'Results'], ['standings', 'Standings']]
        .map(([key, label]) => `<button type="button" data-act="tab" data-key="${key}" aria-pressed="${tab === key}">${label}</button>`).join('')}</div>` : ''}`;
  }

  function medium(phase, w) {
    const tab = pickTab(phase);
    const side = tab === 'weekend' && (phase === 'weekend' || phase === 'results')
      ? `<div class="pane" style="flex:.75"><div class="pane-head"><h2>Championship</h2></div>${miniStandings(10)}</div>` : '';
    return rail(w, phase, tab) + `<div class="main">${onePane(phase, w, tab)}${side}</div>`;
  }
  function compact(phase, w) {
    return header(w, phase) + `<div class="cbody">${onePane(phase, w, pickTab(phase))}</div>`;
  }
  // The strip and the smallest tile: the next session's countdown, or what's live.
  function strip(phase, w) {
    const n = w.live || w.next;
    if (!n || phase === 'far' || phase === 'offseason' || phase === 'results') {
      const next = phase === 'offseason' ? M.nextSeason(state.data)?.race : (phase === 'results' ? M.targetRace(state.data.calendar, state.now()) : M.targetRace(state.data.calendar, state.now()));
      const at = next?.sessions?.at(-1)?.at;
      const sub = next && at > state.now() ? `Next race in ${M.daysUntil(at, state.now())} days · ${longDate(at)}` : 'Season complete';
      return header(next ? {...w, name: next.name, round: next.round} : w, next ? 'far' : 'offseason', {tabs: false, sub}) +
        `<div class="cbody centre">${next && at > state.now() ? `<div class="next-race"><div class="days"><b>${M.daysUntil(at, state.now())}</b><span>days</span></div></div>` : '<p class="note">The next calendar isn’t out yet.</p>'}</div>`;
    }
    if (w.live) {
      const top = M.liveRows(w.live).slice(0, 3);
      return header(w, phase, {tabs: false, sub: `${w.live.name} · Live${tvText(w.live) ? ' · ' + tvText(w.live) : ''}`}) +
        `<div class="cbody centre"><span class="live-badge" style="font-size:calc(30*var(--u))">${esc(w.live.short)} live</span>${top.length && !covered() ? `<div class="podium">${top.map(r => `<span style="--tc:${r.color}"><i></i>${esc(r.pos)} ${esc(r.code)}</span>`).join('')}</div>` : ''}</div>`;
    }
    return header(w, phase, {tabs: false, sub: `${n.name} · ${n.tbc ? 'time to come' : `${day(n.at)} ${time(n.at)}`}${tvText(n) ? ' · ' + tvText(n) : ''}`}) +
      `<div class="cbody centre">${countBlock(w, {label: false, when: false})}</div>`;
  }

  // Leave out whole rows that would be cut by their box.
  function fit() {
    for (const box of app.querySelectorAll('.pane')) {
      const bottom = box.getBoundingClientRect().bottom + 0.5;
      for (const row of box.querySelectorAll('.trow, .srow, .strow')) row.hidden = row.getBoundingClientRect().bottom > bottom;
    }
  }

  function render() {
    const d = state.data;
    const mode = M.mode(state.settings, state.theme);
    app.dataset.mode = mode;
    const layout = pickLayout();
    app.dataset.layout = layout;
    const now = state.now();
    const phase = d ? M.phase(d, now) : (state.error ? 'unavailable' : 'connecting');
    app.dataset.phase = phase;
    if (phase === 'connecting' || phase === 'unavailable') { app.innerHTML = stateScreen(phase); return; }
    const w = M.weekend(d, now);
    app.innerHTML = layout === 'wide' ? wide(phase, w) : layout === 'medium' ? medium(phase, w)
      : layout === 'compact' ? compact(phase, w) : strip(phase, w);
    for (const t of app.querySelectorAll('.tower[data-gap="tight"]')) t.style.rowGap = 'calc(3*var(--u))';
    fit();
    loadLogo();
  }

  // ── Logo ────────────────────────────────────────────────────────────────────────
  function loadLogo() {
    const src = state.data?.weekend?.logo || 'https://a.espncdn.com/i/teamlogos/leagues/500/f1.png';
    if (state.logo === src) return;
    state.logo = src;
    D.image(src, {keepUntil: Date.now() + 30 * 24 * 3600_000}).then(url => {
      state.logoUrl = url;
      for (const img of app.querySelectorAll('.logo img')) { img.src = url; img.hidden = false; }
    }).catch(() => { state.logo = ''; });
  }

  // ── Live countdown: only the digits change each second ─────────────────────────
  let lastMinute = 0;
  setInterval(() => {
    const now = state.now();
    for (const el of app.querySelectorAll('[data-count]')) {
      const at = Number(el.dataset.count);
      if (at <= now) { render(); return; }
      el.innerHTML = digits(M.countdown(at, now));
    }
    // Statuses move on with the clock: once a minute, draw again.
    const minute = Math.floor(now / 60_000);
    if (minute !== lastMinute) { lastMinute = minute; if (state.data) render(); }
  }, 1000);

  app.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'tab') state.tab = btn.dataset.key;
    else if (act === 'results') state.results = btn.dataset.key;
    else if (act === 'standings') state.standings = btn.dataset.key;
    else if (act === 'reveal') state.revealed = M.spoilerKey(state.data);
    else if (act === 'retry') { D.command('refresh').catch(() => {}); return; }
    render();
  });

  let frame = 0;
  addEventListener('resize', () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(render); });
  D.onData(({data, error}) => { state.data = data && data.calendar !== undefined ? data : null; state.error = error; render(); });
  D.subscribe(next => {
    state.theme = next.theme || state.theme;
    if (next.settings) state.settings = M.settings(next.settings);
    render();
  });
  const viewId = 'v' + Math.random().toString(36).slice(2, 10);
  const watch = () => D.command('watch', {id: viewId}).catch(() => {});
  watch();
  setInterval(watch, 2 * 60_000);
  window.__lightsOut = {state, render};
  render();
})();
