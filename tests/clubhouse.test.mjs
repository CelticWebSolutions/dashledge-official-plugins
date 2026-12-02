import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {sample, manifest, pluginDir} from './harness.mjs';

// Recorded ESPN replies (tests/clubhouse/espn, from scripts/clubhouse/record.mjs), taken on
// 1 December 2026: the RSM Classic final (cut, four-way playoff), the Hero World Challenge
// and the Australian Open before round 1, the LPGA and LIV finales and LIV's canceled event.
const espn = name => sample('clubhouse', `espn/${name}.json`);

// The adapter's functions, straight from connector.js: its top-level declarations are the
// context's globals.
function adapter() {
  const context = vm.createContext({
    dashledge: {onCommand() {}, emit() {}, storage: {get() {}, set() {}}},
    setTimeout: () => 0, clearTimeout() {}, console, fetch: async () => { throw new Error('no network'); },
  });
  vm.runInContext(readFileSync(join(pluginDir('clubhouse'), 'connector.js'), 'utf8'), context);
  return context;
}
const A = adapter();
// Values from the connector's own realm, made plain for deepEqual.
const plain = value => JSON.parse(JSON.stringify(value));

test('the manifest asks only for the scores host and the settings the plugin uses', () => {
  const m = manifest('clubhouse');
  assert.equal(m.id, 'plugin.dashledge.clubhouse');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com']);
  assert.deepEqual(m.connector.commands, ['watch', 'refresh', 'card']);
  assert.equal(m.sources, undefined, 'no connection to set up');
  assert.deepEqual(m.settings.find(s => s.id === 'tours').options.map(o => o.value), ['pga', 'lpga', 'liv', 'eur']);
  assert.deepEqual(m.settings.find(s => s.id === 'look').options.map(o => o.value), ['board', 'dusk', 'yardage']);
  assert.ok(m.settings.find(s => s.id === 'follow').dynamic);
  assert.deepEqual(m.images, undefined, 'no images: nothing but text from ESPN');
});

test('a final with a cut and a playoff: positions, to par, rounds and the cut line', () => {
  const {event, players} = A.normalizeLeaderboard(espn('pga-final-leaderboard'), 'pga');
  assert.equal(event.name, 'The RSM Classic');
  assert.equal(event.phase, 'final');
  assert.equal(event.round, 4, 'the playoff is not a fifth round');
  assert.equal(event.playoff, true);
  assert.deepEqual(plain(event.cut), {round: 2, score: -2, count: 66, projected: false});
  assert.equal(event.courses.length, 2);
  assert.equal(event.courses[0].holes.length, 18);
  assert.equal(event.purse, '$7,400,000');
  const [winner, second] = players;
  assert.equal(winner.pos, '1');
  assert.equal(winner.name, 'Marco Penge');
  assert.equal(winner.toPar, -16);
  assert.equal(winner.today, -5, 'round 4 to par, not the playoff');
  assert.deepEqual(plain(winner.rounds.map(r => r.n)), [1, 2, 3, 4]);
  assert.equal(second.pos, 'T2');
  assert.ok(players.every((p, i) => i === 0 || p.sort >= players[i - 1].sort), 'in ESPN’s order');
  const missed = players.filter(p => p.state === 'cut');
  assert.equal(missed.length, 79);
  assert.equal(players.filter(p => p.state === 'wd').length, 2, 'ESPN files withdrawals under STATUS_CUT with WD');
  assert.ok(missed.every(p => p.pos === '' && p.rounds.length === 2));
  assert.equal(players.filter(p => p.state === 'done').length, 66);
  assert.ok(players.some(p => p.backNine), 'back-nine starters are marked');
  assert.match(winner.earnings, /^\$[\d,]+$/);
});

test('before round 1: tee times, the first tee and no cut', () => {
  const {event, players} = A.normalizeLeaderboard(espn('pga-pre-leaderboard'), 'pga');
  assert.equal(event.name, 'Hero World Challenge');
  assert.equal(event.phase, 'pre');
  assert.equal(event.cut, null);
  assert.equal(players.length, 20);
  assert.ok(players.every(p => p.state === 'pre' && p.tee && p.today === null && p.pos === ''));
  assert.equal(event.firstTee, Math.min(...players.map(p => p.tee)));
  assert.ok(event.firstTee > event.start, 'the first tee, not ESPN’s midnight date');
  assert.equal(event.weather.text.length > 0, true);
});

