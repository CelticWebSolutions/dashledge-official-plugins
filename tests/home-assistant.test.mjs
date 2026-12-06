import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConnector, loadViewScript, manifest, sample} from './harness.mjs';

// tests/home-assistant/SOURCES.md: every reply was recorded from Home Assistant 2026.11.3
// running its own demo integration, by scripts/home-assistant/record.mjs.
const R = name => sample('home-assistant', name + '.json');
const ADDRESS = 'http://ha.test:8123/';
const connections = [{address: ADDRESS, name: '', type: ''}];
// Just after the recorded sensor history ends.
const START = Date.parse('2026-12-02T05:34:00Z');
const PICK = ['light.bed_light', 'light.ceiling_lights', 'climate.heatpump', 'lock.front_door', 'lock.kitchen_door', 'sensor.outside_temperature', 'cover.garage_door', 'scene.movie_night'];

// Replies by route; `over` replaces one (a function gets url and init).
const hass = (over = {}) => (url, init) => {
  const route = url.slice(ADDRESS.length).split('?')[0];
  const pick = (name, fallback) => { const o = over[name]; return o === undefined ? fallback() : typeof o === 'function' ? o(url, init) : o; };
  if (over.all) return typeof over.all === 'function' ? over.all(url, init) : over.all;
  if (route === 'api/config') return pick('config', () => ({json: R('config')}));
  if (route === 'api/states') return pick('states', () => ({json: R('states')}));
  // Two templates: the areas one, and the device groups one (its body asks for device_entities).
  if (route === 'api/template' && /device_entities/.test(init?.body || '')) return pick('devices', () => ({text: JSON.stringify(R('devices'))}));
  if (route === 'api/template') return pick('template', () => ({text: JSON.stringify(R('areas'))}));
  if (route.startsWith('api/history/period/')) return pick('history', () => ({json: R('history')}));
  if (route.startsWith('api/services/')) return pick('service', () => R('service-light'));
  return {status: 404};
};
const start = (options = {}) => loadConnector('home-assistant', {connections, start: START, ...options});
const unreachable = () => { throw new Error('Server unreachable'); };
async function watching(options = {}, ids = PICK) {
  const c = start({respond: hass(), ...options});
  await c.settle();
  await c.command('watch', {ids});
  await c.advance(100);
  return c;
}

function model() {
  const {HassModel: m} = loadViewScript('home-assistant', 'view/model.js');
  return m;
}
const plain = value => JSON.parse(JSON.stringify(value));

test('the manifest uses a bearer token, gates service calls on a tap and asks for nothing else', () => {
  const m = manifest('home-assistant');
  assert.equal(m.id, 'plugin.dashledge.home-assistant');
  assert.equal(m.sources.auth, 'bearer');
  assert.equal(m.sources.address, 'origin');
  assert.deepEqual(m.sources.test, ['api/']);
  assert.match(m.sources.setup.steps.join(' '), /Profile.*Security.*Long-lived access tokens/s);
  assert.deepEqual(m.connector.commands, ['refresh', 'watch', 'call']);
  assert.deepEqual(m.connector.touchCommands, ['call'], 'every service call needs a tap');
  assert.equal(m.connector.hosts, undefined, 'no host besides the connection');
  assert.deepEqual(m.permissions, ['settings', 'settings.choices', 'ui', 'images', 'keyboard']);
  const setting = id => m.settings.find(s => s.id === id);
  assert.equal(setting('rooms').type, 'multi');
  assert.ok(setting('rooms').dynamic && setting('rooms').ordered);
  assert.deepEqual(setting('rooms').default, ['*'], 'every room, including ones added later');
  assert.equal(setting('favorites').type, 'groups');
  assert.ok(setting('favorites').dynamic);
  assert.deepEqual(setting('hidden').default, []);
  assert.deepEqual(setting('appearance').options.map(o => o.value), ['auto', 'light', 'dark']);
  assert.deepEqual(setting('accent').options.map(o => o.value), ['widget', 'dashledge']);
  assert.equal(setting('tint').default, 'blue');
  // Pictures come only from the connection, under the paths Home Assistant serves them at.
  assert.deepEqual(m.images, ['local/*', 'local/*/*', 'local/*/*/*', 'api/image/serve/*/*', 'api/image_proxy/*', 'api/media_player_proxy/*']);
  assert.ok(m.description.length <= 140);
  assert.equal(m.minAppVersion, '0.33.0', 'groups settings and settings.set arrive in 0.33.0');
});

