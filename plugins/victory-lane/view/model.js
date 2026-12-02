// Victory Lane's view logic, kept apart from the DOM so tests can run it: which series and
// which board to show, the countdown, each team's paint and what each size leaves out.
var VictoryLane = (() => {
  const SERIES = {
    irl: {label: 'IndyCar Series', short: 'IndyCar', fav: 'followIrl'},
    'nascar-premier': {label: 'NASCAR Cup Series', short: 'Cup Series', fav: 'followCup'},
    'nascar-secondary': {label: "NASCAR O'Reilly Auto Parts Series", short: "O'Reilly Series", fav: 'followOreilly'},
    'nascar-truck': {label: 'NASCAR Truck Series', short: 'Truck Series', fav: 'followTruck'},
  };
  const ALL = Object.keys(SERIES);
  const LOOKS = ['pitboard', 'pylon', 'victory'];
  const DAY = 864e5;

  // This placement's series, in the manifest's order.
  function seriesOf(settings) {
    const list = Array.isArray(settings?.series) ? settings.series : [];
    return list.includes('*') ? ALL : ALL.filter(key => list.includes(key));
  }
  // The athlete ids this placement follows in one series.
  function followed(settings, key) {
    const list = settings?.[SERIES[key]?.fav];
    return new Set((Array.isArray(list) ? list : []).filter(v => typeof v === 'string' && /^\d{1,14}$/.test(v)));
  }

  // How much a series matters right now: a live race, then a green flag within a day, then
  // the latest result, then anything at all.
  function weight(s, now) {
    const r = s?.race;
    if (r?.state === 'live') return 0;
    if (r?.state === 'pre' && r.start && r.start - now < DAY) return 1 + (r.start - now) / 1e10;
    if (r?.state === 'final' && r.start) return 2 + (now - r.start) / 1e12;
    if (s?.next?.start) return 3 + (s.next.start - now) / 1e12;
    return 4;
  }
  // The series the board shows: the one the user tapped if it's still there, else the one
  // that matters most.
  function pickSeries(series, keys, now, chosen) {
    const have = keys.filter(key => series?.[key]);
    if (chosen && have.includes(chosen)) return chosen;
    return have.slice().sort((a, b) => weight(series[a], now) - weight(series[b], now))[0] || null;
  }

  // What is happening: a countdown to the green, a race running, a result, or the off-season.
  function phase(s, now) {
    const r = s?.race;
    if (r?.state === 'live') return 'live';
    if (r?.state === 'pre' && r.start && r.start > now - 6 * 3600e3) return 'countdown';
    if (s?.next?.start && !(r?.state === 'final' && now - r.start < 2 * DAY)) return 'countdown';
    if (s?.seasonDone) return 'offseason';
    return r?.state === 'final' ? 'result' : 'waiting';
  }
  // The race the countdown counts to: ESPN's coming race, else the next on the calendar.
  function target(s) {
    const r = s?.race;
    if (r?.state === 'pre' && r.start) return {name: r.name, track: r.track, start: r.start, broadcast: r.broadcast, race: r};
    if (s?.next?.start) return {name: s.next.label, track: s.next.label, start: s.next.start, broadcast: '', race: null};
    return null;
  }
  // The countdown's hero. Past the listed start ESPN still says "scheduled" until the green
  // (the time is the broadcast's, or a delay): say so rather than hold a clock at zero.
  function clockOrSoon(t, now) {
    if (!t || t.start > now) return {kind: 'clock', start: t?.start || 0};
    return {kind: 'soon', text: /delay/i.test(t.race?.detail || '') ? 'Delayed' : 'Starting soon'};
  }
  // The board for a phase: the placement's own Look, or the speedway's own order.
  function board(look, ph) {
    if (LOOKS.includes(look)) return look;
    if (ph === 'live') return 'pitboard';
    if (ph === 'countdown') return 'pylon';
    return 'victory';
  }

  function countdown(start, now) {
    const ms = Math.max(0, (start || 0) - now);
    const s = Math.floor(ms / 1000);
    return {days: Math.floor(s / 86400), hours: Math.floor(s / 3600) % 24, minutes: Math.floor(s / 60) % 60, seconds: s % 60, done: ms === 0, ms};
  }
  const two = n => String(n).padStart(2, '0');

  // Each team's paint: a fixed palette chip chosen by the team's name, so teammates match
  // week to week. ESPN gives no team colours; these are not the cars' liveries.
  const PALETTE = [
    ['#d62f2f', '#ffffff'], ['#1f4fbf', '#ffffff'], ['#f2b705', '#111111'], ['#0f8a5f', '#ffffff'], ['#f26a1b', '#111111'],
    ['#6b3fb3', '#ffffff'], ['#e8e2d0', '#14233f'], ['#2fa6d9', '#111111'], ['#9c1b2e', '#ffffff'], ['#3c3f44', '#ffffff'],
    ['#13a3a0', '#111111'], ['#e0569b', '#111111'], ['#8cc43c', '#111111'], ['#14233f', '#ffffff'],
  ];
  function hash(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
    return h;
  }
  function paint(car) {
    const key = car?.team || car?.make || car?.number || car?.name || '?';
    const [bg, ink] = PALETTE[hash(String(key).toLowerCase()) % PALETTE.length];
    return {bg, ink};
  }

  // "Ryan Blaney" → "Blaney"; "Pato O'Ward" → "O'Ward"; "Álex Palou" → "Palou".
  function surname(name) {
    const parts = String(name || '').trim().split(/\s+/);
    if (parts.length < 2) return parts[0] || '';
    const tail = parts.slice(1);
    // Suffixes ride with the name: "Dale Earnhardt Jr." → "Earnhardt Jr."
    return tail.join(' ');
  }

  // The starting grid, from the start positions of the core entry list.
  function grid(race) {
    return (race?.order || []).filter(o => o.start).slice().sort((a, b) => a.start - b.start);
  }
  // The running or finishing order; before the green, the grid.
  function running(race) {
    const ordered = (race?.order || []).filter(o => o.pos).slice().sort((a, b) => a.pos - b.pos);
    return ordered.length ? ordered : grid(race);
  }
  function toGo(race) {
    const laps = race?.stats?.laps, lap = race?.lap;
    return laps && lap != null && race.state === 'live' ? Math.max(0, laps - lap) : null;
  }
  // The champion: top of the points once the calendar is done.
  function champion(s) {
    return s?.seasonDone ? s.standings?.rows?.[0] || null : null;
  }
  // The first followed driver in the running order, for the pit board's own slat.
  function followedCar(race, ids) {
    return running(race).find(o => ids.has(o.id)) || null;
  }

  // The frame's size → which pieces fit, in Dashledge's units (CSS pixels divided by
  // --dl-scale): the whole Edge is 1920 × 540 of them.
  function tier(w, h) {
    if (w >= 1700 && h >= 480) return 'edge';
    if (w >= 1000 && h >= 420) return 'wide';
    if (w >= 520 && h >= 400) return 'tile';
    if (w >= 520) return 'strip';
    return 'tiny';
  }
  // How many cars each tier shows as doors, cells or podium places, and whether the side
  // panel (track, points) and the rest of the field fit.
  const FIT = {
    edge: {doors: 6, cells: 14, rest: 16, side: true, points: 10},
    wide: {doors: 4, cells: 8, rest: 8, side: false, points: 6},
    tile: {doors: 3, cells: 5, rest: 0, side: false, points: 0},
    strip: {doors: 4, cells: 6, rest: 0, side: false, points: 0},
    tiny: {doors: 2, cells: 3, rest: 0, side: false, points: 0},
  };
  const fit = t => FIT[t] || FIT.tile;

  return {SERIES, ALL, LOOKS, seriesOf, followed, pickSeries, phase, target, clockOrSoon, board, countdown, two, paint, surname, grid, running, toGo,
    champion, followedCar, tier, fit, PALETTE};
})();
