// Ollama view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector emits {connected, servers: [...]}, one entry per Ollama
// server; this view draws them in one of two looks:
// - Library: models as ollama.com lists them, with pills for size and quantization;
// - Terminal: the tables ollama ps and ollama list print.
// Stop and Keep go back to the connector as commands, the only writes.
(function () {
  const M = window.OllamaModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);

  let data = null, stopped = '', prefs = M.settings(D.settings.values), chosen = false, look = '';
  let note = '', noteTimer = 0, dashServer = 0, dash = null;
  const armed = new Map(); // "server|model" → timer, a Stop waiting for its second tap

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  // Keyed reuse, so a refresh every five seconds never rebuilds rows or loses focus.
  function reconcile(box, rows, key, make, fill) {
    const existing = new Map([...box.children].map(n => [n.dataset.key, n]));
    rows.forEach((row, i) => {
      const k = key(row);
      let n = existing.get(k);
      if (n) existing.delete(k); else { n = make(row); n.dataset.key = k; }
      fill(n, row);
      if (box.children[i] !== n) box.insertBefore(n, box.children[i] || null);
    });
    for (const n of existing.values()) n.remove();
  }

  function servers() { return (data && data.servers) || []; }
  function nameOf(s) { return s.name || (s.i === 0 && servers().length === 1 && D.displayName('')) || s.host || 'Ollama'; }

  // ---- Buttons shared by both looks ------------------------------------------------------------

  function actionButtons(box, s, m, words) {
    const pending = s.pending && s.pending.model === m.name ? s.pending.action : '';
    const busy = Boolean(s.pending);
    const can = prefs.controls && s.ok === true && !s.restored;
    box.hidden = !can;
    if (!can) return;
    let keep = box.querySelector('[data-action=keep]'), stop = box.querySelector('[data-action=stop]');
    if (!keep) {
      keep = el('button', 'btn act keep'); keep.type = 'button'; keep.dataset.action = 'keep';
      stop = el('button', 'btn act stop'); stop.type = 'button'; stop.dataset.action = 'stop';
      box.append(keep, stop);
    }
    for (const b of [keep, stop]) { b.dataset.server = String(s.i); b.dataset.model = m.name; }
    const isArmed = armed.has(s.i + '|' + m.name);
    // Kept already, or past its expiry (Ollama is unloading it): no Keep.
    keep.hidden = (m.expires === -1 || (m.expires > 0 && m.expires <= Date.now())) && pending !== 'keep';
    keep.disabled = busy;
    set(keep, pending === 'keep' ? words.keeping : words.keep);
    keep.setAttribute('aria-label', 'Keep ' + m.name + ' loaded until you stop it');
    stop.disabled = busy;
    stop.classList.toggle('armed', isArmed);
    set(stop, pending === 'stop' ? words.stopping : isArmed ? words.confirm : words.stop);
    stop.setAttribute('aria-label', isArmed ? 'Tap again to unload ' + m.name : 'Unload ' + m.name + ' from memory');
  }

  const LIB_WORDS = {keep: 'Keep loaded', keeping: 'Keeping…', stop: 'Stop', stopping: 'Stopping…', confirm: 'Tap to stop'};
  const TERM_WORDS = {keep: 'keep', keeping: 'keeping…', stop: 'stop', stopping: 'stopping…', confirm: 'stop?'};

  function untilText(n, now) {
    const u = M.until(Number(n.dataset.expires), now);
    set(n, look === 'terminal' ? u.cli : u.label);
    n.dataset.kind = u.kind;
    // The Terminal look's narrowest tables show the time left as a clock.
    const short = u.kind === 'counting' ? M.clock(u.left) : u.kind === 'forever' ? 'Forever' : u.kind === 'stopping' ? 'Stopping' : '';
    if (n.dataset.short !== short) n.dataset.short = short;
  }

  // ---- Library look ------------------------------------------------------------------------------

  function pill(cls, text) { const p = el('span', 'pill ' + cls, text); p.hidden = !text; return p; }
  function setPill(p, text) { set(p, text); p.hidden = !text; }

  function nameInto(box, name) {
    const parts = M.nameParts(name);
    const [base, tag] = box.children;
    set(base, parts.base);
    set(tag, parts.tag ? ':' + parts.tag : '');
    box.title = name;
  }
  const nameBox = cls => { const b = el('b', cls); b.append(el('span', 'base'), el('span', 'tag')); return b; };

  function makeCard() {
    const li = el('li', 'card');
    const top = el('div', 'c-top');
    const pills = el('span', 'pills');
    pills.append(pill('p-size'), pill('p-quant'));
    const mem = el('span', 'c-mem');
    mem.append(el('b', 'c-num'), el('span', 'c-unit'));
    top.append(nameBox('c-name'), pills, mem);
    const split = el('div', 'split');
    split.setAttribute('aria-hidden', 'true');
    split.append(el('i', 'gpu'), el('i', 'cpu'));
    const foot = el('div', 'c-foot');
    foot.append(el('span', 'c-proc'), el('span', 'c-ctx'), el('span', 'c-fam'), el('span', 'c-until'), el('span', 'c-actions'));
    li.append(top, split, foot);
    return li;
  }

  function fillCard(li, {s, m}, now) {
    nameInto(li.querySelector('.c-name'), m.name);
    setPill(li.querySelector('.p-size'), M.params(m.params));
    setPill(li.querySelector('.p-quant'), m.quant);
    const [num, unit] = M.bytes(m.size).split(' ');
    set(li.querySelector('.c-num'), num);
    set(li.querySelector('.c-unit'), unit);
    const p = M.processor(m.size, m.vram);
    li.querySelector('.gpu').style.width = (p.gpu * 100).toFixed(1) + '%';
    li.querySelector('.cpu').style.width = (p.cpu * 100).toFixed(1) + '%';
    set(li.querySelector('.c-proc'), p.label);
    const ctx = M.context(m.context);
    set(li.querySelector('.c-ctx'), ctx ? ctx + ' context' : '');
    set(li.querySelector('.c-fam'), m.family);
    const u = li.querySelector('.c-until');
    u.dataset.expires = String(m.expires);
    untilText(u, now);
    actionButtons(li.querySelector('.c-actions'), s, m, LIB_WORDS);
    li.dataset.place = p.cpu === 1 ? 'cpu' : p.gpu === 1 ? 'gpu' : 'split';
  }

  function makeGroup() {
    const g = el('section', 'group');
    const head = el('header', 'ghead');
    head.append(el('span', 'sdot'), el('b', 'sname'), el('span', 'sver'), el('span', 'sstat'));
    const body = el('ol', 'cards');
    const gnote = el('div', 'gnote');
    gnote.append(el('p', 'gtext'));
    const fix = el('button', 'btn', 'Check connection');
    fix.type = 'button'; fix.dataset.fix = ''; fix.hidden = true;
    gnote.append(fix);
    g.append(head, body, gnote);
    return g;
  }

  function fillHead(g, s, now, summary) {
    const st = M.serverState(s, now);
    g.dataset.kind = st.kind;
    set(g.querySelector('.sname'), nameOf(s));
    set(g.querySelector('.sver'), s.version ? (look === 'terminal' ? '' : 'v') + s.version : '');
    set(g.querySelector('.sstat'), st.kind === 'stale' ? st.label : st.kind === 'failed' ? st.short : summary);
    g.querySelector('.ghead').title = st.note || '';
    return st;
  }

  function fillNote(g, s, st, empty) {
    const box = g.querySelector('.gnote');
    const fix = box.querySelector('[data-fix]');
    let text = '';
    if (st.kind === 'failed') text = s.error || 'Ollama didn’t answer.';
    else if (st.kind === 'connecting') text = 'Connecting…';
    else if (empty) text = empty;
    set(box.querySelector('.gtext'), text);
    box.hidden = !text;
    box.dataset.kind = st.kind;
    fix.hidden = !(st.kind === 'failed' && st.fix);
  }

  function fillRunGroup(g, s, now) {
    const st = fillHead(g, s, now, M.serverSummary(s));
    const running = s.running || [];
    reconcile(g.querySelector('.cards'), running.map(m => ({s, m})), r => r.m.name, makeCard, (li, r) => fillCard(li, r, now));
    fillNote(g, s, st, s.running && !running.length ? 'Nothing loaded. Ollama loads a model when an app asks for one.' : '');
  }

  function makeRow() {
    const li = el('li', 'row');
    const top = el('div', 'r-top');
    const pills = el('span', 'pills');
    const caps = el('span', 'pills caps');
    pills.append(pill('p-size'), pill('p-cloud'), pill('p-quant'));
    top.append(nameBox('r-name'), caps, pills);
    const meta = el('p', 'r-meta');
    meta.append(el('span', 'r-size'), el('span', 'r-fam'), el('span', 'r-when'), el('span', 'r-live', 'Running'));
    li.append(top, meta);
    return li;
  }

  function fillRow(li, {m}, now) {
    nameInto(li.querySelector('.r-name'), m.name);
    const caps = li.querySelector('.caps');
    const want = (m.caps || []).join(' ');
    if (caps.dataset.caps !== want) { caps.dataset.caps = want; caps.replaceChildren(...(m.caps || []).map(c => pill('p-cap', c))); }
    setPill(li.querySelector('.p-size'), M.params(m.params));
    setPill(li.querySelector('.p-cloud'), m.cloud ? 'cloud' : '');
    setPill(li.querySelector('.p-quant'), m.cloud ? '' : m.quant);
    set(li.querySelector('.r-size'), m.cloud ? 'In the cloud' : M.bytes(m.size));
    set(li.querySelector('.r-fam'), m.family);
    const when = M.ago(m.modified, now);
    set(li.querySelector('.r-when'), when ? 'Updated ' + when.charAt(0).toLowerCase() + when.slice(1) : '');
    li.querySelector('.r-live').hidden = !m.loaded;
    li.dataset.loaded = String(m.loaded);
  }

  function fillLibGroup(g, s, now) {
    const rows = M.installed(s, prefs.sort);
    const total = M.sum((s.installed || []).filter(m => !m.cloud), 'size');
    const st = fillHead(g, s, now, s.installed ? rows.length + ' installed' + (total ? ' · ' + M.bytes(total) : '') : '');
    reconcile(g.querySelector('.cards'), rows.map(m => ({s, m})), r => r.m.name, makeRow, (li, r) => fillRow(li, r, now));
    fillNote(g, s, st, s.installed && !rows.length ? 'No models yet. Pull one with ollama pull, such as ollama pull llama3.2.' : '');
  }

  // ---- Terminal look -------------------------------------------------------------------------------

  const PS_COLS = [['name', 'NAME'], ['id', 'ID'], ['size', 'SIZE'], ['proc', 'PROCESSOR'], ['ctx', 'CONTEXT'], ['until', 'UNTIL']];
  const LIST_COLS = [['name', 'NAME'], ['id', 'ID'], ['size', 'SIZE'], ['when', 'MODIFIED']];

  function makeBlock(cols, command) {
    return () => {
      const g = el('section', 'group tblock');
      const head = el('header', 'ghead prompt');
      head.append(el('span', 'sdot'), el('b', 'sname'), el('span', 'ps1', '$'), el('span', 'cmd', command), el('span', 'sver'), el('span', 'sstat'));
      const table = el('div', 'ttable');
      table.setAttribute('role', 'table');
      const th = el('div', 'tr th');
      th.setAttribute('role', 'row');
      for (const [k, label] of cols) { const c = el('span', 'tc t-' + k, label); c.setAttribute('role', 'columnheader'); th.append(c); }
      if (command === 'ollama ps') th.append(el('span', 'tc t-act'));
      const body = el('div', 'cards tbody');
      body.setAttribute('role', 'rowgroup');
      table.append(th, body);
      const gnote = el('div', 'gnote');
      gnote.append(el('p', 'gtext'));
      const fix = el('button', 'btn', 'check connection');
      fix.type = 'button'; fix.dataset.fix = ''; fix.hidden = true;
      gnote.append(fix);
      g.append(head, table, gnote);
      return g;
    };
  }

  function makeTermRow(cols, actions) {
    return () => {
      const r = el('div', 'tr');
      r.setAttribute('role', 'row');
      for (const [k] of cols) { const c = el('span', 'tc t-' + k); c.setAttribute('role', 'cell'); r.append(c); }
      if (actions) r.append(el('span', 'tc t-act'));
      return r;
    };
  }

  function fillPsRow(r, {s, m}, now) {
    set(r.querySelector('.t-name'), m.name);
    r.querySelector('.t-name').title = m.name;
    set(r.querySelector('.t-id'), m.digest);
    set(r.querySelector('.t-size'), M.bytes(m.size));
    set(r.querySelector('.t-proc'), M.processor(m.size, m.vram).cli);
    set(r.querySelector('.t-ctx'), m.context ? String(m.context) : '');
    const u = r.querySelector('.t-until');
    u.dataset.expires = String(m.expires);
    untilText(u, now);
    actionButtons(r.querySelector('.t-act'), s, m, TERM_WORDS);
  }

  function fillListRow(r, {m}, now) {
    set(r.querySelector('.t-name'), m.name);
    r.querySelector('.t-name').title = m.name;
    set(r.querySelector('.t-id'), m.digest);
    set(r.querySelector('.t-size'), m.cloud ? '-' : M.bytes(m.size));
    set(r.querySelector('.t-when'), M.ago(m.modified, now));
    r.dataset.loaded = String(m.loaded);
  }

  // The CLI's own error when nothing answers; other failures in its "Error: …" form.
  function termError(s) {
    if (s.kind === 'unreachable') return 'Error: could not connect to ollama server at ' + s.host;
    return 'Error: ' + (s.error || 'no answer');
  }

  function fillTermGroup(g, s, now, which) {
    const st = M.serverState(s, now);
    g.dataset.kind = st.kind;
    set(g.querySelector('.sname'), nameOf(s));
    set(g.querySelector('.sver'), s.version ? '# ollama version is ' + s.version : '');
    set(g.querySelector('.sstat'), st.kind === 'stale' ? '# ' + st.label.toLowerCase() : '');
    const ps = which === 'run';
    const rows = ps ? (s.running || []).map(m => ({s, m})) : M.installed(s, prefs.sort).map(m => ({s, m}));
    reconcile(g.querySelector('.tbody'), rows, r => r.m.name, makeTermRow(ps ? PS_COLS : LIST_COLS, ps),
      (r, row) => (ps ? fillPsRow : fillListRow)(r, row, now));
    const box = g.querySelector('.gnote');
    let text = '';
    if (st.kind === 'failed') text = termError(s);
    else if (st.kind === 'connecting') text = 'connecting…';
    else if (ps && s.running && !s.running.length) text = '# nothing loaded';
    else if (!ps && s.installed && !s.installed.length) text = '# no models yet: ollama pull llama3.2';
    set(box.querySelector('.gtext'), text);
    box.hidden = !text;
    box.dataset.kind = st.kind;
    box.querySelector('[data-fix]').hidden = !(st.kind === 'failed' && st.fix);
    g.querySelector('.ttable').hidden = st.kind === 'failed' || st.kind === 'connecting';
  }

  // A list longer than its pane scrolls, and the pane ends after the last whole row rather
  // than through the middle of one (measured from the top of the list).
  const ENDS = '.card,.row,.d-row,.tbody .tr,.gnote:not([hidden])';
  function fitScroll(sc) {
    sc.style.maxHeight = '';
    const avail = sc.clientHeight;
    if (!avail || sc.scrollHeight <= avail + 1) return;
    const top = sc.getBoundingClientRect().top + sc.clientTop - sc.scrollTop;
    let cut = 0;
    // A group's header alone is never the last thing shown: the cut falls after a row.
    for (const item of sc.querySelectorAll(ENDS)) {
      const r = item.getBoundingClientRect();
      if (!r.height) continue;
      const bottom = r.bottom - top;
      if (bottom <= avail + 0.5 && bottom > cut) cut = bottom;
    }
    if (cut) sc.style.maxHeight = Math.floor(cut) + 'px';
  }
  // What fits is decided by measuring, in the view's own units, so a placement drops the same
  // pieces at the Edge's 4/3 scale as in the preview.
  // Library: each server group gets a size from its width in reference pixels.
  // Terminal: each table drops columns, right-middle first, as ollama's wide columns stop fitting.
  const PS_LEVELS = [113, 98, 88, 60];   // ch needed for all columns, without ID, without CONTEXT, without PROCESSOR
  const LIST_LEVELS = [60, 45];          // all columns, without ID; below, without MODIFIED
  function scale() { return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1; }
  let chProbe = null;
  function chWidth(table) {
    if (!chProbe) { chProbe = el('span', 'tc', '0000000000'); chProbe.style.cssText = 'position:absolute;visibility:hidden'; }
    table.append(chProbe);
    const w = chProbe.getBoundingClientRect().width / 10;
    chProbe.remove();
    return w || 9.6;
  }
  function sizeGroups() {
    const k = scale();
    for (const g of document.querySelectorAll('.group:not(.tblock)')) {
      const w = g.clientWidth / k;
      if (!w) continue;
      const size = w >= 620 ? 'l' : w >= 520 ? 'm' : w >= 420 ? 's' : 'xs';
      if (g.dataset.size !== size) g.dataset.size = size;
    }
    for (const t of document.querySelectorAll('.ttable')) {
      if (!t.clientWidth) continue;
      const w = t.clientWidth / chWidth(t);
      const levels = t.closest('.run') ? PS_LEVELS : LIST_LEVELS;
      let level = levels.findIndex(n => w >= n);
      if (level < 0) level = levels.length;
      if (t.dataset.level !== String(level)) t.dataset.level = String(level);
    }
  }
  function fit() { if (dash) dash.placeLabels(); dashLayout(); sizeGroups(); for (const sc of document.querySelectorAll('.scroll,.d-list')) fitScroll(sc); }

  // ---- Dashboard: one server at a time, picked with the chips in the header ------------------------

  function drawServers(now) {
    const list = servers();
    const box = $('servers');
    box.hidden = look !== 'dashboard' || list.length < 2;
    if (box.hidden) return;
    if (dashServer >= list.length) dashServer = 0;
    reconcile(box, list, s => String(s.i), () => {
      const b = el('button', 'chip');
      b.type = 'button';
      b.append(el('span', 'dot'), el('span', 'chip-name'));
      return b;
    }, (b, s) => {
      b.dataset.server = String(s.i);
      b.dataset.kind = M.serverState(s, now).kind;
      b.dataset.active = String((s.running || []).some(m => M.isActive(m, now)));
      b.setAttribute('aria-pressed', String(s.i === dashServer));
      set(b.querySelector('.chip-name'), nameOf(s));
      b.setAttribute('aria-label', nameOf(s) + (box.dataset.compact === 'true' ? ', ' + (s.i + 1) + ' of ' + list.length + '. Show the next server' : ''));
    });
    fitServers();
  }

  // When the chips don't all fit beside the tabs, only the chosen server's shows, and a tap on
  // it moves to the next server.
  function fitServers() {
    const box = $('servers');
    if (box.hidden || !box.clientWidth && box.dataset.compact !== 'true') return;
    box.dataset.compact = 'false';
    // The brand gives way first (its subtitle shrinks); once the mark and name themselves don't
    // fit, or the chips overflow their row, fold the chips.
    const brand = document.querySelector('.brand'), top = document.querySelector('.top');
    const parts = [...brand.children].filter(n => !n.classList.contains('subtitle')).map(n => n.getBoundingClientRect().width).filter(w => w > 0);
    const gap = parseFloat(getComputedStyle(brand).columnGap) || 0;
    const need = parts.reduce((w, x) => w + x, 0) + gap * Math.max(0, parts.length - 1);
    const over = brand.clientWidth < need + 4 || top.scrollWidth > top.clientWidth + 1 || box.scrollWidth > box.clientWidth + 1;
    box.dataset.compact = String(over);
  }

  function drawDash(now) {
    if (!dash) dash = window.OllamaDashboard({$, el, set, reconcile, actionButtons, words: LIB_WORDS, nameOf});
    const s = servers()[dashServer] || servers()[0];
    if (s) dash.draw(s, now, note);
  }

  // The dashboard's arrangement, from the frame's size in reference pixels.
  function dashLayout() {
    const k = scale(), stage = $('stage');
    const w = stage.clientWidth / k, h = stage.clientHeight / k;
    if (!w) return;
    const layout = h < 250 ? (w >= 560 ? 'strip' : 'tiny') : w >= 1500 ? 'wide' : w >= 900 ? 'mid' : 'narrow';
    if ($('main').dataset.dash !== layout) $('main').dataset.dash = layout;
    $('main').dataset.short = String(h < 400);
  }

  // ---- The whole view ------------------------------------------------------------------------------

  function drawPanes(now) {
    const list = servers();
    const term = look === 'terminal';
    const run = $('runGroups'), lib = $('libGroups');
    // A switch of look rebuilds the groups; every other draw reuses them.
    reconcile(run, list, s => look + s.i, term ? makeBlock(PS_COLS, 'ollama ps') : makeGroup,
      (g, s) => (term ? fillTermGroup(g, s, now, 'run') : fillRunGroup(g, s, now)));
    reconcile(lib, list, s => look + s.i, term ? makeBlock(LIST_COLS, 'ollama list') : makeGroup,
      (g, s) => (term ? fillTermGroup(g, s, now, 'lib') : fillLibGroup(g, s, now)));

    const running = list.flatMap(s => s.running || []);
    const installed = list.flatMap(s => s.installed || []);
    set($('nRunning'), running.length ? String(running.length) : '');
    set($('nInstalled'), installed.length ? String(installed.length) : '');
    const mem = M.sum(running, 'size'), vram = M.sum(running, 'vram');
    set($('runNote'), term ? '' : running.length ? M.bytes(mem) + ' in memory' + (vram && vram < mem ? ' · ' + M.bytes(vram) + ' on GPU' : '') : '');
    const disk = M.sum(installed.filter(m => !m.cloud), 'size');
    set($('libNote'), term ? '' : installed.length ? installed.length + ' installed' + (disk ? ' · ' + M.bytes(disk) : '') : '');
    set($('runTitle'), term ? 'ollama ps' : 'Running');
    set($('tabRunning').querySelector('.t-long'), look === 'dashboard' ? 'Overview' : 'Running');
    $('nRunning').hidden = look === 'dashboard';
    set($('libTitle'), term ? 'ollama list' : 'Models');
    $('actionNote').hidden = !note;
    set($('actionNote'), note);
  }

  function drawHeader(now) {
    const list = servers();
    const single = list.length === 1;
    $('main').dataset.servers = String(list.length);
    const s = list[0];
    if (look === 'dashboard') {
      set($('title'), 'Ollama');
      set($('subtitle'), list.length === 1 ? nameOf(s) + (s.version ? ' · v' + s.version : '') : '');
    } else if (look === 'terminal') {
      set($('title'), 'ollama');
      set($('subtitle'), single ? nameOf(s) : list.length ? list.length + ' servers' : '');
    } else {
      set($('title'), 'Ollama');
      set($('subtitle'), single ? nameOf(s) + (s.version ? ' · v' + s.version : '') : list.length > 1 ? list.length + ' servers' : '');
    }
    const st = M.status(data, now);
    const status = $('status');
    status.dataset.kind = st.kind;
    set($('statusText'), st.label);
    // The Dashboard's status says what the servers are doing, as oMLX's "Generating" does.
    const busy = list.flatMap(x => x.running || []).filter(m => M.isActive(m, now)).length;
    const loaded = list.flatMap(x => x.running || []).length;
    status.dataset.busy = String(busy > 0);
    set($('statusSub'), look === 'dashboard' && st.kind === 'live' ? (busy ? 'Active · ' + busy + ' model' + (busy === 1 ? '' : 's') : loaded ? loaded + ' loaded' : 'Idle') : '');
    const retry = $('statusRetry');
    retry.hidden = !(st.kind === 'stale' || st.kind === 'failed');
    set(retry, st.fix ? 'Fix' : 'Retry');
    retry.toggleAttribute('data-fix', Boolean(st.fix));
    retry.toggleAttribute('data-retry', !st.fix);
  }

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('stage').hidden = Boolean(id);
    $('main').dataset.state = id || 'ready';
  }

  function select(pane) {
    $('main').dataset.show = pane;
    requestAnimationFrame(fit);
    $('tabRunning').setAttribute('aria-pressed', String(pane === 'running'));
    $('tabInstalled').setAttribute('aria-pressed', String(pane === 'installed'));
  }

  function draw() {
    const now = Date.now();
    if (look !== prefs.look) { look = prefs.look; $('main').dataset.look = look; }
    drawHeader(now);
    if (stopped && !data) {
      set($('stoppedText'), 'The Ollama connector stopped: ' + stopped);
      return show('stopped');
    }
    const screen = M.screen(data, stopped);
    if (screen === 'unavailable') {
      const s = servers()[0];
      // Ollama answers only its own machine until it's told otherwise: the likeliest cause.
      set($('unavailableText'), (s.error || 'Ollama didn’t answer.') + (s.kind === 'unreachable' ? ' Is it running, and set to listen on the network (OLLAMA_HOST=0.0.0.0)?' : ''));
      $('unavailable').querySelector('[data-fix]').hidden = !['refused', 'notollama', 'unreachable'].includes(s.kind);
      return show('unavailable');
    }
    if (screen !== 'ready') return show(screen);
    show('');
    drawPanes(now);
    drawServers(now);
    if (look === 'dashboard') drawDash(now);
    if (!chosen) select(prefs.first);
    fit();
  }

  // Every second: only the countdowns change.
  function tick() {
    if (!data || $('stage').hidden) return;
    const now = Date.now();
    for (const n of document.querySelectorAll('[data-expires]:not([data-ring])')) untilText(n, now);
    if (dash && look === 'dashboard') dash.tick(now);
  }

  function say(text) {
    note = text;
    clearTimeout(noteTimer);
    if (text) noteTimer = setTimeout(() => { note = ''; draw(); }, 6000);
  }

  async function act(button) {
    const action = button.dataset.action;
    const server = Number(button.dataset.server), model = button.dataset.model;
    const key = server + '|' + model;
    // Stop takes a second tap within four seconds: unloading drops whatever the model was doing.
    if (action === 'stop' && !armed.has(key)) {
      for (const t of armed.values()) clearTimeout(t);
      armed.clear();
      armed.set(key, setTimeout(() => { armed.delete(key); draw(); }, 4000));
      return draw();
    }
    clearTimeout(armed.get(key));
    armed.delete(key);
    say('');
    try {
      const answer = await D.command(action, {server, model});
      if (!answer || !answer.ok) say((answer && answer.error) || 'Ollama didn’t make the change.');
    } catch (error) {
      say(String((error && error.message) || error));
    }
    draw();
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String((error && error.message) || error); }
    draw();
  }

  D.subscribe(state => {
    const next = M.settings(state.settings);
    document.documentElement.dataset.mode = M.mode(next, state.theme);
    if (next.first !== prefs.first) chosen = false;
    prefs = next;
    draw();
  });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'servers' in next) data = next;
    draw();
  });

  for (const tab of [$('tabRunning'), $('tabInstalled')]) tab.addEventListener('click', () => { chosen = true; select(tab.dataset.pane); });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target || target.disabled) return;
    if (target.dataset.action) return act(target);
    if (target.hasAttribute('data-toggle')) { dash.toggle(target.dataset.key); return draw(); }
    if (target.classList.contains('chip') && target.dataset.server) {
      const count = servers().length;
      dashServer = $('servers').dataset.compact === 'true' ? (dashServer + 1) % count : Number(target.dataset.server);
      return draw();
    }
    if (target.hasAttribute('data-retry')) return retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  if (window.ResizeObserver) new ResizeObserver(() => fit()).observe($('stage'));
  setInterval(tick, 1000);
  // Keep "seen 3 minutes ago" and "Updated 2 days ago" true while nothing new arrives.
  setInterval(draw, 30 * 1000);

  draw();
})();
