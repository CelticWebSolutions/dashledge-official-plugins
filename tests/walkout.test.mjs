import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, sample, manifest} from './harness.mjs';

// Recorded ESPN replies (tests/walkout/espn, from scripts/walkout/record.mjs), recorded on
// 1 December 2026: each promotion's next card (UFC Fight Night 5 December, PFL Lyon
// 19 December) and finished cards (UFC 21 November, UFC 334 on 14 November, PFL Dubai
// 14 November). The test clock starts at 22:00 UTC on 1 December.
const START = Date.UTC(2026, 11, 1, 22);
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const file = name => sample('walkout', `espn/${name}.json`);
const leagueOf = url => /\/mma\/(ufc|pfl)\//.exec(url)?.[1];
const athleteOf = url => /\/athletes\/(\d+)/.exec(url)?.[1];
const dateOf = url => /[?&]dates=(\d{8})/.exec(url)?.[1];
const FINISHED = {ufc: ['20261121', '20261114'], pfl: ['20261114']};

// Routes requests to recorded replies. `boards[league]` replaces that league's current
// scoreboard: a reply object, a function of the request count, or {status}.
function espn(boards = {}) {
  const count = {};
  return url => {
    const league = leagueOf(url);
    if (url.includes('/scoreboard')) {
      const day = dateOf(url);
      if (day) return FINISHED[league]?.includes(day) ? {json: file(`${league}-scoreboard-${day}`)} : {json: {...file(`${league}-scoreboard`), events: []}};
      count[league] = (count[league] || 0) + 1;
      const reply = typeof boards[league] === 'function' ? boards[league](count[league]) : boards[league] ?? file(`${league}-scoreboard`);
      return reply?.status ? reply : {json: reply};
    }
    const athlete = athleteOf(url);
    if (athlete) { try { return {json: file(`athlete-${athlete}`)}; } catch { return {status: 404}; } }
    return {status: 404};
  };
}
const load = (options = {}) => loadConnector('walkout', {start: START, random: () => 0, ...options});
const watch = (c, leagues = ['ufc'], extra = {}) => c.command('watch', {id: 'view-1', leagues, ...extra});
const cardOf = (data, id) => data.cards.find(c => c.id === id);

test('the manifest asks only for ESPN and the routes the view shows', () => {
  const m = manifest('walkout');
  assert.equal(m.id, 'plugin.dashledge.walkout');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com', 'https://a.espncdn.com']);
  assert.deepEqual(m.connector.commands, ['watch', 'refresh']);
  assert.equal(m.sources, undefined, 'nothing to connect');
  assert.deepEqual(m.settings.find(s => s.id === 'leagues').options.map(o => o.value), ['ufc', 'pfl']);
  assert.equal(m.settings.find(s => s.id === 'spoilers').default, false);
  for (const route of m.images) assert.match(route, /^https:\/\/a\.espncdn\.com\/i\/(headshots\/mma\/players\/full|teamlogos\/countries\/500)\/\*\.png$/);
});

test('the next UFC card: bouts in order, segments from start times, billing, records and flags', async () => {
  const c = load({respond: espn()});
  await watch(c);
  await c.advance(1000);
  const card = cardOf(c.last(), 'ufc:600062700');
  assert.equal(card.promotion, 'UFC');
  assert.equal(card.series, 'UFC Fight Night');
  assert.equal(card.title, 'Adesanya vs Magomedov');
  assert.equal(card.state, 'pre');
  assert.equal(card.venue, 'ANB Arena');
  assert.equal(card.city, 'Riyadh, Saudi Arabia');
  assert.equal(card.broadcast, 'Paramount+');
  assert.equal(card.start, Date.UTC(2026, 11, 5, 15), 'the first bout, not the main card');
  assert.equal(card.bouts.length, 14);
  assert.deepEqual(card.bouts.map(b => b.segment[0]).join(''), 'PPPPPPPPMMMMMM');
  const main = card.bouts.at(-1);
  assert.equal(main.billing, 'main');
  assert.equal(card.bouts.at(-2).billing, 'co');
  assert.equal(main.weight, 'Middleweight');
  assert.equal(main.rounds, 5);
  assert.equal(main.state, 'pre');
  assert.equal(main.round, 0);
  assert.equal(main.clock, '');
  assert.equal(main.method, null);
  const [red, blue] = main.fighters;
  assert.deepEqual([red.name, red.first, red.last, red.record, red.country, red.flag], ['Israel Adesanya', 'Israel', 'Adesanya', '24-6-0', 'Nigeria', 'ngr']);
  assert.equal(blue.name, 'Shara Magomedov');
  assert.equal(red.id, '4285679');
});

