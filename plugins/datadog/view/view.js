// Datadog view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads Datadog and emits {site, monitors, incidents, slos,
// metrics}, with monitors and metrics keyed by the filter or query a view asked for. This
// view asks for its placement's own with the `watch` command, draws the monitor counts and
// the triggered monitors as Datadog's list (or every monitor as a status map), the active
// incidents, SLOs with their error budget and the metric, and opens one in Datadog when it's
// tapped.
(function () {
  const M = window.DatadogModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const main = $('main');

  let data = null, stopped = '', prefs = M.settings(D.settings?.values), theme = null;
  // The rail's view on the full Edge. A view can't store anything, so it isn't remembered:
  // two minutes after the last tap it returns to the dashboard.
  let page = 'overview', pageTimer = 0;
  // The graphs' page, which turns on its own every 20 seconds until someone touches the pager.
  let graphAt = 0, graphPaused = 0;
  const ROTATE = 20 * 1000, PAUSE = 2 * 60 * 1000;
  function turn(step, touched) {
    graphAt += step;
    if (touched) graphPaused = Date.now();
    draw();
  }
  setInterval(() => { if (Date.now() - graphPaused > PAUSE && !document.hidden) turn(1, false); }, ROTATE);
  function choose(next) {
    page = next;
    clearTimeout(pageTimer);
    if (page !== 'overview') pageTimer = setTimeout(() => choose('overview'), 2 * 60 * 1000);
    draw();
  }

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  function attr(el, name, value) { if (value === null || value === undefined || value === false) el.removeAttribute(name); else if (el.getAttribute(name) !== String(value)) el.setAttribute(name, String(value)); }
  const html = markup => { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild; };

  // ---- Keyed reuse, so a refresh every few seconds never rebuilds rows or scrolls.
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
  // Every tappable thing carries its link; one handler opens it, straight from the tap.
  function linkTo(button, url, label) {
    button.dataset.link = url || '';
    button.disabled = !url;
    button.setAttribute('aria-label', label + (url ? ', opens in Datadog' : ''));
  }

  // ---- Asking the connector for this placement's monitors and metric.
  let watched = '', sent = 0, full = {monitors: false, metric: false};
  const graphs = () => (prefs.show.includes('metric') ? M.metricList(prefs, data?.available?.names) : []);
  function watch(force) {
    if (!data?.connected) return;
    const metrics = graphs().map(g => g.query);
    // A connector that restarted has forgotten this placement's filter or metrics: ask again,
    // at most every 10 seconds.
    const missing = (prefs.monitors && !data.monitors?.[prefs.monitors]) || metrics.some(q => !data.metrics?.[q]);
    const want = JSON.stringify([prefs.monitors, metrics]);
    if (!force && want === watched && !(missing && Date.now() - sent > 10 * 1000)) return;
    watched = want;
    sent = Date.now();
    D.command('watch', {monitors: prefs.monitors, metrics}).then(answer => {
      const next = {monitors: answer?.monitors === false, metric: answer?.metric === false};
      if (next.monitors !== full.monitors || next.metric !== full.metric) { full = next; draw(); }
    }).catch(() => { watched = ''; });
  }

  // The org's metrics, offered to this placement's Metrics setting when they change.
  let offered = '';
  function offer() {
    const names = data?.available?.names;
    if (!Array.isArray(names) || !names.length || !D.settings?.offer) return;
    const options = M.metricOffers(names, prefs.metrics.filter(n => n !== '*'));
    const key = JSON.stringify(options);
    if (key === offered) return;
    offered = key;
    D.settings.offer('metrics', options).catch(() => { offered = ''; });
  }
  setInterval(() => watch(true), 2 * 60 * 1000);

  // ---- The size this placement has, in reference pixels.
  function scale() {
    const s = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dl-scale'));
    return Number.isFinite(s) && s > 0 ? s : 1;
  }

  // ---- Triggered monitors, as Datadog's monitor list: the status pill, the name with its
  // service, team and env tags, and how long it has been in that state.
  const makeRow = () => html(`
    <li class="item"><button class="row" type="button">
      <span class="pill"><span class="pill-text"></span></span>
      <span class="kind"><svg viewBox="0 0 24 24" aria-hidden="true"><path class="kind-path"/></svg><span class="kind-text"></span></span>
      <span class="what"><b class="name"></b><span class="tags"></span></span>
      <span class="prio-cell"><span class="prio"></span></span>
      <span class="since"></span>
    </button></li>`);
  // A small drawing per monitor type, with its name beside it.
  const KINDS = {
    synthetics: ['Synthetics', 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17zM3.5 12h17M12 3.5c2.6 2.4 3.6 5.2 3.6 8.5s-1 6.1-3.6 8.5c-2.6-2.4-3.6-5.2-3.6-8.5s1-6.1 3.6-8.5z'],
    log: ['Log', 'M5 6h14M5 10h10M5 14h14M5 18h8'],
    apm: ['APM', 'M4 6h9M7 10h11M10 14h7M6 18h6'],
    metric: ['Metric', 'M3.5 17.5l5-6 4 3.5 7.5-9'],
    check: ['Check', 'M4 12.5l5 5L20 6.5'],
    event: ['Event', 'M13 3 5.5 13.5H12L11 21l7.5-10.5H12z'],
    other: ['Monitor', 'M6 17V11a6 6 0 0 1 12 0v6l1.5 2h-15z'],
  };
  function fillRow(li, row) {
    li.dataset.status = row.status;
    set(li.querySelector('.pill-text'), row.label.toUpperCase());
    const [kindName, kindPath] = KINDS[row.kind] || KINDS.other;
    li.dataset.kind = row.kind;
    set(li.querySelector('.kind-text'), kindName);
    li.querySelector('.kind').title = kindName;
    attr(li.querySelector('.kind-path'), 'd', kindPath);
    set(li.querySelector('.name'), row.name);
    set(li.querySelector('.prio'), row.priority);
    set(li.querySelector('.since'), row.since);
    const tags = li.querySelector('.tags'), key = row.tags.join('|');
    if (tags.dataset.key !== key) {
      tags.dataset.key = key;
      tags.replaceChildren(...row.tags.map(t => { const s = document.createElement('span'); s.className = 'tag'; s.textContent = t; return s; }));
    }
    linkTo(li.querySelector('button'), row.link, [row.label, (KINDS[row.kind] || KINDS.other)[0] + ' monitor', row.name, row.since ? 'for ' + row.since : '', row.priority].filter(Boolean).join(', '));
  }

  // Show as many whole rows as fit: the scroller is snapped to a whole number of them, so no
  // row is cut at the bottom edge. The rest scroll.
  function snap(scroller, list) {
    scroller.style.maxHeight = '';
    const first = list.firstElementChild;
    if (!first) return;
    const room = scroller.clientHeight || scroller.getBoundingClientRect().height;
    const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
    const h = first.getBoundingClientRect().height + gap;
    if (!h || !room) return;
    const fit = Math.max(1, Math.floor((room + gap) / h));
    if (fit < list.children.length) scroller.style.maxHeight = (fit * h - gap) + 'px';
  }

  // ---- The status map: every monitor as a hexagon in its status colour, most severe first.
  const makeHex = () => html('<button class="hex" type="button" role="listitem"><span class="hex-name"></span></button>');
  function drawHexmap(rows, box) {
    const map = $('hexmap');
    const s = scale();
    const width = box.width - 24 * s, height = box.height - 24 * s;
    // As many as fit with a fingertip-sized hexagon each, most severe first; the rest are
    // counted in the pane's header.
    const grid = M.hexFit(Math.min(rows.all.length, 300), width, height, 4 * s, 44 * s);
    const list = rows.all.slice(0, grid.count);
    set($('monitorsCount'), grid.count < rows.all.length ? grid.count + ' of ' + rows.all.length : String(rows.all.length));
    map.style.setProperty('--hex', grid.size + 'px');
    map.style.setProperty('--hex-cols', grid.cols);
    map.dataset.named = String(grid.size >= 120 * s);
    reconcile(map, list, makeHex, (el, row) => {
      el.dataset.status = row.status;
      set(el.querySelector('.hex-name'), grid.size >= 120 * s ? row.name : '');
      linkTo(el, row.link, [row.label, row.name, row.since ? 'for ' + row.since : ''].filter(Boolean).join(', '));
    });
    const hexH = grid.size * 2 / Math.sqrt(3), gap = 4 * s;
    // Centred across the pane.
    const used = grid.cols * (grid.size + gap) + (grid.rows > 1 ? (grid.size + gap) / 2 : 0) - gap;
    const left = Math.max(0, (width - used) / 2);
    [...map.children].forEach((el, i) => {
      const r = Math.floor(i / grid.cols), c = i % grid.cols;
      const x = left + c * (grid.size + gap) + (r % 2 ? (grid.size + gap) / 2 : 0);
      const y = r * (hexH * 0.75 + gap);
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    });
  }

  // ---- Incidents, as Datadog's incident cards: severity, title, state and how long.
  const makeIncident = () => html(`
    <li class="item"><button class="incident" type="button">
      <span class="sev"></span>
      <span class="inc-what"><b class="inc-title"></b><span class="inc-meta"><span class="inc-number"></span><span class="inc-state"></span><span class="inc-impact">Customer impact</span></span></span>
      <span class="inc-age"></span>
    </button></li>`);
  function fillIncident(li, row) {
    li.dataset.sev = row.severity;
    li.dataset.active = String(row.active);
    set(li.querySelector('.sev'), row.severity === 'UNKNOWN' ? 'SEV-?' : row.severity);
    set(li.querySelector('.inc-title'), row.title);
    set(li.querySelector('.inc-number'), row.number);
    set(li.querySelector('.inc-state'), row.state);
    li.querySelector('.inc-impact').hidden = !row.impacted;
    set(li.querySelector('.inc-age'), row.age);
    linkTo(li.querySelector('button'), row.link, [row.severity, row.title, row.state, row.impacted ? 'customer impact' : '', row.age ? 'for ' + row.age : ''].filter(Boolean).join(', '));
  }

  // ---- SLOs, as Datadog's SLO List widget: name and target, the SLI in its state's colour,
  // and the error budget left.
  const makeSlo = () => html(`
    <li class="item"><button class="slo" type="button">
      <span class="slo-what"><b class="slo-name"></b><span class="slo-target"></span></span>
      <span class="slo-sli"></span>
      <span class="slo-budget-cell"><span class="slo-budget"></span><span class="budget"><span class="budget-fill"></span></span></span>
    </button></li>`);
  function fillSlo(li, row) {
    li.dataset.state = row.state;
    li.dataset.overspent = String(row.overspent);
    set(li.querySelector('.slo-name'), row.name);
    set(li.querySelector('.slo-sli'), row.sli);
    set(li.querySelector('.slo-target'), row.target ? 'Target ' + row.target + (row.timeframe ? ' · ' + row.timeframe : '') : row.timeframe);
    set(li.querySelector('.slo-budget'), row.budget === 'Over' ? 'Over budget' : row.budget || '–');
    li.querySelector('.budget-fill').style.width = row.budgetFill + '%';
    linkTo(li.querySelector('button'), row.link, [row.name, row.stateLabel, 'SLI ' + row.sli, row.target ? 'target ' + row.target : '', row.budget ? row.budget + ' error budget left' : ''].filter(Boolean).join(', '));
  }

  // ---- Timeseries widgets: each graph's past hour on round y-axis ticks, with times along
  // the bottom and its latest value in the title bar.
  const clock = t => new Date(t).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
  const makeGraph = () => html(`
    <section class="widget graph">
      <header class="pane-head"><h2 class="graph-title"></h2><p class="reading"><span class="value"></span><span class="unit"></span></p></header>
      <div class="chart">
        <div class="y-axis" aria-hidden="true"></div>
        <svg class="spark" viewBox="0 0 400 100" preserveAspectRatio="none" aria-hidden="true"><g class="grid"></g><path class="spark-area"/><path class="spark-line"/></svg>
        <div class="x-axis" aria-hidden="true"></div>
      </div>
      <p class="section-note" hidden></p>
    </section>`);
  function drawChart(el, metric) {
    const points = Array.isArray(metric?.points) ? metric.points : [];
    const values = points.map(p => p[1]).filter(Number.isFinite);
    const ticks = values.length ? M.ticks(Math.min(...values), Math.max(...values), 4) : [];
    const range = ticks.length > 1 ? [ticks[0], ticks[ticks.length - 1]] : null;
    const sp = M.sparkline(points, 400, 100, 0, range);
    attr(el.querySelector('.spark-line'), 'd', sp.line || null);
    attr(el.querySelector('.spark-area'), 'd', sp.area || null);
    const chart = el.querySelector('.chart');
    const key = ticks.join(',') + '|' + (points[0]?.[0] || '') + '|' + (points.at(-1)?.[0] || '');
    if (chart.dataset.key === key) return;
    chart.dataset.key = key;
    const y = el.querySelector('.y-axis'), grid = el.querySelector('.grid'), x = el.querySelector('.x-axis');
    y.replaceChildren(); grid.replaceChildren(); x.replaceChildren();
    if (!range) return;
    for (const v of ticks) {
      const f = 1 - (v - range[0]) / (range[1] - range[0]);
      const label = document.createElement('span'); label.textContent = M.short(v); label.style.top = (f * 100) + '%'; y.append(label);
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'path'); line.setAttribute('d', 'M0 ' + (f * 100).toFixed(2) + 'H400'); grid.append(line);
    }
    const t0 = points[0][0], t1 = points.at(-1)[0];
    for (const f of [0, 1 / 3, 2 / 3, 1]) {
      const label = document.createElement('span'); label.textContent = clock(t0 + (t1 - t0) * f); label.style.left = (f * 100) + '%'; x.append(label);
    }
  }
  // Each graph, with its own state: reading, no data, a refused query or scope, no room.
  function drawGraphs(list, now) {
    const states = [];
    reconcile($('metricPane'), list.map(g => ({...g, key: g.query})), makeGraph, (el, g) => {
      const metric = data.metrics?.[g.query];
      const st = M.sectionState(metric, now, M.MAX_AGE.metric);
      states.push(st);
      set(el.querySelector('.graph-title'), g.label || metric?.name || g.query);
      el.title = g.query;
      const r = M.reading(metric);
      set(el.querySelector('.value'), r.value || '–');
      set(el.querySelector('.unit'), r.unit);
      drawChart(el, metric);
      const noteEl = el.querySelector('.section-note');
      if (st.kind === 'loading' && full.metric) note(noteEl, {kind: 'failed', error: {message: 'Other placements on this connection already graph 16 metrics. This one is read as soon as one makes room.'}}, 'The metric');
      else if (st.kind === 'loading') { note(noteEl, {kind: 'loading', error: {message: 'Reading the metric…'}}, 'The metric'); }
      else if (st.kind === 'ok' && metric && !metric.points?.length) note(noteEl, {kind: 'stale', error: {message: 'No data in the past hour.'}}, 'The metric');
      else note(noteEl, st.auth ? {...st, error: {message: 'This token can’t graph metrics. Give it the timeseries_query scope.'}} : st, 'The metric');
    });
    $('metricPane').dataset.count = String(list.length);
    return states;
  }

  // ---- Header: the server, the filter and how fresh the data is.
  function drawHeader(now, states) {
    set($('server'), [D.displayName ? D.displayName() : '', M.siteName(data?.site)].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(' · '));
    $('filter').hidden = !prefs.monitors;
    set($('filterValue'), prefs.monitors);
    const failed = states.find(s => s.kind === 'stale' || s.kind === 'failed');
    const oldest = Math.min(...states.filter(s => s.at).map(s => s.at));
    const status = $('status');
    let kind = 'loading', label = 'Connecting';
    // The first state is the monitors': a refused token there is the whole connection's.
    if (failed) {
      kind = 'stale';
      label = failed.auth ? (failed === states[0] ? 'Token refused' : 'Missing a scope') : failed.error ? 'Couldn’t refresh' : 'Not updated';
      if (Number.isFinite(oldest) && failed === states[0]) label += ' · ' + M.ago(oldest, now);
    }
    else if (Number.isFinite(oldest)) { kind = 'live'; label = 'Updated ' + M.ago(oldest, now); }
    status.dataset.kind = kind;
    status.dataset.auth = String(Boolean(failed?.auth));
    $('statusRetry').textContent = failed?.auth ? 'Fix' : 'Retry';
    set($('statusText'), label);
    $('statusRetry').hidden = kind !== 'stale';
    $('statusRetry').toggleAttribute('data-retry', !failed?.auth);
    $('statusRetry').toggleAttribute('data-fix', Boolean(failed?.auth));
  }

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('stage').hidden = Boolean(id);
  }

  // A section's message: a scope it lacks, a refused query, or why it couldn't refresh.
  function note(el, st, what) {
    let text = '';
    if (st.kind === 'failed' || st.kind === 'stale') {
      text = (st.error ? st.error.message : what + ' haven’t refreshed lately.') + (st.kind === 'stale' && st.at ? ' Showing what was read ' + M.ago(st.at, Date.now()) + '.' : '');
    } else if (st.error?.message) text = st.error.message;
    el.hidden = !text;
    set(el, text);
    el.dataset.kind = st.kind;
  }

  function draw() {
    const now = Date.now();
    const s = scale();
    const layout = M.layout(window.innerWidth / s, window.innerHeight / s);
    if (main.dataset.layout !== layout) main.dataset.layout = layout;
    if (main.dataset.look !== prefs.look) main.dataset.look = prefs.look;
    // A list the placement leaves out can't be picked.
    const canShow = {overview: true, monitors: true, metrics: graphs().length > 0, slos: prefs.show.includes('slos'), incidents: prefs.show.includes('incidents')};
    if (!canShow[page]) page = 'overview';
    if (main.dataset.page !== page) main.dataset.page = page;
    for (const item of document.querySelectorAll('.rail-item')) {
      item.setAttribute('aria-pressed', String(item.dataset.page === page));
      item.disabled = !canShow[item.dataset.page];
    }
    if (stopped && !data) { drawHeader(now, []); set($('stoppedText'), stopped); return show('stopped'); }
    if (!data) { drawHeader(now, []); return show('loading'); }
    if (!data.connected) { drawHeader(now, []); return show('unconnected'); }
    watch(false);

    const app = M.appOrigin(data.site);
    const link = M.links(app);
    const section = data.monitors?.[prefs.monitors] || (prefs.monitors ? null : data.monitors?.['']);
    const mon = M.sectionState(section, now, M.MAX_AGE.monitors);
    const inc = M.sectionState(data.incidents, now, M.MAX_AGE.incidents);
    const slo = M.sectionState(data.slos, now, M.MAX_AGE.slos);
    // The graphs this layout has room for: two on the overview, four on the Metrics view,
    // one on a large split.
    const allGraphs = graphs();
    const room = layout === 'wide' ? (page === 'metrics' ? 4 : 2) : 1;

    // Nothing read yet and the monitors failed: one message for the widget.
    if (mon.kind === 'failed' && !prefs.monitors) {
      drawHeader(now, []);
      set($('unavailableTitle'), mon.auth ? 'Token refused' : 'Datadog is unavailable');
      set($('unavailableText'), mon.error.message);
      const fix = $('unavailable').querySelector('[data-fix]'), again = $('unavailable').querySelector('[data-retry]');
      fix.hidden = !mon.auth;
      fix.classList.toggle('primary', mon.auth);
      again.classList.toggle('primary', !mon.auth);
      return show('unavailable');
    }
    show('');
    // What the side column shows: what the placement asked for, less what has no room.
    const showing = M.sidePanes(layout, prefs, (data.incidents?.items || []).length > 0);
    main.dataset.showMetric = String(showing.metric);
    // A page of graphs, with the pager when there are more than fit.
    const pages = Math.max(1, Math.ceil(allGraphs.length / room));
    graphAt = ((graphAt % pages) + pages) % pages;
    const shown = M.graphPage(allGraphs.length, room, graphAt);
    $('pager').hidden = shown.pages < 2;
    set($('metricRange'), allGraphs.length > room ? (shown.from + 1) + (shown.to - shown.from > 1 ? '–' + shown.to : '') + ' of ' + allGraphs.length : '');
    const dots = $('pageDots');
    if (dots.childElementCount !== shown.pages) dots.replaceChildren(...Array.from({length: shown.pages}, (_, i) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'dot-button'; b.dataset.goto = String(i); b.setAttribute('aria-label', 'Metrics page ' + (i + 1)); b.append(document.createElement('i')); return b; }));
    [...dots.children].forEach((b, i) => b.setAttribute('aria-current', String(i === shown.page)));
    const graphStates = showing.metric ? drawGraphs(allGraphs.slice(shown.from, shown.to), now) : [];
    drawHeader(now, [mon, showing.incidents ? inc : null, showing.slos ? slo : null, ...graphStates].filter(Boolean));
    offer();

    // Summary: the four counts, each opening the Manage list filtered to that status.
    const c = M.counts(section);
    const overall = M.overall(c);
    main.dataset.overall = overall;
    const filter = prefs.monitors ? prefs.monitors + ' ' : '';
    for (const [key, id, q] of [['alert', 'countAlert', 'status:alert'], ['warn', 'countWarn', 'status:warn'], ['nodata', 'countNodata', 'status:"no data"'], ['ok', 'countOk', 'status:ok']]) {
      set($(id), c ? String(c[key]) : '–');
      const tile = $(id).closest('.tile');
      tile.dataset.zero = String(!c || !c[key]);
      // The past two hours of this count, and how it changed in the last one.
      const t = M.trend(section?.history, key, now), ch = M.change(t, key);
      const delta = tile.querySelector('.qv-delta');
      set(delta, ch.text);
      delta.dataset.tone = ch.tone;
      const top = Math.max(1, ...t.points.map(p => p[1]));
      const sp = M.sparkline(t.points, 200, 60, 3, [0, top * 1.15]);
      attr(tile.querySelector('.qv-line'), 'd', sp.line || null);
      attr(tile.querySelector('.qv-area'), 'd', sp.area || null);
      tile.dataset.trend = String(Boolean(sp.line));
      linkTo(tile, link.manage(filter + q), (c ? c[key] : 'Unknown') + ' ' + M.LABEL[key] + ' monitors' + (ch.text ? ', ' + ch.text.replace('▲', 'up ').replace('▼', 'down ') : ''));
    }
    set($('mutedNote'), c?.muted ? c.muted + ' muted' : '');
    linkTo($('monitorsLink'), link.manage(prefs.monitors), 'Manage monitors');
    linkTo($('incidentsLink'), link.incidents(), 'All incidents');
    linkTo($('slosLink'), link.slos(), 'All SLOs');

    // Monitors
    const rows = M.monitorRows(section, {now, app});
    // The connector watches 8 filters at most: this one waits for room.
    const waiting = mon.kind === 'loading' && prefs.monitors && full.monitors;
    $('monitorsLoading').hidden = mon.kind !== 'loading' || waiting;
    if (waiting) Object.assign(mon, {kind: 'failed', error: {message: 'Other placements on this connection already use 8 monitor filters. This one is read as soon as one makes room.'}});
    $('monitorsFailed').hidden = mon.kind !== 'failed';
    if (mon.kind === 'failed') {
      set($('monitorsFailedText'), mon.query && prefs.monitors ? 'Datadog couldn’t search for “' + prefs.monitors + '”: ' + mon.error.message : mon.error.message);
      $('monitorsFailed').querySelector('[data-fix]').hidden = !mon.auth;
    }
    const hex = prefs.look === 'hexmap';
    const ready = mon.kind === 'ok' || mon.kind === 'stale';
    set($('monitorsTitle'), hex ? 'Monitors' : 'Triggered monitors');
    set($('monitorsCount'), ready ? String(hex ? (c?.total ?? rows.all.length) : rows.triggered.length) : '');
    const calm = ready && !rows.triggered.length && !hex;
    $('monitorsCalm').hidden = !calm && !(hex && ready && !rows.all.length);
    $('monitorsCalm').dataset.none = String(!rows.all.length);
    set($('calmTitle'), rows.all.length ? 'All monitors OK' : prefs.monitors ? 'No monitors match' : 'No monitors yet');
    set($('calmText'), rows.all.length ? (c?.ok || rows.all.length) + ' monitors' + (prefs.monitors ? ' matching ' + prefs.monitors : '') + ', none triggered.'
      : prefs.monitors ? 'Nothing matches “' + prefs.monitors + '”. Change the filter in this placement’s settings.' : 'Create a monitor in Datadog and it shows here.');
    $('monitorList').hidden = hex || !ready;
    $('hexmap').hidden = !hex || !ready;
    if (ready && !hex) reconcile($('monitorList'), rows.triggered, makeRow, fillRow);
    if (ready && hex) {
      const box = $('monitorsScroll').getBoundingClientRect();
      drawHexmap(rows, {width: box.width, height: box.height});
    }

    // Worst monitor, for the strip layout.
    const worst = rows.triggered[0];
    $('worst').hidden = !worst;
    set($('worst'), worst ? worst.label + ' · ' + worst.name + (worst.since ? ' · ' + worst.since : '') : '');

    // Side: metric, incidents, SLOs. Each is left out when hidden or when there's no room.
    $('metricArea').hidden = !showing.metric;
    $('incidentsPane').hidden = !showing.incidents;
    if (showing.incidents) {
      const list = M.incidentRows(data.incidents, {now, app});
      set($('incidentsCount'), inc.at || inc.kind === 'ok' ? String(list.length) : '');
      reconcile($('incidentList'), list, makeIncident, fillIncident);
      if (inc.kind === 'ok' && !list.length) note($('incidentsNote'), {kind: 'empty', error: {message: 'No active incidents.'}}, 'Incidents');
      else if (inc.kind === 'loading') note($('incidentsNote'), {kind: 'loading', error: {message: 'Loading incidents…'}}, 'Incidents');
      else note($('incidentsNote'), inc.auth ? {...inc, error: {message: 'This token can’t read incidents. Give it the incident_read scope.'}} : inc, 'Incidents');
    }
    $('slosPane').hidden = !showing.slos;
    if (showing.slos) {
      const list = M.sloRows(data.slos, {app});
      set($('slosCount'), slo.at || slo.kind === 'ok' ? String(list.length) : '');
      reconcile($('sloList'), list, makeSlo, fillSlo);
      if (slo.kind === 'ok' && !list.length) note($('slosNote'), {kind: 'empty', error: {message: 'No SLOs yet.'}}, 'SLOs');
      else if (slo.kind === 'loading') note($('slosNote'), {kind: 'loading', error: {message: 'Loading SLOs…'}}, 'SLOs');
      else note($('slosNote'), slo.auth ? {...slo, error: {message: 'This token can’t read SLOs. Give it the slos_read scope.'}} : slo, 'SLOs');
    }
    $('side').hidden = !(showing.metric || showing.incidents || showing.slos);
    requestAnimationFrame(() => {
      if (!hex) snap($('monitorsScroll'), $('monitorList'));
      snap($('sloList').parentElement, $('sloList'));
      snap($('incidentList').parentElement, $('incidentList'));
    });
  }

  async function retry() {
    stopped = '';
    watched = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    draw();
  }

  function applyMode() {
    const mode = M.mode(prefs, theme);
    if (document.documentElement.dataset.mode !== mode) document.documentElement.dataset.mode = mode;
  }
  D.subscribe(state => { prefs = M.settings(state.settings); theme = state.theme || null; applyMode(); draw(); });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'monitors' in next) data = next;
    draw();
  });

  // Check now in this placement's settings: read everything again, and offer the metrics anew.
  if (D.settings?.onRefresh) D.settings.onRefresh(() => { offered = ''; retry(); });
  window.addEventListener('resize', draw);
  $('status').addEventListener('click', event => {
    if ($('status').dataset.kind !== 'stale' || event.target.closest('button')) return;
    if ($('status').dataset.auth === 'true') D.settings.open(); else retry();
  });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    // Straight from the tap: Dashledge opens a page only right after one.
    if (target.dataset.link) { D.openLink(target.dataset.link).catch(() => {}); return; }
    if (target.dataset.page) { choose(target.dataset.page); return; }
    if (target.dataset.step) { turn(Number(target.dataset.step), true); return; }
    if (target.dataset.goto) { graphAt = Number(target.dataset.goto); graphPaused = Date.now(); draw(); return; }
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // "Updated 20s ago" and "for 47m" stay true.
  setInterval(draw, 15 * 1000);
  document.fonts?.ready.then(draw);
  if (window.ResizeObserver) {
    let queued = false;
    new ResizeObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; draw(); });
    }).observe($('monitorsPane'));
  }
  draw();
})();
