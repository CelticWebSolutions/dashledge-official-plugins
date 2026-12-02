// Status Wall view. Runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads the status pages; this view tells it which ones its
// placement shows (`watch`), offers them to the Services setting, and draws them.
(function () {
  const M = window.StatusWall;
  const $ = id => document.getElementById(id);
  const KEEP_ALIVE = 4 * 60 * 1000;
  let settings = M.settingsOf(window.Dashledge.settings.values || {});
  let theme = {mode: 'dark'};
  let catalog = [], services = {}, stopped = '', refused = '', received = false, detail = '';
  let offered = '', watched = '';

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const info = id => catalog.find(s => s.id === id) || {id, name: id.startsWith('page:') ? id.slice(5) : id, color: ''};
  const now = () => Date.now();

  function badge(service) {
    const b = el('span', 'badge' + (service.own || !service.color ? ' own' : ''), M.initials(service.name));
    b.setAttribute('aria-hidden', 'true');
    if (service.color && !service.own) b.style.setProperty('--brand', service.color);
    return b;
  }
  function pill(status) {
    const p = el('span', 'pill', M.label(status));
    p.dataset.status = status;
    return p;
  }

  // --- Size and mode ------------------------------------------------------------------
  function sizeOf() {
    const w = innerWidth, h = innerHeight, s = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1;
    const cw = w / s, ch = h / s;
    if (cw >= 1800) return 'edge';
    if (ch < 330) return cw < 450 ? 'tiny' : 'strip';
    if (cw < 450) return 'tiny';
    if (cw < 900) return 'medium';
    return 'wide';
  }
  function applyMode() {
    const mode = settings.appearance === 'auto' ? (theme.mode === 'light' ? 'light' : 'dark') : settings.appearance;
    document.body.dataset.mode = mode;
    const size = sizeOf();
    $('wall').dataset.size = size;
    $('sheet').dataset.size = size;
  }

  // --- Talking to Dashledge -----------------------------------------------------------
  const ids = () => M.shown(settings, catalog);
  async function watch(refresh = false) {
    if (document.hidden) return;
    const list = ids();
    const key = list.join(',');
    if (!list.length) return;
    if (key === watched && !refresh) return;
    watched = key;
    try {
      await window.Dashledge.command('watch', {services: list, refresh});
      refused = '';
    } catch (error) {
      refused = String(error?.message || error);
      watched = '';
    }
    draw();
  }
  function offer() {
    const options = M.options(catalog);
    const key = JSON.stringify(options);
    if (!options.length || key === offered) return;
    offered = key;
    window.Dashledge.settings.offer('services', options).catch(() => { offered = ''; });
  }

  // --- Drawing -------------------------------------------------------------------------
  function show(id) {
    for (const panel of ['body', 'loading', 'empty', 'failed']) $(panel).hidden = panel !== id;
    $('head').hidden = id !== 'body';
  }

  function header(list) {
    const entries = list.map(id => services[id]);
    const sum = M.summary(entries, now());
    const mark = sum.issues ? sum.worst : sum.counts.maintenance ? 'maintenance' : sum.worst;
    $('verdictMark').style.setProperty('--mark', `var(--st-${mark})`);
    $('verdict').textContent = sum.verdict;
    $('checked').textContent = list.length + (list.length === 1 ? ' service' : ' services') + (sum.checked ? ' · checked ' + sum.checked : '');
    const tally = [];
    for (const status of ['major', 'partial', 'degraded', 'maintenance', 'operational', 'unknown']) {
      const n = sum.counts[status];
      if (!n) continue;
      const li = el('li');
      li.dataset.status = status;
      li.append(el('span', 'dot'), el('b', '', String(n)), el('span', '', M.label(status).toLowerCase()));
      li.setAttribute('aria-label', n + ' ' + M.label(status).toLowerCase());
      tally.push(li);
    }
    $('tally').replaceChildren(...tally);
    return sum;
  }

  function open(id) {
    detail = id;
    drawSheet();
  }

  function tile(id) {
    const s = info(id), e = services[id], status = M.statusOf(e);
    const t = el('button', 'tile' + (M.isIssue(status) ? ' issue' : ''));
    t.type = 'button';
    t.dataset.status = status;
    t.setAttribute('aria-label', s.name + ': ' + M.label(status) + '. Show details.');
    // Buttons don't lay out as flex boxes everywhere, so the tile's content sits in a span.
    const inner = el('span', 'tile-in');
    const top = el('span', 'tile-top');
    const stale = M.stale(e, now());
    // Ages show only once a reading is old; the header says when the wall was checked.
    const age = el('span', 'age stale-mark', stale ? (e.error ? 'Last read ' : '') + M.ago(e.checkedAt, now()) : '');
    const inline = el('span', 'tile-inline');
    inline.append(el('span', 'dot'), el('span', '', M.label(status)));
    top.append(badge(s), el('span', 'tile-name', s.name), age, inline);
    const big = el('span', 'tile-status');
    big.append(el('span', 'dot'), el('span', '', M.label(status)));
    const note = M.note(e, now()) || (status === 'operational' ? 'No incidents reported' : status === 'checking' ? '' : '');
    inner.append(top, big, el('span', 'tile-note', note));
    t.append(inner);
    t.addEventListener('click', () => open(id));
    return t;
  }

  function drawBoard(list) {
    const body = $('body');
    const s = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1;
    const rect = body.getBoundingClientRect();
    const f = M.fit(list.length, rect.width, rect.height, s);
    // When the board must scroll, problems come first so they're never below the fold.
    if (f.scroll) list = [...list.filter(id => M.isIssue(M.statusOf(services[id]))), ...list.filter(id => !M.isIssue(M.statusOf(services[id])))];
    const grid = el('div', 'board' + (f.scroll ? ' scroll' : ''));
    grid.dataset.density = f.density;
    grid.style.setProperty('--cols', f.cols);
    grid.style.setProperty('--rows', f.rows);
    grid.append(...list.map(tile));
    body.replaceChildren(grid);
  }

  function drawList(list) {
    const box = el('div', 'list');
    // A wide placement splits a long list into two columns rather than scroll it.
    const rect = $('body').getBoundingClientRect();
    const s = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1;
    const fits = Math.max(1, Math.floor(rect.height / (62 * s)));
    const cols = rect.width / s >= 1400 && list.length > fits ? 2 : 1;
    box.style.setProperty('--list-cols', cols);
    box.style.setProperty('--list-rows', cols === 2 ? Math.ceil(list.length / 2) : list.length);
    if (cols === 2) box.classList.add('split');
    // A list that must scroll puts problems first, so they're never below the fold.
    if (cols === 1 && list.length > fits) list = [...list.filter(id => M.isIssue(M.statusOf(services[id]))), ...list.filter(id => !M.isIssue(M.statusOf(services[id])))];
    for (const id of list) {
      const s = info(id), e = services[id], status = M.statusOf(e);
      const row = el('button', 'row' + (M.isIssue(status) ? ' issue' : ''));
      row.type = 'button';
      row.dataset.status = status;
      row.setAttribute('aria-label', s.name + ': ' + M.label(status) + '. Show details.');
      const note = M.note(e, now()) || (status === 'operational' ? 'No incidents reported' : '');
      const age = el('span', 'row-age', M.stale(e, now()) ? (e.error ? 'Last read ' : '') + M.ago(e.checkedAt, now()) : '');
      row.append(badge(s), el('span', 'row-name', s.name), pill(status), el('span', 'row-note', note), age);
      row.addEventListener('click', () => open(id));
      box.append(row);
    }
    $('body').replaceChildren(box);
  }

  function drawSpotlight(list, sum) {
    const wrap = el('div', 'spot');
    // Every open incident, worst first, then maintenance in progress.
    const events = [];
    for (const id of list) {
      const e = services[id];
      if (!e?.checkedAt) continue;
      for (const i of e.incidents) events.push({id, kind: 'incident', status: i.impact, item: i});
      for (const m of e.maintenance) if (m.status === 'in_progress') events.push({id, kind: 'maintenance', status: 'maintenance', item: m});
      if (!e.incidents.length && M.isIssue(e.status)) events.push({id, kind: 'status', status: e.status, item: null});
    }
    events.sort((a, b) => M.level(b.status) - M.level(a.status));
    const top = events[0];
    let card;
    if (top) {
      const s = info(top.id), item = top.item;
      card = el('button', 'spot-card');
      card.type = 'button';
      card.dataset.status = top.status;
      const who = el('div', 'spot-who');
      who.append(badge(s), el('span', 'tile-name', s.name), pill(top.status));
      card.append(who, el('p', 'spot-title', item ? item.name : M.note(services[top.id], now()) || M.label(top.status)));
      if (item?.message) card.append(el('p', 'spot-msg', item.message));
      const meta = el('p', 'spot-meta');
      const fact = (label, value) => { if (!value) return; const span = el('span', '', label + ' '); span.append(el('b', '', value)); meta.append(span); };
      if (top.kind === 'incident') { fact('Started', M.ago(item.startedAt, now())); fact('Updated', M.ago(item.updatedAt, now())); }
      if (top.kind === 'maintenance') { fact('Until', M.when(item.endsAt, now())); }
      if (item?.components?.length) fact('Affects', item.components.slice(0, 3).join(', ') + (item.components.length > 3 ? ' +' + (item.components.length - 3) : ''));
      card.append(meta);
      card.setAttribute('aria-label', s.name + ': ' + (item ? item.name : M.label(top.status)) + '. Show details.');
      card.addEventListener('click', () => open(top.id));
    } else {
      card = el('div', 'spot-card clear');
      card.dataset.status = sum.counts.checking === sum.total ? 'checking' : 'operational';
      card.append(el('p', 'spot-big', sum.counts.operational ? 'All clear' : '—'), el('p', 'spot-big-sub', sum.verdict === 'All systems operational' ? 'Every service you watch is running normally.' : sum.verdict));
    }
    const side = el('div', 'spot-side');
    const more = el('div', 'spot-more');
    for (const ev of events.slice(1, 4)) {
      const s = info(ev.id), row = el('button', 'row issue');
      row.type = 'button';
      row.dataset.status = ev.status;
      row.append(badge(s), el('span', 'row-name', ev.item ? s.name + ' · ' + ev.item.name : s.name), pill(ev.status));
      row.addEventListener('click', () => open(ev.id));
      more.append(row);
    }
    const chips = el('div', 'chips');
    for (const id of list) {
      const s = info(id), status = M.statusOf(services[id]);
      const chip = el('button', 'chip' + (M.isIssue(status) ? ' issue' : ''));
      chip.type = 'button';
      chip.dataset.status = status;
      chip.setAttribute('aria-label', s.name + ': ' + M.label(status));
      chip.append(badge(s), el('span', '', s.name), el('span', 'dot'));
      chip.addEventListener('click', () => open(id));
      chips.append(chip);
    }
    if (more.children.length) side.append(more);
    side.append(chips);
    wrap.append(card, side);
    $('body').replaceChildren(wrap);
  }

  function drawSheet() {
    const sheet = $('sheet');
    if (!detail) { sheet.hidden = true; return; }
    const s = info(detail), e = services[detail], status = M.statusOf(e);
    sheet.hidden = false;
    $('sheetBadge').replaceWith(Object.assign(badge(s), {id: 'sheetBadge'}));
    $('sheetName').textContent = s.name;
    const bits = [M.host(e?.url || s.url)];
    if (e?.checkedAt) bits.push('checked ' + M.ago(e.checkedAt, now()));
    if (e?.error && e.checkedAt) bits.push(e.error.message);
    $('sheetSub').textContent = bits.filter(Boolean).join(' · ');
    $('sheetPill').replaceWith(Object.assign(pill(status), {id: 'sheetPill'}));
    const events = el('div', 'col'), parts = el('div', 'col');
    events.append(el('h3', '', 'Incidents and maintenance'));
    if (!e?.checkedAt) {
      events.append(el('p', 'calm', e?.error ? e.error.message : 'Checking this status page…'));
    } else {
      for (const i of e.incidents) {
        const card = el('article', 'event');
        card.dataset.status = i.impact;
        card.append(el('h4', '', i.name));
        if (i.message) card.append(el('p', '', i.message));
        card.append(el('span', 'meta', [M.label(i.impact), i.status && i.status[0].toUpperCase() + i.status.slice(1), i.startedAt && 'started ' + M.ago(i.startedAt, now()), i.updatedAt && 'updated ' + M.ago(i.updatedAt, now())].filter(Boolean).join(' · ')));
        if (i.components?.length) card.append(el('span', 'meta', 'Affects ' + i.components.join(', ')));
        events.append(card);
      }
      for (const m of e.maintenance) {
        const card = el('article', 'event');
        card.dataset.status = 'maintenance';
        card.append(el('h4', '', m.name));
        if (m.message) card.append(el('p', '', m.message));
        const span = [m.startsAt && M.when(m.startsAt, now()), m.endsAt && M.when(m.endsAt, now())].filter(Boolean).join(' – ');
        card.append(el('span', 'meta', (m.status === 'in_progress' ? 'In progress' : 'Scheduled') + (span ? ' · ' + span : '')));
        if (m.components?.length) card.append(el('span', 'meta', 'Affects ' + m.components.join(', ')));
        events.append(card);
      }
      if (!e.incidents.length && !e.maintenance.length) events.append(el('p', 'calm', 'No open incidents or scheduled maintenance.'));
    }
    parts.append(el('h3', '', e?.components?.total ? 'Components · ' + e.components.total : 'Components'));
    const groups = M.groupsOf(e);
    if (!groups.length) parts.append(el('p', 'calm', e?.checkedAt ? 'This page lists no components.' : '—'));
    for (const g of groups) {
      const box = el('section', 'group');
      box.dataset.open = String(g.open || groups.length === 1);
      const head = el('button', 'group-head');
      head.type = 'button';
      head.dataset.status = g.status;
      const chev = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      chev.setAttribute('viewBox', '0 0 16 16');
      chev.classList.add('chev');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M6 3l5 5-5 5');
      chev.append(path);
      head.append(el('span', 'dot'), el('span', 'name', g.name || 'Components'),
        el('span', 'count', g.affected ? g.affected + ' of ' + g.total + ' affected' : g.total + (g.total === 1 ? ' component' : ' components')), chev);
      head.setAttribute('aria-expanded', box.dataset.open);
      const items = el('ul');
      for (const c of g.components) {
        const li = el('li');
        li.dataset.status = c.status;
        li.append(el('span', 'dot'), el('span', '', c.name));
        if (c.status !== 'operational') li.append(el('em', '', M.label(c.status)));
        items.append(li);
      }
      if (g.components.length < g.total) items.append(el('li', 'more', (g.total - g.components.length) + ' more, all operational'));
      items.hidden = box.dataset.open !== 'true';
      head.addEventListener('click', () => {
        const opened = box.dataset.open !== 'true';
        box.dataset.open = String(opened);
        head.setAttribute('aria-expanded', String(opened));
        items.hidden = !opened;
      });
      box.append(head, items);
      parts.append(box);
    }
    $('sheetBody').replaceChildren(events, parts);
  }

  function draw() {
    applyMode();
    const list = ids();
    if ((stopped || refused) && !received) {
      $('failedText').textContent = 'Status Wall stopped. ' + (stopped || refused);
      return show('failed');
    }
    if (!list.length) {
      $('emptyText').textContent = 'Choose the services this wall shows.';
      return show('empty');
    }
    if (!received) return show('loading');
    show('body');
    const sum = header(list);
    if (settings.look === 'list') drawList(list);
    else if (settings.look === 'spotlight') drawSpotlight(list, sum);
    else drawBoard(list);
    if (detail) drawSheet();
  }

  // --- Events ----------------------------------------------------------------------------
  window.Dashledge.subscribe(state => {
    if (state.theme) theme = state.theme;
    settings = M.settingsOf(state.settings || {});
    watch();
    draw();
  });
  window.Dashledge.onData(({data, error}) => {
    stopped = error ? String(error) : '';
    if (data && typeof data === 'object') {
      received = true;
      if (Array.isArray(data.catalog)) catalog = data.catalog;
      services = data.services || {};
      offer();
      // A newly added page or a restart: make sure the connector reads what we show.
      if (ids().some(id => !(id in services))) watch();
    }
    draw();
  });
  window.Dashledge.settings.onRefresh?.(() => { offered = ''; offer(); });
  $('emptyAction').addEventListener('click', () => window.Dashledge.settings.open());
  $('retry').addEventListener('click', () => { refused = ''; watched = ''; watch(true); });
  $('back').addEventListener('click', () => { detail = ''; drawSheet(); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && detail) { detail = ''; drawSheet(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { watched = ''; watch(); } });
  addEventListener('resize', () => draw());
  // The connector forgets services nobody asks about, so keep asking while on screen,
  // and redraw each minute so ages stay true.
  setInterval(() => { watched = ''; watch(); }, KEEP_ALIVE);
  setInterval(draw, 60 * 1000);

  draw();
  watch();
})();
