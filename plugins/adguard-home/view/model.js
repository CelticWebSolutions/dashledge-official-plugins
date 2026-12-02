// AdGuard Home view model: what the view shows, with no DOM, so tests run it in Node. view.js
// draws it. Everything that depends on the time takes `now`; nothing here reads the clock.
// The connector sends one entry per AdGuard Home; with several, figures and lists are summed
// and the log is merged, and each server keeps its own chip in the header.
(function (root) {
  const PAUSES = ['1', '10', '60'];
  // Older than this, a section's data is stale even without an error, as after a restart.
  const MAX_AGE = {status: 60 * 1000, stats: 3 * 60 * 1000};

  function settings(values) {
    const chosen = Array.isArray(values?.pauses) ? values.pauses.map(String) : PAUSES;
    const pauses = (chosen.includes('*') ? PAUSES : PAUSES.filter(p => chosen.includes(p))).map(Number);
    const rows = Math.round(Number(values?.rows));
    return {
      look: values?.look === 'classic' ? 'classic' : 'home',
      appearance: values?.appearance === 'light' || values?.appearance === 'dark' ? values.appearance : 'auto',
      pauses,
      rows: Number.isFinite(rows) ? Math.min(10, Math.max(3, rows)) : 5,
      first: values?.first === 'top' || values?.first === 'log' ? values.first : 'overview',
    };
  }

  function mode(prefs, theme) {
    if (prefs?.appearance === 'light' || prefs?.appearance === 'dark') return prefs.appearance;
    return theme?.mode === 'light' ? 'light' : 'dark';
  }

  // 1234567 as "1,234,567", grouped by hand so it reads the same in every locale.
  function grouped(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return '–';
    return (n < 0 ? '-' : '') + String(Math.round(Math.abs(n))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  // Short form for tight spaces, as AdGuard Home writes it: 950, 12.3K, 1.2M.
  function compact(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return '–';
    if (n < 10000) return grouped(n);
    if (n < 1e6) return (n / 1000).toFixed(n < 1e5 ? 1 : 0) + 'K';
    return (n / 1e6).toFixed(n < 1e7 ? 2 : 1) + 'M';
  }
  const share = (part, whole) => (whole > 0 ? (part / whole) * 100 : 0);
  // "18%" under 10 shows a decimal, as AdGuard Home's cards do: 0%, 4.2%, 18%.
  function pct(p) {
    if (typeof p !== 'number' || !Number.isFinite(p)) return '–';
    if (p === 0) return '0';
    if (p < 10) return p.toFixed(1).replace(/\.0$/, '');
    return String(Math.round(p));
  }
  // Milliseconds as AdGuard Home shows them: "0.78 ms" below 10, "12 ms" above.
  function ms(v) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return '–';
    if (v < 1) return v.toFixed(2);
    if (v < 10) return v.toFixed(1).replace(/\.0$/, '');
    return String(Math.round(v));
  }

  // Seconds as "4:05" or "1:02:03".
  function clock(totalMs) {
    const t = Math.max(0, Math.ceil(totalMs / 1000));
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

  // "14:05" in the frame's own time zone, for the query log.
  function timeOfDay(at) {
    if (!at) return '';
    const d = new Date(at);
    return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0');
  }

  const list = data => (Array.isArray(data?.servers) ? data.servers : []);
  const label = (s, primary) => s.name || (s.i === 0 && primary) || s.host || 'AdGuard Home';
  const hasStats = s => Boolean(s?.stats?.at && s.stats.value);

  // Which whole-widget screen: loading, unconnected, unavailable (no server has any data and
  // at least one has failed), or ready.
  function screen(data) {
    if (!data) return 'loading';
    if (data.connected === false || !list(data).length) return 'unconnected';
    const servers = list(data);
    if (servers.some(s => s.status?.at || hasStats(s))) return 'ready';
    if (servers.every(s => s.error)) return 'unavailable';
    return 'loading';
  }

  // The first server's problem, for the whole-widget failure screen.
  function problem(data) {
    const s = list(data).find(x => x.error) || {};
    const kind = s.error?.kind || 'unreachable';
    return {kind, message: s.error?.message || 'AdGuard Home didn’t answer.', fix: kind === 'auth' || kind === 'notadguard'};
  }

  // One server's protection: on, paused (off with time left), off, or unknown.
  function serverProtection(s, now) {
    const st = s?.status;
    if (!st?.at || typeof st.enabled !== 'boolean') return {kind: s?.error ? 'unknown' : 'loading', left: 0};
    if (st.enabled) return {kind: 'on', left: 0};
    const left = st.left ? Math.max(0, st.at + st.left - now) : 0;
    return left > 0 ? {kind: 'paused', left} : st.left ? {kind: 'on', left: 0, expected: true} : {kind: 'off', left: 0};
  }

  // Every server together, in AdGuard Home's words. `kind`: on, paused, off, mixed, loading,
  // unknown. `detail` is the line under the title.
  function protection(data, now) {
    const all = list(data).map(s => ({s, p: serverProtection(s, now)}));
    const known = all.filter(x => x.p.kind !== 'loading' && x.p.kind !== 'unknown');
    if (!known.length) return {kind: all.some(x => x.p.kind === 'unknown') ? 'unknown' : 'loading', detail: '', left: 0};
    const kinds = new Set(known.map(x => x.p.kind));
    const several = all.length > 1;
    if (kinds.size > 1) {
      const on = known.filter(x => x.p.kind === 'on').length;
      return {kind: 'mixed', left: 0, detail: on + ' of ' + all.length + ' protecting'};
    }
    const [kind] = kinds;
    if (kind === 'paused') {
      const left = Math.min(...known.map(x => x.p.left));
      return {kind, left, detail: 'Paused · back on in ' + clock(left), short: clock(left)};
    }
    if (kind === 'off') return {kind, left: 0, detail: several ? 'Off on every server' : 'Protection is off'};
    return {kind, left: 0, detail: several ? 'On for ' + all.length + ' servers' : 'Blocking ads and trackers'};
  }

  // A chip per server for the header (only drawn with two or more).
  function chips(data, now, primary) {
    return list(data).map(s => {
      const p = serverProtection(s, now);
      const kind = s.error ? (s.error.kind === 'auth' ? 'auth' : 'down') : p.kind;
      return {key: String(s.i), label: label(s, primary), kind,
        title: s.error ? s.error.message : p.kind === 'paused' ? 'Paused · ' + clock(p.left) : p.kind === 'off' ? 'Protection off' : p.kind === 'on' ? 'Protecting' : ''};
    });
  }

  // Bucket series added together, aligned on the newest bucket. Servers whose statistics use a
  // different period (hours against days) aren't added: the first server's units win.
  function addSeries(sets) {
    const len = Math.max(0, ...sets.map(s => s.length));
    const out = new Array(len).fill(0);
    for (const s of sets) for (let i = 0; i < s.length; i++) out[len - s.length + i] += s[i];
    return out;
  }

  function totals(data) {
    const servers = list(data).filter(hasStats);
    if (!servers.length) return null;
    const units = servers[0].stats.value.units;
    const same = servers.filter(s => s.stats.value.units === units);
    const v = same.map(s => s.stats.value);
    const sum = k => v.reduce((a, x) => a + (x[k] || 0), 0);
    const total = sum('total');
    const avg = total ? v.reduce((a, x) => a + x.avgMs * x.total, 0) / total : (v[0]?.avgMs || 0);
    const queries = addSeries(v.map(x => x.queries)), blocked = addSeries(v.map(x => x.blocked));
    const threats = addSeries(v.map(x => x.threats)), adult = addSeries(v.map(x => x.adult));
    return {
      units, buckets: queries.length,
      period: periodLabel(units, queries.length),
      total, blocked: sum('blockedTotal'), threats: sum('threatsTotal'), adult: sum('adultTotal'), safeSearch: sum('safeSearch'),
      blockedPct: share(sum('blockedTotal'), total), threatsPct: share(sum('threatsTotal'), total), adultPct: share(sum('adultTotal'), total),
      avgMs: avg,
      series: {queries, blocked, threats, adult},
      skipped: servers.length - same.length,
      at: Math.min(...same.map(s => s.stats.at)),
      disabled: list(data).every(s => s.config?.at && s.config.stats === false),
    };
  }

  // "Last 24 hours", "Last 7 days", "Last 30 days".
  function periodLabel(units, n) {
    if (units === 'days') return 'Last ' + n + ' days';
    if (n % 24 === 0 && n > 24) return 'Last ' + n / 24 + ' days';
    return 'Last ' + n + ' hours';
  }

  // The four cards of AdGuard Home's dashboard, with their figures and sparklines.
  function cards(t) {
    if (!t) return [];
    return [
      {id: 'queries', label: 'DNS queries', value: t.total, text: grouped(t.total), short: compact(t.total), pct: '', series: t.series.queries},
      {id: 'ads', label: 'Blocked ads', value: t.blocked, text: grouped(t.blocked), short: compact(t.blocked), pct: pct(t.blockedPct), series: t.series.blocked},
      {id: 'threats', label: 'Blocked threats', value: t.threats, text: grouped(t.threats), short: compact(t.threats), pct: pct(t.threatsPct), series: t.series.threats},
      {id: 'adult', label: 'Blocked adult websites', value: t.adult, text: grouped(t.adult), short: compact(t.adult), pct: pct(t.adultPct), series: t.series.adult},
    ];
  }

  // A sparkline or chart path in a 0..w × 0..h box, as an SVG path string. Flat at the bottom
  // for an all-zero series, so "nothing" still draws a line, as AdGuard Home does.
  function path(series, w, h, max) {
    const n = series?.length || 0;
    if (n < 2) return '';
    const top = Math.max(max ?? Math.max(...series), 1);
    const pad = 1.5;
    const pts = series.map((v, i) => [(i / (n - 1)) * w, h - pad - (Math.max(0, v) / top) * (h - pad * 2)]);
    return pts.map(([x, y], i) => (i ? 'L' : 'M') + x.toFixed(2) + ' ' + y.toFixed(2)).join('');
  }

  // The big chart: DNS queries and blocked per bucket, with a rounded top and axis labels.
  function chart(t) {
    if (!t || !t.buckets) return null;
    const max = Math.max(0, ...t.series.queries);
    const step = max <= 0 ? 1 : niceStep(max / 2);
    const top = Math.max(step * 2, step);
    const hours = t.units === 'hours';
    return {
      top, mid: top / 2, topLabel: compact(top), midLabel: compact(top / 2),
      empty: max === 0,
      from: hours ? (t.buckets >= 48 ? t.buckets / 24 + ' days ago' : t.buckets + ' h ago') : t.buckets + ' days ago',
      half: hours ? (t.buckets >= 48 ? t.buckets / 48 + ' days ago' : t.buckets / 2 + ' h ago') : Math.round(t.buckets / 2) + ' days ago',
      per: hours ? 'per hour' : 'per day',
      queries: t.series.queries, blocked: t.series.blocked,
    };
  }
  function niceStep(v) {
    const p = Math.pow(10, Math.floor(Math.log10(v)));
    const f = v / p;
    return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
  }

  // Merge `key` items by name across servers, summing counts.
  function merged(data, pick, keyOf) {
    const map = new Map();
    for (const s of list(data).filter(hasStats)) {
      for (const item of pick(s)) {
        const key = keyOf(item, s);
        const was = map.get(key);
        if (was) was.count += item.count; else map.set(key, {...item, key, count: item.count, server: s});
      }
    }
    return [...map.values()].sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : 1));
  }

  function topBlocked(data, rows) {
    const t = totals(data);
    if (!t) return {state: list(data).some(s => s.stats?.error) ? 'failed' : 'loading', rows: [], note: ''};
    const items = merged(data, s => s.stats.value.topBlocked, i => i.name);
    if (!items.length) return {state: 'empty', rows: [], note: t.disabled ? 'Statistics are turned off in AdGuard Home.' : 'Nothing blocked in the ' + t.period.toLowerCase().replace(/^last/, 'last') + '.'};
    const whole = t.blocked || items.reduce((a, i) => a + i.count, 0);
    const max = items[0].count || 1;
    return {state: 'ready', note: '', rows: items.slice(0, rows).map(i => ({
      key: i.key, label: i.name, sub: '', count: grouped(i.count), pct: pct(share(i.count, whole)) + '%', bar: i.count / max,
    }))};
  }

  function topClients(data, rows) {
    const t = totals(data);
    if (!t) return {state: list(data).some(s => s.stats?.error) ? 'failed' : 'loading', rows: [], note: ''};
    const name = (s, id) => s.clients?.names?.[id] || '';
    const items = merged(data, s => s.stats.value.topClients.map(c => ({...c, name: name(s, c.id)})), i => i.id);
    if (!items.length) return {state: 'empty', rows: [], note: t.disabled ? 'Statistics are turned off in AdGuard Home.' : 'No clients asked in the ' + t.period.toLowerCase().replace(/^last/, 'last') + '.'};
    const whole = t.total || items.reduce((a, i) => a + i.count, 0);
    const max = items[0].count || 1;
    return {state: 'ready', note: '', rows: items.slice(0, rows).map(i => ({
      key: i.key, label: i.name || i.id, sub: i.name ? i.id : '', count: grouped(i.count), pct: pct(share(i.count, whole)) + '%', bar: i.count / max,
    }))};
  }

  // A friendly name for an upstream: "cloudflare-dns.com" for https://cloudflare-dns.com/dns-query.
  function upstreamName(address) {
    const a = String(address || '');
    const m = /^(?:[a-z]+:\/\/)?(\[[^\]]+\]|[^/:]+)/i.exec(a);
    return m ? m[1] : a;
  }
  const sameUpstream = (a, b) => upstreamName(a) === upstreamName(b);

  // Each upstream a server is set to use, with what statistics say it answered.
  // `state`: answering (answered in the period), quiet (set up, no answers counted), or
  // extra (answered but no longer in the settings, such as a fallback).
  function upstreams(data) {
    const rows = new Map();
    const add = (key, row) => { const was = rows.get(key); if (was) { was.count += row.count; was.servers.add(row.server); if (row.avgMs != null) was.times.push([row.avgMs, row.count]); } else rows.set(key, {...row, servers: new Set([row.server]), times: row.avgMs != null ? [[row.avgMs, row.count]] : []}); };
    for (const s of list(data)) {
      const configured = s.upstreams?.list || [];
      const seen = s.stats?.value?.upstreams || [];
      for (const u of configured) {
        const hit = seen.filter(x => sameUpstream(x.name, u.address));
        const c = hit.reduce((a, x) => a + x.count, 0);
        const t = hit.find(x => x.avgMs != null);
        add(upstreamName(u.address) + '|' + u.only, {name: upstreamName(u.address), address: u.address, only: u.only, count: c, avgMs: t ? t.avgMs : null, server: s.i, configured: true});
      }
      for (const x of seen) {
        if (configured.some(u => sameUpstream(x.name, u.address))) continue;
        add(upstreamName(x.name) + '|', {name: upstreamName(x.name), address: x.name, only: '', count: x.count, avgMs: x.avgMs, server: s.i, configured: false});
      }
    }
    const total = [...rows.values()].reduce((a, r) => a + r.count, 0);
    return [...rows.values()].map(r => {
      const weight = r.times.reduce((a, [, c]) => a + c, 0);
      const avg = r.times.length ? (weight ? r.times.reduce((a, [t, c]) => a + t * c, 0) / weight : r.times[0][0]) : null;
      return {
        key: r.name + '|' + r.only, name: r.name, address: r.address, only: r.only,
        state: !r.configured ? 'extra' : r.count > 0 ? 'answering' : 'quiet',
        count: grouped(r.count), pct: total ? pct(share(r.count, total)) + '%' : '', time: avg == null ? '' : ms(avg) + ' ms',
        sort: r.count,
      };
    }).sort((a, b) => b.sort - a.sort);
  }

  // The latest queries from every server, newest first.
  function log(data, rows, primary) {
    const servers = list(data);
    const several = servers.length > 1;
    const any = servers.some(s => s.log?.at);
    if (!any) return {state: servers.some(s => s.log?.error) ? 'failed' : 'loading', rows: [], note: ''};
    const items = [];
    for (const s of servers) for (const e of s.log?.items || []) items.push({...e, s});
    items.sort((a, b) => b.at - a.at);
    // Two identical entries in the same instant still need their own keys.
    const seen = new Map();
    for (const e of items) { const k = e.s.i + e.at + e.domain + e.type + e.client; const n = seen.get(k) || 0; seen.set(k, n + 1); e.dup = n; }
    if (!items.length) {
      const off = servers.every(s => s.config?.at && s.config.log === false);
      return {state: 'empty', rows: [], note: off ? 'The query log is turned off in AdGuard Home.' : 'No queries yet.'};
    }
    return {state: 'ready', note: '', rows: items.slice(0, rows).map(e => ({
      key: e.s.i + ':' + e.at + ':' + e.domain + ':' + e.type + ':' + e.client + (e.dup ? ':' + e.dup : ''),
      time: timeOfDay(e.at), domain: e.domain, type: e.type, tone: e.tone, label: e.label,
      client: e.clientName || e.client, server: several ? label(e.s, primary) : '',
      ms: e.ms == null ? '' : ms(e.ms) + ' ms',
    }))};
  }

  // Live, stale (an error or an old reading) or loading, for the header pill.
  function freshness(data, now) {
    const servers = list(data);
    if (!servers.length) return {kind: 'loading', label: 'Connecting', short: ''};
    const failing = servers.filter(s => s.error);
    const old = servers.filter(s => !s.error && s.status?.at && now - s.status.at > MAX_AGE.status);
    if (failing.length || old.length) {
      const s = failing[0] || old[0];
      const at = Math.max(s.status?.at || 0, s.stats?.at || 0);
      const many = servers.length > 1;
      const who = many ? label(s) + ': ' : '';
      const fix = failing.some(x => x.error.kind === 'auth' || x.error.kind === 'notadguard');
      return {kind: 'stale', fix,
        label: who + (s.error?.kind === 'auth' ? 'Password refused' : at ? 'Updated ' + ageLabel(at, now) : 'Not answering'),
        short: at ? ageLabel(at, now) : 'Offline', note: s.error?.message || ''};
    }
    const at = Math.max(...servers.map(s => s.status?.at || 0));
    if (!at) return {kind: 'loading', label: 'Connecting', short: ''};
    return {kind: 'live', label: 'Live', short: ''};
  }

  // The pause, resume and turn-off controls under the title.
  function controls(data, prefs, now) {
    const p = protection(data, now);
    const busy = data?.pending?.action || '';
    if (p.kind === 'loading' || p.kind === 'unknown') return [];
    if (p.kind === 'on') return prefs.pauses.map(m => ({action: 'pause', minutes: m, busy: busy === 'pause', disabled: Boolean(busy)}));
    return [{action: 'resume', primary: true, busy: busy === 'resume', disabled: Boolean(busy)}];
  }

  const api = {settings, mode, grouped, compact, pct, ms, clock, ageLabel, timeOfDay, screen, problem, serverProtection,
    protection, chips, totals, cards, path, chart, topBlocked, topClients, upstreamName, upstreams, log, freshness, controls, periodLabel};
  root.AdGuardModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