test('the first read emits the server, the catalog with areas, and nothing watched yet', async () => {
  const c = start({respond: hass()});
  await c.settle();
  const d = c.last();
  assert.equal(d.status, 'ok');
  assert.deepEqual(d.server, {name: 'Demo Home', version: '2026.11.3', unit: '°C'});
  assert.equal(d.count, R('states').length);
  assert.equal(d.areas.living_room, 'Living Room');
  assert.deepEqual(d.order, ['living_room', 'kitchen', 'bedroom', 'office', 'hallway', 'garage', 'outside'], 'Home Assistant’s own order');
  const bed = d.catalog.find(row => row[0] === 'light.bed_light');
  assert.deepEqual(bed, ['light.bed_light', 'Bed Light', 'bedroom', '']);
  assert.equal(d.catalog.find(row => row[0] === 'number.volume')[3], 'h', 'hidden in Home Assistant');
  // Each room's lights and switches on, and its temperature.
  assert.deepEqual(d.rooms.living_room, {on: 3, of: 3, temp: 22, unit: ''}, 'two lights and the decorative lights switch');
  assert.equal(d.rooms.outside.temp, 20.9);
  assert.deepEqual(d.entities, {});
  // Two templates, each with its own 256 KB of output: every area and each entity's area and
  // whether it's hidden, then the device groups for device settings.
  const templates = c.requests.filter(r => r.url.endsWith('api/template'));
  assert.deepEqual(templates.map(r => r.method), ['POST', 'POST']);
  const [areas, devices] = templates.map(r => JSON.parse(r.body).template);
  assert.match(areas, /area_id\(s\.entity_id\).*is_hidden_entity\(s\.entity_id\)/);
  assert.doesNotMatch(areas, /device_id/, 'no entity → device map: it passed 256 KB on a large home');
  assert.match(devices, /device_id\(s\.entity_id\).*device_entities\(d\)/);
  // Nobody watches: the next read waits a minute.
  const before = c.requests.length;
  await c.advance(30 * 1000);
  assert.equal(c.requests.length, before);
  await c.advance(31 * 1000);
  assert.ok(c.requests.length > before);
});

test('watched entities are emitted with their area, the attributes the view needs, and 24-hour history', async () => {
  const c = await watching();
  const d = c.last();
  assert.deepEqual(Object.keys(d.entities).sort(), [...PICK].sort());
  const heat = d.entities['climate.heatpump'];
  assert.equal(heat.state, 'heat');
  assert.equal(heat.area, 'bedroom');
  assert.equal(heat.attributes.temperature, 20);
  assert.deepEqual(heat.attributes.hvac_modes, ['heat', 'off']);
  assert.equal(heat.attributes.entity_picture, undefined, 'nothing the view doesn’t draw');
  assert.equal(d.entities['lock.front_door'].area, null, 'the demo’s locks have no area');
  // History only for the number sensor, averaged into 48 points.
  assert.deepEqual(Object.keys(d.history), ['sensor.outside_temperature']);
  const points = d.history['sensor.outside_temperature'].points;
  assert.equal(points.length, 48);
  // The demo's readings all fall in the last half hour, so the last bucket is their average.
  const recorded = R('history').find(series => series[0].entity_id === 'sensor.outside_temperature').map(p => Number(p.state));
  const mean = Math.round(recorded.reduce((a, b) => a + b, 0) / recorded.length * 100) / 100;
  assert.equal(points.at(-1), mean);
  assert.equal(points[0], null, 'nothing before the first reading');
  const asked = c.requests.find(r => r.url.includes('api/history/period/'));
  assert.match(asked.url, /filter_entity_id=sensor\.outside_temperature&/);
  assert.match(asked.url, /minimal_response&no_attributes$/);
  // While watched, states are read every 5 seconds.
  const before = c.requests.filter(r => r.url.endsWith('api/states')).length;
  await c.advance(5000);
  assert.equal(c.requests.filter(r => r.url.endsWith('api/states')).length, before + 1);
});

test('a view that stops asking is forgotten after 10 minutes', async () => {
  const c = await watching();
  await c.advance(9 * 60 * 1000);
  assert.ok('light.bed_light' in c.last().entities);
  await c.advance(2 * 60 * 1000);
  assert.deepEqual(c.last().entities, {});
  assert.deepEqual(c.last().history, {});
});

test('watch takes only entity IDs, at most 64', async () => {
  const c = start({respond: hass()});
  await c.settle();
  const many = Array.from({length: 80}, (_, i) => 'sensor.s' + i);
  assert.deepEqual(await c.command('watch', {ids: [...many, '../api', 'light.ok']}), {watching: 64});
  await assert.rejects(c.command('watch', {ids: 'light.a'}), /list/);
});

