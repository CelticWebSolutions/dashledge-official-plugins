import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, sample, manifest} from './harness.mjs';

// Recorded ESPN replies (tests/pitchside/espn, from scripts/pitchside/record.mjs): the
// weekend of 29 November 2026 and that week's European nights. The test clock starts at
// 12:00 UTC on the Saturday.
const START = Date.UTC(2026, 10, 28, 12);
const LEAGUES = ['eng.1', 'esp.1', 'ger.1', 'ita.1', 'fra.1', 'usa.1', 'uefa.champions', 'uefa.europa'];
const file = name => sample('pitchside', `espn/${name}.json`);
const board = league => file(`${league}-scoreboard`);
const leagueOf = url => LEAGUES.find(key => url.includes(`/soccer/${key}/`));

// Routes requests to recorded replies; `scoreboard` may be a function of the request count.
function espn({scoreboard = (_, url) => board(leagueOf(url))} = {}) {
  let boards = 0;
  return url => {
    const key = leagueOf(url);
    if (url.includes('/scoreboard')) {
      const reply = scoreboard(boards++, url);
      return reply?.status ? reply : {json: reply};
    }
    if (url.includes('/teams') && key) return {json: file(`${key}-teams`)};
    if (url.includes('/standings') && key) return {json: file(`${key}-standings`)};
    return {status: 404};
  };
}
const load = (options = {}) => loadConnector('pitchside', {start: START, random: () => 0, ...options});
const watch = (c, leagues = ['eng.1'], id = 'view-1') => c.command('watch', {id, leagues});

test('the manifest asks for the hosts, routes and settings the plugin uses', () => {
  const m = manifest('pitchside');
  assert.equal(m.id, 'plugin.dashledge.pitchside');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com', 'https://a.espncdn.com', 'https://espnmedia-cdn.akamaized.net']);
  assert.equal(m.sources, undefined, 'no connection to set up');
  assert.deepEqual(m.settings.find(s => s.id === 'leagues').options.map(o => o.value), LEAGUES);
  const terms = m.settings.find(s => s.id === 'terms');
  assert.equal(terms.default, 'football', 'European wording unless the placement switches');
  assert.deepEqual(terms.options.map(o => o.value), ['football', 'soccer']);
  for (const fav of ['favEng', 'favEsp', 'favGer', 'favIta', 'favFra', 'favUsa']) {
    const s = m.settings.find(x => x.id === fav);
    assert.ok(s?.dynamic && s.type === 'multi', fav);
  }
});

test('every league’s scoreboard becomes matches with home and away from homeAway', async () => {
  const c = load({respond: espn()});
  await watch(c, LEAGUES);
  await c.advance(30_000);
  const data = c.last();
  assert.deepEqual(data.leagues.sort(), [...LEAGUES].sort());
  for (const key of LEAGUES) assert.ok(data.matches.some(m => m.league === key), key);
  const derby = data.matches.find(m => m.league === 'eng.1' && m.home.abbr === 'EVE');
  assert.equal(derby.away.abbr, 'LIV');
  assert.match(derby.id, /^eng\.1:\d+$/);
  assert.equal(derby.final, true);
  assert.equal(derby.detail, 'FT');
  assert.match(derby.home.logo, /^https:\/\/a\.espncdn\.com\/i\/teamlogos\/soccer\/500\/\d+\.png$/);
  assert.match(derby.home.form, /^[WDL]+$/);
  assert.match(derby.home.color, /^#[0-9a-f]{6}$/);
});

test('goals, own goals, penalties and red cards ride along; yellow cards stay out', async () => {
  const c = load({respond: espn()});
  await watch(c, LEAGUES);
  await c.advance(30_000);
  const all = c.last().matches.flatMap(m => m.moments);
  const kinds = new Set(all.map(m => m.kind));
  for (const kind of ['goal', 'own', 'pen', 'red']) assert.ok(kinds.has(kind), kind);
  assert.ok(!kinds.has('yellow'));
  for (const m of all) {
    assert.ok(['home', 'away'].includes(m.side));
    assert.match(m.minute, /^\d+'(\+\d+')?$/);
  }
  // The goals add up to the score. ESPN files an own goal under the side it counts for,
  // though the scorer plays for the other.
  for (const match of c.last().matches.filter(m => m.final)) {
    const goals = side => match.moments.filter(m => m.kind !== 'red' && m.side === side).length;
    assert.equal(goals('home'), match.home.score, `${match.id} home`);
    assert.equal(goals('away'), match.away.score, `${match.id} away`);
  }
});

