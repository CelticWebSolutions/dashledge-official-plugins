// System view model: pure functions the view and tests share. A classic script, since views
// load their files with <script>; it sets globalThis.SystemModel.
(() => {
  const STALE = 6000, WINDOW = 90000;
  const finite = n => typeof n === 'number' && Number.isFinite(n);
  const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
  const PANELS = ['cpu', 'memory', 'disks', 'network'];

  // Which composition a placement gets. width and height are the frame's CSS px; scale is
  // --dl-scale, so the tiers are in reference-canvas px (1920 × 540 is the whole Edge).
  //   full   the whole Edge or a wide section: four panels side by side, each with its chart
  //   grid   a squarer section: two by two
  //   strip  a short band: the four readings side by side, no charts
  //   tiny   only CPU and memory
  // A placement that shows one panel uses `single`, or `tiny` when it's very small.
  function layoutFor(width, height, scale = 1, show = 'all') {
    const factor = finite(scale) && scale > 0 ? scale : 1;
    const w = width / factor, h = height / factor;
    if (!(w > 0 && h > 0)) return 'full';
    if (PANELS.includes(show)) return 'single';
    if (w < 300 || h < 170) return 'tiny';
    if (h < 330) return w < 560 ? 'tiny' : 'strip';
    return w / h >= 2.2 ? 'full' : 'grid';
  }
  const panelsFor = show => (PANELS.includes(show) ? [show] : PANELS);

  // What the header and notice say about the connector's latest snapshot.
  //   kind  loading | live | stale | error (no reading yet) | unconnected
  //   fix   true when the connection itself needs changing (token, address, allow list)
  function status(snapshot, now = Date.now()) {
    const error = snapshot?.error || null;
    const fix = ['auth', 'forbidden', 'missing', 'version', 'format'].includes(error?.kind);
    if (snapshot && snapshot.connected === false)
      return {kind: 'unconnected', signal: 'Not connected', notice: 'Choose a Host Helper connection for this section.', fix: true};
    if (!snapshot?.live) {
      if (error) return {kind: 'error', signal: 'Offline', notice: error.message, fix};
      return {kind: 'loading', signal: 'Connecting', notice: '', fix: false};
    }
    if (!error && snapshot.sampleAt && now - snapshot.sampleAt < STALE) return {kind: 'live', signal: 'Live', notice: '', fix: false};
    return {kind: 'stale', signal: 'Stale', fix,
      notice: error ? error.message + ' Showing the last reading.' : 'No new reading for a while. Showing the last one.'};
  }

  // Readings split into number and unit, so a view can size them apart.
  const one = new Intl.NumberFormat('en-US', {minimumFractionDigits: 1, maximumFractionDigits: 1, useGrouping: false});
  const whole = new Intl.NumberFormat('en-US', {maximumFractionDigits: 0, useGrouping: false});
  const dash = unit => ({number: '—', unit});
  const percent = n => (finite(n) ? {number: whole.format(clamp(n)), unit: '%'} : dash('%'));
  function gib(n) {
    if (!finite(n)) return dash('GiB');
    if (n >= 1000 * 2 ** 30) return {number: one.format(n / 2 ** 40), unit: 'TiB'};
    return n > 0 && n < 2 ** 30 ? {number: one.format(n / 2 ** 20), unit: 'MiB'} : {number: one.format(n / 2 ** 30), unit: 'GiB'};
  }
  function scaled(n, units) {
    let i = 0;
    while (n >= 999.95 && i < units.length - 1) { n /= 1000; i++; }
    return {number: i === 0 ? whole.format(n) : one.format(n), unit: units[i]};
  }
  const bytes = n => (finite(n) ? scaled(n, ['B', 'KB', 'MB', 'GB', 'TB', 'PB']) : dash('GB'));
  const rate = n => (finite(n) ? scaled(n, ['B/s', 'KB/s', 'MB/s', 'GB/s']) : dash('KB/s'));
  const text = r => (r.number === '—' ? '—' : r.number + (r.unit === '%' ? '%' : ' ' + r.unit));

  // The machine in one line: OS, CPU and how long it has been up.
  function uptime(bootTime, now = Date.now()) {
    if (!finite(bootTime) || bootTime > now) return null;
    const m = Math.floor((now - bootTime) / 60000), d = Math.floor(m / 1440), h = Math.floor(m / 60) % 24;
    return 'Up ' + (d ? d + 'd' + (d < 10 && h ? ' ' + h + 'h' : '') : m >= 60 ? Math.floor(m / 60) + 'h' : m + 'm');
  }
  function machine(system, now = Date.now()) {
    if (!system) return '';
    const os = system.os?.longVersion || [system.os?.name, system.os?.version].filter(Boolean).join(' ');
    return [os, system.cpu?.brand, uptime(system.bootTime, now)].filter(Boolean).join(' · ');
  }

  const peak = (history, key) => {
    let top = null;
    for (const s of history || []) if (finite(s?.[key]) && (top === null || s[key] > top)) top = s[key];
    return top;
  };
  // The last 90 seconds in `count` buckets of the average, newest last; a bucket with no
  // sample is null, so a gap stays a gap.
  function buckets(history, key, count, end = history?.at(-1)?.at) {
    const out = Array(count).fill(null);
    if (!finite(end)) return out;
    const sums = Array(count).fill(0), ns = Array(count).fill(0);
    for (const s of history || []) {
      const v = s?.[key], t = 1 + (s.at - end) / WINDOW;
      if (!finite(v) || t < 0) continue;
      const i = Math.min(count - 1, Math.floor(t * count));
      sums[i] += v; ns[i]++;
    }
    for (let i = 0; i < count; i++) if (ns[i]) out[i] = sums[i] / ns[i];
    return out;
  }
  // A heat step 0…6 for a core's load, null when unmeasured.
  const heatStep = v => (finite(v) ? Math.round(clamp(v) / 100 * 6) : null);
  // The heatmap's grid: `cols` columns, newest at the right, `rows` cores; empty columns
  // where nothing was measured yet.
  function heat(columns, cols = 30) {
    const list = (columns || []).slice(-cols), rows = Math.max(0, ...list.map(c => c.length));
    const pad = Array(cols - list.length).fill([]);
    return {rows, cells: [...pad, ...list].map(c => Array.from({length: rows}, (_, y) => heatStep(c[y])))};
  }

  const used = v => (finite(v.usedBytes) ? v.usedBytes : finite(v.totalBytes) && finite(v.availableBytes) ? v.totalBytes - v.availableBytes : null);
  const isRoot = mount => mount === '/' || /^[A-Z]:\\?$/i.test(mount);
  // A volume's name: the drive, or the last part of its mount point.
  function volumeName(mount) {
    if (mount === '/') return 'System disk';
    if (/^[A-Z]:\\?$/i.test(mount)) return 'Local disk (' + mount.slice(0, 2).toUpperCase() + ')';
    const last = mount.replace(/[\\/]+$/, '').split(/[\\/]/).pop();
    return last || mount;
  }
  // The startup volume first, then the rest, largest first.
  function volumes(disks) {
    return (disks || []).filter(v => v && finite(v.totalBytes) && v.totalBytes > 0).map((v, index) => {
      const u = used(v), free = finite(v.availableBytes) ? v.availableBytes : finite(u) ? v.totalBytes - u : null;
      return {key: index + ':' + v.mount, mount: v.mount, name: volumeName(v.mount), root: isRoot(v.mount), removable: v.removable,
        total: v.totalBytes, used: u, free, pct: finite(u) ? clamp(100 * u / v.totalBytes) : null};
    }).sort((a, b) => (b.root - a.root) || (b.total - a.total));
  }

  // Memory as used, available and swap, each a share of the total.
  function memory(m) {
    const total = finite(m?.totalBytes) && m.totalBytes > 0 ? m.totalBytes : null;
    const usedBytes = finite(m?.usedBytes) ? m.usedBytes : null;
    const share = v => (total && finite(v) ? clamp(100 * v / total) : null);
    const swapTotal = finite(m?.swapTotalBytes) ? m.swapTotalBytes : null, swapUsed = finite(m?.swapUsedBytes) ? m.swapUsedBytes : null;
    return {total, used: usedBytes, available: finite(m?.availableBytes) ? m.availableBytes : null, pct: share(usedBytes),
      swapTotal, swapUsed, swapPct: swapTotal ? clamp(100 * (swapUsed ?? 0) / swapTotal) : null};
  }

  globalThis.SystemModel = {layoutFor, panelsFor, status, percent, gib, bytes, rate, text, uptime, machine, peak, buckets, heatStep, heat, volumes, volumeName, memory, finite, clamp};
})();
