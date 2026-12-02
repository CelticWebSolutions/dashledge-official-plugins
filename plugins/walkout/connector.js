// Walkout's connector: ESPN's free MMA scoreboards for the UFC and the PFL, normalized into
// Walkout's own fight-card shape, and each fighter's tale of the tape for the bouts a view
// shows it for.
//
// ESPN's MMA scoreboard gives one event: its bouts ("competitions") in card order, the main
// event last. It doesn't say which bouts are prelims, so the card's segments come from the
// distinct start times of its bouts. A finished bout's method is in its play-by-play
// `details` ("Unofficial Winner Kotko"), and a decision's judges' totals in each fighter's
// `linescores`.

const LEAGUES = {ufc: 'UFC', pfl: 'PFL'};

// ── Adapter ─────────────────────────────────────────────────────────────────────────
const text = (value, max = 80) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const num = value => (value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value));
const id = value => (/^\d{1,12}$/.test(String(value ?? '')) ? String(value) : '');
const time = value => { const ms = Date.parse(value || ''); return Number.isFinite(ms) ? ms : null; };
const STATES = new Set(['pre', 'in', 'post']);
const stateOf = status => (STATES.has(status?.type?.state) ? status.type.state : 'pre');

// The country's three-letter code from ESPN's flag URL, for the flag image route.
const flagOf = href => (typeof href === 'string' && /^https:\/\/a\.espncdn\.com\/i\/teamlogos\/countries\/500\/([a-z]{2,4})\.png$/.exec(href)?.[1]) || '';

// Each judge's total for one fighter, in judge order; null when there are none.
function cardsOf(competitor) {
  const judges = competitor?.linescores?.[0]?.linescores;
  if (!Array.isArray(judges) || !judges.length) return null;
  const totals = judges.slice(0, 5).map(j => num(j.value));
  return totals.every(v => v != null) ? totals : null;
}

const METHODS = [
  [/^(kotko|ko\/?tko|t?ko)\b/, 'ko', 'KO/TKO'],
  [/^sub/, 'sub', 'Submission'],
  [/^dec/, 'dec', 'Decision'],
  [/^(dq|disq)/, 'dq', 'DQ'],
  [/^(nc|no contest)/, 'nc', 'No contest'],
  [/^draw/, 'draw', 'Draw'],
];

// A finished bout's method: {kind, label, detail?}. `kind` is ko, sub, dec, dq, nc, draw or
// other; a decision's detail is Unanimous, Split or Majority, from the judges' cards.
function methodOf(comp, fighters) {
  if (stateOf(comp.status) !== 'post') return null;
  const said = (comp.details || []).map(d => text(d?.type?.text, 60)).find(t => /^Unofficial Winner\b/i.test(t));
  const word = said ? said.replace(/^Unofficial Winner\s*/i, '').toLowerCase() : '';
  let [, kind, label] = METHODS.find(([re]) => re.test(word)) || [null, word ? 'other' : '', word ? said.replace(/^Unofficial Winner\s*/i, '') : ''];
  const winner = fighters.findIndex(f => f.winner);
  const [a, b] = fighters.map(f => f.cards);
  if (!kind) {
    // No method named: a scored bout without a winner is a draw; anything else is no result.
    if (winner >= 0) [kind, label] = a && b ? ['dec', 'Decision'] : ['other', 'Final'];
    else [kind, label] = a && b ? ['draw', 'Draw'] : ['nc', 'No contest'];
  }
  const method = {kind, label};
  if ((kind === 'dec' || kind === 'draw') && a && b && a.length === b.length) {
    const votes = a.map((v, i) => Math.sign(v - b[i]));
    if (kind === 'dec' && winner >= 0) {
      const w = winner === 0 ? 1 : -1;
      const for_ = votes.filter(v => v === w).length, against = votes.filter(v => v === -w).length;
      method.detail = for_ === votes.length ? 'Unanimous' : against ? 'Split' : 'Majority';
    } else if (kind === 'draw') {
      const even = votes.filter(v => v === 0).length;
      method.detail = even === votes.length ? 'Unanimous' : even === 1 && votes.length === 3 && votes.includes(1) && votes.includes(-1) ? 'Split' : 'Majority';
    }
  }
  return method;
}

