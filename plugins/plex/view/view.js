// Plex view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads Plex and emits {server, sessions, recent}. This
// view draws each session as a card over its artwork, and Recently added as a poster
// shelf per library, filtered by its placement's settings.
(function () {
  const M = window.PlexModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);

  let data = null, stopped = '', prefs = M.settings(D.settings.values), shown = '', chosen = false;

  // ---- Artwork: one request per Plex path, in a bounded cache that asks again for a
  // poster that failed (model.js → artCache). Only paths the manifest allows.
  const cache = M.artCache({
    load: (path, fresh) => D.image(path, fresh ? {fresh: true} : {}),
    revoke: url => URL.revokeObjectURL(url),
    now: () => Date.now(),
  });
  const art = path => cache.get(path);
  // Show one image in its box: the box keeps its space, and its initial, until it loads.
  function paint(box, path, title) {
    const img = box.querySelector('img');
    const id = M.isArt(path) ? path : '';
    const ph = box.querySelector('.ph');
    // No artwork yet, or none at all: a title card, as Plex draws one.
    const card = box.querySelector('.ph-title');
    if (card) set(card, title || '');
    if (box.dataset.art === id) return;
    box.dataset.art = id;
    box.classList.remove('loaded');
    img.removeAttribute('src');
    if (!id) return;
    // Shown only once decoded, so a swipe never paints a poster that isn't ready as a dark tile.
    art(id).then(async url => {
      if (box.dataset.art !== id) return;
      // Not there this time: forget it, so a later draw asks again once the cache allows.
      if (!url) { box.dataset.art = ''; return; }
      img.src = url;
      await img.decode().catch(() => {});
      if (box.dataset.art === id) box.classList.add('loaded');
    });
  }

  // ---- Keyed reuse, so a refresh every few seconds never rebuilds artwork or scrolls.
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

  // ---- Session cards, as Plex's dashboard draws them: the item's art with its poster and
  // title, then who is watching where, how it streams, and progress in Plex's orange along
  // the card's foot.
  const makeCard = () => html(`
    <article class="card">
      <div class="hero">
        <div class="backdrop"><img alt=""></div>
        <div class="sleeve"><span class="ph"><span class="ph-title"></span></span><img alt=""><span class="state" aria-hidden="true"></span></div>
        <div class="head"><h3 class="title"></h3><p class="subtitle"></p></div>
      </div>
      <div class="info">
        <p class="who"><span class="avatar" aria-hidden="true"></span><b class="user"></b><span class="player"></span></p>
        <p class="stream"><span class="decision"></span><span class="quality"></span><span class="where"></span></p>
        <p class="note"></p>
        <p class="time"><span class="amount"></span><span class="left"></span></p>
      </div>
      <span class="track"><i></i></span>
    </article>`);
  function fillCard(card, row) {
    card.dataset.tone = row.tone;
    card.dataset.state = row.state;
    card.dataset.square = String(row.square);
    paint(card.querySelector('.backdrop'), row.backdrop, '');
    paint(card.querySelector('.sleeve'), row.poster, row.title);
    set(card.querySelector('.title'), row.title);
    set(card.querySelector('.subtitle'), row.subtitle);
    const user = row.user || row.player;
    set(card.querySelector('.avatar'), (user || '?').trim().charAt(0).toUpperCase());
    set(card.querySelector('.user'), user);
    set(card.querySelector('.player'), row.user ? row.player : row.product);
    // Plex writes a hardware transcode as "Transcode (hw)".
    set(card.querySelector('.decision'), row.decision + (row.hardware ? ' (hw)' : ''));
    set(card.querySelector('.quality'), row.quality);
    set(card.querySelector('.where'), [row.where, row.rate].filter(Boolean).join(' · '));
    set(card.querySelector('.note'), row.why);
    const track = card.querySelector('.track');
    track.hidden = row.progress === null;
    track.firstChild.style.width = ((row.progress || 0) * 100).toFixed(2) + '%';
    set(card.querySelector('.amount'), row.length ? row.elapsed + ' / ' + row.length : row.elapsed);
    set(card.querySelector('.left'), row.state === 'playing' ? row.left : row.phase + (row.left ? ' · ' + row.left : ''));
    card.setAttribute('aria-label', [row.title, row.subtitle, row.phase, row.decision, row.why, row.who, row.left].filter(Boolean).join(', '));
  }

  // ---- Recently added: Plex's home hubs, one poster shelf per library.
  const makeHub = () => html(`
    <section class="hub">
      <h3 class="hub-head"><span class="hub-pre">Recently Added in </span><b></b></h3>
      <ol class="shelf" tabindex="0"></ol>
    </section>`);
  function fillHub(hub, row) {
    set(hub.querySelector('.hub-head b'), row.name);
    hub.querySelector('.shelf').setAttribute('aria-label', 'Recently added in ' + row.name);
    reconcile(hub.querySelector('.shelf'), row.rows, makeTile, fillTile);
  }
  const makeTile = () => html(`
    <li class="tile">
      <div class="art"><span class="ph"><span class="ph-title"></span></span><img alt=""><span class="badge"><span class="long"></span><span class="short"></span></span></div>
      <p class="name"></p>
      <p class="when"></p>
    </li>`);
  function fillTile(tile, row) {
    tile.dataset.square = String(row.square);
    tile.dataset.fresh = String(row.fresh);
    paint(tile.querySelector('.art'), row.poster, row.title);
    set(tile.querySelector('.name'), row.title);
    // A line kept even when empty, so every caption in a shelf lines up.
    set(tile.querySelector('.when'), row.subtitle || '\u00a0');
    set(tile.querySelector('.badge .long'), row.chip);
    set(tile.querySelector('.badge .short'), row.chipShort);
    tile.querySelector('.badge').hidden = !row.chip;
    tile.setAttribute('aria-label', [row.title, row.subtitle, row.chip && 'added ' + row.chip.toLowerCase()].filter(Boolean).join(', '));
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
  }

  function drawPlaying(rows, recent, now) {
    const s = M.paneState(data.sessions, now, M.MAX_AGE.sessions);
    paneFailure('playing', s);
    const ready = s.kind === 'ready';
    const cards = $('cards');
    cards.hidden = !ready || !rows.length;
    $('idle').hidden = !ready || rows.length > 0;
    $('main').dataset.playing = ready && !rows.length ? 'idle' : 'busy';
    const t = M.totals(data.sessions?.items);
    set($('playingCount'), rows.length ? (t.remote ? t.remote + ' remote · ' : '') + rows.length + (rows.length === 1 ? ' stream' : ' streams') : '');
    if (!ready) return;
    // Up to three cards share the width; more scroll sideways, with the next one peeking.
    cards.style.setProperty('--cols', String(rows.length <= 3 ? Math.max(rows.length, 1) : 2.6));
    reconcile(cards, rows, makeCard, fillCard);
    cards.dataset.more = String(cards.scrollWidth - cards.scrollLeft > cards.clientWidth + 2);
    if (!rows.length) {
      // Nobody watching: feature the newest arrival over its artwork.
      const next = recent[0];
      const idle = $('idle');
      idle.dataset.square = String(Boolean(next?.square));
      idle.dataset.empty = String(!next);
      paint(idle.querySelector('.backdrop'), next?.backdrop, '');
      paint(idle.querySelector('.sleeve'), next?.poster, next?.title || '');
      idle.querySelector('.sleeve').hidden = !next;
      set($('idleKicker'), next ? 'Newest in ' + (next.section || 'Plex') : 'Plex');
      set($('idleTitle'), next ? next.title : 'All quiet');
      set($('idleMeta'), next ? [next.subtitle, next.chip && 'Added ' + next.chip.toLowerCase()].filter(Boolean).join(' · ') : 'Nothing was added lately.');
    }
  }

  function drawRecent(rows, now) {
    const s = M.paneState(data.recent, now, M.MAX_AGE.recent);
    paneFailure('recent', s);
    const ready = s.kind === 'ready';
    const hubs = $('hubs');
    hubs.hidden = !ready || !rows.length;
    $('recentEmpty').hidden = !ready || rows.length > 0;
    set($('recentEmptyText'), !prefs.kinds.length ? 'No kinds of media are chosen.'
      : M.recentCount(data.recent?.kinds) ? 'Nothing of the chosen kinds was added lately.' : 'Nothing was added to Plex lately.');
    if (!ready) return;
    const list = M.recentHubs(rows);
    // Libraries stack and scroll down, as Plex's home does (style.css sizes them).
    hubs.style.setProperty('--hubs', String(Math.max(1, list.length)));
    reconcile(hubs, list, makeHub, fillHub);
  }

  function drawHeader(now) {
    set($('server'), data ? D.displayName(data.server?.name) || '' : '');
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
    const stats = data?.sessions?.at ? M.headerStats(data.sessions.items) : [];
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
    $('tabPlaying').setAttribute('aria-pressed', String(pane === 'playing'));
    $('tabRecent').setAttribute('aria-pressed', String(pane === 'recent'));
  }

  function draw() {
    const now = Date.now();
    drawHeader(now);
    if (stopped && !data) {
      set($('stoppedText'), 'The Plex connector stopped: ' + stopped);
      return show('stopped');
    }
    if (!data) return show('loading');
    if (!data.connected) return show('unconnected');
    // Nothing read yet and both reads failed: one message for the widget, not one per pane.
    const s = M.paneState(data.sessions, now, M.MAX_AGE.sessions), r = M.paneState(data.recent, now, M.MAX_AGE.recent);
    if (s.kind === 'failed' && r.kind === 'failed') {
      set($('unavailableText'), s.error);
      $('unavailable').querySelector('[data-fix]').hidden = !s.auth;
      return show('unavailable');
    }
    show('');

    const sessions = data.sessions?.items || [];
    // Stopped: positions hold where Plex last put them, as they do when stale.
    const rows = M.sessionRows(sessions, {at: stopped ? 0 : data.sessions?.at, now, users: prefs.users});
    const recent = M.recentRows(data.recent?.kinds, {kinds: prefs.kinds, all: prefs.all, now});
    set($('tabPlayingCount'), rows.length ? String(rows.length) : '');
    drawPlaying(rows, recent, now);
    drawRecent(recent, now);
    // A small placement opens on Now playing while someone watches, else Recently added,
    // decided once sessions are in, and then stays where the user puts it.
    if (!chosen && data.sessions?.at) { select(M.firstPane(sessions)); chosen = true; }
    else if (!shown) select('playing');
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
    if (next && typeof next === 'object' && 'sessions' in next) data = next;
    draw();
  });

  $('cards').addEventListener('scroll', () => {
    const cards = $('cards');
    cards.dataset.more = String(cards.scrollWidth - cards.scrollLeft > cards.clientWidth + 2);
  }, {passive: true});
  window.addEventListener('resize', draw);
  // Where the chip has no room for its own Retry, the stale chip itself retries.
  $('status').addEventListener('click', event => {
    const kind = $('status').dataset.kind;
    if ((kind === 'stale' || kind === 'stopped') && !event.target.closest('button')) retry();
  });
  for (const tab of [$('tabPlaying'), $('tabRecent')]) tab.addEventListener('click', () => { chosen = true; select(tab.dataset.pane); });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // Playback positions move between reads: redraw each second while something plays,
  // and each minute otherwise so "3 h ago" and "Updated 5 min ago" stay true.
  let ticks = 0;
  setInterval(() => {
    ticks += 1;
    const playing = !stopped && (data?.sessions?.items || []).some(i => i.state === 'playing');
    if (playing || ticks % 60 === 0) draw();
  }, 1000);

  draw();
})();