test('a service call goes to /api/services with only the allowed data, and merges the reply', async () => {
  const c = await watching();
  const answer = await c.command('call', {entity: 'light.bed_light', service: 'turn_on', data: {brightness_pct: 60, rgb_color: [255, 160, 60]}});
  assert.deepEqual(answer, {ok: true});
  const sent = c.requests.at(-1);
  assert.equal(sent.url, ADDRESS + 'api/services/light/turn_on');
  assert.equal(sent.method, 'POST');
  assert.deepEqual(JSON.parse(sent.body), {entity_id: 'light.bed_light', brightness_pct: 60, rgb_color: [255, 160, 60]});
  // The recorded reply's new state shows before the next poll.
  const bed = c.last().entities['light.bed_light'];
  assert.equal(bed.state, 'on');
  assert.equal(bed.attributes.brightness, 153);
  // And Home Assistant is read again soon after.
  const before = c.requests.length;
  await c.advance(1600);
  assert.ok(c.requests.slice(before).some(r => r.url.endsWith('api/states')));
});

test('service calls outside the list, on unwatched entities or with odd data never reach Home Assistant', async () => {
  const c = await watching();
  const before = c.requests.length;
  const refuse = (args, pattern) => assert.rejects(c.command('call', args), pattern);
  await refuse({entity: 'light.bed_light', service: 'turn_on', data: {brightness_pct: 500}}, /value/);
  await refuse({entity: 'light.bed_light', service: 'turn_on', data: {flash: 'long'}}, /value/);
  await refuse({entity: 'lock.front_door', service: 'set_code'}, /isn’t available/);
  await refuse({entity: 'light.kitchen_lights', service: 'toggle'}, /isn’t on this widget/);
  await refuse({entity: 'homeassistant.restart', service: 'restart'}, /isn’t on this widget|isn’t available/);
  await refuse({entity: '../api/config', service: 'turn_on'}, /Unknown entity/);
  await refuse({entity: 'climate.heatpump', service: 'set_hvac_mode', data: {hvac_mode: 'cool'}}, /mode/);
  assert.equal(c.requests.length, before);
  // A mode the entity offers goes through.
  await c.command('call', {entity: 'climate.heatpump', service: 'set_temperature', data: {temperature: 21}});
  assert.deepEqual(JSON.parse(c.requests.at(-1).body), {entity_id: 'climate.heatpump', temperature: 21});
});

test('a lock reply is merged like any other', async () => {
  const c = await watching({respond: hass({service: R('service-lock')})});
  await c.command('call', {entity: 'lock.kitchen_door', service: 'lock'});
  assert.equal(c.requests.at(-1).url, ADDRESS + 'api/services/lock/lock');
  assert.ok(['locked', 'locking'].includes(c.last().entities['lock.kitchen_door'].state));
});

test('a refused token stops polling until Retry, so Home Assistant’s IP ban never triggers', async () => {
  let refuse = true;
  const c = start({respond: hass({all: (url, init) => (refuse ? R('unauthorized') : hass()(url, init))})});
  await c.settle();
  assert.equal(c.last().status, 'refused');
  assert.equal(c.last().fix, 'connection');
  assert.match(c.last().error, /refused the token \(HTTP 401\)/);
  const before = c.requests.length;
  await c.advance(10 * 60 * 1000);
  assert.equal(c.requests.length, before, 'no retries on its own');
  refuse = false;
  assert.equal((await c.command('refresh', {})).status, 'ok');
  assert.equal(c.last().status, 'ok');
});

test('a token that can’t render templates still works, without areas', async () => {
  const c = await watching({respond: hass({template: R('unauthorized')})});
  const d = c.last();
  assert.equal(d.status, 'ok');
  assert.deepEqual(d.areas, {});
  assert.equal(d.entities['climate.heatpump'].area, null);
});

// Home Assistant 2026.12 on a home with 3,476 entities (dashledge#272).
const TOO_LARGE = {status: 400, text: JSON.stringify({message: 'Error rendering template: Template output exceeded maximum size of 262144 characters'})};

test('an areas template Home Assistant refuses as too large says rooms didn’t load, in fixed words', async () => {
  const c = await watching({respond: hass({template: TOO_LARGE})});
  const d = c.last();
  assert.equal(d.status, 'ok', 'the things still show');
  assert.deepEqual(d.areas, {});
  assert.match(d.areasError, /didn’t list this home’s rooms \(HTTP 400\)/);
  assert.doesNotMatch(d.areasError, /262144|Template output/, 'never Home Assistant’s own text');
  assert.equal(model().freshness(d, START + 1000), 'Rooms didn’t load');
});

