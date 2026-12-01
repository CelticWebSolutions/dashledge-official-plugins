// Jira view. It runs in a sandboxed frame and reaches Dashledge only through window.Dashledge.
// The connector reads Jira and emits {connected, site, server, mine, queries}. This view
// leases the second list its placement's settings ask for, groups My work by status, and
// opens an issue in the browser when its row is tapped. It never changes anything in Jira.
(function () {
  const M = window.JiraModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const viewId = 'v' + Math.random().toString(36).slice(2, 10);

  let data = null, stopped = '', prefs = M.settings(D.settings.values), shown = '', chosen = false;
  let leased = '', watchError = '', offered = '';

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  const html = markup => { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild; };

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

  // ---- One issue: type mark, key, summary, then priority, due date and when it changed.
  const makeRow = () => html(`
    <li class="dl-row issue">
      <button class="open" type="button">
        <span class="type" aria-hidden="true"></span>
        <span class="body">
          <span class="line"><span class="key"></span><span class="state"></span></span>
          <span class="summary"></span>
          <span class="meta"><span class="prio"><i aria-hidden="true"></i><span></span></span><span class="due"></span><span class="ago"></span></span>
        </span>
        <svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>
      </button>
    </li>`);
  function fillRow(li, row) {
    li.dataset.type = row.typeTone;
    li.dataset.category = row.category;
    li.dataset.due = row.dueTone;
    const type = li.querySelector('.type');
    set(type, row.typeLetter);
    type.title = row.type;
    set(li.querySelector('.key'), row.key);
    set(li.querySelector('.state'), row.status);
    set(li.querySelector('.summary'), row.summary);
    const prio = li.querySelector('.prio');
    prio.dataset.tone = row.priorityTone;
    prio.hidden = !row.priority;
    set(prio.firstChild, row.priorityGlyph);
    set(prio.lastChild, row.priority);
    set(li.querySelector('.due'), row.due);
    set(li.querySelector('.ago'), row.updated);
    const button = li.querySelector('.open');
    button.dataset.url = row.url;
    button.disabled = !row.url;
    button.setAttribute('aria-label', [row.key, row.summary, row.status, row.priority && row.priority + ' priority', row.due, 'opens in the browser'].filter(Boolean).join(', '));
  }

  // ---- My work: a column per status on a wide placement, stacked sections when narrow.
  const makeGroup = () => html(`
    <section class="group">
      <h3 class="group-head"><span class="dot" aria-hidden="true"></span><span class="name"></span><span class="n"></span></h3>
      <ol class="dl-list rows"></ol>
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
    $('mineEmpty').hidden = !ready || groups.length > 0;
    $('groups').style.setProperty('--cols', String(Math.min(Math.max(groups.length, 1), 3)));
    set($('mineCount'), M.count(data.mine));
    set($('tabMineCount'), M.count(data.mine));
    // A small placement hides the header's figures, so the overdue count rides on the tab.
    const late = M.stats(data.mine, today).find(x => x.tone === 'overdue');
    set($('tabMineLate'), late ? late.text : '');
    if (ready) reconcile($('groups'), groups, makeGroup, fillGroup);
    // Statuses past the columns that fit scroll sideways: say how many there are.
    const fit = Number(getComputedStyle($('groups')).getPropertyValue('--fit')) || 3;
    const past = ready ? groups.length - fit : 0;
    set($('mineMore'), past > 0 ? past + (past === 1 ? ' more status' : ' more statuses') + ' →' : '');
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
      bar.querySelector('.b-done').style.flexGrow = String(sprint.done / total);
      bar.querySelector('.b-doing').style.flexGrow = String(sprint.doing / total);
      bar.querySelector('.b-todo').style.flexGrow = String(sprint.todo / total);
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

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('stage').hidden = Boolean(id);
    $('main').dataset.state = id || 'ready';
  }

  function select(pane) {
    shown = pane;
    $('main').dataset.show = pane;
    $('tabMine').setAttribute('aria-pressed', String(pane === 'mine'));
    $('tabSecond').setAttribute('aria-pressed', String(pane === 'second'));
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
      $('unavailable').querySelector('[data-fix]').hidden = s.reason !== 'auth';
      return show('unavailable');
    }
    show('');
    $('main').dataset.second = prefs.second === 'none' ? 'off' : 'on';
    drawMine(today, now);
    if (prefs.second !== 'none') drawSecond(today, now);
    if (!chosen) { select(prefs.second === 'none' ? 'mine' : prefs.first); chosen = true; }
    else if (!shown || prefs.second === 'none') select('mine');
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
  $('status').addEventListener('click', event => {
    if ($('status').dataset.kind === 'stale' && !event.target.closest('button')) retry();
  });
  for (const tab of [$('tabMine'), $('tabSecond')]) tab.addEventListener('click', () => { chosen = true; select(tab.dataset.pane); });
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
