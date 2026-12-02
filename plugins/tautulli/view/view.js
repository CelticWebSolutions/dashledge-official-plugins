// Tautulli view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads Tautulli and emits {server, status, activity, recent,
// stats, plays}. This view draws them as Tautulli's home page does: activity cards over their
// artwork, watch statistics cards and a recently added row; or, in the Overview look, as
// readings, Tautulli's plays-by-date graph and a list of streams.
(function () {
  const M = window.TautulliModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const main = $('main');

  let data = null, stopped = '', prefs = M.settings(D.settings.values), theme = null, shown = '', chosen = false, size = '', look = '';

  // ---- Artwork through Tautulli's image proxy: one request per route, in a bounded cache.
  const cache = M.artCache({
    load: (path, fresh) => D.image(path, fresh ? {fresh: true} : {}),
    revoke: url => URL.revokeObjectURL(url),
    now: () => Date.now(),
  });
  // Show one image in its box: the box keeps its space and its title card until it loads.
  function paint(box, path, shape, title) {
    const img = box.querySelector('img');
    const card = box.querySelector('.ph-title');
    if (card) set(card, title || '');
    const page = main.dataset.mode === 'light' ? 'f2f2f2' : '282828';
    const route = path ? M.image(path, shape, page) : '';
    if (box.dataset.art === route) return;
    box.dataset.art = route;
    box.classList.remove('loaded');
    img.removeAttribute('src');
    if (!route) return;
    cache.get(route).then(async url => {
      if (box.dataset.art !== route) return;
      if (!url) { box.dataset.art = ''; return; }
      img.src = url;
      await img.decode().catch(() => {});
      if (box.dataset.art === route) box.classList.add('loaded');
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
  const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dl-scale')) || 1;

  // ---- Activity cards, as Tautulli's home page draws them: the blurred backdrop, the poster,
  // the uppercase detail list, then the progress bar and the title and user lines under it.
  const makeCard = () => html(`
    <article class="card">
      <div class="card-art">
        <div class="backdrop"><img alt=""></div>
        <div class="poster"><span class="ph"><span class="ph-title"></span></span><img alt=""></div>
        <dl class="lines"></dl>
      </div>
      <span class="track"><i></i></span>
      <p class="meta-title"><span class="state" aria-hidden="true"></span><b class="title"></b><span class="user"></span></p>
      <p class="meta-sub"><span class="subtitle"></span><span class="time"></span></p>
    </article>`);
  const makeLine = () => html('<div class="line"><dt></dt><dd></dd></div>');
  function fillCard(card, row) {
    card.dataset.tone = row.tone;
    card.dataset.state = row.state;
    card.dataset.square = String(row.square);
    paint(card.querySelector('.backdrop'), row.backdrop || row.poster, 'art', '');
    paint(card.querySelector('.poster'), row.poster, row.square ? 'cover' : 'poster', row.title);
    reconcile(card.querySelector('.lines'), row.lines.map(l => ({...l, key: l.id})), makeLine, (el, l) => {
      set(el.firstChild, l.label);
      set(el.lastChild, l.value);
      el.dataset.tone = l.tone || '';
      el.dataset.drop = String(l.drop);
    });
    const track = card.querySelector('.track');
    track.hidden = row.progress === null;
    track.firstChild.style.width = ((row.progress || 0) * 100).toFixed(2) + '%';
    set(card.querySelector('.title'), row.title);
    set(card.querySelector('.user'), row.user || row.player);
    set(card.querySelector('.subtitle'), row.subtitle);
    set(card.querySelector('.time'), row.state === 'playing' ? (row.length ? row.elapsed + ' / ' + row.length : row.elapsed) : row.phase);
    card.setAttribute('aria-label', [row.title, row.subtitle, row.phase, row.who, ...row.lines.map(l => l.label + ' ' + l.value), row.left].filter(Boolean).join(', '));
  }
  // A card keeps whole detail lines only, leaving out the least telling first, never cutting one.
  function fitLines(card) {
    const lines = card.querySelector('.lines');
    const key = lines.clientWidth + 'x' + lines.clientHeight + ':' + [...lines.children].map(l => l.dataset.key).join();
    if (lines.dataset.fit === key) return;
    lines.dataset.fit = key;
    for (const line of lines.children) line.hidden = false;
    const order = [...lines.children].filter(l => l.dataset.drop !== '-1').sort((a, b) => Number(a.dataset.drop) - Number(b.dataset.drop));
    while (order.length && lines.scrollHeight > lines.clientHeight + 1) order.shift().hidden = true;
  }

  // ---- Stream rows, for the Overview and small placements: poster, title, who, the decision
  // and why, and the progress bar.
  const makeRow = () => html(`
    <li class="row">
      <div class="poster"><span class="ph"><span class="ph-title"></span></span><img alt=""></div>
      <div class="row-body">
        <p class="row-title"><b class="title"></b><span class="chip"></span></p>
        <p class="row-sub"><span class="subtitle"></span></p>
        <p class="row-who"><span class="who"></span><span class="why"></span></p>
        <p class="row-time"><span class="track"><i></i></span><span class="time"></span></p>
      </div>
    </li>`);
  function fillRow(el, row) {
    el.dataset.tone = row.tone;
    el.dataset.state = row.state;
    el.dataset.square = String(row.square);
    paint(el.querySelector('.poster'), row.poster, row.square ? 'cover' : 'poster', row.title);
    set(el.querySelector('.title'), row.title);
    set(el.querySelector('.chip'), row.decision);
    set(el.querySelector('.subtitle'), row.subtitle);
    set(el.querySelector('.who'), [row.who, row.rate].filter(Boolean).join(' · '));
    set(el.querySelector('.why'), row.why || (row.tone === 'direct' ? '' : ''));
    el.querySelector('.track').hidden = row.progress === null;
    el.querySelector('.track i').style.width = ((row.progress || 0) * 100).toFixed(2) + '%';
    set(el.querySelector('.time'), row.state === 'playing' ? row.left || row.elapsed : row.phase);
    el.setAttribute('aria-label', [row.title, row.subtitle, row.phase, row.who, row.decision, row.why, row.left].filter(Boolean).join(', '));
  }

  // ---- Watch statistics, as Tautulli's stat cards: the top title's poster beside a ranked list.
  const makeStat = () => html(`
    <article class="stat">
      <div class="backdrop"><img alt=""></div>
      <div class="poster"><span class="ph"><span class="ph-title"></span></span><img alt=""></div>
      <div class="stat-body">
        <h3 class="stat-head"><span class="stat-title"></span><span class="stat-unit"></span></h3>
        <ol class="stat-rows"></ol>
      </div>
    </article>`);
  const makeStatRow = () => html('<li class="stat-row"><span class="rank"></span><span class="name"></span><span class="count"></span></li>');
  function fillStat(el, card) {
    el.dataset.id = card.id;
    el.dataset.square = String(card.square);
    el.dataset.art = String(Boolean(card.poster));
    paint(el.querySelector('.backdrop'), card.backdrop || card.poster, 'art', '');
    paint(el.querySelector('.poster'), card.poster, card.square ? 'cover' : 'poster', card.id === 'users' || card.id === 'platforms' ? card.initial : card.rows[0]?.name);
    set(el.querySelector('.stat-title'), card.title);
    set(el.querySelector('.stat-unit'), card.unit);
    reconcile(el.querySelector('.stat-rows'), card.rows, makeStatRow, (li, r) => {
      set(li.querySelector('.rank'), String(r.rank));
      set(li.querySelector('.name'), r.name);
      set(li.querySelector('.count'), String(r.plays));
      li.setAttribute('aria-label', r.rank + '. ' + r.name + ', ' + r.plays + ' plays' + (r.time ? ', ' + r.time : ''));
    });
  }
  // A stat card keeps whole rows only.
  function fitStat(el) {
    const list = el.querySelector('.stat-rows');
    for (const li of list.children) li.hidden = false;
    const rows = [...list.children];
    while (rows.length > 1 && list.scrollHeight > list.clientHeight + 1) rows.pop().hidden = true;
  }

  // ---- Recently added, as Tautulli's poster row.
  const makeTile = () => html(`
    <li class="tile">
      <div class="poster"><span class="ph"><span class="ph-title"></span></span><img alt=""><span class="added"></span></div>
      <p class="name"></p>
      <p class="when"></p>
    </li>`);
  function fillTile(tile, row) {
    tile.dataset.square = String(row.square);
    tile.dataset.fresh = String(row.fresh);
    paint(tile.querySelector('.poster'), row.poster, row.square ? 'cover' : 'poster', row.title);
    set(tile.querySelector('.added'), row.chip);
    set(tile.querySelector('.name'), row.title);
    set(tile.querySelector('.when'), row.subtitle || ' ');
    tile.setAttribute('aria-label', [row.title, row.subtitle, row.chip && 'added ' + row.chip.toLowerCase()].filter(Boolean).join(', '));
  }

  // ---- Plays by date: stacked columns in Tautulli's graph colours, built once per reply.
  function drawChart(chart) {
    const cols = $('cols');
    const key = JSON.stringify(chart.columns.map(c => c.parts.map(p => p.value)));
    if (cols.dataset.key !== key) {
      cols.dataset.key = key;
      cols.replaceChildren(...chart.columns.map(c => {
        const li = document.createElement('li');
        li.title = c.day + ': ' + c.total + (c.total === 1 ? ' play' : ' plays');
        for (const p of c.parts) {
          if (!p.value) continue;
          const seg = document.createElement('i');
          seg.dataset.tone = p.tone;
          seg.style.height = (p.share * 100).toFixed(2) + '%';
          li.append(seg);
        }
        return li;
      }));
      $('ticks').replaceChildren(...chart.ticks.map(t => {
        const li = document.createElement('li');
        li.textContent = t.text;
        li.style.setProperty('--tt-i', String(t.i));
        return li;
      }));
      $('ticks').style.setProperty('--tt-n', String(chart.columns.length));
      $('chartLegend').replaceChildren(...chart.legend.map(l => {
        const li = document.createElement('li');
        li.dataset.tone = l.tone;
        const dot = document.createElement('i');
        const b = document.createElement('b');
        b.textContent = String(l.total);
        li.append(dot, l.name + ' ', b);
        return li;
      }));
    }
    $('chart').setAttribute('aria-label', 'Plays per day over the last 30 days: ' + chart.total + ' in all, busiest ' + chart.busiest);
    set($('playsUnits'), chart.total + ' plays · last 30 days');
  }

  // ---- Panes and states.
  function paneFailure(name, s) {
    const failed = $(name + 'Failed');
    failed.hidden = s.kind !== 'failed';
    if (s.kind === 'failed') {
      set($(name + 'FailedText'), s.error);
      const fix = failed.querySelector('[data-fix]');
      if (fix) fix.hidden = !s.auth;
    }
    $(name + 'Loading').hidden = s.kind !== 'loading';
  }

  // Whole cards only: as many as fit across at their least width, sharing the room; the rest
  // scroll a whole card at a time, and the pane head counts the cards out of sight.
  function fitCards() {
    const cards = $('cards');
    if (cards.hidden || !cards.clientWidth) return;
    const probe = $('cardProbe').getBoundingClientRect().width || 1;
    const gap = parseFloat(getComputedStyle(cards).columnGap) || 0;
    const n = cards.children.length;
    const across = Math.max(1, Math.min(n || 1, Math.floor((cards.clientWidth + gap) / (probe + gap))));
    cards.style.setProperty('--tt-across', String(across));
    const hidden = Math.max(0, n - across);
    $('activityMore').hidden = !hidden;
    set($('activityMore'), hidden ? '+' + hidden + ' more' : '');
    for (const card of cards.children) fitLines(card);
  }
  function fitRows() {
    const rows = $('rows');
    if (rows.hidden) return;
    const first = rows.firstElementChild;
    const h = first ? first.getBoundingClientRect().height : 0;
    const gap = parseFloat(getComputedStyle(rows).rowGap) || 0;
    rows.style.maxHeight = '';
    const room = rows.parentElement.clientHeight - rows.offsetTop; // The pane is the rows' offset parent.
    const fit = h ? Math.max(1, Math.floor((room + gap) / (h + gap))) : rows.children.length;
    // Whole rows only: the list is as tall as the rows that fit, and scrolls a row at a time.
    if (h && rows.children.length > fit) rows.style.maxHeight = (fit * h + (fit - 1) * gap) + 'px';
    const hidden = Math.max(0, rows.children.length - fit);
    $('activityMore').hidden = !hidden;
    set($('activityMore'), hidden ? '+' + hidden + ' more' : '');
  }
  function fitShelf() {
    const shelf = $('shelf');
    shelf.style.width = '';
    const first = shelf.firstElementChild;
    if (shelf.hidden || !first) return;
    const gap = parseFloat(getComputedStyle(shelf).columnGap) || 0;
    const tile = first.getBoundingClientRect().width;
    const room = shelf.parentElement.clientWidth;
    if (!room || !tile) return;
    const fit = Math.max(1, Math.floor((room + gap) / (tile + gap)));
    if (shelf.children.length > fit) shelf.style.width = (fit * tile + (fit - 1) * gap) + 'px';
  }
  function fitStats() {
    const box = $('statCards');
    if (box.hidden) return;
    for (const el of box.children) el.hidden = false;
    // Whole cards only: from the end, a card that doesn't fit is left out.
    const cards = [...box.children];
    while (cards.length > 1 && (box.scrollHeight > box.clientHeight + 1 || box.scrollWidth > box.clientWidth + 1)) cards.pop().hidden = true;
    for (const el of box.children) if (!el.hidden) fitStat(el);
  }

  function drawActivity(now, form) {
    const s = M.paneState(data.activity, now, M.MAX_AGE.activity);
    paneFailure('activity', s);
    const ready = s.kind === 'ready';
    const rows = ready ? M.sessionRows(data.activity.items, {at: stopped ? 0 : data.activity.at, now, users: prefs.users}) : [];
    $('cards').hidden = !ready || !rows.length || form !== 'cards';
    $('rows').hidden = !ready || !rows.length || form !== 'rows';
    $('idle').hidden = !ready || rows.length > 0;
    set($('activityUnits'), ready ? M.streamSummary(data.activity) : '');
    if (!ready) { $('activityMore').hidden = true; return rows; }
    if (form === 'cards') { reconcile($('cards'), rows, makeCard, fillCard); $('rows').replaceChildren(); }
    else { reconcile($('rows'), rows, makeRow, fillRow); $('cards').replaceChildren(); }
    if (!rows.length) {
      const newest = data.recent?.items?.[0];
      set($('idleSub'), newest ? 'Newest in Plex: ' + newest.title + (newest.added ? ', ' + M.addedLabel(newest.added, now).toLowerCase() : '') : 'Tautulli is watching for the next stream.');
    }
    return rows;
  }

  function drawOverview(now) {
    const a = data.activity || {};
    const n = a.total ?? (a.items || []).length;
    set($('streamCount'), String(n || 0));
    set($('streamWord'), n === 1 ? 'stream' : 'streams');
    const shares = M.decisionShares(a);
    const mix = $('mix');
    const mixKey = shares.map(x => x.count).join();
    if (mix.dataset.key !== mixKey) {
      mix.dataset.key = mixKey;
      mix.replaceChildren(...shares.filter(x => x.count).map(x => { const i = document.createElement('i'); i.dataset.tone = x.tone; i.style.flexGrow = String(x.count); return i; }));
      $('mixLegend').replaceChildren(...shares.map(x => {
        const li = document.createElement('li');
        li.dataset.tone = x.tone;
        const dot = document.createElement('i');
        const b = document.createElement('b');
        b.textContent = String(x.count);
        li.append(dot, b, ' ' + x.label);
        return li;
      }));
    }
    const r = M.rate(a.bandwidth?.total || 0);
    set($('bwValue'), r.value);
    set($('bwUnit'), r.unit);
    const split = $('bwSplit');
    const splitKey = [a.bandwidth?.lan, a.bandwidth?.wan].join();
    if (split.dataset.key !== splitKey) {
      split.dataset.key = splitKey;
      split.replaceChildren(...[['LAN', a.bandwidth?.lan], ['WAN', a.bandwidth?.wan]].map(([k, v]) => {
        const li = document.createElement('li');
        li.dataset.where = k.toLowerCase();
        const b = document.createElement('b');
        b.textContent = k;
        li.append(b, ' ' + M.mbps(v || 0, '0 Mbps'));
        return li;
      }));
    }
    const chart = M.playsChart(data.plays);
    set($('monthValue'), data.plays?.at ? String(chart.total) : '–');
    set($('monthUnit'), data.plays?.at ? (chart.total === 1 ? 'play' : 'plays') : '');
  }

  function drawPlays(now) {
    const s = M.paneState(data.plays, now, M.MAX_AGE.plays);
    paneFailure('plays', s);
    const chart = M.playsChart(data.plays);
    const ready = s.kind === 'ready';
    $('chart').hidden = !ready || !chart.total;
    $('chartLegend').hidden = !ready || !chart.total;
    $('playsEmpty').hidden = !ready || chart.total > 0;
    if (ready && chart.total) drawChart(chart);
  }

  function drawStats(now) {
    const s = M.paneState(data.stats, now, M.MAX_AGE.stats);
    paneFailure('stats', s);
    const ready = s.kind === 'ready';
    const cards = ready ? M.statCards(data.stats, {users: prefs.users}) : [];
    // In the Overview's whole Edge, under the graph: the people and the shows only.
    // The whole Edge has room for two cards under the Overview's graph and three beside the
    // Activity cards: the shows, the films and the people, in that order.
    const keep = look === 'overview' ? 2 : 3;
    const list = size === 'edge' ? cards.filter(c => ['tv', 'movies', 'users'].includes(c.id)).concat(cards.filter(c => !['tv', 'movies', 'users'].includes(c.id))).slice(0, keep) : cards;
    $('statCards').hidden = !ready || !list.length;
    $('statsEmpty').hidden = !ready || list.length > 0;
    set($('statsUnits'), 'Last ' + (data.stats?.days || 30) + ' days');
    if (ready) reconcile($('statCards'), list, makeStat, fillStat);
  }

  function drawRecent(now) {
    const s = M.paneState(data.recent, now, M.MAX_AGE.recent);
    paneFailure('recent', s);
    const ready = s.kind === 'ready';
    const rows = ready ? M.recentRows(data.recent.items, now) : [];
    $('shelf').hidden = !ready || !rows.length;
    $('recentEmpty').hidden = !ready || rows.length > 0;
    if (ready) reconcile($('shelf'), rows, makeTile, fillTile);
  }

  function drawHeader(now) {
    set($('server'), data ? D.displayName(data.server?.name) || '' : '');
    const f = M.freshness(data, now, stopped);
    const status = $('status');
    status.dataset.kind = data?.connected === false && !stopped ? 'loading' : f.kind;
    set($('statusText'), data?.connected === false && !stopped ? 'Not set up' : f.label);
    set($('statusShort'), f.short || (f.kind === 'live' ? 'Live' : ''));
    status.title = f.note;
    $('statusRetry').hidden = f.kind !== 'stale';
    const notice = f.kind === 'stopped' && Boolean(data);
    $('notice').hidden = !notice;
    set($('noticeText'), notice ? f.note : '');
    const p = M.plexState(data);
    $('plex').dataset.kind = p.kind;
    $('plex').hidden = p.kind === 'unknown';
    set($('plexText'), p.label);
    const ready = Boolean(data?.activity?.at);
    set($('sumStreams'), ready ? M.streamSummary(data.activity) : '');
    set($('sumBandwidth'), ready && data.activity.total ? M.bandwidthSummary(data.activity) : '');
  }

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('stage').hidden = Boolean(id);
    main.dataset.state = id || 'ready';
  }

  // The tabs of this look and size, and which panes they show.
  function drawTabs(plan) {
    const tabs = $('tabs');
    const key = look + size + plan.tabs.map(t => t.id).join();
    if (tabs.dataset.key !== key) {
      tabs.dataset.key = key;
      tabs.replaceChildren(...(plan.tabs.length > 1 ? plan.tabs : []).map(t => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'tab';
        b.dataset.pane = t.id;
        b.textContent = t.label;
        return b;
      }));
    }
    if (!plan.tabs.some(t => t.id === shown)) shown = M.firstPane(data, plan);
    for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.pane === shown));
    let visible = plan.tabs.find(t => t.id === shown).panes;
    // Nobody watching on the whole Edge: Recently Added fills the room the cards would take.
    const idle = Boolean(data?.activity?.at) && !(data.activity.items || []).length && look === 'activity' && size === 'edge';
    main.dataset.idle = String(idle);
    if (idle) visible = ['activity', 'stats', 'recent'];
    for (const pane of ['overview', 'plays', 'activity', 'stats', 'recent']) $(pane + 'Pane').hidden = !visible.includes(pane);
    main.dataset.show = shown;
    const count = data?.activity?.items?.length || 0;
    const tab = tabs.querySelector('[data-pane="activity"]');
    if (tab) tab.dataset.count = count ? String(count) : '';
  }

  function draw() {
    const now = Date.now();
    main.dataset.mode = M.mode(prefs, theme);
    look = prefs.look;
    size = M.sizeOf(main.clientWidth, main.clientHeight, scale());
    main.dataset.look = look;
    main.dataset.size = size;
    drawHeader(now);
    if (stopped && !data) {
      set($('stoppedText'), 'The Tautulli connector stopped: ' + stopped);
      return show('stopped');
    }
    if (!data) return show('loading');
    if (!data.connected) return show('unconnected');
    // Nothing read yet and every read failed: one message for the widget, not one per pane.
    const a = M.paneState(data.activity, now, M.MAX_AGE.activity), r = M.paneState(data.recent, now, M.MAX_AGE.recent), st = M.paneState(data.stats, now, M.MAX_AGE.stats);
    if (a.kind === 'failed' && r.kind === 'failed' && st.kind === 'failed') {
      set($('unavailableText'), a.error);
      $('unavailable').querySelector('[data-fix]').hidden = !a.auth;
      return show('unavailable');
    }
    show('');
    const plan = M.layout(look, size);
    main.dataset.form = plan.form;
    if (!chosen && data.activity?.at) { shown = M.firstPane(data, plan); chosen = true; }
    drawTabs(plan);
    drawActivity(now, plan.form);
    drawOverview(now);
    drawPlays(now);
    drawStats(now);
    drawRecent(now);
    fit();
  }
  function fit() {
    fitCards();
    fitRows();
    fitShelf();
    fitStats();
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    draw();
  }

  D.subscribe(state => {
    prefs = M.settings(state.settings);
    theme = state.theme || theme;
    draw();
  });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'activity' in next) data = next;
    draw();
  });

  window.addEventListener('resize', draw);
  $('status').addEventListener('click', event => {
    const kind = $('status').dataset.kind;
    if ((kind === 'stale' || kind === 'stopped') && !event.target.closest('button')) retry();
  });
  $('tabs').addEventListener('click', event => {
    const tab = event.target.closest('.tab');
    if (!tab) return;
    chosen = true;
    shown = tab.dataset.pane;
    draw();
  });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // Playback positions move between reads: redraw each second while something plays, and each
  // minute otherwise so "3 h ago" and "Updated 5 min ago" stay true.
  let ticks = 0;
  setInterval(() => {
    ticks += 1;
    const playing = !stopped && (data?.activity?.items || []).some(i => i.state === 'playing');
    if (playing || ticks % 60 === 0) draw();
  }, 1000);

  draw();
})();
