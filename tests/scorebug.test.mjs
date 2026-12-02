import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, sample, manifest} from './harness.mjs';
import {readFileSync} from 'node:fs';

// Recorded ESPN replies from 2026-11-29 (tests/scorebug/espn). The test clock starts at
// 12:00 UTC that day, six hours before the NFL's early games.
const START = Date.UTC(2026, 10, 29, 12);
const MIN = 60_000, HOUR = 60 * MIN;
const board = name => sample('scorebug', `espn/${name}-scoreboard-20261129.json`);
const NFL = () => board('football-nfl');

// One NFL reply with its games moved: `at` is each game's start, `state` its state.
function nflWith(games) {
  const json = NFL();
  json.events = json.events.slice(0, games.length).map((event, i) => {
    const {at, state} = games[i];
    event.date = new Date(at).toISOString();
    event.status.type.state = state;
    event.status.type.completed = state === 'post';
    for (const c of event.competitions) c.status = event.status;
    return event;
  });
  return json;
}

// Routes requests to recorded replies; `scoreboard` may be a function of the request count.
function espn({scoreboard = () => NFL(), teams = true, summary} = {}) {
  let boards = 0;
  return (url) => {
    if (url.includes('/scoreboard')) {
      const reply = scoreboard(boards++, url);
      return reply?.status ? reply : {json: reply};
    }
    if (url.includes('/teams')) {
      if (!teams) return {status: 500};
      const name = url.includes('/football/nfl/') ? 'football-nfl' : url.includes('/basketball/nba/') ? 'basketball-nba'
        : url.includes('/hockey/nhl/') ? 'hockey-nhl' : url.includes('/baseball/mlb/') ? 'baseball-mlb'
        : url.includes('/basketball/wnba/') ? 'basketball-wnba' : url.includes('/womens-college-basketball/') ? 'basketball-womens-college-basketball'
        : url.includes('college-football') ? 'football-college-football' : 'basketball-mens-college-basketball';
      return {json: sample('scorebug', `espn/${name}-teams.json`)};
    }
    if (url.includes('/summary')) return summary ? summary(url) : {json: sample('scorebug', 'espn/summary-nfl-final.json')};
    return {status: 404};
  };
}
const scoreboardTimes = c => c.requests.filter(r => r.url.includes('/scoreboard')).map(r => r.at);
// Record when each request was made, on the test clock.
function timed(connector) {
  const original = connector.requests.push.bind(connector.requests);
  connector.requests.push = request => original({...request, at: connector.clock.now - START});
  return connector;
}
const load = (options = {}) => timed(loadConnector('scorebug', {start: START, random: () => 0, ...options}));
const watch = (c, leagues = ['nfl'], id = 'view-1') => c.command('watch', {id, leagues});
// Let time pass with a view on screen: it renews its lease every two minutes, as view.js does.
async function run(c, ms, leagues = ['nfl']) {
  for (let left = ms; left > 0; left -= 2 * MIN) {
    await c.advance(Math.min(left, 2 * MIN));
    await watch(c, leagues);
  }
}

test('the manifest asks for the hosts, routes and commands the connector uses', () => {
  const m = manifest('scorebug');
  assert.equal(m.id, 'plugin.dashledge.scorebug');
  assert.deepEqual(m.connector.commands, ['watch', 'refresh', 'detail']);
  assert.equal(m.sources, undefined, 'no connection to set up');
  assert.ok(m.media[0].startsWith('https://espnmedia-cdn.akamaized.net/'));
  assert.ok(m.images.includes('https://game-thumbs.swvn.io/*/*/*/thumb.png'), 'only wide matchup thumbs from Game Thumbs');
});

