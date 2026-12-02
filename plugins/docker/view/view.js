// Docker view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads every Docker host of this placement and emits
// {connected, pending, hosts}; this view draws them side by side, or one at a time behind
// tabs when they don't fit. Start, Stop and Restart go back to the connector as commands;
// Dashledge lets them through only while the widget is on screen, right after a tap in it.
(function () {
  const M = window.DockerModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const SVG = 'http://www.w3.org/2000/svg';
  const CONFIRM_FOR = 4000;
  const NOTE_FOR = 8000;
  const COLUMN_MIN = 560;

  let data = null, failed = '', prefs = M.settings(D.settings.values), theme = null;
  let selected = 0, confirm = null, note = null, opened = '';

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dl-scale')) || 1;

  // Icons drawn here (no Docker artwork): play, stop, restart, a stack for a Compose project.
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
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', ICONS[name]);
    svg.append(path);
    return svg;
  }

  // ---- Keyed reuse, so a refresh never rebuilds rows, loses focus or scroll.
  function reconcile(list, items, make, fill) {
    const existing = new Map([...list.children].map(n => [n.dataset.key, n]));
    items.forEach((item, i) => {
      let n = existing.get(item.key);
      if (n && n.dataset.kind !== item.kind) { n.remove(); n = null; }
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

  // ---- The table: a group row per Compose project, then its containers.
  function makeItem(item) {
    if (item.kind === 'group') {
      const g = el('div', 'grow');
      g.setAttribute('role', 'row');
      const name = el('span', 'g-name');
      name.append(icon(item.project ? 'stack' : 'box'), el('b'), el('small'));
      g.append(el('span', 'c-dot gdot'), name, el('span', 'g-cpu'));
      return g;
    }
    const r = el('div', 'row');
    r.setAttribute('role', 'row');
    const name = el('span', 'c-name');
    const line = el('span', 'n-line');
    line.append(el('b', 'n-name'), el('span', 'badges'));
    name.append(line, el('small', 'n-sub'));
    r.append(el('span', 'c-dot'), name, el('span', 'c-image'), el('span', 'c-ports'), el('span', 'c-cpu'), el('span', 'c-mem'),
      el('span', 'c-state'), el('span', 'c-restarts'), el('span', 'c-actions'));
    return r;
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
    box.replaceChildren(...want.map(([k, t]) => { const s = el('span', 'badge ' + k, t); if (k === 'issue') s.dataset.tone = r.tone; if (k === 'newer') s.title = 'A newer image for this tag is on the host. Recreate the container to use it.'; return s; }));
  }
  function fillItem(n, item) {
    if (item.kind === 'group') {
      const g = item.group;
      n.dataset.tone = g.tone;
      set(n.querySelector('b'), g.name);
      set(n.querySelector('small'), g.summary + (g.problems ? ' · ' + g.problems + ' need attention' : ''));
      set(n.querySelector('.g-cpu'), g.cpu);
      return;
    }
    const r = item.row;
    n.dataset.tone = r.tone;
    n.dataset.state = r.state;
    n.classList.toggle('in-project', item.inProject);
    set(n.querySelector('.n-name'), item.inProject ? r.service : r.name);
    n.querySelector('.n-name').title = r.name;
    badges(n.querySelector('.badges'), r);
    set(n.querySelector('.n-sub'), [r.image, r.status].filter(Boolean).join(' · '));
    set(n.querySelector('.c-image'), r.image);
    n.querySelector('.c-image').title = r.image;
    set(n.querySelector('.c-ports'), r.ports);
    set(n.querySelector('.c-cpu'), r.cpu);
    set(n.querySelector('.c-mem'), r.memory);
    set(n.querySelector('.c-state'), r.status);
    set(n.querySelector('.c-restarts'), r.restarts === null ? '' : String(r.restarts));
    n.querySelector('.c-restarts').dataset.hot = String(Boolean(r.restarts && r.issue));
    fillActions(n.querySelector('.c-actions'), r, item.host);
  }

  // ---- Tiles: a section per project, a tile per container; tap one for its buttons.
  function makeTileItem(item) {
    if (item.kind === 'group') {
      const h = el('h3', 'tile-group');
      h.append(icon(item.project ? 'stack' : 'box'), el('b'), el('small'));
      return h;
    }
    const t = el('div', 'tile');
    t.tabIndex = 0;
    t.setAttribute('role', 'button');
    const head = el('span', 't-head');
    head.append(el('span', 'c-dot'), el('b', 't-name'));
    const nums = el('span', 't-nums');
    nums.append(el('span', 't-cpu'), el('span', 't-mem'));
    t.append(head, el('span', 't-state'), nums, el('span', 'c-actions'));
    return t;
  }
  function fillTileItem(n, item) {
    if (item.kind === 'group') {
      n.dataset.tone = item.group.tone;
      set(n.querySelector('b'), item.group.name);
      set(n.querySelector('small'), item.group.summary);
      return;
    }
    const r = item.row;
    const key = item.host + ':' + r.id;
    n.dataset.tone = r.tone;
    n.dataset.open = String(opened === key && Boolean(prefs.controls && (r.actions.length || r.busy)));
    n.dataset.tile = key;
    set(n.querySelector('.t-name'), item.inProject ? r.service : r.name);
    n.querySelector('.t-name').title = r.name;
    set(n.querySelector('.t-state'), r.issue || r.text);
    set(n.querySelector('.t-cpu'), r.cpu ? r.cpu + ' CPU' : '');
    set(n.querySelector('.t-mem'), r.memory);
    n.setAttribute('aria-label', r.name + ', ' + (r.issue || r.text));
    fillActions(n.querySelector('.c-actions'), r, item.host);
  }

  function items(h) {
    const out = [];
    for (const g of h.groups) {
      out.push({key: 'g:' + g.key, kind: 'group', group: g, project: g.project});
      for (const r of g.rows) out.push({key: r.key, kind: 'row', row: r, host: h.i, inProject: g.project});
    }
    return out;
  }

  // ---- A host panel.
  function makeHost() {
    const n = $('hostTemplate').content.firstElementChild.cloneNode(true);
    if (window.ResizeObserver) sizer.observe(n);
    return n;
  }
  function fillHost(n, h) {
    n.dataset.state = h.state;
    n.hidden = $('main').dataset.layout === 'tabs' && h.i !== selected;
    set(n.querySelector('.host-title'), h.title);
    set(n.querySelector('.host-engine'), h.engine);
    const st = n.querySelector('.host-state');
    st.dataset.kind = h.state;
    const why = {refused: 'Proxy refuses', auth: 'Sign-in refused', notdocker: 'Not Docker'}[h.errorKind] || 'Not answering';
    set(st, h.state === 'stale' ? (h.age ? 'Last read ' + h.age + ' ago' : why) : h.state === 'failed' ? why : h.state === 'loading' ? 'Connecting' : '');
    st.title = h.error;
    n.querySelector('.host-retry').hidden = !(h.state === 'stale' || h.state === 'failed');

    const cpu = n.querySelector('.usage-card.cpu');
    set(cpu.querySelector('.usage-value'), h.cpu.text);
    set(cpu.querySelector('.usage-of'), h.cpu.of ? '/ ' + h.cpu.of : '');
    set(cpu.querySelector('.usage-note'), h.cpu.note);
    cpu.querySelector('.meter-fill').style.transform = 'scaleX(' + h.cpu.share + ')';
    const mem = n.querySelector('.usage-card.memory');
    set(mem.querySelector('.usage-value'), h.memory.text);
    set(mem.querySelector('.usage-of'), h.memory.of ? '/ ' + h.memory.of : '');
    mem.querySelector('.meter-fill').style.transform = 'scaleX(' + h.memory.share + ')';
    const counts = n.querySelector('.counts');
    set(counts.querySelector('.running b'), String(h.counts.running));
    set(counts.querySelector('.stopped b'), String(h.counts.stopped));
    set(counts.querySelector('.problems b'), String(h.counts.problems));
    counts.querySelector('.problems').dataset.hot = String(h.counts.problems > 0);
    const disk = n.querySelector('.usage-card.disk');
    disk.hidden = !h.disk.length;
    reconcile(disk, h.disk.map(d => ({key: d.label, ...d})), () => { const s = el('span', 'disk-item'); s.append(el('span'), el('b')); return s; },
      (s, d) => { set(s.firstChild, d.label); set(s.lastChild, d.value); });

    const failedOnly = h.state === 'failed' || h.state === 'loading';
    const list = items(h);
    const table = n.querySelector('.table'), tiles = n.querySelector('.tiles');
    table.hidden = prefs.look !== 'table' || failedOnly || !list.length;
    tiles.hidden = prefs.look !== 'tiles' || failedOnly || !list.length;
    n.querySelector('.usage').hidden = h.state === 'failed' || h.state === 'loading';
    if (!table.hidden) reconcile(n.querySelector('.tbody'), list, makeItem, fillItem);
    if (!tiles.hidden) reconcile(tiles, list, makeTileItem, fillTileItem);
    const empty = n.querySelector('.host-empty');
    const text = h.state === 'failed' ? h.error || 'Docker didn’t answer.' : h.state === 'loading' ? 'Reading Docker…' : h.empty;
    empty.hidden = !text;
    empty.dataset.kind = h.state;
    set(empty, text);
  }

  // ---- Sizes: each host panel gets a size from its width in reference pixels, so its
  // columns drop in order (ports, restarts, image, status) before anything shrinks.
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
    const w = main.clientWidth / scale();
    const n = Math.max(1, m.hosts.length);
    const next = n > 1 && w / n < COLUMN_MIN ? 'tabs' : 'columns';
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
      set(text, att.length === 1 ? first.name + where + ': ' + first.issue : att.length + ' containers need attention · ' + first.name + ': ' + first.issue);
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
    reconcile($('hosts'), m.hosts.map(h => ({...h, kind: 'host'})), makeHost, fillHost);
    $('hosts').hidden = m.state !== 'ready';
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

  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (button && !button.disabled) {
      if (button.dataset.act) return act(button);
      if (button.hasAttribute('data-retry')) return retry();
      if (button.hasAttribute('data-settings')) return D.settings.open();
      if (button.classList.contains('tab')) { selected = Number(button.dataset.host) || 0; return draw(); }
    }
    const tile = event.target.closest('.tile');
    if (tile) { opened = opened === tile.dataset.tile ? '' : tile.dataset.tile; draw(); }
  });
  document.addEventListener('keydown', event => {
    const tile = event.target.closest?.('.tile');
    if (tile && event.target === tile && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); opened = opened === tile.dataset.tile ? '' : tile.dataset.tile; draw(); }
  });
  window.addEventListener('resize', draw);
  // Keep uptimes and ages true while nothing new arrives.
  setInterval(draw, 15 * 1000);

  document.documentElement.dataset.mode = M.mode(prefs, theme);
  draw();
})();
