// GitHub view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector emits {accounts, owners, prs, runs, counts}; this view
// filters them by its placement's settings, draws three panes, and opens a row's page on
// GitHub when it's tapped.
(function () {
  const M = window.GitHubModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const SVG = 'http://www.w3.org/2000/svg';
  const WATCH_EVERY = 2 * 60 * 1000;
  // A stable id for this placement's watch, so renewals replace it rather than add one.
  const WATCH_ID = 'v' + Math.random().toString(36).slice(2, 10);

  let data = null, stopped = '', prefs = M.settings(D.settings?.values), shown = 'review', chosen = false, offered = '', noticeTimer = 0;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };

  function notice(text) {
    set($('notice'), text);
    $('notice').hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 6000);
  }

  // The connector reads only while some view is watching, and reads what views ask for.
  async function watch(refresh = false) {
    if (document.hidden && !refresh) return;
    try {
      await D.command('watch', {id: WATCH_ID, owners: prefs.owners, contributed: prefs.contributed, hours: prefs.hours, refresh});
      stopped = '';
    } catch (error) {
      stopped = String(error?.message || error);
    }
    draw();
  }
  const retry = () => { stopped = ''; watch(true); };

  // Opening a page has to happen in the tap itself: nothing is awaited before it.
  function open(url) {
    if (!M.linkable(url, data?.accounts)) { notice('That page isn’t on GitHub.'); return; }
    D.openLink(url).catch(error => notice('Couldn’t open the page. ' + String(error?.message || error)));
  }

  // ---- Icons: a check, a cross, a dot, a ring.
  const ICONS = {
    pass: 'M5 12.5l4.5 4.5L19 7.5',
    fail: 'M7 7l10 10M17 7L7 17',
    pending: 'M12 8v4l2.5 2.5',
    none: 'M8 12h8',
    running: 'M12 4a8 8 0 1 1-8 8',
    queued: 'M12 8v4l2.5 2.5',
    failed: 'M7 7l10 10M17 7L7 17',
  };
  function icon(kind) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    if (kind === 'pending' || kind === 'queued' || kind === 'none') {
      const ring = document.createElementNS(SVG, 'circle');
      ring.setAttribute('cx', '12'); ring.setAttribute('cy', '12'); ring.setAttribute('r', '9');
      svg.append(ring);
    }
    const path = document.createElementNS(SVG, 'path');
    path.setAttribute('d', ICONS[kind] || ICONS.none);
    svg.append(path);
    return svg;
  }
  function setIcon(box, kind) {
    if (box.dataset.kind === kind) return;
    box.dataset.kind = kind;
    box.replaceChildren(icon(kind));
  }

  // ---- Rows, reused by key so a refresh keeps scroll position and focus.
  function makeRow() {
    const li = el('li');
    const button = el('button', 'open dl-row');
    button.type = 'button';
    const meta = el('span', 'meta');
    meta.append(el('span', 'where'));
    const aside = el('span', 'aside');
    aside.append(el('span', 'when'), el('span', 'detail'));
    button.append(el('span', 'icon'), el('span', 'title'), meta, aside, el('span', 'chev'));
    button.addEventListener('click', () => open(li.url));
    li.append(button);
    return li;
  }
  function fillPr(li, row) {
    li.url = row.url;
    const b = li.firstChild;
    b.dataset.checks = row.checks;
    b.dataset.draft = String(row.draft);
    b.setAttribute('aria-label', row.label);
    setIcon(b.querySelector('.icon'), row.checks);
    set(b.querySelector('.title'), row.title);
    b.querySelector('.title').title = row.title;
    const meta = b.querySelector('.meta');
    set(meta.querySelector('.where'), row.meta);
    const want = row.badges.map(x => x.tone + ':' + x.label).join('|');
    if (meta.dataset.badges !== want) {
      meta.dataset.badges = want;
      for (const old of meta.querySelectorAll('.badge')) old.remove();
      for (const x of row.badges) { const badge = el('span', 'badge', x.label); badge.dataset.tone = x.tone; meta.append(badge); }
    }
    set(b.querySelector('.when'), row.when);
    b.querySelector('.when').title = row.whenLabel;
    set(b.querySelector('.detail'), '');
  }
  function fillRun(li, row) {
    li.url = row.url;
    const b = li.firstChild;
    b.dataset.state = row.state;
    b.setAttribute('aria-label', row.label);
    setIcon(b.querySelector('.icon'), row.state);
    set(b.querySelector('.title'), row.workflow + (row.title && row.title !== row.workflow ? ' · ' + row.title : ''));
    b.querySelector('.title').title = row.title;
    set(b.querySelector('.meta .where'), row.meta);
    const meta = b.querySelector('.meta');
    const want = row.attempt;
    if (meta.dataset.badges !== want) {
      meta.dataset.badges = want;
      for (const old of meta.querySelectorAll('.badge')) old.remove();
      if (want) meta.append(el('span', 'badge', want));
    }
    set(b.querySelector('.when'), row.when);
    set(b.querySelector('.detail'), row.state === 'failed' ? row.detail : row.phase);
  }
  function reconcile(list, rows, fill) {
    const existing = new Map([...list.children].map(node => [node.dataset.key, node]));
    rows.forEach((row, i) => {
      let node = existing.get(row.key);
      if (node) existing.delete(row.key); else { node = makeRow(); node.dataset.key = row.key; }
      fill(node, row);
      if (list.children[i] !== node) list.insertBefore(node, list.children[i] || null);
    });
    for (const node of existing.values()) node.remove();
  }

  function countTiles(items) {
    const list = $('counts');
    if (!prefs.counts) { list.replaceChildren(); return; }
    const existing = new Map([...list.children].map(node => [node.dataset.key, node]));
    const nodes = items.map(item => {
      let li = existing.get(item.key);
      if (!li) {
        li = el('li');
        li.dataset.key = item.key;
        const b = el('button', 'count-tile');
        b.type = 'button';
        b.append(el('span', 'what'), el('strong'));
        b.addEventListener('click', () => open(li.url));
        li.append(b);
      }
      li.url = item.url;
      const b = li.firstChild;
      set(b.querySelector('.what'), item.label);
      set(b.querySelector('strong'), item.value);
      b.dataset.note = item.note;
      b.title = item.note;
      b.setAttribute('aria-label', item.label + ': ' + item.value + (item.note ? '. ' + item.note : '') + '. Opens on GitHub.');
      return li;
    });
    if (nodes.some((n, i) => list.children[i] !== n) || list.children.length !== nodes.length) list.replaceChildren(...nodes);
  }

  // ---- Panes.
  const middle = window.matchMedia('(min-width:1000px) and (max-width:1599px)');
  function select(pane) {
    shown = pane;
    // In the middle width the review pane is always on screen, so its tab picks "Yours".
    const visible = middle.matches && pane === 'review' ? 'mine' : pane;
    $('main').dataset.show = visible;
    for (const tab of document.querySelectorAll('.tab')) tab.setAttribute('aria-pressed', String(tab.dataset.pane === visible));
  }

  function showWhole(which, text) {
    $('loading').hidden = which !== 'loading';
    $('unset').hidden = which !== 'unset';
    $('failed').hidden = which !== 'failed';
    $('stage').hidden = which !== '';
    $('main').dataset.state = which || 'ready';
    if (which === 'failed') set($('failedText'), text);
  }

  function chip(now) {
    const f = stopped ? {kind: 'stale', label: 'Stopped', short: 'Stopped', note: stopped} : M.freshness(data, now);
    const status = $('status');
    status.dataset.kind = f.kind;
    set($('statusText'), f.label);
    set($('statusShort'), f.short || '');
    status.title = f.note || '';
    $('statusRetry').hidden = f.kind !== 'stale' || f.label === 'Rate limited';
  }

  function offerOwners() {
    const options = M.offer(data?.owners);
    const key = JSON.stringify(options);
    if (!options.length || key === offered || !D.settings?.offer) return;
    offered = key;
    D.settings.offer('owners', options).catch(() => { offered = ''; });
  }

  function draw() {
    const now = Date.now();
    chip(now);
    if (!data) { showWhole('loading'); return; }
    if (!data.connected) { showWhole('unset'); return; }
    const pr = M.paneState(data.prs, now, M.MAX_AGE.prs);
    if (pr.kind === 'loading') { showWhole('loading'); return; }
    if (pr.kind === 'failed') { $('failedFix').hidden = pr.fix !== 'connection'; showWhole('failed', pr.error); return; }
    showWhole('');
    offerOwners();
    set($('server'), D.displayName(data.account?.login || ''));

    const rows = {
      review: M.reviewRows(data.prs.review, prefs, now),
      mine: M.mineRows(data.prs.mine, prefs, now),
      active: M.activeRows(data.runs.active, prefs, now),
      failed: M.failedRows(data.runs.failed, prefs, now),
    };

    // Header figures.
    const stats = $('stats');
    const want = M.stats(rows, {review: data.prs.reviewMore});
    const key = JSON.stringify(want);
    if (stats.dataset.key !== key) {
      stats.dataset.key = key;
      stats.replaceChildren(...want.map(s => { const span = el('span', '', s.text); if (s.tone) span.dataset.tone = s.tone; return span; }));
    }

    // Review requests: the count is the reading.
    set($('reviewCount'), M.countLabel(rows.review.length, data.prs.reviewMore));
    $('reviewPane').dataset.none = String(rows.review.length === 0);
    reconcile($('reviewList'), rows.review, fillPr);
    $('reviewEmpty').hidden = rows.review.length > 0;
    const note = data.prs.sso ? 'An organization needs this token authorized for single sign-on, so its pull requests are missing.' : pr.stale ? pr.note : '';
    set($('reviewNote'), note);
    $('reviewNote').hidden = !note;
    set($('tabReviewCount'), rows.review.length ? M.countLabel(rows.review.length, data.prs.reviewMore) : '');

    // Yours.
    reconcile($('mineList'), rows.mine, fillPr);
    $('mineEmpty').hidden = rows.mine.length > 0;
    set($('mineCount'), rows.mine.length ? M.countLabel(rows.mine.length, data.prs.mineMore) : '');
    const failing = rows.mine.filter(r => r.checks === 'fail').length;
    set($('tabMineCount'), failing ? String(failing) : '');

    // Actions.
    const runs = M.paneState(data.runs, now, M.MAX_AGE.runs);
    reconcile($('activeList'), rows.active, fillRun);
    reconcile($('failedList'), rows.failed, fillRun);
    $('activeHead').hidden = rows.active.length === 0;
    set($('failedHead'), 'Failed · last ' + ({6: '6 hours', 24: '24 hours', 72: '3 days', 168: '7 days'}[prefs.hours]));
    $('failedHead').hidden = rows.failed.length === 0;
    $('runsLoading').hidden = runs.kind !== 'loading';
    const nothing = runs.kind !== 'loading' && rows.active.length === 0 && rows.failed.length === 0;
    $('runsEmpty').hidden = !nothing;
    if (nothing) set($('runsEmpty'), runs.kind === 'failed' ? runs.error : data.runs.repos ? 'Nothing running, and nothing failed lately.' : 'No repositories to watch yet.');
    const runNote = runs.kind === 'ready' && runs.stale ? runs.note : runs.kind === 'ready' ? M.runsNote(data.runs) : '';
    set($('runsNote'), runNote);
    $('runsNote').hidden = !runNote;
    set($('actionsCount'), rows.active.length ? rows.active.length + ' running' : '');
    set($('tabActionsCount'), rows.active.length ? String(rows.active.length) : rows.failed.length ? '!' : '');
    countTiles(M.counts(data.counts, data.counts?.web));

    if (!chosen) { select(M.firstPane(prefs.first, rows)); chosen = true; }
  }

  // Where the chip has no room for its own Retry, the stale chip itself retries.
  $('status').addEventListener('click', event => {
    if ($('status').dataset.kind === 'stale' && !event.target.closest('button')) retry();
  });
  for (const tab of document.querySelectorAll('.tab')) tab.addEventListener('click', () => { chosen = true; select(tab.dataset.pane); });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings')) D.settings.open().catch(() => {});
  });
  middle.addEventListener('change', () => select(shown));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) watch(); });

  D.subscribe(state => {
    const next = M.settings(state.settings);
    const changed = JSON.stringify(next) !== JSON.stringify(prefs);
    prefs = next;
    if (changed) { if (next.first !== 'auto') { chosen = false; } watch(); }
    draw();
  });
  D.onData(({data: next, error}) => {
    if (next) data = next;
    stopped = error ? String(error) : '';
    draw();
  });
  if (D.settings?.onRefresh) D.settings.onRefresh(() => { offered = ''; watch(true); });

  watch();
  setInterval(watch, WATCH_EVERY);
  // Timers and ages move on even when nothing new arrives.
  setInterval(draw, 15000);
})();
