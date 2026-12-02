import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {sample, manifest, pluginDir, loadConnector} from './harness.mjs';
const MIN = 60_000, HOUR = 60 * MIN;

// Recorded ESPN replies (tests/pavilion/espn, from scripts/pavilion/record.mjs), recorded on
// 2 December 2026 at about 03:50 UTC: England's tour of Australia, the Quaid-e-Azam Trophy and
// The Hundred of August 2026.
const NOW = Date.UTC(2026, 11, 2, 3, 50);
const file = name => sample('pavilion', `espn/${name}.json`);

// The adapter's pure functions, run in a context of their own like Dashledge runs the connector.
function adapter() {
  const context = vm.createContext({dashledge: {onCommand() {}, emit() {}, storage: {get() {}, set() {}}}, console, Date, setTimeout, clearTimeout});
  vm.runInContext(readFileSync(`${pluginDir('pavilion')}/connector.js`, 'utf8'), context);
  // Its const helpers too, which a context's globals don't carry.
  return Object.assign(context, vm.runInContext('({text, badge})', context));
}
const A = adapter();
const summary = (name, now = NOW) => A.normalizeSummary(file(name), now);
// Values from the connector's context, as plain objects of this one.
const plain = value => JSON.parse(JSON.stringify(value));

test('the manifest asks for the hosts, images and settings the plugin uses', () => {
  const m = manifest('pavilion');
  assert.equal(m.id, 'plugin.dashledge.pavilion');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com', 'https://a.espncdn.com']);
  assert.deepEqual(m.images, ['https://a.espncdn.com/i/teamlogos/cricket/500/*.png']);
  assert.ok(!m.permissions.includes('media'), 'ESPN has no cricket clips, so no media grant');
  assert.equal(m.sources, undefined, 'no connection to set up');
  assert.deepEqual(m.settings.find(s => s.id === 'competitions').options.map(o => o.value), ['tests', 'odis', 't20is', 'women', 'ipl', 'bbl', 'hundred', 'county', 'franchise']);
  const look = m.settings.find(s => s.id === 'look');
  assert.equal(look.type, 'choice');
  assert.equal(look.default, 'pavilion');
  assert.deepEqual(look.options.map(o => o.value), ['pavilion', 'scoreboard', 'scorecard']);
  const teams = m.settings.find(s => s.id === 'teams');
  assert.ok(teams.dynamic && teams.type === 'multi');
});

test('the score panel keeps the chosen kinds of cricket and leaves out the rest', () => {
  const today = A.normalizePanel(file('scorepanel'));
  const t20i = today.find(m => m.competition === 't20is');
  assert.equal(t20i.series.name, 'England tour of Australia');
  assert.equal(t20i.format.label, 'T20I');
  assert.match(t20i.id, /^24273:\d+$/);
  assert.deepEqual(plain(t20i.teams.map(t => t.name)), ['Australia', 'England']);
  assert.equal(t20i.state, 'pre');
  assert.ok(today.some(m => m.competition === 'franchise' && /International League T20/.test(m.series.name)));
  // Domestic first-class and the Nepal Under-19s are on ESPN's panel but in no competition.
  assert.ok(!today.some(m => /Quaid-e-Azam|Under-19/.test(m.series.name)));
  const later = A.normalizePanel(file('scorepanel-20261215'));
  assert.ok(later.some(m => m.competition === 'bbl'));
  assert.ok(later.some(m => m.competition === 'women' && m.format.women));
  assert.ok(later.some(m => m.competition === 'odis'));
  assert.ok(!later.some(m => /Street/.test(m.series.name)));
});

test('a score line splits into the score, overs, limit and target', () => {
  assert.deepEqual({...A.scoreParts('93/3 (8.5/16 ov, target 93)')}, {score: '93/3', overs: '8.5', limit: 16, target: 93});
  assert.deepEqual({...A.scoreParts('123 & 373 (72.4 ov)')}, {score: '123 & 373', overs: '72.4', limit: null, target: null});
  assert.deepEqual({...A.scoreParts('564/7d')}, {score: '564/7d', overs: '', limit: null, target: null});
  assert.equal(A.ballsOf('49.1'), 295);
  assert.equal(A.ballsOf('18', 5), 90);
});

