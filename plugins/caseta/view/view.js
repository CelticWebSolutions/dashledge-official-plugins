// Lutron Caseta view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector emits the bridge's rooms, devices, scenes, Picos and
// occupancy; this view draws a panel per room the placement shows, and sends taps and
// drags back as connector commands. Nodes are kept per room and device and updated in
// place, so a refresh never moves a slider out from under a finger.
(function () {
  const M = window.CasetaView;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  // After a tap or drag, the shown value wins over the bridge's for a moment, until its
  // OneZoneStatus catches up.
  const HOLD = 2500;

  let data = null, stopped = '', prefs = M.settings(D.settings.values), offered = '';
  const held = new Map();       // device id → {value, until}
  const failures = new Map();   // device id → error text, shown briefly
  const roomNodes = new Map(), deviceNodes = new Map();

  const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  async function send(command, args, deviceId) {
    try {
      await D.command(command, args);
      if (deviceId) failures.delete(deviceId);
    } catch (error) {
      if (deviceId) {
        held.delete(deviceId);
        failures.set(deviceId, String(error?.message || error));
        setTimeout(() => { failures.delete(deviceId); draw(); }, 6000);
      }
    }
    draw();
  }
  const hold = (id, value) => held.set(id, {value, until: Date.now() + HOLD});
  const shown = (device, field) => {
    const h = held.get(device.id);
    if (h && h.until > Date.now() && h.value[field] !== undefined) return h.value[field];
    return device[field];
  };

  // ---- One device: a tap target with its name and state, and the control its kind uses.
  function deviceNode(device) {
    const root = el('div', 'device');
    root.dataset.kind = device.kind;
    const tap = el('button', 'tap');
    tap.type = 'button';
    const icon = el('span', 'icon');
    icon.setAttribute('aria-hidden', 'true');
    const name = el('span', 'name'), state = el('span', 'state');
    tap.append(icon, name, state);
    root.append(tap);
    const node = {root, tap, name, state, kind: device.kind};
    const toggles = device.kind === 'dimmer' || device.kind === 'switch' || device.kind === 'fan';
    if (toggles) {
      tap.addEventListener('click', () => {
        const d = data.devices[device.id];
        if (!d) return;
        if (d.kind === 'fan') hold(d.id, {fan: M.isOn({...d, fan: shown(d, 'fan')}) ? 'Off' : 'Medium'});
        else hold(d.id, {level: (shown(d, 'level') || 0) > 0 ? 0 : 100});
        draw();
        send('toggle', {device: d.id}, d.id);
      });
    } else {
      tap.tabIndex = -1;
      tap.setAttribute('aria-disabled', 'true');
    }
    if (device.kind === 'dimmer' || device.kind === 'shade' || device.kind === 'tilt') {
      const bar = el('div', 'bar'), fill = el('div', 'fill'), range = el('input', 'range');
      range.type = 'range'; range.min = '0'; range.max = '100'; range.step = '1';
      range.setAttribute('data-edge-range', '');
      const field = device.kind === 'tilt' ? 'tilt' : 'level';
      range.setAttribute('aria-label', device.name + (device.kind === 'dimmer' ? ' brightness' : device.kind === 'tilt' ? ' tilt' : ' position'));
      range.addEventListener('input', () => { node.dragging = true; hold(device.id, {[field]: Number(range.value)}); paintDevice(node, data.devices[device.id]); });
      range.addEventListener('change', () => {
        node.dragging = false;
        const value = Number(range.value);
        hold(device.id, {[field]: value});
        if (field === 'tilt') send('shade', {device: device.id, action: 'tilt', value}, device.id);
        else send('setLevel', {device: device.id, level: value}, device.id);
      });
      bar.append(fill, range);
      root.append(bar);
      Object.assign(node, {bar, fill, range, field});
    }
    if (device.kind === 'fan') {
      const speeds = el('div', 'speeds');
      speeds.setAttribute('role', 'group');
      speeds.setAttribute('aria-label', device.name + ' speed');
      node.speeds = M.FAN_SPEEDS.map(speed => {
        const b = el('button', 'speed', M.FAN_LABELS[speed]);
        b.type = 'button';
        b.addEventListener('click', () => { hold(device.id, {fan: speed}); draw(); send('setFan', {device: device.id, speed}, device.id); });
        speeds.append(b);
        return [speed, b];
      });
      root.append(speeds);
    }
    if (device.kind === 'shade' || device.kind === 'openclose') {
      const moves = el('div', 'moves');
      for (const [action, label] of [['raise', 'Open'], ['stop', 'Stop'], ['lower', 'Close']]) {
        const b = el('button', 'dl-button move', label);
        b.type = 'button';
        b.setAttribute('aria-label', label + ' ' + device.name);
        b.addEventListener('click', () => send('shade', {device: device.id, action}, device.id));
        moves.append(b);
      }
      root.append(moves);
    }
    const error = el('p', 'device-error');
    error.setAttribute('role', 'alert');
    root.append(error);
    node.error = error;
    return node;
  }

  function paintDevice(node, device) {
    if (!device) return;
    const view = {...device, level: shown(device, 'level'), fan: shown(device, 'fan'), tilt: shown(device, 'tilt')};
    const on = M.isOn(view);
    // The warm "on" look is for lights and fans; an open shade isn't lit.
    node.root.dataset.on = String(on && (device.kind === 'dimmer' || device.kind === 'switch' || device.kind === 'fan'));
    set(node.name, device.name);
    set(node.state, M.stateText(view));
    if (node.tap.getAttribute('aria-disabled') !== 'true') {
      node.tap.setAttribute('aria-pressed', String(on));
      node.tap.setAttribute('aria-label', device.name + ', ' + M.stateText(view) + '. Tap to turn ' + (on ? 'off' : 'on'));
    }
    if (node.range) {
      const value = view[node.field] ?? 0;
      if (!node.dragging && Number(node.range.value) !== value) node.range.value = String(value);
      node.fill.style.width = value + '%';
      node.range.disabled = data.status !== 'live';
    }
    if (node.speeds) for (const [speed, b] of node.speeds) b.setAttribute('aria-pressed', String(view.fan === speed));
    const failure = failures.get(device.id) || '';
    set(node.error, failure);
    node.error.hidden = !failure;
    node.tap.disabled = data.status !== 'live' && node.tap.getAttribute('aria-disabled') !== 'true';
  }

  // ---- A room: its panel, its devices in the bridge's order, its sensor and Pico chips.
  function paintRoom(room) {
    let node = roomNodes.get(room.id);
    if (!node) {
      const root = document.importNode($('roomTemplate').content.firstElementChild, true);
      node = {root, name: root.querySelector('.room-name'), occupancy: root.querySelector('.occupancy'), press: root.querySelector('.press'), devices: root.querySelector('.devices')};
      roomNodes.set(room.id, node);
    }
    set(node.name, room.name);
    const group = prefs.sensors && room.occupancy ? data.occupancy[room.occupancy] : null;
    node.occupancy.hidden = !group;
    if (group) { set(node.occupancy, M.occupancyText(group.status)); node.occupancy.dataset.state = group.status; }
    const presses = prefs.sensors ? room.picos.map(id => M.press(data.picos[id])).filter(Boolean) : [];
    node.press.hidden = !presses.length;
    set(node.press, presses.join(' · '));
    const wanted = [];
    for (const id of room.devices) {
      const device = data.devices[id];
      if (!device) continue;
      let dn = deviceNodes.get(id);
      if (!dn || dn.kind !== device.kind) { dn = deviceNode(device); deviceNodes.set(id, dn); }
      paintDevice(dn, device);
      wanted.push(dn.root);
    }
    if (wanted.length !== node.devices.children.length || wanted.some((n, i) => node.devices.children[i] !== n)) node.devices.replaceChildren(...wanted);
    // A room with only remotes or a sensor says what's there instead of standing empty.
    if (!room.devices.length) {
      const names = room.picos.map(id => data.picos[id]?.name).filter(Boolean);
      const note = names.length ? 'Remotes: ' + names.join(', ') : 'An occupancy sensor only';
      if (!node.note) { node.note = el('p', 'room-note'); node.devices.before(node.note); }
      set(node.note, note);
    } else if (node.note) { node.note.remove(); node.note = null; }
    return node.root;
  }

  function paintScenes() {
    const scenes = $('scenes');
    const list = prefs.scenes && data?.scenes?.length ? data.scenes : [];
    scenes.hidden = !list.length;
    const key = list.map(s => s.id + ':' + s.name).join('|');
    if (scenes.dataset.key !== key) {
      scenes.dataset.key = key;
      scenes.replaceChildren(...list.map(scene => {
        const b = el('button', 'dl-button scene', scene.name);
        b.type = 'button';
        b.dataset.scene = scene.id;
        b.addEventListener('click', async () => {
          b.dataset.state = 'sending';
          try { await D.command('scene', {scene: scene.id}); b.dataset.state = 'done'; }
          catch { b.dataset.state = 'failed'; }
          setTimeout(() => { delete b.dataset.state; }, 1500);
        });
        return b;
      }));
    }
    for (const b of scenes.children) b.disabled = data.status !== 'live';
  }

  function show(which) {
    for (const id of ['loading', 'empty', 'failed']) $(id).hidden = id !== which;
    $('rooms').hidden = which !== 'rooms';
  }

  function draw() {
    const chip = M.status(data, stopped);
    $('status').dataset.kind = chip.kind;
    set($('statusText'), chip.text);
    $('statusRetry').hidden = !chip.retry;
    set($('server'), data ? D.displayName() || '' : '');
    if (!data) { show(stopped ? 'failed' : 'loading'); set($('failedText'), stopped); $('scenes').hidden = true; return; }

    // Offer the bridge's rooms for the Rooms setting, when they change.
    const choices = M.roomChoices(data);
    const key = JSON.stringify(choices);
    if (choices.length && key !== offered) { offered = key; D.settings.offer('rooms', choices).catch(() => {}); }

    const rooms = M.rooms(data, prefs);
    set($('summary'), M.summary(data, rooms));
    if (!data.rooms.length) {
      if (data.status === 'error' || stopped) {
        set($('failedText'), M.needsPairing(data.error) ? 'This connection isn’t paired with the bridge yet. Open its connection and press Pair with bridge.' : (stopped || data.error || 'The Smart Bridge isn’t answering.'));
        show('failed');
      } else if (data.status === 'live') {
        set($('emptyText'), 'This bridge has no lights, fans or shades yet. Add them in the Lutron app.');
        $('emptyAction').hidden = true;
        show('empty');
      } else show('loading');
      $('scenes').hidden = true;
      return;
    }
    if (!rooms.length) {
      set($('emptyText'), 'None of the rooms this placement shows are on the bridge now.');
      $('emptyAction').hidden = false;
      show('empty');
      paintScenes();
      return;
    }
    paintScenes();
    const nodes = rooms.map(paintRoom);
    const box = $('rooms');
    if (nodes.length !== box.children.length || nodes.some((n, i) => box.children[i] !== n)) box.replaceChildren(...nodes);
    box.dataset.count = String(nodes.length);
    show('rooms');
  }

  D.subscribe(state => { prefs = M.settings(state.settings); draw(); });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'status' in next) data = next;
    draw();
  });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.hasAttribute('data-retry')) { stopped = ''; D.command('refresh').catch(() => {}); draw(); }
    if (target.hasAttribute('data-settings')) D.settings.open().catch(() => {});
  });
  // Pico presses age out; keep "held" values honest while nothing new arrives.
  setInterval(draw, 3000);
  draw();
})();
