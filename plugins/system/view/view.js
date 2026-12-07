// System view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads Host Helper every second and emits one object;
// model.js turns it into readings, and this file draws them. Every node is built once and
// only its text, classes and sizes change with each reading.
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
  let snapshot = null, stopped = '', show = 'all';

  // A big number with its unit, as two nodes.
  function reading(node, r) {
    set(node.querySelector('b'), r.number);
    set(node.querySelector('small'), r.unit);
    node.setAttribute('aria-label', M.text(r));
  }
  // A row of 30 segments lit up to a percentage.
  function segments(node) {
    for (let i = 0; i < 30; i++) node.append(document.createElement('i'));
    return (p, warn = false) => {
      const lit = M.finite(p) ? Math.round(30 * M.clamp(p) / 100) : 0;
      node.classList.toggle('warn', warn);
      [...node.children].forEach((s, i) => s.classList.toggle('on', i < lit));
    };
  }
  const cpuSeg = segments(el('cpu-seg')), memSeg = segments(el('memory-seg')), swapSeg = segments(el('swap-seg')), diskSeg = segments(el('disk-seg'));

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

  // Volumes: up to four wells, the startup volume first.
  let slotKeys = '';
  function drawSlots(volumes) {
    const shown = volumes.slice(0, 4), keys = shown.map(v => v.key).join('|'), box = el('slots');
    if (keys !== slotKeys) {
      slotKeys = keys;
      box.replaceChildren(...shown.map(() => {
        const s = make('div', 'slot'), well = make('div', 'well');
        well.append(make('i'), make('b'));
        s.append(well, make('span', 'name'), make('small'));
        return s;
      }));
    }
    shown.forEach((v, i) => {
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

  function measure() {
    const scale = Number.parseFloat(getComputedStyle(root).getPropertyValue('--dl-scale')) || 1;
    const layout = M.layoutFor(window.innerWidth, window.innerHeight, scale, show);
    if (root.dataset.layout !== layout) root.dataset.layout = layout;
    const panels = M.panelsFor(show);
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

  function render() {
    const now = Date.now(), s = M.status(snapshot, now), sys = snapshot?.system, live = snapshot?.live, history = snapshot?.history || [];
    document.body.dataset.live = String(s.kind === 'live');
    set(el('signal'), stopped ? 'Stopped' : s.signal);
    set(el('stamp'), snapshot?.sampleAt ? new Date(snapshot.sampleAt).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit', second: '2-digit'}) : '');
    const notice = stopped || s.notice;
    el('notice').hidden = !notice;
    set(el('notice-text'), notice);
    set(el('notice-action'), s.fix ? 'Check connection' : 'Retry');
    el('notice-action').dataset.fix = String(s.fix);
    const name = D.displayName(sys?.hostName) || sys?.hostName || 'Machine';
    set(el('host'), name);
    document.title = name + ' · System';
    set(el('machine'), M.machine(sys, now));

    // CPU.
    reading(el('cpu-big'), M.percent(live?.cpu));
    cpuSeg(live?.cpu, live?.cpu > 90);
    const cores = sys?.cpu?.logicalCores ?? (live?.cores?.length || null);
    set(el('cpu-cores'), cores ? cores + ' cores' : '');
    set(el('cpu-peak'), 'peak ' + M.text(M.percent(M.peak(history, 'cpu'))));
    set(el('cpu-note'), live?.load?.one != null ? 'load ' + live.load.one.toFixed(2) : '');
    drawHeat(snapshot?.cores);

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

    // Disks.
    const volumes = M.volumes(snapshot?.disks), first = volumes[0] || null;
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

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    render();
  }
  el('notice-action').onclick = () => (el('notice-action').dataset.fix === 'true' ? D.settings.open() : retry());
  let resizeTimer = 0;
  new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { measure(); render(); }, 60); }).observe(root);

  D.subscribe(state => {
    // Dashledge's highlight (General, or this placement's own) is the CPU colour; its text colour is the ink.
    const theme = state?.theme;
    if (theme?.accent && CSS.supports('color', theme.accent)) root.style.setProperty('--sy-accent', theme.accent);
    if (theme?.primary && CSS.supports('color', theme.primary)) root.style.setProperty('--sy-ink', theme.primary);
    show = state?.settings?.show || 'all';
    measure(); render();
  });
  D.onData(({data, error}) => {
    stopped = error ? String(error) : '';
    if (data && typeof data === 'object' && 'history' in data) snapshot = data;
    render();
  });
  // Keep Live and Stale true while nothing new arrives.
  setInterval(render, 5000);
  measure();
  render();
})();
