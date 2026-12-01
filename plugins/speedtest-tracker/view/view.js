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
  function metric(name, value, unit, flag) {
    set($(name + 'Value'), value);
    if (unit) set($(name + 'Unit'), unit);
    set($(name + 'Flag'), flag);
    $(name).dataset.low = String(Boolean(flag));
  }

  function drawReadings(s, now) {
    const item = s.reading;
    const low = M.low(item, prefs);
    const lim = M.limits(data.history?.items, prefs);
    const below = (on, limit) => (on ? (limit ? 'Below ' + M.speedText(limit) : 'Below threshold') : '');
    const d = M.speed(item?.down), u = M.speed(item?.up);
    metric('down', d.value, d.unit, below(low.down, lim.down));
    metric('up', u.value, u.unit, below(low.up, lim.up));
    const pingLimit = item?.bench?.ping?.limit;
    metric('ping', M.ms(item?.ping), '', low.ping ? (pingLimit ? 'Over ' + pingLimit + ' ms' : 'Over threshold') : '');

    const rows = M.details(item, now, offset());
    const list = $('details');
    const key = JSON.stringify(rows);
    if (list.dataset.key !== key) {
      list.dataset.key = key;
      list.replaceChildren(...rows.map(row => {
        const li = document.createElement('li');
        li.dataset.id = row.id;
        if (row.bad) li.dataset.bad = 'true';
        const label = document.createElement('span');
        label.textContent = row.label;
        const value = document.createElement('b');
        value.textContent = row.value;
        li.append(label, value);
        return li;
      }));
    }
    // Under the reading, in words the Edge can show (it has no tooltips): why the data is
    // old, why Run a test now didn't start one, or a failed or running newest test.
    const note = $('note');
    const latest = s.latest;
    const runError = runNote || data.run?.error || '';
    const [text, tone] = s.chip.kind === 'offline' ? [s.chip.note, 'failed']
      : runError ? [runError, 'failed']
      : latest && latest !== item && latest.status === 'failed' ? ['Latest test failed ' + M.ageLabel(latest.at, now) + ': ' + (latest.error || ''), 'failed']
      : latest && M.RUNNING.includes(latest.status) ? ['A test is running now. The reading updates when it finishes.', 'info'] : ['', 'info'];
    note.hidden = !text;
    note.dataset.tone = tone;
    set(note, text);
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
    if (sum.down !== null) figures.push('Avg ↓ ' + M.speedText(sum.down), '↑ ' + M.speedText(sum.up), M.ms(sum.ping) + ' ms');
    figures.push(sum.tests + (sum.tests === 1 ? ' test' : ' tests'));
    if (sum.failed) figures.push(sum.failed + ' failed');
    if (sum.low) figures.push(sum.low + ' below expected');
    set($('figures'), figures.join(' · '));
    $('figures').dataset.low = String(sum.low > 0 || sum.failed > 0);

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
      nodes.push(el('text', {class: 'axis', x: 52 * scale, y: t.y, 'text-anchor': 'end', 'dominant-baseline': 'middle'}, t.label));
      nodes.push(el('text', {class: 'axis up', x: width - 4 * scale, y: t.y, 'text-anchor': 'end', 'dominant-baseline': 'middle'}, t.up));
    }
    for (const t of c.times) nodes.push(el('text', {class: 'axis', x: t.x, y: height - 8 * scale, 'text-anchor': 'middle'}, t.label));
    if (c.limitDown !== null) nodes.push(el('line', {class: 'limit down', x1: 64 * scale, x2: width - 60 * scale, y1: c.limitDown, y2: c.limitDown}));
    if (c.limitUp !== null) nodes.push(el('line', {class: 'limit up', x1: 64 * scale, x2: width - 60 * scale, y1: c.limitUp, y2: c.limitUp}));
    for (const f of c.failed) nodes.push(el('line', {class: 'fail', x1: f.x, x2: f.x, y1: height - 34 * scale, y2: height - 24 * scale}));
    if (c.up) nodes.push(el('path', {class: 'line up', d: c.up}));
    if (c.down) nodes.push(el('path', {class: 'line down', d: c.down}));
    for (const m of c.marks) nodes.push(el('circle', {class: 'mark ' + m.what, cx: m.x, cy: m.y, r: (prefs.window === '7d' ? 3.5 : 5) * scale}));
    svg.replaceChildren(...nodes);
    svg.setAttribute('aria-label', 'Download and upload, ' + $('historyTitle').textContent.toLowerCase() + '. ' + figures.join(', ') + '.');
  }

  // ---- Header.
  function drawHeader(s, now) {
    set($('server'), data?.connected ? D.displayName('') || '' : '');
    const status = $('status');
    const chip = s.chip || {kind: s.kind === 'unavailable' ? 'offline' : 'loading', label: s.kind === 'unavailable' ? 'Unavailable' : s.kind === 'unconnected' ? 'Not set up' : s.kind === 'empty' ? 'No tests yet' : 'Connecting', short: '', note: ''};
    status.dataset.kind = chip.kind;
    set($('statusText'), chip.label);
    set($('statusShort'), chip.short ? chip.short[0].toUpperCase() + chip.short.slice(1) : '');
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
      set(run, confirm ? 'Tap again to run' : r.label);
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
      set($('emptyText'), first?.status === 'failed' ? 'Speedtest Tracker’s first test failed: ' + (first.error || 'no reason given.')
        : first && M.RUNNING.includes(first.status) ? 'Speedtest Tracker is running its first test. The result shows here when it finishes.'
        : 'No speed tests yet. Speedtest Tracker shows results here once its first test finishes.');
      $('emptyHint').hidden = Boolean(first && M.RUNNING.includes(first.status));
      $('empty').dataset.tone = first?.status === 'failed' ? 'failed' : '';
      return show('empty');
    }
    if (s.kind === 'unavailable') {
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

  D.subscribe(state => { prefs = M.settings(state.settings); draw(); });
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

  draw();
})();
