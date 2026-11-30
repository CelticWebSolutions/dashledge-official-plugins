// What the Caseta view shows, from the connector's model and the placement's settings.
// Pure functions, so tests run them in Node (tests/caseta.test.mjs).
(function (root) {
  const FAN_LABELS = {Off: 'Off', Low: 'Low', Medium: 'Med', MediumHigh: 'Med+', High: 'High'};
  const FAN_SPEEDS = ['Off', 'Low', 'Medium', 'MediumHigh', 'High'];

  // The placement's settings, with defaults for anything missing.
  function settings(values) {
    const v = values || {};
    const rooms = Array.isArray(v.rooms) && v.rooms.length ? v.rooms.map(String) : ['*'];
    return {rooms, scenes: v.scenes !== false, sensors: v.sensors !== false};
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

  // "3 of 9 lights on" over the rooms shown.
  function summary(data, shown) {
    const lights = shown.flatMap(r => r.devices).map(id => data.devices[id]).filter(d => d && (d.kind === 'dimmer' || d.kind === 'switch'));
    if (!lights.length) return '';
    const on = lights.filter(isOn).length;
    return on === 0 ? 'All lights off' : on + ' of ' + lights.length + ' lights on';
  }

  // A Pico press, as "Kitchen Pico · On".
  function press(pico) {
    if (!pico?.last) return '';
    const event = pico.last.event === 'MultiTap' ? ' (double tap)' : pico.last.event === 'LongHold' ? ' (held)' : '';
    return pico.name + ' · ' + pico.last.name + event;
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

  root.CasetaView = {settings, rooms, roomChoices, roomValue, isOn, stateText, summary, press, occupancyText, status, needsPairing, FAN_SPEEDS, FAN_LABELS};
})(globalThis);