test('the DP World Tour: a 156-player field, back-nine starts and a cut still to come', () => {
  const {event, players} = A.normalizeLeaderboard(espn('eur-pre-leaderboard'), 'eur');
  assert.equal(event.phase, 'pre');
  assert.equal(players.length, 156);
  assert.ok(players.some(p => p.backNine) && players.some(p => !p.backNine));
  assert.deepEqual(plain(event.cut), {round: 2, score: null, count: null, projected: true});
});

test('the LPGA and LIV finales; LIV’s canceled event has nobody on it', () => {
  const lpga = A.normalizeLeaderboard(espn('lpga-final-leaderboard'), 'lpga');
  assert.equal(lpga.event.phase, 'final');
  assert.equal(lpga.players[0].name, 'Jeeno Thitikul');
  assert.equal(lpga.players[0].toPar, -24);
  const liv = A.normalizeLeaderboard(espn('liv-final-leaderboard'), 'liv');
  assert.equal(liv.event.name, 'LIV Golf Indianapolis');
  assert.equal(liv.players.length, 57);
  assert.equal(liv.event.cut, null);
  const canceled = A.normalizeLeaderboard(espn('liv-canceled-leaderboard'), 'liv');
  assert.equal(canceled.event.phase, 'canceled');
  assert.equal(canceled.players.length, 0);
});

test('calendars give the next event; LIV and the LPGA have none after their finales', () => {
  const pga = A.normalizeCalendar(espn('pga-scoreboard'));
  assert.ok(pga.length > 40);
  const after = t => pga.find(c => c.start > t);
  assert.equal(after(Date.UTC(2026, 11, 1)).name, 'Hero World Challenge');
  const now = Date.UTC(2026, 11, 1);
  assert.equal(A.normalizeCalendar(espn('liv-scoreboard')).filter(c => c.start > now).length, 0);
  assert.equal(A.normalizeCalendar(espn('lpga-scoreboard')).filter(c => c.start > now).length, 0);
  assert.ok(A.normalizeCalendar(espn('eur-scoreboard')).some(c => c.start > now));
});

test('a scorecard: every hole of every round, with ESPN’s score against par', () => {
  const lb = A.normalizeLeaderboard(espn('pga-final-leaderboard'), 'pga');
  const who = lb.players.find(p => p.name === 'Michael Thorbjornsen');
  const card = A.normalizeCard(espn('pga-final-scoreboard'), who.id);
  assert.equal(card.name, 'Michael Thorbjornsen');
  assert.deepEqual(plain(card.rounds.map(r => r.strokes)), [64, 69, 66, 67]);
  for (const r of card.rounds) {
    assert.equal(r.holes.length, 18);
    assert.equal(r.holes.reduce((s, h) => s + h.strokes, 0), r.strokes);
    assert.equal(r.holes.reduce((s, h) => s + h.rel, 0), r.toPar, `round ${r.n} marks add up`);
  }
  assert.equal(A.normalizeCard(espn('pga-final-scoreboard'), '999999999'), null);
});

test('strange replies never throw', () => {
  for (const bad of [null, {}, {events: []}, {events: [{}]}, {events: [{competitions: [{competitors: [null, {}, {id: 'x'}]}]}]}]) {
    const out = A.normalizeLeaderboard(bad, 'pga');
    assert.ok(Array.isArray(out.players));
  }
  assert.equal(A.normalizeCalendar({leagues: [{calendar: 'no'}]}).length, 0);
  assert.equal(A.normalizeCard({}, '1'), null);
});

// ── The connector, run the way Dashledge runs it ────────────────────────────────────
import {loadConnector} from './harness.mjs';

const START = Date.UTC(2026, 11, 1, 18); // Tuesday 1 December 2026, 18:00 UTC
const MIN = 60_000, HOUR = 60 * MIN;
const tourOf = url => /league=(\w+)/.exec(url)?.[1] || /\/golf\/(\w+)\/scoreboard/.exec(url)?.[1];

// Routes requests to recorded replies. `leaderboard(tour, n)` may vary by request count.
function espnRoutes({leaderboard = tour => espn(`${tour}-${tour === 'pga' ? 'pre' : tour === 'eur' ? 'pre' : 'final'}-leaderboard`), scoreboard = tour => espn(`${tour}-scoreboard`)} = {}) {
  const n = {};
  return url => {
    const tour = tourOf(url);
    if (url.includes('/golf/leaderboard?')) {
      n[tour] = (n[tour] || 0) + 1;
      const reply = leaderboard(tour, n[tour] - 1);
      return reply?.status ? reply : {json: reply};
    }
    if (url.includes('/scoreboard')) return {json: scoreboard(tour)};
    return {status: 404};
  };
}
const load = (options = {}) => loadConnector('clubhouse', {start: START, random: () => 0, ...options});
const watch = (c, tours = ['pga'], follow = [], id = 'view-1') => c.command('watch', {id, tours, follow});
const boards = c => c.requests.filter(r => r.url.includes('/golf/leaderboard?'));
// Time passing with the view on screen: it renews its lease every minute.
async function keep(c, ms, tours = ['pga']) {
  for (let left = ms; left > 0; left -= MIN) { await c.advance(Math.min(MIN, left)); await watch(c, tours); }
}

