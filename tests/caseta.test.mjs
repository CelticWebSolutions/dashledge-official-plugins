// Lutron Caseta's tests. tests/caseta/bridge.json holds a Caseta Smart Bridge's replies as
// pylutron-caseta recorded them (Apache-2.0), keyed by "CommuniqueType Url", with each
// zone's status in the shape the bridge sends. The harness plays the bridge's LEAP
// session: requests, subscriptions, unsolicited OneZoneStatus messages and drops.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {loadConnector, loadViewScript, root, sample} from './harness.mjs';

const connections = [{address: 'leap://bridge.test', name: '', type: ''}];
const recorded = sample('caseta', 'bridge.json').replies;
const SECOND = 1000;

// A bridge answering from the recording. `overrides` replaces replies by key; commands
// and button subscriptions answer as a bridge does.
function bridge(overrides = {}) {
  const replies = {...structuredClone(recorded), ...overrides};
  return (type, url) => {
    const key = type + ' ' + url;
    if (key in replies) return replies[key];
    if (/commandprocessor$/.test(url)) return {Header: {StatusCode: '201 Created'}};
    if (/^\/button\/\d+\/status\/event$/.test(url)) return {Header: {StatusCode: '204 NoContent'}};
    return undefined;
  };
}

async function start(options = {}) {
  const c = loadConnector('caseta', {connections, leap: {respond: bridge(options.overrides)}, ...options});
  await c.settle();
  return c;
}

const zoneStatus = (zone, status) => ({CommuniqueType: 'ReadResponse', Header: {MessageBodyType: 'OneZoneStatus', StatusCode: '200 OK', Url: '/zone/' + zone + '/status'}, Body: {ZoneStatus: {Zone: {href: '/zone/' + zone}, ...status}}});

test('the bridge’s areas, devices, scenes, Picos and sensors join into rooms', async () => {
  const c = await start();
  const m = c.last();
  assert.equal(m.status, 'live');
  assert.equal(m.version, 1.115);
  assert.deepEqual(m.rooms.map(r => r.name), ['Hallway', 'Living Room', 'Master Bathroom']);
  const kinds = Object.fromEntries(Object.values(m.devices).map(d => [d.name, d.kind]));
  assert.deepEqual(kinds, {Lights: 'dimmer', Fan: 'fan', 'Living Shade 3': 'shade', Blinds: 'tilt', WoodBlinds: 'tilt'});
  assert.equal(m.devices['2'].level, 75, 'each zone’s status is read');
  assert.equal(m.devices['3'].fan, 'Medium');
  assert.equal(m.devices['10'].tilt, 50);
  // The bridge, sensors and remotes aren't controls; remotes keep their buttons.
  assert.ok(!m.devices['1'] && !m.devices['4'] && !m.devices['8']);
  assert.deepEqual(m.picos['8'].buttons.map(b => b.id), ['101']);
  assert.deepEqual(m.picos['9'].buttons.map(b => b.id), ['102', '103']);
  // Only groups with sensors in a known room; scenes only when programmed and named.
  assert.deepEqual(Object.keys(m.occupancy).sort(), ['2', '3']);
  assert.equal(m.occupancy['2'].status, 'Occupied');
  assert.deepEqual(m.scenes, [{id: '1', name: 'scene 1'}]);
  // Every Pico button is followed.
  const subscribed = c.leap.requests.filter(r => r.type === 'SubscribeRequest').map(r => r.url);
  assert.deepEqual(subscribed, ['/occupancygroup/status', '/button/101/status/event', '/button/102/status/event', '/button/103/status/event']);
});