test('the match phase follows ESPN’s status, and a postponed match is never final', async () => {
  const statuses = [
    [{name: 'STATUS_FIRST_HALF', state: 'in', shortDetail: "23'"}, 'live'],
    [{name: 'STATUS_HALFTIME', state: 'in', shortDetail: 'HT'}, 'half'],
    [{name: 'STATUS_EXTRA_TIME', state: 'in', shortDetail: "97'"}, 'extra'],
    [{name: 'STATUS_SHOOTOUT', state: 'in', shortDetail: 'Pens'}, 'pens'],
    [{name: 'STATUS_FULL_TIME', state: 'post', completed: true, shortDetail: 'FT'}, 'final'],
    [{name: 'STATUS_FINAL_PEN', state: 'post', completed: true, shortDetail: 'FT-Pens'}, 'final'],
    [{name: 'STATUS_POSTPONED', state: 'post', completed: false, shortDetail: 'Postponed'}, 'off'],
    [{name: 'STATUS_SCHEDULED', state: 'pre', shortDetail: '12/2 - 3:00 PM EST'}, 'pre'],
  ];
  const json = board('eng.1');
  json.events = statuses.map(([type], i) => {
    const event = structuredClone(board('eng.1').events[0]);
    event.id = String(1000 + i);
    event.status = {...event.status, type: {...type, detail: type.shortDetail}};
    return event;
  });
  const c = load({respond: espn({scoreboard: () => json})});
  await watch(c);
  await c.advance(30_000);
  const byId = Object.fromEntries(c.last().matches.map(m => [m.id, m]));
  statuses.forEach(([type, phase], i) => {
    const m = byId[`eng.1:${1000 + i}`];
    assert.equal(m.phase, phase, type.name);
    assert.equal(m.final, phase === 'final', type.name);
  });
});

test('a strange event is skipped and the rest of the board kept', async () => {
  const json = board('eng.1');
  const count = json.events.length;
  json.events.unshift({id: 'x'}, {id: '5', competitions: [{competitors: [{homeAway: 'home'}]}]}, null);
  const c = load({respond: espn({scoreboard: () => json})});
  await watch(c);
  await c.advance(30_000);
  assert.equal(c.last().matches.length, count);
});

test('the round comes from the competition note, never the bare league name', async () => {
  const c = load({respond: espn()});
  await watch(c, ['eng.1', 'uefa.champions', 'usa.1']);
  await c.advance(30_000);
  const m = c.last().matches;
  assert.ok(m.filter(x => x.league === 'eng.1').every(x => x.round === ''));
  assert.ok(m.filter(x => x.league === 'uefa.champions').every(x => x.round === 'League Phase'));
  const mls = m.find(x => x.league === 'usa.1' && x.note);
  assert.match(mls.round, /^(Eastern|Western) Conference - Round One$/);
  assert.equal(mls.note, 'Series tied 1-1');
});

// ── Polling ─────────────────────────────────────────────────────────────────────────
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
// One Premier League reply with its matches moved: `at` is each kick-off, `state` its state.
function eplWith(matches) {
  const json = board('eng.1');
  json.events = json.events.slice(0, matches.length).map((event, i) => {
    const {at, state} = matches[i];
    event.date = new Date(at).toISOString();
    event.status.type.state = state;
    event.status.type.completed = state === 'post';
    event.status.type.name = {pre: 'STATUS_SCHEDULED', in: 'STATUS_FIRST_HALF', post: 'STATUS_FULL_TIME'}[state];
    for (const c of event.competitions) c.status = event.status;
    return event;
  });
  return json;
}
// Record when each request was made, on the test clock.
function timed(connector) {
  const original = connector.requests.push.bind(connector.requests);
  connector.requests.push = request => original({...request, at: connector.clock.now - START});
  return connector;
}
const loadTimed = (options = {}) => timed(load(options));
const times = (c, part = '/scoreboard', exclude = '?dates=') => c.requests.filter(r => r.url.includes(part) && !r.url.includes(exclude)).map(r => r.at);
// Let time pass with a view on screen: it renews its lease every two minutes, as view.js does.
async function run(c, ms, leagues = ['eng.1'], tables = []) {
  for (let left = ms; left > 0; left -= 2 * MIN) {
    await c.advance(Math.min(left, 2 * MIN));
    await c.command('watch', {id: 'view-1', leagues, tables});
  }
}
const live = () => eplWith([{at: START - HOUR, state: 'in'}]);

