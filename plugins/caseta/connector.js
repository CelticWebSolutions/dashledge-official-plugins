// Lutron Caseta connector. It keeps one LEAP session with the bridge (Dashledge holds the
// socket and the paired certificate), loads the home's rooms, devices, scenes, Picos and
// occupancy groups, follows their status, and emits one model for the view. Commands from
// the view become LEAP zone, scene and button requests.
//
// The device model follows pylutron-caseta's smartbridge.py (Apache-2.0,
// https://github.com/gurumitts/pylutron-caseta): its device types, the zone status the
// bridge pushes as unsolicited OneZoneStatus messages, per-button status subscriptions and
// the CommandType bodies.

const PING_EVERY = 60 * 1000;
const RETRY = [2, 5, 15, 30, 60].map(s => s * 1000);
const PRESS_SHOWN = 30 * 1000;

// Device types by what the view draws, from pylutron-caseta's _LEAP_DEVICE_TYPES.
const KINDS = {
  dimmer: ['WallDimmer', 'PlugInDimmer', 'InLineDimmer', 'SunnataDimmer', 'TempInWallPaddleDimmer', 'WallDimmerWithPreset', 'Dimmed', 'DivaSmartDimmer', 'PowPak0-10V', 'SpectrumTune', 'WhiteTune', 'ColorTune'],
  switch: ['WallSwitch', 'OutdoorPlugInSwitch', 'PlugInSwitch', 'InLineSwitch', 'PowPakSwitch', 'SunnataSwitch', 'TempInWallPaddleSwitch', 'Switched', 'DivaSmartSwitch'],
  fan: ['CasetaFanSpeedController', 'MaestroFanSpeedController', 'FanSpeed'],
  shade: ['SerenaHoneycombShade', 'SerenaRollerShade', 'TriathlonHoneycombShade', 'TriathlonEssentialsRollerShade', 'TriathlonRollerShade', 'QsWirelessShade', 'QsWirelessHorizontalSheerBlind', 'RightDrawDrape', 'Shade', 'PalladiomWireFreeShade', 'SerenaEssentialsRollerShade'],
  tilt: ['Tilt', 'SerenaTiltOnlyWoodBlind', 'TriathlonTiltOnlyWoodBlind', 'QsWirelessWoodBlind'],
  openclose: ['OpenCloseStop'],
};
const KIND_OF = Object.fromEntries(Object.entries(KINDS).flatMap(([kind, types]) => types.map(t => [t, kind])));
const FAN_SPEEDS = ['Off', 'Low', 'Medium', 'MediumHigh', 'High'];
const SHADE_COMMANDS = {raise: 'Raise', lower: 'Lower', stop: 'Stop'};

const idOf = href => (/^\/[a-z]+\/(\d+)/i.exec(String(href || '')) || [])[1] || null;
const ok = message => String(message?.Header?.StatusCode || '').startsWith('2');
const clamp = value => Math.max(0, Math.min(100, Math.round(Number(value))));

let bridge = null, generation = 0, attempt = 0, retryTimer = null, pingTimer = null;
let model = empty();
const lastOn = new Map(); // device id → the level it last had while on, for toggle

function empty() {
  return {status: 'connecting', error: null, version: null, rooms: [], devices: {}, scenes: [], picos: {}, occupancy: {}, at: null};
}

function emit() {
  model.at = Date.now();
  dashledge.emit(model);
}

