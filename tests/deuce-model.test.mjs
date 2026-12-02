import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, sample} from './harness.mjs';

const {DeuceModel: M} = loadViewScript('deuce', 'view/model.js');
const file = name => sample('deuce', `espn/${name}.json`);
const START = Date.UTC(2026, 11, 2, 3, 30);

// What the connector emits for these replies at this time, as a view receives it.
async function raw(boards, start = START, tours = ['atp', 'wta']) {
  const c = loadConnector('deuce', {start, random: () => 0, respond: url => {
    const pick = boards[url.match(/\/tennis\/(atp|wta)\//)?.[1]];
    if (!pick) return {status: 404};
    const json = typeof pick === 'function' ? pick() : file(pick);
    return json.status ? json : {json};
  }});
  await c.command('watch', {id: 'v', tours});
  await c.advance(5000);
  return c.last();
}
// The US Open on 2 September with a few of the day's matches turned live.
function usoLive() {
  const json = file('atp-20260903');
  const comps = json.events[0].groupings.flatMap(g => g.competitions.map(c => ({c, slug: g.grouping.slug})));
  const pick = (court) => comps.find(({c, slug}) => slug === 'mens-singles' && c.venue?.court === court && c.date.startsWith('2026-09-02T1')).c;
  for (const c of [pick('Arthur Ashe Stadium'), pick('Court 12'), pick('Stadium 17')]) {
    c.status = {type: {name: 'STATUS_IN_PROGRESS', state: 'in', completed: false, shortDetail: 'In Progress'}};
    c.competitors.forEach(x => { x.linescores = x.linescores.slice(0, 2); x.winner = false; });
  }
  return json;
}
const AT = Date.UTC(2026, 8, 2, 20);

test('a US Open day: the tournament, its hard court, the round and the order of play', async () => {
  const data = await raw({atp: 'atp-20260903'}, AT, ['atp']);
  const v = M.build(data, {tours: ['atp']}, AT);
  assert.equal(v.state, 'today');
  assert.equal(v.event.name, 'US Open');
  assert.equal(v.event.major, true);
  assert.equal(v.surface, 'hard');
  assert.match(v.event.stage, /^Round [23]$/, 'the round most matches play, not ESPN’s calendar day');
  assert.equal(v.courts[0].name, 'Arthur Ashe Stadium');
  assert.ok(v.results.length > 5);
  assert.ok(v.upcoming.every(m => m.phase === 'pre'));
  assert.ok(v.results.every(m => m.kind === 'singles'), 'doubles off by default');
  assert.equal(v.hero, null);
});

test('the hero is a followed player’s live match, else the show court’s, else the closest', async () => {
  const data = await raw({atp: usoLive}, AT, ['atp']);
  const atp = {tours: ['atp']};
  const v = M.build(data, atp, AT);
  assert.equal(v.state, 'live');
  assert.equal(v.live.length, 3);
  assert.equal(v.hero.court, 'Arthur Ashe Stadium');
  const other = v.live.find(m => m.court === 'Court 12');
  const fan = M.build(data, {...atp, follow: [other.sides[1].id]}, AT);
  assert.equal(fan.hero.id, other.id);
  assert.equal(fan.following[0].state, 'live');
  assert.equal(fan.following[0].court, 'Court 12');
  const pinned = M.build(data, atp, AT, v.live.find(m => m.court === 'Stadium 17').id);
  assert.equal(pinned.hero.court, 'Stadium 17');
  const cells = M.rows(v.hero);
  assert.equal(cells[0].sets.at(-1).current, true);
  assert.equal(cells[0].point, null, 'no point score unless ESPN sends one');
  assert.equal(cells.some(r => r.serving), false);
});

test('scores read as tennis writes them, with ret. and w/o', async () => {
  const data = await raw({atp: 'atp-20260705'}, Date.UTC(2026, 6, 12, 20), ['atp']);
  const final = data.matches.find(m => m.round === 'Final' && m.kind === 'singles' && m.tour === 'ATP');
  assert.equal(M.scoreLine(final), '6-7(7) 7-6(2) 6-3 6-4');
  assert.equal(M.statusOf(final), 'Final');
  assert.equal(M.statusOf({phase: 'ret'}), 'ret.');
  assert.equal(M.statusOf({phase: 'wo'}), 'w/o');
  const won = M.rows(final)[final.winner];
  assert.equal(won.winner, true);
  assert.deepEqual(won.sets.map(s => s.won), [false, true, true, true]);
});

test('between events: the next tournament, how many days off, the defending champion', async () => {
  const v = M.build(await raw({atp: 'atp-now'}, START, ['atp']), {tours: ['atp']}, START);
  assert.equal(v.state, 'between');
  assert.equal(v.next.name, 'Next Gen ATP Finals');
  assert.equal(v.next.days, 6);
  assert.equal(v.next.surface, 'indoor');
  assert.equal(v.surface, 'indoor');
  assert.ok(v.next.champions.length >= 1);
});

test('loading, nothing chosen, failing with nothing to show, and stale', async () => {
  assert.equal(M.build(null, {}).state, 'loading');
  assert.equal(M.build({tours: [], matches: [], events: []}, {}).state, 'loading', 'tours not polled yet');
  assert.equal(M.build({}, {tours: []}).state, 'choose');
  const failed = M.build({tours: ['atp', 'wta'], matches: [], events: [], errors: {wta: 'The scores service answered 500'}, updated: 0}, {}, START);
  assert.equal(failed.state, 'error');
  assert.equal(failed.error, 'The scores service answered 500');
  const data = await raw({atp: 'atp-now', wta: 'wta-now'});
  assert.equal(M.build(data, {}, START + 60_000).stale, false);
  assert.equal(M.build(data, {}, START + 4 * 3600_000).stale, true);
  assert.equal(M.build({...data, errors: {wta: 'The scores service didn’t answer'}}, {}, START + 60_000).stale, true);
});

test('followed only, doubles, results and the court colour are each placement’s choice', async () => {
  const data = await raw({atp: 'atp-now', wta: 'wta-now'});
  const all = M.build(data, {}, START);
  const one = all.results[0].sides[0].id;
  const mine = M.build(data, {follow: [one], followOnly: true}, START);
  assert.ok(mine.results.length >= 1 && mine.results.every(m => m.sides.some(s => s.id === one)));
  assert.equal(mine.hidden, true);
  const nobody = M.build(data, {follow: ['0000'], followOnly: true}, START);
  assert.equal(nobody.state, 'empty', 'says nobody you follow plays, rather than the next tournament');
  assert.equal(nobody.hidden, true);
  assert.ok(M.build(data, {doubles: true}, START).courts.some(c => [...c.next, ...c.done].some(m => m.kind === 'doubles')));
  assert.equal(M.build(data, {results: false}, START).results.length, 0);
  assert.equal(all.surface, all.event.name === 'Quito Open' ? 'clay' : 'indoor', 'the lead tournament’s court');
  assert.equal(M.build(data, {court: 'grass'}, START).surface, 'grass');
  assert.equal(M.build(data, {tours: ['atp']}, START).state, 'between');
});

test('Players to follow offers 64 at most, seeds first, and keeps those already followed', async () => {
  const data = await raw({atp: 'atp-20260903'}, AT, ['atp']);
  const last = data.players.at(-1);
  const options = M.followOptions(data.players, [last.id]);
  assert.ok(options.length <= 64);
  assert.equal(options[0].value, last.id);
  assert.match(options[1].detail, /seed 1$/);
});
