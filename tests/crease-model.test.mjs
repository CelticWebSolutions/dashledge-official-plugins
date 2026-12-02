import test from 'node:test';
import assert from 'node:assert/strict';
import {loadViewScript} from './harness.mjs';

const M = loadViewScript('crease', 'view/model.js').CreaseModel;
const plain = v => JSON.parse(JSON.stringify(v));
const NOW = Date.UTC(2026, 11, 1, 20);
const H = 3600_000;

function team(id, abbr, extra = {}) {
  return {id, abbr, name: abbr, short: abbr, score: 0, lines: [], rank: null, ...extra};
}
function game(id, league, state, extra = {}) {
  return {id: `${league}:${id}`, league, state, phase: state === 'in' ? 'live' : state === 'post' ? 'final' : 'pre', final: state === 'post',
    start: NOW, period: state === 'pre' ? 0 : 3, regulation: 4, home: team('1' + id, 'H' + id), away: team('2' + id, 'A' + id), ...extra};
}
const raw = (games, extra = {}) => ({leagues: ['pll', 'nll'], games, updated: NOW, offseason: {}, errors: {}, tables: {}, polls: {}, clips: {}, teams: {}, ...extra});

test('a placement sees its own leagues, results unless turned off, and followed teams when asked', () => {
  const games = [game(1, 'pll', 'post'), game(2, 'nll', 'in'), game(3, 'mens-college-lacrosse', 'pre')];
  const view = M.shown(raw(games, {leagues: ['pll', 'nll']}), {leagues: ['pll', 'nll']}, NOW);
  assert.deepEqual(view.games.map(g => g.id), ['pll:1', 'nll:2']);
  assert.equal(view.ready, true);
  assert.equal(M.shown(raw(games), {leagues: ['pll', 'nll'], finals: false}, NOW).games.length, 1);
  const fav = M.shown(raw(games), {leagues: ['pll', 'nll'], favNll: ['nll:22'], followedOnly: true}, NOW);
  assert.deepEqual(fav.games.map(g => g.id), ['nll:2']);
  assert.equal(fav.games[0].away.fav, true);
  assert.equal(fav.hidden, true);
  // A value from another league's setting, or a strange one, is ignored.
  assert.equal(M.followed({favPll: ['nll:22', 'pll:../x', 'pll:7']}).size, 1);
});

test('until every league is polled the placement is loading; no leagues is no placement data', () => {
  assert.equal(M.shown(raw([], {leagues: ['pll'], updated: 0}), {leagues: ['pll', 'nll']}, NOW).ready, false);
  assert.equal(M.shown(raw([]), {leagues: []}, NOW).ready, false);
  assert.equal(M.shown(null, {leagues: ['pll']}, NOW), null);
});

test('a live game that hasn’t updated for half an hour is stale; a resting placement is off-season', () => {
  const old = M.shown(raw([game(1, 'nll', 'in')], {updated: NOW - 40 * 60_000}), {leagues: ['nll']}, NOW);
  assert.equal(old.stale, true);
  const off = M.shown(raw([game(1, 'mens-college-lacrosse', 'post')], {leagues: ['mens-college-lacrosse'], offseason: {'mens-college-lacrosse': {back: null}}}), {leagues: ['mens-college-lacrosse']}, NOW);
  assert.equal(off.resting, true);
});

test('the featured game: followed live, best-ranked live, then soon, then latest', () => {
  const a = game(1, 'pll', 'in'), b = game(2, 'pll', 'in', {home: team('5', 'FAV', {fav: true}), away: team('6', 'X')});
  assert.equal(M.featured([a, b], NOW).id, 'pll:2');
  const r = game(3, 'mens-college-lacrosse', 'in', {home: team('7', 'R', {rank: 2}), away: team('8', 'U')});
  assert.equal(M.featured([a, r], NOW).id, r.id);
  const soon = game(4, 'nll', 'pre', {start: NOW + 2 * H}), later = game(5, 'nll', 'pre', {start: NOW + 3 * 24 * H});
  const done = game(6, 'nll', 'post', {start: NOW - 5 * H});
  assert.equal(M.featured([later, done, soon], NOW).id, soon.id);
  assert.equal(M.featured([later, done], NOW).id, done.id);
  assert.equal(M.featured([later], NOW).id, later.id);
  assert.equal(M.featured([], NOW), null);
});

