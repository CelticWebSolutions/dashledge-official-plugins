// Jellyseerr view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads the server and emits {server, requests, acting}.
// This view draws the waiting requests as Jellyseerr's request cards, with Approve and
// Decline, the recent ones as its request rows with their status badge, and the counts in
// the header. Cards and rows are sized so only whole ones show at rest; more scroll by page.
(function () {
  const M = window.JellyseerrModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);

  let data = null, stopped = '', prefs = M.settings(D.settings.values), shown = '', chosen = false;
  const errors = new Map();   // request id -> the reason its last change failed
  let noticeTimer = 0;

  // ---- Artwork: one request per URL, cached. TMDB serves it; Dashledge fetches it.
  const cache = new Map();
  function image(url) {
    if (!cache.has(url)) cache.set(url, D.image(url).catch(() => null));
    return cache.get(url);
  }
  // Show artwork in its box: the box keeps its space (and a poster its title's initial)
  // until it loads. No fade: the card's backdrop sits under a static gradient.
  function paint(box, url, title) {
    const img = box.querySelector('img');
    const ph = box.querySelector('.ph');
    if (ph) set(ph, (title || '?').trim().charAt(0).toUpperCase());
    if (box.dataset.art === url) return;
    box.dataset.art = url;
    box.classList.remove('loaded');
    img.removeAttribute('src');
    if (!url) return;
    image(url).then(async src => {
      if (!src || box.dataset.art !== url) return;
      img.src = src;
      await img.decode().catch(() => {});
      if (box.dataset.art === url) box.classList.add('loaded');
    });
  }

  // ---- Keyed reuse, so a refresh never rebuilds artwork or loses the scroll position.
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
  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  // Static markup only: server text goes in afterwards with textContent.
  const html = markup => { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild; };
  // Heroicons (MIT), as Jellyseerr's buttons use them.
  const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 12.75l6 6 9-13.5"/></svg>';
  const XMARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 18L18 6M6 6l12 12"/></svg>';

  // ---- Pending cards: Jellyseerr's request card. Decline asks first: the first tap turns
  // the pair into "Keep" and "Yes, decline", and it goes back on its own after a few seconds.
  const CONFIRM_FOR = 6000;
  const makeCard = () => {
    const card = html(`
      <article class="card">
        <div class="backdrop" aria-hidden="true"><img alt=""></div>
        <div class="copy">
          <p class="year"></p>
          <h3 class="title"></h3>
          <p class="field who"><span class="avatar" aria-hidden="true"></span><b></b><span class="ago"></span></p>
          <p class="field seasons"><span class="field-name">Seasons</span><span class="list"></span></p>
          <p class="field stat"><span class="field-name">Status</span><span class="badge" data-tone="pending"></span></p>
          <p class="note" role="alert"></p>
        </div>
        <div class="sleeve"><span class="ph"></span><img alt=""></div>
        <div class="answer">
          <button class="btn approve" type="button" data-act="approve">${CHECK}<span></span></button>
          <button class="btn decline" type="button" data-act="decline">${XMARK}<span></span></button>
        </div>
      </article>`);
    card.querySelector('.answer').addEventListener('click', event => {
      const button = event.target.closest('button');
      if (button) act(card, button.dataset.act);
    });
    return card;
  };
  function fillCard(card, row) {
    card.dataset.id = String(row.id);
    card.dataset.busy = row.busy;
    paint(card.querySelector('.backdrop'), row.backdrop, '');
    paint(card.querySelector('.sleeve'), row.poster, row.title);
    set(card.querySelector('.year'), row.year || row.type);
    set(card.querySelector('.title'), row.title);
    card.querySelector('.title').dataset.named = String(row.named);
    set(card.querySelector('.who .avatar'), row.by.charAt(0).toUpperCase());
    set(card.querySelector('.who b'), row.by);
    set(card.querySelector('.who .ago'), row.ago);
    const seasons = card.querySelector('.seasons');
    seasons.hidden = !row.seasons.length;
    set(seasons.querySelector('.field-name'), row.seasons.length === 1 ? 'Season' : 'Seasons');
    const list = seasons.querySelector('.list');
    const badges = row.seasons.length > 5 ? [...row.seasons.slice(0, 4), '+' + (row.seasons.length - 4)] : row.seasons;
    if (list.dataset.v !== badges.join(',')) {
      list.dataset.v = badges.join(',');
      list.replaceChildren(...badges.map(n => { const b = document.createElement('span'); b.className = 'badge'; b.dataset.tone = 'approved'; b.textContent = n; return b; }));
    }
    set(card.querySelector('.stat .badge'), row.badge);
    set(card.querySelector('.note'), errors.get(row.id) || '');
    card.querySelector('.answer').hidden = !prefs.actions;
    card.dataset.actions = String(prefs.actions);
    labelButtons(card, row);
    card.setAttribute('aria-label', [row.title, row.year, row.kind, row.is4k ? '4K' : '', 'requested by ' + row.by, row.ago].filter(Boolean).join(', '));
  }
  function labelButtons(card, row) {
    const approve = card.querySelector('.approve'), decline = card.querySelector('.decline');
    const confirming = card.dataset.confirm === 'true';
    approve.disabled = decline.disabled = Boolean(row.busy);
    set(approve.querySelector('span'), row.busy === 'approve' ? 'Approving…' : confirming ? 'Keep' : 'Approve');
    set(decline.querySelector('span'), row.busy === 'decline' ? 'Declining…' : confirming ? 'Yes, decline' : 'Decline');
    approve.dataset.role = confirming ? 'cancel' : 'approve';
    decline.dataset.role = confirming ? 'confirm' : 'decline';
    approve.setAttribute('aria-label', confirming ? 'Keep ' + row.title + ' waiting' : 'Approve ' + row.title);
    decline.setAttribute('aria-label', confirming ? 'Confirm: decline ' + row.title : 'Decline ' + row.title);
  }
  function confirmDecline(card, on) {
    clearTimeout(Number(card.dataset.timer || 0));
    card.dataset.confirm = String(on);
    if (on) card.dataset.timer = String(setTimeout(() => confirmDecline(card, false), CONFIRM_FOR));
    draw();
  }

  async function act(card, which) {
    const id = Number(card.dataset.id);
    const confirming = card.dataset.confirm === 'true';
    if (which === 'decline' && !confirming) return confirmDecline(card, true);
    if (which === 'approve' && confirming) return confirmDecline(card, false);
    const command = which === 'approve' ? 'approve' : 'decline';
    const title = card.querySelector('.title').textContent;
    confirmDecline(card, false);
    errors.delete(id);
    try {
      const answer = await D.command(command, {id});
      if (answer?.ok) notice((command === 'approve' ? 'Approved ' : 'Declined ') + title);
      else errors.set(id, answer?.error || 'That didn’t work.');
    } catch (error) {
      errors.set(id, String(error?.message || error));
    }
    draw();
  }

  function notice(text) {
    set($('notice'), text);
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => set($('notice'), ''), 6000);
  }

  // ---- Recent rows: Jellyseerr's request list item, backdrop strip and all.
  const makeRow = () => html(`
    <li class="item">
      <span class="backdrop" aria-hidden="true"><img alt=""></span>
      <span class="thumb"><span class="ph"></span><img alt=""></span>
      <span class="text">
        <span class="year"></span>
        <span class="name"></span>
        <span class="line"><span class="kind"></span><span class="by"></span></span>
      </span>
      <span class="side"><span class="badge"></span><span class="when"></span></span>
    </li>`);
  function fillRow(el, row) {
    paint(el.querySelector('.backdrop'), row.backdrop, '');
    paint(el.querySelector('.thumb'), row.poster, row.title);
    set(el.querySelector('.year'), row.year || row.type || '');
    set(el.querySelector('.name'), row.title);
    el.querySelector('.name').dataset.named = String(row.named);
    set(el.querySelector('.kind'), row.kind);
    set(el.querySelector('.by'), row.by ? 'by ' + row.by : '');
    const badge = el.querySelector('.badge');
    badge.dataset.tone = row.tone;
    set(badge, row.badge);
    set(el.querySelector('.when'), row.when);
    el.setAttribute('aria-label', [row.title, row.year, row.kind, row.is4k ? '4K' : '', row.status, row.line].filter(Boolean).join(', '));
  }

  // ---- Header.
  function drawHeader(now) {
    set($('product'), M.productName(data?.product || D.connectionType?.()));
    set($('server'), data?.connected ? D.displayName(data.server?.title) || '' : '');
    const f = M.freshness(data, now);
    const status = $('status');
    status.dataset.kind = data?.connected === false ? 'loading' : f.kind;
    set($('statusText'), data?.connected === false ? 'Not set up' : f.label);
    set($('statusShort'), f.kind === 'waiting' ? String(M.pendingCount(data)) : f.short || '');
    status.title = f.note;
    $('statusRetry').hidden = f.kind !== 'stale';

    const readings = M.countReadings(data?.requests?.counts);
    const box = $('counts');
    if (!box.children.length) {
      for (const r of readings) {
        const cell = document.createElement('div');
        cell.className = 'cell';
        cell.dataset.id = r.id;
        const dt = document.createElement('dt'), dd = document.createElement('dd');
        dt.textContent = r.label;
        cell.append(dd, dt);
        box.append(cell);
      }
    }
    for (const r of readings) set(box.querySelector(`[data-id="${r.id}"] dd`), r.value || '–');
    const waiting = M.pendingCount(data);
    set($('tabPendingCount'), waiting ? String(waiting) : '');
  }

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('stage').hidden = Boolean(id);
    $('main').dataset.state = id || 'ready';
  }

  function select(pane) {
    shown = pane;
    $('main').dataset.show = pane;
    $('tabPending').setAttribute('aria-pressed', String(pane === 'pending'));
    $('tabRecent').setAttribute('aria-pressed', String(pane === 'recent'));
    fit();
  }

  // ---- Whole cards and rows: as many as fit at their least size share the box exactly,
  // so at rest none is cut. More scroll a card or row at a time, snapping whole.
  function fit() {
    const main = $('main');
    const s = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dl-scale')) || 1;
    const W = innerWidth, H = innerHeight;
    main.dataset.flow = W < 1000 && W / H <= 4 / 3 ? 'col' : 'row';
    const gap = parseFloat(getComputedStyle(main).getPropertyValue('--gap-px')) || 16 * s;
    const cards = $('pendingCards');
    if (cards.clientWidth && cards.children.length) {
      if (main.dataset.flow === 'row') {
        const min = (H <= 300 ? 300 : 360) * s;
        const n = Math.max(1, Math.min(cards.children.length, Math.floor((cards.clientWidth + gap) / (min + gap))));
        cards.style.setProperty('--card-w', Math.floor(((cards.clientWidth - (n - 1) * gap) / n) * 100) / 100 + 'px');
        cards.style.removeProperty('--card-h');
      } else {
        const min = 250 * s;
        const n = Math.max(1, Math.min(cards.children.length, Math.floor((cards.clientHeight + gap) / (min + gap))));
        cards.style.setProperty('--card-h', Math.floor(((cards.clientHeight - (n - 1) * gap) / n) * 100) / 100 + 'px');
        cards.style.removeProperty('--card-w');
      }
    }
    // Season badges keep one line: those past the edge give way to a "+N" badge.
    for (const list of cards.querySelectorAll('.seasons .list')) {
      const items = [...list.children];
      items.forEach(b => { b.hidden = false; if (b.dataset.more) b.remove(); });
      const all = [...list.children];
      const fits = () => list.scrollHeight <= list.clientHeight + 1;
      if (fits()) continue;
      const more = document.createElement('span');
      more.className = 'badge'; more.dataset.tone = 'approved'; more.dataset.more = 'true';
      list.append(more);
      let hidden = 0;
      for (let i = all.length - 1; i > 0 && !fits(); i--) { all[i].hidden = true; hidden++; more.textContent = '+' + hidden; }
      if (!fits()) more.remove();
    }
    const rows = $('recentRows');
    if (rows.clientHeight && rows.children.length) {
      const rgap = 10 * s, min = (H <= 300 ? 70 : 88) * s;
      const n = Math.max(1, Math.floor((rows.clientHeight + rgap) / (min + rgap)));
      rows.style.setProperty('--row-h', Math.floor(((rows.clientHeight - (n - 1) * rgap) / n) * 100) / 100 + 'px');
    }
  }

  function draw() {
    const now = Date.now();
    drawHeader(now);
    if (stopped && !data) {
      set($('stoppedText'), 'The Jellyseerr connector stopped: ' + stopped);
      return show('stopped');
    }
    if (!data) return show('loading');
    if (!data.connected) return show('unconnected');
    const s = M.paneState(data.requests, now);
    if (s.kind === 'loading') return show('loading');
    if (s.kind === 'failed') {
      set($('unavailableHead'), s.auth ? 'The API key was refused' : 'Can’t reach ' + M.productName(data.product));
      set($('unavailableText'), s.error);
      $('unavailable').querySelector('[data-fix]').hidden = !s.auth;
      return show('unavailable');
    }
    show('');

    const pending = M.pendingRows(data.requests.pending, now, data.acting || {});
    const recent = M.recentRows(data.requests.recent, now);
    const cards = $('pendingCards');
    cards.hidden = !pending.length;
    $('pendingEmpty').hidden = pending.length > 0;
    $('main').dataset.pending = pending.length ? 'some' : 'none';
    const total = M.pendingCount(data);
    const more = total - pending.length;
    set($('pendingMore'), pending.length ? (more > 0 ? total + ' · ' + more + ' more in ' + M.productName(data.product) : String(total)) : '');
    reconcile(cards, pending, makeCard, fillCard);
    for (const id of errors.keys()) if (!pending.some(r => r.id === id)) errors.delete(id);

    $('recentRows').hidden = !recent.length;
    $('recentEmpty').hidden = recent.length > 0;
    reconcile($('recentRows'), recent, makeRow, fillRow);

    // A small placement opens on the pane its setting names, decided once requests are in,
    // and then stays where the user puts it.
    if (!chosen) { select(M.firstPane(prefs.first, data.requests.pending)); chosen = true; }
    else if (!shown) select('pending');
    fit();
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
    if (next && typeof next === 'object' && 'requests' in next) data = next;
    draw();
  });

  window.addEventListener('resize', draw);
  if (document.fonts) document.fonts.ready.then(fit);
  // Where the chip has no room for its own Retry, the stale chip itself retries.
  $('status').addEventListener('click', event => {
    if ($('status').dataset.kind === 'stale' && !event.target.closest('button')) retry();
  });
  for (const tab of [$('tabPending'), $('tabRecent')]) tab.addEventListener('click', () => { chosen = true; select(tab.dataset.pane); });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // Keep "12 min ago" and "Updated 5 min ago" true while nothing new arrives.
  setInterval(draw, 60 * 1000);

  draw();
})();
