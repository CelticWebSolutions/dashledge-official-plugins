import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, sample} from './harness.mjs';

// The view model, fed what the connector makes of the recorded replies (tests/lights-out).
const rec = file => sample('lights-out', file);
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const J = 'https://api.jolpi.ca/ergast/f1';
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/racing/f1/scoreboard';

const {LightsOutModel: raw} = loadViewScript('lights-out', 'view/model.js');
// Plain objects out of the script's own realm, so deepEqual compares values.
const M = Object.fromEntries(Object.entries(raw).map(([k, f]) =>
  [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));

function liveQualifying() {
  const json = rec('espn-scoreboard-abu-dhabi.json');
  const qatarQual = rec('espn-scoreboard-20261201.json').events[0].competitions.find(c => c.type.abbreviation === 'Qual');
  const qual = json.events[0].competitions.find(c => c.type.abbreviation === 'Qual');
  qual.status.type = {id: '2', name: 'STATUS_IN_PROGRESS', state: 'in', completed: false, description: 'In Progress', detail: 'Q2', shortDetail: 'Q2'};
  qual.competitors = qatarQual.competitors;
  return json;
}
const FILES = {
  '/current.json': 'jolpica-current.json', '/2027.json': 'jolpica-2027.json',
  '/2026/22/results.json': 'jolpica-last-results.json', '/2026/22/qualifying.json': 'jolpica-last-qualifying.json',
  '/2026/17/sprint.json': 'jolpica-2026-17-sprint.json',
  '/2026/driverstandings.json': 'jolpica-driverstandings.json', '/2026/constructorstandings.json': 'jolpica-constructorstandings.json',
};
// What the connector publishes at `at`, after its first round of requests.
async function dataAt(at, {espn, fail} = {}) {
  const c = loadConnector('lights-out', {start: at, random: () => 0, respond: url => {
    if (fail?.(url)) return {status: 503};
    if (url.startsWith(ESPN)) return {json: espn ? espn() : url.includes('dates=20261204-20261206') ? rec('espn-scoreboard-abu-dhabi.json') : rec('espn-scoreboard-20261201.json')};
    const file = FILES[url.slice(J.length)];
    return file ? {json: rec(file)} : {json: {MRData: {RaceTable: {Races: []}}}};
  }});
  await c.command('watch', {id: 'v'});
  await c.advance(10_000);
  return c.last();
}
const Q_START = Date.UTC(2026, 11, 5, 14); // Abu Dhabi qualifying

test('race week: every session with its state, the next one, where to watch and the countdown', async () => {
  const now = Q_START - 105 * MIN;
  const d = await dataAt(now);
  assert.equal(M.phase(d, now), 'weekend');
  const w = M.weekend(d, now);
  assert.deepEqual([w.round, w.rounds, w.name, w.circuit], [23, 23, 'Abu Dhabi Grand Prix', 'Yas Marina Circuit']);
  assert.deepEqual(w.sessions.map(s => [s.name, s.status]),
    [['Practice 1', 'done'], ['Practice 2', 'done'], ['Practice 3', 'done'], ['Qualifying', 'next'], ['Race', 'later']]);
  assert.deepEqual(w.next.tv, ['Apple TV']);
  assert.deepEqual(M.countdown(w.next.at, now).units, [['01', 'Hrs'], ['45', 'Min'], ['00', 'Sec']]);
  assert.deepEqual(M.countdown(w.sessions[4].at, Q_START - 3 * DAY).units, [['3', 'Days'], ['23', 'Hrs'], ['00', 'Min']]);
});

test('a session past its start that ESPN still calls scheduled counts as under way, never a countdown at zero', async () => {
  const fp3 = Date.UTC(2026, 11, 5, 10, 30);
  const d = await dataAt(fp3 - 30 * MIN);
  const w = M.weekend(d, fp3 + 25 * MIN); // ESPN's reply from before the start
  assert.equal(w.live.kind, 'fp3');
  assert.equal(w.live.detail, '', 'not ESPN’s scheduled time as the live detail');
  assert.equal(w.next.kind, 'qual');
  assert.equal(M.phase(d, fp3 + 25 * MIN), 'live');
});

test('a live session leads, with its running order in team colours', async () => {
  const now = Q_START + 20 * MIN;
  const d = await dataAt(now, {espn: liveQualifying});
  assert.equal(M.phase(d, now), 'live');
  const w = M.weekend(d, now);
  assert.equal(w.live.kind, 'qual');
  assert.equal(w.live.detail, 'Q2');
  const rows = M.liveRows(w.live);
  assert.deepEqual(rows.slice(0, 3).map(r => [r.pos, r.code, r.teamName, r.color]),
    [['1', 'RUS', 'Mercedes', '#00D7B6'], ['2', 'ANT', 'Mercedes', '#00D7B6'], ['3', 'NOR', 'McLaren', '#F47600']]);
});

test('the race tower: gaps, laps down, DNFs, the fastest lap and points', async () => {
  const d = await dataAt(Date.UTC(2026, 11, 1, 12));
  const rows = M.raceRows(d.results);
  assert.deepEqual([rows[0].code, rows[0].gap, rows[0].leader, rows[0].fastest], ['ANT', '1:23:58.209', true, true]);
  assert.equal(rows[1].gap, '+31.476');
  assert.equal(rows.find(r => r.code === 'LAW').gap, '+1 Lap');
  assert.equal(rows.find(r => r.code === 'ALB').gap, '+2 Laps');
  assert.deepEqual(rows.filter(r => r.out).map(r => [r.code, r.pos, r.gap]), [['ALO', 'R', 'DNF'], ['STR', 'R', 'DNF'], ['LIN', 'R', 'DNF']]);
  assert.equal(rows.find(r => r.code === 'LAW').teamName, 'Racing Bulls', 'F1’s short name, not “RB F1 Team”');
  assert.deepEqual(M.placesGained(rows).map(r => [r.code, r.gained]), [['PER', 4], ['HAM', 3], ['BOR', 3]]);
});

test('qualifying: best time, gap to pole for Q3, who went out where, and the order alone before times are out', async () => {
  // Las Vegas (round 21), as the connector would have it once its times were out.
  const vegas = rec('jolpica-2026-21-qualifying.json').MRData.RaceTable.Races[0].QualifyingResults.map(q => ({
    pos: q.position, code: q.Driver.code, last: q.Driver.familyName, team: q.Constructor.constructorId, q1: q.Q1 || '', q2: q.Q2 || '', q3: q.Q3 || ''}));
  const timed = M.qualiRows({rows: vegas});
  assert.deepEqual(timed.slice(0, 2).map(r => [r.code, r.best, r.gap, r.pole]), [['ANT', '1:33.893', '', true], ['VER', '1:34.151', '+0.258', false]]);
  assert.deepEqual([timed[10].code, timed[10].reached, timed[10].gap], ['LEC', 'q2', ''], 'out in Q2: no gap to pole');
  const out = M.knockedOut(timed);
  assert.deepEqual(out.q2.map(r => r.code), ['LEC', 'HAM', 'HUL', 'SAI', 'BOR', 'ALB']);
  assert.deepEqual(out.q1.map(r => r.code), ['CAM', 'PER', 'ALO', 'STR', 'BOT', 'BEA']);

  const d = await dataAt(Date.UTC(2026, 11, 1, 12));
  assert.equal(d.qualifying.timed, false);
  const untimed = M.qualiRows(d.qualifying);
  assert.equal(untimed[0].code, 'RUS');
  assert.ok(untimed.every(r => !r.best && !r.gap && !r.reached));
});

test('standings: bars against the leader, and teams tied on points keep Jolpica’s order', async () => {
  const d = await dataAt(Date.UTC(2026, 11, 1, 12));
  const drivers = M.driverRows(d.drivers);
  assert.equal(drivers.length, 25);
  assert.deepEqual([drivers[0].last, drivers[0].share], ['Antonelli', 1]);
  assert.equal(drivers[1].share, 316 / 427);
  const teams = M.teamRows(d.teams);
  assert.deepEqual(teams.slice(2, 4).map(t => [t.pos, t.name, t.points]), [['3', 'Red Bull Racing', 456], ['4', 'McLaren', 456]]);
  assert.equal(teams.find(t => t.team === 'cadillac').name, 'Cadillac');
});

test('the phases around a race: results just after it, the race week, far off and out of season', async () => {
  const afterQatar = Date.UTC(2026, 10, 30, 12);
  assert.equal(M.phase(await dataAt(afterQatar), afterQatar), 'results');
  const january = Date.UTC(2026, 0, 20, 15);
  const pre = await dataAt(january);
  assert.equal(M.phase(pre, january), 'far');
  assert.equal(M.weekend(pre, january).name, 'Australian Grand Prix');
  assert.equal(M.daysUntil(M.weekend(pre, january).sessions.at(-1).at, january), 47);
  const after = Date.UTC(2026, 11, 7, 12);
  assert.equal(M.phase(await dataAt(after), after), 'results', 'the final race’s results first');
  const december = Date.UTC(2026, 11, 12, 12);
  const off = await dataAt(december);
  assert.equal(M.phase(off, december), 'offseason');
  assert.equal(M.nextSeason(off), null, '2027 not published yet');
  assert.deepEqual(M.nextSeason({nextSeason: {season: '2027', races: [{round: 1, name: 'Australian Grand Prix'}]}}),
    {season: '2027', rounds: 1, race: {round: 1, name: 'Australian Grand Prix'}});
});

test('connecting, unavailable and stale', async () => {
  assert.equal(M.phase({errors: {}}, 0), 'connecting');
  const now = Date.UTC(2026, 11, 1, 12);
  const down = await dataAt(now, {fail: () => true});
  assert.equal(M.phase(down, now), 'unavailable');
  const espnDown = await dataAt(now, {fail: url => url.startsWith(ESPN)});
  assert.equal(M.phase(espnDown, now), 'weekend', 'Jolpica alone still gives the weekend');
  assert.deepEqual(M.stale(espnDown, now + 20 * MIN), {since: espnDown.updated, minutes: 20, sources: ['espn']});
  assert.equal(M.stale(await dataAt(now), now + HOUR), null);
});

test('settings, appearance and names', () => {
  assert.deepEqual(M.settings({}), {appearance: 'auto', tv: true, spoilers: false});
  assert.deepEqual(M.settings({appearance: 'light', tv: false, spoilers: true}), {appearance: 'light', tv: false, spoilers: true});
  assert.equal(M.mode({appearance: 'auto'}, {mode: 'light'}), 'light');
  assert.equal(M.mode({appearance: 'auto'}, {mode: 'dark'}), 'dark');
  assert.equal(M.mode({appearance: 'dark'}, {mode: 'light'}), 'dark');
  assert.equal(M.teamName('new_team', 'Newcomer F1 Team'), 'Newcomer');
  assert.equal(M.teamColor('new_team'), '#8A8A94', 'an unknown team gets a neutral colour');
  assert.notEqual(M.spoilerKey({results: {season: '2026', round: 22}}), M.spoilerKey({results: {season: '2026', round: 23}}));
});
