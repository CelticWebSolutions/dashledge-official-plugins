import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {sample, manifest, pluginDir, loadConnector} from './harness.mjs';

// Recorded ESPN replies (tests/crease/espn, from scripts/crease/record.mjs): PLL days in
// August 2026, the NLL's opening night (28 November 2026) and a ranked college Saturday
// (18 April 2026), plus each league's default board on 1 December 2026.
const LEAGUES = ['pll', 'nll', 'mens-college-lacrosse', 'womens-college-lacrosse'];
const file = name => sample('crease', `espn/${name}.json`);

// The adapter's pure functions, from the connector run with a stub bridge.
function adapter() {
  const context = vm.createContext({
    dashledge: {onCommand() {}, emit() {}, storage: {get() {}, set() {}}},
    setTimeout, clearTimeout, console, fetch: () => Promise.reject(new Error('no network')),
  });
  vm.runInContext(readFileSync(join(pluginDir('crease'), 'connector.js'), 'utf8'), context);
  // Results cross back as plain data, so deepEqual compares them with this realm's arrays.
  const plain = fn => (...args) => { const out = fn(...args); return out === undefined ? out : JSON.parse(JSON.stringify(out)); };
  return Object.fromEntries(['normalizeScoreboard', 'normalizeStandings', 'normalizeRankings', 'normalizeSummary', 'teamList', 'collegeTeams', 'phaseOf']
    .map(name => [name, plain(context[name])]));
}
const A = adapter();

test('the manifest asks for the hosts, routes and settings the plugin uses', () => {
  const m = manifest('crease');
  assert.equal(m.id, 'plugin.dashledge.crease');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com', 'https://a.espncdn.com', 'https://espnmedia-cdn.akamaized.net']);
  assert.deepEqual(m.settings.find(s => s.id === 'leagues').options.map(o => o.value), LEAGUES);
  assert.deepEqual(m.settings.find(s => s.id === 'look').options.map(o => o.value), ['crease', 'paper', 'stick']);
  assert.equal(m.settings.find(s => s.id === 'look').default, 'crease');
  for (const fav of ['favPll', 'favNll', 'favMcl', 'favWcl']) {
    const s = m.settings.find(x => x.id === fav);
    assert.ok(s?.dynamic && s.type === 'multi', fav);
  }
  // Every logo the boards carry is one the manifest lets the view load.
  const globs = m.images.map(g => new RegExp('^' + g.replace(/[.]/g, '\\.').replace(/\*/g, '[^/]+') + '$'));
  for (const name of ['pll-scoreboard-20260816', 'nll-scoreboard-20261128', 'mens-college-lacrosse-scoreboard-20260418', 'pll-scoreboard']) {
    const key = LEAGUES.find(k => name.startsWith(k));
    for (const g of A.normalizeScoreboard(file(name), key).games) {
      for (const t of [g.home, g.away]) if (t.logo) assert.ok(globs.some(r => r.test(t.logo)), t.logo);
    }
  }
});

