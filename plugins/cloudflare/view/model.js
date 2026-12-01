// Cloudflare view model: what each pane shows, with no DOM, so tests run it in Node.
// view.js draws it. Every function that depends on the time takes `now`, so nothing here
// reads the clock.
(function (root) {
  const MINUTE = 60 * 1000, HOUR = 60 * MINUTE;
  // Older than this, a section's data is stale even without an error, as after a restart.
  const MAX_AGE = {zones: 10 * MINUTE, tunnels: 5 * MINUTE, pages: 20 * MINUTE, analytics: 20 * MINUTE};
  const RANK = {failed: 0, warning: 1, ok: 2, muted: 3};
  const MAX_OFFER = 64;
  const DASH = 'https://dash.cloudflare.com/';
  const ZERO_TRUST = 'https://one.dash.cloudflare.com/';

  const list = v => (Array.isArray(v) && v.length ? v.filter(x => typeof x === 'string') : ['*']);

  // This placement's settings, tidied.
  function settings(values) {
    return {
      accounts: list(values?.accounts),
      zones: list(values?.zones),
      window: values?.window === '72h' ? '72h' : '24h',
      first: ['zones', 'tunnels'].includes(values?.first) ? values.first : 'auto',
      appearance: ['light', 'dark'].includes(values?.appearance) ? values.appearance : 'auto',
    };
  }
  // Light or dark: this placement's Appearance, or Dashledge's theme when it's Automatic.
  function mode(prefs, theme) {
    if (prefs?.appearance === 'light' || prefs?.appearance === 'dark') return prefs.appearance;
    return theme?.mode === 'light' ? 'light' : 'dark';
  }
  const picked = (chosen, value) => chosen.includes('*') || chosen.includes(value);

  // ---- Numbers.
  function count(n) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return '';
    if (n < 1000) return String(Math.round(n));
    const units = ['k', 'M', 'B', 'T'];
    let i = -1;
    while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
    return (n >= 100 ? Math.round(n) : n.toFixed(1).replace(/\.0$/, '')) + units[i];
  }
  function bytes(n) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return '';
    if (n === 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    let i = 0;
    while (n >= 1000 && i < units.length - 1) { n /= 1000; i++; }
    return (n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)) + ' ' + units[i];
  }
  // The share cached, as "64%", or "–" with nothing to share.
  const percent = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) + '%' : '–');

  function ageLabel(at, now) {
    if (!at) return '';
    const minutes = Math.max(0, Math.round((now - at) / MINUTE));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + ' min ago';
    const hours = Math.round(minutes / 60);
    if (hours < 48) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
    return Math.round(hours / 24) + ' days ago';
  }
  // How long since: "5 min", "3 h", "2 days".
  function since(at, now) {
    if (!at || at > now) return '';
    const minutes = Math.round((now - at) / MINUTE);
    if (minutes < 60) return Math.max(1, minutes) + ' min';
    const hours = Math.round(minutes / 60);
    if (hours < 48) return hours + ' h';
    return Math.round(hours / 24) + ' days';
  }

  // ---- Dashboard pages a row opens. Only names and IDs Cloudflare sent go in, checked.
  const hex = v => typeof v === 'string' && /^[0-9a-f]{32}$/.test(v);
  const host = v => typeof v === 'string' && /^[a-z0-9.-]{1,253}$/i.test(v);
  const zoneUrl = (accountId, name) => (hex(accountId) && host(name) ? DASH + accountId + '/' + name.toLowerCase() : '');
  const tunnelsUrl = accountId => (hex(accountId) ? ZERO_TRUST + accountId + '/networks/tunnels' : '');
  const pagesUrl = (accountId, project) => (hex(accountId) && /^[a-z0-9-]{1,63}$/i.test(project || '') ? DASH + accountId + '/pages/view/' + project : '');

  // ---- Zones.
  function zoneStatus(zone) {
    if (zone.paused) return {tone: 'warning', label: 'Paused', note: 'Cloudflare is paused: traffic goes straight to your server.'};
    switch (zone.status) {
      case 'active': return {tone: 'ok', label: 'Active', note: ''};
      case 'pending': return {tone: 'warning', label: 'Pending', note: 'Waiting for the domain to use Cloudflare’s nameservers.'};
      case 'initializing': return {tone: 'warning', label: 'Setting up', note: 'Cloudflare is still setting up this zone.'};
      case 'moved': return {tone: 'failed', label: 'Moved', note: 'The domain no longer uses Cloudflare’s nameservers.'};
      default: return {tone: 'warning', label: zone.status ? zone.status[0].toUpperCase() + zone.status.slice(1) : 'Unknown', note: ''};
    }
  }

  // A zone's traffic over the placement's window: totals, requests per hour, and the span
  // in hours they actually cover. A plan that keeps only 24 hours gives 24 even for "72h".
  function traffic(analytics, window) {
    if (!analytics || typeof analytics !== 'object') return null;
    const wide = window === '72h' && analytics.wide;
    const totals = wide ? analytics.wide : analytics.day;
    if (!totals) return null;
    const hours = Array.isArray(analytics.hours) ? analytics.hours : [];
    return {totals, hours: wide ? hours : hours.slice(-24), hoursShown: wide ? hours.length : Math.min(24, hours.length), span: wide ? hours.length : 24};
  }

  function zoneRows(data, prefs) {
    const items = Array.isArray(data?.zones?.items) ? data.zones.items : [];
    const analytics = data?.analytics?.zones || {};
    const read = Boolean(data?.analytics?.at);
    // Analytics read, but this zone's batch failed: its traffic didn't load.
    const partial = Boolean(data?.analytics?.partialError);
    const rows = [];
    for (const zone of items) {
      if (!picked(prefs.accounts, zone.accountId) || !picked(prefs.zones, zone.id)) continue;
      const s = zoneStatus(zone);
      const t = traffic(analytics[zone.id], prefs.window);
      const sum = t?.totals;
      rows.push({
        key: 'z' + zone.id, kind: 'zone', id: zone.id, name: zone.name, accountId: zone.accountId, accountName: zone.accountName || '',
        plan: zone.plan || '', tone: s.tone, label: s.label, note: s.note,
        requestsValue: sum ? sum.requests : -1,
        cachedValue: sum ? sum.cachedRequests : 0,
        threatsValue: sum ? sum.threats : 0,
        bytesValue: sum ? sum.bytes : 0,
        requests: sum ? count(sum.requests) : '',
        cached: sum ? percent(sum.cachedRequests, sum.requests) : '',
        threats: sum ? count(sum.threats) : '',
        bandwidth: sum ? bytes(sum.bytes) : '',
        hours: t?.hours || [],
        span: t ? t.span : 0,
        // Analytics read, but none for this zone: its plan or the token doesn't cover it.
        traffic: sum ? 'ready' : partial && !(zone.id in analytics) ? 'failed' : read ? (zone.status === 'active' ? 'unavailable' : 'none') : 'loading',
        url: zoneUrl(zone.accountId, zone.name),
      });
    }
    return rows.sort((a, b) => RANK[a.tone] - RANK[b.tone] || b.requestsValue - a.requestsValue || a.name.localeCompare(b.name));
  }

  // ---- Tunnels, and Pages projects whose latest deployment failed.
  const TUNNEL = {
    down: {tone: 'failed', label: 'Down'},
    degraded: {tone: 'warning', label: 'Degraded'},
    healthy: {tone: 'ok', label: 'Healthy'},
    inactive: {tone: 'muted', label: 'Inactive'},
  };

  function tunnelRows(data, prefs, now) {
    const rows = [];
    for (const t of Array.isArray(data?.tunnels?.items) ? data.tunnels.items : []) {
      if (!picked(prefs.accounts, t.accountId)) continue;
      const s = TUNNEL[t.status] || {tone: 'warning', label: t.status ? t.status[0].toUpperCase() + t.status.slice(1) : 'Unknown'};
      const where = (t.colos || []).map(c => String(c).toUpperCase()).join(', ');
      const conns = t.connections ? t.connections + (t.connections === 1 ? ' connection' : ' connections') : '';
      let detail;
      if (t.status === 'down') detail = t.inactiveAt ? 'No connections for ' + since(t.inactiveAt, now) : 'No connections to Cloudflare';
      else if (t.status === 'inactive') detail = 'Created, but cloudflared has never connected';
      else detail = [conns, where].filter(Boolean).join(' · ') || (t.activeAt ? 'Connected for ' + since(t.activeAt, now) : 'Connected');
      if (t.status === 'degraded') detail = 'Some connections are down' + (conns ? ' · ' + conns : '');
      rows.push({key: 't' + t.id, kind: 'tunnel', name: t.name, tone: s.tone, label: s.label, detail, version: t.version || '', url: tunnelsUrl(t.accountId)});
    }
    for (const p of Array.isArray(data?.pages?.items) ? data.pages.items : []) {
      if (p.status !== 'failure' || !picked(prefs.accounts, p.accountId)) continue;
      const what = p.stage === 'deploy' ? 'Deploy failed' : 'Build failed';
      const detail = ['Pages', p.branch, p.at ? ageLabel(p.at, now) : ''].filter(Boolean).join(' · ');
      rows.push({key: 'p' + p.accountId + p.name, kind: 'pages', name: p.name, tone: 'failed', label: what, detail, version: '', url: pagesUrl(p.accountId, p.name)});
    }
    return rows.sort((a, b) => RANK[a.tone] - RANK[b.tone] || (a.kind === b.kind ? 0 : a.kind === 'pages' ? 1 : -1) || a.name.localeCompare(b.name));
  }

  // The header's figures: problems first, in their tone, then the traffic.
  function stats(zones, tunnels) {
    const out = [];
    const down = tunnels.filter(r => r.kind === 'tunnel' && r.tone === 'failed').length;
    const degraded = tunnels.filter(r => r.kind === 'tunnel' && r.tone === 'warning').length;
    const failedPages = tunnels.filter(r => r.kind === 'pages').length;
    const badZones = zones.filter(r => r.tone === 'failed' || r.tone === 'warning').length;
    if (down) out.push({text: down + (down === 1 ? ' tunnel down' : ' tunnels down'), tone: 'failed'});
    if (degraded) out.push({text: degraded + (degraded === 1 ? ' tunnel degraded' : ' tunnels degraded'), tone: 'warning'});
    if (failedPages) out.push({text: failedPages + (failedPages === 1 ? ' Pages build failed' : ' Pages builds failed'), tone: 'failed'});
    if (badZones) out.push({text: badZones + (badZones === 1 ? ' zone needs attention' : ' zones need attention'), tone: 'warning'});
    out.push({text: zones.length + (zones.length === 1 ? ' zone' : ' zones')});
    const measured = zones.filter(r => r.traffic === 'ready');
    if (measured.length) {
      const requests = measured.reduce((n, r) => n + r.requestsValue, 0);
      const cached = measured.reduce((n, r) => n + r.cachedValue, 0);
      // Labelled by the span the figures cover, not the one asked for.
      const span = Math.min(...measured.map(r => r.span || 24));
      out.push({text: count(requests) + ' requests in ' + (span > 24 ? '3 days' : '24 h'), traffic: true});
      out.push({text: percent(cached, requests) + ' cached', traffic: true});
    }
    return out;
  }

  // The Analytics overview: every measured zone's traffic added up, and requests per hour
  // summed hour by hour (aligned on the latest hour). Null until some zone's traffic is in.
  function overview(zones) {
    const measured = zones.filter(r => r.traffic === 'ready');
    if (!measured.length) return null;
    const sum = key => measured.reduce((n, r) => n + (typeof r[key] === 'number' && r[key] > 0 ? r[key] : 0), 0);
    const requests = sum('requestsValue'), cached = sum('cachedValue'), threats = sum('threatsValue'), served = sum('bytesValue');
    const span = Math.min(...measured.map(r => r.span || 24));
    const length = Math.min(span, Math.max(...measured.map(r => r.hours.length)));
    const hours = Array.from({length}, () => 0);
    for (const r of measured) {
      const h = r.hours.slice(-length);
      h.forEach((v, i) => { hours[length - h.length + i] += typeof v === 'number' && v > 0 ? v : 0; });
    }
    return {
      zones: measured.length, span, hours,
      requests: count(requests), cached: percent(cached, requests), threats: count(threats), served: bytes(served),
      peak: count(Math.max(0, ...hours)),
    };
  }

  // ---- States.

  // A section's state: loading (nothing yet), failed (nothing to show and the read
  // failed), denied (the token lacks the permission), or ready, which is stale when the
  // latest read failed or the data is old.
  function paneState(section, now, maxAge) {
    if (section?.denied) return {kind: 'denied'};
    const at = section?.at || 0, error = section?.error || null;
    if (!at) return error ? {kind: 'failed', error: error.message, auth: error.kind === 'auth'} : {kind: 'loading'};
    // A read that got only part of the data, such as one batch of zones' traffic.
    if (!error && section?.partialError) {
      return {kind: 'ready', stale: true, partial: true, note: 'Partly updated ' + ageLabel(at, now) + ' · ' + section.partialError.message, auth: section.partialError.kind === 'auth'};
    }
    const stale = Boolean(error) || now - at > maxAge;
    const note = stale ? ['Last updated ' + ageLabel(at, now), error?.message].filter(Boolean).join(' · ') : '';
    return {kind: 'ready', stale, note, auth: error?.kind === 'auth'};
  }

  // The header's status chip: connecting, up to date, or stale with its age and Retry.
  function freshness(data, now) {
    const parts = ['zones', 'tunnels', 'analytics'].map(k => [k, paneState(data?.[k], now, MAX_AGE[k])]);
    const z = parts[0][1];
    if (z.kind === 'loading') return {kind: 'loading', label: 'Connecting', short: '', note: ''};
    const stale = parts.find(([, s]) => s.stale || s.kind === 'failed');
    if (stale) {
      const at = data?.zones?.at || 0;
      const age = at ? ageLabel(at, now) : '';
      const [k, s] = stale;
      // A refused token is named as such, never as offline or old data: it needs the connection fixed.
      if (s.auth) return {kind: 'stale', label: 'Token refused', short: 'Token refused', note: s.note || s.error || '', auth: true};
      const label = k === 'zones' ? (at ? 'Updated ' + age : 'Unavailable') : k === 'tunnels' ? 'Tunnels unavailable' : s.partial ? 'Traffic incomplete' : 'Traffic unavailable';
      return {kind: 'stale', label, short: k === 'zones' ? (age ? age[0].toUpperCase() + age.slice(1) : 'Offline') : 'Retry',
        note: s.note || s.error || '', auth: false};
    }
    return {kind: 'idle', label: 'Up to date', short: '', note: ''};
  }

  // Which pane a small placement opens on.
  function firstPane(choice, tunnels) {
    if (choice === 'zones' || choice === 'tunnels') return choice;
    return tunnels.some(r => r.tone === 'failed' || r.tone === 'warning') ? 'tunnels' : 'zones';
  }

  // The options a placement's settings list: accounts, and zones (by name, at most 64).
  function offers(data) {
    const zones = Array.isArray(data?.zones?.items) ? data.zones.items : [];
    const listed = Array.isArray(data?.zones?.accounts) ? data.zones.accounts : [];
    const accounts = new Map(listed.map(a => [a.id, a.name]));
    for (const z of zones) if (z.accountId && !accounts.has(z.accountId)) accounts.set(z.accountId, z.accountName);
    const many = n => n + (n === 1 ? ' zone' : ' zones');
    return {
      accounts: [...accounts].filter(([id]) => hex(id)).slice(0, MAX_OFFER)
        .map(([id, name]) => ({value: id, label: name || id.slice(0, 8), detail: many(zones.filter(z => z.accountId === id).length)})),
      zones: zones.filter(z => hex(z.id)).slice().sort((a, b) => a.name.localeCompare(b.name)).slice(0, MAX_OFFER)
        .map(z => ({value: z.id, label: z.name, detail: z.accountName || ''})),
    };
  }

  // An SVG path for requests per hour, in a box `w` by `h`, as bars from the floor.
  function sparkPath(hours, w, h) {
    const values = (hours || []).map(v => (typeof v === 'number' && v > 0 ? v : 0));
    const top = Math.max(...values, 0);
    if (!values.length || !top) return '';
    const step = w / values.length, bar = Math.max(step * 0.7, 0.5);
    return values.map((v, i) => {
      const bh = Math.max((v / top) * h, v > 0 ? 1 : 0);
      return bh ? 'M' + (i * step).toFixed(2) + ' ' + h + 'h' + bar.toFixed(2) + 'v-' + bh.toFixed(2) + 'h-' + bar.toFixed(2) + 'z' : '';
    }).join('');
  }

  root.CloudflareModel = {MAX_AGE, settings, mode, overview, count, bytes, percent, ageLabel, since, zoneUrl, tunnelsUrl, pagesUrl, zoneStatus, traffic,
    zoneRows, tunnelRows, stats, paneState, freshness, firstPane, offers, sparkPath};
})(globalThis);
