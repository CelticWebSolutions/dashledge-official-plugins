import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {sample, manifest, pluginDir} from './harness.mjs';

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