// The bridge's lists, joined into rooms. Exported for the tests through globalThis.
function build({areas = [], devices = [], scenes = [], buttons = [], groups = []}) {
  const rooms = new Map();
  const parents = new Set(areas.map(a => idOf(a.Parent?.href)).filter(Boolean));
  for (const area of areas) {
    const id = idOf(area.href);
    // The root area holds the others; an area with children is a floor or a group.
    if (!id || !area.Parent || parents.has(id)) continue;
    rooms.set(id, {id, name: String(area.Name || 'Room'), devices: [], picos: [], occupancy: null});
  }
  const out = {rooms: [], devices: {}, scenes: [], picos: {}, occupancy: {}};
  const groupOwner = new Map();
  for (const d of devices) {
    const id = idOf(d.href), room = idOf(d.AssociatedArea?.href);
    if (!id) continue;
    const kind = KIND_OF[d.DeviceType];
    if (kind && d.LocalZones?.length) {
      out.devices[id] = {id, zone: idOf(d.LocalZones[0].href), name: String(d.Name || d.DeviceType), kind, type: d.DeviceType, room, level: null, fan: null, tilt: null};
      rooms.get(room)?.devices.push(id);
    } else if (d.ButtonGroups?.length) {
      out.picos[id] = {id, name: String(d.Name || 'Remote'), type: d.DeviceType, room, buttons: [], last: null};
      for (const g of d.ButtonGroups) groupOwner.set(idOf(g.href), id);
      rooms.get(room)?.picos.push(id);
    }
  }
  for (const b of buttons) {
    const owner = out.picos[groupOwner.get(idOf(b.Parent?.href))];
    const id = idOf(b.href);
    if (owner && id) owner.buttons.push({id, number: Number(b.ButtonNumber) || 0, name: String(b.Engraving?.Text || b.Name || 'Button')});
  }
  for (const p of Object.values(out.picos)) p.buttons.sort((a, b) => a.number - b.number);
  for (const g of groups) {
    const id = idOf(g.href);
    if (!id || !g.AssociatedSensors?.length) continue;
    const room = idOf(g.AssociatedAreas?.[0]?.Area?.href);
    if (!rooms.has(room)) continue;
    out.occupancy[id] = {id, room, status: 'Unknown'};
    rooms.get(room).occupancy = id;
  }
  for (const s of scenes) {
    if (s.IsProgrammed && s.Name) out.scenes.push({id: idOf(s.href), name: String(s.Name)});
  }
  out.rooms = [...rooms.values()].filter(r => r.devices.length || r.picos.length || r.occupancy).sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

// One zone's status, as the bridge reports it in OneZoneStatus or a zone read.
function applyZone(status) {
  const zone = idOf(status?.Zone?.href);
  const device = Object.values(model.devices).find(d => d.zone === zone);
  if (!device) return false;
  if (typeof status.Level === 'number' && status.Level >= 0) device.level = status.Level;
  if (status.SwitchedLevel) device.level = status.SwitchedLevel === 'On' ? 100 : 0;
  if (typeof status.FanSpeed === 'string') device.fan = status.FanSpeed;
  if (typeof status.Tilt === 'number') device.tilt = status.Tilt;
  if (device.level > 0) lastOn.set(device.id, device.level);
  return true;
}

function applyOccupancy(body) {
  for (const s of body?.OccupancyGroupStatuses || []) {
    const group = model.occupancy[idOf(s.OccupancyGroup?.href)];
    if (group) group.status = s.OccupancyStatus || 'Unknown';
  }
}

function applyButton(body) {
  const status = body?.ButtonStatus;
  const button = idOf(status?.Button?.href), event = status?.ButtonEvent?.EventType;
  if (!button || !event) return;
  for (const pico of Object.values(model.picos)) {
    const b = pico.buttons.find(x => x.id === button);
    // A Release follows every Press; keep the press, so the view shows which button.
    if (b && event !== 'Release') pico.last = {button, number: b.number, name: b.name, event, at: Date.now()};
  }
}

async function read(url) {
  const message = await bridge.request('ReadRequest', url);
  return ok(message) ? message.Body || {} : {};
}

async function load(my) {
  const [areas, devices, scenes, buttons, groups] = [
    (await read('/area')).Areas,
    (await read('/device')).Devices,
    (await read('/virtualbutton')).VirtualButtons,
    (await read('/button')).Buttons,
    (await read('/occupancygroup')).OccupancyGroups,
  ];
  if (my !== generation) return;
  const built = build({areas, devices, scenes, buttons, groups});
  model = {...model, ...built};
  model.version = (await read('/server/1/status/ping')).PingResponse?.LEAPVersion ?? null;
  for (const device of Object.values(model.devices)) {
    applyZone((await read('/zone/' + device.zone + '/status')).ZoneStatus);
  }
  if (Object.keys(model.occupancy).length) {
    const first = await bridge.subscribe('/occupancygroup/status', m => { applyOccupancy(m.Body); emit(); });
    if (ok(first)) applyOccupancy(first.Body);
  }
  for (const pico of Object.values(model.picos)) {
    for (const button of pico.buttons) {
      await bridge.subscribe('/button/' + button.id + '/status/event', m => { applyButton(m.Body); emit(); });
    }
  }
  if (my !== generation) return;
  model.status = 'live';
  model.error = null;
  attempt = 0;
  emit();
}

function connect() {
  const my = ++generation;
  clearTimeout(retryTimer);
  try {
    bridge = dashledge.leap();
  } catch (error) {
    model.status = 'error';
    model.error = error.message;
    emit();
    return;
  }
  bridge.onclose = ({reason}) => {
    if (my !== generation) return;
    clearInterval(pingTimer);
    model.status = model.rooms.length ? 'reconnecting' : 'error';
    model.error = reason;
    emit();
    const wait = RETRY[Math.min(attempt++, RETRY.length - 1)];
    retryTimer = setTimeout(connect, wait);
  };
  bridge.onevent = message => {
    if (my !== generation) return;
    if (message?.Header?.MessageBodyType === 'OneZoneStatus' && applyZone(message.Body?.ZoneStatus)) emit();
  };
  // close() reports through onclose, which reconnects.
  load(my).catch(() => { if (my === generation) bridge.close(); });
  clearInterval(pingTimer);
  pingTimer = setInterval(() => {
    if (my !== generation || model.status !== 'live') return;
    bridge.request('ReadRequest', '/server/1/status/ping').catch(() => { if (my === generation) bridge.close(); });
  }, PING_EVERY);
}

// ---- Commands from the view ------------------------------------------------------

function deviceFor(args, kinds) {
  const device = model.devices[String(args?.device ?? '')];
  if (!device) throw new Error('That device isn’t on this bridge any more.');
  if (kinds && !kinds.includes(device.kind)) throw new Error(device.name + ' can’t do that.');
  return device;
}

async function zoneCommand(device, command) {
  if (model.status !== 'live') throw new Error('The bridge isn’t connected right now.');
  const answer = await bridge.request('CreateRequest', '/zone/' + device.zone + '/commandprocessor', {Command: command});
  if (!ok(answer)) throw new Error('The bridge refused that (' + (answer?.Header?.StatusCode || 'no answer') + ').');
  return true;
}

function goTo(device, level) {
  // Shown at once; the bridge's OneZoneStatus confirms it a moment later.
  device.level = level;
  if (level > 0) lastOn.set(device.id, level);
  emit();
  return zoneCommand(device, {CommandType: 'GoToLevel', Parameter: [{Type: 'Level', Value: level}]});
}

dashledge.onCommand('setLevel', args => {
  const device = deviceFor(args, ['dimmer', 'switch', 'shade']);
  let level = clamp(args?.level);
  if (!Number.isFinite(level)) throw new Error('A level is 0 to 100.');
  if (device.kind === 'switch') level = level > 0 ? 100 : 0;
  return goTo(device, level);
});

dashledge.onCommand('toggle', args => {
  const device = deviceFor(args, ['dimmer', 'switch', 'fan']);
  if (device.kind === 'fan') {
    const on = device.fan && device.fan !== 'Off';
    return setFan(device, on ? 'Off' : (lastOn.get(device.id + ':fan') || 'Medium'));
  }
  const on = (device.level || 0) > 0;
  return goTo(device, on ? 0 : (device.kind === 'dimmer' ? lastOn.get(device.id) || 100 : 100));
});

function setFan(device, speed) {
  if (!FAN_SPEEDS.includes(speed)) throw new Error('Fan speeds are ' + FAN_SPEEDS.join(', ') + '.');
  if (device.fan && device.fan !== 'Off') lastOn.set(device.id + ':fan', device.fan);
  device.fan = speed;
  emit();
  return zoneCommand(device, {CommandType: 'GoToFanSpeed', FanSpeedParameters: {FanSpeed: speed}});
}
dashledge.onCommand('setFan', args => setFan(deviceFor(args, ['fan']), String(args?.speed)));

dashledge.onCommand('shade', args => {
  const device = deviceFor(args, ['shade', 'tilt', 'openclose']);
  const action = String(args?.action || '');
  if (action === 'tilt') {
    if (device.kind !== 'tilt') throw new Error(device.name + ' doesn’t tilt.');
    const tilt = clamp(args?.value);
    device.tilt = tilt;
    emit();
    return zoneCommand(device, {CommandType: 'GoToTilt', TiltParameters: {Tilt: tilt}});
  }
  const command = SHADE_COMMANDS[action];
  if (!command) throw new Error('Shades raise, lower, stop or tilt.');
  return zoneCommand(device, {CommandType: command});
});

dashledge.onCommand('scene', async args => {
  const scene = model.scenes.find(s => s.id === String(args?.scene ?? ''));
  if (!scene) throw new Error('That scene isn’t on this bridge any more.');
  if (model.status !== 'live') throw new Error('The bridge isn’t connected right now.');
  const answer = await bridge.request('CreateRequest', '/virtualbutton/' + scene.id + '/commandprocessor', {Command: {CommandType: 'PressAndRelease'}});
  if (!ok(answer)) throw new Error('The bridge refused that (' + (answer?.Header?.StatusCode || 'no answer') + ').');
  return true;
});

// A tap on a Pico's face presses that button on the real remote, through the bridge
// (pylutron-caseta's tap_button): the remote's own programming decides what it does.
dashledge.onCommand('press', async args => {
  const id = String(args?.button ?? '');
  const pico = Object.values(model.picos).find(p => p.buttons.some(b => b.id === id));
  if (!pico) throw new Error('That button isn’t on this bridge any more.');
  if (model.status !== 'live') throw new Error('The bridge isn’t connected right now.');
  const answer = await bridge.request('CreateRequest', '/button/' + id + '/commandprocessor', {Command: {CommandType: 'PressAndRelease'}});
  if (!ok(answer)) throw new Error('The bridge refused that (' + (answer?.Header?.StatusCode || 'no answer') + ').');
  return true;
});

// Retry from the view: reconnect now instead of waiting out the backoff.
dashledge.onCommand('refresh', () => {
  if (model.status === 'live') return model;
  attempt = 0;
  bridge?.close();
  connect();
  return model;
});

// A Pico press stays on screen for a while; drop it after that so the chip goes quiet.
setInterval(() => {
  let changed = false;
  for (const pico of Object.values(model.picos)) {
    if (pico.last && Date.now() - pico.last.at > PRESS_SHOWN) { pico.last = null; changed = true; }
  }
  if (changed) emit();
}, 5000);

globalThis.CasetaModel = {build, KIND_OF, FAN_SPEEDS};
emit();
connect();