test('a PLL board becomes games with quarters, records and colours, home and away from homeAway', () => {
  const board = A.normalizeScoreboard(file('pll-scoreboard-20260816'), 'pll');
  assert.equal(board.games.length, 2);
  const g = board.games.find(x => x.away.abbr === 'OUT');
  assert.equal(g.home.abbr, 'RED');
  assert.match(g.id, /^pll:\d+$/);
  assert.equal(g.phase, 'final');
  assert.equal(g.final, true);
  assert.equal(g.regulation, 4);
  assert.deepEqual([g.away.score, g.home.score], [11, 18]);
  assert.equal(g.away.lines.reduce((a, b) => a + b, 0), g.away.score, 'the quarters add up to the score');
  assert.match(g.home.logo, /^https:\/\/a\.espncdn\.com\/i\/teamlogos\/pll\/500\/scoreboard\/\d+\.png$/);
  assert.match(g.home.record, /^\d+-\d+$/);
  assert.match(g.home.color, /^#[0-9a-f]{6}$/);
  assert.equal(board.days.length > 10, true, 'the day calendar comes along for the next game day');
});

test('a near-black team colour inks with its alternate', () => {
  const board = A.normalizeScoreboard(file('pll-scoreboard-20260816'), 'pll');
  const wat = board.games.flatMap(g => [g.home, g.away]).find(t => t.abbr === 'WAT');
  assert.equal(wat.color, '#000000');
  assert.notEqual(wat.ink, '#000000');
  assert.match(wat.ink, /^#[0-9a-f]{6}$/);
});

test('college boards carry rankings, and the unranked 99 is dropped', () => {
  const board = A.normalizeScoreboard(file('mens-college-lacrosse-scoreboard-20260418'), 'mens-college-lacrosse');
  assert.ok(board.games.length > 20);
  const nd = board.games.find(g => g.away.abbr === 'ND');
  assert.equal(nd.away.rank, 1);
  assert.equal(nd.home.abbr, 'DUKE');
  assert.equal(nd.home.rank, 15);
  assert.ok(board.games.some(g => g.home.rank === null), 'unranked teams have no rank');
  assert.ok(!board.games.some(g => g.home.rank === 99 || g.away.rank === 99));
  const women = A.normalizeScoreboard(file('womens-college-lacrosse-scoreboard-20260418'), 'womens-college-lacrosse');
  assert.ok(women.games.some(g => g.home.rank || g.away.rank));
});

test('ESPN’s states become Crease phases: live, between quarters, halftime, overtime, off', () => {
  const p = (name, state, period = 2, completed = false) => A.phaseOf({name, state, completed}, period, 4);
  assert.equal(p('STATUS_SCHEDULED', 'pre', 0), 'pre');
  assert.equal(p('STATUS_IN_PROGRESS', 'in', 3), 'live');
  assert.equal(p('STATUS_END_PERIOD', 'in', 1), 'break');
  assert.equal(p('STATUS_HALFTIME', 'in', 2), 'half');
  assert.equal(p('STATUS_IN_PROGRESS', 'in', 5), 'ot');
  assert.equal(p('STATUS_FINAL', 'post', 4, true), 'final');
  assert.equal(p('STATUS_POSTPONED', 'post', 0), 'off');
  assert.equal(p('STATUS_CANCELED', 'post', 0, true), 'off');
});

test('a strange event is skipped and the rest kept', () => {
  const json = file('nll-scoreboard-20261128');
  json.events.unshift({id: 'x'}, {id: '5', competitions: [{competitors: [{homeAway: 'home'}]}]}, null);
  const board = A.normalizeScoreboard(json, 'nll');
  assert.equal(board.games.length, 3);
  assert.ok(board.games.every(g => /^nll:\d+$/.test(g.id)));
});

test('standings sort by wins and goal difference, with logos', () => {
  for (const key of ['pll', 'nll']) {
    const {groups} = A.normalizeStandings(file(`${key}-standings`));
    assert.equal(groups.length, 1, key);
    const rows = groups[0].rows;
    assert.ok(rows.length >= 8, key);
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].won >= rows[i].won, `${key} sorted`);
    assert.ok(rows.every(r => r.logo), key);
  }
  assert.equal(A.normalizeStandings(file('pll-standings')).groups[0].rows[0].abbr, 'WAT');
  assert.deepEqual(A.normalizeStandings(file('mens-college-lacrosse-standings')).groups, [], 'ESPN has no college table');
});

test('both college polls become ranked rows with record and trend', () => {
  const men = A.normalizeRankings(file('mens-college-lacrosse-rankings'));
  assert.match(men.name, /Inside Lacrosse/);
  assert.equal(men.week, 'Week 17');
  assert.equal(men.rows.length, 20);
  assert.deepEqual(men.rows.slice(0, 2).map(r => r.name), ['Princeton', 'Notre Dame']);
  assert.equal(men.rows[0].firstPlace, 21);
  assert.ok(men.rows.every(r => /^\d+-\d+$/.test(r.record) && r.logo));
  assert.ok(men.rows.some(r => r.trend.startsWith('+')));
  const women = A.normalizeRankings(file('womens-college-lacrosse-rankings'));
  assert.equal(women.rows.length, 25);
  assert.equal(A.normalizeRankings({rankings: []}), null);
});

