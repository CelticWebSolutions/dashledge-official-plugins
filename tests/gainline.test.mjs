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

// ── Polling, on the harness's clock ──────────────────────────────────────────────────
import {existsSync} from 'node:fs';
import {loadConnector} from './harness.mjs';

const PATHS = {'rugby/180659': 'six-nations', 'rugby/244293': 'rugby-championship', 'rugby/267979': 'premiership', 'rugby/270557': 'urc',
  'rugby/270559': 'top-14', 'rugby/242041': 'super-rugby', 'rugby/271937': 'champions-cup', 'rugby/289234': 'tests', 'rugby-league/3': 'nrl'};
// Competitions recorded on one date only answer that board by default.
const ONLY = {'six-nations': 'six-nations-scoreboard-20260314', 'top-14': 'top-14-scoreboard-20261128', tests: 'tests-scoreboard-20261121'};
const keyOf = url => Object.entries(PATHS).find(([p]) => url.includes(`/sports/${p}/`))?.[1];
const recorded = name => existsSync(new URL(`gainline/espn/${name}.json`, import.meta.url));
// Routes requests to recorded replies. `boards` overrides a competition's scoreboard: a reply,
// or a function of how many times that board was asked for.
function espn(boards = {}) {
  const asked = {};
  return url => {
    const key = keyOf(url);
    if (!key) return {status: 404};
    if (url.includes('/scoreboard')) {
      const date = /dates=(\d{8})/.exec(url)?.[1];
      const n = asked[key] = (asked[key] || 0) + 1;
      if (!date && boards[key]) {
        const reply = typeof boards[key] === 'function' ? boards[key](n - 1) : boards[key];
        return reply?.status ? reply : {json: reply};
      }
      if (date && recorded(`${key}-scoreboard-${date}`)) return {json: file(`${key}-scoreboard-${date}`)};
      return {json: file(recorded(`${key}-scoreboard`) ? `${key}-scoreboard` : ONLY[key])};
    }
    if (url.includes('/teams')) return recorded(`${key}-teams`) ? {json: file(`${key}-teams`)} : {status: 404};
    if (url.includes('/standings')) return {json: file(`${key}-standings`)};
    if (url.includes('/summary')) return {json: file('premiership-summary-604635')};
    return {status: 404};
  };
}
// The Premiership's 31 October board put into play at 30': three matches live, one to come.
function liveBoard() {
  const json = structuredClone(file('premiership-scoreboard-20261031'));
  json.events.forEach((e, i) => {
    const live = i < 3;
    e.status = live ? {displayClock: "30'", period: 1, type: {name: 'STATUS_FIRST_HALF', state: 'in', completed: false, shortDetail: "30'"}}
      : {displayClock: "0'", period: 0, type: {name: 'STATUS_SCHEDULED', state: 'pre', completed: false, shortDetail: '17:30'}};
    e.competitions[0].details = live ? e.competitions[0].details.filter(d => parseInt(d.clock.displayValue, 10) <= 30) : [];
  });
  return json;
}
const OCT31 = Date.UTC(2026, 9, 31, 15, 30); // during the recorded Premiership round
const DEC1 = Date.UTC(2026, 11, 1, 12);       // the day the replies were recorded
const load = (options = {}) => loadConnector('gainline', {start: OCT31, random: () => 0, ...options});
const watch = (c, competitions = ['premiership'], id = 'view-1', tables = []) => c.command('watch', {id, competitions, tables});
const boardsAsked = (c, path = 'rugby/267979') => c.requests.filter(r => r.url.includes(`/sports/${path}/scoreboard`) && !r.url.includes('dates=')).length;

test('nothing is asked of ESPN until a view watches, and then only its competitions', async () => {
  const c = load({respond: espn({premiership: liveBoard()})});
  await c.advance(10 * 60_000);
  assert.equal(c.requests.length, 0);
  assert.deepEqual(c.last().matches, []);
  await watch(c, ['premiership']);
  await c.advance(5_000);
  assert.equal(boardsAsked(c), 1);
  assert.ok(c.requests.every(r => r.url.startsWith('https://site.api.espn.com/') && r.url.includes('/rugby/267979/')), 'only the watched competition');
  const data = c.last();
  assert.deepEqual(data.competitions, ['premiership']);
  assert.equal(data.matches.filter(m => m.state === 'in').length, 3);
  assert.ok(data.matches.find(m => m.id === 'premiership:604635').sinbins.length === 1, 'Bradley is in the sin-bin at 30’');
  assert.ok(data.updated > 0);
});