test('nothing is fetched until a view watches, and polling stops when its lease lapses', async () => {
  const c = loadTimed({respond: espn({scoreboard: live})});
  await c.advance(30 * MIN);
  assert.equal(c.requests.length, 0, 'no view, no requests');
  await watch(c);
  await c.advance(10_000);
  assert.equal(times(c).length, 1);
  await c.advance(4 * HOUR);
  const before = times(c).length;
  await c.advance(4 * HOUR);
  assert.equal(times(c).length, before, 'the five-minute lease ran out, so polling stopped');
  assert.deepEqual(c.last().leagues, []);
});

test('two placements showing the same league share one poll', async () => {
  const c = loadTimed({respond: espn({scoreboard: live})});
  await watch(c, ['eng.1'], 'a');
  await watch(c, ['eng.1'], 'b');
  await c.advance(5 * MIN);
  const n = times(c).length;
  assert.ok(n >= 10 && n <= 11, `one 30 s poll, not two: ${n} in 5 minutes`);
});

test('the interval follows the matches: live 30 s, kick-off soon 2 min, later today 15 min, otherwise hourly', async () => {
  const cases = [
    {matches: [{at: START - HOUR, state: 'in'}], gap: 30_000},
    {matches: [{at: START + 10 * MIN, state: 'pre'}], gap: 2 * MIN},
    {matches: [{at: START + 5 * HOUR, state: 'pre'}], gap: 15 * MIN},
    {matches: [{at: START + 3 * DAY, state: 'pre'}], gap: HOUR},
  ];
  for (const {matches, gap} of cases) {
    const c = loadTimed({respond: espn({scoreboard: () => eplWith(matches)})});
    await watch(c);
    await run(c, gap + 20_000);
    const t = times(c);
    assert.equal(t[1] - t[0], gap, JSON.stringify(matches));
  }
});

test('every interval gets up to 20 % jitter', async () => {
  const gaps = [];
  for (const random of [0, 0.5, 0.999]) {
    const c = loadTimed({random: () => random, respond: espn({scoreboard: live})});
    await watch(c);
    await c.advance(40_000);
    const t = times(c);
    gaps.push(t[1] - t[0]);
  }
  assert.deepEqual(gaps, [30_000, 33_000, 35_994]);
});

test('failures back off 1, 2, 5, 10, then 15 minutes, and a success resets the ladder', async () => {
  let fail = true;
  const c = loadTimed({respond: espn({scoreboard: () => (fail ? {status: 500} : live())})});
  await watch(c);
  await run(c, 60 * MIN);
  const t = times(c);
  assert.deepEqual(t.slice(1).map((x, i) => (x - t[i]) / MIN).slice(0, 6), [1, 2, 5, 10, 15, 15]);
  assert.equal(c.last().errors['eng.1'], 'The scores service answered 500');
  fail = false;
  await run(c, 18 * MIN);
  const after = times(c);
  assert.equal(after.at(-1) - after.at(-2), 30_000, 'back to the live interval');
  assert.equal(c.last().errors['eng.1'], undefined);
});

test('429 and 503 honour Retry-After, and wait 15 minutes without it', async () => {
  for (const [status, headers, wait] of [[429, {'Retry-After': '120'}, 2 * MIN], [503, {}, 15 * MIN], [429, {'Retry-After': '1'}, MIN]]) {
    let n = 0;
    const c = loadTimed({respond: espn({scoreboard: () => (n++ === 0 ? {status, headers} : live())})});
    await watch(c);
    await c.advance(wait - 1000);
    await watch(c);
    assert.equal(times(c).length, 1, `${status} ${JSON.stringify(headers)}: not before ${wait / MIN} min`);
    await c.advance(2000);
    assert.equal(times(c).length, 2);
  }
});