test('a finished card: winners, methods with round and time, and judges’ cards', async () => {
  const c = load({respond: espn({ufc: file('ufc-scoreboard-20261121')})});
  await watch(c);
  await c.advance(1000);
  const card = cardOf(c.last(), 'ufc:600061665');
  assert.equal(card.state, 'post');
  const main = card.bouts.at(-1);
  assert.deepEqual(main.method, {kind: 'ko', label: 'KO/TKO'});
  assert.equal(main.round, 2);
  assert.equal(main.clock, '4:58');
  assert.equal(main.fighters.find(f => f.winner).name, 'Navajo Stirling');
  const sub = card.bouts.find(b => b.method.kind === 'sub');
  assert.equal(sub.method.label, 'Submission');
  assert.equal(sub.fighters.find(f => f.winner).name, 'Amir Albazi');
  const split = card.bouts.find(b => b.fighters.some(f => f.name === 'Santiago Luna'));
  assert.deepEqual(split.method, {kind: 'dec', label: 'Decision', detail: 'Split'});
  assert.equal(split.fighters.find(f => f.winner).name, 'Santiago Luna');
  const unanimous = card.bouts.filter(b => b.method.detail === 'Unanimous');
  assert.equal(unanimous.length, 7);
  for (const b of unanimous) {
    const [w, l] = [b.fighters.find(f => f.winner), b.fighters.find(f => !f.winner)];
    assert.equal(w.cards.length, 3);
    w.cards.forEach((v, i) => assert.ok(v > l.cards[i]));
  }
  for (const b of card.bouts) assert.ok(b.fighters.filter(f => f.winner).length === 1, b.id);
});

test('UFC 334 has early prelims, prelims and a main card', async () => {
  const c = load({respond: espn({ufc: file('ufc-scoreboard-20261114')})});
  await watch(c);
  await c.advance(1000);
  const card = c.last().cards[0];
  assert.equal(card.title, 'Gane vs. Hokit');
  const segments = [...new Set(card.bouts.map(b => b.segment))];
  assert.deepEqual(segments, ['Early prelims', 'Prelims', 'Main card']);
});

test('a card whose bouts share one start time is all main card', async () => {
  const json = file('ufc-scoreboard');
  for (const comp of json.events[0].competitions) comp.date = '2026-12-05T18:00Z';
  const c = load({respond: espn({ufc: json})});
  await watch(c);
  await c.advance(1000);
  const card = c.last().cards[0];
  assert.ok(card.bouts.every(b => b.segment === 'Main card'));
  assert.equal(card.bouts.at(-1).billing, 'main');
});

// Results the recordings don't have, written the way ESPN writes the ones they do.
function finished(word, winner, cards) {
  const json = file('ufc-scoreboard-20261121');
  const comp = json.events[0].competitions.at(-1);
  comp.details = word ? [{type: {text: `Unofficial Winner ${word}`}}] : [];
  comp.competitors.forEach((x, i) => {
    x.winner = winner === i;
    x.linescores = cards ? [{value: cards[i].reduce((a, b) => a + b), linescores: cards[i].map(value => ({value}))}] : undefined;
  });
  comp.status.period = 3; comp.status.displayClock = '5:00';
  return json;
}
async function mainEvent(json) {
  const c = load({respond: espn({ufc: json})});
  await watch(c);
  await c.advance(1000);
  return c.last().cards[0].bouts.at(-1);
}

test('a majority decision, a DQ, a no contest and a draw', async () => {
  assert.deepEqual((await mainEvent(finished('Decision', 0, [[29, 29, 30], [28, 29, 27]]))).method, {kind: 'dec', label: 'Decision', detail: 'Majority'});
  assert.deepEqual((await mainEvent(finished('DQ', 1))).method, {kind: 'dq', label: 'DQ'});
  assert.deepEqual((await mainEvent(finished('', null))).method, {kind: 'nc', label: 'No contest'});
  const draw = await mainEvent(finished('', null, [[29, 28, 28], [28, 29, 28]]));
  assert.deepEqual(draw.method, {kind: 'draw', label: 'Draw', detail: 'Split'});
  assert.ok(draw.fighters.every(f => !f.winner));
  assert.deepEqual((await mainEvent(finished('Draw', null, [[28, 28, 28], [28, 28, 28]]))).method, {kind: 'draw', label: 'Draw', detail: 'Unanimous'});
});