test('the bridge’s pushed status, occupancy and Pico presses reach the view', async () => {
  const c = await start();
  await c.leap.unsolicited(zoneStatus(1, {Level: 30}));
  assert.equal(c.last().devices['2'].level, 30);
  await c.leap.unsolicited(zoneStatus(2, {FanSpeed: 'High'}));
  assert.equal(c.last().devices['3'].fan, 'High');
  await c.leap.unsolicited(zoneStatus(99, {Level: 5}));
  await c.leap.event('/occupancygroup/status', {OccupancyGroupStatuses: [{OccupancyGroup: {href: '/occupancygroup/2'}, OccupancyStatus: 'Unoccupied'}]});
  assert.equal(c.last().occupancy['2'].status, 'Unoccupied');
  await c.leap.event('/button/101/status/event', {ButtonStatus: {Button: {href: '/button/101'}, ButtonEvent: {EventType: 'Press'}}});
  assert.deepEqual({...c.last().picos['8'].last, at: 0}, {button: '101', number: 0, name: 'Button 1', event: 'Press', at: 0});
  // A Release keeps the press; it fades after 30 seconds.
  await c.leap.event('/button/101/status/event', {ButtonStatus: {Button: {href: '/button/101'}, ButtonEvent: {EventType: 'Release'}}});
  assert.equal(c.last().picos['8'].last.event, 'Press');
  await c.advance(36 * SECOND);
  assert.equal(c.last().picos['8'].last, null);
});

test('commands send pylutron-caseta’s LEAP bodies and show the change at once', async () => {
  const device = {href: '/device/20', Name: 'Lamp', FullyQualifiedName: ['Hallway', 'Lamp'], DeviceType: 'PlugInSwitch', LocalZones: [{href: '/zone/20'}], AssociatedArea: {href: '/area/2'}, SerialNumber: 1, ModelNumber: 'PD-15OUT'};
  const devices = structuredClone(recorded['ReadRequest /device']);
  devices.Devices.push(device);
  const c = await start({overrides: {'ReadRequest /device': devices, 'ReadRequest /zone/20/status': {ZoneStatus: {Zone: {href: '/zone/20'}, Level: 0}}}});
  const sent = () => c.leap.requests.at(-1);

  assert.equal(await c.command('setLevel', {device: '2', level: 42.4}), true);
  assert.deepEqual(sent(), {type: 'CreateRequest', url: '/zone/1/commandprocessor', body: {Command: {CommandType: 'GoToLevel', Parameter: [{Type: 'Level', Value: 42}]}}});
  assert.equal(c.last().devices['2'].level, 42, 'optimistic');
  // Off, then on again to the level it had.
  await c.command('toggle', {device: '2'});
  assert.equal(sent().body.Command.Parameter[0].Value, 0);
  await c.command('toggle', {device: '2'});
  assert.equal(sent().body.Command.Parameter[0].Value, 42);
  // A switch is on or off.
  await c.command('setLevel', {device: '20', level: 30});
  assert.deepEqual(sent().body.Command.Parameter, [{Type: 'Level', Value: 100}]);
  await c.command('setFan', {device: '3', speed: 'MediumHigh'});
  assert.deepEqual(sent().body, {Command: {CommandType: 'GoToFanSpeed', FanSpeedParameters: {FanSpeed: 'MediumHigh'}}});
  await c.command('toggle', {device: '3'});
  assert.equal(sent().body.Command.FanSpeedParameters.FanSpeed, 'Off');
  await c.command('toggle', {device: '3'});
  assert.equal(sent().body.Command.FanSpeedParameters.FanSpeed, 'MediumHigh', 'a fan comes back at its last speed');
  await c.command('shade', {device: '7', action: 'raise'});
  assert.deepEqual(sent(), {type: 'CreateRequest', url: '/zone/6/commandprocessor', body: {Command: {CommandType: 'Raise'}}});
  await c.command('shade', {device: '7', action: 'stop'});
  assert.equal(sent().body.Command.CommandType, 'Stop');
  await c.command('shade', {device: '10', action: 'tilt', value: 120});
  assert.deepEqual(sent().body, {Command: {CommandType: 'GoToTilt', TiltParameters: {Tilt: 100}}});
  await c.command('scene', {scene: '1'});
  assert.deepEqual(sent(), {type: 'CreateRequest', url: '/virtualbutton/1/commandprocessor', body: {Command: {CommandType: 'PressAndRelease'}}});

  await assert.rejects(c.command('setFan', {device: '2', speed: 'High'}), /can’t do that/);
  await assert.rejects(c.command('setFan', {device: '3', speed: 'Turbo'}), /Fan speeds are/);
  await assert.rejects(c.command('shade', {device: '7', action: 'tilt', value: 3}), /doesn’t tilt/);
  await assert.rejects(c.command('toggle', {device: '404'}), /isn’t on this bridge/);
  await assert.rejects(c.command('scene', {scene: '2'}), /isn’t on this bridge/, 'an unprogrammed scene isn’t offered');
});

