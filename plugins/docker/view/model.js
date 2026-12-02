// Docker view model: pure functions from the connector's snapshot to what the view draws,
// so tests can run them without a page (tests/docker.test.mjs loads this file alone).
(function (root) {
  // Command center, Stacks board and Live table. 1.0's Tiles became Command center.
  const LOOKS = ['command', 'stacks', 'table'];
  const MODES = ['auto', 'light', 'dark'];
  const STALE = 60 * 1000;
  // A container that restarted this recently, or restarts this often, is flapping.
  const RECENT = 15 * 60 * 1000;
  const STOPPED = [0, 130, 137, 143];

  function settings(values) {
    const v = values && typeof values === 'object' ? values : {};
    return {
      look: LOOKS.includes(v.look) ? v.look : v.look === 'tiles' ? 'command' : 'command',
      appearance: MODES.includes(v.appearance) ? v.appearance : 'auto',
      stopped: v.stopped !== false,
      controls: v.controls !== false,
    };
  }
  const mode = (prefs, theme) => (prefs.appearance === 'auto' ? (theme?.mode === 'light' ? 'light' : 'dark') : prefs.appearance);

  // Docker Desktop's units: decimal, one or two decimals, "B" to "TB".
  function bytes(n) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) return '–';
    const units = ['B', 'kB', 'MB', 'GB', 'TB'];
    let i = 0, v = n;
    while (v >= 1000 && i < units.length - 1) { v /= 1000; i += 1; }
    return (i === 0 ? String(Math.round(v)) : v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)) + ' ' + units[i];
  }
  const percent = n => (typeof n === 'number' && Number.isFinite(n) ? (n >= 100 ? n.toFixed(0) : n.toFixed(2)) + '%' : '–');

  // "47 seconds", "3 hours", "12 days", as Docker words its own Status.
  function span(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    const pick = (n, unit) => n + ' ' + unit + (n === 1 ? '' : 's');
    if (s < 60) return pick(s, 'second');
    if (s < 3600) return pick(Math.round(s / 60), 'minute');
    if (s < 86400 * 2) return pick(Math.round(s / 3600), 'hour');
    if (s < 86400 * 14) return pick(Math.round(s / 86400), 'day');
    if (s < 86400 * 60) return pick(Math.round(s / 86400 / 7), 'week');
    return pick(Math.round(s / 86400 / 30), 'month');
  }
  // A short form for a tight column: "47s", "3h", "12d".
  function short(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return s + 's';
    if (s < 3600) return Math.round(s / 60) + 'm';
    if (s < 86400 * 2) return Math.round(s / 3600) + 'h';
    return Math.round(s / 86400) + 'd';
  }

  // What's wrong with a container, in Docker's own words, or '' when nothing is.
  function problem(c, now) {
    if (c.state === 'restarting') return 'Restarting';
    if (c.state === 'dead') return 'Dead';
    if (c.health === 'unhealthy') return 'Unhealthy';
    if (c.oom) return 'Out of memory';
    // 143 and 137 are what docker stop and docker kill leave (SIGTERM, SIGKILL), 130 an
    // interrupt: a container someone stopped, not one that failed. OOM is caught above.
    if (c.state === 'exited' && typeof c.exit === 'number' && !STOPPED.includes(c.exit) && !c.oneoff) return 'Exited (' + c.exit + ')';
    if (c.state === 'running' && c.restarts > 0 && c.started && now - c.started < RECENT) return 'Restarted';
    return '';
  }

  // The state Docker Desktop's status dot shows: running green, paused amber, the rest grey.
  function tone(c, issue) {
    if (issue) return c.state === 'running' && c.health !== 'unhealthy' && issue === 'Restarted' ? 'warn' : 'bad';
    if (c.state === 'running') return c.health === 'starting' ? 'warn' : 'ok';
    if (c.state === 'paused' || c.state === 'created') return 'idle';
    return 'off';
  }

  function stateText(c, now) {
    if (c.state === 'running') {
      const up = c.started ? span(now - c.started) : (c.status.replace(/^Up\s+/, '').replace(/\s*\(.*\)$/, '') || '');
      return 'Up ' + up + (c.health === 'healthy' ? ' (healthy)' : c.health === 'unhealthy' ? ' (unhealthy)' : c.health === 'starting' ? ' (starting)' : '');
    }
    if (c.state === 'exited') {
      const code = typeof c.exit === 'number' ? c.exit : (/Exited \((\d+)\)/.exec(c.status) || [])[1];
      return 'Exited' + (code !== undefined && code !== null ? ' (' + code + ')' : '') + (c.finished ? ' ' + span(now - c.finished) + ' ago' : '');
    }
    if (c.state === 'restarting') return 'Restarting';
    if (c.state === 'paused') return 'Paused';
    if (c.state === 'created') return 'Created';
    if (c.state === 'removing') return 'Removing';
    return 'Dead';
  }

  // The buttons a container offers, by state; Stop is left out for the proxy itself.
  function actions(c) {
    if (c.state === 'running') return c.proxy ? ['restart'] : ['stop', 'restart'];
    if (c.state === 'restarting') return c.proxy ? [] : ['stop'];
    if (c.state === 'exited' || c.state === 'created' || c.state === 'dead') return ['start'];
    return [];
  }

  function row(c, now, pending, host) {
    const issue = problem(c, now);
    const busy = pending && pending.connection === host && pending.id === c.id ? pending.action : '';
    return {
      key: c.id, id: c.id,
      name: c.name,
      service: c.service || c.name,
      image: c.image.replace(/^docker\.io\/(library\/)?/, ''),
      state: c.state, health: c.health, issue, tone: tone(c, issue),
      text: stateText(c, now),
      // The table's Status column: the health is its badge there.
      status: stateText({...c, health: ''}, now),
      age: c.state === 'running' && c.started ? short(now - c.started) : '',
      cpu: c.state === 'running' ? percent(c.cpu) : '',
      cpuValue: c.state === 'running' && typeof c.cpu === 'number' ? c.cpu : null,
      trend: c.state === 'running' && Array.isArray(c.trend) ? c.trend : [],
      // Memory against the container's limit (the host's memory when it has none).
      memShare: c.state === 'running' && typeof c.memory === 'number' && c.limit > 0 ? Math.min(1, c.memory / c.limit) : 0,
      memory: c.state === 'running' && typeof c.memory === 'number' ? bytes(c.memory) : '',
      restarts: typeof c.restarts === 'number' ? c.restarts : null,
      ports: (c.ports || []).join(', '),
      newer: Boolean(c.newer),
      actions: actions(c),
      busy,
    };
  }

  function hostTitle(h, first, displayName) {
    if (h.name) return h.name;
    if (first && displayName) return displayName;
    return h.info?.name || h.address || 'Docker';
  }

  // One host: its title, state, summary and groups of rows.
  function host(h, {now, pending, prefs, first, displayName, failed}) {
    const list = Array.isArray(h.containers?.list) ? h.containers.list : [];
    const at = h.containers?.at || 0;
    const rows = list.map(c => ({c, r: row(c, now, pending, h.i)}));
    const counts = {running: 0, stopped: 0, problems: 0, total: list.length};
    let cpu = 0, mem = 0, sampled = false;
    for (const {c, r} of rows) {
      if (c.state === 'running') counts.running += 1; else counts.stopped += 1;
      if (r.issue) counts.problems += 1;
      if (r.cpuValue !== null) { cpu += r.cpuValue; sampled = true; }
      if (c.state === 'running' && typeof c.memory === 'number') mem += c.memory;
    }
    const shown = rows.filter(({c, r}) => prefs.stopped || c.state === 'running' || r.issue);
    const groups = new Map();
    for (const {c, r} of shown) {
      const k = c.project ? 'p:' + c.project : 'standalone';
      if (!groups.has(k)) groups.set(k, {key: k, name: c.project || 'Standalone containers', project: Boolean(c.project), rows: []});
      groups.get(k).rows.push(r);
    }
    const order = r => (r.issue ? 0 : r.state === 'running' ? 1 : 2);
    const out = [...groups.values()].map(g => {
      g.rows.sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name));
      const running = g.rows.filter(r => r.state === 'running').length;
      const problems = g.rows.filter(r => r.issue).length;
      const sum = g.rows.reduce((t, r) => t + (r.cpuValue || 0), 0);
      return {...g, running, total: g.rows.length, problems, cpu: g.rows.some(r => r.cpuValue !== null) ? percent(sum) : '',
        tone: problems ? 'bad' : running === g.rows.length ? 'ok' : running ? 'part' : 'off',
        summary: running + ' of ' + g.rows.length + ' running'};
    }).sort((a, b) => (b.problems > 0) - (a.problems > 0) || (a.project ? 0 : 1) - (b.project ? 0 : 1) || a.name.localeCompare(b.name));

    const error = h.error;
    let state = 'ready';
    if (error && !at) state = 'failed';
    else if (error || (at && now - at > STALE) || failed) state = at ? 'stale' : 'failed';
    else if (!at) state = 'loading';

    const v = h.version || {}, info = h.info || {}, df = h.df || {};
    const cpus = info.cpus || 0;
    const disk = [];
    if (df.at && !df.off) {
      if (typeof df.images === 'number') disk.push({label: 'Images', value: bytes(df.images), bytes: df.images});
      if (typeof df.volumes === 'number' && df.volumes > 0) disk.push({label: 'Volumes', value: bytes(df.volumes), bytes: df.volumes});
      if (typeof df.cache === 'number' && df.cache > 0) disk.push({label: 'Build cache', value: bytes(df.cache), bytes: df.cache});
      if (typeof df.reclaimable === 'number' && df.reclaimable > 0) disk.push({label: 'Reclaimable', value: bytes(df.reclaimable), bytes: df.reclaimable});
    }
    return {
      key: 'h' + h.i, i: h.i,
      trend: Array.isArray(h.trend) ? h.trend : [],
      cpus,
      title: hostTitle(h, first, displayName),
      engine: [v.version ? 'Engine ' + v.version : '', info.os || ''].filter(Boolean).join(' · '),
      state, error: error ? error.message : '', errorKind: error ? error.kind : '',
      age: at ? span(now - at) : '',
      counts,
      cpu: {text: sampled ? percent(cpu) : '–', of: cpus ? cpus * 100 + '%' : '', note: cpus ? '(' + cpus + ' CPUs available)' : '',
        share: sampled && cpus ? Math.min(1, cpu / (cpus * 100)) : 0},
      memory: {text: list.some(c => typeof c.memory === 'number') ? bytes(mem) : '–', of: info.memory ? bytes(info.memory) : '',
        share: info.memory ? Math.min(1, mem / info.memory) : 0},
      disk,
      groups: out,
      empty: at && !list.length ? 'No containers on this host yet.' : at && !shown.length ? 'No running containers. Turn on Show stopped containers to see the rest.' : '',
    };
  }

  // Everything the view draws, from the connector's snapshot.
  function model(data, {now = Date.now(), prefs = settings({}), displayName = '', failed = ''} = {}) {
    if (!data || typeof data !== 'object') return {state: failed ? 'failed' : 'loading', error: failed, hosts: [], pending: null};
    if (!data.connected) return {state: 'setup', error: '', hosts: [], pending: null};
    const hosts = (Array.isArray(data.hosts) ? data.hosts : []).map((h, i) =>
      host(h, {now, pending: data.pending, prefs, first: i === 0, displayName, failed}));
    const totals = hosts.reduce((t, h) => ({running: t.running + h.counts.running, stopped: t.stopped + h.counts.stopped, problems: t.problems + h.counts.problems}),
      {running: 0, stopped: 0, problems: 0});
    return {state: 'ready', error: failed, hosts, totals, pending: data.pending || null};
  }

  // Every Compose project (and each host's standalone containers) as a card for the Stacks
  // board, across hosts: problems first, then the busiest, then by name.
  function stacks(m) {
    const out = [];
    for (const h of m.hosts) for (const g of h.groups) {
      const cpu = g.rows.reduce((t, r) => t + (r.cpuValue || 0), 0);
      out.push({...g, key: h.key + ':' + g.key, host: h.title, hostIndex: h.i, hostState: h.state, cpuValue: cpu});
    }
    return out.sort((a, b) => (b.problems > 0) - (a.problems > 0) || b.running - a.running || b.cpuValue - a.cpuValue || a.name.localeCompare(b.name));
  }

  // A sparkline's line and area paths in a w×h box. `floor` keeps an idle series flat
  // near the bottom instead of stretching noise to the full height.
  function spark(series, w, h, floor = 1) {
    const s = (Array.isArray(series) ? series : []).filter(v => typeof v === 'number' && Number.isFinite(v));
    if (s.length < 2) return {line: '', area: ''};
    const top = Math.max(floor, ...s);
    const pad = 2;
    const pts = s.map((v, i) => [(i / (s.length - 1)) * w, h - pad - (v / top) * (h - pad * 2)]);
    const line = 'M' + pts.map(([x, y]) => x.toFixed(1) + ' ' + y.toFixed(1)).join('L');
    return {line, area: line + 'L' + w + ' ' + h + 'L0 ' + h + 'Z'};
  }

  // The problems across hosts, for the attention strip: host, container and what's wrong.
  function attention(m) {
    const out = [];
    for (const h of m.hosts) for (const g of h.groups) for (const r of g.rows) if (r.issue) out.push({key: h.key + r.key, host: h.title, name: r.name, issue: r.issue});
    return out;
  }

  const LABELS = {start: 'Start', stop: 'Stop', restart: 'Restart'};
  const DOING = {start: 'Starting…', stop: 'Stopping…', restart: 'Restarting…'};
  const CONFIRM = {stop: 'Stop?', restart: 'Restart?'};

  root.DockerModel = {stacks, spark, settings, mode, bytes, percent, span, short, problem, tone, stateText, actions, row, host, model, attention, LABELS, DOING, CONFIRM};
})(typeof window !== 'undefined' ? window : globalThis);
