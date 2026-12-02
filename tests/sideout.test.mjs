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
// A dated board: the recorded one for that day, else ESPN's empty day (same calendar).
const RECORDED = ['20261128', '20261203', '20251204', '20251206', '20251212', '20251218', '20251221'];
function known(key, url) {
  const day = url.match(/dates=(\d{8})/)?.[1];
  if (key === M) return file(day && day !== '20260502' ? 'm-scoreboard-offseason' : 'm-scoreboard-20260502');
  if (!day || RECORDED.includes(day)) return file(boardFor(key, url));
  const empty = file('w-scoreboard-20261203');
  empty.events = [];
  empty.day = {date: `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`};
  return empty;
}
function espn({scoreboard} = {}) {
  let boards = 0;
  return url => {
    const key = url.includes(`/${W}/`) ? W : url.includes(`/${M}/`) ? M : '';
    if (url.includes('/scoreboard')) {
      const reply = scoreboard && !url.includes('dates=') ? scoreboard(boards++, url, key) : known(key, url);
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
    const start = Date.UTC(+day.slice(0, 4), +day.slice(4, 6) - 1, +day.slice(6, 8), 23);
    const c = load({start, respond: espn({scoreboard: only(`w-scoreboard-${day}`)})});
    await watch(c);
    await c.advance(5_000);
    seen[day] = [...new Set(c.last().matches.map(m => m.round?.key))];
  }
  assert.deepEqual(seen, {'20251204': ['first'], '20251206': ['second'], '20251212': ['regional'], '20251218': ['semi'], '20251221': ['final']});
  const c = load({start: Date.UTC(2026, 4, 2, 23), respond: espn({scoreboard: only('m-scoreboard-20260502')})});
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

// ── Polling ─────────────────────────────────────────────────────────────────────────
const MIN = 60_000, HOUR = 60 * MIN;
// Move the clock like a view on screen would: its lease renewed every two minutes.
async function keep(c, ms, leagues = [W], extra = {}) {
  for (let left = ms; left > 0; left -= 2 * MIN) {
    await c.advance(Math.min(2 * MIN, left));
    await watch(c, leagues, extra);
  }
}
const boards = c => c.requests.filter(r => r.url.includes('/scoreboard') && !r.url.includes('dates='));
// The recorded Saturday with Louisville–SMU put back into the 4th set at 22–24.
function liveBoard() {
  const json = file('w-scoreboard-20261128');
  const e = json.events.find(x => x.competitions[0].competitors.some(c => c.team.abbreviation === 'LOU'));
  const comp = e.competitions[0];
  e.status = comp.status = {...comp.status, period: 4, type: {...comp.status.type, name: 'STATUS_IN_PROGRESS', state: 'in', completed: false, shortDetail: '4th Set'}};
  for (const c of comp.competitors) {
    c.linescores = c.linescores.slice(0, 4);
    c.linescores[3] = {...c.linescores[3], value: c.homeAway === 'home' ? 24 : 22};
    c.score = c.homeAway === 'home' ? '2' : '1';
    c.winner = false;
  }
  return json;
}

test('a live match is read every 30 seconds, with jitter on top', async () => {
  const c = load({respond: espn({scoreboard: liveBoard})});
  await watch(c);
  await c.advance(5_000);
  const lou = c.last().matches.find(m => m.home.abbr === 'LOU');
  assert.equal(lou.state, 'in');
  assert.equal(lou.set, 4);
  assert.deepEqual([lou.away.points[3], lou.home.points[3]], [22, 24]);
  assert.deepEqual([lou.away.sets, lou.home.sets], [1, 2]);
  const before = boards(c).length;
  await keep(c, 5 * MIN);
  assert.ok(boards(c).length - before >= 9, 'every 30 s');
  const jittery = load({random: () => 0.99, respond: espn({scoreboard: liveBoard})});
  await watch(jittery);
  await jittery.advance(5_000);
  await keep(jittery, 5 * MIN);
  assert.ok(boards(jittery).length < 10, 'up to 20 % longer each time');
});

test('a finished day waits for the next match day; out of season it reads twice a day', async () => {
  const c = load({respond: espn()});
  await watch(c);
  await c.advance(5_000);
  const after = boards(c).length;
  await keep(c, 30 * MIN);
  assert.equal(boards(c).length, after, 'no match left today: not every few minutes');
  // The men's board on 1 December: nothing until 7 January.
  const men = load({start: Date.UTC(2026, 11, 1, 18), respond: espn({scoreboard: only('m-scoreboard-offseason')})});
  await watch(men, [M]);
  await men.advance(5_000);
  const data = men.last();
  assert.equal(data.offseason[M].back, Date.UTC(2027, 0, 7, 7), 'the start of its first calendar day');
  assert.equal(data.matches.length, 0);
  await keep(men, 11 * HOUR, [M]);
  assert.equal(boards(men).length, 1);
  await keep(men, 2 * HOUR, [M]);
  assert.equal(boards(men).length, 2, 'twelve hours later');
});

test('a failure backs off 1, 2, 5 minutes, says so, and recovers on the next try', async () => {
  let fail = 3;
  const c = load({respond: espn({scoreboard: () => (fail-- > 0 ? {status: 500} : file('w-scoreboard-20261128'))})});
  await watch(c);
  await c.advance(5_000);
  assert.equal(c.last().errors[W], 'The scores service answered 500');
  assert.equal(c.last().matches.length, 0);
  await keep(c, MIN);       // 1st retry
  await keep(c, 2 * MIN);   // 2nd
  assert.equal(boards(c).length, 3);
  await keep(c, 4 * MIN);
  assert.equal(boards(c).length, 3, 'the third wait is five minutes');
  await keep(c, MIN + 5_000);
  assert.equal(boards(c).length, 4);
  assert.equal(c.last().errors[W], undefined);
  assert.equal(c.last().matches.length, 12);
});

test('429 follows Retry-After; Retry resets the backoff at most every 30 seconds', async () => {
  let n = 0;
  const c = load({respond: espn({scoreboard: () => (n++ === 0 ? {status: 429, headers: {'retry-after': '600'}} : file('w-scoreboard-20261128'))})});
  await watch(c);
  await c.advance(5_000);
  await keep(c, 9 * MIN);
  assert.equal(boards(c).length, 1, 'waits the ten minutes the service asked for');
  assert.deepEqual(await c.command('refresh'), {ok: true});
  assert.deepEqual(await c.command('refresh'), {ok: false});
  await c.advance(3_000);
  assert.equal(boards(c).length, 2);
  assert.equal(c.last().matches.length, 12);
});

test('nobody watching: the lease runs out and polling stops', async () => {
  const c = load({respond: espn({scoreboard: liveBoard})});
  await watch(c);
  await c.advance(5_000);
  await keep(c, 10 * MIN);
  await c.advance(6 * MIN); // past the last lease
  const n = boards(c).length;
  await c.advance(30 * MIN);
  assert.ok(boards(c).length <= n + 1, 'at most the poll already scheduled');
  assert.deepEqual(c.last().leagues, []);
});

test('the AVCA poll comes with the board, twice a day', async () => {
  const c = load({respond: espn({scoreboard: liveBoard})});
  await watch(c);
  await c.advance(5_000);
  const poll = c.last().rankings[W];
  assert.equal(poll.rows.length, 25);
  assert.equal(poll.week, 'Week 16');
  assert.deepEqual(poll.rows[0].team.abbr, 'NEB');
  assert.equal(poll.rows[0].record, '31-0');
  assert.equal(poll.rows[0].firstPlace, 63);
  await keep(c, 2 * HOUR);
  assert.equal(c.requests.filter(r => r.url.includes('/rankings')).length, 1);
  // Teams to follow: ranked first.
  assert.equal(c.last().teams[W][0].abbr, 'NEB');
  assert.ok(c.last().teams[W].some(t => t.abbr === 'HPU'), 'teams seen on the board too');
});

test('the bracket: tournament days from the calendar, each read once played', async () => {
  const c = load({start: Date.UTC(2026, 11, 3, 18), respond: espn({scoreboard: only('w-scoreboard-20261203')})});
  await watch(c, [W], {bracket: [W]});
  await c.advance(5_000);
  const {rounds} = c.last().bracket[W];
  assert.equal(rounds[0].key, 'first');
  assert.equal(rounds[0].matches.length, 18);
  assert.deepEqual(rounds[0].days, ['20261203']);
  const dated = c.requests.filter(r => r.url.includes('dates=')).map(r => r.url.match(/dates=(\d+)/)[1]);
  assert.ok(dated.includes('20261128'), 'steps back until a day without tournament matches');
  assert.ok(!dated.includes('20261127'));
  assert.ok(dated.includes('20261220'), 'every later calendar day');
  const n = c.requests.length;
  await keep(c, 2 * HOUR, [W], {bracket: [W]});
  assert.equal(c.requests.filter(r => r.url.includes('dates=')).length, dated.length, 'not again within twelve hours');
  assert.ok(c.requests.length > n, 'the board still polls');
  // Without the bracket on screen, none of those reads happen.
  const plain = load({start: Date.UTC(2026, 11, 3, 18), respond: espn({scoreboard: only('w-scoreboard-20261203')})});
  await watch(plain);
  await plain.advance(5_000);
  assert.equal(plain.requests.filter(r => r.url.includes('dates=')).length, 0);
  assert.equal(plain.last().bracket[W], undefined);
});

test('a followed team off the scoreboard comes from its schedule', async () => {
  const c = load({start: Date.UTC(2026, 10, 29, 18), respond: espn({scoreboard: only('w-scoreboard-20261203')})});
  await watch(c, [W], {follow: {[W]: ['183', 'x/../1', '183']}});
  await c.advance(5_000);
  const schedules = () => c.requests.filter(r => r.url.includes('/schedule'));
  assert.deepEqual(schedules().map(r => r.url), [`https://site.api.espn.com/apis/site/v2/sports/volleyball/${W}/teams/183/schedule`]);
  const syr = c.last().matches.find(m => m.followed);
  assert.ok(syr, 'Syracuse’s last result, from the day before');
  assert.equal(syr.final, true);
  assert.ok([syr.home.abbr, syr.away.abbr].includes('SYR'));
  await keep(c, 2 * HOUR, [W], {follow: {[W]: ['183']}});
  assert.equal(schedules().length, 1, 'a schedule every three hours at most');
  assert.ok(c.last().teams[W].some(t => t.id === '183' && t.name === 'Syracuse'));
});

test('a restart shows the last scores at once, without asking ESPN', async () => {
  const storage = {};
  const c = load({storage, respond: espn()});
  await watch(c);
  await c.advance(5_000);
  const again = load({storage, start: START + 30 * MIN, respond: espn({scoreboard: () => ({status: 500})})});
  await watch(again);
  assert.equal(again.last().matches.length, 12);
  assert.equal(again.last().rankings[W].rows.length, 25);
  assert.equal(boards(again).length, 0);
  const stale = load({storage, start: START + 13 * HOUR, respond: espn({scoreboard: () => ({status: 500})})});
  assert.equal(stale.last().matches.length, 0, 'scores older than twelve hours are not shown');
});

test('detail: the tapped match’s summary with its highlights', async () => {
  const c = load({respond: espn()});
  await watch(c);
  await c.advance(5_000);
  const d = await c.command('detail', {id: `${W}:401883967`});
  assert.equal(d.match.home.abbr, 'LOU');
  assert.deepEqual(d.match.home.points, [25, 24, 25, 27]);
  assert.equal(d.venue.name, 'KFC Yum! Center');
  assert.ok(d.videos.length >= 1);
  assert.match(d.videos[0].mp4, /^https:\/\/espnmedia-cdn\.akamaized\.net\/.+\.mp4$/);
  await c.command('detail', {id: `${W}:401883967`});
  assert.equal(c.requests.filter(r => r.url.includes('/summary')).length, 1, 'cached while it’s open');
  await assert.rejects(c.command('detail', {id: `${W}:../1`}), /Not a match/);
});

test('a team nobody follows any more is forgotten after a day, schedule and all', async () => {
  const storage = {};
  const start = Date.UTC(2026, 10, 29, 18);
  const c = load({storage, start, respond: espn({scoreboard: only('w-scoreboard-20261203')})});
  await watch(c, [W], {follow: {[W]: ['183']}});
  await c.advance(5_000);
  assert.ok(JSON.parse(storage[`schedules:${W}`]).schedules['183'], 'kept while followed');
  await keep(c, 25 * HOUR, [W], {follow: {}}); // unfollowed
  assert.equal(JSON.parse(storage[`schedules:${W}`]).schedules['183'], undefined);
  const again = load({storage, start: start + 26 * HOUR, respond: espn({scoreboard: only('w-scoreboard-20261203')})});
  await watch(again);
  assert.ok(!again.last().matches.some(m => m.followed));
  // Storage holds one key per kind and league, never one per day or team.
  assert.deepEqual(Object.keys(storage).sort(), [`board:${W}`, `known:${W}`, `rankings:${W}`, `schedules:${W}`]);
});