test('two placements share one request, and a live round is read every 30 seconds', async () => {
  const c = load({respond: espn({premiership: liveBoard()})});
  await watch(c, ['premiership'], 'a');
  await watch(c, ['premiership'], 'b');
  await c.advance(1_000);
  assert.equal(boardsAsked(c), 1);
  await c.advance(30_000);
  assert.equal(boardsAsked(c), 2);
  await c.advance(5 * 30_000);
  assert.equal(boardsAsked(c), 7);
});

test('between seasons a competition is read twice a day, and says when it is back', async () => {
  const c = load({start: DEC1, respond: espn()});
  await watch(c, ['super-rugby']);
  await c.advance(5_000);
  assert.equal(boardsAsked(c, 'rugby/242041'), 1);
  // Views keep their lease, as they do every two minutes.
  for (let i = 0; i < 6 * 11; i++) { await watch(c, ['super-rugby']); await c.advance(10 * 60_000); }
  assert.equal(boardsAsked(c, 'rugby/242041'), 1, 'not again within 11 hours');
  for (let i = 0; i < 6 * 2; i++) { await watch(c, ['super-rugby']); await c.advance(10 * 60_000); }
  assert.equal(boardsAsked(c, 'rugby/242041'), 2, 'again after 12 hours');
  assert.ok(c.last().matches.every(m => m.state === 'pre' && m.start > Date.UTC(2027, 1, 1)));
});

test('a finished round with a break ahead: the competition says when it is back', async () => {
  const c = load({start: Date.UTC(2026, 9, 31, 21), respond: espn({premiership: file('premiership-scoreboard-20261031')})});
  await watch(c, ['premiership']);
  await c.advance(5_000);
  assert.ok(c.requests.some(r => r.url.includes('/rugby/267979/scoreboard?dates=20261204')), 'the next match day is read');
  assert.equal(c.last().breaks.premiership.back, Date.parse('2026-12-04T19:45Z'));
  assert.ok(c.last().matches.every(m => m.final), 'the results stay; the next fixtures wait for the break to end');
});

test('a failure backs off 1, 2, 5 minutes, then a good reply clears the error', async () => {
  const c = load({respond: espn({premiership: n => (n < 3 ? {status: 500} : liveBoard())})});
  await watch(c, ['premiership']);
  await c.advance(1_000);
  assert.equal(c.last().errors.premiership, 'The scores service answered 500');
  assert.deepEqual(c.last().matches, []);
  await c.advance(59_000);
  assert.equal(boardsAsked(c), 2, 'one minute later');
  await watch(c, ['premiership']);
  await c.advance(2 * 60_000);
  assert.equal(boardsAsked(c), 3, 'two minutes after that');
  await watch(c, ['premiership']);
  await c.advance(4 * 60_000);
  assert.equal(boardsAsked(c), 3, 'then five');
  await watch(c, ['premiership']);
  await c.advance(60_000);
  assert.equal(boardsAsked(c), 4);
  assert.equal(c.last().errors.premiership, undefined);
  assert.equal(c.last().matches.length, 4);
});

test('429 with Retry-After waits as long as ESPN asks', async () => {
  const c = load({respond: espn({premiership: n => (n === 0 ? {status: 429, headers: {'Retry-After': '600'}} : liveBoard())})});
  await watch(c, ['premiership']);
  await c.advance(1_000);
  for (let i = 0; i < 4; i++) { await watch(c, ['premiership']); await c.advance(2 * 60_000); }
  assert.equal(boardsAsked(c), 1, 'still waiting after 8 minutes');
  await c.advance(2 * 60_000 + 1_000);
  assert.equal(boardsAsked(c), 2);
});

test('when the last view goes, polling stops', async () => {
  const c = load({respond: espn({premiership: liveBoard()})});
  await watch(c, ['premiership']);
  await c.advance(6 * 60_000); // the lease runs out after five minutes
  const asked = boardsAsked(c);
  await c.advance(30 * 60_000);
  assert.equal(boardsAsked(c), asked);
  assert.deepEqual(c.last().competitions, []);
});

