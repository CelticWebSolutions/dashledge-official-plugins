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

// ── Polling, on the same replies, through the harness.
import {loadConnector} from './harness.mjs';

const seriesOf = url => SERIES.find(key => url.includes(`/racing/${key}/`) || url.includes(`/leagues/${key}/`));
// Routes requests to recorded replies; `board(key, n)` may replace a scoreboard reply.
function espn({board} = {}) {
  let n = 0;
  return url => {
    const key = seriesOf(url);
    if (!key) return {status: 404};
    if (url.includes('/scoreboard')) {
      const reply = board ? board(key, n++, url) : undefined;
      if (reply) return reply.status ? reply : {json: reply};
      return {json: file(`${key}-scoreboard`)};
    }
    if (url.includes('/standings')) return {json: file(`${key}-standings`)};
    const venue = url.match(/\/venues\/(\d+)$/);
    if (venue) return {json: file(`${key}-venue-${venue[1]}`)};
    const stats = url.match(/\/events\/(\d+)\/competitions\/\d+\/statistics$/);
    if (stats) return {json: file(`${key}-stats-${stats[1]}`)};
    const event = url.match(/\/events\/(\d+)$/);
    if (event) return {json: file(`${key}-event-${event[1]}`)};
    return {status: 404};
  };
}
const load = (options = {}) => loadConnector('victory-lane', {start: DEC, random: () => 0, ...options});
const watch = (c, series = ['nascar-premier'], id = 'view-1') => c.command('watch', {id, series});
const count = (c, part) => c.requests.filter(r => r.url.includes(part)).length;
// Time passing with the view on screen: it renews its lease every two minutes.
async function hold(c, ms, series) {
  for (let left = ms; left > 0; left -= 120_000) { await c.advance(Math.min(120_000, left)); await watch(c, series); }
}

// The recorded Miami finale moved in time and state: `state` pre/in/post, `lap` when racing.
function miami({start, state = 'pre', lap = 0}) {
  const json = file('nascar-premier-scoreboard');
  const e = json.events[0];
  e.date = e.competitions[0].date = new Date(start).toISOString();
  const type = {pre: {name: 'STATUS_SCHEDULED', state: 'pre', completed: false}, in: {name: 'STATUS_IN_PROGRESS', state: 'in', completed: false},
    post: {name: 'STATUS_FINAL', state: 'post', completed: true}}[state];
  e.status = e.competitions[0].status = {period: lap, type: {...type, shortDetail: state === 'in' ? `Lap ${lap}` : ''}};
  return json;
}

test('watching a series joins the race, its cars, the track and the points', async () => {
  const c = load({respond: espn()});
  await watch(c, ['nascar-premier', 'irl']);
  await c.advance(10_000);
  const {series, errors} = c.last();
  assert.deepEqual(errors, {});
  const cup = series['nascar-premier'];
  assert.equal(cup.label, 'NASCAR Cup Series');
  assert.equal(cup.race.state, 'final');
  assert.deepEqual({number: cup.race.order[0].number, team: cup.race.order[0].team, make: cup.race.order[0].make, start: cup.race.order[0].start},
    {number: '12', team: 'Team Penske', make: 'Ford', start: 9});
  assert.equal(cup.race.venue.name, 'Homestead-Miami Speedway');
  assert.equal(cup.race.stats.cautions, 3);
  assert.equal(cup.standings.rows[0].name, 'Kyle Larson');
  assert.equal(cup.standings.rows[0].number, '5');
  assert.equal(cup.seasonDone, true, 'December: the calendar is done');
  assert.equal(cup.next, null);
  assert.equal(series.irl.race.venue, null, 'a road course without a track record');
  assert.equal(series.irl.race.order[0].number, '3');
  assert.equal(count(c, '/racing/nascar-secondary/'), 0, 'only watched series');
});

test('out of season a series is read twice a day, its cars once', async () => {
  const c = load({respond: espn()});
  await watch(c);
  await c.advance(10_000);
  assert.equal(count(c, '/scoreboard'), 1);
  await hold(c, 11 * HOUR_MS);
  assert.equal(count(c, '/scoreboard'), 1, 'nothing for eleven hours');
  await hold(c, HOUR_MS);
  assert.equal(count(c, '/scoreboard'), 2);
  assert.equal(count(c, '/events/202611080042'), 2, 'the core event and its statistics, once');
  assert.equal(count(c, '/venues/'), 1);
  assert.equal(count(c, '/standings'), 2, 'points with the board, never more than every six hours');
});
const HOUR_MS = 3_600_000;

