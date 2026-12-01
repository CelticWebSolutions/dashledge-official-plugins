// Cloudflare view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads Cloudflare and emits {zones, tunnels, pages,
// analytics}. This view filters them by its placement's settings, lists zones with their
// traffic beside tunnels and failed Pages builds, and puts anything in trouble first.
// A tapped row opens its page in the Cloudflare dashboard.
(function () {
  const M = window.CloudflareModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);

  let data = null, stopped = '', prefs = M.settings(D.settings.values), shown = '', chosen = false, offered = '';

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  const html = markup => { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild; };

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

  // A row opens its page from the tap itself: Dashledge opens a link only right after one.
  function open(button) {
    const url = button.dataset.url;
    if (!url) return;
    D.openLink(url).catch(() => { button.title = 'Dashledge couldn’t open this page.'; });
  }

  const CHEVRON = '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>';

  // ---- Zone rows, like a row of the dashboard's zone list: the name and plan, a status
  // badge, then the readings, requests first. Each reading keeps its column's width.
  const makeZone = () => html(`
    <li class="item"><button class="row zone" type="button">
      <span class="c-name who"><b class="name"></b><span class="sub"></span></span>
      <span class="c-status"><span class="badge"><span class="bdot" aria-hidden="true"></span><span class="blabel"></span></span></span>
      <span class="c-num c-req"><strong></strong><span class="unit">requests</span></span>
      <span class="c-num c-cached"><strong></strong><span class="unit">cached</span></span>
      <span class="c-num c-threats"><strong></strong><span class="unit">threats</span></span>
      <span class="c-num c-bytes"><strong></strong><span class="unit">served</span></span>
      <span class="missing"></span>
      <span class="c-chev">${CHEVRON}</span>
    </button></li>`);
  function fillZone(li, row) {
    const b = li.firstChild;
    b.dataset.tone = row.tone;
    b.dataset.traffic = row.traffic;
    b.dataset.url = row.url;
    b.disabled = !row.url;
    set(b.querySelector('.name'), row.name);
    // Healthy zones say their plan, and their account when the token sees several.
    const several = new Set((data.zones.items || []).map(z => z.accountId)).size > 1;
    set(b.querySelector('.sub'), row.tone === 'ok' ? [row.plan, several ? row.accountName : ''].filter(Boolean).join(' · ') || row.label
      : row.note || row.label);
    set(b.querySelector('.blabel'), row.label);
    set(b.querySelector('.c-req strong'), row.requests);
    set(b.querySelector('.c-cached strong'), row.cached);
    set(b.querySelector('.c-threats strong'), row.threats);
    set(b.querySelector('.c-bytes strong'), row.bandwidth);
    set(b.querySelector('.missing'), row.traffic === 'unavailable' ? 'No analytics for this zone' : row.traffic === 'failed' ? 'Traffic didn’t load' : row.traffic === 'loading' ? 'Loading traffic…' : row.traffic === 'none' ? 'Not serving traffic' : '');
    b.setAttribute('aria-label', [row.name, row.label, row.requests && row.requests + ' requests', row.cached && row.cached + ' cached', row.threats && row.threats + ' threats', 'Opens the Cloudflare dashboard'].filter(Boolean).join(', '));
  }

  // ---- Tunnel and Pages rows, like Zero Trust's tunnel list: name, detail, status badge.
  const makeTunnel = () => html(`
    <li class="item"><button class="row tunnel" type="button">
      <span class="c-name who"><b class="name"></b><span class="sub"></span></span>
      <span class="c-status"><span class="badge"><span class="bdot" aria-hidden="true"></span><span class="blabel"></span></span></span>
      <span class="c-chev">${CHEVRON}</span>
    </button></li>`);
  function fillTunnel(li, row) {
    const b = li.firstChild;
    b.dataset.tone = row.tone;
    b.dataset.kind = row.kind;
    b.dataset.url = row.url;
    b.disabled = !row.url;
    set(b.querySelector('.name'), row.name);
    set(b.querySelector('.sub'), row.detail);
    set(b.querySelector('.blabel'), row.label);
    b.setAttribute('aria-label', [row.kind === 'pages' ? 'Pages project ' + row.name : 'Tunnel ' + row.name, row.label, row.detail].join(', '));
  }

  // ---- The Analytics overview (the full Edge): totals over every measured zone and the
  // requests per hour, as the dashboard's overview shows them.
  function drawOverview(zones, now) {
    const o = M.overview(zones);
    const a = M.paneState(data.analytics, now, M.MAX_AGE.analytics);
    $('overviewPane').dataset.ready = String(Boolean(o));
    set($('overviewRange'), o ? (o.span > 24 ? 'Last 3 days' : 'Last 24 hours') + ' · ' + o.zones + (o.zones === 1 ? ' zone' : ' zones') : '');
    set($('overviewState'), o ? '' : a.kind === 'loading' ? 'Loading traffic…' : a.kind === 'failed' ? 'Traffic unavailable: ' + a.error
      : zones.length ? 'No traffic analytics for these zones.' : 'No zones to measure.');
    $('overviewState').hidden = Boolean(o);
    $('kpis').hidden = !o;
    $('chart').hidden = !o;
    if (!o) return;
    set($('kpiRequests'), o.requests);
    set($('kpiCached'), o.cached);
    set($('kpiThreats'), o.threats);
    set($('kpiServed'), o.served);
    set($('chartPeak'), 'Peak ' + o.peak);
    set($('chartFrom'), o.span > 24 ? '3 days ago' : '24 h ago');
    const d = M.sparkPath(o.hours, 240, 100);
    const path = $('chartPath');
    if (path.getAttribute('d') !== d) path.setAttribute('d', d);
  }

  // ---- Whole rows only. Each list is cut to a whole number of rows that fills its card, the
  // rows share the height that's left, and the list snaps to them, with room after the last
  // so the last page lands whole too. Measured again only when the rows, size or fonts change.
  const fits = {};
  function fit(list) {
    const items = [...list.children];
    const clear = () => { list.style.removeProperty('height'); list.style.removeProperty('--row-h'); list.style.removeProperty('--tail'); };
    if (list.hidden || !items.length || !list.offsetParent) { fits[list.id] = ''; return clear(); }
    const card = list.parentElement;
    const key = [items.map(el => el.dataset.key).join(','), card.clientWidth, card.clientHeight, document.documentElement.dataset.mode].join('|');
    if (fits[list.id] === key) return;
    fits[list.id] = key;
    clear();
    const H = Math.floor(list.getBoundingClientRect().height);
    const natural = Math.ceil(Math.max(...items.map(el => el.firstChild.getBoundingClientRect().height)));
    const n = Math.max(1, Math.floor(H / natural));
    const rowH = items.length > n ? Math.floor(H / n) : natural;
    list.style.setProperty('--row-h', rowH + 'px');
    if (items.length > n) {
      list.style.height = n * rowH + 'px';
      const pages = Math.ceil(items.length / n);
      const tail = pages * n * rowH - items.length * rowH;
      if (tail > 0) list.style.setProperty('--tail', tail + 'px');
    } else list.style.height = items.length * rowH + 'px';
  }
  // The header's figures: those that would wrap past the one line are left out, last first,
  // so the problems, listed first, always stay.
  function fitStats() {
    const spans = [...$('stats').children];
    for (const el of spans) el.hidden = false;
    if (!spans.length || !$('stats').offsetParent) return;
    const shown = spans.filter(el => el.offsetParent);
    const top = shown[0]?.offsetTop;
    for (const el of shown) if (el.offsetTop > top) el.hidden = true;
  }
  function fitAll() { fit($('zoneList')); fit($('tunnelList')); fitStats(); }

  // ---- Panes and states.
  function paneFailure(name, s) {
    const failed = $(name + 'Failed');
    failed.hidden = s.kind !== 'failed';
    if (s.kind === 'failed') {
      set($(name + 'FailedText'), s.error);
      const fix = failed.querySelector('[data-fix]');
      if (fix) fix.hidden = !s.auth;
    }
    $(name + 'Loading').hidden = s.kind !== 'loading';
  }

  function drawZones(rows, now) {
    const s = M.paneState(data.zones, now, M.MAX_AGE.zones);
    paneFailure('zones', s);
    const ready = s.kind === 'ready';
    $('zoneList').hidden = !ready || !rows.length;
    $('zonesEmpty').hidden = !ready || rows.length > 0;
    const all = (data.zones.items || []).length;
    set($('zonesEmptyText'), all ? 'None of the chosen zones or accounts are on this token.' : 'This API token can’t see any zones. Check its Zone Resources.');
    // A token without zones needs its connection fixed, not this placement's choices.
    set($('zonesEmptyAction'), all ? 'Change what’s shown' : 'Check connection');
    // The window shown, and whether Cloudflare kept less than asked for.
    const narrow = prefs.window === '72h' && data.analytics?.at && data.analytics.span < 72;
    set($('zonesCount'), rows.length ? rows.length + (rows.length === 1 ? ' zone · ' : ' zones · ') + (narrow || prefs.window === '24h' ? 'last 24 h' : 'last 3 days') : '');
    const a = M.paneState(data.analytics, now, M.MAX_AGE.analytics);
    const note = $('trafficNote');
    const text = narrow ? 'Cloudflare keeps 24 hours of hourly traffic for these zones, so that’s what’s shown.'
      : a.kind === 'failed' ? 'Traffic unavailable: ' + a.error
      : a.partial ? 'Some zones’ traffic didn’t load: ' + data.analytics.partialError.message
      : data.analytics?.skipped ? 'Traffic for the first 100 zones only.' : '';
    set(note, text);
    note.hidden = !ready || !text;
    if (ready) reconcile($('zoneList'), rows, makeZone, fillZone);
  }

  function drawTunnels(rows, now) {
    const s = M.paneState(data.tunnels, now, M.MAX_AGE.tunnels);
    $('tunnelsDenied').hidden = s.kind !== 'denied';
    paneFailure('tunnels', s.kind === 'denied' ? {kind: 'denied'} : s);
    const ready = s.kind === 'ready' || (s.kind === 'denied' && rows.length > 0);
    $('tunnelList').hidden = !ready || !rows.length;
    $('tunnelsEmpty').hidden = s.kind !== 'ready' || rows.length > 0;
    set($('tunnelsEmptyText'), 'No Cloudflare Tunnels on ' + (prefs.accounts.includes('*') ? 'this token’s accounts.' : 'the chosen accounts.'));
    const tunnels = rows.filter(r => r.kind === 'tunnel');
    const healthy = tunnels.filter(r => r.tone === 'ok').length;
    set($('tunnelsCount'), tunnels.length ? healthy + ' of ' + tunnels.length + ' healthy' : '');
    if (ready) reconcile($('tunnelList'), rows, makeTunnel, fillTunnel);
  }

  function drawHeader(now, zones, tunnels) {
    set($('server'), data ? D.displayName(data.name) || '' : '');
    const f = M.freshness(data, now);
    const status = $('status');
    status.dataset.kind = data?.connected === false ? 'loading' : f.kind;
    set($('statusText'), data?.connected === false ? 'Not set up' : f.label);
    set($('statusShort'), f.short || '');
    status.title = f.note;
    // A refused token is fixed in its connection, not by trying again.
    const action = $('statusRetry');
    action.hidden = f.kind !== 'stale';
    set(action, f.auth ? 'Check connection' : 'Retry');
    action.toggleAttribute('data-retry', !f.auth);
    action.toggleAttribute('data-fix', Boolean(f.auth));
    status.dataset.auth = String(Boolean(f.auth));
    const stats = data?.zones?.at ? M.stats(zones, tunnels) : [];
    const box = $('stats');
    const key = JSON.stringify(stats);
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      box.replaceChildren(...stats.map(stat => {
        const span = document.createElement('span');
        span.textContent = stat.text;
        if (stat.tone) span.dataset.tone = stat.tone;
        if (stat.traffic) span.dataset.traffic = 'true';
        return span;
      }));
    }
  }

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('stage').hidden = Boolean(id);
    $('main').dataset.state = id || 'ready';
  }

  function select(pane) {
    shown = pane;
    $('main').dataset.show = pane;
    $('tabZones').setAttribute('aria-pressed', String(pane === 'zones'));
    $('tabTunnels').setAttribute('aria-pressed', String(pane === 'tunnels'));
    fitAll();
  }

  // Offer the accounts and zones this token sees to the placement's settings.
  function offer() {
    if (!data?.zones?.at) return;
    const o = M.offers(data);
    const key = JSON.stringify(o);
    if (key === offered) return;
    offered = key;
    Promise.all([D.settings.offer('accounts', o.accounts), D.settings.offer('zones', o.zones)]).catch(() => { offered = ''; });
  }

  function draw() {
    const now = Date.now();
    const zones = data ? M.zoneRows(data, prefs) : [];
    const tunnels = data ? M.tunnelRows(data, prefs, now) : [];
    drawHeader(now, zones, tunnels);
    if (stopped && !data) {
      set($('stoppedText'), 'The Cloudflare connector stopped: ' + stopped);
      return show('stopped');
    }
    if (!data) return show('loading');
    if (!data.connected) return show('unconnected');
    // Nothing read yet and the zones failed: one message for the widget.
    const z = M.paneState(data.zones, now, M.MAX_AGE.zones);
    if (z.kind === 'failed') {
      set($('unavailableText'), z.error);
      $('unavailable').querySelector('[data-fix]').hidden = !z.auth;
      return show('unavailable');
    }
    show('');
    offer();
    const bad = rows => rows.filter(r => r.tone === 'failed' || r.tone === 'warning').length;
    set($('tabZonesCount'), bad(zones) ? String(bad(zones)) : zones.length ? String(zones.length) : '');
    set($('tabTunnelsCount'), bad(tunnels) ? String(bad(tunnels)) : '');
    $('tabZones').dataset.alert = String(bad(zones) > 0);
    $('tabTunnels').dataset.alert = String(bad(tunnels) > 0);
    drawOverview(zones, now);
    drawZones(zones, now);
    drawTunnels(tunnels, now);
    // A small placement opens on the pane its setting names, decided once the tunnels are
    // in, and then stays where the user puts it.
    if (!chosen && (data.tunnels?.at || data.tunnels?.denied)) { select(M.firstPane(prefs.first, tunnels)); chosen = true; }
    else if (!shown) select(prefs.first === 'tunnels' ? 'tunnels' : 'zones');
    fitAll();
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    draw();
  }

  // Cloudflare's light or dark dashboard: the placement's Appearance, else Dashledge's theme.
  function applyMode(state) {
    const mode = M.mode(prefs, state?.theme);
    if (document.documentElement.dataset.mode !== mode) { document.documentElement.dataset.mode = mode; fits.zoneList = fits.tunnelList = ''; }
  }

  D.subscribe(state => {
    const next = M.settings(state.settings);
    if (next.first !== prefs.first) chosen = false;
    prefs = next;
    applyMode(state);
    draw();
  });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'zones' in next) data = next;
    draw();
  });
  if (D.settings.onRefresh) D.settings.onRefresh(() => { offered = ''; retry(); });

  window.addEventListener('resize', draw);
  if (document.fonts) document.fonts.ready.then(() => { fits.zoneList = fits.tunnelList = ''; fitAll(); });
  // Where the chip has no room for its own Retry, the stale chip itself retries.
  $('status').addEventListener('click', event => {
    if ($('status').dataset.kind !== 'stale' || event.target.closest('button')) return;
    if ($('status').dataset.auth === 'true') D.settings.open(); else retry();
  });
  for (const tab of [$('tabZones'), $('tabTunnels')]) tab.addEventListener('click', () => { chosen = true; select(tab.dataset.pane); });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.classList.contains('row')) return open(target);
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // Keep "Updated 5 min ago" and "No connections for 2 h" true while nothing new arrives.
  setInterval(draw, 60 * 1000);

  draw();
})();