function fighterOf(c) {
  const a = c.athlete || {};
  const name = text(a.displayName || a.fullName, 60) || 'TBA';
  const parts = name.split(/\s+/);
  return {
    id: id(c.id),
    name,
    first: parts.length > 1 ? parts[0] : '',
    last: parts.length > 1 ? parts.slice(1).join(' ') : name,
    short: text(a.shortName, 40) || name,
    record: text((c.records || []).find(r => r?.type === 'total' || r?.name === 'overall')?.summary, 16),
    country: text(a.flag?.alt, 40),
    flag: flagOf(a.flag?.href),
    winner: c.winner === true,
    cards: cardsOf(c),
  };
}

const SEGMENTS = {1: ['Main card'], 2: ['Prelims', 'Main card'], 3: ['Early prelims', 'Prelims', 'Main card']};

// One ESPN scoreboard event as a Walkout card.
function normalizeCard(event, league) {
  const comps = (Array.isArray(event?.competitions) ? event.competitions : []).filter(c => Array.isArray(c?.competitors) && c.competitors.length === 2);
  if (!id(event?.id) || !comps.length) return null;
  // Segments from distinct start times, latest = main card; more than three fold into the first.
  const times = [...new Set(comps.map(c => time(c.date || c.startDate)).filter(v => v != null))].sort((x, y) => x - y);
  const names = SEGMENTS[Math.min(times.length, 3)] || SEGMENTS[1];
  const segmentOf = t => {
    const i = times.indexOf(t);
    if (i < 0) return 'Main card';
    return names[Math.max(0, names.length - (times.length - i))];
  };
  const bouts = comps.map((c, i) => {
    const fighters = [...c.competitors].sort((x, y) => (num(x.order) ?? 0) - (num(y.order) ?? 0)).slice(0, 2).map(fighterOf);
    const start = time(c.date || c.startDate);
    const state = stateOf(c.status);
    return {
      id: `${league}:${id(c.id) || i}`,
      order: i,
      segment: segmentOf(start),
      billing: i === comps.length - 1 ? 'main' : i === comps.length - 2 && comps.length > 2 ? 'co' : '',
      weight: text(c.type?.abbreviation, 40),
      rounds: num(c.format?.regulation?.periods) || 3,
      start,
      state,
      round: state === 'pre' ? 0 : num(c.status?.period) || 0,
      clock: state === 'pre' ? '' : text(c.status?.displayClock, 8).replace(/^-$/, ''),
      method: methodOf(c, fighters),
      fighters,
    };
  });
  const venue = event.venues?.[0] || comps.at(-1).venue || {};
  const name = text(event.name, 120);
  const [promo, ...rest] = name.split(':');
  const states = bouts.map(b => b.state);
  return {
    id: `${league}:${id(event.id)}`,
    event: id(event.id),
    league,
    promotion: LEAGUES[league],
    name,
    series: rest.length ? text(promo, 60) : '',
    title: rest.length ? text(rest.join(':'), 80) : name,
    start: Math.min(...bouts.map(b => b.start).filter(v => v != null)) || time(event.date),
    venue: text(venue.fullName, 80),
    city: [venue.address?.city, venue.address?.state || venue.address?.country].map(v => text(v, 40)).filter(Boolean).join(', '),
    broadcast: text(comps.at(-1).broadcast, 40),
    state: states.includes('in') ? 'in' : states.every(s => s === 'post') ? 'post' : states.includes('post') ? 'in' : 'pre',
    bouts,
  };
}

// The calendar's events as [{event, label, start, end}], oldest first.
function calendarOf(json) {
  const list = json?.leagues?.[0]?.calendar;
  if (!Array.isArray(list)) return [];
  return list.map(e => ({
    event: id(/\/events\/(\d+)/.exec(e?.event?.$ref || '')?.[1]),
    label: text(e?.label, 120),
    start: time(e?.startDate),
    end: time(e?.endDate),
  })).filter(e => e.event && e.start != null).sort((a, b) => a.start - b.start);
}