test('every league’s scoreboard becomes games with home and away from homeAway, not order', async () => {
  const leagues = {nfl: 'football-nfl', nba: 'basketball-nba', nhl: 'hockey-nhl', mlb: 'baseball-mlb', cfb: 'football-college-football',
    cbb: 'basketball-mens-college-basketball', wcbb: 'basketball-womens-college-basketball'};
  const c = load({respond: url => {
    const key = Object.entries(leagues).find(([, name]) => url.includes(name.replace('-', '/')))?.[1];
    return url.includes('/scoreboard') && key ? {json: board(key)} : {json: {sports: []}};
  }});
  await watch(c, Object.keys(leagues));
  await c.advance(20_000);
  const data = c.last();
  assert.deepEqual(data.leagues.sort(), Object.keys(leagues).sort());
  for (const key of ['nfl', 'nba', 'nhl', 'cfb', 'cbb', 'wcbb']) assert.ok(data.games.some(g => g.league === key), key);
  // Women's college: Division I only, like the men's, and in quarters.
  assert.match(c.requests.find(r => r.url.includes('/womens-college-basketball/scoreboard')).url, /\?groups=50&limit=400$/);
  const wcbb = data.games.filter(g => g.league === 'wcbb');
  assert.equal(wcbb.length, 70, 'every D-I game that day');
  assert.equal(wcbb.filter(g => g.home.rank || g.away.rank).length, 10, 'ten with a Top 25 team');
  assert.ok(wcbb.every(g => g.label === 'NCAAW' && g.state === 'post' && g.home.periods.length >= 4), 'four quarters');
  const saints = data.games.find(g => g.league === 'nfl' && (g.home.abbr === 'NO' || g.away.abbr === 'NO'));
  assert.deepEqual([saints.away.abbr, saints.home.abbr], ['NO', 'CIN'], 'NO @ CIN');
  assert.match(saints.id, /^nfl:\d+$/);
  // The recorded MLB reply is spring training in February: the season hasn't started.
  assert.ok(data.seasons.mlb.starts > START + 60 * 24 * HOUR);
  assert.ok(!data.games.some(g => g.league === 'mlb'), 'off-season games stay out of the ticker');
});

test('WNBA games normalize like the NBA’s, with slugs for Game Thumbs', async () => {
  // A WNBA Saturday, 2026-08-15, read late that evening.
  const c = timed(loadConnector('scorebug', {start: Date.UTC(2026, 7, 16, 6), random: () => 0, respond: url => (url.includes('/scoreboard')
    ? {json: sample('scorebug', 'espn/basketball-wnba-scoreboard-20260815.json')} : espn()(url))}));
  await c.command('watch', {id: 'v', leagues: ['wnba']});
  await c.advance(20_000);
  const data = c.last();
  assert.match(c.requests.find(r => r.url.includes('/scoreboard')).url, /\/basketball\/wnba\/scoreboard$/);
  assert.equal(data.games.length, 3);
  assert.deepEqual(data.games.map(g => `${g.away.abbr} @ ${g.home.abbr}`), ['NY @ CON', 'LA @ WSH', 'MIN @ LV']);
  assert.ok(data.games.every(g => g.league === 'wnba' && g.label === 'WNBA' && g.final && g.home.periods.length >= 4));
  const lv = data.games.find(g => g.home.abbr === 'LV');
  assert.equal(lv.home.slug, 'las-vegas-aces');
  assert.equal(data.teams.wnba.length, sample('scorebug', 'espn/basketball-wnba-teams.json').sports[0].leagues[0].teams.length,
    'a pro league: every team is offered as a favorite');
  assert.ok(!data.seasons.wnba, 'in season');
});

test('nothing is fetched until a view watches, and polling stops when its lease lapses', async () => {
  const c = load({respond: espn()});
  await c.advance(30 * MIN);
  assert.equal(c.requests.length, 0, 'no view, no requests');
  await watch(c);
  await c.advance(10_000);
  assert.equal(scoreboardTimes(c).length, 1);
  await c.advance(4 * HOUR);
  const before = scoreboardTimes(c).length;
  await c.advance(4 * HOUR);
  assert.equal(scoreboardTimes(c).length, before, 'the five-minute lease ran out, so polling stopped');
  assert.deepEqual(c.last().leagues, [], 'a lapsed league leaves the published data');
});

test('two placements showing the same league share one poll', async () => {
  const c = load({respond: espn({scoreboard: () => nflWith([{at: START, state: 'in'}])})});
  await watch(c, ['nfl'], 'a');
  await watch(c, ['nfl'], 'b');
  await c.advance(5 * MIN);
  const times = scoreboardTimes(c);
  assert.ok(times.length >= 10 && times.length <= 11, `one 30 s poll, not two: ${times.length} in 5 minutes`);
});

test('the interval follows the games: live 30 s, a start soon 2 min, later today 15 min, done 60 min', async () => {
  const cases = [
    {games: [{at: START - HOUR, state: 'in'}], gap: 30_000},
    {games: [{at: START + 10 * MIN, state: 'pre'}], gap: 2 * MIN},
    {games: [{at: START + 5 * HOUR, state: 'pre'}], gap: 15 * MIN},
    {games: [{at: START + 3 * 24 * HOUR, state: 'pre'}], gap: HOUR},
    {games: [{at: START - 5 * HOUR, state: 'post'}], gap: HOUR},
  ];
  for (const {games, gap} of cases) {
    const c = load({respond: espn({scoreboard: () => nflWith(games)})});
    await watch(c);
    await run(c, gap + 5000);
    const times = scoreboardTimes(c);
    assert.equal(times.length, 2, `${games[0].state} at ${(games[0].at - START) / MIN} min: ${times}`);
    assert.equal(times[1] - times[0], gap);
  }
  // A start 40 minutes off: the next look is 15 minutes before it, then every 2 minutes.
  const c = load({respond: espn({scoreboard: () => nflWith([{at: START + 40 * MIN, state: 'pre'}])})});
  await watch(c);
  await run(c, 30 * MIN);
  assert.deepEqual(scoreboardTimes(c), [0, 15 * MIN, 25 * MIN, 27 * MIN, 29 * MIN]);
});

