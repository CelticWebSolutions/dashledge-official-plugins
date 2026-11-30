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
  assert.deepEqual({...c.last().picos['8'].last, at: 0}, {button: '101', name: 'Button 1', event: 'Press', at: 0});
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
  assert.deepEqual(plain(M.settings({})), {rooms: ['*'], scenes: true, sensors: true});
  assert.deepEqual(plain(M.rooms(data, M.settings({rooms: ['area-3']})).map(r => r.name)), ['Living Room']);
  assert.deepEqual(plain(M.rooms(data, M.settings({rooms: ['*']})).length), 2);
  assert.deepEqual(plain(M.roomChoices(data)[0]), {value: 'area-2', label: 'Hallway', detail: '2 devices'});
  assert.match(M.roomChoices(data)[0].value, /^[A-Za-z0-9._:@/-]{1,128}$/, 'a valid settings value');
  assert.equal(M.stateText(data.devices[2]), '40%');
  assert.equal(M.stateText({kind: 'dimmer', level: 0}), 'Off');
  assert.equal(M.stateText({kind: 'switch', level: 100}), 'On');
  assert.equal(M.stateText(data.devices[3]), 'Med+');
  assert.equal(M.stateText(data.devices[7]), 'Open');
  assert.equal(M.stateText({kind: 'shade', level: 0}), 'Closed');
  assert.equal(M.stateText({kind: 'dimmer', level: null}), '—', 'unknown isn’t off');
  assert.equal(M.summary(data, data.rooms), '1 of 1 lights on');
  assert.equal(M.press(data.picos[9]), 'Blinds Remote · Button 1 (held)');
  assert.equal(M.occupancyText('Unoccupied'), 'Vacant');
  assert.deepEqual(plain(M.status({status: 'reconnecting'}, '')), {kind: 'stale', text: 'Reconnecting', retry: true});
  assert.ok(M.needsPairing('Pair with the bridge first.'));
});

test('long room and device names truncate instead of pushing controls away', () => {
  const css = readFileSync(join(root, 'plugins', 'caseta', 'view', 'style.css'), 'utf8');
  for (const rule of ['.room-name{', '.name{']) {
    const body = css.slice(css.indexOf(rule)).split('}')[0];
    assert.match(body, /text-overflow:ellipsis/, rule);
    assert.match(body, /min-width:0/, rule);
  }
  assert.match(css, /\.tap\{[^}]*min-height:var\(--dl-tap\)/, 'tiles are at least the kit’s tap size');
});