test('Retry reads again at once, but no more than every 30 seconds', async () => {
  const c = load({start: DEC1, respond: espn()});
  await watch(c, ['super-rugby']);
  await c.advance(5_000);
  assert.deepEqual(await c.command('refresh'), {ok: true});
  await c.advance(5_000);
  assert.equal(boardsAsked(c, 'rugby/242041'), 2);
  assert.deepEqual(await c.command('refresh'), {ok: false});
});

test('a restart shows today’s scores from storage before ESPN answers', async () => {
  const first = load({respond: espn({premiership: liveBoard()})});
  await watch(first, ['premiership']);
  await first.advance(5_000);
  const again = load({start: OCT31 + 60_000, storage: first.storage, respond: () => ({status: 500})});
  await again.settle();
  assert.equal(again.requests.length, 0);
  await watch(again, ['premiership']);
  assert.equal(again.last().matches.length, 4, 'the stored round shows at once');
  const stale = load({start: OCT31 + 13 * 3_600_000, storage: first.storage, respond: () => ({status: 500})});
  await watch(stale, ['premiership']);
  assert.deepEqual(stale.last().matches, [], 'scores older than 12 hours would mislead');
});

test('teams to follow, nations merged, and a table only while one is shown', async () => {
  const c = load({start: DEC1, respond: espn()});
  await watch(c, ['six-nations', 'premiership', 'urc']);
  await c.advance(10_000);
  const data = c.last();
  assert.deepEqual(data.teams.favNations.map(t => t.name), ['England', 'France', 'Ireland', 'Italy', 'Scotland', 'Wales']);
  assert.equal(data.teams.favPrem.length, 10);
  assert.equal(data.teams.favUrc.length, 16);
  assert.equal(c.requests.filter(r => r.url.includes('/standings')).length, 0, 'no table on screen');
  await watch(c, ['six-nations', 'premiership', 'urc'], 'view-1', ['urc']);
  await c.advance(1_000);
  assert.equal(c.requests.filter(r => r.url.includes('/standings')).length, 1);
  assert.equal(c.last().tables.urc.groups[0].rows.length, 16);
  assert.equal(c.last().tables.premiership, undefined);
});

test('detail reads a match’s line-ups, and refuses anything that isn’t a match', async () => {
  const c = load({respond: espn({premiership: liveBoard()})});
  await watch(c, ['premiership']);
  const d = await c.command('detail', {id: 'premiership:604635'});
  assert.equal(d.lineups.home.starting.length, 15);
  assert.ok(c.requests.some(r => r.url === 'https://site.api.espn.com/apis/site/v2/sports/rugby/267979/summary?event=604635'));
  await c.command('detail', {id: 'premiership:604635'});
  assert.equal(c.requests.filter(r => r.url.includes('/summary')).length, 1, 'cached');
  for (const id of ['premiership:../x', 'nope:1', '__proto__:1', '']) await assert.rejects(c.command('detail', {id}), /Not a match/);
  await assert.rejects(c.command('watch', {}), /needs an id/);
});

test('jitter adds at most 20 % to a wait', async () => {
  const c = load({random: () => 0.999, respond: espn({premiership: liveBoard()})});
  await watch(c, ['premiership']);
  await c.advance(1_000);
  await c.advance(34_000);
  assert.equal(boardsAsked(c), 1, 'not at 35 s: 30 s plus almost 20 %');
  await c.advance(1_100);
  assert.equal(boardsAsked(c), 2, 'by 36 s');
});

// ── The view's model ─────────────────────────────────────────────────────────────────
import {loadViewScript} from './harness.mjs';
const M = () => loadViewScript('gainline', 'view/model.js').GainlineModel;
async function liveData(extra = {}) {
  const c = load({respond: espn({premiership: liveBoard()})});
  await watch(c, ['premiership', 'urc', 'nrl']);
  await c.advance(10_000);
  return {...c.last(), ...extra};
}