test('pro teams come from ESPN’s list; college teams from the poll and the games seen', () => {
  const pll = A.teamList(file('pll-teams'));
  assert.ok(pll.length >= 8);
  assert.ok(pll.some(t => t.name === 'Denver Outlaws'));
  assert.deepEqual(A.teamList(file('mens-college-lacrosse-teams')), [], 'ESPN lists no college teams');
  const poll = A.normalizeRankings(file('mens-college-lacrosse-rankings'));
  const games = A.normalizeScoreboard(file('mens-college-lacrosse-scoreboard-20260418'), 'mens-college-lacrosse').games;
  const known = [{id: '1', abbr: 'OLD', name: 'Kept From Before'}];
  const list = A.collegeTeams(known, games, poll);
  assert.ok(list.some(t => t.name === 'Princeton'));
  assert.ok(list.some(t => t.name === 'Kept From Before'));
  assert.ok(list.length > 40 && list.length <= 120);
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].name.localeCompare(list[i].name) <= 0);
});

// The user asked that the widget never name its data provider. Host names stay where the
// platform needs them (the manifest's grants, the README's grants table), always lowercase.
test('nothing a user reads names the data provider', () => {
  const plugin = name => readFileSync(join(pluginDir('crease'), name), 'utf8');
  const code = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  for (const name of ['widget.json', 'README.md']) assert.doesNotMatch(plugin(name), /ESPN/, name);
  for (const name of ['connector.js', 'view/view.js', 'view/detail.js', 'view/model.js']) {
    assert.doesNotMatch(code(plugin(name)), /ESPN/, name);
  }
});

test('a summary keeps its clips and marks the 2-point goals by their titles', () => {
  const s = A.normalizeSummary(file('pll-summary-401867242'), 'pll');
  assert.ok(s.videos.length >= 8);
  assert.equal(s.twoPoint, 1);
  const two = s.videos.find(v => v.twoPoint);
  assert.match(two.title, /2 point goal/);
  for (const v of s.videos) {
    assert.match(v.thumb, /^https:\/\/espnmedia-cdn\.akamaized\.net\/.+\.jpg$/);
    assert.match(v.mp4, /^https:\/\/espnmedia-cdn\.akamaized\.net\/.+\.mp4$/);
  }
  assert.deepEqual(A.normalizeSummary({}, 'pll').videos, []);
});

// ── Polling ─────────────────────────────────────────────────────────────────────────
// The test clock starts at 12:00 UTC on 1 December 2026, the day the default boards were
// recorded: the PLL's next games a week off, the NLL's on Friday, college out of season.
const START = Date.UTC(2026, 11, 1, 12);
const MIN = 60_000, HOUR = 60 * MIN;
const leagueOf = url => LEAGUES.find(key => url.includes(`/lacrosse/${key}/`));

// Routes requests to recorded replies; `scoreboard` may be a function of the request count.
function espn({scoreboard = (_, url) => file(`${leagueOf(url)}-scoreboard`), summary} = {}) {
  let boards = 0;
  return url => {
    const key = leagueOf(url);
    if (url.includes('/scoreboard?dates=')) return {json: file(`${key}-scoreboard-${url.split('dates=')[1]}`)};
    if (url.includes('/scoreboard')) {
      const reply = scoreboard(boards++, url);
      return reply?.status ? reply : {json: reply};
    }
    if (url.includes('/teams')) return {json: file(`${key}-teams`)};
    if (url.includes('/standings')) return {json: file(`${key}-standings`)};
    if (url.includes('/rankings')) return {json: file(`${key}-rankings`)};
    if (url.includes('/summary')) return summary ? summary(url) : {json: file('pll-summary-401867242')};
    return {status: 404};
  };
}
const load = (options = {}) => loadConnector('crease', {start: START, random: () => 0, ...options});
const watch = (c, leagues = ['nll'], extra = {}, id = 'view-1') => c.command('watch', {id, leagues, ...extra});
// Moves the clock as a view on screen would see it: renewing its lease every 2 minutes.
async function keep(c, ms, leagues = ['nll'], extra = {}) {
  while (ms > 0) {
    const step = Math.min(ms, 2 * MIN);
    await c.advance(step);
    ms -= step;
    if (ms > 0) await watch(c, leagues, extra);
  }
}
const boards = c => c.requests.filter(r => r.url.includes('/scoreboard') && !r.url.includes('dates='));

// The NLL board with its next game moved into play.
function nllLive() {
  const json = file('nll-scoreboard');
  const e = json.events[0];
  e.status.type = {...e.status.type, name: 'STATUS_IN_PROGRESS', state: 'in', completed: false, shortDetail: '7:42 - 3rd'};
  e.status.period = 3;
  e.status.displayClock = '7:42';
  for (const c of e.competitions) c.status = e.status;
  return json;
}