// ESPN files a card under the US Eastern day its first bout starts, and its calendar gives
// the main card's time: five hours back lands on that day for every card we've seen
// (UFC 334: main card 01:00 UTC on the 15th is the 14th's card).
const easternDay = ms => new Date(ms - 5 * 3600_000).toISOString().slice(0, 10).replace(/-/g, '');

// The figures for a tale of the tape from ESPN's athlete reply, and nothing else.
function normalizeTape(json) {
  const a = json?.athlete;
  if (!a || !id(a.id)) return null;
  const stats = Object.fromEntries((a.statsSummary?.statistics || []).map(s => [s?.name, text(s?.displayValue, 16)]));
  const wins = value => num(String(value || '').split('-')[0]);
  return {
    id: id(a.id),
    nickname: text(a.nickname, 40),
    height: text(a.displayHeight, 12),
    reach: text(a.displayReach, 12),
    weight: text(a.displayWeight, 12),
    age: num(a.age),
    stance: text(a.stance?.text, 20),
    gym: text(a.association?.name, 60),
    country: text(a.citizenship, 40),
    record: text(stats['wins-losses-draws'], 16),
    ko: wins(stats['tkos-tkoLosses']),
    sub: wins(stats['submissions-submissionLosses']),
  };
}

// ── Polling ─────────────────────────────────────────────────────────────────────────
// ESPN is free and unauthenticated, so this is a polite guest: only promotions a view on
// screen asks for, each at most once per interval however many placements show it, with
// jitter, a backoff ladder and Retry-After.
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/mma';
const ATHLETES = 'https://site.api.espn.com/apis/common/v3/sports/mma/athletes';
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const LEASE = 5 * MIN;            // views renew every 2 minutes
const BACKOFF = [1, 2, 5, 10, 15].map(m => m * MIN);
const STAGGER = 2000;
const TAPE_TTL = 7 * DAY;         // height, reach and records barely move between fights
const TAPE_RETRY = HOUR;          // a profile ESPN wouldn't give, asked again this much later
const TAPE_MAX = 64;              // profiles kept
const LAST_RETRY = 6 * HOUR;      // a finished card ESPN couldn't find, looked for again

const S = {leases: new Map(), next: {}, last: {}, lastTried: {}, tape: {}, tapeFailed: {}, errors: {}, fails: {}, timers: {},
  tapeQueue: [], tapeBusy: false, refreshedAt: 0};

function watched(now = Date.now(), field = 'leagues') {
  const out = new Set();
  for (const [lease, value] of S.leases) {
    if (value.until <= now) S.leases.delete(lease);
    else value[field].forEach(key => out.add(key));
  }
  return out;
}

async function getJson(url) {
  const r = await fetch(url, {headers: {Accept: 'application/json'}});
  if (!r.ok) throw Object.assign(new Error(`The scores service answered ${r.status}`), {status: r.status, retry: r.headers.get('retry-after')});
  return r.json();
}

// How long until this promotion's next read, before jitter.
function interval(card, now = Date.now()) {
  if (!card) return 12 * HOUR;                                   // nothing scheduled
  if (card.bouts.some(b => b.state === 'in')) return 30_000;      // a bout is on
  if (card.state === 'post') return 6 * HOUR;                    // results are in; wait for the next card
  const until = card.start - now;
  if (card.state === 'in' || until <= HOUR) return until < -DAY ? 6 * HOUR : 2 * MIN;  // fight night
  if (until <= DAY) return Math.max(2 * MIN, Math.min(15 * MIN, until - HOUR));
  if (until <= 7 * DAY) return Math.min(HOUR, until - DAY + MIN);
  return Math.min(6 * HOUR, until - 7 * DAY + MIN);
}
const jitter = ms => Math.round(ms * (1 + Math.random() * 0.2));

