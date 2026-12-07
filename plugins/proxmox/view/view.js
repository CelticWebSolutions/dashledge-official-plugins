// Proxmox view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads the cluster every 5 seconds and emits one object;
// model.js turns it into lines, and this file draws them, keeping the VM list's scroll
// position and each gauge's sweep across refreshes.
(() => {
  const M = window.ProxmoxModel, D = window.Dashledge;
  const el = id => document.getElementById(id);
  const root = document.documentElement;
  const text = (tag, value) => Object.assign(document.createElement(tag), {textContent: value});
  const set = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  const fill = n => Math.max(0, Math.min(100, (n ?? 0) * 100)) + '%';
  let snapshot = null, stopped = '', page = 0;

  function scale() {
    const value = Number.parseFloat(getComputedStyle(root).getPropertyValue('--dl-scale'));
    return value > 0 ? value : 1;
  }
  function measure() {
    const layout = M.layoutFor(window.innerWidth, window.innerHeight, scale());
    if (root.dataset.layout !== layout) root.dataset.layout = layout;
    if (layout !== 'tall' && root.dataset.vms) showVMs(false);
  }
  // In a tall section the VM list is a sheet over the overview, opened from the Running VMs card.
  function showVMs(open) {
    if (open) root.dataset.vms = 'open'; else delete root.dataset.vms;
    el('vm-open').setAttribute('aria-expanded', String(open));
  }

  // Ring gauges: an SVG arc whose share sweeps toward each new reading. No gradient is
  // repainted while it moves.
  const RING = '<svg viewBox="0 0 100 100" aria-hidden="true"><circle class="ring-track" cx="50" cy="50" r="44"/><circle class="ring-fill" cx="50" cy="50" r="44" pathLength="100" stroke-dasharray="0 100"/></svg><em></em>';
  const gauges = new Map();
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const SWEEP = 850;
  let frame = 0;
  const position = (g, now) => {
    const t = Math.max(0, Math.min(1, (now - g.start) / SWEEP));
    return t === 1 ? g.target : g.from + (g.target - g.from) * t * t * (3 - 2 * t);
  };
  function paint(g) {
    const label = g.value == null ? '—' : Math.round(g.value) + '%';
    const dash = (g.value == null ? 0 : Math.max(0, Math.min(100, g.value))).toFixed(1) + ' 100';
    set(g.node.querySelector('em'), label);
    g.node.dataset.wide = String(label.length >= 4);
    const arc = g.node.querySelector('.ring-fill');
    if (arc.getAttribute('stroke-dasharray') !== dash) arc.setAttribute('stroke-dasharray', dash);
    g.node.setAttribute('aria-label', g.node.nextElementSibling.textContent + ' ' + label);
  }
  function animate(now) {
    frame = 0;
    let moving = false;
    for (const g of gauges.values()) {
      if (g.value === g.target) continue;
      g.value = motion.matches ? g.target : position(g, now);
      paint(g);
      moving ||= g.value !== g.target;
    }
    if (moving) frame = requestAnimationFrame(animate);
  }
  function gauge(node, target) {
    if (!node.firstElementChild) node.innerHTML = RING;
    const now = performance.now();
    let g = gauges.get(node.id);
    if (!g) gauges.set(node.id, g = {node, value: target, from: target, target, start: now});
    else if (target !== g.target) {
      g.value = target == null || g.target == null || motion.matches ? target : position(g, now);
      Object.assign(g, {from: g.value, target, start: now});
    }
    paint(g);
    if (!frame && g.value !== g.target) frame = requestAnimationFrame(animate);
  }

  function nodeCard(n) {
    const row = M.nodeCard(n), card = document.createElement('article');
    card.className = 'node';
    card.dataset.online = String(row.online);
    card.dataset.busy = String(row.busy);
    const header = document.createElement('header');
    header.append(text('h3', row.name), text('small', row.state));
    card.append(header);
    for (const [label, value, detail, cls] of [['CPU', row.cpu, row.cpuText, 'bar'], ['Memory', row.ram, row.ramText, 'bar mem']]) {
      const line = document.createElement('div');
      line.className = 'node-line';
      line.append(text('span', label), text('b', detail));
      const track = document.createElement('div');
      track.className = cls;
      const bar = document.createElement('i');
      bar.style.width = fill(value);
      track.append(bar);
      card.append(line, track);
    }
    const footer = document.createElement('footer');
    footer.append(text('span', row.vms), text('span', row.uptime));
    card.append(footer);
    return card;
  }

  // Running VMs, one card each, reused across refreshes so the list keeps its scroll.
  const vmRows = new Map();
  function renderVMs(data) {
    const list = el('vm-list'), vms = data?.runningVMs ?? [];
    const active = new Set(vms.map(vm => vm.id));
    for (const [id, row] of vmRows) if (!active.has(id)) { row.remove(); vmRows.delete(id); }
    if (!vms.length) {
      const message = data ? 'No running VMs' : 'Waiting for the cluster';
      if (list.textContent !== message) list.replaceChildren(text('p', message));
      return;
    }
    list.querySelector(':scope > p')?.remove();
    vms.forEach((vm, index) => {
      const card = M.vmCard(vm);
      let row = vmRows.get(vm.id);
      if (!row) { row = el('vm-card').content.firstElementChild.cloneNode(true); vmRows.set(vm.id, row); }
      row.dataset.busy = String(card.busy);
      set(row.querySelector('h3'), card.name);
      set(row.querySelector('.vm-identity small'), card.where);
      for (const [selector, usage, reading, detail] of [['.processor', card.cpu, card.cpuText, card.cores], ['.memory', card.ram, card.ramText, card.memory]]) {
        const section = row.querySelector(selector);
        set(section.querySelector('strong'), reading);
        set(section.querySelector('small'), detail);
        section.style.setProperty('--pve-fill', fill(usage));
      }
      if (list.children[index] !== row) list.insertBefore(row, list.children[index] ?? null);
    });
  }

  function render() {
    const now = Date.now(), s = M.status(snapshot, now), data = snapshot?.data ?? null;
    document.body.dataset.live = String(s.kind === 'live');
    set(el('signal'), stopped ? 'Stopped' : s.signal);
    set(el('stamp'), s.stamp);
    const notice = stopped || s.notice;
    el('notice').hidden = !notice;
    set(el('notice-text'), notice);
    set(el('notice-action'), s.fix ? 'Check connection' : 'Retry');
    el('notice-action').dataset.fix = String(s.fix);
    const name = D.displayName(data?.name) || data?.name || 'Cluster overview';
    set(el('cluster'), name);
    document.title = name + ' · Proxmox';
    set(el('vm'), data ? String(data.running) : '—');
    set(el('guests'), M.guests(data));
    gauge(el('cpu'), data?.cpu == null ? null : data.cpu * 100);
    gauge(el('ram'), data?.capacity ? 100 * data.used / data.capacity : null);
    set(el('online'), data ? data.online + ' / ' + data.nodes.length + ' online' : '—');
    set(el('quorum'), data?.quorum == null ? '' : data.quorum ? 'Quorum healthy' : 'Quorum lost');
    el('quorum').dataset.lost = String(data?.quorum === false);
    const paths = M.trend(snapshot?.history, snapshot?.at ?? now);
    el('area').setAttribute('d', paths.area);
    el('cpu-line').setAttribute('d', paths.cpu);
    el('ram-line').setAttribute('d', paths.ram);
    renderVMs(data);
    // Node cards are 275 reference px wide, up to four per page.
    const nodes = data?.nodes ?? [];
    const perPage = Math.max(1, Math.min(4, Math.floor(el('nodes').clientWidth / (275 * scale()))));
    const pages = Math.max(1, Math.ceil(nodes.length / perPage));
    page = Math.min(page, pages - 1);
    el('nodes').style.setProperty('--pve-count', Math.max(1, Math.min(nodes.length, perPage)));
    el('nodes').replaceChildren(...nodes.slice(page * perPage, (page + 1) * perPage).map(nodeCard));
    document.querySelector('.paging').hidden = pages === 1;
    el('prev').disabled = page === 0;
    el('next').disabled = page === pages - 1;
    set(el('page'), (page + 1) + ' / ' + pages);
    // Node cards that can't show whole are left out, rather than cut off by the section.
    delete root.dataset.cramped;
    const cut = card => {
      const box = card.getBoundingClientRect(), first = card.firstElementChild.getBoundingClientRect(), last = card.lastElementChild.getBoundingClientRect();
      return box.height > 0 && (first.top < box.top - 1 || last.bottom > box.bottom + 1);
    };
    if ([...el('nodes').children].some(cut)) root.dataset.cramped = 'nodes';
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    render();
  }
  el('notice-action').onclick = () => el('notice-action').dataset.fix === 'true' ? D.settings.open() : retry();
  el('prev').onclick = () => { page = Math.max(0, page - 1); render(); };
  el('next').onclick = () => { page++; render(); };
  el('vm-open').onclick = () => { showVMs(true); el('vm-close').focus(); };
  el('vm-close').onclick = () => { showVMs(false); el('vm-open').focus(); };
  window.addEventListener('keydown', e => { if (e.key === 'Escape' && root.dataset.vms) el('vm-close').click(); });
  // A new section size can mean a new composition, and node pages follow the new width.
  let resizeTimer = 0;
  new ResizeObserver(() => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { measure(); render(); }, 60); }).observe(root);

  D.subscribe(({theme}) => {
    // Dashledge's highlight (General, or this placement's own) is the CPU colour; its text colour is the ink.
    if (theme?.accent && CSS.supports('color', theme.accent)) root.style.setProperty('--pve-cpu', theme.accent);
    if (theme?.primary && CSS.supports('color', theme.primary)) root.style.setProperty('--pve-ink', theme.primary);
    measure(); render();
  });
  D.onData(({data, error}) => {
    stopped = error ? String(error) : '';
    if (data && typeof data === 'object' && 'history' in data) snapshot = data;
    render();
  });
  // Keep Live, Stale and the clock true while nothing new arrives.
  setInterval(render, 5000);
  measure();
  render();
})();
