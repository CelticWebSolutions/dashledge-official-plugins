import test from 'node:test';
import assert from 'node:assert/strict';
import {loadViewScript} from './harness.mjs';

const {SideoutModel: raw} = loadViewScript('sideout', 'view/model.js');
// The model runs in its own context: copy what it returns into this one to compare.
const M = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, typeof v === 'function' ? (...a) => {
  const out = v(...a);
  return out === undefined ? out : JSON.parse(JSON.stringify(out));
} : v]));
const side = (points, sets, extra = {}) => ({points, sets, abbr: 'X', ...extra});
const match = (away, home, extra = {}) => ({id: 'w:1', state: 'in', phase: 'live', set: away.points.length, bestOf: 5, away, home, ...extra});

test('set point, match point and the deciding set to 15', () => {
  assert.deepEqual(M.point(match(side([21, 26, 22, 22], 1), side([25, 24, 25, 24], 2))), {side: 'home', kind: 'match'});
  assert.deepEqual(M.point(match(side([25, 23], 1), side([20, 22], 0))), null, '23–22: not yet');
  assert.deepEqual(M.point(match(side([25, 24], 1), side([20, 22], 0))), {side: 'away', kind: 'set'});
  assert.deepEqual(M.point(match(side([25, 20, 25, 20, 14], 2), side([20, 25, 20, 25, 12], 2))), {side: 'away', kind: 'match'});
  assert.equal(M.point(match(side([25, 20, 25, 20, 13], 2), side([20, 25, 20, 25, 13], 2))), null, 'level');
  assert.deepEqual(M.point(match(side([30, 29], 1), side([28, 28], 0))), {side: 'away', kind: 'set'}, 'past 25, by two');
  assert.equal(M.point(match(side([25, 24], 1), side([20, 22], 0), {phase: 'break'})), null, 'between sets');
  assert.equal(M.point({...match(side([25], 1), side([20], 0)), state: 'post'}), null);
});

test('only finished sets have a winner; pips count sets won out of three', () => {
  const m = match(side([25, 20, 10], 1), side([20, 25, 12], 1));
  assert.deepEqual([0, 1, 2].map(i => M.setWinner(m, i)), ['away', 'home', '']);
  assert.deepEqual(M.pips(m, 'home'), [true, false, false]);
  assert.equal(M.current(m, 'home'), 12);
  const fin = {...m, state: 'post', final: true, phase: 'final'};
  assert.equal(M.setWinner(fin, 2), 'home');
});

test('seed in the tournament, rank in the poll, nothing otherwise', () => {
  assert.equal(M.mark({seed: 1, rank: null}), '(1)');
  assert.equal(M.mark({seed: null, rank: 3}), '#3');
  assert.equal(M.mark({seed: null, rank: null}), '');
});

test('status words', () => {
  assert.deepEqual(M.status(match(side([25, 10], 1), side([20, 9], 0))), {cls: 'live', text: '2nd set'});
  assert.deepEqual(M.status(match(side([25], 1), side([20], 0), {phase: 'break'})), {cls: 'live', text: 'After the 1st set'});
  const five = {...match(side([25, 20, 25, 20, 15], 3), side([20, 25, 20, 25, 10], 2)), state: 'post', final: true};
  assert.deepEqual(M.status(five), {cls: 'final', text: 'Final · 5 sets'});
  assert.equal(M.status({...five, away: side([25, 25, 25], 3), home: side([10, 10, 10], 0)}).text, 'Final');
  assert.equal(M.status({...five, phase: 'off', detail: 'Postponed'}).cls, 'off');
});

test('order: followed live, the tightest live, next to start, newest result', () => {
  const t = (abbr, fav = false) => ({abbr, fav, points: [], sets: 0});
  const live = (id, a, h, favs = false) => ({id, state: 'in', phase: 'live', set: a.length, bestOf: 5,
    away: {...t('A'), points: a, sets: 0}, home: {...t('B', favs), points: h, sets: 0}});
  const blowout = live('blowout', [5], [20]);
  const tight = live('tight', [22], [23]);
  const mine = live('mine', [3], [15], true);
  const soon = {id: 'soon', state: 'pre', phase: 'pre', start: 2000, away: t('C'), home: t('D')};
  const later = {id: 'later', state: 'pre', phase: 'pre', start: 3000, away: t('C'), home: t('D')};
  const old = {id: 'old', state: 'post', final: true, phase: 'final', start: 100, away: t('E'), home: t('F')};
  const recent = {id: 'recent', state: 'post', final: true, phase: 'final', start: 900, away: t('E'), home: t('F')};
  assert.deepEqual(M.order([old, later, blowout, recent, soon, tight, mine]).map(m => m.id), ['mine', 'tight', 'blowout', 'soon', 'later', 'recent', 'old']);
  assert.equal(M.featured([old, soon]).id, 'soon');
  assert.equal(M.featured([]), null);
});

test('each size shows whole pieces or leaves them out', () => {
  assert.deepEqual(M.layout(2560, 720), {mode: 'edge', rail: true, side: true, grid: true});
  assert.equal(M.layout(1920, 540).mode, 'edge', 'the Edge in Dashledge units');
  assert.equal(M.layout(1266, 540).mode, 'wide');
  assert.equal(M.layout(631, 540).mode, 'tile');
  assert.equal(M.layout(631, 540).grid, true, 'a tile keeps the set scores');
  assert.equal(M.layout(631, 263).mode, 'strip');
  assert.equal(M.layout(373, 263).mode, 'tiny');
});

test('bracket rounds: dates and where the tournament stands', () => {
  const m = (state, final) => ({state, final, phase: final ? 'final' : state === 'in' ? 'live' : 'pre'});
  const bracket = {rounds: [
    {key: 'first', label: 'First Round', places: [], days: ['20261203', '20261204'], matches: [m('post', true), m('post', true)]},
    {key: 'second', label: 'Second Round', places: [], days: ['20261205'], matches: [m('in', false)]},
    {key: 'regional', label: 'Regionals', places: ['Austin', 'Lincoln'], days: ['20261210', '20261213'], matches: [m('pre', false)]},
  ]};
  const r = M.rounds(bracket, Date.UTC(2026, 11, 5, 23));
  assert.deepEqual(r.map(x => [x.status, x.when]), [['done', 'Dec 3–4'], ['now', 'Dec 5'], ['next', 'Dec 10–13']]);
  assert.equal(r[2].title, 'Regionals · Austin, Lincoln');
  assert.equal(M.dayRange(['20261231', '20270102']), 'Dec 31 – Jan 2');
});