test('race day: slower far out, every 2 minutes near the green, 30 s live, points after the flag', async () => {
  const green = DEC + 3 * HOUR_MS;
  let phase = 'pre', lap = 0;
  const c = load({respond: espn({board: key => key === 'nascar-premier' ? miami({start: green, state: phase, lap}) : undefined})});
  await watch(c);
  await c.advance(10_000);
  assert.equal(c.last().series['nascar-premier'].race.state, 'pre');
  assert.equal(c.last().series['nascar-premier'].race.order.length, 40, 'the grid from the core entry list');
  const boards = () => count(c, '/scoreboard');
  await c.advance(14 * 60_000); await watch(c);
  assert.equal(boards(), 1, 'three hours out: every 15 minutes');
  await c.advance(2 * 60_000);
  assert.equal(boards(), 2);
  // Into the last quarter hour: every two minutes.
  await c.advance(2 * HOUR_MS + 30 * 60_000); await watch(c);
  const before = boards();
  await c.advance(4 * 60_000); await watch(c);
  assert.ok(boards() - before >= 2, 'every two minutes near the green');
  // Green flag.
  phase = 'in'; lap = 12;
  await c.advance(2 * 60_000 + 1000); await watch(c);
  const core = count(c, '/events/202611080042');
  assert.equal(c.last().series['nascar-premier'].race.state, 'live');
  assert.equal(c.last().series['nascar-premier'].race.lap, 12);
  const live = boards();
  await c.advance(60_000); await watch(c);
  assert.equal(boards() - live, 2, 'every 30 seconds live');
  await c.advance(60_000); await watch(c);
  assert.equal(count(c, '/events/202611080042'), core, 'cars are not re-read every lap');
  // Checkered flag: cars once more, points a few minutes later.
  const points = count(c, '/standings');
  phase = 'post'; lap = 267;
  await c.advance(31_000); await watch(c);
  assert.equal(c.last().series['nascar-premier'].race.state, 'final');
  assert.ok(count(c, '/events/202611080042') > core);
  await c.advance(6 * 60_000); await watch(c);
  assert.equal(count(c, '/standings'), points + 1);
});

test('ESPN failing: an error, the backoff ladder, then the board again', async () => {
  let fail = true;
  const c = load({respond: espn({board: () => (fail ? {status: 500} : undefined)})});
  await watch(c);
  await c.advance(10_000);
  assert.equal(c.last().errors['nascar-premier'], 'The scores service answered 500');
  assert.equal(c.last().series['nascar-premier'], undefined);
  await c.advance(60_000);
  assert.equal(count(c, '/scoreboard'), 2, 'one minute');
  await c.advance(60_000);
  assert.equal(count(c, '/scoreboard'), 2);
  await c.advance(60_000);
  assert.equal(count(c, '/scoreboard'), 3, 'then two');
  fail = false;
  await watch(c);
  await c.advance(5 * 60_000);
  assert.deepEqual(c.last().errors, {});
  assert.equal(c.last().series['nascar-premier'].race.state, 'final');
});

test('Retry-After on 429 is followed', async () => {
  const c = load({respond: espn({board: (_, n) => (n === 0 ? {status: 429, headers: {'Retry-After': '600'}} : undefined)})});
  await watch(c);
  await c.advance(10_000);
  await c.advance(9 * 60_000); await watch(c);
  assert.equal(count(c, '/scoreboard'), 1);
  await c.advance(60_000);
  assert.equal(count(c, '/scoreboard'), 2);
});

test('Retry is limited to once every 30 seconds', async () => {
  const c = load({respond: espn()});
  await watch(c);
  await c.advance(10_000);
  assert.deepEqual(await c.command('refresh'), {ok: true});
  assert.deepEqual(await c.command('refresh'), {ok: false});
  await c.advance(5000);
  assert.equal(count(c, '/scoreboard'), 2);
});

test('nobody watching: polling stops when the lease runs out', async () => {
  const c = load({respond: espn({board: key => miami({start: DEC + HOUR_MS, state: 'in', lap: 50})})});
  await watch(c);
  await c.advance(10_000);
  await c.advance(6 * 60_000);
  const n = count(c, '/scoreboard');
  await c.advance(10 * 60_000);
  assert.equal(count(c, '/scoreboard'), n);
  assert.deepEqual([...c.last().watched], []);
});

test('a restart shows the last board at once, then keeps to its schedule', async () => {
  const storage = {};
  const first = load({respond: espn(), storage});
  await watch(first);
  await first.advance(10_000);
  const second = load({respond: espn(), storage, start: DEC + HOUR_MS});
  await watch(second);
  await second.settle();
  const cup = second.last().series['nascar-premier'];
  assert.equal(cup.race.order[0].number, '12');
  assert.equal(cup.standings.rows[0].name, 'Kyle Larson');
  await second.advance(60_000);
  assert.equal(count(second, '/scoreboard'), 0, 'the off-season board is still fresh');
});

// ── The view model.
import {loadViewScript} from './harness.mjs';
const M = () => loadViewScript('victory-lane', 'view/model.js').VictoryLane;
const H = 3_600_000;