test('a refused command says so, and nothing is sent while the bridge is away', async () => {
  const c = await start({overrides: {'CreateRequest /zone/1/commandprocessor': {Header: {StatusCode: '400 BadRequest'}}}});
  await assert.rejects(c.command('setLevel', {device: '2', level: 10}), /refused that \(400 BadRequest\)/);
  await c.leap.drop();
  const before = c.leap.requests.length;
  await assert.rejects(c.command('setLevel', {device: '2', level: 10}), /isn’t connected/);
  assert.equal(c.leap.requests.length, before);
});

test('a dropped session keeps the last rooms and reconnects with backoff', async () => {
  const c = await start();
  await c.leap.drop('The bridge closed the connection.');
  assert.equal(c.last().status, 'reconnecting');
  assert.equal(c.last().rooms.length, 3, 'the last rooms stay on screen');
  assert.equal(c.leap.sessions.length, 1);
  await c.advance(2 * SECOND);
  assert.equal(c.leap.sessions.length, 2);
  assert.equal(c.last().status, 'live');
  // A second drop right away waits 2 s again: a good session resets the backoff.
  await c.leap.drop();
  await c.advance(1 * SECOND);
  assert.equal(c.leap.sessions.length, 2);
  await c.advance(1 * SECOND);
  assert.equal(c.leap.sessions.length, 3);
});

test('an unpaired connection is an error the view can explain, retried later', async () => {
  const c = loadConnector('caseta', {connections, leap: {respond: bridge(), refuse: 'Pair with the bridge first.'}});
  await c.settle();
  assert.deepEqual([c.last().status, c.last().error], ['error', 'Pair with the bridge first.']);
  c.leap.refuse = null;
  await c.advance(2 * SECOND);
  assert.equal(c.last().status, 'live');
});

test('a ping nobody answers ends the session so it reconnects', async () => {
  let answering = true;
  const respond = bridge();
  const quiet = loadConnector('caseta', {connections, leap: {respond: (type, url) => {
    if (url === '/server/1/status/ping' && !answering) throw new Error('The bridge didn’t answer in time.');
    return respond(type, url);
  }}});
  await quiet.settle();
  answering = false;
  await quiet.advance(61 * SECOND);
  assert.equal(quiet.last().status, 'reconnecting');
});

