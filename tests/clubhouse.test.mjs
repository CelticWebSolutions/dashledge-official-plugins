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

test('the manifest asks only for ESPN and the settings the plugin uses', () => {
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
