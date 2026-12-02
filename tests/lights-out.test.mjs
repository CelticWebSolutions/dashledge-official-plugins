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
    if (url.startsWith(ESPN)) return {json: espnBoard(url)};
    return {status: 404};
  };
}
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/racing/f1/scoreboard';
// ESPN's reply for a request: the Abu Dhabi weekend when asked for its dates, else Qatar.
let espnBoard = url => (url.includes('dates=20261204-20261206') ? rec('espn-scoreboard-abu-dhabi.json') : rec('espn-scoreboard-20261201.json'));

// Abu Dhabi with qualifying under way: its running order is Qatar qualifying's (recorded),
// since no live session was recorded yet. `extra` adds rows, such as an unknown driver.
function liveQualifying(extra = []) {
  const json = rec('espn-scoreboard-abu-dhabi.json');
  const qatarQual = rec('espn-scoreboard-20261201.json').events[0].competitions.find(c => c.type.abbreviation === 'Qual');
  const qual = json.events[0].competitions.find(c => c.type.abbreviation === 'Qual');
  qual.status.type = {id: '2', name: 'STATUS_IN_PROGRESS', state: 'in', completed: false, description: 'In Progress', detail: 'Q2', shortDetail: 'Q2'};
  qual.competitors = [...qatarQual.competitors, ...extra];
  return json;
}
const espnRequests = c => c.requests.filter(r => r.url.startsWith(ESPN));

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

test('ESPN is asked for the coming weekend by its dates, with the sessions, where to watch and the league logo', async () => {
  const c = load();
  await watch(c);
  await c.advance(10_000);
  assert.deepEqual(espnRequests(c).map(r => r.url), [ESPN + '?dates=20261204-20261206']);
  const w = c.last().weekend;
  assert.equal(w.name, 'Etihad Airways Abu Dhabi Grand Prix');
  assert.equal(w.circuit, 'Yas Marina Circuit');
  assert.deepEqual(w.sessions.map(s => [s.kind, s.state]), [['fp1', 'pre'], ['fp2', 'pre'], ['fp3', 'pre'], ['qual', 'pre'], ['race', 'pre']]);
  assert.deepEqual(w.sessions.map(s => s.tv), Array(5).fill(['Apple TV']));
  assert.equal(w.sessions[3].at, Date.UTC(2026, 11, 5, 14));
  assert.equal(w.logo, 'https://a.espncdn.com/i/teamlogos/leagues/500/f1.png', 'the plain path, not the resizer');
  // Practice 1 is three days off: ESPN again in 6 hours, not sooner.
  await run(c, 5 * HOUR);
  assert.equal(espnRequests(c).length, 1);
  await run(c, 1.5 * HOUR);
  assert.equal(espnRequests(c).length, 2);
});

test('a live session is asked every 30 seconds, and its order is joined to Jolpica’s drivers and teams', async () => {
  espnBoard = () => liveQualifying([{order: 23, athlete: {displayName: 'Somebody Newdriver'}}]);
  try {
    const c = load({start: Date.UTC(2026, 11, 5, 14, 20)});
    await watch(c);
    await c.advance(10_000);
    const qual = c.last().weekend.sessions.find(s => s.kind === 'qual');
    assert.equal(qual.state, 'in');
    assert.equal(qual.detail, 'Q2');
    const row = code => qual.order.find(r => r.code === code);
    // ESPN says "Kimi Antonelli"; Jolpica, "Andrea Kimi Antonelli".
    assert.deepEqual([row('ANT').id, row('ANT').team], ['antonelli', 'mercedes']);
    assert.deepEqual([qual.order[0].code, qual.order[0].team], ['RUS', 'mercedes']);
    // Accents: ESPN's and Jolpica's spellings of Hülkenberg and Pérez both match.
    assert.equal(row('HUL').team, 'audi');
    assert.equal(row('PER').team, 'cadillac');
    // A driver Jolpica doesn't know yet keeps his name, a code from it and no team.
    const unknown = qual.order.at(-1);
    assert.deepEqual([unknown.name, unknown.code, unknown.team], ['Somebody Newdriver', 'NEW', '']);
    const n = espnRequests(c).length;
    await run(c, 2 * MIN);
    assert.equal(espnRequests(c).length, n + 4, 'every 30 seconds while live');
  } finally { espnBoard = url => (url.includes('dates=20261204-20261206') ? rec('espn-scoreboard-abu-dhabi.json') : rec('espn-scoreboard-20261201.json')); }
});

test('ESPN is asked every 2 minutes in the hour before a session and every 15 minutes during the weekend', async () => {
  const c = load({start: Date.UTC(2026, 11, 5, 12)}); // two hours before qualifying, FP3 done
  await watch(c);
  await c.advance(10_000);
  const n = espnRequests(c).length;
  await run(c, 55 * MIN);
  assert.equal(espnRequests(c).length - n, 3, 'every 15 minutes until the hour before');
  const m = espnRequests(c).length;
  await run(c, 30 * MIN);
  assert.ok(espnRequests(c).length - m >= 12, 'every 2 minutes in the hour before');
});

test('out of season ESPN is asked once a day', async () => {
  const c = load({start: Date.UTC(2026, 11, 9, 12)});
  await watch(c);
  await c.advance(10_000);
  const n = espnRequests(c).length;
  await run(c, 23 * HOUR);
  assert.equal(espnRequests(c).length, n);
  await run(c, 2 * HOUR);
  assert.equal(espnRequests(c).length, n + 1);
});

test('ESPN failing leaves Jolpica’s data in place and says which source failed', async () => {
  const c = load({respond: (url, init) => (url.startsWith(ESPN) ? {status: 503} : jolpica()(url, init))});
  await watch(c);
  await c.advance(10_000);
  assert.equal(c.last().errors.espn, 'The sessions feed answered 503');
  assert.equal(c.last().errors.jolpica, undefined);
  assert.equal(c.last().weekend, null);
  assert.equal(c.last().drivers.rows.length, 25);
});
