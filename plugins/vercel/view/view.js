// Vercel view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads Vercel and emits {account, scopes, deployments,
// projects, domains}. This view filters them by its placement's teams and projects, draws
// what's building as cards with a live timer, recent deployments and projects as rows, and
// opens a row's deployment in the browser when it's tapped.
(function () {
  const M = window.VercelModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);

  let data = null, stopped = '', prefs = M.settings(D.settings.values), chosen = false;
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

  // ---- Building now: one card per deployment that builds or waits, its time so far as the reading.
  const makeCard = () => html(`
    <button class="card" type="button">
      <span class="card-top"><span class="badge"><i class="dot"></i><span class="state-label"></span></span><span class="target"></span></span>
      <span class="reading"></span>
      <span class="project"></span>
      <span class="message"></span>
      <span class="foot"><span class="branch"></span><span class="creator"></span></span>
    </button>`);
  function fillCard(card, row) {
    card.dataset.tone = row.tone;
    card.dataset.target = row.target;
    set(card.querySelector('.state-label'), row.label);
    set(card.querySelector('.target'), row.targetLabel);
    set(card.querySelector('.reading'), row.duration || (row.state === 'BUILDING' ? '0s' : 'Waiting'));
    set(card.querySelector('.project'), row.project);
    set(card.querySelector('.message'), row.message);
    set(card.querySelector('.branch'), row.branch);
    set(card.querySelector('.creator'), row.creator ? 'by ' + row.creator : '');
    linkTo(card, row.link, [row.project, row.label, row.targetLabel, row.duration].filter(Boolean).join(', '));
  }

  // ---- Recent deployments.
  const makeRow = () => html(`
    <li class="item"><button class="dl-row row" type="button">
      <span class="state"><i class="dot"></i><span class="state-label"></span></span>
      <span class="what">
        <span class="line"><b class="project"></b><span class="target"></span><span class="branch"></span></span>
        <span class="message"></span>
      </span>
      <span class="who"><span class="creator"></span></span>
      <span class="when"><span class="age"></span><span class="took"></span></span>
      ${CHEVRON}
    </button></li>`);
  function fillRow(li, row) {
    li.dataset.tone = row.tone;
    li.dataset.target = row.target;
    set(li.querySelector('.state-label'), row.label);
    set(li.querySelector('.project'), row.project);
    set(li.querySelector('.target'), row.targetLabel);
    set(li.querySelector('.branch'), row.branch);
    set(li.querySelector('.message'), row.failed && row.error ? row.error : row.message);
    set(li.querySelector('.creator'), row.creator);
    set(li.querySelector('.age'), row.age);
    set(li.querySelector('.took'), row.duration);
    linkTo(li, row.link, [row.project, row.label, row.targetLabel, row.branch, row.age].filter(Boolean).join(', '));
  }

  // ---- Projects and their production state.
  const makeProject = () => html(`
    <li class="item"><button class="dl-row row project-row" type="button">
      <span class="state"><i class="dot"></i><span class="state-label"></span></span>
      <span class="what"><span class="line"><b class="project"></b><span class="team"></span></span><span class="message"></span></span>
      <span class="when"><span class="age"></span></span>
      ${CHEVRON}
    </button></li>`);
  function fillProject(li, row, teams) {
    li.dataset.tone = row.tone;
    set(li.querySelector('.state-label'), row.label);
    set(li.querySelector('.project'), row.name);
    set(li.querySelector('.team'), teams > 1 ? row.team : '');
    set(li.querySelector('.message'), row.detail);
    set(li.querySelector('.age'), row.age);
    linkTo(li, row.link, [row.name, 'production ' + row.label, row.age].filter(Boolean).join(', '));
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
    $('now').style.setProperty('--cols', String(Math.min(Math.max(rows.active.length, 1), 3)));
    reconcile($('now'), rows.active, makeCard, fillCard);
    reconcile($('recent'), rows.recent, makeRow, fillRow);
    const none = !rows.active.length && !rows.recent.length;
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
    reconcile($('projectList'), projects, makeProject, (li, row) => fillProject(li, row, teams));
    $('domains').hidden = !domains.length;
    reconcile($('domainList'), domains, makeDomain, fillDomain);
    $('projectsEmpty').hidden = projects.length > 0;
    set($('projectsEmptyText'), filtered() ? 'No projects match this placement’s teams and projects.' : 'No projects yet.');
    set($('projectsCount'), projects.length ? projects.length + (projects.length === 1 ? ' project' : ' projects') : '');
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

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('stage').hidden = Boolean(id);
    $('main').dataset.state = id || 'ready';
  }

  function select(pane) {
    $('main').dataset.show = pane;
    $('tabDeployments').setAttribute('aria-pressed', String(pane === 'deployments'));
    $('tabProjects').setAttribute('aria-pressed', String(pane === 'projects'));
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
      set($('stoppedText'), 'The Vercel connector stopped: ' + stopped);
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
      set($('unavailableText'), error.message);
      $('unavailable').querySelector('[data-fix]').hidden = !error.auth;
      return show('unavailable');
    }
    show('');
    const scopes = data.scopes || [];
    const rows = M.deploymentRows(data.deployments?.items, {now, prefs, scopes});
    const projects = M.projectRows(data.projects?.items, data.deployments?.items, {now, prefs, scopes});
    const domains = M.domainRows(data.domains?.items, {prefs, scopes});
    drawHeader(now, data.deployments?.at || data.projects?.at ? M.stats(rows, projects) : []);
    set($('tabDeploymentsCount'), rows.active.length ? String(rows.active.length) : '');
    set($('tabProjectsCount'), projects.some(x => x.tone === 'error') || domains.length ? '!' : '');
    drawDeployments(rows, now);
    drawProjects(projects, domains, now);
    // A small placement opens on deployments, or on projects when one is failing and nothing builds.
    if (!chosen && data.deployments?.at && data.projects?.at) {
      select(!rows.active.length && projects.some(x => x.tone === 'error') ? 'projects' : 'deployments');
      chosen = true;
    }
    offer();
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    draw();
  }

  D.subscribe(state => { prefs = M.settings(state.settings); draw(); });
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
  for (const tab of [$('tabDeployments'), $('tabProjects')]) tab.addEventListener('click', () => { chosen = true; select(tab.dataset.pane); });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    // Straight from the tap: Dashledge opens a page only right after one.
    if (target.dataset.link) { D.openLink(target.dataset.link).catch(() => {}); return; }
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // A build's timer ticks every second; otherwise "5m ago" and "Updated" stay true each minute.
  setInterval(() => { if ($('main').dataset.building === 'true') draw(); }, 1000);
  setInterval(draw, 60 * 1000);

  draw();
})();