test('the view filters rooms by setting and words each state', () => {
  const {CasetaView: M} = loadViewScript('caseta', 'view/model.js');
  // The view runs in its own context: compare its answers as plain data.
  const plain = value => JSON.parse(JSON.stringify(value));
  const data = {rooms: [{id: '2', name: 'Hallway', devices: ['2', '3'], picos: [], occupancy: null}, {id: '3', name: 'Living Room', devices: ['7'], picos: ['9'], occupancy: '2'}],
    devices: {2: {id: '2', kind: 'dimmer', level: 40}, 3: {id: '3', kind: 'fan', fan: 'MediumHigh'}, 7: {id: '7', kind: 'shade', level: 100}},
    picos: {9: {name: 'Blinds Remote', last: {name: 'Button 1', event: 'LongHold'}}}};
  assert.deepEqual(plain(M.settings({})), {rooms: ['*'], finish: 'white', scenes: true, sensors: true});
  assert.deepEqual(plain(M.rooms(data, M.settings({rooms: ['area-3']})).map(r => r.name)), ['Living Room']);
  assert.deepEqual(plain(M.rooms(data, M.settings({rooms: ['*']})).length), 2);
  assert.deepEqual(plain(M.roomChoices(data)[0]), {value: 'area-2', label: 'Hallway', detail: '2 devices'});
  assert.match(M.roomChoices(data)[0].value, /^[A-Za-z0-9._:@/-]{1,128}$/, 'a valid settings value');
  assert.equal(M.stateText(data.devices[2]), '40%');
  assert.equal(M.stateText({kind: 'dimmer', level: 0}), 'Off');
  assert.equal(M.stateText({kind: 'switch', level: 100}), 'On');
  assert.equal(M.stateText(data.devices[3]), 'Medium-high');
  assert.equal(M.stateText(data.devices[7]), 'Open');
  assert.equal(M.stateText({kind: 'shade', level: 0}), 'Closed');
  assert.equal(M.stateText({kind: 'dimmer', level: null}), '—', 'unknown isn’t off');
  assert.equal(M.summary(data, data.rooms), '1 of 1 lights on');
  assert.equal(M.press(data.picos[9]), 'Blinds Remote · Button 1 (held)');
  assert.equal(M.occupancyText('Unoccupied'), 'Vacant');
  assert.deepEqual(plain(M.status({status: 'reconnecting'}, '')), {kind: 'stale', text: 'Reconnecting', retry: true});
  assert.ok(M.needsPairing('Pair with the bridge first.'));
});

test('each device is drawn as its Caseta hardware, and its buttons step like the real ones', () => {
  const {CasetaView: M} = loadViewScript('caseta', 'view/model.js');
  const plain = value => JSON.parse(JSON.stringify(value));
  assert.equal(M.face({kind: 'dimmer', type: 'WallDimmer'}), 'dimmer');
  assert.equal(M.face({kind: 'dimmer', type: 'PlugInDimmer'}), 'plug');
  assert.equal(M.face({kind: 'switch', type: 'WallSwitch'}), 'switch');
  assert.equal(M.face({kind: 'switch', type: 'PlugInSwitch'}), 'switch');
  assert.equal(M.face({kind: 'fan', type: 'CasetaFanSpeedController'}), 'fan');
  assert.equal(M.face({kind: 'tilt', type: 'Tilt'}), 'shade');
  // Seven LEDs: any level lights one; full lights all.
  assert.deepEqual([0, 1, 50, 70, 100, null].map(M.ledsLit), [0, 1, 4, 5, 7, 0]);
  assert.deepEqual(['Off', 'Low', 'MediumHigh', 'High', null].map(M.fanLeds), [0, 1, 3, 4, 0]);
  // Raise from off starts low; lower stops at 1%, never off; full stays full.
  assert.deepEqual([M.step(0, 1), M.step(95, 1), M.step(10, -1), M.step(0, -1), M.step(null, 1)], [14, 100, 1, 0, 14]);
  assert.deepEqual([M.fanStep('Off', 1), M.fanStep('High', 1), M.fanStep('Low', -1), M.fanStep('Medium', -1)], ['Low', 'High', 'Low', 'Low']);
  assert.deepEqual(plain(M.settings({finish: 'black'})).finish, 'black');
  assert.equal(M.settings({finish: 'chrome'}).finish, 'white', 'an unknown finish falls back');
});