test('nothing is fetched until a view watches, and polling stops when its lease lapses', async () => {
  const c = load({respond: espn()});
  await c.advance(10 * MIN);
  assert.equal(c.requests.length, 0);
  await watch(c);
  await c.advance(0);
  assert.equal(boards(c).length, 1);
  assert.match(boards(c)[0].url, /\/lacrosse\/nll\/scoreboard$/);
  assert.ok(c.last().games.some(g => g.league === 'nll'));
  await c.advance(3 * HOUR);
  const n = boards(c).length;
  await c.advance(6 * HOUR);
  assert.equal(boards(c).length, n, 'no lease, no polls');
  assert.deepEqual(c.last().leagues, []);
});

test('two placements showing the same league share one poll', async () => {
  const c = load({respond: espn()});
  await watch(c, ['nll'], {}, 'a');
  await watch(c, ['nll'], {}, 'b');
  await c.advance(0);
  assert.equal(boards(c).length, 1);
});

test('the interval follows the games: live 30 s, Friday’s game an hour, out of season 12 h', async () => {
  const live = load({respond: espn({scoreboard: () => nllLive()})});
  await watch(live);
  await live.advance(0);
  await live.advance(30_000);
  assert.equal(boards(live).length, 2, 'every 30 s while a game is in play');
  assert.equal(live.last().games.find(g => g.state === 'in').phase, 'live');

  const friday = load({respond: espn()});
  await watch(friday);
  await friday.advance(0);
  await keep(friday, 59 * MIN);
  assert.equal(boards(friday).length, 1);
  await keep(friday, 2 * MIN);
  assert.equal(boards(friday).length, 2, 'hourly while the next game is days away');

  const college = load({respond: espn()});
  await watch(college, ['mens-college-lacrosse']);
  await college.advance(0);
  await keep(college, 11 * HOUR, ['mens-college-lacrosse']);
  assert.equal(boards(college).length, 1);
  await keep(college, HOUR + MIN, ['mens-college-lacrosse']);
  assert.equal(boards(college).length, 2, 'twice a day out of season');
  assert.deepEqual(Object.keys(college.last().offseason), ['mens-college-lacrosse']);
  assert.ok(!college.requests.some(r => r.url.includes('dates=')), 'no next-day reads when the calendar is done');
});

test('every interval gets up to 20 % jitter, so installs don’t arrive together', async () => {
  const c = load({respond: espn({scoreboard: () => nllLive()}), random: () => 1});
  await watch(c);
  await c.advance(0);
  await c.advance(35_000);
  assert.equal(boards(c).length, 1, '30 s became 36 s');
  await c.advance(2_000);
  assert.equal(boards(c).length, 2);
});

test('failures back off 1, 2, 5, 10, then 15 minutes, and a success resets the ladder', async () => {
  let fail = true;
  const c = load({respond: espn({scoreboard: () => (fail ? {status: 500} : nllLive())})});
  await watch(c);
  await c.advance(0);
  const gaps = [];
  for (const m of [1, 2, 5, 10, 15, 15]) {
    const n = boards(c).length;
    await keep(c, m * MIN - 1000);
    assert.equal(boards(c).length, n, `not before ${m} min`);
    await c.advance(1000);
    assert.equal(boards(c).length, n + 1, `after ${m} min`);
    gaps.push(m);
    await watch(c);
  }
  assert.equal(c.last().errors.nll, 'The scores service answered 500');
  fail = false;
  await keep(c, 15 * MIN);
  assert.equal(c.last().errors.nll, undefined);
  // The ladder starts again from a minute after the success.
  fail = true;
  await keep(c, 30_000);
  const n = boards(c).length;
  await keep(c, MIN);
  assert.equal(boards(c).length, n + 1);
});

test('429 and 503 honour Retry-After, and wait 15 minutes without it', async () => {
  const c = load({respond: espn({scoreboard: n => (n === 0 ? {status: 429, headers: {'retry-after': '600'}} : n === 1 ? {status: 503} : file('nll-scoreboard'))})});
  await watch(c);
  await c.advance(0);
  await keep(c, 10 * MIN - 1000);
  assert.equal(boards(c).length, 1);
  await c.advance(1000);
  assert.equal(boards(c).length, 2, 'after Retry-After');
  await watch(c);
  await keep(c, 15 * MIN - 1000);
  assert.equal(boards(c).length, 2);
  await c.advance(1000);
  assert.equal(boards(c).length, 3, '15 minutes without Retry-After');
});

