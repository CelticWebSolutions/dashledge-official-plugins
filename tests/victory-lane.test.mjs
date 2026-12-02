import test from 'node:test';
import assert from 'node:assert/strict';
import {manifest} from './harness.mjs';

const SERIES = ['irl', 'nascar-premier', 'nascar-secondary', 'nascar-truck'];

test('the manifest asks for the hosts, commands and settings the plugin uses', () => {
  const m = manifest('victory-lane');
  assert.equal(m.id, 'plugin.dashledge.victory-lane');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com', 'https://sports.core.api.espn.com']);
  assert.deepEqual(m.connector.commands, ['watch', 'refresh']);
  assert.equal(m.sources, undefined, 'no connection to set up');
  assert.equal(m.images, undefined, 'no images: no logos or marks');
  assert.deepEqual(m.settings.find(s => s.id === 'series').options.map(o => o.value), SERIES);
  const look = m.settings.find(s => s.id === 'look');
  assert.equal(look.default, 'auto');
  assert.deepEqual(look.options.map(o => o.value), ['auto', 'pitboard', 'pylon', 'victory']);
  for (const id of ['followIrl', 'followCup', 'followOreilly', 'followTruck']) {
    const s = m.settings.find(x => x.id === id);
    assert.ok(s?.dynamic && s.type === 'multi', id);
  }
});