test('a Pico’s face follows its LEAP button numbers, and its caption its last press', () => {
  const {CasetaView: M} = loadViewScript('caseta', 'view/model.js');
  const plain = value => JSON.parse(JSON.stringify(value));
  const remote = (numbers, last) => ({name: 'Pico', buttons: numbers.map(n => ({id: 'b' + n, number: n, name: 'Button ' + n})), last});
  assert.deepEqual(plain(M.pico(remote([0, 1, 2, 3, 4]))), {layout: 'p5', slots: {on: 'b0', fav: 'b1', off: 'b2', raise: 'b3', lower: 'b4'}});
  assert.deepEqual(plain(M.pico(remote([0, 2]))), {layout: 'p2', slots: {on: 'b0', off: 'b2'}});
  assert.equal(M.pico(remote([1, 2, 3, 4])).layout, 'list', 'a scene remote lists its buttons');
  const now = 1_000_000;
  assert.equal(M.pressText(remote([0, 1, 2, 3, 4]), now), 'Remote');
  assert.equal(M.pressText(remote([0, 1, 2, 3, 4], {button: 'b1', number: 1, event: 'Press', at: now - 2000}), now), 'Favorite · just now');
  assert.equal(M.pressText(remote([0, 2], {button: 'b2', number: 2, event: 'LongHold', at: now - 125_000}), now), 'Off (held) · 2 min ago');
});

test('rooms count their lights, and All off turns off only lights that are on', () => {
  const {CasetaView: M} = loadViewScript('caseta', 'view/model.js');
  const data = {devices: {1: {id: '1', kind: 'dimmer', level: 30}, 2: {id: '2', kind: 'switch', level: 0}, 3: {id: '3', kind: 'fan', fan: 'High'}, 4: {id: '4', kind: 'switch', level: 100}}};
  const room = {id: 'r', devices: ['1', '2', '3', '4'], picos: []};
  assert.equal(M.roomCount(data, room), '2 on');
  assert.equal(M.roomSub(data, room), '2 of 3 lights on');
  assert.deepEqual(M.lightsOn(data, room).map(d => d.id), ['1', '4'], 'the fan isn’t a light');
  assert.equal(M.roomCount(data, {devices: [], picos: ['9']}), 'Remotes');
  assert.equal(M.roomCount(data, {devices: ['2'], picos: []}), 'Off');
  assert.equal(M.chosen([{id: 'a'}, {id: 'b'}], 'b').id, 'b');
  assert.equal(M.chosen([{id: 'a'}], 'gone').id, 'a', 'a room no longer shown falls back to the first');
});

test('the wall fits its devices, and remotes step aside before controls shrink too far', () => {
  const {CasetaView: M} = loadViewScript('caseta', 'view/model.js');
  const opts = {max: 440, min: 200, caption: 64};
  // The full Edge: everything at full size.
  assert.deepEqual(JSON.parse(JSON.stringify(M.fit(['dimmer', 'switch', 'pico'], 2100, 560, opts))), {h: 440, picos: true});
  // Short on room: the Picos step aside before the controls shrink.
  const tight = M.fit(['plug', 'plug', 'plug', 'plug', 'pico', 'pico'], 1300, 420, opts);
  assert.deepEqual(JSON.parse(JSON.stringify(tight)), {h: (420 - 64) / 1.08, picos: false});
  // Tighter still: smaller, but never below the minimum.
  const narrow = M.fit(['dimmer', 'switch', 'pico', 'pico', 'pico'], 150, 420, opts);
  assert.deepEqual(JSON.parse(JSON.stringify(narrow)), {h: 200, picos: false});
  // A room of only Picos keeps them.
  assert.equal(M.fit(['pico', 'pico', 'pico', 'pico', 'pico', 'pico'], 600, 420, opts).picos, true);
});

test('a tap on a Pico presses that button on the real remote', async () => {
  const c = await start();
  assert.equal(await c.command('press', {button: '102'}), true);
  assert.deepEqual(c.leap.requests.at(-1), {type: 'CreateRequest', url: '/button/102/commandprocessor', body: {Command: {CommandType: 'PressAndRelease'}}});
  await assert.rejects(c.command('press', {button: '999'}), /isn’t on this bridge/);
  await assert.rejects(c.command('press', {button: '../zone/1'}), /isn’t on this bridge/, 'only a known button id reaches a URL');
  await c.leap.drop();
  await assert.rejects(c.command('press', {button: '102'}), /isn’t connected/);
});