// Retry-After in seconds or as an HTTP date, kept between a minute and six hours.
function retryAfter(value, now = Date.now()) {
  if (!value) return null;
  const seconds = Number(value);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.min(6 * HOUR, Math.max(MIN, ms)) : null;
}

function schedule(key, ms) {
  clearTimeout(S.timers[key]);
  S.timers[key] = setTimeout(() => poll(key), ms);
}

// The promotion's last finished card, once: the scoreboard shows only the next one, so the
// card is read by its day and found by its id.
async function loadLast(key, json, next, now) {
  if (next?.state === 'post') { S.last[key] = next; save('last:' + key, next); return; }
  const done = calendarOf(json).filter(e => e.end != null && e.end < now && e.event !== next?.event).at(-1);
  if (!done || S.last[key]?.event === done.event) return;
  if (S.lastTried[key]?.event === done.event && now - S.lastTried[key].at < LAST_RETRY) return;
  S.lastTried[key] = {event: done.event, at: now};
  const day = easternDay(done.start);
  const before = easternDay(done.start - DAY);
  for (const d of [day, before]) {
    const reply = await getJson(`${SITE}/${key}/scoreboard?dates=${d}`);
    const event = (reply?.events || []).find(e => id(e?.id) === done.event);
    const card = event && normalizeCard(event, key);
    if (card) { S.last[key] = {...card, at: Date.now()}; save('last:' + key, S.last[key]); return; }
  }
}

async function poll(key) {
  S.timers[key] = 0;
  if (!watched().has(key)) { publish(); return; } // nobody is looking: stop until a view asks again
  try {
    const json = await getJson(`${SITE}/${key}/scoreboard`);
    const now = Date.now();
    const card = normalizeCard(json?.events?.[0], key);
    S.next[key] = card ? {...card, at: now} : null;
    S.fails[key] = 0;
    delete S.errors[key];
    save('next:' + key, S.next[key]);
    try { await loadLast(key, json, card, now); } catch (error) { console.warn(`${key} last card: ${error.message}`); }
    publish();
    schedule(key, jitter(interval(card, now)));
  } catch (error) {
    const n = S.fails[key] = (S.fails[key] || 0) + 1;
    let wait = BACKOFF[Math.min(n, BACKOFF.length) - 1];
    if (error.status === 429 || error.status === 503) wait = retryAfter(error.retry) ?? 15 * MIN;
    S.errors[key] = error.status ? `The scores service answered ${error.status}` : 'The scores service didn’t answer';
    console.warn(`${key}: ${error.message}; next try in ${Math.round(wait / 1000)} s`);
    publish();
    schedule(key, wait);
  }
}

// Start any watched promotion that isn't polling: right away when its card is due,
// otherwise when it would have been. New promotions are staggered.
function start() {
  let n = 0;
  const now = Date.now();
  for (const key of watched(now)) {
    if (S.timers[key]) continue;
    const card = S.next[key];
    const due = card?.at ? card.at + interval(card, card.at) - now : 0;
    schedule(key, Math.max(due, 0) + (due > 0 ? 0 : STAGGER * n++));
  }
}

// ── Tale of the tape ────────────────────────────────────────────────────────────────
// Profiles only for fighters a view on screen asks about, one request at a time.
function wantTape(now = Date.now()) {
  for (const fighter of watched(now, 'tape')) {
    const known = S.tape[fighter];
    if (known && now - known.at < TAPE_TTL) { known.seen = now; continue; }
    if (S.tapeFailed[fighter] && now - S.tapeFailed[fighter] < TAPE_RETRY) continue;
    if (!S.tapeQueue.includes(fighter)) S.tapeQueue.push(fighter);
  }
  drainTape();
}

