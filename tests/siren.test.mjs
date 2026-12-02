import test from 'node:test';
import assert from 'node:assert/strict';
import {manifest} from './harness.mjs';

test('the manifest asks for the hosts, crests and settings Siren uses', () => {
  const m = manifest('siren');
  assert.equal(m.id, 'plugin.dashledge.siren');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com', 'https://a.espncdn.com']);
  assert.deepEqual(m.connector.commands, ['watch', 'refresh', 'detail']);
  assert.equal(m.sources, undefined, 'no connection to set up');
  assert.equal(m.media, undefined, 'ESPN has no AFL clips: no media grant');
  assert.ok(m.images.every(p => /^https:\/\/a\.espncdn\.com\/i\/teamlogos\/afl\/500(-dark)?\/\*\.png$/.test(p)));
  const look = m.settings.find(s => s.id === 'look');
  assert.deepEqual(look.options.map(o => o.value), ['ground', 'oval', 'record']);
  assert.equal(look.default, 'ground');
  // The data source goes unnamed in what users read; only the hosts in the grants name it.
  assert.doesNotMatch(JSON.stringify([m.description, m.settings]), /espn/i);
  const follow = m.settings.find(s => s.id === 'follow');
  assert.ok(follow.dynamic && follow.type === 'multi');
});

// ── The ESPN adapter ─────────────────────────────────────────────────────────────────
// Recorded ESPN replies (tests/siren/espn, from scripts/siren/record.mjs): Round 19 of 2026,
// the 2026 finals, and December's default scoreboard (2027 Round 1).
import {loadConnector, sample} from './harness.mjs';
const file = name => sample('siren', `espn/${name}.json`);
const ROUND19 = Date.UTC(2026, 6, 20, 2);

// Routes requests to recorded replies. `scoreboard` is the default board's reply.
function espn({scoreboard = 'round-19', summary = eventId => file(`summary-${eventId}`)} = {}) {
  return url => {
    const u = new URL(url);
    if (u.pathname.endsWith('/scoreboard')) {
      const week = u.searchParams.get('week'), type = u.searchParams.get('seasontype');
      if (type === '3') return {json: file(`finals-${week}`)};
      const reply = typeof scoreboard === 'function' ? scoreboard(u) : scoreboard;
      return reply?.status ? reply : {json: typeof reply === 'string' ? file(reply) : reply};
    }
    if (u.pathname.endsWith('/summary')) { const s = summary(u.searchParams.get('event')); return s?.status ? s : {json: s}; }
    if (u.pathname.endsWith('/standings')) return {json: file('standings')};
    if (u.pathname.endsWith('/teams')) return {json: file('teams')};
    return {status: 404};
  };
}
const load = (options = {}) => loadConnector('siren', {start: ROUND19, random: () => 0, ...options});
// A view starts watching; the first read runs at once.
const go = async (c, args = {}) => { await c.command('watch', {id: 'v', ...args}); await c.advance(1000); };
const score = t => `${t.g}.${t.b} (${t.pts})`;

test('a round’s scores read as goals.behinds (total), and every total matches ESPN’s points', async () => {
  const c = load({respond: espn()});
  await go(c);
  const data = c.last();
  assert.equal(data.round.name, 'Round 19');
  assert.equal(data.matches.length, 9);
  const espnPoints = Object.fromEntries(file('round-19').events.map(e => [e.id, e.competitions[0].competitors.map(x => [x.homeAway, +x.score])]));
  for (const m of data.matches) {
    assert.equal(m.state, 'post'); assert.equal(m.final, true);
    for (const [side, pts] of espnPoints[m.id]) {
      assert.equal(m[side].pts, pts, `${m.id} ${side}`);
      assert.equal(m[side].g * 6 + m[side].b, pts);
      assert.equal(m[side].q.length, 4);
    }
  }
  const derby = data.matches.find(m => m.home.abbr === 'COLL');
  assert.equal(score(derby.home), '14.6 (90)');
  assert.equal(score(derby.away), '10.9 (69)');
  assert.equal(derby.venue, 'MCG');
  assert.equal(derby.home.nick, 'Magpies');
  assert.equal(derby.home.logo, 'https://a.espncdn.com/i/teamlogos/afl/500/coll.png');
  assert.equal(derby.home.dark, '', 'ESPN has no dark Collingwood crest');
  assert.equal(derby.away.dark, 'https://a.espncdn.com/i/teamlogos/afl/500-dark/carl.png', 'but has Carlton’s');
  assert.ok(data.matches.every((m, i, a) => !i || a[i - 1].start <= m.start), 'in bounce order');
});