// A live reply built from the recorded Hero field: the event under way, the first two
// groups out on the course. Only for the polling clock; t10 records a real live round.
function liveFrom(json, {onCourse = 4} = {}) {
  const copy = structuredClone(json);
  const comp = copy.events[0].competitions[0];
  comp.status = {period: 1, type: {name: 'STATUS_IN_PROGRESS', state: 'in', completed: false, description: 'In Progress'}};
  comp.competitors.slice(0, onCourse).forEach((p, i) => {
    p.status = {...p.status, thru: 5 + i, type: {name: 'STATUS_IN_PROGRESS', state: 'in', completed: false}};
  });
  return copy;
}

test('nothing is asked for until a view watches, and only the tours it watches', async () => {
  const c = load({respond: espnRoutes()});
  await c.advance(10 * MIN);
  assert.equal(c.requests.length, 0);
  assert.deepEqual(c.last(), {tours: [], boards: {}, errors: {}, updated: 0, names: {}});
  await watch(c, ['pga', 'eur']);
  await c.advance(5000);
  assert.deepEqual(boards(c).map(r => tourOf(r.url)).sort(), ['eur', 'pga']);
  const data = c.last();
  assert.equal(data.boards.pga.event.name, 'Hero World Challenge');
  assert.equal(data.boards.eur.players.length, 156);
  assert.equal(data.boards.pga.next, null, 'an upcoming event needs no calendar');
  assert.ok(!c.requests.some(r => r.url.includes('/scoreboard')));
});

test('before an event: every six hours, hourly in the last day, each minute from the first tee', async () => {
  const c = load({respond: espnRoutes()});
  await watch(c);
  await c.advance(1000);
  await keep(c, 6 * HOUR - 2 * MIN);
  assert.equal(boards(c).length, 1);
  await keep(c, 2 * MIN);
  assert.equal(boards(c).length, 2, 'six hours later');
  // The first tee is Thursday 3 December, 15:51 UTC.
  const firstTee = Date.UTC(2026, 11, 3, 15, 51);
  await keep(c, firstTee - c.clock.now - 20 * MIN);
  const before = boards(c).length;
  assert.ok(before <= 2 + 4 + 24, `few requests before the last hour (${before})`);
  await keep(c, 30 * MIN);
  assert.ok(boards(c).length - before >= 14, 'each minute once the first tee is near');
});

test('while anyone is on the course: every 30 seconds, with up to 20 % jitter', async () => {
  const live = liveFrom(espn('pga-pre-leaderboard'));
  const c = load({respond: espnRoutes({leaderboard: () => live})});
  await watch(c);
  await c.advance(1000);
  assert.equal(c.last().boards.pga.event.phase, 'live');
  await c.advance(30_000);
  assert.equal(boards(c).length, 2);
  const j = load({respond: espnRoutes({leaderboard: () => live}), random: () => 0.999});
  await watch(j);
  await j.advance(1000);
  await j.advance(30_000);
  assert.equal(boards(j).length, 1, 'jitter waits longer');
  await j.advance(6000);
  assert.equal(boards(j).length, 2);
});

test('overnight between rounds: back at the next round’s first tee, at most two hours apart', async () => {
  const between = liveFrom(espn('pga-pre-leaderboard'), {onCourse: 0});
  const c = load({respond: espnRoutes({leaderboard: () => between})});
  await watch(c);
  await c.advance(1000);
  const data = c.last().boards.pga;
  assert.equal(data.event.phase, 'between');
  assert.ok(data.event.nextTee > START);
  await keep(c, 2 * HOUR - 2 * MIN);
  assert.equal(boards(c).length, 1, 'not every 30 seconds');
  await keep(c, 3 * MIN);
  assert.equal(boards(c).length, 2, 'at most two hours apart');
});

