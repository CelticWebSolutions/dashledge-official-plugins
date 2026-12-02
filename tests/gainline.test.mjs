import test from 'node:test';
import assert from 'node:assert/strict';
import {manifest} from './harness.mjs';

const COMPETITIONS = ['six-nations', 'rugby-championship', 'world-cup', 'tests', 'premiership', 'urc', 'top-14', 'super-rugby', 'champions-cup', 'challenge-cup', 'nrl'];

test('the manifest asks for ESPN, the crests, and the settings the plugin uses', () => {
  const m = manifest('gainline');
  assert.equal(m.id, 'plugin.dashledge.gainline');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com', 'https://a.espncdn.com']);
  assert.deepEqual(m.images, ['https://a.espncdn.com/i/teamlogos/rugby/teams/500/*.png']);
  assert.equal(m.sources, undefined, 'no connection to set up');
  assert.equal(m.media, undefined, 'ESPN has no rugby clips: no media grant');
  assert.deepEqual(m.settings.find(s => s.id === 'competitions').options.map(o => o.value), COMPETITIONS);
  const look = m.settings.find(s => s.id === 'look');
  assert.equal(look.default, 'chalk');
  assert.deepEqual(look.options.map(o => o.value), ['chalk', 'clubhouse', 'programme']);
  for (const fav of ['favNations', 'favPrem', 'favUrc', 'favTop14', 'favSuper', 'favNrl']) {
    const s = m.settings.find(x => x.id === fav);
    assert.ok(s?.dynamic && s.type === 'multi', fav);
  }
});

// ── The adapter, on the recorded replies ─────────────────────────────────────────────
// Recorded by scripts/gainline/record.mjs into tests/gainline/espn: the Premiership and URC
// on 31 October 2026, Top 14 on 28 November, the 2025 NRL Grand Final, Champions Cup round 1,
// the 2026 Six Nations' last day, and ESPN's default (next match day) boards.
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {pluginDir, sample} from './harness.mjs';

const file = name => sample('gainline', `espn/${name}.json`);
// The connector's own functions, run with a stand-in for Dashledge that does nothing.
function adapter() {
  const context = vm.createContext({dashledge: {emit() {}, onCommand() {}, storage: {get() {}, set() {}}}, console, setTimeout, clearTimeout});
  vm.runInContext(readFileSync(pluginDir('gainline') + '/connector.js', 'utf8'), context);
  return context;
}
const plain = value => JSON.parse(JSON.stringify(value));

test('a Premiership board: home and away, ESPN’s score, the tallies and the moments', () => {
  const A = adapter();
  const board = plain(A.normalizeScoreboard(file('premiership-scoreboard-20261031'), 'premiership'));
  assert.equal(board.matches.length, 4);
  const m = board.matches.find(x => x.home.abbr === 'EXE');
  assert.equal(m.id, 'premiership:604635');
  assert.equal(m.away.name, 'Harlequins');
  assert.equal(m.home.score, 28);
  assert.equal(m.away.score, 31);
  assert.equal(m.away.winner, true);
  assert.equal(m.state, 'post');
  assert.equal(m.final, true);
  assert.equal(m.detail, 'FT');
  assert.equal(m.minute, null, 'a finished match has no clock: ESPN’s reads “1’”');
  assert.equal(m.venue, 'Sandy Park');
  assert.equal(m.city, 'Exeter');
  assert.equal(m.code, 'union');
  assert.match(m.home.logo, /^https:\/\/a\.espncdn\.com\/i\/teamlogos\/rugby\/teams\/500\/\d+\.png$/);
  assert.deepEqual(m.away.tally, {T: 5, C: 3, P: 0, D: 0});
  assert.deepEqual(m.home.tally, {T: 4, C: 4, P: 0, D: 0});
  const first = m.moments[0];
  assert.deepEqual(first, {kind: 'try', side: 'away', minute: 3, player: 'C. Murley'});
  assert.ok(m.moments.some(x => x.kind === 'yellow' && x.player === 'B. Bradley' && x.minute === 23));
  assert.ok(!m.moments.some(x => /sub/.test(x.kind)), 'substitutions stay out');
  assert.deepEqual(m.sinbins, [], 'no sin-bin once the match is over');
});

test('the score is ESPN’s even when its details miss a penalty try', () => {
  const A = adapter();
  const m = plain(A.normalizeScoreboard(file('top-14-scoreboard-20261128'), 'top-14')).matches.find(x => x.home.name === 'Bayonne');
  assert.equal(m.home.score, 41);
  const POINTS = {try: 5, con: 2, pen: 3, drop: 3, pentry: 7};
  const summed = m.moments.filter(x => x.side === 'home').reduce((n, x) => n + (POINTS[x.kind] || 0), 0);
  assert.ok(summed < 41, 'the recorded details really do fall short');
});

test('league scoring: the NRL Grand Final', () => {
  const A = adapter();
  const m = plain(A.normalizeScoreboard(file('nrl-scoreboard-20251005'), 'nrl')).matches[0];
  assert.equal(m.code, 'league');
  assert.equal(m.home.short, 'Storm');
  assert.equal(m.home.score, 22);
  assert.equal(m.away.score, 26);
  assert.deepEqual(m.away.tally, {T: 5, C: 3, P: 0, D: 0});
  assert.ok(m.moments.some(x => x.kind === 'yellow' && x.minute === 78));
  assert.equal(m.venue, 'Accor Stadium');
});

