// Status Wall's pure logic: which services a placement shows, how each reads, and how a
// board of them fits its space. No DOM here, so tests load it with loadViewScript.
(function (root) {
  const EVERY = '*';
  const LEVEL = {operational: 0, maintenance: 1, degraded: 2, partial: 3, major: 4, unknown: -1};
  const LABEL = {
    operational: 'Operational', maintenance: 'Maintenance', degraded: 'Degraded',
    partial: 'Partial outage', major: 'Major outage', unknown: 'Unavailable', checking: 'Checking…',
  };
  const STALE = 15 * 60 * 1000;
  const LOOKS = ['board', 'list', 'spotlight'];

  function settingsOf(values = {}) {
    const services = Array.isArray(values.services) ? values.services.filter(v => typeof v === 'string') : ['github'];
    return {
      services,
      ownPages: values.ownPages !== false,
      look: LOOKS.includes(values.look) ? values.look : 'board',
      appearance: ['light', 'dark'].includes(values.appearance) ? values.appearance : 'auto',
    };
  }

  // The services a placement shows, in order: the ticked ones (every one for "All"), then
  // the user's own pages when "Always show my status pages" is on. Unknown IDs stay, so a
  // page that's offline right now keeps its place.
  function shown(settings, catalog = []) {
    const all = settings.services.length === 1 && settings.services[0] === EVERY;
    const ids = all ? catalog.map(s => s.id) : settings.services.filter(id => id !== EVERY);
    if (settings.ownPages) for (const s of catalog) if (s.own && !ids.includes(s.id)) ids.push(s.id);
    return ids;
  }

  // The options the Services setting lists: built-in services by category, then the
  // user's pages. Values fit Dashledge's choice rule (letters, digits, . _ : @ / -).
  const CHOICE = /^[A-Za-z0-9._:@/-]{1,128}$/;
  function options(catalog = []) {
    return catalog.filter(s => CHOICE.test(s.id)).slice(0, 64)
      .map(s => ({value: s.id, label: s.name || s.id, detail: s.own ? 'Your status page · ' + host(s.url) : s.category || ''}));
  }

  const host = url => String(url || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');

  function statusOf(entry) {
    if (!entry) return 'checking';
    if (!entry.checkedAt) return entry.error ? 'unknown' : 'checking';
    return entry.status in LEVEL ? entry.status : 'unknown';
  }
  const label = status => LABEL[status] || LABEL.unknown;
  const level = status => LEVEL[status] ?? -1;
  const isIssue = status => level(status) >= LEVEL.degraded;

  // Whether a reading is old: the last good one is over 15 minutes old, or the last try failed.
  function stale(entry, now) {
    if (!entry?.checkedAt) return false;
    return !!entry.error || now - Date.parse(entry.checkedAt) > STALE;
  }

  function ago(iso, now) {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    const s = Math.max(0, Math.round((now - t) / 1000));
    if (s < 45) return 'just now';
    const m = Math.round(s / 60);
    if (m < 60) return m + ' min ago';
    const h = Math.round(m / 60);
    if (h < 36) return h + ' h ago';
    return Math.round(h / 24) + ' d ago';
  }
  // Short date and time, in this Mac's time zone: "Thu 14:00", or "Dec 17 14:00" further out.
  function when(iso, now) {
    const t = new Date(iso);
    if (!Number.isFinite(t.getTime())) return '';
    const time = t.toLocaleTimeString(undefined, {hour: '2-digit', minute: '2-digit'});
    const days = Math.abs(t - now) / 864e5;
    if (new Date(now).toDateString() === t.toDateString()) return 'Today ' + time;
    if (days < 6) return t.toLocaleDateString(undefined, {weekday: 'short'}) + ' ' + time;
    return t.toLocaleDateString(undefined, {month: 'short', day: 'numeric'}) + ' ' + time;
  }

  // The one line that says the most about a service right now.
  function note(entry, now) {
    const status = statusOf(entry);
    if (status === 'checking') return '';
    if (!entry.checkedAt) return entry.error?.message || 'Couldn’t read this status page.';
    const incident = [...entry.incidents].sort((a, b) => level(b.impact) - level(a.impact))[0];
    if (incident) return incident.name;
    const active = entry.maintenance.find(m => m.status === 'in_progress');
    if (active) return active.name;
    const next = entry.maintenance.find(m => m.status === 'scheduled');
    if (next) return 'Maintenance ' + when(next.startsAt, now);
    if (entry.components?.affected) return entry.components.affected + (entry.components.affected === 1 ? ' component affected' : ' components affected');
    return '';
  }

  // Counts for the header and the wall's single verdict.
  function summary(entries, now) {
    const counts = {operational: 0, maintenance: 0, degraded: 0, partial: 0, major: 0, unknown: 0, checking: 0};
    let oldest = null;
    for (const e of entries) {
      counts[statusOf(e)]++;
      if (e?.checkedAt && (!oldest || e.checkedAt < oldest)) oldest = e.checkedAt;
    }
    const issues = counts.degraded + counts.partial + counts.major;
    const worst = ['major', 'partial', 'degraded', 'maintenance', 'operational'].find(s => counts[s]) || (counts.unknown ? 'unknown' : 'checking');
    const total = entries.length;
    let verdict;
    if (!total) verdict = 'No services chosen';
    else if (counts.checking === total) verdict = 'Checking services…';
    else if (issues) verdict = issues === 1 ? '1 service has issues' : issues + ' services have issues';
    else if (counts.maintenance) verdict = counts.maintenance === 1 ? '1 service in maintenance' : counts.maintenance + ' services in maintenance';
    else if (counts.unknown && !counts.operational) verdict = 'Status unavailable';
    else verdict = 'All systems operational';
    return {counts, issues, worst, total, verdict, oldest, checked: oldest ? ago(oldest, now) : ''};
  }

  function initials(name) {
    const words = String(name || '?').replace(/[^\p{L}\p{N} .-]/gu, '').split(/[\s.-]+/).filter(Boolean);
    if (!words.length) return '?';
    const first = words[0];
    return (/^\d/.test(first) ? first[0] : first[0].toUpperCase());
  }

  // How a board of `n` tiles fits `width` × `height` CSS pixels at `scale`: the roomiest
  // density whose rows fit, and its columns. `scroll` is true when even chips don't fit.
  const DENSITY = [
    {id: 'full', w: 236, h: 156},
    {id: 'compact', w: 240, h: 92},
    {id: 'chip', w: 180, h: 56},
  ];
  function fit(n, width, height, scale = 1, gap = 12) {
    const g = gap * scale;
    for (const d of DENSITY) {
      const cols = Math.max(1, Math.floor((width + g) / (d.w * scale + g)));
      const rows = Math.ceil(Math.max(1, n) / cols);
      if (rows * d.h * scale + (rows - 1) * g <= height) return {density: d.id, cols: Math.min(cols, Math.max(1, n)), rows, scroll: false};
    }
    const cols = Math.max(1, Math.floor((width + g) / (DENSITY[2].w * scale + g)));
    return {density: 'chip', cols, rows: Math.ceil(n / cols), scroll: true};
  }

  // Detail-sheet data: groups with problems first and open; the rest closed.
  function groupsOf(entry) {
    const groups = (entry?.groups || []).map((g, i) => ({...g, i, open: g.status !== 'operational',
      components: g.components.map((c, j) => ({...c, j})).sort((a, b) => level(b.status) - level(a.status) || a.j - b.j)}));
    return groups.sort((a, b) => level(b.status) - level(a.status) || a.i - b.i);
  }

  root.StatusWall = {EVERY, LEVEL, LOOKS, settingsOf, shown, options, statusOf, label, level, isIssue, stale, ago, when, note, summary, initials, fit, groupsOf, host};
})(typeof window === 'undefined' ? globalThis : window);