test('model: a placement sees its competitions, live first, then to come, then results', async () => {
  const model = M();
  const raw = await liveData();
  const view = plain(model.shown(raw, {competitions: ['premiership']}));
  assert.ok(view.ready);
  assert.ok(view.matches.every(m => m.comp === 'premiership'));
  assert.deepEqual(view.matches.map(m => m.state), ['in', 'in', 'in', 'pre']);
  const urc = plain(model.shown(raw, {competitions: ['premiership', 'urc', 'nrl']}));
  const states = urc.matches.map(m => m.state);
  assert.deepEqual(states, [...states].sort((a, b) => ['in', 'pre', 'post'].indexOf(a) - ['in', 'pre', 'post'].indexOf(b)));
  assert.equal(plain(model.shown(raw, {competitions: ['six-nations']})).ready, false, 'not yet polled: loading, not empty');
  assert.deepEqual(plain(model.competitionsOf({competitions: ['*']})), plain(model.ALL));
  assert.deepEqual(plain(model.competitionsOf({competitions: ['nrl', 'bogus', 'urc']})), ['urc', 'nrl']);
  assert.equal(model.lookOf({look: 'clubhouse'}), 'clubhouse');
  assert.equal(model.lookOf({look: '<script>'}), 'chalk');
});

test('model: followed teams lead, and Only teams I follow hides the rest', async () => {
  const model = M();
  const raw = await liveData();
  const quins = raw.matches.find(m => m.id === 'premiership:604635').away.id;
  const settings = {competitions: ['premiership'], favPrem: [quins]};
  const view = plain(model.shown(raw, settings));
  assert.equal(view.matches[0].id, 'premiership:604635', 'the followed live match leads');
  assert.equal(view.matches[0].away.fav, true);
  assert.equal(model.featured(view.matches, OCT31).id, 'premiership:604635');
  const only = plain(model.shown(raw, {...settings, followOnly: true}));
  assert.equal(only.matches.length, 1);
  assert.equal(only.hidden, true);
  assert.equal(plain(model.shown(raw, {competitions: ['premiership'], followOnly: true})).matches.length, 4, 'nobody followed: everything shows');
  assert.deepEqual([...model.followed({favPrem: ['../1', quins], favNrl: [42]})], [quins, '42']);
});

test('model: the featured match, the sin-bin countdown and the groups', () => {
  const model = M();
  const now = OCT31;
  const m = (id, state, start, extra = {}) => ({id, comp: 'urc', state, phase: state === 'post' ? 'final' : state === 'in' ? 'live' : 'pre', start, home: {}, away: {}, ...extra});
  assert.equal(model.featured([m('a', 'post', now - 1e6), m('b', 'pre', now + 3_600_000)], now).id, 'b');
  assert.equal(model.featured([m('a', 'post', now - 1e6), m('b', 'pre', now + 3 * 86_400_000)], now).id, 'a', 'the next match is days off: the latest result');
  assert.equal(model.featured([], now), null);
  assert.deepEqual(plain(model.sinBin({from: 23, back: 33}, 30)), {gone: 7, left: 3, back: 33});
  assert.deepEqual(plain(model.sinBin({from: 23, back: 33}, 40)), {gone: 10, left: 0, back: 33});
  const g = plain(model.groups([m('a', 'in', 1), m('b', 'in', 2, {comp: 'nrl'}), m('c', 'pre', 3)], 'a'));
  assert.deepEqual(g.map(([k, list]) => [k, list.map(x => x.id)]), [['nrl', ['b']], ['urc', ['c']]]);
});

test('model: layout tiers for every Dashledge size, and words for each code', () => {
  const model = M();
  assert.equal(model.tier(2560, 720), 'edge');
  assert.equal(model.tier(1266, 540), 'wide');
  assert.equal(model.tier(631, 540), 'tile');
  assert.equal(model.tier(631, 263), 'strip');
  assert.equal(model.tier(373, 263), 'tiny');
  assert.equal(model.tier(2560, 263), 'band');
  assert.equal(model.tier(400, 720), 'column');
  assert.equal(model.tier(400, 300), 'tiny');
  assert.deepEqual(plain(model.tallyLabels('league')), {T: 'T', C: 'G', P: 'PG', D: 'FG'});
  assert.equal(model.nameOf({short: 'Bath Rugby'}), 'Bath');
  assert.equal(model.nameOf({short: 'Montpellier Herault Rugby Club', abbr: 'MON'}, 'narrow'), 'MON');
  assert.equal(model.nameOf({short: 'Northampton Saints', abbr: 'NOR'}, 'narrow'), 'Northampton Saints');
  assert.deepEqual(plain(model.statusOf({state: 'in', phase: 'half'})), {cls: 'live', text: 'HT'});
  assert.deepEqual(plain(model.statusOf({state: 'in', phase: 'live', minute: 63})), {cls: 'live', text: "63'"});
  assert.deepEqual(plain(model.statusOf({state: 'post', phase: 'off', detail: 'Postponed'})), {cls: 'off', text: 'Postponed'});
  assert.equal(model.kickoff(null, OCT31), 'TBC');
});

