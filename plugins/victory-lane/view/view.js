// Victory Lane's view: three speedway boards — the pit board, the scoring pylon and the
// Victory Lane poster — each able to show every phase of a race weekend. The Look setting
// pins one; Automatic follows the race. Lays out by the frame's real size.
(() => {
  const D = window.Dashledge;
  const M = window.VictoryLane;
  const app = document.getElementById('app');
  const state = {raw: null, error: null, chosen: null, settings: {series: ['irl', 'nascar-premier'], look: 'auto'}, now: () => Date.now(), sig: ''};

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dl-scale')) || 1;
  const fmt = n => (n == null ? '' : Number(n).toLocaleString('en-US'));

  // ── This placement's choices ──────────────────────────────────────────────────────
  const viewId = Math.random().toString(36).slice(2, 12);
  const watch = () => D.command('watch', {id: viewId, series: M.seriesOf(state.settings)}).catch(() => {});
  // Offer each series' drivers (from its points) to its Drivers to follow setting.
  const offered = {};
  function offerDrivers(raw) {
    if (!raw?.series || !D.settings?.offer) return;
    for (const [key, s] of Object.entries(raw.series)) {
      const rows = s.standings?.rows || [];
      if (!rows.length || !M.SERIES[key]) continue;
      const options = rows.slice(0, 64).map(r => ({value: r.id, label: r.name, detail: r.number ? '#' + r.number : ''}));
      const sig = JSON.stringify(options);
      if (offered[key] === sig) continue;
      offered[key] = sig;
      D.settings.offer(M.SERIES[key].fav, options).catch(() => { offered[key] = ''; });
    }
  }

  // ── Text ──────────────────────────────────────────────────────────────────────────
  function when(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    return d.toLocaleDateString([], {weekday: 'short', month: 'short', day: 'numeric'}) + ' · ' + d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
  }
  function trackLine(race) {
    const v = race?.venue;
    if (!v) return '';
    const len = v.length ? `${v.length}-mile ${(v.shape || 'track').toLowerCase().replace(/^super speedway /, '')}` : '';
    return [v.name, len].filter(Boolean).join(' · ');
  }
  const short = c => M.surname(c?.name || '');

  // ── What each phase says ──────────────────────────────────────────────────────────
  // Every board draws the same pieces: a kicker, a hero (clock, laps or a car), the race's
  // name and facts, a list of cars (grid, running order, finish or points) and its podium.
  function compose(s, ph, now, follow) {
    const race = s.race;
    const pts = (s.standings?.rows || []).map(r => ({...r, pos: r.rank}));
    const out = {series: s.short, label: s.label, eyebrow: s.label.toUpperCase(), facts: [], note: '', follow};
    const mark = list => list.map(c => ({...c, fav: follow.has(c.id)}));
    if (ph === 'countdown') {
      const t = M.target(s);
      const g = M.grid(t.race);
      // Past the listed start, ESPN still says "scheduled" until the green: no clock at zero.
      out.hero = M.clockOrSoon(t, now);
      out.kicker = out.hero.kind === 'soon' ? 'Green flag' : 'Green flag in';
      out.title = t.track;
      out.facts = [trackLine(t.race), t.race?.stats?.laps ? `${t.race.stats.laps} laps` : '', t.broadcast].filter(Boolean);
      out.when = when(t.start);
      out.cars = mark(g.length ? g.map(c => ({...c, pos: c.start})) : pts);
      out.carsLabel = g.length ? 'Starting grid' : 'Points';
      if (g.length && t.race?.stats?.poleSpeed) out.note = `Pole ${short(g[0])} · ${t.race.stats.poleSpeed} mph`;
    } else if (ph === 'live') {
      const order = M.running(race);
      out.kicker = 'Live';
      out.hero = {kind: 'laps', lap: race.lap, toGo: M.toGo(race), laps: race.stats?.laps || null};
      out.title = race.track;
      out.facts = [trackLine(race), race.broadcast].filter(Boolean);
      out.cars = mark(order);
      out.carsLabel = 'Running order';
    } else if (ph === 'result') {
      const order = M.running(race);
      const st = race.stats || {};
      out.kicker = 'Winner';
      out.hero = {kind: 'car', car: mark(order.slice(0, 1))[0], label: 'Winner'};
      out.title = race.track;
      out.headline = order[0] ? `${order[0].name} wins ${race.track.startsWith('Grand Prix') || race.track.includes(' 500') ? 'the ' + race.track : 'at ' + race.track}` : race.name;
      out.facts = [st.laps ? `${st.laps} laps` : '', st.cautions ? `${st.cautions} caution${st.cautions === 1 ? '' : 's'}` : '',
        st.margin ? `won by ${st.margin.toFixed(3).replace(/^0/, '')} s` : '', st.avgSpeed ? `avg ${st.avgSpeed} mph` : ''].filter(Boolean);
      out.when = when(race.start);
      out.cars = mark(order);
      out.carsLabel = 'Finish';
    } else if (ph === 'offseason') {
      const champ = M.champion(s);
      out.kicker = `${s.season || ''} Champion`.trim();
      out.hero = {kind: 'car', car: champ && mark([{...champ, pos: 1}])[0], label: 'Champion', sub: champ ? `${fmt(champ.points)} points` : ''};
      out.title = race?.state === 'final' ? race.track : s.short;
      out.headline = champ ? `${champ.name} is the ${s.season || ''} champion`.replace('  ', ' ') : `${s.short} season complete`;
      const order = race?.state === 'final' ? M.running(race) : [];
      out.facts = order[0] ? [`Finale: ${short(order[0])} won ${race.track.startsWith('Grand Prix') ? 'the ' + race.track : 'at ' + race.track}`] : [];
      out.note = `${(s.season || new Date(now).getFullYear()) + 1} schedule not out yet`;
      out.cars = mark(pts);
      out.carsLabel = 'Final points';
      out.podium = mark(order.slice(0, 3));
    } else {
      out.kicker = 'No race scheduled';
      out.hero = {kind: 'none'};
      out.title = s.short;
      out.cars = mark(pts);
      out.carsLabel = 'Points';
    }
    if (!out.podium) out.podium = out.cars.slice(0, 3);
    out.points = mark(pts);
    out.mine = M.followedCar(race, follow) || (out.cars.find(c => c.fav) || null);
    return out;
  }

  // ── Pieces every board shares ─────────────────────────────────────────────────────
  function chip(c, cls = 'chip') {
    const p = M.paint(c);
    return `<span class="${cls}${c.number ? '' : ' none'}" style="--bg:${p.bg};--ink:${p.ink}">${esc(c.number || '–')}</span>`;
  }
  function switcher(keys, current) {
    if (keys.length < 2) return '';
    // A thin placement has room for one button: it steps to the next series.
    if (/t-(strip|tiny)/.test(app.className)) {
      const next = keys[(keys.indexOf(current) + 1) % keys.length];
      return `<nav class="switch" aria-label="Series"><button type="button" class="next" data-act="series" data-key="${next}" aria-label="Show ${esc(M.SERIES[next].label)}">${esc(M.SERIES[current].short)} <i>▸</i></button></nav>`;
    }
    return `<nav class="switch" aria-label="Series">${keys.map(k => `<button type="button" data-act="series" data-key="${k}" aria-pressed="${k === current}">${esc(M.SERIES[k].short)}</button>`).join('')}</nav>`;
  }
  const checker = (cols, rows, cls = 'checker') => {
    let r = '';
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) if ((x + y) % 2 === 0) r += `<rect x="${x}" y="${y}" width="1" height="1"/>`;
    return `<svg class="${cls}" viewBox="0 0 ${cols} ${rows}" aria-hidden="true" preserveAspectRatio="none"><rect width="${cols}" height="${rows}" class="w"/><g class="b">${r}</g></svg>`;
  };
  const oval = `<svg class="oval" viewBox="0 0 120 70" aria-hidden="true"><path class="track" d="M30 8h60a27 27 0 0 1 0 54H30a27 27 0 0 1 0-54z"/><path class="stretch" d="M30 8h60"/><circle class="car" cx="74" cy="62" r="6"/></svg>`;
  // The countdown's digits; ticked in place every second without redrawing the board.
  function clock(start, cls) {
    const c = M.countdown(start, state.now());
    const cell = (v, u, part) => `<div class="cd-cell"><b data-part="${part}">${v}</b><span>${u}</span></div>`;
    const sep = '<i class="cd-sep">:</i>';
    const body = c.days > 0
      ? cell(c.days, c.days === 1 ? 'Day' : 'Days', 'days') + sep + cell(M.two(c.hours), 'Hrs', 'hours') + sep + cell(M.two(c.minutes), 'Min', 'minutes')
      : cell(M.two(c.hours), 'Hrs', 'hours') + sep + cell(M.two(c.minutes), 'Min', 'minutes') + sep + cell(M.two(c.seconds), 'Sec', 'seconds');
    return `<div class="cd ${cls || ''}" data-start="${start}" role="timer">${body}</div>`;
  }
  function tick() {
    const el = app.querySelector('.cd[data-start]');
    if (!el) return;
    const c = M.countdown(Number(el.dataset.start), state.now());
    const days = el.querySelector('[data-part="days"]');
    if (days ? c.days === 0 : c.days > 0) { render(); return; } // the layout changes at a day out
    if (c.done) { render(); return; }
    const set = (part, v) => { const b = el.querySelector(`[data-part="${part}"]`); if (b && b.textContent !== v) b.textContent = v; };
    if (days) set('days', String(c.days));
    set('hours', M.two(c.hours)); set('minutes', M.two(c.minutes)); set('seconds', M.two(c.seconds));
    const slat = app.querySelector('[data-slat-clock]');
    if (slat) { const v = slatClock(Number(slat.dataset.slatClock)); if (slat.textContent !== v) slat.textContent = v; }
  }
  function slatClock(start) {
    const c = M.countdown(start, state.now());
    return c.days > 0 ? `${c.days}D ${M.two(c.hours)}H` : `${M.two(c.hours)}:${M.two(c.minutes)}`;
  }

  // ── The pit board ─────────────────────────────────────────────────────────────────
  // Black slats on a board held over the wall, big door numbers in team paint.
  function slats(x, s) {
    const h = x.hero, mine = x.mine;
    const out = [];
    if (h.kind === 'clock') {
      out.push({k: 'Green', v: slatClock(h.start), clock: h.start});
      const pole = x.carsLabel === 'Starting grid' ? x.cars[0] : null;
      out.push(pole ? {k: 'Pole', v: '#' + (pole.number || '–')} : {k: 'Season', v: String(s.season || '')});
    } else if (h.kind === 'soon') {
      out.push({k: 'Green', v: h.text === 'Delayed' ? 'DELAY' : 'SOON'});
      const pole = x.carsLabel === 'Starting grid' ? x.cars[0] : null;
      if (pole) out.push({k: 'Pole', v: '#' + (pole.number || '–')});
    } else if (h.kind === 'laps') {
      out.push({k: 'Lap', v: h.lap != null ? String(h.lap) : '–'});
      out.push({k: 'To go', v: h.toGo != null ? String(h.toGo) : '–'});
    } else if (h.kind === 'car' && h.label === 'Winner') {
      out.push({k: 'Win', v: '#' + (h.car?.number || '–')});
      out.push({k: 'Laps', v: String(s.race?.stats?.laps || s.race?.lap || '–')});
    } else if (h.kind === 'car') {
      out.push({k: 'Champ', v: '#' + (h.car?.number || '–')});
      out.push({k: 'Pts', v: h.car ? fmt(h.car.points) : '–'});
    } else {
      out.push({k: 'Next', v: 'TBA'});
    }
    if (mine) {
      const where = x.carsLabel === 'Starting grid' ? mine.start : mine.pos;
      out.push({k: `#${mine.number || ''} ${short(mine)}`.trim(), v: where ? 'P' + where : '–', mine: true});
    } else if (h.kind === 'laps' && x.cars[0]) {
      out.push({k: 'Leader', v: '#' + (x.cars[0].number || '–')});
    } else if (h.kind === 'car' && h.label === 'Winner' && s.race?.stats?.cautions != null) {
      out.push({k: 'Cautions', v: String(s.race.stats.cautions)});
    }
    return out;
  }
  function door(c, label) {
    const p = M.paint(c);
    const meta = [c.team, c.make].filter(Boolean).join(' · ') || (c.points != null ? `${fmt(c.points)} pts` : '');
    return `<div class="door${c.fav ? ' fav' : ''}"><span class="door-p">${esc(label)}</span>
      <div class="door-num" style="--bg:${p.bg};--ink:${p.ink}"><span>${esc(c.number || '–')}</span></div>
      <div class="door-name"><b>${esc(short(c).toUpperCase())}</b><span>${esc(meta)}</span></div></div>`;
  }
  function pitboard(x, s, f, keys, key) {
    const sl = slats(x, s).slice(0, f.slats);
    const board = `<section class="pb-board">
      <header class="pb-hdr">${x.hero.kind === 'laps' ? '<i class="dot live"></i>' : '<i class="dot"></i>'}<span>${esc(x.kicker)} · ${esc(x.series)}</span></header>
      ${sl.map(z => `<div class="slat${z.mine ? ' mine' : ''}"><span class="slat-k">${esc(z.k)}</span><span class="slat-v"${z.clock ? ` data-slat-clock="${z.clock}"` : ''}>${esc(z.v)}</span></div>`).join('')}
      <footer class="pb-race"><b>${esc(x.title)}</b><span>${esc(x.facts[0] || x.when || '')}</span></footer></section>`;
    const lbl = c => (x.carsLabel === 'Points' || x.carsLabel === 'Final points' ? 'P' + c.pos : x.carsLabel === 'Starting grid' ? 'P' + c.pos : 'P' + c.pos);
    const doors = x.cars.slice(0, f.doors);
    const rest = x.cars.slice(f.doors, f.doors + f.rest);
    const field = `<section class="pb-field">
      <h2 class="pb-h"><span>${esc(x.carsLabel)}</span>${switcher(keys, key)}</h2>
      ${doors.length ? `<div class="doors" style="--n:${f.doors}">${doors.map(c => door(c, lbl(c))).join('')}</div>` : '<p class="quiet">No cars listed yet.</p>'}
      ${rest.length ? `<div class="rest">${rest.map(c => `<div class="${c.fav ? 'fav' : ''}"><i>${c.pos}</i>${chip(c)}<span>${esc(short(c))}</span></div>`).join('')}</div>` : ''}</section>`;
    const st = s.race?.stats || {};
    const facts = [[st.laps, 'Laps'], [st.miles, 'Miles'], [st.cautions, 'Cautions']].filter(([v]) => v != null);
    const side = f.side ? `<section class="pb-side">
      ${s.race?.venue ? `<h2 class="pb-h">The track</h2><div class="trk">${oval}<div><b>${esc(s.race.venue.name.toUpperCase())}</b><span>${esc([s.race.venue.city, s.race.venue.state].filter(Boolean).join(', '))}${s.race.venue.length ? ` · ${s.race.venue.length} mi` : ''}</span></div></div>` : ''}
      ${facts.length ? `<div class="facts">${facts.map(([v, k]) => `<div><b>${fmt(v)}</b><span>${k}</span></div>`).join('')}</div>` : ''}
      ${x.note ? `<p class="pb-note">${esc(x.note)}</p>` : ''}
      <h2 class="pb-h">Points</h2><div class="pts">${x.points.slice(0, s.race?.venue ? 5 : 8).map(r => `<div class="${r.fav ? 'fav' : ''}"><i>${r.rank}</i>${chip(r)}<span>${esc(short(r))}</span><em>${fmt(r.points)}</em></div>`).join('')}</div></section>` : '';
    return `<div class="look pitboard">${f.board ? board : ''}${field}${side}</div>`;
  }

  // ── The scoring pylon ─────────────────────────────────────────────────────────────
  // A cream-and-navy header over a black pylon of lit car numbers.
  function pyHero(x) {
    const h = x.hero;
    if (h.kind === 'clock') return `<div class="py-k">${esc(x.kicker)}</div>${clock(h.start, 'py-cd')}<div class="py-when">${esc([x.when, x.facts.find(f => !f.includes('·') && !f.includes('laps') && !f.includes('mile')) || ''].filter(Boolean).join(' · '))}</div>`;
    if (h.kind === 'soon') return `<div class="py-k">${esc(x.kicker)}</div><div class="py-laps"><b class="soon">${esc(h.text)}</b></div><div class="py-when">${esc(x.when || '')}</div>`;
    if (h.kind === 'laps') return `<div class="py-k"><i class="dot live"></i>Lap</div><div class="py-laps"><b>${h.lap ?? '–'}</b>${h.laps ? `<span>of ${h.laps}</span>` : ''}</div><div class="py-when">${h.toGo != null ? `${h.toGo} to go` : ''}</div>`;
    if (h.kind === 'car' && h.car) {
      const p = M.paint(h.car);
      return `<div class="py-k">${esc(x.kicker)}</div><div class="py-car"><span class="py-num" style="--bg:${p.bg};--ink:${p.ink}">${esc(h.car.number || '–')}</span><div><b${h.car.name.length > 15 ? ' class="long"' : ''}>${esc(h.car.name)}</b><span>${esc(h.sub || h.car.team || '')}</span></div></div>`;
    }
    return `<div class="py-k">${esc(x.kicker)}</div>`;
  }
  function pylon(x, _s, f, keys, key) {
    const cells = x.cars.slice(0, f.cells);
    const head = `<section class="py-top">
      ${f.side ? oval : ''}
      <div class="py-title"><div class="py-series">${checker(6, 2)}<span>${esc(x.eyebrow)}</span></div>
        <h1>${esc(x.title)}</h1>
        ${x.facts.length ? `<p>${esc(x.facts.join(' · '))}</p>` : ''}
        ${x.note ? `<p class="py-note">${esc(x.note)}</p>` : ''}
        ${switcher(keys, key)}</div>
      <div class="py-hero">${pyHero(x)}</div>
      <div class="stripes" aria-hidden="true"><i></i><i></i><i></i></div></section>`;
    const tag = {'Starting grid': 'Grid', 'Running order': 'Order', 'Final points': 'Points'}[x.carsLabel] || x.carsLabel;
    const pyl = `<section class="py-pylon"><div class="py-lbl">${esc(tag)}</div>
      <div class="cells" style="--n:${f.cells}">${cells.map(c => {
        const p = M.paint(c);
        return `<div class="cell${c.fav ? ' fav' : ''}"><div class="cell-p">${c.pos ?? ''}</div><div class="cell-n" style="--c:${p.bg === '#3c3f44' ? '#ffffff' : p.bg}">${esc(c.number || '–')}</div><div class="cell-d">${esc(short(c).toUpperCase())}</div></div>`;
      }).join('')}</div></section>`;
    return `<div class="look pylon">${head}${cells.length ? pyl : ''}</div>`;
  }

  // ── Victory Lane ──────────────────────────────────────────────────────────────────
  // A cream poster: the hero on navy, the race and its podium, the table.
  function vHero(x) {
    const h = x.hero;
    if (h.kind === 'clock') return `<div class="v-k">${esc(x.kicker)}</div>${clock(h.start, 'v-cd')}<div class="v-sub">${esc(x.when || '')}</div>`;
    if (h.kind === 'soon') return `<div class="v-k">${esc(x.kicker)}</div><div class="v-laps"><b class="soon">${esc(h.text)}</b></div><div class="v-sub">${esc(x.when || '')}</div>`;
    if (h.kind === 'laps') return `<div class="v-k"><i class="dot live"></i>Live · lap</div><div class="v-laps"><b>${h.lap ?? '–'}</b>${h.laps ? `<span>of ${h.laps}</span>` : ''}</div><div class="v-sub">${h.toGo != null ? `${h.toGo} to go` : ''}</div>`;
    if (h.kind === 'car' && h.car) {
      const p = M.paint(h.car);
      return `<div class="v-k">${esc(x.kicker)}</div><div class="v-big"><div class="roundel" style="--bg:${p.bg};--ink:${p.ink}"><b>${esc(h.car.number || '–')}</b></div><div><h1${h.car.name.length > 15 ? ' class="long"' : ''}>${esc(h.car.name)}</h1><div class="v-sub">${esc([h.car.team, h.sub].filter(Boolean).join(' · '))}</div></div></div>`;
    }
    return `<div class="v-k">${esc(x.kicker)}</div>`;
  }
  function victory(x, s, f, keys, key) {
    const hero = `<section class="v-hero">${vHero(x)}<footer class="v-foot">${checker(8, 2)}<span>${esc(x.note || x.facts[0] || '')}</span></footer></section>`;
    const pod = x.podium.slice(0, 3);
    const place = (c, i) => c ? `<div class="pod p${i + 1}${c.fav ? ' fav' : ''}"><div class="pod-p">${['1st', '2nd', '3rd'][i]}</div><div class="pod-n">${esc(c.number || '–')}</div><div class="pod-d">${esc(short(c).toUpperCase())}</div></div>` : '';
    const mid = f.side || f.rest ? `<section class="v-mid">
      <div class="v-k red">${esc(x.eyebrow)}${s.race?.venue ? ' · ' + esc(s.race.venue.name.toUpperCase()) : ''}</div>
      <h2>${esc(x.headline || x.title)}</h2>
      ${x.facts.length ? `<p>${esc(x.facts.join(' · '))}</p>` : ''}
      ${pod.length ? `<div class="podium">${place(pod[1], 1)}${place(pod[0], 0)}${place(pod[2], 2)}</div>` : ''}
      ${switcher(keys, key)}</section>` : '';
    const rows = x.cars.slice(0, f.points);
    const table = rows.length && f.side ? `<section class="v-table"><div class="v-k red">${esc(x.carsLabel)}</div>
      ${rows.map(r => `<div class="row${r.fav ? ' fav' : ''}"><i>${r.pos ?? ''}</i>${chip(r)}<span>${esc(r.name)}</span><em>${r.points != null && x.carsLabel.includes('oints') ? fmt(r.points) : esc(r.team ? r.team : r.make || '')}</em></div>`).join('')}</section>` : '';
    const mini = !mid && !table ? `<section class="v-mini">${f.tier === 'tile' && pod.length ? `<div class="v-k red">${esc(x.carsLabel)}</div><div class="mini-row">${pod.map(c => `<div class="${c.fav ? 'fav' : ''}">${chip(c)}<span>${esc(short(c))}</span></div>`).join('')}</div>` : ''}${switcher(keys, key)}</section>` : '';
    return `<div class="look victory"><div class="rail" aria-hidden="true"><i></i><i></i><i></i></div>${hero}${mid}${table}${mini}</div>`;
  }

  // ── States ────────────────────────────────────────────────────────────────────────
  function message(kind, title, body, action) {
    return `<div class="state ${kind}">${checker(10, 2)}<h2>${esc(title)}</h2>${body ? `<p>${esc(body)}</p>` : ''}${action || ''}</div>`;
  }
  const ago = ms => {
    const m = Math.round((state.now() - ms) / 60000);
    return m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
  };

  function render() {
    const s0 = scale();
    const w = window.innerWidth / s0, h = window.innerHeight / s0;
    const t = M.tier(w, h);
    const f = {...M.fit(t), tier: t, board: t !== 'tiny', slats: t === 'edge' ? 3 : t === 'strip' ? 2 : 3};
    app.className = `vl t-${t}`;
    const keys = M.seriesOf(state.settings);
    if (!keys.length) {
      app.innerHTML = message('empty', 'Pick a series', 'IndyCar, the Cup Series, the O\'Reilly Series or Trucks.', '<button type="button" class="btn" data-act="settings">Choose series</button>');
      return;
    }
    const raw = state.raw;
    const series = raw?.series || {};
    const failing = keys.filter(k => raw?.errors?.[k]);
    const key = M.pickSeries(series, keys, state.now(), state.chosen);
    if (!key) {
      if (failing.length || state.error) app.innerHTML = message('error', 'ESPN isn’t answering', raw?.errors?.[failing[0]] || 'Victory Lane will try again shortly.', '<button type="button" class="btn" data-act="retry">Retry</button>');
      else app.innerHTML = message('loading', 'Warming up the engines', 'Reading the scoreboard from ESPN…');
      return;
    }
    const s = series[key];
    const now = state.now();
    const ph = M.phase(s, now);
    const x = compose(s, ph, now, M.followed(state.settings, key));
    const look = M.board(state.settings.look, ph);
    const html = look === 'pitboard' ? pitboard(x, s, f, keys, key) : look === 'pylon' ? pylon(x, s, f, keys, key) : victory(x, s, f, keys, key);
    const stale = failing.includes(key) ? `<button type="button" class="stale" data-act="retry" title="Retry">ESPN didn’t answer · ${esc(ago(s.at))} · Retry</button>` : '';
    app.innerHTML = html + stale;
  }

  app.addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'retry') D.command('refresh').catch(() => {});
    else if (act === 'settings') D.settings?.open().catch(() => {});
    else if (act === 'series' && M.SERIES[btn.dataset.key]) { state.chosen = btn.dataset.key; render(); }
  });

  let frame = 0;
  const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(render); };
  addEventListener('resize', schedule);
  const apply = () => {
    offerDrivers(state.raw);
    // Redraw only when the data or settings change; the countdown ticks on its own.
    const sig = JSON.stringify([state.raw, state.error, state.settings, state.chosen]);
    if (sig !== state.sig) { state.sig = sig; render(); }
  };
  D.onData(({data, error}) => { state.raw = data; state.error = error; apply(); });
  // The first state may come before the placement's settings: lease only once they're here.
  let settled = false;
  D.subscribe(next => {
    if (!next.settings) return;
    const before = settled ? M.seriesOf(state.settings).join() : null;
    state.settings = {...state.settings, ...next.settings};
    settled = true;
    if (M.seriesOf(state.settings).join() !== before) watch();
    apply();
  });
  setInterval(() => { if (settled) watch(); }, 2 * 60_000);
  setInterval(tick, 1000);
  // Phases move with the clock (a result gives way to the next countdown): redraw each minute.
  setInterval(render, 60_000);
  window.__vl = {state, render, compose};
  render();
})();
