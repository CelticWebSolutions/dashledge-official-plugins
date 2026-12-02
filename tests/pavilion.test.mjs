import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {sample, manifest, pluginDir} from './harness.mjs';

// Recorded ESPN replies (tests/pavilion/espn, from scripts/pavilion/record.mjs), recorded on
// 2 December 2026 at about 03:50 UTC: England's tour of Australia, the Quaid-e-Azam Trophy and
// The Hundred of August 2026.
const NOW = Date.UTC(2026, 11, 2, 3, 50);
const file = name => sample('pavilion', `espn/${name}.json`);

// The adapter's pure functions, run in a context of their own like Dashledge runs the connector.
function adapter() {
  const context = vm.createContext({dashledge: {onCommand() {}, emit() {}, storage: {get() {}, set() {}}}, console, Date, setTimeout, clearTimeout});
  vm.runInContext(readFileSync(`${pluginDir('pavilion')}/connector.js`, 'utf8'), context);
  // Its const helpers too, which a context's globals don't carry.
  return Object.assign(context, vm.runInContext('({text, badge})', context));
}
const A = adapter();
const summary = (name, now = NOW) => A.normalizeSummary(file(name), now);
// Values from the connector's context, as plain objects of this one.
const plain = value => JSON.parse(JSON.stringify(value));

test('the manifest asks for the hosts, images and settings the plugin uses', () => {
  const m = manifest('pavilion');
  assert.equal(m.id, 'plugin.dashledge.pavilion');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com', 'https://a.espncdn.com']);
  assert.deepEqual(m.images, ['https://a.espncdn.com/i/teamlogos/cricket/500/*.png']);
  assert.ok(!m.permissions.includes('media'), 'ESPN has no cricket clips, so no media grant');
  assert.equal(m.sources, undefined, 'no connection to set up');
  assert.deepEqual(m.settings.find(s => s.id === 'competitions').options.map(o => o.value), ['tests', 'odis', 't20is', 'women', 'ipl', 'bbl', 'hundred', 'county', 'franchise']);
  const teams = m.settings.find(s => s.id === 'teams');
  assert.ok(teams.dynamic && teams.type === 'multi');
});

test('the score panel keeps the chosen kinds of cricket and leaves out the rest', () => {
  const today = A.normalizePanel(file('scorepanel'));
  const t20i = today.find(m => m.competition === 't20is');
  assert.equal(t20i.series.name, 'England tour of Australia');
  assert.equal(t20i.format.label, 'T20I');
  assert.match(t20i.id, /^24273:\d+$/);
  assert.deepEqual(plain(t20i.teams.map(t => t.name)), ['Australia', 'England']);
  assert.equal(t20i.state, 'pre');
  assert.ok(today.some(m => m.competition === 'franchise' && /International League T20/.test(m.series.name)));
  // Domestic first-class and the Nepal Under-19s are on ESPN's panel but in no competition.
  assert.ok(!today.some(m => /Quaid-e-Azam|Under-19/.test(m.series.name)));
  const later = A.normalizePanel(file('scorepanel-20261215'));
  assert.ok(later.some(m => m.competition === 'bbl'));
  assert.ok(later.some(m => m.competition === 'women' && m.format.women));
  assert.ok(later.some(m => m.competition === 'odis'));
  assert.ok(!later.some(m => /Street/.test(m.series.name)));
});

test('a score line splits into the score, overs, limit and target', () => {
  assert.deepEqual({...A.scoreParts('93/3 (8.5/16 ov, target 93)')}, {score: '93/3', overs: '8.5', limit: 16, target: 93});
  assert.deepEqual({...A.scoreParts('123 & 373 (72.4 ov)')}, {score: '123 & 373', overs: '72.4', limit: null, target: null});
  assert.deepEqual({...A.scoreParts('564/7d')}, {score: '564/7d', overs: '', limit: null, target: null});
  assert.equal(A.ballsOf('49.1'), 295);
  assert.equal(A.ballsOf('18', 5), 90);
});

