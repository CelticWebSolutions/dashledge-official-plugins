// Scoreboard: the hand-operated boards beside a court. One board per live court, cream name
// plates and number tiles, the court's colour as a strip along the top.
(function (root) {
  const {M, esc, when, dates, surname, SURFACE, tourLabel} = root.DeuceKit;
  const short = r => String(r || '').replace(/^Round (\d+)$/, 'R$1').replace(/^Quarterfinal$/, 'QF').replace(/^Semifinal$/, 'SF');

  // A side's plate and tiles: the last three sets, the current one bright, the points tile
  // only when ESPN sends the point.
  function plate(m, r, hasPoint, tiles) {
    const sets = r.sets.slice(-tiles);
    const cells = Array.from({length: tiles}, (_, k) => sets[k - (tiles - sets.length)] || null);
    return `<div class="sb-plate${r.winner ? ' won' : ''}"><div class="sb-name">${r.serving ? '<i class="sb-sv" role="img" aria-label="Serving"></i>' : ''}<span>${esc(surname(r.side))}</span>${r.side.seed ? `<small>${r.side.seed}</small>` : ''}</div>
      ${cells.map(x => `<div class="sb-tile${x && !x.current && M.live(m) ? ' dim' : ''}${x?.current ? ' cur' : ''}">${x ? x.g : ''}${x?.tb != null ? `<sup>${x.tb}</sup>` : ''}</div>`).join('')}
      ${hasPoint ? `<div class="sb-tile pt">${esc(r.point ?? '')}</div>` : ''}</div>`;
  }

  function board(m, v, now, {follow = true, tiles = 3} = {}) {
    const rows = M.rows(m);
    const hasPoint = rows.some(r => r.point != null);
    const court = v.courts.find(c => c.name === m.court);
    const next = follow && court ? court.next.filter(x => x !== m).slice(0, 2) : [];
    const head = M.live(m) ? `${esc(tourLabel(m))} ${esc(short(m.round))}` : `${esc(M.statusOf(m) || when(m, now))} · ${esc(tourLabel(m))} ${esc(short(m.round))}`;
    return `<article class="sb-board${hasPoint ? ' pts' : ''}${m.followed ? ' followed' : ''}" style="--tiles:${tiles}" data-match="${esc(m.id)}" tabindex="0">
      <div class="sb-court">${esc(m.court || 'Court to be announced')}</div>
      <div class="sb-hdr"><span>${head}</span>${tiles > 1 ? '<span>Sets</span>' : ''}${'<span></span>'.repeat(Math.max(0, tiles - 2))}<span>Games</span>${hasPoint ? '<span>Pts</span>' : ''}</div>
      ${rows.map(r => plate(m, r, hasPoint, tiles)).join('')}
      ${follow ? `<div class="sb-nx"><b>${next.length ? 'Followed by' : '&nbsp;'}</b>${next.map(x => `<div>${esc(when(x, now))} · ${esc(x.sides.map(s => s.tbd ? 'TBD' : s.name).join(' v '))}</div>`).join('') || '<div>Last match on court</div>'}</div>` : ''}
    </article>`;
  }

  // Before play: a board per court with its first match and start time on the tiles.
  function upcomingBoard(m, now) {
    return `<article class="sb-board pre" data-match="${esc(m.id)}" tabindex="0"><div class="sb-court">${esc(m.court || 'Court to be announced')}</div>
      <div class="sb-hdr"><span>${esc(tourLabel(m))} ${esc(short(m.round))}</span></div>
      ${m.sides.map(s => `<div class="sb-plate solo"><div class="sb-name"><span>${esc(surname(s))}</span>${s.seed ? `<small>${s.seed}</small>` : ''}</div></div>`).join('')}
      <div class="sb-time">${esc(when(m, now))}</div></article>`;
  }

  function side(v, now, n) {
    const own = list => list.filter(m => !v.event || m.event === v.event.id);
    v = {...v, upcoming: own(v.upcoming), results: own(v.results)};
    const res = v.results.slice(0, Math.max(2, n - Math.min(v.upcoming.length, n - 2))).map(m => `<div class="sb-line"><span class="t">${esc(short(m.round))}</span><span class="w">${esc(m.sides[m.winner]?.name || '')} <em>d.</em> ${esc(m.sides[1 - m.winner]?.name || '')}</span><span class="s">${esc(M.scoreLine(m))}${m.phase === 'ret' ? ' ret.' : m.phase === 'wo' ? ' w/o' : ''}</span></div>`).join('');
    const up = v.upcoming.slice(0, n - 3).map(m => `<div class="sb-line"><span class="t">${esc(when(m, now))}</span><span class="w">${esc(m.sides.map(s => s.tbd ? 'TBD' : s.name).join(' v '))}</span><span class="s">${esc(m.court)}</span></div>`).join('');
    return `<aside class="sb-side">${up ? `<h3>Still to come</h3>${up}` : ''}${res ? `<h3>Results</h3>${res}` : ''}</aside>`;
  }

  function look(v, {band, now}) {
    const top = `<header class="sb-top"><span class="sb-swatch" aria-hidden="true"></span><span class="sb-ev">${esc(v.state === 'between' ? v.next.name : v.event?.name || '')}</span><span class="sb-tag">${esc(SURFACE[v.surface])}${v.event?.place ? ' · ' + esc(v.event.place) : ''}${v.state === 'live' ? ` · ${v.live.length} live` : ''}${v.event?.stage ? ` · ${esc(v.event.stage)}` : ''}</span></header>`;
    if (v.state === 'between') {
      const n = v.next;
      return `<div class="sb">${band === 'tiny' ? '' : top}<div class="sb-boards"><article class="sb-board pre wide"><div class="sb-court">Next tournament</div>
        <div class="sb-plate solo"><div class="sb-name"><span>${esc(n.name)}</span></div></div>
        <div class="sb-time">${esc(dates(n.start, n.end))} · in ${n.days} ${n.days === 1 ? 'day' : 'days'}</div>
        ${n.champions.length && band !== 'tiny' ? `<div class="sb-nx"><b>Defending champion</b><div>${n.champions.map(c => esc(c.name)).join(' · ')}</div></div>` : ''}</article></div><div class="sb-base"></div></div>`;
    }
    const fit = {wide: 4, mid: 2, col: 1, strip: 1, tiny: 1}[band];
    const compact = band === 'strip' || band === 'tiny';
    let boards;
    if (v.live.length) {
      const list = v.hero && !v.live.includes(v.hero) ? [v.hero, ...v.live] : [v.hero, ...v.live.filter(m => m !== v.hero)];
      boards = list.slice(0, fit).map(m => board(m, v, now, {follow: !compact, tiles: band === 'tiny' ? 1 : 3}));
    } else {
      const firsts = v.courts.map(c => c.next[0]).filter(Boolean);
      if (v.hero) { const i = firsts.indexOf(v.hero); if (i >= 0) firsts.splice(i, 1); firsts.unshift(v.hero); }
      boards = (firsts.length ? firsts : v.hero ? [v.hero, ...v.results.filter(m => m !== v.hero)] : v.results).slice(0, fit).map(m => (m.phase === 'pre' ? upcomingBoard(m, now) : board(m, v, now, {follow: false, tiles: band === 'tiny' ? 1 : 3})));
    }
    const spare = band === 'wide' && boards.length < 4 ? side(v, now, 10) : band === 'mid' && boards.length < 2 ? side(v, now, 7) : '';
    return `<div class="sb">${compact ? '' : top}<div class="sb-boards">${boards.join('')}${spare}</div>${compact ? '' : '<div class="sb-base"></div>'}</div>`;
  }

  root.DeuceLooks = Object.assign(root.DeuceLooks || {}, {board: look});
})(window);
