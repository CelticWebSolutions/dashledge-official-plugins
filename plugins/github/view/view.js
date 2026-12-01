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

  // ---- Icons: Octicons (MIT, github.com/primer/octicons) at 16 px, and a drawn ring for a
  // run that's queued or going, as GitHub Actions shows it.
  const OCTICONS = {
    pr: ['M1.5 3.25a2.25 2.25 0 1 1 3 2.122v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.25 2.25 0 0 1 1.5 3.25Zm5.677-.177L9.573.677A.25.25 0 0 1 10 .854V2.5h1A2.5 2.5 0 0 1 13.5 5v5.628a2.251 2.251 0 1 1-1.5 0V5a1 1 0 0 0-1-1h-1v1.646a.25.25 0 0 1-.427.177L7.177 3.427a.25.25 0 0 1 0-.354ZM3.75 2.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm0 9.5a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm8.25.75a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Z'],
    draft: ['M3.25 1A2.25 2.25 0 0 1 4 5.372v5.256a2.251 2.251 0 1 1-1.5 0V5.372A2.251 2.251 0 0 1 3.25 1Zm9.5 14a2.25 2.25 0 1 1 0-4.5 2.25 2.25 0 0 1 0 4.5ZM2.5 3.25a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0ZM3.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Zm9.5 0a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5ZM14 7.5a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0Zm0-4.25a1.25 1.25 0 1 1-2.5 0 1.25 1.25 0 0 1 2.5 0Z'],
    pass: ['M13.78 4.22a.75.75 0 0 1 0 1.06l-7.25 7.25a.75.75 0 0 1-1.06 0L2.22 9.28a.751.751 0 0 1 .018-1.042.751.751 0 0 1 1.042-.018L6 10.94l6.72-6.72a.75.75 0 0 1 1.06 0Z'],
    fail: ['M3.72 3.72a.75.75 0 0 1 1.06 0L8 6.94l3.22-3.22a.749.749 0 0 1 1.275.326.749.749 0 0 1-.215.734L9.06 8l3.22 3.22a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215L8 9.06l-3.22 3.22a.751.751 0 0 1-1.042-.018.751.751 0 0 1-.018-1.042L6.94 8 3.72 4.78a.75.75 0 0 1 0-1.06Z'],
    pending: ['M8 4a4 4 0 1 1 0 8 4 4 0 0 1 0-8Z'],
    failed: ['M2.343 13.657A8 8 0 1 1 13.658 2.343 8 8 0 0 1 2.343 13.657ZM6.03 4.97a.751.751 0 0 0-1.042.018.751.751 0 0 0-.018 1.042L6.94 8 4.97 9.97a.749.749 0 0 0 .326 1.275.749.749 0 0 0 .734-.215L8 9.06l1.97 1.97a.749.749 0 0 0 1.275-.326.749.749 0 0 0-.215-.734L9.06 8l1.97-1.97a.749.749 0 0 0-.326-1.275.749.749 0 0 0-.734.215L8 6.94Z'],
    issue: ['M8 9.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z', 'M8 0a8 8 0 1 1 0 16A8 8 0 0 1 8 0ZM1.5 8a6.5 6.5 0 1 0 13 0 6.5 6.5 0 0 0-13 0Z'],
    bell: ['M8 16a2 2 0 0 0 1.985-1.75c.017-.137-.097-.25-.235-.25h-3.5c-.138 0-.252.113-.235.25A2 2 0 0 0 8 16ZM3 5a5 5 0 0 1 10 0v2.947c0 .05.015.098.042.139l1.703 2.555A1.519 1.519 0 0 1 13.482 13H2.518a1.516 1.516 0 0 1-1.263-2.36l1.703-2.554A.255.255 0 0 0 3 7.947Zm5-3.5A3.5 3.5 0 0 0 4.5 5v2.947c0 .346-.102.683-.294.97l-1.703 2.556a.017.017 0 0 0-.003.01l.001.006c0 .002.002.004.004.006l.006.004.007.001h10.964l.007-.001.006-.004.004-.006.001-.007a.017.017 0 0 0-.003-.01l-1.703-2.554a1.745 1.745 0 0 1-.294-.97V5A3.5 3.5 0 0 0 8 1.5Z'],
    branch: ['M9.5 3.25a2.25 2.25 0 1 1 3 2.122V6A2.5 2.5 0 0 1 10 8.5H6a1 1 0 0 0-1 1v1.128a2.251 2.251 0 1 1-1.5 0V5.372a2.25 2.25 0 1 1 1.5 0v1.836A2.493 2.493 0 0 1 6 7h4a1 1 0 0 0 1-1v-.628A2.25 2.25 0 0 1 9.5 3.25Zm-6 0a.75.75 0 1 0 1.5 0 .75.75 0 0 0-1.5 0Zm8.25-.75a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5ZM4.25 12a.75.75 0 1 0 0 1.5.75.75 0 0 0 0-1.5Z'],
  };
  function icon(kind) {
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('aria-hidden', 'true');
    if (kind === 'running' || kind === 'queued') {
      // A hollow ring; a running one carries a turning arc.
      const ring = document.createElementNS(SVG, 'circle');
      ring.setAttribute('cx', '8'); ring.setAttribute('cy', '8'); ring.setAttribute('r', '6.25');
      ring.setAttribute('class', 'ring');
      svg.append(ring);
      if (kind === 'running') {
        const arc = document.createElementNS(SVG, 'path');
        arc.setAttribute('d', 'M8 1.75a6.25 6.25 0 0 1 6.25 6.25');
        arc.setAttribute('class', 'arc');
        svg.append(arc);
      } else {
        const dot = document.createElementNS(SVG, 'circle');
        dot.setAttribute('cx', '8'); dot.setAttribute('cy', '8'); dot.setAttribute('r', '2.5');
        dot.setAttribute('class', 'fill');
        svg.append(dot);
      }
      return svg;
    }
    for (const d of OCTICONS[kind] || OCTICONS.pending) {
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', d);
      path.setAttribute('class', 'fill');
      svg.append(path);
    }
    return svg;
  }
  function setIcon(box, kind) {
    if (box.dataset.kind === kind) return;
    box.dataset.kind = kind;
    box.replaceChildren(icon(kind));
  }

  // ---- Rows, reused by key so a refresh keeps scroll position and focus. Laid out like
  // GitHub's own lists: a state icon, the title (with a pull request's checks after it), a
  // muted line under it, and the time on the right.
  function makeRow() {
    const li = el('li');
    const button = el('button', 'open dl-row');
    button.type = 'button';
    const head = el('span', 'head');
    head.append(el('span', 'title'), el('span', 'checks'));
    const meta = el('span', 'meta');
    meta.append(el('span', 'where'), el('span', 'branch'), el('span', 'actor'));
    const aside = el('span', 'aside');
    aside.append(el('span', 'when'), el('span', 'detail'));
    button.append(el('span', 'icon'), head, meta, aside);
    button.addEventListener('click', () => open(li.url));
    li.append(button);
    return li;
  }
  function badgesInto(meta, list) {
    const want = list.map(x => x.tone + ':' + x.label).join('|');
    if (meta.dataset.badges === want) return;
    meta.dataset.badges = want;
    for (const old of meta.querySelectorAll('.badge')) old.remove();
    for (const x of list) {
      // Draft is GitHub's grey state label; the rest are outlined labels in their colour.
      const badge = el('span', x.label === 'Draft' ? 'badge state' : 'badge', x.label);
      badge.dataset.tone = x.tone;
      meta.append(badge);
    }
  }
  function fillPr(li, row) {
    li.url = row.url;
    const b = li.firstChild;
    b.dataset.checks = row.checks;
    b.dataset.draft = String(row.draft);
    b.setAttribute('aria-label', row.label);
    setIcon(b.querySelector('.icon'), row.draft ? 'draft' : 'pr');
    const title = b.querySelector('.title');
    set(title, row.title);
    title.title = row.title;
    const checks = b.querySelector('.checks');
    if (row.checks === 'none') { checks.replaceChildren(); checks.dataset.kind = ''; } else setIcon(checks, row.checks);
    checks.title = row.checksLabel;
    const meta = b.querySelector('.meta');
    set(meta.querySelector('.where'), row.meta);
    badgesInto(meta, row.badges);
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
    const title = b.querySelector('.title');
    set(title, row.workflow + (row.title && row.title !== row.workflow ? ' · ' + row.title : ''));
    title.title = row.title;
    const meta = b.querySelector('.meta');
    set(meta.querySelector('.where'), row.repo);
    // The branch in GitHub's branch-name style, then who started it.
    set(meta.querySelector('.branch'), row.branch);
    set(meta.querySelector('.actor'), row.actor);
    badgesInto(meta, row.attempt ? [{tone: 'muted', label: row.attempt}] : []);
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
        const glyph = el('span', 'glyph');
        glyph.append(icon(item.key.startsWith('assigned') ? 'issue' : 'bell'));
        b.append(glyph, el('span', 'what'), el('strong'));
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
    const windowLabel = {6: '6 h', 24: '24 h', 72: '3 days', 168: '7 days'}[prefs.hours];
    set($('actionsFailed'), rows.failed.length ? rows.failed.length + ' failed · ' + windowLabel : '');
    $('actionsFailed').title = rows.failed.length ? 'Failed in the last ' + ({6: '6 hours', 24: '24 hours', 72: '3 days', 168: '7 days'}[prefs.hours]) : '';
    set($('tabActionsCount'), rows.active.length ? String(rows.active.length) : rows.failed.length ? '!' : '');
    countTiles(M.counts(data.counts, data.counts?.web));

    if (!chosen) { select(M.firstPane(prefs.first, rows)); chosen = true; }
    fitAll();
  }

  // ---- Whole rows only. Each list's rows are sized so a whole number of them fills its
  // height, it snaps to them, and room after the last row lets the last page land whole too.
  // Measured again only when what's listed, the size or the fonts change.
  const LISTS = [
    {scroll: () => $('reviewList'), items: () => [...$('reviewList').children]},
    {scroll: () => $('mineList'), items: () => [...$('mineList').children]},
    {scroll: () => $('runs'), items: () => [...$('activeList').children, ...$('failedList').children]},
  ];
  const fitted = new Map();
  function clearFit(scroll) {
    scroll.style.removeProperty('--row-h');
    scroll.style.removeProperty('height');
    scroll.style.removeProperty('--tail');
  }
  function fit(list) {
    const scroll = list.scroll(), items = list.items();
    if (!items.length) { fitted.delete(scroll); clearFit(scroll); return; }
    const key = [items.map(li => li.dataset.key + ':' + li.textContent.length).join(), scroll.parentElement.clientWidth, scroll.parentElement.clientHeight].join('|');
    if (fitted.get(scroll) === key) return;
    clearFit(scroll);
    const H = Math.floor(scroll.getBoundingClientRect().height);
    if (H < 1) { fitted.delete(scroll); return; }
    fitted.set(scroll, key);
    const natural = Math.ceil(Math.max(...items.map(li => li.getBoundingClientRect().height)));
    const n = Math.max(1, Math.floor(H / natural));
    const rowH = Math.floor(H / n);
    scroll.style.setProperty('--row-h', rowH + 'px');
    scroll.style.height = n * rowH + 'px';
    const pages = Math.ceil(items.length / n);
    const room = pages * n * rowH - items.length * rowH;
    if (room > 0) scroll.style.setProperty('--tail', room + 'px');
  }
  function fitAll() { if ($('main').dataset.state === 'ready') for (const list of LISTS) fit(list); }
  const refit = () => { fitted.clear(); fitAll(); };
  document.fonts?.addEventListener?.('loadingdone', refit);
  document.fonts?.ready.then(refit);
  if (window.ResizeObserver) {
    let queued = false;
    const observer = new ResizeObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; refit(); });
    });
    // The panes, not the lists: the fit sets a list's height itself.
    for (const id of ['reviewPane', 'minePane', 'actionsPane']) observer.observe($(id));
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
    document.documentElement.dataset.mode = M.mode(next, state.theme);
    // Appearance only redraws: it changes nothing the connector reads.
    const {appearance: a, ...was} = prefs, {appearance: b, ...now} = next;
    const changed = JSON.stringify(now) !== JSON.stringify(was);
    const rewatch = JSON.stringify(M.watched(next)) !== JSON.stringify(M.watched(prefs));
    prefs = next;
    if (changed && next.first !== 'auto') chosen = false;
    if (rewatch) watch();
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
