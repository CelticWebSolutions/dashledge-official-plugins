// TrueNAS view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads TrueNAS and emits one object with a section per
// read; model.js turns it into rows, and this file draws them without rebuilding what
// didn't change, so a refresh every 15 seconds never scrolls or flickers.
(function () {
  const M = window.TrueNASModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);

  let data = null, stopped = '', prefs = M.settings(D.settings.values), shown = '', chosen = false;

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  const html = markup => { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild; };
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
  const width = ratio => ((ratio || 0) * 100).toFixed(1) + '%';

  // ---- Pools.
  const makePool = () => html(`
    <article class="pool dl-panel">
      <header class="pool-head"><h3 class="name"></h3><span class="badge"><span class="dot" aria-hidden="true"></span><span class="word"></span></span></header>
      <p class="value"><span class="dl-reading pct"></span><span class="dl-unit">% used</span></p>
      <span class="track"><i></i></span>
      <p class="space"><span class="amount"></span><span class="free"></span></p>
      <p class="scan"><span class="scan-bar"><i></i></span><span class="scan-text"></span></p>
      <p class="detail"></p>
    </article>`);
  function fillPool(card, row) {
    card.dataset.tone = row.tone;
    card.dataset.space = row.space;
    set(card.querySelector('.name'), row.name);
    set(card.querySelector('.word'), row.health);
    set(card.querySelector('.pct'), row.percent);
    card.querySelector('.track i').style.width = width(row.ratio);
    // Raw zpool figures (parity included) say so; usable space, the usual case, doesn't.
    set(card.querySelector('.amount'), (row.used && row.size ? row.used + ' of ' + row.size : row.size) + (row.raw ? ' raw' : ''));
    set(card.querySelector('.free'), row.free);
    const scan = card.querySelector('.scan');
    scan.dataset.tone = row.scan.tone;
    scan.dataset.active = String(row.scan.active);
    card.querySelector('.scan-bar').hidden = row.scan.progress === null;
    card.querySelector('.scan-bar i').style.width = width(row.scan.progress);
    set(card.querySelector('.scan-text'), row.scan.text);
    set(card.querySelector('.detail'), row.detail);
    card.setAttribute('aria-label', [row.name, row.health, row.percent + '% used', row.free, row.scan.text].filter(Boolean).join(', '));
  }

  // ---- Alerts.
  const makeAlert = () => html('<li class="dl-row alert"><span class="level"></span><span class="text"><span class="ours"></span><span class="body"></span></span><span class="age"></span></li>');
  function fillAlert(li, row) {
    li.dataset.tone = row.tone;
    set(li.querySelector('.level'), row.level);
    set(li.querySelector('.ours'), row.note);
    set(li.querySelector('.body'), row.text);
    set(li.querySelector('.age'), row.age);
  }

  // ---- Disks, apps and tasks.
  const makeDisk = () => html('<li class="dl-row disk"><span class="dname"><b></b><span class="where"></span></span><span class="temp"><span class="t"></span><span class="u"></span></span></li>');
  function fillDisk(li, row) {
    li.dataset.tone = row.tone;
    set(li.querySelector('b'), row.name);
    set(li.querySelector('.where'), [row.pool, row.model].filter(Boolean).join(' · '));
    set(li.querySelector('.t'), row.value);
    set(li.querySelector('.u'), row.celsius === null ? '' : row.unit);
    li.setAttribute('aria-label', row.name + ', ' + (row.celsius === null ? 'no temperature' : row.value + ' ' + row.unit) + (row.tone === 'hot' ? ', hot' : ''));
  }
  const makeApp = () => html('<li class="dl-row app"><span class="dot" aria-hidden="true"></span><span class="aname"></span><span class="astate"></span></li>');
  function fillApp(li, row) {
    li.dataset.tone = row.tone;
    set(li.querySelector('.aname'), row.name);
    set(li.querySelector('.astate'), row.label + (row.upgrade ? ' · update' : ''));
  }
  const makeTask = () => html('<li class="dl-row task"><span class="tname"><b></b><span class="kind"></span></span><span class="terr"></span></li>');
  function fillTask(li, row) {
    set(li.querySelector('b'), row.name);
    set(li.querySelector('.kind'), [row.kind, row.age].filter(Boolean).join(' · '));
    set(li.querySelector('.terr'), row.error || 'Failed');
  }

  // ---- Panels and states.
  function paneFailure(name, s) {
    const failed = $(name + 'Failed');
    failed.hidden = s.kind !== 'failed' && s.kind !== 'missing';
    if (!failed.hidden) {
      set($(name + 'FailedText'), s.error);
      failed.querySelector('[data-fix]').hidden = !s.auth;
    }
    $(name + 'Loading').hidden = s.kind !== 'loading';
  }
  const staleNote = s => (s.kind === 'ready' && s.stale ? s.note : '');

  function drawPools(now) {
    const s = M.paneState(data.pools, now, M.MAX_AGE.pools);
    paneFailure('pools', s);
    const space = M.paneState(data.space, now, M.MAX_AGE.space).kind === 'ready' ? data.space.values : {};
    const rows = s.kind === 'ready' ? M.poolRows(data.pools.items, now, space) : [];
    $('poolList').hidden = s.kind !== 'ready' || !rows.length;
    $('poolsEmpty').hidden = s.kind !== 'ready' || rows.length > 0;
    $('main').dataset.pools = String(Math.min(rows.length, 4));
    set($('poolsNote'), staleNote(s) || (rows.length > 1 ? rows.length + ' pools' : ''));
    if (s.kind === 'ready') reconcile($('poolList'), rows, makePool, fillPool);
    return rows;
  }

  function drawAlerts(now) {
    const s = M.paneState(data.alerts, now, M.MAX_AGE.alerts);
    paneFailure('alerts', s);
    $('alertBody').hidden = s.kind !== 'ready';
    const sum = M.alertSummary(s.kind === 'ready' ? data.alerts.items : [], now);
    set($('critical'), String(sum.critical));
    set($('warning'), String(sum.warning));
    set($('info'), String(sum.info));
    $('tallies').dataset.critical = String(sum.critical > 0);
    $('tallies').dataset.warning = String(sum.warning > 0);
    $('alertList').hidden = !sum.total;
    $('alertsCalm').hidden = s.kind !== 'ready' || sum.total > 0;
    set($('alertsNote'), staleNote(s) || (sum.latest ? 'Latest ' + sum.latest.age : ''));
    if (s.kind === 'ready') reconcile($('alertList'), sum.rows, makeAlert, fillAlert);
    return s.kind === 'ready' ? sum : null;
  }

  // A secondary list: its rows, or a quiet line saying why there are none.
  function quiet(id, s, empty, hasRows) {
    const text = hasRows ? '' : s.kind === 'loading' ? 'Loading…' : s.kind === 'missing' ? 'Not available on this TrueNAS.' : s.kind === 'failed' ? s.error : empty;
    set($(id), text || '');
    $(id).hidden = !text;
  }

  function drawMachine(now) {
    const sys = M.paneState(data.system, now, M.MAX_AGE.system), us = M.paneState(data.usage, now, M.MAX_AGE.usage);
    const u = M.usage(us.kind === 'ready' ? data.usage : null, data.system);
    set($('cpu'), u.cpu);
    set($('mem'), u.memory);
    $('cpuBar').style.width = width(u.cpuRatio);
    $('memBar').style.width = width(u.memoryRatio);
    $('cpuGauge').dataset.state = u.cpuRatio === null ? 'idle' : 'ready';
    $('memGauge').dataset.state = u.memoryRatio === null ? 'idle' : 'ready';
    set($('cpuSub'), us.kind === 'ready' || us.kind === 'loading' ? u.cores : us.kind === 'missing' ? 'Not reported' : 'Unavailable');
    set($('memSub'), u.memoryText);
    set($('machineNote'), staleNote(us) || staleNote(sys) || (data.system?.model || ''));

    const ds = M.paneState(data.disks, now, M.MAX_AGE.disks), ts = M.paneState(data.temps, now, M.MAX_AGE.temps);
    const disks = M.diskRows(ds.kind === 'ready' ? data.disks.items : [], ts.kind === 'ready' ? data.temps.values : {}, prefs);
    $('diskList').hidden = !disks.length;
    quiet('disksQuiet', ts.kind === 'ready' ? ds : ts, 'No disks reported.', disks.length > 0);
    const hot = disks.filter(d => d.tone === 'hot').length;
    set($('disksNote'), hot ? hot + ' hot' : disks.length ? disks.length + ' disks' : '');
    $('disksNote').dataset.tone = hot ? 'hot' : '';
    reconcile($('diskList'), disks, makeDisk, fillDisk);
    return hot;
  }

  function drawJobs(now) {
    const as = M.paneState(data.apps, now, M.MAX_AGE.apps);
    const apps = M.appSummary(as.kind === 'ready' ? data.apps.items : []);
    const tally = [apps.running + ' running', apps.stopped + ' stopped', apps.crashed ? apps.crashed + ' crashed' : '', apps.upgrades ? apps.upgrades + ' to update' : '']
      .filter(Boolean).join(' · ');
    set($('appTally'), as.kind === 'ready' && apps.total ? tally : '');
    $('appTally').dataset.tone = apps.crashed ? 'danger' : '';
    $('appList').hidden = !apps.total;
    quiet('appsQuiet', as, 'No apps installed.', apps.total > 0);
    set($('appsNote'), staleNote(as) || (apps.total ? String(apps.total) : ''));
    reconcile($('appList'), apps.rows, makeApp, fillApp);

    const ts = M.paneState(data.tasks, now, M.MAX_AGE.tasks);
    const tasks = M.taskSummary(ts.kind === 'ready' ? data.tasks.items : [], now);
    const tt = $('taskTally');
    set(tt, ts.kind === 'ready' ? (staleNote(ts) ? tasks.text + ' · ' + staleNote(ts) : tasks.text)
      : ts.kind === 'loading' ? 'Loading…' : ts.kind === 'missing' ? 'Not available on this TrueNAS.' : ts.error);
    tt.dataset.tone = tasks.failed.length ? 'danger' : ts.kind === 'ready' && tasks.total ? 'ok' : '';
    $('taskList').hidden = !tasks.failed.length;
    reconcile($('taskList'), tasks.failed, makeTask, fillTask);
    return {crashed: apps.crashed, failed: tasks.failed.length};
  }

  function drawHeader(now, pools, alerts) {
    set($('server'), data ? D.displayName(data.system?.hostname) || '' : '');
    set($('systemLine'), data ? M.systemLine(data.system, now) : '');
    const f = M.freshness(data, now, stopped);
    const status = $('status');
    status.dataset.kind = data?.connected === false && !stopped ? 'loading' : f.kind;
    set($('statusText'), data?.connected === false && !stopped ? 'Not set up' : f.label);
    set($('statusShort'), f.short || '');
    status.title = f.note;
    // Stopped: the notice or the stopped panel carries Retry, so the chip doesn't repeat it.
    $('statusRetry').hidden = f.kind !== 'stale';
    // A stopped connector says why where it's always seen, over the last data it sent.
    const notice = f.kind === 'stopped' && Boolean(data);
    $('notice').hidden = !notice;
    set($('noticeText'), notice ? f.note : '');
    const stats = [];
    if (pools) { const v = M.poolVerdict(pools); stats.push({text: v.text, tone: v.tone === 'ok' ? '' : v.tone}); }
    if (alerts) {
      if (alerts.critical) stats.push({text: alerts.critical + ' critical', tone: 'danger'});
      if (alerts.warning) stats.push({text: alerts.warning + (alerts.warning === 1 ? ' warning' : ' warnings'), tone: 'warning'});
      if (!alerts.critical && !alerts.warning) stats.push({text: 'No alerts', tone: ''});
    }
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
    $('tabStorage').setAttribute('aria-pressed', String(pane === 'storage'));
    $('tabSystem').setAttribute('aria-pressed', String(pane === 'system'));
  }

  function draw() {
    const now = Date.now();
    if (stopped && !data) {
      drawHeader(now);
      set($('stoppedText'), 'The TrueNAS connector stopped: ' + stopped);
      return show('stopped');
    }
    const o = M.overall(data, now);
    if (o.kind !== 'ready') {
      drawHeader(now);
      if (o.kind === 'noapi' || o.kind === 'unavailable') set($('unavailableText'), o.text);
      return show(o.kind === 'noapi' ? 'unavailable' : o.kind);
    }
    show('');
    const pools = drawPools(now);
    const alerts = drawAlerts(now);
    const hot = drawMachine(now);
    const jobs = drawJobs(now);
    drawHeader(now, data.pools?.at ? pools : null, alerts);
    // The tabs carry a count of what needs a look on the side that isn't shown.
    const storageIssues = pools.filter(r => r.tone !== 'ok').length + (alerts ? alerts.critical + alerts.warning : 0);
    set($('tabStorageCount'), storageIssues ? String(storageIssues) : '');
    const systemIssues = hot + jobs.crashed + jobs.failed;
    set($('tabSystemCount'), systemIssues ? String(systemIssues) : '');
    if (!chosen) select(prefs.first);
    else if (!shown) select('storage');
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    draw();
  }

  D.subscribe(state => {
    const next = M.settings(state.settings);
    if (next.first !== prefs.first) chosen = false;
    prefs = next;
    draw();
  });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'pools' in next) data = next;
    draw();
  });

  window.addEventListener('resize', draw);
  // Where the chip has no room for its own Retry, the stale chip itself retries.
  $('status').addEventListener('click', event => {
    const kind = $('status').dataset.kind;
    if ((kind === 'stale' || kind === 'stopped') && !event.target.closest('button')) retry();
  });
  for (const tab of [$('tabStorage'), $('tabSystem')]) tab.addEventListener('click', () => { chosen = true; select(tab.dataset.pane); });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // Keep the uptime and "Updated 5 min ago" true while nothing new arrives.
  setInterval(draw, 30 * 1000);

  draw();
})();
