// What the Caseta view shows, from the connector's model and the placement's settings.
// Pure functions, so tests run them in Node (tests/caseta.test.mjs).
(function (root) {
  const FAN_LABELS = {Off: 'Off', Low: 'Low', Medium: 'Medium', MediumHigh: 'Medium-high', High: 'High'};
  const FAN_SPEEDS = ['Off', 'Low', 'Medium', 'MediumHigh', 'High'];
  const FINISHES = ['white', 'black', 'almond', 'gray'];
  // A dimmer's seven LEDs: one rocker tap moves the level by about one LED.
  const LEDS = 7, STEP = 14;
  // Pico buttons by their LEAP button number (pylutron-caseta's button maps).
  const PICO_LABELS = {0: 'On', 1: 'Favorite', 2: 'Off', 3: 'Raise', 4: 'Lower'};

  // The placement's settings, with defaults for anything missing.
  function settings(values) {
    const v = values || {};
    const rooms = Array.isArray(v.rooms) && v.rooms.length ? v.rooms.map(String) : ['*'];
    const finish = FINISHES.includes(v.finish) ? v.finish : 'white';
    return {rooms, finish, scenes: v.scenes !== false, sensors: v.sensors !== false};
  }

  // A room's setting value: settings values are 1–128 of letters, digits and . _ : @ / -.
  const roomValue = id => 'area-' + id;

  // The rooms this placement shows, in the bridge's order (alphabetical).
  function rooms(data, prefs) {
    const all = data?.rooms || [];
    if (prefs.rooms.includes('*')) return all;
    return all.filter(r => prefs.rooms.includes(roomValue(r.id)));
  }

  // Options for the Rooms setting.
  const roomChoices = data => (data?.rooms || []).map(r => ({value: roomValue(r.id), label: r.name, detail: count(r.devices.length, 'device')}));

  const count = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
  const isLight = device => device?.kind === 'dimmer' || device?.kind === 'switch';

  // Whether a device reads as on, and the words for its state.
  function isOn(device) {
    if (device.kind === 'fan') return !!device.fan && device.fan !== 'Off';
    if (device.kind === 'tilt') return (device.tilt ?? 0) > 0;
    return (device.level ?? 0) > 0;
  }
  function stateText(device) {
    if (device.kind === 'fan') return device.fan ? (FAN_LABELS[device.fan] || device.fan) : '—';
    if (device.kind === 'tilt') return device.tilt == null ? '—' : device.tilt + '%';
    if (device.level == null) return '—';
    if (device.kind === 'switch') return device.level > 0 ? 'On' : 'Off';
    if (device.kind === 'shade' || device.kind === 'openclose') return device.level === 0 ? 'Closed' : device.level === 100 ? 'Open' : device.level + '%';
    return device.level > 0 ? device.level + '%' : 'Off';
  }

  // Which Caseta hardware draws a device: the plug-in lamp dimmer has its own body.
  function face(device) {
    if (device.kind === 'dimmer') return device.type === 'PlugInDimmer' ? 'plug' : 'dimmer';
    if (device.kind === 'switch' || device.kind === 'fan') return device.kind;
    return 'shade';
  }

  // How many of a dimmer's seven LEDs are lit, and of a fan control's four.
  const ledsLit = level => (level ?? 0) > 0 ? Math.max(1, Math.min(LEDS, Math.round(level / 100 * LEDS))) : 0;
  const fanLeds = speed => Math.max(0, FAN_SPEEDS.indexOf(speed || 'Off'));

  // A rocker tap: up from off starts at one LED; down stops at 1%, as the hardware does.
  function step(level, direction) {
    const now = level ?? 0;
    if (direction > 0) return Math.min(100, now + STEP);
    if (now <= 0) return 0;
    return Math.max(1, now - STEP);
  }
  function fanStep(speed, direction) {
    const i = Math.max(0, FAN_SPEEDS.indexOf(speed || 'Off'));
    return FAN_SPEEDS[Math.max(1, Math.min(FAN_SPEEDS.length - 1, i + direction))];
  }

  // A Pico's face: the 5-button raise/lower remote, the 2-button one, or its buttons in a
  // column. `slots` maps each place on the face to that button's id.
  function pico(remote) {
    const by = Object.fromEntries((remote?.buttons || []).map(b => [b.number, b.id]));
    const numbers = Object.keys(by).map(Number).sort((a, b) => a - b);
    if ([0, 2, 3, 4].every(n => n in by)) return {layout: 'p5', slots: {on: by[0], fav: by[1] ?? null, off: by[2], raise: by[3], lower: by[4]}};
    if (numbers.length === 2 && by[0] && by[2]) return {layout: 'p2', slots: {on: by[0], off: by[2]}};
    return {layout: 'list', slots: Object.fromEntries((remote?.buttons || []).map((b, i) => ['b' + i, b.id]))};
  }
  const buttonLabel = button => PICO_LABELS[button?.number] || button?.name || 'Button';

  function ago(at, now) {
    const s = Math.max(0, Math.round((now - at) / 1000));
    if (s < 10) return 'just now';
    if (s < 60) return s + ' s ago';
    return Math.round(s / 60) + ' min ago';
  }
  // A Pico's caption: its last press, else "Remote".
  function pressText(remote, now) {
    const last = remote?.last;
    if (!last) return 'Remote';
    const button = remote.buttons.find(b => b.id === last.button) || {number: last.number, name: last.name};
    const how = last.event === 'MultiTap' ? ' (double tap)' : last.event === 'LongHold' ? ' (held)' : '';
    return buttonLabel(button) + how + ' · ' + ago(last.at, now);
  }

  // A room's lights, and how many are on.
  function roomLights(data, room) {
    const lights = room.devices.map(id => data.devices[id]).filter(isLight);
    return {lights: lights.length, on: lights.filter(isOn).length};
  }
  function roomCount(data, room) {
    const {lights, on} = roomLights(data, room);
    if (on) return on + ' on';
    if (lights || room.devices.length) return 'Off';
    return room.picos.length ? 'Remotes' : 'Sensor';
  }
  function roomSub(data, room) {
    const {lights, on} = roomLights(data, room);
    if (lights) return on + ' of ' + count(lights, 'light') + ' on';
    return count(room.devices.length + room.picos.length, 'device');
  }
  // The lights an All off turns off.
  const lightsOn = (data, room) => room.devices.map(id => data.devices[id]).filter(d => isLight(d) && isOn(d));

  // The room on the stage: the one chosen, while it's shown, else the first.
  const chosen = (shown, id) => shown.find(r => r.id === id) || shown[0] || null;

  // "3 of 9 lights on" over the rooms shown.
  function summary(data, shown) {
    const lights = shown.flatMap(r => r.devices).map(id => data.devices[id]).filter(isLight);
    if (!lights.length) return '';
    const on = lights.filter(isOn).length;
    return on === 0 ? 'All lights off' : on + ' of ' + lights.length + ' lights on';
  }

  // A Pico press, as "Kitchen Pico · On".
  function press(remote) {
    if (!remote?.last) return '';
    const event = remote.last.event === 'MultiTap' ? ' (double tap)' : remote.last.event === 'LongHold' ? ' (held)' : '';
    return remote.name + ' · ' + remote.last.name + event;
  }

  const occupancyText = status => status === 'Occupied' ? 'Occupied' : status === 'Unoccupied' ? 'Vacant' : 'Sensor unknown';

  // The status chip: what the connection is doing.
  function status(data, stopped) {
    if (stopped) return {kind: 'error', text: 'Stopped', retry: true};
    if (!data) return {kind: 'loading', text: 'Connecting'};
    if (data.status === 'live') return {kind: 'live', text: 'Live'};
    if (data.status === 'reconnecting') return {kind: 'stale', text: 'Reconnecting', retry: true};
    if (data.status === 'error') return {kind: 'error', text: 'Offline', retry: true};
    return {kind: 'loading', text: 'Connecting'};
  }

  // Whether an error means the bridge still needs pairing.
  const needsPairing = error => /pair/i.test(String(error || ''));

  // Fitting a room on the wall. Sizes are in units of a wall control's face height `h`:
  // each device's width, and the gap between devices.
  const WIDTH = {dimmer: .466, switch: .466, fan: .466, plug: .665, pico: .466, shade: .466};
  const GAP = .15;
  // The face height that fits `faces` in a wall `width` × `height` (the caption included).
  // When they don't fit at full size, the remotes step aside first, then the controls
  // shrink, down to `min`; past that the wall scrolls. Returns {h, picos}.
  function fit(faces, width, height, {max, min, caption}) {
    const tall = Math.min(max, (height - caption) / 1.08);
    const span = list => list.reduce((sum, f) => sum + WIDTH[f], 0) + GAP * Math.max(0, list.length - 1);
    if (!faces.length || tall * span(faces) <= width) return {h: tall, picos: true};
    const fixed = faces.filter(f => f !== 'pico');
    const picos = !fixed.length;
    const need = span(picos ? faces : fixed);
    return {h: Math.max(min, Math.min(tall, width / need)), picos};
  }

  root.CasetaView = {settings, rooms, roomChoices, roomValue, isLight, isOn, stateText, face, ledsLit, fanLeds, step, fanStep, pico, buttonLabel, pressText,
    roomLights, roomCount, roomSub, lightsOn, chosen, summary, press, occupancyText, status, needsPairing, fit, FAN_SPEEDS, FAN_LABELS, LEDS};
})(globalThis);
