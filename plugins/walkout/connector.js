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
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/mma';
const ATHLETES = 'https://site.api.espn.com/apis/common/v3/sports/mma/athletes';
const MIN = 60_000;
const LEASE = 5 * MIN;

const S = {leases: new Map(), next: {}, last: {}, tape: {}, errors: {}, timers: {}};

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
  if (!r.ok) throw Object.assign(new Error(`ESPN answered ${r.status}`), {status: r.status, retry: r.headers.get('retry-after')});
  return r.json();
}

async function poll(key) {
  S.timers[key] = 0;
  if (!watched().has(key)) { publish(); return; }
  try {
    const json = await getJson(`${SITE}/${key}/scoreboard`);
    const card = normalizeCard(json?.events?.[0], key);
    S.next[key] = card ? {...card, at: Date.now()} : null;
    delete S.errors[key];
    publish();
  } catch (error) {
    S.errors[key] = error.status ? `ESPN answered ${error.status}` : 'ESPN didn’t answer';
    publish();
  }
  S.timers[key] = setTimeout(() => poll(key), 30_000);
}

function start() {
  for (const key of watched()) if (!S.timers[key]) S.timers[key] = setTimeout(() => poll(key), 0);
}

function publish() {
  const leagues = [...watched()];
  const cards = [], errors = {};
  for (const key of leagues) {
    if (S.errors[key]) errors[key] = S.errors[key];
    if (S.next[key]) cards.push(S.next[key]);
    if (S.last[key] && S.last[key].id !== S.next[key]?.id) cards.push(S.last[key]);
  }
  dashledge.emit({leagues, cards, errors});
}

// ── Commands ────────────────────────────────────────────────────────────────────────
dashledge.onCommand('watch', (args = {}) => {
  const lease = text(String(args.id ?? ''), 40);
  if (!lease) throw new Error('watch needs an id');
  const leagues = (Array.isArray(args.leagues) ? args.leagues : []).filter(key => LEAGUES[key]);
  if (leagues.length) S.leases.set(lease, {leagues, tape: [], until: Date.now() + LEASE});
  else S.leases.delete(lease);
  start();
  return {leagues: [...watched()]};
});

dashledge.onCommand('refresh', () => ({ok: true}));

publish();
