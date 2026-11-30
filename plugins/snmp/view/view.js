// SNMP Monitor view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge: the connector reads the devices, this view draws them.
(function () {
  const M = window.SnmpModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const SVG = 'http://www.w3.org/2000/svg';
  const KEEP = 60;                     // chart samples: ten minutes at one every ten seconds
  const WATCH_EVERY = 5 * 60000;       // extra readings are asked for again this often
  let data = null, error = null, settings = {}, offered = '', watchedAt = 0, watchedKey = '';
  let history = {in: [], out: []}, sampledAt = 0;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const svg = (tag, attrs) => {
    const node = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
    return node;
  };
  const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  const show = (node, on) => { if (node.hidden === on) node.hidden = !on; };

  // A ring gauge: a percentage, its label and an optional detail.
  function ring(label, percent, detail, tone) {
    const box = el('div', 'ring');
    box.dataset.tone = tone;
    const r = 42, c = 2 * Math.PI * r, p = percent === null ? 0 : percent;
    const g = svg('svg', {viewBox: '0 0 100 100', 'aria-hidden': 'true'});
    g.append(svg('circle', {class: 'track', cx: 50, cy: 50, r}), svg('circle', {class: 'fill', cx: 50, cy: 50, r, 'stroke-dasharray': (p / 100 * c).toFixed(1) + ' ' + c.toFixed(1), transform: 'rotate(-90 50 50)'}));
    const value = el('b', 'ring-value', percent === null ? '—' : Math.round(percent) + '%');
    const face = el('div', 'ring-face');
    face.append(g, value);
    box.append(face, el('span', 'ring-label', label));
    if (detail) box.append(el('small', 'ring-detail', detail));
    box.setAttribute('aria-label', label + ' ' + (percent === null ? 'unknown' : Math.round(percent) + ' percent') + (detail ? ', ' + detail : ''));
    return box;
  }

  // A segmented meter, as on the Proxmox node cards.
  function meter(label, percent, detail, tone) {
    const row = el('div', 'meter');
    row.dataset.tone = tone;
    const head = el('div', 'meter-head');
    head.append(el('span', '', label), el('b', '', (percent === null ? '—' : Math.round(percent) + '%') + (detail ? ' · ' + detail : '')));
    const bar = el('div', 'segments');
    const lit = percent === null ? 0 : Math.round(percent / 5);
    for (let i = 0; i < 20; i++) bar.append(el('i', i < lit ? 'on' : ''));
    bar.setAttribute('aria-hidden', 'true');
    row.append(head, bar);
    return row;
  }

  function tile(label, value) {
    const box = el('div', 'tile');
    box.append(el('span', 'tile-label', label), el('b', 'tile-value', value));
    return box;
  }

  // ---- Drawing ------------------------------------------------------------------------

  function draw() {
    const main = $('main');
    const devices = data?.devices || [];
    const many = devices.length > 1;
    main.dataset.devices = many ? 'many' : 'one';
    const first = devices[0];
    const anyReading = devices.some(d => d.interfaces?.length || d.kind);
    const status = first ? M.status(first) : {kind: 'loading', word: 'Connecting'};
    main.dataset.state = !data ? 'loading' : anyReading ? 'ready' : status.kind === 'error' ? 'error' : 'loading';

    // Header: the device's name (or how many), its address and version, and status.
    set($('title'), many ? devices.length + ' devices' : first ? D.displayName(first.name) || first.name : '');
    set($('meta'), many ? devices.filter(d => d.state === 'ok').length + ' answering' : first ? [first.host, first.version === 'v3' ? 'SNMPv3' : 'SNMP v2c', M.uptime(first.uptime)].filter(Boolean).join(' · ') : '');
    const worst = many ? (devices.some(d => d.state === 'error') ? {kind: 'error', word: devices.filter(d => d.state === 'error').length + ' offline'} : devices.some(d => d.stale) ? {kind: 'stale', word: 'Stale'} : {kind: 'live', word: 'Live'}) : status;
    $('status').dataset.kind = worst.kind;
    set($('statusWord'), worst.word);

    show($('loading'), main.dataset.state === 'loading');
    show($('failed'), main.dataset.state === 'error');
    if (main.dataset.state === 'error') set($('failedText'), first?.error || error || 'The device didn’t answer.');

    const chosen = settings.interfaces;
    const shown = devices.map(d => ({device: d, interfaces: M.interfaces(d, chosen, many), profile: M.profile(d, settings.profile)}));
    const noneChosen = Array.isArray(chosen) && !chosen.length;
    show($('empty'), main.dataset.state === 'ready' && noneChosen && shown.every(s => s.profile === 'switch' || s.profile === 'host'));
    show($('stage'), main.dataset.state === 'ready' && $('empty').hidden);
    if ($('stage').hidden) return;

    const total = shown.reduce((t, s) => { const x = M.traffic(s.interfaces); return {in: t.in + x.in, out: t.out + x.out, known: t.known || x.known}; }, {in: 0, out: 0, known: false});
    sample(total);
    drawHero(shown, total, many);
    drawChart();
    if (many) {
      drawDevices(shown);
    } else {
      drawGauges(shown[0]);
      drawPorts(shown[0]);
    }
  }

  function sample(total) {
    if (!data || data.at === sampledAt || !total.known) return;
    sampledAt = data.at;
    history = {in: M.push(history.in, data.at, total.in, KEEP), out: M.push(history.out, data.at, total.out, KEEP)};
  }

  function drawHero(shown, total, many) {
    const one = shown[0];
    let label = 'Traffic', value = '—', unit = '', sub = '';
    if (!many && one.profile === 'ups' && one.device.ups) {
      const u = one.device.ups;
      label = u.onBattery ? 'On battery' : 'Battery';
      value = u.charge === null ? '—' : String(Math.round(u.charge)); unit = '%';
      sub = [u.minutes !== null ? u.minutes + ' min left' : '', u.load !== null ? 'Load ' + u.load + '%' : '', u.battery !== 'normal' ? u.battery : ''].filter(Boolean).join(' · ');
    } else if (!many && one.profile === 'printer' && one.device.supplies?.length) {
      const known = one.device.supplies.filter(s => s.level !== null).sort((a, b) => a.level - b.level);
      const low = known[0];
      label = low ? low.name : 'Supplies';
      value = low ? String(Math.round(low.level * 100)) : '—'; unit = low ? '%' : '';
      sub = low ? 'Lowest of ' + one.device.supplies.length + ' supplies' : 'Levels not reported';
    } else {
      const b = M.bits(total.known ? total.in + total.out : null);
      value = b.value; unit = b.unit;
      sub = total.known ? '↓ ' + M.bitsText(total.in) + ' in · ↑ ' + M.bitsText(total.out) + ' out' : 'Measuring…';
      label = many ? 'Traffic, all devices' : shown[0].interfaces.length === 1 ? shown[0].interfaces[0].name : 'Traffic';
    }
    set($('heroLabel'), label);
    set($('heroValue'), value);
    set($('heroUnit'), unit);
    set($('heroSub'), sub);
  }

  function drawChart() {
    const values = [...history.in.map(s => s.value), ...history.out.map(s => s.value)];
    const top = Math.max(1, ...values);
    $('lineIn').setAttribute('d', M.path(history.in.map(s => s.value), 600, 196, top));
    $('lineOut').setAttribute('d', M.path(history.out.map(s => s.value), 600, 196, top));
    set($('axisTop'), M.bitsText(top));
  }

  function drawGauges({device, profile}) {
    const list = [];
    if (profile === 'ups' && device.ups) {
      list.push(ring('Charge', device.ups.charge, device.ups.minutes !== null ? device.ups.minutes + ' min' : '', 'teal'));
      list.push(ring('Load', device.ups.load, '', 'orange'));
    } else if (profile === 'printer') {
      for (const s of (device.supplies || []).slice(0, 4)) list.push(ring(s.name, s.level === null ? null : s.level * 100, s.some ? 'Some left' : '', 'teal'));
    } else {
      if (device.cpu) list.push(ring('CPU', device.cpu.average, device.cpu.cores.length + (device.cpu.cores.length === 1 ? ' core' : ' cores'), 'orange'));
      if (device.memory) list.push(ring('Memory', M.percent(device.memory.used, device.memory.total), M.bytes(device.memory.used) + ' / ' + M.bytes(device.memory.total), 'teal'));
      const disks = [...(device.storage || [])].sort((a, b) => (a.name === '/' ? -1 : b.name === '/' ? 1 : b.total - a.total));
      for (const disk of disks.slice(0, device.cpu ? 2 : 3)) list.push(ring(disk.name, M.percent(disk.used, disk.total), M.bytes(disk.used) + ' / ' + M.bytes(disk.total), 'green'));
      if (!device.cpu && !device.memory) {
        const ports = device.interfaces || [];
        list.push(ring('Ports up', M.percent(ports.filter(p => p.up).length, ports.length), ports.filter(p => p.up).length + ' / ' + ports.length, 'green'));
      }
    }
    const tiles = el('div', 'tiles');
    if (device.load) tiles.append(tile('Load', device.load.map(n => n.toFixed(2)).join('  ')));
    for (const spec of M.custom(settings.custom)) tiles.append(tile(spec.label, M.customValue(spec, device.custom?.[spec.oid])));
    const rings = el('div', 'rings');
    rings.append(...list);
    $('gauges').replaceChildren(rings, ...(tiles.childElementCount ? [tiles] : []));
    show($('gauges'), list.length + tiles.childElementCount > 0);
  }

  function drawPorts({device, interfaces}) {
    set($('portsTitle'), 'Interfaces');
    set($('portsCount'), interfaces.length + ' of ' + (device.interfaces || []).length);
    const rows = interfaces.slice(0, 24).map(i => {
      const row = el('li', 'port');
      row.dataset.up = String(i.up);
      const name = el('div', 'port-name');
      name.append(el('span', 'dot'), el('b', '', i.name));
      if (i.alias) name.append(el('small', '', i.alias));
      row.append(name, el('span', 'port-in', '↓ ' + M.bitsText(i.inBps)), el('span', 'port-out', '↑ ' + M.bitsText(i.outBps)));
      row.setAttribute('aria-label', i.name + (i.up ? '' : ', down') + ', in ' + M.bitsText(i.inBps) + ', out ' + M.bitsText(i.outBps));
      return row;
    });
    $('portList').replaceChildren(...rows);
    show($('ports'), rows.length > 0);
  }

  function drawDevices(shown) {
    const cards = shown.map(({device, interfaces}) => {
      const card = el('article', 'dl-panel device');
      const head = el('header', 'device-head');
      const s = M.status(device);
      const status = el('span', 'status');
      status.dataset.kind = s.kind;
      status.append(el('span', 'dot'), el('span', '', s.word));
      head.append(el('b', 'device-name', device.label || device.name), status);
      card.append(head);
      if (device.cpu) card.append(meter('CPU', device.cpu.average, device.cpu.cores.length + ' cores', 'orange'));
      if (device.memory) card.append(meter('Memory', M.percent(device.memory.used, device.memory.total), M.bytes(device.memory.total), 'teal'));
      if (device.ups) card.append(meter('Battery', device.ups.charge, device.ups.minutes !== null ? device.ups.minutes + ' min' : '', 'teal'));
      const t = M.traffic(interfaces);
      const foot = el('footer', 'device-foot');
      foot.append(el('span', '', t.known ? '↓ ' + M.bitsText(t.in) + '  ↑ ' + M.bitsText(t.out) : interfaces.length + ' interfaces'), el('span', '', M.uptime(device.uptime)));
      card.append(foot);
      return card;
    });
    $('devices').replaceChildren(...cards);
  }

  // ---- Settings, extra readings and the clock ------------------------------------------

  function offerInterfaces() {
    const choices = M.interfaceChoices(data?.devices || []);
    const key = JSON.stringify(choices);
    if (!choices.length || key === offered) return;
    offered = key;
    D.settings.offer('interfaces', choices).catch(() => { offered = ''; });
  }

  function watchCustom() {
    const oids = M.custom(settings.custom).map(s => s.oid);
    const key = oids.join(',');
    if (!oids.length || (key === watchedKey && Date.now() - watchedAt < WATCH_EVERY)) return;
    watchedKey = key;
    watchedAt = Date.now();
    D.command('watch', {oids}).catch(() => { watchedAt = 0; });
  }

  function tick() {
    const now = new Date();
    set($('clock'), now.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}));
    watchCustom();
  }

  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.hasAttribute('data-settings')) D.settings.open();
    if (target.hasAttribute('data-retry')) {
      target.disabled = true;
      D.command('refresh', {}).catch(() => {}).finally(() => { target.disabled = false; });
    }
  });

  D.subscribe(state => {
    settings = state.settings || {};
    watchCustom();
    draw();
  });
  D.onData(({data: next, error: failure}) => {
    data = next || data;
    error = failure;
    offerInterfaces();
    draw();
  });
  D.settings.onRefresh?.(() => { offered = ''; offerInterfaces(); });
  tick();
  setInterval(tick, 15000);
})();
