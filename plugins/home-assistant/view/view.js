// Home Assistant view. The connector emits {status, error, server, areas, catalog, entities,
// history}; this draws the placement's chosen entities as Home Assistant's tile cards or its
// entities card, offers the catalog to the settings editor, and sends service calls from taps.
// Every call is a touch command: Dashledge forwards it only on screen right after a tap.
(function () {
  const D = window.Dashledge, M = window.HassModel, I = window.HassIcons;
  const $ = id => document.getElementById(id);
  const main = $('main'), board = $('board');
  const NS = 'http://www.w3.org/2000/svg';
  const WATCH_EVERY = 60 * 1000, PENDING_FOR = 6000;

  let prefs = M.settings({}), data = null, stopped = '', offered = '', watchedKey = '';
  let dialogId = null, confirming = null, dragging = 0, toastTimer = null;
  const pending = new Map(); // entity → {at, state}: a tap waiting for Home Assistant to answer
  const targets = new Map(); // climate entity → {value, at}: the target last sent, until it's reported
  let drawn = '';

  // Reference pixels per CSS pixel. --dl-scale is var(--px-scale, 1), which a computed style
  // returns unresolved, so read --px-scale itself.
  const scaleOf = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1;

  // --- small builders -----------------------------------------------------------------
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function icon(name) {
    const svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', I[name] || I.eye);
    svg.append(path);
    return svg;
  }
  const has = name => !!I[name];
  function button(cls, label, onTap, content) {
    const b = el('button', cls);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    if (content) b.append(content);
    b.addEventListener('click', event => { event.stopPropagation(); onTap(event); });
    return b;
  }
  function disc(e) {
    const d = el('span', 'disc');
    d.append(icon(M.icon(e, has)));
    return d;
  }
  function paint(node, e) {
    const c = M.color(e);
    node.dataset.color = c.token || '';
    node.style.setProperty('--tile', c.rgb ? 'rgb(' + c.rgb.join(',') + ')' : '');
    if (!c.rgb) node.style.removeProperty('--tile');
  }
  for (const [id, name] of [['gearPath', 'cog'], ['emptyPath', 'lightbulb-group'], ['refusedPath', 'lock-alert'], ['unavailablePath', 'alert-circle'], ['closePath', 'close']])
    $(id).setAttribute('d', I[name]);

  // --- talking to the connector -------------------------------------------------------
  function toast(text) {
    let node = $('toast');
    if (!node) { node = el('p', 'dialog-note'); node.id = 'toast'; node.setAttribute('role', 'status'); node.style.cssText = 'position:absolute;left:0;right:0;bottom:calc(12px*var(--s));z-index:6'; main.append(node); }
    node.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { node.textContent = ''; }, 5000);
  }
  async function call(entity, service, extra) {
    pending.set(entity, {at: Date.now(), state: data?.entities?.[entity]?.state});
    draw();
    try {
      await D.command('call', {entity, service, data: extra || {}});
    } catch (error) {
      pending.delete(entity);
      const text = String(error?.message || error);
      if (dialogId) $('dialogNote').textContent = text; else toast(text);
      draw();
    }
  }
  function tap(e) {
    const action = M.tapAction(e);
    if (!action) return openDialog(e.id);
    if (action.confirm) return openConfirm(e.id, action.service);
    call(e.id, action.service);
  }
  function watch(force) {
    const ids = M.chosen(prefs, data);
    const key = ids.join(',');
    if (!ids.length || (!force && key === watchedKey)) return;
    watchedKey = key;
    D.command('watch', {ids}).catch(() => {});
  }
  function offer() {
    if (!data?.catalog || !D.settings?.offer) return;
    const list = M.offers(data.catalog, data.areas);
    const key = JSON.stringify(list);
    if (key === offered) return;
    offered = key;
    D.settings.offer('entities', list).catch(() => {});
  }

  // --- sliders ------------------------------------------------------------------------
  // A flat bar the finger drags; the service call goes out once, when it's let go.
  function slider({value, label, name, commit}) {
    const s = el('div', 'slider'), fill = el('span', 'fill'), text = el('span', 'label');
    s.setAttribute('role', 'slider');
    s.setAttribute('aria-label', name);
    s.setAttribute('aria-valuemin', '0');
    s.setAttribute('aria-valuemax', '100');
    s.tabIndex = 0;
    s.append(fill, text);
    let current = value;
    const show = v => {
      current = Math.max(0, Math.min(100, Math.round(v)));
      fill.style.width = current + '%';
      s.toggleAttribute('data-empty', current === 0);
      text.textContent = label(current);
      s.setAttribute('aria-valuenow', String(current));
    };
    show(value);
    const at = event => { const r = s.getBoundingClientRect(); return (event.clientX - r.left) / r.width * 100; };
    s.addEventListener('pointerdown', event => { event.stopPropagation(); dragging++; s.setPointerCapture?.(event.pointerId); show(at(event)); });
    s.addEventListener('pointermove', event => { if (s.hasPointerCapture?.(event.pointerId)) show(at(event)); });
    const end = event => { if (!s.hasPointerCapture?.(event.pointerId)) return; s.releasePointerCapture(event.pointerId); dragging = Math.max(0, dragging - 1); commit(current); };
    s.addEventListener('pointerup', end);
    s.addEventListener('pointercancel', event => { if (s.hasPointerCapture?.(event.pointerId)) { s.releasePointerCapture(event.pointerId); dragging = Math.max(0, dragging - 1); draw(); } });
    s.addEventListener('click', event => event.stopPropagation());
    s.addEventListener('keydown', event => {
      const step = {ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5}[event.key];
      if (!step) return;
      event.preventDefault();
      show(current + step);
      commit(current);
    });
    return s;
  }
  const lightSlider = e => slider({value: M.brightness(e), name: 'Brightness', label: v => v ? v + '%' : 'Off',
    commit: v => v ? call(e.id, 'turn_on', {brightness_pct: v}) : call(e.id, 'turn_off')});
  const fanSlider = e => slider({value: e.state === 'on' ? Number(e.attributes.percentage) || 0 : 0, name: 'Speed', label: v => v ? v + '%' : 'Off',
    commit: v => call(e.id, 'set_percentage', {percentage: v})});
  const coverSlider = e => slider({value: Number(e.attributes.current_position) || 0, name: 'Position', label: v => v + '%',
    commit: v => call(e.id, 'set_cover_position', {position: v})});
  const volumeSlider = e => slider({value: Math.round((Number(e.attributes.volume_level) || 0) * 100), name: 'Volume', label: v => v + '%',
    commit: v => call(e.id, 'volume_set', {volume_level: v / 100})});

  function targetRow(e, big) {
    const row = el('div', big ? 'big-row' : 'features');
    // Quick taps step from the target last sent, not the one Home Assistant reported before it.
    const sent = targets.get(e.id)?.value;
    const shownTarget = sent ?? e.attributes.temperature;
    const target = el('span', 'feature-value', M.withUnit(M.number(shownTarget), '°'));
    const step = n => {
      const next = M.stepTarget({...e, attributes: {...e.attributes, temperature: targets.get(e.id)?.value ?? e.attributes.temperature}}, n);
      if (next === null) return;
      targets.set(e.id, {value: next, at: Date.now()});
      target.textContent = M.withUnit(M.number(next), '°');
      call(e.id, 'set_temperature', {temperature: next});
    };
    row.append(button('feature-button', 'Lower target temperature', () => step(-1), icon('minus')), target,
      button('feature-button', 'Raise target temperature', () => step(1), icon('plus')));
    return row;
  }
  function coverButtons(e, cls) {
    const row = el('div', cls);
    row.append(button('feature-button', 'Open', () => call(e.id, 'open_cover'), icon('arrow-up')),
      button('feature-button', 'Stop', () => call(e.id, 'stop_cover'), icon('stop')),
      button('feature-button', 'Close', () => call(e.id, 'close_cover'), icon('arrow-down')));
    return row;
  }
  function mediaButtons(e, cls) {
    const row = el('div', cls), playing = e.state === 'playing';
    row.append(button('feature-button', 'Previous', () => call(e.id, 'media_previous_track'), icon('skip-previous')),
      button('feature-button', playing ? 'Pause' : 'Play', () => call(e.id, 'media_play_pause'), icon(playing ? 'pause' : 'play')),
      button('feature-button', 'Next', () => call(e.id, 'media_next_track'), icon('skip-next')));
    return row;
  }
  function spark(e, cls) {
    const h = data?.history?.[e.id];
    const d = h && M.sparkline(h.points, 100, 40);
    if (!d) return null;
    const box = el('div', cls), svg = document.createElementNS(NS, 'svg'), path = document.createElementNS(NS, 'path');
    svg.setAttribute('viewBox', '0 0 100 40');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Last 24 hours');
    path.setAttribute('d', d);
    svg.append(path);
    box.append(svg);
    return box;
  }

  // The control row under a tile, as Home Assistant's tile features.
  function features(e) {
    if (!e || e.state === 'unavailable') return null;
    const domain = M.domainOf(e.id);
    const row = el('div', 'features');
    if (domain === 'light' && M.dimmable(e)) row.append(lightSlider(e));
    else if (domain === 'fan' && e.attributes.percentage !== undefined) row.append(fanSlider(e));
    else if (domain === 'climate' && e.attributes.temperature !== undefined && e.attributes.temperature !== null) return targetRow(e);
    else if (domain === 'cover') return coverButtons(e, 'features');
    else if (domain === 'media_player' && e.state !== 'off') return mediaButtons(e, 'features');
    else if (domain === 'lock') {
      const locked = e.state === 'locked';
      row.append(button('feature-button', '', () => (locked ? openConfirm(e.id, 'unlock') : call(e.id, 'lock')), document.createTextNode(locked ? 'Unlock' : 'Lock')));
    } else if (domain === 'sensor' && prefs.history) {
      const line = spark(e, 'spark');
      if (!line) return null;
      row.dataset.optional = '';
      row.append(line);
    } else return null;
    return row;
  }

  // --- the two looks ------------------------------------------------------------------
  function shown(id) {
    const e = data?.entities?.[id] || null;
    return e;
  }
  function tile({id, entity: e}) {
    const t = el('div', 'tile');
    t.dataset.id = id;
    paint(t, e);
    if (!e) t.dataset.gone = '';
    else if (!M.active(e)) t.dataset.off = '';
    if (pending.has(id)) t.dataset.pending = '';
    const top = el('div', 'tile-main');
    const name = String(e?.attributes?.friendly_name || id);
    const ic = button('tile-icon', e ? iconLabel(e, name) : name, () => e && tap(e), disc(e));
    ic.disabled = !e || M.control(e) === 'none';
    const info = button('tile-info', '', () => e && openDialog(id));
    info.append(el('span', 'primary', name), el('span', 'secondary', M.stateText(e, Date.now())));
    top.append(ic, info);
    t.append(top);
    const f = features(e);
    if (f) t.append(f);
    return t;
  }
  function iconLabel(e, name) {
    const action = M.tapAction(e);
    if (!action) return name;
    return ({toggle: 'Toggle', turn_on: M.domainOf(e.id) === 'scene' ? 'Activate' : 'Run', press: 'Press', open_cover: 'Open', close_cover: 'Close',
      media_play_pause: 'Play or pause', lock: 'Lock', unlock: 'Unlock'}[action.service] || 'Control') + ' ' + name;
  }

  function row({id, entity: e}) {
    const r = el('div', 'row');
    paint(r, e);
    if (pending.has(id)) r.dataset.pending = '';
    const name = String(e?.attributes?.friendly_name || id);
    const ic = button('tile-icon', e ? iconLabel(e, name) : name, () => e && tap(e), disc(e));
    ic.disabled = !e || M.control(e) === 'none';
    const label = button('row-name', '', () => e && openDialog(id));
    label.append(el('span', 'primary', name));
    r.append(ic, label);
    if (!e) { r.append(el('span', 'row-value', 'Not found')); return r; }
    const domain = M.domainOf(id), c = M.control(e);
    if (c === 'toggle') {
      const on = e.state === 'on';
      const sw = button('switch', name, () => call(id, on ? 'turn_off' : 'turn_on'));
      sw.setAttribute('role', 'switch');
      sw.setAttribute('aria-checked', String(on));
      const track = el('span', 'track');
      track.append(el('span', 'thumb'));
      sw.append(track);
      r.append(sw);
    } else if (c === 'run') {
      r.append(button('text-button', '', () => tap(e), document.createTextNode(domain === 'scene' ? 'Activate' : domain === 'script' ? 'Run' : 'Press')));
    } else if (c === 'lock') {
      const locked = e.state === 'locked';
      r.append(el('span', 'row-value', M.stateText(e)), button('text-button', '', () => (locked ? openConfirm(id, 'unlock') : call(id, 'lock')), document.createTextNode(locked ? 'Unlock' : 'Lock')));
    } else if (c === 'cover') {
      const acts = el('div', 'row-actions');
      acts.append(button('round-button', 'Open', () => call(id, 'open_cover'), icon('arrow-up')), button('round-button', 'Stop', () => call(id, 'stop_cover'), icon('stop')),
        button('round-button', 'Close', () => call(id, 'close_cover'), icon('arrow-down')));
      r.append(acts);
    } else if (c === 'media_player' && e.state !== 'off') {
      r.append(el('span', 'row-value', M.stateText(e)), button('round-button', e.state === 'playing' ? 'Pause' : 'Play', () => call(id, 'media_play_pause'), icon(e.state === 'playing' ? 'pause' : 'play')));
    } else {
      r.append(el('span', 'row-value', M.stateText(e, Date.now())));
    }
    return r;
  }

  function drawBoard() {
    main.dataset.look = edgeFits() ? 'edge' : prefs.look === 'entities' ? 'entities' : 'tiles';
    board.classList.remove('edge-board');
    if (main.dataset.look === 'edge') return drawEdge();
    const ids = M.chosen(prefs, data);
    const entities = {};
    for (const id of ids) entities[id] = shown(id);
    const sections = M.sections(ids, entities, data.areas, prefs.areas);
    const top = board.scrollTop;
    const nodes = sections.map(section => {
      const s = el('section', 'section');
      if (main.dataset.look === 'entities') {
        const card = el('div', 'card');
        if (section.title) card.append(el('h2', 'card-title', section.title));
        for (const item of section.items) card.append(row(item));
        s.append(card);
      } else {
        if (section.title) s.append(el('h2', 'section-title', section.title));
        const grid = el('div', 'tiles');
        for (const item of section.items) grid.append(tile(item));
        s.append(grid);
      }
      return s;
    });
    // Columns as wide as Home Assistant's sections; a single section spreads over them all.
    const scale = scaleOf();
    const width = (board.clientWidth || innerWidth) / scale - 32;
    const count = nodes.length === 1 ? 1 : Math.max(1, Math.floor((width + 16) / (main.dataset.w === 'xs' ? 300 : 400)));
    const tilesAcross = Math.max(1, Math.floor((width / count + 8) / 198));
    const featured = main.dataset.h === 'tall';
    const heights = sections.map(section => {
      if (main.dataset.look === 'entities') return (section.title ? 44 : 0) + 12 + section.items.length * 52;
      let h = section.title ? 32 : 0;
      for (let i = 0; i < section.items.length; i += tilesAcross) {
        const row = section.items.slice(i, i + tilesAcross);
        h += 8 + (featured && row.some(item => features(item.entity)) ? 114 : 60);
      }
      return h;
    });
    const cols = M.columns(heights, count).map(list => {
      const col = el('div', 'column');
      col.append(...list.map(i => nodes[i]));
      return col;
    });
    board.replaceChildren(...cols);
    board.scrollTop = top;
  }


  // --- the Edge look ------------------------------------------------------------------
  const svgEl = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
  function badge(cls, iconNode, label, detail, onTap) {
    const b = button('badge ' + cls, '', onTap || (() => {}));
    if (!onTap) b.tabIndex = -1;
    const text = el('span', 'badge-text');
    text.append(el('span', 'badge-label', label));
    if (detail) text.append(el('span', 'badge-detail', detail));
    b.append(iconNode, text);
    return b;
  }
  function badges(plan) {
    const row = el('div', 'badges');
    for (const p of plan.people) {
      const home = p.state === 'home';
      const avatar = el('span', 'avatar', M.initials(p.attributes?.friendly_name));
      const b = badge(home ? 'home' : 'away', avatar, String(p.attributes?.friendly_name || p.id), M.stateText(p), () => openDialog(p.id));
      paint(b, p);
      row.append(b);
    }
    for (const e of [plan.temperature, plan.humidity].filter(Boolean)) {
      const b = badge('reading', icon(M.icon(e, has)), M.stateText(e), String(e.attributes?.friendly_name || ''), () => openDialog(e.id));
      paint(b, e);
      row.append(b);
    }
    const spacer = el('span', 'badges-spacer');
    row.append(spacer);
    if (plan.alerts.length) {
      for (const a of plan.alerts.slice(0, 3)) {
        const b = badge('alert', icon('alert-circle'), a.text, '', () => openDialog(a.id));
        row.append(b);
      }
    } else {
      row.append(badge('calm', icon('shield-check'), 'All quiet', 'Doors locked, nothing wet'));
    }
    return row;
  }

  function thermostat(e) {
    const card = el('section', 'hero-card climate-card');
    paint(card, e);
    const a = e.attributes || {}, d = M.dial(e), mode = e.state;
    const head = el('header', 'hero-head');
    const nameButton = button('hero-name', '', () => openDialog(e.id));
    nameButton.append(el('span', 'primary', String(a.friendly_name || e.id)), el('span', 'secondary', M.stateText(e)));
    head.append(nameButton);
    const svg = svgEl('svg', {viewBox: '0 0 200 200', class: 'dial', role: 'img', 'aria-label': M.stateText(e)});
    svg.append(svgEl('path', {d: M.dialArc(0, 1, 84), class: 'dial-track'}));
    let from = null, to = null;
    if (d.low !== null && d.high !== null) { from = d.low; to = d.high; }
    else if (d.target !== null && (mode === 'heat' || mode === 'auto')) { from = 0; to = d.target; }
    else if (d.target !== null && (mode === 'cool' || mode === 'dry' || mode === 'fan_only')) { from = d.target; to = 1; }
    if (from !== null && mode !== 'off') svg.append(svgEl('path', {d: M.dialArc(from, to, 84), class: 'dial-active'}));
    if (d.current !== null) { const [x, y] = M.dialPoint(d.current, 84); svg.append(svgEl('circle', {cx: x, cy: y, r: 3.5, class: 'dial-current'})); }
    for (const t of [d.target, d.low, d.high].filter(v => v !== null)) {
      const [x, y] = M.dialPoint(t, 84);
      svg.append(svgEl('circle', {cx: x, cy: y, r: 9, class: 'dial-handle'}));
    }
    const center = el('div', 'dial-center');
    const sent = targets.get(e.id)?.value;
    const big = d.low !== null ? M.number(a.target_temp_low) + '–' + M.number(a.target_temp_high) : M.number(sent ?? a.temperature);
    const value = el('span', 'dial-value');
    value.append(document.createTextNode(mode === 'off' ? 'Off' : big), ...(mode === 'off' ? [] : [el('span', 'dial-unit', '°')]));
    center.append(el('span', 'dial-action', M.stateText(e).split(' · ')[0]), value,
      el('span', 'dial-now', a.current_temperature !== undefined ? 'Currently ' + M.withUnit(M.number(a.current_temperature), '°') : ''));
    const face = el('div', 'dial-face');
    face.append(svg, center);
    card.append(head, face);
    if (a.temperature !== undefined && a.temperature !== null && mode !== 'off') {
      const row = targetRow(e, true);
      row.classList.add('dial-buttons');
      row.querySelector('.feature-value')?.remove();
      card.append(row);
    }
    return card;
  }

  function player(e) {
    const card = el('section', 'hero-card media-card');
    paint(card, e);
    const a = e.attributes || {}, playing = e.state === 'playing';
    const art = el('div', 'art');
    art.append(icon(a.device_class === 'tv' ? 'television' : 'speaker'));
    const info = el('div', 'media-info');
    const where = button('hero-name', '', () => openDialog(e.id));
    where.append(el('span', 'secondary', String(a.friendly_name || e.id) + (a.app_name ? ' · ' + a.app_name : '')));
    info.append(where, el('p', 'media-title', String(a.media_title || M.stateText(e))),
      el('p', 'media-artist', [a.media_artist || a.media_series_title, a.media_album_name].filter(Boolean).join(' · ')));
    const p = M.progress(e);
    if (p) {
      const bar = el('div', 'progress'), fill = el('span', 'progress-fill');
      fill.style.width = (p.fraction * 100).toFixed(2) + '%';
      bar.append(fill);
      const times = el('div', 'progress-times');
      const at = el('span', 'num', M.clock(p.position));
      at.dataset.progress = e.id;
      times.append(at, el('span', 'num', M.clock(p.duration)));
      fill.dataset.progress = e.id;
      info.append(bar, times);
    }
    const controls = el('div', 'media-controls');
    controls.append(button('round-button', 'Previous', () => call(e.id, 'media_previous_track'), icon('skip-previous')),
      button('round-button play', playing ? 'Pause' : 'Play', () => call(e.id, 'media_play_pause'), icon(playing ? 'pause' : 'play')),
      button('round-button', 'Next', () => call(e.id, 'media_next_track'), icon('skip-next')));
    if (a.volume_level !== undefined) controls.append(volumeSlider(e));
    info.append(controls);
    card.append(art, info);
    return card;
  }

  // A room's light: a bar the finger drags, with the name and brightness on it.
  function lightBar(e) {
    const on = e.state === 'on', name = String(e.attributes?.friendly_name || e.id);
    const wrap = el('div', 'light-bar');
    paint(wrap, e);
    if (pending.has(e.id)) wrap.dataset.pending = '';
    const ic = button('tile-icon', iconLabel(e, name), () => tap(e), disc(e));
    const bar = M.dimmable(e) ? slider({value: M.brightness(e), name: 'Brightness: ' + name, label: v => (v ? v + '%' : 'Off'),
      commit: v => (v ? call(e.id, 'turn_on', {brightness_pct: v}) : call(e.id, 'turn_off'))}) : null;
    // The bar is the control, as Home Assistant's own brightness slider: a tap sets that level.
    const label = el('span', 'light-name');
    label.append(el('span', 'primary', name));
    if (bar) { bar.classList.add('wide'); bar.append(label); wrap.append(ic, bar); }
    else { const sw = el('div', 'slider wide'); sw.dataset.empty = ''; const f = el('span', 'fill'); f.style.width = on ? '100%' : '0'; sw.append(f, label, el('span', 'label', on ? 'On' : 'Off')); wrap.append(ic, sw); }
    return wrap;
  }

  function roomCard(section) {
    const card = el('section', 'room');
    if (section.title) card.append(el('h2', 'room-title', section.title));
    const lights = section.items.filter(i => i.entity && M.domainOf(i.id) === 'light');
    const others = section.items.filter(i => !lights.includes(i));
    for (const item of lights) card.append(lightBar(item.entity));
    for (const item of others) card.append(row(item));
    return card;
  }

  function drawEdge() {
    const ids = M.chosen(prefs, data), entities = {};
    for (const id of ids) entities[id] = shown(id);
    const plan = M.edgePlan(ids, entities, data.areas, prefs.areas);
    const root = el('div', 'edge');
    root.append(badges(plan));
    const stage = el('div', 'stage');
    if (plan.climate || plan.media) {
      const hero = el('div', 'hero');
      if (plan.climate) hero.append(thermostat(plan.climate));
      if (plan.media) hero.append(player(plan.media));
      stage.append(hero);
    }
    const rooms = el('div', 'rooms');
    const cards = plan.rooms.map(roomCard);
    const scale = scaleOf();
    const heroWidth = plan.climate || plan.media ? (main.dataset.w === 'm' ? 394 : 560) : 0;
    const width = innerWidth / scale - 40 - heroWidth;
    const count = Math.max(1, Math.floor((width + 14) / 270));
    const heights = plan.rooms.map(r => (r.title ? 36 : 0) + 16 + r.items.reduce((h, i) => h + (M.domainOf(i.id) === 'light' ? 58 : 52), 0));
    for (const list of M.columns(heights, count)) {
      const col = el('div', 'room-column');
      col.append(...list.map(i => cards[i]));
      rooms.append(col);
    }
    stage.append(rooms);
    root.append(stage);
    board.classList.add('edge-board');
    board.replaceChildren(root);
  }
  // The Edge look needs room for its hero; smaller placements show tiles.
  const edgeFits = () => prefs.look === 'edge' && (main.dataset.w === 'l' || main.dataset.w === 'm') && main.dataset.h !== 'short';

  // --- the more-info dialog -----------------------------------------------------------
  function openDialog(id) {
    dialogId = id;
    confirming = null;
    $('dialogNote').textContent = '';
    drawDialog();
  }
  function openConfirm(id, service) {
    dialogId = id;
    confirming = service;
    $('dialogNote').textContent = '';
    drawDialog();
  }
  function closeDialog() {
    dialogId = null;
    confirming = null;
    $('scrim').hidden = true;
  }
  function drawDialog() {
    if (!dialogId) return;
    const e = shown(dialogId);
    const scrim = $('scrim'), body = $('dialogBody'), dialog = $('dialog');
    scrim.hidden = false;
    paint(dialog, e);
    const name = String(e?.attributes?.friendly_name || dialogId);
    $('dialogTitle').textContent = name;
    $('dialogState').textContent = e ? M.stateText(e, Date.now()) : 'Not found';
    $('dialogIcon').replaceChildren(disc(e));
    if (!e) return body.replaceChildren(el('p', 'confirm-text', 'Home Assistant doesn’t list this entity any more.'));
    if (confirming) {
      const word = confirming === 'unlock' ? 'Unlock' : 'Open';
      const actions = el('div', 'actions');
      actions.append(button('ha-button', '', closeDialog, document.createTextNode('Cancel')),
        button('ha-button primary', '', async () => { const s = confirming; confirming = null; await call(e.id, s); if (!$('dialogNote').textContent) closeDialog(); else drawDialog(); }, document.createTextNode(word)));
      return body.replaceChildren(el('p', 'confirm-text', word + ' ' + name + '?'), actions);
    }
    body.replaceChildren(...moreInfo(e));
  }
  function moreInfo(e) {
    const domain = M.domainOf(e.id), a = e.attributes || {}, out = [];
    const bigButton = (label, iconName, act) => button('big-lock', label, act, icon(iconName));
    switch (domain) {
      case 'light': {
        const value = el('p', 'big-value');
        value.append(document.createTextNode(e.state === 'on' ? String(M.brightness(e) || 100) : 'Off'));
        if (e.state === 'on') value.append(el('small', '', '%'));
        out.push(value);
        const row = el('div', 'big-row');
        if (M.dimmable(e)) row.append(lightSlider(e));
        row.append(button('feature-button', e.state === 'on' ? 'Turn off' : 'Turn on', () => call(e.id, 'toggle'), icon('power')));
        out.push(row);
        if (M.colorable(e) || (a.supported_color_modes || []).includes('color_temp')) {
          const swatches = el('div', 'swatches');
          const temps = (a.supported_color_modes || []).includes('color_temp') ? [[2700, '#ffb35c'], [4000, '#ffe3c2'], [6500, '#e8efff']] : [];
          for (const [k, css] of temps) {
            const b = button('swatch', k + ' K', () => call(e.id, 'turn_on', {color_temp_kelvin: k}));
            b.style.background = css;
            swatches.append(b);
          }
          if (M.colorable(e)) for (const [rgb, label] of [[[255, 152, 0], 'Orange'], [[244, 67, 54], 'Red'], [[156, 39, 176], 'Purple'], [[33, 150, 243], 'Blue'], [[76, 175, 80], 'Green']]) {
            const b = button('swatch', label, () => call(e.id, 'turn_on', {rgb_color: rgb}));
            b.style.background = 'rgb(' + rgb.join(',') + ')';
            swatches.append(b);
          }
          out.push(swatches);
        }
        break;
      }
      case 'fan':
        out.push(el('p', 'big-value', e.state === 'on' ? (a.percentage ?? 100) + '%' : 'Off'));
        if (a.percentage !== undefined) { const r = el('div', 'big-row'); r.append(fanSlider(e), button('feature-button', 'Toggle', () => call(e.id, 'toggle'), icon('power'))); out.push(r); }
        else out.push(bigButton('Toggle', 'power', () => call(e.id, 'toggle')));
        break;
      case 'switch': case 'input_boolean':
        out.push(bigButton(e.state === 'on' ? 'Turn off' : 'Turn on', 'power', () => call(e.id, 'toggle')));
        break;
      case 'climate': {
        if (a.temperature !== undefined && a.temperature !== null) {
          out.push(targetRow(e, true));
        }
        if (a.current_temperature !== undefined) out.push(el('p', 'confirm-text', 'Currently ' + M.withUnit(M.number(a.current_temperature), '°')));
        const chips = el('div', 'chips');
        for (const m of a.hvac_modes || []) {
          const c = button('chip', '', () => call(e.id, 'set_hvac_mode', {hvac_mode: m}));
          c.setAttribute('aria-pressed', String(e.state === m));
          c.append(icon({off: 'power', heat: 'fire', cool: 'snowflake', heat_cool: 'sun-snowflake-variant', auto: 'autorenew', dry: 'water-percent', fan_only: 'fan'}[m] || 'thermostat'),
            document.createTextNode(M.HVAC[m] || m));
          chips.append(c);
        }
        out.push(chips);
        break;
      }
      case 'cover':
        if (a.current_position !== undefined) { out.push(el('p', 'big-value', a.current_position + '%')); const r = el('div', 'big-row'); r.append(coverSlider(e)); out.push(r); }
        out.push(coverButtons(e, 'big-row'));
        break;
      case 'lock': {
        const locked = e.state === 'locked';
        out.push(bigButton(locked ? 'Unlock' : 'Lock', locked ? 'lock' : 'lock-open-variant', () => (locked ? openConfirm(e.id, 'unlock') : call(e.id, 'lock'))));
        out.push(el('p', 'confirm-text', locked ? 'Tap to unlock. You’ll be asked to confirm.' : 'Tap to lock.'));
        break;
      }
      case 'media_player': {
        if (a.media_title) out.push(el('p', 'big-value', a.media_title), el('p', 'confirm-text', [a.media_artist || a.media_series_title, a.media_album_name].filter(Boolean).join(' · ')));
        if (e.state !== 'off') out.push(mediaButtons(e, 'big-row'));
        if (a.volume_level !== undefined) {
          const r = el('div', 'big-row');
          r.append(button('feature-button', a.is_volume_muted ? 'Unmute' : 'Mute', () => call(e.id, 'volume_mute', {is_volume_muted: !a.is_volume_muted}), icon(a.is_volume_muted ? 'volume-off' : 'volume-high')), volumeSlider(e));
          out.push(r);
        }
        out.push(button('ha-button', '', () => call(e.id, e.state === 'off' ? 'turn_on' : 'turn_off'), document.createTextNode(e.state === 'off' ? 'Turn on' : 'Turn off')));
        break;
      }
      case 'sensor': {
        out.push(el('p', 'big-value', M.stateText(e)));
        const h = data?.history?.[e.id];
        const chart = spark(e, 'chart');
        if (chart && h) {
          const real = h.points.filter(v => Number.isFinite(v));
          const axis = el('div', 'chart-axis');
          axis.append(el('span', '', '24 hours ago'), el('span', '', 'Low ' + M.withUnit(M.number(Math.min(...real)), a.unit_of_measurement) + ' · High ' + M.withUnit(M.number(Math.max(...real)), a.unit_of_measurement)), el('span', '', 'Now'));
          out.push(chart, axis);
        }
        break;
      }
      case 'scene': case 'script': case 'button': case 'input_button':
        out.push(bigButton(domain === 'scene' ? 'Activate' : domain === 'script' ? 'Run' : 'Press', M.icon(e, has), () => tap(e)));
        break;
      default:
        out.push(el('p', 'big-value', M.stateText(e, Date.now())));
    }
    if (e.changed) out.push(el('p', 'confirm-text', 'Changed ' + M.relative(e.changed, Date.now()).toLowerCase()));
    return out;
  }

  // --- drawing ------------------------------------------------------------------------
  function size() {
    const scale = scaleOf();
    const w = innerWidth / scale, h = innerHeight / scale;
    main.dataset.w = w < 420 ? 'xs' : w < 760 ? 's' : w < 1200 ? 'm' : 'l';
    main.dataset.h = h < 280 ? 'short' : h < 440 ? 'mid' : 'tall';
  }

  function show(which) {
    for (const id of ['loading', 'empty', 'refused', 'unavailable', 'stopped']) $(id).hidden = id !== which;
    board.hidden = which !== '';
    $('toolbar').hidden = which !== '' && which !== 'empty';
  }

  function settle() {
    // A pending tap clears once Home Assistant reports a new state, or after a while.
    const now = Date.now();
    for (const [id, p] of pending) if (now - p.at > PENDING_FOR || (data?.entities?.[id] && data.entities[id].state !== p.state)) pending.delete(id);
    for (const [id, t] of targets) if (now - t.at > PENDING_FOR || data?.entities?.[id]?.attributes?.temperature === t.value) targets.delete(id);
  }

  function draw() {
    if (dragging) return;
    size();
    const now = Date.now(), ids = M.chosen(prefs, data);
    $('title').textContent = D.displayName?.() || data?.server?.name || 'Home';
    const fresh = M.freshness(data, now);
    $('fresh').hidden = !fresh;
    $('freshText').textContent = fresh;
    const screen = M.screen(data, ids, stopped);
    if (screen === 'stopped') { $('stoppedText').textContent = 'The Home Assistant connector stopped: ' + stopped; return show('stopped'); }
    if (screen === 'refused') { $('refusedText').textContent = data.error; return show('refused'); }
    if (screen === 'unavailable') { $('unavailableText').textContent = data.error; return show('unavailable'); }
    if (screen !== 'ready') return show(screen);
    show('');
    settle();
    // Redraw only when something on screen changed, so focus and the dialog's scroll survive polls.
    const key = JSON.stringify([prefs, ids.map(id => data.entities?.[id] ?? null), prefs.history ? data.history : null, data.areas,
      [...pending.keys()], [...targets.values()].map(t => t.value), main.dataset.w, main.dataset.h, innerWidth, innerHeight, Math.floor(now / 60000)]);
    if (key === drawn) return;
    drawn = key;
    drawBoard();
    if (dialogId) drawDialog();
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    watch(true);
    draw();
  }

  D.subscribe(state => {
    const next = M.settings(state.settings);
    document.documentElement.dataset.mode = M.mode(next, state.theme);
    prefs = next;
    watch(false);
    draw();
  });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'status' in next) {
      const first = !data;
      data = next;
      offer();
      // A fresh connector (after a restart or reload) has forgotten what this view watches.
      const missing = M.chosen(prefs, data).some(id => !(id in (data.entities || {})));
      if (first || missing) watch(true);
    }
    draw();
  });
  D.settings?.onRefresh?.(() => { offered = ''; retry().then(offer); });

  window.addEventListener('resize', draw);
  $('dialogClose').addEventListener('click', closeDialog);
  $('scrim').addEventListener('click', event => { if (event.target === $('scrim')) closeDialog(); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && dialogId) closeDialog(); });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target || target.disabled) return;
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings')) D.settings.open().catch(() => {});
  });
  // Keep watching while on screen, and keep relative times true.
  setInterval(() => watch(true), WATCH_EVERY);
  setInterval(draw, 30 * 1000);
  // Move what's playing along each second: only the bar's width and the time, no redraw.
  setInterval(() => {
    for (const node of document.querySelectorAll('[data-progress]')) {
      const p = M.progress(shown(node.dataset.progress));
      if (!p) continue;
      if (node.classList.contains('progress-fill')) node.style.width = (p.fraction * 100).toFixed(2) + '%';
      else node.textContent = M.clock(p.position);
    }
  }, 1000);
  draw();
})();