test('a live chase on the panel says what is needed from how many balls', () => {
  const panel = file('scorepanel-20261215');
  const event = structuredClone(panel.scores.find(s => s.leagues[0].id === '8044').events[0]);
  event.status.type.state = 'in';
  const [bat, bowl] = event.competitions[0].competitors;
  bowl.score = '181/7'; bowl.linescores = [{isBatting: true, isCurrent: 0}];
  bat.score = '140/5 (16.2/20 ov, target 182)'; bat.linescores = [{isBatting: true, isCurrent: 1}];
  const m = A.panelMatch(event, panel.scores.find(s => s.leagues[0].id === '8044').leagues[0]);
  assert.deepEqual({...m.chase}, {target: 182, runs: 42, balls: 22, bpo: 6, rrr: 11.45});
});

test('a T20I result has both innings, the per-over runs, the series and player of the match', () => {
  const s = summary('summary-1528709-t20i-result');
  assert.equal(s.state, 'post');
  assert.equal(s.status, 'England won by 7 runs');
  assert.equal(s.series, 'England led the 5-match series 3-1');
  assert.equal(s.potm, 'Mitchell Marsh');
  const [eng, aus] = s.teams;
  assert.equal(eng.name, 'England');
  assert.equal(eng.winner, true);
  assert.deepEqual([eng.innings[0].runs, eng.innings[0].wkts, eng.innings[0].overs], [181, 7, '20']);
  assert.equal(aus.innings[0].target, 182);
  assert.equal(aus.innings[0].perOver.length, 20);
  assert.equal(aus.innings[0].perOver.reduce((n, o) => n + o.w, 0), 7, 'each wicket on its over');
  assert.equal(s.chase, null, 'no chase once it is over');
});

test('a DLS result keeps the revised limit and ESPN’s wording', () => {
  const s = summary('summary-1528708-t20i-dls');
  assert.equal(s.status, 'England won by 7 wkts (43b rem) (DLS)');
  assert.equal(s.teams[1].innings[0].overLimit, 16);
});

test('The Hundred counts in fives to a hundred balls', () => {
  const s = summary('summary-1521255-hundred-result');
  assert.equal(s.format.kind, 'hundred');
  const chase = s.teams[1].innings[0];
  assert.deepEqual([chase.bpo, chase.ballLimit, chase.balls], [5, 100, 90]);
});

test('a first-class match at stumps: day, the not-out batters and the close of play', () => {
  const s = summary('summary-1561034-fc-stumps');
  assert.equal(s.state, 'in');
  assert.deepEqual(plain({...s.multi, closes: s.multi.closes.length}), {day: 1, days: 4, stumps: true, session: '', closes: 1});
  assert.deepEqual(plain(s.batters.map(b => [b.name, b.runs, b.balls])), [['Mohammad Rizwan', 73, 116], ['Najab Khan', 29, 73]]);
  assert.equal(s.battingTeam, 1);
  // Once day 2 has begun (05:00 UTC, the first day's hour), it is no longer stumps.
  const day2 = summary('summary-1561034-fc-stumps', Date.UTC(2026, 11, 2, 5, 30));
  assert.deepEqual([day2.multi.day, day2.multi.stumps], [2, false]);
});

test('an innings win keeps both innings, the declaration and decoded text', () => {
  const s = summary('summary-1561030-fc-innings-win');
  assert.equal(s.status, 'KR Blues won by an inns & 68 runs', 'the entity is decoded');
  assert.deepEqual(plain(s.teams[0].innings.map(i => i.runs)), [123, 373]);
  assert.equal(s.teams[1].innings[0].declared, true);
  assert.equal(s.multi.day, 4);
  assert.equal(s.batters.length, 0, 'nobody is at the crease after the match');
});

test('markup and entities never reach the view', () => {
  assert.equal(A.text('<b>nicks him off!</b> &amp; gone'), 'nicks him off! & gone');
  assert.equal(A.text('Rockets won by 6 wkts &#40;10b rem&#41;'), 'Rockets won by 6 wkts (10b rem)');
  assert.equal(A.badge('https://evil.example/i/teamlogos/cricket/500/1.png'), '');
});