test('after a final: the calendar names the next event; polling slows to twice a day', async () => {
  const c = load({respond: espnRoutes({leaderboard: () => espn('pga-final-leaderboard')})});
  await watch(c);
  await c.advance(1000);
  const b = c.last().boards.pga;
  assert.equal(b.event.phase, 'final');
  assert.equal(b.next.name, 'Hero World Challenge');
  assert.equal(c.requests.filter(r => r.url.endsWith('/golf/pga/scoreboard')).length, 1);
  await keep(c, 12 * HOUR - 2 * MIN);
  assert.equal(boards(c).length, 1, 'Hero starts in more than 36 hours');
  await keep(c, 3 * MIN);
  assert.equal(boards(c).length, 2);
});

test('a season that’s over: LIV has no next event', async () => {
  const c = load({respond: espnRoutes({leaderboard: () => espn('liv-canceled-leaderboard')})});
  await watch(c, ['liv']);
  await c.advance(1000);
  const b = c.last().boards.liv;
  assert.equal(b.event.phase, 'canceled');
  assert.equal(b.next, null);
});

test('a failure backs off 1, 2, 5 minutes, honours Retry-After, and Retry resets it', async () => {
  const replies = [{status: 500}, {status: 502}, {status: 429, headers: {'retry-after': '600'}}];
  const c = load({respond: espnRoutes({leaderboard: (tour, n) => replies[n] || espn('pga-pre-leaderboard')})});
  await watch(c);
  await c.advance(1000);
  assert.equal(c.last().errors.pga, 'The scores service answered 500');
  assert.equal(c.last().boards.pga, undefined);
  await keep(c, MIN);
  assert.equal(boards(c).length, 2, 'a minute later');
  await keep(c, 2 * MIN);
  assert.equal(boards(c).length, 3, 'two minutes later');
  await keep(c, 9 * MIN);
  assert.equal(boards(c).length, 3, 'Retry-After asked for ten minutes');
  assert.deepEqual(await c.command('refresh'), {ok: true});
  await c.advance(1000);
  assert.equal(boards(c).length, 4);
  assert.equal(c.last().errors.pga, undefined);
  assert.equal(c.last().boards.pga.event.name, 'Hero World Challenge');
  assert.deepEqual(await c.command('refresh'), {ok: false}, 'at most every 30 seconds');
});

test('a restart shows the last board at once and polls only when it’s due', async () => {
  const storage = {};
  const first = load({storage, respond: espnRoutes()});
  await watch(first);
  await first.advance(1000);
  const again = load({storage, start: START + HOUR, respond: espnRoutes()});
  await watch(again);
  assert.equal(again.last().boards.pga.event.name, 'Hero World Challenge');
  await again.advance(1000);
  assert.equal(boards(again).length, 0, 'not due for five more hours');
  const stale = load({storage, start: START + 13 * HOUR, respond: espnRoutes()});
  await watch(stale);
  assert.equal(stale.last().boards.pga, undefined, 'too old to show');
});

test('a lease that isn’t renewed stops the polling', async () => {
  const live = liveFrom(espn('pga-pre-leaderboard'));
  const c = load({respond: espnRoutes({leaderboard: () => live})});
  await watch(c);
  await c.advance(1000);
  await c.advance(3 * MIN);
  const n = boards(c).length;
  await c.advance(10 * MIN);
  assert.equal(boards(c).length, n, 'no view, no requests');
  assert.deepEqual(c.last().tours, []);
});

test('followed players come back with their names, even in a week they don’t play', async () => {
  const storage = {};
  const c = load({storage, respond: espnRoutes({leaderboard: () => espn('pga-final-leaderboard')})});
  await watch(c);
  await c.advance(1000);
  const who = c.last().boards.pga.players.find(p => p.name === 'Keegan Bradley');
  const d = load({storage, start: START + 20 * HOUR, respond: espnRoutes({leaderboard: () => espn('lpga-final-leaderboard')})});
  await watch(d, ['lpga'], [who.id]);
  assert.equal(d.last().names[who.id], 'Keegan Bradley');
});

test('card: one scoreboard read serves every scorecard for a while', async () => {
  const c = load({respond: espnRoutes({leaderboard: () => espn('pga-final-leaderboard'), scoreboard: () => espn('pga-final-scoreboard')})});
  await watch(c);
  await c.advance(1000);
  const players = c.last().boards.pga.players;
  const a = await c.command('card', {tour: 'pga', player: players[0].id});
  const b = await c.command('card', {tour: 'pga', player: players[3].id});
  assert.equal(a.name, 'Marco Penge');
  assert.equal(b.rounds.length, 4);
  assert.equal(c.requests.filter(r => r.url.endsWith('/golf/pga/scoreboard')).length, 1, 'the calendar read is reused');
  await assert.rejects(c.command('card', {tour: 'pga', player: '../x'}), /Not a player/);
  await assert.rejects(c.command('card', {tour: 'nope', player: '1'}), /Not a player/);
});