test('the Grand Final rebuilds from its plays: rushed behinds count for the side they scored for', async () => {
  const c = load({respond: espn({scoreboard: 'finals-5'})});
  await go(c);
  const gf = c.last().matches[0];
  assert.equal(c.last().round.name, 'Grand Final');
  assert.equal(score(gf.home), '12.17 (89)');
  assert.equal(score(gf.away), '14.12 (96)');
  assert.equal(gf.away.winner, true);
  const last = gf.worm.at(-1);
  assert.equal(last[2], 89 - 96, 'the worm ends on the final margin');
  assert.equal(gf.worm.filter(w => w[3] === 6).length, 26);
  assert.ok(gf.worm.some(w => w[5] === 'Rushed'));
  const quarters = side => gf[side].q.map(q => `${q.g}.${q.b}`).join(' ');
  assert.equal(quarters('home'), '3.4 3.3 4.5 2.5');
});

test('finals weeks keep their names and each match its code', async () => {
  const c = load({respond: espn({scoreboard: 'finals-1'})});
  await go(c);
  assert.equal(c.last().round.name, 'Wildcard Finals');
  assert.deepEqual(c.last().matches.map(m => m.code).sort(), ['WC1', 'WC2']);
});

test('next season’s first round is fixtures: no scores, no summaries, a season start', async () => {
  const c = load({respond: espn({scoreboard: 'scoreboard'}), start: Date.UTC(2026, 11, 1, 22)});
  await go(c);
  const data = c.last();
  assert.equal(data.round.name, 'Round 1');
  assert.equal(data.round.season, 2027);
  assert.ok(data.matches.every(m => m.state === 'pre' && m.home.pts === null && m.away.g === null));
  assert.equal(data.matches[0].start, Date.parse('2027-03-17T08:30Z'));
  const summaries = c.requests.filter(r => r.url.includes('/summary')).map(r => new URL(r.url).searchParams.get('event'));
  assert.deepEqual(summaries, ['1133711'], 'only last season’s Grand Final, for the premiers');
});

test('the ladder and club list read cleanly', async () => {
  const c = load({respond: espn()});
  await go(c);
  const {ladder, clubs} = c.last();
  assert.equal(ladder.rows.length, 18);
  assert.deepEqual(ladder.rows.slice(0, 2).map(r => [r.rank, r.abbr, r.points, r.pct]), [[1, 'FRE', 76, 137.2], [2, 'SYD', 72, 136.1]]);
  assert.equal(clubs.length, 18, 'the stray second Sydney Swans (GCFC) is dropped');
  assert.ok(clubs.some(x => x.name === 'GWS Giants'), 'capitals tidied');
  const swans = clubs.find(x => x.abbr === 'SYD');
  assert.deepEqual([swans.short, swans.color, swans.logo], ['Sydney', '#b61300', 'https://a.espncdn.com/i/teamlogos/afl/500/syd.png']);
  assert.equal(clubs.find(x => x.abbr === 'WB').short, 'Western Bulldogs', 'a direction alone keeps the whole name');
  assert.ok(!clubs.some(x => x.abbr === 'GCFC'));
});

test('a crest outside ESPN’s AFL crest folder is dropped', async () => {
  const board = file('round-19');
  board.events[0].competitions[0].competitors[0].team.logo = 'https://evil.example/x.png';
  board.events[1].competitions[0].competitors[0].team.logo = 'https://a.espncdn.com/i/teamlogos/afl/500/../../x.png';
  const c = load({respond: espn({scoreboard: board})});
  await go(c);
  const [a, b] = c.last().matches.filter(m => [board.events[0].id, board.events[1].id].includes(m.id));
  assert.equal(a.home.logo, ''); assert.equal(b.home.logo, '');
});

