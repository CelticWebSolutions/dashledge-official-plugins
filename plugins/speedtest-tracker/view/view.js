// Speedtest Tracker view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector emits {connected, latest, history, run}; this view picks
// the reading, applies the placement's thresholds and window, and draws the chart.
(function () {
  const M = window.SpeedtestModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const SVG = 'http://www.w3.org/2000/svg';

  let data = null, stopped = '', prefs = M.settings(D.settings.values), armed = 0, runNote = '';

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  const offset = () => new Date().getTimezoneOffset();

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'empty', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('stage').hidden = id !== '';
    $('main').dataset.state = id || 'ready';
  }

  // ---- Readings: download first and largest, then upload and ping.
  // A hero's foot: why it's marked, else the window's average for comparison.
  function metric(name, value, unit, flag, average) {
    set($(name + 'Value'), value === '–' ? '– –' : value);
    if (unit && $(name + 'Unit')) set($(name + 'Unit'), unit);
    const foot = $(name + 'Flag');
    if (foot) { set(foot, flag || average || ''); foot.dataset.tone = flag ? 'low' : 'avg'; }
    $(name).dataset.low = String(Boolean(flag));
  }

  // ---- The gauge: the arc and its marks are drawn once per value; only the needle moves,
  // on its own layer, by transform. The gradient arc never repaints while it sweeps.
  let ticksKey = '';
  function drawGauge(item) {
    const g = M.gauge(item?.down);
    const key = g.ticks.map(t => t.label).join();
    if (key !== ticksKey) {
      ticksKey = key;
      $('ticks').replaceChildren(...g.ticks.map(t => {
        const a = (-135 + t.frac * 270) * Math.PI / 180;
        const span = document.createElement('span');
        span.textContent = t.label;
        // On a circle 31% of the gauge's width out from its hub (the arc runs at 40%).
        span.style.left = (50 + 31 * Math.sin(a)).toFixed(2) + '%';
        span.style.top = (50 - 31 * Math.cos(a)).toFixed(2) + '%';
        return span;
      }));
    }
    $('arcFill').setAttribute('stroke-dasharray', g.frac.toFixed(4) + ' 1');
    $('gauge').style.setProperty('--angle', (-135 + g.frac * 270).toFixed(2) + 'deg');
    $('gauge').dataset.known = String(g.known);
    const d = M.speed(item?.down);
    set($('gaugeValue'), d.value === '–' ? '– –' : d.value);
    set($('gaugeUnit'), d.unit);
  }

  function drawReadings(s, now) {
    const item = s.reading;
    const low = M.low(item, prefs);
    const lim = M.limits(data.history?.items, prefs);
    const below = (on, limit) => (on ? (limit ? 'Below ' + M.speedText(limit) : 'Below threshold') : '');
    const d = M.speed(item?.down), u = M.speed(item?.up);
    const sum = M.summary(data.history?.items, prefs, now);
    const span = prefs.window === '7d' ? '7 d' : '24 h';
    const avg = v => (v === null || sum.tests < 2 ? '' : span + ' avg ' + M.speedText(v));
    metric('down', d.value, d.unit, below(low.down, lim.down), avg(sum.down));
    metric('up', u.value, u.unit, below(low.up, lim.up), avg(sum.up));
    // Ping: idle, then the latency under load each way (the newest result carries those).
    set($('pingValue'), M.ms(item?.ping));
    $('ping').dataset.low = String(Boolean(low.ping));
    const lat = v => (typeof v === 'number' ? M.ms(v) : '–');
    set($('latDownValue'), lat(item?.latDown));
    set($('latUpValue'), lat(item?.latUp));
    const rows = Object.fromEntries(M.details(item, now, offset()).map(row => [row.id, row]));
    set($('jitterValue'), rows.jitter ? rows.jitter.value.replace(/ ms$/, '') : '–');
    set($('lossValue'), rows.loss ? rows.loss.value : '–');
    $('loss').dataset.low = String(Boolean(rows.loss?.bad));
    // The provider and the server, as the result names them; never an address.
    set($('ispName'), item?.isp || '');
    $('isp').hidden = !item?.isp;
    set($('serverName'), item?.server || '');
    set($('serverPlace'), item?.location || '');
    $('where').hidden = !item?.server;
    set($('when'), rows.when ? 'Tested ' + rows.when.value : '');
    set($('whenLine'), $('when').textContent);
    drawGauge(item);
    // Under the reading, in words the Edge can show (it has no tooltips): why the data is
    // old, why Run a test now didn't start one, or a failed or running newest test.
    const note = $('note');
    const latest = s.latest;
    const runError = runNote || data.run?.error || '';
    const running = Boolean(latest && M.RUNNING.includes(latest.status));
    const started = M.runState(data, prefs, now).label === 'Started';
    const [text, tone] = s.chip.kind === 'offline' ? [s.chip.note, 'failed']
      : runError ? [runError, 'failed']
      : latest && latest !== item && latest.status === 'failed' ? ['Latest test failed ' + M.ageLabel(latest.at, now) + ': ' + (latest.error || ''), 'failed']
      : running ? ['Testing now. These are the last results until it finishes.', 'running']
      : started ? ['Test requested. Speedtest Tracker starts it in a moment.', 'running'] : ['', 'info'];
    note.hidden = !text;
    note.dataset.tone = tone;
    set($('noteText'), text);
    $('now').dataset.running = String(running || started);
    $('stage').dataset.running = String(running || started);
  }

  // ---- The chart, drawn at the plot's own pixel size so its text stays crisp.
  function el(name, attrs, text) {
    const node = document.createElementNS(SVG, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function drawChart(now) {
    const items = data.history?.items || [];
    set($('historyTitle'), prefs.window === '7d' ? 'Last 7 days' : 'Last 24 hours');
    const sum = M.summary(items, prefs, now);
    const figures = [];
    if (sum.ping !== null) figures.push('Avg ping ' + M.ms(sum.ping) + ' ms');
    figures.push(sum.tests + (sum.tests === 1 ? ' test' : ' tests'));
    if (sum.failed) figures.push(sum.failed + ' failed');
    if (sum.low) figures.push(sum.low + ' below expected');
    // The window's counts, with what went wrong in red.
    const box = $('figures');
    const fkey = figures.join(' · ');
    if (box.dataset.key !== fkey) {
      box.dataset.key = fkey;
      box.replaceChildren(...figures.flatMap((text, i) => {
        const span = document.createElement('span');
        span.textContent = text;
        if (/ failed$| below expected$/.test(text)) span.className = 'bad';
        return i ? [document.createTextNode(' · '), span] : [span];
      }));
    }

    const svg = $('chart');
    const width = svg.clientWidth, height = svg.clientHeight;
    if (!width || !height) return;
    const s = getComputedStyle(document.documentElement);
    const scale = parseFloat(s.getPropertyValue('--dl-scale')) || 1;
    const c = M.chart(items, prefs, now, {width, height, left: 64 * scale, right: 60 * scale, top: 12 * scale, bottom: 34 * scale, offset: offset()});
    const empty = $('plotEmpty');
    empty.hidden = c.points > 0;
    set(empty, !data.history?.at && data.history?.error ? 'Couldn’t read the history. ' + data.history.error.message
      : data.history?.at ? (prefs.window === '7d' ? 'No results in the last 7 days.' : 'No results in the last 24 hours.') : 'Loading results…');
    $('legendLimit').hidden = c.limitDown === null && c.limitUp === null;
    $('legendFail').hidden = !c.failed.length;
    const key = JSON.stringify([width, height, c]);
    if (svg.dataset.key === key) return;
    svg.dataset.key = key;
    svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    const nodes = [];
    for (const t of c.ticks) {
      nodes.push(el('line', {class: 'grid', x1: 64 * scale, x2: width - 60 * scale, y1: t.y, y2: t.y}));
      nodes.push(el('text', {class: 'axis down', x: 52 * scale, y: t.y, 'text-anchor': 'end', 'dominant-baseline': 'middle'}, t.label));
      nodes.push(el('text', {class: 'axis up', x: width - 4 * scale, y: t.y, 'text-anchor': 'end', 'dominant-baseline': 'middle'}, t.up));
    }
    for (const t of c.times) nodes.push(el('text', {class: 'axis time', x: t.x, y: height - 8 * scale, 'text-anchor': 'middle'}, t.label));
    if (c.limitDown !== null) nodes.push(el('line', {class: 'limit down', x1: 64 * scale, x2: width - 60 * scale, y1: c.limitDown, y2: c.limitDown}));
    if (c.limitUp !== null) nodes.push(el('line', {class: 'limit up', x1: 64 * scale, x2: width - 60 * scale, y1: c.limitUp, y2: c.limitUp}));
    for (const f of c.failed) nodes.push(el('line', {class: 'fail', x1: f.x, x2: f.x, y1: height - 34 * scale, y2: height - 24 * scale}));
    if (c.upArea) nodes.push(el('path', {class: 'area up', d: c.upArea}));
    if (c.downArea) nodes.push(el('path', {class: 'area down', d: c.downArea}));
    if (c.up) nodes.push(el('path', {class: 'line up', d: c.up}));
    if (c.down) nodes.push(el('path', {class: 'line down', d: c.down}));
    for (const m of c.marks) nodes.push(el('circle', {class: 'mark ' + m.what, cx: m.x, cy: m.y, r: (prefs.window === '7d' ? 3.5 : 5) * scale}));
    svg.replaceChildren(...nodes);
    svg.setAttribute('aria-label', 'Download and upload, ' + $('historyTitle').textContent.toLowerCase() + '. ' + (sum.down !== null ? 'Average ' + M.speedText(sum.down) + ' down, ' + M.speedText(sum.up) + ' up, ' : '') + figures.join(', ') + '.');
  }

  // ---- Header.
  function drawHeader(s, now) {
    set($('server'), data?.connected ? D.displayName('') || '' : '');
    const status = $('status');
    const chip = s.chip || {kind: s.kind === 'unavailable' ? 'offline' : 'loading', label: s.kind === 'unavailable' ? 'Unavailable' : s.kind === 'unconnected' ? 'Not set up' : s.kind === 'empty' ? 'No tests yet' : 'Connecting', short: '', note: ''};
    status.dataset.kind = chip.kind;
    set($('statusText'), chip.label);
    set($('statusShort'), chip.short ? chip.short[0].toUpperCase() + chip.short.slice(1) : chip.label);
    status.title = chip.note || '';
    // A refused token needs the connection fixed, not another try.
    status.dataset.auth = String(Boolean(chip.auth));
    $('statusRetry').hidden = chip.kind !== 'offline' || s.kind !== 'ready';
    set($('statusRetry'), chip.auth ? 'Check connection' : 'Retry');

    const r = M.runState(data, prefs, now);
    const run = $('run');
    run.hidden = !r.shown || s.kind !== 'ready' || Boolean(chip.auth);
    if (r.shown) {
      const confirm = armed && now - armed < 5000 && r.enabled;
      run.disabled = !r.enabled;
      run.dataset.armed = String(Boolean(confirm));
      run.dataset.phase = confirm ? 'armed' : r.label === 'Run a test now' ? 'idle' : 'busy';
      set($('runLabel'), confirm ? 'Tap again to run' : r.label);
      run.dataset.short = confirm ? 'Tap again' : r.label === 'Run a test now' ? 'Run test' : r.label;
      run.title = r.error || 'Starts a speed test on Speedtest Tracker. It fills your connection for about half a minute.';
      run.dataset.error = String(Boolean(r.error));
    }
  }

  function draw() {
    const now = Date.now();
    if (stopped && !data) {
      set($('stoppedText'), 'The Speedtest Tracker connector stopped: ' + stopped);
      drawHeader({kind: 'unavailable'}, now);
      return show('stopped');
    }
    const s = M.status(data, prefs, now);
    drawHeader(s, now);
    if (s.kind === 'loading') return show('loading');
    if (s.kind === 'unconnected') return show('unconnected');
    if (s.kind === 'empty') {
      const first = s.latest;
      const firstRunning = Boolean(first && M.RUNNING.includes(first.status));
      set($('emptyTitle'), first?.status === 'failed' ? 'The first test failed' : firstRunning ? 'Running the first test' : 'No speed tests yet');
      set($('emptyText'), first?.status === 'failed' ? 'Speedtest Tracker’s first test failed: ' + (first.error || 'no reason given.')
        : firstRunning ? 'Speedtest Tracker is running its first test. The result shows here when it finishes.'
        : 'Speedtest Tracker shows results here once its first test finishes.');
      $('empty').dataset.running = String(firstRunning);
      $('emptyHint').hidden = Boolean(first && M.RUNNING.includes(first.status));
      $('empty').dataset.tone = first?.status === 'failed' ? 'failed' : '';
      return show('empty');
    }
    if (s.kind === 'unavailable') {
      set($('unavailableTitle'), s.auth ? 'Speedtest Tracker refused the token' : 'Can’t reach Speedtest Tracker');
      set($('unavailableText'), s.error);
      $('unavailable').querySelector('[data-fix]').hidden = !s.auth;
      return show('unavailable');
    }
    show('');
    $('main').dataset.chip = s.chip.kind;
    drawReadings(s, now);
    drawChart(now);
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    draw();
  }

  // Run a test now asks twice: a test fills the connection for half a minute.
  async function runNow() {
    const now = Date.now();
    if (!armed || now - armed > 5000) { armed = now; draw(); setTimeout(draw, 5100); return; }
    armed = 0;
    runNote = '';
    $('run').disabled = true;
    try {
      const answer = await D.command('run', {});
      if (!answer?.ok) runNote = answer?.error || '';
    } catch (error) {
      runNote = String(error?.message || error);
    }
    // The refusal is about this tap; let it go after a while.
    if (runNote) { const shown = runNote; setTimeout(() => { if (runNote === shown) { runNote = ''; draw(); } }, 20 * 1000); }
    draw();
  }

  // Light or dark: the placement's Appearance, else Dashledge's own theme.
  let themeMode = 'dark';
  function applyMode() {
    const mode = prefs.appearance === 'auto' ? themeMode : prefs.appearance;
    if (document.documentElement.dataset.mode !== mode) document.documentElement.dataset.mode = mode;
  }
  D.subscribe(state => {
    prefs = M.settings(state.settings);
    themeMode = state.theme?.mode === 'light' ? 'light' : 'dark';
    applyMode();
    draw();
  });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'latest' in next) data = next;
    draw();
  });

  new ResizeObserver(() => draw()).observe($('plot'));
  $('run').addEventListener('click', runNow);
  // Where the chip has no room for its own Retry, the offline chip itself retries.
  // A refused token opens the connection instead.
  $('status').addEventListener('click', event => {
    if ($('status').dataset.kind !== 'offline' || event.target.closest('button')) return;
    if ($('status').dataset.auth === 'true') D.settings.open(); else retry();
  });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.id === 'statusRetry' && $('status').dataset.auth === 'true') { D.settings.open(); return; }
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // Keep "Tested 12 min ago" and the overdue check true while nothing new arrives.
  setInterval(draw, 30 * 1000);

  applyMode();
  draw();
})();
