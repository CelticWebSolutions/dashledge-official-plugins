// System view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads each Host Helper and emits one object with every
// machine; model.js turns it into readings, and this file draws them. One machine gets the
// full board of panels; several get a card each. Every node is built once and only its
// text, classes and sizes change with each reading.
(() => {
  const M = window.SystemModel, D = window.Dashledge;
  const el = id => document.getElementById(id);
  const root = document.documentElement;
  const NS = 'http://www.w3.org/2000/svg';
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const svg = (tag, attrs, parent) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); parent?.append(n); return n; };
  const set = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  const attr = (node, name, value) => { value = String(value); if (node.getAttribute(name) !== value) node.setAttribute(name, value); };
  const cls = (node, value) => { if (node.getAttribute('class') !== value) node.setAttribute('class', value); };
  let snapshot = null, stopped = '', show = 'all', picked = [], shown = [], offered = '', watchedKey = '', watchedAt = 0;

  // A big number with its unit, as two nodes.
  function reading(node, r) {
    set(node.querySelector('b'), r.number);
    set(node.querySelector('small'), r.unit);
    node.setAttribute('aria-label', M.text(r));
  }
  // A row of segments lit up to a percentage.
  function segments(node, count = 30) {
    for (let i = 0; i < count; i++) node.append(document.createElement('i'));
    return (p, warn = false) => {
      const lit = M.finite(p) ? Math.round(count * M.clamp(p) / 100) : 0;
      node.classList.toggle('warn', warn);
      [...node.children].forEach((s, i) => s.classList.toggle('on', i < lit));
    };
  }
  const cpuSeg = segments(el('cpu-seg')), memSeg = segments(el('memory-seg')), swapSeg = segments(el('swap-seg')), diskSeg = segments(el('disk-seg'));
  const gpuSeg = segments(el('gpu-seg')), gpuMemSeg = segments(el('gpu-mem-seg')), tempSeg = segments(el('temp-seg'));

  // Cores heatmap: rows of cores, 30 columns of three seconds each.
  let heatRows = -1, heatCells = [];
  function drawHeat(columns) {
    const {rows, cells} = M.heat(columns, 30), box = el('heat');
    if (rows !== heatRows) {
      heatRows = rows; heatCells = [];
      box.replaceChildren();
      attr(box, 'viewBox', '0 0 30 ' + Math.max(1, rows));
      el('heat-labels').replaceChildren(...Array.from({length: rows}, (_, i) => make('span', '', String(i + 1))));
      box.parentElement.classList.toggle('many', rows > 12);
      for (let y = 0; y < rows; y++) heatCells.push(Array.from({length: 30}, (_, x) => svg('rect', {x: x + .08, y: y + .1, width: .84, height: .8}, box)));
    }
    for (let y = 0; y < rows; y++) for (let x = 0; x < 30; x++) {
      const step = cells[x][y];
      cls(heatCells[y][x], step === null ? '' : 'h' + step);
    }
  }

  // Traffic: 45 bars of two seconds each, download above the line and upload below.
  const mirror = el('mirror'), up = [], down = [];
  for (let i = 0; i < 45; i++) {
    up.push(svg('rect', {x: i + .12, width: .76, y: 50, height: 0, class: 'rx'}, mirror));
    down.push(svg('rect', {x: i + .12, width: .76, y: 51.5, height: 0, class: 'tx'}, mirror));
  }
  function drawMirror(history) {
    const rx = M.buckets(history, 'rx', 45), tx = M.buckets(history, 'tx', 45);
    const mr = Math.max(1, ...rx.filter(M.finite)), mt = Math.max(1, ...tx.filter(M.finite));
    rx.forEach((v, i) => { const h = M.finite(v) ? Math.max(.6, v / mr * 47) : 0; attr(up[i], 'y', (48.5 - h).toFixed(2)); attr(up[i], 'height', h.toFixed(2)); });
    tx.forEach((v, i) => { const h = M.finite(v) ? Math.max(.6, v / mt * 47) : 0; attr(down[i], 'height', h.toFixed(2)); });
  }
  // GPU load: 45 bars on a 0–100 scale.
  const gpuBars = Array.from({length: 45}, (_, i) => svg('rect', {x: i + .12, width: .76, y: 100, height: 0}, el('gpu-chart')));
  function drawGpuChart(history) {
    M.buckets(history, 'gpu', 45).forEach((v, i) => {
      const h = M.finite(v) ? Math.max(1.2, M.clamp(v)) : 0;
      attr(gpuBars[i], 'y', (100 - h).toFixed(2)); attr(gpuBars[i], 'height', h.toFixed(2));
    });
  }

  // Volumes: up to four wells, the startup volume first.
  let slotKeys = '';
  function drawSlots(volumes) {
    const shownVolumes = volumes.slice(0, 4), keys = shownVolumes.map(v => v.key).join('|'), box = el('slots');
    if (keys !== slotKeys) {
      slotKeys = keys;
      box.replaceChildren(...shownVolumes.map(() => {
        const s = make('div', 'slot'), well = make('div', 'well');
        well.append(make('i'), make('b'));
        s.append(well, make('span', 'name'), make('small'));
        return s;
      }));
    }
    shownVolumes.forEach((v, i) => {
      const s = box.children[i], [fill, pct] = s.firstChild.children;
      fill.style.height = (v.pct ?? 0) + '%';
      s.classList.toggle('warn', v.pct > 90);
      s.classList.toggle('full', v.pct > 82);
      set(pct, M.text(M.percent(v.pct)));
      set(s.children[1], v.name);
      set(s.children[2], M.text(M.bytes(v.total)));
      s.title = v.mount + ' · ' + M.text(M.bytes(v.free)) + ' free';
    });
  }

  // A list of rows rebuilt only when its keys change: [{key, label, value, bar?, warn?}].
  function rows(box, list) {
    const keys = list.map(r => r.key).join('|');
    if (box.dataset.keys !== keys) {
      box.dataset.keys = keys;
      box.replaceChildren(...list.map(r => {
        const row = make('div', 'row');
        const bar = make('span', 'bar'); bar.append(make('i'));
        row.append(make('dt'), bar, make('dd'));
        row.classList.toggle('nobar', r.bar === undefined);
        return row;
      }));
    }
    list.forEach((r, i) => {
      const row = box.children[i];
      set(row.children[0], r.label);
      set(row.children[2], r.value);
      row.title = r.title || '';
      row.classList.toggle('warn', Boolean(r.warn));
      if (r.bar !== undefined) row.children[1].firstChild.style.width = (M.finite(r.bar) ? M.clamp(r.bar) : 0) + '%';
    });
  }

  function measure() {
    const scale = Number.parseFloat(getComputedStyle(root).getPropertyValue('--dl-scale')) || 1;
    const fleet = shown.length > 1;
    root.dataset.mode = fleet ? 'fleet' : 'one';
    el('panels').hidden = fleet;
    el('fleet').hidden = !fleet;
    const layout = M.layoutFor(window.innerWidth, window.innerHeight, scale, show);
    if (root.dataset.layout !== layout) root.dataset.layout = layout;
    if (fleet) return measureFleet(scale);
    const m = shown[0];
    const {panels, cols} = M.panelsFor(show, layout, M.available(m), window.innerWidth, scale);
    el('panels').style.setProperty('--sy-cols', cols);
    for (const p of document.querySelectorAll('.panel')) p.hidden = !panels.includes(p.dataset.panel);
  }
  // Leave out a panel's chart, then its side figures, when they can't show whole.
  function fit() {
    for (const p of document.querySelectorAll('.panel')) {
      if (p.hidden) continue;
      delete p.dataset.room;
      const over = () => p.scrollHeight > p.clientHeight + 1 || [...p.querySelectorAll('.more')].some(m => m.offsetParent && m.clientHeight < 24);
      if (over()) p.dataset.room = 'short';
      if (over()) p.dataset.room = 'bare';
    }
  }

  // ---- One machine: the board of panels. ----
  function renderOne(m, now) {
    const s = M.status(m ? {...m, connected: snapshot?.connected} : snapshot, now), sys = m?.system, live = m?.live, history = m?.history || [];
    document.body.dataset.live = String(s.kind === 'live');
    set(el('signal'), stopped ? 'Stopped' : s.signal);
    set(el('stamp'), m?.sampleAt ? new Date(m.sampleAt).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit', second: '2-digit'}) : '');
    const notice = stopped || s.notice;
    el('notice').hidden = !notice;
    set(el('notice-text'), notice);
    set(el('notice-action'), s.fix ? 'Check connection' : 'Retry');
    el('notice-action').dataset.fix = String(s.fix);
    el('notice-action').dataset.machine = m?.id || '';
    const name = M.machineName(m, m && m === snapshot?.machines?.[0] ? D.displayName(m.name || sys?.hostName) : '');
    set(el('host'), name);
    document.title = name + ' · System';
    set(el('machine'), M.machine(sys, now));

    // CPU.
    reading(el('cpu-big'), M.percent(live?.cpu));
    cpuSeg(live?.cpu, live?.cpu > 90);
    const cores = sys?.cpu?.logicalCores ?? (live?.cores?.length || null);
    set(el('cpu-cores'), cores ? cores + ' cores' : '');
    set(el('cpu-peak'), 'peak ' + M.text(M.percent(M.peak(history, 'cpu'))));
    const temp = M.cpuTemp(m);
    set(el('cpu-note'), [M.finite(temp) ? M.text(M.celsius(temp)) : '', live?.load?.one != null ? 'load ' + live.load.one.toFixed(2) : ''].filter(Boolean).join(' · '));
    drawHeat(m?.cores);

    // Memory.
    const mem = M.memory(live?.memory);
    reading(el('memory-big'), M.gib(mem.used));
    set(el('memory-of'), mem.total ? 'of ' + M.text(M.gib(mem.total)) : '');
    set(el('memory-pct'), M.finite(mem.pct) ? M.text(M.percent(mem.pct)) + ' used' : '');
    memSeg(mem.pct, mem.pct > 92);
    set(el('memory-used'), M.text(M.gib(mem.used)));
    set(el('memory-available'), M.text(M.gib(mem.available)));
    set(el('swap-note'), mem.swapTotal ? M.text(M.gib(mem.swapUsed)) + ' of ' + M.text(M.gib(mem.swapTotal)) : 'none');
    swapSeg(mem.swapPct);

    // GPU.
    const g = M.gpu(m), ok = g.state === 'ok';
    el('gpu-empty').hidden = ok || !g.note;
    set(el('gpu-empty'), g.note);
    for (const n of el('gpu-empty').parentElement.querySelectorAll('.hero,.seg,.more')) n.classList.toggle('gone', !ok);
    set(el('gpu-name'), ok ? M.gpuModel(g.model) || 'Graphics' : 'Graphics');
    set(el('gpu-note'), ok ? [g.cores ? g.cores + ' cores' : '', g.count > 1 ? g.count + ' GPUs' : ''].filter(Boolean).join(' · ') : '');
    reading(el('gpu-big'), M.percent(g.load));
    gpuSeg(g.load, g.load > 95);
    set(el('gpu-temp'), M.finite(g.celsius) ? M.text(M.celsius(g.celsius)) : '');
    set(el('gpu-power'), M.finite(g.watts) ? M.text(M.watts(g.watts)) : '');
    set(el('gpu-mem'), ok && M.finite(g.memUsed) ? M.text(M.gib(g.memUsed)) + (g.memTotal ? ' of ' + M.text(M.gib(g.memTotal)) : '') + (g.shared ? ' · shared' : '') : '—');
    gpuMemSeg(g.memPct);
    drawGpuChart(history);
    rows(el('gpu-procs'), (g.processes || []).slice(0, 3).map((p, i) => ({key: i + ':' + p.name, label: p.name, value: M.finite(p.memoryBytes) ? M.text(M.gib(p.memoryBytes)) : ''})));

    // Sensors.
    const sn = M.sensors(m), sOk = sn.state === 'ok';
    el('sensors-empty').hidden = sOk || !sn.note;
    set(el('sensors-empty'), sn.note);
    for (const n of el('sensors-empty').parentElement.querySelectorAll('.hero,.seg,.more')) n.classList.toggle('gone', !sOk);
    const hero = sn.temps.find(t => t.kind === 'cpu') || sn.temps[0] || null;
    set(el('temp-name'), hero ? hero.label : sn.batteries?.length ? 'Battery' : 'Temperature');
    if (hero) reading(el('temp-big'), M.celsius(hero.celsius));
    else if (sn.batteries?.length) reading(el('temp-big'), M.percent(sn.batteries[0].percent));
    else reading(el('temp-big'), M.celsius(null));
    set(el('temp-sensor'), hero && hero.count > 1 ? 'hottest of ' + hero.count : '');
    set(el('temp-crit'), hero && hero.critical ? 'limit ' + M.text(M.celsius(hero.critical)) : '');
    const heroHeat = hero ? M.heatOf(hero) : sn.batteries?.[0]?.percent ?? null;
    tempSeg(heroHeat, hero ? heroHeat >= 90 : false);
    const sensorCount = m?.sensors?.temperatures?.length || 0;
    set(el('sensors-note'), sOk && sensorCount ? sensorCount + (sensorCount === 1 ? ' sensor' : ' sensors') : '');
    const list = sn.temps.filter(t => t !== hero).map(t => ({key: 't:' + t.kind, label: t.label, value: M.text(M.celsius(t.celsius)), bar: M.heatOf(t), warn: M.heatOf(t) >= 90, title: t.sensor}));
    if (sn.fans?.count) list.push({key: 'fans', label: sn.fans.count === 1 ? 'Fan' : 'Fans', value: M.text(M.rpm(sn.fans.fastest?.rpm)) + (sn.fans.count > 1 ? ' · ' + sn.fans.spinning + ' of ' + sn.fans.count + ' on' : ''),
      bar: M.finite(sn.fans.fastest?.maxRpm) && sn.fans.fastest.maxRpm > 0 ? 100 * sn.fans.fastest.rpm / sn.fans.fastest.maxRpm : undefined, title: sn.fans.fastest?.label || ''});
    for (const [i, p] of (sn.power || []).slice(0, 2).entries()) list.push({key: 'p:' + i + p.label, label: (p.kind === 'other' ? '' : (p.kind === 'cpu' || p.kind === 'gpu' ? p.kind.toUpperCase() : p.kind[0].toUpperCase() + p.kind.slice(1)) + ' ') + 'power', value: M.text(M.watts(p.watts)), title: p.label || ''});
    for (const [i, b] of (sn.batteries || []).entries()) if (hero || i > 0) list.push({key: 'b:' + i, label: sn.batteries.length > 1 ? (b.label || 'Battery') + ' charge' : 'Charge', value: M.battery(b), bar: b.percent, warn: b.percent < 15 && b.charging !== true && b.pluggedIn !== true});
    rows(el('sensor-rows'), list);

    // Disks.
    const volumes = M.volumes(m?.disks), first = volumes[0] || null;
    set(el('disk-name'), first ? first.name : 'No volumes');
    const free = M.bytes(first?.free);
    reading(el('disk-big'), {number: free.number, unit: free.unit + ' free'});
    set(el('disk-of'), first ? 'of ' + M.text(M.bytes(first.total)) : '');
    set(el('disk-pct'), first && M.finite(first.pct) ? M.text(M.percent(first.pct)) + ' used' : '');
    diskSeg(first?.pct, first?.pct > 90);
    set(el('disk-io'), live ? 'Read ' + M.text(M.rate(live.read)) + ' · Write ' + M.text(M.rate(live.write)) : '');
    set(el('disks-note'), volumes.length === 1 ? '1 volume' : volumes.length + ' volumes');
    set(el('volume-count'), volumes.length > 4 ? '4 of ' + volumes.length : '');
    drawSlots(volumes);

    // Network.
    reading(el('rx'), M.rate(live?.rx));
    reading(el('tx'), M.rate(live?.tx));
    set(el('rx-peak'), 'peak ↓ ' + M.text(M.rate(M.peak(history, 'rx'))));
    set(el('tx-peak'), 'peak ↑ ' + M.text(M.rate(M.peak(history, 'tx'))));
    set(el('network-note'), live && live.rx === null ? 'no interfaces' : '');
    drawMirror(history);

    fit();
  }

  // ---- Several machines: a card each. ----
  // A card's readings, in the order they give way when the card is small.
  const CELLS = [
    {id: 'cpu', label: 'CPU', seg: true},
    {id: 'memory', label: 'Memory', seg: true},
    {id: 'gpu', label: 'GPU', seg: true},
    {id: 'temp', label: 'CPU temp'},
    {id: 'disk', label: 'Disk free', seg: true},
    {id: 'net', label: 'Network'},
  ];
  const cards = new Map();
  function card(id) {
    if (cards.has(id)) return cards.get(id);
    const node = make('article', 'card'), head = make('div', 'card-head');
    const title = make('h2'), detail = make('em'), sig = make('b', 'sig');
    head.append(title, detail, sig);
    const grid = make('div', 'cells'), parts = {};
    for (const c of CELLS) {
      const cell = make('div', 'cell'), value = make('span', 'val');
      cell.dataset.cell = c.id;
      value.append(make('b'), make('small'));
      cell.append(make('small', 'lab', c.label), value);
      parts[c.id] = {cell, value, seg: c.seg ? segments(cell.appendChild(make('div', 'seg mini')), 16) : null};
      grid.append(cell);
    }
    const note = make('div', 'card-note'), text = make('p'), button = make('button', 'dl-button', 'Retry');
    button.type = 'button';
    button.onclick = () => (button.dataset.fix === 'true' ? D.settings.open() : retry(id));
    note.append(text, button);
    node.append(head, grid, note);
    const c = {node, title, detail, sig, parts, note, text, button};
    cards.set(id, c);
    return c;
  }
  function measureFleet(scale) {
    const box = el('fleet'), rect = box.getBoundingClientRect();
    const {cols, rows: r, shown: n} = M.fleetFor(rect.width || window.innerWidth, rect.height || window.innerHeight * .8, scale, shown.length);
    box.style.setProperty('--sy-cols', cols);
    box.style.setProperty('--sy-rows', r);
    box.dataset.shown = String(n);
  }
  function renderFleet(now) {
    const box = el('fleet'), n = Number(box.dataset.shown) || shown.length, visible = shown.slice(0, n);
    const states = shown.map(m => M.status(m, now));
    const live = states.filter(s => s.kind === 'live').length, down = shown.filter(m => m.error).length;
    document.body.dataset.live = String(live === shown.length);
    set(el('signal'), stopped ? 'Stopped' : live === shown.length ? 'Live' : down ? down + ' offline' : states.some(s => s.kind === 'stale') ? 'Stale' : 'Connecting');
    set(el('stamp'), '');
    set(el('host'), (n < shown.length ? n + ' of ' : '') + shown.length + ' machines');
    set(el('machine'), n < shown.length ? 'A larger section shows them all' : '');
    document.title = shown.length + ' machines · System';
    el('notice').hidden = !stopped;
    set(el('notice-text'), stopped);
    set(el('notice-action'), 'Retry');
    el('notice-action').dataset.fix = 'false';
    el('notice-action').dataset.machine = '';

    const keep = new Set(visible.map(m => m.id));
    for (const [id, c] of cards) if (!keep.has(id)) { c.node.remove(); cards.delete(id); }
    visible.forEach((m, i) => {
      const c = card(m.id), s = states[i], first = m === snapshot?.machines?.[0];
      if (box.children[i] !== c.node) box.insertBefore(c.node, box.children[i] || null);
      set(c.title, M.machineName(m, first ? D.displayName(m.name || m.system?.hostName) : ''));
      set(c.detail, [m.system?.os?.longVersion, m.system?.cpu?.brand].filter(Boolean).join(' · '));
      set(c.sig, s.signal);
      c.node.dataset.state = s.kind;
      // Nothing read yet: no grid of dashes, only why (or Connecting).
      c.node.dataset.empty = String(!m.live);
      const live = m.live, mem = M.memory(live?.memory), g = M.gpu(m), vol = M.volumes(m.disks)[0], temp = M.cpuTemp(m);
      const put = (id, r, pct, warn) => { const p = c.parts[id]; set(p.value.firstChild, r.number); set(p.value.lastChild, r.unit); p.seg?.(pct, warn); };
      put('cpu', M.percent(live?.cpu), live?.cpu, live?.cpu > 90);
      put('memory', M.percent(mem.pct), mem.pct, mem.pct > 92);
      c.parts.gpu.cell.classList.toggle('gone', g.state !== 'ok');
      put('gpu', M.percent(g.load), g.load, g.load > 95);
      c.parts.temp.cell.classList.toggle('gone', !M.finite(temp));
      put('temp', M.celsius(temp));
      const free = M.bytes(vol?.free);
      put('disk', free, vol?.pct, vol?.pct > 90);
      c.parts.disk.cell.classList.toggle('gone', !vol);
      set(c.parts.net.value.firstChild, '↓ ' + M.text(M.rate(live?.rx)));
      set(c.parts.net.value.lastChild, '↑ ' + M.text(M.rate(live?.tx)));
      c.parts.net.cell.classList.toggle('gone', live && live.rx === null);
      c.note.hidden = !s.notice;
      set(c.text, s.notice);
      set(c.button, s.fix ? 'Check connection' : 'Retry');
      c.button.dataset.fix = String(s.fix);
    });
    fitCards();
  }
  // Lay a card's readings out in one row when the card is wide, else in two rows. Then leave
  // out its last readings, then its detail line, until the rest fit whole.
  function fitCards() {
    for (const c of cards.values()) {
      const cells = [...c.node.querySelectorAll('.cell')];
      cells.forEach(x => x.classList.remove('cut'));
      c.node.classList.remove('bare');
      const lay = () => {
        const n = cells.filter(x => !x.classList.contains('gone') && !x.classList.contains('cut')).length || 1;
        const wide = c.node.clientWidth / Math.max(1, c.node.clientHeight) > 2.6;
        c.node.style.setProperty('--sy-cells', wide ? n : Math.ceil(n / 2));
      };
      lay();
      const over = () => c.node.scrollHeight > c.node.clientHeight + 1
        || cells.some(x => x.offsetParent && (x.scrollHeight > x.clientHeight + 1 || x.querySelector('.val').scrollWidth > x.querySelector('.val').clientWidth + 1));
      for (let i = cells.length - 1; i > 0 && over(); i--) if (!cells[i].classList.contains('gone')) { cells[i].classList.add('cut'); lay(); }
      if (over()) c.node.classList.add('bare');
    }
  }

  // The machines this placement shows, the setting's offer, and what the connector reads.
  function choose() {
    const machines = snapshot?.machines || [];
    shown = M.chosen(machines, picked);
    const offer = M.offers(machines), key = JSON.stringify(offer);
    if (machines.length && key !== offered && D.settings?.offer) {
      offered = key;
      D.settings.offer('machines', offer).catch(() => { offered = ''; });
    }
    const ids = shown.map(m => m.id), wkey = ids.join('|');
    if (ids.length && (wkey !== watchedKey || Date.now() - watchedAt > 20_000)) {
      watchedKey = wkey; watchedAt = Date.now();
      D.command('watch', {machines: ids}).catch(() => { watchedKey = ''; });
    }
  }

  function render() {
    const now = Date.now();
    if (shown.length > 1) renderFleet(now); else renderOne(shown[0] || null, now);
  }

  async function retry(machine) {
    stopped = '';
    try { await D.command('refresh', machine ? {machine} : {}); } catch (error) { stopped = String(error?.message || error); }
    render();
  }
  el('notice-action').onclick = () => (el('notice-action').dataset.fix === 'true' ? D.settings.open() : retry(el('notice-action').dataset.machine || ''));
  let resizeTimer = 0;
  new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { measure(); render(); }, 60); }).observe(root);

  D.subscribe(state => {
    // Dashledge's highlight (General, or this placement's own) is the CPU colour; its text colour is the ink.
    const theme = state?.theme;
    if (theme?.accent && CSS.supports('color', theme.accent)) root.style.setProperty('--sy-accent', theme.accent);
    if (theme?.primary && CSS.supports('color', theme.primary)) root.style.setProperty('--sy-ink', theme.primary);
    show = state?.settings?.show || 'all';
    picked = Array.isArray(state?.settings?.machines) ? state.settings.machines : [];
    choose(); measure(); render();
  });
  D.onData(({data, error}) => {
    stopped = error ? String(error) : '';
    if (data && typeof data === 'object' && Array.isArray(data.machines)) {
      const before = shown.map(m => m.id).join('|') + '/' + shown.map(m => M.available(m).join()).join();
      snapshot = data;
      choose();
      // The panels a machine has can change as its readings arrive (a GPU appears).
      if (before !== shown.map(m => m.id).join('|') + '/' + shown.map(m => M.available(m).join()).join()) measure();
    }
    render();
  });
  // Keep Live and Stale true while nothing new arrives, and keep asking for the machines shown.
  setInterval(() => { choose(); render(); }, 5000);
  measure();
  render();
})();
