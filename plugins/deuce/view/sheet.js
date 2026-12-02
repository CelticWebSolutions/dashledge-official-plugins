// Draw sheet: the printed results sheet. Paper, ink and the system serif; the surface's
// colour on the masthead. Light by design, like paper.
(function (root) {
  const {M, esc, when, dates, SURFACE, tourLabel} = root.DeuceKit;
  const short = r => String(r || '').replace(/^Round (\d+)$/, 'R$1').replace(/^Quarterfinal$/, 'QF').replace(/^Semifinal$/, 'SF');
  const ORD = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen'];
  const dayWords = n => (n ? `Day ${ORD[n] || n}` : '');

  function liveBlock(m) {
    const rows = M.rows(m);
    const hasPoint = rows.some(r => r.point != null);
    const n = Math.max(3, m.sets[0].length);
    const row = r => `<div class="ds-n">${r.serving ? '<i class="ds-sv" role="img" aria-label="Serving"></i>' : '<i class="ds-sv off"></i>'}<span>${esc(r.side.tbd ? 'TBD' : r.side.full)}</span><small>${r.side.seed ? r.side.seed + ' · ' : ''}${esc(r.side.country)}</small></div>
      ${Array.from({length: n}, (_, k) => { const x = r.sets[k]; return `<div class="ds-g${x?.current ? ' on' : ''}">${x ? x.g : ''}${x?.tb != null ? `<sup>${x.tb}</sup>` : ''}</div>`; }).join('')}
      ${hasPoint ? `<div class="ds-p">${esc(r.point ?? '')}</div>` : ''}`;
    return `<div class="ds-live${hasPoint ? ' pts' : ''}${m.followed ? ' followed' : ''}" style="--n:${n}" data-match="${esc(m.id)}" tabindex="0"><div class="ds-k">${esc(m.court)} · ${esc(tourLabel(m))} ${esc(m.round)}${m.phase === 'paused' ? ' · ' + esc(M.statusOf(m)) : ''}</div>${rows.map(row).join('')}</div>`;
  }
  const result = m => {
    const w = m.sides[m.winner] || m.sides[0], l = m.sides[1 - m.winner] || m.sides[1];
    return `<div class="ds-r" data-match="${esc(m.id)}" tabindex="0"><span class="t">${esc(m.kind === 'doubles' ? 'Dbl' : m.tour)} ${esc(short(m.round))}</span><span class="w${m.followed ? ' fav' : ''}">${esc(w.name)} <em>d.</em> ${esc(l.name)}</span><span class="s">${esc(M.scoreLine(m))}${m.phase === 'ret' ? ' ret.' : m.phase === 'wo' ? ' w/o' : ''}</span></div>`;
  };
  const upcoming = (m, now) => `<div class="ds-r" data-match="${esc(m.id)}" tabindex="0"><span class="t">${esc(when(m, now))}</span><span class="w${m.followed ? ' fav' : ''}">${esc(m.sides[0].tbd ? 'TBD' : m.sides[0].name)} <em>v</em> ${esc(m.sides[1].tbd ? 'TBD' : m.sides[1].name)}</span><span class="s">${esc((m.court || '').replace(/ Stadium$/, ''))}</span></div>`;

  function look(v, {band, now}) {
    if (v.state === 'between') {
      const n = v.next;
      return `<div class="ds between"><div class="ds-mast"><span class="ds-mk">Next tournament · ${esc(SURFACE[n.surface])}${n.place ? ' · ' + esc(n.place) : ''}</span><h1>${esc(n.name)}</h1><span class="ds-day">${esc(dates(n.start, n.end))}</span></div>
        <div class="ds-sec"><h2><span>In</span></h2><div class="ds-big">${n.days}<small>${n.days === 1 ? 'day' : 'days'}</small></div>${n.champions.length ? `<h2><span>Defending champion</span></h2>${n.champions.map(c => `<div class="ds-champ">${esc(c.name)}${n.champions.length > 1 ? ` <small>${esc(c.tour)}</small>` : ''}</div>`).join('')}` : ''}</div></div>`;
    }
    const compact = band === 'col' || band === 'strip' || band === 'tiny';
    // The lead tournament's matches; another tournament this week is named, not mixed in.
    const mine = list => list.filter(m => !v.event || m.event === v.event.id);
    const ups = mine(v.upcoming), done = mine(v.results);
    const also = v.others.length ? `<p class="ds-also">Also this week: ${v.others.map(o => esc(o.name)).join(' · ')}</p>` : '';
    const lives = v.live.slice(0, band === 'wide' ? 3 : band === 'mid' ? 2 : 1);
    const following = v.following.slice(0, 4).map(f => `<span>${esc(f.name)} — ${f.state === 'live' ? 'on court now' : f.state === 'next' ? esc(when({start: f.start}, now)) : f.state === 'won' ? 'won' : f.state === 'lost' ? 'lost' : ''}</span>`).join('');
    const mast = `<div class="ds-mast"><span class="ds-mk">${esc(SURFACE[v.surface])} court${v.event?.place ? ' · ' + esc(v.event.place) : ''}${v.event?.start ? ' · ' + esc(dates(v.event.start, v.event.end)) : ''}</span><h1>${esc(v.event?.name || '')}</h1><span class="ds-day">${esc(dayWords(v.event?.day))}</span>${following ? `<div class="ds-fol"><b>Following</b>${following}</div>` : ''}</div>`;
    const onCourt = lives.length
      ? `<div class="ds-sec"><h2><span>On court</span><span>${v.live.length} live</span></h2>${lives.map(liveBlock).join('')}</div>`
      : `<div class="ds-sec"><h2><span>Order of play</span></h2>${ups.slice(0, {col: 8, strip: 4, tiny: 6}[band] || 9).map(m => upcoming(m, now)).join('') || '<p class="ds-none">Play is over for today.</p>'}${compact ? '' : also}</div>`;
    const extra = band === 'col' && lives.length && done.length ? `<div class="ds-sec"><h2><span>Results</span></h2>${done.slice(0, 4).map(result).join('')}</div>` : '';
    if (compact) return `<div class="ds compact">${band === 'tiny' ? '' : mast}${onCourt}${extra}</div>`;
    const res = done.slice(0, lives.length ? 8 : 9).map(result).join('');
    const right = `<div class="ds-sec">${res ? `<h2><span>Results</span></h2>${res}` : ''}${lives.length && ups.length ? `<h2><span>Still to come</span></h2>${ups.slice(0, 4).map(m => upcoming(m, now)).join('')}` : ''}</div>`;
    return `<div class="ds">${mast}${onCourt}${band === 'wide' ? right : ''}</div>`;
  }

  root.DeuceLooks = Object.assign(root.DeuceLooks || {}, {sheet: look});
})(window);
