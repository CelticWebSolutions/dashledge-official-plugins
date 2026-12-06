// Wires Dashledge to the three views: data, settings, theme, tabs and the states around them.
(function () {
  'use strict';
  const M = window.CrowdModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);

  const VIEWS = {map: window.CrowdMap, wargames: window.CrowdWar, intel: window.CrowdIntel};
  const ORDER = ['map', 'wargames', 'intel'];

  let payload = null, connectorError = null;
  let settings = {}, accent = '#2de2e6';
  let active = null, chosen = null, cycleTimer = 0;
  let model = null;

  const hours = () => Number(settings.hours) || 24;

  // Where attacks land: the place chosen for this CrowdSec server (kept by the connector,
  // so every placement on it agrees), else this Mac's time zone as a first guess.
  const PLACES = window.CROWDSEC_PLACES;
  const ZONE = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } })();
  let zoneGuess;
  const place = () => payload?.home || (zoneGuess === undefined ? (zoneGuess = M.zonePlace(ZONE, PLACES)) : zoneGuess);
  const home = () => { const p = place(); return p ? {lat: p.lat, lon: p.lon, name: serverName()} : null; };
  const placeText = () => {
    const p = place();
    if (!p) return 'Set location';
    return M.placeLabel(p) + (p.fromZone ? ' · from time zone' : '');
  };
  function serverName() {
    const custom = String(settings.homeName || '').trim();
    if (custom) return custom;
    try { return D?.displayName?.() || 'Your server'; } catch { return 'Your server'; }
  }

  // ── Modes ─────────────────────────────────────────────────────────────────────────────

  function show(mode) {
    if (!VIEWS[mode]) mode = 'map';
    if (active === mode) return;
    if (active) VIEWS[active].stop();
    active = mode;
    document.body.dataset.mode = mode;
    for (const b of document.querySelectorAll('[data-tab]')) b.setAttribute('aria-pressed', String(b.dataset.tab === mode));
    if (!document.body.classList.contains('blocked')) VIEWS[mode].start();
  }

  function applyMode() {
    clearInterval(cycleTimer);
    const wanted = settings.mode || 'map';
    if (wanted === 'cycle') {
      if (!active) show(chosen || 'map');
      const minutes = Math.max(1, Number(settings.cycleMinutes) || 3);
      cycleTimer = setInterval(() => show(ORDER[(ORDER.indexOf(active) + 1) % ORDER.length]), minutes * 60e3);
    } else {
      show(chosen || wanted);
    }
  }

  for (const b of document.querySelectorAll('[data-tab]')) {
    b.addEventListener('click', () => {
      chosen = b.dataset.tab;
      show(chosen);
      if (settings.mode === 'cycle') applyMode();
    });
  }

  // ── Data ──────────────────────────────────────────────────────────────────────────────

  function rebuild() {
    if (!payload) { state(); return; }
    // Show the views first: a canvas drawn while hidden measures 0 × 0.
    state();
    model = M.build(payload, {hours: hours(), now: Date.now(), geo: window.CROWDSEC_GEO});
    const h = home();
    window.CrowdMap.setHome(h, accent);
    window.CrowdWar.setHome(h, serverName(), settings.announce, place());
    window.CrowdIntel.setServer(serverName(), accent);
    for (const v of Object.values(VIEWS)) v.setModel(model);
    $('map-server').textContent = serverName();
    for (const id of ['map-place', 'intel-place']) {
      const b = $(id);
      b.querySelector('span').textContent = placeText();
      b.setAttribute('aria-label', `Server location: ${placeText()}. Change`);
    }
    chip();
    notice();
  }

  function chip() {
    const el = $('map-status');
    const text = el.querySelector('span');
    const now = Date.now();
    let kind = 'live', label = 'Live';
    if (payload.status === 'error' || connectorError) {
      kind = 'error';
      label = `Offline · ${connectorError || payload.error || 'unreachable'}`;
    } else if (payload.status === 'stale' || payload.status === 'loading' || !payload.syncedAt) {
      kind = 'stale';
      label = payload.syncedAt ? `Updating · from ${M.ago(payload.syncedAt, now)}` : 'Updating…';
    } else if (now - (payload.at || now) > 5 * 60e3) {
      kind = 'stale';
      label = `Last update ${M.ago(payload.at, now)}`;
    }
    el.dataset.kind = kind;
    text.textContent = label;
  }

  function notice() {
    const box = $('map-notice');
    if (home()) { box.hidden = true; return; }
    box.hidden = false;
    $('map-notice-text').textContent = 'Where is your CrowdSec server? Choose its city to see attacks fly to it.';
    const action = $('map-notice-action');
    action.textContent = 'Choose city';
    action.onclick = openPicker;
  }

  // ── Choosing the server's place ───────────────────────────────────────────────────────
  // Type a city, US ZIP code or "latitude, longitude" on Dashledge's keyboard. Where Dashledge
  // shows suggestions, matches appear as you type; older Dashledge lists them after Search.
  // Then the place can get the user's own name. Nothing is looked up online: the cities
  // and ZIP codes ship with the widget.

  const picker = $('picker');
  const ASK = {title: 'Where is your CrowdSec server?', placeholder: 'City, US ZIP code, or latitude, longitude', actionLabel: 'Search', maxLength: 80};
  const canSuggest = () => D?.keyboard?.suggestions === true;
  function closePicker() { picker.hidden = true; }

  function noMatch(q) {
    if (/^\d{1,2}$|^\d{6,}$/.test(q)) return `“${q}” isn't a US ZIP code: those have 5 digits.`;
    if (/^\d{3,5}(-\d*)?$/.test(q)) return `No US ZIP code starting ${q.slice(0, 5)} in the Census list. Try a nearby ZIP code or the town's name.`;
    return `No place called “${q}”. Try a bigger city nearby, add a region (“Springfield, IL”), a US ZIP code, or latitude, longitude.`;
  }

  // A stable key for a place, so a tap that lands while the list changes still means it.
  const placeId = p => p.coordinates ? `g:${p.lat},${p.lon}` : p.zip ? `z:${p.zip}` : `c:${p.cc}:${p.lat},${p.lon}:${p.name}`;
  function row(p) {
    const label = M.placeLabel(p);
    if (p.coordinates) return {title: label, detail: 'Latitude, longitude'};
    const cut = label.indexOf(', ');
    const [title, rest] = cut < 0 ? [label, ''] : [label.slice(0, cut), label.slice(cut + 2)];
    return {title, detail: [M.flag(p.cc), rest || M.countryName(p.cc)].filter(Boolean).join(' ')};
  }

  async function openPicker() {
    if (canSuggest()) return typeahead();
    let query;
    try {
      query = await D.keyboard.open(ASK);
    } catch (error) {
      showPicker([], `The keyboard didn't open: ${error.message || error}`);
      return;
    }
    if (query == null) return;
    listMatches(query);
  }

  function listMatches(query) {
    const q = String(query).trim();
    const found = q ? M.searchPlaces(q, PLACES, 8) : [];
    showPicker(found, found.length ? `Places matching “${q}”` : q ? noMatch(q) : 'Type a city, a US ZIP code, or latitude, longitude.');
  }

  async function typeahead() {
    const offered = new Map();
    const zone = M.zonePlace(ZONE, PLACES);
    let choice;
    try {
      choice = await D.keyboard.open({...ASK, suggest(text) {
        const q = text.trim();
        if (!q) {
          if (!zone || !payload?.home) return [];
          return [{id: 'zone', title: `Use this computer's time zone`, detail: zone.name}];
        }
        const found = M.searchPlaces(q, PLACES, 8);
        for (const p of found) offered.set(placeId(p), p);
        return found.length ? found.map(p => ({id: placeId(p), ...row(p)})) : {items: [], note: noMatch(q)};
      }});
    } catch (error) {
      showPicker([], `The keyboard didn't open: ${error.message || error}`);
      return;
    }
    if (!choice) return;
    if (choice.id === 'zone') return choose(null);
    const p = choice.id && offered.get(choice.id);
    if (p) return nameAndSave(p);
    // Search or Enter: the list, as before.
    listMatches(choice.text);
  }

  function showPicker(found, hint) {
    $('picker-hint').textContent = hint;
    const list = $('picker-list');
    list.replaceChildren(...found.map(p => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'picker-item';
      const flagEl = document.createElement('span'); flagEl.className = 'flag'; flagEl.textContent = p.coordinates ? '📍' : M.flag(p.cc);
      const name = document.createElement('span'); name.textContent = M.placeLabel(p);
      b.append(flagEl, name);
      b.addEventListener('click', () => { closePicker(); nameAndSave(p); });
      li.append(b);
      return li;
    }));
    const zone = M.zonePlace(ZONE, PLACES);
    const zoneButton = $('picker-zone');
    zoneButton.hidden = !zone || !payload?.home;
    if (zone) zoneButton.textContent = `Use this computer's time zone (${zone.name})`;
    picker.hidden = false;
  }

  // The user may call the place something of their own, such as "Home lab", shown on the
  // map, Intel and the war board instead of the town. Closing the keyboard, or keeping the
  // place's name, saves the place without one.
  async function nameAndSave(p) {
    const own = M.placeLabel(p);
    let label = '';
    try {
      const keep = {id: 'keep', title: `Keep “${own}”`, detail: 'Use the place’s own name'};
      const typed = await D.keyboard.open({title: 'Name this place', value: p.name || '', placeholder: own, actionLabel: 'Save', maxLength: 60,
        ...(canSuggest() ? {suggest: () => [keep]} : {})});
      const text = typeof typed === 'string' ? typed : typed && typed.id !== 'keep' ? typed.text : '';
      label = String(text || '').trim();
      if (label === p.name || label === own) label = '';
    } catch {}
    await choose(p, label);
  }

  async function choose(p, label = '') {
    try {
      await D.command('set-home', p ? {name: p.name || '', region: p.region || '', cc: p.cc || '', lat: p.lat, lon: p.lon, zip: p.zip || '', near: Boolean(p.near), label} : {clear: true});
      closePicker();
    } catch (error) {
      showPicker([], `Couldn't save it: ${error.message || error}`);
    }
  }

  $('picker-search').addEventListener('click', () => { closePicker(); openPicker(); });
  $('picker-zone').addEventListener('click', () => choose(null));
  $('picker-cancel').addEventListener('click', closePicker);
  for (const id of ['map-place', 'intel-place', 'war-target']) $(id).addEventListener('click', openPicker);

  // The whole-widget states: waiting, not set up, or failing with nothing to show.
  function state() {
    const box = $('state');
    let title = '', detail = '', action = null, label = '';
    if (!payload) {
      title = 'Connecting to CrowdSec…';
      detail = 'Reading alerts from the Local API.';
    } else if (payload.status === 'unconfigured') {
      title = 'Choose a CrowdSec connection';
      detail = 'In Pages & layouts, pick or add a CrowdSec Local API connection for this widget.';
    } else if ((payload.status === 'error' || connectorError) && !(payload.alerts || []).length) {
      title = 'CrowdSec unavailable';
      detail = connectorError || payload.error || 'The Local API did not answer.';
      if (/401|403/.test(detail)) detail += '. Check the machine name and password on the connection, and that the machine is validated (cscli machines list).';
      label = 'Retry';
      action = () => D?.command?.('refresh').catch(() => {});
    }
    const blocked = Boolean(title);
    document.body.classList.toggle('blocked', blocked);
    box.hidden = !blocked;
    if (blocked) {
      if (active) VIEWS[active].stop();
      $('state-title').textContent = title;
      $('state-detail').textContent = detail;
      const button = $('state-action');
      button.hidden = !action;
      button.textContent = label;
      button.onclick = action;
      box.classList.toggle('dl-loading', !payload);
    } else if (active) {
      VIEWS[active].start();
    }
  }

  // ── Dashledge ─────────────────────────────────────────────────────────────────────────

  window.CrowdMap.init();
  window.CrowdWar.init({
    onDefconChange(level, rising) {
      if (!settings.announce || active !== 'wargames') return;
      const line = `DEFCON ${level}. ${rising ? 'Attacks are rising.' : 'Attacks are easing.'} ${model?.totals.lastHour || 0} in the last hour.`;
      D?.speech?.say?.(line).catch(() => {});
    },
  });
  window.CrowdIntel.init({
    async onUnban(ip) {
      const result = await D.command('unban', {ip});
      return result;
    },
  });

  if (D) {
    D.subscribe(s => {
      settings = s.settings || D.settings?.values || {};
      accent = s.theme?.accent || getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || accent;
      applyMode();
      rebuild();
    });
    D.onData(({data, error}) => {
      connectorError = error ? String(error) : null;
      if (data) payload = data;
      rebuild();
    });
  }

  // Ages, ban countdowns and the window move on even without new data.
  setInterval(() => { if (payload) rebuild(); }, 15e3);

  let resizeFrame = 0;
  new ResizeObserver(() => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() => active && VIEWS[active].resize());
  }).observe(document.body);

  document.addEventListener('visibilitychange', () => {
    if (!active || document.body.classList.contains('blocked')) return;
    if (document.hidden) VIEWS[active].stop(); else VIEWS[active].start();
  });

  if (!active) show('map');
  state();
})();