test('PFL’s next card and a bout in progress', async () => {
  const json = file('pfl-scoreboard');
  const comp = json.events[0].competitions[0];
  comp.status = {period: 2, displayClock: '3:12', type: {state: 'in', name: 'STATUS_IN_PROGRESS'}};
  const c = load({respond: espn({pfl: json})});
  await watch(c, ['pfl']);
  await c.advance(1000);
  const card = c.last().cards[0];
  assert.equal(card.promotion, 'PFL');
  assert.equal(card.state, 'in');
  assert.deepEqual([card.bouts[0].state, card.bouts[0].round, card.bouts[0].clock], ['in', 2, '3:12']);
});

test('nothing usable in a reply is no card, not a crash', async () => {
  const c = load({respond: espn({ufc: {events: [{id: 'x', competitions: [{competitors: []}]}]}})});
  await watch(c);
  await c.advance(1000);
  assert.deepEqual(c.last().cards, []);
});

// ── Polling ─────────────────────────────────────────────────────────────────────────
const boardRequests = (c, league = 'ufc') => c.requests.filter(r => r.url.endsWith(`/mma/${league}/scoreboard`)).length;

test('the last finished card is found by its day and id, read once', async () => {
  const c = load({respond: espn()});
  await watch(c, ['ufc', 'pfl']);
  await c.advance(5000);
  const data = c.last();
  assert.deepEqual(data.cards.map(x => x.id).sort(), ['pfl:600061421', 'pfl:600061422', 'ufc:600061665', 'ufc:600062700']);
  const ufcLast = cardOf(data, 'ufc:600061665');
  assert.equal(ufcLast.state, 'post');
  assert.ok(c.requests.some(r => r.url.endsWith('/ufc/scoreboard?dates=20261121')));
  const pflLast = data.cards.find(x => x.league === 'pfl' && x.state === 'post');
  assert.match(pflLast.title, /Nemkov vs\. Bilostenniy/);
  const dated = c.requests.filter(r => dateOf(r.url)).length;
  await c.advance(7 * HOUR);
  assert.equal(c.requests.filter(r => dateOf(r.url)).length, dated, 'a finished card is read once');
});

test('cadence: hourly in fight week, 15 minutes the day before, 2 minutes on the night, 30 s live', async () => {
  // The recorded card starts 5 December 15:00 UTC; the clock starts 1 December 22:00.
  let live = false;
  const board = () => {
    const json = file('ufc-scoreboard');
    if (live) json.events[0].competitions[0].status = {period: 1, displayClock: '2:00', type: {state: 'in'}};
    return json;
  };
  const c = load({respond: espn({ufc: board})});
  await watch(c);
  const renew = () => watch(c);
  await c.advance(1000);
  assert.equal(boardRequests(c), 1);
  await c.advance(59 * MIN); await renew();
  assert.equal(boardRequests(c), 1, 'nothing for most of an hour in fight week');
  await c.advance(2 * MIN); await renew();
  assert.equal(boardRequests(c), 2);
  // To 13:30 UTC on the 4th: within a day of the first bout.
  const toDayBefore = Date.UTC(2026, 11, 4, 16) - c.clock.now;
  for (let t = 0; t < toDayBefore; t += 2 * MIN) { await c.advance(2 * MIN); await renew(); }
  let n = boardRequests(c);
  for (let t = 0; t < HOUR; t += 2 * MIN) { await c.advance(2 * MIN); await renew(); }
  assert.ok(boardRequests(c) - n >= 3 && boardRequests(c) - n <= 5, `every ~15 min the day before (${boardRequests(c) - n})`);
  // Fight night: from an hour before the first bout.
  const toNight = Date.UTC(2026, 11, 5, 14, 5) - c.clock.now;
  for (let t = 0; t < toNight; t += 2 * MIN) { await c.advance(2 * MIN); await renew(); }
  n = boardRequests(c);
  for (let t = 0; t < 20 * MIN; t += 2 * MIN) { await c.advance(2 * MIN); await renew(); }
  assert.ok(boardRequests(c) - n >= 9, `every 2 min on the night (${boardRequests(c) - n})`);
  live = true;
  await c.advance(2 * MIN); await renew();
  n = boardRequests(c);
  await c.advance(2 * MIN); await renew();
  assert.equal(boardRequests(c) - n, 4, 'every 30 s while a bout is on');
});

