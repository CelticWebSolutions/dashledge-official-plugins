// Home Assistant view. The connector emits {status, error, server, areas, order, catalog,
// rooms, entities, history}. This draws a rail of tabs (Favorites, each room, Scenes), the
// chosen tab's things as Home Assistant's own cards, offers rooms and things to the settings
// editor, and sends service calls from taps. Every call is a touch command: Dashledge
// forwards it only on screen right after a tap. A long-press adds a thing to a Favorites
// group or hides it, through Dashledge.settings.set, which also needs that tap.
(function () {
  const D = window.Dashledge, M = window.HassModel, I = window.HassIcons;
  const $ = id => document.getElementById(id);
  const main = $('main'), board = $('board'), railList = $('railList');
  const NS = 'http://www.w3.org/2000/svg';
  const WATCH_EVERY = 60 * 1000, PENDING_FOR = 8000;

  let prefs = M.settings({}), theme = null, data = null, raw = null, stopped = '', offered = '', watchedKey = '';
  let tab = null;                 // 'favorites', 'scenes' or a room's area ID
  const opened = new Set();       // rooms whose device settings are shown
  const pictures = new Map();     // picture path → blob: URL, '' while loading, null when refused
  let sheet = null;               // the long-press sheet: {item, name, area, kind, draft}
  let dialogId = null, confirming = null, dragging = 0, toastTimer = null;
  // entity → {at, state, want}: a call Home Assistant hasn't answered yet. `want` is the entity
  // as the call leaves it (M.expect), shown at once; without one the control pulses instead.
  const pending = new Map();
  const lastBright = new Map(); // light → its brightness the last time it was on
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
  for (const [id, name] of [['gearPath', 'cog'], ['emptyPath', 'lightbulb-group'], ['refusedPath', 'lock-alert'], ['unavailablePath', 'alert-circle'], ['closePath', 'close'],
    ['scenesPath', 'palette'], ['pickerPath', 'chevron-down'], ['pinPath', 'star'], ['compactScenesPath', 'palette']])
    $(id).setAttribute('d', I[name]);

  // --- talking to the connector -------------------------------------------------------
  function toast(text) {
    let node = $('toast');
    if (!node) { node = el('p', 'dialog-note'); node.id = 'toast'; node.setAttribute('role', 'status'); node.style.cssText = 'position:absolute;left:0;right:0;bottom:calc(12px*var(--s));z-index:6'; main.append(node); }
    node.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { node.textContent = ''; }, 5000);
  }
  // `data` is Home Assistant's reading (`raw`) with each pending call's result laid over it.
  function overlay() {
    if (!raw || typeof raw !== 'object') { data = raw; return; }
    const entities = {...(raw.entities || {})};
    for (const [id, p] of pending) if (p.want && entities[id]) entities[id] = p.want.entity;
    data = {...raw, entities};
  }
  const waiting = id => { const p = pending.get(id); return !!p && !p.want; };
  async function call(entity, service, extra) {
    const was = raw?.entities?.[entity];
    const want = M.expect(data?.entities?.[entity], service, extra, lastBright.get(entity));
    pending.set(entity, {at: Date.now(), state: was?.state, want: want && {...want, base: was?.state}});
    overlay();
    draw();
    setTimeout(draw, PENDING_FOR + 100);
    try {
      await D.command('call', {entity, service, data: extra || {}});
    } catch (error) {
      pending.delete(entity);
      overlay();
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
  // What the shown tab draws, so the connector reads those (at most 64).
  function tabIds() {
    if (!data) return [];
    if (tab === 'favorites') return M.favoriteIds(data, prefs);
    if (tab === 'scenes') return M.sceneGroups(data).flatMap(g => g.ids).slice(0, 64);
    if (tab) return M.roomThings(data, prefs, tab, opened.has(tab)).ids;
    return [];
  }
  function watch(force) {
    const ids = tabIds();
    const key = ids.join(',');
    if (!ids.length || (!force && key === watchedKey)) return;
    watchedKey = key;
    D.command('watch', {ids}).catch(() => {});
  }
  function offer() {
    if (!data?.catalog || !D.settings?.offer) return;
    const lists = {rooms: M.roomOffers(data), favorites: M.favoriteOffers(data), hidden: M.hiddenOffers(data)};
    const key = JSON.stringify(lists);
    if (key === offered) return;
    offered = key;
    for (const [id, list] of Object.entries(lists)) D.settings.offer(id, list).catch(() => {});
  }
  async function save(values) {
    try {
      await D.settings.set(values);
      return true;
    } catch (error) {
      toast(String(error?.message || error));
      return false;
    }
  }

  // --- sliders ------------------------------------------------------------------------
  // A flat bar the finger drags; the service call goes out once, when it's let go.
  // A flat bar the finger drags, as Home Assistant's own sliders. The control is a real
  // range input marked data-edge-range, laid invisibly over the bar: on the Edge, Dashledge
  // drives it straight from the finger (a sideways drag on it never turns the page), and in
  // the preview it's an ordinary range for the mouse and the keyboard. The service call goes
  // out once, when it's let go.
  function slider({value, label, name, commit}) {
    const s = el('div', 'slider'), fill = el('span', 'fill'), text = el('span', 'label'), range = el('input');
    range.type = 'range';
    range.min = '0';
    range.max = '100';
    range.step = '1';
    range.dataset.edgeRange = '';
    range.setAttribute('aria-label', name);
    s.append(fill, text, range);
    let current = 0, held = false, idle = null;
    const show = v => {
      current = Math.max(0, Math.min(100, Math.round(v)));
      range.value = String(current);
      fill.style.width = current + '%';
      s.toggleAttribute('data-empty', current === 0);
      text.textContent = label(current);
      range.setAttribute('aria-valuetext', label(current));
    };
    // While a finger or the mouse holds it, polls don't redraw it out from under the user.
    const hold = () => {
      if (!held) { held = true; dragging++; board.dataset.dragging = ''; }
      clearTimeout(idle);
      idle = setTimeout(release, 4000);
    };
    function release() {
      clearTimeout(idle);
      if (!held) return;
      held = false;
      dragging = Math.max(0, dragging - 1);
      if (!dragging) delete board.dataset.dragging;
    }
    show(value);
    range.addEventListener('input', () => { hold(); show(Number(range.value)); });
    range.addEventListener('change', () => { show(Number(range.value)); release(); commit(current); });
    // A press on the bar isn't a long-press on the thing around it, nor a tap on it.
    range.addEventListener('pointerdown', event => { event.stopPropagation(); hold(); });
    for (const type of ['pointerup', 'pointercancel', 'blur']) range.addEventListener(type, () => setTimeout(() => { if (held) { release(); draw(); } }, 0));
    range.addEventListener('click', event => event.stopPropagation());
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
    if (waiting(id)) t.dataset.pending = '';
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
    if (waiting(id)) r.dataset.pending = '';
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

  const svgEl = (tag, attrs) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); return n; };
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
    if (waiting(e.id)) wrap.dataset.pending = '';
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

  // --- the more-info dialog -----------------------------------------------------------
  function openDialog(id) {
    sheet = null;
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
    const actions = el('div', 'dialog-actions');
    const area = e.area || areaOfId(e.id);
    actions.append(button('ha-button', '', () => openSheet({item: e.id, name, area}), document.createTextNode('Add to group…')));
    if (area && data?.areas?.[area]) {
      const hidden = prefs.hidden.includes(e.id);
      actions.append(button('ha-button', '', async () => { if (await save({hidden: M.toggleHidden(prefs, e.id)})) closeDialog(); },
        document.createTextNode((hidden ? 'Show in ' : 'Hide from ') + data.areas[area])));
    }
    body.replaceChildren(...moreInfo(e), actions);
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


  // --- long-press: add to a group, hide ------------------------------------------------
  // A finger held still (or a right-click in the preview) opens the sheet for that thing;
  // the click that ends the hold is swallowed so it doesn't also toggle. On the Edge a
  // scroll moves the list without pointermove events, so any scroll anywhere cancels a
  // pending hold, and the hold is long enough that a slow start to a scroll never counts.
  // The details dialog offers the same actions by tap.
  const HOLD_MS = 900;
  let swallowUntil = 0, pendingHold = null;
  const cancelHold = () => { if (pendingHold) { clearTimeout(pendingHold); pendingHold = null; } };
  document.addEventListener('scroll', cancelHold, {capture: true, passive: true});
  function holdable(node, item) {
    let x = 0, y = 0;
    node.addEventListener('pointerdown', event => {
      if (event.button) return;
      x = event.clientX; y = event.clientY;
      cancelHold();
      pendingHold = setTimeout(() => { pendingHold = null; swallowUntil = Date.now() + 700; openSheet(item); }, HOLD_MS);
    });
    node.addEventListener('pointermove', event => { if (Math.hypot(event.clientX - x, event.clientY - y) > 8) cancelHold(); });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) node.addEventListener(type, cancelHold);
    node.addEventListener('contextmenu', event => { event.preventDefault(); cancelHold(); openSheet(item); });
    return node;
  }
  document.addEventListener('click', event => {
    if (Date.now() < swallowUntil) { event.stopPropagation(); event.preventDefault(); swallowUntil = 0; }
  }, true);

  function openSheet(item) {
    sheet = {...item, draft: ''};
    dialogId = null;
    drawSheet();
  }
  function closeSheet() {
    sheet = null;
    $('scrim').hidden = true;
  }
  function sheetRow(label, detail, checked, iconName, onTap) {
    const b = button('sheet-row', '', onTap);
    if (checked !== null) b.setAttribute('aria-pressed', String(!!checked));
    const disc = el('span', 'sheet-disc');
    disc.append(icon(iconName));
    const text = el('span', 'sheet-text');
    text.append(el('span', 'primary', label));
    if (detail) text.append(el('span', 'secondary', detail));
    b.append(disc, text);
    if (checked !== null) {
      const mark = el('span', 'sheet-mark' + (checked ? ' on' : ''));
      if (checked) mark.append(icon('check-circle'));
      b.append(mark);
    }
    return b;
  }
  function drawSheet() {
    if (!sheet) return;
    const {item, name, area, kind} = sheet;
    const scrim = $('scrim'), body = $('dialogBody'), dialog = $('dialog');
    scrim.hidden = false;
    dialog.removeAttribute('data-color');
    $('dialogNote').textContent = '';
    $('dialogIcon').replaceChildren(icon(kind === 'room' ? 'sofa' : 'plus'));
    $('dialogTitle').textContent = kind === 'room' ? name : 'Add ' + name + ' to…';
    const roomName = area ? (data?.areas?.[area] || '') : '';
    $('dialogState').textContent = kind === 'room' ? 'Room' : roomName;
    const rows = [];
    if (kind === 'room') {
      const pinned = M.pinnedIndex(prefs, area) >= 0;
      rows.push(sheetRow(pinned ? 'Pinned to Favorites' : 'Pin to Favorites', pinned ? 'Tap to unpin' : 'Shows this room on the Favorites tab',
        pinned, 'star', async () => { if (await save({favorites: M.togglePin(prefs.favorites, area, name)})) closeSheet(); }));
    }
    prefs.favorites.forEach((group, index) => {
      if (M.pinnedRoom(group)) return;
      const has = group.items.includes(item);
      rows.push(sheetRow(group.name || 'Group ' + (index + 1), group.items.length + (group.items.length === 1 ? ' thing' : ' things'), has, 'lightbulb-group',
        async () => { if (await save({favorites: M.toggleItem(prefs.favorites, index, item)})) drawSheet(); }));
    });
    if (sheet.draft) {
      rows.push(sheetRow('Create “' + sheet.draft + '”', 'A new group with ' + name, null, 'plus',
        async () => { if (await save({favorites: M.addGroup(prefs.favorites, sheet.draft, [item])})) { sheet.draft = ''; drawSheet(); } }));
    } else if (prefs.favorites.length < 16) {
      rows.push(sheetRow('New group…', 'Name it on the keyboard', null, 'plus', async () => {
        try {
          const text = await D.keyboard.open({title: 'New group', placeholder: 'Group name', actionLabel: 'Next', maxLength: 32});
          if (typeof text === 'string' && text.trim()) { sheet.draft = text.trim().slice(0, 32); drawSheet(); }
        } catch (error) { $('dialogNote').textContent = String(error?.message || error); }
      }));
    }
    if (kind !== 'room' && area) {
      const hidden = prefs.hidden.includes(item);
      rows.push(sheetRow(hidden ? 'Show in ' + roomName : 'Hide from ' + roomName, hidden ? 'It’s hidden now' : 'Leaves it out of the room’s tab', null, 'eye',
        async () => { if (await save({hidden: M.toggleHidden(prefs, item)})) closeSheet(); }));
    }
    const list = el('div', 'sheet-list');
    list.append(...rows);
    body.replaceChildren(list);
  }

  // --- pictures ------------------------------------------------------------------------
  function pictureOf(e) {
    if (!prefs.pictures) return null;
    const path = M.picture(e);
    if (!path) return null;
    if (!pictures.has(path)) {
      pictures.set(path, '');
      D.image(path, {keepUntil: Date.now() + 24 * 3600 * 1000}).then(url => { pictures.set(path, url); drawn = ''; draw(); })
        .catch(() => pictures.set(path, null));
    }
    return pictures.get(path) || null;
  }
  // A thing with its own picture: the picture fills the tile, a ring and the state show
  // whether it's on, and a tap does what its icon would.
  function pictureTile(e, id) {
    const name = String(e?.attributes?.friendly_name || id);
    const on = !!e && M.active(e);
    const t = button('picture-tile', e ? iconLabel(e, name) : name, () => e && tap(e));
    t.dataset.on = String(on);
    if (waiting(id)) t.dataset.pending = '';
    const art = el('span', 'picture-art');
    const url = pictureOf(e);
    if (url) { const img = el('img'); img.src = url; img.alt = ''; art.append(img); } else art.append(icon(M.icon(e, has)));
    const text = el('span', 'picture-text');
    text.append(el('span', 'primary', name), el('span', 'secondary', e ? M.stateText(e, Date.now()) : 'Not found'));
    t.append(art, text);
    return holdable(t, {item: id, name, area: e?.area || areaOfId(id)});
  }
  const areaOfId = id => (data?.catalog || []).find(r => r[0] === id)?.[2] || '';

  // --- the rail ------------------------------------------------------------------------
  // A room's icon from its name, as Home Assistant's area picker suggests them.
  const ROOM_ICONS = [[/bed|nursery|guest/i, 'bed'], [/garage|carport/i, 'garage'], [/outside|outdoor|yard|garden|patio|porch|deck|pool/i, 'weather-sunny'],
    [/hall|foyer|entr|stair|landing/i, 'door-closed'], [/bath|shower|toilet|powder|laundry/i, 'water'], [/office|study|desk/i, 'lightbulb-group'],
    [/kitchen|dining|pantry/i, 'fire'], [/basement|cellar|attic|storage|utility/i, 'cube-outline'], [/theat|media|tv|den|game/i, 'television']];
  const roomIcon = name => ROOM_ICONS.find(([re]) => re.test(name))?.[1] || 'sofa';
  function tabs() {
    const out = [{id: 'favorites', name: 'Favorites', icon: 'star', line: prefs.favorites.length ? prefs.favorites.length + (prefs.favorites.length === 1 ? ' group' : ' groups') : 'Add rooms and groups'}];
    for (const room of M.tabRooms(prefs, data)) out.push({id: room.id, name: room.name, icon: roomIcon(room.name), line: M.roomLine(data?.rooms?.[room.id])});
    return out;
  }
  function drawRail(list) {
    const top = railList.scrollTop;
    railList.replaceChildren(...list.map(t => {
      const b = button('rail-item', '', () => choose(t.id));
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(tab === t.id));
      const text = el('span', 'rail-text');
      text.append(el('span', 'primary', t.name));
      if (t.line) text.append(el('span', 'secondary', t.line));
      b.append(icon(t.icon), text);
      return b;
    }));
    railList.scrollTop = top;
    $('railScenes').hidden = !prefs.scenes;
    $('railScenes').setAttribute('aria-selected', String(tab === 'scenes'));
    fades(railList);
  }
  function choose(id) {
    if (tab === id) return;
    tab = id;
    board.scrollTop = 0;
    board.scrollLeft = 0;
    drawn = '';
    watch(false);
    draw();
  }
  // The fade at each end of a scrolling list shows only while there's more that way.
  function fades(node) {
    const vertical = node.scrollHeight - node.clientHeight > 1, horizontal = node.scrollWidth - node.clientWidth > 1;
    const before = vertical ? node.scrollTop > 2 : horizontal && node.scrollLeft > 2;
    const after = vertical ? node.scrollTop + node.clientHeight < node.scrollHeight - 2 : horizontal && node.scrollLeft + node.clientWidth < node.scrollWidth - 2;
    if (node.dataset.before !== String(before)) node.dataset.before = String(before);
    if (node.dataset.after !== String(after)) node.dataset.after = String(after);
    node.dataset.axis = vertical ? 'y' : 'x';
  }
  railList.addEventListener('scroll', () => fades(railList), {passive: true});
  board.addEventListener('scroll', () => fades(board), {passive: true});

  // --- the tabs ------------------------------------------------------------------------
  const card = (cls, title, extra) => {
    const c = el('section', 'card ' + (cls || ''));
    if (title) {
      const h = el('header', 'card-head');
      h.append(el('h2', 'card-title', title));
      if (extra) h.append(...extra);
      c.append(h);
    }
    return c;
  };
  const thing = id => ({id, entity: shown(id)});
  function holdRow(node, id) {
    const e = shown(id);
    return holdable(node, {item: id, name: String(e?.attributes?.friendly_name || id), area: e?.area || areaOfId(id)});
  }
  // Things whose picture is what they are, such as a pinball machine's plug: a media player's
  // picture is its artwork and a camera's its snapshot, so those keep their own cards.
  const PICTURED = new Set(['switch', 'input_boolean', 'button', 'input_button', 'fan', 'lock', 'cover', 'person', 'vacuum', 'lawn_mower']);
  // Things in one card: lights as bars, things with pictures as picture tiles, the rest as rows.
  function things(container, ids) {
    const grid = el('div', 'picture-grid');
    for (const id of ids) {
      const e = shown(id);
      if (e && PICTURED.has(M.domainOf(id)) && M.picture(e) && pictureOf(e) !== null) { grid.append(pictureTile(e, id)); continue; }
      if (e && M.domainOf(id) === 'light') container.append(holdRow(lightBar(e), id));
      else container.append(holdRow(row(thing(id)), id));
    }
    if (grid.children.length) container.append(grid);
  }

  function drawRoom(area) {
    const {ids, settings} = M.roomThings(data, prefs, area, opened.has(area));
    const by = d => ids.filter(id => M.domainOf(id) === d && shown(id));
    const columns = [];
    const lights = by('light');
    if (lights.length) { const c = card('lights', 'Lights'); things(c, lights); columns.push(c); }
    for (const id of by('climate')) columns.push(holdRow(thermostat(shown(id)), id));
    for (const id of by('media_player')) {
      const e = shown(id);
      columns.push(holdRow(e.state === 'off' || e.state === 'unavailable' ? (() => { const c = card('', ''); c.append(row(thing(id))); return c; })() : player(e), id));
    }
    const SENSORS = new Set(['sensor', 'binary_sensor', 'weather', 'person', 'device_tracker']);
    const placed = new Set([...lights, ...by('climate'), ...by('media_player')]);
    const controls = ids.filter(id => !placed.has(id) && !SENSORS.has(M.domainOf(id)));
    const sensors = ids.filter(id => SENSORS.has(M.domainOf(id)));
    if (controls.length) { const c = card('controls', 'Switches and more'); things(c, controls); columns.push(c); }
    if (sensors.length) { const c = card('sensors', 'Sensors'); things(c, sensors); columns.push(c); }
    if (settings) {
      const open = opened.has(area);
      const more = button('settings-drawer', '', () => { if (open) opened.delete(area); else opened.add(area); drawn = ''; watch(true); draw(); });
      more.setAttribute('aria-expanded', String(open));
      const text = el('span', 'sheet-text');
      text.append(el('span', 'primary', (open ? 'Hide ' : '') + settings + (settings === 1 ? ' device setting' : ' device settings')),
        el('span', 'secondary', open ? 'Shown in Switches and more' : 'Hidden, as in Home Assistant'));
      more.append(icon('eye'), text, el('span', 'drawer-action', open ? 'Hide' : 'Show'));
      columns.push(more);
    }
    if (!columns.length) {
      const empty = el('div', 'tab-empty');
      empty.append(el('p', 'whole-title', 'Nothing to show here'), el('p', 'whole-text', 'This room has no lights, climate, media, switches or sensors, or you’ve hidden them.'));
      return [empty];
    }
    return columns;
  }

  function drawFavorites() {
    if (!prefs.favorites.length) {
      const empty = el('div', 'tab-empty');
      empty.append(el('p', 'whole-title', 'Your favorite rooms and things'),
        el('p', 'whole-text', 'Long-press a room in the list to pin it here, or long-press anything in a room to add it to a group, such as Movie night.'),
        button('ha-button primary', '', () => D.settings.open().catch(() => {}), document.createTextNode('Choose favorites')));
      return [empty];
    }
    return prefs.favorites.map((group, index) => {
      const room = M.pinnedRoom(group);
      if (room) {
        const name = data.areas?.[room] || 'Room';
        const open = button('card-open', 'Open ' + name, () => choose(room), icon('chevron-down'));
        const c = card('pinned', name, [el('span', 'card-line', M.roomLine(data.rooms?.[room])), open]);
        things(c, M.roomThings(data, prefs, room).ids.slice(0, 6));
        return c;
      }
      const ids = group.items.filter(v => !v.startsWith('area:'));
      const on = ids.filter(id => shown(id) && M.active(shown(id)) && ['light', 'switch', 'fan', 'input_boolean'].includes(M.domainOf(id)));
      const extra = [el('span', 'card-line', ids.length + (ids.length === 1 ? ' thing' : ' things') + (on.length ? ' · ' + on.length + ' on' : ''))];
      // All at once: the tap that allows these calls counts for a moment only.
      if (on.length) extra.push(button('ha-button', '', () => Promise.all(on.map(id => call(id, 'turn_off'))), document.createTextNode('All off')));
      const c = card('group', group.name || 'Group ' + (index + 1), extra);
      const rooms = group.items.filter(v => v.startsWith('area:')).map(v => v.slice(5)).filter(a => data.areas?.[a]);
      if (rooms.length) {
        const chips = el('div', 'chips');
        for (const a of rooms) chips.append(button('chip', '', () => choose(a), document.createTextNode(data.areas[a])));
        c.append(chips);
      }
      const scenes = ids.filter(id => ['scene', 'script'].includes(M.domainOf(id)));
      for (const id of scenes) c.append(sceneButton(id));
      things(c, ids.filter(id => !scenes.includes(id)));
      return c;
    });
  }

  function sceneButton(id) {
    const e = shown(id), name = String(e?.attributes?.friendly_name || id), script = M.domainOf(id) === 'script';
    const b = button('scene-button' + (script ? ' script' : ''), (script ? 'Run ' : 'Activate ') + name, () => e && call(id, 'turn_on'));
    if (waiting(id)) b.dataset.pending = '';
    const disc = el('span', 'scene-disc');
    disc.append(icon(e ? M.icon(e, has) : script ? 'script-text-play' : 'palette'));
    const text = el('span', 'sheet-text');
    text.append(el('span', 'primary', name), el('span', 'secondary', script ? (e?.state === 'on' ? 'Running' : 'Script') : 'Scene'));
    b.append(disc, text);
    return holdable(b, {item: id, name, area: e?.area || areaOfId(id)});
  }
  function drawScenes() {
    const groups = M.sceneGroups(data);
    if (!groups.length) {
      const empty = el('div', 'tab-empty');
      empty.append(el('p', 'whole-title', 'No scenes yet'), el('p', 'whole-text', 'Scenes and scripts you make in Home Assistant show here, by room.'));
      return [empty];
    }
    return groups.map(g => {
      const section = el('section', 'scene-group');
      section.append(el('h2', 'section-title', g.name));
      const grid = el('div', 'scene-grid');
      grid.append(...g.ids.map(sceneButton));
      section.append(grid);
      return section;
    });
  }

  function drawBoard() {
    const list = tabs();
    if (!list.some(t => t.id === tab) && tab !== 'scenes') tab = prefs.favorites.length || list.length === 1 ? 'favorites' : list[1].id;
    if (tab === 'scenes' && !prefs.scenes) tab = 'favorites';
    drawRail(list);
    const current = list.find(t => t.id === tab);
    $('tabTitle').textContent = tab === 'scenes' ? 'Scenes' : current?.name || '';
    $('tabLine').textContent = tab === 'scenes' ? '' : tab === 'favorites' ? '' : current?.line || '';
    $('compactTab').textContent = $('tabTitle').textContent;
    const pin = $('pin');
    pin.hidden = tab === 'favorites' || tab === 'scenes';
    if (!pin.hidden) {
      const pinned = M.pinnedIndex(prefs, tab) >= 0;
      pin.setAttribute('aria-pressed', String(pinned));
      $('pinText').textContent = pinned ? 'In Favorites' : 'Pin';
    }
    const left = board.scrollLeft, top = board.scrollTop;
    const nodes = tab === 'favorites' ? drawFavorites() : tab === 'scenes' ? drawScenes() : drawRoom(tab);
    board.dataset.tab = tab === 'favorites' || tab === 'scenes' ? tab : 'room';
    board.replaceChildren(...nodes);
    board.scrollLeft = left;
    board.scrollTop = top;
    fades(board);
  }

  // The tab picker for compact placements: the same tabs as the rail, in a sheet.
  function openTabs() {
    dialogId = null;
    sheet = null;
    $('scrim').hidden = false;
    $('dialog').removeAttribute('data-color');
    $('dialogNote').textContent = '';
    $('dialogIcon').replaceChildren(icon('home'));
    $('dialogTitle').textContent = 'Rooms';
    $('dialogState').textContent = '';
    const list = el('div', 'sheet-list');
    for (const t of [...tabs(), ...(prefs.scenes ? [{id: 'scenes', name: 'Scenes', icon: 'palette', line: ''}] : [])])
      list.append(sheetRow(t.name, t.line, tab === t.id, t.icon, () => { $('scrim').hidden = true; choose(t.id); }));
    $('dialogBody').replaceChildren(list);
  }

  // --- drawing ------------------------------------------------------------------------
  function size() {
    const scale = scaleOf();
    const w = innerWidth / scale, h = innerHeight / scale;
    main.dataset.w = w < 420 ? 'xs' : w < 760 ? 's' : w < 1200 ? 'm' : 'l';
    main.dataset.h = h < 280 ? 'short' : h < 440 ? 'mid' : 'tall';
    // A rail beside the tab needs a wide placement; otherwise a picker on top.
    main.dataset.layout = w >= 1000 && h >= 300 ? 'rail' : 'compact';
  }

  function show(which) {
    for (const id of ['loading', 'empty', 'refused', 'unavailable', 'stopped']) $(id).hidden = id !== which;
    $('shell').hidden = which !== '';
  }

  function settle() {
    // A pending tap clears once Home Assistant reports a new state, or after a while.
    const now = Date.now();
    const read = raw?.entities || {};
    for (const [id, p] of pending) {
      const e = read[id];
      if (now - p.at > PENDING_FOR || (e && (p.want ? M.agrees(e, p.want) : e.state !== p.state))) pending.delete(id);
    }
    for (const [id, t] of targets) if (now - t.at > PENDING_FOR || read[id]?.attributes?.temperature === t.value) targets.delete(id);
    for (const [id, e] of Object.entries(read)) if (M.domainOf(id) === 'light' && e?.state === 'on' && Number(e.attributes?.brightness) > 0) lastBright.set(id, Number(e.attributes.brightness));
    overlay();
  }

  function paintTheme() {
    const root = document.documentElement;
    root.dataset.mode = M.mode(prefs, theme);
    root.style.setProperty('--hass-tint-rgb', M.tintRgb(prefs) || '0,0,0');
    root.dataset.tint = prefs.tint;
    root.style.setProperty('--hass-accent', M.accentColor(prefs, theme));
  }

  function draw() {
    if (dragging) return;
    size();
    const now = Date.now();
    $('railName').textContent = D.displayName?.() || data?.server?.name || '';
    const fresh = M.freshness(data, now);
    $('fresh').hidden = !fresh;
    $('freshText').textContent = fresh;
    $('fresh').title = data?.areasError ? String(data.areasError) : '';
    const anything = data && (M.roomList(data).length || prefs.favorites.length || (data.catalog || []).length) ? ['x'] : [];
    const screen = M.screen(data, anything, stopped);
    if (screen === 'stopped') { $('stoppedText').textContent = 'The Home Assistant connector stopped: ' + stopped; return show('stopped'); }
    if (screen === 'refused') { $('refusedText').textContent = data.error; return show('refused'); }
    if (screen === 'unavailable') { $('unavailableText').textContent = data.error; return show('unavailable'); }
    if (screen !== 'ready') return show(screen);
    show('');
    settle();
    // Redraw only when something on screen changed, so focus, scroll and the dialog survive polls.
    const ids = tabIds();
    const key = JSON.stringify([prefs, tab, [...opened], ids.map(id => data.entities?.[id] ?? null), prefs.history ? data.history : null, data.areas, data.order,
      data.rooms, [...pending.keys()], [...targets.values()].map(t => t.value), main.dataset.w, main.dataset.h, innerWidth, innerHeight, Math.floor(now / 60000)]);
    if (key === drawn) { if (sheet) drawSheet(); return; }
    drawn = key;
    drawBoard();
    if (dialogId) drawDialog();
    if (sheet) drawSheet();
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    watch(true);
    draw();
  }

  D.subscribe(state => {
    prefs = M.settings(state.settings);
    theme = state.theme;
    paintTheme();
    drawn = '';
    watch(false);
    draw();
  });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'status' in next) {
      const first = !raw;
      raw = next;
      overlay();
      offer();
      if (first) draw();
      // A fresh connector (after a restart or reload) has forgotten what this view watches.
      const missing = tabIds().some(id => !(id in (data.entities || {})));
      if (first || missing) watch(true);
    }
    draw();
  });
  D.settings?.onRefresh?.(() => { offered = ''; retry().then(offer); });

  window.addEventListener('resize', () => { drawn = ''; draw(); });
  const closeAll = () => { closeDialog(); sheet = null; };
  $('dialogClose').addEventListener('click', closeAll);
  $('scrim').addEventListener('click', event => { if (event.target === $('scrim')) closeAll(); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('scrim').hidden) closeAll(); });
  $('railScenes').addEventListener('click', () => choose('scenes'));
  $('compactPicker').addEventListener('click', openTabs);
  $('compactScenes').addEventListener('click', () => choose('scenes'));
  $('pin').addEventListener('click', async () => {
    const name = data?.areas?.[tab];
    if (name) await save({favorites: M.togglePin(prefs.favorites, tab, name)});
  });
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
  paintTheme();
  draw();
})();
