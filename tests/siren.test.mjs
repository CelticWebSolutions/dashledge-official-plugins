import test from 'node:test';
import assert from 'node:assert/strict';
import {manifest} from './harness.mjs';

test('the manifest asks for the hosts, crests and settings Siren uses', () => {
  const m = manifest('siren');
  assert.equal(m.id, 'plugin.dashledge.siren');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com', 'https://a.espncdn.com']);
  assert.deepEqual(m.connector.commands, ['watch', 'refresh', 'detail']);
  assert.equal(m.sources, undefined, 'no connection to set up');
  assert.equal(m.media, undefined, 'ESPN has no AFL clips: no media grant');
  assert.ok(m.images.every(p => /^https:\/\/a\.espncdn\.com\/i\/teamlogos\/afl\/500(-dark)?\/\*\.png$/.test(p)));
  const look = m.settings.find(s => s.id === 'look');
  assert.deepEqual(look.options.map(o => o.value), ['ground', 'oval', 'record']);
  assert.equal(look.default, 'ground');
  const follow = m.settings.find(s => s.id === 'follow');
  assert.ok(follow.dynamic && follow.type === 'multi');
});
