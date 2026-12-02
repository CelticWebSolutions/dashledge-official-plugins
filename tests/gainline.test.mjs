import test from 'node:test';
import assert from 'node:assert/strict';
import {manifest} from './harness.mjs';

const COMPETITIONS = ['six-nations', 'rugby-championship', 'world-cup', 'tests', 'premiership', 'urc', 'top-14', 'super-rugby', 'champions-cup', 'challenge-cup', 'nrl'];

test('the manifest asks for ESPN, the crests, and the settings the plugin uses', () => {
  const m = manifest('gainline');
  assert.equal(m.id, 'plugin.dashledge.gainline');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com', 'https://a.espncdn.com']);
  assert.deepEqual(m.images, ['https://a.espncdn.com/i/teamlogos/rugby/teams/500/*.png']);
  assert.equal(m.sources, undefined, 'no connection to set up');
  assert.equal(m.media, undefined, 'ESPN has no rugby clips: no media grant');
  assert.deepEqual(m.settings.find(s => s.id === 'competitions').options.map(o => o.value), COMPETITIONS);
  const look = m.settings.find(s => s.id === 'look');
  assert.equal(look.default, 'chalk');
  assert.deepEqual(look.options.map(o => o.value), ['chalk', 'clubhouse', 'programme']);
  for (const fav of ['favNations', 'favPrem', 'favUrc', 'favTop14', 'favSuper', 'favNrl']) {
    const s = m.settings.find(x => x.id === fav);
    assert.ok(s?.dynamic && s.type === 'multi', fav);
  }
});