test('rooms read before a refusal are kept, and the note clears once the template renders again', async () => {
  let refuse = false;
  const respond = (url, init) => hass(refuse ? {template: TOO_LARGE} : {})(url, init);
  const c = await watching({respond});
  assert.equal(c.last().areas.living_room, 'Living Room');
  refuse = true;
  await c.advance(10 * 60 * 1000 + 5000);
  assert.equal(c.last().areas.living_room, 'Living Room');
  assert.ok(c.last().areasError);
  refuse = false;
  await c.advance(10 * 60 * 1000 + 5000);
  assert.equal(c.last().areasError, null);
});

test('when the device groups template fails, rooms still show, with settings unfolded', async () => {
  const c = await watching({respond: hass({devices: TOO_LARGE})});
  const d = c.last();
  assert.equal(d.areas.living_room, 'Living Room');
  assert.equal(d.areasError, null);
  assert.ok(d.catalog.every(r => !r[3].includes('s')));
});

test('a home with more entities than the catalog holds keeps every entity that is in a room', async () => {
  const many = Array.from({length: 2500}, (_, i) => ({entity_id: 'sensor.extra_' + i, state: '1', attributes: {}, last_changed: '2026-12-02T05:00:00Z'}));
  const c = await watching({respond: hass({states: {json: [...many, ...R('states')]}})});
  const d = c.last();
  assert.equal(d.catalog.length, 2000);
  for (const id of Object.keys(R('areas').entities)) if (R('states').some(s => s.entity_id === id)) assert.ok(d.catalog.some(r => r[0] === id), id);
});

test('an unreachable server is retried with backoff, then recovers', async () => {
  let down = true;
  const c = start({respond: (url, init) => (down ? unreachable() : hass()(url, init))});
  await c.settle();
  assert.equal(c.last().status, 'error');
  assert.match(c.last().error, /didn’t answer/);
  const count = () => c.requests.filter(r => r.url.endsWith('api/config')).length;
  await c.advance(5000);
  assert.equal(count(), 2);
  await c.advance(15000);
  assert.equal(count(), 3);
  down = false;
  await c.advance(30000);
  assert.equal(c.last().status, 'ok');
});

test('losing the server after a good read is stale, and a restart remembers the last good read', async () => {
  let down = false;
  const storage = {};
  const c = start({storage, respond: (url, init) => (down ? unreachable() : hass()(url, init))});
  await c.settle();
  const ok = c.last().lastOk;
  down = true;
  await c.advance(61 * 1000);
  assert.equal(c.last().status, 'stale');
  assert.equal(c.last().lastOk, ok);
  // A restart while it's down: the server's name and last good read, but no states.
  const again = start({storage, start: START + 10 * 60 * 1000, respond: unreachable});
  await again.settle();
  assert.equal(again.last().status, 'stale');
  assert.equal(again.last().server.name, 'Demo Home');
  assert.equal(again.last().lastOk, ok);
  assert.equal(again.last().count, 0);
  assert.equal(model().screen(again.last(), PICK, ''), 'unavailable', 'no tiles with nothing behind them');
});

test('an unknown entity in a service call answers Home Assistant’s empty list without breaking', async () => {
  const c = await watching({respond: hass({service: R('service-unknown')})});
  assert.deepEqual(await c.command('call', {entity: 'scene.movie_night', service: 'turn_on'}), {ok: true});
});

// --- the view's model ---------------------------------------------------------------

test('settings default to every room, no favorites, the blue tint and Home Assistant’s amber', () => {
  const m = model();
  assert.deepEqual(plain(m.settings({})), {rooms: ['*'], favorites: [], hidden: [], scenes: true, pictures: true, history: true,
    tint: 'blue', accent: 'widget', appearance: 'auto'});
  const odd = plain(m.settings({hidden: ['light.a', 'bad id', 7], favorites: [{name: 'A', items: ['light.a', 'area:den', 'nope']}, 'x'], tint: 'pink'}));
  assert.deepEqual(odd.hidden, ['light.a']);
  assert.deepEqual(odd.favorites, [{name: 'A', items: ['light.a', 'area:den']}]);
  assert.equal(odd.tint, 'blue');
  assert.equal(m.accentColor(m.settings({}), {accent: '#ff00aa'}), '#ffc107', 'Home Assistant’s amber by default');
  assert.equal(m.accentColor(m.settings({accent: 'dashledge'}), {accent: '#ff00aa'}), '#ff00aa');
  assert.equal(m.tintRgb(m.settings({tint: 'none'})), '');
  assert.equal(m.mode(m.settings({}), {mode: 'light'}), 'light');
  assert.equal(m.mode(m.settings({appearance: 'dark'}), {mode: 'light'}), 'dark');
});

