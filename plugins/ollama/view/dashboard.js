// The Dashboard look: one server at a time, laid out like Dashledge's oMLX widget but drawn in
// Ollama's black and white, and built only from what Ollama reports.
// - Memory: what is loaded now, split by model and by GPU and system memory, and an hour of it
//   as a stacked chart with the loads and unloads marked. The connector samples it each minute.
// - Resident models: each loaded model, whether it just served a request (Ollama restarts its
//   keep-alive timer on every request), and a ring counting down to its unload. Tap one for
//   Keep loaded and Stop.
// - Tiles: installed models, the largest context loaded, the last request, the version.
// view.js calls OllamaDashboard(helpers) once and then draw() on every update.
window.OllamaDashboard = function (h) {
  const M = window.OllamaModel;
  const {$, el, set, reconcile, actionButtons, words} = h;
  const SVG = 'http://www.w3.org/2000/svg';
  const svg = (tag, attrs = {}) => {
    const n = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
    return n;
  };
  let open = '';            // "server|model" whose actions show
  let chartKey = '';
  const ringMax = new Map(); // the longest time-left seen per model: the ring's full turn

  // ---- Small glyphs, the plugin's own drawings, for what a model does ------------------------------
  const GLYPHS = {
    chat: 'M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H11l-4 3.5V15h0.5A2.5 2.5 0 0 1 5 12.5z',
    vision: 'M2.75 12S6.25 5.75 12 5.75 21.25 12 21.25 12 17.75 18.25 12 18.25 2.75 12 2.75 12zM12 9.25a2.75 2.75 0 1 0 0 5.5 2.75 2.75 0 0 0 0-5.5z',
    embedding: 'M6 7.5a2 2 0 1 0 0-.01zM18 7.5a2 2 0 1 0 0-.01zM12 18a2 2 0 1 0 0-.01zM7.7 8.6 10.6 16M16.3 8.6 13.4 16M8 7.5h8',
    tools: 'M14.5 4.5a4 4 0 0 0-4.9 5.2L4.5 14.8a1.8 1.8 0 0 0 2.5 2.5l5.1-5.1a4 4 0 0 0 5.2-4.9l-2.4 2.4-2.2-.4-.4-2.2z',
    thinking: 'M12 3.75v3M12 17.25v3M3.75 12h3M17.25 12h3M6.2 6.2l2.1 2.1M15.7 15.7l2.1 2.1M6.2 17.8l2.1-2.1M15.7 8.3l2.1-2.1',
  };
  function glyphFor(caps) {
    if (caps.includes('embedding')) return 'embedding';
    if (caps.includes('vision')) return 'vision';
    if (caps.includes('thinking')) return 'thinking';
    if (caps.includes('tools')) return 'tools';
    return 'chat';
  }
  const KIND = {chat: 'Chat', vision: 'Vision', embedding: 'Embedding', tools: 'Tools', thinking: 'Thinking'};

  // ---- Memory ------------------------------------------------------------------------------------------
  function drawMemory(s, now, colors) {
    const running = s.running || [];
    const size = M.sum(running, 'size'), vram = M.sum(running, 'vram');
    const [num, unit] = running.length ? M.bytes(size).split(' ') : ['0', 'GB'];
    set($('dMemNum'), num);
    set($('dMemUnit'), unit);
    set($('dMemSub'), !running.length ? 'nothing loaded' : vram >= size ? 'loaded · all on the GPU' : !vram ? 'loaded · all in system memory'
      : 'loaded · ' + M.bytes(vram) + ' on GPU · ' + M.bytes(size - vram) + ' in memory');
    set($('dMemNote'), running.length ? running.length + (running.length === 1 ? ' model' : ' models') : '');
    $('dMemEmpty').hidden = true; // the reading itself says "nothing loaded"

    // The live chip: a request in the last 90 seconds, else how long ago the last one was.
    const busy = running.filter(m => M.isActive(m, now));
    const live = $('dLive');
    live.dataset.kind = busy.length ? 'active' : 'idle';
    set($('dLiveText'), busy.length ? (busy.length === 1 ? 'Active now' : busy.length + ' active') : s.lastActive ? 'Idle · last request ' + M.short(now - s.lastActive) + ' ago' : 'Idle');

    // The bar: one segment per model, its GPU part solid and its system-memory part faint.
    reconcile($('dStack'), running, m => m.name, () => {
      const seg = el('span', 'd-seg');
      seg.append(el('i', 'gpu'), el('i', 'cpu'));
      return seg;
    }, (seg, m) => {
      seg.style.flexGrow = String(Math.max(m.size, 1));
      seg.style.setProperty('--c', colors.get(m.name));
      const p = M.processor(m.size, m.vram);
      seg.querySelector('.gpu').style.flexGrow = String(p.gpu);
      seg.querySelector('.cpu').style.flexGrow = String(p.cpu);
    });
    $('dStack').hidden = !running.length;

    // The legend names every model of the hour; one unloaded since says so, faintly.
    const hour = [...colors.keys()].map(name => running.find(m => m.name === name) || {name, size: 0, gone: true});
    reconcile($('dLegend'), hour, m => m.name, () => {
      const li = el('li');
      li.append(el('i'), el('span', 'd-lname'), el('b', 'd-lsize'));
      return li;
    }, (li, m) => {
      li.style.setProperty('--c', colors.get(m.name));
      set(li.querySelector('.d-lname'), M.nameParts(m.name).base.split('/').pop() + (M.nameParts(m.name).tag ? ':' + M.nameParts(m.name).tag : ''));
      li.querySelector('.d-lname').title = m.name;
      set(li.querySelector('.d-lsize'), m.gone ? 'unloaded' : M.bytes(m.size));
      li.dataset.gone = String(Boolean(m.gone));
    });
    drawChart(s, now, colors);
  }

  // An hour of loaded memory, stacked by model, one step a minute, with the loads and unloads.
  function drawChart(s, now, colors) {
    const c = M.chart(s.history || [], s.events || [], now);
    $('dChart').hidden = !c.any;
    // Until a few minutes are in, there is no hour to draw yet: say so rather than draw a sliver.
    const quiet = c.max <= 1;
    const filling = c.samples < 4 || quiet;
    $('dPlot').dataset.filling = String(filling);
    set($('dFill'), c.samples < 4 ? 'The hour fills in as Dashledge watches: ' + c.samples + ' of 60 minutes so far.'
      : quiet ? 'Nothing was loaded in the last hour.' : '');
    set($('dPeak'), c.any && c.max > 1 ? 'peak ' + M.bytes(c.max) : '');
    const key = s.i + '|' + (s.history || []).map(x => x.t + ':' + x.m.length).slice(-3).join() + '|' + (s.events || []).length + '|' + [...colors.values()].join() + '|' + Math.floor(now / 60000);
    if (key === chartKey) return;
    chartKey = key;
    const root = $('dSvg');
    const W = 600, H = 100;
    root.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    const nodes = [];
    for (const y of [0.5, 0.25]) nodes.push(svg('line', {x1: 0, x2: W, y1: H * y, y2: H * y, class: 'd-grid'}));
    // Draw the bottom series last-to-first so the top of each band reads as its edge.
    for (const band of c.bands.slice().reverse()) {
      const color = colors.get(band.name) || 'currentColor';
      for (const run of band.runs) {
        let d = '', line = '';
        run.forEach(([i, , hi], k) => {
          const x0 = i / c.slots * W, x1 = (i + 1) / c.slots * W, y = H - hi / c.max * H * 0.92;
          d += (k ? 'L' : 'M') + x0.toFixed(1) + ' ' + y.toFixed(1) + 'L' + x1.toFixed(1) + ' ' + y.toFixed(1);
          line += (k ? 'L' : 'M') + x0.toFixed(1) + ' ' + y.toFixed(1) + 'L' + x1.toFixed(1) + ' ' + y.toFixed(1);
        });
        for (let k = run.length - 1; k >= 0; k--) {
          const [i, lo] = run[k];
          const y = H - lo / c.max * H * 0.92;
          d += 'L' + ((i + 1) / c.slots * W).toFixed(1) + ' ' + y.toFixed(1) + 'L' + (i / c.slots * W).toFixed(1) + ' ' + y.toFixed(1);
        }
        nodes.push(svg('path', {d: d + 'Z', class: 'd-area', fill: color}));
        nodes.push(svg('path', {d: line, class: 'd-line', stroke: color}));
      }
    }
    root.replaceChildren(...nodes);
    // Loads and unloads: a hairline each, and the latest few named, never over the edge.
    const marks = $('dMarks');
    const shown = c.marks.slice(-4);
    marks.replaceChildren(...c.marks.map(m => {
      const mark = el('span', 'd-mark ' + m.kind);
      mark.style.left = (m.x * 100).toFixed(2) + '%';
      mark.style.setProperty('--c', colors.get(m.name) || 'var(--ol-muted)');
      if (shown.includes(m)) {
        const label = el('span', 'd-mlabel', M.nameParts(m.name).base.split('/').pop() + (m.kind === 'load' ? ' loaded' : ' unloaded'));
        label.dataset.side = m.x > 0.6 ? 'left' : 'right';
        mark.append(label);
      }
      return mark;
    }));
    placeLabels();
  }

  // Name the latest loads and unloads that have room: a label that would touch a later one, or
  // pass the chart's edge, is left out. Measured, so it holds at every size.
  function placeLabels() {
    const plot = $('dPlot').getBoundingClientRect();
    if (!plot.width) return;
    const kept = [];
    for (const label of [...document.querySelectorAll('#dMarks .d-mlabel')].reverse()) {
      label.hidden = false;
      const r = label.getBoundingClientRect();
      const clash = r.left < plot.left - 0.5 || r.right > plot.right + 0.5 || kept.some(k => r.left < k.right + 8 && r.right > k.left - 8);
      label.hidden = clash;
      if (!clash) kept.push(r);
    }
  }

  // ---- Resident models -----------------------------------------------------------------------------
  function makeRow() {
    const li = el('li', 'd-row');
    const row = el('button', 'd-rowbtn');
    row.type = 'button';
    row.dataset.toggle = '';
    const ico = el('span', 'd-ico');
    const g = svg('svg', {viewBox: '0 0 24 24', 'aria-hidden': 'true'});
    g.append(svg('path'));
    ico.append(g);
    const main = el('span', 'd-rmain');
    const name = el('b', 'd-rname');
    name.append(el('span', 'base'), el('span', 'tag'));
    main.append(name, el('span', 'd-rsub'));
    const right = el('span', 'd-rright');
    const size = el('span', 'd-rsize');
    size.append(el('b'), el('small'));
    const ring = el('span', 'd-ring');
    const r = svg('svg', {viewBox: '0 0 36 36', 'aria-hidden': 'true'});
    r.append(svg('circle', {cx: 18, cy: 18, r: 15.5, class: 'd-rtrack'}), svg('circle', {cx: 18, cy: 18, r: 15.5, class: 'd-rfill', pathLength: 100}));
    ring.append(r, el('span', 'd-rtime'));
    right.append(size, ring);
    row.append(ico, main, right);
    const acts = el('div', 'd-acts');
    acts.append(el('span', 'd-akind'), el('span', 'c-actions'));
    li.append(row, acts);
    return li;
  }

  function fillRow(li, {s, m, caps, color}, now) {
    const key = s.i + '|' + m.name;
    const glyph = glyphFor(caps);
    li.style.setProperty('--c', color);
    li.querySelector('.d-ico path').setAttribute('d', GLYPHS[glyph]);
    li.querySelector('.d-ico').dataset.glyph = glyph;
    const parts = M.nameParts(m.name);
    set(li.querySelector('.d-rname .base'), parts.base);
    set(li.querySelector('.d-rname .tag'), parts.tag ? ':' + parts.tag : '');
    li.querySelector('.d-rname').title = m.name;
    const active = M.isActive(m, now);
    const p = M.processor(m.size, m.vram);
    const ctx = M.context(m.context);
    set(li.querySelector('.d-rsub'), [active ? 'Active' : KIND[glyph], p.label, ctx ? ctx + ' ctx' : ''].filter(Boolean).join(' · '));
    li.dataset.active = String(active);
    const [num, unit] = M.bytes(m.size).split(' ');
    set(li.querySelector('.d-rsize b'), num);
    set(li.querySelector('.d-rsize small'), unit);
    // The ring: time left over the longest time left seen (Ollama's default keep-alive is 5 min).
    const u = M.until(m.expires, now);
    const seen = Math.max(ringMax.get(key) || 300000, u.kind === 'counting' ? u.left : 0);
    ringMax.set(key, seen);
    const frac = u.kind === 'forever' ? 1 : u.kind === 'counting' ? u.left / seen : 0;
    li.querySelector('.d-rfill').setAttribute('stroke-dasharray', (frac * 100).toFixed(1) + ' 100');
    const time = li.querySelector('.d-rtime');
    time.dataset.expires = String(m.expires);
    time.dataset.ring = '';
    set(time, M.ringText(m.expires, now));
    li.dataset.until = u.kind;
    const isOpen = open === key;
    li.dataset.open = String(isOpen);
    li.querySelector('.d-rowbtn').dataset.key = key;
    li.querySelector('.d-rowbtn').setAttribute('aria-expanded', String(isOpen));
    li.querySelector('.d-rowbtn').setAttribute('aria-label', m.name + ', ' + M.bytes(m.size) + ', ' + (u.label || 'loaded') + '. Show actions');
    set(li.querySelector('.d-akind'), u.kind === 'forever' ? 'Kept loaded until you stop it' : u.label);
    actionButtons(li.querySelector('.c-actions'), s, m, words);
    li.querySelector('.d-acts').hidden = !isOpen;
  }

  function drawResident(s, now, colors) {
    const running = s.running || [];
    const caps = new Map((s.installed || []).map(m => [m.name, m.caps || []]));
    // Active first, then by size, so what is working right now is on top.
    const rows = running.slice().sort((a, b) => Number(M.isActive(b, now)) - Number(M.isActive(a, now)) || b.size - a.size)
      .map(m => ({s, m, caps: caps.get(m.name) || [], color: colors.get(m.name)}));
    reconcile($('dList'), rows, r => r.m.name, makeRow, (li, r) => fillRow(li, r, now));
    set($('dResCount'), running.length ? running.length + ' loaded' : '');
    const empty = $('dResEmpty');
    empty.hidden = Boolean(running.length);
    set(empty, s.running ? 'Nothing loaded. Ollama loads a model when an app asks for one.' : '');
  }

  // ---- Tiles --------------------------------------------------------------------------------------
  function drawTiles(s, now) {
    const installed = s.installed || [];
    const disk = M.sum(installed.filter(m => !m.cloud), 'size');
    set($('tInstalled'), s.installed ? String(installed.length) : '–');
    const cloud = installed.filter(m => m.cloud).length;
    set($('tInstalledFoot'), s.installed ? M.bytes(disk) + ' on disk' + (cloud ? ' · ' + cloud + ' cloud' : '') : '');
    const top = (s.running || []).reduce((a, m) => (m.context > (a ? a.context : 0) ? m : a), null);
    set($('tCtx'), top ? M.context(top.context) : '–');
    set($('tCtxFoot'), top ? M.nameParts(top.name).base.split('/').pop() : 'nothing loaded');
    set($('tLast'), s.lastActive ? M.short(now - s.lastActive) : '–');
    set($('tLastFoot'), s.lastActive ? 'ago' : 'none seen yet');
    set($('tVer'), s.version ? s.version : '–');
    set($('tVerFoot'), s.host || '');
  }

  function drawState(s, now) {
    const st = M.serverState(s, now);
    const box = $('dState');
    const failed = st.kind === 'failed' || st.kind === 'connecting';
    box.hidden = !failed;
    $('dashPane').dataset.kind = st.kind;
    if (!failed) return false;
    set($('dStateText'), st.kind === 'connecting' ? 'Connecting to ' + h.nameOf(s) + '…'
      : (s.error || 'Ollama didn’t answer.') + (s.kind === 'unreachable' ? ' Is it running, and set to listen on the network (OLLAMA_HOST=0.0.0.0)?' : ''));
    box.querySelector('[data-retry]').hidden = st.kind === 'connecting';
    box.querySelector('[data-fix]').hidden = !(st.fix || s.kind === 'unreachable');
    return true;
  }

  function draw(s, now, note) {
    const colors = M.colors(s);
    const off = drawState(s, now);
    for (const id of ['dMem', 'dRes', 'dTiles']) $(id).hidden = off;
    if (off) return;
    drawMemory(s, now, colors);
    drawResident(s, now, colors);
    drawTiles(s, now);
    $('dNote').hidden = !note;
    set($('dNote'), note || '');
  }

  function toggle(key) { open = open === key ? '' : key; }

  // Each second: the rings and their times, and the live chip.
  function tick(now) {
    for (const li of document.querySelectorAll('#dList .d-row')) {
      const t = li.querySelector('.d-rtime');
      const expires = Number(t.dataset.expires);
      const u = M.until(expires, now);
      set(t, M.ringText(expires, now));
      const key = li.querySelector('.d-rowbtn').dataset.key;
      const frac = u.kind === 'forever' ? 1 : u.kind === 'counting' ? u.left / (ringMax.get(key) || 300000) : 0;
      li.querySelector('.d-rfill').setAttribute('stroke-dasharray', Math.min(100, frac * 100).toFixed(1) + ' 100');
      li.dataset.until = u.kind;
    }
  }

  return {draw, tick, toggle, placeLabels};
};