test('with nothing left to play today, the next match day’s fixtures fill the ticker, read every 6 hours at most', async () => {
  const next = eplWith([{at: START + 26 * HOUR, state: 'pre'}, {at: START + 28 * HOUR, state: 'pre'}]);
  const c = loadTimed({respond: espn({scoreboard: (_, url) => (url.includes('?dates=') ? next : board('eng.1'))})});
  await watch(c);
  await c.advance(30_000);
  const dated = c.requests.filter(r => r.url.includes('?dates='));
  assert.equal(dated.length, 1);
  assert.match(dated[0].url, /\/soccer\/eng\.1\/scoreboard\?dates=20261129$/, 'the calendar’s next day after today');
  const m = c.last().matches;
  assert.equal(m.filter(x => x.final).length, board('eng.1').events.length, 'today’s results stay');
  assert.equal(m.filter(x => x.state === 'pre').length, 2, 'and the next fixtures follow');
  await run(c, 5 * HOUR);
  assert.equal(c.requests.filter(r => r.url.includes('?dates=')).length, 1, 'kick-off times are kept for 6 hours');
});

test('a break of more than 8 days says when the league is back and polls twice a day', async () => {
  const back = START + 14 * DAY;
  const today = board('eng.1');
  today.leagues[0].calendar = ['2026-11-28T08:00Z', new Date(back).toISOString().slice(0, 10) + 'T08:00Z'];
  const c = loadTimed({respond: espn({scoreboard: (_, url) => (url.includes('?dates=') ? eplWith([{at: back + HOUR, state: 'pre'}]) : today)})});
  await watch(c);
  await c.advance(30_000);
  assert.equal(c.last().breaks['eng.1'].back, back + HOUR);
  assert.ok(!c.last().matches.some(m => m.state === 'pre'), 'fixtures two weeks out stay off the ticker');
  await run(c, 13 * HOUR);
  const t = times(c);
  assert.equal(t[1] - t[0], 12 * HOUR);
});

test('clubs to follow come from one club list a week, only for domestic leagues', async () => {
  const c = loadTimed({respond: espn()});
  await watch(c, ['eng.1', 'uefa.champions']);
  await c.advance(30_000);
  const clubs = c.last().clubs;
  assert.equal(clubs['eng.1'].length, 20);
  assert.deepEqual(Object.keys(clubs), ['eng.1'], 'European competitions draw from the leagues');
  assert.deepEqual(clubs['eng.1'].map(x => x.name), [...clubs['eng.1'].map(x => x.name)].sort((a, b) => a.localeCompare(b)));
  await run(c, 6 * HOUR, ['eng.1', 'uefa.champions']);
  assert.equal(c.requests.filter(r => r.url.includes('/teams')).length, 1);
});