test('no event on the calendar: twice a day', async () => {
  const c = load({respond: espn({ufc: {...file('ufc-scoreboard'), events: []}})});
  await watch(c);
  await c.advance(1000);
  assert.deepEqual(c.last().cards.filter(x => x.state !== 'post'), []);
  for (let t = 0; t < 11 * HOUR; t += 2 * MIN) { await c.advance(2 * MIN); await watch(c); }
  assert.equal(boardRequests(c), 1);
  for (let t = 0; t < 2 * HOUR; t += 2 * MIN) { await c.advance(2 * MIN); await watch(c); }
  assert.equal(boardRequests(c), 2);
});

test('a failure keeps the card, backs off 1, 2, 5 minutes, and Retry recovers', async () => {
  let failing = false;
  const c = load({respond: espn({ufc: () => (failing ? {status: 500} : file('ufc-scoreboard'))})});
  await watch(c);
  await c.advance(1000);
  failing = true;
  await c.command('refresh');
  await c.advance(3000);
  let data = c.last();
  assert.equal(data.errors.ufc, 'The scores service answered 500');
  assert.ok(cardOf(data, 'ufc:600062700'), 'the last card stays');
  const n = boardRequests(c);
  await c.advance(MIN + 1000);
  assert.equal(boardRequests(c), n + 1, 'after a minute');
  await c.advance(2 * MIN + 1000); await watch(c);
  assert.equal(boardRequests(c), n + 2, 'then two');
  await c.advance(4 * MIN); await watch(c);
  assert.equal(boardRequests(c), n + 2, 'then five');
  failing = false;
  await c.advance(31_000);
  assert.deepEqual(await c.command('refresh'), {ok: true});
  await c.advance(3000);
  data = c.last();
  assert.deepEqual(data.errors, {});
  assert.deepEqual(await c.command('refresh'), {ok: false}, 'at most every 30 seconds');
});

test('429 follows Retry-After', async () => {
  const c = load({respond: espn({ufc: () => ({status: 429, headers: {'retry-after': '600'}})})});
  await watch(c);
  await c.advance(1000);
  assert.equal(c.last().errors.ufc, 'The scores service answered 429');
  for (let t = 0; t < 8 * MIN; t += 2 * MIN) { await c.advance(2 * MIN); await watch(c); }
  assert.equal(boardRequests(c), 1, 'waits the ten minutes ESPN asked for');
  await c.advance(3 * MIN); await watch(c);
  assert.equal(boardRequests(c), 2);
});

test('with no view on screen, nothing is fetched', async () => {
  const c = load({respond: espn()});
  await watch(c);
  await c.advance(1000);
  const n = c.requests.length;
  await c.advance(7 * HOUR);
  assert.equal(c.requests.length, n, 'the lease ran out after five minutes');
  assert.deepEqual(c.last().leagues, []);
  await c.command('watch', {id: 'view-1', leagues: []});
  assert.deepEqual(await c.command('watch', {id: 'view-2', leagues: ['nope']}), {leagues: []});
});

test('the tale of the tape: read for the fighters asked about, kept a week, nothing else', async () => {
  const c = load({respond: espn()});
  await watch(c, ['ufc'], {tape: ['4285679', '4421784', 'x/../1']});
  await c.advance(5000);
  const tape = c.last().tape;
  assert.deepEqual(Object.keys(tape).sort(), ['4285679', '4421784']);
  assert.deepEqual({...tape['4285679'], at: 0, seen: 0}, {id: '4285679', nickname: 'The Last Stylebender', height: '6\' 4"', reach: '80"', weight: '185 lbs',
    age: 37, stance: 'Switch', gym: 'Unity MMA', country: 'Nigeria', record: '24-6-0', ko: 16, sub: 0, at: 0, seen: 0});
  const reads = c.requests.filter(r => athleteOf(r.url)).length;
  assert.equal(reads, 2);
  await c.advance(2 * MIN); await watch(c, ['ufc'], {tape: ['4285679', '4421784']});
  assert.equal(c.requests.filter(r => athleteOf(r.url)).length, 2, 'cached');
  // A fighter ESPN has no profile for is asked again only after an hour.
  await watch(c, ['ufc'], {tape: ['999']});
  await c.advance(3000);
  await watch(c, ['ufc'], {tape: ['999']});
  await c.advance(3000);
  assert.equal(c.requests.filter(r => r.url.endsWith('/athletes/999')).length, 1);
  assert.ok(Buffer.byteLength(JSON.stringify(c.storage)) < 64 * 1024, 'profiles are stored small');
});

