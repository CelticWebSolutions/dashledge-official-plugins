// Dispatcharr view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector emits a small snapshot {live, accounts, sources, …} with a
// revision for the channel list and one for the guide; this view fetches those with the
// `catalog` and `guide` commands when they change. It plays one channel, or two side by side,
// and shows the guide or what's streaming beside them when the placement is wide enough, or
// over them when it isn't.
(function () {
  const M = window.DispatcharrModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  const KEEP_ALIVE = 60 * 1000;
  const CHROME_FOR = 5000;
  const CONFIRM_FOR = 4000;
  const MIN = 60 * 1000;
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dl-scale')) || 1;

  // `data` is the snapshot with the latest catalog and guide folded in.
  let data = null, snap = null, catalog = null, guide = null, error = '', prefs = M.settings(D.settings.values);
  let fetchingCatalog = 0, fetchingGuide = 0;
  let byUuid = new Map(), byId = new Map(), visible = [];
  let tab = prefs.layout === 'activity' ? 'activity' : 'guide', drawerOpen = false, resumed = false;
  let guideKey = '', sheetFor = null, offered = {profile: '', output: ''};
  const logos = new Map();      // logo id → blob URL, or a promise of one
  const panes = [];

  // ---- Talking to the connector ---------------------------------------------------------------
  async function watch(refresh = false) {
    if (document.hidden && !refresh) return;
    try {
      await D.command('watch', {refresh});
    } catch (e) {
      error = String(e?.message || e);
      draw();
    }
  }
  async function run(command, args, done) {
    try {
      await D.command(command, args);
      if (done) toast(done);
      return true;
    } catch (e) {
      toast(String(e?.message || e), true);
      return false;
    }
  }
  const remember = () => D.command('remember', {panes: panes.map(p => p.channel)}).catch(() => {});

  function compose() {
    if (!snap) return;
    data = {...snap, channels: catalog?.channels || [], profiles: catalog?.profiles || [], groups: catalog?.groups || [],
      outputs: catalog?.outputs || [], guide: guide?.guide || {}, guideFrom: guide?.from || 0, guideTo: guide?.to || 0};
    index();
  }
  // Fetch the channel list and the guide when the connector has newer ones.
  async function sync() {
    if (!snap) return;
    if (snap.catalogRev && catalog?.rev !== snap.catalogRev && fetchingCatalog !== snap.catalogRev) {
      fetchingCatalog = snap.catalogRev;
      try { catalog = await D.command('catalog'); } catch (e) { error = String(e?.message || e); }
      fetchingCatalog = 0;
      compose();
      offer();
      resume();
      draw();
    }
    if (snap.guideRev && guide?.rev !== snap.guideRev && fetchingGuide !== snap.guideRev) {
      fetchingGuide = snap.guideRev;
      try { guide = await D.command('guide'); guideKey = ''; } catch (e) { error = String(e?.message || e); }
      fetchingGuide = 0;
      compose();
      draw();
    }
  }

  function index() {
    byUuid = new Map((data?.channels || []).map(c => [c.uuid, c]));
    byId = new Map((data?.channels || []).map(c => [c.id, c]));
    visible = M.visibleChannels(data, prefs.profile);
  }

  function offer() {
    if (!data?.channels) return;
    const profiles = [{value: 'all', label: 'All channels'}, ...(data.profiles || []).map(p => ({value: String(p.id), label: p.name}))];
    const outputs = [{value: 'default', label: 'Dispatcharr’s default'}, ...(data.outputs || []).map(o => ({value: String(o.id), label: o.name}))];
    for (const [id, options] of [['profile', profiles], ['output', outputs]]) {
      const key = JSON.stringify(options);
      if (key === offered[id]) continue;
      offered[id] = key;
      D.settings.offer(id, options).catch(() => { offered[id] = ''; });
    }
  }

  // A logo by image path, loaded once. A guide or playlist logo that fails to load falls back
  // to the channel's own.
  function image(path) {
    if (!path) return Promise.resolve('');
    const known = logos.get(path);
    if (typeof known === 'string') return Promise.resolve(known);
    if (known) return known;
    const loading = D.image(path).then(url => { logos.set(path, url); return url; }, () => { logos.set(path, ''); return ''; });
    logos.set(path, loading);
    return loading;
  }
  // Show channel `c`'s logo, from the placement's logo source, in `img`.
  function setLogo(img, c) {
    const path = M.logoPath(c, prefs.logos), fallback = M.logoPath(c, 'channel');
    if (img.dataset.logo === path && !img.hidden) return;
    img.hidden = true;
    img.dataset.logo = path;
    if (!path) return;
    image(path).then(url => url || (path !== fallback ? image(fallback) : '')).then(url => {
      if (img.dataset.logo === path && url) { img.src = url; img.hidden = false; }
    });
  }

  // ---- Panes -------------------------------------------------------------------------------------
  function makePane() {
    const el = $('paneTemplate').content.firstElementChild.cloneNode(true);
    const q = s => el.querySelector(s);
    const pane = {el, video: q('.video'), canvas: q('.paint'), ctx: null, channel: '', player: null, state: 'idle', why: '',
      chromeTimer: 0, paintTime: -1, info: {}, sound: '', fresh: false, frameAt: 0, watching: false};
    pane.parts = {logo: q('.logo'), num: q('.num'), name: q('.name'), show: q('.show'), pill: q('.pill-text'), bar: q('.bar'), message: q('.message')};
    pane.video.addEventListener('playing', () => { pane.paintTime = -1; watchFrames(pane); refreshPane(pane); });
    el.addEventListener('pointerdown', () => { if (panes.indexOf(pane) !== focusIndex()) setFocus(pane); showChrome(pane); });
    el.addEventListener('click', event => {
      const button = event.target.closest('button[data-act]');
      if (!button) return;
      event.stopPropagation();
      act(pane, button.dataset.act);
    });
    $('stage').append(el);
    return pane;
  }

  let focused = 0;
  const focusIndex = () => Math.min(focused, panes.length - 1);
  function setFocus(pane) {
    focused = Math.max(0, panes.indexOf(pane));
    applySound();
    draw();
  }
  // Sound comes from the focused pane only.
  function applySound() {
    panes.forEach((p, i) => {
      const wanted = i === focusIndex() && p.sound === '';
      if (p.video.muted === !wanted) return;
      p.video.muted = !wanted;
      if (wanted) p.video.play().catch(() => { p.video.muted = true; p.sound = 'blocked'; refreshPane(p); });
    });
    panes.forEach(refreshPane);
  }

  function showChrome(pane) {
    pane.el.dataset.chrome = 'shown';
    clearTimeout(pane.chromeTimer);
    if (pane.state === 'live') pane.chromeTimer = setTimeout(() => { if (pane.state === 'live') pane.el.dataset.chrome = 'hidden'; }, CHROME_FOR);
  }

  // Play `channel` in `pane`. A tap brings sound with it; `quiet` (coming back to what was
  // last watched) starts without sound until a tap.
  function tune(pane, channel, quiet = false) {
    if (!channel) return;
    if (pane.channel === channel.uuid && pane.player) return showChrome(pane);
    stopPlayer(pane);
    pane.channel = channel.uuid;
    pane.state = 'connecting';
    pane.why = '';
    pane.info = {};
    pane.sound = quiet ? 'blocked' : pane.sound === 'off' ? 'off' : '';
    // Called from a tap: WebKit lets an element that was asked to play during a tap play
    // with sound later, when its stream is ready.
    if (!quiet) pane.video.play().catch(() => {});
    startPlayer(pane);
    remember();
    showChrome(pane);
    draw();
  }

  function startPlayer(pane) {
    if (!pane.channel || pane.player || document.hidden || prefs.layout === 'stats') return;
    pane.video.muted = !(panes.indexOf(pane) === focusIndex() && pane.sound === '');
    pane.player = window.DispatcharrPlayer(pane.video, {
      channel: pane.channel,
      output: prefs.output,
      onState: (state, why = '') => {
        pane.state = state;
        pane.why = why;
        if (state !== 'live' && state !== 'connecting' && state !== 'reconnecting') pane.player = null;
        refreshPane(pane);
        if (state === 'live') showChrome(pane);
      },
      onInfo: info => {
        pane.info = info;
        if (info.muted === 'blocked') pane.sound = 'blocked';
        refreshPane(pane);
      },
    });
  }
  function stopPlayer(pane) {
    pane.player?.stop();
    pane.player = null;
    pane.video.removeAttribute('src');
    pane.paintTime = -1;
    pane.el.dataset.picture = 'off';
  }

  function step(pane, by) {
    if (!visible.length) return;
    const at = visible.findIndex(c => c.uuid === pane.channel);
    const next = visible[(at + by + visible.length) % visible.length];
    tune(pane, next);
  }

  function act(pane, what) {
    if (what === 'up') step(pane, 1);
    else if (what === 'down') step(pane, -1);
    else if (what === 'sound') {
      setFocus(pane);
      pane.sound = pane.video.muted ? '' : 'off';
      pane.video.play().catch(() => {});
      applySound();
    } else if (what === 'split') split();
    else if (what === 'close') closePane(pane);
    else if (what === 'guide') { tab = 'guide'; drawerOpen = true; draw(); if (pane.channel) scrollGuideTo(pane.channel); }
    showChrome(pane);
  }

  function split(channel) {
    if (panes.length >= 2) {
      if (channel) tune(panes[1], channel);
      return;
    }
    const pane = makePane();
    panes.push(pane);
    focused = 1;
    if (channel) tune(pane, channel);
    else { tab = 'guide'; drawerOpen = true; }
    applySound();
    draw();
  }

  // ✕ stops this picture. Only the widget's own stream closes; anyone else watching the channel
  // on Dispatcharr carries on. With one picture it goes back to choosing a channel, and isn't
  // resumed the next time the widget opens.
  function closePane(pane) {
    if (panes.length < 2) {
      stopPlayer(pane);
      pane.channel = '';
      pane.state = 'idle';
      pane.why = '';
      pane.info = {};
      remember();
      refreshPane(pane);
      draw();
      return;
    }
    stopPlayer(pane);
    pane.el.remove();
    panes.splice(panes.indexOf(pane), 1);
    focused = 0;
    remember();
    applySound();
    draw();
  }

  const STATE_TEXT = {connecting: 'Tuning', reconnecting: 'Reconnecting', live: 'Live', limit: 'Busy', refused: 'Refused', missing: 'Gone',
    unavailable: 'No signal', unsupported: 'Can’t play', capped: 'Too many', idle: ''};
  function refreshPane(pane) {
    const el = pane.el, c = byUuid.get(pane.channel);
    el.dataset.channel = pane.channel;
    el.dataset.state = pane.state;
    el.dataset.muted = String(pane.video.muted);
    el.dataset.sound = pane.sound;
    el.classList.toggle('focused', panes.indexOf(pane) === focusIndex());
    el.setAttribute('aria-label', c ? 'Watching ' + c.name : 'No channel');
    if (!c && pane.channel) { pane.parts.name.textContent = 'Channel'; return; }
    if (!c) return;
    setText(pane.parts.num, M.channelNumber(c));
    setLogo(pane.parts.logo, c);
    setText(pane.parts.name, c.name);
    const on = M.nowAndNext(data?.guide?.[c.id], Date.now());
    setText(pane.parts.show, on.now ? on.now[2] + (on.next ? '  ·  Next: ' + on.next[2] + ' at ' + M.clock(on.next[0]) : '') : '');
    pane.parts.bar.style.width = (on.progress * 100).toFixed(1) + '%';
    setText(pane.parts.pill, STATE_TEXT[pane.state] ?? '');
    const playingNow = pane.state === 'live' && pane.video.readyState >= 2;
    setText(pane.parts.message, playingNow || pane.state === 'live' || pane.state === 'connecting' ? '' : pane.why);
    if (pane.state !== 'live') el.dataset.chrome = 'shown';
    const sound = el.querySelector('[data-act=sound]');
    sound.setAttribute('aria-label', pane.sound === 'blocked' ? 'Tap for sound' : pane.video.muted ? 'Sound on' : 'Sound off');
  }
  const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };

  // Frames are drawn on a canvas, fitted whole with black bars, once per new video frame:
  // requestVideoFrameCallback says when one is ready. If it goes quiet while the video plays
  // (it isn't promised in every WebKit window), a frame is drawn whenever the playhead moves.
  const FRAME_CALLBACKS = 'requestVideoFrameCallback' in HTMLVideoElement.prototype;
  function watchFrames(pane) {
    if (!FRAME_CALLBACKS || pane.watching) return;
    pane.watching = true;
    pane.video.requestVideoFrameCallback(() => {
      pane.watching = false;
      pane.fresh = true;
      pane.frameAt = performance.now();
      if (pane.channel) watchFrames(pane);
    });
  }
  function paint() {
    const now = performance.now();
    for (const pane of panes) {
      const v = pane.video;
      if (!pane.channel || v.readyState < 2 || !v.videoWidth) continue;
      // The canvas holds no more pixels than the video has (nor more than the screen shows).
      const c = pane.canvas, cw = c.clientWidth, ch = c.clientHeight;
      const fit = Math.min(cw / v.videoWidth, ch / v.videoHeight) || 1;
      const scale = Math.min(window.devicePixelRatio || 1, 2, Math.max(1, 1 / fit));
      const w = Math.round(cw * scale), h = Math.round(ch * scale);
      const resized = c.width !== w || c.height !== h;
      if (resized) { c.width = w; c.height = h; }
      const callbacks = now - pane.frameAt < 1000;
      const due = resized || pane.fresh || (!callbacks && v.currentTime !== pane.paintTime);
      pane.fresh = false;
      if (!due) continue;
      pane.paintTime = v.currentTime;
      const ctx = pane.ctx || (pane.ctx = c.getContext('2d', {alpha: false}));
      if (!ctx || !w || !h) continue;
      const aspect = v.videoWidth / v.videoHeight;
      let dw = w, dh = w / aspect;
      if (dh > h) { dh = h; dw = h * aspect; }
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(v, (w - dw) / 2, (h - dh) / 2, dw, dh);
      if (pane.el.dataset.picture !== 'on') { pane.el.dataset.picture = 'on'; refreshPane(pane); }
    }
    requestAnimationFrame(paint);
  }

  // ---- Layout ------------------------------------------------------------------------------------
  // The panes take the height at 16:9 (two share the width); the side panel takes what's left
  // when that's at least ~520 px, and otherwise opens over the picture.
  function layout() {
    const main = $('main'), s = scale();
    const W = main.clientWidth - 12 * s, H = main.clientHeight - 12 * s;
    const n = panes.length, gap = 8 * s, sideMin = 520 * s;
    let w = Math.min((W - gap * (n - 1)) / n, H * 16 / 9);
    let sideBeside = false;
    if (n === 1 && prefs.layout !== 'none') {
      if (W - w - gap >= sideMin) sideBeside = true;
      // Wide enough to share: give the side its minimum and narrow the picture, down to half.
      else if (W - sideMin - gap >= W * 0.5) { w = W - sideMin - gap; sideBeside = true; }
    }
    for (const p of panes) p.el.style.width = Math.floor(w) + 'px';
    main.dataset.drawer = String(!sideBeside);
    main.dataset.drawerOpen = String(drawerOpen && !sideBeside);
    main.dataset.sideShown = String(sideBeside || drawerOpen);
    $('closeSide').hidden = sideBeside;
    $('stage').style.width = sideBeside ? Math.floor(w) + 'px' : '100%';
    return {sideShown: sideBeside || drawerOpen};
  }

  // ---- The guide ---------------------------------------------------------------------------------
  // Rows of channels against a timeline, sized to read from desk distance: about 320 px per
  // half hour, so a half-hour show fits its title. Earlier and Later page through what the
  // connector has (half an hour back to six hours ahead); the chips narrow to one group.
  let shift = 0, groupFilter = 'all', chipsKey = '';
  const HALF = 30 * MIN;
  const chanWidth = () => 300 * scale();
  function guideSpan(width) {
    return Math.max(2, Math.min(12, Math.floor(width / (320 * scale())))) * HALF;
  }
  function guideChannels() {
    return groupFilter === 'all' ? visible : visible.filter(c => String(c.group) === groupFilter);
  }

  function drawChips() {
    const counts = new Map();
    for (const c of visible) if (c.group !== null) counts.set(c.group, (counts.get(c.group) || 0) + 1);
    const groups = (data?.groups || []).filter(g => counts.has(g.id)).sort((a, b) => a.name.localeCompare(b.name));
    if (groupFilter !== 'all' && !groups.some(g => String(g.id) === groupFilter)) groupFilter = 'all';
    const key = JSON.stringify([groups.map(g => g.id), groupFilter]);
    if (key === chipsKey) return;
    chipsKey = key;
    const box = $('groups');
    box.textContent = '';
    box.hidden = groups.length < 2;
    for (const g of [{id: 'all', name: 'All channels'}, ...groups]) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.dataset.group = String(g.id);
      b.setAttribute('aria-pressed', String(String(g.id) === groupFilter));
      b.textContent = g.name;
      box.append(b);
    }
  }

  function drawGuide(force = false) {
    const rows = $('rows'), ruler = $('ruler');
    drawChips();
    const lineWidth = Math.max(200, rows.clientWidth - chanWidth());
    const span = guideSpan(lineWidth);
    const now = Date.now();
    const start = M.guideWindow(now, span).from;
    const last = Math.max(start, Math.ceil(((data?.guideTo || now) - span) / HALF) * HALF);
    shift = Math.min(Math.max(0, shift), last - start);
    const from = start + shift, to = from + span;
    $('earlier').disabled = shift <= 0;
    $('later').disabled = from + span >= (data?.guideTo || 0);
    $('nowButton').hidden = shift <= 0;
    setText($('when'), shift > 0 ? new Date(from).toLocaleDateString([], {weekday: 'long'}) + ', ' + M.clock(from) + ' – ' + M.clock(to) : 'On now');
    const list = guideChannels();
    const key = [from, to, Math.round(lineWidth), guide?.rev, Object.keys(data?.guide || {}).length, catalog?.rev, list.length, groupFilter, prefs.profile, prefs.logos, Math.floor(now / (5 * MIN))].join('|');
    if (force || key !== guideKey) {
      guideKey = key;
      ruler.textContent = '';
      for (let t = from; t < to; t += HALF) {
        const span_ = document.createElement('span');
        span_.style.left = ((t - from) / (to - from) * 100) + '%';
        span_.textContent = M.clock(t);
        ruler.append(span_);
      }
      const nowPill = document.createElement('span');
      nowPill.className = 'now-pill';
      ruler.append(nowPill);
      const scroll = rows.scrollTop;
      rows.textContent = '';
      if (!list.length) {
        const p = document.createElement('p');
        p.className = 'guide-empty';
        p.textContent = visible.length ? 'No channels in this group.' : 'No channels to show.';
        rows.append(p);
      }
      const frag = document.createDocumentFragment();
      for (const c of list) {
        const row = document.createElement('div');
        row.className = 'row';
        row.dataset.uuid = c.uuid;
        const chan = document.createElement('button');
        chan.type = 'button';
        chan.className = 'chan';
        chan.dataset.play = c.uuid;
        chan.setAttribute('aria-label', 'Watch ' + c.name);
        chan.innerHTML = '<span class="logo-box"><img alt="" hidden><span class="logo-fallback"></span></span><span class="ctext"><span class="cname"></span><span class="cnum"><span class="live-dot" hidden></span></span></span>';
        chan.querySelector('.cname').textContent = c.name;
        chan.querySelector('.cnum').append(M.channelNumber(c));
        chan.querySelector('.logo-fallback').textContent = M.channelNumber(c) || c.name.slice(0, 3);
        setLogo(chan.querySelector('img'), c);
        const line = document.createElement('div');
        line.className = 'line';
        const placed = M.timeline(data?.guide?.[c.id], from, to, 1000);
        if (!placed.length) {
          const empty = document.createElement('button');
          empty.type = 'button';
          empty.className = 'prog none';
          empty.style.left = '0';
          empty.style.width = '100%';
          empty.dataset.play = c.uuid;
          empty.innerHTML = '<span class="t">No guide information</span>';
          line.append(empty);
        }
        for (const {row: p, x, w, cut} of placed) {
          const b = document.createElement('button');
          b.type = 'button';
          const px = w / 1000 * lineWidth;
          b.className = 'prog' + (cut ? ' cut' : '') + (px < 120 ? ' tiny' : '');
          b.style.left = (x / 10) + '%';
          b.style.width = (w / 10) + '%';
          b.dataset.channel = c.uuid;
          b.dataset.start = String(p[0]);
          b.dataset.end = String(p[1]);
          const t = document.createElement('span');
          t.className = 't';
          if (p[4].includes('l') || p[4].includes('n')) {
            const tag = document.createElement('span');
            tag.className = 'tag';
            tag.textContent = p[4].includes('l') ? 'Live' : 'New';
            t.append(tag);
          }
          t.append(p[2]);
          const when = document.createElement('span');
          when.className = 'w';
          when.textContent = M.clock(p[0]) + ' – ' + M.clock(p[1]) + (p[3] ? '  ·  ' + p[3] : '');
          b.append(t, when);
          b.setAttribute('aria-label', p[2] + ', ' + M.clock(p[0]) + ' to ' + M.clock(p[1]));
          line.append(b);
        }
        const nowline = document.createElement('span');
        nowline.className = 'nowline';
        line.append(nowline);
        row.append(chan, line);
        frag.append(row);
      }
      rows.append(frag);
      rows.scrollTop = scroll;
    }
    // Cheap updates: the time, what's past and on now, which channels are live and playing.
    const inWindow = now >= from && now < to;
    const at = ((now - from) / (to - from) * 100) + '%';
    const pill = ruler.querySelector('.now-pill');
    if (pill) { pill.hidden = !inWindow; pill.style.left = at; pill.textContent = M.clock(now); }
    const live = new Set((data?.live || []).map(l => l.channel));
    const playing = new Set(panes.map(p => p.channel));
    for (const row of rows.children) {
      if (!row.dataset?.uuid) continue;
      row.classList.toggle('playing', playing.has(row.dataset.uuid));
      const dot = row.querySelector('.live-dot');
      if (dot) dot.hidden = !live.has(row.dataset.uuid);
      const line = row.querySelector('.nowline');
      if (line) { line.hidden = !inWindow; line.style.left = at; }
      for (const b of row.querySelectorAll('.prog[data-end]')) {
        const s0 = Number(b.dataset.start), e0 = Number(b.dataset.end);
        b.classList.toggle('past', e0 <= now);
        const on = s0 <= now && now < e0;
        b.classList.toggle('now', on);
        if (on) b.style.setProperty('--p', ((now - s0) / (e0 - s0) * 100).toFixed(1) + '%');
      }
    }
  }

  function scrollGuideTo(uuid) {
    const row = $('rows').querySelector('.row[data-uuid="' + uuid + '"]');
    if (row) row.scrollIntoView({block: 'center', behavior: reduceMotion.matches ? 'auto' : 'smooth'});
  }

  // ---- What's streaming, and the server ----------------------------------------------------
  // A destructive button asks once more before it acts.
  function confirmButton(label, confirmLabel, onConfirm) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dl-button danger';
    b.textContent = label;
    let armed = 0;
    b.addEventListener('click', async () => {
      if (!armed) {
        b.classList.add('confirm');
        b.textContent = confirmLabel;
        armed = setTimeout(() => { armed = 0; b.classList.remove('confirm'); b.textContent = label; }, CONFIRM_FOR);
        return;
      }
      clearTimeout(armed);
      armed = 0;
      b.disabled = true;
      await onConfirm();
      b.disabled = false;
      b.classList.remove('confirm');
      b.textContent = label;
    });
    return b;
  }
  function button(label, onClick, cls = '') {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dl-button ' + cls;
    b.textContent = label;
    b.addEventListener('click', async () => { b.disabled = true; await onClick(); b.disabled = false; });
    return b;
  }
  function item(art, title, meta, actions = []) {
    const el = document.createElement('div');
    el.className = 'item';
    const a = document.createElement('div');
    a.className = 'art';
    if (art instanceof Node) a.append(art); else a.textContent = art || '';
    const main = document.createElement('div');
    main.className = 'main';
    const strong = document.createElement('strong');
    strong.textContent = title;
    const m = document.createElement('span');
    m.className = 'meta';
    for (const part of meta.filter(Boolean)) {
      if (m.childNodes.length) m.append('  ·  ');
      if (part instanceof Node) m.append(part); else m.append(part);
    }
    main.append(strong, m);
    const acts = document.createElement('div');
    acts.className = 'acts';
    acts.append(...actions);
    el.append(a, main, acts);
    return el;
  }
  function group(title, extra) {
    const g = document.createElement('div');
    g.className = 'group';
    const head = document.createElement('div');
    head.className = 'group-head';
    const h = document.createElement('p');
    h.className = 'dl-caption';
    h.textContent = title;
    head.append(h);
    if (extra) head.append(extra);
    g.append(head);
    return g;
  }
  function logoImg(c) {
    const img = document.createElement('img');
    img.alt = '';
    setLogo(img, c);
    return img;
  }
  function status(s, text) {
    const span = document.createElement('span');
    span.className = 'status';
    span.dataset.s = s;
    span.textContent = text;
    return span;
  }

  let activityKey = '', serverKey = '';
  function drawActivity() {
    const list = $('activity');
    const rows = M.activity(data, byUuid);
    // Rebuilt only when the list's shape changes, so a Stop waiting for its second tap stays
    // armed; bitrates, speeds and uptimes update in place.
    const key = JSON.stringify(rows.map(r => [r.channel, r.viewers, r.state, r.stream, r.healthy, r.clients.map(c => c.id)])) + prefs.admin;
    if (key === activityKey) {
      for (const r of rows) {
        const rate = list.querySelector('[data-rate="' + r.channel + '"]');
        if (rate) rate.textContent = M.bitrate(r.rate ?? r.kbps);
        const up = list.querySelector('[data-up="' + r.channel + '"]');
        if (up) up.textContent = M.duration(r.uptime ?? 0);
      }
      ticks(list);
      return;
    }
    activityKey = key;
    list.textContent = '';
    if (!rows.length) {
      const p = document.createElement('p');
      p.className = 'list-empty';
      p.textContent = 'Nothing is streaming right now.';
      list.append(p);
      return;
    }
    for (const r of rows) {
      const c = r.channelInfo;
      const uptime = document.createElement('span');
      uptime.dataset.up = r.channel;
      uptime.textContent = M.duration(r.uptime ?? 0);
      const rate = document.createElement('span');
      rate.dataset.rate = r.channel;
      rate.textContent = M.bitrate(r.rate ?? r.kbps);
      const health = r.healthy ? null : (() => { const s = document.createElement('span'); s.className = 'bad'; s.textContent = 'Unhealthy'; return s; })();
      const meta = [r.viewers + (r.viewers === 1 ? ' viewer' : ' viewers'), rate, [r.resolution, r.video, r.audio].filter(Boolean).join(' '), uptime, health, r.stream];
      const actions = [button('Watch', () => { const ch = byUuid.get(r.channel); if (ch) { tune(panes[focusIndex()], ch); drawerOpen = false; draw(); } })];
      if (prefs.admin) {
        actions.push(button('Next source', () => run('nextStream', {channel: r.channel}, 'Switching ' + (c?.name || r.name) + ' to its next source…')));
        actions.push(confirmButton('Stop', 'Stop for everyone?', () => run('stopChannel', {channel: r.channel}, 'Stopped ' + (c?.name || r.name) + '.')));
      }
      const el = item(c ? logoImg(c) : '', c?.name || r.name || 'Channel', meta, actions);
      if (r.clients.length) {
        const clients = document.createElement('div');
        clients.className = 'clients';
        for (const client of r.clients) {
          const row = document.createElement('div');
          row.className = 'client';
          row.append(clientText(client));
          if (prefs.admin) row.append(confirmButton('Disconnect', 'Disconnect?', () => run('stopClient', {channel: r.channel, client: client.id}, 'Disconnected ' + (client.ip || 'the viewer') + '.')));
          clients.append(row);
        }
        el.append(clients);
      }
      list.append(el);
    }
  }

  function drawServer() {
    const list = $('server');
    const key = JSON.stringify([data?.accounts, data?.sources, data?.recordings, data?.version, prefs.admin]);
    if (key === serverKey) return;
    serverKey = key;
    list.textContent = '';
    const when = t => (t ? 'Updated ' + new Date(t).toLocaleString([], {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}) : 'Never updated');
    const STATUS = {idle: 'Ready', success: 'Ready', fetching: 'Fetching', parsing: 'Reading', error: 'Error', disabled: 'Off', pending_setup: 'Needs setup'};

    const playlists = group('Playlists', prefs.admin && (data?.accounts || []).length ? button('Refresh all', () => run('refreshPlaylists', {}, 'Refreshing every playlist…')) : null);
    for (const a of data?.accounts || []) {
      const expires = a.expires ? 'Expires ' + new Date(a.expires).toLocaleDateString([], {month: 'short', day: 'numeric', year: 'numeric'}) : '';
      playlists.append(item('', a.name, [status(a.active ? a.status : 'disabled', a.active ? STATUS[a.status] || a.status : 'Off'), when(a.updated),
        a.streams ? a.streams + ' streams at once' : '', expires, a.status === 'error' ? a.message : ''],
        prefs.admin && a.active ? [button('Refresh', () => run('refreshPlaylists', {account: a.id}, 'Refreshing ' + a.name + '…'))] : []));
    }
    if (!(data?.accounts || []).length) playlists.append(Object.assign(document.createElement('p'), {className: 'list-empty', textContent: 'No playlists.'}));
    list.append(playlists);

    const guides = group('Guide data');
    for (const s of (data?.sources || []).filter(s => s.type !== 'dummy')) {
      guides.append(item('', s.name, [status(s.active ? s.status : 'disabled', s.active ? STATUS[s.status] || s.status : 'Off'), when(s.updated), s.status === 'error' ? s.message : ''],
        prefs.admin && s.active ? [button('Refresh', () => run('refreshGuide', {source: s.id}, 'Refreshing ' + s.name + '…'))] : []));
    }
    if (!(data?.sources || []).filter(s => s.type !== 'dummy').length) guides.append(Object.assign(document.createElement('p'), {className: 'list-empty', textContent: 'No guide sources.'}));
    list.append(guides);

    const recs = group('Recordings');
    for (const r of data?.recordings || []) {
      const c = byId.get(r.channel);
      const now = Date.now();
      const state = r.start <= now && now < r.end ? 'Recording now' : r.end <= now ? 'Finished' : 'Scheduled';
      recs.append(item(c ? logoImg(c) : '', r.title || c?.name || 'Recording', [state, M.clock(r.start) + ' – ' + M.clock(r.end) + ', ' + new Date(r.start).toLocaleDateString([], {weekday: 'short', month: 'short', day: 'numeric'}), c?.name],
        prefs.admin && r.end > now ? [r.start <= now
          ? confirmButton('Stop', 'Stop recording?', () => run('stopRecording', {id: r.id}, 'Recording stopped; what it recorded is kept.'))
          : confirmButton('Cancel', 'Cancel recording?', () => run('cancelRecording', {id: r.id}, 'Recording cancelled.'))] : []));
    }
    if (!(data?.recordings || []).length) recs.append(Object.assign(document.createElement('p'), {className: 'list-empty', textContent: 'Nothing recorded or scheduled. Tap a programme in the guide to record it.'}));
    list.append(recs);

    if (data?.version) list.append(Object.assign(document.createElement('p'), {className: 'notice', textContent: 'Dispatcharr ' + data.version}));
  }

  // ---- A programme's details --------------------------------------------------------------
  function openSheet(uuid, start) {
    const c = byUuid.get(uuid);
    if (!c) return;
    const p = (data?.guide?.[c.id] || []).find(row => String(row[0]) === String(start));
    sheetFor = {channel: c, programme: p || null};
    $('sheetChannel').textContent = [M.channelNumber(c), c.name].filter(Boolean).join('  ');
    $('sheetTitle').textContent = p ? p[2] : c.name;
    $('sheetSub').textContent = p ? p[3] : '';
    $('sheetWhen').textContent = p ? M.clock(p[0]) + ' – ' + M.clock(p[1]) + ', ' + new Date(p[0]).toLocaleDateString([], {weekday: 'long', month: 'short', day: 'numeric'}) : '';
    $('sheetDesc').textContent = '';
    if (p) {
      const want = c.id + ':' + p[0];
      $('sheetDesc').dataset.for = want;
      D.command('details', {channel: c.id, start: p[0]}).then(r => { if ($('sheetDesc').dataset.for === want) $('sheetDesc').textContent = r?.description || ''; }, () => {});
    }
    $('sheetNote').textContent = '';
    const now = Date.now();
    const airing = !p || (p[0] <= now && now < p[1]);
    $('sheetWatch').textContent = airing ? 'Watch' : 'Watch ' + c.name + ' now';
    $('sheetSplit').hidden = panes.length >= 2 && panes.some(x => x.channel === c.uuid);
    $('sheetRecord').hidden = !(prefs.admin && data?.admin && p && p[1] > now);
    $('sheetRecord').textContent = p && p[0] <= now ? 'Record the rest' : 'Record';
    $('sheetLogo').dataset.logo = '';
    setLogo($('sheetLogo'), c);
    $('sheetPoster').hidden = true;
    if (p && p[5]) {
      const want = p[5];
      $('sheetPoster').dataset.for = want;
      D.image('api/epg/programs/' + p[5] + '/poster').then(url => { if ($('sheetPoster').dataset.for === want && url) { $('sheetPoster').src = url; $('sheetPoster').hidden = false; } }, () => {});
    }
    $('sheet').hidden = false;
    $('sheetBackdrop').hidden = false;
    $('sheetWatch').focus({preventScroll: true});
  }
  function closeSheet() {
    sheetFor = null;
    $('sheet').hidden = true;
    $('sheetBackdrop').hidden = true;
  }

  // A viewer's line: address, player, format and how long, which ticks() keeps current.
  function clientText(client) {
    const span = document.createElement('span');
    span.dataset.text = [client.ip, client.agent, client.format].filter(Boolean).join('  ·  ');
    if (client.since) span.dataset.since = String(client.since);
    tickSpan(span);
    return span;
  }
  function tickSpan(span) {
    const since = Number(span.dataset.since);
    span.textContent = span.dataset.text + (since ? '  ·  for ' + M.duration(Date.now() / 1000 - since) : '');
  }
  const ticks = root => { for (const span of root.querySelectorAll('[data-since]')) tickSpan(span); };

  // ---- Streaming stats (the Stats layout) -------------------------------------------------------
  // Totals across the top; a card per live channel with its current bitrate and the last five
  // minutes of it, its picture and sound, ffmpeg's speed, its source and its viewers; beside
  // them, each playlist's connections in use and the VOD and catch-up sessions. Cards are kept
  // by channel and updated in place, so a Stop waiting for its second tap stays armed.
  const cards = new Map();   // channel uuid → card
  const accountOf = profile => (data?.accounts || []).find(a => (a.profiles || []).some(p => p.id === profile));
  const profileName = profile => {
    const a = accountOf(profile);
    const p = a?.profiles.find(x => x.id === profile);
    return a ? a.name + (p && a.profiles.length > 1 ? ' · ' + p.name : '') : '';
  };
  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function tile(label, value, unit = '', note = '') {
    const t = el('div', 'total');
    t.append(el('p', 'dl-caption', label));
    const v = el('p', 'total-value');
    v.append(el('strong', '', value));
    if (unit) v.append(el('span', 'dl-unit', unit));
    t.append(v);
    if (note) t.append(el('p', 'total-note', note));
    return t;
  }
  const rateParts = kbps => {
    const text = M.bitrate(kbps);
    const [value, unit] = text ? text.split(' ') : ['0', 'Mb/s'];
    return [value, unit];
  };

  function makeCard(r) {
    const card = {el: el('article', 'card'), clientsKey: null};
    const head = el('div', 'card-head');
    const logo = el('div', 'card-logo');
    card.logo = document.createElement('img');
    card.logo.alt = '';
    card.logo.hidden = true;
    logo.append(card.logo);
    const titles = el('div', 'card-titles');
    card.name = el('strong', 'card-name');
    card.show = el('span', 'card-show');
    titles.append(card.name, card.show);
    card.health = el('span', 'card-health');
    head.append(logo, titles, card.health);
    const reading = el('div', 'card-reading');
    card.rate = el('strong', 'card-rate');
    card.unit = el('span', 'dl-unit');
    reading.append(card.rate, card.unit);
    card.graph = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    card.graph.setAttribute('viewBox', '0 0 100 30');
    card.graph.setAttribute('preserveAspectRatio', 'none');
    card.graph.setAttribute('class', 'card-graph');
    card.graph.setAttribute('aria-hidden', 'true');
    card.area = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    card.area.setAttribute('class', 'graph-area');
    card.line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    card.line.setAttribute('class', 'graph-line');
    card.graph.append(card.area, card.line);
    card.facts = el('dl', 'card-facts');
    card.source = el('p', 'card-source');
    card.clients = el('div', 'card-clients');
    const actions = el('div', 'card-actions');
    if (prefs.admin) {
      actions.append(button('Next source', () => run('nextStream', {channel: r.channel}, 'Switching ' + (r.channelInfo?.name || r.name) + ' to its next source…')));
      actions.append(confirmButton('Stop', 'Stop for everyone?', () => run('stopChannel', {channel: r.channel}, 'Stopped ' + (r.channelInfo?.name || r.name) + '.')));
    }
    card.el.append(head, reading, card.graph, card.facts, card.source, card.clients, actions);
    return card;
  }
  function fact(dl, label, value, cls = '') {
    if (!value) return;
    const d = el('div', 'fact ' + cls);
    d.append(el('dt', '', label), el('dd', '', value));
    dl.append(d);
  }
  function updateCard(card, r) {
    const c = r.channelInfo;
    setText(card.name, c?.name || r.name || 'Channel');
    if (c) setLogo(card.logo, c);
    const on = c ? M.nowAndNext(data?.guide?.[c.id], Date.now()) : {now: null};
    setText(card.show, on.now ? on.now[2] + '  ·  until ' + M.clock(on.now[1]) : '');
    card.health.hidden = r.healthy;
    card.health.textContent = r.healthy ? '' : 'Unhealthy';
    const [value, unit] = rateParts(r.rate ?? r.kbps);
    setText(card.rate, value);
    setText(card.unit, unit);
    const path = M.sparkPath(r.history);
    card.line.setAttribute('d', path.line);
    card.area.setAttribute('d', path.area);
    card.facts.textContent = '';
    fact(card.facts, 'Viewers', String(r.viewers));
    fact(card.facts, 'Up', M.duration(r.uptime ?? 0));
    fact(card.facts, 'Picture', [r.resolution, r.fps ? Math.round(r.fps) + ' fps' : '', r.video].filter(Boolean).join(' · '));
    fact(card.facts, 'Sound', r.audio);
    const sp = M.speed(r.speed);
    fact(card.facts, 'ffmpeg', sp.text, sp.slow ? 'slow' : '');
    fact(card.facts, 'Average', M.bitrate(r.kbps));
    setText(card.source, [r.stream, profileName(r.profile)].filter(Boolean).join('  ·  '));
    const clientsKey = JSON.stringify(r.clients.map(x => x.id)) + r.viewers;
    if (clientsKey !== card.clientsKey) {
      card.clientsKey = clientsKey;
      card.clients.textContent = '';
      for (const client of r.clients.slice(0, 4)) {
        const row = el('div', 'client');
        row.append(clientText(client));
        if (prefs.admin) row.append(confirmButton('Disconnect', 'Disconnect?', () => run('stopClient', {channel: r.channel, client: client.id}, 'Disconnected ' + (client.ip || 'the viewer') + '.')));
        card.clients.append(row);
      }
      const more = r.viewers - Math.min(4, r.clients.length);
      if (more > 0) card.clients.append(el('p', 'more', '+' + more + ' more'));
    }
    ticks(card.clients);
  }

  let statsKey = '';
  function drawStats() {
    const admin = Boolean(data?.admin);
    $('statsNote').hidden = admin;
    $('statsBody').hidden = !admin;
    $('totals').hidden = !admin;
    if (!admin) {
      $('statsNote').textContent = data?.admin === false
        ? 'Streaming stats need an Admin user’s API key. Generate one in Dispatcharr (your user → API & XC) and update the connection.'
        : 'Reading what Dispatcharr is streaming…';
      return;
    }
    const t = data.totals || {};
    const busiest = (data.accounts || []).filter(a => a.active).map(a => ({a, u: M.usage(a)})).sort((x, y) => (y.u.share ?? -1) - (x.u.share ?? -1) || y.a.inUse - x.a.inUse)[0];
    const totals = $('totals');
    totals.textContent = '';
    const [inV, inU] = rateParts(t.kbpsIn), [outV, outU] = rateParts(t.kbpsOut);
    totals.append(
      tile('Live channels', String(t.channels ?? 0)),
      tile('Viewers', String(t.viewers ?? 0), '', [t.vod ? t.vod + ' on demand' : '', t.catchup ? t.catchup + ' catch-up' : ''].filter(Boolean).join(' · ')),
      tile('From providers', inV, inU),
      tile('To viewers', outV, outU),
      busiest ? tile('Busiest playlist', String(busiest.a.inUse), busiest.a.capacity ? 'of ' + busiest.a.capacity : 'in use', busiest.a.name) : tile('Playlists', '0'));

    // Cards, busiest first, kept by channel.
    const rows = M.activity(data, byUuid);
    const box = $('cards');
    const order = rows.map(r => r.channel).join(',');
    for (const [id, card] of cards) if (!rows.some(r => r.channel === id)) { card.el.remove(); cards.delete(id); }
    for (const r of rows) {
      let card = cards.get(r.channel);
      if (!card) { card = makeCard(r); cards.set(r.channel, card); }
      updateCard(card, r);
    }
    if (order !== statsKey) {
      statsKey = order;
      box.textContent = '';
      if (!rows.length) box.append(el('p', 'list-empty whole-card', 'Nothing is streaming right now.'));
      for (const r of rows) box.append(cards.get(r.channel).el);
    }

    // Playlist connections.
    const usage = $('usage');
    usage.textContent = '';
    for (const a of (data.accounts || []).filter(x => x.active)) {
      const u = M.usage(a);
      const row = el('div', 'use' + (u.full ? ' full' : ''));
      const head = el('div', 'use-head');
      head.append(el('span', 'use-name', a.name), el('span', 'use-text', u.text));
      const bar = el('div', 'use-bar');
      const fill = el('span');
      fill.style.width = ((u.share ?? (a.inUse ? 1 : 0)) * 100).toFixed(1) + '%';
      if (u.share === null) bar.classList.add('open');
      bar.append(fill);
      row.append(head, bar);
      usage.append(row);
    }
    // VOD and catch-up sessions.
    const sessions = $('sessions');
    sessions.textContent = '';
    for (const v of data.vod || []) {
      const row = el('div', 'session');
      row.append(el('strong', '', v.title || 'On demand'));
      const pos = v.length ? M.duration(v.position ?? 0) + ' of ' + M.duration(v.length) : '';
      row.append(el('span', 'meta', [v.kind === 'episode' ? v.detail : v.detail && '(' + v.detail + ')', pos, v.ip, profileName(v.profile)].filter(Boolean).join('  ·  ')));
      sessions.append(row);
    }
    for (const t2 of data.catchup || []) {
      const row = el('div', 'session');
      row.append(el('strong', '', (t2.name || 'Catch-up') + (t2.paused ? ' (paused)' : '')));
      row.append(el('span', 'meta', ['Catch-up' + (t2.start ? ' from ' + M.clock(t2.start) : ''), M.bitrate(t2.kbps), t2.ip, profileName(t2.profile)].filter(Boolean).join('  ·  ')));
      sessions.append(row);
    }
    if (!(data.vod || []).length && !(data.catchup || []).length) sessions.append(el('p', 'list-empty', 'Nobody is watching on demand or catch-up.'));
  }

  // ---- Drawing --------------------------------------------------------------------------------------
  function draw() {
    const main = $('main');
    const connErr = data?.error;
    let state = 'ready';
    if (connErr?.kind === 'unconnected') state = 'unconnected';
    else if (!data && !error) state = 'loading';
    else if (!data?.channels?.length && (connErr || error)) state = 'unavailable';
    else if (data && !data.at && !connErr) state = 'loading';
    else if (data && data.count && !catalog) state = 'loading';
    else if (data && !(data.channels || []).length) state = 'empty';
    main.dataset.state = state;
    $('loading').hidden = state !== 'loading';
    $('unconnected').hidden = state !== 'unconnected';
    $('unavailable').hidden = state !== 'unavailable';
    $('empty').hidden = state !== 'empty';
    if (state === 'unavailable') $('unavailableText').textContent = connErr ? describeError(connErr) : error;
    if (state === 'empty') $('emptyText').textContent = 'This Dispatcharr has no channels yet. Add a playlist in Dispatcharr, then create channels from its streams.';
    main.dataset.admin = String(Boolean(prefs.admin && data?.admin));
    main.dataset.panes = String(panes.length);
    main.dataset.side = prefs.layout === 'none' && !drawerOpen ? 'none' : 'shown';
    const statsMode = prefs.layout === 'stats';
    main.dataset.mode = statsMode ? 'stats' : 'tv';
    $('stats').hidden = !statsMode || state !== 'ready';
    if (statsMode) {
      if (state === 'ready') drawStats();
      if (connErr && state === 'ready') toastOnce(describeError(connErr));
      return;
    }
    if (!(prefs.admin && data?.admin) && tab !== 'guide') tab = 'guide';
    for (const t of document.querySelectorAll('.tab')) t.setAttribute('aria-selected', String(t.dataset.tab === tab));
    $('guide').hidden = tab !== 'guide';
    $('activity').hidden = tab !== 'activity';
    $('server').hidden = tab !== 'server';
    const live = (data?.live || []).length;
    setText($('liveCount'), live ? String(live) : '');
    const {sideShown} = layout();
    if (state !== 'ready') return;
    for (const p of panes) refreshPane(p);
    if (sideShown) {
      if (tab === 'guide') drawGuide();
      else if (tab === 'activity') drawActivity();
      else drawServer();
    }
    if (connErr && state === 'ready') toastOnce(describeError(connErr));
  }
  function describeError(e) {
    if (e.kind === 'auth') return 'Dispatcharr refused the API key. Generate a new one in Dispatcharr (your user → API & XC) and update the connection.';
    if (e.kind === 'unreachable') return 'Dispatcharr isn’t answering at ' + D.displayName() + '. Is it running?';
    return e.message || 'Dispatcharr sent something unexpected.';
  }

  let toastTimer = 0, lastToast = '';
  function toast(text, bad = false) {
    const t = $('toast');
    t.textContent = text;
    t.classList.toggle('bad', bad);
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
  }
  function toastOnce(text) { if (text !== lastToast) { lastToast = text; toast(text, true); } }

  // Come back to the channels last watched, without sound until a tap.
  function resume() {
    if (resumed || !data?.channels?.length || prefs.layout === 'stats') return;
    resumed = true;
    const saved = (data.panes || []).filter(u => byUuid.has(u));
    if (!saved.length) return;
    tune(panes[0], byUuid.get(saved[0]), true);
    if (saved[1] && saved[1] !== saved[0]) { split(); tune(panes[1], byUuid.get(saved[1]), true); drawerOpen = false; }
    focused = 0;
    applySound();
  }

  // ---- Wiring ---------------------------------------------------------------------------------------
  panes.push(makePane());

  D.subscribe(state => {
    const next = M.settings(state.settings);
    const outputChanged = next.output !== prefs.output, profileChanged = next.profile !== prefs.profile;
    const logosChanged = next.logos !== prefs.logos;
    prefs = next;
    if (logosChanged) { guideKey = ''; activityKey = ''; serverKey = ''; }
    if (profileChanged) { visible = M.visibleChannels(data, prefs.profile); guideKey = ''; }
    if (outputChanged) for (const p of panes) if (p.channel) { stopPlayer(p); startPlayer(p); }
    // The Stats layout plays nothing; leaving it plays what the panes had, or what was last watched.
    if (prefs.layout === 'stats') for (const p of panes) stopPlayer(p);
    else { for (const p of panes) startPlayer(p); resume(); }
    draw();
  });
  D.onData(({data: next, error: e}) => {
    error = e ? String(e) : '';
    if (next && typeof next === 'object') {
      snap = next;
      compose();
      sync();
    }
    draw();
  });

  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.hasAttribute('data-retry')) { error = ''; watch(true); }
    if (target.hasAttribute('data-settings')) D.settings.open().catch(() => {});
    if (target.dataset.tab) { tab = target.dataset.tab; draw(); }
    if (target.dataset.group) { groupFilter = target.dataset.group; $('rows').scrollTop = 0; draw(); }
    if (target.id === 'earlier' || target.id === 'later') { shift += (target.id === 'later' ? 1 : -1) * guideSpan(Math.max(200, $('rows').clientWidth - chanWidth())) / 2; draw(); }
    if (target.id === 'nowButton') { shift = 0; draw(); }
    if (target.dataset.play) {
      const c = byUuid.get(target.dataset.play);
      if (c) { tune(panes[focusIndex()], c); if ($('main').dataset.drawer === 'true') { drawerOpen = false; draw(); } }
    }
    if (target.classList.contains('prog') && target.dataset.channel) openSheet(target.dataset.channel, target.dataset.start);
  });
  $('closeSide').addEventListener('click', () => { drawerOpen = false; draw(); });
  $('sheetBackdrop').addEventListener('click', closeSheet);
  $('sheetClose').addEventListener('click', closeSheet);
  $('sheetWatch').addEventListener('click', () => {
    if (!sheetFor) return;
    tune(panes[focusIndex()], sheetFor.channel);
    closeSheet();
    if ($('main').dataset.drawer === 'true') { drawerOpen = false; draw(); }
  });
  $('sheetSplit').addEventListener('click', () => {
    if (!sheetFor) return;
    const c = sheetFor.channel;
    closeSheet();
    if (panes.length < 2) split(c);
    else tune(panes[focusIndex() === 0 ? 1 : 0], c);
    drawerOpen = false;
    draw();
  });
  $('sheetRecord').addEventListener('click', async () => {
    if (!sheetFor?.programme) return;
    const p = sheetFor.programme, c = sheetFor.channel;
    $('sheetRecord').disabled = true;
    const ok = await run('record', {channel: c.id, start: Math.max(p[0], Date.now()), end: p[1], title: p[2], subtitle: p[3], description: $('sheetDesc').textContent, program: p[5]});
    $('sheetRecord').disabled = false;
    $('sheetNote').textContent = ok ? 'Scheduled. It’s on the Server tab under Recordings.' : '';
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') { if (sheetFor) closeSheet(); else if (drawerOpen) { drawerOpen = false; draw(); } }
  });

  new ResizeObserver(() => { guideKey = ''; draw(); }).observe($('main'));
  // Hidden: stop every stream, so Dispatcharr frees its provider connections. Shown: play again.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) for (const p of panes) stopPlayer(p);
    else {
      watch();
      for (const p of panes) startPlayer(p);
      draw();
    }
  });
  setInterval(() => watch(), KEEP_ALIVE);
  // The now line, progress bars and uptimes.
  setInterval(() => { if (!document.hidden) draw(); }, 15 * 1000);
  requestAnimationFrame(paint);

  draw();
  watch();
})();
