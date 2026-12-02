// Clubhouse's view logic with no DOM: what to show, in what order, and how to write it.
// view.js draws it; tests load it on its own.
(() => {
  const MINUS = '−';
  const TOURS = {pga: 'PGA Tour', lpga: 'LPGA Tour', liv: 'LIV Golf', eur: 'DP World Tour'};
  const OUT = new Set(['cut', 'wd', 'dq', 'mdf']);
  const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;

  // −4, E, +2; a dash when there's nothing yet.
  const par = n => (n == null || !Number.isFinite(n) ? '–' : n === 0 ? 'E' : n < 0 ? MINUS + Math.abs(n) : '+' + n);
  const parClass = n => (n == null ? '' : n < 0 ? 'under' : n === 0 ? 'even' : 'over');

  const clock = (ms, timeZone) => new Date(ms).toLocaleTimeString('en-US', {hour: 'numeric', minute: '2-digit', ...(timeZone ? {timeZone} : {})});
  // ESPN dates an event at midnight Eastern, so its calendar day is the UTC date.
  const day = (ms, opts = {month: 'short', day: 'numeric'}) => new Date(ms).toLocaleDateString('en-US', {timeZone: 'UTC', ...opts});
  const weekday = (ms, timeZone) => new Date(ms).toLocaleDateString('en-US', {weekday: 'short', ...(timeZone ? {timeZone} : {})});
  function dates(e) {
    if (!e?.start) return '';
    if (!e.end || day(e.start) === day(e.end)) return day(e.start);
    const sameMonth = day(e.start, {month: 'short'}) === day(e.end, {month: 'short'});
    return `${day(e.start)} – ${sameMonth ? day(e.end, {day: 'numeric'}) : day(e.end)}`;
  }

  // The Thru column: a tee time before the round, F when done, the hole count while out,
  // and the reason a player is out of the event. * marks a start on the 10th.
  const OUT_WORD = {cut: 'CUT', wd: 'WD', dq: 'DQ', mdf: 'MDF'};
  function thru(p, timeZone) {
    if (OUT_WORD[p.state]) return OUT_WORD[p.state];
    const star = p.backNine ? '*' : '';
    if (p.state === 'pre') return p.tee ? clock(p.tee, timeZone) + star : '–';
    if (p.state === 'done') return 'F' + star;
    return p.thru > 0 ? String(p.thru) + star : (p.tee ? clock(p.tee, timeZone) + star : '–');
  }

  // Which tour leads: one the user tapped, else golf on the course, else play under way,
  // else the soonest start, else the most recent finish; ties go by the settings' order.
  const RANK = {live: 0, suspended: 1, between: 2, pre: 3, final: 4, canceled: 5};
  function pickTour(boards, order, chosen) {
    const ready = order.filter(t => boards?.[t]?.event);
    if (chosen && ready.includes(chosen)) return chosen;
    return ready.sort((a, b) => {
      const ea = boards[a].event, eb = boards[b].event;
      const r = (RANK[ea.phase] ?? 9) - (RANK[eb.phase] ?? 9);
      if (r) return r;
      if (ea.phase === 'pre') return (ea.firstTee || ea.start || 0) - (eb.firstTee || eb.start || 0);
      if (ea.phase === 'final') return (eb.end || 0) - (ea.end || 0);
      return order.indexOf(a) - order.indexOf(b);
    })[0] || '';
  }
  const live = board => ['live', 'between', 'suspended'].includes(board?.event?.phase);

  // The board's rows: players in ESPN's order up to `n` rows, with the cut line where it
  // falls (it takes a row). Players out of the event stay off the board.
  function rows(board, n) {
    const players = (board?.players || []).filter(p => !OUT.has(p.state));
    const cut = board?.event?.cut;
    let at = -1, label = '';
    if (cut && board.event.phase !== 'pre') {
      if (!cut.projected) {
        at = players.length; // everyone left made it
        label = `Cut ${par(cut.score)}`;
      } else if (cut.score != null) {
        at = players.findIndex(p => p.toPar != null && p.toPar > cut.score);
        label = `Projected cut ${par(cut.score)}`;
      }
    }
    const out = [];
    for (let i = 0; i < players.length && out.length < n; i++) {
      if (i === at && out.length < n) out.push({cut: true, label});
      if (out.length < n) out.push({player: players[i]});
    }
    if (at === players.length && out.length < n && players.length) out.push({cut: true, label});
    return out;
  }

  // The cut card's words.
  function cutSummary(board) {
    const e = board?.event;
    if (!e) return null;
    const players = board.players || [];
    if (!e.cut) {
      return {big: '—', title: 'No cut', detail: players.length ? `${players.length} players, all ${e.rounds} rounds` : `All ${e.rounds} rounds`};
    }
    if (e.cut.score == null) return {big: '—', title: `Cut after round ${e.cut.round}`, detail: e.phase === 'pre' ? 'Top 65 and ties, as a rule' : 'Not projected yet'};
    if (e.cut.projected) {
      const inside = players.filter(p => !OUT.has(p.state) && p.toPar != null && p.toPar <= e.cut.score).length;
      return {big: par(e.cut.score), cls: parClass(e.cut.score), title: `Projected cut · round ${e.cut.round}`, detail: `${inside} inside the line right now`};
    }
    const made = players.filter(p => !OUT.has(p.state)).length;
    const gone = players.filter(p => p.state === 'cut' || p.state === 'mdf').length;
    return {big: par(e.cut.score), cls: parClass(e.cut.score), title: `Cut after round ${e.cut.round}`, detail: `${made} made it · ${gone} went home`};
  }

  // The event's status line.
  function status(e, timeZone) {
    if (!e) return '';
    switch (e.phase) {
      case 'pre': return e.firstTee ? `Round 1 · ${weekday(e.firstTee, timeZone)} ${clock(e.firstTee, timeZone)}` : `Starts ${day(e.start, {weekday: 'short', month: 'short', day: 'numeric'})}`;
      case 'live': return `Round ${e.round} · Live`;
      case 'between': return e.nextTee ? `Round ${e.round} · Next tee ${clock(e.nextTee, timeZone)}` : `Round ${e.round}`;
      case 'suspended': return `Round ${e.round} · Suspended`;
      case 'canceled': return 'Canceled';
      default: return e.playoff ? 'Final · Playoff' : 'Final';
    }
  }
  function winner(board) {
    const p = board?.event?.phase === 'final' ? board.players?.[0] : null;
    return p && p.pos === '1' ? p : null;
  }

  // Followed players: the picked IDs, then typed names, found on any shown tour's board.
  const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
  function following(boards, order, ids = [], typed = '', names = {}) {
    const all = order.flatMap(t => (boards?.[t]?.players || []).map(p => ({tour: t, p})));
    const out = [], seen = new Set();
    for (const pid of ids) {
      if (seen.has(pid)) continue;
      seen.add(pid);
      const hit = all.find(x => x.p.id === pid);
      out.push(hit ? {name: hit.p.name, tour: hit.tour, player: hit.p} : {name: names[pid] || '', tour: '', player: null});
    }
    for (const raw of String(typed || '').split(',').map(s => s.trim()).filter(Boolean).slice(0, 12)) {
      const key = fold(raw);
      const hit = all.find(x => fold(x.p.name) === key) || all.find(x => fold(x.p.name).endsWith(' ' + key));
      if (hit && seen.has(hit.p.id)) continue;
      if (hit) seen.add(hit.p.id);
      out.push(hit ? {name: hit.p.name, tour: hit.tour, player: hit.p} : {name: raw.slice(0, 40), tour: '', player: null});
    }
    return out.filter(f => f.name);
  }
  const followSet = list => new Set(list.filter(f => f.player).map(f => f.player.id));

  // Choices for the "Players to follow" setting: leaders of every shown tour taking turns,
  // at most 64 (Dashledge keeps a saved pick that isn't offered this week).
  function choices(boards, order) {
    const lists = order.map(t => (boards?.[t]?.players || []).map(p => ({t, p})));
    const out = [], seen = new Set();
    for (let i = 0; out.length < 64 && lists.some(l => i < l.length); i++) {
      for (const l of lists) {
        const x = l[i];
        if (!x || seen.has(x.p.id) || out.length >= 64) continue;
        seen.add(x.p.id);
        out.push({value: x.p.id, label: x.p.name, detail: [TOURS[x.t], x.p.pos, x.p.toPar != null && x.p.pos ? par(x.p.toPar) : ''].filter(Boolean).join(' · ')});
      }
    }
    return out;
  }

  // Tee groups for the sheet before a round: players sharing a tee time and starting hole.
  function teeGroups(board) {
    const groups = new Map();
    for (const p of board?.players || []) {
      if (p.state !== 'pre' || !p.tee) continue;
      const key = p.tee + (p.backNine ? 'b' : 'f');
      if (!groups.has(key)) groups.set(key, {tee: p.tee, backNine: p.backNine, players: []});
      groups.get(key).players.push(p);
    }
    return [...groups.values()].sort((a, b) => a.tee - b.tee || Number(a.backNine) - Number(b.backNine));
  }

  // A view's state for one placement.
  function viewState(raw, tours, now) {
    if (!tours.length) return 'empty';
    if (!raw) return 'loading';
    const shown = tours.filter(t => raw.boards?.[t]);
    const failing = tours.filter(t => raw.errors?.[t]);
    if (!shown.length) return failing.length ? 'error' : 'loading';
    const newest = Math.max(...shown.map(t => raw.boards[t].at || 0));
    const isLive = shown.some(t => live(raw.boards[t]));
    if (now - newest > (isLive ? 5 * MIN : 13 * HOUR)) return 'stale';
    return 'ready';
  }

  // How long until a time, in a word or two.
  function until(ms, now) {
    const d = ms - now;
    if (d <= 0) return {n: 0, unit: 'now'};
    if (d >= 2 * DAY) return {n: Math.round(d / DAY), unit: 'days'};
    if (d >= 2 * HOUR) return {n: Math.round(d / HOUR), unit: 'hours'};
    if (d >= HOUR) return {n: 1, unit: 'hour'};
    const m = Math.max(1, Math.round(d / MIN));
    return {n: m, unit: m === 1 ? 'minute' : 'minutes'};
  }

  // Whole days until a calendar date (ESPN's dates are UTC days), counted from today here.
  function daysUntil(ms, now) {
    const d = new Date(ms), t = new Date(now);
    const days = Math.round((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(t.getFullYear(), t.getMonth(), t.getDate())) / DAY);
    if (days <= 0) return {n: 0, unit: 'now'};
    if (days === 1) return {n: 1, unit: 'tomorrow'};
    return {n: days, unit: 'days'};
  }

  // A hole's mark on the scorecard, from ESPN's score against par.
  const holeMark = rel => (rel == null ? '' : rel <= -2 ? 'eagle' : rel === -1 ? 'birdie' : rel === 1 ? 'bogey' : rel >= 2 ? 'double' : '');

  // The layout a frame gets, by its size in Edge pixels (2560 × 720 for the whole Edge).
  function layout(w, h) {
    if (h < 420) return 'strip';
    if (w >= 2200) return 'edge';
    if (w >= 1400) return 'wide';
    return 'tile';
  }

  globalThis.ClubhouseModel = {TOURS, par, parClass, clock, day, dates, thru, pickTour, live, rows, cutSummary, status, winner,
    following, followSet, fold, choices, teeGroups, viewState, until, daysUntil, holeMark, layout};
})();
