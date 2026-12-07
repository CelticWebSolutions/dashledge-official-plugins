// System view model: pure functions the view and tests share. A classic script, since views
// load their files with <script>; it sets globalThis.SystemModel.
(() => {
  const STALE = 6000, WINDOW = 90000;
  const finite = n => typeof n === 'number' && Number.isFinite(n);
  const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, n));
  // Every panel, in the order they stand and the order they give way: the last ones are left
  // out first when a composition has fewer places than the machine has panels.
  const PANELS = ['cpu', 'memory', 'gpu', 'disks', 'network', 'sensors'];
  const PANEL_WIDTH = 300;

  // Which composition a placement gets. width and height are the frame's CSS px; scale is
  // --dl-scale, so the tiers are in reference-canvas px (1920 × 540 is the whole Edge).
  //   full   the whole Edge or a wide section: panels side by side, each with its chart
  //   grid   a squarer section: two or three across, two rows
  //   strip  a short band: the readings side by side, no charts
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
  // The panels a placement shows, and how many columns they take. `available` lists the
  // panels this machine has readings for (no GPU panel on a machine without one); a panel
  // that doesn't fit whole is left out, never squeezed.
  function panelsFor(show, layout = 'full', available = PANELS, width = 1920, scale = 1) {
    if (PANELS.includes(show)) return {panels: [show], cols: 1};
    const w = width / (finite(scale) && scale > 0 ? scale : 1);
    const have = PANELS.filter(p => available.includes(p));
    if (layout === 'tiny') return {panels: have.filter(p => p === 'cpu' || p === 'memory'), cols: 2};
    if (layout === 'grid') {
      const cols = have.length > 4 && w >= 3 * PANEL_WIDTH ? 3 : 2;
      const panels = have.slice(0, cols * 2);
      return {panels, cols: panels.length <= 2 ? panels.length || 1 : Math.ceil(panels.length / 2)};
    }
    const fit = Math.max(2, Math.floor(w / PANEL_WIDTH));
    const panels = have.slice(0, fit);
    return {panels, cols: panels.length || 1};
  }

  // Several machines: one card each, in as many columns as keeps the cards largest, and only
  // as many cards as fit at a readable size. Card sizes are reference px.
  const CARD = {w: 230, h: 150};
  function fleetFor(width, height, scale = 1, count = 0) {
    const factor = finite(scale) && scale > 0 ? scale : 1;
    const w = width / factor, h = height / factor;
    if (!(count > 0)) return {cols: 1, rows: 1, shown: 0};
    let best = null;
    for (let shown = count; shown >= 1 && !best; shown--) {
      for (let cols = 1; cols <= shown; cols++) {
        const rows = Math.ceil(shown / cols), cw = w / cols, ch = h / rows;
        if (cw < CARD.w || ch < CARD.h) continue;
        // Prefer cards near 2:1, the shape a card's readings sit best in.
        const score = Math.min(cw / 2, ch) * (cw / ch > 5 ? 0.6 : 1);
        if (!best || score > best.score) best = {cols, rows, shown, score};
      }
    }
    return best ? {cols: best.cols, rows: best.rows, shown: best.shown} : {cols: 1, rows: 1, shown: 1};
  }

  // What the header and notice say about the connector's latest snapshot.
  //   kind  loading | live | stale | error (no reading yet) | unconnected
  //   fix   true when the connection itself needs changing (token, address, allow list)
  // `snapshot` is one machine from the connector (or anything with live, error, sampleAt).
  function status(snapshot, now = Date.now()) {
    const error = snapshot?.error || null;
    const fix = ['auth', 'forbidden', 'missing', 'version', 'format'].includes(error?.kind);
    if (snapshot && snapshot.connected === false)
      return {kind: 'unconnected', signal: 'Not connected', notice: 'Choose a Host Helper connection for this section.', fix: true};
    if (snapshot && snapshot.watched === false && !error)
      return {kind: 'loading', signal: 'Connecting', notice: '', fix: false};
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
  const text = r => (r.number === '—' ? '—' : r.number + (r.unit === '%' || r.unit === '°C' ? r.unit : ' ' + r.unit));
  const M_TEXT = r => text(r);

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

  // Which of the connector's machines this placement shows, in the user's order. The
  // Machines setting holds machine IDs; empty (the default) is the placement's own
  // connection, the first one, so a placement made before several machines keeps its one.
  function chosen(machines, value) {
    const all = Array.isArray(machines) ? machines : [];
    if (!all.length) return [];
    if (Array.isArray(value) && value.length === 1 && value[0] === '*') return all;
    const picked = Array.isArray(value) ? value.map(id => all.find(m => m.id === id)).filter(Boolean) : [];
    return picked.length ? [...new Set(picked)] : [all[0]];
  }
  // A machine's name: the connection's, else its host name, else the address's host. The
  // first connection's name comes from Dashledge.displayName(); pass it as `own` for that one.
  function machineName(m, own = '') {
    if (!m) return 'Machine';
    if (own) return own;
    return m.name || m.system?.hostName || m.host || 'Machine';
  }
  // What the Machines setting lists.
  function offers(machines) {
    return (machines || []).map(m => {
      const detail = [m.system?.os?.longVersion, m.system?.cpu?.brand].filter(Boolean).join(' · ') || m.host || '';
      return {value: m.id, label: (m.name || m.system?.hostName || m.host || m.id).slice(0, 80), ...(detail ? {detail: detail.slice(0, 120)} : {})};
    });
  }

  // GPU: the main one (gpus[0], the one doing the work) and what to say without one.
  //   ok        readings
  //   none      the helper looked and found no GPU
  //   unread    the helper can't read GPUs on this machine (null)
  //   old       a helper from before GPU readings; updating it adds them
  //   loading   not read yet
  function gpu(m) {
    if (m?.gpuRoute === 'old') return {state: 'old', note: 'Update Host Helper on this machine to read its GPU.'};
    const list = m?.gpus;
    if (list === null) return {state: 'unread', note: 'Host Helper can’t read this machine’s GPU.'};
    if (!Array.isArray(list)) return {state: 'loading', note: ''};
    if (!list.length) return {state: 'none', note: 'No GPU on this machine.'};
    const g = list[0];
    const memTotal = finite(g.memoryTotalBytes) && g.memoryTotalBytes > 0 ? g.memoryTotalBytes : null;
    return {state: 'ok', note: '', count: list.length, vendor: g.vendor, model: g.model, cores: g.cores, load: finite(g.utilization) ? clamp(g.utilization) : null,
      memUsed: finite(g.memoryUsedBytes) ? g.memoryUsedBytes : null, memTotal, shared: g.sharedMemory === true,
      memPct: memTotal && finite(g.memoryUsedBytes) ? clamp(100 * g.memoryUsedBytes / memTotal) : null,
      celsius: finite(g.celsius) ? g.celsius : null, watts: finite(g.watts) ? g.watts : null,
      processes: (g.processes || []).filter(p => p && p.name).slice(0, 4)};
  }
  // A GPU's name without its maker, which the panel's title already says: "RTX 4090", "M5 Max".
  const gpuModel = model => (model || '').replace(/^(NVIDIA|AMD|Apple|Intel(\(R\))?)\s+/i, '').replace(/^(GeForce|Radeon)\s+/i, '').trim() || model || '';

  // Sensors, for one glance. For each kind, the hottest sensor (a single number per kind);
  // fans, the power readings and the batteries. A list is null when the helper can't read it
  // on this machine, and empty when there is nothing there.
  const KIND_ORDER = ['cpu', 'gpu', 'memory', 'disk', 'board', 'system', 'battery', 'other'];
  const KIND_LABEL = {cpu: 'CPU', gpu: 'GPU', memory: 'Memory', disk: 'Storage', board: 'Board', system: 'System', battery: 'Battery', other: 'Other'};
  function hottest(temps, kind) {
    let top = null;
    for (const t of temps || []) if ((!kind || t.kind === kind) && finite(t.celsius) && (top === null || t.celsius > top.celsius)) top = t;
    return top;
  }
  function sensors(m) {
    const s = m?.sensors;
    if (m?.sensorsRoute === 'old') return {state: 'old', note: 'Update Host Helper on this machine to read its sensors.', temps: [], fans: null, power: null, batteries: null};
    if (!s || typeof s !== 'object') return {state: 'loading', note: '', temps: [], fans: null, power: null, batteries: null};
    const temps = KIND_ORDER.map(kind => {
      const all = (s.temperatures || []).filter(t => t.kind === kind && finite(t.celsius));
      const top = hottest(all, kind);
      return top && {kind, label: KIND_LABEL[kind], celsius: top.celsius, critical: finite(top.criticalCelsius) ? top.criticalCelsius : null, sensor: top.label || '', count: all.length};
    }).filter(Boolean);
    const fanList = Array.isArray(s.fans) ? s.fans.filter(f => finite(f.rpm)) : null;
    const fans = fanList && {count: fanList.length, spinning: fanList.filter(f => f.rpm > 0).length,
      fastest: fanList.reduce((top, f) => (top === null || f.rpm > top.rpm ? f : top), null)};
    const power = Array.isArray(s.power) ? s.power.filter(p => finite(p.watts)).sort((a, b) => b.watts - a.watts).slice(0, 4) : null;
    const batteries = Array.isArray(s.batteries) ? s.batteries.filter(b => finite(b.percent)) : null;
    const any = temps.length || fans?.count || power?.length || batteries?.length;
    const nothing = s.temperatures === null && s.fans === null && s.power === null && s.batteries === null;
    return {state: any ? 'ok' : nothing ? 'unread' : 'none', note: any ? '' : nothing ? 'Host Helper can’t read this machine’s sensors.' : 'No sensors report on this machine.',
      temps, fans, power, batteries};
  }
  // The temperature to show beside the CPU: the hottest CPU sensor.
  const cpuTemp = m => hottest(m?.sensors?.temperatures, 'cpu')?.celsius ?? null;
  const celsius = n => (finite(n) ? {number: whole.format(n), unit: '°C'} : dash('°C'));
  const watts = n => (finite(n) ? {number: n >= 100 ? whole.format(n) : one.format(n), unit: 'W'} : dash('W'));
  const rpm = n => (finite(n) ? {number: whole.format(n), unit: 'rpm'} : dash('rpm'));
  // A temperature's heat against its critical mark, else against 100 °C, as 0–100.
  const heatOf = t => (finite(t?.celsius) ? clamp(100 * t.celsius / (finite(t.critical) && t.critical > 0 ? t.critical : 100)) : null);
  function battery(b) {
    if (!b) return '';
    const parts = [M_TEXT(percent(b.percent))];
    if (b.charging === true) parts.push(finite(b.minutesToFull) ? 'full in ' + span(b.minutesToFull) : 'charging');
    else if (b.pluggedIn === true) parts.push('plugged in');
    else if (finite(b.minutesToEmpty)) parts.push(span(b.minutesToEmpty) + ' left');
    return parts.join(' · ');
  }
  const span = minutes => (minutes >= 60 ? Math.floor(minutes / 60) + 'h ' + Math.round(minutes % 60) + 'm' : Math.round(minutes) + 'm');

  // Which panels a machine has readings for. GPU and sensors stand only when the helper
  // has them, so a machine without a GPU never shows an empty GPU panel.
  function available(m) {
    const out = ['cpu', 'memory', 'disks', 'network'];
    if (gpu(m).state === 'ok') out.push('gpu');
    if (sensors(m).state === 'ok') out.push('sensors');
    return out;
  }

  globalThis.SystemModel = {PANELS, layoutFor, panelsFor, fleetFor, chosen, machineName, offers, gpu, gpuModel, sensors, hottest, cpuTemp, celsius, watts, rpm, heatOf, battery, available, status, percent, gib, bytes, rate, text, uptime, machine, peak, buckets, heatStep, heat, volumes, volumeName, memory, finite, clamp};
})();
