import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, sample} from './harness.mjs';

const M = loadViewScript('siren', 'view/model.js').SirenModel;
// Objects from the view's realm, as plain ones for deepEqual.
const plain = v => JSON.parse(JSON.stringify(v));
const file = name => sample('siren', `espn/${name}.json`);
// The recorded Round 19, through the connector, as a view receives it.
async function round19() {
  const c = loadConnector('siren', {start: Date.UTC(2026, 6, 20, 2), random: () => 0, respond: url => {
    const u = new URL(url);
    if (u.pathname.endsWith('/scoreboard')) return {json: file('round-19')};
    if (u.pathname.endsWith('/summary')) return {json: file(`summary-${u.searchParams.get('event')}`)};
    if (u.pathname.endsWith('/standings')) return {json: file('standings')};
    if (u.pathname.endsWith('/teams')) return {json: file('teams')};
    return {status: 404};
  }});
  await c.command('watch', {id: 'v'});
  await c.advance(1000);
  return c.last();
}
const team = (pts, g, b, id = 'x') => ({id, pts, g, b});
const match = (over = {}) => ({id: '1', state: 'in', phase: 'live', quarter: 3, clock: '14:38', start: 0, home: team(45, 7, 3, 'h'), away: team(43, 6, 7, 'a'), ...over});

test('scores read as goals.behinds (total), and wait for the goals when only points are known', () => {
  assert.equal(M.scoreText(team(45, 7, 3)), '7.3 (45)');
  assert.equal(M.scoreText(team(51, null, null)), '51');
  assert.equal(M.scoreText(team(null, null, null)), '');
  assert.equal(M.gb(team(45, 7, 3)), '7.3');
  assert.deepEqual(plain(M.margin(match())), {leader: 'home', by: 2});
  assert.deepEqual(plain(M.margin(match({away: team(45, 6, 9)}))), {leader: null, by: 0});
  assert.deepEqual(plain(M.cumulative({q: [{g: 3, b: 0}, {g: 3, b: 2}, {g: 1, b: 1}]}).map(x => x.pts)), [18, 38, 45]);
});

test('status words: the quarter and clock, the breaks, full time and a kick-off', () => {
  assert.deepEqual(plain(M.status(match())), {cls: 'live', line1: 'Q3', line2: '14:38'});
  assert.equal(M.status(match({phase: 'half', quarter: 2})).line1, 'Half');
  assert.equal(M.status(match({phase: 'break', quarter: 3})).line1, '3 qtr');
  assert.equal(M.status(match({state: 'post', phase: 'final'})).cls, 'ft');
  assert.equal(M.phaseWords(match()), '3rd quarter');
  assert.equal(M.phaseWords(match({phase: 'break', quarter: 1})), 'Quarter time');
  const now = Date.UTC(2026, 6, 18, 2);
  assert.equal(M.status({state: 'pre', phase: 'pre', start: now + 3_600_000}, now).line1, 'Today');
});

test('the board picks a followed club in play, then the closest live match, then a followed club', async () => {
  const data = await round19();
  const now = Date.UTC(2026, 6, 20, 2);
  const live = [match({id: 'a', home: team(80, 12, 8, 'h1'), away: team(40, 6, 4, 'a1')}), match({id: 'b', home: team(50, 7, 8, 'h2'), away: team(48, 7, 6, 'a2')})];
  assert.equal(M.featured(live, [], now).id, 'b', 'the closest margin');
  assert.equal(M.featured(live, ['a1'], now).id, 'a', 'your club first');
  const coll = data.matches.find(m => m.home.abbr === 'COLL');
  assert.equal(M.featured(data.matches, [coll.home.id], now).id, coll.id, 'a finished round: your club’s match');
  assert.equal(M.featured(data.matches, [], now).id, data.matches.at(-1).id, 'else the last to finish');
  assert.equal(M.shown(data.matches, {follow: [coll.home.id], followOnly: true}).length, 1);
  assert.equal(M.shown(data.matches, {follow: [], followOnly: true}).length, 9, 'no clubs picked: everything');
});

test('the ladder draws its lines under 6th and 10th and marks followed clubs', async () => {
  const data = await round19();
  const rows = M.ladder(data.ladder, [data.ladder.rows[8].id]);
  assert.deepEqual(rows.filter(r => r.cut).map(r => [r.rank, r.cut]), [[6, 'finals'], [10, 'wildcard']]);
  assert.equal(rows[8].me, true);
  assert.equal(rows[0].pctText, '137.2');
});

test('the worm steps to every score and ends on the margin', async () => {
  const data = await round19();
  const pies = data.matches.find(m => m.home.abbr === 'COLL');
  const w = M.worm(pies, 400, 100);
  assert.equal(w.last, 21);
  assert.ok(w.d.startsWith('M0 50.0'));
  assert.ok(w.d.endsWith('H400.0'), 'a finished match runs the full width');
  assert.equal(w.goals.length, 14 + 10);
  assert.deepEqual(plain(w.quarters), [100, 200, 300]);
  const live = M.worm({...pies, state: 'in', quarter: 2, clock: '15:00', worm: pies.worm.filter(p => p[0] < 2)}, 400, 100);
  assert.ok(+live.d.split('H').at(-1) <= 200, 'a live worm stops at the clock');
});

test('smaller placements drop whole pieces, ladder first', () => {
  assert.equal(M.tier(2560, 720), 'edge');
  assert.equal(M.tier(1266, 540), 'wide');
  assert.equal(M.tier(631, 540), 'tall');
  assert.equal(M.tier(631, 263), 'strip');
  assert.equal(M.tier(373, 263), 'tiny');
  assert.deepEqual(plain(M.pieces('edge')), {ladder: true, fixtures: true, quarters: true, worm: true, nicknames: true, crests: true});
  assert.equal(M.pieces('edge', false).ladder, false);
  assert.equal(M.pieces('wide').ladder, false);
  assert.equal(M.pieces('strip').fixtures, false);
  assert.equal(M.pieces('tiny').crests, false);
});

test('the off-season counts whole days, and old data is stale', () => {
  const now = Date.UTC(2026, 11, 1, 22);
  assert.equal(M.daysTo(Date.parse('2027-03-17T08:30Z'), now), 106);
  assert.equal(M.stale({updated: now - 5 * 60_000, matches: [match()]}, now), true);
  assert.equal(M.stale({updated: now - 5 * 60_000, matches: []}, now), false);
});

test('finals carry their own names', () => {
  assert.equal(M.finalName('QF1'), 'Qualifying Final 1');
  assert.equal(M.finalName('WC2'), 'Wildcard Final 2');
  assert.equal(M.finalName('GF'), 'Grand Final');
  assert.equal(M.finalName(''), '');
  assert.equal(M.title({code: 'EF2', round: 'Qualifying & Elimination Finals'}), 'Elimination Final 2');
  assert.equal(M.title({code: '', round: 'Round 19'}), 'Round 19');
});

test('the view has no network of its own and no gradients', async () => {
  const {readFileSync} = await import('node:fs');
  const dir = new URL('../plugins/siren/view/', import.meta.url);
  for (const f of ['view.js', 'detail.js', 'model.js']) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    assert.doesNotMatch(src, /\bfetch\(|XMLHttpRequest|WebSocket|EventSource/, f);
  }
  assert.doesNotMatch(readFileSync(new URL('style.css', dir), 'utf8'), /gradient\(/, 'flat surfaces only');
});