test('detail refuses anything but a numeric match id', async () => {
  const c = load({respond: espn()});
  for (const bad of ['../x', '1133711/..', 'abc', '']) await assert.rejects(c.command('detail', {id: bad}), /Not a match/);
  const d = await c.command('detail', {id: '1133711'});
  assert.equal(d.stats.home.disposals, 308);
  assert.equal(d.attendance, null, 'ESPN’s 0 means unknown');
  assert.ok(d.leaders.home.length > 0);
});

// ── Polling ──────────────────────────────────────────────────────────────────────────
// Saturday 18 July 2026, 11:15 UTC: Collingwood v Carlton in the third quarter at the MCG,
// West Coast v Brisbane in the second, the rest of the round either played or still to come.
const LIVE_NOW = Date.parse('2026-07-18T11:15:00Z');
const CUTS = {'1133636': [3, '14:38'], '1133644': [2, '9:12']};
const secsOf = c => { const [m, s] = c.split(':').map(Number); return m * 60 + s; };

// A recorded summary as it stood at `clock` in quarter `q`: later plays dropped, the line
// scores and totals rebuilt from what's left.
function cutSummary(eventId, q, clock) {
  const s = file(`summary-${eventId}`);
  s.plays = s.plays.filter(p => p.period.number < q || (p.period.number === q && secsOf(p.clock.displayValue) <= secsOf(clock)));
  const lines = {home: [], away: []};
  let h = 0, a = 0;
  for (const p of s.plays) {
    const dh = p.homeScore - h, da = p.awayScore - a; h = p.homeScore; a = p.awayScore;
    const side = dh ? 'home' : 'away', d = dh || da;
    for (const k of ['home', 'away']) while (lines[k].length < p.period.number) lines[k].push({goals: 0, behinds: 0});
    lines[side][p.period.number - 1][d === 6 ? 'goals' : 'behinds']++;
  }
  for (const k of ['home', 'away']) while (lines[k].length < q) lines[k].push({goals: 0, behinds: 0});
  for (const c of s.header.competitions[0].competitors) {
    c.linescores = lines[c.homeAway].map(l => ({...l, value: l.goals * 6 + l.behinds}));
    c.score = String(c.homeAway === 'home' ? h : a);
  }
  return s;
}
function liveRound({cuts = CUTS, lag = {}} = {}) {
  const board = file('round-19');
  for (const e of board.events) {
    const comp = e.competitions[0];
    if (cuts[e.id]) {
      const [q, clock] = cuts[e.id], s = cutSummary(e.id, ...cuts[e.id]);
      e.status = comp.status = {displayClock: clock, period: q, type: {name: 'STATUS_IN_PROGRESS', state: 'in', completed: false, shortDetail: `Q${q} ${clock}`}};
      for (const c of comp.competitors) { c.score = String(+s.header.competitions[0].competitors.find(x => x.homeAway === c.homeAway).score + (lag[e.id]?.[c.homeAway] || 0)); c.winner = false; }
    } else if (Date.parse(e.date) > LIVE_NOW) {
      e.status = comp.status = {displayClock: '0:00', period: 0, type: {name: 'STATUS_SCHEDULED', state: 'pre', completed: false}};
      for (const c of comp.competitors) { c.score = '0'; c.winner = false; }
    }
  }
  return board;
}
const liveSummary = eventId => (CUTS[eventId] ? cutSummary(eventId, ...CUTS[eventId]) : file(`summary-${eventId}`));
// Time passing with a view on screen: it renews its lease every two minutes, as views do.
async function watching(c, ms, args = {}) {
  for (let left = ms; left > 0; left -= 120_000) { await c.advance(Math.min(120_000, left)); if (left > 120_000) await c.command('watch', {id: 'v', ...args}); }
}
const count = (c, part) => c.requests.filter(r => r.url.includes(part)).length;

