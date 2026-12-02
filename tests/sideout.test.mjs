import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, sample, manifest} from './harness.mjs';

const LEAGUES = ['womens-college-volleyball', 'mens-college-volleyball'];

test('the manifest asks for the hosts, routes and settings the plugin uses', () => {
  const m = manifest('sideout');
  assert.equal(m.id, 'plugin.dashledge.sideout');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com', 'https://a.espncdn.com', 'https://espnmedia-cdn.akamaized.net']);
  assert.deepEqual(m.connector.commands, ['watch', 'refresh', 'detail']);
  assert.equal(m.sources, undefined, 'no connection to set up');
  assert.deepEqual(m.settings.find(s => s.id === 'leagues').options.map(o => o.value), LEAGUES);
  const look = m.settings.find(s => s.id === 'look');
  assert.equal(look.default, 'hardwood');
  assert.deepEqual(look.options.map(o => o.value), ['hardwood', 'sand', 'arena']);
  for (const fav of ['favWomen', 'favMen']) {
    const s = m.settings.find(x => x.id === fav);
    assert.ok(s?.dynamic && s.type === 'multi', fav);
  }
});

// ── The adapter, through `watch`, on recorded ESPN replies (tests/sideout/espn, from
// scripts/sideout/record.mjs). ────────────────────────────────────────────────────────

const W = 'womens-college-volleyball', M = 'mens-college-volleyball';
const file = name => sample('sideout', `espn/${name}.json`);
const boardFor = (key, url) => (key === W ? (url.includes('dates=') ? `w-scoreboard-${url.match(/dates=(\d{8})/)[1]}` : 'w-scoreboard-20261128') : 'm-scoreboard-20260502');
function espn({scoreboard} = {}) {
  let boards = 0;
  return url => {
    const key = url.includes(`/${W}/`) ? W : url.includes(`/${M}/`) ? M : '';
    if (url.includes('/scoreboard')) {
      const reply = scoreboard ? scoreboard(boards++, url, key) : file(boardFor(key, url));
      return reply?.status ? reply : {json: reply};
    }
    if (url.includes('/rankings')) return {json: file(key === W ? 'w-rankings' : 'm-rankings')};
    if (url.includes('/teams/183/schedule')) return {json: file('w-schedule-183')};
    if (url.includes('/summary?event=401883967')) return {json: file('w-summary-401883967')};
    return {status: 404};
  };
}
const START = Date.UTC(2026, 10, 28, 23);
const load = (options = {}) => loadConnector('sideout', {start: START, random: () => 0, ...options});
const watch = (c, leagues = [W], extra = {}, id = 'view-1') => c.command('watch', {id, leagues, ...extra});
const only = name => () => file(name);

test('a finished day becomes matches: sets won, points per set, winner and poll rank', async () => {
  const c = load({respond: espn()});
  await watch(c);
  await c.advance(5_000);
  const {matches} = c.last();
  assert.equal(matches.length, 12);
  const lou = matches.find(m => m.home.abbr === 'LOU');
  assert.equal(lou.away.abbr, 'SMU');
  assert.match(lou.id, /^womens-college-volleyball:\d+$/);
  assert.equal(lou.final, true);
  assert.equal(lou.set, 4);
  assert.deepEqual(lou.home.points, [25, 24, 25, 27]);
  assert.deepEqual(lou.away.points, [21, 26, 22, 25]);
  assert.equal(lou.home.sets, 3);
  assert.equal(lou.away.sets, 1);
  assert.ok(lou.home.winner);
  assert.equal(lou.home.rank, 4, 'the poll rank the week they played');
  assert.equal(lou.home.seed, null);
  assert.equal(lou.round, null);
  assert.match(lou.home.logo, /^https:\/\/a\.espncdn\.com\/i\/teamlogos\/ncaa\/500\/\d+\.png$/);
  assert.match(lou.home.color, /^#[0-9a-f]{6}$/);
  assert.equal(lou.home.record, '28-4');
  // Every final's sets add up from its set scores.
  for (const m of matches.filter(x => x.final)) {
    const won = side => m[side].points.filter((p, i) => p > m[side === 'home' ? 'away' : 'home'].points[i]).length;
    assert.equal(won('home'), m.home.sets, m.id);
    assert.equal(won('away'), m.away.sets, m.id);
  }
});

test('in the NCAA tournament the curated rank is a seed, not a poll rank', async () => {
  const c = load({respond: espn({scoreboard: only('w-scoreboard-20261203')})});
  await watch(c);
  await c.advance(5_000);
  const {matches} = c.last();
  assert.equal(matches.length, 18);
  for (const m of matches) {
    assert.equal(m.round.key, 'first');
    assert.equal(m.home.rank, null);
    assert.equal(m.away.rank, null);
  }
  const ones = matches.filter(m => m.home.seed === 1).map(m => m.home.abbr).sort();
  assert.deepEqual(ones, ['LOU', 'NEB', 'PITT', 'UK'], 'four regional top seeds');
  const marq = matches.find(m => m.home.abbr === 'MARQ');
  assert.equal(marq.home.seed, 8, 'a seed though Marquette is unranked in the poll');
  assert.equal(marq.away.seed, null, 'an unseeded opponent (99) has none');
  assert.equal(marq.state, 'pre');
  assert.equal(marq.tv, 'ESPN+');
});

test('tournament headlines name every round, the bare final included', async () => {
  const seen = {};
  for (const day of ['20251204', '20251206', '20251212', '20251218', '20251221']) {
    const c = load({respond: espn({scoreboard: only(`w-scoreboard-${day}`)})});
    await watch(c);
    await c.advance(5_000);
    seen[day] = [...new Set(c.last().matches.map(m => m.round?.key))];
  }
  assert.deepEqual(seen, {'20251204': ['first'], '20251206': ['second'], '20251212': ['regional'], '20251218': ['semi'], '20251221': ['final']});
  const c = load({respond: espn({scoreboard: only('m-scoreboard-20260502')})});
  await watch(c, [M]);
  await c.advance(5_000);
  const men = c.last().matches;
  assert.ok(men.every(m => m.round?.key === 'regional-final'));
  assert.ok(men.some(m => m.home.points.length === 5), 'a five-setter');
});

test('a strange event is skipped and the rest kept', async () => {
  const json = file('w-scoreboard-20261128');
  json.events[0].competitions[0].competitors = [];
  json.events[1].id = '../../x';
  json.events[2].competitions[0].competitors[0].team.logo = 'https://evil.example/x.png';
  const c = load({respond: espn({scoreboard: () => json})});
  await watch(c);
  await c.advance(5_000);
  const {matches} = c.last();
  assert.equal(matches.length, 10);
  assert.ok(matches.some(m => m.home.logo === '' || m.away.logo === ''), 'an unexpected logo URL is dropped');
});
