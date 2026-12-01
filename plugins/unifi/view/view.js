// UniFi Network view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector emits {connected, info, sites, detail}; this view picks
// its placement's site, tells the connector with `watch`, and draws, in the look of UniFi
// Network's dashboard: the gateway, the internet's ↓/↑ over the last 15 minutes, the clients
// by type, the busiest access points and the devices. Light or dark follows the placement's
// Appearance setting, else Dashledge's theme. Layouts follow the placement's size in
// reference pixels (the size divided by --px-scale): wide, medium or compact, and short (a
// strip) or narrow (a small split).
(function () {
  const M = window.UnifiModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const KEEP_ALIVE = 2 * 60 * 1000;
  const WIDE = 1500, MEDIUM = 1000, SHORT = 420, NARROW = 500;
  const SVG = 'http://www.w3.org/2000/svg';

  let data = null, stopped = '', prefs = M.settings(D.settings.values), offered = '', watching = '';
  let themeMode = 'light', show = 'all';

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  function attr(el, name, value) { if (el.getAttribute(name) !== value) el.setAttribute(name, value); }
  function span(cls) { const el = document.createElement('span'); el.className = cls; return el; }

  // ---- Telling the connector which site this placement shows.
  async function watch(refresh = false) {
    const {site} = M.chooseSite(data?.sites, prefs.site);
    watching = prefs.site || '';
    try {
      await D.command('watch', {site: prefs.site || site?.id || '', refresh});
      if (refresh) stopped = '';
    } catch (error) {
      stopped = String(error?.message || error);
    }
    draw();
  }

  function offerSites() {
    const options = M.offer(data?.sites);
    const key = JSON.stringify(options);
    if (!options.length || key === offered) return;
    offered = key;
    D.settings.offer('site', options).catch(() => { offered = ''; });
  }

  // ---- Light or dark, and the placement's size in reference pixels.
  function layout() {
    const theme = M.mode(prefs.appearance, themeMode);
    if (document.documentElement.dataset.theme !== theme) document.documentElement.dataset.theme = theme;
    const main = $('main');
    const scale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1;
    const w = window.innerWidth / scale, h = window.innerHeight / scale;
    const size = w >= WIDE ? 'wide' : w >= MEDIUM ? 'medium' : 'compact';
    if (main.dataset.size !== size) main.dataset.size = size;
    const short = String(size === 'compact' && h <= SHORT), narrow = String(w < NARROW);
    if (main.dataset.short !== short) main.dataset.short = short;
    if (main.dataset.narrow !== narrow) main.dataset.narrow = narrow;
  }

  // ---- Keyed reuse, so a refresh never rebuilds rows or loses the scroll position.
  function reconcile(list, rows, make, fill) {
    const existing = new Map([...list.children].map(el => [el.dataset.key, el]));
    rows.forEach((row, i) => {
      let el = existing.get(row.key);
      if (el) existing.delete(row.key); else { el = make(); el.dataset.key = row.key; }
      fill(el, row);
      if (list.children[i] !== el) list.insertBefore(el, list.children[i] || null);
    });
    for (const el of existing.values()) el.remove();
  }

  // Neutral line drawings of each kind of device (not Ubiquiti's product images).
  const ICONS = {
    gateway: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7.5" width="18" height="9" rx="2"/><path d="M6.5 12h.01M9.5 12h.01M14 12h3.5"/></svg>',
    switch: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="8.5" width="19" height="7" rx="1.5"/><path d="M5.5 12h1M8.5 12h1M11.5 12h1M14.5 12h1M17.5 12h1"/></svg>',
    ap: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.2"/></svg>',
    other: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2.5"/></svg>',
  };
  function makeRow() {
    const li = document.createElement('li');
    li.className = 'device';
    const who = span('who'), copy = span('copy');
    const name = document.createElement('b'); name.className = 'name';
    copy.append(name, span('model'));
    who.append(span('dot'), span('icon'), copy);
    const state = span('state');
    state.append(span('badge'));
    li.append(who, span('num clients-n'), span('num uptime'), state);
    return li;
  }
  function fillRow(li, row) {
    if (li.dataset.tone !== row.tone) li.dataset.tone = row.tone;
    const flag = row.flag || 'none';
    if (li.dataset.flag !== flag) li.dataset.flag = flag;
    const icon = li.querySelector('.icon');
    // The icons are this file's own fixed markup, never server text.
    if (icon.dataset.kind !== row.kind) { icon.dataset.kind = row.kind; icon.innerHTML = ICONS[row.kind] || ICONS.other; }
    set(li.querySelector('.name'), row.name);
    set(li.querySelector('.model'), [row.model || row.kindLabel, row.update && row.firmware ? 'Firmware ' + row.firmware : ''].filter(Boolean).join(' · '));
    set(li.querySelector('.clients-n'), row.clients === null ? '' : String(row.clients));
    set(li.querySelector('.uptime'), row.uptime);
    set(li.querySelector('.badge'), row.flag === 'update' ? 'Update available' : row.stateLabel);
    attr(li, 'aria-label', [row.name, row.kindLabel, row.stateLabel, row.update ? 'update available' : '', row.clientsText].filter(Boolean).join(', '));
  }

  // ---- The gateway column.
  function drawSide(w, n, rows) {
    const g = w.gateway;
    $('side').dataset.kind = w.kind;
    set($('gwName'), g ? g.name : 'No gateway');
    set($('gwModel'), [g?.model, data?.info?.version ? 'UniFi Network ' + data.info.version : ''].filter(Boolean).join(' · '));
    set($('gwUptime'), g?.uptime || '–');
    set($('gwCpu'), g?.cpu || '–');
    set($('gwMem'), g?.memory || '–');
    set($('gwHealthText'), w.kind === 'none' ? 'Not measured' : w.label);
    const live = w.kind === 'online' || w.kind === 'stale';
    set($('gwDown'), live ? M.rateText(w.rx) : '');
    set($('gwUp'), live ? M.rateText(w.tx) : '');
    // "5 of 7 online", then the problems in their colours.
    const box = $('gwDevices');
    const parts = rows.length ? M.summary(n) : [{text: 'None'}];
    const key = JSON.stringify(parts);
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      const nodes = [];
      parts.forEach((p, i) => {
        if (i) nodes.push(document.createTextNode(' · '));
        const el = span(p.tone === 'danger' && i ? 'bad' : p.tone === 'update' ? 'upd' : p.tone === 'warning' ? 'bad' : '');
        el.textContent = p.text;
        nodes.push(el);
      });
      box.replaceChildren(...nodes);
    }
  }

  // ---- Internet Activity.
  function drawWan(detail, now) {
    const w = M.wan(detail, now);
    const gateway = (detail?.devices?.items || []).find(d => d.kind === 'gateway');
    const st = gateway ? detail?.stats?.[gateway.id] : null;
    w.rx = st?.rx; w.tx = st?.tx;
    $('wan').dataset.kind = w.kind;
    set($('wanLabel'), w.label);
    set($('wanDown'), w.down.value); set($('wanDownUnit'), w.down.unit);
    set($('wanUp'), w.up.value); set($('wanUpUnit'), w.up.unit);
    set($('wanNote'), w.note);
    const line = M.sparkline(st?.history, now, 1000, 200, show);
    const ready = Boolean(line.down || line.up);
    $('chart').dataset.ready = String(ready);
    attr($('chartDown'), 'd', line.down);
    attr($('chartUp'), 'd', line.up);
    attr($('chartDownArea'), 'd', line.downArea);
    attr($('chartUpArea'), 'd', line.upArea);
    set($('axisTop'), ready ? M.rateText(line.top) : '');
    set($('axisMid'), ready ? M.rateText(line.top / 2) : '');
    for (const b of $('segments').children) attr(b, 'aria-pressed', String(b.dataset.show === show));
    return w;
  }

  // ---- Clients: the ring and the table of types.
  function drawClients(detail, n, now) {
    const s = M.paneState(detail?.clients, now, M.MAX_AGE.clients);
    const ready = s.kind === 'ready';
    $('clients').dataset.stale = String(ready && s.stale);
    set($('clientsTotal'), ready ? String(n.clients) : '–');
    set($('clientsWired'), ready ? String(n.wired) : '–');
    set($('clientsWireless'), ready ? String(n.wireless) : '–');
    set($('clientsVpn'), String(n.vpn));
    $('clientsVpnBox').hidden = !n.vpn;
    const sum = n.clients || 1;
    $('barWireless').style.width = (ready ? 100 * n.wireless / sum : 0).toFixed(1) + '%';
    $('barWired').style.width = (ready ? 100 * n.wired / sum : 0).toFixed(1) + '%';
    $('barVpn').style.width = (ready ? 100 * n.vpn / sum : 0).toFixed(1) + '%';
    const arcs = ready ? M.ring(n) : [];
    const g = $('ringArcs'), key = JSON.stringify(arcs);
    if (g.dataset.key !== key) {
      g.dataset.key = key;
      g.replaceChildren(...arcs.map(a => {
        const c = document.createElementNS(SVG, 'circle');
        c.setAttribute('class', 'arc ' + a.kind);
        c.setAttribute('cx', '18'); c.setAttribute('cy', '18'); c.setAttribute('r', '15.915');
        c.setAttribute('stroke-dasharray', a.length + ' ' + (100 - a.length));
        c.setAttribute('stroke-dashoffset', String(a.offset));
        return c;
      }));
    }
    // Staleness shows in the header's chip and the dimmed counts, not here.
    set($('clientsNote'), s.kind === 'failed' ? s.error : s.kind === 'loading' ? 'Counting clients…'
      : n.partial ? 'Counted the first ' + n.clients + ' of ' + n.total + '.' : '');
  }

  // ---- Most Active Access Points.
  function drawAps(rows, ready) {
    const aps = ready ? M.busiestAps(rows) : [];
    $('apsEmpty').hidden = !ready || aps.length > 0;
    reconcile($('apList'), aps, () => {
      const li = document.createElement('li');
      li.className = 'tile';
      const face = span('face');
      face.innerHTML = ICONS.ap; // this file's own markup
      face.append(span('count'));
      li.append(face, span('tname'));
      return li;
    }, (li, row) => {
      set(li.querySelector('.count'), String(row.clients));
      set(li.querySelector('.tname'), row.name);
      attr(li, 'aria-label', row.name + ', ' + row.clientsText);
    });
  }

  function drawDevices(detail, rows, n, now) {
    const s = M.paneState(detail?.devices, now, M.MAX_AGE.devices);
    const ready = s.kind === 'ready';
    $('devicesLoading').hidden = s.kind !== 'loading';
    $('devicesFailed').hidden = s.kind !== 'failed';
    if (s.kind === 'failed') {
      set($('devicesFailedText'), s.error);
      $('devicesFailed').querySelector('[data-fix]').hidden = !s.auth;
    }
    $('devicesEmpty').hidden = !ready || rows.length > 0;
    $('rows').hidden = !ready || !rows.length;
    $('columns').hidden = !ready || !rows.length;
    set($('devicesCount'), ready && rows.length ? n.online + ' of ' + n.devices + ' online' : '');
    if (ready) { reconcile($('rows'), rows, makeRow, fillRow); fitRows(); }
    drawAps(rows, ready);
    drawSummary(s, rows, n);
  }

  // The list shows whole rows only, so none is cut through its text; the rest scroll.
  function fitRows() {
    const list = $('rows');
    list.style.maxHeight = '';
    const first = list.firstElementChild;
    if (list.hidden || !first) return;
    const room = list.clientHeight, row = first.getBoundingClientRect().height;
    if (row > 0 && room > 0 && list.scrollHeight > room + 1) list.style.maxHeight = Math.max(row, Math.floor(room / row) * row) + 'px';
  }

  // The one line a strip keeps: "5 of 7 online · 1 offline · 1 update".
  function drawSummary(s, rows, n) {
    const box = $('summary'), text = $('summaryText');
    let parts, tone;
    if (s.kind === 'loading') { parts = [{text: 'Loading devices…'}]; tone = 'none'; }
    else if (s.kind === 'failed') { parts = [{text: s.error, tone: 'danger'}]; tone = 'danger'; }
    else if (!rows.length) { parts = [{text: 'No devices on this site'}]; tone = 'none'; }
    else {
      const all = M.summary(n);
      parts = [{text: all[0].text, strong: true}, ...all.slice(1)];
      if (all.length === 1) parts.push({text: 'all up to date'});
      tone = n.offline ? 'danger' : n.warnings ? 'warning' : n.updates ? 'update' : 'ok';
    }
    box.dataset.tone = tone;
    const key = JSON.stringify(parts);
    if (text.dataset.key === key) return;
    text.dataset.key = key;
    const nodes = [];
    parts.forEach((p, i) => {
      if (i) nodes.push(document.createTextNode(' · '));
      const el = document.createElement(p.strong ? 'b' : 'span');
      el.textContent = p.text;
      if (p.tone) el.className = p.tone;
      nodes.push(el);
    });
    text.replaceChildren(...nodes);
  }

  function drawHeader(detail, siteName, now) {
    set($('server'), data ? D.displayName(siteName) || '' : '');
    const f = M.freshness(detail, now);
    const status = $('status');
    // The console refused or didn't answer before any site was read: not "Connecting".
    const sites = data?.connected ? M.paneState(data.sites, now, M.MAX_AGE.sites) : null;
    const failed = sites?.kind === 'failed';
    status.dataset.kind = data?.connected === false ? 'loading' : failed ? 'problem' : f.kind;
    set($('statusText'), data?.connected === false ? 'Not set up' : failed ? (sites.auth ? 'Key refused' : 'Unavailable') : f.label);
    set($('statusShort'), f.short || '');
    status.title = f.note;
    $('statusRetry').hidden = f.kind !== 'stale';
  }

  function drawStats(stats) {
    const box = $('stats');
    const key = JSON.stringify(stats);
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.replaceChildren(...stats.map(stat => {
      const el = document.createElement('span');
      el.textContent = stat.text;
      if (stat.tone) el.dataset.tone = stat.tone;
      return el;
    }));
  }

  function showPanel(id) {
    for (const panel of ['loading', 'unconnected', 'noSite', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('stage').hidden = Boolean(id);
    $('main').dataset.state = id || 'ready';
  }

  function draw() {
    const now = Date.now();
    layout();
    const {site, missing} = M.chooseSite(data?.sites, prefs.site);
    const detail = site ? data?.detail?.[site.id] : null;
    drawHeader(detail, M.siteLabel(data?.sites, site), now);
    if (stopped && !data) {
      set($('stoppedText'), 'The UniFi connector stopped: ' + stopped);
      drawStats([]);
      return showPanel('stopped');
    }
    if (!data) { drawStats([]); return showPanel('loading'); }
    if (!data.connected) { drawStats([]); return showPanel('unconnected'); }
    const sites = M.paneState(data.sites, now, M.MAX_AGE.sites);
    if (sites.kind === 'failed') {
      set($('unavailableTitle'), sites.auth ? 'The console refused the API key' : 'Can’t reach the console');
      set($('unavailableText'), sites.error);
      $('unavailable').querySelector('[data-fix]').hidden = !sites.auth;
      drawStats([]);
      return showPanel('unavailable');
    }
    if (sites.kind === 'loading') { drawStats([]); return showPanel('loading'); }
    if (missing || !site) {
      // The console answers; there's just nothing to show for this placement.
      $('status').dataset.kind = 'idle';
      set($('statusText'), missing ? 'No site' : 'No sites');
      $('statusRetry').hidden = true;
      set($('noSiteTitle'), missing ? 'Site not found' : 'No sites');
      set($('noSiteText'), missing ? 'The site this placement showed is gone from the console.' : 'This console has no UniFi sites.');
      drawStats([]);
      return showPanel('noSite');
    }
    showPanel('');
    const rows = M.deviceRows(detail, now);
    const n = M.counts(detail, rows);
    drawStats(detail?.devices?.at && rows.length ? M.summary(n) : []);
    const w = drawWan(detail, now);
    drawSide(w, n, rows);
    drawClients(detail, n, now);
    drawDevices(detail, rows, n, now);
  }

  D.subscribe(state => {
    themeMode = state.theme?.mode === 'dark' ? 'dark' : 'light';
    const next = M.settings(state.settings);
    const changed = next.site !== prefs.site;
    prefs = next;
    if (changed) watch();
    draw();
  });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'sites' in next) {
      const first = !data;
      data = next;
      offerSites();
      // A chosen site the connector isn't reading yet: ask for it.
      const {site} = M.chooseSite(data.sites, prefs.site);
      if (first || (site && !data.detail?.[site.id] && watching !== prefs.site)) watch();
    }
    draw();
  });

  window.addEventListener('resize', draw);
  $('status').addEventListener('click', event => {
    if ($('status').dataset.kind === 'stale' && !event.target.closest('button')) watch(true);
  });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    // The chart's All / Download / Upload: this view only, not saved.
    if (target.dataset.show) { show = target.dataset.show; draw(); return; }
    if (target.hasAttribute('data-retry')) watch(true);
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // Keep watching while on screen, and keep "Updated 5 min ago" and the chart's clock true.
  setInterval(() => watch(), KEEP_ALIVE);
  setInterval(draw, 30 * 1000);

  draw();
})();
