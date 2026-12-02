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