test('between seasons, the last final stays out of the ticker and the league is read twice a day', async () => {
  // ESPN's WNBA scoreboard on 2026-12-01: the season's last final, from October 31.
  const start = Date.UTC(2026, 11, 1, 12);
  const c = timed(loadConnector('scorebug', {start, random: () => 0, respond: url => (url.includes('/scoreboard')
    ? {json: sample('scorebug', 'espn/basketball-wnba-scoreboard-offseason-20261201.json')} : {status: 404})}));
  await c.command('watch', {id: 'v', leagues: ['wnba']});
  for (let left = 13 * HOUR; left > 0; left -= 2 * MIN) {
    await c.advance(2 * MIN);
    await c.command('watch', {id: 'v', leagues: ['wnba']});
  }
  const data = c.last();
  assert.deepEqual(data.games, [], 'no month-old final');
  assert.deepEqual(data.seasons.wnba, {ended: true});
  const times = scoreboardTimes(c);
  assert.equal(times[1] - times[0], 12 * HOUR, 'twice a day, not hourly');
});

test('every interval gets up to 20 % jitter, so installs don’t arrive together', async () => {
  const gaps = [];
  for (const random of [0, 0.5, 0.999]) {
    const c = load({random: () => random, respond: espn({scoreboard: () => nflWith([{at: START, state: 'in'}])})});
    await watch(c);
    await c.advance(40_000);
    const times = scoreboardTimes(c);
    gaps.push(times[1] - times[0]);
  }
  assert.deepEqual(gaps, [30_000, 33_000, 35_994]);
});

test('failures back off 1, 2, 5, 10, then 15 minutes, and a success resets the ladder', async () => {
  let fail = true;
  const c = load({respond: espn({scoreboard: () => (fail ? {status: 500} : nflWith([{at: START - HOUR, state: 'in'}]))})});
  await watch(c);
  await run(c, 60 * MIN);
  const times = scoreboardTimes(c);
  const gaps = times.slice(1).map((t, i) => (t - times[i]) / MIN);
  assert.deepEqual(gaps.slice(0, 6), [1, 2, 5, 10, 15, 15]);
  assert.equal(c.last().errors.nfl, 'The scores service answered 500');
  fail = false;
  await run(c, 18 * MIN);
  const after = scoreboardTimes(c);
  assert.equal(after.at(-1) - after.at(-2), 30_000, 'back to the live interval');
  assert.equal(c.last().errors.nfl, undefined);
});

test('429 and 503 honour Retry-After, and wait 15 minutes without it', async () => {
  for (const [headers, wait] of [[{'Retry-After': '120'}, 2 * MIN], [{}, 15 * MIN], [{'Retry-After': '1'}, MIN]]) {
    let n = 0;
    const c = load({respond: espn({scoreboard: () => (n++ === 0 ? {status: 429, headers} : NFL())})});
    await watch(c);
    await c.advance(wait - 1000);
    await watch(c);
    assert.equal(scoreboardTimes(c).length, 1, `${JSON.stringify(headers)}: not before ${wait / MIN} min`);
    await c.advance(2000);
    assert.equal(scoreboardTimes(c).length, 2);
  }
});

test('team slugs for Game Thumbs come from one teams list a week', async () => {
  const c = load({respond: espn()});
  await watch(c);
  await c.advance(10_000);
  const teamsCalls = () => c.requests.filter(r => r.url.includes('/teams')).length;
  assert.equal(teamsCalls(), 1);
  const g = c.last().games.find(x => x.away.abbr === 'NO');
  assert.deepEqual([g.away.slug, g.home.slug], ['new-orleans-saints', 'cincinnati-bengals']);
  await run(c, 6 * HOUR);
  assert.equal(teamsCalls(), 1, 'kept, not fetched with every scoreboard');
  // Restarting reads the list from storage.
  const again = load({respond: espn(), storage: c.storage});
  await watch(again);
  await again.advance(10_000);
  assert.equal(again.requests.filter(r => r.url.includes('/teams')).length, 0);
});

test('a restart shows this morning’s scores at once and polls when they’re due', async () => {
  const first = load({respond: espn()});
  await watch(first);
  await first.advance(10_000);
  const second = load({respond: espn(), storage: first.storage, start: START + 5 * MIN});
  await watch(second);
  assert.ok(second.last().games.length > 0, 'scores before any request');
  await run(second, 4 * MIN);
  assert.equal(scoreboardTimes(second).length, 0, 'not due yet: the board is 5 minutes old');
  await run(second, 10 * MIN);
  assert.equal(scoreboardTimes(second).length, 1);
});