test('a strange reply is skipped, not fatal', () => {
  assert.deepEqual([...A.normalizePanel({scores: [{leagues: [{id: '8048'}], events: [{id: '1'}, null, {competitions: [{}]}]}]})], []);
  assert.throws(() => A.normalizeSummary({}), /not a match summary/);
});

// ── The connector, run by the harness ───────────────────────────────────────────────
// Routes requests to recorded replies. `panel(n, url)` may vary the n-th score panel.
function espn({panel = () => file('scorepanel'), ahead = () => ({scores: []}), summaries = {}} = {}) {
  let panels = 0;
  return url => {
    if (url.includes('/scorepanel?dates=')) { const r = ahead(url.split('dates=')[1]); return r?.status ? r : {json: r}; }
    if (url.endsWith('/scorepanel')) { const r = panel(panels++, url); return r?.status ? r : {json: r}; }
    const event = /summary\?event=(\d+)/.exec(url)?.[1];
    if (event && summaries[event]) return {json: file(summaries[event])};
    return {status: 404};
  };
}
const load = (options = {}) => loadConnector('pavilion', {start: NOW, random: () => 0, ...options});
const watch = (c, competitions = ['tests', 'odis', 't20is'], featured = [], id = 'view-1') => c.command('watch', {id, competitions, featured});
// Advance the clock as a view on screen would: renewing its lease every two minutes.
async function onScreen(c, ms, renew = () => watch(c)) {
  for (let left = ms; left > 0; left -= 2 * MIN) { await c.advance(Math.min(left, 2 * MIN)); if (left > 2 * MIN) await renew(); }
}
const panels = c => c.requests.filter(r => r.url.endsWith('/scorepanel')).length;
const summaries = c => c.requests.filter(r => r.url.includes('/summary?')).length;
// Today's panel with England's T20I put into play.
function livePanel() {
  const json = file('scorepanel');
  const group = json.scores.find(s => s.leagues[0].id === '24273');
  const e = group.events[0];
  e.status.type.state = 'in';
  e.competitions[0].competitors[0].score = '181/7';
  e.competitions[0].competitors[1].score = '120/3 (14.2/20 ov, target 182)';
  e.competitions[0].competitors[1].linescores = [{isBatting: true, isCurrent: 1}];
  return json;
}

test('nothing is fetched until a view watches, and then one panel serves it', async () => {
  const c = load({respond: espn()});
  await c.advance(10 * MIN);
  assert.equal(c.requests.length, 0);
  await watch(c);
  await c.advance(1000);
  assert.equal(panels(c), 1);
  const data = c.last();
  assert.deepEqual(data.competitions.sort(), ['odis', 't20is', 'tests']);
  assert.ok(data.matches.every(m => ['tests', 'odis', 't20is'].includes(m.competition)));
  assert.ok(data.matches.some(m => m.series.name === 'England tour of Australia'));
  assert.equal(data.error, '');
  assert.equal(data.teams[0].name, 'England', 'the Test nations come first');
  assert.ok(data.teams.some(t => t.name === 'Desert Vipers'), 'sides seen playing join them');
});

test('a match later today: the panel every 15 minutes; two placements share it', async () => {
  const c = load({respond: espn()});
  await watch(c);
  await watch(c, ['t20is', 'ipl'], [], 'view-2');
  await c.advance(1000);
  assert.equal(panels(c), 1);
  await onScreen(c, 14 * MIN);
  assert.equal(panels(c), 1);
  await onScreen(c, 2 * MIN);
  assert.equal(panels(c), 2);
});

test('a live match: the panel every 30 seconds and the board’s summary with it', async () => {
  const c = load({respond: espn({panel: livePanel, summaries: {1528710: 'summary-1528709-t20i-result'}})});
  await watch(c, ['t20is'], ['24273:1528710']);
  await c.advance(1000);
  assert.equal(panels(c), 1);
  assert.equal(summaries(c), 1);
  await c.advance(30_500);
  assert.equal(panels(c), 2);
  const data = c.last();
  const m = data.matches.find(x => x.id === '24273:1528710');
  assert.deepEqual(plain(m.chase), {target: 182, runs: 62, balls: 34, bpo: 6, rrr: 10.94});
  assert.equal(data.details['24273:1528710'].teams[0].name, 'England');
});