test('a restart shows the stored cards and profiles at once, and polls when due', async () => {
  const storage = {};
  const first = load({respond: espn(), storage});
  await watch(first, ['ufc'], {tape: ['4285679']});
  await first.advance(5000);
  const second = load({respond: () => ({status: 500}), storage, start: START + 10 * MIN});
  await watch(second, ['ufc'], {tape: ['4285679']});
  const data = second.last();
  assert.ok(cardOf(data, 'ufc:600062700'));
  assert.ok(cardOf(data, 'ufc:600061665'));
  assert.equal(data.tape['4285679'].reach, '80"');
  await second.advance(1000);
  assert.equal(second.requests.length, 0, 'the stored card isn’t due for most of an hour');
  // A day-old next card isn't shown; the finished one still is.
  const third = load({respond: () => ({status: 500}), storage, start: START + 2 * DAY});
  await watch(third);
  assert.equal(cardOf(third.last(), 'ufc:600062700'), undefined);
  assert.ok(cardOf(third.last(), 'ufc:600061665'));
});

test('storage that isn’t Walkout’s shape is ignored', async () => {
  const storage = {'next:ufc': JSON.stringify({bouts: 'no'}), tape: JSON.stringify({'1': {id: '2'}}), 'last:pfl': JSON.stringify(null)};
  const c = load({respond: () => ({status: 500}), storage});
  await watch(c, ['ufc', 'pfl'], {tape: ['1']});
  assert.deepEqual(c.last().cards, []);
  assert.deepEqual(c.last().tape, {});
});

// ── View model ──────────────────────────────────────────────────────────────────────
// The model runs in its own realm: copy what it returns, so deepEqual compares values.
const realm = loadViewScript('walkout', 'view/model.js').WalkoutModel;
const plain = x => (x && typeof x === 'object' ? JSON.parse(JSON.stringify(x)) : x);
const M = new Proxy(realm, {get: (t, k) => (typeof t[k] === 'function' ? (...a) => plain(t[k](...a)) : plain(t[k]))});
async function cards(boards = {}, leagues = ['ufc', 'pfl'], tape) {
  const c = load({respond: espn(boards)});
  await watch(c, leagues, tape ? {tape} : {});
  await c.advance(8000);
  return c.last();
}

test('model: live first, then the soonest poster, then the latest results; settings pick promotions', async () => {
  const data = await cards();
  const order = M.cardsFor(data, {leagues: ['ufc', 'pfl']});
  assert.deepEqual(order.map(c => [c.league, M.modeOf(c)]), [['ufc', 'poster'], ['pfl', 'poster'], ['ufc', 'results'], ['pfl', 'results']]);
  assert.deepEqual(M.cardsFor(data, {leagues: ['pfl']}).map(c => c.league), ['pfl', 'pfl']);
  assert.deepEqual(M.cardsFor(data, {leagues: ['*']}).length, 4);
  assert.deepEqual(M.cardsFor(data, {leagues: []}), []);
  assert.deepEqual(M.cardsFor(null, {}), []);
  const live = file('pfl-scoreboard');
  live.events[0].competitions[0].status = {period: 1, displayClock: '1:00', type: {state: 'in'}};
  assert.equal(M.cardsFor(await cards({pfl: live}), {leagues: ['ufc', 'pfl']})[0].league, 'pfl', 'a live card leads');
});

test('model: countdown, running order and segments without prelims', async () => {
  const card = M.cardsFor(await cards(), {leagues: ['ufc']})[0];
  assert.deepEqual(M.countdown(card.start, START), {d: 3, h: 17, m: 0, s: 0, past: false});
  assert.equal(M.countdown(card.start, card.start + 1).past, true);
  const segs = M.segments(card);
  assert.deepEqual(segs.map(s => s.name), ['Main card', 'Prelims']);
  assert.equal(segs[0].bouts[0].billing, 'main', 'the main event tops the running order');
  assert.deepEqual(M.segments(card, false).map(s => s.name), ['Main card']);
  assert.equal(M.mainEvent(card).fighters[0].last, 'Adesanya');
  assert.equal(M.pad(3), '03');
});