test('a table is read only while one is shown, at most every 6 hours, and again after a match ends', async () => {
  let state = 'in';
  const c = loadTimed({respond: espn({scoreboard: (_, url) => (url.includes('?dates=') ? eplWith([]) : eplWith([{at: START - HOUR, state}]))})});
  const tableReads = () => c.requests.filter(r => r.url.includes('/standings')).length;
  await watch(c);
  await run(c, 10 * MIN);
  assert.equal(tableReads(), 0, 'no table on screen');
  assert.deepEqual(c.last().tables, {});
  await run(c, 2 * MIN, ['eng.1'], ['eng.1']);
  await c.advance(1000);
  assert.equal(tableReads(), 1);
  const table = c.last().tables['eng.1'];
  assert.equal(table.groups[0].rows.length, 20);
  const top = table.groups[0].rows[0];
  assert.equal(top.rank, 1);
  assert.equal(top.abbr, 'ARS');
  assert.deepEqual([top.played, top.won, top.drawn, top.lost, top.points], [12, 9, 2, 1, 29]);
  assert.match(top.zone.color, /^#[0-9a-f]{6}$/);
  await run(c, 60 * MIN, ['eng.1'], ['eng.1']);
  assert.equal(tableReads(), 1, 'kept while nothing ended');
  state = 'post';
  await run(c, 2 * MIN, ['eng.1'], ['eng.1']);
  assert.equal(tableReads(), 1, 'not at the final whistle');
  await run(c, 6 * MIN, ['eng.1'], ['eng.1']);
  assert.equal(tableReads(), 2, 'a few minutes after it');
});

test('conference tables keep their groups', async () => {
  const c = loadTimed({respond: espn()});
  await c.command('watch', {id: 'v', leagues: ['usa.1'], tables: ['usa.1']});
  await c.advance(30_000);
  await c.command('watch', {id: 'v', leagues: ['usa.1'], tables: ['usa.1']});
  await c.advance(1000);
  assert.deepEqual(c.last().tables['usa.1'].groups.map(g => [g.name, g.rows.length]), [['Eastern Conference', 15], ['Western Conference', 15]]);
});

test('detail reads one match’s summary: timeline, lineups, stats and highlights', async () => {
  const c = loadTimed({respond: url => (url.includes('/summary') ? {json: file(url.includes('esp.1') ? 'esp.1-summary-401882787' : 'uefa.champions-summary-401915378')} : {status: 404})});
  await assert.rejects(c.command('detail', {id: 'eng.1:../x'}), /Not a match/);
  await assert.rejects(c.command('detail', {id: 'xyz:1'}), /Not a match/);
  const d = await c.command('detail', {id: 'esp.1:401882787'});
  assert.match(c.requests[0].url, /\/soccer\/esp\.1\/summary\?event=401882787$/);
  const goals = d.timeline.filter(t => t.kind === 'goal');
  assert.equal(goals.length, 2);
  assert.ok(goals.every(g => ['home', 'away'].includes(g.side) && g.players.length));
  assert.ok(d.timeline.some(t => t.kind === 'sub' && t.players.length === 2));
  assert.equal(d.lineups.home.formation, '4-4-2');
  assert.equal(d.lineups.home.xi.length, 11);
  assert.equal(d.lineups.home.xi[0].position, 'G', 'goalkeeper first');
  assert.ok(d.stats.home.possession + d.stats.away.possession > 99);
  assert.ok(d.videos.length > 0);
  assert.ok(d.videos.every(v => /^https:\/\/espnmedia-cdn\.akamaized\.net\/espn\/media\/.+\.mp4$/.test(v.mp4)));
  assert.equal(d.attendance, null, 'zero means unknown');
  assert.equal(d.venue.name, 'Mestalla Stadium');
  await c.command('detail', {id: 'esp.1:401882787'});
  assert.equal(c.requests.filter(r => r.url.includes('/summary')).length, 1, 'cached');
  const ucl = await c.command('detail', {id: 'uefa.champions:401915378'});
  assert.equal(ucl.timeline.filter(t => t.kind === 'goal').length, 5);
  assert.equal(ucl.recap, 'Gordon scores twice as Barcelona cruise in Azerbaijan');
});

test('a restart shows this morning’s scores, clubs and table at once', async () => {
  const first = loadTimed({respond: espn({scoreboard: () => eplWith([{at: START + 3 * HOUR, state: 'pre'}])})});
  await first.command('watch', {id: 'v', leagues: ['eng.1'], tables: ['eng.1']});
  await first.advance(30_000);
  await first.command('watch', {id: 'v', leagues: ['eng.1'], tables: ['eng.1']});
  await first.advance(1000);
  const second = loadTimed({respond: espn(), storage: first.storage, start: START + 5 * MIN});
  await second.command('watch', {id: 'v', leagues: ['eng.1'], tables: ['eng.1']});
  const data = second.last();
  assert.equal(data.matches.length, 1, 'scores before any request');
  assert.equal(data.clubs['eng.1'].length, 20);
  assert.equal(data.tables['eng.1'].groups[0].rows.length, 20);
  await run(second, 4 * MIN);
  assert.equal(times(second).length, 0, 'not due yet');
});

test('Retry resets the backoff, at most every 30 seconds', async () => {
  const c = loadTimed({respond: espn({scoreboard: () => ({status: 500})})});
  await watch(c);
  await run(c, 40 * MIN);
  const before = times(c).length;
  assert.deepEqual(await c.command('refresh'), {ok: true});
  await c.advance(1000);
  assert.equal(times(c).length, before + 1);
  assert.deepEqual(await c.command('refresh'), {ok: false}, 'a second tap within 30 s does nothing');
});