test('an off-screen board stops its summary; the lease runs out and polling stops', async () => {
  const c = load({respond: espn({panel: livePanel, summaries: {1528710: 'summary-1528709-t20i-result'}})});
  await watch(c, ['t20is'], ['24273:1528710']);
  await c.advance(1000);
  await watch(c, ['t20is'], []); // the view moved its board to nothing
  const before = summaries(c);
  await c.advance(2 * MIN);
  assert.equal(summaries(c), before, 'no summary for a match nobody features');
  await c.advance(6 * MIN); // no renewal: the lease is gone
  const n = panels(c);
  await c.advance(10 * MIN);
  assert.equal(panels(c), n);
});

test('ESPN failing: the error is shown, the waits grow 1, 2, 5 minutes, and recovery clears it', async () => {
  let fail = 3;
  const c = load({respond: espn({panel: () => (fail-- > 0 ? {status: 500} : file('scorepanel'))})});
  await watch(c);
  await c.advance(1000);
  assert.equal(c.last().error, 'The scores service answered 500');
  await onScreen(c, MIN);
  assert.equal(panels(c), 2);
  await onScreen(c, 2 * MIN);
  assert.equal(panels(c), 3);
  await onScreen(c, 4 * MIN);
  assert.equal(panels(c), 3);
  await onScreen(c, MIN + 1000);
  assert.equal(panels(c), 4);
  assert.equal(c.last().error, '');
  assert.ok(c.last().matches.length);
});

test('a 429 waits for Retry-After, and Retry resets the backoff at most every 30 seconds', async () => {
  let calls = 0;
  const c = load({respond: url => (url.endsWith('/scorepanel') && calls++ === 0 ? {status: 429, headers: {'retry-after': '600'}} : espn()(url))});
  await watch(c);
  await c.advance(1000);
  await onScreen(c, 9 * MIN);
  assert.equal(panels(c), 1);
  await onScreen(c, MIN + 1000);
  assert.equal(panels(c), 2);
  assert.deepEqual(await c.command('refresh'), {ok: true});
  assert.deepEqual(await c.command('refresh'), {ok: false});
  await c.advance(1000);
  assert.equal(panels(c), 3);
});

test('a restart shows the last panel and the board at once, before asking ESPN again', async () => {
  const storage = {};
  const first = load({storage, respond: espn({panel: livePanel, summaries: {1528710: 'summary-1528709-t20i-result'}})});
  await watch(first, ['t20is'], ['24273:1528710']);
  await first.advance(1000);
  assert.ok(!first.logs.some(l => l.text.startsWith('storage:')), 'what it keeps fits its 1 MiB');
  const again = load({storage, start: NOW + 5 * MIN, respond: () => { throw new Error('offline'); }});
  await watch(again, ['t20is'], ['24273:1528710']);
  const data = again.last();
  assert.ok(data.matches.some(m => m.id === '24273:1528710'));
  assert.ok(data.details['24273:1528710']);
  assert.ok(data.updated > 0 && data.updated < NOW + 5 * MIN);
});

test('nothing of yours today: it looks ahead day by day and says when your cricket is back', async () => {
  const asked = [];
  const c = load({respond: espn({ahead: day => { asked.push(day); return day === '20261205' ? file('scorepanel-20261215') : {scores: []}; }})});
  await watch(c, ['bbl']);
  await c.advance(30_000);
  assert.deepEqual(asked, ['20261203', '20261204', '20261205']);
  const ahead = c.last().ahead;
  assert.equal(ahead.day, '20261205');
  assert.ok(ahead.matches.every(m => m.competition === 'bbl'));
});

test('nothing in the coming week: twice a day', async () => {
  const c = load({respond: espn()});
  await watch(c, ['county']);
  await c.advance(30_000);
  assert.equal(c.last().ahead, null);
  const n = panels(c);
  const renew = () => watch(c, ['county']);
  await onScreen(c, 11 * HOUR, renew);
  assert.equal(panels(c), n, 'still waiting');
  await onScreen(c, 2 * HOUR, renew);
  assert.ok(panels(c) > n);
});