test('the bridge’s device types reach the view, and a Pico press keeps its button number', async () => {
  const extra = [
    {href: '/device/30', Name: 'Table Lamp', DeviceType: 'PlugInDimmer', LocalZones: [{href: '/zone/30'}], AssociatedArea: {href: '/area/2'}},
    {href: '/device/31', Name: 'Sink Light', DeviceType: 'WallSwitch', LocalZones: [{href: '/zone/31'}], AssociatedArea: {href: '/area/2'}},
    {href: '/device/32', Name: 'Kitchen Pico', DeviceType: 'Pico3ButtonRaiseLower', ButtonGroups: [{href: '/buttongroup/32'}], AssociatedArea: {href: '/area/2'}},
  ];
  const devices = structuredClone(recorded['ReadRequest /device']);
  devices.Devices.push(...extra);
  const buttons = structuredClone(recorded['ReadRequest /button']);
  for (const n of [0, 1, 2, 3, 4]) buttons.Buttons.push({href: '/button/32' + n, ButtonNumber: n, Name: 'Button ' + (n + 1), Parent: {href: '/buttongroup/32'}});
  const c = await start({overrides: {'ReadRequest /device': devices, 'ReadRequest /button': buttons,
    'ReadRequest /zone/30/status': {ZoneStatus: {Zone: {href: '/zone/30'}, Level: 40}},
    'ReadRequest /zone/31/status': {ZoneStatus: {Zone: {href: '/zone/31'}, SwitchedLevel: 'On'}}}});
  const m = c.last();
  assert.deepEqual([m.devices['30'].type, m.devices['30'].kind, m.devices['30'].level], ['PlugInDimmer', 'dimmer', 40]);
  assert.deepEqual([m.devices['31'].kind, m.devices['31'].level], ['switch', 100]);
  assert.deepEqual(m.picos['32'].buttons.map(b => b.number), [0, 1, 2, 3, 4]);
  const {CasetaView: M} = loadViewScript('caseta', 'view/model.js');
  assert.equal(M.pico(m.picos['32']).layout, 'p5');
  await c.leap.event('/button/321/status/event', {ButtonStatus: {Button: {href: '/button/321'}, ButtonEvent: {EventType: 'Press'}}});
  assert.equal(c.last().picos['32'].last.number, 1);
  assert.equal(M.pressText(c.last().picos['32'], c.last().picos['32'].last.at), 'Favorite · just now');
});

test('long names truncate, controls keep their tap size, and nothing animates a gradient', () => {
  const css = readFileSync(join(root, 'plugins', 'caseta', 'view', 'style.css'), 'utf8');
  for (const rule of ['.room .name{', '.caption .name{', '.room-name{']) {
    const body = css.slice(css.indexOf(rule)).split('}')[0];
    assert.match(body, /text-overflow:ellipsis/, rule);
    assert.match(body, /min-width:0/, rule);
  }
  assert.match(css, /\.room\{[^}]*min-height:var\(--dl-tap\)/, 'room rows are at least the kit’s tap size');
  assert.match(css, /\.chip\{[^}]*min-height:var\(--dl-tap\)/);
  assert.doesNotMatch(css, /gradient/, 'flat fills only');
  // Every device spaces its buttons by the one --gap.
  for (const rule of ['\n.dev{', '\n.fanmid{', '\n.pico{', '\n.plug{']) assert.match(css.slice(css.indexOf(rule)).split('}')[0], /gap:var\(--gap\)/, rule);
  // A Pico stands as tall and wide as a plated wall control.
  const size = rule => (css.slice(css.indexOf(rule)).split('}')[0].match(/width:calc\(var\(--h\)\*([.\d]+)\);height:calc\(var\(--h\)\*([.\d]+)\)/) || []).slice(1).map(Number);
  const [w, h] = size('.pico{');
  assert.ok(Math.abs(w - (.396 + 2 * .035)) < .001 && Math.abs(h - (1 + 2 * .038)) < .001, w + ' × ' + h);
  for (const finish of ['black', 'almond', 'gray']) assert.match(css, new RegExp('body\\[data-finish=' + finish + '\\]'), finish);
});
