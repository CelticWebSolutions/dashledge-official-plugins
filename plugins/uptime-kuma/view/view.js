// Uptime Kuma view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector emits {connected, type, metrics, pages}. A status page
// connection serves each placement's own page, so this view asks the connector for it with
// `watch` and keeps asking while it's open. It draws the headline (what's down, loudly, or a
// calm all-up) beside every monitor, worst first.
(function () {
  const M = window.UptimeKumaModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const WATCH_EVERY = 2 * 60 * 1000;

  let data = null, stopped = '', prefs = M.settings(D.settings.values), watched = '', watchedAt = 0;

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  const html = markup => { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild; };

  // Keyed reuse, so a refresh never rebuilds rows or moves the scroll position.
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

  // ---- Ask the connector for this placement's status page.
  async function watch(force) {
    if (!data || data.type !== 'status' || !prefs.slug) return;
    if (!force && watched === prefs.slug && Date.now() - watchedAt < WATCH_EVERY) return;
    watched = prefs.slug;
    watchedAt = Date.now();
    try { await D.command('watch', {slug: prefs.slug}); } catch (error) { stopped = String(error?.message || error); draw(); }
  }

  // ---- Monitor rows.
  // A row: Uptime Kuma's uptime pill, the name with its status word, the heartbeat bar, the
  // response time and the certificate.
  const makeRow = () => html(`
    <li class="dl-row mon">
      <span class="pill"><span class="pct"></span><span class="word"></span></span>
      <span class="who"><b class="name"></b><span class="detail"><span class="state"></span><span class="more"></span></span></span>
      <span class="beats" aria-hidden="true"></span>
      <span class="ms"></span>
      <span class="cert"></span>
    </li>`);
  // How many beats fit the bar, measured on the first row: every row's bar is as wide.
  let beatCount = 0, beatScale = '';
  function measureBeats() {
    const bar = $('monitors').querySelector('.beats');
    if (!bar || !bar.offsetParent) { beatCount = 0; return; }
    const s = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dl-scale')) || 1;
    beatCount = Math.min(60, Math.max(0, Math.floor((bar.getBoundingClientRect().width + 3 * s + 0.01) / (9 * s))));
  }
  function fillBeats(bar, trail) {
    const list = M.beats(trail, beatCount);
    while (bar.children.length > list.length) bar.lastChild.remove();
    while (bar.children.length < list.length) bar.append(document.createElement('i'));
    list.forEach((kind, i) => { const el = bar.children[i]; if (el.className !== kind) el.className = kind; });
  }
  function fillRow(li, row) {
    li.dataset.status = row.status;
    li.dataset.pct = row.uptime ? 'some' : 'none';
    set(li.querySelector('.pct'), row.uptime);
    set(li.querySelector('.word'), row.label);
    li.querySelector('.pill').title = row.uptime ? row.uptime + ' up in the last 24 hours' : row.label;
    set(li.querySelector('.name'), row.name);
    li.querySelector('.name').title = row.name;
    set(li.querySelector('.state'), row.label);
    set(li.querySelector('.more'), [row.since, row.detail].filter(Boolean).join(' · '));
    fillBeats(li.querySelector('.beats'), row.trail);
    set(li.querySelector('.ms'), row.ms);
    const cert = li.querySelector('.cert');
    set(cert, row.cert ? row.cert.text : '');
    if (row.cert) { cert.dataset.tone = row.cert.tone; cert.title = row.cert.long; } else { delete cert.dataset.tone; cert.title = ''; }
    li.setAttribute('aria-label', [row.name, row.label, row.since, row.uptime ? row.uptime + ' uptime' : '', row.ms !== '—' ? row.ms : '', row.cert ? row.cert.long : ''].filter(Boolean).join(', '));
  }

  // ---- Incidents and maintenance from a status page.
  const INCIDENT_TONE = {danger: 'down', warning: 'pending', info: 'maintenance', primary: 'maintenance'};
  function drawNotices(s) {
    const items = [
      ...(s.incidents || []).map((i, n) => ({key: 'i' + n, tone: INCIDENT_TONE[i.style] || 'unknown', label: 'Incident', title: i.title, text: i.content})),
      ...(s.maintenance || []).map((m, n) => ({key: 'm' + n, tone: 'maintenance', label: 'Maintenance', title: m.title, text: m.description})),
    ];
    reconcile($('notices'), items, () => html('<article class="notice"><span class="eyebrow"></span><b></b><p></p></article>'), (el, n) => {
      el.dataset.tone = n.tone;
      set(el.querySelector('.eyebrow'), n.label);
      set(el.querySelector('b'), n.title);
      set(el.querySelector('p'), n.text || '');
    });
  }

  function drawHero(h) {
    const hero = $('hero');
    hero.dataset.tone = h.tone;
    $('main').dataset.tone = h.tone;
    set($('heroTitle'), h.title);
    set($('heroValue'), h.value);
    set($('heroUnit'), h.unit);
    reconcile($('heroLines'), h.lines.map((l, i) => Object.assign({key: String(i)}, l)), () => html('<li><b></b><span></span></li>'), (li, l) => {
      set(li.querySelector('b'), l.name);
      set(li.querySelector('span'), l.note || '');
      if (l.tone) li.dataset.tone = l.tone; else delete li.dataset.tone;
    });
    set($('heroRest'), [h.more ? '+' + h.more + ' more' : '', h.rest].filter(Boolean).join(' · '));
  }

  // Uptime Kuma's Quick Stats: every status, zero included.
  function drawQuick(c) {
    const box = $('quick');
    const key = c ? [c.up, c.down, c.pending, c.maintenance].join() : '';
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.replaceChildren(...(c ? [['up', 'Up'], ['down', 'Down'], ['pending', 'Pending'], ['maintenance', 'Maintenance']] : []).map(([tone, word]) => {
      const cell = document.createElement('div');
      cell.dataset.tone = tone;
      if (!c[tone]) cell.dataset.zero = '';
      const dt = document.createElement('dt'), dd = document.createElement('dd');
      dt.textContent = word;
      dd.textContent = String(c[tone]);
      cell.append(dd, dt);
      return cell;
    }));
  }

  function drawStats(c) {
    const parts = c ? [['down', c.down + ' down'], ['pending', c.pending + ' pending'], ['maintenance', c.maintenance + ' maintenance'], ['up', c.up + ' up']]
      .filter(([tone, text], i) => i === 3 || c[tone] > 0) : [];
    const box = $('stats');
    const key = JSON.stringify(parts);
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.replaceChildren(...parts.map(([tone, text]) => {
      const span = document.createElement('span');
      span.dataset.tone = tone;
      span.textContent = text;
      return span;
    }));
  }

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'needsSlug', 'failed']) $(panel).hidden = panel !== id;
    $('stage').hidden = Boolean(id);
    $('main').dataset.state = id || 'ready';
  }

  function draw() {
    const now = Date.now();
    const s = M.source(data, prefs);
    const f = M.freshness(s, now);
    const status = $('status');
    status.dataset.kind = f.kind;
    set($('statusText'), f.label);
    set($('statusShort'), f.short || '');
    status.title = f.note || '';
    $('statusRetry').hidden = f.kind !== 'stale';
    const title = s.kind === 'ready' && s.type === 'status' ? s.title : '';
    set($('server'), data && data.connected ? [D.displayName(''), title].filter(Boolean).join(' · ') : '');

    if (stopped && !data) {
      set($('failedText'), 'The Uptime Kuma connector stopped: ' + stopped);
      $('failed').querySelector('[data-fix]').hidden = true;
      drawStats(null);
      return show('failed');
    }
    if (s.kind === 'loading') { drawStats(null); return show('loading'); }
    if (s.kind === 'unconnected') { drawStats(null); return show('unconnected'); }
    if (s.kind === 'needs-slug') {
      set($('needsSlugText'), s.typed ? 'That status page slug isn’t valid: use the last part of the page’s address, such as home in /status/home.'
        : 'Choose which status page this placement shows: its slug is the last part of the page’s address, such as home in /status/home.');
      drawStats(null);
      return show('needsSlug');
    }
    if (s.kind === 'failed') {
      set($('failedText'), s.error);
      $('failed').querySelector('[data-fix]').hidden = !s.fix;
      drawStats(null);
      return show('failed');
    }
    show('');
    const h = M.headline(s.monitors, prefs, now);
    drawHero(h);
    drawStats(h.counts);
    drawQuick(h.counts);
    drawNotices(s);
    const rows = M.rows(s.monitors, prefs, now);
    const list = $('monitors');
    const scale = getComputedStyle(document.documentElement).getPropertyValue('--dl-scale');
    if (!beatCount || scale !== beatScale) { beatScale = scale; reconcile(list, rows, makeRow, fillRow); measureBeats(); }
    reconcile(list, rows, makeRow, fillRow);
    // Nothing to list: the headline takes the whole stage when there's nothing else to say.
    const empty = !rows.length;
    $('main').dataset.list = empty && s.monitors.length && !(s.incidents.length || s.maintenance.length) ? 'none' : 'some';
    $('listEmpty').hidden = !empty;
    list.hidden = empty;
    set($('listEmpty'), !s.monitors.length
      ? (s.type === 'status' ? 'This status page lists no monitors.' : 'Uptime Kuma reports no active monitors.')
      : 'Every monitor is up.');
    // The reading card keeps room for the status chip where the chip sits in its corner.
    $('main').style.setProperty('--chip-w', Math.ceil($('status').getBoundingClientRect().width) + 'px');
    fitRows(rows.map(r => r.key).join());
  }

  // ---- Whole rows only: the list is cut to as many whole rows as fit, each stretched a little
  // so they fill it, and it scrolls a row at a time. Measured again when what's listed, the
  // size or the mode changes.
  let fitted = '';
  function fitRows(sig) {
    const list = $('monitors'), items = [...list.children];
    const box = list.parentElement;
    if (!items.length || !box.clientHeight || $('main').dataset.list === 'none') { fitted = ''; list.style.removeProperty('height'); list.style.removeProperty('--row-h'); return; }
    const key = [sig, box.clientWidth, box.clientHeight, $('notices').offsetHeight, document.documentElement.dataset.mode, getComputedStyle(document.documentElement).getPropertyValue('--dl-scale')].join('|');
    if (fitted === key) return;
    fitted = key;
    list.style.removeProperty('height');
    list.style.removeProperty('--row-h');
    const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
    const H = Math.floor(list.getBoundingClientRect().height);
    const natural = Math.ceil(Math.max(...items.map(el => el.getBoundingClientRect().height)));
    const n = Math.max(1, Math.floor((H + gap) / (natural + gap)));
    // Rows stretch by at most a fifth to fill the room; the list is cut to the rows it shows.
    const cols = getComputedStyle(list).gridTemplateColumns.split(' ').filter(Boolean).length || 1;
    const rowH = Math.max(natural, Math.min(Math.floor(natural * 1.2), Math.floor((H - (n - 1) * gap) / n)));
    const shown = Math.min(n, Math.ceil(items.length / cols));
    list.style.setProperty('--row-h', rowH + 'px');
    list.style.height = Math.ceil(shown * rowH + (shown - 1) * gap) + 'px';
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    watch(true);
    draw();
  }

  function applyMode(theme) {
    const mode = M.mode(prefs, theme);
    if (document.documentElement.dataset.mode !== mode) document.documentElement.dataset.mode = mode;
  }
  D.subscribe(state => {
    prefs = M.settings(state.settings);
    applyMode(state.theme);
    watch(false);
    draw();
  });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'type' in next) data = next;
    watch(false);
    draw();
  });

  const refit = () => { beatCount = 0; fitted = ''; draw(); };
  window.addEventListener('resize', refit);
  document.fonts?.ready.then(refit);
  // The board, not the list: the fit sets the list's height itself.
  if (window.ResizeObserver) {
    let queued = false;
    new ResizeObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; refit(); });
    }).observe($('stage'));
  }
  // Where the chip has no room for its own Retry, the stale chip itself retries.
  $('status').addEventListener('click', event => {
    if ($('status').dataset.kind === 'stale' && !event.target.closest('button')) retry();
  });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings')) D.settings.open();
  });
  // Ages ("for 12 min") move on even when nothing new arrives; keep the page watched.
  setInterval(() => { watch(false); draw(); }, 15000);
  draw();
})();
