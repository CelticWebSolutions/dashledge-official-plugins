// Pure helpers for the Uptime Kuma view: which part of the connector's data this placement
// shows, the order and wording of its monitors, and the header's state. No DOM here, so the
// tests can run it.
(function (root) {
  // Down first and loudest, then what's waiting, then what's fine.
  const ORDER = {down: 0, pending: 1, maintenance: 2, unknown: 3, up: 4};
  const LABEL = {down: 'Down', pending: 'Pending', maintenance: 'Maintenance', unknown: 'No data', up: 'Up'};
  // A reading older than this is stale: about four missed reads.
  const MAX_AGE = {metrics: 2 * 60 * 1000, status: 5 * 60 * 1000};
  const SLUG = /^[a-z0-9][a-z0-9_-]{0,63}$/;

  function settings(values) {
    const v = values || {};
    const slug = typeof v.slug === 'string' ? v.slug.trim().toLowerCase().replace(/^.*\/status\//, '').replace(/\/+$/, '') : '';
    const days = Number(v.certDays);
    return {
      slug: SLUG.test(slug) ? slug : '',
      slugTyped: typeof v.slug === 'string' && v.slug.trim() !== '',
      certDays: Number.isFinite(days) ? Math.min(90, Math.max(1, Math.round(days))) : 14,
      showUp: v.showUp !== false,
      appearance: v.appearance === 'light' || v.appearance === 'dark' ? v.appearance : 'auto',
    };
  }

  // Light or dark: this placement's Appearance, or Dashledge's theme when it's Automatic.
  function mode(prefs, theme) {
    if (prefs?.appearance === 'light' || prefs?.appearance === 'dark') return prefs.appearance;
    return theme?.mode === 'light' ? 'light' : 'dark';
  }

  // The heartbeat bar: `count` beats, newest on the right, one per check in `trail` (u, d, p,
  // m or ?), as up, down, pending, maintenance or unknown. Before the first check, empty.
  const BEAT = {u: 'up', d: 'down', p: 'pending', m: 'maintenance'};
  function beats(trail, count) {
    const n = Math.max(0, Math.floor(count) || 0);
    const list = typeof trail === 'string' ? [...trail.slice(-n || trail.length)] : [];
    const out = list.slice(-n).map(c => BEAT[c] || 'unknown');
    while (out.length < n) out.unshift('empty');
    return n ? out : [];
  }

  // Response time: 42 ms, 1.23 s, or a dash. Whole milliseconds keep the width steady.
  function ms(v) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return '—';
    if (v < 1000) return Math.round(v) + ' ms';
    return (v / 1000).toFixed(v < 10000 ? 2 : 1) + ' s';
  }

  function span(seconds) {
    const m = Math.max(1, Math.round(seconds / 60));
    if (m < 60) return m + ' min';
    const h = Math.floor(m / 60), mm = m % 60;
    if (h < 24) return h + ' h' + (mm ? ' ' + mm + ' min' : '');
    const d = Math.floor(h / 24), hh = h % 24;
    return d + ' d' + (hh ? ' ' + hh + ' h' : '');
  }

  // How long a monitor has been in its status: "for 5 min", or "for over 1 h 39 min" when
  // every check the server sent says the same.
  function duration(since, now, atLeast) {
    if (!since || since > now) return '';
    return 'for ' + (atLeast ? 'over ' : '') + span((now - since) / 1000);
  }

  function ago(at, now) {
    if (!at) return '';
    const s = Math.max(0, Math.round((now - at) / 1000));
    if (s < 45) return 'just now';
    return span(s) + ' ago';
  }

  const percent = v => (typeof v === 'number' && Number.isFinite(v) ? (v >= 0.9999 ? '100%' : (Math.floor(v * 10000) / 100).toFixed(2) + '%') : '');

  // A certificate's days left, for a monitor that has one: ok, warn (under the threshold) or
  // bad (expired or invalid).
  function cert(m, warnDays) {
    const days = typeof m.certDays === 'number' && Number.isFinite(m.certDays) ? m.certDays : null;
    if (days === null && m.certValid !== false) return null;
    if (days === null) return {text: 'Invalid', tone: 'bad', long: 'Certificate invalid'};
    if (days < 0) return {text: 'Expired', tone: 'bad', long: 'Certificate expired ' + -days + (days === -1 ? ' day' : ' days') + ' ago'};
    if (m.certValid === false) return {text: 'Invalid', tone: 'bad', long: 'Certificate invalid'};
    const tone = days < warnDays ? 'warn' : 'ok';
    return {text: days + ' d', tone, long: 'Certificate: ' + days + (days === 1 ? ' day' : ' days') + ' left'};
  }

  // What this placement shows: the connection's metrics, or its own status page.
  function source(data, prefs) {
    if (!data) return {kind: 'loading'};
    if (data.connected === false) return {kind: 'unconnected'};
    if (data.type === 'status') {
      if (!prefs.slug) return {kind: 'needs-slug', typed: prefs.slugTyped};
      const page = data.pages && data.pages[prefs.slug];
      if (!page) return {kind: 'loading'};
      return section(page, 'status');
    }
    return section(data.metrics, 'metrics');
  }

  function section(s, type) {
    if (!s) return {kind: 'loading'};
    const error = s.error || null;
    if (!s.at) {
      if (!error) return {kind: 'loading'};
      return {kind: 'failed', error: error.message, fix: error.kind === 'auth' || error.kind === 'missing', type};
    }
    return {kind: 'ready', type, at: s.at, error, restored: Boolean(s.restored), monitors: Array.isArray(s.monitors) ? s.monitors : [],
      title: s.title || '', description: s.description || '', incidents: s.incidents || [], maintenance: s.maintenance || []};
  }

  function counts(monitors) {
    const c = {down: 0, pending: 0, maintenance: 0, unknown: 0, up: 0, total: 0};
    for (const m of monitors || []) { c[ORDER[m.status] === undefined ? 'unknown' : m.status] += 1; c.total += 1; }
    return c;
  }

  // Within a status, a certificate that's expired or invalid, then one expiring soon, comes first.
  const certRank = (m, prefs) => ({bad: 2, warn: 1}[cert(m, prefs.certDays)?.tone] || 0);

  // The list, worst first. With showUp off, monitors that are up are left out of the list
  // (the counts keep them).
  function rows(monitors, prefs, now) {
    return (monitors || [])
      .filter(m => prefs.showUp || m.status !== 'up')
      .slice()
      .sort((a, b) => (ORDER[a.status] ?? 3) - (ORDER[b.status] ?? 3) || certRank(b, prefs) - certRank(a, prefs) || String(a.name).localeCompare(String(b.name)))
      .map(m => {
        const status = ORDER[m.status] === undefined ? 'unknown' : m.status;
        const target = String(m.target || '').replace(/^https?:\/\//, '').replace(/\/$/, '') + (m.port && m.target && !/^https?:/.test(m.target) ? ':' + m.port : '');
        const since = status === 'up' ? '' : duration(m.since, now, m.sinceAtLeast);
        return {
          key: String(m.key || m.id || m.name),
          name: String(m.name || 'Monitor'),
          status,
          label: LABEL[status],
          detail: [m.group, target].filter(Boolean).join(' · '),
          since,
          ms: status === 'up' || status === 'maintenance' ? ms(m.ms) : '—',
          trail: typeof m.trail === 'string' ? m.trail : '',
          uptime: percent(m.uptime),
          cert: cert(m, prefs.certDays),
        };
      });
  }

  // The reading noticed first. Anything down is the reading, in red; otherwise what's waiting;
  // otherwise everything up, calmly, with how fast it answers and the next certificate due.
  function headline(monitors, prefs, now) {
    const c = counts(monitors);
    const others = [['pending', c.pending + ' pending'], ['maintenance', c.maintenance + ' in maintenance'], ['unknown', c.unknown + ' without data']]
      .filter(([tone]) => c[tone] > 0);
    const rest = others.map(([, text]) => text);
    if (!c.total) return {tone: 'empty', value: '0', unit: 'monitors', title: 'No monitors', lines: [], counts: c};
    const up = c.up + ' up';
    if (c.down) {
      const down = (monitors || []).filter(m => m.status === 'down').sort((a, b) => (a.since || Infinity) - (b.since || Infinity) || String(a.name).localeCompare(String(b.name)));
      return {tone: 'down', value: String(c.down), unit: 'down', title: c.down === c.total ? 'Everything is down' : c.down === 1 ? 'Monitor down' : 'Monitors down',
        lines: down.slice(0, 3).map(m => ({name: String(m.name), note: duration(m.since, now, m.sinceAtLeast)})),
        more: Math.max(0, down.length - 3), rest: [...rest, up].join(' · '), counts: c};
    }
    if (c.pending || c.maintenance || c.unknown) {
      const tone = c.pending ? 'pending' : c.maintenance ? 'maintenance' : 'unknown';
      const n = c.pending || c.maintenance || c.unknown;
      const waiting = (monitors || []).filter(m => m.status === tone || (tone === 'unknown' && ORDER[m.status] === undefined));
      return {tone, value: String(n), unit: tone === 'unknown' ? 'without data' : tone === 'maintenance' ? 'in maintenance' : 'pending',
        title: 'Nothing down', lines: waiting.slice(0, 3).map(m => ({name: String(m.name), note: duration(m.since, now, m.sinceAtLeast)})),
        more: Math.max(0, waiting.length - 3), rest: [...others.filter(([t]) => t !== tone).map(([, text]) => text), up].join(' · '), counts: c};
    }
    const times = (monitors || []).map(m => m.ms).filter(v => typeof v === 'number' && v >= 0);
    const average = times.length ? times.reduce((a, b) => a + b, 0) / times.length : null;
    const certs = (monitors || []).filter(m => typeof m.certDays === 'number').sort((a, b) => a.certDays - b.certDays);
    const lines = [];
    if (average !== null) lines.push({name: 'Average response', note: ms(average)});
    if (certs[0]) {
      const ct = cert(certs[0], prefs.certDays);
      lines.push({name: 'Next certificate', note: certs[0].name + ' · ' + (ct ? ct.text : ''), tone: ct?.tone});
    }
    return {tone: 'up', value: String(c.up), unit: 'up', title: c.total === 1 ? 'Up' : 'All up', lines, more: 0, rest: '', counts: c};
  }

  // The header's status chip: live, stale (with when and why, and Retry) or connecting.
  function freshness(s, now) {
    if (!s || s.kind === 'loading' || s.kind === 'unconnected' || s.kind === 'needs-slug') return {kind: 'loading', label: 'Connecting', short: '', note: ''};
    if (s.kind === 'failed') return {kind: 'stale', label: 'Unavailable', short: 'Offline', note: s.error};
    const age = ago(s.at, now);
    if (s.error || s.restored || now - s.at > MAX_AGE[s.type]) {
      return {kind: 'stale', label: 'Updated ' + age, short: age.charAt(0).toUpperCase() + age.slice(1),
        note: [s.restored && !s.error ? 'Saved before Dashledge restarted' : '', s.error ? s.error.message : ''].filter(Boolean).join(' · ')};
    }
    return {kind: 'live', label: 'Live', short: '', note: 'Updated ' + age};
  }

  root.UptimeKumaModel = {ORDER, LABEL, MAX_AGE, settings, mode, beats, ms, duration, ago, percent, cert, source, counts, rows, headline, freshness};
})(globalThis);