test('series and drivers to follow come from the placement', () => {
  const m = M();
  assert.deepEqual([...m.seriesOf({series: ['nascar-truck', 'irl', 'f1']})], ['irl', 'nascar-truck']);
  assert.deepEqual([...m.seriesOf({series: ['*']})], SERIES);
  assert.deepEqual([...m.seriesOf({})], []);
  assert.deepEqual([...m.followed({followCup: ['4721', 'bad id']}, 'nascar-premier')], ['4721']);
});

test('the board shows the series that matters now, or the one tapped', () => {
  const m = M();
  const now = DEC;
  const s = {
    irl: {race: {state: 'final', start: now - 90 * 24 * H}},
    'nascar-premier': {race: {state: 'final', start: now - 20 * 24 * H}},
    'nascar-truck': {race: {state: 'pre', start: now + 3 * H}},
  };
  assert.equal(m.pickSeries(s, ['irl', 'nascar-premier'], now), 'nascar-premier', 'the latest result');
  assert.equal(m.pickSeries(s, ['irl', 'nascar-premier', 'nascar-truck'], now), 'nascar-truck', 'a green flag today');
  s.irl.race = {state: 'live', start: now - H};
  assert.equal(m.pickSeries(s, ['irl', 'nascar-premier', 'nascar-truck'], now), 'irl', 'a live race first');
  assert.equal(m.pickSeries(s, ['irl', 'nascar-premier'], now, 'nascar-premier'), 'nascar-premier', 'the one tapped');
  assert.equal(m.pickSeries(s, ['irl'], now, 'nascar-truck'), 'irl', 'a tapped series no longer shown');
  assert.equal(m.pickSeries({}, ['irl'], now), null);
});

test('phases pick the board, and the Look setting can pin one', () => {
  const m = M();
  const now = DEC;
  assert.equal(m.phase({race: {state: 'live'}}, now), 'live');
  assert.equal(m.phase({race: {state: 'pre', start: now + H}}, now), 'countdown');
  assert.equal(m.phase({race: {state: 'final', start: now - H}, next: {start: now + 6 * 24 * H}}, now), 'result', 'a result stays two days');
  assert.equal(m.phase({race: {state: 'final', start: now - 3 * 24 * H}, next: {start: now + 4 * 24 * H, label: 'Phoenix'}}, now), 'countdown');
  assert.equal(m.phase({race: {state: 'final', start: now - 20 * 24 * H}, seasonDone: true}, now), 'offseason');
  assert.equal(m.phase({race: {state: 'off', start: now - 20 * 24 * H}}, now), 'waiting');
  assert.equal(m.board('auto', 'live'), 'pitboard');
  assert.equal(m.board('auto', 'countdown'), 'pylon');
  assert.equal(m.board('auto', 'offseason'), 'victory');
  assert.equal(m.board('auto', 'result'), 'victory');
  for (const look of ['pitboard', 'pylon', 'victory']) for (const ph of ['live', 'countdown', 'result', 'offseason']) assert.equal(m.board(look, ph), look);
  assert.equal(m.board('nonsense', 'live'), 'pitboard');
  const t = m.target({race: {state: 'final', start: now - 3 * 24 * H}, next: {start: now + H, label: 'Phoenix'}}, now);
  assert.equal(t.name, 'Phoenix');
  assert.equal(t.race, null);
});

test('the countdown never runs backwards', () => {
  const m = M();
  const c = m.countdown(DEC + 26 * H + 61_000, DEC);
  assert.deepEqual([c.days, c.hours, c.minutes, c.seconds], [1, 2, 1, 1]);
  assert.equal(m.countdown(DEC - H, DEC).done, true);
  assert.equal(m.two(5), '05');
});

test('teammates share paint; every chip has readable ink', () => {
  const m = M();
  const a = m.paint({team: 'Team Penske', number: '12'}), b = m.paint({team: 'Team Penske', number: '22'});
  assert.deepEqual({...a}, {...b});
  assert.match(m.paint({make: 'Ford'}).bg, /^#[0-9a-f]{6}$/);
  const lum = hex => { const [r, g, bl] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)); return .2126 * r + .7152 * g + .0722 * bl; };
  for (const [bg, ink] of m.PALETTE) {
    const [hi, lo] = [lum(bg), lum(ink)].sort((x, y) => y - x);
    assert.ok((hi + .05) / (lo + .05) >= 3, `${bg} on ${ink}`);
  }
});