async function drainTape() {
  if (S.tapeBusy) return;
  S.tapeBusy = true;
  try {
    while (S.tapeQueue.length) {
      const fighter = S.tapeQueue.shift();
      if (!watched(Date.now(), 'tape').has(fighter)) continue;
      try {
        const tape = normalizeTape(await getJson(`${ATHLETES}/${fighter}`));
        if (!tape || tape.id !== fighter) throw new Error('no profile in the reply');
        const now = Date.now();
        S.tape[fighter] = {...tape, at: now, seen: now};
        delete S.tapeFailed[fighter];
        keepTape();
        publish();
      } catch (error) {
        S.tapeFailed[fighter] = Date.now();
        console.warn(`tape ${fighter}: ${error.message}`);
      }
      if (S.tapeQueue.length) await new Promise(resolve => setTimeout(resolve, STAGGER));
    }
  } finally { S.tapeBusy = false; }
}

// Keep the profiles seen most recently, and forget any nobody has asked about for a week.
function keepTape(now = Date.now()) {
  const list = Object.values(S.tape).filter(t => now - (t.seen || t.at) < TAPE_TTL).sort((a, b) => (b.seen || 0) - (a.seen || 0)).slice(0, TAPE_MAX);
  S.tape = Object.fromEntries(list.map(t => [t.id, t]));
  save('tape', S.tape);
}

// ── Output and storage ──────────────────────────────────────────────────────────────
function publish() {
  const now = Date.now();
  const leagues = [...watched(now)];
  const wanted = watched(now, 'tape');
  const cards = [], errors = {}, tape = {};
  for (const key of leagues) {
    if (S.errors[key]) errors[key] = S.errors[key];
    if (S.next[key]) cards.push(S.next[key]);
    if (S.last[key] && S.last[key].id !== S.next[key]?.id) cards.push(S.last[key]);
  }
  for (const fighter of wanted) if (S.tape[fighter]) tape[fighter] = S.tape[fighter];
  dashledge.emit({leagues, cards, errors, tape});
}

function save(key, value) {
  try { dashledge.storage.set(key, value ?? null); } catch (error) { console.warn(`storage: ${error.message}`); }
}
function restore() {
  const now = Date.now();
  const card = value => (value && typeof value === 'object' && Array.isArray(value.bouts) && Number.isFinite(value.at) ? value : null);
  for (const key of Object.keys(LEAGUES)) {
    const next = card(dashledge.storage.get('next:' + key)), last = card(dashledge.storage.get('last:' + key));
    // A card read within the day shows at once, marked by its time; an older one would mislead.
    if (next && now - next.at < DAY) S.next[key] = next;
    if (last) S.last[key] = last;
  }
  const tape = dashledge.storage.get('tape');
  if (tape && typeof tape === 'object') for (const [k, t] of Object.entries(tape)) if (id(k) && t?.id === k && Number.isFinite(t.at)) S.tape[k] = t;
}

// ── Commands ────────────────────────────────────────────────────────────────────────
// watch: a view's promotions and the fighters whose tale of the tape it shows, renewed every
// two minutes. The connector serves every placement, and settings reach only views, so this
// is how it learns what to fetch.
dashledge.onCommand('watch', (args = {}) => {
  const lease = text(String(args.id ?? ''), 40);
  if (!lease) throw new Error('watch needs an id');
  const leagues = (Array.isArray(args.leagues) ? args.leagues : []).filter(key => LEAGUES[key]);
  const tape = [...new Set((Array.isArray(args.tape) ? args.tape : []).map(id).filter(Boolean))].slice(0, 8);
  const before = [...watched()].sort().join() + '|' + [...watched(Date.now(), 'tape')].sort().join();
  if (leagues.length) S.leases.set(lease, {leagues, tape, until: Date.now() + LEASE});
  else S.leases.delete(lease);
  start();
  wantTape();
  if ([...watched()].sort().join() + '|' + [...watched(Date.now(), 'tape')].sort().join() !== before) publish();
  return {leagues: [...watched()]};
});

// refresh: the Retry button. Resets the backoff once; at most every 30 seconds.
dashledge.onCommand('refresh', () => {
  const now = Date.now();
  if (now - S.refreshedAt < 30_000) return {ok: false};
  S.refreshedAt = now;
  let n = 0;
  for (const key of watched(now)) { S.fails[key] = 0; schedule(key, STAGGER * n++); }
  return {ok: true};
});

restore();
publish();