test('the settings offer groups entities by area, with their IDs, and leaves out plumbing', () => {
  const m = model();
  const c = loadConnector('home-assistant', {connections, start: START, respond: hass()});
  return c.settle().then(() => {
    const d = c.last();
    const list = plain(m.offers(d.catalog, d.areas));
    assert.ok(list.length > 50 && list.length <= 512);
    assert.ok(!list.some(o => /^(stt|tts|update|zone|conversation)\./.test(o.value)));
    const bed = list.find(o => o.value === 'light.bed_light');
    assert.deepEqual(bed, {value: 'light.bed_light', label: 'Bed Light', detail: 'Light · light.bed_light', group: 'Bedroom'});
    // Areas first, by name; entities without one last, ungrouped.
    const groups = list.map(o => o.group || '');
    assert.equal(groups[0], 'Bedroom');
    assert.equal(groups.at(-1), '');
    assert.ok(groups.indexOf('') > groups.lastIndexOf('Outside'));
    // A cap keeps the domains people show.
    const capped = plain(m.offers(d.catalog, d.areas, 10));
    assert.equal(capped.length, 10);
    assert.ok(capped.every(o => /^(light|switch|climate)\./.test(o.value)), capped.map(o => o.value).join());
  });
});

test('state words and colours follow Home Assistant', async () => {
  const m = model();
  const c = await watching({}, ['light.bed_light', 'light.ceiling_lights', 'light.kitchen_lights', 'climate.heatpump', 'climate.ecobee', 'lock.front_door', 'lock.kitchen_door',
    'cover.garage_door', 'cover.living_room_window', 'sensor.outside_temperature', 'sensor.outside_humidity', 'binary_sensor.basement_floor_wet',
    'binary_sensor.movement_backyard', 'person.alex', 'person.sam', 'scene.movie_night', 'media_player.living_room', 'sensor.outside_temperature_battery']);
  const e = c.last().entities, now = START;
  const says = id => m.stateText(e[id], now);
  assert.equal(says('light.bed_light'), 'Off');
  assert.equal(says('light.ceiling_lights'), 'On · 71%');
  assert.equal(says('climate.heatpump'), 'Heating · 20°');
  assert.equal(says('climate.ecobee'), 'Heat/Cool · 21–24°');
  assert.equal(says('lock.front_door'), 'Locked');
  assert.equal(says('cover.garage_door'), 'Closed');
  assert.equal(says('cover.living_room_window'), 'Open · 70%');
  assert.equal(says('sensor.outside_temperature'), '20.9 °C');
  assert.equal(says('sensor.outside_humidity'), '61%');
  assert.equal(says('binary_sensor.basement_floor_wet'), 'Dry');
  assert.equal(says('binary_sensor.movement_backyard'), 'Detected');
  assert.equal(says('person.alex'), 'Home');
  assert.equal(says('person.sam'), 'Away');
  assert.equal(says('scene.movie_night'), 'Not activated yet');
  assert.equal(m.stateText(null), 'Not found');
  assert.equal(m.stateText({id: 'light.x', state: 'unavailable', attributes: {}}), 'Unavailable');

  assert.deepEqual(plain(m.color(e['light.ceiling_lights'])), {token: 'light'}, 'a white light is amber');
  assert.deepEqual(plain(m.color(e['light.kitchen_lights'])), {rgb: e['light.kitchen_lights'].attributes.rgb_color}, 'a coloured light shows its colour');
  assert.deepEqual(plain(m.color(e['light.bed_light'])), {token: 'inactive'});
  assert.deepEqual(plain(m.color(e['climate.heatpump'])), {token: 'climate-heat'});
  assert.deepEqual(plain(m.color(e['lock.front_door'])), {token: 'lock-locked'});
  assert.deepEqual(plain(m.color(e['lock.kitchen_door'])), {token: 'lock-unlocked'});
  assert.deepEqual(plain(m.color(e['binary_sensor.movement_backyard'])), {token: 'active'});
  assert.deepEqual(plain(m.color(e['person.alex'])), {token: 'home'});
  assert.deepEqual(plain(m.color(e['sensor.outside_temperature_battery'])), {token: 'battery-low'});
  assert.equal(m.icon(e['cover.garage_door']), 'garage');
  assert.equal(m.icon(e['lock.kitchen_door']), 'lock-open-variant');
  assert.equal(m.icon(e['scene.movie_night'], name => name === 'movie-open'), 'movie-open', 'the entity’s own mdi: icon');
});

