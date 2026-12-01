// TrueNAS view model: what each panel shows, with no DOM, so tests run it in Node. view.js
// draws it. Every function that depends on the time takes `now`, so nothing here reads
// the clock.
(function (root) {
  const DAY = 86400000;
  // Older than this, a section's data is stale even without an error, as after a restart:
  // about three of the connector's intervals.
  const MAX_AGE = {
    system: 15 * 60000, pools: 3 * 60000, space: 15 * 60000, alerts: 3 * 60000, usage: 2 * 60000,
    disks: 90 * 60000, temps: 20 * 60000, apps: 15 * 60000, tasks: 15 * 60000,
  };
  // The alert TrueNAS 25.10.2 and later raises for REST API use, which this widget's own
  // reads add to.
  const REST_ALERT = 'RESTAPIUsage';
  // TrueNAS schedules a scrub every 35 days by default; past that, say it's overdue.
  const SCRUB_DUE_DAYS = 35;

  function settings(values) {
    const hot = Math.round(Number(values?.hot));
    return {
      units: values?.units === 'f' ? 'f' : 'c',
      hot: Number.isFinite(hot) ? Math.min(80, Math.max(30, hot)) : 50,
      first: values?.first === 'system' ? 'system' : 'storage',
      appearance: values?.appearance === 'light' || values?.appearance === 'dark' ? values.appearance : 'auto',
    };
  }

  // Light or dark: this placement's Appearance, or Dashledge's theme when it's Automatic.
  function mode(prefs, theme) {
    if (prefs?.appearance === 'light' || prefs?.appearance === 'dark') return prefs.appearance;
    return theme?.mode === 'light' ? 'light' : 'dark';
  }

  // Bytes in TrueNAS's own binary units: "10.9 TiB", "512 GiB".
  function bytes(n) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return '';
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
    let i = 0;
    while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
    return (n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)) + ' ' + units[i];
  }

  // Seconds as "45 s", "12 min", "2 h 05 min" or "12 d 4 h".
  function duration(total) {
    if (typeof total !== 'number' || !Number.isFinite(total) || total < 0) return '';
    if (total < 60) return Math.round(total) + ' s';
    const minutes = Math.floor(total / 60);
    if (minutes < 60) return minutes + ' min';
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + ' h ' + String(minutes % 60).padStart(2, '0') + ' min';
    return Math.floor(hours / 24) + ' d ' + (hours % 24) + ' h';
  }

  function ageLabel(at, now) {
    if (!at) return '';
    const minutes = Math.max(0, Math.round((now - at) / 60000));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + ' min ago';
    const hours = Math.round(minutes / 60);
    if (hours < 48) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
    return Math.round(hours / 24) + ' days ago';
  }

  // A temperature in the placement's unit: {value: "34", unit: "°C"}.
  function temperature(celsius, units) {
    if (typeof celsius !== 'number' || !Number.isFinite(celsius)) return {value: '–', unit: units === 'f' ? '°F' : '°C'};
    return units === 'f' ? {value: String(Math.round(celsius * 9 / 5 + 32)), unit: '°F'} : {value: String(Math.round(celsius)), unit: '°C'};
  }

  // ---- Pools: the first thing noticed.
  const STATUS = {
    ONLINE: 'Online', DEGRADED: 'Degraded', FAULTED: 'Faulted', OFFLINE: 'Offline',
    UNAVAIL: 'Unavailable', REMOVED: 'Removed', SUSPENDED: 'Suspended', LOCKED: 'Locked',
  };
  const BAD = new Set(['FAULTED', 'UNAVAIL', 'REMOVED', 'SUSPENDED', 'OFFLINE']);

  // A pool's health: tone ok, warning or danger, and the word for it.
  function poolHealth(pool) {
    const status = pool?.status || 'UNKNOWN';
    const word = STATUS[status] || (status[0] + status.slice(1).toLowerCase());
    if (BAD.has(status)) return {tone: 'danger', label: word};
    if (status === 'DEGRADED') return {tone: 'warning', label: word};
    if (status === 'ONLINE' && pool.healthy && !pool.warning) return {tone: 'ok', label: 'Healthy'};
    if (status === 'ONLINE') return {tone: 'warning', label: 'Needs attention'};
    return {tone: 'warning', label: word};
  }

  // What the last or current scrub (or resilver) says, and whether it needs attention.
  function scanLine(scan, now) {
    if (!scan) return {text: 'Never scrubbed', tone: 'warning', active: false, progress: null};
    const what = scan.function === 'RESILVER' ? 'Resilver' : 'Scrub';
    if (scan.state === 'SCANNING') {
      const pct = typeof scan.percentage === 'number' ? Math.floor(scan.percentage) : null;
      const left = duration(scan.secondsLeft);
      return {
        text: [what + (pct === null ? ' running' : ' ' + pct + '%'), left ? left + ' left' : ''].filter(Boolean).join(' · '),
        tone: scan.function === 'RESILVER' ? 'warning' : 'active', active: true,
        progress: pct === null ? null : Math.min(1, Math.max(0, scan.percentage / 100)),
      };
    }
    const errors = scan.errors > 0 ? scan.errors + (scan.errors === 1 ? ' error' : ' errors') : 'no errors';
    if (scan.state === 'CANCELED') return {text: what + ' canceled ' + ageLabel(scan.end || scan.start, now), tone: 'warning', active: false, progress: null};
    const at = scan.end || scan.start;
    const old = what === 'Scrub' && at && now - at > SCRUB_DUE_DAYS * DAY;
    return {
      text: 'Last ' + what.toLowerCase() + ' ' + (at ? ageLabel(at, now) : '') + ' · ' + errors,
      tone: scan.errors > 0 ? 'danger' : old ? 'warning' : 'ok', active: false, progress: null,
    };
  }

  // `space` is {<pool>: {used, available}} from each pool's root dataset: usable space, net of
  // parity, as TrueNAS's own Storage page shows it. Without it, the pool's raw zpool figures
  // (parity included) stand in, and say so.
  function poolRows(pools, now, usableSpace = {}) {
    const rank = {danger: 0, warning: 1, ok: 2};
    return (pools || []).map(pool => {
      const health = poolHealth(pool);
      const usable = usableSpace?.[pool.name];
      const net = usable && typeof usable.used === 'number' && typeof usable.available === 'number' && usable.used + usable.available > 0;
      const size = net ? usable.used + usable.available : typeof pool.size === 'number' && pool.size > 0 ? pool.size : null;
      const used = net ? usable.used : typeof pool.allocated === 'number' ? pool.allocated : null;
      const free = net ? usable.available : typeof pool.free === 'number' ? pool.free : null;
      const ratio = size && used !== null ? Math.min(1, Math.max(0, used / size)) : null;
      const space = ratio === null ? '' : ratio >= 0.9 ? 'danger' : ratio >= 0.8 ? 'warning' : 'ok';
      const scan = scanLine(pool.scan, now);
      return {
        key: 'p' + (pool.id || pool.name), name: pool.name, tone: health.tone, health: health.label,
        // ZFS's own word, as TrueNAS shows it on the pool's status: ONLINE, DEGRADED, FAULTED…
        status: String(pool.status || 'UNKNOWN').toUpperCase(),
        ratio, percent: ratio === null ? '–' : String(Math.round(ratio * 100)), space,
        used: used === null ? '' : bytes(used), size: size ? bytes(size) : '', raw: !net && size !== null,
        free: free === null ? '' : bytes(free) + ' free', available: free === null ? '' : bytes(free),
        scan, detail: health.tone === 'ok' ? '' : pool.detail || '',
      };
    }).sort((a, b) => rank[a.tone] - rank[b.tone] || a.name.localeCompare(b.name));
  }

  // The header's one-line verdict over all pools.
  function poolVerdict(rows) {
    if (!rows.length) return {text: 'No pools', tone: 'warning'};
    const bad = rows.filter(r => r.tone !== 'ok');
    if (!bad.length) return {text: rows.length === 1 ? 'Pool healthy' : 'All ' + rows.length + ' pools healthy', tone: 'ok'};
    const worst = bad.some(r => r.tone === 'danger') ? 'danger' : 'warning';
    return {text: bad.length === 1 ? bad[0].name + ' ' + bad[0].health.toLowerCase() : bad.length + ' pools need attention', tone: worst};
  }

  // ---- Alerts.
  const LEVEL = {EMERGENCY: 'critical', ALERT: 'critical', CRITICAL: 'critical', ERROR: 'critical', WARNING: 'warning', NOTICE: 'info', INFO: 'info'};
  const LEVEL_LABEL = {EMERGENCY: 'Emergency', ALERT: 'Alert', CRITICAL: 'Critical', ERROR: 'Error', WARNING: 'Warning', NOTICE: 'Notice', INFO: 'Info'};
  const levelTone = level => LEVEL[level] || 'info';

  // Counts by tone and the rows, worst first and newest first within a tone.
  function alertSummary(items, now) {
    const rank = {critical: 0, warning: 1, info: 2};
    const rows = (items || []).map(a => ({
      key: 'a' + a.id, tone: levelTone(a.level), level: LEVEL_LABEL[a.level] || a.level, text: a.text || a.klass, at: a.at,
      age: ageLabel(a.at, now),
      // TrueNAS lists every REST client's address in it; this widget is one of them.
      note: a.klass === REST_ALERT ? 'Includes this widget’s own reads' : '',
    }));
    const count = tone => rows.filter(r => r.tone === tone).length;
    const newest = rows.slice().sort((a, b) => b.at - a.at)[0] || null;
    rows.sort((a, b) => rank[a.tone] - rank[b.tone] || b.at - a.at);
    return {critical: count('critical'), warning: count('warning'), info: count('info'), total: rows.length, latest: newest, rows};
  }

  // ---- CPU and memory.
  function usage(u, system) {
    const cpu = typeof u?.cpu === 'number' ? u.cpu : null;
    const total = system?.physmem > 0 ? system.physmem : null;
    const available = typeof u?.available === 'number' ? u.available : null;
    const used = total !== null && available !== null ? Math.min(total, Math.max(0, total - available)) : null;
    return {
      cpu: cpu === null ? '–' : String(Math.round(cpu)), cpuRatio: cpu === null ? null : cpu / 100,
      memory: used === null ? '–' : String(Math.round(used / total * 100)), memoryRatio: used === null ? null : used / total,
      memoryText: used === null ? (total ? bytes(total) + ' installed' : '') : bytes(used) + ' of ' + bytes(total),
      cores: system?.cores ? system.cores + (system.cores === 1 ? ' thread' : ' threads') : '',
    };
  }

  // ---- Disks: hottest first, each with its pool.
  function diskRows(disks, temps, {units, hot}) {
    const t = temps || {};
    const names = new Set([...(disks || []).map(d => d.name), ...Object.keys(t)]);
    const info = new Map((disks || []).map(d => [d.name, d]));
    return [...names].map(name => {
      const d = info.get(name) || {};
      const c = typeof t[name] === 'number' ? t[name] : null;
      const shown = temperature(c, units);
      return {
        key: 'd' + name, name, model: d.model || '', pool: d.pool || '', type: d.type || '',
        celsius: c, value: shown.value, unit: shown.unit,
        tone: c === null ? 'idle' : c >= hot ? 'hot' : c >= hot - 5 ? 'warm' : 'ok',
      };
    }).sort((a, b) => (b.celsius ?? -999) - (a.celsius ?? -999) || a.name.localeCompare(b.name, undefined, {numeric: true}));
  }

  // ---- Apps.
  const APP = {RUNNING: 'Running', STOPPED: 'Stopped', DEPLOYING: 'Deploying', CRASHED: 'Crashed', STOPPING: 'Stopping'};
  function appSummary(items) {
    const rank = {CRASHED: 0, DEPLOYING: 1, STOPPING: 2, STOPPED: 3, RUNNING: 4};
    const rows = (items || []).map(a => ({
      key: 'x' + a.name, name: a.title && a.title.toLowerCase() !== a.name.toLowerCase() ? a.name : a.title || a.name,
      state: a.state, label: APP[a.state] || a.state, upgrade: a.upgrade,
      tone: a.state === 'CRASHED' ? 'danger' : a.state === 'RUNNING' ? 'ok' : a.state === 'STOPPED' ? 'idle' : 'busy',
    })).sort((a, b) => (rank[a.state] ?? 5) - (rank[b.state] ?? 5) || a.name.localeCompare(b.name));
    const n = s => rows.filter(r => r.state === s).length;
    return {running: n('RUNNING'), stopped: n('STOPPED'), crashed: n('CRASHED'), other: rows.length - n('RUNNING') - n('STOPPED') - n('CRASHED'),
      upgrades: rows.filter(r => r.upgrade).length, total: rows.length, rows};
  }

  // ---- Replication and cloud sync: failures first.
  const FAILED = new Set(['ERROR', 'FAILED']);
  function taskSummary(items, now) {
    const rows = (items || []).map(t => ({
      key: t.id, name: t.name, kind: t.kind === 'cloudsync' ? 'Cloud sync' : 'Replication',
      failed: FAILED.has(t.state), running: t.state === 'RUNNING', enabled: t.enabled,
      error: t.error, age: ageLabel(t.at, now),
    }));
    const failed = rows.filter(r => r.failed);
    return {
      failed, total: rows.length, running: rows.filter(r => r.running).length,
      text: !rows.length ? 'No replication or cloud sync tasks' : failed.length ? failed.length + (failed.length === 1 ? ' task failed' : ' tasks failed')
        : 'All ' + rows.length + (rows.length === 1 ? ' task OK' : ' tasks OK'),
    };
  }

  // A section's state: loading (nothing yet), failed (nothing to show and the read failed),
  // missing (this TrueNAS doesn't have it) or ready, which is stale when the latest read
  // failed or the data is old.
  function paneState(section, now, maxAge) {
    const at = section?.at || 0, error = section?.error || null;
    if (!at) {
      if (!error) return {kind: 'loading'};
      return {kind: error.kind === 'missing' ? 'missing' : 'failed', error: error.message, auth: error.kind === 'auth'};
    }
    const stale = Boolean(error) || now - at > maxAge;
    const note = stale ? ['Last updated ' + ageLabel(at, now), error?.message].filter(Boolean).join(' · ') : '';
    return {kind: 'ready', stale, note, auth: error?.kind === 'auth'};
  }

  // The whole widget: loading, unconnected, unavailable (nothing read and the key or address
  // is wrong), noapi (no REST API: TrueNAS 26.04 or later, or not TrueNAS), or ready.
  function overall(data, now) {
    if (!data) return {kind: 'loading'};
    if (!data.connected) return {kind: 'unconnected'};
    const s = paneState(data.system, now, MAX_AGE.system), p = paneState(data.pools, now, MAX_AGE.pools);
    if (s.kind === 'loading' && p.kind === 'loading') return {kind: 'loading'};
    if (s.kind === 'missing' && p.kind !== 'ready') {
      return {kind: 'noapi', text: 'No TrueNAS REST API answered at this address. TrueNAS 26.04 removes it, so this widget works with TrueNAS 24.10 to 25.10 for now. Check the address too.'};
    }
    if (s.kind === 'failed' && (p.kind === 'failed' || p.kind === 'missing')) return {kind: 'unavailable', text: s.error, auth: s.auth};
    return {kind: 'ready'};
  }

  // The header's status chip: live, stale (with when and why) or connecting. It follows
  // the pools and alerts, which are what a glance relies on. A stopped connector wins: its
  // last data stays on screen, but nothing will refresh it.
  function freshness(data, now, stopped = '') {
    if (stopped) return {kind: 'stopped', label: 'Connector stopped', short: 'Stopped', note: 'The TrueNAS connector stopped: ' + stopped, auth: false};
    const p = paneState(data?.pools, now, MAX_AGE.pools), a = paneState(data?.alerts, now, MAX_AGE.alerts);
    if (p.kind === 'loading' && a.kind === 'loading') return {kind: 'loading', label: 'Connecting', note: ''};
    const stale = [p, a].find(s => s.stale || s.kind === 'failed' || s.kind === 'missing');
    if (stale) {
      const at = Math.max(data?.pools?.at || 0, data?.alerts?.at || 0);
      const age = at ? ageLabel(at, now) : '';
      // `short` is for a narrow chip beside the tabs: "10 min", "2 hours", "Just now".
      const brief = age.replace(/ ago$/, '');
      return {kind: 'stale', label: at ? 'Updated ' + age : 'Unavailable', short: brief ? brief[0].toUpperCase() + brief.slice(1) : 'Offline',
        note: stale.note || stale.error || '', auth: Boolean(stale.auth)};
    }
    return {kind: 'live', label: 'Live', note: ''};
  }

  // Version and uptime for the header, uptime counted on from when it was read.
  function systemLine(system, now) {
    if (!system?.at) return '';
    const up = system.uptimeSeconds ? duration(system.uptimeSeconds + Math.max(0, now - system.at) / 1000) : '';
    const version = system.version ? system.version.replace(/^TrueNAS-(SCALE-)?/i, 'TrueNAS ') : '';
    return [version, up ? 'up ' + up : ''].filter(Boolean).join(' · ');
  }

  root.TrueNASModel = {MAX_AGE, REST_ALERT, settings, mode, bytes, duration, ageLabel, temperature, poolHealth, scanLine, poolRows, poolVerdict,
    levelTone, alertSummary, usage, diskRows, appSummary, taskSummary, paneState, overall, freshness, systemLine};
})(globalThis);
