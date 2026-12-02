import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, sample, manifest} from './harness.mjs';

// Recorded replies from 2026-12-01 (tests/lights-out): Qatar (round 22) is over and Abu
// Dhabi (round 23, the last of 2026) is next. The test clock starts at noon UTC that day.
const START = Date.UTC(2026, 11, 1, 12);
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const rec = file => sample('lights-out', file);
const J = 'https://api.jolpi.ca/ergast/f1';

// Jolpica's replies by URL; `over` replaces some, by URL suffix, with a reply or a function.
const EMPTY_ROUND = round => ({MRData: {RaceTable: {season: '2026', round: String(round), Races: []}}});
function jolpica(over = {}) {
  const table = {
    '/current.json': () => rec('jolpica-current.json'),
    '/2027.json': () => rec('jolpica-2027.json'),
    '/2026/22/results.json': () => rec('jolpica-last-results.json'),
    '/2026/22/qualifying.json': () => rec('jolpica-last-qualifying.json'),
    '/2026/21/qualifying.json': () => rec('jolpica-2026-21-qualifying.json'),
    '/2026/21/results.json': () => rec('jolpica-2026-21-results.json'),
    '/2026/17/sprint.json': () => rec('jolpica-2026-17-sprint.json'),
    '/2026/driverstandings.json': () => rec('jolpica-driverstandings.json'),
    '/2026/constructorstandings.json': () => rec('jolpica-constructorstandings.json'),
    '/2026/23/results.json': () => EMPTY_ROUND(23),
    '/2026/23/qualifying.json': () => EMPTY_ROUND(23),
    ...over,
  };
  return url => {
    if (url.startsWith(J)) {
      const path = url.slice(J.length);
      const reply = table[path]?.(url);
      if (reply === undefined) return {status: 404};
      return reply?.status ? reply : {json: reply};
    }
    if (url.startsWith('https://site.api.espn.com/')) return {json: rec('espn-scoreboard-20261201.json')};
    return {status: 404};
  };
}

function load(options = {}) {
  const c = loadConnector('lights-out', {start: START, random: () => 0, respond: jolpica(), ...options});
  const original = c.requests.push.bind(c.requests);
  c.requests.push = request => original({...request, at: c.clock.now});
  return c;
}
const watch = (c, id = 'view-1') => c.command('watch', {id});
// Let time pass with a view on screen: it renews its lease every two minutes, as the view does.
async function run(c, ms) {
  for (let left = ms; left > 0; left -= 2 * MIN) {
    await c.advance(Math.min(left, 2 * MIN));
    await watch(c);
  }
}
const jolpicaRequests = c => c.requests.filter(r => r.url.startsWith(J));
const paths = c => jolpicaRequests(c).map(r => r.url.slice(J.length));

test('the manifest asks only for the hosts, image route and commands the connector uses', () => {
  const m = manifest('lights-out');
  assert.equal(m.id, 'plugin.dashledge.lights-out');
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com', 'https://api.jolpi.ca', 'https://a.espncdn.com']);
  assert.deepEqual(m.connector.commands, ['watch', 'refresh']);
  assert.deepEqual(m.images, ['https://a.espncdn.com/i/teamlogos/leagues/500/*.png'], 'the league logo only');
  assert.equal(m.sources, undefined, 'no connection to set up');
  assert.deepEqual(m.settings.map(s => s.id), ['appearance', 'tv', 'spoilers']);
});

test('no requests until a view is on screen', async () => {
  const c = load();
  await c.advance(HOUR);
  assert.equal(c.requests.length, 0);
  assert.equal(c.last().watching, false);
});

test('a watched view gets the calendar, the latest results and both standings, a request at a time', async () => {
  const c = load();
  await watch(c);
  await c.advance(10_000);
  assert.deepEqual(paths(c), ['/current.json', '/2026/22/results.json', '/2026/22/qualifying.json', '/2026/17/sprint.json',
    '/2026/driverstandings.json', '/2026/constructorstandings.json']);
  const gaps = jolpicaRequests(c).slice(1).map((r, i) => r.at - jolpicaRequests(c)[i].at);
  assert.ok(gaps.every(g => g >= 250), `under 4 requests a second: ${gaps}`);

  const d = c.last();
  assert.equal(d.watching, true);
  assert.deepEqual(d.errors, {});
  assert.equal(d.calendar.season, '2026');
  assert.equal(d.calendar.races.length, 23);
  const abuDhabi = d.calendar.races.at(-1);
  assert.equal(abuDhabi.name, 'Abu Dhabi Grand Prix');
  assert.equal(abuDhabi.circuit, 'Yas Marina Circuit');
  assert.deepEqual(abuDhabi.sessions.map(s => s.kind), ['fp1', 'fp2', 'fp3', 'qual', 'race']);
  assert.equal(abuDhabi.sessions.at(-1).at, Date.UTC(2026, 11, 6, 13));
  const singapore = d.calendar.races.find(r => r.round === 17);
  assert.deepEqual(singapore.sessions.map(s => s.kind), ['fp1', 'sq', 'sprint', 'qual', 'race'], 'a sprint weekend');

  assert.equal(d.results.round, 22);
  assert.deepEqual(d.results.rows.slice(0, 2).map(r => [r.pos, r.code, r.team]), [['1', 'ANT', 'mercedes'], ['2', 'RUS', 'mercedes']]);
  assert.equal(d.results.rows.find(r => r.fastest).code, 'ANT');
  assert.equal(d.results.rows.at(-1).status, 'Retired');
  assert.equal(d.sprint.round, 17);
  assert.equal(d.drivers.rows[0].last, 'Antonelli');
  assert.equal(d.drivers.rows[0].points, 427);
  // Tied on points: Jolpica's order (the tie-break) stays.
  assert.deepEqual(d.teams.rows.slice(2, 4).map(r => [r.pos, r.team, r.points]), [['3', 'red_bull', 456], ['4', 'mclaren', 456]]);
});

