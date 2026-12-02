// Clubhouse's connector. Everything that knows ESPN's reply shape lives in the adapter below;
// the view only ever sees Clubhouse's own board shape.

// ── ESPN adapter ────────────────────────────────────────────────────────────────────
const TOURS = {
  pga: {label: 'PGA Tour', short: 'PGA'},
  lpga: {label: 'LPGA Tour', short: 'LPGA'},
  liv: {label: 'LIV Golf', short: 'LIV'},
  eur: {label: 'DP World Tour', short: 'DPWT'},
};

const text = (value, max = 80) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const num = value => (value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value));
const id = value => (/^\d{1,12}$/.test(String(value ?? '')) ? String(value) : '');
const time = value => { const ms = Date.parse(value); return Number.isFinite(ms) ? ms : null; };
// "−4", "-4", "+2", "E" → a number; "-" and anything else → null.
function toPar(value) {
  const s = text(String(value ?? ''), 8).replace('−', '-');
  if (s === 'E') return 0;
  return /^[+-]?\d{1,3}$/.test(s) ? Number(s) : null;
}

// One player's own state. ESPN names it in `status.type`; WD, DQ and MDF also show up only
// in the short text, so both are read.
function playerState(status = {}) {
  const type = status.type || {};
  const words = `${text(type.name, 40)} ${text(type.shortDetail, 12)} ${text(status.displayValue, 12)}`.toUpperCase();
  if (/\bMDF\b/.test(words)) return 'mdf';
  if (/WITHDR|\bWD\b/.test(words)) return 'wd';
  if (/DISQUAL|\bDQ\b/.test(words)) return 'dq';
  if (/CUT/.test(words)) return 'cut';
  if (type.state === 'pre') return 'pre';
  if (type.state === 'in') return 'on';
  if (type.state === 'post') return 'done';
  return 'pre';
}

// A player's rounds 1..6: ESPN adds a playoff entry (`isPlayoff`, or a period like 402)
// that isn't a round.
function roundsOf(linescores) {
  const out = [];
  for (const l of Array.isArray(linescores) ? linescores : []) {
    const n = num(l?.period);
    if (!n || n < 1 || n > 6 || l.isPlayoff === true) continue;
    const strokes = num(l.value);
    out.push({n, strokes: strokes && strokes > 0 ? strokes : null, toPar: toPar(l.displayValue), tee: time(l.teeTime)});
  }
  return out.sort((a, b) => a.n - b.n);
}

