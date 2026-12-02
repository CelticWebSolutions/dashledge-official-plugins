import test from 'node:test';
import assert from 'node:assert/strict';
import {manifest} from './harness.mjs';

const LEAGUES = ['womens-college-volleyball', 'mens-college-volleyball'];

test('the manifest asks for the hosts, routes and settings the plugin uses', () => {
  const m = manifest('sideout');
  assert.equal(m.id, 'plugin.dashledge.sideout');
  assert.ok(m.description.length <= 140);
  assert.deepEqual(m.connector.hosts, ['https://site.api.espn.com', 'https://a.espncdn.com', 'https://espnmedia-cdn.akamaized.net']);
  assert.deepEqual(m.connector.commands, ['watch', 'refresh', 'detail']);
  assert.equal(m.sources, undefined, 'no connection to set up');
  assert.deepEqual(m.settings.find(s => s.id === 'leagues').options.map(o => o.value), LEAGUES);
  const look = m.settings.find(s => s.id === 'look');
  assert.equal(look.default, 'hardwood');
  assert.deepEqual(look.options.map(o => o.value), ['hardwood', 'sand', 'arena']);
  for (const fav of ['favWomen', 'favMen']) {
    const s = m.settings.find(x => x.id === fav);
    assert.ok(s?.dynamic && s.type === 'multi', fav);
  }
});
