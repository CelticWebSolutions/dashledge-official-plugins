// Synology DSM view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads DSM and emits {connected, problem, server, system,
// load, storage, update}; this view draws storage first, then load, then the drives.
(function () {
  const M = window.SynologyModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);

  let data = null, stopped = '', prefs = M.settings(D.settings.values);

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  const html = markup => { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild; };

  // Keyed reuse, so a refresh every few seconds never rebuilds a row or loses the scroll.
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

  // ---- Volumes.
  const makeVolume = () => html(`
    <li class="volume">
      <p class="head"><span class="name"></span><span class="kind"></span></p>
      <span class="pill"></span>
      <p class="reading"><span class="dl-reading"><span class="pct"></span><span class="dl-unit">%</span></span><span class="used">used</span></p>
      <span class="bar"><i></i></span>
      <p class="sub"><span class="amount"></span><span class="free"></span></p>
    </li>`);
  function fillVolume(el, row) {
    el.dataset.tone = row.tone;
    el.dataset.fill = row.fill;
    set(el.querySelector('.name'), row.name);
    set(el.querySelector('.kind'), [row.description, row.kind].filter(Boolean).join(' · '));
    const pill = el.querySelector('.pill');
    pill.dataset.tone = row.statusTone;
    set(pill, row.status);
    set(el.querySelector('.pct'), row.reading);
    el.querySelector('.bar i').style.width = (row.percent || 0).toFixed(1) + '%';
    set(el.querySelector('.amount'), row.amount);
    set(el.querySelector('.free'), row.free);
    el.setAttribute('aria-label', [row.name, row.reading + ' % used', row.free, row.status].filter(Boolean).join(', '));
  }

  // ---- Drives.
  const makeDisk = () => html(`
    <li class="dl-row disk">
      <span class="who"><b></b><span></span></span>
      <span class="temp"></span>
      <span class="pill"></span>
    </li>`);
  function fillDisk(el, row) {
    set(el.querySelector('.who b'), row.name);
    set(el.querySelector('.who span'), [row.model, row.life].filter(Boolean).join(' · '));
    const temp = el.querySelector('.temp');
    temp.dataset.tone = row.tempTone;
    set(temp, row.temp);
    const pill = el.querySelector('.pill');
    pill.dataset.tone = row.tone;
    set(pill, row.health);
    el.setAttribute('aria-label', [row.name, row.temp, row.health].filter(Boolean).join(', '));
  }

  // ---- Panes.
  function drawStorage(now) {
    const s = M.sectionState(data.storage, now, M.MAX_AGE.storage);
    const has = s.kind === 'ready' || s.kind === 'stale';
    const rows = has ? M.volumeRows(data.storage) : [];
    $('storageLoading').hidden = s.kind !== 'loading';
    const failed = $('storageFailed');
    failed.hidden = has || s.kind === 'loading';
    if (!failed.hidden) {
      set($('storageFailedText'), s.kind === 'permission' ? 'This DSM account may not read storage. Add it to the administrators group.'
        : s.kind === 'missing' ? 'This DSM doesn’t share its storage over the API.' : s.error);
      failed.querySelector('[data-fix]').hidden = !(s.fix || s.kind === 'permission');
    }
    $('storageEmpty').hidden = !has || rows.length > 0;
    const list = $('volumes');
    list.hidden = !has || !rows.length;
    list.dataset.many = String(rows.length > 3);
    reconcile(list, rows, makeVolume, fillVolume);
    set($('storageCount'), M.storageSummary(rows));

    const disks = has ? M.diskRows(data.storage, prefs.temperature) : [];
    reconcile($('disks'), disks, makeDisk, fillDisk);
    $('drivesPane').hidden = !disks.length;
    $('stage').dataset.drives = String(disks.length > 0);
    set($('drivesCount'), M.drivesSummary(disks));
    // In a small placement the drives' pane is gone: one that needs a look says so here.
    const bad = disks.find(d => d.tone === 'danger') || disks.find(d => d.tone === 'warning' || d.tempTone !== 'ok');
    const alert = $('driveAlert');
    alert.hidden = !bad;
    if (bad) { alert.dataset.tone = bad.tone === 'danger' ? 'danger' : 'warning'; set(alert, M.drivesSummary(disks)); }
  }

  function drawLoad(now) {
    const s = M.sectionState(data.load, now, M.MAX_AGE.load);
    const pane = $('vitalsPane');
    pane.dataset.state = s.kind;
    const v = M.vitals(s.kind === 'loading' || s.kind === 'failed' ? null : data.load, prefs.network);
    set($('cpu'), v.cpu.value);
    set($('cpuDetail'), v.cpu.detail);
    $('cpuBar').style.width = (v.cpu.percent || 0).toFixed(1) + '%';
    $('cpuTrend').setAttribute('d', M.trend(data.load?.history?.cpu, 300, 60, 100));
    set($('memory'), v.memory.value);
    set($('memoryDetail'), v.memory.detail);
    $('memoryBar').style.width = (v.memory.percent || 0).toFixed(1) + '%';
    $('memoryTile').dataset.tone = (v.memory.percent || 0) >= 90 ? 'danger' : (v.memory.percent || 0) >= 80 ? 'warning' : 'ok';
    set($('down'), v.down.value); set($('downUnit'), v.down.unit);
    set($('up'), v.up.value); set($('upUnit'), v.up.unit);
    const scale = M.networkScale(data.load?.history);
    $('rxTrend').setAttribute('d', M.trend(data.load?.history?.rx, 300, 60, scale));
    $('txTrend').setAttribute('d', M.trend(data.load?.history?.tx, 300, 60, scale));
    $('cpuTile').setAttribute('aria-label', 'CPU ' + v.cpu.value + ' %');
    $('memoryTile').setAttribute('aria-label', 'Memory ' + v.memory.value + ' %' + (v.memory.detail ? ', ' + v.memory.detail : ''));
    $('networkTile').setAttribute('aria-label', 'Network down ' + v.down.value + ' ' + v.down.unit + ', up ' + v.up.value + ' ' + v.up.unit);
    const note = $('loadNote');
    const text = s.kind === 'permission' ? 'This DSM account may not read CPU, memory or network. Add it to the administrators group.'
      : s.kind === 'missing' ? 'This DSM doesn’t share its load over the API.'
      : s.kind === 'failed' && !data.problem ? s.error : '';
    note.hidden = !text;
    set(note, text);
  }

  // Facts that don't fit whole are left out from the end, never cut in half.
  function fitFacts() {
    const box = $('facts');
    const spans = [...box.children];
    for (const span of spans) span.hidden = false;
    for (let i = spans.length - 1; i >= 0 && box.scrollWidth > box.clientWidth + 1; i--) spans[i].hidden = true;
  }

  function drawHeader(now) {
    set($('server'), data && data.connected ? D.displayName(data.server?.name) || data.system?.model || 'Synology' : 'Synology');
    const facts = data ? M.facts(data, prefs.temperature) : [];
    const box = $('facts');
    const key = JSON.stringify(facts);
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      box.replaceChildren(...facts.map(f => {
        const span = document.createElement('span');
        span.textContent = f.text;
        if (f.tone) span.dataset.tone = f.tone;
        return span;
      }));
    }
    const update = M.update(data);
    $('update').hidden = !update;
    if (update) { set($('update'), update.label); $('update').title = update.detail; }
    const f = M.freshness(data, now);
    const status = $('status');
    status.dataset.kind = f.kind;
    set($('statusText'), f.label);
    fitFacts();
    set($('statusShort'), f.short || '');
    status.title = f.note || '';
    $('statusRetry').hidden = f.kind !== 'stale';
  }

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('stage').hidden = Boolean(id);
    $('main').dataset.state = id || 'ready';
  }

  function draw() {
    const now = Date.now();
    drawHeader(now);
    const notice = $('notice');
    if (stopped && !data) {
      notice.hidden = true;
      set($('stoppedText'), 'The Synology connector stopped: ' + stopped);
      return show('stopped');
    }
    if (!data) { notice.hidden = true; return show('loading'); }
    if (!data.connected) { notice.hidden = true; return show('unconnected'); }
    // Nothing read yet and nothing to show: one message for the widget, not one per pane.
    if (!data.storage?.at && !data.load?.at && data.problem) {
      notice.hidden = true;
      set($('unavailableText'), M.problemText(data.problem));
      $('unavailable').querySelector('[data-fix]').hidden = data.problem.kind === 'session';
      return show('unavailable');
    }
    if (!data.storage?.at && !data.load?.at && data.storage?.error && data.load?.error) {
      notice.hidden = true;
      const e = data.storage.error;
      set($('unavailableText'), e.message);
      $('unavailable').querySelector('[data-fix]').hidden = !['format', 'unreachable', 'permission'].includes(e.kind);
      return show('unavailable');
    }
    show('');
    notice.hidden = !data.problem;
    if (data.problem) set($('noticeText'), M.problemText(data.problem));
    // Placement settings can't sign in again, so a session DSM ended offers only Retry.
    notice.querySelector('[data-fix]').hidden = data.problem?.kind === 'session';
    drawStorage(now);
    drawLoad(now);
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    draw();
  }

  D.subscribe(state => {
    prefs = M.settings(state.settings);
    draw();
  });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'storage' in next) data = next;
    draw();
  });

  window.addEventListener('resize', draw);
  // Where the chip has no room for its own Retry, the stale chip itself retries.
  $('status').addEventListener('click', event => {
    if (['stale', 'problem'].includes($('status').dataset.kind) && !event.target.closest('button')) retry();
  });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // Keep "Updated 5 min ago" true while nothing new arrives.
  setInterval(draw, 30 * 1000);

  draw();
})();
