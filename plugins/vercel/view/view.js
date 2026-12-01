// Vercel view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads Vercel and emits {account, scopes, deployments,
// projects, domains}. This view filters them by its placement's teams and projects, draws
// each project's production as a Geist project card (with any build in progress and its live
// timer), deployments as Vercel's list, and opens a deployment in the browser when it's tapped.
(function () {
  const M = window.VercelModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);

  let data = null, stopped = '', prefs = M.settings(D.settings.values);
  const offered = {teams: '', projects: ''};

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  const html = markup => { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild; };
  const CHEVRON = '<svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>';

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

  // Every tappable row and card carries its link; one handler opens it, straight from the tap.
  function linkTo(el, url, label) {
    const button = el.matches('button') ? el : el.querySelector('button');
    button.dataset.link = url || '';
    button.disabled = !url;
    button.setAttribute('aria-label', label + (url ? ', opens in the browser' : ''));
  }

  const BRANCH = '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="4.5" cy="3.5" r="1.75"/><circle cx="4.5" cy="12.5" r="1.75"/><circle cx="11.5" cy="5" r="1.75"/><path d="M4.5 5.25v5.5M11.5 6.75c0 3-7 2.25-7 4"/></svg>';
  const COMMIT = '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.75"/><path d="M1 8h4.25M10.75 8H15"/></svg>';

  // ---- Deployments, as Vercel's list: the project and its environment, the status with how
  // long the build took (or has taken so far), the branch and commit, and when and who.
  const makeRow = () => html(`
    <li class="item"><button class="row" type="button">
      <span class="c-what"><b class="project"></b><span class="env"></span></span>
      <span class="c-state"><span class="st"><i class="dot"></i><span class="state-label"></span></span><span class="took"></span></span>
      <span class="c-src">
        <span class="src-line branch-line">${BRANCH}<span class="branch"></span></span>
        <span class="src-line commit-line">${COMMIT}<span class="sha"></span><span class="message"></span></span>
      </span>
      <span class="c-when"><span class="age"></span><span class="creator"></span></span>
      ${CHEVRON}
    </button></li>`);
  function fillRow(li, row) {
    li.dataset.tone = row.tone;
    li.dataset.target = row.target;
    li.dataset.active = String(row.active);
    set(li.querySelector('.state-label'), row.label);
    set(li.querySelector('.took'), row.duration || (row.active ? 'Waiting' : ''));
    set(li.querySelector('.project'), row.project);
    set(li.querySelector('.env'), row.targetLabel);
    set(li.querySelector('.branch'), row.branch);
    set(li.querySelector('.sha'), row.sha);
    set(li.querySelector('.message'), row.failed && row.error ? row.error : row.message);
    set(li.querySelector('.creator'), row.creator ? 'by ' + row.creator : '');
    set(li.querySelector('.age'), row.age);
    li.querySelector('.branch-line').hidden = !row.branch;
    linkTo(li, row.link, [row.project, row.targetLabel, row.label, row.duration, row.branch, row.age].filter(Boolean).join(', '));
  }

  // ---- Projects as Vercel's project cards: name and production domain, production's state,
  // its latest commit and branch, and any build in progress with its time so far.
  const makeCard = () => html(`
    <li class="item"><button class="card" type="button">
      <span class="card-head">
        <span class="avatar" aria-hidden="true"></span>
        <span class="ident"><b class="project"></b><span class="domain"></span></span>
        <span class="pstate"><i class="dot"></i><span class="state-label"></span></span>
      </span>
      <span class="commit">
        <span class="message"></span>
        <span class="meta"><span class="age"></span><span class="on">on</span>${BRANCH}<span class="branch"></span><span class="sha"></span></span>
      </span>
      <span class="build"><i class="dot"></i><span class="build-label"></span><span class="build-env"></span><span class="build-time"></span></span>
    </button></li>`);
  function fillCard(li, row, teams) {
    li.dataset.tone = row.tone;
    const b = row.building;
    li.dataset.building = b ? b.tone : '';
    set(li.querySelector('.avatar'), (row.name.match(/[a-z0-9]/i)?.[0] || '·').toUpperCase());
    set(li.querySelector('.project'), row.name);
    set(li.querySelector('.domain'), row.domain || (teams > 1 ? row.team : ''));
    set(li.querySelector('.state-label'), row.label);
    set(li.querySelector('.message'), row.message || (row.state ? '' : 'Nothing deployed to production yet'));
    set(li.querySelector('.age'), row.age);
    li.querySelector('.on').hidden = !(row.age && row.branch);
    li.querySelector('.meta .ico').style.display = row.branch ? '' : 'none';
    set(li.querySelector('.branch'), row.branch);
    set(li.querySelector('.sha'), row.sha);
    const build = li.querySelector('.build');
    build.hidden = !b;
    build.dataset.tone = b ? b.tone : '';
    if (b) {
      set(li.querySelector('.build-label'), b.label);
      set(li.querySelector('.build-env'), b.targetLabel);
      set(li.querySelector('.build-time'), b.duration || (b.state === 'BUILDING' ? '0s' : 'Waiting'));
    }
    linkTo(li, row.link, [row.name, row.domain, 'production ' + row.label, row.age, b ? b.label + ' ' + b.targetLabel + ' ' + b.duration : ''].filter(Boolean).join(', '));
  }

  const makeDomain = () => html('<li class="dl-row domain"><span class="name"></span><span class="problem"></span></li>');
  function fillDomain(li, row) {
    set(li.querySelector('.name'), row.name);
    set(li.querySelector('.problem'), row.problem);
  }

  // ---- Panes and states.
  function paneFailure(name, s) {
    const failed = $(name + 'Failed');
    failed.hidden = s.kind !== 'failed';
    if (s.kind === 'failed') {
      set($(name + 'FailedText'), s.error);
      failed.querySelector('[data-fix]').hidden = !s.auth;
    }
    $(name + 'Loading').hidden = s.kind !== 'loading';
    $(name + 'Scroll').hidden = s.kind !== 'ready';
  }

  const filtered = () => Boolean(prefs.teams || prefs.projects);

  function drawDeployments(rows, now) {
    const s = M.paneState(data.deployments, now, M.MAX_AGE.deployments);
    paneFailure('deployments', s);
    if (s.kind !== 'ready') return;
    $('main').dataset.building = String(rows.active.length > 0);
    reconcile($('now'), rows.active, makeRow, fillRow);
    reconcile($('recent'), rows.recent, makeRow, fillRow);
    const none = !rows.active.length && !rows.recent.length;
    $('table').hidden = none;
    $('deploymentsEmpty').hidden = !none;
    set($('deploymentsEmptyText'), filtered() ? 'No deployments for the teams and projects this placement shows.'
      : prefs.targets === 'production' ? 'No production deployments yet.' : 'No deployments yet.');
    set($('deploymentsCount'), prefs.targets === 'production' ? 'Production' : 'Production and preview');
  }

  function drawProjects(projects, domains, now) {
    const s = M.paneState(data.projects, now, M.MAX_AGE.projects);
    paneFailure('projects', s);
    if (s.kind !== 'ready') return;
    const teams = (data.scopes || []).filter(x => !prefs.teams || prefs.teams.includes(x.id)).length;
    reconcile($('projectList'), projects, makeCard, (li, row) => fillCard(li, row, teams));
    $('domains').hidden = !domains.length;
    reconcile($('domainList'), domains, makeDomain, fillDomain);
    $('projectsEmpty').hidden = projects.length > 0;
    set($('projectsEmptyText'), filtered() ? 'No projects match this placement’s teams and projects.' : 'No projects yet.');
    set($('projectsCount'), projects.length ? projects.length + (projects.length === 1 ? ' project' : ' projects') : '');
    $('main').dataset.projectBuilding = String(projects.some(p => p.building));
  }

  function drawHeader(now, stats) {
    set($('server'), data?.connected ? D.displayName(data.account?.name) || '' : '');
    const f = M.freshness(data, now);
    const status = $('status');
    status.dataset.kind = data?.connected === false ? 'loading' : f.kind;
    set($('statusText'), data?.connected === false ? 'Not set up' : f.label);
    set($('statusShort'), f.short || '');
    status.title = f.note;
    // A refused token is fixed in its connection, not by trying again.
    const action = $('statusRetry');
    action.hidden = f.kind !== 'stale';
    set(action, f.auth ? 'Check connection' : 'Retry');
    action.toggleAttribute('data-retry', !f.auth);
    action.toggleAttribute('data-fix', Boolean(f.auth));
    status.dataset.auth = String(Boolean(f.auth));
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

  // ---- Whole cards and rows only. Each pane's rows are sized so a whole number of them fills
  // its height, it snaps to them, and padding after the last lets the last page land whole too.
  // Measured again only when what's listed, the size, or the fonts change.
  const fits = {cards: '', rows: ''};
  function clearFit(scroll, prop) { scroll.style.removeProperty(prop); scroll.style.removeProperty('--tail'); scroll.style.removeProperty('height'); }
  // Room after the last card or row, so the last page can snap whole. The spacer is a grid item, after one gap.
  const tail = (scroll, px) => {
    const room = px - (parseFloat(getComputedStyle(scroll).rowGap) || 0);
    if (px > 0.5) scroll.style.setProperty('--tail', Math.max(0, room) + 'px'); else scroll.style.removeProperty('--tail');
  };
  function fitCards(sig) {
    const scroll = $('projectsScroll'), list = $('projectList'), items = [...list.children];
    if (!items.length || !scroll.clientHeight) { fits.cards = ''; return clearFit(scroll, '--card-h'); }
    const key = [sig, scroll.clientWidth, scroll.parentElement.clientHeight, $('domains').hidden].join('|');
    if (fits.cards === key) return;
    fits.cards = key;
    clearFit(scroll, '--card-h');
    // Whole pixels throughout: the pane's real height (clientHeight rounds), rows floored, and the
    // scroller cut to exactly n rows, so every border lands inside it and snapping stays exact.
    const H = scroll.getBoundingClientRect().height, gap = Math.round(parseFloat(getComputedStyle(list).rowGap) || 0);
    const natural = Math.max(...items.map(el => el.getBoundingClientRect().height));
    const n = Math.max(1, Math.floor((H + gap) / (natural + gap)));
    const rowH = Math.floor((H - (n - 1) * gap) / n);
    scroll.style.setProperty('--card-h', rowH + 'px');
    scroll.style.height = n * rowH + (n - 1) * gap + 'px';
    const cols = getComputedStyle(list).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
    const rows = Math.ceil(items.length / cols) + ($('domains').hidden ? 0 : 1);
    const pages = Math.ceil(rows / n);
    const content = rows * rowH + (rows - 1) * gap;
    tail(scroll, (pages - 1) * n * (rowH + gap) + n * rowH + (n - 1) * gap - content);
  }
  function fitRows(sig) {
    const scroll = $('deploymentsScroll'), table = $('table');
    const items = [...$('now').children, ...$('recent').children];
    if (!items.length || !scroll.clientHeight) { fits.rows = ''; return clearFit(scroll, '--row-h'); }
    const key = [sig, scroll.clientWidth, scroll.parentElement.clientHeight].join('|');
    if (fits.rows === key) return;
    fits.rows = key;
    clearFit(scroll, '--row-h');
    // Every page starts one border below the top (scroll-padding-top), so each shows n whole rows.
    const border = Math.round(parseFloat(getComputedStyle(table).borderTopWidth) || 0);
    const H = scroll.getBoundingClientRect().height - border;
    const natural = Math.max(...items.map(el => el.getBoundingClientRect().height));
    const n = Math.max(1, Math.floor(H / natural));
    const rowH = Math.floor(H / n);
    scroll.style.setProperty('--row-h', rowH + 'px');
    scroll.style.height = n * rowH + border + 'px';
    const pages = Math.ceil(items.length / n);
    tail(scroll, (pages - 1) * n * rowH + n * rowH + border - (items.length * rowH + 2 * border));
  }

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('stage').hidden = Boolean(id);
    $('main').dataset.state = id || 'ready';
  }

  function select(pane) {
    $('main').dataset.show = pane;
    draw();
    $('tabOverview').setAttribute('aria-pressed', String(pane === 'overview'));
    $('tabDeployments').setAttribute('aria-pressed', String(pane === 'deployments'));
  }

  // Offer the teams and projects found to this placement's settings, when they change.
  function offer() {
    if (!data?.scopes?.length || !D.settings.offer) return;
    const options = M.offers(data);
    for (const id of ['teams', 'projects']) {
      if (id === 'projects' && !data.projects?.at) continue;
      const key = JSON.stringify(options[id]);
      if (key === offered[id]) continue;
      offered[id] = key;
      D.settings.offer(id, options[id]).catch(() => { offered[id] = ''; });
    }
  }

  function draw() {
    const now = Date.now();
    if (stopped && !data) {
      drawHeader(now, []);
      set($('stoppedText'), stopped);
      return show('stopped');
    }
    if (!data) { drawHeader(now, []); return show('loading'); }
    if (!data.connected) { drawHeader(now, []); return show('unconnected'); }
    const d = M.paneState(data.deployments, now, M.MAX_AGE.deployments), p = M.paneState(data.projects, now, M.MAX_AGE.projects);
    const account = data.accountState?.error;
    // Nothing read yet and the account or both reads failed: one message for the widget.
    if ((d.kind === 'failed' && p.kind === 'failed') || (account && !data.accountState.at && d.kind === 'loading')) {
      drawHeader(now, []);
      const error = account && !data.accountState.at ? {message: account.message, auth: account.kind === 'auth'} : {message: d.error, auth: d.auth};
      set($('unavailableTitle'), error.auth ? 'Token refused' : 'Vercel is unavailable');
      set($('unavailableText'), error.message);
      const fix = $('unavailable').querySelector('[data-fix]'), again = $('unavailable').querySelector('[data-retry]');
      fix.hidden = !error.auth;
      // A refused token is fixed in its connection: that's the primary action then.
      fix.classList.toggle('primary', Boolean(error.auth));
      again.classList.toggle('primary', !error.auth);
      return show('unavailable');
    }
    show('');
    const scopes = data.scopes || [];
    const rows = M.deploymentRows(data.deployments?.items, {now, prefs, scopes});
    const projects = M.projectRows(data.projects?.items, data.deployments?.items, {now, prefs, scopes});
    const domains = M.domainRows(data.domains?.items, {prefs, scopes});
    drawHeader(now, data.deployments?.at || data.projects?.at ? M.stats(rows, projects) : []);
    set($('tabDeploymentsCount'), rows.active.length ? String(rows.active.length) : '');
    set($('tabOverviewCount'), projects.some(x => x.tone === 'error') || domains.length ? '!' : '');
    drawDeployments(rows, now);
    drawProjects(projects, domains, now);
    fitCards(projects.map(p => p.key + (p.building ? '+' : '') + p.tone + (p.message ? 'm' : '')).join());
    fitRows([...rows.active, ...rows.recent].map(r => r.key).join());
    // A small placement opens on the overview: builds and failures first, then production's health.
    offer();
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    draw();
  }

  // Vercel's light or dark theme: the placement's Appearance, else Dashledge's theme.
  let theme = null;
  function applyMode() {
    const mode = M.mode(prefs, theme);
    if (document.documentElement.dataset.mode !== mode) document.documentElement.dataset.mode = mode;
  }
  D.subscribe(state => { prefs = M.settings(state.settings); theme = state.theme || null; applyMode(); draw(); });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'deployments' in next) data = next;
    draw();
  });
  if (D.settings.onRefresh) D.settings.onRefresh(() => { offered.teams = offered.projects = ''; retry(); });

  window.addEventListener('resize', draw);
  $('status').addEventListener('click', event => {
    if ($('status').dataset.kind !== 'stale' || event.target.closest('button')) return;
    if ($('status').dataset.auth === 'true') D.settings.open(); else retry();
  });
  for (const tab of [$('tabOverview'), $('tabDeployments')]) tab.addEventListener('click', () => select(tab.dataset.pane));
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    // Straight from the tap: Dashledge opens a page only right after one.
    if (target.dataset.link) { D.openLink(target.dataset.link).catch(() => {}); return; }
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // A build's timer ticks every second; otherwise "5m ago" and "Updated" stay true each minute.
  setInterval(() => { if ($('main').dataset.building === 'true' || $('main').dataset.projectBuilding === 'true') draw(); }, 1000);
  setInterval(draw, 60 * 1000);

  // Rows are measured in Geist, at the pane's size: measure again when a font finishes loading
  // or a pane changes size (the scale arriving, a resize, the other pane shown).
  const refit = () => { fits.cards = fits.rows = ''; draw(); };
  document.fonts?.addEventListener?.('loadingdone', refit);
  document.fonts?.ready.then(refit);
  if (window.ResizeObserver) {
    let queued = false;
    const watch = new ResizeObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; refit(); });
    });
    // The panes, not the scrollers: the fit sets a scroller's height itself.
    for (const id of ['projectsPane', 'deploymentsPane']) watch.observe($(id));
  }
  draw();
})();
