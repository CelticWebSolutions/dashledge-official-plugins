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

  // ---- Zone rows: status, name, then the readings, requests first.
  const makeZone = () => html(`
    <li class="item"><button class="dl-row zone" type="button">
      <span class="dot" aria-hidden="true"></span>
      <span class="who"><b class="name"></b><span class="sub"></span></span>
      <span class="val req"><strong></strong><span class="dl-unit">requests</span></span>
      <span class="val cached"><strong></strong><span class="dl-unit">cached</span></span>
      <span class="val threats"><strong></strong><span class="dl-unit">threats</span></span>
      <span class="val bytes"><strong></strong><span class="dl-unit">served</span></span>
      <span class="val spark"><svg viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden="true"><path/></svg><span class="dl-unit">per hour</span></span>
      <span class="missing"></span>
      ${CHEVRON}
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
      : [row.label, row.note].filter(Boolean).join(' · '));
    set(b.querySelector('.req strong'), row.requests);
    set(b.querySelector('.cached strong'), row.cached);
    set(b.querySelector('.threats strong'), row.threats);
    set(b.querySelector('.bytes strong'), row.bandwidth);
    const d = M.sparkPath(row.hours, 120, 32);
    const path = b.querySelector('.spark path');
    if (path.getAttribute('d') !== d) path.setAttribute('d', d);
    set(b.querySelector('.missing'), row.traffic === 'unavailable' ? 'No analytics for this zone' : row.traffic === 'failed' ? 'Traffic didn’t load' : row.traffic === 'loading' ? 'Loading traffic…' : row.traffic === 'none' ? 'Not serving traffic' : '');
    b.setAttribute('aria-label', [row.name, row.label, row.requests && row.requests + ' requests', row.cached && row.cached + ' cached', row.threats && row.threats + ' threats', 'Opens the Cloudflare dashboard'].filter(Boolean).join(', '));
  }

  // ---- Tunnel and Pages rows.
  const makeTunnel = () => html(`
    <li class="item"><button class="dl-row tunnel" type="button">
      <span class="dot" aria-hidden="true"></span>
      <span class="who"><b class="name"></b><span class="sub"></span></span>
      <span class="state"></span>
      ${CHEVRON}
    </button></li>`);
  function fillTunnel(li, row) {
    const b = li.firstChild;
    b.dataset.tone = row.tone;
    b.dataset.kind = row.kind;
    b.dataset.url = row.url;
    b.disabled = !row.url;
    set(b.querySelector('.name'), row.name);
    set(b.querySelector('.sub'), row.detail);
    set(b.querySelector('.state'), row.label);
    b.setAttribute('aria-label', [row.kind === 'pages' ? 'Pages project ' + row.name : 'Tunnel ' + row.name, row.label, row.detail].join(', '));
  }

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
    set($('zonesCount'), rows.length ? (narrow || prefs.window === '24h' ? 'Last 24 h' : 'Last 3 days') : '');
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
    drawZones(zones, now);
    drawTunnels(tunnels, now);
    // A small placement opens on the pane its setting names, decided once the tunnels are
    // in, and then stays where the user puts it.
    if (!chosen && (data.tunnels?.at || data.tunnels?.denied)) { select(M.firstPane(prefs.first, tunnels)); chosen = true; }
    else if (!shown) select(prefs.first === 'tunnels' ? 'tunnels' : 'zones');
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    draw();
  }

  D.subscribe(state => {
    const next = M.settings(state.settings);
    if (next.first !== prefs.first) chosen = false;
    prefs = next;
    draw();
  });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'zones' in next) data = next;
    draw();
  });
  if (D.settings.onRefresh) D.settings.onRefresh(() => { offered = ''; retry(); });

  window.addEventListener('resize', draw);
  // Where the chip has no room for its own Retry, the stale chip itself retries.
  $('status').addEventListener('click', event => {
    if ($('status').dataset.kind !== 'stale' || event.target.closest('button')) return;
    if ($('status').dataset.auth === 'true') D.settings.open(); else retry();
  });
  for (const tab of [$('tabZones'), $('tabTunnels')]) tab.addEventListener('click', () => { chosen = true; select(tab.dataset.pane); });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.classList.contains('zone') || target.classList.contains('tunnel')) return open(target);
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // Keep "Updated 5 min ago" and "No connections for 2 h" true while nothing new arrives.
  setInterval(draw, 60 * 1000);

  draw();
})();
