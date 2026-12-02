// Walkout's view logic, without the DOM: which card to show, in which mode, at which size,
// and the words and numbers on it. view.js draws what this decides; the tests run it alone.
globalThis.WalkoutModel = (() => {
  const LEAGUES = ['ufc', 'pfl'];
  const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

  const leaguesOf = settings => {
    const list = Array.isArray(settings?.leagues) ? settings.leagues : LEAGUES;
    return list.includes('*') ? LEAGUES : list.filter(key => LEAGUES.includes(key));
  };

  // poster before the first bout, live from then until the last bout ends, results after.
  const modeOf = card => (!card ? 'none' : card.state === 'post' ? 'results' : card.state === 'in' || card.bouts.some(b => b.state !== 'pre') ? 'live' : 'poster');

  // The cards this placement can show, best first: a live card, then the soonest upcoming,
  // then the latest results. Each promotion's next card, plus its last finished one.
  function cardsFor(data, settings) {
    const mine = leaguesOf(settings);
    const cards = (data?.cards || []).filter(c => mine.includes(c.league) && Array.isArray(c.bouts) && c.bouts.length);
    const rank = c => ({live: 0, poster: 1, results: 2})[modeOf(c)];
    return cards.sort((a, b) => rank(a) - rank(b) || (rank(a) === 2 ? b.start - a.start : a.start - b.start));
  }

  // Days, hours, minutes and seconds to `target`; `past` once it's reached.
  function countdown(target, now) {
    let s = Math.max(0, Math.floor((target - now) / 1000));
    const d = Math.floor(s / 86400); s -= d * 86400;
    const h = Math.floor(s / 3600); s -= h * 3600;
    const m = Math.floor(s / 60);
    return {d, h, m, s: s - m * 60, past: target <= now};
  }
  const pad = n => String(n).padStart(2, '0');

  // The card's segments, main card first, each in running order from its top bout down.
  function segments(card, prelims = true) {
    const names = [...new Set(card.bouts.map(b => b.segment))].reverse();
    return names.filter(name => prelims || name === 'Main card' || names.length === 1)
      .map(name => ({name, bouts: card.bouts.filter(b => b.segment === name).reverse()}));
  }

  const mainEvent = card => card.bouts.find(b => b.billing === 'main') || card.bouts.at(-1);
  // The bout in the cage, or the next one up when the cage is empty between bouts.
  const current = card => card.bouts.find(b => b.state === 'in') || card.bouts.find(b => b.state === 'pre') || null;
  const upcoming = card => card.bouts.filter(b => b.state === 'pre');
  const finished = card => card.bouts.filter(b => b.state === 'post').reverse();

  const winnerOf = bout => bout.fighters.find(f => f.winner) || null;
  const loserOf = bout => { const w = winnerOf(bout); return w ? bout.fighters.find(f => f !== w) : null; };

  // "KO/TKO", "Submission", "Decision (S)"; the long form spells the decision out.
  function methodText(method, long = false) {
    if (!method) return '';
    if ((method.kind === 'dec' || method.kind === 'draw') && method.detail) {
      if (long) return `${method.detail} ${method.kind === 'dec' ? 'decision' : 'draw'}`;
      return `${method.kind === 'dec' ? 'Decision' : 'Draw'} (${method.detail[0]})`;
    }
    return method.label;
  }
  // Under the method: the judges' cards for a decision, else the round and time it ended.
  function resultLine(bout) {
    const m = bout.method;
    const [a, b] = (() => { const w = winnerOf(bout); return w ? [w, loserOf(bout)] : bout.fighters; })();
    if ((m?.kind === 'dec' || m?.kind === 'draw') && a?.cards && b?.cards) return a.cards.map((v, i) => `${v}-${b.cards[i]}`).join('  ');
    return bout.round ? `R${bout.round}${bout.clock ? ' · ' + bout.clock : ''}` : '';
  }
  // Live: ESPN's last round and time, and when it said so. The clock isn't run locally:
  // ESPN's MMA clock direction is unconfirmed, and a bout can end between polls.
  function liveLine(bout, at, clock = t => new Date(t).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})) {
    if (!bout || bout.state !== 'in') return '';
    return `R${bout.round || 1}${bout.clock ? ' · ' + bout.clock : ''}${at ? ' as of ' + clock(at) : ''}`;
  }

  const billingText = b => (b.billing === 'main' ? 'Main event' : b.billing === 'co' ? 'Co-main' : '');

  // Hidden results: a finished bout's winner and method stay covered until it's revealed.
  const hidden = (bout, settings, revealed) => settings?.spoilers === true && bout.state === 'post' && !revealed?.has(bout.id);

  // The tale of the tape for one bout: rows of [label, red, blue, edge], where edge is 0
  // (red), 1 (blue) or -1 (none or not comparable).
  const inches = v => { const m = /(\d+)'\s*(\d+)?/.exec(v || ''); if (m) return +m[1] * 12 + (+m[2] || 0); const n = parseFloat(v); return Number.isFinite(n) ? n : null; };
  function tapeRows(bout, tape = {}) {
    const [r, b] = bout.fighters.map(f => tape[f.id] || null);
    if (!r && !b) return [];
    const more = (x, y) => (x == null || y == null || x === y ? -1 : x > y ? 0 : 1);
    const rows = [
      ['Record', bout.fighters[0].record || r?.record, bout.fighters[1].record || b?.record, -1],
      ['Height', r?.height, b?.height, more(inches(r?.height), inches(b?.height))],
      ['Reach', r?.reach, b?.reach, more(inches(r?.reach), inches(b?.reach))],
      ['Age', r?.age, b?.age, -1],
      ['Stance', r?.stance, b?.stance, -1],
      ['KO wins', r?.ko, b?.ko, more(r?.ko, b?.ko)],
      ['Sub wins', r?.sub, b?.sub, more(r?.sub, b?.sub)],
    ];
    return rows.filter(([, x, y]) => (x ?? '') !== '' || (y ?? '') !== '').map(([k, x, y, e]) => [k, x ?? '—', y ?? '—', e]);
  }

  // The fighters whose tale of the tape a card shows: its main and co-main events.
  const tapeIds = card => (card ? card.bouts.filter(b => b.billing).flatMap(b => b.fighters.map(f => f.id)).filter(Boolean) : []);

  // A card is stale when its last read is older than the connector would have let it get.
  function stale(card, now) {
    if (!card?.at) return false;
    const age = now - card.at;
    const mode = modeOf(card);
    if (mode === 'live') return age > 3 * MIN;
    if (mode === 'poster') return age > (card.start - now < DAY ? 30 * MIN : 13 * HOUR);
    return false;
  }

  // The layout for the frame's size in Dashledge units: the whole Edge, a featured tile, a
  // third of a page, a strip or the smallest split.
  function tier(w, h, scale = 1) {
    const x = w / (scale || 1), y = h / (scale || 1);
    if (x >= 1800 && y >= 560) return 'edge';
    if (x >= 1000 && y >= 420) return 'wide';
    if (y >= 400) return 'tile';
    if (x >= 520) return 'strip';
    return 'tiny';
  }
  // What each tier leaves out rather than squeeze.
  const PIECES = {
    edge: {photos: true, list: true, tape: true, records: true, venue: true},
    wide: {photos: true, list: true, tape: false, records: true, venue: true},
    tile: {photos: true, list: false, tape: false, records: true, venue: false},
    strip: {photos: false, list: false, tape: false, records: true, venue: false},
    tiny: {photos: false, list: false, tape: false, records: false, venue: false},
  };

  const headshot = id => `https://a.espncdn.com/i/headshots/mma/players/full/${id}.png`;
  const flag = code => `https://a.espncdn.com/i/teamlogos/countries/500/${code}.png`;

  return {LEAGUES, leaguesOf, modeOf, cardsFor, countdown, pad, segments, mainEvent, current, upcoming, finished, winnerOf, loserOf,
    methodText, resultLine, liveLine, billingText, hidden, tapeRows, tapeIds, stale, tier, PIECES, headshot, flag};
})();