test('model: Teams to follow options keep only clean IDs', () => {
  const model = M();
  const options = plain(model.teamOptions({favPrem: [{id: '25898', name: 'Bath Rugby', abbr: 'BAT'}, {id: 'x/y', name: 'Bad'}], bogus: [{id: '1', name: 'No'}]}));
  assert.deepEqual(options, {favPrem: [{value: '25898', label: 'Bath Rugby', detail: 'BAT'}]});
});

test('model: months-old results never pass for current, and a finished season says so', async () => {
  const model = M();
  // 1 December 2026: ESPN's default Six Nations board still holds the 14 March matches.
  const c = load({start: DEC1, respond: espn()});
  await watch(c, ['six-nations', 'premiership', 'urc', 'nrl']);
  await c.advance(15_000);
  const raw = c.last();
  assert.ok(raw.matches.some(m => m.comp === 'six-nations' && m.final), 'the connector passes ESPN’s board on');
  const view = plain(model.shown(raw, {competitions: ['six-nations', 'premiership', 'urc', 'nrl']}, DEC1));
  assert.ok(!view.matches.some(m => m.comp === 'six-nations'), 'no March result shown');
  assert.notEqual(model.featured(view.matches, DEC1)?.comp, 'six-nations', 'nor featured');
  assert.deepEqual(view.between, ['six-nations']);
  assert.ok(view.matches.length > 0, 'the other competitions still show');
  // Two days after kick-off a result goes; within them it stays.
  const first = Math.min(...raw.matches.filter(m => m.comp === 'six-nations').map(m => m.start));
  const last = Math.max(...raw.matches.filter(m => m.comp === 'six-nations').map(m => m.start));
  assert.equal(plain(model.shown(raw, {competitions: ['six-nations']}, first + 47 * 3_600_000)).matches.length, 3);
  assert.equal(plain(model.shown(raw, {competitions: ['six-nations']}, last + 49 * 3_600_000)).matches.length, 0);
  // A competition that is failing isn't “between seasons”.
  assert.deepEqual(plain(model.shown({...raw, errors: {'six-nations': 'The scores service answered 500'}}, {competitions: ['six-nations']}, DEC1)).between, []);
});

test('a finished season with no fixtures yet is read twice a day', async () => {
  const c = load({start: DEC1, respond: espn()});
  await watch(c, ['rugby-championship']);
  await c.advance(5_000);
  for (let i = 0; i < 6 * 11; i++) { await watch(c, ['rugby-championship']); await c.advance(10 * 60_000); }
  assert.equal(boardsAsked(c, 'rugby/244293'), 1);
});

test('every view script compiles', () => {
  for (const f of ['model.js', 'view.js', 'detail.js']) assert.doesNotThrow(() => new vm.Script(readFileSync(pluginDir('gainline') + '/view/' + f, 'utf8'), {filename: f}), f);
});

// The user asked that no widget name its data provider. Host names stay where the platform
// needs them (the manifest's grants, the README's grants table), always lowercase.
test('nothing a user reads names the data provider', () => {
  const plugin = name => readFileSync(pluginDir('gainline') + '/' + name, 'utf8');
  const code = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  for (const name of ['widget.json', 'README.md']) assert.doesNotMatch(plugin(name), /ESPN/, name);
  for (const name of ['connector.js', 'view/model.js', 'view/view.js', 'view/detail.js']) assert.doesNotMatch(code(plugin(name)), /ESPN/, name);
});