test('a live match: its minute, and a yellow card in the sin-bin for ten minutes', () => {
  const A = adapter();
  const json = file('premiership-scoreboard-20261031');
  const e = json.events.find(x => x.id === '604635');
  const at = minute => {
    const copy = structuredClone(json);
    const ev = copy.events.find(x => x.id === '604635');
    ev.status = {displayClock: `${minute}'`, period: minute > 40 ? 2 : 1, type: {name: 'STATUS_FIRST_HALF', state: 'in', completed: false, shortDetail: `${minute}'`}};
    ev.competitions[0].details = e.competitions[0].details.filter(d => parseInt(d.clock.displayValue, 10) <= minute);
    return plain(A.normalizeScoreboard(copy, 'premiership')).matches.find(x => x.id === 'premiership:604635');
  };
  const m = at(30);
  assert.equal(m.state, 'in');
  assert.equal(m.phase, 'live');
  assert.equal(m.minute, 30);
  assert.deepEqual(m.sinbins, [{side: 'away', player: 'B. Bradley', from: 23, back: 33}]);
  assert.deepEqual(at(33).sinbins, [], 'back on after ten minutes');
  assert.deepEqual(at(22).sinbins, []);
  assert.equal(A.minuteOf("40'+3'"), 43);
  assert.equal(A.minuteOf('HT'), null);
});

test('a scheduled board has no scores, and the calendar gives the match days', () => {
  const A = adapter();
  const board = plain(A.normalizeScoreboard(file('nrl-scoreboard'), 'nrl'));
  assert.equal(board.matches.length, 9);
  for (const m of board.matches) {
    assert.equal(m.state, 'pre');
    assert.equal(m.home.score, null);
    assert.deepEqual(m.moments, []);
  }
  assert.ok(board.matches.every(m => m.start > Date.UTC(2027, 0, 1)));
  const urc = plain(A.normalizeScoreboard(file('urc-scoreboard'), 'urc'));
  assert.ok(urc.days.length > 10);
  assert.ok(urc.days.every(d => /^\d{8}$/.test(d)));
});

test('a strange event is skipped and the rest kept', () => {
  const A = adapter();
  const json = structuredClone(file('urc-scoreboard-20261031'));
  json.events[0].competitions[0].competitors = 'nonsense';
  json.events[1].id = '../../x';
  json.events.push(null);
  assert.equal(A.normalizeScoreboard(json, 'urc').matches.length, 4);
  assert.equal(A.normalizeScoreboard({}, 'urc').matches.length, 0);
  assert.equal(A.normalizeScoreboard(null, 'urc').matches.length, 0);
});

test('postponed and half-time are told apart from live and final', () => {
  const A = adapter();
  assert.equal(A.phaseOf({name: 'STATUS_POSTPONED', state: 'post'}), 'off');
  assert.equal(A.phaseOf({name: 'STATUS_HALFTIME', state: 'in'}), 'half');
  assert.equal(A.phaseOf({name: 'STATUS_SECOND_HALF', state: 'in'}), 'live');
  assert.equal(A.phaseOf({name: 'STATUS_FINAL', state: 'post', completed: true}), 'final');
  assert.equal(A.phaseOf({name: 'STATUS_SCHEDULED', state: 'pre'}), 'pre');
});

test('tables: the URC as one table with tries and bonus points, the Champions Cup in pools', () => {
  const A = adapter();
  const urc = plain(A.normalizeStandings(file('urc-standings')));
  assert.equal(urc.groups.length, 1);
  assert.equal(urc.groups[0].name, '');
  assert.equal(urc.groups[0].rows.length, 16);
  const top = urc.groups[0].rows[0];
  assert.equal(top.rank, 1);
  for (const key of ['played', 'won', 'drawn', 'lost', 'pf', 'pa', 'pd', 'tf', 'bp', 'points']) assert.equal(typeof top[key], 'number', key);
  assert.match(top.form, /^[WLD]+$/);
  const ecc = plain(A.normalizeStandings(file('champions-cup-standings')));
  assert.deepEqual(ecc.groups.map(g => g.name), ['Pool 1', 'Pool 2', 'Pool 3', 'Pool 4']);
  assert.ok(ecc.groups.every(g => g.rows.length === 6));
  const nrl = plain(A.normalizeStandings(file('nrl-standings')));
  assert.equal(nrl.groups[0].rows.length, 17);
  assert.equal(typeof nrl.groups[0].rows[0].byes, 'number');
  assert.deepEqual(plain(A.normalizeStandings({})), {groups: []});
});

test('team lists for Teams to follow, and line-ups from a summary by jersey', () => {
  const A = adapter();
  const nations = plain(A.teamList(file('six-nations-teams')));
  assert.deepEqual(nations.map(t => t.name), ['England', 'France', 'Ireland', 'Italy', 'Scotland', 'Wales']);
  assert.ok(nations.every(t => /^\d+$/.test(t.id)));
  const s = plain(A.normalizeSummary(file('premiership-summary-604635'), 'premiership'));
  assert.equal(s.lineups.home.starting.length, 15);
  assert.equal(s.lineups.home.starting[0].jersey, 1);
  assert.equal(s.lineups.home.starting[14].name, 'W. Haydon-Wood');
  assert.equal(s.lineups.away.bench.length, 8);
  assert.equal(s.venue.name, 'Sandy Park');
});
