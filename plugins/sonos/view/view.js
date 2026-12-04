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
  let selected = '', tab = 'next', held = 0, drawnKey = '', sheet = null;
  const pictures = new Map(), tints = new Map(), backdrops = new Map(), asked = new Set();
  let queue = null, queueFor = '', sound = null, soundFor = '';

  const rooms = () => data?.rooms || [];
  const groups = () => M.orderGroups(data?.groups || [], rooms());
  const groupOf = id => id ? (data?.groups || []).find(g => g.id === id || g.coordinator === id) : undefined;
  function current() {
    const want = selected || prefs.room;
    const music = g => M.active(g) && g.now && g.now.kind !== 'tv' && g.now.kind !== 'linein';
    return groupOf(want) || groups().find(music) || groups().find(M.active) || groups().find(g => g.now) || groups()[0] || null;
  }

  // ------------------------------------------------------------------ art ----
  // Each picture is fetched once; its tint and blurred backdrop are made once from it.
  function picture(path) {
    if (!path) return '';
    if (pictures.has(path)) return pictures.get(path);
    if (!asked.has(path)) {
      asked.add(path);
      D.image(path, {keepUntil: Date.now() + 7 * 864e5}).then(url => {
        pictures.set(path, url);
        const img = new Image();
        img.onload = () => { study(path, img); redraw(true); };
        img.src = url;
      }).catch(() => {});
    }
    return '';
  }
  function study(path, img) {
    try {
      const c = document.createElement('canvas'), x = c.getContext('2d', {willReadFrequently: true});
      c.width = c.height = 16;
      x.drawImage(img, 0, 0, 16, 16);
      const px = x.getImageData(0, 0, 16, 16).data;
      let r = 0, g = 0, b = 0, w = 0;
      for (let i = 0; i < px.length; i += 4) {
        const max = Math.max(px[i], px[i + 1], px[i + 2]), min = Math.min(px[i], px[i + 1], px[i + 2]);
        const weight = 1 + (max - min) / 32;
        r += px[i] * weight; g += px[i + 1] * weight; b += px[i + 2] * weight; w += weight;
      }
      tints.set(path, hsl(r / w, g / w, b / w));
      const big = document.createElement('canvas'), y = big.getContext('2d');
      big.width = big.height = 96;
      y.filter = 'blur(9px) saturate(1.3)';
      y.drawImage(img, -16, -16, 128, 128);
      backdrops.set(path, big.toDataURL('image/jpeg', .8));
    } catch { /* a picture we can't read keeps the neutral card */ }
  }
  // The dominant hue, darkened (or lightened) so white (or black) type always reads on it.
  function hsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    let h = 0, s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
    if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return {h: Math.round(h * 60 + 360) % 360, s: Math.min(s, .55)};
  }
  function tintOf(group) {
    const t = tints.get(M.artPath(group?.now?.art));
    if (!t) return '';
    return root.dataset.mode === 'light' ? `hsl(${t.h} ${Math.round(t.s * 70)}% 86%)` : `hsl(${t.h} ${Math.round(t.s * 70)}% 24%)`;
  }

  // ---------------------------------------------------------------- sends ----
  function toast(text) {
    const t = el('div', 'toast', text);
    document.body.append(t);
    setTimeout(() => t.remove(), 2600);
  }
  async function send(name, args) {
    try { return await D.command(name, args); } catch (e) { toast(String(e?.message || e)); return null; }
  }
  // The screen moves at once; the next push from the players corrects it.
  function patchGroup(id, patch) {
    const g = groupOf(id);
    if (g) Object.assign(g, patch);
    redraw(true);
  }

  // --------------------------------------------------------------- pieces ----
  function art(path, cls, fallback) {
    const box = el('span', cls);
    const url = picture(M.artPath(path));
    if (url) { const img = el('img'); img.alt = ''; img.src = url; box.append(img); }
    else box.append(icon(fallback));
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
    if (!n || group.state === 'idle' && !n.title) {
      one.textContent = 'Nothing playing';
      two.classList.add('idle-line');
      two.append(el('span', 'txt', 'Choose something from Favorites'));
      return [one, two];
    }
    if (n.kind === 'tv') { one.textContent = 'TV'; two.append(el('span', 'txt', 'From the TV’s input')); return [one, two]; }
    if (n.kind === 'linein') { one.textContent = n.title || 'Line-In'; two.append(el('span', 'txt', n.source || '')); return [one, two]; }
    one.textContent = n.title || n.source || '';
    if (n.source) two.append(sourceBadge(n.source));
    two.append(el('span', 'txt', n.artist || n.source || ''));
    if (big && n.album && n.album !== n.artist) two.append(el('span', 'album', n.album));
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
      if (cls === 'fg') { c.setAttribute('stroke-dasharray', String(C)); c.dataset.ringFor = group.id; }
      svg.append(c);
    }
    b.append(svg, icon(playing ? 'pause' : 'play'));
    return b;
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
    const send = M.throttle(v => room ? sendCmd('roomVolume', {room: target.id, volume: v}) : sendCmd('volume', {group: target.id, volume: v}));
    const m = button('mute press', muted ? 'Unmute' : 'Mute', () => {
      target.muted = !muted;
      sendCmd('mute', room ? {room: target.id, muted: !muted} : {group: target.id, muted: !muted});
      redraw(true);
    }, icon(muted ? 'muted' : 'speaker'));
    m.setAttribute('aria-pressed', String(muted));
    row.append(m, bar({value: target.volume ?? 0, label, muted,
      onInput: v => { val.textContent = String(v); target.volume = v; send(v); },
      onCommit: v => { target.volume = v; }}), val);
    return row;
  }
  function sendCmd(name, args) { return send(name, args); }

  function toggle(group) {
    const playing = M.active(group);
    if (playing) { if (group.now) { group.now.position = M.position(group.now, Date.now()); group.now.playing = false; } }
    else if (group.now) { group.now.at = Date.now(); group.now.playing = true; }
    patchGroup(group.id, {state: playing ? 'paused' : 'playing'});
    send(playing ? 'pause' : 'play', {group: group.id});
  }

  // ---------------------------------------------------------------- rooms ----
  function names(group, max = 3) {
    const box = el('div', 'card-names');
    const list = (group.rooms || []).map(id => rooms().find(r => r.id === id)?.name).filter(Boolean);
    const first = rooms().find(r => r.id === group.coordinator)?.name;
    const ordered = first ? [first, ...list.filter(n => n !== first)] : list;
    for (const n of ordered.slice(0, ordered.length > max ? max - 1 : max)) box.append(el('span', '', n));
    if (ordered.length > max) box.append(el('span', 'more', `+ ${ordered.length - max + 1} more`));
    return box;
  }
  function card(group, cls = 'card press') {
    const c = el('div', cls);
    c.tabIndex = 0;
    c.setAttribute('role', 'button');
    const on = group.id === current()?.id;
    c.setAttribute('aria-current', String(on));
    if (on) { const t = tintOf(group); if (t) c.style.setProperty('--card-tint', t); }
    c.addEventListener('click', () => { selected = group.id; sheet?.remove(); sheet = null; redraw(true); });
    c.append(names(group));
    if (M.active(group)) c.append(eq());
    const out = el('span', 'out', icon('output'));
    if ((group.rooms || []).length > 1) out.append(el('b', 'num', String(group.rooms.length)));
    out.setAttribute('aria-label', `${(group.rooms || []).length} rooms`);
    const thumb = group.now?.art ? art(group.now.art, 'thumb', kindIcon(group)) : el('span', 'thumb', icon(kindIcon(group)));
    const row = el('div', 'card-row', thumb, el('div', 'lines', ...lines(group)), out);
    if (group.can?.play || group.can?.pause) row.append(ring(group));
    c.append(row, volume(group, {label: `${M.groupName(group, rooms())} volume`}));
    return c;
  }

  // ---------------------------------------------------------- now playing ----
  function nowPlaying(group) {
    const np = $('np');
    np.replaceChildren();
    np.style.removeProperty('--np-tint');
    if (!group) { np.append(el('p', 'np-empty', 'No rooms yet')); return; }
    const path = M.artPath(group.now?.art);
    const tint = tintOf(group);
    if (tint) np.style.setProperty('--np-tint', tint);
    const back = el('div', 'np-backdrop');
    if (backdrops.get(path)) back.style.backgroundImage = `url("${backdrops.get(path)}")`;
    else back.hidden = true;
    const n = group.now || {};
    const roomsPill = button('pill press', 'Rooms', () => openRooms(group), icon('output'), el('span', '', M.groupName(group, rooms())), icon('chevron'));
    const top = el('div', 'np-top', roomsPill);
    const st = M.stateText(group);
    if (st) top.append(el('span', 'np-state', st));
    const [title, sub] = lines(group, true);
    const head = el('div', 'np-head', top, title, sub);

    const rest = el('div', 'np-rest');
    if (group.can?.seek && n.duration > 0) {
      const pos = M.position(n, Date.now());
      const a = el('span', 'num', M.clockText(pos)), b = el('span', 'num', '-' + M.clockText(n.duration - pos));
      a.dataset.elapsed = group.id; b.dataset.remain = group.id;
      const scrub = bar({value: Math.round(pos / 1000), max: Math.round(n.duration / 1000), label: 'Position', track: group.id,
        onInput: v => { a.textContent = M.clockText(v * 1000); b.textContent = '-' + M.clockText(n.duration - v * 1000); },
        onCommit: v => { n.position = v * 1000; n.at = Date.now(); send('seek', {group: group.id, position: v * 1000}); }});
      rest.append(el('div', 'scrub', scrub, el('div', 'times', a, b)));
    }
    if (n.kind === 'tv') rest.append(tvControls(group));
    else rest.append(transport(group));
    const tools = el('div', 'np-tools',
      button('circle-btn press', 'Up next', () => { tab = 'next'; redraw(true); }, icon('queue')),
      button('circle-btn press', 'Sleep timer', () => { tab = 'sound'; redraw(true); }, icon('moon')));
    const vrow = volume(group, {label: `${M.groupName(group, rooms())} volume`});
    rest.append(el('div', 'np-vol-row', vrow));
    rest.append(tools);
    const side = el('div', 'strip-side', transport(group, true), volume(group, {label: 'Volume'}));
    np.append(back, art(n.art, 'np-art', kindIcon(group)), el('div', 'np-meta', head, rest), side);
  }
  // On TV, the app's Now Playing offers Night Sound and Speech Enhancement instead of transport.
  function tvControls(group) {
    const room = rooms().find(r => r.id === group.coordinator) || {};
    const row = el('div', 'chips tv-chips');
    for (const [key, label, glyph] of [['night', 'Night Sound', 'moon'], ['speech', 'Speech Enhancement', 'speaker']]) {
      const on = !!room[key];
      const c = button('chip big press', '', () => { room[key] = !on; send('setSound', {room: room.id, [key]: !on}); redraw(true); }, icon(glyph), label);
      c.setAttribute('aria-pressed', String(on));
      row.append(c);
    }
    return row;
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
    if (!slim) row.append(tb('t-shuffle', 'Shuffle', 'shuffle', can.shuffle, () => { modes.shuffle = !modes.shuffle; send('modes', {group: group.id, shuffle: modes.shuffle}); redraw(true); }, !!modes.shuffle));
    row.append(tb('', 'Previous', 'prev', can.skipBack, () => send('previous', {group: group.id})));
    const play = button('t-play press', playing ? 'Pause' : 'Play', () => toggle(group), icon(playing ? 'pause' : 'play'));
    play.disabled = !(can.play || can.pause);
    row.append(play);
    row.append(tb('', 'Next', 'next', can.skip, () => send('next', {group: group.id})));
    if (!slim) {
      const rep = modes.repeat || 'off';
      row.append(tb('t-repeat', rep === 'one' ? 'Repeat one' : 'Repeat', rep === 'one' ? 'repeatOne' : 'repeat', can.repeat, () => {
        modes.repeat = M.nextRepeat(rep); send('modes', {group: group.id, repeat: modes.repeat}); redraw(true);
      }, rep !== 'off'));
    }
    return row;
  }

  // ---------------------------------------------------------------- panel ----
  const TABS = [['next', 'Up Next'], ['favorites', 'Favorites'], ['rooms', 'Rooms'], ['sound', 'Sound']];
  function panel(group) {
    const tabs = $('tabs');
    tabs.replaceChildren(...TABS.map(([id, label]) => {
      const t = button('tab press', '', () => { tab = id; redraw(true); }, label);
      t.setAttribute('role', 'tab');
      t.setAttribute('aria-selected', String(tab === id));
      return t;
    }));
    const body = $('panelBody');
    body.replaceChildren();
    if (!group) return;
    if (tab === 'favorites') body.append(favorites(group));
    else if (tab === 'rooms') body.append(grouping(group));
    else if (tab === 'sound') body.append(soundPane(group));
    else body.append(upNext(group));
  }
  function upNext(group) {
    const box = el('div');
    if (group.now?.kind === 'tv' || group.now?.kind === 'linein') {
      box.append(el('div', 'section-head', el('h2', '', 'Up Next')), el('p', 'line2 idle-line', group.now.kind === 'tv' ? 'The TV is playing, so there’s no queue.' : 'Line-In is playing, so there’s no queue.'));
      return box;
    }
    if (queueFor !== group.id) {
      queueFor = group.id; queue = null;
      send('queue', {group: group.id, start: 0, count: 100}).then(q => { if (queueFor === group.id) { queue = q; redraw(true); } });
    }
    const head = el('div', 'section-head', el('h2', '', 'Up Next'));
    if (queue?.total) head.append(button('act press', '', () => send('queueClear', {group: group.id}), 'Clear'));
    box.append(head);
    if (!queue) { box.append(el('p', 'line2', 'Loading the queue…')); return box; }
    if (!queue.items?.length) { box.append(el('p', 'line2 idle-line', group.now?.kind === 'tv' ? 'The TV is playing; there’s no queue.' : 'The queue is empty.')); return box; }
    const list = el('div', 'list');
    for (const item of queue.items) {
      const on = item.index === queue.position;
      const row = button('row press' + (item.index < queue.position ? ' played' : ''), `Play ${item.title}`, () => send('queueJump', {group: group.id, index: item.index}),
        art(item.art, 'thumb', 'note'), el('span', 'lines', el('span', 'line1', item.title), el('span', 'line2', el('span', 'txt', item.artist || ''))));
      row.setAttribute('aria-current', String(on));
      row.append(on && M.active(group) ? Object.assign(eq(), {className: 'eq now-eq'}) : el('span', 'dur num', M.clockText(item.duration)));
      list.append(row);
    }
    box.append(list);
    if (queue.total > queue.items.length) box.append(el('p', 'line2 idle-line', `${queue.total - queue.items.length} more`));
    return box;
  }
  function favorites(group) {
    const box = el('div');
    box.append(el('div', 'section-head', el('h2', '', 'Sonos Favorites')));
    const grid = el('div', 'fav-grid');
    for (const f of data.favorites || []) {
      grid.append(button('fav press', `Play ${f.name} in ${M.groupName(group, rooms())}`, () => { send('favorite', {group: group.id, id: f.id}); toast(`Playing ${f.name}`); },
        art(f.art, 'art', 'star'), el('span', 'name', f.name), el('span', 'detail', [f.service, f.detail].filter(Boolean).join(' · '))));
    }
    box.append(grid);
    if (data.playlists?.length) {
      box.append(el('div', 'section-head', el('h2', '', 'Sonos Playlists')));
      const list = el('div', 'list');
      for (const p of data.playlists) list.append(button('row press', `Play ${p.name}`, () => send('playlist', {group: group.id, id: p.id}),
        el('span', 'thumb', icon('queue')), el('span', 'lines', el('span', 'line1', p.name), el('span', 'line2', el('span', 'txt', `${p.count} tracks`)))));
      box.append(list);
    }
    return box;
  }
  function grouping(group) {
    const box = el('div', 'grouping');
    box.append(el('div', 'section-head', el('h2', '', `Playing in ${M.groupName(group, rooms())}`)));
    const list = el('div', 'list');
    const sorted = [...rooms()].sort((a, b) => (group.rooms.includes(b.id) - group.rooms.includes(a.id)) || a.name.localeCompare(b.name));
    for (const r of sorted) {
      const inGroup = group.rooms.includes(r.id), lead = r.id === group.coordinator;
      const check = el('span', 'check', icon('check'));
      check.setAttribute('aria-checked', String(inGroup));
      const elsewhere = !inGroup && groupOf(r.group)?.now && M.active(groupOf(r.group)) ? M.subtitle(groupOf(r.group)) : r.model;
      const pick = button('room-check press', `${inGroup ? 'Remove' : 'Add'} ${r.name}`, () => {
        if (lead && group.rooms.length === 1) return;
        const next = inGroup ? group.rooms.filter(id => id !== r.id) : [...group.rooms, r.id];
        send('group', {group: group.id, rooms: next});
        group.rooms = next; r.group = inGroup ? '' : group.id;
        redraw(true);
      }, check, el('span', 'lines', el('span', 'line1', r.name), el('span', 'line2', el('span', 'txt', elsewhere || ''))));
      if (lead && group.rooms.length === 1) pick.disabled = true;
      const row = el('div', 'row', pick);
      if (inGroup) row.append(volume(r, {label: `${r.name} volume`, room: true}));
      list.append(row);
    }
    box.append(list);
    return box;
  }
  function soundPane(group) {
    const box = el('div');
    const room = rooms().find(r => r.id === group.coordinator);
    if (soundFor !== room?.id) {
      soundFor = room?.id; sound = null;
      send('sound', {room: room?.id}).then(s => { if (soundFor === room?.id) { sound = s; redraw(true); } });
    }
    box.append(el('div', 'section-head', el('h2', '', `${room?.name || ''} sound`)));
    if (!sound) { box.append(el('p', 'line2', 'Loading…')); return box; }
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
    if (room?.ht) box.append(el('div', 'group-box', swit('night', 'Night Sound', 'Quieter loud moments'), swit('speech', 'Speech Enhancement', 'Clearer dialogue')));
    const chips = el('div', 'chips');
    for (const [m, label] of [[null, 'Off'], [15, '15 min'], [30, '30 min'], [60, '1 hour'], [90, '90 min']]) {
      const c = button('chip press', '', () => { sound.sleep = m; send('sleep', {group: group.id, minutes: m}); redraw(true); }, label);
      c.setAttribute('aria-pressed', String((sound.sleep ?? null) === m));
      chips.append(c);
    }
    box.append(el('div', 'section-head', el('h2', '', 'Sleep timer')), chips);
    return box;
  }
  const fmt = v => (v > 0 ? '+' : '') + v;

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
  }
  function redraw(force) {
    if (held && !force) return;
    if (held) return;
    measure();
    const loading = !data && !error;
    $('loading').hidden = !loading;
    $('failed').hidden = !(error && !data);
    $('app').hidden = !data;
    if (error && !data) { $('failedText').textContent = error; return; }
    if (!data) return;
    $('homeTitle').textContent = D.displayName?.() || 'Home';
    const g = current();
    const list = $('roomList'), top = list.scrollTop;
    list.replaceChildren(...groups().map(x => card(x)));
    list.scrollTop = top;
    nowPlaying(g);
    if (size === 'edge') { const pt = $('panelBody').scrollTop; panel(g); $('panelBody').scrollTop = pt; }
    const tiny = $('tinyCard');
    if (size === 'tiny' && g) { const c = card(g, 'card tiny-card'); c.id = 'tinyCard'; tiny.replaceWith(c); }
    tick();
  }
  // Once a second: positions, times and rings of what's playing, without rebuilding anything.
  function tick() {
    const now = Date.now();
    for (const g of data?.groups || []) {
      const n = g.now;
      if (!n || !(n.duration > 0)) continue;
      const pos = M.position(n, now), frac = Math.min(1, pos / n.duration);
      for (const c of document.querySelectorAll(`[data-ring-for="${g.id}"]`)) c.setAttribute('stroke-dashoffset', String(2 * Math.PI * 22.5 * (1 - frac)));
      if (held) continue;
      for (const e of document.querySelectorAll(`[data-elapsed="${g.id}"]`)) e.textContent = M.clockText(pos);
      for (const e of document.querySelectorAll(`[data-remain="${g.id}"]`)) e.textContent = '-' + M.clockText(n.duration - pos);
      for (const b of document.querySelectorAll(`.bar[data-track="${g.id}"]`)) b.set?.(Math.round(pos / 1000));
    }
  }
  setInterval(tick, 1000);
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
      data = next;
      if (D.settings?.offer) D.settings.offer('room', (data.groups || []).map(g => ({value: g.coordinator, label: M.groupName(g, data.rooms || [])}))).catch?.(() => {});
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
})();