test('the other games: followed first, then live, upcoming, results newest first', () => {
  const live = game(1, 'nll', 'in'), pre = game(2, 'nll', 'pre', {start: NOW + H}), old = game(3, 'nll', 'post', {start: NOW - 9 * H});
  const recent = game(4, 'nll', 'post', {start: NOW - 2 * H}), fav = game(5, 'nll', 'post', {home: team('9', 'F', {fav: true}), away: team('10', 'Y')});
  assert.deepEqual(M.others([old, recent, pre, live, fav], live).map(g => g.id), ['nll:5', 'nll:2', 'nll:4', 'nll:3']);
});

test('the side panel: automatic follows the featured league; college shows its poll', () => {
  const view = {leagues: ['pll', 'mens-college-lacrosse'], tables: {pll: {groups: []}}, polls: {'mens-college-lacrosse': {rows: []}}};
  assert.deepEqual(plain(M.panel('auto', view, {league: 'mens-college-lacrosse'})), {league: 'mens-college-lacrosse', kind: 'poll', data: {rows: []}});
  assert.equal(M.panel('auto', view, {league: 'pll'}).kind, 'table');
  assert.equal(M.panel('standings', view, {league: 'mens-college-lacrosse'}).league, 'pll');
  assert.equal(M.panel('rankings', view, {league: 'pll'}).league, 'mens-college-lacrosse');
  assert.equal(M.panel('off', view, null), null);
  assert.equal(M.panel('rankings', {...view, leagues: ['pll']}, null), null, 'no college league, no poll');
  assert.deepEqual(plain(M.panelLeagues('standings', ['pll', 'nll', 'womens-college-lacrosse'])), ['pll', 'nll']);
  assert.deepEqual(plain(M.panelLeagues('off', ['pll'])), []);
});

test('periods read as lacrosse says them, overtime included', () => {
  assert.equal(M.periodLabel({state: 'in', phase: 'live', period: 3, regulation: 4}), '3rd quarter');
  assert.equal(M.periodLabel({state: 'in', phase: 'ot', period: 5, regulation: 4}), 'OT');
  assert.equal(M.periodLabel({state: 'in', phase: 'ot', period: 7, regulation: 4}), '3OT');
  assert.equal(M.periodLabel({state: 'in', phase: 'half', period: 2}), 'Halftime');
  assert.equal(M.periodLabel({state: 'in', phase: 'break', period: 1, regulation: 4}), 'End of 1st');
  assert.equal(M.periodLabel({state: 'post', phase: 'final', period: 4, regulation: 4}), 'Final');
  assert.equal(M.periodLabel({state: 'post', phase: 'final', period: 6, regulation: 4}), 'Final/2OT');
  assert.equal(M.periodLabel({state: 'post', phase: 'off', detail: 'Postponed'}), 'Postponed');
});

test('each frame gets whole pieces: the Edge everything, a strip only the featured game', () => {
  assert.equal(M.tier(2560, 720), 'edge');
  assert.equal(M.tier(1266, 540), 'wide');
  assert.equal(M.tier(631, 540), 'tall');
  assert.equal(M.tier(631, 263), 'strip');
  assert.equal(M.tier(373, 263), 'tiny');
  assert.equal(M.PIECES.edge.panel && M.PIECES.edge.clips, true);
  assert.equal(M.PIECES.strip.cards, 0);
});

test('a resting league says when it’s back and who leads its poll', () => {
  const view = {offseason: {'mens-college-lacrosse': {back: null}}, polls: {'mens-college-lacrosse': {name: 'Inside Lacrosse Poll', rows: [{rank: 1, name: 'Princeton'}]}},
    games: [game(1, 'mens-college-lacrosse', 'post', {start: NOW - 180 * 24 * H})]};
  const line = M.restingLine(view, 'mens-college-lacrosse', NOW);
  assert.equal(line.back, null);
  assert.equal(line.top.name, 'Princeton');
  assert.equal(line.last.id, 'mens-college-lacrosse:1');
  assert.equal(M.restingLine(view, 'pll', NOW), null);
});
