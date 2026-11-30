// Jellyseerr view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads the server and emits {server, requests, acting}.
// This view draws the waiting requests as cards with Approve and Decline, the recent ones
// as a list with their status, and the counts in the header.
(function () {
  const M = window.JellyseerrModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);

  let data = null, stopped = '', prefs = M.settings(D.settings.values), shown = '', chosen = false;
  const errors = new Map();   // request id -> the reason its last change failed
  let noticeTimer = 0;

  // ---- Posters: one request per URL, cached. TMDB serves them; Dashledge fetches them.
  const cache = new Map();
  function poster(url) {
    if (!cache.has(url)) cache.set(url, D.image(url).catch(() => null));
    return cache.get(url);
  }
  // Show a poster in its box: the box keeps its space, and the title's initial, until it loads.
  function paint(box, url, title) {
    const img = box.querySelector('img');
    set(box.querySelector('.ph'), (title || '?').trim().charAt(0).toUpperCase());
    if (box.dataset.art === url) return;
    box.dataset.art = url;
    box.classList.remove('loaded');
    img.removeAttribute('src');
    if (!url) return;
    // Shown only once decoded, so a scroll never paints a poster that isn't ready.
    poster(url).then(async src => {
      if (!src || box.dataset.art !== url) return;
      img.src = src;
      await img.decode().catch(() => {});
      if (box.dataset.art === url) box.classList.add('loaded');
    });
  }

  // ---- Keyed reuse, so a refresh never rebuilds posters or loses the scroll position.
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
  const html = markup => { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild; };

  // ---- Pending cards, with Approve and Decline. Decline asks first: the first tap turns
  // the pair into "Decline" and "Keep", and it goes back on its own after a few seconds.
  const CONFIRM_FOR = 6000;
  const makeCard = () => {
    const card = html(`
      <article class="card">
        <div class="film">
          <div class="sleeve"><span class="ph"></span><img alt=""></div>
          <div class="copy">
            <p class="eyebrow"><span class="kind"></span><span class="k4" hidden>4K</span></p>
            <h3 class="title"></h3>
            <p class="meta"><span class="year"></span></p>
            <p class="who"><b></b> <span class="ago"></span></p>
            <p class="note" role="alert"></p>
          </div>
        </div>
        <div class="answer">
          <button class="dl-button approve" type="button" data-act="approve">Approve</button>
          <button class="dl-button decline" type="button" data-act="decline">Decline</button>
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
    paint(card.querySelector('.sleeve'), row.poster, row.title);
    set(card.querySelector('.kind'), row.kind);
    card.querySelector('.k4').hidden = !row.is4k;
    set(card.querySelector('.title'), row.title);
    card.querySelector('.title').dataset.named = String(row.named);
    set(card.querySelector('.year'), row.year);
    set(card.querySelector('.who b'), row.by);
    set(card.querySelector('.ago'), row.ago ? 'asked ' + row.ago : '');
    set(card.querySelector('.note'), errors.get(row.id) || '');
    card.querySelector('.answer').hidden = !prefs.actions;
    labelButtons(card, row);
    card.setAttribute('aria-label', [row.title, row.year, row.kind, row.is4k ? '4K' : '', 'requested by ' + row.by, row.ago].filter(Boolean).join(', '));
  }
  function labelButtons(card, row) {
    const approve = card.querySelector('.approve'), decline = card.querySelector('.decline');
    const confirming = card.dataset.confirm === 'true';
    approve.disabled = decline.disabled = Boolean(row.busy);
    set(approve, row.busy === 'approve' ? 'Approving…' : confirming ? 'Keep' : 'Approve');
    set(decline, row.busy === 'decline' ? 'Declining…' : confirming ? 'Yes, decline' : 'Decline');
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

  // ---- Recent rows.
  const makeRow = () => html(`
    <li class="dl-row item">
      <span class="thumb"><span class="ph"></span><img alt=""></span>
      <span class="text">
        <span class="name"><b></b> <span class="year"></span></span>
        <span class="line"><span class="kind"></span><span class="k4" hidden>4K</span><span class="by"></span></span>
      </span>
      <span class="pill"></span>
    </li>`);
  function fillRow(el, row) {
    el.dataset.tone = row.tone;
    paint(el.querySelector('.thumb'), row.poster, row.title);
    set(el.querySelector('.name b'), row.title);
    set(el.querySelector('.year'), row.year);
    set(el.querySelector('.kind'), row.kind);
    el.querySelector('.k4').hidden = !row.is4k;
    set(el.querySelector('.by'), row.line);
    set(el.querySelector('.pill'), row.status);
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
    set($('statusShort'), f.short || '');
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
        cell.append(dt, dd);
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
    const more = M.pendingCount(data) - pending.length;
    set($('pendingTitle'), 'Waiting for approval' + (more > 0 ? ' · ' + more + ' more in ' + M.productName(data.product) : ''));
    // Up to three cards share the width; more scroll sideways, with the next one peeking.
    cards.style.setProperty('--cols', String(pending.length <= 3 ? Math.max(pending.length, 1) : 2.6));
    reconcile(cards, pending, makeCard, fillCard);
    cards.dataset.more = String(cards.scrollWidth - cards.scrollLeft > cards.clientWidth + 2);
    for (const id of errors.keys()) if (!pending.some(r => r.id === id)) errors.delete(id);

    $('recentRows').hidden = !recent.length;
    $('recentEmpty').hidden = recent.length > 0;
    reconcile($('recentRows'), recent, makeRow, fillRow);

    // A small placement opens on the pane its setting names, decided once requests are in,
    // and then stays where the user puts it.
    if (!chosen) { select(M.firstPane(prefs.first, data.requests.pending)); chosen = true; }
    else if (!shown) select('pending');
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

  $('pendingCards').addEventListener('scroll', () => {
    const cards = $('pendingCards');
    cards.dataset.more = String(cards.scrollWidth - cards.scrollLeft > cards.clientWidth + 2);
  }, {passive: true});
  window.addEventListener('resize', draw);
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
