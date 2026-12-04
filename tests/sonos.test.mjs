import test from 'node:test';
import assert from 'node:assert/strict';
import {loadViewScript} from './harness.mjs';

const M = loadViewScript('sonos', 'view/model.js').SonosModel;
const rooms = [
  {id: 'A', name: 'Kitchen', volume: 30}, {id: 'B', name: 'Dining Room', volume: 20}, {id: 'C', name: 'Living Room', volume: 40},
];

test('group names lead with the coordinator, as Sonos shows them', () => {
  assert.equal(M.groupName({coordinator: 'A', rooms: ['A']}, rooms), 'Kitchen');
  assert.equal(M.groupName({coordinator: 'B', rooms: ['A', 'B']}, rooms), 'Dining Room + Kitchen');
  assert.equal(M.groupName({coordinator: 'A', rooms: ['A', 'B', 'C']}, rooms), 'Kitchen + 2');
  assert.equal(M.groupName({name: 'Porch', rooms: []}, rooms), 'Porch');
});

test('art is a getaa path on the anchor, whatever host the player named', () => {
  assert.equal(M.artPath('http://0.0.0.0:1400/getaa?s=1&u=x-sonos-spotify%3a1'), 'getaa?s=1&u=x-sonos-spotify%3a1');
  assert.equal(M.artPath('/getaa?s=1&u=x'), 'getaa?s=1&u=x');
  assert.equal(M.artPath('https://i.scdn.co/image/abc'), '');
  assert.equal(M.artPath(null), '');
});

test('position runs on while playing and stops at the end', () => {
  const now = {position: 10_000, duration: 60_000, at: 1_000, playing: true};
  assert.equal(M.position(now, 6_000), 15_000);
  assert.equal(M.position({...now, playing: false}, 6_000), 10_000);
  assert.equal(M.position(now, 999_999), 60_000);
  assert.equal(M.clockText(61_000), '1:01');
  assert.equal(M.clockText(3_725_000), '1:02:05');
});

test('playing groups come first, then paused, then idle', () => {
  const groups = [{id: 'i', coordinator: 'C', rooms: ['C'], state: 'idle'}, {id: 'p', coordinator: 'B', rooms: ['B'], state: 'paused'},
    {id: 'r', coordinator: 'A', rooms: ['A'], state: 'playing'}];
  assert.deepEqual([...M.orderGroups(groups, rooms).map(g => g.id)], ['r', 'p', 'i']);
});

test('repeat cycles off, all, one', () => {
  assert.equal(M.nextRepeat('off'), 'all');
  assert.equal(M.nextRepeat('all'), 'one');
  assert.equal(M.nextRepeat('one'), 'off');
});

test('a slider sends at most one value a gap, and always its last', () => {
  let clock = 0;
  const sent = [], timers = [];
  const t = M.throttle(v => sent.push(v), 100, () => clock, (fn, ms) => timers.push([clock + ms, fn]));
  t(1); t(2); t(3);
  assert.deepEqual(sent, [1]);
  clock = 100; timers.shift()[1]();
  assert.deepEqual(sent, [1, 3]);
});

test('product families pick the room glyph', () => {
  assert.equal(M.family('Arc Ultra'), 'soundbar');
  assert.equal(M.family('Sub Mini'), 'sub');
  assert.equal(M.family('Move 2'), 'portable');
  assert.equal(M.family('Era 300'), 'era300');
  assert.equal(M.family('One SL'), 'speaker');
});
