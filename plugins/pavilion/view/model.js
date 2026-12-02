// Pavilion's view logic, kept apart from the DOM so tests can run it: what a placement shows,
// which match goes on the board, what fits at this size, and how cricket says it.
(function (root) {
  const MIN = 60_000;

  // ── What this placement shows ─────────────────────────────────────────────────────
  function shown(raw, settings = {}) {
    if (!raw) return null;
    const mine = new Set(Array.isArray(settings.competitions) ? settings.competitions : []);
    const follow = new Set((Array.isArray(settings.teams) ? settings.teams : []).map(String));
    const mark = m => ({...m, teams: m.teams.map(t => ({...t, fav: follow.has(t.id)}))});
    const isFav = m => m.teams.some(t => t.fav);
    const all = (raw.matches || []).filter(m => mine.has(m.competition)).map(mark)
      .filter(m => settings.finals !== false || m.state !== 'post');
    const onlyFavs = settings.followedOnly === true && follow.size > 0;
    const matches = onlyFavs ? all.filter(isFav) : all;
    const ahead = raw.ahead && raw.ahead.matches ? {...raw.ahead, matches: raw.ahead.matches.filter(m => mine.has(m.competition)).map(mark)} : null;
    return {matches, ahead, details: raw.details || {}, error: raw.error || '', updated: raw.updated || 0, follow, hidByFollow: matches.length < all.length,
      ready: [...mine].every(c => (raw.competitions || []).includes(c)) && Boolean(raw.updated || matches.length)};
  }

  // ── The board's match ─────────────────────────────────────────────────────────────
  const live = m => m.state === 'in';
  const playing = m => m.state === 'in' && !m.resting; // a multi-day match between days rests
  const fav = m => m.teams.some(t => t.fav);
  // A followed team in play first; then the closest chase (fewest balls left); then a live
  // Test; then anything live; then the latest result; then the next to start.
  function featured(matches, pinned) {
    if (!matches?.length) return null;
    const byId = matches.find(m => m.id === pinned);
    if (byId) return byId;
    const pick = list => list[0] || null;
    const lives = [...matches.filter(playing), ...matches.filter(m => live(m) && m.resting)];
    return pick(lives.filter(fav))
      || pick(lives.filter(m => m.chase).sort((a, b) => a.chase.balls - b.chase.balls))
      || pick(lives.filter(m => m.format.kind === 'test' && !m.resting))
      || pick(lives)
      || pick(matches.filter(m => m.state === 'post').sort((a, b) => fav(b) - fav(a) || (b.start || 0) - (a.start || 0)))
      || pick(matches.filter(m => m.state === 'pre').sort((a, b) => fav(b) - fav(a) || (a.start || 0) - (b.start || 0)));
  }
  // The result card beside the board: the latest finished match that isn't on the board.
  // Followed teams first, then internationals, then the most recent.
  const INTL = new Set(['tests', 'odis', 't20is', 'women']);
  const resultCard = (matches, boardId) => (matches || []).filter(m => m.state === 'post' && m.id !== boardId)
    .sort((a, b) => fav(b) - fav(a) || INTL.has(b.competition) - INTL.has(a.competition) || (b.start || 0) - (a.start || 0))[0] || null;
  // The ledger: live first, then results, then what's to come; followed teams lead each.
  const RANK = {in: 0, post: 1, pre: 2};
  function ledger(matches, exclude = []) {
    return (matches || []).filter(m => !exclude.includes(m.id)).slice().sort((a, b) => RANK[a.state] - RANK[b.state] || fav(b) - fav(a)
      || (a.state === 'post' ? (b.start || 0) - (a.start || 0) : (a.start || 0) - (b.start || 0)));
  }

  // ── What fits ─────────────────────────────────────────────────────────────────────
  // By the frame's size in Dashledge's reference pixels (the whole Edge is 1920 × 540). Every
  // look uses the same pieces: whole pieces drop out as the frame shrinks, the reading never does.
  function layout(w, h) {
    if (w >= 1700 && h >= 480) return {size: 'edge', board: true, card: true, ledger: true};
    if (w >= 1100 && h >= 420) return {size: 'wide', board: true, card: false, ledger: true};
    if (w >= 520 && h >= 400) return {size: 'tile', board: true, card: false, ledger: false};
    if (w >= 520) return {size: 'strip', board: false, strip: true, card: false, ledger: false};
    return {size: 'line', board: false, line: true, card: false, ledger: false};
  }

  // ── How cricket says it ───────────────────────────────────────────────────────────
  const oversText = o => String(o ?? '').replace(/\.0$/, '');
  // One innings as a scorecard writes it: 182/4, 123 (all out), 564/7d.
  const inningsText = i => `${i.runs}${i.wkts < 10 ? '/' + i.wkts : ''}${i.declared ? 'd' : ''}`;
  const inningsList = team => (team?.innings || []).map(inningsText).join(' & ');
  // The Hundred is counted in balls; everything else in overs.
  function needText(chase, kind) {
    if (!chase) return '';
    if (chase.runs <= 0) return 'Scores level';
    const balls = `${chase.balls} ball${chase.balls === 1 ? '' : 's'}`;
    return `Need ${chase.runs} from ${kind === 'hundred' || chase.balls < 120 ? balls : `${Math.floor(chase.balls / chase.bpo)}.${chase.balls % chase.bpo} overs`}`;
  }
  const rateText = r => (r == null || !Number.isFinite(Number(r)) ? '–' : Number(r).toFixed(2));
  function dayText(multi) {
    if (!multi) return '';
    const when = multi.stumps ? 'Stumps' : multi.session ? multi.session.replace(/^\w/, c => c.toUpperCase()) : '';
    return `Day ${multi.day} of ${multi.days}${when ? ' · ' + when : ''}`;
  }
  // "PRB lead by 59", from every innings each side has made.
  function leadText(teams, batting) {
    if (batting == null || !teams?.[batting]) return '';
    const total = t => (t.innings || []).reduce((n, i) => n + i.runs, 0);
    const diff = total(teams[batting]) - total(teams[1 - batting]);
    const who = teams[batting].short || teams[batting].abbr || teams[batting].name;
    return diff === 0 ? 'Scores level' : `${who} ${diff > 0 ? 'lead' : 'trail'} by ${Math.abs(diff)}`;
  }
  function startText(ms, now) {
    if (!ms) return '';
    const d = new Date(ms), n = new Date(now);
    const time = d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
    if (d.toDateString() === n.toDateString()) return time;
    const tomorrow = new Date(n); tomorrow.setDate(n.getDate() + 1);
    if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow ${time}`;
    return `${d.toLocaleDateString([], {weekday: 'short', day: 'numeric', month: 'short'})} ${time}`;
  }
  // A short series name: "England tour of Australia" → "England in Australia" is ESPN's own
  // short form; leagues keep their abbreviation (IPL, BBL).
  const seriesText = s => (s?.short && s.short.length < s.name.length && !/\d{4}/.test(s.short) ? s.short : s?.name || '');

  // The board's match: the panel's line, with the summary's detail when there is one.
  function board(match, details) {
    if (!match) return null;
    const d = details?.[match.id];
    if (!d) return {...match, detail: null};
    const teams = match.teams.map((t, i) => ({...t, ...(d.teams[i] || {}), fav: t.fav, name: t.name || d.teams[i]?.name}));
    return {...match, detail: d, teams, chase: d.chase || match.chase, status: d.status || match.status};
  }

  // Loading, empty, unavailable and stale are different things to say.
  function stateOf(view, now) {
    if (!view) return 'loading';
    if (view.error && !view.matches.length) return 'unavailable';
    if (!view.ready && !view.matches.length) return 'loading';
    if (!view.matches.length) return view.hidByFollow ? 'none-followed' : 'empty';
    const anyLive = view.matches.some(playing);
    if (view.error || (view.updated && now - view.updated > (anyLive ? 3 * MIN : 45 * MIN))) return 'stale';
    return 'ok';
  }

  root.PavilionModel = {shown, featured, resultCard, ledger, layout, oversText, inningsText, inningsList, needText, rateText, dayText, leadText, startText, seriesText, board, stateOf};
})(typeof window === 'undefined' ? globalThis : window);
