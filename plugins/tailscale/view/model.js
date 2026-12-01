// Tailscale view model: what the view shows, with no DOM, so tests run it in Node.
// view.js draws it. Everything that depends on the time takes `now`, so nothing here
// reads the clock.
(function (root) {
  const DAY = 24 * 60 * 60 * 1000;
  // A device that answered the control server this recently counts as online when the
  // API doesn't say (connectedToControl missing).
  const RECENT = 10 * 60 * 1000;
  // Older than this, the list is stale even without an error, as after a restart.
  const MAX_AGE = 3 * 60 * 1000;
  const OS = {linux: 'Linux', macos: 'macOS', windows: 'Windows', ios: 'iOS', android: 'Android', freebsd: 'FreeBSD', openbsd: 'OpenBSD', tvos: 'tvOS', js: 'Browser', illumos: 'illumos', solaris: 'Solaris'};

  // This placement's settings, tidied.
  function settings(values) {
    const whole = (v, min, max, fallback) => {
      const n = Math.round(Number(v));
      return Number.isFinite(n) && v !== '' && v !== null && v !== undefined ? Math.min(max, Math.max(min, n)) : fallback;
    };
    return {
      expiryDays: whole(values?.expiryDays, 1, 90, 14),
      quietDays: whole(values?.quietDays, 1, 365, 30),
      shared: values?.shared !== false,
      appearance: values?.appearance === 'light' || values?.appearance === 'dark' ? values.appearance : 'auto',
    };
  }

  // Light or dark: the placement's Appearance, else Dashledge's theme, dark until one arrives.
  const mode = (prefs, theme) => (prefs?.appearance === 'light' || prefs?.appearance === 'dark' ? prefs.appearance
    : theme?.mode === 'light' ? 'light' : 'dark');

  const osLabel = os => OS[String(os || '').toLowerCase()] || (os ? String(os) : '');
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's');

  // "just now", "12 min ago", "5 hours ago", "3 days ago", "4 months ago".
  function ago(at, now) {
    if (!at) return '';
    const minutes = Math.max(0, Math.floor((now - at) / 60000));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + ' min ago';
    const hours = Math.round(minutes / 60);
    if (hours < 48) return plural(hours, 'hour') + ' ago';
    const days = Math.round(hours / 24);
    if (days < 60) return plural(days, 'day') + ' ago';
    const months = Math.round(days / 30.4);
    return months < 24 ? plural(months, 'month') + ' ago' : plural(Math.round(days / 365), 'year') + ' ago';
  }

  // How far off a key's expiry is: "today", "tomorrow", "in 3 days", "in 2 months".
  function until(at, now) {
    const days = Math.floor((at - now) / DAY);
    if (days <= 0) return Math.round((at - now) / 3600000) <= 1 ? 'within the hour' : 'today';
    if (days === 1) return 'tomorrow';
    if (days < 60) return 'in ' + days + ' days';
    return 'in ' + Math.round(days / 30.4) + ' months';
  }

  // Whether a device is online: true, false, or null when nothing says.
  function online(d, now) {
    if (typeof d.online === 'boolean') return d.online;
    if (d.lastSeen) return now - d.lastSeen < RECENT;
    return null;
  }

  // The flags a device carries, most serious first. Each is {id, text, tone, attention}:
  // tone is danger, warning, update or info; attention flags put the device in Needs
  // attention. Shared-in devices belong to another tailnet, so their keys and versions
  // aren't this tailnet's to fix.
  function flags(d, prefs, now) {
    const out = [];
    const add = (id, text, tone, attention) => out.push({id, text, tone, attention});
    const on = online(d, now);
    if (d.lockError) add('lock', 'Tailnet lock: ' + d.lockError, 'danger', true);
    if (!d.authorized) add('approval', 'Needs approval', 'warning', true);
    if (!d.external && d.expires) {
      if (d.expires <= now) add('expired', 'Key expired ' + ago(d.expires, now), 'danger', true);
      else if (d.expires - now <= prefs.expiryDays * DAY) add('expiring', 'Key expires ' + until(d.expires, now), 'warning', true);
    }
    if (d.multipleConnections) add('copies', 'Connected from several machines', 'danger', true);
    if (on === false && d.lastSeen && now - d.lastSeen > prefs.quietDays * DAY) add('quiet', 'Not seen for ' + ago(d.lastSeen, now).replace(/ ago$/, ''), 'warning', true);
    if (on === false && !d.lastSeen) add('never', 'Never connected', 'warning', false);
    if (d.exitNode && !d.exitApproved) add('exit-pending', 'Exit node awaiting approval', 'warning', true);
    if (d.subnetsPending?.length) add('routes-pending', plural(d.subnetsPending.length, 'route') + ' awaiting approval', 'warning', true);
    if (!d.external && d.updateAvailable) add('update', 'Update available', 'update', true);
    if (d.exitNode && d.exitApproved) add('exit', 'Exit node', 'info', false);
    const approved = (d.subnets?.length || 0) - (d.subnetsPending?.length || 0);
    if (approved > 0) add('routes', approved === 1 ? 'Subnet ' + d.subnets.find(r => !d.subnetsPending.includes(r)) : plural(approved, 'subnet route'), 'info', false);
    if (d.external) add('shared', 'Shared in', 'info', false);
    return out;
  }

  const RANK = {danger: 0, warning: 1, update: 2, info: 3};

  // One row per device: online first, then by name. Each carries its flags, its status
  // (online, offline or unknown) and what the row's right side reads.
  function rows(items, prefs, now) {
    const p = prefs || settings({});
    return (items || []).filter(d => p.shared || !d.external).map(d => {
      const on = online(d, now);
      const f = flags(d, p, now);
      const worst = f.filter(x => x.attention).reduce((t, x) => Math.min(t, RANK[x.tone]), 9);
      const owner = d.tags?.length ? d.tags.map(t => t.replace(/^tag:/, '')).join(', ') : d.user;
      return {
        key: d.id || d.dns || d.name,
        name: d.name,
        os: osLabel(d.os),
        owner,
        tagged: Boolean(d.tags?.length),
        user: d.user || '',
        tags: (d.tags || []).map(t => t.replace(/^tag:/, '')),
        ip: d.ipv4 || d.ipv6,
        status: on === true ? 'online' : on === false ? 'offline' : 'unknown',
        seen: on === true ? 'Online' : d.lastSeen ? ago(d.lastSeen, now) : on === false ? 'Never' : '—',
        version: d.version,
        flags: f,
        attention: f.some(x => x.attention),
        tone: worst === 9 ? '' : Object.keys(RANK).find(k => RANK[k] === worst),
        external: d.external,
      };
    }).sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name, undefined, {sensitivity: 'base', numeric: true}));
  }
  const order = r => (r.status === 'online' ? 0 : r.status === 'unknown' ? 1 : 2);

  // Devices that need attention, most serious first, then online first and by name.
  function attention(list) {
    return (list || []).filter(r => r.attention)
      .map((r, i) => ({r, i}))
      .sort((a, b) => RANK[a.r.tone] - RANK[b.r.tone] || a.i - b.i)
      .map(x => x.r);
  }

  // The counts: online, offline, unknown, attention, and all shown.
  function counts(list) {
    const c = {all: 0, online: 0, offline: 0, unknown: 0, attention: 0};
    for (const r of list || []) { c.all++; c[r.status]++; if (r.attention) c.attention++; }
    return c;
  }

  // The list's state: loading (nothing yet), failed (nothing to show and the read
  // failed), or ready, which is stale when the latest read failed or the data is old.
  function listState(section, now) {
    const at = section?.at || 0, error = section?.error || null;
    const auth = error?.kind === 'auth' || error?.kind === 'forbidden' || error?.kind === 'missing';
    if (!at) return error ? {kind: 'failed', error: error.message, auth} : {kind: 'loading'};
    const stale = Boolean(error) || now - at > MAX_AGE;
    return {kind: 'ready', stale, note: stale ? ['Last updated ' + ago(at, now), error?.message].filter(Boolean).join(' · ') : '', auth: Boolean(error) && auth};
  }

  // The header's status chip: live, stale (with its age and Retry) or connecting.
  // The chip's name for a problem the connection has to fix; others say Unavailable or the age.
  const FIX_NAMES = {auth: 'Token refused', forbidden: 'No access', missing: 'No tailnet'};
  function freshness(section, now) {
    const s = listState(section, now);
    const fix = FIX_NAMES[section?.error?.kind] || '';
    if (s.kind === 'loading') return {kind: 'loading', label: 'Connecting', short: '', note: ''};
    if (s.kind === 'failed') return {kind: 'stale', label: fix || 'Unavailable', short: fix || 'Offline', note: s.error, auth: s.auth};
    if (s.stale) {
      const age = ago(section.at, now);
      if (fix) return {kind: 'stale', label: fix + ' · ' + age, short: fix, note: s.note, auth: s.auth};
      return {kind: 'stale', label: 'Updated ' + age, short: age[0].toUpperCase() + age.slice(1), note: s.note, auth: s.auth};
    }
    return {kind: 'live', label: 'Up to date', short: '', note: ''};
  }

  // Which list a small placement shows first: attention when anything needs it.
  const firstPane = list => (attention(list).length ? 'attention' : 'all');

  root.TailscaleModel = {MAX_AGE, settings, mode, osLabel, ago, until, online, flags, rows, attention, counts, listState, freshness, firstPane};
})(globalThis);