test('live: goals.behinds, the quarter and clock, a 30-second poll, and finished summaries read once', async () => {
  const c = load({start: LIVE_NOW, respond: espn({scoreboard: liveRound(), summary: liveSummary})});
  await go(c);
  const data = c.last();
  const pies = data.matches.find(m => m.id === '1133636');
  assert.equal(pies.state, 'in'); assert.equal(pies.phase, 'live');
  assert.equal(pies.quarter, 3); assert.equal(pies.clock, '14:38');
  assert.equal(score(pies.home), '7.3 (45)'); assert.equal(score(pies.away), '6.7 (43)');
  assert.equal(pies.home.q.length, 3);
  assert.equal(pies.worm.at(-1)[2], 2);
  assert.equal(data.matches.find(m => m.id === '1133644').quarter, 2);
  assert.ok(data.matches.filter(m => m.state === 'pre').every(m => m.home.pts === null));
  const boards = count(c, '/scoreboard'), finished = count(c, 'event=1133638'), livePie = count(c, 'event=1133636');
  await watching(c, 30_000);
  assert.equal(count(c, '/scoreboard'), boards + 1, 'read again after 30 s');
  assert.equal(count(c, 'event=1133636'), livePie + 1, 'a live match’s summary with each read');
  assert.equal(count(c, 'event=1133638'), finished, 'a finished match’s summary only once');
});

test('a live summary with points-only line scores still reads goals.behinds, from the plays', async () => {
  const summary = eventId => {
    const s = liveSummary(eventId);
    for (const c of s.header.competitions[0].competitors) c.linescores = c.linescores.map(l => ({value: l.value}));
    return s;
  };
  const c = load({start: LIVE_NOW, respond: espn({scoreboard: liveRound(), summary})});
  await go(c);
  const pies = c.last().matches.find(m => m.id === '1133636');
  assert.equal(score(pies.home), '7.3 (45)');
  assert.equal(score(pies.away), '6.7 (43)');
  assert.deepEqual(pies.home.q.map(q => `${q.g}.${q.b}`), ['3.0', '3.2', '1.1']);
});

test('a live summary that lags the scoreboard leaves the points and holds the goals back', async () => {
  const c = load({start: LIVE_NOW, respond: espn({scoreboard: liveRound({lag: {'1133636': {home: 6}}}), summary: liveSummary})});
  await go(c);
  const pies = c.last().matches.find(m => m.id === '1133636');
  assert.equal(pies.home.pts, 51);
  assert.equal(pies.home.g, null, 'no goals that don’t add up to the points');
  assert.equal(score(pies.away), '6.7 (43)');
});

test('before a bounce the read slows down; in the off-season it’s twice a day with the premiers', async () => {
  // Round 1 2027, six days before the first bounce: hourly.
  const pre = load({start: Date.parse('2027-03-11T08:30Z'), respond: espn({scoreboard: 'scoreboard'})});
  await go(pre);
  assert.equal(pre.last().offSeason, false);
  const n = count(pre, '/scoreboard');
  await watching(pre, 59 * 60_000); assert.equal(count(pre, '/scoreboard'), n);
  await watching(pre, 60_000); assert.equal(count(pre, '/scoreboard'), n + 1);
  // Ten minutes before it: every two minutes.
  const soon = load({start: Date.parse('2027-03-17T08:20Z'), respond: espn({scoreboard: 'scoreboard'})});
  await go(soon);
  const m = count(soon, '/scoreboard');
  await watching(soon, 2 * 60_000); assert.equal(count(soon, '/scoreboard'), m + 1);
  // December: the off-season.
  const off = load({start: Date.UTC(2026, 11, 1, 22), respond: espn({scoreboard: 'scoreboard'})});
  await go(off);
  const data = off.last();
  assert.equal(data.offSeason, true);
  assert.equal(data.premiers.season, 2026);
  assert.equal(score(data.premiers.away), '14.12 (96)');
  assert.equal(data.premiers.away.winner, true);
  assert.equal(data.ladder.season, 2026);
  const k = count(off, '/scoreboard');
  await watching(off, 11 * 3_600_000); assert.equal(count(off, '/scoreboard'), k);
  await watching(off, 3_600_000); assert.equal(count(off, '/scoreboard'), k + 1);
});

test('nothing is read until a view watches, and polling stops when its lease runs out', async () => {
  const c = load({start: LIVE_NOW, respond: espn({scoreboard: liveRound(), summary: liveSummary})});
  await c.advance(10 * 60_000);
  assert.equal(c.requests.length, 0);
  await go(c);
  await c.advance(6 * 60_000); // no renewal
  const n = count(c, '/scoreboard');
  await c.advance(10 * 60_000);
  assert.equal(count(c, '/scoreboard'), n, 'no view, no requests');
});