test('qualifying without times yet shows its order and is asked again every 30 minutes until the times come', async () => {
  let timed = false;
  const times = () => {
    const json = rec('jolpica-last-qualifying.json');
    if (timed) json.MRData.RaceTable.Races[0].QualifyingResults.forEach((q, i) => { q.Q1 = `1:2${i % 10}.${String(100 + i).slice(1)}0`; });
    return json;
  };
  const c = load({respond: jolpica({'/2026/22/qualifying.json': times})});
  await watch(c);
  await c.advance(10_000);
  assert.equal(c.last().qualifying.timed, false);
  assert.equal(c.last().qualifying.rows[0].code, 'RUS', 'the order without times');
  await run(c, 31 * MIN);
  const asked = () => paths(c).filter(p => p === '/2026/22/qualifying.json').length;
  assert.equal(asked(), 2, 'asked again after 30 minutes');
  timed = true;
  await run(c, 31 * MIN);
  assert.equal(asked(), 3);
  assert.equal(c.last().qualifying.timed, true);
  await run(c, 5 * HOUR);
  assert.equal(asked(), 3, 'published: no more asking until the 6-hour refresh');
});

test('a race weekend asks for the new round half an hour after each session, and keeps the old round until it is out', async () => {
  const c = load({start: Date.UTC(2026, 11, 5, 12)}); // Abu Dhabi Saturday, before qualifying
  await watch(c);
  await c.advance(10_000);
  const before = paths(c).length;
  // Qualifying 14:00–15:00 UTC; Jolpica asked from 15:30.
  await run(c, 4 * HOUR);
  assert.ok(paths(c).slice(before).includes('/2026/23/qualifying.json'));
  assert.equal(c.last().qualifying.round, 22, 'round 23 is empty yet: still showing Qatar');
  const perHour = jolpicaRequests(c).filter(r => r.at > Date.UTC(2026, 11, 5, 15)).length / 1;
  assert.ok(perHour < 20, `a handful of requests, not hundreds: ${perHour}`);
});

test('after the final race it looks for next season’s calendar once a day', async () => {
  const c = load({start: Date.UTC(2026, 11, 8, 12)});
  await watch(c);
  await c.advance(10_000);
  assert.ok(paths(c).includes('/2027.json'));
  assert.deepEqual(c.last().nextSeason, {season: '2027', races: []});
  await run(c, 20 * HOUR);
  assert.equal(paths(c).filter(p => p === '/2027.json').length, 1, 'not again within the day');
  await run(c, 5 * HOUR);
  assert.equal(paths(c).filter(p => p === '/2027.json').length, 2);
});

test('a failure backs off, honours Retry-After, says which source failed, and Retry asks again', async () => {
  let fail = {status: 500};
  const c = load({respond: (url, init) => (url.startsWith(J) && fail ? fail : jolpica()(url, init))});
  await watch(c);
  await c.advance(10_000);
  assert.equal(c.last().errors.jolpica, 'Jolpica answered 500');
  assert.equal(c.last().calendar, null);
  const n = jolpicaRequests(c).length;
  await run(c, 40_000);
  assert.equal(jolpicaRequests(c).length, n, 'waits a minute');
  await run(c, 15_000);
  assert.equal(jolpicaRequests(c).length, n + 1);

  fail = {status: 429, headers: {'Retry-After': '600'}};
  await run(c, 2 * MIN);
  const m = jolpicaRequests(c).length;
  await run(c, 8 * MIN);
  assert.equal(jolpicaRequests(c).length, m, 'Retry-After: 600 is honoured');

  fail = null;
  assert.deepEqual(await c.command('refresh'), {ok: true});
  await c.advance(10_000);
  assert.deepEqual(c.last().errors, {});
  assert.equal(c.last().calendar.races.length, 23);
  assert.deepEqual(await c.command('refresh'), {ok: false}, 'at most every 30 seconds');
});

test('a restart shows the stored data at once and does not ask again before it is due', async () => {
  const storage = {};
  const a = load({storage});
  await watch(a);
  await a.advance(10_000);
  const b = load({storage, start: START + HOUR});
  assert.equal(b.last().calendar.races.length, 23, 'shown before any request');
  assert.equal(b.last().results.round, 22);
  await watch(b);
  await b.advance(10_000);
  assert.deepEqual(paths(b), ['/2026/22/qualifying.json'], 'only the round still waiting for its times');
});

test('it stops asking once no view renews its lease', async () => {
  const c = load();
  await watch(c);
  await c.advance(10_000);
  await c.advance(DAY);
  const n = c.requests.length;
  await c.advance(2 * DAY);
  assert.equal(c.requests.length, n);
  assert.equal(c.last().watching, false);
});
