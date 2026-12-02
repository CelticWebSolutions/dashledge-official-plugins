import test from 'node:test';
import assert from 'node:assert/strict';
import {loadViewScript} from './harness.mjs';

const {PitchsideTerms: T} = loadViewScript('pitchside', 'view/terms.js');

test('football is the default, and anything unknown reads as football', () => {
  assert.equal(T.terms().sport, 'Football');
  assert.equal(T.terms('cricket').sport, 'Football');
  assert.equal(T.terms('soccer').sport, 'Soccer');
});

test('the two wordings name the same things', () => {
  const [football, soccer] = [T.terms('football'), T.terms('soccer')];
  assert.deepEqual(Object.keys(soccer), Object.keys(football));
  assert.deepEqual(Object.keys(soccer.cols), Object.keys(football.cols));
  for (const key of Object.keys(football)) assert.ok(soccer[key], key);
});

test('the words that differ do differ', () => {
  const pairs = {match: ['Match', 'Game'], fixtures: ['Fixtures', 'Schedule'], table: ['Table', 'Standings'], pitch: ['Pitch', 'Field'],
    kickoff: ['Kick-off', 'Start time'], fullTime: ['Full time', 'Final'], halfTime: ['Half time', 'Halftime']};
  for (const [key, [uk, us]] of Object.entries(pairs)) {
    assert.equal(T.terms('football')[key], uk, key);
    assert.equal(T.terms('soccer')[key], us, key);
  }
  assert.equal(T.terms('football').cols.drawn, 'D');
  assert.equal(T.terms('soccer').cols.drawn, 'T');
});

test('ESPN’s status codes pass through in both wordings', () => {
  for (const mode of T.MODES) {
    const w = T.terms(mode);
    assert.equal(T.status({phase: 'final', detail: 'FT'}, w), 'FT');
    assert.equal(T.status({phase: 'final', detail: 'AET'}, w), 'AET');
    assert.equal(T.status({phase: 'half', detail: 'HT'}, w), 'HT');
    assert.equal(T.status({phase: 'live', clock: "90'+2'", detail: "90'+2'"}, w), "90'+2'");
    assert.equal(T.status({phase: 'off', detail: 'Postponed'}, w), 'Postponed');
    assert.equal(T.status({phase: 'pre'}, w), '', 'the view writes the kick-off time');
  }
});

test('the long status follows the wording', () => {
  assert.equal(T.statusLong({phase: 'half'}, T.terms('football')), 'Half time');
  assert.equal(T.statusLong({phase: 'half'}, T.terms('soccer')), 'Halftime');
  assert.equal(T.statusLong({phase: 'final', detail: 'FT'}, T.terms('soccer')), 'Final');
  assert.equal(T.statusLong({phase: 'final', detail: 'FT-Pens'}, T.terms('football')), 'Full time (penalties)');
  assert.equal(T.statusLong({phase: 'final', detail: 'AET'}, T.terms('soccer')), 'Final (a.e.t.)');
  assert.equal(T.statusLong(null), '');
});
