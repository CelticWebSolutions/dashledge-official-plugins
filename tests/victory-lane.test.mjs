import test from 'node:test';
import assert from 'node:assert/strict';
import {manifest} from './harness.mjs';

const SERIES = ['irl', 'nascar-premier', 'nascar-secondary', 'nascar-truck'];

test('the manifest asks for the hosts, commands and settings the plugin uses', () => {
  const m = manifest('victory-lane');
  assert.equal(m.id, 'plugin.dashledge.victory-lane');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com', 'https://sports.core.api.espn.com']);
  assert.deepEqual(m.connector.commands, ['watch', 'refresh']);
  assert.equal(m.sources, undefined, 'no connection to set up');
  assert.equal(m.images, undefined, 'no images: no logos or marks');
  assert.deepEqual(m.settings.find(s => s.id === 'series').options.map(o => o.value), SERIES);
  const look = m.settings.find(s => s.id === 'look');
  assert.equal(look.default, 'auto');
  assert.deepEqual(look.options.map(o => o.value), ['auto', 'pitboard', 'pylon', 'victory']);
  for (const id of ['followIrl', 'followCup', 'followOreilly', 'followTruck']) {
    const s = m.settings.find(x => x.id === id);
    assert.ok(s?.dynamic && s.type === 'multi', id);
  }
});

// ── The ESPN adapter, on recorded replies (tests/victory-lane/espn, from
// scripts/victory-lane/record.mjs): the off-season of December 2026, plus the Indianapolis
// 500 and Charlotte weekend of 24 May 2026.
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pluginDir, sample} from './harness.mjs';

const file = name => sample('victory-lane', `espn/${name}.json`);
// The connector's top-level functions, without running its polling.
function adapter() {
  const noop = () => {};
  const context = vm.createContext({
    dashledge: {onCommand: noop, emit: noop, storage: {get: () => undefined, set: noop}},
    setTimeout: () => 0, clearTimeout: noop, console: {warn: noop, log: noop}, fetch: () => { throw new Error('no network'); },
  });
  vm.runInContext(readFileSync(join(pluginDir('victory-lane'), 'connector.js'), 'utf8'), context);
  return context;
}
const DEC = Date.UTC(2026, 11, 1, 12);

test('a finished Cup race keeps its order, lap count and TV', () => {
  const {normalizeScoreboard} = adapter();
  const b = normalizeScoreboard(file('nascar-premier-scoreboard'), 'nascar-premier', DEC);
  assert.equal(b.season, 2026);
  assert.equal(b.calendar.length, 40);
  const r = b.race;
  assert.equal(r.id, '202611080042');
  assert.equal(r.track, 'Miami');
  assert.equal(r.state, 'final');
  assert.equal(r.lap, 267);
  assert.equal(r.broadcast, 'NBC/HBO Max');
  assert.equal(r.order.length, 40);
  assert.deepEqual([...r.order.slice(0, 3).map(o => o.pos)], [1, 2, 3]);
  assert.equal(r.order[0].name, 'Ryan Blaney');
  assert.equal(r.order[0].winner, true);
});

test('IndyCar keeps its race names; the 500 weekend reads too', () => {
  const {normalizeScoreboard} = adapter();
  assert.equal(normalizeScoreboard(file('irl-scoreboard'), 'irl', DEC).race.track, 'Grand Prix of Monterey');
  const indy = normalizeScoreboard(file('irl-scoreboard-20260524'), 'irl', Date.UTC(2026, 4, 25));
  assert.equal(indy.race.name, 'Indianapolis 500');
  assert.equal(indy.race.order.length, 33);
});

test('a scheduled race long past its start is off, never counted down', () => {
  const {normalizeScoreboard} = adapter();
  const truck = normalizeScoreboard(file('nascar-truck-scoreboard'), 'nascar-truck', DEC);
  assert.equal(truck.race.state, 'off');
  assert.equal(truck.race.order.length, 0);
  // The same race, read the afternoon before, is still to come.
  assert.equal(normalizeScoreboard(file('nascar-truck-scoreboard'), 'nascar-truck', Date.UTC(2026, 10, 6, 18)).race.state, 'pre');
});

test('core records give car numbers, teams, makes and the grid by athlete id', () => {
  const {normalizeCore, teamName} = adapter();
  const core = normalizeCore(file('nascar-premier-event-202611080042'));
  assert.equal(core.venue, '17');
  assert.equal(Object.keys(core.cars).length, 40);
  assert.deepEqual({...core.cars['4531']}, {number: '12', team: 'Team Penske', make: 'Ford', sponsor: 'Menards', start: 9, pos: 1});
  const teams = Object.values(core.cars).map(c => c.team).filter(Boolean);
  assert.ok(teams.includes('Trackhouse Racing Team'), 'capitals are tidied');
  assert.ok(!teams.some(t => t === t.toUpperCase()));
  assert.equal(teamName('A.J. Foyt Enterprises'), 'A.J. Foyt Enterprises');
  assert.equal(teamName('RICK WARE RACING'), 'Rick Ware Racing');
  // IndyCar's road races carry no track in the core record.
  assert.equal(normalizeCore(file('irl-event-202609061784')).venue, '');
  assert.equal(normalizeCore(file('irl-event-202605240106')).venue, '10');
});

test('the track and the race facts', () => {
  const {normalizeVenue, normalizeStats} = adapter();
  assert.deepEqual({...normalizeVenue(file('nascar-premier-venue-17'))},
    {name: 'Homestead-Miami Speedway', city: 'Homestead', state: 'FL', length: 1.5, shape: 'Super Speedway Oval'});
  assert.equal(normalizeVenue(file('irl-venue-10')).length, 2.5);
  assert.equal(normalizeVenue({}), null);
  const stats = normalizeStats(file('nascar-premier-stats-202611080042'));
  assert.equal(stats.laps, 267);
  assert.equal(stats.miles, 400);
  assert.equal(stats.cautions, 3);
  assert.equal(stats.margin, 0.314);
  assert.ok(!('lapsCompleted' in stats));
});

test('points tables in rank order for every series', () => {
  const {normalizeStandings} = adapter();
  for (const key of SERIES) {
    const rows = normalizeStandings(file(`${key}-standings`)).rows;
    assert.ok(rows.length >= 20, key);
    assert.deepEqual([...rows.slice(0, 3).map(r => r.rank)], [1, 2, 3], key);
    assert.ok(rows[0].points >= rows[1].points, key);
  }
  const cup = normalizeStandings(file('nascar-premier-standings')).rows[0];
  assert.equal(cup.name, 'Kyle Larson');
  assert.equal(cup.points, 2501);
  assert.equal(normalizeStandings({}).rows.length, 0);
});

test('strange replies never throw', () => {
  const {normalizeScoreboard, normalizeCore, normalizeStats} = adapter();
  assert.equal(normalizeScoreboard(null, 'irl', DEC).race, null);
  assert.equal(normalizeScoreboard({events: [{id: 'x'}, {id: '1', competitions: 'no'}]}, 'irl', DEC).race?.order?.length ?? 0, 0);
  assert.deepEqual({...normalizeCore({competitions: [{competitors: [{id: '1', vehicle: {number: '<b>'}}]}]}).cars['1']},
    {number: '', team: '', make: '', sponsor: '', start: null, pos: null});
  assert.deepEqual({...normalizeStats('nope')}, {});
});