function player(p) {
  const st = p?.status || {};
  const athlete = p?.athlete || {};
  const pid = id(p?.id || athlete.id);
  const name = text(athlete.displayName, 60);
  if (!pid || !name) return null;
  const rounds = roundsOf(p.linescores);
  const state = playerState(st);
  const period = num(st.period);
  const current = rounds.find(r => r.n === period) || null;
  // Today: the current round's to-par; ESPN's "−3(12)" detail when the round has none yet.
  const detail = /^([+-]?\d{1,2}|E)\(/.exec(text(st.detail, 16).replace('−', '-'));
  const today = state === 'pre' ? null : current?.toPar ?? (detail ? toPar(detail[1]) : null);
  const pos = text(st.position?.displayName, 6);
  const earnings = (Array.isArray(p.statistics) ? p.statistics : []).find(s => s?.name === 'officialAmount');
  return {
    id: pid,
    name,
    last: text(athlete.lastName, 40) || name.split(' ').slice(-1)[0],
    country: text(athlete.flag?.alt, 40),
    amateur: p.amateur === true || athlete.amateur === true,
    pos: pos && pos !== '-' ? pos : '',
    sort: num(p.sortOrder) ?? 9999,
    toPar: toPar(p.score?.displayValue),
    total: num(p.score?.value) || null,
    today,
    thru: num(st.thru),
    state,
    round: period,
    tee: time(st.teeTime),
    backNine: num(st.startHole) === 10,
    playoff: st.playoff === true,
    move: num(p.movement) || 0,
    earnings: /^\$[\d,]+$/.test(earnings?.displayValue || '') ? earnings.displayValue : '',
    rounds: rounds.map(({n, strokes, toPar}) => ({n, strokes, toPar})),
  };
}

function course(c) {
  const a = c?.address || {};
  return {
    name: text(c?.name, 80),
    par: num(c?.shotsToPar),
    yards: num(c?.totalYards),
    host: c?.host === true,
    city: [text(a.city, 40), text(a.state, 20) || text(a.country, 40)].filter(Boolean).join(', '),
    holes: (Array.isArray(c?.holes) ? c.holes : []).map(h => ({n: num(h?.number), par: num(h?.shotsToPar), yards: num(h?.totalYards)}))
      .filter(h => h.n >= 1 && h.n <= 18).slice(0, 18),
  };
}

// The event's own phase, which the view and the polling both key on:
// pre, live (someone on the course), between (rounds in play, nobody out there),
// suspended, final, canceled.
function phaseOf(type = {}, players) {
  const name = text(type.name, 40);
  if (/CANCEL|POSTPONE/.test(name)) return 'canceled';
  if (/SUSPEND|DELAY|RAIN/.test(name)) return 'suspended';
  if (type.state === 'post') return 'final';
  if (type.state === 'pre') return 'pre';
  if (type.state === 'in') return players.some(p => p.state === 'on') ? 'live' : 'between';
  return 'pre';
}

// The cut: ESPN's own line once it's set; while the cut round is under way the same fields
// hold the projected line. A 0/0 pair means none yet.
function cutOf(t, event, players) {
  const round = num(t?.cutRound);
  if (!round) return null;
  const score = num(t.cutScore), count = num(t.cutCount);
  const known = count > 0 || score !== 0 || players.some(p => p.state === 'cut');
  const settled = players.some(p => p.state === 'cut' || p.state === 'mdf') || event.phase === 'final' || (event.round || 0) > round;
  return {round, score: known ? score : null, count: count || null, projected: !settled};
}

// One tour's leaderboard reply → {tour, event, players}. Never throws on a strange player;
// that player is skipped and the rest kept.
// A tour can hold two events in one week (the DP World Tour co-sanctions); ESPN marks the
// one its leaderboard leads with as `primary`.
function normalizeLeaderboard(json, tour) {
  const events = Array.isArray(json?.events) ? json.events.filter(e => e && typeof e === 'object') : [];
  const e = events.find(x => x.primary === true) || events[0] || null;
  if (!e) return {tour, event: null, players: []};
  const comp = Array.isArray(e.competitions) ? e.competitions[0] || {} : {};
  const players = [];
  for (const p of Array.isArray(comp.competitors) ? comp.competitors : []) {
    try { const out = player(p); if (out) players.push(out); } catch { /* skip this player only */ }
  }
  players.sort((a, b) => a.sort - b.sort);
  const type = comp.status?.type || e.status?.type || {};
  const t = e.tournament || {};
  const tees = players.map(p => p.tee).filter(Boolean);
  const round = num(comp.status?.period);
  const event = {
    id: id(e.id),
    name: text(e.name, 80),
    tour,
    start: time(e.date),
    end: time(e.endDate),
    // ESPN's `date` is midnight Eastern; the first tee time is when golf starts.
    firstTee: tees.length && type.state === 'pre' ? Math.min(...tees) : null,
    phase: phaseOf(type, players),
    detail: text(type.detail || type.description, 40),
    round: Math.min(round || 1, num(t.numberOfRounds) || 4),
    rounds: num(t.numberOfRounds) || 4,
    major: t.major === true,
    purse: /^\$[\d,]+$/.test(e.displayPurse || '') ? e.displayPurse : '',
    defending: text(e.defendingChampion?.athlete?.displayName, 60),
    playoff: players.some(p => p.playoff),
    courses: (Array.isArray(e.courses) ? e.courses : []).slice(0, 4).map(course),
    weather: null,
    broadcast: (Array.isArray(comp.broadcasts) ? comp.broadcasts : []).flatMap(b => (Array.isArray(b?.names) ? b.names : [])).map(n => text(n, 20)).filter(Boolean).slice(0, 4),
    cut: null,
  };
  const host = (e.courses || []).find(c => c?.host) || e.courses?.[0];
  const w = host?.weather;
  if (w && typeof w === 'object') event.weather = {text: text(w.displayValue, 30), high: num(w.highTemperature), low: num(w.lowTemperature), wind: num(w.windSpeed), dir: text(w.windDirection, 4)};
  event.cut = cutOf(t, event, players);
  // Between rounds: the next round's first tee, when ESPN has the draw.
  const later = players.filter(p => p.state === 'pre' && p.tee).map(p => p.tee);
  event.nextTee = later.length ? Math.min(...later) : null;
  return {tour, event, players: players.slice(0, 200)};
}

// A tour's season calendar from its scoreboard reply.
function normalizeCalendar(json) {
  const cal = json?.leagues?.[0]?.calendar;
  return (Array.isArray(cal) ? cal : []).map(c => ({id: id(c?.id), name: text(c?.label, 80), start: time(c?.startDate), end: time(c?.endDate)}))
    .filter(c => c.id && c.name && c.start).slice(0, 80);
}

// One player's hole-by-hole from the scoreboard reply, for the scorecard.
// The board's own event when the reply holds several, else whichever has the player.
function normalizeCard(json, playerId, eventId = '') {
  const events = (Array.isArray(json?.events) ? json.events : []).filter(e => e && typeof e === 'object');
  const has = e => (e?.competitions?.[0]?.competitors || []).find(c => id(c?.id) === playerId);
  const e = (eventId && events.find(x => id(x.id) === eventId && has(x))) || events.find(has);
  const p = e && has(e);
  if (!p) return null;
  const rounds = [];
  for (const l of Array.isArray(p.linescores) ? p.linescores : []) {
    const n = num(l?.period);
    if (!n || n < 1 || n > 6 || l.isPlayoff === true) continue;
    const holes = (Array.isArray(l.linescores) ? l.linescores : []).map(h => ({
      n: num(h?.period), strokes: num(h?.value), rel: toPar(h?.scoreType?.displayValue),
    })).filter(h => h.n >= 1 && h.n <= 18 && h.strokes > 0).sort((a, b) => a.n - b.n);
    if (!holes.length && !(num(l.value) > 0)) continue; // a playoff or a round not yet started
    rounds.push({n, strokes: num(l.value) || null, toPar: toPar(l.displayValue), holes});
  }
  return {id: playerId, event: id(e.id), name: text(p.athlete?.displayName, 60), rounds: rounds.sort((a, b) => a.n - b.n)};
}

// ── Polling ─────────────────────────────────────────────────────────────────────────
// Views lease the tours they show with `watch`; only leased tours are asked for, each on
// its own clock. Nobody watching, no requests.
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/golf';
const MIN = 60_000, HOUR = 60 * MIN;
const LEASE = 2 * MIN;              // a view renews its lease every minute
const STAGGER = 1500;               // first polls of several tours, spread out
const BACKOFF = [1, 2, 5, 10, 15].map(m => m * MIN);
const CALENDAR_TTL = 12 * HOUR;     // the schedule: at most twice a day
const KEEP = 12 * HOUR;             // boards older than this don't come back after a restart
const ROSTER = 2000;                // names of players seen, for followed players' names

const S = {leases: new Map(), boards: {}, calendars: {}, timers: {}, fails: {}, errors: {}, loading: new Set(),
  roster: new Map(), cards: new Map(), cardFails: {}, cardRetryAt: {}, refreshedAt: 0};
const CARD_KEEP = 30 * MIN;         // a scoreboard nobody has asked for in this long is let go

function watched(now = Date.now()) {
  const out = new Set();
  for (const [lease, value] of S.leases) {
    if (value.until <= now) S.leases.delete(lease);
    else value.tours.forEach(t => out.add(t));
  }
  return out;
}
function followedIds(now = Date.now()) {
  const out = new Set();
  watched(now);
  for (const value of S.leases.values()) value.follow.forEach(f => out.add(f));
  return out;
}

async function getJson(url) {
  const r = await fetch(url, {headers: {Accept: 'application/json'}});
  if (!r.ok) throw Object.assign(new Error(`The scores service answered ${r.status}`), {status: r.status, retry: r.headers.get('retry-after')});
  return r.json();
}

// The tour's next event from its calendar, once the shown one is over.
function nextEvent(tour, now = Date.now()) {
  const board = S.boards[tour];
  const list = S.calendars[tour]?.list || [];
  const after = Math.max(now, board?.event?.end || 0);
  return list.find(c => c.start > after && c.id !== board?.event?.id) || null;
}

// How long until this tour's next poll, before jitter.
function interval(board, now = Date.now()) {
  const e = board.event;
  if (!e) return 12 * HOUR;
  switch (e.phase) {
    case 'live': return 30_000;
    case 'suspended': return 2 * MIN;
    case 'between': {
      if (!e.nextTee) return 30 * MIN;
      const until = e.nextTee - now - 5 * MIN;
      return until <= 0 ? MIN : Math.min(until, 2 * HOUR);
    }
    case 'pre': {
      if (!e.firstTee) return 6 * HOUR;
      const until = e.firstTee - now - 15 * MIN;
      if (until <= 0) return MIN;
      return Math.min(until, e.firstTee - now <= 24 * HOUR ? HOUR : 6 * HOUR);
    }
    default: {
      // Final or canceled: ESPN moves the board to the next event a few days before it.
      const next = nextEvent(board.tour, now);
      return next && next.start - now < 36 * HOUR ? 2 * HOUR : 12 * HOUR;
    }
  }
}
const jitter = ms => Math.round(ms * (1 + Math.random() * 0.2));

// Retry-After in seconds or as an HTTP date, kept between a minute and six hours.
function retryAfter(value, now = Date.now()) {
  if (!value) return null;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.min(6 * HOUR, Math.max(MIN, ms)) : null;
}

function schedule(tour, ms) {
  clearTimeout(S.timers[tour]);
  S.timers[tour] = setTimeout(() => poll(tour), ms);
}

async function once(name, fn) {
  if (S.loading.has(name)) return;
  S.loading.add(name);
  try { await fn(); } catch (error) { console.warn(`${name}: ${error.message}`); } finally { S.loading.delete(name); }
}

// The schedule, only when the shown event is over and at most twice a day.
function loadCalendar(tour, board, now = Date.now()) {
  if (board.event && !['final', 'canceled'].includes(board.event.phase)) return;
  const known = S.calendars[tour];
  if (known && now - known.at < CALENDAR_TTL) return;
  return once('calendar:' + tour, async () => {
    const json = await getJson(`${SITE}/${tour}/scoreboard`);
    S.calendars[tour] = {at: Date.now(), list: normalizeCalendar(json)};
    S.cards.set(tour, {at: Date.now(), json}); // the same reply has the scorecards
    save('calendar:' + tour, S.calendars[tour]);
  });
}

function remember(players) {
  for (const p of players) { S.roster.delete(p.id); S.roster.set(p.id, p.name); }
  while (S.roster.size > ROSTER) S.roster.delete(S.roster.keys().next().value);
}

async function poll(tour) {
  S.timers[tour] = 0;
  if (!watched().has(tour)) {
    // Nobody is looking: stop until a view asks again, and let go of what's held in memory.
    // The board stays in storage, so a view that comes back sees it at once.
    delete S.boards[tour];
    S.cards.delete(tour);
    publish();
    return;
  }
  try {
    const board = normalizeLeaderboard(await getJson(`${SITE}/leaderboard?league=${tour}`), tour);
    const now = Date.now();
    board.at = now;
    S.boards[tour] = board;
    S.fails[tour] = 0;
    delete S.errors[tour];
    remember(board.players);
    save('board:' + tour, board);
    save('roster', [...S.roster]);
    await loadCalendar(tour, board, now);
    publish();
    schedule(tour, jitter(interval(board, now)));
  } catch (error) {
    const n = S.fails[tour] = (S.fails[tour] || 0) + 1;
    let wait = BACKOFF[Math.min(n, BACKOFF.length) - 1];
    if (error.status === 429 || error.status === 503) wait = retryAfter(error.retry) ?? 15 * MIN;
    S.errors[tour] = error.status ? `The scores service answered ${error.status}` : 'The scores service didn’t answer';
    console.warn(`${tour}: ${error.message}; next try in ${Math.round(wait / 1000)} s`);
    publish();
    schedule(tour, wait);
  }
}

// Start any watched tour that isn't polling: right away when its board is due, otherwise
// when it would have been. New tours are staggered.
function start() {
  let n = 0;
  const now = Date.now();
  for (const tour of watched(now)) {
    if (S.timers[tour]) continue;
    if (!S.boards[tour]) {
      const kept = dashledge.storage.get('board:' + tour);
      if (kept && Array.isArray(kept.players) && now - kept.at < KEEP) S.boards[tour] = kept;
    }
    const board = S.boards[tour];
    const due = board ? board.at + interval(board, board.at) - now : 0;
    schedule(tour, Math.max(due, 0) + (due > 0 ? 0 : STAGGER * n++));
  }
}

function publish() {
  const now = Date.now();
  const tours = [...watched(now)];
  const boards = {}, errors = {}, names = {};
  let updated = 0;
  for (const tour of tours) {
    if (S.errors[tour]) errors[tour] = S.errors[tour];
    const board = S.boards[tour];
    if (!board) continue;
    updated = Math.max(updated, board.at || 0);
    boards[tour] = {...board, next: board.event && !['final', 'canceled'].includes(board.event.phase) ? null : nextEvent(tour, now)};
  }
  for (const f of followedIds(now)) if (S.roster.has(f)) names[f] = S.roster.get(f);
  dashledge.emit({tours, boards, errors, updated, names});
}

function save(key, value) {
  try { dashledge.storage.set(key, value); } catch (error) { console.warn(`storage: ${error.message}`); }
}
function restore() {
  const now = Date.now();
  for (const tour of Object.keys(TOURS)) {
    const board = dashledge.storage.get('board:' + tour), cal = dashledge.storage.get('calendar:' + tour);
    // Scores from the last few hours show at once; older ones would mislead.
    if (board && Array.isArray(board.players) && now - board.at < KEEP) S.boards[tour] = board;
    if (cal && Array.isArray(cal.list)) S.calendars[tour] = cal;
  }
  const roster = dashledge.storage.get('roster');
  if (Array.isArray(roster)) for (const [k, v] of roster.slice(-ROSTER)) if (id(k) && typeof v === 'string') S.roster.set(k, v.slice(0, 60));
}

// ── Commands ────────────────────────────────────────────────────────────────────────
// watch: a view's tours and followed players, renewed every minute. The connector serves
// every placement, and settings reach only views, so this is how it learns what to fetch.
dashledge.onCommand('watch', (args = {}) => {
  const lease = text(String(args.id ?? ''), 40);
  if (!lease) throw new Error('watch needs an id');
  const tours = (Array.isArray(args.tours) ? args.tours : []).filter(t => TOURS[t]);
  const follow = (Array.isArray(args.follow) ? args.follow : []).map(id).filter(Boolean).slice(0, 64);
  const sig = () => [...watched()].sort().join() + '|' + [...followedIds()].sort().join();
  const before = sig();
  if (tours.length) S.leases.set(lease, {tours, follow, until: Date.now() + LEASE});
  else S.leases.delete(lease);
  start();
  if (sig() !== before) publish();
  return {tours: [...watched()]};
});

// refresh: the Retry button. Resets the backoff once; at most every 30 seconds.
dashledge.onCommand('refresh', () => {
  const now = Date.now();
  if (now - S.refreshedAt < 30_000) return {ok: false};
  S.refreshedAt = now;
  let n = 0;
  for (const tour of watched(now)) { S.fails[tour] = 0; schedule(tour, STAGGER * n++); }
  return {ok: true};
});

// card: one player's hole-by-hole, from the tour's scoreboard (the only reply that has
// it). The scoreboard is large, so one read serves every card for a minute while golf is
// live and half an hour otherwise.
const pendingCards = new Map();
function readCards(tour) {
  if (!pendingCards.has(tour)) {
    pendingCards.set(tour, getJson(`${SITE}/${tour}/scoreboard`)
      .then(json => { S.cardFails[tour] = 0; S.cards.set(tour, {at: Date.now(), json}); return S.cards.get(tour); })
      .catch(error => {
        // The same backoff and Retry-After as the boards, so a failing ESPN isn't asked
        // for this large reply every time a scorecard is tapped.
        const n = S.cardFails[tour] = (S.cardFails[tour] || 0) + 1;
        let wait = BACKOFF[Math.min(n, BACKOFF.length) - 1];
        if (error.status === 429 || error.status === 503) wait = retryAfter(error.retry) ?? 15 * MIN;
        S.cardRetryAt[tour] = Date.now() + wait;
        throw error;
      })
      .finally(() => pendingCards.delete(tour)));
  }
  return pendingCards.get(tour);
}
dashledge.onCommand('card', async (args = {}) => {
  const tour = TOURS[args.tour] ? args.tour : '';
  const player = id(args.player);
  if (!tour || !player) throw new Error('Not a player');
  const now = Date.now();
  for (const [t, c] of S.cards) if (now - c.at > CARD_KEEP) S.cards.delete(t);
  const board = S.boards[tour];
  const live = ['live', 'between', 'suspended'].includes(board?.event?.phase);
  let cached = S.cards.get(tour);
  if (!cached || now - cached.at >= (live ? MIN : 30 * MIN)) {
    if ((S.cardRetryAt[tour] || 0) > now) {
      if (!cached) throw new Error('The scores service isn’t answering; try again in a few minutes');
    } else {
      try { cached = await readCards(tour); } catch (error) { if (!cached) throw error; }
    }
  }
  const card = normalizeCard(cached.json, player, board?.event?.id || '');
  if (!card) throw new Error('No scorecard for this player yet');
  // The card belongs to the shown event only; another week's scoreboard isn't it.
  if (board?.event?.id && card.event && card.event !== board.event.id) throw new Error('No scorecard for this event yet');
  return card;
});

restore();
publish();
