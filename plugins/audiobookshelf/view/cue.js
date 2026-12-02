// ChapterCue: the wide app. On a wide, tall placement (the Edge's full width) the widget is a
// whole audiobook app: a rail of screens (Now Playing, Library, Series, Authors, Search),
// the screen, and a dock for what plays here. view.js keeps the player, the covers and the
// cover's colour, and calls `draw` with what it knows; this file only lays screens out and
// asks the connector for series, authors and books. Text goes in as text.
(function () {
  window.ChapterCue = function create(api) {
    const {D, M, el, set, paint, coverBox, fill} = api;
    const $ = id => document.getElementById(id);
    const main = $('main');

    let stack = null;
    let ctx = null;
    const known = new Map(); // row id → row, for the book page
    const lists = new Map(); // 'series:lib' | 'authors:lib' | 'books:by:id' | 'search' → {items, page, more, busy, error, label, total}
    const contents = new Map(); // itemId → {tab, marks, history, confirm}
    let libraryId = '';

    // ---- Icons, cloned from the template by name.
    const icon = name => {
      const svg = $('cueIcons').content.querySelector('[data-i="' + name + '"]');
      const n = svg ? svg.cloneNode(true) : document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      n.setAttribute('aria-hidden', 'true');
      n.classList.add('ci');
      return n;
    };
    for (const s of document.querySelectorAll('#cue [data-icon]')) s.replaceWith(icon(s.dataset.icon));
    const button = (cls, text, iconName) => {
      const b = el('button', cls);
      b.type = 'button';
      if (iconName) b.append(icon(iconName));
      if (text) b.append(el('span', '', text));
      return b;
    };
    const label = (b, text) => { if (b.getAttribute('aria-label') !== text) b.setAttribute('aria-label', text); };
    // Keyed children: reuse a node per key, replace the list only when its order changes.
    function sync(box, items, key, make, update) {
      const old = new Map([...box.children].map(c => [c.dataset.key, c]));
      const next = items.map((item, i) => {
        const k = key(item, i);
        let n = old.get(k);
        if (!n) { n = make(item); n.dataset.key = k; }
        update(n, item);
        return n;
      });
      if (next.length !== box.children.length || next.some((c, i) => box.children[i] !== c)) box.replaceChildren(...next);
    }

    // ---- Where we are.
    const top = () => stack[stack.length - 1];
    function go(to) { stack = M.navigate(stack, to); main.querySelector('.cue-main').scrollTop = 0; api.redraw(); }
    function goBack() { stack = M.back(stack); api.redraw(); }
    const remember = row => { if (row?.id) known.set(row.id, row); if (known.size > 400) known.delete(known.keys().next().value); return row; };
    const openBook = row => { if (!row) return; remember(row); go({name: 'book', id: row.id}); };

    // ---- Lists from the connector, a page at a time.
    async function load(key, command, args, next) {
      let l = lists.get(key);
      if (l && (l.busy || (!next && (l.items.length || l.error || l.done)) || (next && !l.more))) return l;
      if (!l) { l = {items: [], page: -1, more: true, busy: false, error: '', label: '', done: false}; lists.set(key, l); }
      l.busy = true; l.error = '';
      try {
        const reply = await D.command(command, {...args, page: l.page + 1});
        if (Array.isArray(reply?.items)) l.items = l.items.concat(reply.items);
        l.page = reply?.page ?? l.page + 1;
        l.more = Boolean(reply?.more);
        l.label = reply?.label || l.label;
        l.total = reply?.total ?? l.items.length;
        l.done = !l.more;
      } catch (error) {
        l.error = api.reason(error);
      } finally {
        l.busy = false;
      }
      api.redraw();
      return l;
    }

    // ---- Rail
    function drawRail() {
      const at = M.railOf(stack);
      for (const b of document.querySelectorAll('#cueRail [data-root]')) {
        const on = b.dataset.root === at;
        b.classList.toggle('on', on);
        if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
      }
      $('cueSearchRail').hidden = !D.keyboard || !libraries().length;
      for (const b of document.querySelectorAll('#cueRail [data-root="series"],#cueRail [data-root="authors"]')) b.hidden = !libraries().length;
      const playing = ctx.local && ctx.local.state === 'playing';
      $('cueRail').querySelector('[data-root="now"]').dataset.live = playing ? 'yes' : 'no';
      const r = M.ring(ctx.data.listening, ctx.prefs.goal);
      const foot = $('cueFoot');
      foot.hidden = !ctx.data.listening?.at;
      if (foot.hidden) return;
      $('cueArc').style.strokeDasharray = r.dash + ' ' + r.length;
      foot.dataset.met = r.met ? 'yes' : 'no';
      foot.dataset.goal = r.goal && r.dash > 0 ? 'yes' : 'no';
      set($('cueToday'), String(r.minutes));
      set($('cueGoal'), r.goal ? 'of ' + r.goal + ' min' : 'min today');
      set($('cueStreak'), r.streak > 1 ? r.streak + '-day streak' : '');
      $('cueStreak').hidden = r.streak < 2;
      label(foot, r.minutes + ' minutes today' + (r.goal ? ' of a ' + r.goal + ' minute goal' : '') + (r.streak > 1 ? ', ' + r.streak + '-day streak' : ''));
      foot.setAttribute('role', 'img');
    }
    const libraries = () => M.bookLibraries(ctx.data, ctx.prefs.libraries);
    function chosenLibrary() {
      const libs = libraries();
      if (!libs.some(l => l.id === libraryId)) libraryId = libs[0]?.id || '';
      return libraryId;
    }

    // ---- Contents: chapters, bookmarks and history, for any book.
    function contentState(itemId) {
      let c = contents.get(itemId);
      if (!c) { c = {tab: 'chapters', marks: null, history: null, confirm: -1}; contents.set(itemId, c); }
      if (contents.size > 24) contents.delete(contents.keys().next().value);
      return c;
    }
    async function loadContents(row, which) {
      const c = contentState(row.itemId);
      const tab = which || c.tab;
      try {
        if (tab === 'bookmarks' && !c.marks) { c.marks = 'loading'; c.marks = await D.command('bookmarks', {itemId: row.itemId}); }
        if (tab === 'history' && !c.history) { c.history = 'loading'; c.history = await D.command('history', {itemId: row.itemId, episodeId: row.episodeId || ''}); }
      } catch (error) {
        if (tab === 'bookmarks') c.marks = {error: api.reason(error)}; else c.history = {error: api.reason(error)};
      }
      api.redraw();
    }
    // Go to a time in a book: seek if it plays here, else play it from there.
    function goTo(row, at) {
      if (ctx.local && M.playKey(ctx.local) === M.playKey(row)) return D.audio?.seek(at).catch(error => api.say(api.reason(error)));
      return api.play(row, at);
    }
    async function editMark(row, i, remove) {
      const c = contentState(row.itemId);
      const m = (Array.isArray(c.marks) ? M.bookmarkRows(c.marks) : [])[i];
      if (!m) return;
      try {
        if (remove) {
          if (c.confirm !== i) { c.confirm = i; api.redraw(); setTimeout(() => { if (c.confirm === i) { c.confirm = -1; api.redraw(); } }, 4000); return; }
          c.confirm = -1;
          await D.command('editBookmark', {itemId: row.itemId, time: m.time, remove: true});
        } else {
          const answer = D.keyboard ? await D.keyboard.open({title: 'Rename bookmark', value: m.title, actionLabel: 'Rename'}) : null;
          const text = String((typeof answer === 'object' ? answer?.text : answer) || '').trim();
          if (!text || text === m.title) return;
          await D.command('editBookmark', {itemId: row.itemId, time: m.time, title: text});
        }
        c.marks = null;
        loadContents(row);
      } catch (error) { api.say(api.reason(error)); }
    }
    function buildPanel() {
      const p = el('section', 'cue-panel');
      const tabs = el('div', 'cue-tabs');
      tabs.setAttribute('role', 'tablist');
      for (const [t, text] of [['read', 'Read along'], ['chapters', 'Chapters'], ['bookmarks', 'Bookmarks'], ['history', 'History']]) {
        const b = button('cue-chip', text);
        b.dataset.tab = t;
        b.setAttribute('role', 'tab');
        b.append(el('small', 'n'));
        tabs.append(b);
      }
      const list = el('div', 'cue-list');
      list.setAttribute('role', 'tabpanel');
      const read = el('div', 'cue-read');
      const tag = el('p', 'cue-read-tag', 'From the book’s transcript · tap a line to go there');
      p.append(tabs, read, list, el('p', 'cue-empty-line'), tag);
      p.addEventListener('click', event => {
        const row = p._row;
        if (!row) return;
        const c = contentState(row.itemId);
        const t = event.target.closest('[data-tab]');
        if (t) { c.tab = t.dataset.tab; c.chosen = true; c.confirm = -1; api.redraw(); return loadContents(row); }
        const edit = event.target.closest('[data-rename],[data-remove]');
        if (edit) return editMark(row, Number(edit.dataset.rename ?? edit.dataset.remove), edit.hasAttribute('data-remove'));
        const go = event.target.closest('[data-at]');
        if (go) goTo(row, Number(go.dataset.at));
      });
      return p;
    }
    function drawPanel(p, row, chapters, position, readAlong) {
      p._row = row;
      const c = contentState(row.itemId);
      const list = M.chapterList(chapters, position);
      // A book with a transcript opens on Read along until another tab is chosen. Without
      // chapters (or before they arrive) Bookmarks shows, but Chapters stays chosen.
      let tab = readAlong && !c.chosen ? 'read' : c.tab;
      if (tab === 'read' && !readAlong) tab = 'chapters';
      if (tab === 'chapters' && list.length < 2) tab = 'bookmarks';
      p.dataset.tab = tab;
      if (tab === 'read') { drawRead(p, row, c, position); return tabsOnly(p, tab, list, c, readAlong); }
      if (tab !== 'chapters' && ((tab === 'bookmarks' && !c.marks) || (tab === 'history' && !c.history))) loadContents(row, tab);
      tabsOnly(p, tab, list, c, readAlong);
      let rows = [], empty = '';
      if (tab === 'chapters') {
        rows = list.map(ch => ({key: 'c' + ch.start, at: ch.start, n: String(ch.index), title: ch.title, side: ch.at, current: ch.current,
          label: 'Chapter ' + ch.index + ': ' + ch.title + ', at ' + ch.at}));
      } else {
        const got = tab === 'bookmarks' ? c.marks : c.history;
        if (got === 'loading' || got === null) empty = 'Loading…';
        else if (got?.error) empty = got.error;
        else if (tab === 'bookmarks') {
          rows = M.bookmarkRows(got).map((b, i) => ({key: 'b' + b.time + b.title, at: b.time, n: b.at, title: b.title, side: '', mark: i, label: 'Bookmark ' + b.title + ' at ' + b.at}));
          if (!rows.length) empty = 'No bookmarks in this book yet. Tap the bookmark button while it plays.';
        } else {
          rows = M.historyRows(got, Date.now()).map(h => ({key: 'h' + h.time + h.when, at: h.time, n: h.at, title: [h.when, h.device].filter(Boolean).join(' · '),
            side: 'Go back', label: 'Go back to ' + h.at + ', where you stopped ' + h.when}));
          if (!rows.length) empty = 'No earlier listening in this book.';
        }
      }
      const emptyLine = p.querySelector('.cue-empty-line');
      emptyLine.hidden = !empty;
      set(emptyLine, empty);
      const box = p.querySelector('.cue-list');
      const key = JSON.stringify([row.itemId, tab, rows.map(r => [r.key, r.current]), c.confirm]);
      if (box.dataset.key === key) return;
      const fresh = box.dataset.item !== row.itemId + tab;
      box.dataset.key = key;
      box.dataset.item = row.itemId + tab;
      box.replaceChildren(...rows.map(r => {
        const line = el('div', 'cue-line');
        const b = el('button', 'cue-ch');
        b.type = 'button';
        b.dataset.at = String(r.at);
        if (r.current) b.setAttribute('aria-current', 'true');
        b.append(el('em', '', r.n), el('b', '', r.title), el('span', '', r.side));
        label(b, r.label);
        line.append(b);
        if (r.mark !== undefined) {
          const rename = el('button', 'cue-mini');
          rename.type = 'button';
          rename.dataset.rename = String(r.mark);
          label(rename, 'Rename ' + r.title);
          rename.append($('renameIcon').content.cloneNode(true));
          const del = el('button', 'cue-mini' + (c.confirm === r.mark ? ' danger' : ''), c.confirm === r.mark ? 'Delete' : '');
          del.type = 'button';
          del.dataset.remove = String(r.mark);
          label(del, c.confirm === r.mark ? 'Delete ' + r.title + ' now' : 'Delete ' + r.title);
          if (c.confirm !== r.mark) del.append($('deleteIcon').content.cloneNode(true));
          line.append(rename, del);
        }
        return line;
      }));
      if (fresh) box.querySelector('[aria-current="true"]')?.scrollIntoView({block: 'center'});
    }

    function tabsOnly(p, tab, list, c, readAlong) {
      for (const b of p.querySelector('.cue-tabs').children) {
        b.hidden = (b.dataset.tab === 'chapters' && list.length < 2) || (b.dataset.tab === 'read' && !readAlong);
        const on = b.dataset.tab === tab;
        b.classList.toggle('on', on);
        b.setAttribute('aria-selected', String(on));
        set(b.querySelector('.n'), b.dataset.tab === 'chapters' ? String(list.length) : b.dataset.tab === 'bookmarks' && Array.isArray(c.marks) && c.marks.length ? String(c.marks.length) : '');
      }
    }

    // ---- Read along: the transcript's lines around where the book is, the current one bold.
    // The connector parses the transcript once and hands over a window of it at a time.
    async function loadRead(row, c, at) {
      const r = c.read || (c.read = {from: 0, to: 0, cues: [], busy: false, error: ''});
      r.busy = true; r.error = '';
      const from = Math.max(0, at - 120), to = at + 900;
      try {
        const reply = await D.command('transcript', {itemId: row.itemId, from, to});
        r.cues = Array.isArray(reply?.cues) ? reply.cues : [];
        r.from = from; r.to = to; r.none = reply?.available === false;
      } catch (error) { r.error = api.reason(error); r.to = 0; r.failedAt = Date.now(); }
      r.busy = false;
      api.redraw();
    }
    function drawRead(p, row, c, at) {
      const r = c.read;
      const want = !r || (!r.busy && !(r.error && Date.now() - (r.failedAt || 0) < 30000) && (at < r.from || at > r.to - 60));
      if (want) loadRead(row, c, at);
      const box = p.querySelector('.cue-read');
      const cues = r?.cues || [];
      let i = -1;
      for (let k = 0; k < cues.length && cues[k][0] <= at; k++) i = k;
      const first = Math.max(0, i - 2), shown = cues.slice(first, first + 7);
      const empty = r?.error || (r?.none ? 'This book has no transcript.' : !cues.length ? (r?.busy || !r ? 'Loading the transcript…' : 'No words here.') : '');
      const line = p.querySelector('.cue-empty-line');
      line.hidden = !empty;
      set(line, empty);
      const key = row.itemId + ':' + first + ':' + i + ':' + shown.length;
      if (box.dataset.key === key) return;
      box.dataset.key = key;
      sync(box, shown, q => String(q[0]), q => {
        const b = el('button', 'cue-rl');
        b.type = 'button';
        b.addEventListener('click', () => goTo(p._row, b._at));
        return b;
      }, (b, q) => {
        b._at = q[0];
        set(b, q[2]);
        const n = cues.indexOf(q);
        b.dataset.when = n < i ? 'past' : n === i ? 'now' : n === i + 1 ? 'soon' : 'later';
        if (n === i) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
        label(b, 'Go to ' + M.clock(q[0]) + ': ' + q[2]);
      });
    }

    // ---- Transport, for what plays here.
    function buildTransport(cls) {
      const t = el('div', 'cue-transport ' + cls);
      const ops = [['prev', 'prev', 'Previous chapter'], ['back', 'back', 'Back 15 seconds'], ['toggle', 'play', 'Play'], ['ahead', 'ahead', 'Ahead 30 seconds'], ['next', 'next', 'Next chapter']];
      for (const [op, ic, text] of ops) {
        const b = el('button', op === 'toggle' ? 'cue-big' : 'cue-round');
        b.type = 'button';
        b.dataset.op = op;
        label(b, text);
        if (op === 'toggle') b.append(icon('play'), icon('pause')); else b.append(icon(ic));
        if (op === 'back' || op === 'ahead') b.append(el('small', '', op === 'back' ? '15' : '30'));
        t.append(b);
      }
      return t;
    }
    function drawTransport(t, local) {
      const chapters = ctx.audioState?.meta?.chapters;
      for (const op of ['prev', 'next']) {
        const b = t.querySelector('[data-op="' + op + '"]');
        b.hidden = !(chapters && chapters.length > 1);
        b.disabled = M.chapterJump(chapters, local.position, op === 'next' ? 1 : -1) === null;
      }
      const tog = t.querySelector('[data-op="toggle"]');
      const on = local.status === 'playing' || local.status === 'loading';
      tog.dataset.on = on ? 'yes' : 'no';
      label(tog, on ? 'Pause' : 'Play');
    }
    function buildExtras(cls, withStop) {
      const x = el('div', 'cue-extras ' + cls);
      const rate = button('cue-chip', '1.0×');
      rate.dataset.op = 'rate';
      const sleep = button('cue-chip', 'Sleep', 'moon');
      sleep.dataset.op = 'sleep';
      const mark = button('cue-chip icon-only', '', 'mark');
      mark.dataset.op = 'bookmark';
      label(mark, 'Bookmark this moment');
      x.append(rate, sleep, mark);
      if (withStop) {
        const list = button('cue-chip icon-only tight-only', '', 'list');
        list.dataset.op = 'chapters';
        label(list, 'Chapters and bookmarks');
        x.append(list);
        const stop = button('cue-chip icon-only', '', 'stop');
        stop.dataset.op = 'stop';
        label(stop, 'Stop');
        x.append(stop);
      } else {
        const list = button('cue-chip icon-only', '', 'list');
        list.dataset.cue = 'contents';
        label(list, 'Chapters and bookmarks');
        x.append(list);
      }
      return x;
    }
    function drawExtras(x, local) {
      const rate = x.querySelector('[data-op="rate"]');
      set(rate.querySelector('span'), local.rateLabel);
      rate.classList.toggle('on', Math.abs(local.rate - 1) > 0.01);
      label(rate, 'Speed ' + local.rateLabel);
      const sleep = x.querySelector('[data-op="sleep"]');
      const sleeping = local.sleep != null;
      set(sleep.querySelector('span'), sleeping ? (api.sleepChapter() ? 'End of ch.' : local.sleepLabel) : 'Sleep');
      sleep.classList.toggle('on', sleeping);
      label(sleep, sleeping ? 'Sleep timer: ' + (api.sleepChapter() ? 'end of chapter' : local.sleepLabel) : 'Sleep timer');
    }

    // ---- Now Playing
    let now = null;
    function buildNow() {
      const box = $('cueNow');
      const grid = el('div', 'cn');
      const hero = coverBox('cn-cover');
      const info = el('section', 'cn-info');
      const kick = el('p', 'cue-kick');
      const title = el('h1', 'cn-title');
      const ep = el('p', 'cn-ep');
      const by = el('p', 'cn-by');
      const chap = el('div', 'cn-chap');
      const chRow = el('div', 'cn-chrow');
      chRow.append(el('span', 'n'), el('span', 't'));
      const chBar = el('div', 'cue-bar thick');
      chBar.append(el('span', 'fill'));
      const chTimes = el('p', 'cue-times');
      chTimes.append(el('span'), el('span'));
      chap.append(chRow, chBar, chTimes);
      const book = el('div', 'cn-book');
      const bBar = el('div', 'cue-bar');
      bBar.append(el('span', 'fill'));
      const bTimes = el('p', 'cue-times');
      bTimes.append(el('span'), el('span'));
      book.append(bBar, bTimes);
      const where = el('p', 'cn-where');
      const ctl = el('div', 'cn-ctl');
      const transport = buildTransport('cn-tp');
      const extras = buildExtras('cn-x', true);
      ctl.append(transport);
      const resume = el('div', 'cn-resume');
      const play = button('cue-play', 'Resume', 'play');
      play.addEventListener('click', () => { if (now._row) api.play(now._row); });
      const details = button('cue-chip', 'Book details', 'more');
      details.addEventListener('click', () => openBook(now._row));
      resume.append(play, details);
      const note = el('p', 'cue-note');
      note.setAttribute('role', 'status');
      info.append(kick, title, ep, by, extras, chap, book, where, ctl, resume, note);
      const panel = buildPanel();
      grid.append(hero, info, panel);
      const empty = el('div', 'cue-empty');
      const emptyText = el('p', '', 'Nothing playing yet. Pick a book from your library.');
      const toLib = button('cue-play', 'Open the library', 'library');
      toLib.addEventListener('click', () => go({name: 'library'}));
      empty.append(emptyText, toLib);
      box.append(grid, empty);
      hero.addEventListener('click', () => { if (now._row && !now._mine) openBook(now._row); });
      return {grid, hero, kick, title, ep, by, chap, chRow, chBar, chTimes, book, bBar, bTimes, where, ctl, transport, extras, resume, play, note, panel, empty};
    }
    function drawNow() {
      now = now || buildNow();
      const f = ctx.feature;
      now.grid.hidden = !f;
      now.empty.hidden = Boolean(f);
      if (!f) { api.tint(null, ''); return; }
      const r = f.row, mine = f.kind === 'local', live = f.kind === 'live';
      now._row = r; now._mine = mine;
      paint(now.hero, M.big(r.cover), r.title, r.author, img => api.tint(img, r.cover));
      now.hero.classList.toggle('tappable', !mine);
      set(now.kick, mine ? api.localLine(r) : live ? [r.who, r.state === 'paused' ? 'Paused' : 'Listening now', r.device].filter(Boolean).join(' · ')
        : r.upNext ? 'Up next in ' + r.upNext : ['Continue', r.progress ? Math.round(r.progress * 100) + '%' : '', r.where ? 'last on ' + r.where : r.when].filter(Boolean).join(' · '));
      now.kick.dataset.live = mine && r.state === 'playing' ? 'yes' : live ? 'other' : 'no';
      set(now.title, r.episode || r.title);
      set(now.ep, r.episode ? r.title : '');
      now.ep.hidden = !r.episode;
      const narrator = r.narrator || (mine ? prepared(r)?.about?.narrator || '' : '');
      now.by.replaceChildren(el('b', '', r.author || ''), document.createTextNode(narrator && !r.episode ? ' · read by ' + narrator : ''));
      const ch = mine || live ? r.chapter : null;
      now.chap.hidden = !ch;
      if (ch) {
        set(now.chRow.querySelector('.n'), 'Chapter ' + ch.index + ' of ' + ch.count);
        set(now.chRow.querySelector('.t'), ch.title || '');
        fill(now.chBar, ch.progress);
        set(now.chTimes.children[0], ch.elapsed);
        set(now.chTimes.children[1], ch.remaining);
      }
      fill(now.bBar, r.progress);
      set(now.bTimes.children[0], (r.elapsed || '') + (r.total ? ' of ' + r.total : ''));
      set(now.bTimes.children[1], r.left || '');
      set(now.where, live && r.method ? r.method : '');
      now.where.hidden = !now.where.textContent;
      now.ctl.hidden = !mine;
      now.extras.hidden = !mine;
      if (mine) { drawTransport(now.transport, r); drawExtras(now.extras, r); }
      // Someone's paused session (often your own, from another app) can carry on here.
      now.resume.hidden = mine || (live && r.state === 'playing') || !D.audio || !r.itemId;
      set(now.play.querySelector('span'), live ? 'Play here' : r.progress > 0 ? 'Resume' : 'Play');
      if (!now.resume.hidden) api.prepare(r);
      const text = api.note();
      now.note.hidden = !text;
      set(now.note, text);
      // Contents beside it: this Mac's chapters as the player has them; another book's from `prepare`.
      const chapters = mine ? ctx.audioState?.meta?.chapters : prepared(r)?.meta?.chapters;
      const position = mine ? r.position : prepared(r)?.position || 0;
      now.panel.hidden = r.kind === 'podcast' && !mine || !r.itemId;
      const readAlong = Boolean(prepared(r)?.readAlong);
      if (!now.panel.hidden) drawPanel(now.panel, mine ? {...r, id: r.key} : r, chapters, position, readAlong);
    }
    // What `prepare` read for a row, starting the read if needed (it starts nothing on the server).
    function prepared(row) {
      if (!row?.itemId) return null;
      const seen = api.peek(row);
      if (seen) return seen;
      const entry = api.prepare(row);
      if (!entry.value && entry.pending && !entry.waited) { entry.waited = true; entry.promise.then(() => api.redraw(), () => {}); }
      return entry.value;
    }

    // ---- Dock: what plays here, beside every other screen.
    let dock = null;
    function buildDock() {
      const box = $('cueDock');
      const cover = coverBox('cd-cover');
      const open = el('button', 'cd-open');
      open.type = 'button';
      open.append(cover);
      open.addEventListener('click', () => go({name: 'now'}));
      const body = el('div', 'cd-body');
      const kick = el('p', 'cue-kick');
      const title = el('h4', 'cd-title');
      const sub = el('p', 'cd-sub');
      const bar = el('div', 'cue-bar');
      bar.append(el('span', 'fill'));
      const times = el('p', 'cue-times');
      times.append(el('span'), el('span'));
      const transport = buildTransport('cd-tp');
      const extras = buildExtras('cd-x', false);
      const play = button('cue-play', 'Resume', 'play');
      play.addEventListener('click', () => { if (dock._row) api.play(dock._row); });
      const note = el('p', 'cue-note');
      body.append(kick, title, sub, bar, times, note, transport, play, extras);
      box.append(open, body);
      return {box, open, cover, kick, title, sub, bar, times, transport, extras, play, note};
    }
    function drawDock(show) {
      const box = $('cueDock');
      const f = ctx.feature;
      const on = show && Boolean(f) && f.kind !== 'live';
      box.hidden = !on;
      main.dataset.dock = on ? 'yes' : 'no';
      if (!on) return;
      dock = dock || buildDock();
      const r = f.row, mine = f.kind === 'local';
      dock._row = r;
      paint(dock.cover, M.big(r.cover), r.title, r.author, img => { if (top().name !== 'book') api.tint(img, r.cover); });
      label(dock.open, 'Now playing: ' + (r.episode || r.title));
      set(dock.kick, mine ? api.localLine(r) : r.upNext ? 'Up next in ' + r.upNext : 'Continue listening');
      dock.kick.dataset.live = mine && r.state === 'playing' ? 'yes' : 'no';
      set(dock.title, r.episode || r.title);
      const ch = mine ? r.chapter : null;
      set(dock.sub, ch ? (ch.title || 'Chapter ' + ch.index) + ' · ' + ch.remaining.replace('-', '') + ' left' : r.author || '');
      fill(dock.bar, ch ? ch.progress : r.progress);
      set(dock.times.children[0], ch ? 'Chapter ' + ch.index + ' of ' + ch.count : r.elapsed || '');
      set(dock.times.children[1], r.left || '');
      dock.transport.hidden = !mine;
      dock.extras.hidden = !mine;
      dock.play.hidden = mine || !D.audio || !r.itemId;
      set(dock.play.querySelector('span'), r.progress > 0 ? 'Resume' : 'Play');
      if (mine) { drawTransport(dock.transport, r); drawExtras(dock.extras, r); } else if (!dock.play.hidden) api.prepare(r);
      const text = api.note();
      dock.note.hidden = !text || top().name === 'now';
      set(dock.note, text);
    }

    // ---- Library home
    let lib = null;
    function buildLibrary() {
      const box = $('cueLibrary');
      const head = el('header', 'cue-head');
      const h = el('h2', '', 'Library');
      const find = button('cue-search', 'Search books, authors, series…', 'search');
      find.addEventListener('click', () => search());
      const chips = el('div', 'cue-chips');
      head.append(h, find, chips);
      const body = el('div', 'cl-body');
      const cardsLabel = el('p', 'cue-label', 'Continue listening');
      const cards = el('div', 'cl-cards');
      const rows = el('div', 'cl-rows');
      const empty = el('p', 'cue-empty-line');
      body.append(cardsLabel, cards, rows, empty);
      box.append(head, body);
      return {head, find, chips, body, cardsLabel, cards, rows, empty};
    }
    function libraryChips(box) {
      const libs = libraries();
      const stats = new Map((ctx.data.libraries?.items || []).map(l => [l.id, l.stats?.items || 0]));
      const items = [{id: 'home', text: 'Home'}, ...libs.map(l => ({id: l.id, text: l.label + (stats.get(l.id) ? ' · ' + M.group(stats.get(l.id)) : '')}))];
      sync(box, items, i => i.id, i => {
        const b = button('cue-chip', i.text);
        b.addEventListener('click', () => (i.id === 'home' ? go({name: 'library'}) : go({name: 'all', libraryId: i.id})));
        return b;
      }, (b, i) => {
        set(b.querySelector('span'), i.text);
        const t = top();
        b.classList.toggle('on', i.id === 'home' ? t.name === 'library' : t.name === 'all' && t.libraryId === i.id);
      });
    }
    function drawLibrary() {
      lib = lib || buildLibrary();
      lib.find.hidden = !D.keyboard || !libraries().length;
      libraryChips(lib.chips);
      const going = ctx.going;
      lib.cardsLabel.hidden = !going.length;
      sync(lib.cards, going.slice(0, 10), g => g.id, g => {
        const card = el('div', 'cc');
        const open = el('button', 'cc-open');
        open.type = 'button';
        const c = coverBox('cc-cover');
        const copy = el('span', 'cc-copy');
        const bar = el('span', 'cue-bar');
        bar.append(el('span', 'fill'));
        const pct = el('span', 'cc-pct');
        pct.append(el('b'), el('small'));
        const where = el('span', 'cc-where');
        where.append(icon('device'), el('span'));
        copy.append(el('span', 'cue-label cc-k', 'Continue'), el('b', 'cc-title'), el('span', 'cc-author'), pct, bar, where);
        open.append(c, copy);
        const play = el('button', 'cc-play');
        play.type = 'button';
        play.append(icon('play'));
        open.addEventListener('click', () => openBook(card._row));
        play.addEventListener('click', () => api.play(card._row));
        card.append(open, play);
        return card;
      }, (card, g) => {
        card._row = remember(g);
        paint(card.querySelector('.cover'), g.cover, g.title, g.author, img => {
          const t = api.tintOf(img, g.cover);
          if (t) card.style.setProperty('--card', t.surface); else card.style.removeProperty('--card');
        });
        set(card.querySelector('.cc-title'), g.episode || g.title);
        set(card.querySelector('.cc-author'), g.episode ? g.title : g.author);
        set(card.querySelector('.cc-pct b'), Math.round(g.progress * 100) + '%');
        set(card.querySelector('.cc-pct small'), g.left);
        fill(card.querySelector('.cue-bar'), g.progress);
        const where = card.querySelector('.cc-where');
        set(where.querySelector('span'), g.where || g.when);
        where.hidden = !(g.where || g.when);
        label(card.querySelector('.cc-open'), (g.episode || g.title) + ', ' + Math.round(g.progress * 100) + '%, ' + g.left + (g.where ? ', last on ' + g.where : ''));
        label(card.querySelector('.cc-play'), 'Resume ' + (g.episode || g.title));
        card.querySelector('.cc-play').hidden = !D.audio || !g.itemId;
      });
      const shelves = M.shelves(ctx.data, {libraries: ctx.prefs.libraries, now: ctx.now}).filter(s => s.id !== 'continue');
      sync(lib.rows, shelves, s => s.id, s => {
        const sec = el('section', 'cl-row');
        const head = el('div', 'cl-rowhead');
        head.append(el('p', 'cue-label'));
        const strip = el('div', 'cue-strip');
        sec.append(head, strip);
        return sec;
      }, (sec, s) => {
        set(sec.querySelector('.cue-label'), s.label);
        tiles(sec.querySelector('.cue-strip'), s.items, 'small');
      });
      const nothing = !going.length && !shelves.length;
      lib.empty.hidden = !nothing;
      set(lib.empty, nothing ? 'Nothing started and nothing new yet. Open All books to browse.' : '');
    }

    // Book tiles: covers with the place in a series, progress, and two lines.
    function tiles(box, rows, cls) {
      sync(box, rows, r => r.id, r => {
        const t = el('button', 'ct ' + cls);
        t.type = 'button';
        const c = coverBox('ct-cover');
        const bar = el('span', 'cue-bar inset');
        bar.append(el('span', 'fill'));
        c.append(bar, el('span', 'ct-seq'), el('span', 'ct-done'));
        t.append(c, el('span', 'ct-title'), el('span', 'ct-sub'));
        t.addEventListener('click', () => openBook(t._row));
        return t;
      }, (t, r) => {
        t._row = remember(r);
        paint(t.querySelector('.cover'), r.cover, r.title, r.author);
        set(t.querySelector('.ct-title'), r.episode || r.title);
        set(t.querySelector('.ct-sub'), r.episode ? r.title : r.author);
        const bar = t.querySelector('.cue-bar');
        bar.hidden = !(r.progress > 0);
        if (r.progress > 0) fill(bar, r.progress);
        const seq = t.querySelector('.ct-seq');
        set(seq, r.sequence ? '#' + r.sequence : '');
        seq.hidden = !r.sequence;
        label(t, (r.sequence ? 'Book ' + r.sequence + ': ' : '') + (r.episode || r.title) + (r.author ? ' by ' + r.author : '') + (r.progress ? ', ' + Math.round(r.progress * 100) + '% heard' : ''));
      });
    }

    // ---- Grids: all books, series, authors, a series' or author's books, search results.
    let grid = null;
    function buildGrid() {
      const box = $('cueGrid');
      const head = el('header', 'cue-head');
      const backB = button('cue-back', '', 'chev');
      label(backB, 'Back');
      backB.addEventListener('click', goBack);
      const titles = el('div', 'cue-titles');
      titles.append(el('h2'), el('p', 'cue-sub'));
      const chips = el('div', 'cue-chips');
      const find = button('cue-search short', 'Search', 'search');
      find.addEventListener('click', () => search());
      head.append(backB, titles, chips, find);
      const body = el('div', 'cg-body');
      const items = el('div', 'cg-items');
      const line = el('p', 'cue-empty-line');
      body.append(items, line);
      body.addEventListener('scroll', () => {
        if (body.scrollTop + body.clientHeight > body.scrollHeight - body.clientHeight) grid._more?.();
      }, {passive: true});
      box.append(head, body);
      return {head, backB, titles, chips, find, body, items, line};
    }
    function drawGrid() {
      grid = grid || buildGrid();
      const t = top();
      grid.backB.hidden = stack.length < 2;
      const lid = t.libraryId || chosenLibrary();
      let title = '', sub = '', kind = 'books', rows = [], state = null, more = null;
      const going = ctx.going;
      const withPlace = items => {
        const out = M.browseRows(items, going);
        items.filter(i => i && i.itemId).forEach((i, n) => { if (i.sequence && out[n]) out[n] = {...out[n], sequence: i.sequence}; });
        return out;
      };
      if (t.name === 'all') {
        state = api.browse(lid);
        title = libraries().find(l => l.id === lid)?.label || 'All books';
        rows = M.browseRows(state?.items, going);
        more = () => api.browseMore(lid);
        const total = (ctx.data.libraries?.items || []).find(l => l.id === lid)?.stats?.items;
        sub = total ? M.group(total) + ' books' : '';
      } else if (t.name === 'series' || t.name === 'authors') {
        const key = t.name + ':' + lid;
        state = lists.get(key);
        if (lid && !state) load(key, t.name, {libraryId: lid}, false);
        state = lists.get(key);
        more = () => load(key, t.name, {libraryId: lid}, true);
        kind = t.name;
        title = t.name === 'series' ? 'Series' : 'Authors';
        rows = t.name === 'series' ? M.seriesRows(state?.items) : M.authorRows(state?.items);
        sub = state?.total ? M.group(state.total) + (t.name === 'series' ? ' series' : ' authors') : '';
      } else if (t.name === 'books') {
        const key = 'books:' + t.by + ':' + t.id;
        state = lists.get(key);
        if (!state) load(key, t.by === 'narrator' ? 'related' : 'books', t.by === 'narrator' ? {itemId: t.id, by: 'narrator'} : {libraryId: lid, by: t.by, id: t.id, name: t.title || ''}, false);
        state = lists.get(key);
        title = t.title || state?.label || '';
        rows = withPlace(state?.items || []);
        sub = rows.length ? rows.length + (rows.length === 1 ? ' book' : ' books') : '';
      } else if (t.name === 'search') {
        state = lists.get('search');
        title = state?.query ? '“' + state.query + '”' : 'Search';
        rows = M.browseRows(state?.items, going);
        sub = state && !state.busy ? rows.length + (rows.length === 1 ? ' book' : ' books') : '';
      }
      grid._more = more;
      set(grid.titles.querySelector('h2'), title);
      const subNode = grid.titles.querySelector('.cue-sub');
      set(subNode, sub);
      subNode.hidden = !sub;
      grid.find.hidden = !D.keyboard || !libraries().length || t.name !== 'search';
      // A library switch where more than one book library could answer.
      const libs = libraries();
      const switchable = ['all', 'series', 'authors'].includes(t.name) && libs.length > 1;
      grid.chips.hidden = !switchable;
      if (switchable) {
        sync(grid.chips, libs, l => l.id, l => {
          const b = button('cue-chip', '');
          b.addEventListener('click', () => { libraryId = l.id; stack = stack.slice(0, -1).concat([{...top(), libraryId: l.id}]); api.redraw(); });
          return b;
        }, (b, l) => { set(b.querySelector('span'), l.label.replace(/^All books · /, '')); b.classList.toggle('on', l.id === lid); });
      }
      grid.items.dataset.kind = kind;
      if (kind === 'series') {
        sync(grid.items, rows, r => 's' + r.id, r => {
          const b = el('button', 'cs');
          b.type = 'button';
          const stackBox = el('span', 'cs-stack');
          for (let i = 0; i < 3; i++) stackBox.append(coverBox('cs-cover'));
          b.append(stackBox, el('b', 'cs-name'), el('span', 'cs-detail'));
          b.addEventListener('click', () => go({name: 'books', by: 'series', id: b._row.id, title: b._row.name, libraryId: b._row.libraryId}));
          return b;
        }, (b, r) => {
          b._row = r;
          const boxes = b.querySelectorAll('.cs-cover');
          boxes.forEach((c, i) => { c.hidden = i > 0 && !r.covers[i]; if (!c.hidden) paint(c, r.covers[i] || '', i ? '' : r.name, ''); });
          set(b.querySelector('.cs-name'), r.name);
          set(b.querySelector('.cs-detail'), r.detail);
          label(b, r.name + ', ' + r.detail);
        });
      } else if (kind === 'authors') {
        sync(grid.items, rows, r => 'a' + r.id, r => {
          const b = el('button', 'ca');
          b.type = 'button';
          const face = coverBox('ca-face');
          face.querySelector('.ph-title').classList.add('ca-initials');
          b.append(face, el('b', 'ca-name'), el('span', 'ca-detail'));
          b.addEventListener('click', () => go({name: 'books', by: 'author', id: b._row.id, title: b._row.name, libraryId: b._row.libraryId}));
          return b;
        }, (b, r) => {
          b._row = r;
          paint(b.querySelector('.ca-face'), r.image, r.initials, '');
          set(b.querySelector('.ca-name'), r.name);
          set(b.querySelector('.ca-detail'), r.detail);
          label(b, r.name + (r.detail ? ', ' + r.detail : ''));
        });
      } else {
        tiles(grid.items, rows, 'grid');
      }
      const line = !lid && t.name !== 'search' ? 'No book library to browse. Choose libraries in this widget’s settings.'
        : state?.error ? state.error : state?.busy && !rows.length ? 'Loading…'
        : state && !state.busy && !rows.length ? (t.name === 'search' ? (state.query ? 'No books match “' + state.query + '”.' : 'Search your books by title, author or series.') : 'Nothing here.')
        : !state && t.name === 'search' ? 'Search your books by title, author or series.' : '';
      grid.line.hidden = !line;
      set(grid.line, line);
    }

    // Search with Dashledge's keyboard: matches show as you type; one opens its book, Search
    // opens them all.
    async function search() {
      const lid = chosenLibrary();
      if (!D.keyboard || !lid) return;
      const lookup = async text => {
        const q = String(text || '').trim();
        if (q.length < 2) return [];
        const reply = await D.command('browse', {libraryId: lid, query: q});
        return reply?.items || [];
      };
      const found = new Map();
      let answer;
      try {
        answer = await D.keyboard.open({title: 'Search books', value: lists.get('search')?.query || '', actionLabel: 'Search',
          suggest: async text => {
            const items = await lookup(text);
            for (const r of M.browseRows(items, ctx.going)) found.set(r.id, r);
            return items.slice(0, 8).map(i => ({id: i.id, title: i.title, detail: i.author}));
          }});
      } catch (error) { api.say(api.reason(error)); return; }
      if (!answer) return;
      const picked = typeof answer === 'object' ? answer.id : null;
      if (picked && found.has(picked)) return openBook(found.get(picked));
      const query = String((typeof answer === 'string' ? answer : answer.text) || '').trim();
      if (!query) return;
      const s = {items: [], busy: true, error: '', query, more: false, page: 0, done: false};
      lists.set('search', s);
      go({name: 'search'});
      try { s.items = await lookup(query); } catch (error) { s.error = api.reason(error); }
      s.busy = false;
      api.redraw();
    }

    // ---- A book's page
    let bookUi = null;
    function buildBook() {
      const box = $('cueBook');
      const grid = el('div', 'cb');
      const backB = button('cue-back', '', 'chev');
      label(backB, 'Back');
      backB.addEventListener('click', goBack);
      const cover = coverBox('cb-cover');
      const info = el('section', 'cb-info');
      const kick = el('p', 'cue-kick');
      const title = el('h1', 'cb-title');
      const by = el('p', 'cn-by');
      const facts = el('dl', 'cb-facts');
      const bar = el('div', 'cue-bar thick');
      bar.append(el('span', 'fill'));
      const more = el('div', 'cb-more');
      const about = el('p', 'cb-about');
      const acts = el('div', 'cb-acts');
      const play = button('cue-play', 'Play', 'play');
      play.addEventListener('click', () => { const r = bookUi._row; if (!r) return; if (bookUi._mine) go({name: 'now'}); else api.play(r); });
      const finish = button('cue-chip', 'Mark finished', 'check');
      finish.addEventListener('click', () => { if (bookUi._row) api.finish(bookUi._row); });
      acts.append(play, finish);
      const note = el('p', 'cue-note');
      info.append(kick, title, by, facts, bar, more, about, note, acts);
      const panel = buildPanel();
      grid.append(backB, cover, info, panel);
      const missing = el('div', 'cue-empty');
      missing.append(el('p', '', 'That book isn’t here any more.'));
      const backTo = button('cue-play', 'Back', 'chev');
      backTo.addEventListener('click', goBack);
      missing.append(backTo);
      box.append(grid, missing);
      return {grid, backB, cover, kick, title, by, facts, bar, more, about, acts, play, finish, note, panel, missing};
    }
    function drawBook() {
      bookUi = bookUi || buildBook();
      const t = top();
      // Fresh progress where Continue listening has it.
      const base = known.get(t.id);
      const r = base ? ctx.going.find(g => g.id === base.id) ? {...base, ...ctx.going.find(g => g.id === base.id)} : base : null;
      bookUi.grid.hidden = !r;
      bookUi.missing.hidden = Boolean(r);
      if (!r) return;
      bookUi._row = r;
      const mine = Boolean(ctx.local && M.playKey(ctx.local) === M.playKey(r));
      bookUi._mine = mine;
      paint(bookUi.cover, M.big(r.cover), r.title, r.author, img => api.tint(img, r.cover));
      const p = r.kind !== 'podcast' || r.episodeId ? prepared(r) : null;
      const a = p?.about || null;
      set(bookUi.kick, mine ? api.localLine(ctx.local) : r.progress > 0 ? ['Continue', Math.round(r.progress * 100) + '%', r.where ? 'last on ' + r.where : r.when].filter(Boolean).join(' · ')
        : r.when ? 'Added ' + r.when : 'In your library');
      bookUi.kick.dataset.live = mine && ctx.local.state === 'playing' ? 'yes' : 'no';
      set(bookUi.title, r.episode || r.title);
      const narrator = r.narrator || a?.narrator || '';
      bookUi.by.replaceChildren(el('b', '', r.author || a?.author?.name || ''), document.createTextNode(narrator ? ' · read by ' + narrator : ''));
      const facts = M.bookFacts(mine ? {...r, ...ctx.local} : r, a);
      const fkey = JSON.stringify(facts);
      if (bookUi.facts.dataset.key !== fkey) {
        bookUi.facts.dataset.key = fkey;
        bookUi.facts.replaceChildren(...facts.map(([k, v]) => { const d = el('div'); d.append(el('dt', '', k), el('dd', '', v)); return d; }));
      }
      const progress = mine ? ctx.local.progress : r.progress;
      bookUi.bar.hidden = !(progress > 0);
      fill(bookUi.bar, progress);
      const chips = [];
      if (a?.series) chips.push({by: 'series', id: a.series.id, title: a.series.name, text: a.series.name + (a.series.sequence ? ' · Book ' + a.series.sequence : '')});
      if (a?.author) chips.push({by: 'author', id: a.author.id, title: a.author.name, text: 'More by ' + a.author.name});
      if (a?.narrator) chips.push({by: 'narrator', id: r.itemId, title: 'Read by ' + a.narrator, text: 'Read by ' + a.narrator});
      sync(bookUi.more, chips, c => c.by + c.id, c => {
        const b = button('cue-chip', '', 'more');
        b.addEventListener('click', () => go({name: 'books', by: b._c.by, id: b._c.id, title: b._c.title, libraryId: a?.libraryId || ''}));
        return b;
      }, (b, c) => { b._c = c; const s = b.querySelector('span') || b.insertBefore(el('span'), b.firstChild); set(s, c.text); });
      bookUi.more.hidden = !chips.length;
      set(bookUi.about, a?.description || '');
      bookUi.about.hidden = !a?.description;
      set(bookUi.play.querySelector('span'), mine ? 'Now playing' : r.progress > 0 ? 'Resume' : 'Play');
      bookUi.play.hidden = !D.audio || !r.itemId;
      bookUi.finish.hidden = !(r.progress > 0) || mine;
      const text = api.note();
      bookUi.note.hidden = !text;
      set(bookUi.note, text);
      bookUi.panel.hidden = r.kind === 'podcast' && !r.episodeId;
      if (!bookUi.panel.hidden) drawPanel(bookUi.panel, r, mine ? ctx.audioState?.meta?.chapters : p?.meta?.chapters, mine ? ctx.local.position : p?.position || 0, Boolean(p?.readAlong));
    }

    // ---- Each frame of the app.
    function draw(next) {
      ctx = next;
      if (!stack) stack = [{name: ctx.prefs.look === 'library' ? 'library' : 'now'}];
      const t = top();
      const screen = t.name === 'now' ? 'now' : t.name === 'library' ? 'library' : t.name === 'book' ? 'book' : 'grid';
      for (const s of document.querySelectorAll('#cueMain .cue-screen')) s.hidden = s.dataset.screen !== screen;
      main.dataset.screen = screen;
      drawRail();
      const f = M.freshness(ctx.data, ctx.now, ctx.stopped);
      const bad = f.kind === 'stale' || f.kind === 'stopped';
      $('cueStatus').hidden = !bad;
      $('cueStatus').dataset.kind = f.kind;
      set($('cueStatusText'), bad ? f.note || f.label : '');
      if (screen === 'now') drawNow();
      else if (screen === 'library') drawLibrary();
      else if (screen === 'book') drawBook();
      else drawGrid();
      // The cover's colour: the book's own on its page, else what plays.
      if (screen !== 'book' && screen !== 'now') {
        const f2 = ctx.feature;
        if (!f2 || f2.kind === 'live') api.tint(null, '');
      }
      drawDock(screen !== 'now' && main.dataset.room === 'dock');
    }

    // Keys and taps that aren't a button's own.
    $('cueRail').addEventListener('click', event => {
      const b = event.target.closest('[data-root]');
      if (!b) return;
      if (b.dataset.root === 'search') {
        if (lists.get('search')) go({name: 'search'}); else search();
        return;
      }
      go({name: b.dataset.root});
    });
    document.addEventListener('click', event => {
      const b = event.target.closest('[data-cue="contents"]');
      if (b) go({name: 'now'});
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && !$('cue').hidden && stack && stack.length > 1 && $('chapters').hidden) goBack();
    });

    return {draw, reset: () => { stack = null; }};
  };
})();
