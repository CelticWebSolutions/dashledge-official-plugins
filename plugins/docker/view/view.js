// Docker view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads every Docker host of this placement and emits
// {connected, pending, hosts}; this view draws them in one of three looks:
//   command  Command center: per host, CPU and memory rings, counts and disk use beside a
//            tile per container with its CPU sparkline, grouped by Compose project.
//   stacks   Stacks board: every Compose project, from every host, as a card across the Edge.
//   table    Live table: per host, a band with its CPU graph and figures over Docker
//            Desktop's table, each row with a CPU sparkline and a memory bar.
// Start, Stop and Restart go back to the connector as commands; Dashledge lets them through
// only while the widget is on screen, right after a tap in it.
(function () {
  const M = window.DockerModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const SVG = 'http://www.w3.org/2000/svg';
  const CONFIRM_FOR = 4000;
  const NOTE_FOR = 8000;
  const COLUMN_MIN = 560;
  const RING = 2 * Math.PI * 50;

  let data = null, failed = '', prefs = M.settings(D.settings.values), theme = null;
  let selected = 0, confirm = null, note = null, opened = '';

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dl-scale')) || 1;

  // Icons drawn here (no Docker artwork): play, stop, restart, a stack, a box.
  const ICONS = {
    start: 'M8 5.5v13l10.5-6.5z',
    stop: 'M7 7h10v10H7z',
    restart: 'M12 5a7 7 0 1 0 6.6 4.7l-1.9.6A5 5 0 1 1 12 7v2.6L16 6l-4-3.6z',
    stack: 'M12 3 3 7.5l9 4.5 9-4.5zm-9 8 9 4.5 9-4.5-2-1-7 3.5-7-3.5zm0 4.5 9 4.5 9-4.5-2-1-7 3.5-7-3.5z',
    box: 'M4 7.5 12 3l8 4.5v9L12 21l-8-4.5zm8 2.3 5.6-3.1L12 5.3 6.4 6.7z',
  };
  function icon(name) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.dataset.icon = name;
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
  }

  // A sparkline: an area and a line, redrawn only when its numbers change.
  function sparkSvg(cls, w, h) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', 'spark ' + cls);
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    for (const c of ['spark-area', 'spark-line']) {
      const p = document.createElementNS(SVG, 'path');
      p.setAttribute('class', c);
      svg.append(p);
    }
    svg.dataset.w = w;
    svg.dataset.h = h;
    return svg;
  }
  function fillSpark(svg, series, floor) {
    const key = (series || []).join(',');
    if (svg.dataset.key === key) return;
    svg.dataset.key = key;
    const {line, area} = M.spark(series, Number(svg.dataset.w), Number(svg.dataset.h), floor);
    svg.querySelector('.spark-line').setAttribute('d', line);
    svg.querySelector('.spark-area').setAttribute('d', area);
  }

  // ---- Keyed reuse, so a refresh never rebuilds rows, loses focus or scroll.
  function reconcile(list, items, make, fill) {
    const existing = new Map([...list.children].map(n => [n.dataset.key, n]));
    items.forEach((item, i) => {
      let n = existing.get(item.key);
      if (n && n.dataset.kind !== (item.kind || '')) { n.remove(); n = null; }
      if (n) existing.delete(item.key); else { n = make(item); n.dataset.key = item.key; n.dataset.kind = item.kind || ''; }
      fill(n, item);
      if (list.children[i] !== n) list.insertBefore(n, list.children[i] || null);
    });
    for (const n of existing.values()) n.remove();
  }

  // ---- Action buttons: Start at once; Stop and Restart ask once more.
  function fillActions(box, r, hostIndex) {
    const want = prefs.controls ? r.actions : [];
    const key = hostIndex + ':' + r.id;
    const busy = r.busy;
    box.hidden = !want.length && !busy;
    if (busy) {
      if (box.dataset.busy !== busy) { box.replaceChildren(el('span', 'busy', M.DOING[busy])); box.dataset.busy = busy; box.dataset.sig = ''; }
      return;
    }
    delete box.dataset.busy;
    const asking = confirm && confirm.key === key && confirm.until > Date.now() ? confirm.action : '';
    const sig = want.join(',') + '|' + asking;
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.replaceChildren(...want.map(action => {
      const b = el('button', 'act ' + action);
      b.type = 'button';
      Object.assign(b.dataset, {act: action, host: String(hostIndex), id: r.id});
      if (asking === action) {
        b.classList.add('confirm');
        b.append(icon(action), el('span', 'act-label', M.CONFIRM[action]));
        b.setAttribute('aria-label', M.CONFIRM[action].replace('?', '') + ' ' + r.name + ': tap again to confirm');
      } else {
        b.append(icon(action));
        b.setAttribute('aria-label', M.LABELS[action] + ' ' + r.name);
        b.title = M.LABELS[action];
      }
      return b;
    }));
  }
  function badges(box, r) {
    const want = [];
    if (r.issue) want.push(['issue', r.issue]);
    else if (r.health === 'healthy') want.push(['healthy', 'Healthy']);
    else if (r.health === 'starting') want.push(['starting', 'Starting']);
    if (r.newer) want.push(['newer', 'New image']);
    const sig = want.map(w => w.join(':')).join('|') + '|' + r.tone;
    if (box.dataset.sig === sig) return;
    box.dataset.sig = sig;
    box.replaceChildren(...want.map(([k, t]) => {
      const s = el('span', 'badge ' + k, t);
      if (k === 'issue') s.dataset.tone = r.tone;
      if (k === 'newer') s.title = 'A newer image for this tag is on the host. Recreate the container to use it.';
      return s;
    }));
  }
  const tapKey = (host, id) => host + ':' + id;
  const isOpen = (host, r) => opened === tapKey(host, r.id) && Boolean(prefs.controls && (r.actions.length || r.busy));

  // ---- Items: a heading per Compose project, then its containers.
  function items(h) {
    const out = [];
    for (const g of h.groups) {
      out.push({key: 'g:' + g.key, kind: 'group', group: g});
      for (const r of g.rows) out.push({key: r.key, kind: 'row', row: r, host: h.i, inProject: g.project});
    }
    return out;
  }
  function makeHeading(item, tag) {
    const n = el(tag, 'heading');
    n.append(icon(item.group.project ? 'stack' : 'box'), el('b'), el('small'), el('span', 'h-cpu'));
    return n;
  }
  function fillHeading(n, g) {
    n.dataset.tone = g.tone;
    set(n.querySelector('b'), g.name);
    set(n.querySelector('small'), g.summary + (g.problems ? ' · ' + g.problems + ' need attention' : ''));
    set(n.querySelector('.h-cpu'), g.cpu);
  }

  // ---- Live table rows.
  function makeRow(item) {
    if (item.kind === 'group') { const g = makeHeading(item, 'div'); g.classList.add('grow'); g.setAttribute('role', 'row'); return g; }
    const r = el('div', 'row');
    r.setAttribute('role', 'row');
    const name = el('span', 'c-name');
    const line = el('span', 'n-line');
    line.append(el('b', 'n-name'), el('span', 'badges'));
    name.append(line, el('small', 'n-sub'));
    const mem = el('span', 'c-mem');
    const bar = el('span', 'mem-bar');
    bar.append(el('i'));
    mem.append(el('span', 'mem-text'), bar);
    const trend = el('span', 'c-trend');
    trend.append(sparkSvg('row-spark', 200, 34));
    r.append(el('span', 'c-dot'), name, el('span', 'c-image'), trend, el('span', 'c-cpu'), mem, el('span', 'c-state'), el('span', 'c-actions'));
    return r;
  }
  function fillRow(n, item) {
    if (item.kind === 'group') return fillHeading(n, item.group);
    const r = item.row;
    n.dataset.tone = r.tone;
    set(n.querySelector('.n-name'), item.inProject ? r.service : r.name);
    n.querySelector('.n-name').title = r.name;
    badges(n.querySelector('.badges'), r);
    set(n.querySelector('.n-sub'), [r.issue, r.image, r.status].filter(Boolean).join(' · '));
    set(n.querySelector('.c-image'), r.image);
    n.querySelector('.c-image').title = r.image;
    fillSpark(n.querySelector('.row-spark'), r.trend, 1);
    set(n.querySelector('.c-cpu'), r.cpu);
    set(n.querySelector('.mem-text'), r.memory);
    n.querySelector('.mem-bar').hidden = !r.memory;
    n.querySelector('.mem-bar i').style.transform = 'scaleX(' + r.memShare + ')';
    set(n.querySelector('.c-state'), r.status);
    fillActions(n.querySelector('.c-actions'), r, item.host);
  }

  // ---- Command center tiles.
  function makeTile(item) {
    if (item.kind === 'group') return makeHeading(item, 'h3');
    const t = el('div', 'tile');
    t.tabIndex = 0;
    t.setAttribute('role', 'button');
    const head = el('span', 't-head');
    head.append(el('b', 't-name'), el('span', 't-cpu'));
    t.append(head, el('span', 't-state'), sparkSvg('tile-spark', 200, 40), el('span', 'c-actions'));
    return t;
  }
  function fillTile(n, item) {
    if (item.kind === 'group') return fillHeading(n, item.group);
    const r = item.row;
    n.dataset.tone = r.tone;
    n.dataset.open = String(isOpen(item.host, r));
    n.dataset.tap = tapKey(item.host, r.id);
    set(n.querySelector('.t-name'), item.inProject ? r.service : r.name);
    n.querySelector('.t-name').title = r.name;
    set(n.querySelector('.t-cpu'), r.cpu);
    set(n.querySelector('.t-state'), [r.issue || r.status, r.memory].filter(Boolean).join(' · '));
    fillSpark(n.querySelector('.tile-spark'), r.trend, 1);
    n.setAttribute('aria-label', r.name + ', ' + (r.issue || r.text) + (r.cpu ? ', CPU ' + r.cpu : ''));
    fillActions(n.querySelector('.c-actions'), r, item.host);
  }

  // ---- A host panel (Command center and Live table).
  function makeHost() {
    const n = $('hostTemplate').content.firstElementChild.cloneNode(true);
    if (sizer) sizer.observe(n);
    return n;
  }
  function ring(node, share, text) {
    node.querySelector('.ring-fill').style.strokeDasharray = (RING * Math.max(0, Math.min(1, share))).toFixed(1) + ' ' + RING.toFixed(1);
    set(node.querySelector('b'), text);
  }
  function fillHost(n, h) {
    n.dataset.state = h.state;
    n.hidden = $('main').dataset.layout === 'tabs' && h.i !== selected;
    set(n.querySelector('.host-title'), h.title);
    set(n.querySelector('.host-engine'), h.engine);
    const st = n.querySelector('.host-state');
    const why = {refused: 'Proxy refuses', auth: 'Sign-in refused', notdocker: 'Not Docker'}[h.errorKind] || 'Not answering';
    set(st, h.state === 'stale' ? (h.age ? 'Last read ' + h.age + ' ago' : why) : h.state === 'failed' ? why : h.state === 'loading' ? 'Connecting' : '');
    st.dataset.kind = h.state;
    st.title = h.error;
    n.querySelector('.host-retry').hidden = !(h.state === 'stale' || h.state === 'failed');

    // Figures, for the band (Live table) and the rings and counts (Command center).
    const figs = n.querySelector('.figures');
    set(figs.querySelector('.cpu b'), h.cpu.text);
    set(figs.querySelector('.mem b'), h.memory.text);
    set(figs.querySelector('.run b'), String(h.counts.running));
    set(figs.querySelector('.stop b'), String(h.counts.stopped));
    set(figs.querySelector('.bad b'), String(h.counts.problems));
    figs.querySelector('.bad').dataset.hot = String(h.counts.problems > 0);
    fillSpark(n.querySelector('.band-chart'), h.trend, 1);
    ring(n.querySelector('.ring.cpu'), h.cpu.share, h.cpu.text);
    ring(n.querySelector('.ring.mem'), h.memory.share, h.memory.text);
    set(n.querySelector('.ring.cpu small'), h.cpu.of ? 'CPU of ' + h.cpu.of : 'CPU');
    set(n.querySelector('.ring.mem small'), h.memory.of ? 'of ' + h.memory.of : 'Memory');
    const counts = n.querySelector('.counts');
    set(counts.querySelector('.run b'), String(h.counts.running));
    set(counts.querySelector('.stop b'), String(h.counts.stopped));
    set(counts.querySelector('.bad b'), String(h.counts.problems));
    counts.querySelector('.bad').dataset.hot = String(h.counts.problems > 0);
    const disk = n.querySelector('.disk');
    const parts = h.disk.filter(d => d.label !== 'Reclaimable');
    const total = parts.reduce((t, d) => t + (d.bytes || 0), 0) || 1;
    reconcile(n.querySelector('.disk-bar'), parts.map(d => ({key: d.label, ...d})), () => el('i'),
      (i, d) => { i.style.flexGrow = String(Math.max(0.02, (d.bytes || 0) / total)); i.dataset.part = d.label; });
    reconcile(n.querySelector('.disk-legend'), h.disk.map(d => ({key: d.label, ...d})),
      d => { const s = el('span', 'disk-item'); s.dataset.part = d.label; s.append(el('i'), el('span'), el('b')); return s; },
      (s, d) => { set(s.children[1], d.label); set(s.lastChild, d.value); });

    const quiet = h.state === 'failed' || h.state === 'loading';
    const list = items(h);
    const table = n.querySelector('.table'), grid = n.querySelector('.grid');
    table.hidden = prefs.look !== 'table' || quiet || !list.length;
    grid.hidden = prefs.look !== 'command' || quiet || !list.length;
    n.querySelector('.band').hidden = prefs.look !== 'table' || quiet;
    for (const part of ['.rings', '.counts']) n.querySelector(part).hidden = prefs.look !== 'command' || quiet;
    disk.hidden = prefs.look !== 'command' || quiet || !h.disk.length;
    if (!table.hidden) reconcile(n.querySelector('.tbody'), list, makeRow, fillRow);
    if (!grid.hidden) reconcile(grid, list, makeTile, fillTile);
    const empty = n.querySelector('.host-empty');
    const text = h.state === 'failed' ? h.error || 'Docker didn’t answer.' : h.state === 'loading' ? 'Reading Docker…' : h.empty;
    empty.hidden = !text;
    empty.dataset.kind = h.state;
    set(empty, text);
  }

  // ---- Stacks board: a card per Compose project, from every host.
  function makeCard(c) {
    if (c.down) {
      const d = el('section', 'card down');
      const b = el('button', 'btn retry', 'Retry');
      b.type = 'button';
      b.setAttribute('data-retry', '');
      d.append(el('b', 'card-name'), el('p', 'down-text'), b);
      return d;
    }
    const card = el('section', 'card');
    const head = el('header', 'card-head');
    head.append(icon(c.project ? 'stack' : 'box'), el('b', 'card-name'), el('span', 'card-count'));
    const meta = el('div', 'card-meta');
    meta.append(el('span', 'card-host'), el('span', 'card-cpu'));
    card.append(head, meta, el('div', 'strip'), el('div', 'services'));
    return card;
  }
  function makeService() {
    const s = el('div', 'svc');
    s.tabIndex = 0;
    s.setAttribute('role', 'button');
    const name = el('span', 's-name');
    name.append(el('b'), el('small'));
    s.append(el('span', 'c-dot'), name, sparkSvg('svc-spark', 120, 30), el('span', 's-cpu'), el('span', 'c-actions'));
    return s;
  }
  function fillCard(c, card) {
    if (card.down) {
      set(c.querySelector('.card-name'), card.host);
      set(c.querySelector('.down-text'), card.state === 'loading' ? 'Reading Docker…' : card.error || 'Docker didn’t answer.');
      c.querySelector('.btn').hidden = card.state === 'loading';
      return;
    }
    c.dataset.tone = card.tone;
    set(c.querySelector('.card-name'), card.name);
    set(c.querySelector('.card-count'), card.running + ' / ' + card.total);
    set(c.querySelector('.card-host'), card.multi ? card.host : card.summary);
    set(c.querySelector('.card-cpu'), card.cpu ? 'CPU ' + card.cpu : '');
    reconcile(c.querySelector('.strip'), card.rows.map(r => ({key: r.key, r})), () => el('i'), (i, {r}) => { i.dataset.tone = r.tone; });
    reconcile(c.querySelector('.services'), card.rows.map(r => ({key: r.key, r})), makeService, (s, {r}) => {
      s.dataset.tone = r.tone;
      s.dataset.open = String(isOpen(card.hostIndex, r));
      s.dataset.tap = tapKey(card.hostIndex, r.id);
      set(s.querySelector('.s-name b'), card.project ? r.service : r.name);
      s.querySelector('.s-name b').title = r.name;
      set(s.querySelector('.s-name small'), r.issue || r.status);
      fillSpark(s.querySelector('.svc-spark'), r.trend, 1);
      set(s.querySelector('.s-cpu'), r.cpu);
      s.setAttribute('aria-label', r.name + ', ' + (r.issue || r.text));
      fillActions(s.querySelector('.c-actions'), r, card.hostIndex);
    });
  }
  function drawBoard(m) {
    const board = $('board');
    board.hidden = prefs.look !== 'stacks' || m.state !== 'ready';
    if (board.hidden) return;
    const multi = m.hosts.length > 1;
    const cards = M.stacks(m).map(c => ({...c, multi, kind: 'card'}));
    // A host that isn't answering still gets a card, so it can't drop out of sight.
    for (const h of m.hosts) if (h.state === 'failed' || h.state === 'loading')
      cards.unshift({key: h.key + ':down', kind: 'down', down: true, host: h.title, state: h.state, error: h.error, hostIndex: h.i});
    if (!cards.length) cards.push({key: 'empty', kind: 'down', down: true, host: 'No containers', state: 'empty', error: m.hosts[0]?.empty || ''});
    reconcile(board, cards, makeCard, fillCard);
  }

  // ---- Sizes: each host panel gets a size from its width and height in reference pixels.
  const SIZES = [['xl', 1150], ['l', 900], ['m', 680], ['s', 480], ['xs', 0]];
  const sizer = window.ResizeObserver ? new ResizeObserver(entries => {
    for (const e of entries) {
      const w = e.contentRect.width / scale(), hgt = e.contentRect.height / scale();
      const size = SIZES.find(([, min]) => w >= min)[0];
      if (e.target.dataset.size !== size) e.target.dataset.size = size;
      const tall = hgt >= 420 ? 'tall' : hgt >= 300 ? 'mid' : 'short';
      if (e.target.dataset.height !== tall) e.target.dataset.height = tall;
    }
  }) : null;

  function layout(m) {
    const main = $('main');
    const w = main.clientWidth / scale(), hgt = main.clientHeight / scale();
    main.dataset.short = String(hgt < 320);
    main.dataset.narrow = String(w < 700);
    const n = Math.max(1, m.hosts.length);
    const next = prefs.look !== 'stacks' && n > 1 && w / n < COLUMN_MIN ? 'tabs' : 'columns';
    if (main.dataset.layout !== next) main.dataset.layout = next;
    main.dataset.hosts = String(n);
    if (selected >= n) selected = 0;
    const tabs = $('tabs');
    tabs.hidden = next !== 'tabs';
    if (!tabs.hidden) {
      reconcile(tabs, m.hosts.map(h => ({key: h.key, h})), () => {
        const b = el('button', 'tab');
        b.type = 'button';
        b.setAttribute('role', 'tab');
        b.append(el('span', 'tab-dot'), el('span', 'tab-name'));
        return b;
      }, (b, {h}) => {
        b.dataset.host = String(h.i);
        b.dataset.tone = h.counts.problems || h.state === 'failed' || h.state === 'stale' ? 'bad' : 'ok';
        b.setAttribute('aria-selected', String(h.i === selected));
        set(b.querySelector('.tab-name'), h.title);
        b.title = h.title + (h.counts.problems ? ', ' + h.counts.problems + ' need attention' : '');
      });
    }
    // The Stacks board names its hosts in the bar, each with its CPU trace.
    const chips = $('chips');
    chips.hidden = prefs.look !== 'stacks' || m.state !== 'ready';
    if (!chips.hidden) {
      reconcile(chips, m.hosts.map(h => ({key: h.key, h})), () => {
        const c = el('span', 'chip');
        const text = el('span', 'chip-text');
        text.append(el('b'), el('small'));
        c.append(el('span', 'tab-dot'), text, sparkSvg('chip-spark', 120, 30));
        return c;
      }, (c, {h}) => {
        c.dataset.tone = h.counts.problems || h.state === 'failed' || h.state === 'stale' ? 'bad' : 'ok';
        set(c.querySelector('b'), h.title);
        set(c.querySelector('small'), h.state === 'ready' ? h.counts.running + ' running · CPU ' + h.cpu.text + ' · ' + h.memory.text
          : h.state === 'stale' ? 'Last read ' + h.age + ' ago' : h.state === 'loading' ? 'Connecting' : 'Not answering');
        fillSpark(c.querySelector('.chip-spark'), h.trend, 1);
      });
    }
  }

  function drawStatus(m) {
    const status = $('status');
    let kind = 'ok', text = '';
    if (m.state === 'loading') { kind = 'loading'; text = 'Connecting'; }
    else if (m.error) { kind = 'failed'; text = 'Can’t reach the widget’s connector'; }
    status.dataset.kind = kind;
    status.hidden = !text;
    set($('statusText'), text);
    $('statusRetry').hidden = kind !== 'failed';

    const att = M.attention(m);
    const a = $('attention');
    a.hidden = !att.length;
    if (att.length) {
      const first = att[0];
      const where = m.hosts.length > 1 ? ' on ' + first.host : '';
      const text = $('attentionText');
      set(text, att.length === 1 ? first.name + where + ': ' + first.issue : att.length + ' need attention · ' + first.name + ': ' + first.issue);
      // Too long for the bar: just the count.
      if (text.scrollWidth > text.clientWidth + 1) set(text, att.length === 1 ? first.name + ': ' + first.issue : att.length + ' need attention');
      a.title = att.map(x => x.name + (m.hosts.length > 1 ? ' on ' + x.host : '') + ': ' + x.issue).join('\n');
    }
  }

  function drawMessage(m) {
    const msg = $('message');
    let title = '', text = '', retry = false, settings = false;
    if (m.state === 'setup') { title = 'Choose a Docker host'; text = 'Add a socket proxy’s address in this widget’s settings to see its containers.'; settings = true; }
    else if (m.state === 'failed') { title = 'Docker isn’t answering'; text = m.error; retry = true; }
    msg.hidden = !title;
    set($('messageTitle'), title);
    set($('messageText'), text);
    $('messageRetry').hidden = !retry;
    $('messageSettings').hidden = !settings;
  }

  function drawNote() {
    const n = $('note');
    const live = note && note.until > Date.now();
    n.hidden = !live;
    if (live) set(n, note.text);
  }

  function draw() {
    const m = M.model(data, {now: Date.now(), prefs, displayName: D.displayName(data?.hosts?.[0]?.info?.name || ''), failed});
    const main = $('main');
    main.dataset.state = m.state;
    main.dataset.look = prefs.look;
    $('loading').hidden = m.state !== 'loading';
    layout(m);
    const hosts = $('hosts');
    hosts.hidden = m.state !== 'ready' || prefs.look === 'stacks';
    if (!hosts.hidden) reconcile(hosts, m.hosts.map(h => ({...h, kind: 'host'})), makeHost, fillHost);
    drawBoard(m);
    drawStatus(m);
    drawMessage(m);
    drawNote();
  }

  async function act(button) {
    const {act: action, host, id} = button.dataset;
    const key = host + ':' + id;
    if ((action === 'stop' || action === 'restart') && !(confirm && confirm.key === key && confirm.action === action && confirm.until > Date.now())) {
      confirm = {key, action, until: Date.now() + CONFIRM_FOR};
      setTimeout(draw, CONFIRM_FOR + 50);
      draw();
      return;
    }
    confirm = null;
    draw();
    try {
      const result = await D.command(action, {connection: Number(host), id});
      if (result && result.ok === false) note = {text: result.error || 'Docker didn’t make the change.', until: Date.now() + NOTE_FOR};
    } catch (error) {
      note = {text: String(error?.message || error), until: Date.now() + NOTE_FOR};
    }
    if (note) setTimeout(draw, NOTE_FOR + 50);
    draw();
  }

  async function retry() {
    failed = '';
    try { await D.command('refresh', {}); } catch (error) { failed = String(error?.message || error); }
    draw();
  }

  D.subscribe(state => {
    prefs = M.settings(state.settings);
    theme = state.theme;
    document.documentElement.dataset.mode = M.mode(prefs, theme);
    draw();
  });
  D.onData(({data: next, error}) => {
    failed = error ? String(error) : '';
    if (next && typeof next === 'object' && Array.isArray(next.hosts)) data = next;
    draw();
  });

  const toggle = node => { opened = opened === node.dataset.tap ? '' : node.dataset.tap; draw(); };
  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button && !button.disabled) {
      if (button.dataset.act) return act(button);
      if (button.hasAttribute('data-retry')) return retry();
      if (button.hasAttribute('data-settings')) return D.settings.open();
      if (button.classList.contains('tab')) { selected = Number(button.dataset.host) || 0; return draw(); }
    }
    const tap = event.target.closest('.tile, .svc');
    if (tap) toggle(tap);
  });
  document.addEventListener('keydown', event => {
    const tap = event.target.closest?.('.tile, .svc');
    if (tap && event.target === tap && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); toggle(tap); }
  });
  window.addEventListener('resize', draw);
  // Keep uptimes and ages true while nothing new arrives.
  setInterval(draw, 15 * 1000);

  document.documentElement.dataset.mode = M.mode(prefs, theme);
  draw();
})();
