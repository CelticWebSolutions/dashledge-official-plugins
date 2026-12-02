import test from 'node:test';
import assert from 'node:assert/strict';
import {manifest} from './harness.mjs';

test('the manifest asks only for ESPN and the settings Deuce uses', () => {
  const m = manifest('deuce');
  assert.equal(m.id, 'plugin.dashledge.deuce');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com']);
  assert.deepEqual(m.connector.commands, ['watch', 'refresh']);
  assert.equal(m.sources, undefined, 'no connection to set up');
  assert.equal(m.images, undefined, 'no images grant');
  const look = m.settings.find(s => s.id === 'look');
  assert.equal(look.default, 'centre');
  assert.deepEqual(look.options.map(o => o.value), ['centre', 'board', 'sheet']);
  assert.deepEqual(m.settings.find(s => s.id === 'tours').default, ['atp', 'wta']);
  assert.equal(m.settings.find(s => s.id === 'follow').dynamic, true);
});
