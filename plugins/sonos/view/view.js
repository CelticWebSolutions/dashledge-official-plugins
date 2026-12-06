// The Sonos view: rooms, Now Playing and a panel (Up Next, Favorites, Rooms, Sound) on the
// full Edge; Now Playing with the rooms beside it when wide; Now Playing alone, a mini player
// or one room card when small. Colour comes only from the album art: a solid tint picked once
// per track, and the art blurred once into a still image behind Now Playing.
(function () {
  'use strict';
  const D = window.Dashledge, M = window.SonosModel;
  const $ = id => document.getElementById(id);
  const root = document.documentElement;

  // Outline icons drawn for this plugin (1.75 stroke, round caps); transport glyphs are solid.
  const ICON = {
    play: ['M8 5.5v13a.8.8 0 0 0 1.2.7l10.4-6.5a.8.8 0 0 0 0-1.4L9.2 4.8A.8.8 0 0 0 8 5.5z', 1],
    pause: ['M7 5h3.2v14H7zM13.8 5H17v14h-3.2z', 1],
    next: ['M5 6.2v11.6a.7.7 0 0 0 1.1.6l8.4-5.8a.7.7 0 0 0 0-1.2L6.1 5.6a.7.7 0 0 0-1.1.6zM17 5.5h2.2v13H17z', 1],
    prev: ['M19 6.2v11.6a.7.7 0 0 1-1.1.6L9.5 12.6a.7.7 0 0 1 0-1.2l8.4-5.8a.7.7 0 0 1 1.1.6zM4.8 5.5H7v13H4.8z', 1],
    shuffle: ['M3 7h3.5c2 0 3.2.9 4.3 2.5l2.4 3.5c1.1 1.6 2.3 2.5 4.3 2.5H21M18 12.5l3 3-3 3M3 17h3.5c1.3 0 2.2-.4 3-1.1M13.5 8.1c.8-.7 1.7-1.1 3-1.1H21M18 4l3 3-3 3'],
    repeat: ['M4 11V9.5A3.5 3.5 0 0 1 7.5 6H19M16 3l3 3-3 3M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H5M8 21l-3-3 3-3'],
    repeatOne: ['M4 11V9.5A3.5 3.5 0 0 1 7.5 6H19M16 3l3 3-3 3M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H5M8 21l-3-3 3-3M11.2 10.2 12.5 9v6'],
    speaker: ['M4 9.5h3l4.5-4v13l-4.5-4H4zM15 9a4 4 0 0 1 0 6M17.5 6.5a7.5 7.5 0 0 1 0 11'],
    muted: ['M4 9.5h3l4.5-4v13l-4.5-4H4zM16 9.5l5 5M21 9.5l-5 5'],
    output: ['M7 3.5h10a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5zM12 17.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 7.5h.01'],
    queue: ['M4 6h12M4 11h12M4 16h7M16 15v6l5-3z'],
    star: ['M12 4.2l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 16.6l-4.8 2.5.9-5.4-3.9-3.8 5.4-.8z'],
    rooms: ['M3.5 7.5h7v12h-7zM13.5 4.5h7v15h-7zM7 16h.01M17 16h.01'],
    sound: ['M5 4v6M5 14v6M12 4v2M12 10v10M19 4v10M19 18v2M3 12h4M10 8h4M17 16h4'],
    gear: ['M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM19.4 13.5l1.5 1.2-2 3.4-1.8-.7a7 7 0 0 1-2 1.2L14.8 21h-4l-.3-2.4a7 7 0 0 1-2-1.2l-1.8.7-2-3.4 1.5-1.2a7 7 0 0 1 0-2.4L4.6 9.9l2-3.4 1.8.7a7 7 0 0 1 2-1.2L10.8 3h4l.3 2.1a7 7 0 0 1 2 1.2l1.8-.7 2 3.4-1.5 1.2a7 7 0 0 1 0 2.4z'],
    tv: ['M3.5 5.5h17v11h-17zM8.5 20h7'],
    linein: ['M12 3v6M9 6h6M8 9h8v4a4 4 0 0 1-8 0zM12 17v4'],
    podcast: ['M12 13.5a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM12 15v6M8.2 15.8a5.5 5.5 0 1 1 7.6 0M5.6 18.2a9 9 0 1 1 12.8 0'],
    radio: ['M4 9h16v10H4zM8 9l9-5M9 14a1.5 1.5 0 1 0 0 .01M14 13h3M14 16h3'],
    note: ['M9 18V6l10-2v12M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM19 16a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z'],
    check: ['M5 12.5l4.5 4.5L19 7.5'],
    chevron: ['M7 10l5 5 5-5'],
    moon: ['M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z'],
    battery: ['M3.5 8h15v8h-15zM20.5 10.5v3'],
    folder: ['M3.5 6.5h6l2 2h9v10h-17z'],
    plus: ['M12 5v14M5 12h14'],
    close: ['M6.5 6.5l11 11M17.5 6.5l-11 11'],
    sidebar: ['M4 5h16v14H4zM14.5 5v14'],
    lyrics: ['M4.5 5.5h15v10h-9l-4.5 3.5v-3.5h-1.5zM8 9h8M8 12h5'],
    back: ['M15 5l-7 7 7 7'],
    library: ['M5 4.5v15M9.5 4.5v15M14 5.5l4.5 14'],
    server: ['M4 5h16v5.5H4zM4 13.5h16V19H4zM7.5 7.75h.01M7.5 16.25h.01'],
    playlist: ['M4 6h11M4 10.5h11M4 15h6M17 17V7.5l3.5-1.5M17 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z'],
    artist: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.5a7.5 7.5 0 0 1 15 0'],
    album: ['M12 20.5a8.5 8.5 0 1 0 0-17 8.5 8.5 0 0 0 0 17zM12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z'],
    genre: ['M3.5 12.5v-8h8l9 9-8 8zM8 8.5h.01'],
    composer: ['M4 6.5h16M4 10.5h16M4 14.5h9M17 18.5V9.5M17 18.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0z'],
    search: ['M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13zM15.3 15.3 20 20'],
    alarm: ['M12 20.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15zM12 9v4l2.5 1.5M4 5.5 6.5 3M20 5.5 17.5 3'],
  };
  function icon(name, cls = '') {
    const [d, solid] = ICON[name] || ICON.note;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'i' + (solid ? ' solid' : '') + (cls ? ' ' + cls : ''));
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    svg.append(p);
    return svg;
  }
  function el(tag, cls, ...kids) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    for (const k of kids) if (k != null) e.append(k);
    return e;
  }
  function button(cls, label, onClick, ...kids) {
    const b = el('button', cls, ...kids);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    b.addEventListener('click', event => { event.stopPropagation(); onClick(event); });
    return b;
  }

  // ---------------------------------------------------------------- state ----
  let data = null, error = null, prefs = {}, theme = null, size = 'edge';
  let selected = '', tab = 'next', held = 0, drawnKey = '', sheet = null, pop = null;
  const pictures = new Map(), tints = new Map(), vivid = new Map(), backdrops = new Map(), asked = new Set();
  let queue = null, queueFor = '', queueKey = '', showPlayed = false, swipeOpen = -1, sound = null, soundFor = '';
  let crumbs = [{id: '', title: 'Browse'}], listing = null, listingFor = null;
  let services = null, service = 'tunein', term = '', found = null, searching = '', searchError = '', opened = [], linked = {}, linking = '', linkError = '';
  let pressTimer = 0, pressAt = 0, pressHeld = false, quickFor = '';
  let saved = null, alarms = null, lyrics = null, lyricsFor = '', lastPlaying = Date.now(), clearArmed = '';
  const watchedAt = new Map(), tvSound = new Map();
  // Tell the connector which group is on screen: it keeps that group's speaker live and
  // reads its rooms' volumes. Once a minute is enough.
  function watch(g) {
    if (!g || Date.now() - (watchedAt.get(g.id) || 0) < 60_000) return;
    watchedAt.set(g.id, Date.now());
    call('watch', {group: g.id}).catch(() => {});
  }

  const rooms = () => data?.rooms || [];
  const groups = () => M.orderGroups(data?.groups || [], rooms());
  // The rail keeps its order while you're using it, so a card never moves under a finger;
  // 15 seconds after the last touch it sorts again (playing first).
  let railOrder = null, touchedAt = 0;
  document.addEventListener('pointerdown', () => { touchedAt = Date.now(); }, true);
  function railGroups() {
    const sorted = groups();
    if (!railOrder || Date.now() - touchedAt > 15_000) { railOrder = sorted.map(g => g.coordinator); return sorted; }
    const placed = railOrder.map(id => sorted.find(g => g.coordinator === id)).filter(Boolean);
    const all = [...placed, ...sorted.filter(g => !placed.includes(g))];
    railOrder = all.map(g => g.coordinator);
    return all;
  }

  // Changes on screen that the speakers haven't confirmed yet (see M.overlay).
  let pending = [];
  function expect(change, {draw = true} = {}) {
    const p = {...change, sent: Date.now()};
    pending = [...pending.filter(q => !(q.kind === p.kind && q.room === p.room)), p];
    if (data) M.overlay(data, [p], p.sent);
    if (draw) redraw(true);
  }
  const groupOf = id => id ? (data?.groups || []).find(g => g.id === id) || M.groupWith(data, id) : undefined;
  function current() {
    const want = selected || prefs.room;
    const music = g => M.active(g) && g.now && g.now.kind !== 'tv' && g.now.kind !== 'linein';
    return groupOf(want) || groups().find(music) || groups().find(M.active) || groups().find(g => g.now) || groups()[0] || null;
  }

  // ------------------------------------------------------------------ art ----
  // A speaker reads local art off the music share, about a second a picture, one at a time, and
  // queues the rest. So pictures load a few at a time in the order they came on screen, and
  // one that fails is asked for again after 2, 8 and 30 s.
  const SLOTS = 3, RETRY = [2000, 8000, 30000];
  const waiting = [], tries = new Map(), failedArt = new Set();
  let loading = 0;
  // When each picture arrived, so it fades in once however often the page is redrawn.
  const arrived = new Map(), FADE = 450;
  function picture(path, box = null) {
    if (!path) return '';
    if (pictures.has(path)) return pictures.get(path);
    if (!asked.has(path)) { asked.add(path); waiting.push({path, box}); pump(); }
    return '';
  }
  function pump() {
    while (loading < SLOTS && waiting.length) {
      const {path, box} = waiting.shift();
      // A row that left the screen before its turn gives its place up; it asks again if it
      // comes back.
      if (box && !box.isConnected && !document.querySelector(`[data-art="${CSS.escape(path)}"]`)) { asked.delete(path); continue; }
      loading++;
      D.image(path, {keepUntil: Date.now() + 7 * 864e5}).then(url => {
        pictures.set(path, url);
        arrived.set(path, Date.now());
        const img = new Image();
        img.onload = () => { study(path, img); redraw(true); };
        img.src = url;
      }, () => {
        const n = tries.get(path) || 0;
        tries.set(path, n + 1);
        if (n < RETRY.length) setTimeout(() => { asked.delete(path); redraw(true); }, RETRY[n]);
        else { failedArt.add(path); redraw(true); }   // no picture: the item's icon instead
      }).finally(() => { loading--; pump(); });
    }
  }
  // The cover's most vivid colour, as the Spotify deck picks it: pixels bucketed by hue and
  // weighted by how saturated they are. A grey cover has none, and keeps the plain pane.
  function study(path, img) {
    try {
      const c = document.createElement('canvas'), x = c.getContext('2d', {willReadFrequently: true});
      c.width = c.height = 12;
      x.drawImage(img, 0, 0, 12, 12);
      const px = x.getImageData(0, 0, 12, 12).data, buckets = new Map();
      for (let i = 0; i < px.length; i += 4) {
        const r = px[i], g = px[i + 1], b = px[i + 2], peak = Math.max(r, g, b), chroma = peak - Math.min(r, g, b);
        if (px[i + 3] < 200 || peak < 48 || chroma < 30) continue;
        const key = (r >> 6) * 16 + (g >> 6) * 4 + (b >> 6), k = buckets.get(key) || {w: 0, r: 0, g: 0, b: 0};
        k.w += chroma; k.r += r * chroma; k.g += g * chroma; k.b += b * chroma;
        buckets.set(key, k);
      }
      const all = [...buckets.values()].sort((a, b) => b.w - a.w), top = all[0];
      if (!top) return;
      const mean = k => [k.r, k.g, k.b].map(v => Math.round(v / k.w));
      tints.set(path, mean(top));
      // For the bars: the most vivid colour that still covers a fair part of the cover.
      const chroma = k => { const c = mean(k); return Math.max(...c) - Math.min(...c); };
      vivid.set(path, mean(all.filter(k => k.w >= top.w * .15).sort((a, b) => chroma(b) - chroma(a))[0]));
    } catch { /* a picture we can't read keeps the plain pane */ }
  }
  // The now-playing pane's background: Spotify's two soft glows of that colour over the
  // pane, drawn once per cover and mode into a small still picture. A CSS gradient there
  // would be repainted with every frame of the progress ring.
  function glow(path) {
    const rgb = tints.get(path);
    if (!rgb) return '';
    const mode = root.dataset.mode === 'light' ? 'light' : 'dark', key = path + '|' + mode;
    if (backdrops.has(key)) return backdrops.get(key);
    const W = 192, H = 108, c = document.createElement('canvas'), x = c.getContext('2d');
    c.width = W; c.height = H;
    x.fillStyle = mode === 'light' ? '#f7f7f7' : '#101112';
    x.fillRect(0, 0, W, H);
    const blob = (cx, cy, rx, ry, alpha) => {
      x.save();
      x.translate(cx, cy); x.scale(rx / ry, 1);
      const g = x.createRadialGradient(0, 0, 0, 0, 0, ry);
      g.addColorStop(0, `rgba(${rgb.join(',')},${alpha})`);
      g.addColorStop(1, `rgba(${rgb.join(',')},0)`);
      x.fillStyle = g;
      x.fillRect(-W, -H * 2, W * 2, H * 4);
      x.restore();
    };
    const strong = mode === 'light' ? .40 : .55, soft = mode === 'light' ? .20 : .26;
    blob(W * .02, H * .87, W * .47, H * .47 * 1.4, strong);
    blob(W * .9, H * -.35, W * .57, H * .57 * 1.4, soft);
    const url = c.toDataURL('image/png');
    backdrops.set(key, url);
    return url;
  }
  // The cover's colour for the bars and meters, lightened on dark or darkened on light until
  // it stands out from the page at least 3 : 1.
  function accentOf(group) {
    const rgb = vivid.get(M.artPath(group?.now?.art));
    if (!rgb) return '';
    const light = root.dataset.mode === 'light', lum = c => {
      const [r, g, b] = c.map(v => { v /= 255; return v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
      return .2126 * r + .7152 * g + .0722 * b;
    };
    // Only the lightness moves, so the hue and its strength stay the cover's.
    const [h, sat, l0] = hsl(rgb);
    let l = l0;
    for (let i = 0; i < 20 && (light ? lum(rgbOf(h, sat, l)) > .2 : lum(rgbOf(h, sat, l)) < .22); i++) l += light ? -.03 : .03;
    return `rgb(${rgbOf(h, sat, Math.max(0, Math.min(1, l))).join(' ')})`;
  }
  function hsl([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    if (!d) return [0, 0, l];
    const sat = d / (1 - Math.abs(2 * l - 1));
    const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h * 60, sat, l];
  }
  function rgbOf(h, sat, l) {
    const c = (1 - Math.abs(2 * l - 1)) * sat, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [r, g, b].map(v => Math.round((v + m) * 255));
  }
  function tintOf(group) {
    const rgb = tints.get(M.artPath(group?.now?.art));
    return rgb ? `color-mix(in srgb, rgb(${rgb.join(' ')}) ${root.dataset.mode === 'light' ? 22 : 30}%, var(--so-card))` : '';
  }

  // ---------------------------------------------------------------- sends ----
  function toast(text) {
    const t = el('div', 'toast', text);
    document.body.append(t);
    setTimeout(() => t.remove(), 2600);
  }
  // The connector's commands group related actions (see ROUTES in connector.js); the view names
  // each by what it does and `call` sends it as its command and action.
  const ROUTE = {
    play: ['transport', 'play'], pause: ['transport', 'pause'], next: ['transport', 'next'], previous: ['transport', 'previous'],
    seek: ['transport', 'seek'], modes: ['transport', 'modes'],
    volume: ['volume', 'group'], roomVolume: ['volume', 'room'], mute: ['volume', 'mute'],
    favorite: ['play', 'favorite'], playlist: ['play', 'playlist'], source: ['play', 'source'], browsePlay: ['play', 'browse'], searchPlay: ['play', 'search'], account: ['read', 'account'], open: ['read', 'open'],
    queueJump: ['queueEdit', 'jump'], queueRemove: ['queueEdit', 'remove'], queueClear: ['queueEdit', 'clear'],
    queue: ['read', 'queue'], browse: ['read', 'browse'], search: ['read', 'search'], services: ['read', 'services'], sound: ['read', 'sound'], alarms: ['read', 'alarms'], profiles: ['read', 'saved'], lyrics: ['read', 'lyrics'],
    applyProfile: ['apply', 'profile'], applyPreset: ['apply', 'preset'],
    saveProfile: ['save', 'saveProfile'], deleteProfile: ['save', 'deleteProfile'], savePreset: ['save', 'savePreset'], deletePreset: ['save', 'deletePreset'], household: ['save', 'household'],
  };
  function call(name, args = {}) {
    const route = ROUTE[name];
    return route ? D.command(route[0], {...args, action: route[1]}) : D.command(name, args);
  }
  async function send(name, args) {
    try { return await call(name, args); } catch (e) { toast(String(e?.message || e)); return null; }
  }

  // --------------------------------------------------------------- pieces ----
  // A picture is asked for once its row is on screen, or within one screen below it in its
  // scrolling list, so the next rows are ready as you scroll and the hundreds further down
  // wait. Each list watches its own rows: the window can't see past a list's edge.
  const watchers = new WeakMap();
  function watcherFor(scroller) {
    if (typeof IntersectionObserver !== 'function') return null;
    const key = scroller || document;
    if (!watchers.has(key)) watchers.set(key, new IntersectionObserver((entries, o) => {
      for (const e of entries) if (e.isIntersecting) { o.unobserve(e.target); picture(e.target.dataset.art, e.target); }
    }, {root: scroller || null, rootMargin: '0px 0px 100% 0px'}));
    return watchers.get(key);
  }
  function art(path, cls, fallback) {
    const box = el('span', cls), want = M.artPath(path);
    const url = pictures.get(want);
    if (url) {
      const img = el('img'); img.alt = ''; img.src = url; box.append(img);
      const age = Date.now() - (arrived.get(want) || 0);
      if (age < FADE) { img.className = 'fade-in'; img.style.animationDelay = `-${age}ms`; }
      return box;
    }
    if (!want || failedArt.has(want)) { box.append(icon(fallback)); return box; }
    // A pulsing placeholder until the picture arrives.
    box.classList.add('skeleton');
    box.dataset.art = want;
    // Watched once it's in the page, by the list it scrolls in.
    requestAnimationFrame(() => {
      if (!box.isConnected) return;
      const w = watcherFor(box.closest('.scroller'));
      if (w) w.observe(box); else picture(want, box);
    });
    return box;
  }
  const kindIcon = g => ({tv: 'tv', linein: 'linein', podcast: 'podcast', radio: 'radio'})[g?.now?.kind] || 'note';
  function sourceBadge(name) {
    const s = el('span', 'src', (name || '?').trim()[0].toUpperCase());
    s.title = name || '';
    return s;
  }
  function lines(group, big) {
    const n = group.now;
    const one = el(big ? 'h2' : 'span', big ? 'np-title' : 'line1');
    const two = el('span', big ? 'np-sub' : 'line2');
    if (n?.changing && !n.title) {
      one.textContent = 'Loading…';
      two.append(el('span', 'skel-line'));
      return [one, two];
    }
    if (!n || group.state === 'idle' && !n.title) {
      one.textContent = 'Nothing playing';
      two.classList.add('idle-line');
      two.append(el('span', 'txt', 'Choose something from Favorites'));
      return [one, two];
    }
    if (n.kind === 'tv') { one.textContent = 'TV'; two.append(el('span', 'txt', 'From the TV’s input')); return [one, two]; }
    if (n.kind === 'linein') { one.textContent = n.title || 'Line-In'; two.append(el('span', 'txt', n.source || '')); return [one, two]; }
    if (big) {
      // The title scrolls when it's longer than the pane (see marquee()).
      one.append(el('span', 'mq', n.title || n.source || ''));
      two.append(el('span', 'txt', n.artist || n.source || ''));
      return n.album && n.album !== n.artist ? [one, two, el('p', 'np-album', n.album)] : [one, two];
    }
    one.textContent = n.title || n.source || '';
    if (n.source) two.append(sourceBadge(n.source));
    two.append(el('span', 'txt', n.artist || n.source || ''));
    return [one, two];
  }
  function ring(group) {
    const playing = M.active(group);
    const b = button('ring press', playing ? 'Pause' : 'Play', () => toggle(group));
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 48 48');
    svg.setAttribute('class', 'track');
    const R = 22.5, C = 2 * Math.PI * R;
    for (const cls of ['bg', 'fg']) {
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('cx', '24'); c.setAttribute('cy', '24'); c.setAttribute('r', String(R)); c.setAttribute('class', cls);
      // Drawn at the track's position from the start: a ring rebuilt by a redraw must not
      // sweep from full back to where it was.
      if (cls === 'fg') { c.setAttribute('stroke-dasharray', String(C)); c.setAttribute('stroke-dashoffset', String(ringOffset(group, Date.now()))); c.dataset.ringFor = group.id; }
      svg.append(c);
    }
    b.append(svg, icon(playing ? 'pause' : 'play'));
    return b;
  }
  const RING = 2 * Math.PI * 22.5;
  function ringOffset(group, now) {
    const n = group.now;
    if (!n || !(n.duration > 0)) return RING;
    return RING * (1 - Math.min(1, M.position(n, now) / n.duration));
  }
  function eq() { const e = el('span', 'eq'); e.setAttribute('aria-hidden', 'true'); for (let i = 0; i < 4; i++) e.append(el('i')); return e; }

  // A chunky bar with no thumb. A range input lies over it: on the Edge, Dashledge drives it
  // straight from the finger (data-edge-range), and a sideways drag never turns the page.
  function bar({value, label, min = 0, max = 100, muted, onInput, onCommit, track}) {
    const b = el('div', 'bar'), t = el('span', 'track'), f = el('span', 'fill'), r = el('input');
    t.append(f);
    b.append(t, r);
    Object.assign(r, {type: 'range', min: String(min), max: String(max), step: '1'});
    r.dataset.edgeRange = '';
    r.setAttribute('aria-label', label);
    if (muted) b.dataset.muted = '';
    if (track) b.dataset.track = track;
    const show = v => { r.value = String(v); f.style.width = ((v - min) / (max - min) * 100) + '%'; };
    show(value);
    let idle = null;
    const release = () => { if (b.classList.contains('held')) { b.classList.remove('held'); held = Math.max(0, held - 1); } };
    r.addEventListener('input', () => {
      if (!b.classList.contains('held')) { b.classList.add('held'); held++; }
      clearTimeout(idle); idle = setTimeout(() => { release(); redraw(); }, 4000);
      const v = Number(r.value); show(v); onInput?.(v);
    });
    r.addEventListener('change', () => { clearTimeout(idle); release(); onCommit?.(Number(r.value)); redraw(); });
    r.addEventListener('click', e => e.stopPropagation());
    r.addEventListener('pointerdown', e => e.stopPropagation());
    b.set = show;
    return b;
  }
  function volume(target, {label = 'Volume', room} = {}) {
    const row = el('div', 'vol');
    const muted = !!target.muted;
    const val = el('span', 'val num', String(target.volume ?? 0));
    const key = room ? target.id : target.coordinator;
    const send = M.throttle(v => room ? sendCmd('roomVolume', {room: target.id, volume: v}) : sendCmd('volume', {group: target.id, volume: v}));
    const m = button('mute press', muted ? 'Unmute' : 'Mute', () => {
      target.muted = !muted;
      sendCmd('mute', room ? {room: target.id, muted: !muted} : {group: target.id, muted: !muted});
      expect({kind: room ? 'roomMute' : 'mute', room: key, value: !muted});
    }, icon(muted ? 'muted' : 'speaker'));
    m.setAttribute('aria-pressed', String(muted));
    row.append(m, bar({value: target.volume ?? 0, label, muted,
      onInput: v => { val.textContent = String(v); target.volume = v; send(v); expect({kind: room ? 'roomVolume' : 'volume', room: key, value: v}, {draw: false}); },
      onCommit: v => { target.volume = v; expect({kind: room ? 'roomVolume' : 'volume', room: key, value: v}); }}), val);
    return row;
  }
  function sendCmd(name, args) { return send(name, args); }

  // A tap that starts another track shows it loading at once, until the new one arrives.
  function trackChange(group) {
    if (group) expect({kind: 'changing', room: group.coordinator, value: M.trackKey(group.now)});
  }
  function toggle(group) {
    const playing = M.active(group);
    if (playing) { if (group.now) { group.now.position = M.position(group.now, Date.now()); group.now.playing = false; } }
    else if (group.now) { group.now.at = Date.now(); group.now.playing = true; }
    expect({kind: 'state', room: group.coordinator, value: playing ? 'paused' : 'playing'});
    send(playing ? 'pause' : 'play', {group: group.id});
  }

  // ---------------------------------------------------------------- rooms ----
  // A group's name as one line, the lead room first; the rooms with it in a quiet line below.
  function names(group) {
    const box = el('div', 'card-names');
    const list = (group.rooms || []).map(id => rooms().find(r => r.id === id)?.name).filter(Boolean);
    const first = rooms().find(r => r.id === group.coordinator)?.name || list[0] || group.name || '';
    const others = list.filter(n => n !== first);
    box.append(el('span', 'lead', first));
    if (others.length) box.append(el('span', 'with', `with ${others.join(', ')}`));
    return box;
  }
  function card(group, cls = 'card press') {
    const c = el('div', cls);
    c.tabIndex = 0;
    c.setAttribute('role', 'button');
    const on = group.id === current()?.id;
    c.setAttribute('aria-current', String(on));
    c.classList.toggle('changing', M.loading(group));
    if (on) { const t = tintOf(group); if (t) c.style.setProperty('--card-tint', t); }
    // A long press opens the room's quick actions. It's decided when the click comes: the Edge
    // sends one only for a touch that didn't move, so a scroll or a page swipe never opens them.
    // While the finger is down the rail isn't rebuilt, so the click lands on this card.
    c.addEventListener('pointerdown', () => {
      pressAt = Date.now();
      clearTimeout(pressTimer);
      pressTimer = setTimeout(() => c.classList.add('holding'), 550);
      if (!pressHeld) { pressHeld = true; held++; }
    });
    c.addEventListener('click', () => {
      c.classList.remove('holding');
      if (pressAt && Date.now() - pressAt >= 550) { pressAt = 0; quickFor = group.coordinator; pop = 'quick'; redraw(true); return; }
      pressAt = 0;
      selected = group.coordinator; sheet?.remove(); sheet = null; redraw(true);
      // Kept with this placement, so a reload opens on the same room (or the group it's in).
      if (prefs.room !== group.coordinator) D.settings?.set?.({room: group.coordinator})?.catch?.(() => {});
    });
    c.append(names(group));
    const portable = (group.rooms || []).map(id => rooms().find(r => r.id === id)).find(r => r?.battery);
    if (portable) {
      const b = el('span', 'battery num' + (portable.battery.level < 20 ? ' low' : ''), icon('battery'), `${portable.battery.level}%`);
      b.setAttribute('aria-label', `${portable.name} battery ${portable.battery.level}%${portable.battery.charging ? ', charging' : ''}`);
      c.querySelector('.card-names').append(b);
    }
    if (M.active(group)) c.append(eq());
    const thumb = group.now?.art ? art(group.now.art, 'thumb', kindIcon(group)) : el('span', 'thumb', icon(kindIcon(group)));
    const row = el('div', 'card-row', thumb, el('div', 'lines', ...lines(group)));
    if (group.can?.play || group.can?.pause) row.append(ring(group));
    // The selected group's track is already large beside the rail: its card keeps only the
    // rooms and their volume.
    if (on && (size === 'edge' || size === 'wide')) { c.classList.add('compact'); c.append(meter(group)); return c; }
    c.append(row, meter(group));
    return c;
  }
  // A card's volume, shown but not draggable: a slider in a scrolling list catches fingers
  // meant for scrolling. Volume changes from Now Playing and the Rooms sheet.
  function meter(group) {
    const v = Math.max(0, Math.min(100, Number(group.volume) || 0));
    const fill = el('span', 'm-fill');
    fill.style.width = v + '%';
    const m = el('div', 'card-vol' + (group.muted ? ' muted' : ''), icon(group.muted ? 'muted' : 'speaker'), el('span', 'm-track', fill), el('span', 'val num', String(v)));
    m.setAttribute('role', 'meter');
    m.setAttribute('aria-label', `${M.groupName(group, rooms())} volume`);
    m.setAttribute('aria-valuenow', String(v));
    return m;
  }

  // ---------------------------------------------------------- now playing ----
  function nowPlaying(group) {
    const np = $('np');
    np.replaceChildren();
    np.style.removeProperty('--np-glow');
    if (!group) { np.append(el('p', 'np-empty', 'No rooms yet')); return; }
    const path = M.artPath(group.now?.art);
    const back = el('div', 'np-backdrop');
    const lit = glow(path);
    if (lit) back.style.backgroundImage = `url("${lit}")`;
    else back.hidden = true;
    const n = group.now || {};
    const roomsPill = button('pill press', 'Rooms', () => (size === 'edge' || size === 'wide') ? openPop('rooms') : openRooms(group), icon('output'), el('span', '', M.groupName(group, rooms())), icon('chevron'));
    const top = el('div', 'np-top', roomsPill);
    const st = M.loading(group) ? 'Loading…' : M.stateText(group);
    const brow = [st, n.kind === 'track' || n.kind === 'radio' || n.kind === 'podcast' ? n.source : ''].filter(Boolean).join(' · ');
    if (brow) top.append(el('span', 'np-state', M.active(group) && !M.loading(group) ? eq() : '', el('span', '', brow)));

    np.classList.toggle('changing', M.loading(group));
    const head = el('div', 'np-head', top, ...lines(group, true));

    const rest = el('div', 'np-rest');
    if (group.can?.seek && n.duration > 0) {
      const pos = M.position(n, Date.now());
      const a = el('span', 'num', M.clockText(pos)), b = el('span', 'num', '-' + M.clockText(n.duration - pos));
      a.dataset.elapsed = group.id; b.dataset.remain = group.id;
      const scrub = bar({value: Math.round(pos / 1000), max: Math.round(n.duration / 1000), label: 'Position', track: group.id,
        onInput: v => { a.textContent = M.clockText(v * 1000); b.textContent = '-' + M.clockText(n.duration - v * 1000); },
        onCommit: v => { send('seek', {group: group.id, position: v * 1000}); expect({kind: 'position', room: group.coordinator, value: v * 1000}); }});
      rest.append(el('div', 'scrub', scrub, el('div', 'times', a, b)));
    }
    if (n.kind === 'tv') rest.append(tvSetup(group), tvControls(group));
    else rest.append(transport(group));
    const sleepLeft = sound && soundFor === group.coordinator && sound.sleep;
    const tool = (id, label, glyph, text = label) => {
      const b = button('tool press', label, () => openPop(id), icon(glyph), el('span', '', text));
      b.setAttribute('aria-expanded', String(pop === id));
      return b;
    };
    const tools = el('div', 'np-tools', tool('rooms', 'Rooms', 'rooms'), tool('sound', 'Sound', 'sound'),
      tool('sleep', 'Sleep timer and alarms', 'moon', sleepLeft ? `${sleepLeft} min` : 'Sleep'));
    const vrow = volume(group, {label: `${M.groupName(group, rooms())} volume`});
    const volBox = el('div', 'np-vol-row', vrow);
    if ((group.rooms || []).length > 1) {
      const open = roomVolFor === group.id;
      const b = button('rv-btn press', open ? 'Hide each room’s volume' : 'Each room’s volume', () => { roomVolFor = open ? '' : group.id; redraw(true); },
        icon('rooms'), el('span', 'num', String(group.rooms.length)), icon('chevron'));
      b.setAttribute('aria-expanded', String(open));
      vrow.append(b);
      if (open) volBox.append(roomVolumes(group));
    }
    rest.append(volBox, tools);
    const side = el('div', 'strip-side', transport(group, true), volume(group, {label: 'Volume'}));
    np.append(back, coverSwipe(group, art(n.art, 'art-face', kindIcon(group))), el('div', 'np-meta', head, rest), side);
    // The side panel's button, in the top right corner of this pane.
    if (size === 'edge') {
      const t = button('panel-toggle press', panelShown() ? 'Hide the side panel' : 'Show the side panel', togglePanel, icon('sidebar'));
      t.setAttribute('aria-pressed', String(panelShown()));
      np.append(t);
    }
    requestAnimationFrame(marquee);
  }
  // A title longer than its line glides left and back, pausing at each end. It keeps its
  // place through redraws: the animation is offset by how long this title has been shown.
  let mqTitle = '', mqSince = 0;
  function marquee() {
    const box = document.querySelector('.np-title'), text = box?.querySelector('.mq');
    if (!text) return;
    const over = text.scrollWidth - box.clientWidth;
    if (over <= 2) { text.classList.remove('run'); return; }
    if (mqTitle !== text.textContent) { mqTitle = text.textContent; mqSince = Date.now(); }
    const dur = 4000 + over / 40 * 1000 * 2;       // 40 px a second each way, plus pauses
    text.style.setProperty('--mq-dist', `${-over - 8}px`);
    text.style.animationDuration = `${dur}ms`;
    text.style.animationDelay = `${-((Date.now() - mqSince) % dur)}ms`;
    text.classList.add('run');
  }
  // On TV, the app's Now Playing offers the home theater's own settings instead of transport,
  // read from the soundbar itself.
  function theaterSound(group) {
    const id = group.coordinator;
    if (!tvSound.has(id)) {
      tvSound.set(id, null);
      send('sound', {room: id}).then(s => { tvSound.set(id, s); redraw(true); });
    }
    return tvSound.get(id);
  }
  function tvControls(group) {
    const s = theaterSound(group), id = group.coordinator;
    const row = el('div', 'chips tv-chips');
    if (!s) return row;
    const set = (key, v) => { s[key] = v; send('setSound', {room: id, [key]: v}).then(next => { if (next) tvSound.set(id, next); }); redraw(true); };
    for (const [key, label, glyph] of [['night', 'Night Sound', 'moon'], ['speech', 'Speech Enhancement', 'speaker'], ['sub', 'Sub', 'sound']]) {
      if (s[key] === undefined) continue;
      const c = button('chip big press', '', () => set(key, !s[key]), icon(glyph), label);
      c.setAttribute('aria-pressed', String(!!s[key]));
      row.append(c);
    }
    const levels = el('div', 'tv-levels');
    for (const [key, label] of [['subGain', 'Sub level'], ['surroundLevel', 'Surround level']]) {
      if (s[key] === undefined) continue;
      const val = el('span', 'val num', fmt(s[key]));
      levels.append(el('div', 'setting', el('span', 'label', label), bar({value: s[key], min: -15, max: 15, label, onInput: v => { val.textContent = fmt(v); }, onCommit: v => set(key, v)}), val));
    }
    return el('div', 'tv-box', row, levels.childElementCount ? levels : null);
  }
  // The room's own setup, drawn from its bonded speakers: soundbar, sub and rears.
  function tvSetup(group) {
    const room = rooms().find(r => r.id === group.coordinator) || {};
    const members = room.members || [{channels: ['LF', 'RF'], model: room.model}];
    const has = ch => members.some(m => m.channels.some(c => c.startsWith(ch)));
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 240 120');
    svg.setAttribute('class', 'tv-setup');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', [room.model || 'Soundbar', has('SW') ? 'Sub' : '', has('LR') ? 'two rear speakers' : ''].filter(Boolean).join(', '));
    const shape = (tag, attrs, on = true) => { const e = document.createElementNS(ns, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); e.setAttribute('class', on ? 'on' : 'off'); svg.append(e); };
    shape('rect', {x: 60, y: 6, width: 120, height: 62, rx: 4});                       // the TV
    shape('rect', {x: 66, y: 76, width: 108, height: 12, rx: 6});                      // the soundbar
    if (has('SW')) shape('rect', {x: 196, y: 58, width: 28, height: 30, rx: 5}, tvSound.get(group.coordinator)?.sub !== false);
    if (has('LR')) { shape('rect', {x: 18, y: 96, width: 18, height: 22, rx: 5}); shape('rect', {x: 204, y: 96, width: 18, height: 22, rx: 5}); }
    return svg;
  }
  // Lyrics for the track a group is playing, asked for once per track.
  function lyricsOf(group) {
    const n = group.now || {}, key = [n.artist, n.title, n.album].join('|');
    if (n.kind !== 'track' || !n.title) return {key: '', state: 'none'};
    if (lyricsFor !== key) {
      lyricsFor = key; lyrics = undefined;
      call('lyrics', {artist: n.artist, title: n.title, album: n.album, duration: n.duration})
        .then(l => { if (lyricsFor === key) { lyrics = l || null; redraw(true); } }, () => { if (lyricsFor === key) { lyrics = null; redraw(true); } });
    }
    return {key, state: lyrics === undefined ? 'loading' : lyrics?.lines?.length ? 'ready' : 'none'};
  }
  // The Lyrics tab: big lines; synced ones light up as the song reaches them and scroll on
  // their own (tick), and a tap on one plays from there.
  let lyricHold = 0;
  function lyricsPane(group) {
    const box = el('div', 'lyrics');
    const {state} = lyricsOf(group);
    if (state === 'none') { box.append(el('p', 'pane-note', group.now?.kind === 'track' ? 'No lyrics for this song.' : 'Lyrics show here when a song plays.')); return box; }
    if (state === 'loading') { box.append(el('p', 'pane-note', 'Finding the lyrics…')); return box; }
    const synced = lyrics.synced && lyrics.lines.some(l => l.at !== null);
    const list = el('div', 'ly-list' + (synced ? ' synced' : ''));
    list.dataset.for = group.id;
    for (const l of lyrics.lines) {
      const text = l.text || '♪';
      if (synced && l.at !== null && group.can?.seek) {
        const b = button('ly-line press', `Play from “${text}”`, () => { send('seek', {group: group.id, position: l.at}); expect({kind: 'position', room: group.coordinator, value: l.at}); }, text);
        b.dataset.at = l.at;
        list.append(b);
      } else {
        const p = el('p', 'ly-line', text);
        if (l.at !== null) p.dataset.at = l.at;
        list.append(p);
      }
    }
    // A finger on the lyrics pauses the automatic scrolling for a few seconds.
    list.addEventListener('pointerdown', () => { lyricHold = Date.now() + 6000; });
    box.append(list, el('p', 'ly-credit', 'Lyrics from LRCLIB'));
    return box;
  }
  function transport(group, slim) {
    const can = group.can || {}, modes = group.modes || {}, playing = M.active(group);
    const row = el('div', 'transport');
    const tb = (cls, label, name, ok, fn, pressed) => {
      const b = button('t-btn press ' + cls, label, fn, icon(name));
      b.disabled = !ok;
      if (pressed !== undefined) b.setAttribute('aria-pressed', String(pressed));
      return b;
    };
    if (!slim) row.append(tb('t-shuffle', 'Shuffle', 'shuffle', can.shuffle, () => { send('modes', {group: group.id, shuffle: !modes.shuffle}); expect({kind: 'shuffle', room: group.coordinator, value: !modes.shuffle}); }, !!modes.shuffle));
    row.append(tb('', 'Previous', 'prev', can.skipBack, () => { send('previous', {group: group.id}); trackChange(group); }));
    const play = button('t-play press', playing ? 'Pause' : 'Play', () => toggle(group), icon(playing ? 'pause' : 'play'));
    play.disabled = !(can.play || can.pause);
    row.append(play);
    row.append(tb('', 'Next', 'next', can.skip, () => { send('next', {group: group.id}); trackChange(group); }));
    if (!slim) {
      const rep = modes.repeat || 'off';
      row.append(tb('t-repeat', rep === 'one' ? 'Repeat one' : 'Repeat', rep === 'one' ? 'repeatOne' : 'repeat', can.repeat, () => {
        send('modes', {group: group.id, repeat: M.nextRepeat(rep)}); expect({kind: 'repeat', room: group.coordinator, value: M.nextRepeat(rep)});
      }, rep !== 'off'));
    }
    return row;
  }

  // ---------------------------------------------------------------- panel ----
  // Things to play only; Rooms, Sound and Sleep open as sheets from Now Playing.
  function tabsNow() {
    return [['next', 'Up Next', 'queue'], ...(prefs.lyrics ? [['lyrics', 'Lyrics', 'lyrics']] : []), ['favorites', 'Favorites', 'star'], ['browse', 'Browse', 'folder'], ['search', 'Search', 'search']];
  }
  function panel(group) {
    const tabs = $('tabs'), TABS = tabsNow();
    tabs.dataset.count = String(TABS.length);
    if (!TABS.some(([id]) => id === tab)) tab = 'next';
    tabs.replaceChildren(...TABS.map(([id, label, glyph]) => {
      const t = button('tab press', label, () => { tab = id; redraw(true); }, icon(glyph), el('span', '', label));
      t.setAttribute('role', 'tab');
      t.setAttribute('aria-selected', String(tab === id));
      return t;
    }));
    const body = $('panelBody');
    body.replaceChildren();
    if (!group) return;
    if (tab === 'favorites') body.append(favorites(group));
    else if (tab === 'browse') body.append(browsePane(group));
    else if (tab === 'lyrics') body.append(lyricsPane(group));
    else if (tab === 'search') body.append(searchPane(group));
    else body.append(upNext(group));
  }
  // Up Next opens at what's playing: played tracks fold behind a button above it. A row
  // slides left to show Remove, and a long slide removes it. The slide rides on sideways
  // scrolling, because the Edge replays a touch as down and up with no moves between, and a
  // sideways swipe over anything that can't scroll turns the page.
  function upNext(group) {
    const box = el('div');
    if (group.now?.kind === 'tv' || group.now?.kind === 'linein') {
      box.append(el('div', 'section-head', el('h2', '', 'Up Next')), el('p', 'line2 idle-line', group.now.kind === 'tv' ? 'The source is the TV, which has no queue.' : 'The source is Line-In, which has no queue.'));
      return box;
    }
    // Fetched again when the track changes, so the playing row follows the music.
    const key = group.id + '|' + M.trackKey(group.now);
    if (queueFor !== group.id || (queueKey !== key && !M.loading(group))) {
      if (queueFor !== group.id) { queue = null; showPlayed = false; swipeOpen = -1; }
      queueFor = group.id; queueKey = key;
      const load = start => send('queue', {group: group.id, start, count: 100}).then(q => {
        if (queueFor !== group.id || !q) return;
        // A long queue: the page with the playing track and twenty before it.
        if (start === 0 && q.position > 0 && !(q.items || []).some(i => i.index === q.position)) return load(Math.max(0, q.position - 21));
        queue = q; redraw(true);
      }).catch(() => {});
      load(0);
    }
    const head = el('div', 'section-head', el('h2', '', 'Up Next'));
    if (queue?.total) {
      // Clearing takes a second tap, so a brushed button can't empty the queue.
      const sure = clearArmed === group.id;
      const clear = button('pill-btn press' + (sure ? ' warn' : ''), sure ? 'Tap again to clear the queue' : 'Clear the queue', () => {
        if (!sure) { clearArmed = group.id; setTimeout(() => { if (clearArmed === group.id) { clearArmed = ''; redraw(true); } }, 3000); redraw(true); return; }
        clearArmed = '';
        send('queueClear', {group: group.id});
        queue = {...queue, items: [], total: 0};
        redraw(true);
      }, el('span', '', sure ? 'Tap again to clear' : 'Clear queue'));
      head.append(clear);
    }
    box.append(head);
    if (!queue) { box.append(el('p', 'line2', 'Loading the queue…')); return box; }
    if (!queue.items?.length) { box.append(el('p', 'line2 idle-line', 'The queue is empty.')); return box; }
    const list = el('div', 'list');
    const played = queue.position > 0 ? queue.items.filter(i => i.index < queue.position) : [];
    const before = queue.items[0]?.index > 1 ? queue.items[0].index - 1 : 0;
    if (played.length || before) {
      const n = played.length + before;
      const t = button('played-toggle press', showPlayed ? 'Hide played tracks' : `Show ${n} played`, () => { showPlayed = !showPlayed; redraw(true); },
        icon('chevron'), el('span', '', showPlayed ? 'Hide played' : `${n} played`));
      t.setAttribute('aria-expanded', String(showPlayed));
      list.append(t);
    }
    for (const item of queue.items) {
      const on = item.index === queue.position, past = item.index < queue.position;
      if (past && !showPlayed) continue;
      const row = button('row-main press' + (past ? ' played' : ''), `Play ${item.title}`, () => {
        if (swipeOpen === item.index) { swipeOpen = -1; redraw(true); return; }
        send('queueJump', {group: group.id, index: item.index}); trackChange(group);
      }, art(item.art, 'thumb', 'note'), el('span', 'lines', el('span', 'line1', item.title), el('span', 'line2', el('span', 'txt', item.artist || ''))));
      row.setAttribute('aria-current', String(on));
      row.append(on && M.active(group) ? Object.assign(eq(), {className: 'eq now-eq'}) : el('span', 'dur num', M.clockText(item.duration)));
      list.append(on ? el('div', 'row q-row', row) : swipeRow(row, item, () => removeQueued(group, item)));
    }
    box.append(list);
    if (queue.total > queue.items[queue.items.length - 1].index) box.append(el('p', 'line2 idle-line', `${queue.total - queue.items[queue.items.length - 1].index} more`));
    return box;
  }
  function removeQueued(group, item) {
    send('queueRemove', {group: group.id, index: item.index});
    swipeOpen = -1;
    queue = {...queue, total: queue.total - 1, position: queue.position > item.index ? queue.position - 1 : queue.position,
      items: queue.items.filter(i => i !== item).map(i => i.index > item.index ? {...i, index: i.index - 1} : i)};
    redraw(true);
  }
  // A sideways slide on something that scrolls sideways. `settle` runs once the finger is up
  // and the scrolling has stopped. While a finger is on it, data that arrives waits, so it
  // isn't rebuilt under the finger.
  const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  function slides(track, settle) {
    let down = false, timer = 0, downs = 0;
    const done = () => { if (!down && track.isConnected) settle(); };
    const release = () => {
      if (!down) return;
      down = false; held = Math.max(0, held - 1);
      document.removeEventListener('pointerup', release, true);
      document.removeEventListener('pointercancel', release, true);
      clearTimeout(timer); timer = setTimeout(done, 60);
    };
    track.addEventListener('pointerdown', () => {
      if (down) return;
      down = true; held++;
      document.addEventListener('pointerup', release, true);
      document.addEventListener('pointercancel', release, true);
      // A down with no up (a lost touch) lets go after a while.
      const mine = ++downs;
      setTimeout(() => { if (downs === mine) release(); }, 8000);
    });
    track.addEventListener('scroll', () => { clearTimeout(timer); timer = setTimeout(done, 160); }, {passive: true});
  }
  // The cover slides sideways: let go past a third of it for the next or previous track.
  function coverSwipe(group, cover) {
    const can = group.can || {};
    const frame = el('div', 'np-art np-frame');
    if (!can.skip && !can.skipBack) { frame.append(cover); return frame; }
    const ghost = (glyph, label) => el('span', 'ghost', icon(glyph), el('span', '', label));
    const track = el('div', 'art-swipe', ghost('prev', can.skipBack ? 'Previous' : ''), cover, ghost('next', can.skip ? 'Next' : ''));
    track.setAttribute('aria-label', 'Slide the cover for the next or previous track');
    frame.append(track);
    queueMicrotask(() => { track.scrollLeft = track.clientWidth; });
    slides(track, () => {
      const w = track.clientWidth, x = track.scrollLeft;
      const go = x > w * 1.33 && can.skip ? 'next' : x < w * 0.67 && can.skipBack ? 'previous' : '';
      if (go) { send(go, {group: group.id}); trackChange(group); }
      if (Math.abs(x - w) > 1) track.scrollTo({left: w, behavior: go || calm() ? 'instant' : 'smooth'});
    });
    return frame;
  }
  // A queue row over a Remove panel as wide as the row. Let go past halfway and the row is
  // removed; past a quarter of the button it stays open on Remove; otherwise it slides back.
  function swipeRow(row, item, remove) {
    const face = el('span', 'q-del-face', icon('close'), el('span', '', 'Remove'));
    const del = button('q-del', `Remove ${item.title}`, remove, face);
    const track = el('div', 'row q-row swipe', row, del);
    const reveal = () => face.offsetWidth;
    slides(track, () => {
      const x = track.scrollLeft, w = track.clientWidth, r = Math.max(96, reveal());
      if (x > w * 0.5) { track.classList.add('gone'); return remove(); }
      const to = x > r * 0.35 ? r : 0;
      swipeOpen = to ? item.index : (swipeOpen === item.index ? -1 : swipeOpen);
      if (Math.abs(x - to) > 1) track.scrollTo({left: to, behavior: calm() ? 'instant' : 'smooth'});
    });
    if (swipeOpen === item.index) queueMicrotask(() => { track.scrollLeft = Math.max(96, reveal()); });
    else if (swipeOpen !== -1) queueMicrotask(() => { track.scrollLeft = 0; });
    return track;
  }
  function favorites(group) {
    const box = el('div');
    box.append(presetRow(group));
    box.append(el('div', 'section-head', el('h2', '', 'Sonos Favorites')));
    const grid = el('div', 'fav-grid');
    for (const f of data.favorites || []) {
      grid.append(button('fav press', `Play ${f.name} in ${M.groupName(group, rooms())}`, () => { send('favorite', {group: group.id, id: f.id}); trackChange(group); },
        art(f.art, 'art', 'star'), el('span', 'name', f.name), el('span', 'detail', [f.service, f.detail].filter(Boolean).join(' · '))));
    }
    box.append(grid);
    if (data.playlists?.length) {
      box.append(el('div', 'section-head', el('h2', '', 'Sonos Playlists')));
      const list = el('div', 'list');
      for (const p of data.playlists) list.append(button('row press', `Play ${p.name}`, () => { send('playlist', {group: group.id, id: p.id}); trackChange(group); },
        el('span', 'thumb', icon('queue')), el('span', 'lines', el('span', 'line1', p.name), el('span', 'line2', el('span', 'txt', `${p.count} tracks`)))));
      box.append(list);
    }
    return box;
  }
  // Profiles and presets the user saved, from the connector's storage.
  function savedLists() {
    if (!saved) { saved = {profiles: [], presets: []}; send('profiles', {}).then(r => { if (r) { saved = r; redraw(true); } }); }
    return saved;
  }
  async function ask(title, value) {
    try { return String(await D.keyboard.open({title, value: value || '', actionLabel: 'Save'}) || '').trim(); } catch { return ''; }
  }
  function presetRow(group) {
    const {presets} = savedLists();
    const row = el('div', 'chips presets');
    for (const p of presets) row.append(button('chip big press', `Start preset ${p.name}`, () => { send('applyPreset', {id: p.id}); toast(`Starting ${p.name}`); }, icon('rooms'), p.name));
    row.append(button('chip big press', 'Save these rooms as a preset', async () => {
      const name = await ask('Name this preset', M.groupName(group, rooms()));
      if (!name) return;
      const fav = (data.favorites || []).find(f => f.name === group.now?.title || f.name === group.now?.album);
      const r = await send('savePreset', {group: group.id, name, favorite: fav?.id || null});
      if (r) { saved = r; redraw(true); toast(`Saved ${name}`); }
    }, icon('plus'), 'Save preset'));
    return el('div', 'preset-box', el('div', 'section-head', el('h2', '', 'Presets')), row);
  }

  // Browsing what the speakers have: music library, shares, playlists, radio, favorites.
  function browsePane(group) {
    const box = el('div');
    const here = crumbs[crumbs.length - 1];
    if (listingFor !== here.id) {
      listingFor = here.id; listing = null;
      send('browse', {id: here.id, start: 0, count: 100}).then(r => { if (listingFor === here.id) { listing = r || {items: []}; redraw(true); } });
    }
    const trail = el('div', 'crumbs');
    if (crumbs.length > 1) trail.append(button('circle-btn press', 'Back', () => { crumbs.pop(); redraw(true); }, icon('back')));
    trail.append(el('h2', '', crumbs.map(c => c.title).join(' › ')));
    box.append(trail);
    if (!listing) { box.append(el('p', 'line2', 'Loading…')); return box; }
    if (!listing.items.length) { box.append(el('p', 'line2 idle-line', 'Nothing here.')); return box; }
    const list = el('div', 'list');
    for (const item of listing.items) {
      const glyph = M.browseGlyph(item);
      const thumb = item.art ? art(item.art, 'thumb', glyph) : el('span', 'thumb kind', icon(glyph));
      const text = el('span', 'lines', el('span', 'line1', item.title), el('span', 'line2', el('span', 'txt', [item.artist, item.album || item.detail].filter(Boolean).join(' · '))));
      const open = () => { if (item.container) { crumbs.push({id: item.id, title: item.title}); redraw(true); } else if (item.playable) play(item, 'now'); };
      const row = el('div', 'row browse-row', button('row-main press', item.container ? `Open ${item.title}` : `Play ${item.title}`, open, thumb, text));
      if (item.playable) row.append(button('circle-btn press', `Play ${item.title} next`, () => play(item, 'next'), icon('queue')), button('t-btn press', `Play ${item.title}`, () => play(item, 'now'), icon('play')));
      list.append(row);
    }
    box.append(list);
    if (listing.total > listing.items.length) box.append(el('p', 'line2 idle-line', `${listing.total - listing.items.length} more`));
    return box;
    function play(item, mode) {
      send('browsePlay', {group: group.id, id: item.id, mode});
      if (mode === 'next') toast(`${item.title} plays next`); else trackChange(group);
    }
  }
  // Search: a field that opens the touch keyboard, the services to search, and what they found.
  // TuneIn needs no sign-in. Spotify needs the user's sign-in, which Dashledge keeps; until
  // then its chip shows a Sign in card. A result plays through the speakers' own account.
  function searchPane(group) {
    const box = el('div', 'search-pane');
    if (!services) {
      services = [{id: 'tunein', name: 'TuneIn', linked: true}];
      send('services', {}).then(r => {
        if (!Array.isArray(r) || !r.length) return;
        // A Dashledge without music-service sign-in offers only what needs none.
        services = r.filter(x => !x.signIn || D.musicService);
        redraw(true);
        if (services.some(x => x.signIn)) checkLinked();
      }).catch(() => {});
    }
    const current = services.find(x => x.id === service) || services[0];
    if (services.length > 1) {
      const chips = el('div', 'chips');
      for (const x of services) {
        const c = button('chip press', x.name, () => { if (service === x.id) return; service = x.id; found = null; opened = []; searchError = ''; if (term && serviceReady(x)) runSearch(); redraw(true); }, el('span', '', x.name));
        c.setAttribute('aria-pressed', String(x.id === current.id));
        chips.append(c);
      }
      box.append(chips);
    }
    if (!serviceReady(current)) { box.append(signInCard(current)); return box; }
    const what = current.id === 'tunein' ? `Stations on ${current.name}` : `Songs, albums and artists on ${current.name}`;
    const field = button('search-field press', term ? `Search ${current.name} for ${term}, change it` : `Search ${current.name}`, () => askTerm(current),
      icon('search'), el('span', term ? 'term' : 'hint', term || what));
    box.append(field);
    if (searchError) { box.append(el('p', 'line2 idle-line', searchError)); return box; }
    if (opened.length) return openedPane(group, box);
    if (!term) { box.append(el('p', 'line2 idle-line', current.id === 'tunein' ? `Find a station on ${current.name} by name, city or genre.` : `Find something on ${current.name} to play in ${M.groupName(group, rooms())}.`)); return box; }
    if (searching) { box.append(el('p', 'line2', 'Searching…')); return box; }
    const sections = found?.groups || (found?.items ? [{title: '', items: found.items}] : []);
    if (!sections.some(sec => sec.items.length)) { box.append(el('p', 'line2 idle-line', `Nothing on ${current.name} for “${term}”.`)); return box; }
    for (const sec of sections) {
      if (!sec.items.length) continue;
      if (sec.title) box.append(el('div', 'section-head', el('h2', '', sec.title)));
      box.append(resultList(group, sec.items));
    }
    return box;
  }
  const serviceReady = x => !x.signIn || linked[x.id] === true;
  // Whether each sign-in service is signed in for this household.
  async function checkLinked() {
    try {
      const acct = await send('account', {});
      for (const x of services.filter(s => s.signIn)) linked[x.id] = !!(await D.musicService.linked(x.sid, {household: acct.household}));
    } catch { /* stays unknown: the card offers to sign in */ }
    redraw(true);
  }
  function signInCard(x) {
    const card = el('div', 'sign-in');
    card.append(el('h2', '', `Search ${x.name}`));
    if (linking === x.id) {
      card.append(el('p', 'line2', `Finish signing in to ${x.name} in your browser on this computer. This page updates when you’re done.`));
      return card;
    }
    card.append(el('p', 'line2', `Sign in once and search ${x.name} from here. Dashledge keeps the sign-in; songs play through your speakers’ own ${x.name}.`));
    if (linkError) card.append(el('p', 'line2 warn-text', linkError));
    card.append(button('pill-btn primary press', `Sign in to ${x.name}`, async () => {
      linkError = ''; linking = x.id; redraw(true);
      try {
        const acct = await send('account', {});
        await D.musicService.link(x.sid, {household: acct.household, device: acct.device});
        linked[x.id] = true;
        if (term) runSearch();
      } catch (e) { linkError = String(e?.message || e || 'The sign-in didn’t finish.'); }
      linking = ''; redraw(true);
    }, el('span', '', `Sign in to ${x.name}`)));
    return card;
  }
  function resultList(group, items) {
    const list = el('div', 'list');
    for (const item of items) {
      const glyph = item.kind === 'artist' ? 'artist' : item.kind === 'album' ? 'album' : item.kind === 'playlist' ? 'playlist' : item.kind === 'track' ? 'note' : item.id.startsWith('tunein:') ? 'radio' : 'folder';
      const thumb = item.art ? art(item.art, 'thumb' + (item.kind === 'artist' ? ' round' : ''), glyph) : el('span', 'thumb kind', icon(glyph));
      const text = el('span', 'lines', el('span', 'line1', item.title), el('span', 'line2', el('span', 'txt', item.detail || '')));
      const go = mode => { send('searchPlay', {group: group.id, id: item.id, mode}); if (mode === 'next') toast(`${item.title} plays next`); else trackChange(group); };
      const open = () => { opened.push({id: item.ref, title: item.title, list: null}); redraw(true); };
      const main = item.playable ? () => go('now') : item.container ? open : () => {};
      const row = el('div', 'row browse-row', button('row-main press', item.playable ? `Play ${item.title}` : `Open ${item.title}`, main, thumb, text));
      if (item.playable && item.kind && item.kind !== 'radio') row.append(button('circle-btn press', `Play ${item.title} next`, () => go('next'), icon('queue')));
      if (item.playable) row.append(button('t-btn press', `Play ${item.title}`, () => go('now'), icon('play')));
      else if (item.container) row.append(button('circle-btn press', `Open ${item.title}`, open, icon('chevron')));
      list.append(row);
    }
    return list;
  }
  // An artist or folder opened from the results, with a way back.
  function openedPane(group, box) {
    const here = opened[opened.length - 1];
    if (!here.list && !here.asked) {
      here.asked = true;
      send('open', {service, id: here.id, start: 0, count: 50}).then(r => { here.list = r || {items: []}; redraw(true); }, e => { here.list = {items: [], error: String(e?.message || e)}; redraw(true); });
    }
    box.append(el('div', 'crumbs', button('circle-btn press', 'Back', () => { opened.pop(); redraw(true); }, icon('back')), el('h2', '', here.title)));
    if (!here.list) { box.append(el('p', 'line2', 'Loading…')); return box; }
    if (here.list.error) { box.append(el('p', 'line2 idle-line', here.list.error)); return box; }
    if (!here.list.items.length) { box.append(el('p', 'line2 idle-line', 'Nothing here.')); return box; }
    box.append(resultList(group, here.list.items));
    return box;
  }
  // The shared touch keyboard, searching as you type where Dashledge shows suggestions: the
  // best matches sit beside the keys, and tapping one plays it (or opens an artist) at once.
  // The Search key shows every match in the panel.
  async function askTerm(current) {
    const rows = new Map();
    const kind = i => ({track: 'Song', album: 'Album', playlist: 'Playlist', artist: 'Artist'})[i.kind] || (i.id?.startsWith('tunein:') ? 'Station' : '');
    const suggest = D.keyboard?.suggestions === true ? async text => {
      const q = String(text || '').trim();
      if (q.length < 2) return [];
      const r = await send('search', {service: current.id, term: q, start: 0, count: current.id === 'tunein' ? 8 : 4});
      const items = (r?.groups ? r.groups.flatMap(g => g.items) : r?.items || []).filter(i => i.playable || i.container).slice(0, 8);
      rows.clear();
      for (const i of items) rows.set(String(i.id), i);
      return items.length ? items.map(i => ({id: String(i.id), title: i.title, detail: [kind(i), i.detail].filter(Boolean).join(' · ')}))
        : {items: [], note: `Nothing on ${current.name} for “${q}”`};
    } : null;
    let answer;
    try { answer = await D.keyboard.open({title: `Search ${current.name}`, value: term, actionLabel: 'Search', ...(suggest ? {suggest} : {})}); } catch { return; }
    if (!answer) return;
    const text = String(typeof answer === 'string' ? answer : answer.text || '').trim();
    const picked = typeof answer === 'object' && answer.id ? rows.get(answer.id) : null;
    if (text) term = text;
    opened = [];
    if (picked) {
      const group = current_group();
      if (picked.playable && group) { send('searchPlay', {group: group.id, id: picked.id, mode: 'now'}); trackChange(group); }
      else if (picked.container) opened = [{id: picked.ref, title: picked.title, list: null}];
      if (text) runSearch(); else redraw(true);
      return;
    }
    if (text) runSearch();
  }
  const current_group = () => current();
  function runSearch() {
    const asked = `${service}|${term}`;
    searching = asked; searchError = ''; found = null;
    redraw(true);
    send('search', {service, term, start: 0, count: service === 'tunein' ? 30 : 10}).then(r => {
      if (searching !== asked) return;
      found = r || {items: []};
    }, e => {
      if (searching !== asked) return;
      const said = String(e?.message || e || 'The search failed.');
      // The service no longer takes the sign-in: back to the Sign in card.
      if (/^Sign in to /.test(said)) { linked[service] = false; linkError = said; } else searchError = said;
    }).finally(() => { if (searching === asked) { searching = ''; redraw(true); } });
  }
  function grouping(group, inSheet) {
    const box = el('div', 'grouping');
    if (!inSheet) box.append(el('div', 'section-head', el('h2', '', `Playing in ${M.groupName(group, rooms())}`)));
    const list = el('div', 'list');
    // By name only: a row never moves when you check or uncheck it.
    const sorted = [...rooms()].sort((a, b) => a.name.localeCompare(b.name));
    for (const r of sorted) {
      const inGroup = group.rooms.includes(r.id), lead = r.id === group.coordinator;
      const check = el('span', 'check', icon('check'));
      check.setAttribute('aria-checked', String(inGroup));
      const elsewhere = !inGroup && groupOf(r.group)?.now && M.active(groupOf(r.group)) ? M.subtitle(groupOf(r.group)) : r.model;
      const pick = button('room-check press', `${inGroup ? 'Remove' : 'Add'} ${r.name}`, () => {
        if (lead && group.rooms.length === 1) return;
        const next = inGroup ? group.rooms.filter(id => id !== r.id) : [...group.rooms, r.id];
        send('group', {group: group.id, rooms: next});
        expect({kind: 'members', room: group.coordinator, value: next});
      }, check, el('span', 'lines', el('span', 'line1', r.name), el('span', 'line2', el('span', 'txt', elsewhere || ''))));
      if (lead && group.rooms.length === 1) pick.disabled = true;
      const row = el('div', 'row', pick);
      if (inGroup) row.append(volume(r, {label: `${r.name} volume`, room: true}));
      list.append(row);
    }
    box.append(list);
    return box;
  }
  function soundPane(group, part = 'sound') {
    const box = el('div');
    const room = rooms().find(r => r.id === group.coordinator);
    if (soundFor !== room?.id) {
      soundFor = room?.id; sound = null;
      send('sound', {room: room?.id}).then(s => { if (soundFor === room?.id) { sound = s; redraw(true); } });
    }
    if (!sound) { box.append(el('p', 'pane-note', 'Loading…')); return box; }
    if (part === 'sleep') return sleepPane(group, box);
    const set = (key, v) => { sound[key] = v; send('setSound', {room: room.id, [key]: v}); redraw(true); };
    const slider = (key, label) => {
      const val = el('span', 'val num', fmt(sound[key]));
      const b = bar({value: sound[key], min: -10, max: 10, label, onInput: v => { val.textContent = fmt(v); }, onCommit: v => set(key, v)});
      return el('div', 'setting', el('span', 'label', label), b, val);
    };
    const swit = (key, label, help) => {
      const s = button('switch', label, () => set(key, !sound[key]));
      s.setAttribute('role', 'switch');
      s.setAttribute('aria-checked', String(!!sound[key]));
      return el('div', 'setting', el('span', 'label', label, help ? el('small', '', help) : null), s);
    };
    box.append(el('div', 'group-box', slider('bass', 'Bass'), slider('treble', 'Treble'), swit('loudness', 'Loudness', 'Boosts bass and treble at low volume')));
    const level = (key, label) => {
      const val = el('span', 'val num', fmt(sound[key]));
      return el('div', 'setting', el('span', 'label', label), bar({value: sound[key], min: -15, max: 15, label, onInput: v => { val.textContent = fmt(v); }, onCommit: v => set(key, v)}), val);
    };
    const theater = [
      sound.night !== undefined && swit('night', 'Night Sound', 'Quieter loud moments'),
      sound.speech !== undefined && swit('speech', 'Speech Enhancement', 'Clearer dialogue'),
      sound.sub !== undefined && room?.members?.some(m => m.channels.includes('SW')) && swit('sub', 'Sub'),
      sound.subGain !== undefined && room?.members?.some(m => m.channels.includes('SW')) && level('subGain', 'Sub level'),
      sound.surround !== undefined && room?.members?.some(m => m.channels.some(c => c.startsWith('LR'))) && swit('surround', 'Surrounds'),
      sound.surroundLevel !== undefined && room?.members?.some(m => m.channels.some(c => c.startsWith('LR'))) && level('surroundLevel', 'Surround level'),
    ].filter(Boolean);
    if (theater.length) box.append(el('div', 'group-box', ...theater));
    const {profiles} = savedLists();
    const prow = el('div', 'chips');
    for (const p of profiles) prow.append(button('chip press', `Apply ${p.name}`, () => send('applyProfile', {room: room.id, id: p.id}).then(s => { if (s) { sound = s; redraw(true); toast(`${p.name} applied`); } }), p.name));
    prow.append(button('chip press', 'Save this sound as a profile', async () => {
      const name = await ask('Name this sound profile', '');
      if (!name) return;
      const r = await send('saveProfile', {room: room.id, name});
      if (r) { saved = r; redraw(true); toast(`Saved ${name}`); }
    }, '+ Save'));
    box.append(el('div', 'section-head', el('h2', '', 'Sound profiles')), prow);
    return box;
  }
  function sleepPane(group, box) {
    const chips = el('div', 'chips');
    const setSleep = m => { sound.sleep = m; send('sleep', {group: group.id, minutes: m}); redraw(true); };
    for (const [m, label] of [[null, 'Off'], [15, '15 min'], [30, '30 min'], [60, '1 hour'], [90, '90 min']]) {
      const c = button('chip press', '', () => setSleep(m), label);
      c.setAttribute('aria-pressed', String((sound.sleep ?? null) === m));
      chips.append(c);
    }
    if (sound.sleep) chips.append(button('chip press', 'Add 15 minutes', () => setSleep(sound.sleep + 15), '+15'));
    box.append(el('div', 'section-head', el('h2', '', 'Sleep timer'), sound.sleep ? el('span', 'act num', `${sound.sleep} min left`) : null), chips);
    box.append(alarmList());
    return box;
  }
  const fmt = v => (v > 0 ? '+' : '') + v;
  function alarmList() {
    const box = el('div');
    if (!alarms) { alarms = []; send('alarms', {}).then(a => { alarms = a || []; redraw(true); }); }
    box.append(el('div', 'section-head', el('h2', '', 'Alarms')));
    if (!alarms.length) { box.append(el('p', 'line2 idle-line', 'No alarms. Add them in the Sonos app.')); return box; }
    const list = el('div', 'group-box');
    for (const a of alarms) {
      const s = button('switch', `Alarm at ${a.time}`, () => { a.enabled = !a.enabled; send('setAlarm', {id: a.id, enabled: a.enabled}); redraw(true); });
      s.setAttribute('role', 'switch');
      s.setAttribute('aria-checked', String(a.enabled));
      const where = rooms().find(r => r.id === a.room)?.name || '';
      list.append(el('div', 'setting', el('span', 'label num', a.time, el('small', '', [where, M.recurrence(a.recurrence), a.program].filter(Boolean).join(' · '))), s));
    }
    box.append(list);
    return box;
  }

  // Each room's own volume, in a popover under the group's: what a Sonos controller is for.
  let roomVolFor = '';
  function roomVolumes(group) {
    const box = el('div', 'rv-pop');
    for (const id of group.rooms) {
      const r = rooms().find(x => x.id === id);
      if (r) box.append(el('div', 'rv-row', el('span', 'rv-name', r.name), volume(r, {label: `${r.name} volume`, room: true})));
    }
    return box;
  }
  document.addEventListener('pointerdown', e => {
    if (roomVolFor && !e.target.closest('.rv-pop,.rv-btn')) { roomVolFor = ''; redraw(true); }
  }, true);
  // The side panel shows or hides with a tap, kept with the placement (the Side panel setting).
  let panelPick = null;
  const panelShown = () => panelPick ?? prefs.panel !== false;
  function togglePanel() {
    panelPick = !panelShown();
    redraw(true);
    const side = $('panel');
    side.classList.remove('enter');
    if (panelPick) { void side.offsetWidth; side.classList.add('enter'); }
    D.settings?.set?.({panel: panelPick})?.catch?.(() => {});
  }
  // Rooms, Sound, and Sleep & alarms: a sheet over the panel on the Edge, from the bottom
  // elsewhere. It stays open as the music changes, and closes with ✕ or its button again.
  const POPS = {rooms: 'Rooms', sound: 'Sound', sleep: 'Sleep & alarms'};
  function openPop(id) { pop = pop === id ? null : id; redraw(true); }
  function drawPop(group) {
    const box = $('pop'), body = box.querySelector('.pop-body');
    box.hidden = !pop || !group;
    $('app').dataset.pop = pop || '';
    if (box.hidden) { box.dataset.was = ''; return; }
    const top = box.dataset.was === pop ? body.scrollTop : 0;
    // Slides in when it opens, not when it switches from one sheet to another.
    if (!box.dataset.was) { box.classList.remove('enter'); void box.offsetWidth; box.classList.add('enter'); }
    box.dataset.was = pop;
    if (pop === 'quick') {
      const g = groupOf(quickFor);
      if (!g) { pop = null; box.hidden = true; $('app').dataset.pop = ''; return; }
      box.querySelector('.pop-title').textContent = M.groupName(g, rooms());
      body.replaceChildren(quickActions(g, group));
      return;
    }
    const title = pop === 'rooms' ? `Playing in ${M.groupName(group, rooms())}` : pop === 'sound' ? `${rooms().find(r => r.id === group.coordinator)?.name || ''} sound` : POPS.sleep;
    box.querySelector('.pop-title').textContent = title;
    body.replaceChildren(pop === 'rooms' ? grouping(group, true) : soundPane(group, pop));
    body.scrollTop = top;
  }
  // A room's quick actions, from a long press on its card.
  function quickActions(g, cur) {
    const box = el('div', 'list quick');
    const name = M.groupName(g, rooms());
    const act = (glyph, label, fn) => box.append(el('div', 'row', button('row-main press', label, () => { pop = null; fn(); redraw(true); },
      el('span', 'qa-icon' + (glyph === 'chevron' ? ' go' : ''), icon(glyph)), el('span', 'lines', el('span', 'line1', label)))));
    if (g.can?.play || g.can?.pause) act(M.active(g) ? 'pause' : 'play', M.active(g) ? `Pause ${name}` : `Play ${name}`, () => toggle(g));
    if (cur && cur.id !== g.id) {
      act('plus', `Join ${M.groupName(cur, rooms())}`, () => {
        const next = [...cur.rooms, ...g.rooms.filter(id => !cur.rooms.includes(id))];
        send('group', {group: cur.id, rooms: next});
        expect({kind: 'members', room: cur.coordinator, value: next});
      });
    }
    if ((g.rooms || []).length > 1) act('output', 'Ungroup', () => {
      send('group', {group: g.id, rooms: [g.coordinator]});
      expect({kind: 'members', room: g.coordinator, value: [g.coordinator]});
    });
    if (!cur || cur.id !== g.id) act('chevron', `Control ${name}`, () => {
      selected = g.coordinator;
      if (prefs.room !== g.coordinator) D.settings?.set?.({room: g.coordinator})?.catch?.(() => {});
    });
    return box;
  }
  // A sheet of room cards, for sizes without the rooms column.
  function openRooms() {
    if (size === 'edge' || size === 'wide') { tab = 'rooms'; redraw(true); return; }
    sheet?.remove();
    const list = el('div', 'room-list scroller');
    for (const g of groups()) list.append(card(g));
    const s = el('div', 'sheet', el('span', 'grabber'), list);
    sheet = el('div', 'sheet-scrim', s);
    sheet.addEventListener('click', e => { if (e.target === sheet) { sheet.remove(); sheet = null; } });
    document.body.append(sheet);
  }

  // ----------------------------------------------------------------- draw ----
  function measure() {
    const s = parseFloat(getComputedStyle(root).getPropertyValue('--dl-scale')) || 1;
    const w = innerWidth / s, h = innerHeight / s;
    size = w >= 1500 ? 'edge' : w >= 1000 && h >= 400 ? 'wide' : h >= 400 && w >= 520 ? 'pane' : w >= 520 ? 'strip' : 'tiny';
    $('app').dataset.size = size;
    if (panelPick !== null && prefs.panel === panelPick) panelPick = null;   // saved: the setting leads again
    $('app').dataset.panel = panelShown() ? 'on' : 'off';
  }
  function redraw(force) {
    if (held && !force) return;
    if (held) return;
    measure();
    const loading = !data && !error;
    $('loading').hidden = !loading;
    const empty = data && !(data.rooms || []).length;
    $('failed').hidden = !((error && !data) || empty);
    $('app').hidden = !data || empty;
    if ((error && !data) || empty) { $('failedText').textContent = data?.error || error || 'Still looking for your Sonos speakers.'; return; }
    if (!data) return;
    $('homeTitle').textContent = D.displayName?.() || 'Home';
    const g = current();
    watch(g);
    const accent = accentOf(g);
    if (accent) $('app').style.setProperty('--so-accent', accent); else $('app').style.removeProperty('--so-accent');
    const list = $('roomList'), top = list.scrollTop;
    list.replaceChildren(...railGroups().map(x => card(x)));
    list.scrollTop = top;
    nowPlaying(g);
    if (size === 'edge') { const pt = $('panelBody').scrollTop; panel(g); $('panelBody').scrollTop = pt; }
    drawPop(g);
    const tiny = $('tinyCard');
    if (size === 'tiny' && g) { const c = card(g, 'card tiny-card'); c.id = 'tinyCard'; tiny.replaceWith(c); }
    tick();
  }
  // A tap on the StandBy clock brings the controls back for another 10 minutes.
  $('standby').addEventListener('pointerdown', e => { e.preventDefault(); lastPlaying = Date.now(); tick(); });
  // Once a second: positions, times and rings of what's playing, without rebuilding anything.
  function tick() {
    const now = Date.now();
    if ((data?.groups || []).some(M.active)) lastPlaying = now;
    const idle = prefs.standby && data && now - lastPlaying > 10 * 60_000;
    $('standby').hidden = !idle;
    if (idle) { const d = new Date(now); $('standbyTime').textContent = d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}).replace(/\s?[AP]M$/i, ''); }
    lyricTick(now);
    for (const g of data?.groups || []) {
      const n = g.now;
      if (!n || !(n.duration > 0)) continue;
      const pos = M.position(n, now);
      for (const c of document.querySelectorAll(`[data-ring-for="${g.id}"]`)) c.setAttribute('stroke-dashoffset', String(ringOffset(g, now)));
      if (held) continue;
      for (const e of document.querySelectorAll(`[data-elapsed="${g.id}"]`)) e.textContent = M.clockText(pos);
      for (const e of document.querySelectorAll(`[data-remain="${g.id}"]`)) e.textContent = '-' + M.clockText(n.duration - pos);
      for (const b of document.querySelectorAll(`.bar[data-track="${g.id}"]`)) b.set?.(Math.round(pos / 1000));
    }
  }
  setInterval(tick, 1000);
  // The synced line lights up as the song reaches it, and the list scrolls to keep it a third
  // of the way down, unless a finger was just on the lyrics. Four times a second while shown.
  function lyricTick(now = Date.now()) {
    const list = document.querySelector('.ly-list.synced');
    if (!list) return;
    const g = (data?.groups || []).find(x => x.id === list.dataset.for);
    if (!g?.now) return;
    const at = M.position(g.now, now);
    let current = null;
    for (const line of list.querySelectorAll('[data-at]')) { if (Number(line.dataset.at) <= at) current = line; else break; }
    if (current?.getAttribute('aria-current') === 'true') return;
    for (const line of list.querySelectorAll('[aria-current="true"]')) line.setAttribute('aria-current', 'false');
    for (const line of list.querySelectorAll('.past')) line.classList.remove('past');
    if (!current) return;
    current.setAttribute('aria-current', 'true');
    for (let e = current.previousElementSibling; e; e = e.previousElementSibling) e.classList.add('past');
    if (Date.now() < lyricHold) return;
    const body = list.closest('.scroller');
    if (body) body.scrollTo({top: Math.max(0, current.offsetTop - body.offsetTop - body.clientHeight / 3),
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'});
  }
  setInterval(() => lyricTick(), 250);
  addEventListener('resize', () => redraw(true));

  function applyTheme() {
    const want = prefs.appearance || 'auto';
    root.dataset.mode = want === 'auto' ? (theme?.mode === 'light' ? 'light' : 'dark') : want;
  }

  // ------------------------------------------------------------------ SDK ----
  D.subscribe(state => {
    theme = state.theme || null;
    prefs = state.settings || {};
    applyTheme();
    redraw(true);
  });
  D.onData(({data: next, error: err}) => {
    error = err || null;
    if (next) {
      pending = M.overlay(next, pending, Date.now());
      data = next;
      if (D.settings?.offer) {
        D.settings.offer('room', (data.groups || []).map(g => ({value: g.coordinator, label: M.groupName(g, data.rooms || [])}))).catch?.(() => {});
        if (data.households) D.settings.offer('system', data.households.map((h, i) => ({value: h.id.replace(/[^\w.:@/-]/g, '').slice(0, 128), label: `System ${i + 1} (${h.rooms} speakers)`}))).catch?.(() => {});
      }
      const wanted = prefs.system && (data.households || []).find(h => h.id.startsWith(prefs.system));
      if (wanted && wanted.id !== data.household) call('household', {id: wanted.id}).catch(() => {});
    }
    redraw();
  });
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-settings],[data-retry]');
    if (!t) return;
    if (t.hasAttribute('data-settings')) D.settings?.open?.().catch?.(() => {});
    else send('refresh', {});
  });
  $('gearBtn').append(icon('gear'));
  document.querySelector('[data-close-pop]').append(icon('close'));
  document.querySelector('[data-close-pop]').addEventListener('click', () => { pop = null; redraw(true); });
  // A long press ends when the finger lifts or the rail scrolls.
  const letGo = () => {
    clearTimeout(pressTimer);
    if (pressHeld) { pressHeld = false; held = Math.max(0, held - 1); setTimeout(() => redraw(true), 0); }
  };
  for (const t of ['pointerup', 'pointercancel']) document.addEventListener(t, letGo, true);
  $('roomList').addEventListener('scroll', () => { clearTimeout(pressTimer); pressAt = 0; document.querySelector('.card.holding')?.classList.remove('holding'); }, {passive: true});
  // Drag a sheet's header down to close it. On the Edge only the down and the up arrive, so
  // where the finger lifts decides; with a mouse the sheet follows along.
  {
    const head = document.querySelector('.pop-head'), box = $('pop');
    let from = null;
    head.addEventListener('pointerdown', e => { if (from === null) { from = e.clientY; held++; } });
    document.addEventListener('pointermove', e => {
      if (from === null) return;
      const dy = Math.max(0, e.clientY - from);
      box.style.transform = dy > 4 ? `translateY(${dy}px)` : '';
    });
    const end = close => e => {
      if (from === null) return;
      const dy = e.clientY - from;
      from = null; held = Math.max(0, held - 1);
      box.style.transform = '';
      if (close && dy > 72 * (parseFloat(getComputedStyle($('app')).getPropertyValue('--s')) || 1)) pop = null;
      redraw(true);
    };
    document.addEventListener('pointerup', end(true), true);
    document.addEventListener('pointercancel', end(false), true);
  }
})();