test('the side panel loads only while shown: standings for the pros, the poll for college', async () => {
  const c = load({respond: espn()});
  await watch(c, ['nll', 'mens-college-lacrosse']);
  await c.advance(10_000);
  assert.ok(!c.requests.some(r => /standings|rankings/.test(r.url)));
  await watch(c, ['nll', 'mens-college-lacrosse'], {panels: ['nll', 'mens-college-lacrosse']});
  await c.advance(1000);
  const data = c.last();
  assert.equal(data.tables.nll.groups[0].rows.length, 12);
  assert.equal(data.polls['mens-college-lacrosse'].rows[0].name, 'Princeton');
  assert.ok(!c.requests.some(r => r.url.includes('mens-college-lacrosse/standings')), 'ESPN has no college table to ask for');
  // Teams to follow: ESPN's list for the NLL, the poll and the games for college.
  assert.ok(data.teams.nll.some(t => t.name === 'Toronto Rock'));
  assert.ok(data.teams['mens-college-lacrosse'].some(t => t.name === 'Princeton'));
  assert.ok(!c.requests.some(r => r.url.includes('mens-college-lacrosse/teams')));
  // Six hours later, once more, and not before.
  const reads = () => c.requests.filter(r => /standings|rankings/.test(r.url)).length;
  const n = reads();
  await c.advance(5 * HOUR);
  await watch(c, ['nll', 'mens-college-lacrosse'], {panels: ['nll', 'mens-college-lacrosse']});
  assert.equal(reads(), n);
});

test('a highlights reel reads the newest final’s summary once, with its 2-point goals', async () => {
  const c = load({respond: espn({scoreboard: () => file('pll-scoreboard-20260816')}), start: Date.UTC(2026, 7, 16, 23)});
  await watch(c, ['pll'], {clips: ['pll']});
  await c.advance(10_000);
  const summaries = () => c.requests.filter(r => r.url.includes('/summary'));
  assert.equal(summaries().length, 1);
  assert.match(summaries()[0].url, /\/pll\/summary\?event=401867242$/, 'OUT @ RED started last');
  const clips = c.last().clips.pll;
  assert.equal(clips.game, 'pll:401867242');
  assert.equal(clips.twoPoint, 1);
  assert.ok(clips.videos.some(v => v.twoPoint));
  await keep(c, 4 * HOUR, ['pll'], {clips: ['pll']});
  assert.equal(summaries().length, 1, 'the same final is never read twice');
});

test('a restart shows this morning’s scores at once and polls when they’re due', async () => {
  const storage = {};
  const first = load({respond: espn(), storage});
  await watch(first);
  await first.advance(0);
  const second = load({respond: espn(), storage, start: START + 20 * MIN});
  assert.ok(second.last().games.length === 0, 'nothing shown before a view watches');
  await watch(second);
  assert.ok(second.last().games.some(g => g.league === 'nll'), 'the stored board shows at once');
  await second.advance(5_000);
  assert.equal(boards(second).length, 0, 'not due yet');
  await keep(second, 41 * MIN);
  assert.equal(boards(second).length, 1);
});

test('Retry resets the backoff, at most every 30 seconds', async () => {
  const c = load({respond: espn({scoreboard: () => ({status: 500})})});
  await watch(c);
  await c.advance(0);
  assert.deepEqual(await c.command('refresh'), {ok: true});
  assert.deepEqual(await c.command('refresh'), {ok: false});
  await c.advance(1000);
  assert.equal(boards(c).length, 2);
  await c.advance(30_000);
  assert.deepEqual(await c.command('refresh'), {ok: true});
});

test('detail reads one game’s summary and keeps it while the game isn’t live', async () => {
  const c = load({respond: espn()});
  await watch(c, ['pll']);
  await c.advance(0);
  const one = await c.command('detail', {id: 'pll:401867242'});
  assert.equal(one.twoPoint, 1);
  await c.command('detail', {id: 'pll:401867242'});
  assert.equal(c.requests.filter(r => r.url.includes('/summary')).length, 1);
  await assert.rejects(c.command('detail', {id: 'pll:../x'}), /Not a game/);
  await assert.rejects(c.command('detail', {id: 'nhl:1'}), /Not a game/);
});
