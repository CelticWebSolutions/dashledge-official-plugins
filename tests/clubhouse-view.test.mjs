import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {sample, pluginDir, loadViewScript} from './harness.mjs';

const M = loadViewScript('clubhouse', 'view/model.js').ClubhouseModel;
const plain = v => JSON.parse(JSON.stringify(v));
// Boards built by the connector's own adapter from the recorded replies.
const ctx = vm.createContext({dashledge: {onCommand() {}, emit() {}, storage: {get() {}, set() {}}}, setTimeout: () => 0, clearTimeout() {}, console});
vm.runInContext(readFileSync(join(pluginDir('clubhouse'), 'connector.js'), 'utf8'), ctx);
const board = (file, tour) => ({...plain(ctx.normalizeLeaderboard(sample('clubhouse', `espn/${file}.json`), tour)), at: 0});
const final = board('pga-final-leaderboard', 'pga');
const pre = board('pga-pre-leaderboard', 'pga');
const eur = board('eur-pre-leaderboard', 'eur');
const TZ = 'America/New_York';

test('to par is written with a true minus, E for even and a dash for nothing', () => {
  assert.equal(M.par(-4), '−4');
  assert.equal(M.par(0), 'E');
  assert.equal(M.par(3), '+3');
  assert.equal(M.par(null), '–');
  assert.equal(M.parClass(-1), 'under');
  assert.equal(M.parClass(0), 'even');
  assert.equal(M.parClass(2), 'over');
});

test('Thru: tee time before the round, F after, the reason a player is out, * from the 10th', () => {
  const back = final.players.find(p => p.backNine && p.state === 'done');
  assert.equal(M.thru(back, TZ), 'F*');
  assert.equal(M.thru(final.players[0], TZ), 'F');
  assert.equal(M.thru(final.players.find(p => p.state === 'cut'), TZ), 'CUT');
  assert.equal(M.thru(final.players.find(p => p.state === 'wd'), TZ), 'WD');
  const scheffler = pre.players.find(p => p.name === 'Scottie Scheffler');
  assert.equal(M.thru(scheffler, TZ), '12:08 PM');
  assert.equal(M.thru({state: 'on', thru: 12, backNine: true}, TZ), '12*');
  assert.match(M.thru(eur.players.find(p => p.backNine), TZ), /\*$/);
});

test('the cut line sits after the last player who made it, and takes a row', () => {
  const all = M.rows(final, 200);
  const at = all.findIndex(r => r.cut);
  assert.equal(at, 66);
  assert.equal(all[at].label, 'Cut −2');
  assert.equal(all.length, 67, 'missed cuts and withdrawals stay off the board');
  const top = M.rows(final, 12);
  assert.equal(top.length, 12);
  assert.ok(top.every(r => r.player));
  assert.deepEqual(plain(M.cutSummary(final)), {big: '−2', cls: 'under', title: 'Cut after round 2', detail: '66 made it · 79 went home'});
});

test('a projected cut falls between the scores either side of it', () => {
  const b = structuredClone(final);
  b.event.phase = 'live';
  b.event.cut = {round: 2, score: -12, count: null, projected: true};
  b.players.forEach(p => { if (p.state === 'cut') p.state = 'on'; });
  const r = M.rows(b, 20);
  const at = r.findIndex(x => x.cut);
  assert.equal(r[at].label, 'Projected cut −12');
  assert.ok(r[at - 1].player.toPar <= -12 && r[at + 1].player.toPar > -12);
  assert.match(M.cutSummary(b).detail, /^9 inside the line/);
});

test('no cut, or one not set yet, is said plainly', () => {
  assert.deepEqual(plain(M.cutSummary(pre)), {big: '—', title: 'No cut', detail: '20 players, all 4 rounds'});
  assert.equal(M.cutSummary(eur).title, 'Cut after round 2');
  assert.equal(M.rows(eur, 10).some(r => r.cut), false);
});

test('status lines and the winner', () => {
  assert.equal(M.status(final.event, TZ), 'Final · Playoff');
  assert.equal(M.winner(final).name, 'Marco Penge');
  assert.equal(M.status(pre.event, TZ), 'Round 1 · Thu 10:51 AM');
  assert.equal(M.status({phase: 'live', round: 2}), 'Round 2 · Live');
  assert.equal(M.status({phase: 'suspended', round: 3}), 'Round 3 · Suspended');
  assert.equal(M.dates(pre.event), 'Dec 3 – 6');
  assert.equal(M.dates(final.event), 'Nov 19 – 23', 'a Monday finish');
});

test('the tour that leads: one tapped, else golf on the course, else the soonest start', () => {
  const live = structuredClone(eur); live.event.phase = 'live';
  assert.equal(M.pickTour({pga: pre, eur: live}, ['pga', 'eur']), 'eur');
  assert.equal(M.pickTour({pga: pre, eur}, ['pga', 'eur']), 'eur', 'the Australian Open tees off first');
  assert.equal(M.pickTour({pga: pre, eur}, ['pga', 'eur'], 'pga'), 'pga');
  assert.equal(M.pickTour({pga: final, eur}, ['pga', 'eur']), 'eur', 'upcoming before finished');
  assert.equal(M.pickTour({}, ['pga']), '');
});

