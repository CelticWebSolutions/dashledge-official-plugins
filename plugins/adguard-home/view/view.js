// AdGuard Home view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads every AdGuard Home of this placement and emits
// {connected, pending, servers}; this view draws them together. Pause, Resume and the switch
// go back to the connector as commands, which are the only writes.
(function () {
  const M = window.AdGuardModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const SVG = 'http://www.w3.org/2000/svg';

  let shortDetail = false;
  let data = null, stopped = '', prefs = M.settings(D.settings.values), chosen = false, note = '', countdown = 0, theme = null;

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }

  // ---- Keyed reuse, so a refresh never rebuilds rows or loses focus.
  function reconcile(list, rows, make, fill) {
    const existing = new Map([...list.children].map(n => [n.dataset.key, n]));
    rows.forEach((row, i) => {
      let n = existing.get(row.key);
      if (n) existing.delete(row.key); else { n = make(); n.dataset.key = row.key; }
      fill(n, row);
      if (list.children[i] !== n) list.insertBefore(n, list.children[i] || null);
    });
    for (const n of existing.values()) n.remove();
  }

  // Rows that don't fit their pane whole are left out, never cut through the middle.
  function fit(list) {
    if (!list.clientHeight) return;
    const rows = [...list.children];
    for (const r of rows) r.hidden = false;
    const bottom = list.getBoundingClientRect().bottom + 0.5;
    for (const r of rows.slice(1)) if (r.getBoundingClientRect().bottom > bottom) r.hidden = true;
    for (const sub of list.querySelectorAll('small')) {
      if (!sub.textContent) continue;
      sub.hidden = false;
      if (sub.scrollWidth > sub.clientWidth + 1) sub.hidden = true;
    }
  }

  // ---- The stat cards: a figure, its share, a sparkline and the label under the card.
  function makeCard() {
    const card = el('div', 'stat');
    const box = el('div', 'stat-box');
    const head = el('div', 'stat-head');
    head.append(el('strong', 'stat-value'), el('span', 'stat-pct'));
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('class', 'spark');
    svg.setAttribute('viewBox', '0 0 200 40');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    const area = document.createElementNS(SVG, 'path');
    area.setAttribute('class', 'spark-area');
    const line = document.createElementNS(SVG, 'path');
    line.setAttribute('class', 'spark-line');
    svg.append(area, line);
    box.append(head, svg);
    card.append(box, el('p', 'stat-label'));
    return card;
  }
  function fillCard(card, c) {
    card.dataset.id = c.id;
    const value = card.querySelector('.stat-value');
    set(value, card.dataset.short === 'true' ? c.short : c.text);
    value.title = c.text;
    set(card.querySelector('.stat-pct'), c.pct ? c.pct + '%' : '');
    set(card.querySelector('.stat-label'), c.label);
    const key = c.series.join(',');
    if (card.dataset.series !== key) {
      card.dataset.series = key;
      const line = M.path(c.series, 200, 40);
      card.querySelector('.spark-line').setAttribute('d', line);
      card.querySelector('.spark-area').setAttribute('d', line ? line + 'L200 40L0 40Z' : '');
    }
  }
  function drawCards(t) {
    const box = $('cards');
    reconcile(box, M.cards(t).map(c => ({...c, key: c.id})), makeCard, fillCard);
    // A figure too wide for its card switches to the short form (12.3K) instead of being cut.
    for (const card of box.children) {
      const value = card.querySelector('.stat-value');
      if (!value.clientWidth) continue;
      const head = card.querySelector('.stat-head');
      if (card.dataset.short !== 'true' && head.scrollWidth > head.clientWidth + 1) {
        card.dataset.short = 'true';
        value.textContent = M.cards(t).find(c => c.id === card.dataset.id).short;
      }
    }
  }

  // ---- The chart: queries and blocked per bucket, AdGuard Home's line with a faint fill.
  function drawChart(t) {
    const c = M.chart(t);
    const ready = Boolean(c);
    $('chartLoading').hidden = ready || Boolean(t === null && failedStats());
    $('chart').hidden = !ready || c.empty;
    $('avgLine').hidden = !ready || c.empty;
    const empty = $('chartEmpty');
    empty.hidden = !(ready ? c.empty : failedStats());
    set(empty, ready ? (t.disabled ? 'Statistics are turned off in AdGuard Home.' : 'No queries in the ' + t.period.toLowerCase() + '.') : failedStats() ? 'Statistics aren’t available right now.' : '');
    set($('chartPeriod'), ready ? t.period : '');
    set($('avg'), ready ? M.ms(t.avgMs) + ' ms' : '–');
    if (!ready) return;
    set($('chartTop'), c.topLabel);
    set($('chartMid'), c.midLabel);
    set($('chartFrom'), c.from);
    set($('chartHalf'), c.half);
    const key = c.top + '|' + c.queries.join(',') + '|' + c.blocked.join(',');
    const svg = $('lines');
    if (svg.dataset.key === key) return;
    svg.dataset.key = key;
    const q = M.path(c.queries, 1000, 300, c.top), b = M.path(c.blocked, 1000, 300, c.top);
    $('lineQueries').setAttribute('d', q);
    $('areaQueries').setAttribute('d', q ? q + 'L1000 300L0 300Z' : '');
    $('lineBlocked').setAttribute('d', b);
    $('areaBlocked').setAttribute('d', b ? b + 'L1000 300L0 300Z' : '');
  }
  const failedStats = () => (data?.servers || []).length > 0 && (data.servers).every(s => s.error || s.stats?.error);

  // ---- Tables: name (with a second line), count and share, and AdGuard Home's thin bar.
  function makeRow() {
    const li = el('li', 'row');
    const name = el('span', 'name');
    name.append(el('b'), el('small'));
    const value = el('span', 'value');
    value.append(el('span', 'n'), el('span', 'p'));
    const bar = el('span', 'bar');
    bar.append(el('i'));
    li.append(name, value, bar);
    return li;
  }
  function fillRow(li, row) {
    set(li.querySelector('b'), row.label);
    const sub = li.querySelector('small');
    set(sub, row.sub);
    sub.hidden = !row.sub;
    set(li.querySelector('.n'), row.count);
    set(li.querySelector('.p'), row.pct ? '(' + row.pct + ')' : '');
    li.querySelector('.bar i').style.width = (Math.max(0, Math.min(1, row.bar)) * 100).toFixed(1) + '%';
    li.title = row.sub ? row.label + ' · ' + row.sub : row.label;
  }
  function drawTable(name, l) {
    const list = $(name + 'List');
    list.hidden = l.state !== 'ready';
    $(name + 'Loading').hidden = l.state !== 'loading';
    const empty = $(name + 'Empty');
    empty.hidden = !(l.state === 'empty' || l.state === 'failed');
    set(empty, l.state === 'failed' ? 'Not available right now.' : l.note);
    reconcile(list, l.rows, makeRow, fillRow);
    fit(list);
  }

  function makeUpstream() {
    const li = el('li', 'row upstream');
    const name = el('span', 'name');
    name.append(el('i', 'dot'), el('b'), el('small'));
    li.append(name, el('span', 'n'), el('span', 'time'));
    return li;
  }
  function fillUpstream(li, u) {
    li.dataset.state = u.state;
    set(li.querySelector('b'), u.name);
    const sub = li.querySelector('small');
    set(sub, u.only ? 'for ' + u.only : u.state === 'extra' ? 'not in settings' : u.state === 'quiet' ? 'no answers yet' : '');
    sub.hidden = !sub.textContent;
    set(li.querySelector('.n'), u.count + (u.pct ? ' (' + u.pct + ')' : ''));
    set(li.querySelector('.time'), u.time || '–');
    li.title = u.address;
  }
  function drawUpstreams() {
    const rows = M.upstreams(data);
    const ready = (data?.servers || []).some(s => s.upstreams?.at || s.stats?.at);
    const list = $('upstreamsList');
    list.hidden = !rows.length;
    $('upstreamsLoading').hidden = ready || rows.length > 0;
    $('upstreamsEmpty').hidden = !ready || rows.length > 0;
    reconcile(list, rows, makeUpstream, fillUpstream);
    fit(list);
  }

  function makeEntry() {
    const li = el('li', 'entry');
    const when = el('span', 'when');
    const what = el('span', 'what');
    what.append(el('b'), el('small'));
    li.append(when, what, el('span', 'verdict'));
    return li;
  }
  function fillEntry(li, e) {
    li.dataset.tone = e.tone;
    set(li.querySelector('.when'), e.time);
    set(li.querySelector('b'), e.domain);
    set(li.querySelector('small'), [e.client, e.server].filter(Boolean).join(' · '));
    set(li.querySelector('.verdict'), e.label);
    li.title = e.domain + ' (' + e.type + ')' + (e.ms ? ' · ' + e.ms : '');
  }
  function drawLog() {
    const l = M.log(data, 20, D.displayName(''));
    const list = $('logList');
    list.hidden = l.state !== 'ready';
    $('logLoading').hidden = l.state !== 'loading';
    const empty = $('logEmpty');
    empty.hidden = !(l.state === 'empty' || l.state === 'failed');
    set(empty, l.state === 'failed' ? 'The query log isn’t available right now.' : l.note);
    reconcile(list, l.rows, makeEntry, fillEntry);
    fit(list);
  }

  // ---- The header: "Protection", its switch, the state line, the pause buttons.
  const short = m => (m === 60 ? '1 hour' : m === 1 ? '1 min' : m + ' min');
  function drawProtection(now) {
    const p = M.protection(data, now);
    $('main').dataset.protection = p.kind;
    set($('detail'), shortDetail && p.short ? p.short : p.detail);
    const sw = $('toggle');
    const on = p.kind === 'on' || p.kind === 'mixed';
    sw.setAttribute('aria-checked', String(p.kind === 'on'));
    sw.dataset.kind = p.kind;
    // Tapping the switch while protecting pauses for the shortest duration this placement
    // offers, so AdGuard Home turns protection back on by itself: a stray tap can't leave the
    // network unprotected. With no pause offered, the switch can only turn protection back on.
    const first = prefs.pauses[0];
    const can = p.kind === 'on' ? Boolean(first) : !['loading', 'unknown'].includes(p.kind);
    sw.disabled = !can || Boolean(data?.pending);
    sw.dataset.action = p.kind === 'on' ? 'pause' : 'resume';
    if (p.kind === 'on' && first) sw.dataset.minutes = String(first); else delete sw.dataset.minutes;
    const span = m => (m === 60 ? 'one hour' : m === 1 ? 'one minute' : m + ' minutes');
    sw.setAttribute('aria-label', p.kind === 'on' ? (first ? 'Protection is on. Pause it for ' + span(first) : 'Protection is on')
      : on ? 'Protection is on for some servers. Turn it on everywhere' : 'Protection is off. Turn it on');
    if (p.left && !countdown) countdown = setInterval(tick, 1000);
    if (!p.left && countdown) { clearInterval(countdown); countdown = 0; }

    const controls = M.controls(data, prefs, now);
    const box = $('controls');
    const key = JSON.stringify(controls);
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      box.replaceChildren(...controls.map(c => {
        const b = el('button', 'dl-button control' + (c.primary ? ' primary' : ''));
        b.type = 'button';
        b.append(el('span', '', c.busy ? (c.action === 'pause' ? 'Pausing…' : 'Turning on…') : c.action === 'pause' ? short(c.minutes) : 'Resume'));
        b.disabled = c.disabled;
        b.dataset.action = c.action;
        if (c.minutes) b.dataset.minutes = String(c.minutes);
        b.setAttribute('aria-label', c.action === 'pause' ? 'Pause protection for ' + (c.minutes === 60 ? 'one hour' : c.minutes === 1 ? 'one minute' : c.minutes + ' minutes') : 'Resume protection now');
        return b;
      }));
      if (controls[0]?.action === 'pause') box.prepend(el('span', 'controls-label', 'Pause for'));
      set($('more').querySelector('span'), controls[0]?.action === 'pause' ? 'Pause' : 'Resume');
      $('more').classList.toggle('primary', controls[0]?.action === 'resume');
      $('more').setAttribute('aria-label', controls[0]?.action === 'pause' ? 'Pause protection: choose how long' : 'Resume protection');
    }
    set($('controlNote'), note);

    const chips = M.chips(data, now, D.displayName(''));
    const chipBox = $('chips');
    chipBox.hidden = chips.length < 2;
    reconcile(chipBox, chips, () => { const c = el('span', 'chip'); c.append(el('i', 'dot'), el('span', 'chip-name')); return c; }, (c, chip) => {
      c.dataset.kind = chip.kind;
      set(c.querySelector('.chip-name'), chip.label);
      c.title = chip.label + (chip.title ? ' · ' + chip.title : '');
    });
  }

  // In a narrow header, pieces that don't fit are left out in this order, never squeezed:
  // the server chips, the state line, then the pause buttons fold into a Pause button that
  // opens them, then the status words (its dot stays), then the title (the switch stays).
  function fitHeader() {
    const top = $('top');
    if (!top.clientWidth) return;
    const box = $('controls'), more = $('more');
    const over = () => top.scrollWidth > top.clientWidth + 1;
    for (const p of [$('chips'), $('detail'), $('statusText'), $('title')]) p.classList.remove('dropped');
    box.classList.remove('folded');
    more.hidden = true;
    // While paused or off, the countdown or state line matters more than the title.
    const urgent = ['paused', 'off', 'mixed'].includes($('main').dataset.protection);
    const p = M.protection(data, Date.now());
    shortDetail = false;
    set($('detail'), p.detail);
    const detail = () => $('detail').classList.add('dropped');
    // A pause's countdown shrinks to the time alone before it goes.
    const shorten = () => { if (!p.short) return; shortDetail = true; set($('detail'), p.short); };
    const steps = [
      () => $('chips').classList.add('dropped'),
      ...(urgent ? [] : [detail]),
      () => { if (!box.querySelector('.control')) return; box.classList.add('folded'); more.hidden = false; },
      () => $('statusText').classList.add('dropped'),
      () => $('title').classList.add('dropped'),
      ...(urgent ? [shorten, detail] : []),
    ];
    for (const step of steps) { if (!over()) break; step(); }
    if (more.hidden) closeMenu();
    else placeMenu();
  }

  // The folded pause buttons open under the Pause button, like AdGuard Home's own menu.
  function placeMenu() {
    const box = $('controls');
    if (!box.classList.contains('open')) return;
    const r = $('more').getBoundingClientRect();
    box.style.top = (r.bottom + 6) + 'px';
    box.style.left = Math.max(8, Math.min(r.left, window.innerWidth - box.offsetWidth - 8)) + 'px';
  }
  function closeMenu() {
    $('controls').classList.remove('open');
    $('more').setAttribute('aria-expanded', 'false');
  }
  function toggleMenu() {
    const open = !$('controls').classList.contains('open');
    $('controls').classList.toggle('open', open);
    $('more').setAttribute('aria-expanded', String(open));
    placeMenu();
  }

  function tick() {
    if (!data) return;
    const p = M.protection(data, Date.now());
    set($('detail'), shortDetail && p.short ? p.short : p.detail);
    if (!p.left) draw();
  }

  async function act(button) {
    const action = button.dataset.action;
    note = '';
    try {
      const answer = action === 'pause'
        ? await D.command('pause', {minutes: Number(button.dataset.minutes)})
        : await D.command(action, {});
      if (!answer?.ok) note = answer?.error || 'AdGuard Home didn’t make the change.';
    } catch (error) {
      note = String(error?.message || error);
    }
    draw();
  }

  function drawStatus(now) {
    const f = M.freshness(data, now);
    const status = $('status');
    status.dataset.kind = data?.connected === false ? 'loading' : f.kind;
    set($('statusText'), data?.connected === false ? 'Not set up' : f.label);
    status.title = f.note || '';
    const retry = $('statusRetry');
    retry.hidden = f.kind !== 'stale';
    retry.textContent = f.fix ? 'Fix' : 'Retry';
    retry.toggleAttribute('data-fix', Boolean(f.fix));
    retry.toggleAttribute('data-retry', !f.fix);
    $('main').dataset.stale = String(f.kind === 'stale' && !(data?.servers || []).some(s => !s.error));
  }

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('stage').hidden = Boolean(id);
    $('main').dataset.state = id || 'ready';
  }

  function select(pane) {
    $('main').dataset.show = pane;
    for (const tab of document.querySelectorAll('.tab')) tab.setAttribute('aria-pressed', String(tab.dataset.pane === pane));
  }

  function draw() {
    const now = Date.now();
    $('main').dataset.look = prefs.look;
    drawStatus(now);
    if (stopped && !data) {
      set($('stoppedText'), 'The AdGuard Home connector stopped: ' + stopped);
      return show('stopped');
    }
    const screen = M.screen(data);
    if (screen === 'unavailable') {
      const p = M.problem(data);
      set($('unavailableText'), p.message);
      $('unavailable').querySelector('[data-fix]').hidden = !p.fix;
      return show('unavailable');
    }
    if (screen !== 'ready') { drawProtection(now); return show(screen); }
    show('');
    if (!chosen) select(prefs.first);
    drawProtection(now);
    const t = M.totals(data);
    drawCards(t);
    drawChart(t);
    drawTable('blocked', M.topBlocked(data, prefs.rows));
    drawTable('clients', M.topClients(data, prefs.rows));
    drawUpstreams();
    drawLog();
    fitHeader();
    // Fit again once layout has settled: a fit during the first layout measures too early.
    requestAnimationFrame(() => { for (const id of ['blockedList', 'clientsList', 'upstreamsList', 'logList']) fit($(id)); fitHeader(); });
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    draw();
  }

  D.subscribe(state => {
    const next = M.settings(state.settings);
    theme = state.theme;
    document.documentElement.dataset.mode = M.mode(next, theme);
    if (next.first !== prefs.first) chosen = false;
    prefs = next;
    draw();
  });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && Array.isArray(next.servers)) data = next;
    draw();
  });

  window.addEventListener('resize', () => { for (const c of $('cards').children) delete c.dataset.short; draw(); });
  if (window.ResizeObserver) {
    const ro = new ResizeObserver(entries => { for (const e of entries) fit(e.target); });
    for (const id of ['blockedList', 'clientsList', 'upstreamsList', 'logList']) ro.observe($(id));
    new ResizeObserver(fitHeader).observe($('top'));
  }
  for (const tab of document.querySelectorAll('.tab')) tab.addEventListener('click', () => { chosen = true; select(tab.dataset.pane); draw(); });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target || target.disabled) { if (!event.target.closest('#controls')) closeMenu(); return; }
    if (target.id === 'more') return toggleMenu();
    if (target.dataset.action) { closeMenu(); return act(target); }
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // Keep ages and the pause countdown true while nothing new arrives.
  setInterval(draw, 30 * 1000);

  draw();
})();
