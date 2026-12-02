import test from 'node:test';
import assert from 'node:assert/strict';
import {loadViewScript, loadConnector, sample} from './harness.mjs';

// The view's pure logic (plugins/pavilion/view/model.js), fed by the connector running on the
// recorded replies, as Dashledge would.
const {PavilionModel: M} = loadViewScript('pavilion', 'view/model.js');
const NOW = Date.UTC(2026, 11, 2, 3, 50);
const file = name => sample('pavilion', `espn/${name}.json`);
const plain = v => JSON.parse(JSON.stringify(v));

async function raw({competitions = ['tests', 'odis', 't20is', 'franchise'], featured = [], panel = () => file('scorepanel'), summaries = {}} = {}) {
  const c = loadConnector('pavilion', {start: NOW, random: () => 0, respond: url => {
    if (url.endsWith('/scorepanel')) return {json: panel()};
    const event = /event=(\d+)/.exec(url)?.[1];
    if (summaries[event]) return {json: file(summaries[event])};
    return {json: {scores: []}};
  }});
  await c.command('watch', {id: 'v', competitions, featured});
  await c.advance(1000);
  return c.last();
}
const settings = (extra = {}) => ({competitions: ['tests', 'odis', 't20is', 'franchise'], teams: [], followedOnly: false, finals: true, ...extra});

test('a placement shows its own competitions and marks the teams it follows', async () => {
  const view = M.shown(await raw(), settings({competitions: ['franchise'], teams: ['2']}));
  assert.ok(view.matches.length && view.matches.every(m => m.competition === 'franchise'));
  const all = M.shown(await raw(), settings({teams: ['2']}));
  assert.ok(all.matches.find(m => m.series.name === 'England tour of Australia').teams.find(t => t.id === '2').fav);
  const only = M.shown(await raw(), settings({teams: ['2'], followedOnly: true}));
  assert.equal(only.matches.length, 1);
  assert.equal(only.hidByFollow, true);
  assert.equal(M.stateOf(M.shown(await raw(), settings({teams: ['999'], followedOnly: true})), NOW), 'none-followed');
});

test('the board: a followed team live, else the closest chase, else a result, else the next start', () => {
  const base = {format: {kind: 't20'}, teams: [{id: '1'}, {id: '2'}]};
  const m = (id, state, extra = {}) => ({...base, id, state, ...extra});
  const list = [m('a', 'pre', {start: 5}), m('b', 'post', {start: 3}), m('c', 'in', {chase: {balls: 40}}), m('d', 'in', {chase: {balls: 12}}),
    m('e', 'in', {teams: [{id: '9', fav: true}, {id: '2'}]})];
  assert.equal(M.featured(list).id, 'e');
  assert.equal(M.featured(list.slice(0, 4)).id, 'd');
  assert.equal(M.featured(list.slice(0, 2)).id, 'b');
  assert.equal(M.featured(list.slice(0, 1)).id, 'a');
  assert.equal(M.featured(list, 'a').id, 'a', 'a match the user tapped stays on the board');
  assert.deepEqual(plain(M.ledger(list, ['e']).map(x => x.id)), ['c', 'd', 'b', 'a']);
});

test('what fits: whole pieces leave as the frame shrinks, the same for every look', () => {
  assert.deepEqual(plain(M.layout(1920, 540)), {size: 'edge', board: true, card: true, ledger: true}, 'the whole Edge in reference px');
  assert.deepEqual(plain(M.layout(1266, 540)), {size: 'wide', board: true, card: false, ledger: true});
  assert.deepEqual(plain(M.layout(631, 540)), {size: 'tile', board: true, card: false, ledger: false});
  assert.equal(M.layout(631, 263).size, 'strip');
  assert.equal(M.layout(373, 263).size, 'line');
  assert.equal(M.layout.length, 2, 'the layout depends on the size alone, never on the look');
});

test('cricket wording: innings, overs, the chase, the day and the lead', () => {
  assert.equal(M.inningsList({innings: [{runs: 123, wkts: 10}, {runs: 373, wkts: 10}]}), '123 & 373');
  assert.equal(M.inningsText({runs: 564, wkts: 7, declared: true}), '564/7d');
  assert.equal(M.oversText('20.0'), '20');
  assert.equal(M.needText({runs: 41, balls: 26, bpo: 6}, 't20'), 'Need 41 from 26 balls');
  assert.equal(M.needText({runs: 1, balls: 1, bpo: 6}, 't20'), 'Need 1 from 1 ball');
  assert.equal(M.needText({runs: 180, balls: 200, bpo: 6}, 'odi'), 'Need 180 from 33.2 overs');
  assert.equal(M.needText({runs: 60, balls: 150, bpo: 5}, 'hundred'), 'Need 60 from 150 balls', 'The Hundred is always in balls');
  assert.equal(M.rateText(10.9444), '10.94');
  assert.equal(M.dayText({day: 1, days: 4, stumps: true}), 'Day 1 of 4 · Stumps');
  assert.equal(M.dayText({day: 3, days: 5, session: 'tea'}), 'Day 3 of 5 · Tea');
  assert.equal(M.leadText([{short: 'KRBLS', innings: [{runs: 123}]}, {short: 'PRB', innings: [{runs: 182}]}], 1), 'PRB lead by 59');
  assert.equal(M.leadText([{short: 'A', innings: [{runs: 300}]}, {short: 'B', innings: [{runs: 182}]}], 1), 'B trail by 118');
});

test('the board joins the panel’s line with the summary’s detail', async () => {
  const data = await raw({competitions: ['t20is'], featured: ['24273:1528710'], summaries: {1528710: 'summary-1528709-t20i-result'}});
  const view = M.shown(data, settings({competitions: ['t20is']}));
  const b = M.board(view.matches.find(m => m.id === '24273:1528710'), view.details);
  assert.equal(b.detail.potm, 'Mitchell Marsh');
  assert.equal(b.teams[0].name, 'Australia', 'the panel’s names stay');
  assert.ok(Array.isArray(b.teams[0].innings));
});

test('loading, empty, unavailable and stale are told apart', async () => {
  assert.equal(M.stateOf(null, NOW), 'loading');
  assert.equal(M.stateOf({matches: [], ready: false, error: ''}, NOW), 'loading');
  assert.equal(M.stateOf({matches: [], ready: true, error: ''}, NOW), 'empty');
  assert.equal(M.stateOf({matches: [], ready: false, error: 'The scores service answered 500'}, NOW), 'unavailable');
  const view = M.shown(await raw(), settings());
  assert.equal(M.stateOf(view, NOW + 1000), 'ok');
  assert.equal(M.stateOf(view, NOW + 2 * 3600_000), 'stale');
  assert.equal(M.stateOf({...view, error: 'The scores service answered 500'}, NOW), 'stale', 'old scores with a failing ESPN');
});

test('a Test resting overnight is neither stale nor ahead of play elsewhere', () => {
  const base = {format: {kind: 'test'}, teams: [{id: '1'}, {id: '2'}], competition: 'tests'};
  const rest = {...base, id: 'r', state: 'in', resting: true};
  const t20 = {...base, id: 'p', state: 'in', format: {kind: 't20'}};
  const view = {matches: [rest], ready: true, error: '', updated: NOW};
  assert.equal(M.stateOf(view, NOW + 40 * 60_000), 'ok', 'a quiet night is not stale');
  assert.equal(M.featured([rest, t20]).id, 'p');
  assert.equal(M.featured([rest]).id, 'r');
});
