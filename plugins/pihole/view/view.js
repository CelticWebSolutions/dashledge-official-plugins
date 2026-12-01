// Pi-hole view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads Pi-hole and emits {connected, error, blocking,
// summary, history, blocked, clients, pending}; this view draws it. Pause and Resume go
// back to the connector as commands, which are the only writes.
(function () {
  const M = window.PiholeModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const SVG = 'http://www.w3.org/2000/svg';

  let data = null, stopped = '', prefs = M.settings(D.settings.values), chosen = false, note = '', countdown = 0;

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }

  // ---- Keyed reuse, so a refresh every 15 seconds never rebuilds rows or loses focus.
  function reconcile(list, rows, make, fill) {
    const existing = new Map([...list.children].map(el => [el.dataset.key, el]));
    rows.forEach((row, i) => {
      let el = existing.get(row.key);
      if (el) existing.delete(row.key); else { el = make(); el.dataset.key = row.key; }
      fill(el, row);
      if (list.children[i] !== el) list.insertBefore(el, list.children[i] || null);
    });
    for (const el of existing.values()) el.remove();
  }

  function makeRow() {
    const li = document.createElement('li');
    li.className = 'dl-row top-row';
    const name = document.createElement('span');
    name.className = 'name';
    const label = document.createElement('b');
    const sub = document.createElement('small');
    name.append(label, sub);
    const bar = document.createElement('span');
    bar.className = 'share';
    bar.append(document.createElement('i'));
    const n = document.createElement('span');
    n.className = 'n';
    li.append(name, bar, n);
    return li;
  }
  function fillRow(li, row) {
    set(li.querySelector('b'), row.label);
    const sub = li.querySelector('small');
    set(sub, row.sub);
    sub.hidden = !row.sub;
    li.querySelector('.share i').style.width = (row.share * 100).toFixed(1) + '%';
    set(li.querySelector('.n'), row.count);
    li.title = row.label;
  }

  function drawList(name, section) {
    const l = M.list(section, name, prefs.rows, data.summary);
    const list = $(name + 'List');
    list.hidden = l.state !== 'ready';
    $(name + 'Loading').hidden = l.state !== 'loading';
    const empty = $(name + 'Empty');
    empty.hidden = !(l.state === 'empty' || l.state === 'failed');
    empty.classList.toggle('failed', l.state === 'failed');
    set(empty, l.note);
    reconcile(list, l.rows, makeRow, fillRow);
    fitList(list);
  }

  // Rows that don't fit the pane whole are left out, never cut through the middle.
  function fitList(list) {
    if (!list.clientHeight) return;
    const rows = [...list.children];
    for (const r of rows) r.hidden = false;
    const bottom = list.getBoundingClientRect().bottom + 0.5;
    for (const r of rows.slice(1)) if (r.getBoundingClientRect().bottom > bottom) r.hidden = true;
    // A client's address gives way to its name: shown whole or not at all.
    for (const sub of list.querySelectorAll('small')) {
      if (!sub.textContent) continue;
      sub.hidden = false;
      if (sub.scrollWidth > sub.clientWidth + 1) sub.hidden = true;
    }
  }

  // ---- The chart: plain SVG rectangles, rebuilt only when the history changes.
  function drawChart() {
    const h = data.history;
    const box = $('bars');
    const ready = Boolean(h?.at);
    const chart = M.bars(h?.points);
    const empty = ready && !chart.max;
    $('chartLoading').hidden = ready;
    $('chartEmpty').hidden = !empty;
    $('chart').hidden = !ready || empty;
    if (!ready || box.dataset.at === String(h.at)) return;
    box.dataset.at = String(h.at);
    const n = Math.max(chart.bars.length, 1);
    const w = 144 / n;
    box.setAttribute('viewBox', '0 0 144 100');
    const nodes = [25, 50, 75].map(y => {
      const l = document.createElementNS(SVG, 'line');
      l.setAttribute('x1', '0'); l.setAttribute('x2', '144');
      l.setAttribute('y1', String(y)); l.setAttribute('y2', String(y));
      return l;
    });
    chart.bars.forEach((b, i) => {
      const x = i * w;
      const allowed = (b.total - b.blocked) * 100;
      const blocked = b.blocked * 100;
      if (allowed > 0) nodes.push(rect('allowed', x, 100 - blocked - allowed, w, allowed));
      if (blocked > 0) nodes.push(rect('blocked', x, 100 - blocked, w, blocked));
    });
    box.replaceChildren(...nodes);
    set($('chartMax'), chart.max ? chart.maxLabel + ' per 10 min' : '');
    set($('chartFrom'), chart.from ? (Math.round((chart.to - chart.from) / 3600000) || 0) + ' h ago' : '');
  }
  function rect(kind, x, y, w, h) {
    const r = document.createElementNS(SVG, 'rect');
    r.setAttribute('class', kind);
    r.setAttribute('x', x.toFixed(3));
    r.setAttribute('y', y.toFixed(3));
    // A hair narrower than the slot, so neighbouring bars read as bars.
    r.setAttribute('width', Math.max(w * 0.78, 0.2).toFixed(3));
    r.setAttribute('height', h.toFixed(3));
    return r;
  }

  function icon(id, cls) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', cls);
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(SVG, 'use');
    use.setAttribute('href', '#' + id);
    svg.append(use);
    return svg;
  }

  // Pi-hole's own words for its state, as its sidebar shows them.
  const WORDS = {on: 'Active', paused: 'Paused', off: 'Disabled', failed: 'Failed', unknown: 'Unknown', loading: '…'};
  const DETAILS = {failed: 'DNS server failure'};
  const short = m => (m === 60 ? '1 hour' : m + ' min');

  // ---- The hero: the blocking switch and state first, then the pause buttons.
  function drawHero(now) {
    const b = M.blocking(data.blocking, now);
    const hero = $('hero');
    hero.dataset.kind = b.kind;
    set($('heroWord'), WORDS[b.kind] || b.word);
    set($('heroDetail'), DETAILS[b.kind] || b.detail);
    drawSwitch(b.kind);
    // The countdown ticks every second only while there is one.
    if (b.left && !countdown) countdown = setInterval(tick, 1000);
    if (!b.left && countdown) { clearInterval(countdown); countdown = 0; }

    const t = M.tiles(data.summary, now);
    for (const k of ['total', 'blocked', 'percent', 'domains']) {
      set($(k), t ? t[k] : '–');
      set($(k + 'Foot'), t ? t[k + 'Foot'] : '');
    }
    $('tiles').dataset.wide = String(Boolean(t && Math.max(t.total.length, t.domains.length) > 9));

    const controls = M.controls(data.blocking, prefs, data.pending);
    const box = $('controls');
    const key = JSON.stringify(controls);
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      box.replaceChildren(...controls.map(c => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'dl-button control' + (c.primary ? ' primary' : '');
        const label = document.createElement('span');
        label.textContent = c.busy ? (c.action === 'pause' ? 'Disabling…' : 'Enabling…') : c.action === 'pause' ? short(c.minutes) : 'Enable blocking';
        button.append(icon(c.action === 'pause' ? 'i-clock' : 'i-play', 'control-icon'), label);
        button.disabled = c.disabled;
        button.dataset.action = c.action;
        if (c.minutes) button.dataset.minutes = String(c.minutes);
        button.setAttribute('aria-label', c.action === 'pause' ? 'Pause blocking for ' + (c.minutes === 60 ? 'one hour' : c.minutes + ' minutes') : 'Resume blocking now');
        return button;
      }));
    }
    $('disable').dataset.kind = controls[0]?.action || 'none';
    set($('controlsLabel'), controls[0]?.action === 'pause' ? 'Disable blocking for' : '');
    set($('controlNote'), note);
    fitControls(box);
  }

  // The switch: on while Pi-hole blocks. Tapping it while on disables blocking for the
  // shortest pause this placement offers (Pi-hole turns it back on by itself); tapping it
  // while off or paused enables blocking again. It never makes a change the buttons don't.
  function drawSwitch(kind) {
    const sw = $('switch');
    const on = kind === 'on';
    const first = prefs.pauses[0];
    const can = on ? Boolean(first) : kind === 'paused' || kind === 'off';
    sw.setAttribute('aria-checked', String(on));
    sw.disabled = !can || Boolean(data.pending);
    sw.dataset.action = on ? 'pause' : 'resume';
    if (on && first) sw.dataset.minutes = String(first); else delete sw.dataset.minutes;
    sw.setAttribute('aria-label', on ? (first ? 'Blocking is on. Disable blocking for ' + (first === 60 ? 'one hour' : first + ' minutes') : 'Blocking is on')
      : can ? 'Blocking is off. Enable blocking' : 'Blocking');
  }

  // In a narrow tile, a pause button that doesn't fit on the row is left out, never wrapped
  // onto the readings or cut in half. The first button always stays.
  function fitControls(box) {
    // Hidden (the Top lists pane): nothing to measure, so keep the last fit until it shows.
    if (!box.clientWidth) return;
    const buttons = [...box.children];
    for (const b of buttons) b.hidden = false;
    const right = box.getBoundingClientRect().right + 0.5;
    for (const b of buttons.slice(1)) if (b.getBoundingClientRect().right > right) b.hidden = true;
  }

  function tick() {
    if (!data) return;
    const b = M.blocking(data.blocking, Date.now());
    set($('heroDetail'), b.detail);
  }

  async function act(button) {
    const action = button.dataset.action;
    note = '';
    try {
      const answer = action === 'pause'
        ? await D.command('pause', {minutes: Number(button.dataset.minutes)})
        : await D.command('resume', {});
      if (!answer?.ok) note = answer?.error || 'Pi-hole didn’t make the change.';
    } catch (error) {
      note = String(error?.message || error);
    }
    draw();
  }

  function drawHeader(now) {
    set($('server'), data?.connected ? D.displayName('') || '' : '');
    const f = M.freshness(data, now);
    const status = $('status');
    status.dataset.kind = data?.connected === false ? 'loading' : f.kind;
    set($('statusText'), data?.connected === false ? 'Not set up' : f.label);
    set($('statusShort'), f.short || '');
    status.title = f.note || '';
    $('statusRetry').hidden = f.kind !== 'stale';
    $('statusRetry').textContent = f.fix ? 'Fix' : 'Retry';
    $('statusRetry').toggleAttribute('data-fix', Boolean(f.fix));
    $('statusRetry').toggleAttribute('data-retry', !f.fix);
    $('main').dataset.stale = String(f.kind === 'stale');
  }

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('stage').hidden = Boolean(id);
    $('main').dataset.state = id || 'ready';
  }

  function select(pane) {
    $('main').dataset.show = pane;
    $('tabOverview').setAttribute('aria-pressed', String(pane === 'overview'));
    $('tabTop').setAttribute('aria-pressed', String(pane === 'top'));
  }

  function draw() {
    const now = Date.now();
    drawHeader(now);
    if (stopped && !data) {
      set($('stoppedText'), 'The Pi-hole connector stopped: ' + stopped);
      return show('stopped');
    }
    const screen = M.screen(data);
    if (screen === 'unavailable') {
      const p = M.problem(data.error);
      set($('unavailableText'), p.message);
      $('unavailable').querySelector('[data-fix]').hidden = !p.fix;
      return show('unavailable');
    }
    if (screen !== 'ready') return show(screen);
    show('');
    drawHero(now);
    drawChart();
    drawList('blocked', data.blocked);
    drawList('clients', data.clients);
    if (!chosen) select(prefs.first);
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    draw();
  }

  D.subscribe(state => {
    const next = M.settings(state.settings);
    document.documentElement.dataset.mode = M.mode(next, state.theme);
    if (next.first !== prefs.first) chosen = false;
    prefs = next;
    draw();
  });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'blocking' in next) data = next;
    draw();
  });

  window.addEventListener('resize', draw);
  // Fit the buttons again whenever their row changes size, such as when the Blocking tab shows it.
  if (window.ResizeObserver) new ResizeObserver(() => fitControls($('controls'))).observe($('controls'));
  if (window.ResizeObserver) for (const id of ['blockedList', 'clientsList']) new ResizeObserver(() => fitList($(id))).observe($(id));
  for (const tab of [$('tabOverview'), $('tabTop')]) tab.addEventListener('click', () => { chosen = true; select(tab.dataset.pane); });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target || target.disabled) return;
    if (target.dataset.action) return act(target);
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // Keep "Updated 5 min ago" and the gravity age true while nothing new arrives.
  setInterval(draw, 30 * 1000);

  draw();
})();
