// Lutron Caseta view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector emits the bridge's rooms, devices, scenes, Picos and
// occupancy; this view lists the rooms and draws the chosen room's devices as the Caseta
// hardware on its walls: dimmers, switches, fan controls, plug-in lamp dimmers and Pico
// remotes, each button doing what it does on the real one. Nodes are kept per device and
// updated in place, so a refresh never moves a button out from under a finger.
(function () {
  const M = window.CasetaView;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const SVG = 'http://www.w3.org/2000/svg';
  // After a tap, the shown value wins over the bridge's for a moment, until its
  // OneZoneStatus catches up.
  const HOLD = 2500;
  // A held rocker repeats like the hardware's: after a pause, a step every so often.
  const REPEAT_AFTER = 450, REPEAT_EVERY = 220;
  // A Pico's LED blinks for this long after a press.
  const BLINK = 2000;

  let data = null, stopped = '', prefs = M.settings(D.settings.values), offered = '', current = null, failure = '', failureTimer = null;
  const held = new Map();      // device id → {value, until}
  const nodes = new Map();     // device or Pico id → its node
  const roomButtons = new Map();

  const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  function icon(id, cls) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', cls || 'ic');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVG, 'use');
    use.setAttribute('href', '#i-' + id);
    svg.append(use);
    return svg;
  }
  function button(cls, label, ...children) {
    const b = el('button', cls);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.append(...children);
    return b;
  }
  const live = () => data?.status === 'live';

  function fail(error) {
    failure = String(error?.message || error);
    clearTimeout(failureTimer);
    failureTimer = setTimeout(() => { failure = ''; draw(); }, 6000);
  }
  async function send(command, args, deviceId) {
    try { await D.command(command, args); }
    catch (error) { if (deviceId) held.delete(deviceId); fail(error); }
    draw();
  }
  const hold = (id, value) => held.set(id, {value, until: Date.now() + HOLD});
  function shown(device) {
    const h = held.get(device.id);
    return h && h.until > Date.now() ? {...device, ...h.value} : device;
  }

  // Tap, or press and hold to repeat: the rocker's raise and lower. `each` runs per step;
  // `done` once the finger lifts. A keyboard click is one step.
  function repeating(target, each, done) {
    let timer = null, interval = null, down = false;
    const stop = () => {
      if (!down) return;
      down = false;
      clearTimeout(timer); clearInterval(interval);
      done();
    };
    target.addEventListener('pointerdown', event => {
      if (!live() || event.button > 0) return;
      down = true;
      target.setPointerCapture?.(event.pointerId);
      each();
      timer = setTimeout(() => { interval = setInterval(each, REPEAT_EVERY); }, REPEAT_AFTER);
    });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) target.addEventListener(type, stop);
    target.addEventListener('click', event => { if (event.detail === 0 && live()) { each(); done(); } });
  }

  // ---- The faces. Each builder returns {root, shell, paint(device)}.

  function leds(count) {
    const box = el('div', 'leds');
    const list = Array.from({length: count}, () => box.appendChild(el('i', 'led')));
    return {box, paint: lit => list.forEach((led, i) => led.classList.toggle('lit', i < lit))};
  }

  // The diagonal rocker: two triangles of one face, raise top-left, lower bottom-right.
  function rocker(name, grey) {
    const box = el('div', 'rocker' + (grey ? ' grey' : ''));
    const up = button('half up', 'Raise ' + name, icon('up', 'tri'));
    const down = button('half down', 'Lower ' + name, icon('down', 'tri'));
    const line = document.createElementNS(SVG, 'svg');
    line.setAttribute('class', 'diag');
    line.setAttribute('viewBox', '0 0 100 100');
    line.setAttribute('preserveAspectRatio', 'none');
    line.setAttribute('aria-hidden', 'true');
    const l = document.createElementNS(SVG, 'line');
    for (const [k, v] of [['x1', 0], ['y1', 100], ['x2', 100], ['y2', 0]]) l.setAttribute(k, v);
    line.append(l);
    box.append(up, down, line);
    return {box, up, down};
  }

  // Raise and lower step the level and send it when the finger lifts.
  function wireLevel(device, up, down) {
    for (const [target, direction] of [[up, 1], [down, -1]]) {
      repeating(target, () => {
        const d = data.devices[device.id];
        if (!d) return;
        hold(d.id, {level: M.step(shown(d).level, direction)});
        paint();
      }, () => {
        const d = data.devices[device.id];
        if (d) send('setLevel', {device: d.id, level: shown(d).level ?? 0}, d.id);
      });
    }
  }
  // On: back to the last level when off, full when on (as the hardware does). Off: off.
  function wireOnOff(device, on, off) {
    on.addEventListener('click', () => {
      const d = data.devices[device.id];
      if (!d || !live()) return;
      if (M.isOn(shown(d)) || d.kind === 'switch') { hold(d.id, {level: 100}); send('setLevel', {device: d.id, level: 100}, d.id); }
      else { hold(d.id, {level: d.level || 100}); send('toggle', {device: d.id}, d.id); }
      paint();
    });
    off.addEventListener('click', () => {
      const d = data.devices[device.id];
      if (!d || !live()) return;
      hold(d.id, {level: 0});
      paint();
      send('setLevel', {device: d.id, level: 0}, d.id);
    });
  }

  function wallFace(device) {
    const kind = M.face(device);
    const shell = el('div', 'shell plate');
    const dev = el('div', 'dev ' + kind);
    shell.append(dev);
    if (kind === 'switch') {
      const lamp = leds(1);
      const on = button('btn', 'Turn on ' + device.name, icon('bulb-on'));
      const off = button('btn', 'Turn off ' + device.name, icon('bulb'));
      dev.append(lamp.box, on, off);
      wireOnOff(device, on, off);
      return {shell, controls: [on, off], paint: d => lamp.paint(M.isOn(d) ? 1 : 0)};
    }
    if (kind === 'fan') {
      const lamp = leds(4);
      const on = button('btn', 'Turn on ' + device.name, icon('fan'));
      const mid = el('div', 'fanmid');
      const up = button('btn', 'Faster', icon('up', 'tri'));
      const fav = button('btn round', device.name + ' at medium');
      const down = button('btn', 'Slower', icon('down', 'tri'));
      mid.append(up, fav, down);
      const off = button('btn', 'Turn off ' + device.name, icon('fan-off'));
      dev.append(lamp.box, on, mid, off);
      const fan = speed => () => {
        const d = data.devices[device.id];
        if (!d || !live()) return;
        const next = typeof speed === 'function' ? speed(shown(d).fan) : speed;
        hold(d.id, {fan: next});
        paint();
        send('setFan', {device: d.id, speed: next}, d.id);
      };
      on.addEventListener('click', () => {
        const d = data.devices[device.id];
        if (!d || !live() || M.isOn(shown(d))) return;
        hold(d.id, {fan: 'Medium'});
        paint();
        send('toggle', {device: d.id}, d.id);
      });
      up.addEventListener('click', fan(s => M.fanStep(s, 1)));
      down.addEventListener('click', fan(s => M.fanStep(s, -1)));
      fav.addEventListener('click', fan('Medium'));
      off.addEventListener('click', fan('Off'));
      return {shell, controls: [on, up, fav, down, off], paint: d => lamp.paint(M.fanLeds(d.fan))};
    }
    const lamp = leds(M.LEDS);
    const on = button('btn', 'Turn on ' + device.name, icon('bulb-on'));
    const rock = rocker(device.name, false);
    const off = button('btn', 'Turn off ' + device.name, icon('bulb'));
    dev.append(lamp.box, on, rock.box, off);
    wireOnOff(device, on, off);
    wireLevel(device, rock.up, rock.down);
    return {shell, controls: [on, rock.up, rock.down, off], paint: d => lamp.paint(M.ledsLit(d.level))};
  }

  // The plug-in lamp dimmer: a tabletop body, one LED, and the rocker's lower half grey.
  function plugFace(device) {
    const shell = el('div', 'shell plug');
    const lamp = el('i', 'led');
    const on = button('btn', 'Turn on ' + device.name, icon('bulb-on'));
    const rock = rocker(device.name, true);
    const off = button('btn grey', 'Turn off ' + device.name, icon('bulb'));
    shell.append(lamp, on, rock.box, off);
    wireOnOff(device, on, off);
    wireLevel(device, rock.up, rock.down);
    return {shell, controls: [on, rock.up, rock.down, off], paint: d => lamp.classList.toggle('lit', M.isOn(d))};
  }

  // A shade, drawn as Lutron's shade Pico: open, raise, stop, lower, close.
  function shadeFace(device) {
    const shell = el('div', 'shell pico p5');
    const lamp = el('i', 'led');
    const tilt = device.kind === 'tilt';
    const open = button('btn', 'Open ' + device.name, icon('shade-open'));
    const rock = rocker(device.name, false);
    rock.up.setAttribute('aria-label', 'Raise ' + device.name);
    const stop = button('btn fav', 'Stop ' + device.name);
    rock.box.append(stop);
    const close = button('btn', 'Close ' + device.name, icon('shade-closed'));
    shell.append(lamp, open, rock.box, close);
    const act = (action, value) => () => {
      const d = data.devices[device.id];
      if (!d || !live()) return;
      if (action === 'tilt') { hold(d.id, {tilt: value}); send('shade', {device: d.id, action, value}, d.id); }
      else if (action === 'level') { hold(d.id, {level: value}); send('setLevel', {device: d.id, level: value}, d.id); }
      else send('shade', {device: d.id, action}, d.id);
      paint();
    };
    open.addEventListener('click', tilt ? act('tilt', 50) : device.kind === 'openclose' ? act('raise') : act('level', 100));
    close.addEventListener('click', tilt ? act('tilt', 0) : device.kind === 'openclose' ? act('lower') : act('level', 0));
    rock.up.addEventListener('click', act('raise'));
    rock.down.addEventListener('click', act('lower'));
    stop.addEventListener('click', act('stop'));
    return {shell, controls: [open, rock.up, stop, rock.down, close], paint: () => {}};
  }

  // A Pico: each button presses the real remote's, through the bridge.
  function picoFace(remote) {
    const {layout, slots} = M.pico(remote);
    const shell = el('div', 'shell pico ' + layout);
    const lamp = el('i', 'led');
    shell.append(lamp);
    const by = new Map();
    const make = (slot, cls, ...children) => {
      const id = slots[slot];
      const b = remote.buttons.find(x => x.id === id);
      const node = button(cls, M.buttonLabel(b) + ' on ' + remote.name, ...children);
      if (!id) { node.disabled = true; return node; }
      by.set(id, node);
      node.addEventListener('click', () => {
        if (!live()) return;
        node.classList.add('pressing');
        setTimeout(() => node.classList.remove('pressing'), 250);
        send('press', {button: id});
      });
      return node;
    };
    if (layout === 'p5') {
      const rock = el('div', 'rocker');
      const up = make('raise', 'half up', icon('up', 'tri'));
      const down = make('lower', 'half down', icon('down', 'tri'));
      const line = rocker('', false).box.querySelector('.diag');
      rock.append(up, down, line);
      if (slots.fav) rock.append(make('fav', 'btn fav'));
      shell.append(make('on', 'btn', icon('bulb-on')), rock, make('off', 'btn', icon('bulb')));
    } else if (layout === 'p2') {
      shell.append(make('on', 'btn', icon('bulb-on')), make('off', 'btn', icon('bulb')));
    } else {
      shell.style.gridTemplateRows = 'repeat(' + Math.max(1, remote.buttons.length) + ',1fr)';
      remote.buttons.forEach((b, i) => { const node = make('b' + i, 'btn named'); node.append(el('span', 'engraving', b.name)); shell.append(node); });
    }
    return {shell, controls: [...by.values()], paint: r => {
      const last = r.last;
      for (const [id, node] of by) node.classList.toggle('pressed', last?.button === id);
      lamp.classList.toggle('lit', !!last && Date.now() - last.at < BLINK);
    }};
  }

  // ---- A device on the wall: its face, then its name and state.
  function deviceNode(thing, isPico) {
    const face = isPico ? 'pico' : M.face(thing);
    const built = isPico ? picoFace(thing) : face === 'plug' ? plugFace(thing) : face === 'shade' ? shadeFace(thing) : wallFace(thing);
    const root = el('div', 'device');
    root.dataset.face = face;
    const caption = el('div', 'caption');
    const name = el('b', 'name'), state = el('span', 'state');
    caption.append(name, state);
    root.append(built.shell, caption);
    return {root, face, name, state, controls: built.controls, paint: built.paint, key: isPico ? 'pico' : thing.kind + thing.type + JSON.stringify(thing.buttons || '')};
  }

  function paintDevice(node, thing, isPico) {
    if (isPico) {
      set(node.name, thing.name);
      set(node.state, M.pressText(thing, Date.now()));
      node.paint(thing);
    } else {
      const view = shown(thing);
      set(node.name, thing.name);
      set(node.state, M.stateText(view));
      node.root.classList.toggle('lit', M.isOn(view) && (M.isLight(thing) || thing.kind === 'fan'));
      node.paint(view);
    }
    for (const c of node.controls) c.disabled = !live();
  }

  function paintRoom(room) {
    const items = [...room.devices.map(id => [id, data.devices[id], false]), ...(prefs.sensors ? room.picos.map(id => [id, data.picos[id], true]) : [])].filter(([, thing]) => thing);
    const wanted = [];
    for (const [id, thing, isPico] of items) {
      const key = isPico ? 'pico' : thing.kind + thing.type;
      let node = nodes.get(id);
      if (!node || node.key !== (isPico ? 'pico' : key + JSON.stringify(thing.buttons || ''))) { node = deviceNode(thing, isPico); nodes.set(id, node); }
      paintDevice(node, thing, isPico);
      wanted.push(node);
    }
    const wall = $('wall');
    if (wanted.length !== wall.children.length || wanted.some((n, i) => wall.children[i] !== n.root)) wall.replaceChildren(...wanted.map(n => n.root));
    wall.dataset.empty = String(!wanted.length);
    fit(wanted);

    set($('roomName'), room.name);
    set($('roomSub'), wanted.length ? M.roomSub(data, room) : 'Nothing to control in this room');
    const group = prefs.sensors && room.occupancy ? data.occupancy[room.occupancy] : null;
    $('occupancy').hidden = !group;
    if (group) { set($('occupancy'), M.occupancyText(group.status)); $('occupancy').dataset.state = group.status; }
    const on = M.lightsOn(data, room);
    $('allOff').hidden = !M.roomLights(data, room).lights;
    $('allOff').disabled = !on.length || !live();
  }

  // Sizes the faces to the wall: as tall as fits, remotes stepping aside before the
  // controls shrink, and the wall scrolling sideways past that.
  let lastFit = '', scrolledTo = null;
  function fit(list) {
    const wall = $('wall');
    const scale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dl-scale')) || 1;
    const faces = (list || [...nodes.values()].filter(n => n.root.parentNode === wall)).map(n => n.face);
    const width = wall.clientWidth - 8 * scale, height = wall.clientHeight;
    if (!width || !height) return;
    const key = faces.join() + '|' + width + 'x' + height;
    if (key === lastFit) return;
    lastFit = key;
    const {h, picos} = M.fit(faces, width, height, {max: 520 * scale, min: 200 * scale, caption: 64 * scale});
    wall.style.setProperty('--h', Math.floor(h) + 'px');
    wall.classList.toggle('no-picos', !picos);
  }

  // ---- Rooms: a rail on the wide Edge, a strip of chips when compact.
  function paintRooms(shown) {
    const make = room => {
      let b = roomButtons.get(room.id);
      if (!b) {
        b = {rail: el('button', 'room'), chip: el('button', 'chip')};
        for (const x of [b.rail, b.chip]) { x.type = 'button'; x.addEventListener('click', () => { current = room.id; draw(); }); }
        b.dot = el('span', 'dot'); b.name = el('span', 'name'); b.count = el('span', 'count');
        b.rail.append(b.dot, b.name, b.count);
        b.chipDot = el('span', 'dot'); b.chipName = el('span', 'name');
        b.chip.append(b.chipDot, b.chipName);
        roomButtons.set(room.id, b);
      }
      const on = M.roomLights(data, room).on > 0;
      const selected = room.id === current;
      set(b.name, room.name); set(b.chipName, room.name);
      set(b.count, M.roomCount(data, room));
      for (const x of [b.rail, b.chip]) {
        x.classList.toggle('on', on);
        if (selected) x.setAttribute('aria-current', 'true'); else x.removeAttribute('aria-current');
        x.setAttribute('aria-label', room.name + ', ' + M.roomCount(data, room));
      }
      return b;
    };
    const list = shown.map(make);
    const railList = $('railList'), strip = $('strip');
    if (list.length !== railList.children.length || list.some((b, i) => railList.children[i] !== b.rail)) railList.replaceChildren(...list.map(b => b.rail));
    if (list.length !== strip.children.length || list.some((b, i) => strip.children[i] !== b.chip)) strip.replaceChildren(...list.map(b => b.chip));
    $('rail').hidden = $('strip').hidden = false;
    // Bring a newly chosen room into view, once, so a scroll by hand isn't undone.
    if (scrolledTo !== current) {
      const b = roomButtons.get(current);
      requestAnimationFrame(() => { for (const x of [b?.rail, b?.chip]) if (x?.isConnected && x.offsetParent) x.scrollIntoView({block: 'nearest', inline: 'nearest'}); });
      scrolledTo = current;
    }
  }

  function paintScenes() {
    const scenes = $('scenes');
    const list = prefs.scenes && data?.scenes?.length ? data.scenes : [];
    scenes.hidden = !list.length;
    const key = list.map(s => s.id + ':' + s.name).join('|');
    if (scenes.dataset.key !== key) {
      scenes.dataset.key = key;
      scenes.replaceChildren(...list.map(scene => {
        const b = el('button', 'pill scene', scene.name);
        b.type = 'button';
        b.addEventListener('click', async () => {
          b.dataset.state = 'sending';
          try { await D.command('scene', {scene: scene.id}); b.dataset.state = 'done'; }
          catch (error) { b.dataset.state = 'failed'; fail(error); }
          setTimeout(() => { delete b.dataset.state; draw(); }, 1500);
        });
        return b;
      }));
    }
    for (const b of scenes.children) b.disabled = !live();
  }

  function show(which) {
    for (const id of ['loading', 'empty', 'failed']) $(id).hidden = id !== which;
    $('wall').hidden = $('stageHead').hidden = which !== 'room';
    if (which !== 'room') $('rail').hidden = $('strip').hidden = which !== 'empty-rooms';
  }

  function paint() { if (data && current) { const room = data.rooms.find(r => r.id === current); if (room) paintRoom(room); paintRooms(M.rooms(data, prefs)); } }

  function draw() {
    document.body.dataset.finish = prefs.finish;
    const chip = M.status(data, stopped);
    $('status').dataset.kind = chip.kind;
    set($('statusText'), chip.text);
    $('statusRetry').hidden = !chip.retry;
    set($('server'), data ? D.displayName() || '' : '');
    $('deviceError').hidden = !failure;
    set($('deviceError'), failure);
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
    paintScenes();
    if (!rooms.length) {
      set($('emptyText'), 'None of the rooms this placement shows are on the bridge now.');
      $('emptyAction').hidden = false;
      show('empty');
      return;
    }
    const room = M.chosen(rooms, current);
    current = room.id;
    paintRooms(rooms);
    paintRoom(room);
    show('room');
  }

  $('allOff').addEventListener('click', async () => {
    const room = data?.rooms.find(r => r.id === current);
    if (!room || !live()) return;
    const lights = M.lightsOn(data, room);
    for (const d of lights) hold(d.id, {level: 0});
    paint();
    for (const d of lights) await send('setLevel', {device: d.id, level: 0}, d.id);
  });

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
  new ResizeObserver(() => { lastFit = ''; fit(); }).observe($('wall'));
  // Press times age and held values expire while nothing new arrives.
  setInterval(draw, 2000);
  draw();
})();