test('following: picked IDs and typed names, with who isn’t in the field', () => {
  const thor = final.players.find(p => p.name === 'Michael Thorbjornsen');
  const f = M.following({pga: final}, ['pga'], [thor.id, '123'], 'keegan bradley, Tiger Woods, højgaard', {123: 'Scottie Scheffler'});
  assert.deepEqual(plain(f.map(x => [x.name, Boolean(x.player)])), [
    ['Michael Thorbjornsen', true], ['Scottie Scheffler', false], ['Keegan Bradley', true], ['Tiger Woods', false], ['Rasmus Højgaard', true],
  ]);
  assert.equal(M.followSet(f).size, 3);
});

test('setting choices: leaders of each tour in turn, at most 64', () => {
  const c = M.choices({pga: final, eur}, ['pga', 'eur']);
  assert.equal(c.length, 64);
  assert.equal(c[0].label, 'Marco Penge');
  assert.equal(c[0].detail, 'PGA Tour · 1 · −16');
  assert.equal(c[1].detail, 'DP World Tour');
  assert.ok(c.every(x => /^\d+$/.test(x.value)));
});

test('tee groups before a round, by time and starting hole', () => {
  const g = M.teeGroups(pre);
  assert.equal(g.length, 10);
  assert.ok(g.every(x => x.players.length === 2));
  const e = M.teeGroups(eur);
  assert.ok(e.some(x => x.backNine) && e.some(x => !x.backNine));
  assert.equal(e.reduce((s, x) => s + x.players.length, 0), 156);
});

test('view states: empty, loading, error, ready and stale', () => {
  const now = Date.UTC(2026, 11, 1, 18);
  assert.equal(M.viewState(null, [], now), 'empty');
  assert.equal(M.viewState(null, ['pga'], now), 'loading');
  assert.equal(M.viewState({boards: {}, errors: {pga: 'The scores service answered 500'}}, ['pga'], now), 'error');
  assert.equal(M.viewState({boards: {pga: {...pre, at: now - HOUR()}}}, ['pga'], now), 'ready');
  assert.equal(M.viewState({boards: {pga: {...pre, at: now - 14 * HOUR()}}}, ['pga'], now), 'stale');
  const live = structuredClone(pre); live.event.phase = 'live'; live.at = now - 6 * 60_000;
  assert.equal(M.viewState({boards: {pga: live}}, ['pga'], now), 'stale', 'live scores go stale fast');
});
function HOUR() { return 3_600_000; }

test('countdowns, hole marks and layouts', () => {
  const now = 0;
  assert.deepEqual(plain(M.until(2.4 * 86_400_000, now)), {n: 2, unit: 'days'});
  assert.deepEqual(plain(M.until(5 * 3_600_000, now)), {n: 5, unit: 'hours'});
  assert.deepEqual(plain(M.until(60_000, now)), {n: 1, unit: 'minute'});
  assert.deepEqual([-2, -1, 0, 1, 2, null].map(M.holeMark), ['eagle', 'birdie', '', 'bogey', 'double', '']);
  // Frames in Edge pixels: a reference frame is 4/3 bigger than its CSS size.
  const edge = (w, h) => M.layout(w * 4 / 3, h * 4 / 3);
  assert.equal(M.layout(2560, 720), 'edge');
  assert.equal(edge(1266, 540), 'wide');
  assert.equal(edge(631, 540), 'tile');
  assert.equal(edge(631, 263), 'strip');
  assert.equal(edge(373, 263), 'strip');
});

test('calendar countdowns count whole days', () => {
  const now = new Date(2026, 11, 1, 13).getTime(); // 1 December, local afternoon
  assert.deepEqual(plain(M.daysUntil(Date.UTC(2026, 11, 3, 5), now)), {n: 2, unit: 'days'});
  assert.deepEqual(plain(M.daysUntil(Date.UTC(2026, 11, 2, 5), now)), {n: 1, unit: 'tomorrow'});
  assert.deepEqual(plain(M.daysUntil(Date.UTC(2026, 11, 1, 5), now)), {n: 0, unit: 'now'});
});

test('scorecard marks match ESPN’s per-hole scores', () => {
  const thor = final.players.find(p => p.name === 'Michael Thorbjornsen');
  const card = plain(ctx.normalizeCard(sample('clubhouse', 'espn/pga-final-scoreboard.json'), thor.id));
  const r4 = card.rounds.find(r => r.n === 4);
  const marks = r4.holes.map(x => M.holeMark(x.rel));
  assert.equal(marks.filter(m => m === 'birdie').length, 3);
  assert.equal(marks.filter(m => m === 'bogey' || m === 'double' || m === 'eagle').length, 0, 'a clean 67');
  const r1 = card.rounds.find(r => r.n === 1);
  const score = r1.holes.reduce((s, x) => s + ({eagle: -2, birdie: -1, bogey: 1, double: 2}[M.holeMark(x.rel)] || 0), 0);
  assert.equal(score, r1.toPar, 'round 1’s marks add up to its score to par');
});
