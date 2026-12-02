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
function normalizeLeaderboard(json, tour) {
  const e = Array.isArray(json?.events) ? json.events[0] : null;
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
function normalizeCard(json, playerId) {
  const e = json?.events?.[0];
  const p = (e?.competitions?.[0]?.competitors || []).find(c => id(c?.id) === playerId);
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
