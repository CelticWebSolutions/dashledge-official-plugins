// The harness refuses connector storage past the manifest's limit, as Dashledge does.
import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {loadConnector, root} from './harness.mjs';

const dir = join(root, 'tests', 'harness-storage');

test('storage past connector.storage is refused and leaves the stored values alone', async () => {
  const c = loadConnector('harness-storage', {dir});
  assert.deepEqual(await c.command('save', {key: 'a', size: 500}), {ok: true});
  // {"a":"x…500","b":"x…600"} is over 1024 bytes.
  assert.deepEqual(await c.command('save', {key: 'b', size: 600}), {ok: false, error: 'Storage is limited to 1024 bytes.'});
  assert.deepEqual(Object.keys(c.storage), ['a']);
  // Replacing a key counts its new size, not old and new together.
  assert.deepEqual(await c.command('save', {key: 'a', size: 1000}), {ok: true});
  // Clearing a key frees its room.
  assert.deepEqual(await c.command('save', {key: 'a', clear: true}), {ok: true});
  assert.deepEqual(await c.command('save', {key: 'b', size: 600}), {ok: true});
  assert.deepEqual(Object.keys(c.storage), ['b']);
});

