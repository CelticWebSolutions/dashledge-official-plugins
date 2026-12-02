// Audiobookshelf view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads Audiobookshelf and emits {server, libraries, live,
// progress, listening}. Two looks, chosen per placement: Bookshelf (who's listening beside
// the Home shelves) and Player (the book being heard, large).
(function () {
  const M = window.AbsModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const main = $('main');

  let data = null, stopped = '', theme = 'dark', prefs = M.settings(D.settings?.values), shown = '', chosen = false, featuredId = '';
  let offered = '';

  const set = (node, text) => { if (node && node.textContent !== text) node.textContent = text; };
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };

  // ---- Covers: one request per item, in a bounded cache that asks again for a cover that
  // failed (model.js → artCache). Only paths the manifest allows.
  const cache = M.artCache({
    load: (path, fresh) => D.image(path, fresh ? {fresh: true} : {}),
    revoke: url => URL.revokeObjectURL(url),
    now: () => Date.now(),
  });
  // One cover in its box: the box keeps its square and a title card until the image is in.
  function paint(box, path, title, author) {
    const img = box.querySelector('img');
    set(box.querySelector('.ph-title'), title || '');
    set(box.querySelector('.ph-author'), author || '');
    const id = M.isCover(path) ? path : '';
    if (box.dataset.art === id) return;
    box.dataset.art = id;
    box.classList.remove('loaded');
    img.removeAttribute('src');
    if (!id) return;
    cache.get(id).then(async url => {
      if (box.dataset.art !== id) return;
      if (!url) { box.dataset.art = ''; return; }
      img.src = url;
      await img.decode().catch(() => {});
      if (box.dataset.art === id) box.classList.add('loaded');
    });
  }
  function coverBox(cls) {
    const box = el('div', 'cover' + (cls ? ' ' + cls : ''));
    const ph = el('span', 'ph');
    ph.append(el('span', 'ph-title'), el('span', 'ph-author'));
    const img = el('img');
    img.alt = '';
    box.append(ph, img);
    return box;
  }
  const bar = cls => { const b = el('div', 'track ' + cls); b.append(el('span', 'track-fill')); return b; };
  const fill = (track, f) => { track.firstChild.style.transform = 'scaleX(' + Math.max(0, Math.min(1, f || 0)).toFixed(4) + ')'; };

  // ---- Size: classes in reference pixels, so a placement lays out the same at any scale.
  function measure() {
    const scale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dl-scale')) || 1;
    const w = innerWidth / scale, h = innerHeight / scale;
    main.dataset.w = w >= 1500 ? 'wide' : w >= 1000 ? 'mid' : w >= 560 ? 'narrow' : 'tiny';
    main.dataset.h = h >= 420 ? 'tall' : 'short';
  }

  // ---- Header
  function drawHeader(now) {
    set($('server'), data ? D.displayName('') || '' : '');
    const f = M.freshness(data, now, stopped);
    const status = $('status');
    const off = data?.connected === false && !stopped;
    status.dataset.kind = off ? 'loading' : f.kind;
    set($('statusText'), off ? 'Not set up' : f.label);
    set($('statusShort'), f.short || (f.kind === 'live' ? 'Live' : ''));
    status.title = f.note;
    $('statusRetry').hidden = f.kind !== 'stale';
    const notice = f.kind === 'stopped' && Boolean(data);
    $('notice').hidden = !notice;
    set($('noticeText'), notice ? f.note : '');
    const totals = data ? M.totals(data, prefs) : [];
    const box = $('totals'), key = JSON.stringify(totals);
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      box.replaceChildren(...totals.map(t => {
        const d = el('div', 'total');
        d.dataset.key = t.key;
        d.append(el('dt', '', t.label), el('dd', '', t.value));
        return d;
      }));
    }
  }

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('shelfStage').hidden = Boolean(id) || prefs.look !== 'shelf';
    $('playerStage').hidden = Boolean(id) || prefs.look !== 'player';
    main.dataset.state = id || 'ready';
  }

  // ---- Bookshelf: listening cards
  function sessionCard(row) {
    const card = el('article', 'session');
    card.dataset.id = row.id;
    const cover = coverBox('small');
    const copy = el('div', 'session-copy');
    const who = el('p', 'who');
    who.append(el('span', 'state-dot'), el('span', 'who-text'));
    const times = el('p', 'times');
    times.append(el('span', 't-elapsed'), el('span', 't-remaining'));
    copy.append(who, el('h3', 'session-title'), el('p', 'session-sub'), el('p', 'session-chapter'), bar('session-track'), times);
    card.append(cover, copy);
    return card;
  }
  function fillSession(card, row) {
    card.dataset.state = row.state;
    paint(card.querySelector('.cover'), row.cover, row.title, row.author);
    const whoText = [row.who, row.device].filter(Boolean).join(' · ') || (row.state === 'playing' ? 'Listening' : 'Paused');
    set(card.querySelector('.who-text'), (row.state === 'paused' ? 'Paused · ' : '') + whoText);
    set(card.querySelector('.session-title'), row.episode || row.title);
    set(card.querySelector('.session-sub'), row.episode ? row.title : row.author);
    set(card.querySelector('.session-chapter'), row.chapter ? 'Chapter ' + row.chapter.index + ' of ' + row.chapter.count + ' · ' + row.chapter.title : '');
    card.querySelector('.session-chapter').hidden = !row.chapter;
    fill(card.querySelector('.session-track'), row.progress);
    set(card.querySelector('.t-elapsed'), row.elapsed + (row.total ? ' / ' + row.total : ''));
    set(card.querySelector('.t-remaining'), row.left);
  }

  function drawListen(rows, now) {
    const st = M.paneState(data.live, now, M.MAX_AGE.live);
    $('listenLoading').hidden = st.kind !== 'loading';
    $('listenFailed').hidden = st.kind !== 'failed';
    if (st.kind === 'failed') {
      set($('listenFailedText'), st.error);
      $('listenFailed').querySelector('[data-fix]').hidden = !st.auth;
    }
    const ready = st.kind === 'ready';
    const list = $('sessions');
    list.hidden = !ready || !rows.length;
    const cards = new Map([...list.children].map(c => [c.dataset.id, c]));
    const next = rows.map(r => { const c = cards.get(r.id) || sessionCard(r); fillSession(c, r); return c; });
    if (next.length !== list.children.length || next.some((c, i) => list.children[i] !== c)) list.replaceChildren(...next);
    $('idle').hidden = !ready || rows.length > 0;
    if (ready && !rows.length) {
      const w = M.week(data.listening);
      set($('idleText'), 'Nobody’s listening right now');
      drawWeek($('idleWeek'), w);
    }
    // A key that acts for one user sees only that user's listening; say so, once.
    const self = data.live?.scope === 'self';
    $('scope').hidden = !ready || !self;
    set($('scope'), self ? 'This API key isn’t an admin’s, so only its own listening shows.' : '');
  }

  // ---- Bookshelf: shelves
  function tile(item) {
    const t = el('article', 'tile');
    t.dataset.id = item.id;
    const c = coverBox();
    c.append(el('span', 'chip'), bar('cover-progress'));
    const cap = el('div', 'caption');
    cap.append(el('p', 'tile-title'), el('p', 'tile-sub'));
    t.append(c, cap);
    return t;
  }
  function fillTile(t, item) {
    paint(t.querySelector('.cover'), item.cover, item.title, item.author);
    set(t.querySelector('.tile-title'), item.episode || item.title);
    set(t.querySelector('.tile-sub'), item.episode ? item.title : item.author);
    const p = t.querySelector('.cover-progress');
    p.hidden = !item.progress;
    if (item.progress) fill(p, item.progress);
    const chip = t.querySelector('.chip');
    const text = item.when && !item.progress ? item.when : item.left;
    set(chip, text || '');
    chip.hidden = !text;
  }
  function shelfRow(shelf) {
    const row = el('section', 'shelf');
    row.dataset.id = shelf.id;
    const books = el('div', 'books');
    books.tabIndex = 0;
    const ledge = el('div', 'ledge');
    const placard = el('h3', 'placard');
    ledge.append(placard);
    row.append(books, ledge);
    return row;
  }
  function drawHome(now) {
    const st = M.shelfState(data, now);
    $('homeLoading').hidden = st.kind !== 'loading';
    $('homeFailed').hidden = st.kind !== 'failed';
    if (st.kind === 'failed') {
      set($('homeFailedText'), st.error);
      $('homeFailed').querySelector('[data-fix]').hidden = !st.auth;
    }
    const shelves = st.kind === 'ready' ? M.shelves(data, {libraries: prefs.libraries, now}) : [];
    $('homeEmpty').hidden = st.kind !== 'ready' || shelves.length > 0;
    if (st.kind === 'ready' && !shelves.length) {
      const none = !(data.libraries?.items || []).length;
      set($('homeEmptyText'), none ? 'This server has no libraries this API key’s user can open.' : 'Nothing on these shelves yet: no books started and none added.');
      set($('homeEmptyAction'), none ? 'Check connection' : 'Choose libraries');
    }
    const box = $('shelves');
    const rows = new Map([...box.children].map(r => [r.dataset.id, r]));
    const next = shelves.map(s => {
      const row = rows.get(s.id) || shelfRow(s);
      set(row.querySelector('.placard'), s.label);
      const books = row.querySelector('.books');
      const tiles = new Map([...books.children].map(t => [t.dataset.id, t]));
      const list = s.items.map(i => { const t = tiles.get(i.id) || tile(i); fillTile(t, i); return t; });
      if (list.length !== books.children.length || list.some((t, i) => books.children[i] !== t)) books.replaceChildren(...list);
      return row;
    });
    if (next.length !== box.children.length || next.some((r, i) => box.children[i] !== r)) box.replaceChildren(...next);
    fitShelves();
  }

  // Shelves fill the pane's height exactly: as many whole shelves as fit with covers of at
  // least 96 reference pixels (at most three), each cover as large as that leaves room for.
  function fitShelves() {
    const box = $('shelves');
    if (!box.clientHeight) return;
    const scale = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dl-scale')) || 1;
    const short = main.dataset.h === 'short';
    // Above the covers, under them (gap, caption, padding) and the ledge, in reference pixels.
    const fixed = (short ? 10 : 16) + 6 + (short ? 40 : 46) + 6 + (short ? 20 : 24);
    const h = box.clientHeight / scale;
    const rows = Math.max(1, Math.min(3, Math.floor(h / (fixed + 96))));
    const cover = Math.max(72, Math.min(240, Math.floor(h / rows - fixed)));
    box.style.setProperty('--cover', 'calc(' + cover + 'px*var(--s))');
    box.style.setProperty('--shelf-h', 'calc(' + (h / rows) + 'px*var(--s))');
  }

  // ---- Week of listening (both looks)
  function drawWeek(box, w) {
    box.hidden = !w;
    if (!w) return;
    const key = JSON.stringify(w.bars);
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.replaceChildren(...w.bars.map(b => {
      const col = el('div', 'day' + (b.today ? ' today' : ''));
      const value = el('span', 'day-value', b.minutes ? String(b.minutes) : '');
      const stem = el('span', 'day-bar');
      stem.style.transform = 'scaleY(' + Math.max(b.minutes ? 0.04 : 0, b.height).toFixed(3) + ')';
      const holder = el('span', 'day-stem');
      holder.append(stem);
      col.append(value, holder, el('span', 'day-name', b.day));
      col.setAttribute('aria-label', b.day + ': ' + b.minutes + ' minutes');
      return col;
    }));
  }

  // ---- Player look
  function drawPlayer(rows, now) {
    const live = M.paneState(data.live, now, M.MAX_AGE.live), prog = M.paneState(data.progress, now, M.MAX_AGE.progress);
    const going = M.progressRows(data.progress, {libraries: prefs.libraries, now});
    const f = M.featured(rows, featuredId, going);
    const loading = live.kind === 'loading' && prog.kind === 'loading';
    $('playerLoading').hidden = !loading;
    $('playerEmpty').hidden = loading || Boolean(f);
    $('hero').hidden = !f;
    const w = M.week(data.listening);
    if (f) {
      const r = f.row;
      if (f.kind === 'live') featuredId = r.id;
      main.dataset.playing = f.kind === 'live' && r.state === 'playing' ? 'yes' : 'no';
      paint($('heroCover'), r.cover, r.title, r.author);
      const who = f.kind === 'live' ? [r.who, r.state === 'paused' ? 'Paused' : 'Listening now'].filter(Boolean).join(' · ') : ['Continue Listening', r.when ? 'last listened ' + r.when : ''].filter(Boolean).join(' · ');
      set($('heroKicker'), who);
      set($('heroTitle'), r.episode || r.title);
      set($('heroEpisode'), r.episode ? r.title : '');
      $('heroEpisode').hidden = !r.episode;
      set($('heroAuthor'), r.episode ? r.author : [r.author, r.narrator ? 'narrated by ' + r.narrator : ''].filter(Boolean).join(' · '));
      const ch = f.kind === 'live' ? r.chapter : null;
      set($('heroChapter'), ch ? 'Chapter ' + ch.index + ' of ' + ch.count + ' · ' + ch.title : '');
      for (const id of ['heroChapter', 'heroChapterTrack', 'heroChapterTimes']) $(id).hidden = !ch;
      if (ch) {
        fill($('heroChapterTrack'), ch.progress);
        set($('heroChapterTimes').querySelector('.t-elapsed'), ch.elapsed);
        set($('heroChapterTimes').querySelector('.t-remaining'), ch.remaining);
      }
      fill($('heroBookTrack'), r.progress);
      set($('heroBookTimes').querySelector('.t-elapsed'), r.elapsed + (r.total ? ' / ' + r.total : ''));
      set($('heroBookTimes').querySelector('.t-remaining'), r.left);
      set($('heroDevice'), f.kind === 'live' ? [r.device, r.method].filter(Boolean).join(' · ') : '');
      $('heroDevice').hidden = f.kind !== 'live' || !(r.device || r.method);
    } else {
      main.dataset.playing = 'no';
    }
    // Several listeners: the others beside the hero where there's room, a pager where not.
    const others = f && f.kind === 'live' ? rows.filter(r => r.id !== f.row.id) : [];
    const index = f && f.kind === 'live' ? rows.indexOf(f.row) : -1;
    $('pager').hidden = rows.length < 2;
    set($('pagerCount'), rows.length > 1 ? (index + 1) + ' of ' + rows.length : '');
    $('others').hidden = !others.length;
    const list = $('otherList');
    const old = new Map([...list.children].map(c => [c.dataset.id, c]));
    const next = others.map(r => {
      let b = old.get(r.id);
      if (!b) {
        b = el('button', 'other');
        b.type = 'button';
        b.dataset.id = r.id;
        const copy = el('span', 'other-copy');
        copy.append(el('span', 'other-title'), el('span', 'other-sub'), bar('other-track'));
        b.append(coverBox('thumb'), copy);
        b.addEventListener('click', () => { featuredId = b.dataset.id; draw(); });
      }
      b.dataset.state = r.state;
      paint(b.querySelector('.cover'), r.cover, r.title, r.author);
      set(b.querySelector('.other-title'), r.episode || r.title);
      set(b.querySelector('.other-sub'), [r.who, r.state === 'paused' ? 'Paused' : ''].filter(Boolean).join(' · ') || r.author);
      fill(b.querySelector('.other-track'), r.progress);
      b.setAttribute('aria-label', 'Show ' + (r.episode || r.title) + (r.who ? ', ' + r.who : ''));
      return b;
    });
    if (next.length !== list.children.length || next.some((c, i) => list.children[i] !== c)) list.replaceChildren(...next);
    $('yourWeek').hidden = !w;
    drawWeek($('playerWeek'), w);
    const stats = [];
    if (w) stats.push(['Today', w.today], ['This week', w.total || '0 min']);
    if (typeof data.progress?.finished === 'number') stats.push(['Items finished', String(data.progress.finished)]);
    if (w && w.days) stats.push(['Days listened', String(w.days)]);
    const sbox = $('weekStats'), skey = JSON.stringify(stats);
    if (sbox.dataset.key !== skey) {
      sbox.dataset.key = skey;
      sbox.replaceChildren(...stats.map(([k, v]) => { const d = el('div'); d.append(el('dt', '', k), el('dd', '', v)); return d; }));
    }
    $('side').hidden = (!w && !others.length);
    main.dataset.side = $('side').hidden ? 'no' : 'yes';
  }

  function select(pane) {
    const changed = shown !== pane;
    shown = pane;
    main.dataset.show = pane;
    $('tabListen').setAttribute('aria-pressed', String(pane === 'listen'));
    $('tabHome').setAttribute('aria-pressed', String(pane === 'home'));
    if (changed) fitShelves();
  }

  function draw() {
    const now = Date.now();
    measure();
    main.dataset.look = prefs.look;
    main.dataset.mode = M.mode(prefs.appearance, theme);
    drawHeader(now);
    if (stopped && !data) {
      set($('stoppedText'), 'The Audiobookshelf connector stopped: ' + stopped);
      return show('stopped');
    }
    if (!data) return show('loading');
    if (!data.connected) return show('unconnected');
    const down = M.unavailable(data, now);
    if (down) {
      set($('unavailableText'), down.error);
      $('unavailable').querySelector('[data-fix]').hidden = !down.auth;
      return show('unavailable');
    }
    show('');
    offerLibraries();
    const rows = M.liveRows(data.live, prefs);
    set($('tabListenCount'), rows.length ? String(rows.length) : '');
    if (prefs.look === 'player') return drawPlayer(rows, now);
    drawListen(rows, now);
    drawHome(now);
    // A small placement opens on Listening while someone listens, else Home, decided once
    // sessions are in, and then stays where the user puts it.
    if (!chosen && data.live?.at) { select(M.firstPane(rows)); chosen = true; }
    else if (!shown) select('listen');
  }

  // The Libraries setting lists this server's libraries, offered again only when they change.
  function offerLibraries() {
    const options = M.libraryOptions(data);
    const key = JSON.stringify(options);
    if (!options.length || key === offered || !D.settings?.offer) return;
    offered = key;
    D.settings.offer('libraries', options).catch(() => { offered = ''; });
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    draw();
  }

  D.subscribe(state => {
    prefs = M.settings(state.settings);
    theme = state.theme?.mode === 'light' ? 'light' : 'dark';
    draw();
  });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'live' in next) data = next;
    draw();
  });
  D.settings?.onRefresh?.(() => { offered = ''; retry(); });

  window.addEventListener('resize', draw);
  $('status').addEventListener('click', event => {
    const kind = $('status').dataset.kind;
    if ((kind === 'stale' || kind === 'stopped') && !event.target.closest('button')) retry();
  });
  for (const tab of [$('tabListen'), $('tabHome')]) tab.addEventListener('click', () => { chosen = true; select(tab.dataset.pane); });
  const step = by => {
    const rows = data ? M.liveRows(data.live, prefs) : [];
    if (rows.length < 2) return;
    const i = Math.max(0, rows.findIndex(r => r.id === featuredId));
    featuredId = rows[(i + by + rows.length) % rows.length].id;
    draw();
  };
  $('pagerPrev').addEventListener('click', () => step(-1));
  $('pagerNext').addEventListener('click', () => step(1));
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // Ages ("6 min ago", "Updated 5 min ago") stay true: redraw every 15 seconds. Positions
  // move only when the connector reads new ones, which redraws at once.
  setInterval(draw, 15000);

  draw();
})();
