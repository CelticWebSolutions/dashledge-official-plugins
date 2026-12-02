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
const score = t => `${t.g}.${t.b} (${t.pts})`;

test('a round’s scores read as goals.behinds (total), and every total matches ESPN’s points', async () => {
  const c = load({respond: espn()});
  await c.command('watch', {id: 'v'});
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
  assert.equal(derby.home.dark, 'https://a.espncdn.com/i/teamlogos/afl/500-dark/coll.png');
  assert.ok(data.matches.every((m, i, a) => !i || a[i - 1].start <= m.start), 'in bounce order');
});

test('the Grand Final rebuilds from its plays: rushed behinds count for the side they scored for', async () => {
  const c = load({respond: espn({scoreboard: 'finals-5'})});
  await c.command('watch', {id: 'v'});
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
  await c.command('watch', {id: 'v'});
  assert.equal(c.last().round.name, 'Wildcard Finals');
  assert.deepEqual(c.last().matches.map(m => m.code).sort(), ['WC1', 'WC2']);
});

test('next season’s first round is fixtures: no scores, no summaries, a season start', async () => {
  const c = load({respond: espn({scoreboard: 'scoreboard'}), start: Date.UTC(2026, 11, 1, 22)});
  await c.command('watch', {id: 'v'});
  const data = c.last();
  assert.equal(data.round.name, 'Round 1');
  assert.equal(data.round.season, 2027);
  assert.ok(data.matches.every(m => m.state === 'pre' && m.home.pts === null && m.away.g === null));
  assert.equal(data.matches[0].start, Date.parse('2027-03-17T08:30Z'));
  assert.ok(!c.requests.some(r => r.url.includes('/summary')), 'nothing to summarize before a bounce');
});

test('the ladder and club list read cleanly', async () => {
  const c = load({respond: espn()});
  await c.command('watch', {id: 'v'});
  const {ladder, clubs} = c.last();
  assert.equal(ladder.rows.length, 18);
  assert.deepEqual(ladder.rows.slice(0, 2).map(r => [r.rank, r.abbr, r.points, r.pct]), [[1, 'FRE', 76, 137.2], [2, 'SYD', 72, 136.1]]);
  assert.equal(clubs.length, 18, 'the stray inactive GCFC entry is dropped');
  assert.ok(clubs.some(x => x.name === 'GWS Giants'), 'capitals tidied');
  assert.ok(!clubs.some(x => x.abbr === 'GCFC'));
});

test('a crest outside ESPN’s AFL crest folder is dropped', async () => {
  const board = file('round-19');
  board.events[0].competitions[0].competitors[0].team.logo = 'https://evil.example/x.png';
  board.events[1].competitions[0].competitors[0].team.logo = 'https://a.espncdn.com/i/teamlogos/afl/500/../../x.png';
  const c = load({respond: espn({scoreboard: board})});
  await c.command('watch', {id: 'v'});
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