test('all four tours fit in storage and in one update', async () => {
  const c = load({respond: espnRoutes({leaderboard: tour => espn({pga: 'pga-final-leaderboard', lpga: 'lpga-final-leaderboard', liv: 'liv-final-leaderboard', eur: 'eur-pre-leaderboard'}[tour])})});
  await watch(c, ['pga', 'lpga', 'liv', 'eur']);
  await c.advance(10_000);
  assert.deepEqual(c.logs.filter(l => /storage/.test(l.text)), []);
  const stored = Object.values(c.storage).reduce((s, v) => s + v.length, 0);
  const emitted = JSON.stringify(c.last()).length;
  assert.ok(stored < 600_000, `stored ${stored} bytes`);
  assert.ok(emitted < 500_000, `emitted ${emitted} bytes`);
  assert.equal(Object.keys(c.last().boards).length, 4);
});

test('a week with two events: the primary one leads, and scorecards come from the right one', () => {
  const json = espn('eur-pre-leaderboard');
  assert.equal(json.events.length, 2, 'the Australian Open and the Nedbank Golf Challenge');
  json.events.reverse(); // the co-sanctioned event first
  const {event} = A.normalizeLeaderboard(json, 'eur');
  assert.equal(event.name, 'Capital.com Australian Open');
  const board = espn('pga-final-scoreboard');
  const thor = board.events[0].competitions[0].competitors.find(p => p.athlete.displayName === 'Michael Thorbjornsen');
  const decoy = structuredClone(board.events[0]);
  decoy.id = '1';
  decoy.competitions[0].competitors = [{...structuredClone(thor), linescores: []}];
  board.events.unshift(decoy);
  const card = A.normalizeCard(board, thor.id, '401850981');
  assert.equal(card.event, '401850981');
  assert.equal(card.rounds.length, 4);
});

test('a failing scoreboard read backs off too: no second ask inside Retry-After', async () => {
  let n = 0;
  const c = load({respond: url => {
    if (url.includes('/golf/leaderboard?')) return {json: espn('pga-pre-leaderboard')};
    n++;
    return {status: 429, headers: {'retry-after': '600'}};
  }});
  await watch(c);
  await c.advance(1000);
  const id = c.last().boards.pga.players[0].id;
  await assert.rejects(c.command('card', {tour: 'pga', player: id}), /429/);
  await keep(c, 9 * MIN);
  await assert.rejects(c.command('card', {tour: 'pga', player: id}), /try again/);
  assert.equal(n, 1, 'ESPN asked once');
  await keep(c, 2 * MIN);
  await assert.rejects(c.command('card', {tour: 'pga', player: id}));
  assert.equal(n, 2, 'asked again after ten minutes');
});

test('a tour nobody watches is let go from memory, and shows again from storage', async () => {
  const storage = {};
  const c = load({storage, respond: espnRoutes()});
  await watch(c);
  await c.advance(1000);
  await c.advance(7 * HOUR); // the lease lapsed; the next poll finds nobody
  assert.deepEqual(c.last().boards, {});
  await watch(c);
  assert.equal(c.last().boards.pga.event.name, 'Hero World Challenge', 'from storage at once');
});

test('no user-facing text names the data source; only its host does', () => {
  const m = manifest('clubhouse');
  const strings = [m.title, m.description, ...m.settings.flatMap(s => [s.label, s.help, ...(s.options || []).map(o => o.label)])].filter(Boolean);
  for (const s of strings) assert.doesNotMatch(s, /espn/i, s);
  const readme = readFileSync(join(pluginDir('clubhouse'), 'README.md'), 'utf8');
  for (const line of readme.split('\n').filter(l => /espn/i.test(l))) assert.match(line, /site\.api\.espn\.com/, line);
  for (const file of ['connector.js', 'view/view.js', 'view/scorecard.js', 'view/model.js']) {
    const code = readFileSync(join(pluginDir('clubhouse'), file), 'utf8').split('\n').filter(l => !/^\s*\/\//.test(l)).map(l => l.replace(/\/\/.*$/, ''));
    for (const line of code) {
      for (const literal of line.match(/(['`])(?:(?!\1).)*\1/g) || []) assert.doesNotMatch(literal.replace(/https:\/\/site\.api\.espn\.com[^'`]*/, ''), /espn/i, `${file}: ${literal}`);
    }
  }
});