test('model: results text, judges’ cards, hidden results', async () => {
  const card = M.cardsFor(await cards(), {leagues: ['ufc']}).find(c => M.modeOf(c) === 'results');
  const main = M.mainEvent(card);
  assert.equal(M.methodText(main.method), 'KO/TKO');
  assert.equal(M.resultLine(main), 'R2 · 4:58');
  const split = card.bouts.find(b => b.method.detail === 'Split');
  assert.equal(M.methodText(split.method), 'Decision (S)');
  assert.equal(M.methodText(split.method, true), 'Split decision');
  assert.equal(M.resultLine(split), '28-29  29-28  30-27', 'from the winner’s side');
  assert.equal(M.winnerOf(split).name, 'Santiago Luna');
  assert.equal(M.hidden(split, {spoilers: false}), false);
  assert.equal(M.hidden(split, {spoilers: true}, new Set()), true);
  assert.equal(M.hidden(split, {spoilers: true}, new Set([split.id])), false);
  assert.equal(M.methodText({kind: 'draw', label: 'Draw', detail: 'Majority'}), 'Draw (M)');
  assert.equal(M.methodText(null), '');
});

test('model: a live bout, its line, and staleness', async () => {
  const json = file('ufc-scoreboard-20261121');
  const comps = json.events[0].competitions;
  comps.forEach((c, i) => { if (i === 8) c.status = {period: 2, displayClock: '3:12', type: {state: 'in'}}; if (i > 8) c.status = {period: 0, displayClock: '-', type: {state: 'pre'}}; });
  const card = (await cards({ufc: json}, ['ufc'])).cards.find(c => M.modeOf(c) === 'live');
  const bout = M.current(card);
  assert.equal(bout.fighters[0].name, 'Kyoji Horiguchi');
  assert.equal(M.liveLine(bout, Date.UTC(2026, 11, 1, 22), () => '10:00 PM'), 'R2 · 3:12 as of 10:00 PM');
  assert.equal(M.upcoming(card).length, 3);
  assert.equal(M.finished(card).length, 8);
  assert.equal(M.stale(card, card.at + 2 * MIN), false);
  assert.equal(M.stale(card, card.at + 4 * MIN), true);
  // Between bouts the next one is up.
  comps[8].status = {period: 3, displayClock: '5:00', type: {state: 'post'}};
  const between = (await cards({ufc: json}, ['ufc'])).cards.find(c => M.modeOf(c) === 'live');
  assert.equal(M.current(between).order, 9, 'the next bout on the card');
  assert.equal(M.liveLine(M.current(between)), '');
});

test('model: the tale of the tape marks the edge', async () => {
  const data = await cards({}, ['ufc'], ['4285679', '4421784']);
  const card = M.cardsFor(data, {leagues: ['ufc']})[0];
  assert.deepEqual(M.tapeIds(card).sort(), ['4285679', '4421784', card.bouts.at(-2).fighters[0].id, card.bouts.at(-2).fighters[1].id].sort());
  const rows = M.tapeRows(M.mainEvent(card), data.tape);
  const row = k => rows.find(r => r[0] === k);
  assert.deepEqual(row('Height'), ['Height', '6\' 4"', '6\' 2"', 0]);
  assert.deepEqual(row('Reach'), ['Reach', '80"', '73"', 0]);
  assert.deepEqual(row('KO wins'), ['KO wins', 16, 12, 0]);
  assert.deepEqual(row('Sub wins'), ['Sub wins', 0, 0, -1]);
  assert.deepEqual(M.tapeRows(M.mainEvent(card), {}), []);
});

test('model: tiers by size, and what each leaves out', () => {
  assert.equal(M.tier(2560, 720), 'edge');
  assert.equal(M.tier(2560, 720, 4 / 3), 'edge', 'the Edge is 1920 × 540 Dashledge units');
  assert.equal(M.tier(1266, 540), 'wide');
  assert.equal(M.tier(631, 540), 'tile');
  assert.equal(M.tier(631, 263), 'strip');
  assert.equal(M.tier(373, 263), 'tiny');
  assert.equal(M.tier(2560 * 2, 720 * 2, 2), 'edge', 'scaled frames measure in Dashledge units');
  assert.equal(M.PIECES.strip.photos, false);
  assert.equal(M.PIECES.tiny.records, false);
  assert.equal(M.headshot('42'), 'https://a.espncdn.com/i/headshots/mma/players/full/42.png');
});
