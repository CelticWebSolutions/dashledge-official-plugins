// UniFi Network view model: what the widget shows, with no DOM, so tests run it in Node.
// view.js draws it. Every function that depends on time takes `now`.
(function (root) {
  // Older than this, a section is stale even without an error, as after a restart.
  const MAX_AGE = {devices: 2 * 60 * 1000, clients: 2 * 60 * 1000, gateway: 60 * 1000, stats: 5 * 60 * 1000, sites: 30 * 60 * 1000};
  const KIND = {gateway: 'Gateway', switch: 'Switch', ap: 'Access point', other: 'Device'};
  const KIND_ORDER = {gateway: 0, switch: 1, ap: 2, other: 3};
  // How a device's state reads, and its tone: ok, busy (on its way back), warning or
  // offline. Offline and warning devices are flagged as problems.
  const STATE = {
    ONLINE: ['Online', 'ok'],
    OFFLINE: ['Offline', 'offline'],
    CONNECTION_INTERRUPTED: ['Connection lost', 'offline'],
    ISOLATED: ['Isolated', 'offline'],
    UPDATING: ['Updating', 'busy'],
    GETTING_READY: ['Getting ready', 'busy'],
    ADOPTING: ['Adopting', 'busy'],
    DELETING: ['Removing', 'busy'],
    PENDING_ADOPTION: ['Waiting for adoption', 'warning'],
    U5G_INCORRECT_TOPOLOGY: ['Check its placement', 'warning'],
  };

  const APPEARANCES = ['auto', 'light', 'dark'];
  const settings = values => ({site: typeof values?.site === 'string' ? values.site : '',
    appearance: APPEARANCES.includes(values?.appearance) ? values.appearance : 'auto'});
  // Light or dark: the placement's choice, else Dashledge's theme, else UniFi's default, light.
  const mode = (appearance, themeMode) => (appearance === 'light' || appearance === 'dark' ? appearance : themeMode === 'dark' ? 'dark' : 'light');

  // Bits per second as a reading and its unit, with one decimal below 10: 412 Mbps, 1.2 Gbps.
  // The integration API names its rates `…RateBps`, like ports' `speedMbps`, so they're read
  // as bits; this is the one place to change if UniFi says they're bytes.
  function rate(bps) {
    if (typeof bps !== 'number' || !Number.isFinite(bps) || bps < 0) return {value: '–', unit: 'Mbps'};
    const units = ['bps', 'Kbps', 'Mbps', 'Gbps', 'Tbps'];
    let n = bps, i = 0;
    while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
    // Below 1 Kbps, and for anything under a megabit, Mbps keeps the reading steady.
    if (i < 2) { n = bps / 1e6; i = 2; }
    const value = n === 0 ? '0' : n < 10 ? n.toFixed(1) : String(Math.round(n));
    return {value, unit: units[i]};
  }
  const rateText = bps => { const r = rate(bps); return r.value + ' ' + r.unit; };

  // Seconds as "45 s", "12 min", "5 h 05 min" or "12 d 4 h".
  function duration(total) {
    if (typeof total !== 'number' || !Number.isFinite(total) || total < 0) return '';
    if (total < 60) return Math.round(total) + ' s';
    const minutes = Math.floor(total / 60);
    if (minutes < 60) return minutes + ' min';
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + ' h ' + String(minutes % 60).padStart(2, '0') + ' min';
    return Math.floor(hours / 24) + ' d ' + (hours % 24) + ' h';
  }

  const percent = v => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) + '%' : '');

  function ageLabel(at, now) {
    if (!at) return '';
    const minutes = Math.max(0, Math.round((now - at) / 60000));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + ' min ago';
    const hours = Math.round(minutes / 60);
    if (hours < 48) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
    return Math.round(hours / 24) + ' days ago';
  }

  // The site a placement shows: the one it chose, else the console's first. `missing` when
  // the chosen site is gone from the console.
  function chooseSite(sites, chosen) {
    const items = sites?.items || [];
    if (chosen) {
      const found = items.find(s => s.id === chosen);
      if (found) return {site: found, missing: false};
      if (sites?.at) return {site: null, missing: true};
    }
    return {site: items[0] || null, missing: false};
  }

  // The site's name, worth showing only when it says something: several sites, or one
  // renamed from UniFi's "Default".
  const siteLabel = (sites, site) => (site && ((sites?.items || []).length > 1 || site.name !== 'Default') ? site.name : '');

  // The settings editor's site list.
  const offer = sites => (sites?.items || []).map(s => ({value: s.id, label: s.name}));

  // A section's state: loading (nothing yet), failed (nothing to show and the read failed),
  // or ready, which is stale when the latest read failed or the data is old.
  function paneState(section, now, maxAge) {
    const at = section?.at || 0, error = section?.error || null;
    if (!at) return error ? {kind: 'failed', error: error.message, auth: error.kind === 'auth'} : {kind: 'loading'};
    const stale = Boolean(error) || now - at > maxAge;
    const note = stale ? ['Last updated ' + ageLabel(at, now), error?.message].filter(Boolean).join(' · ') : '';
    return {kind: 'ready', stale, note, auth: error?.kind === 'auth'};
  }

  // One row per device: problems first (offline, then warnings, then firmware updates),
  // then the gateway, switches, access points and the rest, by name.
  function deviceRows(detail, now) {
    const items = detail?.devices?.items || [];
    const perDevice = detail?.clients?.perDevice || {};
    const stats = detail?.stats || {};
    return items.map(d => {
      const [stateLabel, tone] = STATE[d.state] || ['Unknown', 'warning'];
      const st = tone === 'ok' ? stats[d.id] : null;
      const fresh = Boolean(st?.at) && now - st.at <= MAX_AGE.stats;
      const update = d.updatable === true;
      const flag = tone === 'offline' ? 'offline' : tone === 'warning' ? 'warning' : update ? 'update' : '';
      const clients = d.kind === 'ap' && tone === 'ok' ? perDevice[d.id] || 0 : null;
      const figures = fresh ? [st.uptime !== null ? 'Up ' + duration(st.uptime) : '', st.cpu !== null ? 'CPU ' + percent(st.cpu) : '', st.memory !== null ? 'Mem ' + percent(st.memory) : ''].filter(Boolean) : [];
      return {
        key: 'd' + d.id, id: d.id, name: d.name, model: d.model, kind: d.kind, kindLabel: KIND[d.kind] || KIND.other,
        state: d.state, stateLabel, tone, flag, update,
        firmware: d.firmware || '',
        clients, clientsText: clients === null ? '' : clients + (clients === 1 ? ' client' : ' clients'),
        uptime: fresh ? duration(st.uptime) : '', cpu: fresh ? percent(st.cpu) : '', memory: fresh ? percent(st.memory) : '',
        detail: [d.model, update && d.firmware ? 'Firmware ' + d.firmware : '', ...figures].filter(Boolean).join(' · '),
        note: flag === 'update' ? 'Update available' + (d.firmware ? ' · now ' + d.firmware : '') : flag ? stateLabel : '',
        badge: flag === 'update' ? 'Update' : stateLabel,
        sort: [flag === 'offline' ? 0 : flag === 'warning' ? 1 : flag === 'update' ? 2 : 3, KIND_ORDER[d.kind] ?? 9],
      };
    }).sort((a, b) => a.sort[0] - b.sort[0] || a.sort[1] - b.sort[1] || a.name.localeCompare(b.name));
  }

  const problems = rows => (rows || []).filter(r => r.flag);

  // The internet: the gateway's state and its uplink's rates. The integration API has no
  // separate WAN health, so the gateway being online and reporting is the health.
  function wan(detail, now) {
    const gateway = (detail?.devices?.items || []).find(d => d.kind === 'gateway');
    if (!detail?.devices?.at) return {kind: 'loading', label: 'Connecting', down: rate(null), up: rate(null), stale: false, gateway: null, note: ''};
    if (!gateway) return {kind: 'none', label: 'No gateway', down: rate(null), up: rate(null), stale: false, gateway: null, note: 'This site has no UniFi gateway, so the internet link isn’t measured here.'};
    const [stateLabel, tone] = STATE[gateway.state] || ['Unknown', 'warning'];
    const st = detail?.stats?.[gateway.id] || null;
    const info = {name: gateway.name, model: gateway.model, uptime: '', cpu: '', memory: ''};
    if (tone !== 'ok') {
      return {kind: tone === 'busy' ? 'busy' : 'offline', label: tone === 'busy' ? stateLabel : 'Offline', down: rate(null), up: rate(null), stale: false, gateway: info,
        note: tone === 'busy' ? 'The gateway is ' + stateLabel.toLowerCase() + '.' : 'The gateway is ' + stateLabel.toLowerCase() + ', so the internet is likely down.'};
    }
    if (!st?.at) return {kind: 'loading', label: 'Online', down: rate(null), up: rate(null), stale: false, gateway: info, note: st?.error?.message || ''};
    const stale = Boolean(st.error) || now - st.at > MAX_AGE.gateway;
    Object.assign(info, {uptime: duration(st.uptime), cpu: percent(st.cpu), memory: percent(st.memory)});
    return {kind: stale ? 'stale' : 'online', label: 'Online', down: rate(st.rx), up: rate(st.tx), stale, gateway: info,
      note: stale ? ['Rates from ' + ageLabel(st.at, now), st.error?.message].filter(Boolean).join(' · ') : ''};
  }

  // The figures: devices online of all, problems, updates and the client split.
  function counts(detail, rows) {
    rows = rows || [];
    const c = detail?.clients || {};
    return {
      devices: rows.length,
      online: rows.filter(r => r.tone === 'ok').length,
      offline: rows.filter(r => r.flag === 'offline').length,
      warnings: rows.filter(r => r.flag === 'warning').length,
      updates: rows.filter(r => r.update).length,
      wired: c.wired || 0, wireless: c.wireless || 0, vpn: c.vpn || 0,
      clients: (c.wired || 0) + (c.wireless || 0) + (c.vpn || 0),
      partial: c.partial === true, total: c.total || 0,
    };
  }

  // The header's figures: [{text, tone}].
  function summary(n) {
    if (!n.devices) return [{text: 'No devices', tone: ''}];
    const out = [{text: n.online + ' of ' + n.devices + ' online', tone: n.offline ? 'danger' : ''}];
    if (n.offline) out.push({text: n.offline + ' offline', tone: 'danger'});
    if (n.warnings) out.push({text: n.warnings + (n.warnings === 1 ? ' needs attention' : ' need attention'), tone: 'warning'});
    if (n.updates) out.push({text: n.updates + (n.updates === 1 ? ' update' : ' updates'), tone: 'update'});
    return out;
  }

  // A line for a compact placement with nothing wrong.
  function allClear(n) {
    if (!n.devices) return 'No devices adopted on this site.';
    return (n.devices === 1 ? 'The device is' : 'All ' + n.devices + ' devices are') + ' online and up to date.';
  }

  // The header's status chip: live, stale (with when and why), or connecting.
  function freshness(detail, now) {
    const d = paneState(detail?.devices, now, MAX_AGE.devices), c = paneState(detail?.clients, now, MAX_AGE.clients);
    if (d.kind === 'loading' && c.kind === 'loading') return {kind: 'loading', label: 'Connecting', note: ''};
    const bad = [d, c].find(s => s.stale || s.kind === 'failed');
    if (bad) {
      const at = Math.max(detail?.devices?.at || 0, detail?.clients?.at || 0);
      const age = at ? ageLabel(at, now) : '';
      return {kind: 'stale', label: at ? 'Updated ' + age : 'Unavailable', short: age ? age[0].toUpperCase() + age.slice(1) : 'Offline', note: bad.note || bad.error || '', auth: Boolean(bad.auth)};
    }
    return {kind: 'live', label: 'Live', note: ''};
  }

  // A round axis top a little over `peak`: 1, 2, 2.5 or 5 times a power of ten (in bits per
  // second), so the chart's labels read 0, 250 and 500 Mbps rather than 0, 236 and 472.
  function niceTop(peak) {
    if (!(peak > 0)) return 0;
    const want = peak * 1.08, p = 10 ** Math.floor(Math.log10(want));
    return [1, 2, 2.5, 5, 10].map(m => m * p).find(v => v >= want);
  }

  // The gateway's recent rates as SVG paths in a width × height box: the last 15 minutes,
  // `now` at the right edge, on one scale whose top is niceTop of the highest rate shown.
  // `show` is 'all', 'down' or 'up'; the hidden series draws nothing and doesn't set the
  // scale. A gap of more than 35 s between samples breaks a line. The areas close each line
  // to the baseline for a flat fill. `peak` and `top` are in bits per second.
  const SPAN = 15 * 60 * 1000;
  function sparkline(history, now, width, height, show = 'all') {
    const samples = (Array.isArray(history) ? history : [])
      .filter(x => Array.isArray(x) && Number.isFinite(x[0]) && now - x[0] <= SPAN && x[0] <= now);
    const empty = {down: '', up: '', downArea: '', upArea: '', peak: 0, top: 0, count: samples.length};
    if (samples.length < 2) return empty;
    const val = v => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
    const cols = show === 'down' ? [1] : show === 'up' ? [2] : [1, 2];
    const peak = Math.max(0, ...samples.flatMap(x => cols.map(i => val(x[i]) ?? 0)));
    const top = niceTop(peak) || 1;
    const X = t => +(width - ((now - t) / SPAN) * width).toFixed(1);
    const Y = v => +(height - (v / top) * height).toFixed(1);
    const path = i => {
      if (!cols.includes(i)) return '';
      let d = '', prev = null;
      for (const x of samples) {
        const v = val(x[i]);
        if (v === null) { prev = null; continue; }
        d += (prev === null || x[0] - prev > 35 * 1000 ? 'M' : 'L') + X(x[0]) + ',' + Y(v) + ' ';
        prev = x[0];
      }
      return d.trim();
    };
    const area = i => {
      if (!cols.includes(i)) return '';
      const pts = samples.filter(x => val(x[i]) !== null);
      return pts.length > 1 ? 'M' + X(pts[0][0]) + ',' + height + ' ' + pts.map(x => 'L' + X(x[0]) + ',' + Y(x[i])).join(' ') + ' L' + X(pts.at(-1)[0]) + ',' + height + ' Z' : '';
    };
    return {down: path(1), up: path(2), downArea: area(1), upArea: area(2), peak, top: niceTop(peak), count: samples.length};
  }

  // Connected clients by type, for the ring: each type's share as an arc. Arcs run
  // clockwise from the top with a small gap between them, in a circle of circumference 100.
  function ring(n, gap = 1.2) {
    const kinds = [['wireless', n.wireless || 0], ['wired', n.wired || 0], ['vpn', n.vpn || 0]].filter(k => k[1] > 0);
    const total = kinds.reduce((a, k) => a + k[1], 0);
    if (!total) return [];
    const gaps = kinds.length > 1 ? gap : 0;
    let at = 0;
    return kinds.map(([kind, count]) => {
      const length = Math.max(0, (count / total) * 100 - gaps);
      const arc = {kind, count, length: +length.toFixed(2), offset: at ? +(-at).toFixed(2) : 0};
      at += (count / total) * 100;
      return arc;
    });
  }

  // Access points with their WiFi clients, busiest first.
  const busiestAps = (rows, limit = 4) => (rows || []).filter(r => r.kind === 'ap' && r.clients !== null)
    .sort((a, b) => b.clients - a.clients || a.name.localeCompare(b.name)).slice(0, limit);

  root.UnifiModel = {mode, niceTop, ring, busiestAps, sparkline, SPAN, MAX_AGE, settings, rate, rateText, duration, percent, ageLabel, chooseSite, siteLabel, offer, paneState,
    deviceRows, problems, wan, counts, summary, allClear, freshness};
})(globalThis);