test('the ladder is read only when a view shows it', async () => {
  const c = load({respond: espn()});
  await go(c, {ladder: false});
  assert.equal(count(c, '/standings'), 0);
  assert.equal(c.last().ladder, null);
  await c.command('watch', {id: 'w', ladder: true});
  await c.advance(1000);
  assert.equal(count(c, '/standings'), 1);
  assert.equal(c.last().ladder.rows.length, 18);
});

test('a match that finishes brings the ladder back five minutes later', async () => {
  let n = 0;
  const finished = file('round-19');
  const c = load({start: LIVE_NOW, respond: espn({scoreboard: () => (n++ ? finished : liveRound()), summary: liveSummary})});
  await go(c);
  const before = count(c, '/standings');
  await watching(c, 30_000);
  await c.command('watch', {id: 'v'});
  await watching(c, 4 * 60_000);
  assert.equal(count(c, '/standings'), before);
  await watching(c, 2 * 60_000);
  assert.equal(count(c, '/standings'), before + 1);
});

test('ESPN failing: the error shows, the last scores stay, and it backs off 1, 2, 5 minutes', async () => {
  let fail = false;
  const c = load({respond: espn({scoreboard: () => (fail ? {status: 500} : 'round-19')})});
  await go(c);
  fail = true;
  await watching(c, 3_600_000);
  const data = c.last();
  assert.equal(data.error, 'The scores service answered 500');
  assert.equal(data.matches.length, 9, 'the last good round stays');
  const n = count(c, '/scoreboard');
  await watching(c, 60_000); assert.equal(count(c, '/scoreboard'), n + 1);
  await watching(c, 2 * 60_000); assert.equal(count(c, '/scoreboard'), n + 2);
  await c.command('watch', {id: 'v'});
  fail = false;
  assert.deepEqual(await c.command('refresh'), {ok: true});
  await c.advance(1000);
  assert.equal(c.last().error, '');
  assert.deepEqual(await c.command('refresh'), {ok: false}, 'Retry at most every 30 s');
});

test('a 429 waits as long as Retry-After says', async () => {
  let fail = false;
  const c = load({respond: espn({scoreboard: () => (fail ? {status: 429, headers: {'retry-after': '600'}} : 'round-19')})});
  await go(c);
  fail = true;
  await watching(c, 3_600_000);
  const n = count(c, '/scoreboard');
  await watching(c, 9 * 60_000); assert.equal(count(c, '/scoreboard'), n);
  await watching(c, 60_000); assert.equal(count(c, '/scoreboard'), n + 1);
});

test('a restart shows the last round at once and doesn’t read finished summaries again', async () => {
  const storage = {};
  const first = load({storage, respond: espn()});
  await go(first);
  const second = load({storage, start: ROUND19 + 60_000, respond: espn()});
  assert.equal(second.last().matches.length, 9, 'shown before any request');
  assert.equal(score(second.last().matches.find(m => m.id === '1133636').home), '14.6 (90)');
  await go(second);
  await watching(second, 2 * 3_600_000);
  assert.equal(count(second, '/summary'), 0);
  assert.ok(Buffer.byteLength(JSON.stringify(storage)) < 1048576);
});

test('users read no data-source brand: README prose and view strings', async () => {
  const {readFileSync} = await import('node:fs');
  const dir = new URL('../plugins/siren/', import.meta.url);
  const prose = readFileSync(new URL('README.md', dir), 'utf8').split('\n').filter(l => !l.startsWith('|')).join('\n');
  assert.doesNotMatch(prose, /ESPN/);
  // Quoted strings in the view and connector, comments aside.
  for (const f of ['view/view.js', 'view/detail.js', 'connector.js']) {
    const code = readFileSync(new URL(f, dir), 'utf8').split('\n').filter(l => !l.trim().startsWith('//')).join('\n');
    for (const str of code.match(/(['`])(?:(?!\1)[^\\\n]|\\.)*\1/g) || []) assert.doesNotMatch(str, /ESPN/, `${f}: ${str}`);
  }
});
