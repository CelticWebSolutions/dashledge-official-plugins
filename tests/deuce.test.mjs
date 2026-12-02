import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadConnector, sample, manifest} from './harness.mjs';

test('the manifest asks only for ESPN and the settings Deuce uses', () => {
  const m = manifest('deuce');
  assert.equal(m.id, 'plugin.dashledge.deuce');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com']);
  assert.deepEqual(m.connector.commands, ['watch', 'refresh']);
  assert.equal(m.sources, undefined, 'no connection to set up');
  assert.equal(m.images, undefined, 'no images grant');
  const look = m.settings.find(s => s.id === 'look');
  assert.equal(look.default, 'centre');
  assert.deepEqual(look.options.map(o => o.value), ['centre', 'board', 'sheet']);
  assert.deepEqual(m.settings.find(s => s.id === 'tours').default, ['atp', 'wta']);
  assert.equal(m.settings.find(s => s.id === 'follow').dynamic, true);
});

// Recorded ESPN replies (tests/deuce/espn, from scripts/deuce/record.mjs). The test clock starts
// at 22:30 New York time on 1 December 2026, when they were recorded.
const START = Date.UTC(2026, 11, 2, 3, 30);
const file = name => sample('deuce', `espn/${name}.json`);
const tourOf = url => url.match(/\/tennis\/(atp|wta)\//)?.[1];
// Routes each tour's scoreboard to a recorded reply; `boards` maps a tour to a file name or a
// function of the request count.
function espn(boards = {atp: 'atp-now', wta: 'wta-now'}) {
  let n = 0;
  return url => {
    const pick = boards[tourOf(url)];
    if (!url.includes('/scoreboard') || !pick) return {status: 404};
    const reply = typeof pick === 'function' ? pick(n++, url) : file(pick);
    return reply?.status ? reply : {json: reply};
  };
}
const load = (options = {}) => loadConnector('deuce', {start: START, random: () => 0, ...options});
const watch = (c, tours = ['atp', 'wta'], id = 'view-1') => c.command('watch', {id, tours});
const byId = (data, matchId) => data.matches.find(m => m.id === matchId);

test('a WTA 125 week becomes Deuce’s events and matches', async () => {
  const c = load({respond: espn()});
  await watch(c, ['wta']);
  await c.advance(1000);
  const data = c.last();
  assert.deepEqual(data.tours, ['wta']);
  assert.deepEqual(data.events.map(e => e.short).sort(), ['Open Angers Loire Trélazé', 'Quito Open']);
  const angers = data.events.find(e => e.id === '801-2026');
  assert.equal(angers.tournament, 801);
  assert.equal(angers.place, 'Central, Angers, France');
  assert.deepEqual(angers.champions, [{tour: 'WTA', name: 'Kamilla Rakhimova'}]);
  assert.equal(angers.days.length, 7);
  // Yesterday's results stay: Hodzic beat De Stefano 6-3 6-2. Sides keep ESPN's draw order (`order`), not winner first.
  assert.equal(byId(data, '186854'), undefined, 'older than a day');
  const m = byId(data, '186871');
  assert.equal(m.phase, 'final');
  assert.equal(m.tour, 'WTA');
  assert.equal(m.kind, 'singles');
  assert.equal(m.round, 'Round 1');
  assert.equal(m.court, 'Central');
  assert.deepEqual(m.sides.map(s => [s.full, s.country]), [['Samira De Stefano', 'ITA'], ['Mina Hodzic', 'GER']]);
  assert.deepEqual(m.sets.map(s => s.map(x => x.g)), [[3, 2], [6, 6]]);
  assert.equal(m.winner, 1);
  assert.equal(m.point, null);
  assert.equal(m.server, null);
});

test('retirements, TBD sides, seeds and doubles pairs keep their meaning', async () => {
  const c = load({respond: espn()});
  await watch(c, ['wta']);
  await c.advance(1000);
  const data = c.last();
  const ret = data.matches.find(m => m.phase === 'ret');
  assert.ok(ret, 'a retirement');
  assert.equal(ret.state, 'post');
  assert.ok(data.matches.some(m => m.sides.some(s => s.seed === 2)), 'Samson is seeded 2');
  const tbd = data.matches.find(m => m.sides.some(s => s.tbd));
  assert.ok(tbd, 'a side still to be decided');
  assert.equal(tbd.sides.find(s => s.tbd).name, '');
  const pair = data.matches.find(m => m.kind === 'doubles' && !m.sides.some(s => s.tbd));
  assert.ok(pair, 'a doubles match');
  assert.equal(pair.sides[0].players.length, 2);
  assert.match(pair.sides[0].name, / \/ /);
  // Players to follow: singles only, no TBD, no doubles pairs, seeds first.
  assert.ok(data.players.length > 10);
  assert.ok(data.players.every(p => p.id && !p.id.startsWith('-') && !p.name.includes(' / ')));
  assert.ok((data.players[0].seed ?? 999) <= (data.players.at(-1).seed ?? 999));
});

test('a tiebreak is written on the set loser only', async () => {
  const c = load({respond: espn({atp: 'atp-20260705'}), start: Date.UTC(2026, 6, 12, 20)});
  await watch(c, ['atp']);
  await c.advance(1000);
  // The final: Sinner beat Zverev 6-7 (7-9) 7-6 (7-2) 6-3 6-4.
  const final = c.last().matches.find(m => m.round === 'Final' && m.kind === 'singles' && m.tour === 'ATP');
  const [zverev, sinner] = final.sides[0].full === 'Alexander Zverev' ? [0, 1] : [1, 0];
  assert.deepEqual(final.sets[zverev].slice(0, 2).map(s => [s.g, s.tb]), [[7, null], [6, 2]]);
  assert.deepEqual(final.sets[sinner].slice(0, 2).map(s => [s.g, s.tb]), [[6, 7], [7, null]]);
  assert.equal(final.winner, sinner);
});

test('a Grand Slam from both tours is listed once, and only the days around today', async () => {
  const c = load({respond: espn({atp: 'atp-20260903', wta: 'atp-20260903'}), start: Date.UTC(2026, 8, 2, 20)});
  await watch(c);
  await c.advance(5000);
  const data = c.last();
  const ids = data.matches.map(m => m.id);
  assert.equal(new Set(ids).size, ids.length, 'no match twice');
  const uso = data.events.find(e => e.id === '189-2026');
  assert.deepEqual(uso.tours.sort(), ['atp', 'wta']);
  assert.equal(uso.major, true);
  assert.ok(data.matches.length > 20 && data.matches.length < 300, `${data.matches.length} matches`);
  for (const m of data.matches) assert.ok(m.start >= Date.UTC(2026, 8, 1, 20) && m.start <= Date.UTC(2026, 8, 4, 20, 1), m.id);
  assert.ok(new Set(data.matches.map(m => m.tour)).size >= 2, 'men, women and mixed');
  assert.ok(Buffer.byteLength(JSON.stringify(data)) < 256 * 1024, 'small enough to emit and store');
  assert.ok(c.storage['board:atp'] && c.storage['board:wta'], 'both tours’ boards fit in storage');
});

test('between events: the next tournament with no matches yet', async () => {
  const c = load({respond: espn()});
  await watch(c, ['atp']);
  await c.advance(1000);
  const data = c.last();
  assert.equal(data.matches.length, 0);
  const next = data.events[0];
  assert.match(next.name, /Next Gen ATP Finals/);
  assert.equal(next.tournament, 865);
  assert.equal(next.start, Date.UTC(2026, 11, 8, 5));
  assert.ok(next.champions.length >= 1);
});

test('a live match carries the point and the server only when ESPN sends them', async () => {
  const json = file('wta-now');
  const c0 = json.events[1].groupings[0].competitions.find(c => c.status.type.state === 'pre' && !c.competitors.some(x => x.athlete?.displayName === 'TBD'));
  c0.status = {period: 2, type: {id: '2', name: 'STATUS_IN_PROGRESS', state: 'in', completed: false, shortDetail: 'In Progress'}};
  c0.competitors.forEach((x, i) => { x.linescores = [{value: 6 - i * 2}, {value: 3 + i}]; });
  const plain = structuredClone(json);
  c0.competitors[0].possession = true;
  c0.competitors[0].currentPoint = '40';
  c0.competitors[1].currentPoint = 'AD';
  const c = load({respond: espn({wta: () => json})});
  await watch(c, ['wta']);
  await c.advance(1000);
  const live = byId(c.last(), c0.id);
  assert.equal(live.phase, 'live');
  const first = [...c0.competitors].sort((a, b) => a.order - b.order)[0];
  assert.equal(live.sides[0].id, first.id, 'ESPN’s order 1 first');
  assert.deepEqual(live.point, first.possession ? ['40', 'AD'] : ['AD', '40']);
  assert.equal(live.server, first.possession ? 0 : 1);
  const bare = load({respond: espn({wta: () => plain})});
  await watch(bare, ['wta']);
  await bare.advance(1000);
  const without = byId(bare.last(), c0.id);
  assert.equal(without.phase, 'live');
  assert.equal(without.point, null);
  assert.equal(without.server, null);
});

test('a strange event or match is skipped and the rest kept', async () => {
  const json = file('wta-now');
  json.events.unshift(null, {id: 'x y'}, {id: '5', groupings: [{grouping: {slug: 'womens-singles'}, competitions: [null, {id: '9', competitors: [{}]}]}]});
  const c = load({respond: espn({wta: () => json})});
  await watch(c, ['wta']);
  await c.advance(1000);
  assert.ok(byId(c.last(), '186871'));
});

test('each tournament gets its court: clay, grass, indoor, or hard when Deuce doesn’t know it', async () => {
  const surfaces = async (boards, start, tours) => {
    const c = load({respond: espn(boards), start});
    await watch(c, tours);
    await c.advance(5000); // the second tour waits two seconds
    return Object.fromEntries(c.last().events.map(e => [e.short, e.surface]));
  };
  const june = await surfaces({wta: 'wta-20260601'}, Date.UTC(2026, 5, 1, 12), ['wta']);
  assert.equal(june['Roland Garros'], 'clay');
  assert.equal(june['Lexus Birmingham Open'], 'grass');
  assert.equal((await surfaces({atp: 'atp-20260705'}, Date.UTC(2026, 6, 5, 12), ['atp'])).Wimbledon, 'grass');
  assert.equal((await surfaces({atp: 'atp-20260903'}, Date.UTC(2026, 8, 3, 12), ['atp']))['US Open'], 'hard');
  const now = await surfaces({atp: 'atp-now', wta: 'wta-now'}, START, ['atp', 'wta']);
  assert.equal(now['Open Angers Loire Trélazé'], 'indoor');
  assert.equal(now['Quito Open'], 'clay');
  assert.match(Object.keys(now).find(k => /Next Gen/.test(k)), /Next Gen/);
  assert.equal(now[Object.keys(now).find(k => /Next Gen/.test(k))], 'indoor');
  const next = await surfaces({atp: 'atp-20270105'}, Date.UTC(2027, 0, 5, 12), ['atp']);
  assert.ok(Object.values(next).every(s => s === 'hard'), 'Brisbane and Hong Kong are outdoor hard');
});

// ── Polling ───────────────────────────────────────────────────────────────────────────
const scoreboards = (c, tour) => c.requests.filter(r => r.url.includes(`/tennis/${tour}/scoreboard`)).length;
// Moves the clock like a view on screen would: renewing its lease every two minutes.
async function onScreen(c, tours, ms, step = 30_000) {
  for (let t = 0; t < ms; t += step) {
    if (t % 120_000 === 0) await watch(c, tours);
    await c.advance(Math.min(step, ms - t));
  }
}
// The gap between the first poll and the next one, with no jitter, to the nearest 30 s.
async function gap(c, tour, max = 13 * 3600_000) {
  await c.advance(5000);
  const first = scoreboards(c, tour);
  for (let t = 30_000; t <= max; t += 30_000) {
    await onScreen(c, [tour], 30_000);
    if (scoreboards(c, tour) > first) return t;
  }
  return Infinity;
}
function liveBoard() {
  const json = file('wta-now');
  const c0 = json.events[1].groupings[0].competitions.find(c => c.status.type.state === 'pre' && !c.competitors.some(x => x.athlete?.displayName === 'TBD'));
  c0.status = {period: 1, type: {id: '2', name: 'STATUS_IN_PROGRESS', state: 'in', completed: false, shortDetail: 'In Progress'}};
  return json;
}

test('polls every 30 s while a match is live', async () => {
  const c = load({respond: espn({wta: () => liveBoard()})});
  await watch(c, ['wta']);
  assert.equal(await gap(c, 'wta'), 30_000);
});

test('every 15 minutes when play is later today, every 2 minutes just before', async () => {
  const late = load({respond: espn()});
  await watch(late, ['wta']);
  assert.equal(await gap(late, 'wta'), 15 * 60_000);
  // Angers' first match on 2 December is at 09:30 UTC; ten minutes before it:
  const soon = load({respond: espn(), start: Date.UTC(2026, 11, 2, 9, 20)});
  await watch(soon, ['wta']);
  assert.equal(await gap(soon, 'wta'), 2 * 60_000);
});

test('hourly between events, twice a day when the next tournament is more than 8 days off', async () => {
  const week = load({respond: espn()}); // the Next Gen Finals start in six days
  await watch(week, ['atp']);
  assert.equal(await gap(week, 'atp'), 3600_000);
  const off = load({respond: espn({atp: 'atp-20270105'}), start: Date.UTC(2026, 11, 15, 12)});
  await watch(off, ['atp']);
  assert.equal(await gap(off, 'atp', 13 * 3600_000), 12 * 3600_000);
});

test('up to 20 % jitter on every wait', async () => {
  const c = load({respond: espn({wta: () => liveBoard()}), random: () => 0.999});
  await watch(c, ['wta']);
  await c.advance(5000);
  await c.advance(30_000);
  assert.equal(scoreboards(c, 'wta'), 1, 'not yet at 30 s');
  await c.advance(6000);
  assert.equal(scoreboards(c, 'wta'), 2, 'by 36 s');
});

test('only the tours on screen are polled, once for every placement, and none without a view', async () => {
  const c = load({respond: espn()});
  await c.advance(3600_000);
  assert.equal(c.requests.length, 0, 'no view, no request');
  await watch(c, ['wta'], 'a');
  await watch(c, ['wta'], 'b');
  await c.advance(5000);
  assert.equal(scoreboards(c, 'wta'), 1, 'shared');
  assert.equal(scoreboards(c, 'atp'), 0);
  // Views stop renewing: the lease runs out and polling stops.
  await c.advance(60 * 60_000);
  const after = c.requests.length;
  await c.advance(3 * 3600_000);
  assert.equal(c.requests.length, after);
  assert.deepEqual(c.last().tours, []);
});

test('ESPN failing backs off 1, 2, 5, 10, 15 minutes, keeps the last scores, and recovers', async () => {
  let fail = false;
  const c = load({respond: espn({wta: () => (fail ? {status: 500} : liveBoard())})});
  await watch(c, ['wta']);
  await c.advance(5000);
  fail = true;
  await c.advance(30_000);
  assert.equal(c.last().errors.wta, 'The scores service answered 500');
  assert.ok(c.last().matches.length > 0, 'last scores kept');
  const times = [];
  let at = scoreboards(c, 'wta');
  for (let t = 0; t < 40 * 60; t += 30) {
    await watch(c, ['wta']);
    await c.advance(30_000);
    if (scoreboards(c, 'wta') > at) { times.push(t + 30); at = scoreboards(c, 'wta'); }
  }
  const gaps = times.map((t, i) => t - (times[i - 1] || 0));
  assert.deepEqual(gaps.slice(0, 4), [60, 120, 300, 600]);
  fail = false;
  await watch(c, ['wta']);
  assert.deepEqual(await c.command('refresh'), {ok: true});
  await c.advance(5000);
  assert.equal(c.last().errors.wta, undefined);
  assert.deepEqual(await c.command('refresh'), {ok: false}, 'at most every 30 s');
});

test('429 follows Retry-After', async () => {
  const c = load({respond: espn({wta: n => (n === 0 ? {status: 429, headers: {'retry-after': '600'}} : file('wta-now'))})});
  await watch(c, ['wta']);
  await c.advance(5000);
  assert.equal(c.last().errors.wta, 'The scores service answered 429');
  for (let i = 0; i < 9; i++) { await watch(c, ['wta']); await c.advance(60_000); }
  assert.equal(scoreboards(c, 'wta'), 1, 'not before ten minutes');
  await c.advance(60_000);
  assert.equal(scoreboards(c, 'wta'), 2);
});

test('a restart shows the last scores at once and polls when they are due', async () => {
  const storage = {};
  const first = load({respond: espn(), storage});
  await watch(first, ['wta']);
  await first.advance(5000);
  assert.ok(storage['board:wta']);
  const again = load({respond: espn(), storage, start: START + 5 * 60_000});
  await watch(again, ['wta']);
  await again.settle();
  assert.ok(again.last().matches.length > 0, 'scores before any request');
  assert.equal(again.requests.length, 0);
  await onScreen(again, ['wta'], 9 * 60_000);
  assert.equal(scoreboards(again, 'wta'), 0, 'not before it is due');
  await onScreen(again, ['wta'], 2 * 60_000);
  assert.equal(scoreboards(again, 'wta'), 1, 'due 15 minutes after the stored poll');
  // Scores older than 12 hours are not shown.
  const stale = load({respond: () => ({status: 500}), storage, start: START + 13 * 3600_000});
  await watch(stale, ['wta']);
  await stale.settle();
  assert.equal(stale.last().matches.length, 0);
});

// The user asked that the widget never name its data provider. Host names stay where the
// platform needs them (the manifest's grants, the README's grants table), always lowercase.
test('nothing a user reads names the data provider', () => {
  const plugin = name => readFileSync(new URL(`../plugins/deuce/${name}`, import.meta.url), 'utf8');
  const code = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  for (const name of ['widget.json', 'README.md']) assert.doesNotMatch(plugin(name), /ESPN/, name);
  for (const name of ['connector.js', 'view/view.js', 'view/model.js', 'view/kit.js', 'view/centre.js', 'view/board.js', 'view/sheet.js']) {
    assert.doesNotMatch(code(plugin(name)), /ESPN/, name);
  }
});
