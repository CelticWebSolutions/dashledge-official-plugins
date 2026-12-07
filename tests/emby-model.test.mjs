import test from 'node:test';
import assert from 'node:assert/strict';
import {loadViewScript} from './harness.mjs';

// The same compositions the bundled Emby widget chose, at the same section sizes.
const M = loadViewScript('emby', 'view/model.js').embyModel;
const plain = v => JSON.parse(JSON.stringify(v));

test('Emby picks a composition for every section size', () => {
  const at = (w, h, n) => plain(M.layoutFor(w, h, n));
  // One (solo): the native 2560 × 720 frame is 1920 × 540 reference px.
  assert.deepEqual(at(1920, 540, 4), {mode: 'full', columns: 3, carousel: true}, 'One, four streams');
  assert.deepEqual(at(1920, 540, 2), {mode: 'full', columns: 2, carousel: false}, 'One, two streams');
  assert.deepEqual(at(1266, 540, 4), {mode: 'wide', columns: 3, carousel: true}, 'Featured main');
  assert.deepEqual(at(953, 540, 4), {mode: 'wide', columns: 2, carousel: true}, 'Two');
  assert.deepEqual(at(953, 540, 1), {mode: 'wide', columns: 1, carousel: false});
  assert.deepEqual(at(631, 540, 4), {mode: 'tall', columns: 1, carousel: true}, 'Three');
  assert.deepEqual(at(470, 540, 4), {mode: 'tall', columns: 1, carousel: true}, 'Four');
  assert.deepEqual(at(470, 540, 1), {mode: 'tall', columns: 1, carousel: false}, 'Four, one stream');
  assert.deepEqual(at(373, 540, 4), {mode: 'tall', columns: 1, carousel: true}, 'Five');
  assert.deepEqual(at(631, 263, 4), {mode: 'strip', columns: 1, carousel: true}, 'Six and Featured side');
  assert.deepEqual(at(1900, 263, 4), {mode: 'strip', columns: 3, carousel: true}, 'a wide short custom band');
  assert.deepEqual(at(172, 118, 4), {mode: 'tiny', columns: 1, carousel: true}, 'custom floor');
  assert.deepEqual(at(90, 65, 0), {mode: 'tiny', columns: 1, carousel: false}, 'smallest split');
  for (const [w, h] of [[1920, 540], [470, 540], [631, 263], [172, 118]])
    assert.deepEqual(at(w, h, 0), {...at(w, h, 0), columns: 1, carousel: false}, 'idle shows the one recently added hero');
  assert.equal(at(299, 540, 1).mode, 'tiny');
  assert.equal(at(300, 330, 1).mode, 'tall');
  assert.equal(at(300, 329, 1).mode, 'strip');
  assert.equal(at(1699, 540, 1).mode, 'wide');
  assert.equal(at(1700, 540, 1).mode, 'full');
});
