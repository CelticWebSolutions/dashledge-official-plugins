// Siren's view logic, kept free of the DOM so tests can run it (tests/siren-model.test.mjs).
// Every look renders from what these functions return.
(function (root) {
  const HOUR = 3_600_000, DAY = 24 * HOUR;

  // ── Scores ────────────────────────────────────────────────────────────────────────
  const has = t => t && t.pts != null;
  const hasGoals = t => has(t) && t.g != null && t.b != null;
  // "7.3" when the goals and behinds are known.
  const gb = t => (hasGoals(t) ? `${t.g}.${t.b}` : '');
  // "7.3 (45)", or "45" while the goals wait for the summary, or "" before the bounce.
  const scoreText = t => (!has(t) ? '' : hasGoals(t) ? `${t.g}.${t.b} (${t.pts})` : String(t.pts));

  function margin(m) {
    if (!has(m?.home) || !has(m?.away)) return {leader: null, by: null};
    const d = m.home.pts - m.away.pts;
    return {leader: d > 0 ? 'home' : d < 0 ? 'away' : null, by: Math.abs(d)};
  }
  // Running totals at the end of each quarter: [{g, b, pts}].
  function cumulative(team) {
    let g = 0, b = 0;
    return (team?.q || []).map(x => { g += x.g; b += x.b; return {g, b, pts: g * 6 + b}; });
  }

  // ── Status words ──────────────────────────────────────────────────────────────────
  const ORD = ['1st', '2nd', '3rd', '4th'];
  const ordinal = q => ORD[q - 1] || (q > 4 ? 'Extra time' : '');
  function kickoff(start, now = Date.now()) {
    if (!start) return {day: '', time: 'TBC'};
    const d = new Date(start), today = new Date(now);
    const time = d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}).replace(/\s?([AP]M)$/i, (_, x) => ' ' + x.toLowerCase());
    const days = Math.round((new Date(d.toDateString()) - new Date(today.toDateString())) / DAY);
    const day = days === 0 ? 'Today' : days > 0 && days < 7 ? d.toLocaleDateString([], {weekday: 'short'})
      : `${d.toLocaleDateString([], {weekday: 'short'})} ${d.getDate()}`; // "Wed 17": fits a fixture's status cell
    return {day, time};
  }
  // {cls, line1, line2}: what a fixture's status cell says, on one or two lines.
  function status(m, now = Date.now()) {
    if (m.state === 'in') {
      if (m.phase === 'half') return {cls: 'brk', line1: 'Half', line2: 'time'};
      if (m.phase === 'break') return {cls: 'brk', line1: m.quarter === 3 ? '3 qtr' : m.quarter === 1 ? 'Qtr' : `Q${m.quarter}`, line2: 'time'};
      return {cls: 'live', line1: m.quarter > 4 ? 'ET' : `Q${m.quarter || ''}`, line2: m.clock || ''};
    }
    if (m.phase === 'off') return {cls: 'off', line1: (m.detail || 'Off').split(' ')[0], line2: ''};
    if (m.state === 'post') return {cls: 'ft', line1: 'Full', line2: 'time'};
    const k = kickoff(m.start, now);
    return {cls: '', line1: k.day, line2: k.time};
  }
  // The board's heading: "3rd quarter", "Half time", "Full time", or the kick-off.
  function phaseWords(m, now = Date.now()) {
    if (!m) return '';
    if (m.state === 'in') return m.phase === 'half' ? 'Half time' : m.phase === 'break' ? (m.quarter === 1 ? 'Quarter time' : m.quarter === 3 ? 'Three-quarter time' : `${ordinal(m.quarter)} break`)
      : m.quarter > 4 ? 'Extra time' : `${ordinal(m.quarter)} quarter`;
    if (m.phase === 'off') return m.detail || 'Not played';
    if (m.state === 'post') return 'Full time';
    const k = kickoff(m.start, now);
    return `${k.day} ${k.time}`.trim();
  }

  // A finals match's name from ESPN's code: "QF1" → "Qualifying Final 1".
  const FINALS = {WC: 'Wildcard Final', QF: 'Qualifying Final', EF: 'Elimination Final', SF: 'Semi Final', PF: 'Preliminary Final', GF: 'Grand Final'};
  function finalName(code) {
    const m = /^([A-Z]{2})(\d?)$/.exec(code || '');
    return m && FINALS[m[1]] ? `${FINALS[m[1]]}${m[2] && m[1] !== 'GF' ? ' ' + m[2] : ''}` : '';
  }
  // The board's title: a final's own name, else the round's.
  const title = (m, round = '') => finalName(m?.code) || m?.round || round;

  // ── Choosing ──────────────────────────────────────────────────────────────────────
  const follows = (m, follow) => follow.length > 0 && (follow.includes(m.home.id) || follow.includes(m.away.id));
  function shown(matches, {follow = [], followOnly = false} = {}) {
    const list = matches || [];
    return followOnly && follow.length ? list.filter(m => follows(m, follow)) : list;
  }
  // The board's match: a followed club in play, else the closest live match, else a followed
  // club's next match (or its last), else the next to start, else the last to finish.
  function featured(matches, follow = [], now = Date.now()) {
    const list = (matches || []).filter(m => m.phase !== 'off');
    if (!list.length) return null;
    const closest = arr => arr.slice().sort((a, b) => (margin(a).by ?? 99) - (margin(b).by ?? 99) || (b.quarter || 0) - (a.quarter || 0))[0];
    const live = list.filter(m => m.state === 'in');
    const mine = list.filter(m => follows(m, follow));
    const next = arr => arr.filter(m => m.state === 'pre').sort((a, b) => a.start - b.start)[0];
    const last = arr => arr.filter(m => m.state === 'post').sort((a, b) => b.start - a.start)[0];
    return closest(live.filter(m => follows(m, follow))) || closest(live)
      // a followed club's match today or tomorrow, then any match about to start
      || mine.find(m => m.state === 'pre' && m.start - now < 36 * HOUR) || last(mine) || next(mine)
      || list.filter(m => m.state === 'pre' && m.start - now < 2 * HOUR).sort((a, b) => a.start - b.start)[0]
      || last(list) || next(list);
  }

  // ── The ladder ────────────────────────────────────────────────────────────────────
  // Lines under 6th (straight into the finals) and 10th (the wildcard round).
  function ladder(table, follow = []) {
    return (table?.rows || []).map(r => ({...r, cut: r.rank === 6 ? 'finals' : r.rank === 10 ? 'wildcard' : '', me: follow.includes(r.id),
      pctText: r.pct == null ? '' : r.pct.toFixed(1)}));
  }

  // ── The worm ──────────────────────────────────────────────────────────────────────
  // The margin through the match as an SVG path in a w × h box: home ahead is up. Each
  // quarter takes a quarter of the width, scaled by its own length (time-on varies).
  function worm(m, w, h) {
    const points = m?.worm || [];
    const quarters = Math.max(4, ...points.map(p => p[0]));
    const len = {};
    for (const [q, t] of points) len[q] = Math.max(len[q] || 1800, t);
    if (m?.state === 'in' && m.quarter) { const [mm, ss] = String(m.clock || '0:0').split(':').map(Number); len[m.quarter] = Math.max(len[m.quarter] || 0, mm * 60 + ss, 1); }
    const qw = w / quarters;
    const x = (q, t) => (q - 1) * qw + Math.min(1, t / (len[q] || 1800)) * qw;
    const max = Math.max(18, ...points.map(p => Math.abs(p[2]))) * 1.15;
    const y = v => h / 2 - (v / max) * (h / 2 - 2);
    let d = `M0 ${y(0).toFixed(1)}`, prev = 0;
    const goals = [];
    for (const [q, t, v, value, side] of points) {
      const px = x(q, t).toFixed(1);
      d += ` H${px} V${y(v).toFixed(1)}`;
      prev = v;
      if (value === 6) goals.push({x: +px, y: +y(v).toFixed(1), side});
    }
    let end = w;
    if (m?.state === 'in' && m.quarter) { const [mm, ss] = String(m.clock || '0:0').split(':').map(Number); end = x(m.quarter, mm * 60 + ss); }
    else if (m?.state !== 'post') end = points.length ? x(points.at(-1)[0], points.at(-1)[1]) : 0;
    d += ` H${end.toFixed(1)}`;
    return {d, goals, mid: y(0), quarters: Array.from({length: quarters - 1}, (_, i) => (i + 1) * qw), max: Math.round(max / 1.15), last: prev};
  }

  // ── Layout ────────────────────────────────────────────────────────────────────────
  // Which pieces a placement of this size shows, from the frame's size in CSS pixels at the
  // native scale. Smaller placements drop whole pieces: the ladder, then the round, then the
  // worm and quarters, then nicknames and crests.
  function tier(w, h, scale = 1) {
    const W = w / scale, H = h / scale;
    if (W >= 1800 && H >= 500) return 'edge';
    if (W >= 1100 && H >= 400) return 'wide';
    if (W >= 560 && H >= 400) return 'tall';
    if (W >= 520) return 'strip';
    return 'tiny';
  }
  const pieces = (t, ladderOn = true) => ({
    ladder: ladderOn && t === 'edge',
    fixtures: t === 'edge' || t === 'wide' || t === 'tall',
    quarters: t === 'edge' || t === 'wide' || t === 'tall',
    worm: t === 'edge' || t === 'wide',
    nicknames: t === 'edge' || t === 'wide',
    crests: t !== 'tiny',
  });

  // The off-season's countdown: whole days to the first bounce.
  const daysTo = (start, now = Date.now()) => (start ? Math.max(0, Math.ceil((start - now) / DAY)) : null);
  // Old data: the last read more than three poll intervals ago while matches are live, or
  // two hours otherwise.
  const stale = (data, now = Date.now()) => !!(data?.updated && now - data.updated > ((data.matches || []).some(m => m.state === 'in') ? 3 * 60_000 : 2 * HOUR));

  root.SirenModel = {finalName, title, gb, scoreText, margin, cumulative, ordinal, kickoff, status, phaseWords, shown, featured, ladder, worm, tier, pieces, daysTo, stale};
})(globalThis);