test('a tap on the icon toggles, runs, opens and plays; unlocking always asks first', async () => {
  const m = model();
  const c = await watching();
  const e = c.last().entities;
  assert.deepEqual(plain(m.tapAction(e['light.bed_light'])), {service: 'toggle'});
  assert.deepEqual(plain(m.tapAction(e['scene.movie_night'])), {service: 'turn_on'});
  assert.deepEqual(plain(m.tapAction(e['cover.garage_door'])), {service: 'open_cover'});
  assert.deepEqual(plain(m.tapAction(e['lock.front_door'])), {service: 'unlock', confirm: true});
  assert.deepEqual(plain(m.tapAction(e['lock.kitchen_door'])), {service: 'lock', confirm: false});
  assert.equal(m.tapAction(e['sensor.outside_temperature']), null, 'a sensor opens its details');
  assert.equal(m.stepTarget(e['climate.heatpump'], 1), 20.5);
  assert.equal(m.stepTarget({id: 'climate.x', attributes: {temperature: 35, max_temp: 35}}, 1), 35, 'kept inside the range');
});

test('sparklines skip gaps', () => {
  const m = model();
  assert.equal(m.sparkline([1, null, 3], 100, 40), 'M0 38M100 2', 'a gap lifts the pen');
  assert.equal(m.sparkline([1, 2, 3], 100, 40), 'M0 38L50 20L100 2');
  assert.equal(m.sparkline([5, 5], 10, 10), 'M0 5L10 5');
  assert.equal(m.sparkline([1], 10, 10), '');

});

test('screens: loading, empty, refused, unavailable and ready', () => {
  const m = model();
  assert.equal(m.screen(null, PICK, ''), 'loading');
  assert.equal(m.screen(null, PICK, 'boom'), 'stopped');
  assert.equal(m.screen({status: 'ok', count: 3}, [], ''), 'empty');
  assert.equal(m.screen({status: 'refused', count: 0}, PICK, ''), 'refused');
  assert.equal(m.screen({status: 'error', count: 0}, PICK, ''), 'unavailable');
  assert.equal(m.screen({status: 'stale', count: 5, lastOk: START}, PICK, ''), 'ready');
  assert.equal(m.freshness({status: 'stale', lastOk: START}, START + 3 * 60 * 1000), 'Updated 3 minutes ago');
  assert.equal(m.freshness({status: 'ok', lastOk: START}, START + 5000), '');
});

test('the thermostat dial: a 270° arc open at the bottom, with the range in the entity’s limits', async () => {
  const m = model();
  assert.deepEqual(plain(m.dialPoint(0, 84)), [40.6, 159.4], 'starts at the bottom left');
  assert.deepEqual(plain(m.dialPoint(0.5, 84)), [100, 16], 'the middle is at the top');
  assert.deepEqual(plain(m.dialPoint(1, 84)), [159.4, 159.4], 'ends at the bottom right');
  assert.equal(m.dialArc(0, 1, 84), 'M40.6 159.4A84 84 0 1 1 159.4 159.4');
  assert.equal(m.dialArc(0, 0.5, 84), 'M40.6 159.4A84 84 0 0 1 100 16');
  const c = await watching({}, ['climate.heatpump', 'climate.ecobee']);
  const e = c.last().entities;
  const heat = plain(m.dial(e['climate.heatpump']));
  assert.deepEqual([heat.lo, heat.hi], [7, 35]);
  assert.equal(heat.target, (20 - 7) / 28);
  assert.equal(heat.current, (25 - 7) / 28);
  const dual = plain(m.dial(e['climate.ecobee']));
  assert.equal(dual.target, null);
  assert.deepEqual([dual.low, dual.high], [(21 - 7) / 28, (24 - 7) / 28]);
});

test('media progress runs on from the reported position, and never past the end', () => {
  const m = model();
  const at = Date.parse('2026-12-02T05:00:00Z');
  const e = {id: 'media_player.x', state: 'playing', attributes: {media_duration: 300, media_position: 45, media_position_updated_at: new Date(at).toISOString()}};
  assert.deepEqual(plain(m.progress(e, at + 20 * 1000)), {position: 65, duration: 300, fraction: 65 / 300});
  assert.equal(m.progress({...e, state: 'paused'}, at + 20 * 1000).position, 45, 'paused stays put');
  assert.equal(m.progress(e, at + 3600 * 1000).position, 300);
  assert.equal(m.progress({id: 'media_player.x', state: 'playing', attributes: {}}), null);
  assert.equal(m.clock(65), '1:05');
  assert.equal(m.clock(3 * 3600 + 5), '3:00:05');
  assert.equal(m.initials('Anne Therese'), 'AT');
  assert.equal(m.initials(''), '?');
});