test('names, grid, running order and laps to go', () => {
  const m = M();
  assert.equal(m.surname('Ryan Blaney'), 'Blaney');
  assert.equal(m.surname('Dale Earnhardt Jr.'), 'Earnhardt Jr.');
  assert.equal(m.surname('Shane van Gisbergen'), 'van Gisbergen');
  assert.equal(m.surname('Zilisch'), 'Zilisch');
  const race = {state: 'live', lap: 182, stats: {laps: 267}, order: [{id: 'a', pos: 2, start: 1}, {id: 'b', pos: 1, start: 2}, {id: 'c', pos: null, start: null}]};
  assert.deepEqual([...m.running(race).map(o => o.id)], ['b', 'a']);
  assert.deepEqual([...m.grid(race).map(o => o.id)], ['a', 'b']);
  assert.equal(m.toGo(race), 85);
  assert.equal(m.toGo({...race, state: 'final'}), null);
  assert.equal(m.running({order: [{id: 'x', pos: null, start: 3}]})[0].id, 'x', 'before the green: the grid');
  assert.equal(m.followedCar(race, new Set(['a'])).id, 'a');
  assert.equal(m.champion({seasonDone: true, standings: {rows: [{name: 'Kyle Larson'}]}}).name, 'Kyle Larson');
  assert.equal(m.champion({seasonDone: false, standings: {rows: [{name: 'X'}]}}), null);
});

test('size tiers drop whole pieces, never shrink the numbers', () => {
  const m = M();
  assert.equal(m.tier(1920, 540), 'edge', 'the whole Edge in Dashledge units');
  assert.equal(m.tier(2560, 720), 'edge');
  assert.equal(m.tier(1266, 540), 'wide');
  assert.equal(m.tier(631, 540), 'tile');
  assert.equal(m.tier(631, 263), 'strip');
  assert.equal(m.tier(373, 263), 'tiny');
  assert.equal(m.fit('edge').side, true);
  assert.equal(m.fit('wide').side, false);
  assert.equal(m.fit('tile').rest, 0);
});

test('no gradients or shadow blur behind the ticking countdown, and no network in the view', () => {
  const css = readFileSync(join(pluginDir('victory-lane'), 'view/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /gradient\s*\(/i);
  const js = ['view/view.js', 'view/model.js'].map(f => readFileSync(join(pluginDir('victory-lane'), f), 'utf8')).join('\n');
  assert.doesNotMatch(js, /shadowBlur|createLinearGradient|createRadialGradient/);
  assert.doesNotMatch(js, /\bfetch\(|XMLHttpRequest|WebSocket/);
  // Every size is in Dashledge's units, so a placement keeps its physical size.
  assert.doesNotMatch(css, /:\s*[1-9]\d*px/);
});

test('past its listed start a race says Starting soon or Delayed, never a clock at zero', () => {
  const m = M();
  const race = {state: 'pre', start: DEC - 20 * 60_000, detail: '12/1 - 12:00 PM EST'};
  const s = {race};
  assert.equal(m.phase(s, DEC), 'countdown', 'still the coming race');
  assert.equal(m.clockOrSoon(m.target(s), DEC).kind, 'soon');
  assert.equal(m.clockOrSoon(m.target(s), DEC).text, 'Starting soon');
  assert.equal(m.clockOrSoon(m.target({race: {...race, detail: 'Delayed'}}), DEC).text, 'Delayed');
  assert.equal(m.clockOrSoon(m.target({race: {...race, start: DEC + 60_000}}), DEC).kind, 'clock');
});

test('a delayed race stays the current race', async () => {
  const delayed = () => {
    const json = miami({start: DEC - 30 * 60_000, state: 'pre'});
    json.events[0].status.type = {name: 'STATUS_DELAYED', state: 'pre', completed: false, shortDetail: 'Delayed'};
    return json;
  };
  const c = load({respond: espn({board: key => (key === 'nascar-premier' ? delayed() : undefined)})});
  await watch(c);
  await c.advance(10_000);
  const r = c.last().series['nascar-premier'].race;
  assert.equal(r.state, 'pre');
  assert.equal(r.detail, 'Delayed');
});

test('user-facing text never names the data source', () => {
  const dir = pluginDir('victory-lane');
  const m = manifest('victory-lane');
  const words = [m.description, ...m.settings.flatMap(s => [s.label, s.help, ...(s.options || []).map(o => o.label)])].filter(Boolean).join('\n');
  assert.doesNotMatch(words, /espn/i);
  // README: only the grants table names the hosts.
  const readme = readFileSync(join(dir, 'README.md'), 'utf8').split('\n').filter(line => !line.startsWith('| Connector host'));
  assert.doesNotMatch(readme.join('\n'), /espn/i);
  // Strings the view and connector show: everything outside comments.
  for (const f of ['view/view.js', 'view/model.js', 'connector.js']) {
    const code = readFileSync(join(dir, f), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const str of code.match(/(['"`])(?:(?!\1)[^\\]|\\.)*\1/g) || []) {
      if (/^.https:\/\//.test(str)) continue; // host URLs the manifest declares
      assert.doesNotMatch(str, /espn/i, `${f}: ${str}`);
    }
  }
});
