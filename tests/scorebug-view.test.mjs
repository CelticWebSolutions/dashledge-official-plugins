import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {loadConnector, sample} from './harness.mjs';

// The view decides what a placement shows: its leagues, the College games filter and
// favorites. It runs here in a VM with Dashledge's bridge stubbed and a DOM that absorbs
// everything, so only that logic is under test.
function loadView() {
  const hole = () => new Proxy(function () {}, {
    get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === 'then' ? undefined : hole()),
    apply: () => hole(), set: () => true,
  });
  const offers = {};
  const D = {
    onData: fn => { D.push = fn; }, subscribe: fn => { D.settle = fn; },
    command: async () => ({}), settings: {offer: async (id, options) => { offers[id] = options; }, open: async () => {}},
  };
  const window = {Dashledge: D};
  const context = vm.createContext({
    window, document: hole(), getComputedStyle: () => ({getPropertyValue: () => ''}),
    addEventListener: () => {}, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {}, console,
  });
  try {
    vm.runInContext(readFileSync(new URL('../plugins/scorebug/view/view.js', import.meta.url), 'utf8'), context);
  } catch { /* drawing into the stub DOM; the state is set before it draws */ }
  const {state, shown} = window.__scores;
  return {
    offers,
    // This placement's settings, then what it shows of the connector's data.
    show(raw, settings) { return this.data(raw, settings).games; },
    data(raw, settings) {
      state.settings = {...state.settings, ...settings};
      return JSON.parse(JSON.stringify(shown(raw)));
    },
    // The connector's data arriving: offers favorites, then draws.
    push(raw) { try { D.push({data: raw}); } catch { /* drawing */ } },
  };
}

async function connectorData(start, league, file) {
  const c = loadConnector('scorebug', {start, random: () => 0,
    respond: url => (url.includes('/scoreboard') ? {json: sample('scorebug', `espn/${file}`)} : {status: 404})});
  await c.command('watch', {id: 'v', leagues: [league]});
  await c.advance(20_000);
  return c.last();
}
const womens = () => connectorData(Date.UTC(2026, 10, 29, 12), 'wcbb', 'basketball-womens-college-basketball-scoreboard-20261129.json');
const wnba = () => connectorData(Date.UTC(2026, 7, 16, 6), 'wnba', 'basketball-wnba-scoreboard-20260815.json');
const ranked = g => Boolean(g.home.rank || g.away.rank);

test('women’s college games follow the College games setting: Top 25 by default, or every game', async () => {
  const raw = await womens();
  const view = loadView();
  const top = view.show(raw, {leagues: ['wcbb'], college: 'ranked'});
  assert.equal(top.length, 10);
  assert.ok(top.every(ranked), 'each has a ranked team');
  assert.equal(view.show(raw, {leagues: ['wcbb'], college: 'all'}).length, 70);
  assert.equal(view.show(raw, {leagues: ['nfl', 'nba', 'nhl', 'mlb'], college: 'all'}).length, 0, 'not in the default leagues');
});

test('a favorite women’s college team’s game shows even when only Top 25 games do', async () => {
  const raw = await womens();
  const view = loadView();
  const unranked = raw.games.find(g => !ranked(g));
  const games = view.show(raw, {leagues: ['wcbb'], college: 'ranked', favWcbb: [`wcbb:${unranked.home.id}`]});
  assert.equal(games.length, 11);
  const fav = games.find(g => g.id === unranked.id);
  assert.ok(fav?.home.fav, 'shown, with the star');
  // A men's pick of the same id doesn't count for the women's game.
  assert.equal(view.show(raw, {favWcbb: [], favCbb: [`cbb:${unranked.home.id}`]}).length, 10);
});

test('the women’s college favorites list offers today’s teams, ranked first', async () => {
  const raw = await womens();
  const view = loadView();
  view.push(raw);
  const options = view.offers.favWcbb;
  assert.ok(options?.length === 64, 'today’s teams, up to 64');
  assert.ok(options.every(o => /^wcbb:\d+$/.test(o.value) && o.label));
  assert.match(options[0].detail, /^No\. 1 · /, 'the No. 1 team first');
  const firstUnranked = options.findIndex(o => !o.detail.startsWith('No.'));
  assert.ok(options.slice(firstUnranked).every(o => !o.detail.startsWith('No.')), 'ranked teams before the rest');
});

test('WNBA games are never filtered by rank, and its favorites come from the team list', async () => {
  const raw = await wnba();
  const view = loadView();
  assert.equal(view.show(raw, {leagues: ['wnba'], college: 'ranked'}).length, 3);
  view.push({...raw, teams: {wnba: [{id: '17', abbr: 'LV', name: 'Las Vegas Aces'}]}});
  assert.deepEqual(JSON.parse(JSON.stringify(view.offers.favWnba)), [{value: 'wnba:17', label: 'Las Vegas Aces', detail: 'LV'}]);
});

test('a league between seasons passes its note to the placements that show it, and only those', () => {
  const view = loadView();
  const raw = {leagues: ['wnba', 'nba'], games: [], seasons: {wnba: {ended: true}}, errors: {}, updated: 1, teams: {}};
  assert.deepEqual(view.data(raw, {leagues: ['wnba']}).seasons, {wnba: {ended: true}});
  assert.deepEqual(view.data(raw, {leagues: ['nba']}).seasons, {});
});
