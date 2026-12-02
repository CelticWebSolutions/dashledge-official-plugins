// Sideout's view logic, kept free of the DOM so tests can run it (window.SideoutModel).
(function (root) {
  const ORD = ['', '1st', '2nd', '3rd', '4th', '5th'];
  const other = side => (side === 'home' ? 'away' : 'home');
  const need = m => Math.ceil((m.bestOf || 5) / 2);              // sets to win: 3 of 5
  const target = (m, n) => (n >= (m.bestOf || 5) ? 15 : 25);      // the deciding set is to 15

  // Points in the set being played (or the last one, once it's over).
  const current = (m, side) => (m.set ? m[side].points[m.set - 1] ?? 0 : 0);

  // Who won set i (0-based), once it's over: every set before the current one, or all of them
  // when the match is final. A set still being played has no winner.
  function setWinner(m, i) {
    const a = m.away.points[i], h = m.home.points[i];
    if (a == null || h == null || a === h) return '';
    if (m.state === 'in' && i >= m.set - 1) return '';
    return a > h ? 'away' : 'home';
  }

  // Set point or match point in a live set: the leader one point from the set (to 25, or 15
  // in the decider, always by two).
  function point(m) {
    if (m.state !== 'in' || m.phase === 'break' || !m.set) return null;
    const a = current(m, 'away'), h = current(m, 'home');
    if (a === h) return null;
    const side = a > h ? 'away' : 'home';
    const lead = m[side].points[m.set - 1], trail = m[other(side)].points[m.set - 1] ?? 0;
    if (lead < target(m, m.set) - 1 || lead - trail < 1) return null;
    return {side, kind: (m[side].sets ?? 0) >= need(m) - 1 ? 'match' : 'set'};
  }

  const pips = (m, side) => Array.from({length: need(m)}, (_, i) => i < (m[side].sets ?? 0));
  const mark = t => (t.seed ? `(${t.seed})` : t.rank ? `#${t.rank}` : '');

  function status(m, now = Date.now()) {
    if (m.phase === 'off') return {cls: 'off', text: m.detail || 'Postponed'};
    if (m.state === 'in') return {cls: 'live', text: m.phase === 'break' ? `After the ${ORD[m.set] || ''} set`.replace('  ', ' ') : `${ORD[m.set] || ''} set`};
    if (m.state === 'post') {
      const n = Math.max(m.away.points.length, m.home.points.length);
      return {cls: 'final', text: n === (m.bestOf || 5) ? `Final · ${n} sets` : 'Final'};
    }
    return {cls: 'pre', text: startText(m.start, now)};
  }
  function startText(start, now = Date.now()) {
    if (!start) return 'TBD';
    const d = new Date(start), n = new Date(now);
    const time = d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
    return d.toDateString() === n.toDateString() ? time : d.toLocaleDateString([], {weekday: 'short'}) + ' ' + time;
  }

  // How close a live match is: deeper into the match and tighter in the set ranks higher.
  function tension(m) {
    if (m.state !== 'in') return -1;
    const gap = Math.abs(current(m, 'away') - current(m, 'home'));
    const deep = (m.away.sets ?? 0) + (m.home.sets ?? 0);
    return deep * 10 + Math.max(current(m, 'away'), current(m, 'home')) / 5 - gap + (point(m) ? 8 : 0);
  }

  const followed = m => Boolean(m.home.fav || m.away.fav);
  // Live first, then upcoming by start, then results newest first; followed teams lead each group.
  function order(matches) {
    const group = m => (m.state === 'in' ? 0 : m.state === 'pre' && m.phase !== 'off' ? 1 : m.final ? 2 : 3);
    return [...matches].sort((a, b) => group(a) - group(b) || (followed(b) - followed(a)) ||
      (group(a) === 0 ? tension(b) - tension(a) : group(a) === 2 ? (b.start || 0) - (a.start || 0) : (a.start || 0) - (b.start || 0)));
  }
  // The match the court shows: a followed live one, else the tightest live one, else the next
  // to start, else the latest result.
  function featured(matches) {
    const sorted = order(matches);
    return sorted[0] || null;
  }

  // What a frame of this size shows. Small frames leave whole pieces out.
  function layout(w, h) {
    if (w >= 1700 && h >= 560) return {mode: 'edge', rail: true, side: true, grid: true};
    if (w >= 1100 && h >= 420) return {mode: 'wide', rail: true, side: false, grid: true};
    if (w >= 520 && h >= 420) return {mode: 'tile', rail: false, side: false, grid: false};
    if (w >= 520) return {mode: 'strip', rail: false, side: false, grid: false};
    return {mode: 'tiny', rail: false, side: false, grid: false};
  }

  // "20261203" days → "Dec 3", "Dec 3–5", "Dec 10–13".
  function dayRange(days) {
    if (!days?.length) return '';
    const d = s => new Date(Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), 12));
    const mon = x => x.toLocaleDateString('en-US', {month: 'short', timeZone: 'UTC'});
    const a = d(days[0]), b = d(days[days.length - 1]);
    if (days.length === 1) return `${mon(a)} ${a.getUTCDate()}`;
    return mon(a) === mon(b) ? `${mon(a)} ${a.getUTCDate()}–${b.getUTCDate()}` : `${mon(a)} ${a.getUTCDate()} – ${mon(b)} ${b.getUTCDate()}`;
  }
  // Each round: done, now (any match live or today) or to come.
  function rounds(bracket, now = Date.now()) {
    const today = new Date(now - 7 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
    return (bracket?.rounds || []).map(r => {
      const done = r.matches.length > 0 && r.matches.every(m => m.final || m.phase === 'off');
      const live = r.matches.some(m => m.state === 'in') || r.days.includes(today);
      return {...r, when: dayRange(r.days), status: live && !done ? 'now' : done ? 'done' : 'next',
        title: r.key === 'regional' && r.places.length ? `Regionals · ${r.places.join(', ')}` : r.label};
    });
  }

  root.SideoutModel = {ORD, current, setWinner, point, pips, mark, status, startText, tension, order, featured, layout, dayRange, rounds, need, target};
})(typeof window !== 'undefined' ? window : globalThis);
