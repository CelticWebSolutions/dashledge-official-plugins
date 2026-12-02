// Pavilion's view. Lays out by the frame's real size: the board, the scorecard and the
// ledger side by side on the full Edge; fewer whole pieces as the frame shrinks. Every node
// is built with createElement and textContent: no markup from the feed reaches the page.
(() => {
  const D = window.Dashledge;
  const M = window.PavilionModel;
  const app = document.getElementById('app');
  const dev = window.__PAVILION_DEV || {};
  const state = {raw: null, error: null, view: null, pinned: null, now: () => (dev.now ? dev.now : Date.now()),
    settings: {competitions: ['tests', 'odis', 't20is', 'ipl', 'bbl', 'hundred'], look: 'pavilion', teams: [], followedOnly: false, finals: true}};

  // ── Building nodes ────────────────────────────────────────────────────────────────
  function h(tag, props, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') el.style.cssText = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat(3)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
    return el;
  }
  // A value on hung plates: one fixed box per digit, so a changing score never moves.
  function plates(value, count, size) {
    const s = String(value ?? '');
    return h('span', {class: `plates ${size}`, 'aria-hidden': 'true'},
      Array.from({length: count}, (_, i) => { const ch = s[i - (count - s.length)]; return h('span', {class: ch ? 'plate' : 'plate blank'}, ch || '0'); }));
  }
  function oversPlates(overs, size) {
    const [o, b] = M.oversText(overs).split('.');
    return h('span', {class: `plates ${size}`, 'aria-hidden': 'true'}, plates(o, Math.max(2, o.length), size), h('span', {class: 'point'}), plates(b || '0', 1, size));
  }
  const badges = new Map();
  const KEEP = () => state.now() + 7 * 24 * 3600_000;
  function badge(t) {
    const el = h('span', {class: 'badge'}, h('img', {alt: ''}), h('span', {class: 'ab'}, (t.abbr || '').slice(0, 4)));
    if (t.logo && D?.image) {
      // Each badge is asked for once per view; renders reuse the answer (or the refusal).
      if (!badges.has(t.logo)) badges.set(t.logo, D.image(t.logo, {keepUntil: KEEP()}).catch(() => null));
      badges.get(t.logo).then(src => { if (!src) return; const img = el.firstChild; img.onload = () => el.classList.add('loaded'); img.src = src; });
    }
    return el;
  }

  // ── The board ─────────────────────────────────────────────────────────────────────
  const seriesLine = m => [M.seriesText(m.series), m.format.label + (m.format.women && !/women/i.test(m.series.name) ? ' (W)' : '')].filter(Boolean).join(' · ');
  function tagOf(m) {
    const d = m.detail;
    if (m.state === 'in') return d?.multi ? {text: M.dayText(d.multi), live: !d.multi.stumps} : m.resting ? {text: 'Stumps', live: false} : {text: '● Live', live: true};
    if (m.state === 'post') return {text: d?.multi ? `Result · Day ${d.multi.day}` : 'Result', live: false};
    return {text: M.startText(m.start, state.now()), live: false};
  }
  function teamLine(m, t, i, size) {
    const d = m.detail;
    const inns = d ? M.inningsList(d.teams[i]) : t.score;
    const batting = m.state === 'in' && (d ? d.battingTeam === i : t.batting);
    const name = size === 'tile' || size === 'strip' || size === 'line' ? (t.name.length > 22 ? t.short || t.abbr : t.name) : t.name;
    return h('div', {class: batting ? 'team bat' : 'team'}, h('span', {class: 'ball', 'aria-label': batting ? 'batting' : null}),
      size === 'line' ? null : badge(t), h('span', {class: 'nm'}, name, t.fav ? h('span', {class: 'fav', 'aria-label': 'followed'}, '★') : null),
      h('span', {class: 'inn num'}, inns || (m.state === 'pre' ? '' : '–')));
  }
  function current(m) {
    const d = m.detail;
    if (d && d.battingTeam != null) {
      const inn = d.teams[d.battingTeam]?.innings.at(-1);
      if (inn) return {runs: inn.runs, wkts: inn.wkts, overs: inn.overs, rr: inn.rr, inn};
    }
    const t = m.teams.find(x => x.batting) || m.teams.find(x => x.score);
    const r = /^(?:.*& )?(\d+)(?:\/(\d+))?/.exec(t?.score || '');
    return r ? {runs: +r[1], wkts: r[2] == null ? 10 : +r[2], overs: t.overs || '0', rr: null} : null;
  }
  function footOf(m) {
    const d = m.detail;
    const bits = [];
    if (m.state === 'in') {
      if (m.chase) bits.push(h('b', {}, M.needText(m.chase, m.format.kind)), ` · RRR ${M.rateText(m.chase.rrr)}`);
      else if (d?.multi) bits.push(M.leadText(m.teams.map((t, i) => ({...t, innings: d.teams[i].innings})), d.battingTeam));
      const cur = current(m);
      if (cur?.inn?.pship) bits.push(` · Partnership ${cur.inn.pship.runs}`);
      if (cur?.inn?.lastWicket) bits.push(` · Last wkt ${cur.inn.lastWicket.name.split(' ').at(-1)} ${cur.inn.lastWicket.made ?? ''}`);
      if (!bits.length) bits.push(m.status);
    } else if (m.state === 'pre') bits.push([m.title, m.venue].filter(Boolean).join(', '), d?.toss ? ` · ${d.toss}` : '');
    else bits.push(d?.potm ? `Player of the match ${d.potm}` : '', d?.series ? ` · ${d.series}` : '');
    return h('div', {class: 'foot'}, bits);
  }
  function creaseOf(m, lay) {
    const d = m.detail;
    if (!d || m.state !== 'in' || !d.batters.length) return null;
    const rows = d.batters.map(b => h('div', {class: 'bat-row'},
      h('span', {class: 'who'}, b.name, b.striker ? h('span', {class: 'on', 'aria-label': 'on strike'}, ' *') : null),
      h('span', {class: 'r num'}, String(b.runs), h('span', {class: 'no'}, '*')), h('span', {class: 'b num'}, `(${b.balls})`),
      h('span', {class: 'x num'}, `${b.fours}×4`), h('span', {class: 'x num'}, `${b.sixes}×6`)));
    const bw = d.bowler || null;
    return h('div', {class: 'crease'}, lay.size === 'strip' ? null : h('div', {class: 'lab'}, d.multi?.stumps ? 'Not out overnight' : 'At the crease'), rows,
      bw && lay.size !== 'tile' && lay.size !== 'strip' ? h('div', {class: 'bowl-row'}, h('span', {}, `Bowling: ${bw.name}`), h('span', {class: 'fig num'}, `${bw.overs}-${bw.maidens}-${bw.runs}-${bw.wkts}`)) : null);
  }
  function plateRow(m, lay) {
    const cur = current(m);
    if (!cur) return null;
    const d = m.detail;
    const cells = [h('div', {}, h('div', {class: 'lab'}, 'Total'), plates(cur.runs, Math.max(3, String(cur.runs).length), 'big')),
      h('div', {}, h('div', {class: 'lab'}, 'Wkts'), plates(cur.wkts === 10 ? '10' : cur.wkts, cur.wkts === 10 ? 2 : 1, 'big')),
      h('div', {}, h('div', {class: 'lab'}, m.format.kind === 'hundred' ? 'Sets' : 'Overs'), oversPlates(cur.overs, 'small'))];
    if (lay.size === 'edge' || lay.size === 'wide') {
      if (m.chase) cells.push(h('div', {}, h('div', {class: 'lab'}, 'Target'), plates(m.chase.target, 3, 'small')));
      else if (d?.multi && m.state === 'in') {
        const tot = t => t.innings.reduce((n, i) => n + i.runs, 0);
        const lead = Math.abs(tot(d.teams[d.battingTeam]) - tot(d.teams[1 - d.battingTeam]));
        cells.push(h('div', {}, h('div', {class: 'lab'}, tot(d.teams[d.battingTeam]) >= tot(d.teams[1 - d.battingTeam]) ? 'Lead' : 'Trail'), plates(lead, 3, 'small')));
      }
    }
    return h('div', {class: 'plates-row', role: 'img', 'aria-label': `${cur.runs} for ${cur.wkts}, ${M.oversText(cur.overs)} overs`}, cells);
  }
  // The Scorecard look prints the score instead of hanging plates.
  function printedScore(m, lay) {
    const cur = current(m);
    if (!cur) return null;
    const extra = m.chase ? `Target ${m.chase.target}` : ''; // a Test's lead is in the line below
    return h('div', {class: 'printed', role: 'img', 'aria-label': `${cur.runs} for ${cur.wkts}, ${M.oversText(cur.overs)} overs`},
      h('span', {class: 'score num'}, String(cur.runs), h('span', {class: 'slash'}, '/'), String(cur.wkts)),
      h('span', {class: 'overs num'}, [`${M.oversText(cur.overs)} ${m.format.kind === 'hundred' ? 'sets' : 'overs'}`, lay.size === 'tile' ? '' : extra].filter(Boolean).join(' · ')));
  }
  function boardEl(m, lay) {
    const tag = tagOf(m);
    const head = h('div', {class: 'head'},
      h('div', {style: 'min-width:0'}, h('div', {class: 'kicker caps'}, seriesLine(m)), lay.size === 'edge' || lay.size === 'wide' ? h('div', {class: 'sub'}, [m.title, m.venue].filter(Boolean).join(', ')) : null),
      h('div', {class: tag.live ? 'tag caps live' : 'tag caps'}, tag.text,
        state.pinned && lay.size !== 'line' ? h('button', {class: 'auto', type: 'button', 'aria-label': 'Let Pavilion choose the match', onclick: () => pin(null)}, 'Auto') : null));
    const teams = h('div', {class: 'teams'}, m.teams.map((t, i) => teamLine(m, t, i, lay.size)));
    if (lay.size === 'line') return h('section', {class: 'board'}, teams, h('div', {class: 'foot'}, m.state === 'in' && m.chase ? M.needText(m.chase, m.format.kind) : m.status));
    if (lay.size === 'strip') return h('section', {class: 'board'}, head, teams, creaseOf(m, lay) || footOf(m));
    const closes = m.state === 'post' && m.detail?.multi && (lay.size === 'edge' || lay.size === 'wide')
      ? h('div', {class: 'closes'}, m.detail.multi.closes.map(c => h('div', {}, h('span', {class: 'd caps'}, `Day ${c.day}`), h('span', {}, c.text)))) : null;
    const middle = m.state === 'post'
      ? h('div', {class: closes ? 'middle post' : 'middle'}, h('div', {class: 'result-line'}, m.status), closes)
      : m.state === 'in' ? h('div', {class: 'middle'}, look() === 'scorecard' ? printedScore(m, lay) : plateRow(m, lay), creaseOf(m, lay)) : h('div', {class: 'middle'}, h('div', {class: 'result-line'}, m.status));
    const stale = M.stateOf(state.view, state.now()) === 'stale'
      ? h('div', {class: 'stale'}, `Last updated ${new Date(state.view.updated).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})}`) : null;
    return h('section', {class: 'board', 'aria-label': 'Featured match'}, head, teams, middle, footOf(m), stale);
  }

  // ── The scorecard ─────────────────────────────────────────────────────────────────
  function cardEl(m) {
    const d = m.detail;
    const order = d ? d.teams.map((t, i) => ({i, n: t.innings[0]?.n ?? 9})).sort((a, b) => a.n - b.n).map(x => x.i) : [0, 1];
    const sides = order.map(i => {
      const t = m.teams[i], inns = d?.teams[i]?.innings || [];
      const last = inns.at(-1);
      const best = inns.flatMap(x => x.lastWicket ? [x.lastWicket] : []).sort((a, b) => (b.made || 0) - (a.made || 0))[0];
      return h('div', {class: 'side'}, h('span', {class: 'nm'}, t.name, t.winner ? h('span', {class: 'won caps'}, ' won') : null),
        h('span', {class: 'sc num'}, d ? M.inningsList(d.teams[i]) : t.score, last && !d?.multi ? h('span', {class: 'ov'}, ` (${M.oversText(last.overs)} ov)`) : null),
        last ? h('span', {class: 'more num'}, [last.rr != null ? `Run rate ${last.rr}` : '', last.target ? `target ${last.target}` : '', best?.name ? `${best.name} ${best.made} (${best.faced})` : ''].filter(Boolean).join(' · ')) : null);
    });
    const firsts = order.map(i => ({t: m.teams[i], inn: d?.teams[i]?.innings[0]})).filter(x => x.inn?.perOver.length);
    const max = Math.max(12, ...firsts.flatMap(x => x.inn.perOver.map(o => o.runs)));
    const bars = firsts.length && !d.multi ? h('div', {class: 'bars', 'aria-hidden': 'true'}, firsts.map(({t, inn}, k) => h('div', {class: 'one'},
      h('div', {class: 'lab caps'}, `${t.short || t.abbr} · runs per over`),
      h('div', {class: 'manhattan', style: `--bar:${k ? 'var(--pv-ink-2)' : 'var(--pv-ink)'}`},
        inn.perOver.map(o => h('div', {class: 'ov'}, Array.from({length: o.w}, () => h('span', {class: 'w'})), h('div', {class: 'bar', style: `height:${Math.max(2, o.runs / max * 100)}%`}))))))) : null;
    const closes = d?.multi ? h('div', {class: 'bars'}, h('div', {class: 'one'}, h('div', {class: 'lab caps'}, 'Close of play'),
      d.multi.closes.map(c => h('div', {class: 'note'}, `Day ${c.day}: ${c.text}`)))) : null;
    return h('button', {class: 'card', type: 'button', 'aria-label': `${m.title}: ${m.status}`, onclick: () => pin(m.id)},
      h('div', {class: 'kicker caps'}, [m.title, M.seriesText(m.series)].filter(Boolean).join(' · ')), h('h2', {}, m.status),
      h('div', {class: 'note'}, [d?.series, d?.potm ? `Player of the match ${d.potm}` : ''].filter(Boolean).join(' · ') || m.venue),
      h('div', {class: 'rule2'}), sides, bars || closes);
  }

  // ── The ledger ────────────────────────────────────────────────────────────────────
  function rowEl(m) {
    const st = m.state === 'pre' ? `${M.startText(m.start, state.now())} · ${m.venue || m.title}` : m.state === 'in' ? `● ${m.chase ? M.needText(m.chase, m.format.kind) : m.status}` : m.status;
    return h('button', {class: m.id === state.pinned ? 'row on' : 'row', type: 'button', 'data-id': m.id, onclick: () => pin(m.id)},
      h('div', {class: 'lg'}, h('span', {class: 'f'}, m.format.label), M.seriesText(m.series)),
      m.teams.map(t => [h('div', {class: t.batting && m.state === 'in' ? 't bat' : 't'}, t.name, t.fav ? h('span', {class: 'fav', 'aria-label': 'followed'}, '★') : null),
        h('div', {class: 's num'}, t.score.replace(/ \(.*/, ''))]),
      h('div', {class: m.state === 'in' ? 'st live' : 'st'}, st));
  }
  function ledgerEl(list, title) {
    return h('section', {class: 'ledger', 'aria-label': title}, h('div', {class: 'kicker caps'}, title), h('div', {class: 'rule2'}), list.slice(0, 12).map(rowEl));
  }
  // The Scoreboard look: every other match on a small board of its own.
  function miniEl(m) {
    const st = m.state === 'pre' ? `Starts ${M.startText(m.start, state.now())}` : m.state === 'in' && m.chase ? M.needText(m.chase, m.format.kind) : m.status;
    return h('button', {class: m.id === state.pinned ? 'mini on' : 'mini', type: 'button', 'data-id': m.id, onclick: () => pin(m.id)},
      h('div', {class: 'lab'}, `${M.seriesText(m.series)} · ${m.format.label}`),
      m.teams.map(t => h('div', {class: 'mt'}, h('span', {class: 'nm'}, t.batting && m.state === 'in' ? h('span', {class: 'live'}, '● ') : null, t.name,
        t.fav ? h('span', {class: 'fav', 'aria-label': 'followed'}, '★') : null), h('span', {class: 'ms num'}, t.score.replace(/ \(.*/, '') || '–'))),
      h('div', {class: 'sub'}, st));
  }
  const minisEl = (list, title) => h('section', {class: 'minis', 'aria-label': title}, list.slice(0, 12).map(miniEl));

  // Rows that don't fit leave whole, with a count of what's not shown.
  function trimLedger() {
    const box = app.querySelector('.ledger, .minis');
    if (!box) return;
    const bottom = box.getBoundingClientRect().bottom;
    const rows = [...box.querySelectorAll('.row, .mini')];
    const gone = rows.filter(r => r.getBoundingClientRect().bottom > bottom - 2);
    if (!gone.length) return;
    gone.forEach(r => r.remove());
    const left = [...box.querySelectorAll('.row, .mini')];
    const note = h('div', {class: 'more'}, `${gone.length} more`);
    box.append(note);
    if (note.getBoundingClientRect().bottom > bottom && left.length) { left.at(-1).remove(); note.textContent = `${gone.length + 1} more`; }
  }

  // ── States ────────────────────────────────────────────────────────────────────────
  function stateEl(kind) {
    const v = state.view;
    const cfg = {
      loading: ['Pavilion', 'Opening the pavilion…', null],
      unavailable: ['The scores service isn’t answering', 'No scores to show just now.', ['Retry', () => D.command('refresh').catch(() => {})]],
      'none-followed': ['No play for your teams today', 'Only teams you follow is on.', ['Settings', () => D.settings?.open().catch(() => {})]],
      empty: ['No cricket today', v?.ahead ? `Next: ${v.ahead.matches[0] ? v.ahead.matches[0].teams.map(t => t.name).join(' v ') + ', ' : ''}${M.startText(v.ahead.start, state.now())}` : 'Nothing you show is on today.', ['Choose cricket', () => D.settings?.open().catch(() => {})]],
    }[kind];
    return h('section', {class: 'state board'}, h('div', {class: 'kicker'}, cfg[0]), h('p', {}, cfg[1]),
      kind === 'unavailable' && state.raw?.error ? h('p', {class: 'small-note'}, state.raw.error) : null,
      cfg[2] ? h('button', {class: 'act', type: 'button', onclick: cfg[2][1]}, cfg[2][0]) : null);
  }

  // ── Render ────────────────────────────────────────────────────────────────────────
  const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1;
  const LOOKS = ['pavilion', 'scoreboard', 'scorecard'];
  const look = () => (LOOKS.includes(state.settings.look) ? state.settings.look : 'pavilion');
  function render() {
    const lay = M.layout(innerWidth / scale(), innerHeight / scale());
    app.className = `${lay.size} look-${look()}`;
    document.documentElement.className = `look-${look()}`;
    const v = state.view, kind = M.stateOf(v, state.now());
    if (kind !== 'ok' && kind !== 'stale') { app.replaceChildren(stateEl(kind)); return; }
    const featured = M.board(M.featured(v.matches, state.pinned), v.details);
    if (look() === 'scoreboard') {
      // One green wall: the board, then every other match on a small board.
      const rest = lay.ledger ? M.ledger(v.matches, [featured.id]) : [];
      const list = rest.length ? rest : lay.ledger ? v.ahead?.matches || [] : [];
      app.replaceChildren(boardEl(featured, lay), ...(list.length ? [minisEl(list, rest.length ? 'Elsewhere today' : 'Coming up')] : []));
      trimLedger();
      watchBoard(featured.id);
      return;
    }
    const card = lay.card ? M.resultCard(v.matches, featured.id) : null;
    const pieces = [boardEl(featured, lay)];
    if (card) pieces.push(cardEl(M.board(card, v.details)));
    if (lay.ledger) {
      const rest = M.ledger(v.matches, [featured.id, card?.id]);
      if (rest.length) pieces.push(ledgerEl(rest, 'Elsewhere today'));
      else if (v.ahead?.matches.length) pieces.push(ledgerEl(v.ahead.matches, 'Coming up'));
    }
    app.replaceChildren(...pieces);
    trimLedger();
    watchBoard(featured.id, card?.id);
  }

  // ── Talking to the connector ──────────────────────────────────────────────────────
  // A lease, renewed every two minutes while this view lives: the cricket it shows and the
  // matches on its board and scorecard. Nothing else is fetched for it.
  const viewId = Math.random().toString(36).slice(2, 12);
  let featuredIds = [];
  const watch = () => D.command('watch', {id: viewId, competitions: state.settings.competitions || [], featured: featuredIds}).catch(() => {});
  function watchBoard(...ids) {
    const next = ids.filter(Boolean);
    if (next.join() === featuredIds.join()) return;
    featuredIds = next;
    watch();
  }
  function pin(matchId) {
    state.pinned = matchId;
    if (matchId) D.command('detail', {id: matchId}).catch(() => {});
    render();
  }
  // Offer the teams the connector knows to Teams to follow.
  let offered = '';
  function offerTeams(raw) {
    if (!raw?.teams?.length || !D.settings?.offer) return;
    const options = raw.teams.map(t => ({value: t.id, label: t.name, detail: t.nation ? 'Test nation' : t.abbr || ''}));
    const sig = JSON.stringify(options);
    if (sig === offered) return;
    offered = sig;
    D.settings.offer('teams', options).catch(() => { offered = ''; });
  }

  let frame = 0;
  const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(render); };
  addEventListener('resize', schedule);
  const apply = () => {
    offerTeams(state.raw);
    state.view = M.shown(state.raw, state.settings);
    if (state.pinned && !state.view?.matches.some(m => m.id === state.pinned)) state.pinned = null;
    schedule();
  };
  D.onData(({data, error}) => { state.raw = data; state.error = error; apply(); });
  let settled = false;
  D.subscribe(next => {
    if (!next.settings) return;
    const before = settled ? JSON.stringify(state.settings.competitions) : null;
    state.settings = {...state.settings, ...next.settings};
    settled = true;
    if (JSON.stringify(state.settings.competitions) !== before) watch();
    apply();
  });
  setInterval(() => { if (settled) watch(); }, 2 * 60_000);
  setInterval(schedule, 30_000); // start times and "stale" move with the clock
  render();
})();