test('rooms are tabs in Home Assistant’s order, or the placement’s; each shows its things by kind', async () => {
  const m = model();
  const c = start({respond: hass()});
  await c.settle();
  const d = c.last();
  const names = list => plain(list).map(r => r.name);
  assert.deepEqual(names(m.tabRooms(m.settings({}), d)), ['Living Room', 'Kitchen', 'Bedroom', 'Office', 'Hallway', 'Garage', 'Outside']);
  assert.deepEqual(names(m.tabRooms(m.settings({rooms: ['garage', 'gone', 'kitchen']}), d)), ['Garage', 'Kitchen'], 'a room deleted in Home Assistant drops out');
  const living = plain(m.roomThings(d, m.settings({}), 'living_room'));
  assert.deepEqual(living.ids, ['light.ceiling_lights', 'light.living_room_rgbww_lights', 'climate.hvac', 'cover.living_room_window', 'switch.decorative_lights']);
  // Hidden here, hidden in Home Assistant, and scenes (their own tab) stay out.
  assert.ok(!plain(m.roomThings(d, m.settings({hidden: ['climate.hvac']}), 'living_room')).ids.includes('climate.hvac'));
  assert.deepEqual(plain(m.roomThings(d, m.settings({}), 'bedroom')).ids, ['light.bed_light', 'climate.heatpump', 'switch.ac']);
  assert.deepEqual(plain(m.sceneGroups(d)), [{name: 'Whole home', ids: ['scene.good_morning', 'scene.movie_night']}, {name: 'Bedroom', ids: ['script.bedtime']}]);
  assert.equal(m.roomLine(d.rooms.living_room), '3 on · 22°');
  assert.equal(m.roomLine({on: 0, of: 3, temp: null}), 'All off');
  assert.equal(m.roomLine({on: 0, of: 0, temp: 20.9}), '20.9°');
});

test('a device’s own switches and selects are its settings, folded away; a device with only a switch keeps it', async () => {
  const areas = R('areas');
  const groups = [['media_player.living_room', 'switch.decorative_lights', 'select.speed'], ['switch.ac', 'update.plug_firmware']];
  const c = start({respond: hass({template: {text: JSON.stringify({...areas, entities: {...areas.entities, 'media_player.living_room': 'living_room'}})},
    devices: {text: JSON.stringify({groups})}})});
  await c.settle();
  const d = c.last();
  const flag = id => d.catalog.find(r => r[0] === id)[3];
  assert.equal(flag('switch.decorative_lights'), 's');
  assert.equal(flag('select.speed'), 's');
  assert.equal(flag('switch.ac'), '', 'a plug’s only switch is the thing itself');
  assert.equal(flag('media_player.living_room'), '');
  assert.deepEqual(d.rooms.living_room, {on: 2, of: 2, temp: 22, unit: ''}, 'settings don’t count as on');
  const m = model();
  const room = plain(m.roomThings(d, m.settings({}), 'living_room'));
  assert.ok(!room.ids.includes('switch.decorative_lights'));
  assert.equal(room.settings, 1);
  assert.ok(plain(m.roomThings(d, m.settings({}), 'living_room', true)).ids.includes('switch.decorative_lights'), 'shown when asked');
  assert.ok(m.hiddenOffers(d).find(o => o.value === 'switch.decorative_lights').detail.includes('device setting'));
});

test('favorites: a group of one room pins it; groups gain and lose things; the tab watches at most 64', async () => {
  const m = model();
  const c = start({respond: hass()});
  await c.settle();
  const d = c.last();
  let favorites = [];
  favorites = m.togglePin(favorites, 'bedroom', 'Bedroom');
  assert.deepEqual(plain(favorites), [{name: 'Bedroom', items: ['area:bedroom']}]);
  assert.equal(m.pinnedRoom(favorites[0]), 'bedroom');
  favorites = m.addGroup(favorites, '  Movie night ', ['scene.movie_night']);
  favorites = m.toggleItem(favorites, 1, 'light.ceiling_lights');
  assert.deepEqual(plain(favorites[1]), {name: 'Movie night', items: ['scene.movie_night', 'light.ceiling_lights']});
  favorites = m.toggleItem(favorites, 1, 'scene.movie_night');
  assert.deepEqual(plain(favorites[1].items), ['light.ceiling_lights']);
  const prefs = m.settings({favorites});
  assert.deepEqual(plain(m.favoriteIds(d, prefs)), ['light.bed_light', 'climate.heatpump', 'switch.ac', 'light.ceiling_lights']);
  assert.equal(m.pinnedIndex(prefs, 'bedroom'), 0);
  assert.deepEqual(plain(m.togglePin(favorites, 'bedroom', 'Bedroom')).map(g => g.name), ['Movie night'], 'pinning again unpins');
  assert.equal(m.addGroup(Array.from({length: 16}, () => ({name: '', items: []})), 'x').length, 16, 'at most 16 groups');
  assert.deepEqual(plain(m.toggleHidden(m.settings({hidden: ['a.b']}), 'a.b')), []);
  // The offers: rooms first for favorites, then things by area; hidden lists things in rooms.
  const offered = plain(m.favoriteOffers(d));
  assert.deepEqual(offered[0], {value: 'area:living_room', label: 'Living Room', detail: 'Room', group: 'Rooms'});
  assert.ok(offered.length <= 512);
  assert.deepEqual(plain(m.roomOffers(d)).map(o => o.value), ['living_room', 'kitchen', 'bedroom', 'office', 'hallway', 'garage', 'outside']);
  assert.ok(plain(m.hiddenOffers(d)).every(o => o.group));
});

