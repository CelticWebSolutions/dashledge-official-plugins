// Pi-hole view model: what the view shows, with no DOM, so tests run it in Node. view.js
// draws it. Everything that depends on the time takes `now`; nothing here reads the clock.
(function (root) {
  const PAUSES = ['5', '30', '60'];
  // Older than this, a section's data is stale even without an error, as after a restart.
  const MAX_AGE = {fast: 90 * 1000, slow: 5 * 60 * 1000};
  const FIX = ['auth', 'totp', 'nopassword', 'needspassword', 'notpihole'];

  // This placement's settings, tidied.
  function settings(values) {
    const chosen = Array.isArray(values?.pauses) ? values.pauses.map(String) : ['5', '30'];
    const pauses = (chosen.includes('*') ? PAUSES : PAUSES.filter(p => chosen.includes(p))).map(Number);
    const rows = Math.round(Number(values?.rows));
    return {
      pauses,
      rows: Number.isFinite(rows) ? Math.min(10, Math.max(3, rows)) : 6,
      first: values?.first === 'top' ? 'top' : 'overview',
      appearance: values?.appearance === 'light' || values?.appearance === 'dark' ? values.appearance : 'auto',
    };
  }

  // Light or dark: this placement's Appearance, or Dashledge's theme when it's Automatic.
  function mode(prefs, theme) {
    if (prefs?.appearance === 'light' || prefs?.appearance === 'dark') return prefs.appearance;
    return theme?.mode === 'light' ? 'light' : 'dark';
  }

  // 1234567 as "1,234,567". Grouped by hand so it reads the same in every locale.
  function grouped(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return '–';
    const s = String(Math.round(Math.abs(n)));
    return (n < 0 ? '-' : '') + s.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  // Short form for tight spaces: 950, 12.3K, 1.2M.
  function compact(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return '–';
    if (n < 10000) return grouped(n);
    if (n < 1e6) return (n / 1000).toFixed(n < 1e5 ? 1 : 0) + 'K';
    return (n / 1e6).toFixed(n < 1e7 ? 2 : 1) + 'M';
  }
  const percent = p => (typeof p === 'number' && Number.isFinite(p) ? p.toFixed(1) : '–');

  // Seconds as "4:05" or "1:02:03".
  function clock(total) {
    const t = Math.max(0, Math.ceil(total));
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s).padStart(2, '0');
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

  // The blocking state as the view draws it. `kind`: on, paused (off with a timer), off,
  // failed, unknown or loading. A paused countdown runs from when the status was read.
  function blocking(b, now) {
    if (!b || !b.at || !b.state) return {kind: 'loading', word: '…', detail: 'Reading Pi-hole', left: null};
    if (b.state === 'enabled') {
      if (b.timer) {
        const left = Math.max(0, b.timer - (now - b.at) / 1000);
        return {kind: 'on', word: 'On', detail: 'Turns off in ' + clock(left), left};
      }
      return {kind: 'on', word: 'On', detail: 'Blocking ads and trackers', left: null};
    }
    if (b.state === 'disabled') {
      if (b.timer) {
        const left = Math.max(0, b.timer - (now - b.at) / 1000);
        return {kind: 'paused', word: 'Paused', detail: left > 0 ? 'Resumes in ' + clock(left) : 'Resuming…', left};
      }
      return {kind: 'off', word: 'Off', detail: 'Blocking is turned off', left: null};
    }
    if (b.state === 'failed') return {kind: 'failed', word: 'Failed', detail: 'Pi-hole couldn’t change blocking', left: null};
    return {kind: 'unknown', word: 'Unknown', detail: 'Pi-hole is still starting', left: null};
  }

  // Which buttons the hero offers: pauses while blocking is on, Resume while it's off.
  function controls(b, prefs, pending) {
    const busy = Boolean(pending);
    if (!b || !b.at) return [];
    if (b.state === 'enabled') {
      return prefs.pauses.map(m => ({action: 'pause', minutes: m, label: 'Pause ' + (m === 60 ? '1 h' : m + ' min'),
        busy: busy && pending.action === 'pause', disabled: busy}));
    }
    if (b.state === 'disabled') return [{action: 'resume', label: 'Resume blocking', busy: busy && pending.action === 'resume', disabled: busy, primary: true}];
    return [];
  }

  // Readings from the summary: queries, blocked and the share blocked.
  function readings(summary) {
    const v = summary?.value;
    if (!v) return null;
    return {
      total: grouped(v.total), blocked: grouped(v.blocked), percent: percent(v.percent),
      totalShort: compact(v.total), blockedShort: compact(v.blocked),
      clients: v.clients?.active ? v.clients.active + (v.clients.active === 1 ? ' client' : ' clients') : '',
    };
  }

  function gravity(summary, now) {
    const g = summary?.value?.gravity;
    if (!g || !g.domains) return '';
    const age = g.updated ? ' · lists updated ' + ageLabel(g.updated * 1000, now) : '';
    return grouped(g.domains) + ' domains on blocklists' + age;
  }

  // Pi-hole's four summary tiles: total queries, queries blocked, percentage blocked and
  // domains on lists, each with the line its own dashboard shows under it.
  function tiles(summary, now) {
    const v = summary?.value;
    if (!v) return null;
    const active = v.clients?.active;
    const g = v.gravity;
    return {
      total: grouped(v.total), blocked: grouped(v.blocked), percent: percent(v.percent),
      domains: g?.domains ? grouped(g.domains) : '–',
      totalFoot: typeof active === 'number' ? grouped(active) + (active === 1 ? ' active client' : ' active clients') : 'Last 24 hours',
      blockedFoot: 'Last 24 hours',
      percentFoot: 'Of all queries',
      domainsFoot: g?.updated ? 'Lists updated ' + ageLabel(g.updated * 1000, now) : 'On your blocklists',
    };
  }

  // Bars for the chart: each bucket's allowed and blocked share of the busiest bucket.
  function bars(points) {
    const list = Array.isArray(points) ? points : [];
    const max = list.reduce((m, p) => Math.max(m, p[1] || 0), 0);
    return {
      max,
      maxLabel: compact(max),
      from: list.length ? list[0][0] : 0,
      to: list.length ? list[list.length - 1][0] : 0,
      bars: list.map(([at, total, blocked]) => ({
        at,
        total: max ? total / max : 0,
        blocked: max ? Math.min(blocked, total) / max : 0,
      })),
    };
  }

  // One list: its rows, or why it's empty. Pi-hole's privacy level can hide domains and
  // clients while the totals still count, which is different from nothing happening.
  function list(section, kind, rows, summary) {
    if (!section || !section.at) return {state: section?.error ? 'failed' : 'loading', rows: [], note: section?.error?.message || ''};
    const items = (section.items || []).slice(0, rows);
    if (items.length) {
      const top = items[0].count || 1;
      return {state: 'ready', note: '', rows: items.map(i => ({
        key: kind === 'clients' ? (i.ip || i.name) : i.name,
        label: kind === 'clients' ? (i.name || i.ip) : i.name,
        sub: kind === 'clients' && i.name && i.ip && i.name !== i.ip ? i.ip : '',
        count: grouped(i.count),
        share: Math.max(0.02, (i.count || 0) / top),
      }))};
    }
    const v = summary?.value;
    const counted = kind === 'clients' ? v?.total > 0 : v?.blocked > 0;
    return {state: 'empty', rows: [], note: counted
      ? 'Pi-hole’s privacy level hides these.'
      : kind === 'clients' ? 'No queries in the last 24 hours.' : 'Nothing blocked in the last 24 hours.'};
  }

  // What a connection problem says, and whether its fix is in the connection.
  function problem(error) {
    if (!error) return null;
    const kind = error.kind || 'unreachable';
    const short = {auth: 'Password refused', totp: 'Needs app password', seats: 'No free session', nopassword: 'No password set',
      needspassword: 'Needs a password', notpihole: 'Not Pi-hole 6', unreachable: 'Unreachable', format: 'Not Pi-hole 6'}[kind] || 'Unavailable';
    return {kind, short, message: error.message || short, fix: FIX.includes(kind)};
  }

  // The header chip: Live, Updated … ago (stale), the problem's short name, or Connecting.
  function freshness(data, now) {
    if (!data) return {kind: 'loading', label: 'Connecting', note: ''};
    const p = problem(data.error);
    const at = Math.max(data.blocking?.at || 0, data.summary?.at || 0);
    if (p) return {kind: 'stale', label: at ? p.short + ' · ' + ageLabel(at, now) : p.short, short: p.short, note: p.message, fix: p.fix};
    if (!at) return {kind: 'loading', label: 'Connecting', note: ''};
    if (now - at > MAX_AGE.fast) return {kind: 'stale', label: 'Updated ' + ageLabel(at, now), short: ageLabel(at, now), note: 'Waiting for Pi-hole to answer.'};
    return {kind: 'live', label: 'Live', note: ''};
  }

  // The whole view: loading, unconnected, unavailable (nothing read and a problem), or ready.
  function screen(data) {
    if (!data) return 'loading';
    if (!data.connected) return 'unconnected';
    const any = data.blocking?.at || data.summary?.at;
    if (!any && data.error) return 'unavailable';
    if (!any) return 'loading';
    return 'ready';
  }

  root.PiholeModel = {MAX_AGE, settings, mode, grouped, compact, percent, clock, ageLabel, blocking, controls, readings, gravity, tiles, bars, list, problem, freshness, screen};
})(typeof window === 'undefined' ? globalThis : window);
