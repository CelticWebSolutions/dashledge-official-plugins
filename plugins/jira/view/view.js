// Jira view. It runs in a sandboxed frame and reaches Dashledge only through window.Dashledge.
// The connector reads Jira and emits {connected, site, server, mine, queries}. This view
// leases the second list its placement's settings ask for, shows My work as a board (a column
// per status) or, when narrow, as one list, and opens an issue in the browser when its card or
// row is tapped. It never changes anything in Jira.
(function () {
  const M = window.JiraModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const viewId = 'v' + Math.random().toString(36).slice(2, 10);
  const SVG = 'http://www.w3.org/2000/svg';

  let data = null, stopped = '', prefs = M.settings(D.settings.values), shown = '', chosen = false;
  let leased = '', watchError = '', offered = '', theme = null;

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  const html = markup => { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild; };
  function applyMode() { document.documentElement.dataset.mode = M.mode(prefs, theme); }
  applyMode();

  // ---- Keyed reuse, so a refresh never rebuilds rows or loses the scroll position.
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

  // Priority as a drawn mark in Jira's colours: chevrons up for high, bars for medium, chevrons
  // down for low. Drawn here, not taken from Jira's icons.
  const PRIORITY_PATHS = {
    '⊘': 'M20 12a8 8 0 1 1-16 0a8 8 0 1 1 16 0M6.4 6.4l11.2 11.2',
    '⇈': 'M6 12.5l6-5 6 5M6 18l6-5 6 5',
    '↑': 'M6 15l6-6 6 6',
    '=': 'M5 9.5h14M5 14.5h14',
    '↓': 'M6 9l6 6 6-6',
    '⇊': 'M6 6l6 5 6-5M6 11.5l6 5 6-5',
    '•': 'M14 12a2 2 0 1 1-4 0a2 2 0 1 1 4 0',
  };

  // ---- One issue. On the board it's a card: the summary, then type, key, due date and
  // priority. In a list it's a row: the summary, then type, key, status lozenge, priority, due
  // date and when it changed.
  const makeRow = () => {
    const li = html(`
      <li class="issue">
        <button class="open" type="button">
          <span class="summary"></span>
          <span class="foot">
            <span class="type" aria-hidden="true"></span>
            <span class="key"></span>
            <span class="lozenge"></span>
            <span class="prio" aria-hidden="true"></span>
            <span class="due"></span>
            <span class="ago"></span>
          </span>
        </button>
      </li>`);
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.appendChild(document.createElementNS(SVG, 'path'));
    li.querySelector('.prio').appendChild(svg);
    return li;
  };
  function fillRow(li, row) {
    li.dataset.type = row.typeTone;
    li.dataset.category = row.category;
    li.dataset.due = row.dueTone;
    const type = li.querySelector('.type');
    set(type, row.typeLetter);
    type.title = row.type;
    set(li.querySelector('.key'), row.key);
    set(li.querySelector('.lozenge'), row.status);
    set(li.querySelector('.summary'), row.summary);
    const prio = li.querySelector('.prio');
    prio.dataset.tone = row.priorityTone;
    prio.hidden = !row.priority;
    prio.title = row.priority ? row.priority + ' priority' : '';
    const d = PRIORITY_PATHS[row.priorityGlyph] || PRIORITY_PATHS['•'];
    const path = prio.querySelector('path');
    if (path.getAttribute('d') !== d) path.setAttribute('d', d);
    set(li.querySelector('.due'), row.due);
    set(li.querySelector('.ago'), row.updated);
    const button = li.querySelector('.open');
    button.dataset.url = row.url;
    button.disabled = !row.url;
    button.setAttribute('aria-label', [row.type, row.key, row.summary, row.status, row.priority && row.priority + ' priority', row.due, 'opens in the browser'].filter(Boolean).join(', '));
  }

  // ---- My work on the board: a column per status.
  const makeGroup = () => html(`
    <section class="group">
      <h3 class="group-head"><span class="name"></span><span class="n"></span></h3>
      <ol class="rows cards"></ol>
    </section>`);
  function fillGroup(el, group) {
    el.dataset.category = group.category;
    set(el.querySelector('.name'), group.name);
    set(el.querySelector('.n'), String(group.count));
    el.setAttribute('aria-label', group.name + ', ' + group.count + (group.count === 1 ? ' issue' : ' issues'));
    reconcile(el.querySelector('ol'), group.rows, makeRow, fillRow);
  }

  // ---- Panes and states.
  function failure(name, s) {
    const failed = $(name + 'Failed');
    failed.hidden = s.kind !== 'failed';
    if (s.kind === 'failed') {
      set($(name + 'FailedText'), s.error);
      $(name + 'FailedText').title = s.error;
      failed.querySelector('[data-fix]').hidden = s.reason !== 'auth';
    }
    $(name + 'Loading').hidden = s.kind !== 'loading';
  }

  function drawMine(today, now) {
    const s = M.paneState(data.mine, now);
    failure('mine', s);
    const ready = s.kind === 'ready';
    const groups = ready ? M.groups(data.mine.issues, {today, now, site: data.site}) : [];
    $('groups').hidden = !ready || !groups.length;
    $('mineList').hidden = !ready || !groups.length;
    $('mineEmpty').hidden = !ready || groups.length > 0;
    $('groups').style.setProperty('--cols', String(Math.max(groups.length, 1)));
    set($('mineCount'), M.count(data.mine));
    set($('tabMineCount'), M.count(data.mine));
    // A small placement hides the header's figures, so the overdue count rides on the tab.
    const late = M.stats(data.mine, today).find(x => x.tone === 'overdue');
    set($('tabMineLate'), late ? late.text : '');
    if (ready) {
      reconcile($('groups'), groups, makeGroup, fillGroup);
      // The narrow list: the same issues in the board's order, each with its status lozenge.
      reconcile($('mineList'), groups.flatMap(g => g.rows), makeRow, fillRow);
    }
    // Statuses past the columns that fit scroll sideways: say how many there are.
    const fit = Number(getComputedStyle($('groups')).getPropertyValue('--fit')) || 3;
    const past = ready ? groups.length - fit : 0;
    set($('mineMore'), past > 0 ? past + (past === 1 ? ' more status' : ' more statuses') + ', swipe' : '');
  }

  function drawSecond(today, now) {
    const q = M.query(prefs);
    const result = q.query ? data.queries?.[q.query] : null;
    const head = M.title(prefs, result);
    set($('secondTitle'), head);
    set($('tabSecondTitle'), prefs.second === 'reported' ? 'Reported' : head);
    const empty = $('secondEmpty'), list = $('secondList');
    const say = (text, button) => {
      for (const id of ['secondFailed', 'secondLoading', 'sprint']) $(id).hidden = true;
      list.hidden = true;
      empty.hidden = false;
      set($('secondEmptyText'), text);
      $('secondEmptyText').title = text;
      $('secondEmptyButton').hidden = !button;
      if (button) set($('secondEmptyButton'), button);
      set($('secondCount'), '');
      set($('tabSecondCount'), '');
    };
    if (q.need === 'board') return say('Choose a Scrum board to follow its current sprint.', 'Choose a board');
    if (q.need === 'jql') return say('Type the JQL search this list shows.', 'Write a search');
    if (watchError && !result) return say(watchError, 'Change what’s shown');
    if (!result) { $('secondFailed').hidden = true; $('secondLoading').hidden = false; empty.hidden = true; list.hidden = true; $('sprint').hidden = true; return; }

    const s = M.paneState(result, now);
    failure('second', s);
    $('secondEdit').hidden = s.reason !== 'jql';
    $('secondRetry').hidden = s.reason === 'jql';
    if (s.kind === 'none') return say(s.note, prefs.second === 'sprint' ? 'Choose another board' : '');
    const ready = s.kind === 'ready';
    const rows = ready ? M.list(result.issues, {today, now, site: data.site}) : [];
    list.hidden = !ready || !rows.length;
    empty.hidden = !ready || rows.length > 0;
    $('secondEmptyButton').hidden = true;
    set($('secondEmptyText'), prefs.second === 'sprint' ? 'The sprint has no issues yet.' : 'Nothing here that isn’t done.');
    set($('secondCount'), ready ? M.count(result) : '');
    set($('tabSecondCount'), ready ? M.count(result) : '');

    const sprint = ready ? M.sprintSummary(result, today, now, new Date(now).getTimezoneOffset()) : null;
    $('sprint').hidden = !sprint;
    if (sprint) {
      set($('sprintEnds'), [sprint.ends, sprint.others].filter(Boolean).join(' · '));
      $('sprintEnds').dataset.tone = sprint.overdue ? 'overdue' : '';
      set($('sprintFigures'), sprint.done + ' done · ' + sprint.doing + ' in progress · ' + sprint.todo + ' to do');
      const bar = $('sprint').querySelector('.bar');
      const total = Math.max(sprint.total, 1);
      // Done and in progress as shares of the width; to do fills the rest, so no rounding spills.
      bar.querySelector('.b-done').style.flexBasis = (100 * sprint.done / total).toFixed(2) + '%';
      bar.querySelector('.b-doing').style.flexBasis = (100 * sprint.doing / total).toFixed(2) + '%';
      $('sprint').title = sprint.goal;
    }
    if (ready) reconcile(list, rows, makeRow, fillRow);
  }

  function drawHeader(today, now) {
    set($('server'), data ? D.displayName(data.server?.title) || '' : '');
    const q = M.query(prefs);
    const f = M.freshness(data?.mine, q.query ? data?.queries?.[q.query] : null, now);
    const status = $('status');
    status.dataset.kind = data?.connected === false ? 'loading' : f.kind;
    set($('statusText'), data?.connected === false ? 'Not set up' : f.label);
    set($('statusShort'), f.short || '');
    status.title = f.note;
    $('statusRetry').hidden = f.kind !== 'stale';
    const stats = M.stats(data?.mine, today);
    const box = $('stats');
    const key = JSON.stringify(stats);
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      box.replaceChildren(...stats.map(stat => {
        const span = document.createElement('span');
        span.textContent = stat.text;
        if (stat.tone) span.dataset.tone = stat.tone;
        return span;
      }));
    }
  }

  // ---- Whole cards and rows only. Each list's items are sized so a whole number of them fills
  // its height, the list snaps to them, and room after the last lets the last page land whole.
  // Measured again only when what's listed or the size changes.
  const fits = new WeakMap();
  function fit(scroll) {
    const items = [...scroll.children];
    const clear = () => { scroll.style.removeProperty('--row-h'); scroll.style.removeProperty('--tail'); scroll.style.removeProperty('height'); };
    if (!items.length || scroll.offsetParent === null) { fits.delete(scroll); return clear(); }
    const box = scroll.parentElement.getBoundingClientRect();
    const key = [items.length, Math.round(box.width), Math.round(box.height), document.documentElement.dataset.mode, document.fonts?.status].join('|');
    if (fits.get(scroll) === key) return;
    fits.set(scroll, key);
    clear();
    const H = Math.floor(scroll.getBoundingClientRect().height);
    if (H <= 0) return;
    const gap = Math.round(parseFloat(getComputedStyle(scroll).rowGap) || 0);
    const natural = Math.ceil(Math.max(...items.map(el => el.getBoundingClientRect().height)));
    const n = Math.max(1, Math.floor((H + gap) / (natural + gap)));
    const rowH = Math.max(natural, Math.floor((H - (n - 1) * gap) / n));
    scroll.style.setProperty('--row-h', rowH + 'px');
    scroll.style.height = n * rowH + (n - 1) * gap + 'px';
    const pages = Math.ceil(items.length / n);
    const content = items.length * rowH + (items.length - 1) * gap;
    const room = (pages - 1) * n * (rowH + gap) + n * rowH + (n - 1) * gap - content;
    if (pages > 1 && room > 0.5) scroll.style.setProperty('--tail', Math.max(0, room - gap) + 'px');
  }
  // The board: n whole columns in whole pixels, so a sideways scroll stops on column edges.
  function fitBoard() {
    const board = $('groups');
    board.style.removeProperty('--col-w');
    board.style.removeProperty('width');
    if (board.offsetParent === null) return;
    const style = getComputedStyle(board);
    const n = Math.max(1, Math.min(Number(style.getPropertyValue('--fit')) || 3, board.children.length || 1));
    const gap = parseFloat(style.columnGap) || 0;
    const W = Math.floor(board.parentElement.getBoundingClientRect().width);
    const col = Math.floor((W - (n - 1) * gap) / n);
    board.style.setProperty('--col-w', col + 'px');
    board.style.width = n * col + (n - 1) * gap + 'px';
  }
  function fitAll() {
    fitBoard();
    for (const ol of document.querySelectorAll('.rows')) fit(ol);
  }

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('stage').hidden = Boolean(id);
    $('main').dataset.state = id || 'ready';
  }

  function select(pane) {
    shown = pane;
    $('main').dataset.show = pane;
    $('tabMine').setAttribute('aria-selected', String(pane === 'mine'));
    $('tabSecond').setAttribute('aria-selected', String(pane === 'second'));
  }

  function draw() {
    const now = Date.now();
    const today = M.localDay(now, new Date(now).getTimezoneOffset());
    drawHeader(today, now);
    if (stopped && !data) {
      set($('stoppedText'), 'The Jira connector stopped: ' + stopped);
      return show('stopped');
    }
    if (!data) return show('loading');
    if (!data.connected) return show('unconnected');
    const s = M.paneState(data.mine, now);
    // Nothing read yet and My work failed: one message for the whole widget.
    if (s.kind === 'failed') {
      set($('unavailableText'), s.error);
      $('unavailableText').title = s.error;
      $('unavailable').querySelector('[data-fix]').hidden = s.reason !== 'auth';
      return show('unavailable');
    }
    show('');
    $('main').dataset.second = prefs.second === 'none' ? 'off' : 'on';
    drawMine(today, now);
    if (prefs.second !== 'none') drawSecond(today, now);
    if (!chosen) { select(prefs.second === 'none' ? 'mine' : prefs.first); chosen = true; }
    else if (!shown || prefs.second === 'none') select('mine');
    fitAll();
  }

  // ---- The second list: lease it from the connector, and renew the lease while shown.
  async function watch() {
    const q = M.query(prefs).query;
    try {
      const answer = await D.command('watch', {id: viewId, query: q});
      leased = answer?.query || '';
      watchError = answer?.ok === false ? answer.error || '' : '';
    } catch (error) {
      watchError = String(error?.message || error);
    }
    draw();
  }

  // ---- Board choices for the settings editor, offered once the connector has them.
  async function offerBoards() {
    try {
      const answer = await D.command('boards', {});
      if (!answer?.ok) return;
      const options = M.boardOptions(answer.boards);
      const key = JSON.stringify(options);
      if (key === offered) return;
      offered = key;
      await D.settings.offer('board', options);
    } catch {
      offered = '';
    }
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    if (watchError) watch();
    draw();
  }

  D.subscribe(state => {
    const next = M.settings(state.settings);
    const changed = M.query(next).query !== M.query(prefs).query;
    if (next.first !== prefs.first) chosen = false;
    prefs = next;
    theme = state.theme || null;
    applyMode();
    if (changed || !leased) watch();
    draw();
  });
  let boardsAsked = false;
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'mine' in next) data = next;
    if (data?.connected && !boardsAsked) { boardsAsked = true; offerBoards(); }
    draw();
  });
  if (D.settings.onRefresh) D.settings.onRefresh(() => { offered = ''; offerBoards(); });

  window.addEventListener('resize', draw);
  if (document.fonts?.ready) document.fonts.ready.then(draw);
  $('status').addEventListener('click', event => {
    if ($('status').dataset.kind === 'stale' && !event.target.closest('button')) retry();
  });
  for (const tab of [$('tabMine'), $('tabSecond')]) tab.addEventListener('click', () => { chosen = true; select(tab.dataset.pane); fitAll(); });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    // Open the issue first, straight from the tap: Dashledge opens a link only right after one.
    if (target.classList.contains('open')) {
      if (target.dataset.url) D.openLink(target.dataset.url).catch(() => {});
      return;
    }
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // Keep "Due today", "5 min ago" and the lease fresh while nothing new arrives.
  setInterval(draw, 60 * 1000);
  setInterval(watch, 2 * 60 * 1000);

  watch();
  draw();
})();
