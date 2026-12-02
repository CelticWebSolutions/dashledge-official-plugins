import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, sample, manifest} from './harness.mjs';

// Recorded ESPN replies (tests/walkout/espn, from scripts/walkout/record.mjs), recorded on
// 1 December 2026: each promotion's next card (UFC Fight Night 5 December, PFL Lyon
// 19 December) and finished cards (UFC 21 November, UFC 334 on 14 November, PFL Dubai
// 14 November). The test clock starts at 22:00 UTC on 1 December.
const START = Date.UTC(2026, 11, 1, 22);
const MIN = 60_000, HOUR = 60 * MIN;
const file = name => sample('walkout', `espn/${name}.json`);
const leagueOf = url => /\/mma\/(ufc|pfl)\//.exec(url)?.[1];
const athleteOf = url => /\/athletes\/(\d+)/.exec(url)?.[1];
const dateOf = url => /[?&]dates=(\d{8})/.exec(url)?.[1];
const FINISHED = {ufc: ['20261121', '20261114'], pfl: ['20261114']};

// Routes requests to recorded replies. `boards[league]` replaces that league's current
// scoreboard: a reply object, a function of the request count, or {status}.
function espn(boards = {}) {
  const count = {};
  return url => {
    const league = leagueOf(url);
    if (url.includes('/scoreboard')) {
      const day = dateOf(url);
      if (day) return FINISHED[league]?.includes(day) ? {json: file(`${league}-scoreboard-${day}`)} : {json: {...file(`${league}-scoreboard`), events: []}};
      count[league] = (count[league] || 0) + 1;
      const reply = typeof boards[league] === 'function' ? boards[league](count[league]) : boards[league] ?? file(`${league}-scoreboard`);
      return reply?.status ? reply : {json: reply};
    }
    const athlete = athleteOf(url);
    if (athlete) { try { return {json: file(`athlete-${athlete}`)}; } catch { return {status: 404}; } }
    return {status: 404};
  };
}
const load = (options = {}) => loadConnector('walkout', {start: START, random: () => 0, ...options});
const watch = (c, leagues = ['ufc'], extra = {}) => c.command('watch', {id: 'view-1', leagues, ...extra});
const cardOf = (data, id) => data.cards.find(c => c.id === id);

test('the manifest asks only for ESPN and the routes the view shows', () => {
  const m = manifest('walkout');
  assert.equal(m.id, 'plugin.dashledge.walkout');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com', 'https://a.espncdn.com']);
  assert.deepEqual(m.connector.commands, ['watch', 'refresh']);
  assert.equal(m.sources, undefined, 'nothing to connect');
  assert.deepEqual(m.settings.find(s => s.id === 'leagues').options.map(o => o.value), ['ufc', 'pfl']);
  assert.equal(m.settings.find(s => s.id === 'spoilers').default, false);
  for (const route of m.images) assert.match(route, /^https:\/\/a\.espncdn\.com\/i\/(headshots\/mma\/players\/full|teamlogos\/countries\/500)\/\*\.png$/);
});

test('the next UFC card: bouts in order, segments from start times, billing, records and flags', async () => {
  const c = load({respond: espn()});
  await watch(c);
  await c.advance(1000);
  const card = cardOf(c.last(), 'ufc:600062700');
  assert.equal(card.promotion, 'UFC');
  assert.equal(card.series, 'UFC Fight Night');
  assert.equal(card.title, 'Adesanya vs Magomedov');
  assert.equal(card.state, 'pre');
  assert.equal(card.venue, 'ANB Arena');
  assert.equal(card.city, 'Riyadh, Saudi Arabia');
  assert.equal(card.broadcast, 'Paramount+');
  assert.equal(card.start, Date.UTC(2026, 11, 5, 15), 'the first bout, not the main card');
  assert.equal(card.bouts.length, 14);
  assert.deepEqual(card.bouts.map(b => b.segment[0]).join(''), 'PPPPPPPPMMMMMM');
  const main = card.bouts.at(-1);
  assert.equal(main.billing, 'main');
  assert.equal(card.bouts.at(-2).billing, 'co');
  assert.equal(main.weight, 'Middleweight');
  assert.equal(main.rounds, 5);
  assert.equal(main.state, 'pre');
  assert.equal(main.round, 0);
  assert.equal(main.clock, '');
  assert.equal(main.method, null);
  const [red, blue] = main.fighters;
  assert.deepEqual([red.name, red.first, red.last, red.record, red.country, red.flag], ['Israel Adesanya', 'Israel', 'Adesanya', '24-6-0', 'Nigeria', 'ngr']);
  assert.equal(blue.name, 'Shara Magomedov');
  assert.equal(red.id, '4285679');
});

