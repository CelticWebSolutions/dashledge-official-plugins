// Audiobookshelf view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads Audiobookshelf and emits {server, libraries, live,
// progress, listening}. Two looks, chosen per placement: Now Playing (the book being heard,
// large, in its cover's colour) and Library (covers to browse, a mini player, and a sheet
// for the one you tap). Either plays a book on this Mac through Dashledge's player
// (Dashledge.audio), which streams it from Audiobookshelf in byte ranges; the connector
// opens and syncs the Audiobookshelf session, so the phone and web player keep up.
(function () {
  const M = window.AbsModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const main = $('main');

  let data = null, stopped = '', theme = 'dark', prefs = M.settings(D.settings?.values);
  let featuredId = '', resumeId = '', railId = '', sheetItem = null, offered = '', tintFor = '';
  // Which look shows: the placement's choice, switched from the header for a while.
  let page = prefs.look, chaptersOpen = false;
  // The book that last played here, kept on the stage when it stops; books from browsing
  // and search, by ID, for the sheet; and each library's pages and the latest search.
  let staged = null;
  const extra = new Map();
  const browsing = new Map(); // libraryId → {items, page, more, busy, error}
  let search = null; // {query, libraryId, items, busy, error}
  // Dashledge's player, as it reports this package's audio; and what a tap would play.
  let audioState = null, local = null, note = '', noteTimer = 0, lastRate = 1;
  const targets = {np: null, sheet: null};

  const set = (node, text) => { if (node && node.textContent !== text) node.textContent = text; };
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const scaleOf = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dl-scale')) || 1;

  // ---- Covers: one request per item, in a bounded cache that asks again for a cover that
  // failed (model.js → artCache). Only paths the manifest allows.
  const cache = M.artCache({
    load: (path, fresh) => D.image(path, fresh ? {fresh: true} : {}),
    revoke: url => URL.revokeObjectURL(url),
    now: () => Date.now(),
  });
  // One cover in its box: the box keeps its square and a title card until the image is in.
  function paint(box, path, title, author, onLoad) {
    const img = box.querySelector('img');
    set(box.querySelector('.ph-title'), title || '');
    set(box.querySelector('.ph-author'), author || '');
    const id = M.isCover(path) ? path : '';
    if (box.dataset.art === id) { if (onLoad && box.classList.contains('loaded')) onLoad(img); return; }
    box.dataset.art = id;
    box.classList.remove('loaded');
    img.removeAttribute('src');
    if (!id) { if (onLoad) onLoad(null); return; }
    cache.get(id).then(async url => {
      if (box.dataset.art !== id) return;
      if (!url) { box.dataset.art = ''; if (onLoad) onLoad(null); return; }
      img.src = url;
      await img.decode().catch(() => {});
      if (box.dataset.art !== id) return;
      box.classList.add('loaded');
      if (onLoad) onLoad(img);
    });
  }
  function coverBox(cls) {
    const box = el('span', 'cover' + (cls ? ' ' + cls : ''));
    const ph = el('span', 'ph');
    ph.append(el('span', 'ph-title'), el('span', 'ph-author'));
    const img = el('img');
    img.alt = '';
    box.append(ph, img);
    return box;
  }
  const fill = (bar, f) => { bar.querySelector('.fill').style.transform = 'scaleX(' + Math.max(0, Math.min(1, f || 0)).toFixed(4) + ')'; };

  // ---- The cover's colour, read once per cover from a 24-pixel canvas (not in a frame
  // loop), and laid down as flat colours: no gradient under the moving progress.
  const tints = new Map();
  function applyTint(img, key) {
    const mode = main.dataset.mode;
    const id = key + '|' + mode;
    tintFor = id;
    let t = tints.get(id);
    if (t === undefined && img) {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 24;
        const g = c.getContext('2d', {willReadFrequently: true});
        g.drawImage(img, 0, 0, 24, 24);
        t = M.tint(g.getImageData(0, 0, 24, 24).data, mode);
      } catch { t = null; }
      tints.set(id, t);
      if (tints.size > 64) tints.delete(tints.keys().next().value);
    }
    if (tintFor !== id) return;
    for (const [k, v] of Object.entries({'--tint-bg': t?.backdrop, '--tint-surface': t?.surface, '--tint-glow': t?.glow})) {
      if (v) main.style.setProperty(k, v); else main.style.removeProperty(k);
    }
    main.dataset.tinted = t ? 'yes' : 'no';
  }

  // ---- Size: classes in reference pixels, so a placement lays out the same at any scale.
  function measure() {
    const s = scaleOf(), w = innerWidth / s, h = innerHeight / s;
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
    const totals = data && page === 'player' ? M.totals(data, prefs) : [];
    const sw = $('switch');
    sw.hidden = !data || !data.connected;
    sw.dataset.to = page === 'player' ? 'library' : 'player';
    set($('switchText'), page === 'player' ? 'Library' : 'Now Playing');
    sw.setAttribute('aria-label', page === 'player' ? 'Browse the library' : 'Back to Now Playing');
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
    $('playerStage').hidden = Boolean(id) || page !== 'player';
    $('libraryStage').hidden = Boolean(id) || page !== 'library';
    main.dataset.state = id || 'ready';
  }

  const whoLine = r => [r.who, r.state === 'paused' ? 'Paused' : 'Listening now'].filter(Boolean).join(' · ');

  // ---- Now Playing
  const localLine = r => r.status === 'loading' ? 'Starting on this Mac' : r.status === 'error' ? 'Couldn’t play on this Mac'
    : r.state === 'paused' ? 'Paused on this Mac' : 'Playing on this Mac';

  function drawPlayer(rows, now) {
    const live = M.paneState(data.live, now, M.MAX_AGE.live), prog = M.paneState(data.progress, now, M.MAX_AGE.progress);
    const going = M.progressRows(data.progress, {libraries: prefs.libraries, now});
    // What this Mac plays takes the stage; its Audiobookshelf session isn't listed again.
    // A book tapped in Continue listening comes onto the stage, ready to resume.
    const chosen = resumeId && (going.find(g => g.id === resumeId) || (staged?.id === resumeId ? staged : null));
    const f = local ? {kind: 'local', row: local} : chosen ? {kind: 'resume', row: chosen} : M.featured(rows, featuredId, going);
    const loading = !local && live.kind === 'loading' && prog.kind === 'loading';
    $('playerLoading').hidden = !loading;
    $('playerEmpty').hidden = loading || Boolean(f);
    $('np').hidden = !f;
    main.dataset.playing = f && f.kind !== 'resume' && f.row.state === 'playing' ? 'yes' : 'no';
    const mine = f?.kind === 'local';
    $('npTransport').hidden = !mine;
    targets.np = f?.kind === 'resume' && D.audio && f.row.itemId ? f.row : null;
    $('npActions').hidden = !targets.np;
    if (targets.np) prepare(targets.np);
    drawNote($('npNote'), Boolean(f));
    if (f) {
      const r = f.row, isLive = f.kind !== 'resume';
      if (f.kind === 'live') featuredId = r.id;
      paint($('npCover'), r.cover, r.title, r.author, img => applyTint(img, r.cover));
      set($('npPillText'), mine ? localLine(r) : isLive ? whoLine(r) : ['Pick up where you left off', r.when].filter(Boolean).join(' · '));
      set($('npTitle'), r.episode || r.title);
      set($('npEpisode'), r.episode ? r.title : '');
      $('npEpisode').hidden = !r.episode;
      set($('npAuthor'), r.episode ? r.author : [r.author, r.narrator ? 'Narrated by ' + r.narrator : ''].filter(Boolean).join('  ·  '));
      const ch = isLive ? r.chapter : null;
      $('npChapter').hidden = !ch;
      if (ch) {
        set($('npChapterN'), 'Chapter ' + ch.index + ' of ' + ch.count);
        set($('npChapterTitle'), ch.title && ch.title !== 'Chapter ' + ch.index ? ch.title : '');
        fill($('npChapterBar'), ch.progress);
        set($('npChapterElapsed'), ch.elapsed);
        set($('npChapterLeft'), ch.remaining);
      }
      // On this Mac, the chapter line opens the chapter list.
      const listable = mine && (audioState?.meta?.chapters?.length || 0) > 1;
      $('npChapterLine').disabled = !listable;
      $('npChapterLine').setAttribute('aria-label', listable ? 'Chapter ' + (ch ? ch.index + ' of ' + ch.count : '') + ': show all chapters' : '');
      if (!listable) $('npChapterLine').removeAttribute('aria-label');
      fill($('npBookBar'), r.progress);
      set($('npBookElapsed'), r.elapsed + (r.total ? ' / ' + r.total : ''));
      set($('npBookLeft'), r.left);
      $('npBookLeft').hidden = !r.left;
      set($('npDevice'), f.kind === 'live' ? [r.device, r.method].filter(Boolean).join(' · ') : '');
      $('npDevice').hidden = f.kind !== 'live' || !(r.device || r.method);
      // After the chapter line, which decides whether the Chapters chip shows.
      if (mine) drawTransport($('npTransport'), local);
    } else {
      applyTint(null, '');
    }
    drawListeners(f && f.kind === 'live' ? rows : [], f?.row?.id);
    // Continue listening beside it: what isn't on the stage already.
    const next = going.filter(g => !(f && (f.kind === 'resume' ? g.id === f.row.id : f.kind === 'local' && M.playKey(g) === local.key))).slice(0, 8);
    const list = $('upnextList');
    const old = new Map([...list.children].map(c => [c.dataset.id, c]));
    const items = next.map(g => {
      let b = old.get(g.id);
      if (!b) {
        b = el('button', 'up');
        b.type = 'button';
        b.dataset.id = g.id;
        const copy = el('span', 'up-copy');
        const bar = el('span', 'bar hairline');
        bar.append(el('span', 'fill'));
        copy.append(el('span', 'up-title'), el('span', 'up-sub'), bar);
        b.append(coverBox('up-cover'), copy, el('span', 'up-left'));
      }
      paint(b.querySelector('.cover'), g.cover, g.title, g.author);
      set(b.querySelector('.up-title'), g.episode || g.title);
      set(b.querySelector('.up-sub'), g.episode ? g.title : g.author);
      fill(b, g.progress);
      set(b.querySelector('.up-left'), g.left.replace(' left', ''));
      b.setAttribute('aria-label', (g.episode || g.title) + ', ' + g.left);
      b.onclick = () => { resumeId = g.id; say(''); };
      return b;
    });
    if (items.length !== list.children.length || items.some((c, i) => list.children[i] !== c)) list.replaceChildren(...items);
    $('upnext').hidden = !items.length;
    const w = M.week(data.listening);
    $('weekBox').hidden = !w;
    if (w) { set($('weekToday'), w.today + ' today'); drawWeek($('week'), w); }
    const side = !items.length && !w;
    main.dataset.side = side ? 'no' : 'yes';
  }

  // Everyone listening, as avatars: tap one to put their book on the stage.
  function drawListeners(rows, current) {
    const box = $('listeners');
    box.hidden = rows.length < 2;
    const old = new Map([...box.children].map(c => [c.dataset.id, c]));
    const next = rows.map(r => {
      let b = old.get(r.id);
      if (!b) {
        b = el('button', 'avatar');
        b.type = 'button';
        b.dataset.id = r.id;
        b.append(coverBox('avatar-cover'), el('span', 'avatar-initials'));
        b.addEventListener('click', () => { featuredId = b.dataset.id; resumeId = ''; draw(); });
      }
      paint(b.querySelector('.cover'), r.cover, r.title, r.author);
      set(b.querySelector('.avatar-initials'), r.who ? M.initials(r.who) : '');
      b.querySelector('.avatar-initials').hidden = !r.who;
      b.dataset.state = r.state;
      b.setAttribute('aria-pressed', String(r.id === current));
      b.setAttribute('aria-label', (r.episode || r.title) + (r.who ? ', ' + r.who : '') + (r.state === 'paused' ? ', paused' : ''));
      return b;
    });
    if (next.length !== box.children.length || next.some((c, i) => box.children[i] !== c)) box.replaceChildren(...next);
  }

  function drawWeek(box, w) {
    const key = JSON.stringify(w.bars);
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.replaceChildren(...w.bars.map(b => {
      const col = el('div', 'day' + (b.today ? ' today' : ''));
      const stem = el('span', 'day-stem');
      const bar = el('span', 'day-bar');
      bar.style.transform = 'scaleY(' + Math.max(b.minutes ? 0.06 : 0, b.height).toFixed(3) + ')';
      stem.append(bar);
      col.append(stem, el('span', 'day-name', b.day.slice(0, 1)));
      col.setAttribute('aria-label', b.day + ': ' + b.minutes + ' minutes');
      return col;
    }));
  }

  // ---- Library
  function drawLibrary(rows, now) {
    const st = M.shelfState(data, now);
    const going = M.progressRows(data.progress, {libraries: prefs.libraries, now});
    const rails = st.kind === 'ready' ? libraryRails(going, now) : [];
    if (!rails.some(r => r.id === railId)) railId = rails[0]?.id || '';
    const rail = rails.find(r => r.id === railId);
    // Chips in the bar choose the rail.
    const chips = $('chips');
    const canSearch = D.keyboard && M.bookLibraries(data, prefs.libraries).length > 0;
    const key = JSON.stringify([canSearch, rails.map(r => [r.id, r.label])]);
    if (chips.dataset.key !== key) {
      chips.dataset.key = key;
      const find = el('button', 'chip find');
      find.type = 'button';
      find.setAttribute('aria-label', 'Search books');
      find.append($('findIcon').content.cloneNode(true));
      find.addEventListener('click', findBooks);
      chips.replaceChildren(...(canSearch ? [find] : []), ...rails.map(r => {
        const b = el('button', 'chip', r.label);
        b.type = 'button';
        b.dataset.id = r.id;
        b.addEventListener('click', () => {
          if (r.library && browsing.get(r.library)?.error) browsing.delete(r.library); // tap again to retry
          railId = r.id; $('carousel').scrollLeft = 0; draw();
        });
        return b;
      }));
    }
    for (const b of chips.children) b.setAttribute('aria-pressed', String(b.dataset.id === railId));
    $('browseLoading').hidden = st.kind !== 'loading';
    $('browseFailed').hidden = st.kind !== 'failed';
    if (st.kind === 'failed') {
      set($('browseFailedText'), st.error);
      $('browseFailed').querySelector('[data-fix]').hidden = !st.auth;
    }
    const empty = st.kind === 'ready' && !rails.length;
    $('browseEmpty').hidden = !empty;
    if (empty) {
      const none = !(data.libraries?.items || []).length;
      set($('browseEmptyText'), none ? 'This server has no libraries this API key’s user can open.' : 'Nothing here yet: no books started and none added.');
      set($('browseEmptyAction'), none ? 'Check connection' : 'Choose libraries');
    }
    const box = $('carousel');
    box.hidden = !rail;
    const items = rail ? rail.items : [];
    if (rail?.library) more(rail.library, false);
    const pending = rail?.library ? browsing.get(rail.library) : rail?.id === 'search' ? search : null;
    const moreText = !pending ? '' : pending.error ? pending.error : pending.busy && !items.length ? 'Loading books…'
      : rail.id === 'search' && !items.length ? 'No books match “' + search.query + '”.' : '';
    $('browseMore').hidden = !moreText;
    set($('browseMore'), moreText);
    const old = new Map([...box.children].map(c => [c.dataset.id, c]));
    const next = items.map(i => {
      let t = old.get(i.id);
      if (!t) {
        t = el('button', 'tile');
        t.type = 'button';
        t.dataset.id = i.id;
        const c = coverBox('tile-cover');
        const bar = el('span', 'bar inset');
        bar.append(el('span', 'fill'));
        c.append(bar, el('span', 'tag'));
        t.append(c, el('span', 'tile-title'), el('span', 'tile-sub'));
      }
      paint(t.querySelector('.cover'), i.cover, i.title, i.author);
      set(t.querySelector('.tile-title'), i.episode || i.title);
      set(t.querySelector('.tile-sub'), i.episode ? i.title : i.author);
      const bar = t.querySelector('.bar');
      bar.hidden = !i.progress;
      if (i.progress) fill(bar, i.progress);
      const tag = t.querySelector('.tag');
      const text = i.progress ? i.left.replace(' left', ' left') : i.when;
      set(tag, text || '');
      tag.hidden = !text;
      t.setAttribute('aria-label', (i.episode || i.title) + (i.author ? ' by ' + i.author : '') + (text ? ', ' + text : ''));
      t.onclick = () => (rail.extra ? openSheet({kind: 'extra', id: i.id}) : openSheet({kind: railId === 'continue' ? 'progress' : 'recent', id: i.id, rail: railId}));
      return t;
    });
    if (next.length !== box.children.length || next.some((c, i) => box.children[i] !== c)) box.replaceChildren(...next);
    // The mini player first: it takes height from the carousel.
    drawMini(rows);
    fitCarousel();
  }

  // The shelves, then each book library whole, then the latest search.
  function libraryRails(going, now) {
    const rails = M.shelves(data, {libraries: prefs.libraries, now});
    for (const lib of M.bookLibraries(data, prefs.libraries)) {
      const b = browsing.get(lib.id);
      const items = M.browseRows(b?.items, going);
      for (const i of items) extra.set(i.id, i);
      rails.push({id: 'all-' + lib.id, label: lib.label, items, library: lib.id, extra: true});
    }
    if (search) {
      const items = M.browseRows(search.items, going);
      for (const i of items) extra.set(i.id, i);
      rails.push({id: 'search', label: '“' + search.query + '”', items, extra: true});
    }
    return rails;
  }
  // A library's next page of books; `next` asks for one more page after what's loaded.
  async function more(libraryId, next) {
    let b = browsing.get(libraryId);
    if (b && (b.busy || (!next && (b.items.length || b.error)) || (next && !b.more))) return;
    if (!b) { b = {items: [], page: -1, more: true, busy: false, error: ''}; browsing.set(libraryId, b); }
    b.busy = true;
    b.error = '';
    try {
      const reply = await D.command('browse', {libraryId, page: b.page + 1});
      b.items = b.items.concat(reply?.items || []);
      b.page = reply?.page ?? b.page + 1;
      b.more = Boolean(reply?.more);
    } catch (error) {
      b.error = reason(error);
    } finally {
      b.busy = false;
    }
    draw();
  }
  // Search with Dashledge's keyboard: matches show beside the keys as you type; tap one for
  // its sheet, or Search for a shelf of them.
  async function findBooks() {
    if (!D.keyboard) return;
    const rail = libraryRails([], Date.now()).find(r => r.id === railId);
    const libraryId = rail?.library || M.bookLibraries(data, prefs.libraries)[0]?.id;
    if (!libraryId) return;
    const lookup = async text => {
      const q = String(text || '').trim();
      if (q.length < 2) return [];
      const reply = await D.command('browse', {libraryId, query: q});
      return reply?.items || [];
    };
    let answer;
    try {
      answer = await D.keyboard.open({title: 'Search books', value: search?.query || '', actionLabel: 'Search',
        suggest: async text => {
          const items = await lookup(text);
          for (const i of M.browseRows(items)) extra.set(i.id, i);
          return items.slice(0, 8).map(i => ({id: i.id, title: i.title, detail: i.author}));
        }});
    } catch (error) { say(reason(error)); return; }
    if (!answer) return;
    const text = typeof answer === 'string' ? answer : answer.text;
    const picked = typeof answer === 'object' ? answer.id : null;
    if (picked && extra.has(picked)) { openSheet({kind: 'extra', id: picked}); return; }
    const query = String(text || '').trim();
    if (!query) return;
    search = {query, libraryId, items: [], busy: true, error: ''};
    railId = 'search';
    draw();
    try { search.items = await lookup(query); } catch (error) { search.error = reason(error); }
    search.busy = false;
    $('carousel').scrollLeft = 0;
    draw();
  }

  // Covers as large as the carousel's height allows, captions included.
  function fitCarousel() {
    const box = $('carousel');
    if (!box.clientHeight) return;
    const s = scaleOf(), short = main.dataset.h === 'short';
    // Padding above and below, the cover's gap, and the two caption lines, in reference pixels.
    const around = short ? 8 + 10 + 2 : 8 + 20 + 8 + 4 + 22 + 19;
    const cover = Math.max(64, Math.min(340, Math.floor(box.clientHeight / s - around - 4)));
    box.style.setProperty('--cover', 'calc(' + cover + 'px*var(--s))');
  }

  // The mini player: whoever is listening, first playing; tap for the sheet.
  function drawMini(rows) {
    const r = local || rows.find(x => x.state === 'playing') || rows[0];
    const mini = $('mini');
    mini.hidden = !r;
    main.dataset.mini = r ? 'yes' : 'no';
    if (!r) return;
    mini.dataset.id = r.id;
    mini.dataset.state = r.state;
    mini.dataset.local = r.local ? 'yes' : 'no';
    $('miniToggle').hidden = !r.local;
    if (r.local) drawToggle($('miniToggle'), r);
    paint($('miniCover'), r.cover, r.title, r.author, img => applyTint(img, r.cover));
    set($('miniTitle'), r.episode || r.title);
    set($('miniSub'), r.chapter ? 'Chapter ' + r.chapter.index + (r.chapter.title && r.chapter.title !== 'Chapter ' + r.chapter.index ? ' · ' + r.chapter.title : '') : r.author);
    set($('miniLeft'), r.left);
    const others = r.local ? rows.length : rows.length - 1;
    set($('miniWho'), r.local ? (others ? '+' + others : '') : [r.who, others ? '+' + others : ''].filter(Boolean).join(' ') || (r.state === 'paused' ? 'Paused' : ''));
    $('miniWho').hidden = !$('miniWho').textContent;
    fill($('miniBar'), r.progress);
    $('miniOpen').setAttribute('aria-label', (r.local ? localLine(r) : 'Now playing') + ': ' + (r.episode || r.title) + (r.who ? ', ' + r.who : ''));
  }

  // ---- The sheet for one item: live, in progress, or newly added.
  function findItem(ref, rows, now) {
    if (!ref || !data) return null;
    if (ref.kind === 'local') return local ? {kind: 'local', row: local} : null;
    if (ref.kind === 'live') { const r = rows.find(x => x.id === ref.id); return r ? {kind: 'live', row: r} : null; }
    if (ref.kind === 'extra') {
      const r = extra.get(ref.id);
      return r ? {kind: r.progress > 0 ? 'progress' : 'browse', row: r} : null;
    }
    const rails = M.shelves(data, {libraries: prefs.libraries, now});
    for (const rail of rails) {
      if (ref.rail && rail.id !== ref.rail) continue;
      if (ref.kind === 'progress' && rail.id !== 'continue') continue;
      const r = rail.items.find(i => i.id === ref.id);
      if (r) return {kind: ref.kind, row: r};
    }
    return null;
  }
  function openSheet(ref) { sheetItem = ref; draw(); $('sheetClose').focus({preventScroll: true}); }
  function closeSheet() { sheetItem = null; draw(); }
  function drawSheet(rows, now) {
    const found = findItem(sheetItem, rows, now);
    const sheet = $('sheet');
    sheet.hidden = !found;
    if (!found) { sheetItem = null; return; }
    const {kind, row: r} = found;
    paint($('sheetCover'), r.cover, r.title, r.author);
    const here = kind === 'local' || Boolean(local && M.playKey(r) === local.key);
    set($('sheetKicker'), here ? localLine(local) : kind === 'live' ? whoLine(r) : kind === 'progress' ? 'Continue listening' + (r.when ? ' · ' + r.when : '') : kind === 'browse' ? 'In your library' : (r.kind === 'podcast' ? 'New episode' : 'New book') + (r.when ? ' · ' + r.when : ''));
    set($('sheetTitle'), r.episode || r.title);
    set($('sheetEpisode'), r.episode ? r.title : '');
    $('sheetEpisode').hidden = !r.episode;
    set($('sheetAuthor'), r.author);
    const facts = [];
    if (r.narrator) facts.push(['Narrated by', r.narrator]);
    if (r.series) facts.push(['Series', r.series]);
    if ((kind === 'live' || kind === 'local') && r.chapter) facts.push(['Chapter', r.chapter.index + ' of ' + r.chapter.count + (r.chapter.title ? ' · ' + r.chapter.title : '')]);
    if (kind === 'live' && r.device) facts.push(['Playing on', r.device]);
    const length = r.length || r.total;
    if (length) facts.push(['Length', length]);
    const fkey = JSON.stringify(facts), fbox = $('sheetFacts');
    if (fbox.dataset.key !== fkey) {
      fbox.dataset.key = fkey;
      fbox.replaceChildren(...facts.map(([k, v]) => { const d = el('div'); d.append(el('dt', '', k), el('dd', '', v)); return d; }));
    }
    const playing = here;
    const hasProgress = !playing && kind !== 'recent' && r.progress > 0;
    $('sheetProgress').hidden = !hasProgress;
    if (hasProgress) {
      fill($('sheetBar'), r.progress);
      set($('sheetElapsed'), Math.round(r.progress * 100) + '%' + (r.elapsed ? ' · ' + r.elapsed : ''));
      set($('sheetLeft'), r.left);
    }
    // This Mac's player for what plays here; Play or Resume for the rest (not for someone
    // else's session: that's theirs).
    $('sheetTransport').hidden = !playing;
    if (playing) drawTransport($('sheetTransport'), local, true);
    targets.sheet = !playing && kind !== 'live' && D.audio && r.itemId ? r : null;
    $('sheetActions').hidden = !targets.sheet;
    if (targets.sheet) {
      prepare(targets.sheet);
      set($('sheetPlayText'), kind === 'progress' ? 'Resume' : 'Play');
      $('sheetFinish').hidden = kind !== 'progress';
    }
    drawNote($('sheetNote'), true);
  }

  // ---- The playing book's chapters, over either look.
  function drawChapters() {
    const list = local ? M.chapterList(audioState?.meta?.chapters, local.position) : [];
    const open = chaptersOpen && list.length > 1;
    const box = $('chapters');
    const opening = open && box.hidden;
    box.hidden = !open;
    if (!open) { chaptersOpen = false; return; }
    const holder = $('chapterList');
    const key = JSON.stringify(list.map(c => [c.start, c.title, c.current]));
    if (holder.dataset.key !== key) {
      holder.dataset.key = key;
      holder.replaceChildren(...list.map(c => {
        const b = el('button', 'chapter');
        b.type = 'button';
        b.dataset.start = String(c.start);
        b.setAttribute('aria-current', c.current ? 'true' : 'false');
        b.append(el('span', 'chapter-n', String(c.index)), el('span', 'chapter-title', c.title), el('span', 'chapter-at', c.at));
        b.setAttribute('aria-label', 'Chapter ' + c.index + ': ' + c.title + ', at ' + c.at);
        return b;
      }));
    }
    if (opening) {
      holder.querySelector('[aria-current="true"]')?.scrollIntoView({block: 'center'});
      $('chaptersClose').focus({preventScroll: true});
    }
  }
  const closeChapters = () => { chaptersOpen = false; draw(); };

  // ---- Playing on this Mac
  // A transport, built once per box from the template.
  function drawTransport(box, r, withBar = false) {
    if (!box.firstElementChild) {
      box.append($('transportTpl').content.cloneNode(true));
      if (withBar) {
        const p = el('div', 'transport-progress');
        const bar = el('div', 'bar thick');
        bar.append(el('span', 'fill'));
        const times = el('p', 'times');
        times.append(el('span', 't-at'), el('span', 't-left'));
        p.append(bar, times);
        box.prepend(p);
      }
    }
    const chapters = audioState?.meta?.chapters;
    for (const op of ['prev', 'next']) {
      const b = box.querySelector('[data-op="' + op + '"]');
      b.hidden = !(chapters && chapters.length > 1);
      b.disabled = M.chapterJump(chapters, r.position, op === 'next' ? 1 : -1) === null;
    }
    // On the stage, the chapter line opens the list where it shows; the chip stands in elsewhere.
    const lineShows = box.id === 'npTransport' && $('npChapterLine').getClientRects().length > 0;
    box.querySelector('[data-op="chapters"]').hidden = !(chapters && chapters.length > 1) || lineShows;
    drawToggle(box.querySelector('[data-op="toggle"]'), r);
    set(box.querySelector('.rate-label'), r.rateLabel);
    set(box.querySelector('.sleep-label'), r.sleepLabel);
    box.querySelector('[data-op="sleep"]').setAttribute('aria-pressed', String(r.sleep != null));
    box.querySelector('[data-op="rate"]').setAttribute('aria-pressed', String(Math.abs(r.rate - 1) > 0.01));
    box.dataset.status = r.status;
    const p = box.querySelector('.transport-progress');
    if (p) {
      fill(p, r.progress);
      set(p.querySelector('.t-at'), r.elapsed + (r.total ? ' / ' + r.total : ''));
      set(p.querySelector('.t-left'), r.left);
    }
  }
  function drawToggle(b, r) {
    const on = r.status === 'playing' || r.status === 'loading';
    b.dataset.on = on ? 'yes' : 'no';
    b.setAttribute('aria-label', on ? 'Pause' : 'Play');
  }
  function drawNote(box, visible) {
    const text = note || (local?.status === 'error' ? (local.error || 'Dashledge couldn’t play this file.') + ' Tap play to try again.' : '');
    box.hidden = !visible || !text;
    set(box, text);
  }
  function say(text) {
    note = text;
    clearTimeout(noteTimer);
    if (text) noteTimer = setTimeout(() => { note = ''; draw(); }, 8000);
    draw();
  }
  const reason = error => String(error?.message || error || 'Something went wrong.').slice(0, 200);

  // Tracks and chapters for a book, read ahead of the tap (the connector's GET starts
  // nothing), so Play starts at once: Dashledge plays only within a moment of a tap.
  const prepared = new Map();
  function prepare(row) {
    const key = M.playKey(row);
    const hit = prepared.get(key);
    if (hit && (hit.pending || Date.now() - hit.at < 120000)) return hit;
    const entry = {at: Date.now(), pending: true, value: null, error: null};
    entry.promise = D.command('prepare', {itemId: row.itemId, episodeId: row.episodeId || ''})
      .then(value => { entry.value = value; return value; }, error => { entry.error = error; throw error; })
      .finally(() => { entry.pending = false; });
    entry.promise.catch(() => {});
    prepared.set(key, entry);
    if (prepared.size > 24) prepared.delete(prepared.keys().next().value);
    return entry;
  }
  async function play(row) {
    if (!row || !D.audio) return;
    say('');
    const key = M.playKey(row);
    let entry = prepared.get(key);
    if (entry?.error) { prepared.delete(key); entry = null; }
    entry = entry || prepare(row);
    try {
      const p = entry.value || await entry.promise;
      await D.audio.play({tracks: p.tracks, position: p.position, rate: lastRate, key: p.key, meta: p.meta});
    } catch (error) {
      if (entry.error) prepared.delete(key);
      say(reason(error));
    }
  }
  async function control(op) {
    const a = D.audio;
    if (!a || !local) return;
    try {
      // After a failure the player needs the book again, not a resume of what failed.
      if (op === 'toggle' && local.status === 'error') return play(local);
      if (op === 'toggle') await (local.status === 'playing' || local.status === 'loading' ? a.pause() : a.resume());
      else if (op === 'chapters') { chaptersOpen = true; draw(); }
      else if (op === 'back') await a.skip(-15);
      else if (op === 'ahead') await a.skip(30);
      else if (op === 'prev' || op === 'next') {
        const to = M.chapterJump(audioState?.meta?.chapters, local.position, op === 'next' ? 1 : -1);
        if (to !== null) await a.seek(to);
      } else if (op === 'rate') await a.rate(M.nextRate(local.rate));
      else if (op === 'sleep') await a.sleep(M.nextSleep(local.sleep));
      else if (op === 'stop') {
        // What stopped stays where it was, ready to resume, rather than the next book.
        staged = M.stoppedRow(local);
        resumeId = staged?.id || '';
        if (staged) extra.set(staged.id, staged);
        if (sheetItem?.kind === 'local' && staged) sheetItem = {kind: 'extra', id: staged.id};
        await a.stop();
      }
      else if (op === 'bookmark') {
        const at = local.position;
        await D.command('bookmark', {itemId: local.itemId, time: at, title: local.chapter?.title || 'Bookmark at ' + M.clock(at)});
        say('Bookmarked at ' + M.clock(at) + '.');
      }
    } catch (error) {
      say(reason(error));
    }
  }
  async function finish(row) {
    try {
      await D.command('finish', {itemId: row.itemId, episodeId: row.episodeId || ''});
      prepared.delete(M.playKey(row));
      closeSheet();
    } catch (error) {
      say(reason(error));
    }
  }
  function heard(state) {
    audioState = state && typeof state === 'object' ? state : null;
    local = M.localRow(audioState);
    if (local) lastRate = local.rate;
    // What it last heard moves the book's position: read it again before the next play.
    if (audioState?.key) prepared.delete(audioState.key);
    if (local) { staged = M.stoppedRow(local); extra.set(staged.id, staged); }
    if (!local && sheetItem?.kind === 'local') sheetItem = staged ? {kind: 'extra', id: staged.id} : null;
    if (!local) chaptersOpen = false;
    draw();
  }

  function draw() {
    const now = Date.now();
    measure();
    main.dataset.look = page;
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
    const rows = M.withoutLocal(M.liveRows(data.live, prefs), local);
    if (page === 'player') { $('chips').replaceChildren(); $('chips').dataset.key = ''; drawPlayer(rows, now); }
    else drawLibrary(rows, now);
    if (page === 'library') drawSheet(rows, now);
    drawChapters();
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
    const before = prefs.look;
    prefs = M.settings(state.settings);
    if (prefs.look !== before) page = prefs.look;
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
  $('miniOpen').addEventListener('click', () => openSheet($('mini').dataset.local === 'yes' ? {kind: 'local'} : {kind: 'live', id: $('mini').dataset.id}));
  $('sheetFinish').addEventListener('click', () => { if (targets.sheet) finish(targets.sheet); });
  $('sheetClose').addEventListener('click', closeSheet);
  $('switch').addEventListener('click', () => { page = $('switch').dataset.to === 'library' ? 'library' : 'player'; sheetItem = null; draw(); });
  $('chaptersClose').addEventListener('click', closeChapters);
  $('chapters').addEventListener('click', event => {
    if (event.target === $('chapters')) return closeChapters();
    const b = event.target.closest('.chapter');
    if (b && D.audio && local) { D.audio.seek(Number(b.dataset.start)).catch(error => say(reason(error))); closeChapters(); }
  });
  // Near the end of a whole library, its next page.
  $('carousel').addEventListener('scroll', () => {
    const box = $('carousel');
    const lib = railId.startsWith('all-') ? railId.slice(4) : '';
    if (lib && box.scrollLeft + box.clientWidth > box.scrollWidth - box.clientWidth) more(lib, true);
  }, {passive: true});
  $('sheet').addEventListener('click', event => { if (event.target === $('sheet')) closeSheet(); });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (chaptersOpen) closeChapters(); else if (sheetItem) closeSheet();
  });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.hasAttribute('data-retry')) retry();
    if (target.dataset.op) control(target.dataset.op);
    if (target.dataset.play) play(targets[target.dataset.play]);
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // Ages ("6 min ago", "Updated 5 min ago") stay true: redraw every 15 seconds. Positions
  // move only when the connector reads new ones, which redraws at once.
  setInterval(draw, 15000);
  if (D.audio) {
    D.audio.onState(heard);
    D.audio.state().then(heard, () => {});
  }

  draw();
})();