test('detail reads a tapped match once, and refuses anything that isn’t a match', async () => {
  const c = load({respond: espn({summaries: {1561034: 'summary-1561034-fc-stumps'}})});
  const d = await c.command('detail', {id: '1561011:1561034'});
  assert.equal(d.multi.stumps, true);
  await c.command('detail', {id: '1561011:1561034'});
  assert.equal(summaries(c), 1, 'cached');
  await assert.rejects(c.command('detail', {id: '../x:1'}), /Not a match/);
});

test('a view features its board and its scorecard: both summaries, a finished one read once, a third ignored', async () => {
  const c = load({respond: espn({panel: () => file('scorepanel-20261129'), summaries: {1528709: 'summary-1528709-t20i-result', 1539443: 'summary-1539443-test-drawn'}})});
  const ids = ['24469:1539443', '24273:1528709', '20921:1'];
  await watch(c, ['tests', 't20is', 'franchise'], ids);
  await c.advance(1000);
  assert.deepEqual(Object.keys(c.last().details).sort(), ['24273:1528709', '24469:1539443']);
  assert.ok(!c.requests.some(r => r.url.endsWith('event=1')), 'only two per view');
  await onScreen(c, 60 * MIN, () => watch(c, ['tests', 't20is', 'franchise'], ids));
  assert.equal(summaries(c), 2, 'finished matches are read once');
});

test('a match in play: striker first, the non-striker, the current and previous bowler, the over-by-over runs', () => {
  const s = summary('summary-1564166-odi-live');
  assert.equal(s.state, 'in');
  assert.deepEqual(plain(s.batters.map(b => [b.name, b.striker, b.runs, b.balls])), [['Arif Khan', true, 8, 8], ['Keshav Bista', false, 14, 28]]);
  assert.deepEqual(plain(s.bowler), {name: 'Rabin Mandal', overs: '2.1', maidens: 0, runs: 9, wkts: 1});
  assert.equal(s.lastBowler.name, 'Kabiraj Khatri');
  const inn = s.teams[s.battingTeam].innings.at(-1);
  assert.deepEqual([inn.runs, inn.wkts, inn.overs, inn.rr, inn.perOver.length], [27, 1, '7', 3.85, 7]);
  assert.equal(s.chase, null, 'the first innings sets the target; nothing to chase yet');
});

// Today's Quaid-e-Azam match at stumps, relabelled a Test so a setting shows it. ESPN calls it
// live all night; day 2 starts at 05:00 UTC, 70 minutes after NOW.
function stumpsPanel() {
  const json = file('scorepanel');
  const group = json.scores.find(s => s.leagues[0].id === '1561011');
  group.events = group.events.filter(e => e.id === '1561034');
  group.events[0].competitions[0].class.internationalClassId = '1';
  return json;
}

test('a Test at stumps rests overnight: no 30-second polling, then play resumes at the next day’s hour', async () => {
  const c = load({respond: espn({panel: stumpsPanel, summaries: {1561034: 'summary-1561034-fc-stumps'}})});
  const renew = () => watch(c, ['tests'], ['1561011:1561034']);
  await renew();
  await c.advance(1000);
  const m = c.last().matches.find(x => x.id === '1561011:1561034');
  assert.equal(m.state, 'in');
  assert.equal(m.resting, true, 'the view is told it is resting, not live');
  assert.equal(summaries(c), 1);
  await onScreen(c, 50 * MIN, renew);
  assert.ok(panels(c) <= 5, `${panels(c)} panels in 50 minutes`);
  assert.equal(summaries(c), 1, 'no summary while it rests');
  // 05:00 UTC: day 2 is on, and ESPN's stumps summary is stale; the panel goes back to 30 s.
  await onScreen(c, 40 * MIN, renew);
  const before = panels(c);
  await onScreen(c, 2 * MIN, renew);
  assert.ok(panels(c) - before >= 3, 'every 30 seconds in play');
});

test('a DLS chase counts the revised limit', () => {
  const chase = summary('summary-1528708-t20i-dls').teams[1].innings[0];
  assert.deepEqual([chase.ballLimit, chase.overLimit, chase.balls], [96, 16, 53]);
});
