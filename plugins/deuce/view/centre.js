// Centre Court: the court itself, coloured for the tournament's surface, with a big umpire's
// scoreboard for one match and, on a wide frame, the order of play court by court.
(function (root) {
  const {M, esc, when, dates, surname, SURFACE, tourLabel, ball, seed} = root.DeuceKit;

  const COURT = '<svg class="cc-lines" viewBox="0 0 1000 560" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="5"><rect x="60" y="40" width="880" height="480"/><path d="M60 100H940M60 460H940M280 100V460M720 100V460M280 280H720"/><path d="M500 20V540" stroke-dasharray="3 9"/></g></svg>';

  // The umpire's board: a row per side, a column per set, the game score when ESPN has it.
  function board(m, {head = true} = {}) {
    const rows = M.rows(m);
    const n = Math.max(M.live(m) ? 3 : 1, m.sets[0].length, m.sets[1].length);
    const hasPoint = rows.some(r => r.point != null);
    const cols = `--n:${n}`;
    const row = r => `<div class="cc-row${r.winner ? ' won' : ''}${m.winner >= 0 && !r.winner ? ' lost' : ''}">
      <span class="cc-sv">${ball(r.serving)}</span>
      <span class="cc-name"><b class="${surname(r.side).length > 12 ? 'long' : ''}">${esc(surname(r.side))}</b><i>${r.side.seed ? seed(r.side) + ' · ' : ''}${esc(r.side.country)}</i></span>
      ${r.sets.map(x => `<span class="cc-set${x.current ? ' cur' : x.won ? ' w' : ''}">${x.g}${x.tb != null ? `<sup>${x.tb}</sup>` : ''}</span>`).join('')}${'<span class="cc-set"></span>'.repeat(Math.max(0, n - r.sets.length))}
      ${hasPoint ? `<span class="cc-pt">${esc(r.point ?? '')}</span>` : ''}
    </div>`;
    const status = M.live(m) ? '' : `<span class="cc-st">${esc(M.statusOf(m) || when(m, Date.now()))}</span>`;
    return `<div class="cc-board${hasPoint ? ' pts' : ''}" style="${cols}" data-match="${esc(m.id)}" tabindex="0" aria-label="${esc(m.sides.map(s => s.full || 'TBD').join(' against '))}">
      ${head ? `<div class="cc-bhead"><span></span><span>${esc(tourLabel(m))} · ${esc(m.round)}</span>${Array.from({length: n}, (_, k) => `<span>S${k + 1}</span>`).join('')}${hasPoint ? '<span>Game</span>' : ''}</div>` : ''}
      ${rows.map(row).join('')}${status}
    </div>`;
  }

  // Round names for the small cards: R1, QF, SF.
  const short = r => String(r || '').replace(/^Round (\d+)$/, 'R$1').replace(/^Quarterfinal$/, 'QF').replace(/^Semifinal$/, 'SF').replace(/^Qualifying\s*/, 'Q ').replace(/^Round Robin$/, 'RR');
  function card(m, now) {
    const st = M.live(m) ? 'on' : m.phase === 'pre' ? 'up' : 'done';
    const label = st === 'on' ? '<span class="cc-on">● Live</span>' : st === 'up' ? `<span>${esc(when(m, now))}</span>` : `<span>${esc(M.statusOf(m))}</span>`;
    const rows = M.rows(m);
    const r = (x) => `<div class="cc-mrow${m.winner >= 0 ? (x.winner ? ' w' : ' l') : ''}"><span class="cc-msv">${ball(x.serving, 'dc-ball sm')}</span><span class="cc-mn${m.sides.indexOf(x.side) >= 0 && m.followedIds?.has?.(x.side.id) ? ' fav' : ''}">${x.side.seed ? `<small>(${x.side.seed})</small> ` : ''}${esc(x.side.tbd ? 'TBD' : x.side.name)}</span><span class="cc-ms">${x.sets.map(s => s.g).join(' ')}${x.point != null ? ` <b>${esc(x.point)}</b>` : ''}</span></div>`;
    return `<div class="cc-card ${st}${m.followed ? ' followed' : ''}" data-match="${esc(m.id)}" tabindex="0"><div class="cc-k">${label}<span>${esc(m.kind === 'doubles' ? 'Doubles · ' : '')}${esc(short(m.round))}</span></div>${rows.map(r).join('')}</div>`;
  }

  function nextUp(v, now, pinned) {
    const own = v.upcoming.filter(x => !v.event || x.event === v.event.id);
    const m = pinned || own.find(x => x.followed) || own[0] || v.upcoming[0];
    if (!m) return '';
    return `<div class="cc-next" data-match="${esc(m.id)}" tabindex="0"><span class="cc-k2">${pinned ? '' : 'Next up · '}${esc(m.court || 'Court TBA')} · ${esc(when(m, now))}</span>
      <div class="cc-vs"><b>${esc(surname(m.sides[0]))}</b><i>v</i><b>${esc(surname(m.sides[1]))}</b></div><span class="cc-k2">${esc(tourLabel(m))} · ${esc(m.round)}</span></div>`;
  }

  function between(v, band) {
    const n = v.next;
    const champs = n.champions.map(c => `${esc(c.name)}${n.champions.length > 1 ? ` (${esc(c.tour)})` : ''}`).join(' · ');
    return `<section class="cc-between">${band === 'tiny' ? '' : COURT}
      <div class="cc-count"><b>${n.days}</b><span>${n.days === 1 ? 'day' : 'days'}</span></div>
      <span class="cc-k2">Next tournament · ${esc(SURFACE[n.surface] || 'Hard')}${n.place ? ' · ' + esc(n.place) : ''}</span>
      <h1>${esc(n.name)}</h1><span class="cc-dates">${esc(dates(n.start, n.end))}</span>
      ${champs && band !== 'tiny' ? `<span class="cc-champ">Defending champion · ${champs}</span>` : ''}</section>`;
  }

  function look(v, {band, now}) {
    if (v.state === 'between') return `<div class="cc">${between(v, band)}</div>`;
    const m = v.hero;
    const head = `<div class="cc-meta">${v.state === 'live' ? '<span class="dc-live">LIVE</span>' : ''}<span class="cc-ev">${esc(v.event?.name || '')}</span>${band === 'wide' || band === 'mid' ? `<span class="cc-sub">${esc(SURFACE[v.surface])}${v.event?.stage ? ' · ' + esc(v.event.stage) : ''}</span>` : ''}</div>`;
    const sub = m ? `<div class="cc-subline"><span>${esc(m.court || '')}</span><span>${esc(tourLabel(m))} · ${esc(m.round)}</span></div>` : '';
    // A pinned match that hasn't started shows as its start, not an empty board.
    const main = m && m.phase === 'pre' ? nextUp(v, now, m) : m ? board(m, {head: band !== 'tiny'}) : nextUp(v, now);
    const nextOnCourt = m && v.courts.find(c => c.name === m.court)?.next[0];
    const foot = (band === 'col' && nextOnCourt) ? `<div class="cc-foot"><b>Next on court</b><span>${esc(when(nextOnCourt, now))} · ${esc(nextOnCourt.sides.map(s => s.tbd ? 'TBD' : s.name).join(' v '))}</span></div>`
      : (band === 'col' && v.following.length) ? `<div class="cc-foot"><b>Following</b><span>${esc(v.following[0].short)} · ${esc(v.following[0].state === 'live' ? 'on court' : v.following[0].state === 'next' ? when({start: v.following[0].start}, now) : v.following[0].state)}</span></div>` : '';
    const hero = `<section class="cc-hero">${band === 'tiny' ? '' : COURT}${band === 'strip' || band === 'tiny' ? '' : head + sub}${main}${foot}</section>`;
    if (band !== 'wide' && band !== 'mid') return `<div class="cc">${hero}</div>`;
    // The order of play: as many courts as fit, followed players' courts first.
    const fit = band === 'wide' ? 4 : 2;
    const courts = v.courts.slice(0, fit).map(c => {
      const list = [...c.live.filter(x => x !== m), ...c.next, ...c.done].slice(0, band === 'wide' ? 4 : 3);
      return `<div class="cc-col"><h3>${esc(c.name)}</h3>${list.map(x => card(x, now)).join('')}</div>`;
    }).join('');
    const follow = v.following.slice(0, 3).map(f => `<span>${esc(f.short)} · ${f.state === 'live' ? `on ${esc(f.court)}` : f.state === 'next' ? `${esc(when({start: f.start}, now))} on ${esc(f.court)}` : f.state === 'won' ? `through, ${esc(f.round)}` : f.state === 'lost' ? `out, ${esc(f.round)}` : ''}</span>`).join('');
    const others = v.others.length ? `<span class="cc-others">Also: ${v.others.map(o => esc(o.name) + (o.live ? ` (${o.live} live)` : '')).join(' · ')}</span>` : '';
    const liveCount = v.live.length;
    return `<div class="cc">${hero}<section class="cc-oop"><h2><span>Order of play${liveCount ? ` · ${liveCount} live` : ''}</span><span>${esc(v.event?.place || '')}</span></h2>
      <div class="cc-cols" style="--fit:${fit}">${courts}</div>
      ${follow || others ? `<div class="cc-foot">${follow ? `<b>Following</b>${follow}` : ''}${others}</div>` : ''}</section></div>`;
  }

  root.DeuceLooks = Object.assign(root.DeuceLooks || {}, {centre: look});
  root.DeuceCentre = {board, card};
})(window);
