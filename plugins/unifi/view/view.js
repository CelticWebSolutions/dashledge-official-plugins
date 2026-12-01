// UniFi Network view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector emits {connected, info, sites, detail}; this view picks
// its placement's site, tells the connector with `watch`, and draws the internet link,
// the clients and the devices. A compact placement keeps the internet, the counts and the
// devices that need attention.
(function () {
  const M = window.UnifiModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const KEEP_ALIVE = 2 * 60 * 1000;
  const COMPACT = 1000;
  const SHORT = 420;     // matches style.css's max-height:420px

  let data = null, stopped = '', prefs = M.settings(D.settings.values), offered = '', watching = '';

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }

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

  const ICONS = {
    gateway: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 12h.01M11 12h.01M15 12h2"/></svg>',
    switch: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="8" width="19" height="8" rx="1.5"/><path d="M6 12h1M9 12h1M12 12h1M15 12h1M18 12h1"/></svg>',
    ap: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="14" r="4.5"/><path d="M6.5 7.5a8 8 0 0 1 11 0M9 10a4.5 4.5 0 0 1 6 0"/></svg>',
    other: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="5" width="14" height="14" rx="2.5"/></svg>',
  };
  function makeRow() {
    const li = document.createElement('li');
    li.className = 'dl-row device';
    const icon = document.createElement('span'); icon.className = 'icon';
    const copy = document.createElement('span'); copy.className = 'copy';
    const name = document.createElement('b'); name.className = 'name';
    const detail = document.createElement('span'); detail.className = 'detail';
    copy.append(name, detail);
    const clients = document.createElement('span'); clients.className = 'per';
    const badge = document.createElement('span'); badge.className = 'badge';
    li.append(icon, copy, clients, badge);
    return li;
  }
  function fillRow(li, row) {
    li.dataset.tone = row.tone;
    li.dataset.flag = row.flag || 'none';
    const icon = li.querySelector('.icon');
    if (icon.dataset.kind !== row.kind) { icon.dataset.kind = row.kind; icon.innerHTML = ICONS[row.kind] || ICONS.other; }
    set(li.querySelector('.name'), row.name);
    set(li.querySelector('.detail'), row.detail || row.kindLabel);
    set(li.querySelector('.per'), row.clientsText);
    set(li.querySelector('.badge'), row.badge);
    li.setAttribute('aria-label', [row.name, row.kindLabel, row.stateLabel, row.update ? 'update available' : '', row.clientsText].filter(Boolean).join(', '));
  }

  // ---- Panels.
  function drawWan(detail, now) {
    const w = M.wan(detail, now);
    $('wan').dataset.kind = w.kind;
    set($('wanLabel'), w.label);
    set($('wanDown'), w.down.value); set($('wanDownUnit'), w.down.unit);
    set($('wanUp'), w.up.value); set($('wanUpUnit'), w.up.unit);
    const g = w.gateway;
    set($('wanGateway'), g ? [g.name, g.uptime && 'up ' + g.uptime, g.cpu && 'CPU ' + g.cpu, g.memory && 'Mem ' + g.memory].filter(Boolean).join(' · ') : '');
    set($('wanNote'), w.note);
  }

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
    $('splitWired').style.flexGrow = String(ready ? n.wired / sum : 0);
    $('splitWireless').style.flexGrow = String(ready ? n.wireless / sum : 0);
    $('splitVpn').style.flexGrow = String(ready ? n.vpn / sum : 0);
    set($('clientsNote'), s.kind === 'failed' ? s.error : s.kind === 'loading' ? 'Counting clients…'
      : s.stale ? s.note : n.partial ? 'Counted the first ' + n.clients + ' of ' + n.total + '.' : '');
  }

  function drawDevices(detail, rows, n, now) {
    const s = M.paneState(detail?.devices, now, M.MAX_AGE.devices);
    const compact = $('main').dataset.size === 'compact';
    const ready = s.kind === 'ready';
    $('devicesLoading').hidden = s.kind !== 'loading';
    $('devicesFailed').hidden = s.kind !== 'failed';
    if (s.kind === 'failed') {
      set($('devicesFailedText'), s.error);
      $('devicesFailed').querySelector('[data-fix]').hidden = !s.auth;
    }
    $('devicesEmpty').hidden = !ready || rows.length > 0;
    // A compact placement lists only the devices that need attention.
    const shown = compact ? M.problems(rows) : rows;
    $('rows').hidden = !ready || !shown.length;
    $('allClear').hidden = !ready || !rows.length || shown.length > 0;
    set($('allClear'), M.allClear(n));
    // Short and compact (a strip or small split): no room for rows, so the pane is one line
    // that names what needs attention, or says all is well.
    const line = compact && window.innerHeight <= SHORT;
    const trouble = M.summary(n).slice(1).map(x => x.text).join(' · ');
    set($('devicesTitle'), line ? (trouble ? 'Needs attention' : 'Devices') : compact ? 'Needs attention' : 'Devices');
    set($('devicesCount'), !ready ? '' : line ? trouble || (rows.length ? 'All ' + n.online + ' of ' + n.devices + ' online' : 'No devices')
      : rows.length ? n.online + ' of ' + n.devices + ' online' : '');
    $('devicesCount').dataset.tone = line && trouble ? (n.offline ? 'danger' : 'warning') : '';
    if (ready) reconcile($('rows'), shown, makeRow, fillRow);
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
      const span = document.createElement('span');
      span.textContent = stat.text;
      if (stat.tone) span.dataset.tone = stat.tone;
      return span;
    }));
  }

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'noSite', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('stage').hidden = Boolean(id);
    $('main').dataset.state = id || 'ready';
  }

  function draw() {
    const now = Date.now();
    $('main').dataset.size = window.innerWidth < COMPACT ? 'compact' : 'wide';
    const {site, missing} = M.chooseSite(data?.sites, prefs.site);
    const detail = site ? data?.detail?.[site.id] : null;
    drawHeader(detail, M.siteLabel(data?.sites, site), now);
    if (stopped && !data) {
      set($('stoppedText'), 'The UniFi connector stopped: ' + stopped);
      drawStats([]);
      return show('stopped');
    }
    if (!data) { drawStats([]); return show('loading'); }
    if (!data.connected) { drawStats([]); return show('unconnected'); }
    const sites = M.paneState(data.sites, now, M.MAX_AGE.sites);
    if (sites.kind === 'failed') {
      set($('unavailableText'), sites.error);
      $('unavailable').querySelector('[data-fix]').hidden = !sites.auth;
      drawStats([]);
      return show('unavailable');
    }
    if (sites.kind === 'loading') { drawStats([]); return show('loading'); }
    if (missing || !site) {
      set($('noSiteText'), missing ? 'The site this placement showed is gone from the console.' : 'This console has no UniFi sites.');
      drawStats([]);
      return show('noSite');
    }
    show('');
    const rows = M.deviceRows(detail, now);
    const n = M.counts(detail, rows);
    drawStats(detail?.devices?.at ? M.summary(n) : []);
    drawWan(detail, now);
    drawClients(detail, n, now);
    drawDevices(detail, rows, n, now);
  }

  D.subscribe(state => {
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
    if (target.hasAttribute('data-retry')) watch(true);
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // Keep watching while on screen, and keep "Updated 5 min ago" true.
  setInterval(() => watch(), KEEP_ALIVE);
  setInterval(draw, 30 * 1000);

  draw();
})();