test('Retry resets the backoff, at most every 30 seconds', async () => {
  const c = load({respond: espn({scoreboard: () => ({status: 500})})});
  await watch(c);
  await run(c, 40 * MIN);
  const before = scoreboardTimes(c).length;
  assert.deepEqual(await c.command('refresh'), {ok: true});
  await c.advance(1000);
  assert.equal(scoreboardTimes(c).length, before + 1);
  assert.deepEqual(await c.command('refresh'), {ok: false}, 'a second tap within 30 s does nothing');
});

test('detail reads one game’s summary and keeps it while the game isn’t live', async () => {
  const c = load({respond: espn()});
  await assert.rejects(c.command('detail', {id: 'nfl:../x'}), /Not a game/);
  await assert.rejects(c.command('detail', {id: 'xfl:1'}), /Not a game/);
  const d = await c.command('detail', {id: 'nfl:401873087'});
  assert.ok(d.linescore && Array.isArray(d.videos));
  assert.ok(d.videos.every(v => !v.mp4 || /^https:\/\/espnmedia-cdn\.akamaized\.net\/.+\.mp4$/.test(v.mp4)));
  await c.command('detail', {id: 'nfl:401873087'});
  assert.equal(c.requests.filter(r => r.url.includes('/summary')).length, 1, 'cached');
  assert.match(c.requests.find(r => r.url.includes('/summary')).url, /\/football\/nfl\/summary\?event=401873087$/);
});

test('summaries from every sport keep their sections', () => {
  // The adapter is plain script: load it once to reach normalizeSummary.
  const c = load();
  return Promise.all(['nfl-final', 'nba-final', 'wnba-final', 'nhl-final', 'cfb-final', 'nfl-pre'].map(async name => {
    const key = name.split('-')[0];
    const id = `${key}:1`;
    const one = load({respond: espn({summary: () => ({json: sample('scorebug', `espn/summary-${name}.json`)})})});
    const d = await one.command('detail', {id});
    assert.ok(d.league === key, name);
    if (name.endsWith('final')) assert.ok(d.linescore.home.length && d.linescore.away.length, `${name} line score`);
    for (const v of d.videos) assert.ok(v.title && v.thumb, `${name} video`);
  })).finally(() => c);
});

test('the teams a placement can pick as favorites are published for pro leagues, by name', async () => {
  const c = load({respond: espn()});
  await watch(c, ['nfl']);
  await c.advance(20_000);
  const teams = c.last().teams?.nfl;
  assert.equal(teams?.length, 32, 'every NFL team');
  assert.ok(teams.every(t => /^\d+$/.test(t.id) && t.name && t.abbr), 'id, name and abbreviation');
  assert.deepEqual(teams.map(t => t.name), [...teams.map(t => t.name)].sort((a, b) => a.localeCompare(b)), 'sorted by name');
  assert.equal(c.requests.filter(r => r.url.includes('/teams')).length, 1, 'one team list fetch');
  // College has hundreds of teams: the view offers today's instead.
  const college = load({respond: espn({scoreboard: () => board('basketball-womens-college-basketball')})});
  await watch(college, ['wcbb']);
  await college.advance(20_000);
  assert.ok(college.last().games.length > 0);
  assert.equal(college.last().teams.wcbb, undefined, 'no women’s college team list');
});

test('a favorite setting for every league, offered at run time, named as the view names them', () => {
  const m = manifest('scorebug');
  assert.ok(m.permissions.includes('settings.choices'));
  const view = readFileSync(new URL('../plugins/scorebug/view/view.js', import.meta.url), 'utf8');
  assert.match(view, /const favSetting = key => 'fav' \+ key\[0\]\.toUpperCase\(\) \+ key\.slice\(1\);/);
  for (const key of ['nfl', 'nba', 'wnba', 'nhl', 'mlb', 'cfb', 'cbb', 'wcbb']) {
    const id = 'fav' + key[0].toUpperCase() + key.slice(1);
    const s = m.settings.find(x => x.id === id);
    assert.ok(s && s.type === 'multi' && s.dynamic === true, `${id} is a dynamic multi setting`);
  }
  assert.ok(m.settings.some(s => s.id === 'favoritesOnly' && s.type === 'toggle'));
  // "Only favorites" on a day none of them play says so, instead of "No games today".
  assert.match(view, /favoritesHid = games\.length < all\.length/);
  assert.match(view, /None of your favorites play today/);
  assert.ok(m.settings.length <= 16, 'within the host limit');
});
