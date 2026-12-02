// The Ollama view's pure logic: wording, sizes, times and states. No DOM, so the tests load it
// with loadViewScript. Where the Terminal look prints what the ollama CLI prints, the wording
// follows ollama's own format package (format/bytes.go, format/time.go) and cmd/cmd.go.
(function (root) {
  const LOOKS = ['dashboard', 'library', 'terminal'];
  const SORTS = ['recent', 'size', 'name'];

  function settings(values) {
    const v = values && typeof values === 'object' ? values : {};
    return {
      look: LOOKS.includes(v.look) ? v.look : 'dashboard',
      first: v.first === 'installed' ? 'installed' : 'running',
      sort: SORTS.includes(v.sort) ? v.sort : 'recent',
      controls: v.controls !== false,
      appearance: ['light', 'dark'].includes(v.appearance) ? v.appearance : 'auto',
    };
  }

  // Automatic follows Dashledge's appearance.
  function mode(prefs, theme) {
    if (prefs.appearance === 'light' || prefs.appearance === 'dark') return prefs.appearance;
    return theme && theme.mode === 'light' ? 'light' : 'dark';
  }

  // format.HumanBytes: decimal units, a whole number (cut, not rounded) from 10 up, one
  // decimal below.
  function bytes(n) {
    if (!(n > 0)) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    let value = n, unit = 0;
    while (value >= 1000 && unit < units.length - 1) { value /= 1000; unit++; }
    if (value >= 10 || unit === 0) return Math.floor(value) + ' ' + units[unit];
    return (value === Math.trunc(value) ? String(value) : value.toFixed(1)) + ' ' + units[unit];
  }

  // Where a loaded model sits. The CLI's words (cmd.go ListRunningHandler) for the Terminal
  // look, and the GPU share first for the Library look.
  function processor(size, vram) {
    if (!(size > 0)) return {gpu: 0, cpu: 0, cli: 'Unknown', label: ''};
    if (!(vram > 0)) return {gpu: 0, cpu: 1, cli: '100% CPU', label: '100% CPU'};
    if (vram === size) return {gpu: 1, cpu: 0, cli: '100% GPU', label: '100% GPU'};
    if (vram > size) return {gpu: 1, cpu: 0, cli: 'Unknown', label: 'GPU'};
    const cpu = Math.round((size - vram) / size * 100);
    return {gpu: (100 - cpu) / 100, cpu: cpu / 100, cli: cpu + '%/' + (100 - cpu) + '% CPU/GPU', label: (100 - cpu) + '% GPU · ' + cpu + '% CPU'};
  }

  // format.humanDuration.
  function duration(ms) {
    const seconds = Math.floor(ms / 1000);
    if (seconds < 1) return 'Less than a second';
    if (seconds === 1) return '1 second';
    if (seconds < 60) return seconds + ' seconds';
    const minutes = Math.floor(ms / 60000);
    if (minutes === 1) return 'About a minute';
    if (minutes < 60) return minutes + ' minutes';
    const hours = Math.round(ms / 3600000);
    if (hours === 1) return 'About an hour';
    if (hours < 48) return hours + ' hours';
    if (hours < 24 * 7 * 2) return Math.floor(hours / 24) + ' days';
    if (hours < 24 * 30 * 2) return Math.floor(hours / 24 / 7) + ' weeks';
    if (hours < 24 * 365 * 2) return Math.floor(hours / 24 / 30) + ' months';
    return Math.floor(ms / 3600000 / 24 / 365) + ' years';
  }

  const pad = n => String(n).padStart(2, '0');
  function clock(ms) {
    const s = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
    return h ? h + ':' + pad(m) + ':' + pad(s % 60) : m + ':' + pad(s % 60);
  }

  // When Ollama unloads a model. expires is -1 for keep_alive -1, 0 when Ollama didn't say.
  function until(expires, now) {
    if (expires === -1) return {kind: 'forever', cli: 'Forever', label: 'Kept loaded', left: Infinity};
    if (!(expires > 0)) return {kind: 'unknown', cli: '', label: '', left: NaN};
    const left = expires - now;
    if (left <= 0) return {kind: 'stopping', cli: 'Stopping...', label: 'Unloading…', left: 0};
    return {kind: 'counting', cli: duration(left) + ' from now', label: 'Unloads in ' + clock(left), left};
  }

  // format.HumanTime for a past moment, as ollama list prints MODIFIED.
  function ago(t, now) {
    if (!(t > 0)) return '';
    return duration(Math.max(0, now - t)) + ' ago';
  }

  // 8192 → 8K, 131072 → 128K; the CLI prints the plain number.
  function context(n) {
    if (!(n > 0)) return '';
    if (n >= 1024 && n % 1024 === 0) return n / 1024 + 'K';
    return n >= 1000 ? (n / 1000).toFixed(n % 1000 ? 1 : 0) + 'K' : String(n);
  }

  // ollama.com writes sizes in lower case on its pills (8b, 70b); Ollama reports 27.4B.
  const params = p => (typeof p === 'string' ? p.toLowerCase() : '');

  const serverName = s => (s && (s.name || s.host)) || 'Ollama';

  // One server's state: connecting, ok, stale (an older reading on screen) or failed.
  function serverState(s, now) {
    if (!s) return {kind: 'connecting', label: 'Connecting…', fix: false};
    const fix = s.kind === 'refused' || s.kind === 'notollama';
    if (s.ok === true && !s.restored) return {kind: 'ok', label: '', fix: false};
    if (s.at) {
      const age = duration(Math.max(0, now - s.at)).toLowerCase() + ' ago';
      const why = s.ok === false ? (s.kind === 'refused' ? 'Token refused' : 'Not answering') : 'Reconnecting';
      return {kind: 'stale', label: why + ' · seen ' + age, short: why, fix, note: s.error || ''};
    }
    if (s.ok === false) return {kind: 'failed', label: s.error || 'Ollama didn’t answer.', short: s.kind === 'refused' ? 'Token refused' : 'Not answering', fix};
    return {kind: 'connecting', label: 'Connecting…', short: 'Connecting', fix: false};
  }

  function sum(list, key) { return (list || []).reduce((n, m) => n + (m[key] || 0), 0); }

  // What a server group's header says beside its name.
  function serverSummary(s) {
    const running = s.running || [];
    if (!s.running) return '';
    if (!running.length) return 'Nothing loaded';
    return running.length + ' loaded · ' + bytes(sum(running, 'size'));
  }

  function installed(s, sort) {
    const loaded = new Set((s.running || []).map(m => m.name));
    const rows = (s.installed || []).map(m => ({...m, loaded: loaded.has(m.name)}));
    const by = {
      recent: (a, b) => (b.modified || 0) - (a.modified || 0) || a.name.localeCompare(b.name),
      size: (a, b) => (b.cloud ? 0 : b.size) - (a.cloud ? 0 : a.size) || a.name.localeCompare(b.name),
      name: (a, b) => a.name.localeCompare(b.name),
    }[sort] || (() => 0);
    return rows.sort(by);
  }

  // A model's name split at its tag, as ollama.com prints it: the name strong, the tag quiet.
  // A Hugging Face model keeps only its repository's last part as the name.
  function nameParts(name) {
    const text = String(name || '');
    const colon = text.lastIndexOf(':');
    const base = colon > 0 ? text.slice(0, colon) : text;
    const tag = colon > 0 ? text.slice(colon + 1) : '';
    return {base, tag: tag === 'latest' ? '' : tag, short: base.split('/').pop()};
  }

  // The whole widget: which full-size panel shows, if any.
  function screen(data, stopped) {
    if (!data) return stopped ? 'stopped' : 'loading';
    if (!data.connected || !Array.isArray(data.servers) || !data.servers.length) return 'unconnected';
    const servers = data.servers;
    if (servers.every(s => s.ok === null && !s.at)) return 'loading';
    if (servers.length === 1 && servers[0].ok === false && !servers[0].at) return 'unavailable';
    return 'ready';
  }

  // The header's status: live when every server answered, else how many didn't.
  function status(data, now) {
    if (!data) return {kind: 'loading', label: 'Connecting'};
    const servers = data.servers || [];
    if (!servers.length) return {kind: 'loading', label: 'Not set up'};
    const states = servers.map(s => serverState(s, now));
    const bad = states.filter(st => st.kind === 'failed' || st.kind === 'stale').length;
    const waiting = states.filter(st => st.kind === 'connecting').length;
    if (waiting === servers.length) return {kind: 'loading', label: 'Connecting'};
    if (!bad) return {kind: 'live', label: 'Live'};
    if (servers.length === 1) {
      const st = states[0];
      return {kind: st.kind === 'stale' ? 'stale' : 'failed', label: st.kind === 'stale' ? st.label : st.short || 'Not answering', fix: st.fix};
    }
    return {kind: 'stale', label: bad + ' of ' + servers.length + ' not answering', fix: false};
  }

  // ---- The Dashboard look ------------------------------------------------------------------------

  // A request in the last 90 seconds counts as active. The connector stamps a model active when
  // Ollama restarts its keep-alive timer, which it does on every request.
  const ACTIVE = 90000;
  const isActive = (m, now) => Boolean(m && m.active > 0 && now - m.active < ACTIVE);

  // "12 s", "4 min", "2 h", "3 d": for the live chip and the Last request tile.
  function short(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    if (s < 60) return s + ' s';
    if (s < 3600) return Math.floor(s / 60) + ' min';
    if (s < 172800) return Math.floor(s / 3600) + ' h';
    return Math.floor(s / 86400) + ' d';
  }

  // The time beside a model's ring.
  function ringText(expires, now) {
    const u = until(expires, now);
    if (u.kind === 'forever') return 'Kept';
    if (u.kind === 'stopping') return 'Unloading';
    if (u.kind === 'counting') return clock(u.left);
    return '';
  }

  // One colour per model, kept while it stays in the hour: the order models first appear in.
  const SERIES = 6;
  function colors(s) {
    const order = [];
    for (const h of (s && s.history) || []) for (const [name] of h.m) if (!order.includes(name)) order.push(name);
    for (const m of (s && s.running) || []) if (!order.includes(m.name)) order.push(m.name);
    return new Map(order.map((name, i) => [name, 'var(--ol-s' + (i % SERIES) + ')']));
  }

  // The hour chart: 60 one-minute slots ending with this minute. Each model is a band stacked
  // in the order it first appeared, split into runs where it was loaded; loads and unloads are
  // marks at their place in the hour.
  function chart(history, events, now) {
    const slots = 60, step = 60000;
    const from = Math.floor(now / step) * step - (slots - 1) * step;
    const at = new Map((history || []).map(h => [h.t, h.m]));
    const order = [];
    for (const h of history || []) for (const [name] of h.m) if (!order.includes(name)) order.push(name);
    const bands = new Map(order.map(name => [name, []]));
    let max = 0, any = false, samples = 0;
    for (let i = 0; i < slots; i++) {
      const m = at.get(from + i * step);
      if (!m) continue;
      any = true;
      samples++;
      const sizes = new Map(m.map(([name, size]) => [name, size]));
      let lo = 0;
      for (const name of order) {
        const size = sizes.get(name);
        if (!(size > 0)) continue;
        const runs = bands.get(name);
        const last = runs[runs.length - 1];
        const point = [i, lo, lo + size];
        if (last && last[last.length - 1][0] === i - 1) last.push(point); else runs.push([point]);
        lo += size;
      }
      max = Math.max(max, lo);
    }
    const span = slots * step;
    const marks = (events || []).filter(e => e.t >= from && e.t <= now).map(e => ({x: Math.min(1, (e.t - from) / span), kind: e.kind, name: e.name}));
    return {any, samples, max: max || 1, slots, from, bands: order.map(name => ({name, runs: bands.get(name)})).filter(b => b.runs.length), marks};
  }

  root.OllamaModel = {isActive, short, ringText, colors, chart,settings, mode, bytes, processor, duration, clock, until, ago, context, params, serverName,
    serverState, serverSummary, installed, nameParts, screen, status, sum};
})(typeof window !== 'undefined' ? window : globalThis);