test('pictures load only from the paths the manifest allows', () => {
  const m = model();
  const pic = path => m.picture({attributes: {entity_picture: path}});
  assert.equal(pic('/local/pinball/batman.png'), 'local/pinball/batman.png');
  assert.equal(pic('/api/image/serve/abc123/512x512'), 'api/image/serve/abc123/512x512');
  assert.equal(pic('/api/media_player_proxy/media_player.living_room?token=abc&cache=f2c'), 'api/media_player_proxy/media_player.living_room?token=abc&cache=f2c');
  for (const bad of ['https://example.com/a.png', '/local/../secrets.yaml', '/local/a/b/c/d.png', '/api/states', 'local/x.png', ''])
    assert.equal(pic(bad), '', bad);
});

test('a tap shows its result at once: toggles flip, sliders keep the value let go, and momentary calls wait', () => {
  const M = model();
  const off = {id: 'light.desk', state: 'off', attributes: {brightness: null, supported_color_modes: ['brightness']}};
  const on = {id: 'light.desk', state: 'on', attributes: {brightness: 120, supported_color_modes: ['brightness']}};
  // Turning a light on shows it at the brightness it had last time.
  let w = M.expect(off, 'toggle', {}, 200);
  assert.equal(w.entity.state, 'on'); assert.equal(w.entity.attributes.brightness, 200); assert.deepEqual(plain(w.keys), ['state']);
  assert.equal(M.brightness(w.entity), 78);
  // A slider let go at 80% stays at 80% until Home Assistant reports it.
  w = {...M.expect(on, 'turn_on', {brightness_pct: 80}), base: 'on'};
  assert.equal(M.brightness(w.entity), 80);
  assert.equal(M.agrees(on, w), false, 'the old reading does not settle it, so the bar does not jump back');
  assert.equal(M.agrees({...on, attributes: {...on.attributes, brightness: 203}}, w), true, 'a reading within rounding settles it');
  // A switch flips; Home Assistant reporting the new state settles it, the old one doesn't.
  const sw = {id: 'switch.fan', state: 'on', attributes: {}};
  w = {...M.expect(sw, 'turn_off'), base: 'on'};
  assert.equal(w.entity.state, 'off');
  assert.equal(M.agrees(sw, w), false);
  assert.equal(M.agrees({...sw, state: 'off'}, w), true);
  assert.equal(M.agrees({...sw, state: 'unavailable'}, w), true, 'a state of its own also settles it');
  // A lock shows locking, and settles when it reports locked.
  w = {...M.expect({id: 'lock.door', state: 'unlocked', attributes: {}}, 'lock'), base: 'unlocked'};
  assert.equal(w.entity.state, 'locking');
  assert.equal(M.agrees({id: 'lock.door', state: 'locked', attributes: {}}, w), true);
  // Volume, media and covers.
  assert.equal(M.expect({id: 'media_player.tv', state: 'playing', attributes: {}}, 'media_play_pause').entity.state, 'paused');
  assert.equal(M.expect({id: 'media_player.tv', state: 'playing', attributes: {volume_level: 0.2}}, 'volume_set', {volume_level: 0.5}).entity.attributes.volume_level, 0.5);
  assert.equal(M.expect({id: 'cover.blind', state: 'open', attributes: {current_position: 100}}, 'set_cover_position', {position: 40}).entity.attributes.current_position, 40);
  // Scenes, scripts, buttons and skips can't be known ahead: they pulse until Home Assistant answers.
  for (const [id, service] of [['scene.movie', 'turn_on'], ['script.bed', 'turn_on'], ['button.ring', 'press'], ['media_player.tv', 'media_next_track']])
    assert.equal(M.expect({id, state: 'x', attributes: {}}, service), null, id);
  assert.equal(M.expect(null, 'toggle'), null);
});