test('a finished card: winners, methods with round and time, and judges’ cards', async () => {
  const c = load({respond: espn({ufc: file('ufc-scoreboard-20261121')})});
  await watch(c);
  await c.advance(1000);
  const card = cardOf(c.last(), 'ufc:600061665');
  assert.equal(card.state, 'post');
  const main = card.bouts.at(-1);
  assert.deepEqual(main.method, {kind: 'ko', label: 'KO/TKO'});
  assert.equal(main.round, 2);
  assert.equal(main.clock, '4:58');
  assert.equal(main.fighters.find(f => f.winner).name, 'Navajo Stirling');
  const sub = card.bouts.find(b => b.method.kind === 'sub');
  assert.equal(sub.method.label, 'Submission');
  assert.equal(sub.fighters.find(f => f.winner).name, 'Amir Albazi');
  const split = card.bouts.find(b => b.fighters.some(f => f.name === 'Santiago Luna'));
  assert.deepEqual(split.method, {kind: 'dec', label: 'Decision', detail: 'Split'});
  assert.equal(split.fighters.find(f => f.winner).name, 'Santiago Luna');
  const unanimous = card.bouts.filter(b => b.method.detail === 'Unanimous');
  assert.equal(unanimous.length, 7);
  for (const b of unanimous) {
    const [w, l] = [b.fighters.find(f => f.winner), b.fighters.find(f => !f.winner)];
    assert.equal(w.cards.length, 3);
    w.cards.forEach((v, i) => assert.ok(v > l.cards[i]));
  }
  for (const b of card.bouts) assert.ok(b.fighters.filter(f => f.winner).length === 1, b.id);
});

test('UFC 334 has early prelims, prelims and a main card', async () => {
  const c = load({respond: espn({ufc: file('ufc-scoreboard-20261114')})});
  await watch(c);
  await c.advance(1000);
  const card = c.last().cards[0];
  assert.equal(card.title, 'Gane vs. Hokit');
  const segments = [...new Set(card.bouts.map(b => b.segment))];
  assert.deepEqual(segments, ['Early prelims', 'Prelims', 'Main card']);
});

test('a card whose bouts share one start time is all main card', async () => {
  const json = file('ufc-scoreboard');
  for (const comp of json.events[0].competitions) comp.date = '2026-12-05T18:00Z';
  const c = load({respond: espn({ufc: json})});
  await watch(c);
  await c.advance(1000);
  const card = c.last().cards[0];
  assert.ok(card.bouts.every(b => b.segment === 'Main card'));
  assert.equal(card.bouts.at(-1).billing, 'main');
});

// Results the recordings don't have, written the way ESPN writes the ones they do.
function finished(word, winner, cards) {
  const json = file('ufc-scoreboard-20261121');
  const comp = json.events[0].competitions.at(-1);
  comp.details = word ? [{type: {text: `Unofficial Winner ${word}`}}] : [];
  comp.competitors.forEach((x, i) => {
    x.winner = winner === i;
    x.linescores = cards ? [{value: cards[i].reduce((a, b) => a + b), linescores: cards[i].map(value => ({value}))}] : undefined;
  });
  comp.status.period = 3; comp.status.displayClock = '5:00';
  return json;
}
async function mainEvent(json) {
  const c = load({respond: espn({ufc: json})});
  await watch(c);
  await c.advance(1000);
  return c.last().cards[0].bouts.at(-1);
}

test('a majority decision, a DQ, a no contest and a draw', async () => {
  assert.deepEqual((await mainEvent(finished('Decision', 0, [[29, 29, 30], [28, 29, 27]]))).method, {kind: 'dec', label: 'Decision', detail: 'Majority'});
  assert.deepEqual((await mainEvent(finished('DQ', 1))).method, {kind: 'dq', label: 'DQ'});
  assert.deepEqual((await mainEvent(finished('', null))).method, {kind: 'nc', label: 'No contest'});
  const draw = await mainEvent(finished('', null, [[29, 28, 28], [28, 29, 28]]));
  assert.deepEqual(draw.method, {kind: 'draw', label: 'Draw', detail: 'Split'});
  assert.ok(draw.fighters.every(f => !f.winner));
  assert.deepEqual((await mainEvent(finished('Draw', null, [[28, 28, 28], [28, 28, 28]]))).method, {kind: 'draw', label: 'Draw', detail: 'Unanimous'});
});

test('PFL’s next card and a bout in progress', async () => {
  const json = file('pfl-scoreboard');
  const comp = json.events[0].competitions[0];
  comp.status = {period: 2, displayClock: '3:12', type: {state: 'in', name: 'STATUS_IN_PROGRESS'}};
  const c = load({respond: espn({pfl: json})});
  await watch(c, ['pfl']);
  await c.advance(1000);
  const card = c.last().cards[0];
  assert.equal(card.promotion, 'PFL');
  assert.equal(card.state, 'in');
  assert.deepEqual([card.bouts[0].state, card.bouts[0].round, card.bouts[0].clock], ['in', 2, '3:12']);
});

test('nothing usable in a reply is no card, not a crash', async () => {
  const c = load({respond: espn({ufc: {events: [{id: 'x', competitions: [{competitors: []}]}]}})});
  await watch(c);
  await c.advance(1000);
  assert.deepEqual(c.last().cards, []);
});