test('a live chase on the panel says what is needed from how many balls', () => {
  const panel = file('scorepanel-20261215');
  const event = structuredClone(panel.scores.find(s => s.leagues[0].id === '8044').events[0]);
  event.status.type.state = 'in';
  const [bat, bowl] = event.competitions[0].competitors;
  bowl.score = '181/7'; bowl.linescores = [{isBatting: true, isCurrent: 0}];
  bat.score = '140/5 (16.2/20 ov, target 182)'; bat.linescores = [{isBatting: true, isCurrent: 1}];
  const m = A.panelMatch(event, panel.scores.find(s => s.leagues[0].id === '8044').leagues[0]);
  assert.deepEqual({...m.chase}, {target: 182, runs: 42, balls: 22, bpo: 6, rrr: 11.45});
});

test('a T20I result has both innings, the per-over runs, the series and player of the match', () => {
  const s = summary('summary-1528709-t20i-result');
  assert.equal(s.state, 'post');
  assert.equal(s.status, 'England won by 7 runs');
  assert.equal(s.series, 'England led the 5-match series 3-1');
  assert.equal(s.potm, 'Mitchell Marsh');
  const [eng, aus] = s.teams;
  assert.equal(eng.name, 'England');
  assert.equal(eng.winner, true);
  assert.deepEqual([eng.innings[0].runs, eng.innings[0].wkts, eng.innings[0].overs], [181, 7, '20']);
  assert.equal(aus.innings[0].target, 182);
  assert.equal(aus.innings[0].perOver.length, 20);
  assert.equal(aus.innings[0].perOver.reduce((n, o) => n + o.w, 0), 7, 'each wicket on its over');
  assert.equal(s.chase, null, 'no chase once it is over');
});

test('a DLS result keeps the revised limit and ESPN’s wording', () => {
  const s = summary('summary-1528708-t20i-dls');
  assert.equal(s.status, 'England won by 7 wkts (43b rem) (DLS)');
  assert.equal(s.teams[1].innings[0].overLimit, 16);
});

test('The Hundred counts in fives to a hundred balls', () => {
  const s = summary('summary-1521255-hundred-result');
  assert.equal(s.format.kind, 'hundred');
  const chase = s.teams[1].innings[0];
  assert.deepEqual([chase.bpo, chase.ballLimit, chase.balls], [5, 100, 90]);
});

test('a first-class match at stumps: day, the not-out batters and the close of play', () => {
  const s = summary('summary-1561034-fc-stumps');
  assert.equal(s.state, 'in');
  assert.deepEqual(plain({...s.multi, closes: s.multi.closes.length}), {day: 1, days: 4, stumps: true, session: '', closes: 1});
  assert.deepEqual(plain(s.batters.map(b => [b.name, b.runs, b.balls])), [['Mohammad Rizwan', 73, 116], ['Najab Khan', 29, 73]]);
  assert.equal(s.battingTeam, 1);
  // Once day 2 has begun (05:00 UTC, the first day's hour), it is no longer stumps.
  const day2 = summary('summary-1561034-fc-stumps', Date.UTC(2026, 11, 2, 5, 30));
  assert.deepEqual([day2.multi.day, day2.multi.stumps], [2, false]);
});

test('an innings win keeps both innings, the declaration and decoded text', () => {
  const s = summary('summary-1561030-fc-innings-win');
  assert.equal(s.status, 'KR Blues won by an inns & 68 runs', 'the entity is decoded');
  assert.deepEqual(plain(s.teams[0].innings.map(i => i.runs)), [123, 373]);
  assert.equal(s.teams[1].innings[0].declared, true);
  assert.equal(s.multi.day, 4);
  assert.equal(s.batters.length, 0, 'nobody is at the crease after the match');
});

test('markup and entities never reach the view', () => {
  assert.equal(A.text('<b>nicks him off!</b> &amp; gone'), 'nicks him off! & gone');
  assert.equal(A.text('Rockets won by 6 wkts &#40;10b rem&#41;'), 'Rockets won by 6 wkts (10b rem)');
  assert.equal(A.badge('https://evil.example/i/teamlogos/cricket/500/1.png'), '');
});

test('a strange reply is skipped, not fatal', () => {
  assert.deepEqual([...A.normalizePanel({scores: [{leagues: [{id: '8048'}], events: [{id: '1'}, null, {competitions: [{}]}]}]})], []);
  assert.throws(() => A.normalizeSummary({}), /not a match summary/);
});
