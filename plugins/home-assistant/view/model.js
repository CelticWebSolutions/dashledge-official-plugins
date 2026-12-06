// What the Home Assistant view shows, as pure functions the tests load with loadViewScript.
// State words follow Home Assistant's own English strings (frontend translations), and
// state colours its --state-*-color tokens (see style.css).
(function (root) {
  const APPEARANCES = ['auto', 'light', 'dark'];
  const TINTS = {blue: '24,188,242', violet: '139,108,246', green: '43,182,115', amber: '255,179,0', none: ''};
  const ACCENTS = ['widget', 'dashledge'];
  const AREA = /^area:[a-z0-9_]{1,64}$/;
  const STALE_AFTER = 60 * 1000;
  const ENTITY = /^[a-z0-9_]+\.[a-z0-9_]+$/;

  function settings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const list = v => Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
    const favorites = (Array.isArray(s.favorites) ? s.favorites : [])
      .filter(g => g && typeof g === 'object' && Array.isArray(g.items))
      .map(g => ({name: String(g.name || ''), items: list(g.items).filter(v => ENTITY.test(v) || AREA.test(v))}));
    return {
      rooms: Array.isArray(s.rooms) ? list(s.rooms) : ['*'],
      favorites,
      hidden: list(s.hidden).filter(id => ENTITY.test(id)),
      scenes: s.scenes !== false,
      pictures: s.pictures !== false,
      history: s.history !== false,
      tint: Object.hasOwn(TINTS, s.tint) ? s.tint : 'blue',
      accent: ACCENTS.includes(s.accent) ? s.accent : 'widget',
      appearance: APPEARANCES.includes(s.appearance) ? s.appearance : 'auto',
    };
  }
  const tintRgb = prefs => TINTS[prefs.tint] ?? TINTS.blue;
  // The color switches, sliders and rings use: Home Assistant's amber, or Dashledge's
  // highlight (this placement's own when it overrides it).
  const accentColor = (prefs, theme) => prefs.accent === 'dashledge' && /^#[0-9a-f]{3,8}$/i.test(theme?.accent || '') ? theme.accent : '#ffc107';

  function mode(prefs, theme) {
    if (prefs.appearance === 'light' || prefs.appearance === 'dark') return prefs.appearance;
    return theme?.mode === 'light' ? 'light' : 'dark';
  }

  const domainOf = id => String(id).split('.')[0];

  // Domains a person would put on a wall; the rest (speech engines, zones…) aren't offered.
  const HIDDEN = new Set(['stt', 'tts', 'conversation', 'notify', 'geo_location', 'image_processing', 'zone', 'ai_task', 'wake_word', 'assist_satellite', 'tag', 'event', 'update', 'image', 'camera', 'calendar', 'todo', 'date', 'datetime', 'time', 'text', 'number', 'select', 'automation']);
  // Earlier in the list when an offer has to leave some out.
  const RANK = ['light', 'switch', 'climate', 'cover', 'lock', 'media_player', 'fan', 'scene', 'script', 'person', 'binary_sensor', 'sensor', 'input_boolean', 'button', 'input_button', 'vacuum', 'humidifier', 'water_heater', 'valve', 'siren', 'alarm_control_panel', 'device_tracker', 'weather', 'sun', 'remote', 'lawn_mower'];
  const DOMAIN_NAMES = {light: 'Light', switch: 'Switch', climate: 'Climate', cover: 'Cover', lock: 'Lock', media_player: 'Media player', fan: 'Fan',
    scene: 'Scene', script: 'Script', person: 'Person', binary_sensor: 'Binary sensor', sensor: 'Sensor', input_boolean: 'Toggle helper', button: 'Button',
    input_button: 'Button helper', vacuum: 'Vacuum', humidifier: 'Humidifier', water_heater: 'Water heater', valve: 'Valve', siren: 'Siren',
    alarm_control_panel: 'Alarm', device_tracker: 'Device tracker', weather: 'Weather', sun: 'Sun', remote: 'Remote', lawn_mower: 'Lawn mower'};

  // The catalog's rows as objects: [id, name, area, flags].
  function rowsOf(catalog) {
    return (Array.isArray(catalog) ? catalog : []).filter(r => Array.isArray(r) && ENTITY.test(r[0]))
      .map(([id, name, area, flags]) => ({id, name: String(name || id), area: area || '', hiddenInHa: String(flags || '').includes('h'),
        setting: String(flags || '').includes('s')}));
  }
  // Rooms in Home Assistant's order, as [{id, name}].
  function roomList(data) {
    const names = data?.areas || {};
    const order = Array.isArray(data?.order) && data.order.length ? data.order : Object.keys(names);
    return order.filter(id => Object.hasOwn(names, id)).map(id => ({id, name: String(names[id])}));
  }
  // The rooms a placement shows as tabs: its list in its order, or every room for All.
  function tabRooms(prefs, data) {
    const all = roomList(data);
    if (prefs.rooms.length === 1 && prefs.rooms[0] === '*') return all;
    return prefs.rooms.map(id => all.find(r => r.id === id)).filter(Boolean);
  }
  // Domains each room tab shows, in the order its sections come.
  const ROOM_ORDER = ['light', 'climate', 'media_player', 'cover', 'lock', 'fan', 'switch', 'input_boolean', 'vacuum', 'humidifier', 'water_heater',
    'valve', 'lawn_mower', 'alarm_control_panel', 'siren', 'button', 'input_button', 'binary_sensor', 'sensor', 'weather', 'person', 'device_tracker'];
  const SCENE_DOMAINS = new Set(['scene', 'script']);
  // A room's things: not hidden here or in Home Assistant, not a device's settings unless
  // asked, not scenes (those have their own tab), in ROOM_ORDER, at most 64.
  function roomThings(data, prefs, area, withSettings = false) {
    const hidden = new Set(prefs.hidden);
    const rank = id => { const r = ROOM_ORDER.indexOf(domainOf(id)); return r < 0 ? ROOM_ORDER.length : r; };
    const rows = rowsOf(data?.catalog).filter(r => r.area === area && !HIDDEN.has(domainOf(r.id)) && !SCENE_DOMAINS.has(domainOf(r.id)));
    const shown = rows.filter(r => !hidden.has(r.id) && !r.hiddenInHa && (withSettings || !r.setting));
    shown.sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name));
    return {ids: shown.slice(0, 64).map(r => r.id), settings: rows.filter(r => r.setting && !hidden.has(r.id) && !r.hiddenInHa).length};
  }
  // Scenes and scripts by room, rooms in Home Assistant's order, then those without one.
  function sceneGroups(data) {
    const rooms = roomList(data), rows = rowsOf(data?.catalog).filter(r => SCENE_DOMAINS.has(domainOf(r.id)) && !r.hiddenInHa);
    const out = rooms.map(r => ({name: r.name, ids: rows.filter(x => x.area === r.id).map(x => x.id)})).filter(g => g.ids.length);
    const loose = rows.filter(x => !x.area || !rooms.some(r => r.id === x.area)).map(x => x.id);
    if (loose.length) out.unshift({name: 'Whole home', ids: loose});
    return out;
  }
  // The settings' offers: rooms; rooms and things for favorites; things for hidden.
  function roomOffers(data) {
    return roomList(data).map(r => ({value: r.id, label: r.name}));
  }
  function favoriteOffers(data) {
    const rooms = roomList(data).map(r => ({value: 'area:' + r.id, label: r.name, detail: 'Room', group: 'Rooms'}));
    return [...rooms, ...offers(data?.catalog, data?.areas, 512 - rooms.length)];
  }
  function hiddenOffers(data) {
    const names = data?.areas || {};
    const rows = rowsOf(data?.catalog).filter(r => r.area && !HIDDEN.has(domainOf(r.id)) && !r.hiddenInHa);
    return rows.slice(0, 512).sort((a, b) => String(names[a.area]).localeCompare(String(names[b.area])) || a.name.localeCompare(b.name))
      .map(r => ({value: r.id, label: r.name, detail: (DOMAIN_NAMES[domainOf(r.id)] || domainOf(r.id)) + (r.setting ? ' · device setting' : '') + ' · ' + r.id,
        group: String(names[r.area] || '')}));
  }
  // A favorites group that holds only a room is that room, pinned.
  const pinnedRoom = group => group.items.length === 1 && AREA.test(group.items[0]) ? group.items[0].slice(5) : null;
  // Which favorites group holds an item, by index, and whether a room is pinned.
  const groupsWith = (prefs, item) => prefs.favorites.map((g, i) => (g.items.includes(item) ? i : -1)).filter(i => i >= 0);
  const pinnedIndex = (prefs, area) => prefs.favorites.findIndex(g => pinnedRoom(g) === area);
  // The entities the Favorites tab draws: each group's things, and the first things of each
  // pinned room, at most 64.
  function favoriteIds(data, prefs, perRoom = 6) {
    const out = [];
    for (const g of prefs.favorites) {
      const room = pinnedRoom(g);
      if (room) out.push(...roomThings(data, prefs, room).ids.slice(0, perRoom));
      else out.push(...g.items.filter(v => ENTITY.test(v)));
    }
    return [...new Set(out)].slice(0, 64);
  }
  // Change a favorites list: add or take out one item of group `index`, add a group, pin
  // or unpin a room. Returns the new list; the view saves it with settings.set.
  function toggleItem(favorites, index, item) {
    return favorites.map((g, i) => i !== index ? g : {...g, items: g.items.includes(item) ? g.items.filter(v => v !== item) : [...g.items, item].slice(0, 64)});
  }
  function addGroup(favorites, name, items = []) {
    return favorites.length >= 16 ? favorites : [...favorites, {name: String(name || '').trim().slice(0, 32), items}];
  }
  function togglePin(favorites, area, name) {
    const at = favorites.findIndex(g => pinnedRoom(g) === area);
    return at >= 0 ? favorites.filter((_, i) => i !== at) : addGroup(favorites, name, ['area:' + area]);
  }
  const toggleHidden = (prefs, id) => prefs.hidden.includes(id) ? prefs.hidden.filter(x => x !== id) : [...prefs.hidden, id].slice(0, 64);
  // A picture Home Assistant set for an entity, as a path under the connection the
  // manifest's images patterns allow, or ''.
  const PICTURE = [/^local\/[A-Za-z0-9._~-]+(\/[A-Za-z0-9._~-]+){0,2}$/, /^api\/image\/serve\/[A-Za-z0-9._~-]+\/[A-Za-z0-9._~-]+$/,
    /^api\/(image_proxy|media_player_proxy)\/[a-z0-9_]+\.[a-z0-9_]+(\?[A-Za-z0-9\-_.~=&,:%+]{0,200})?$/];
  function picture(e) {
    const raw = String(e?.attributes?.entity_picture || '');
    if (!raw.startsWith('/')) return '';
    const path = raw.slice(1);
    if (path.split('?')[0].split('/').some(part => part === '.' || part === '..')) return '';
    return PICTURE.some(re => re.test(path)) ? path : '';
  }
  // A room's rail line: "2 on · 71°", "All off", or its temperature alone.
  function roomLine(summary) {
    if (!summary) return '';
    const parts = [];
    if (summary.of) parts.push(summary.on ? summary.on + ' on' : 'All off');
    if (summary.temp !== null && summary.temp !== undefined) parts.push(number(summary.temp, Number.isInteger(summary.temp) ? 0 : 1) + '°');
    return parts.join(' · ');
  }

  // The settings list: every entity a person might show, at most 512, grouped by area
  // (areas in name order, entities without one last), each with its entity ID beneath.
  function offers(catalog, areaNames, limit = 512) {
    const names = areaNames && typeof areaNames === 'object' ? areaNames : {};
    const list = (Array.isArray(catalog) ? catalog : [])
      .filter(row => Array.isArray(row) && ENTITY.test(row[0]) && !HIDDEN.has(domainOf(row[0])))
      .map(([id, name, area]) => ({id, name: String(name || id), area: area && names[area] ? String(names[area]) : ''}));
    const rank = id => { const r = RANK.indexOf(domainOf(id)); return r < 0 ? RANK.length : r; };
    const kept = list.length > limit ? [...list].sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id)).slice(0, limit) : list;
    kept.sort((a, b) => (!a.area - !b.area) || a.area.localeCompare(b.area) || a.name.localeCompare(b.name));
    return kept.map(e => ({value: e.id, label: e.name, detail: (DOMAIN_NAMES[domainOf(e.id)] || domainOf(e.id)) + ' · ' + e.id, ...(e.area ? {group: e.area} : {})}));
  }

  // --- numbers and words --------------------------------------------------------------
  const finite = v => v !== null && v !== '' && Number.isFinite(Number(v));
  function number(value, digits) {
    const n = Number(value);
    if (!Number.isFinite(n)) return String(value);
    const d = digits ?? (Number.isInteger(n) ? 0 : Math.abs(n) >= 100 ? 0 : 1);
    return n.toLocaleString('en-US', {minimumFractionDigits: d, maximumFractionDigits: d});
  }
  // Home Assistant puts no space before % and °, a space before other units.
  const withUnit = (text, unit) => !unit ? text : (unit === '%' || unit === '°') ? text + unit : text + ' ' + unit;
  const cap = s => s ? s[0].toUpperCase() + s.slice(1) : s;
  const words = s => cap(String(s).replace(/_/g, ' '));

  const BINARY = {
    battery: ['Low', 'Normal'], battery_charging: ['Charging', 'Not charging'], carbon_monoxide: ['Detected', 'Clear'], cold: ['Cold', 'Normal'],
    connectivity: ['Connected', 'Disconnected'], door: ['Open', 'Closed'], garage_door: ['Open', 'Closed'], gas: ['Detected', 'Clear'],
    heat: ['Hot', 'Normal'], light: ['Light detected', 'No light'], lock: ['Unlocked', 'Locked'], moisture: ['Wet', 'Dry'],
    motion: ['Detected', 'Clear'], moving: ['Moving', 'Not moving'], occupancy: ['Detected', 'Clear'], opening: ['Open', 'Closed'],
    plug: ['Plugged in', 'Unplugged'], power: ['Power detected', 'No power'], presence: ['Home', 'Away'], problem: ['Problem', 'OK'],
    running: ['Running', 'Not running'], safety: ['Unsafe', 'Safe'], smoke: ['Detected', 'Clear'], sound: ['Detected', 'Clear'],
    tamper: ['Tampering detected', 'Clear'], update: ['Update available', 'Up-to-date'], vibration: ['Detected', 'Clear'], window: ['Open', 'Closed'],
  };
  const HVAC = {off: 'Off', heat: 'Heat', cool: 'Cool', heat_cool: 'Heat/Cool', auto: 'Auto', dry: 'Dry', fan_only: 'Fan only'};
  const ACTION = {heating: 'Heating', cooling: 'Cooling', drying: 'Drying', idle: 'Idle', off: 'Off', fan: 'Fan', preheating: 'Preheating', defrosting: 'Defrosting'};
  const STATES = {on: 'On', off: 'Off', open: 'Open', closed: 'Closed', opening: 'Opening', closing: 'Closing', locked: 'Locked', unlocked: 'Unlocked',
    locking: 'Locking', unlocking: 'Unlocking', jammed: 'Jammed', playing: 'Playing', paused: 'Paused', idle: 'Idle', standby: 'Standby',
    buffering: 'Buffering', home: 'Home', not_home: 'Away', unavailable: 'Unavailable', unknown: 'Unknown', above_horizon: 'Above horizon', below_horizon: 'Below horizon',
    cleaning: 'Cleaning', docked: 'Docked', returning: 'Returning', error: 'Error'};

  const unavailable = e => !e || e.state === 'unavailable';

  // The tile's second line, as Home Assistant's tile card writes it.
  function stateText(e, now = Date.now()) {
    if (!e) return 'Not found';
    const a = e.attributes || {}, domain = domainOf(e.id), s = e.state;
    if (s === 'unavailable') return 'Unavailable';
    if (domain === 'scene') return finite(Date.parse(s)) ? 'Activated ' + relative(Date.parse(s), now).toLowerCase() : 'Not activated yet';
    if (s === 'unknown') return 'Unknown';
    switch (domain) {
      case 'light':
        return s === 'on' && finite(a.brightness) ? 'On · ' + Math.max(1, Math.round(a.brightness / 255 * 100)) + '%' : STATES[s] || words(s);
      case 'fan':
        return s === 'on' && finite(a.percentage) ? 'On · ' + Math.round(a.percentage) + '%' : STATES[s] || words(s);
      case 'cover':
        return (STATES[s] || words(s)) + (s === 'open' && finite(a.current_position) && a.current_position < 100 ? ' · ' + a.current_position + '%' : '');
      case 'climate': {
        const action = a.hvac_action && a.hvac_action !== 'off' ? ACTION[a.hvac_action] || words(a.hvac_action) : HVAC[s] || words(s);
        const unit = a.temperature_unit || '°';
        if (s === 'off') return 'Off';
        if (finite(a.target_temp_low) && finite(a.target_temp_high)) return action + ' · ' + number(a.target_temp_low) + '–' + number(a.target_temp_high) + '°';
        return finite(a.temperature) ? action + ' · ' + withUnit(number(a.temperature), unit === '°' ? '°' : unit) : action;
      }
      case 'media_player': {
        const what = [a.media_title, a.media_artist || a.media_series_title || a.app_name].filter(Boolean).join(' · ');
        return s === 'playing' || s === 'paused' ? (what || STATES[s]) : STATES[s] || words(s);
      }
      case 'sensor': {
        if (a.device_class === 'timestamp') return relative(Date.parse(s), now);
        return finite(s) ? withUnit(number(s), a.unit_of_measurement) : withUnit(words(s), '');
      }
      case 'binary_sensor': {
        const pair = BINARY[a.device_class];
        return pair ? (s === 'on' ? pair[0] : pair[1]) : STATES[s] || words(s);
      }
      case 'script':
      case 'button':
      case 'input_button':
        return finite(Date.parse(s)) ? relative(Date.parse(s), now) : s === 'on' ? 'Running' : STATES[s] || words(s);
      default:
        return STATES[s] || (finite(s) ? withUnit(number(s), a.unit_of_measurement) : words(s));
    }
  }

  function relative(t, now) {
    if (!Number.isFinite(t)) return 'Unknown';
    const s = Math.round((now - t) / 1000), future = s < 0, n = Math.abs(s);
    const text = n < 45 ? 'just now' : n < 90 ? '1 minute' : n < 3600 ? Math.round(n / 60) + ' minutes' : n < 5400 ? '1 hour' :
      n < 86400 ? Math.round(n / 3600) + ' hours' : n < 172800 ? '1 day' : Math.round(n / 86400) + ' days';
    return text === 'just now' ? 'Just now' : future ? 'In ' + text : cap(text) + ' ago';
  }

  // --- icons and colours --------------------------------------------------------------
  const ICONS = {
    light: ['lightbulb', 'lightbulb-outline'], switch: ['toggle-switch-variant', 'toggle-switch-variant-off'], input_boolean: ['toggle-switch-variant', 'toggle-switch-variant-off'],
    fan: ['fan', 'fan-off'], climate: ['thermostat', 'thermostat'], lock: ['lock', 'lock-open-variant'], media_player: ['speaker', 'speaker-off'],
    scene: ['palette', 'palette'], script: ['script-text', 'script-text'], button: ['gesture-tap-button', 'gesture-tap-button'], input_button: ['gesture-tap-button', 'gesture-tap-button'],
    person: ['account', 'account'], device_tracker: ['map-marker', 'map-marker'], sensor: ['eye', 'eye'], binary_sensor: ['radiobox-marked', 'radiobox-blank'],
    vacuum: ['robot-vacuum', 'robot-vacuum'], siren: ['bell-ring', 'bell'], weather: ['weather-sunny', 'weather-sunny'], sun: ['weather-sunny', 'weather-night'],
    remote: ['power', 'power'], humidifier: ['water-percent', 'water-percent'], water_heater: ['thermometer', 'thermometer'], valve: ['water', 'water-off'],
    alarm_control_panel: ['shield-check', 'shield-alert'],
  };
  const SENSOR_ICONS = {temperature: 'thermometer', humidity: 'water-percent', power: 'flash', energy: 'lightning-bolt', carbon_dioxide: 'molecule-co2',
    carbon_monoxide: 'molecule-co', battery: 'battery', pressure: 'gauge', gas: 'gauge', timestamp: 'clock-outline', enum: 'eye'};
  const BINARY_ICONS = {door: ['door-open', 'door-closed'], garage_door: ['garage-open', 'garage'], window: ['window-open', 'window-closed'], opening: ['door-open', 'door-closed'],
    motion: ['motion-sensor', 'motion-sensor-off'], occupancy: ['home', 'home-outline'], presence: ['home', 'home-export-outline'], moisture: ['water', 'water-off'],
    smoke: ['smoke-detector-alert', 'smoke-detector'], battery: ['battery-alert', 'battery'], battery_charging: ['battery-charging', 'battery'],
    problem: ['alert-circle', 'check-circle'], safety: ['alert-circle', 'check-circle'], plug: ['power-plug', 'power-plug-off'], power: ['power-plug', 'power-plug-off']};
  const COVER_ICONS = {garage: ['garage-open', 'garage'], door: ['door-open', 'door-closed'], blind: ['blinds-open', 'blinds'], curtain: ['curtains', 'curtains-closed'],
    shutter: ['window-shutter-open', 'window-shutter'], window: ['window-open', 'window-closed']};

  function active(e) {
    if (!e || unavailable(e)) return false;
    const s = e.state, domain = domainOf(e.id);
    if (domain === 'climate') return s !== 'off';
    if (domain === 'lock') return s !== 'unknown';
    if (domain === 'cover') return s === 'open' || s === 'opening' || s === 'closing';
    if (domain === 'media_player') return ['playing', 'paused', 'on', 'buffering'].includes(s);
    if (domain === 'person' || domain === 'device_tracker') return s !== 'not_home' && s !== 'unknown';
    if (domain === 'sensor') return true;
    if (['scene', 'script', 'button', 'input_button'].includes(domain)) return true;
    return s === 'on' || s === 'open' || s === 'home' || s === 'cleaning';
  }

  // An "mdi:name" icon we carry, else the domain's own for its state.
  function icon(e, have = () => true) {
    const a = e?.attributes || {}, domain = domainOf(e?.id), on = active(e);
    const own = typeof a.icon === 'string' && a.icon.startsWith('mdi:') ? a.icon.slice(4) : '';
    if (own && have(own)) return own;
    if (domain === 'sensor') return SENSOR_ICONS[a.device_class] || 'eye';
    if (domain === 'binary_sensor' && BINARY_ICONS[a.device_class]) return BINARY_ICONS[a.device_class][on ? 0 : 1];
    if (domain === 'cover') return (COVER_ICONS[a.device_class] || ['window-shutter-open', 'window-shutter'])[on ? 0 : 1];
    if (domain === 'lock') return e.state === 'jammed' ? 'lock-alert' : e.state === 'locked' ? 'lock' : 'lock-open-variant';
    if (domain === 'person' && e.state === 'not_home') return 'home-export-outline';
    if (domain === 'media_player' && a.device_class === 'tv') return on ? 'television' : 'television-off';
    if (domain === 'climate') return {heat: 'fire', cool: 'snowflake', heat_cool: 'sun-snowflake-variant', auto: 'autorenew', dry: 'water-percent', fan_only: 'fan'}[e.state] || 'thermostat';
    return (ICONS[domain] || ['eye', 'eye'])[on ? 0 : 1];
  }

  // The CSS colour of the tile's icon: a token name from style.css, or the light's own colour.
  function color(e) {
    if (!e || unavailable(e)) return {token: 'unavailable'};
    const a = e.attributes || {}, domain = domainOf(e.id), s = e.state;
    if (!active(e)) return {token: 'inactive'};
    switch (domain) {
      case 'light':
        return Array.isArray(a.rgb_color) && a.rgb_color.length === 3 && a.color_mode !== 'color_temp' && a.color_mode !== 'brightness' && a.color_mode !== 'onoff'
          ? {rgb: a.rgb_color} : {token: 'light'};
      case 'climate': {
        const mode = {heating: 'heat', cooling: 'cool', drying: 'dry', fan: 'fan_only'}[a.hvac_action] || s;
        return {token: 'climate-' + (['heat', 'cool', 'heat_cool', 'auto', 'dry', 'fan_only'].includes(mode) ? mode : 'auto')};
      }
      case 'lock': return {token: 'lock-' + (['locked', 'unlocked', 'jammed', 'open'].includes(s) ? s : 'locking')};
      case 'cover': return {token: 'cover'};
      case 'media_player': return {token: 'media'};
      case 'person': case 'device_tracker': return {token: s === 'home' ? 'home' : 'away'};
      case 'fan': return {token: 'fan'};
      case 'binary_sensor': return {token: ['battery', 'carbon_monoxide', 'gas', 'heat', 'lock', 'moisture', 'problem', 'safety', 'smoke', 'sound', 'tamper'].includes(a.device_class) ? 'alert' : 'active'};
      case 'sensor':
        if (a.device_class === 'battery' && finite(s)) return {token: Number(s) <= 20 ? 'battery-low' : Number(s) <= 50 ? 'battery-medium' : 'battery-high'};
        return {token: 'sensor'};
      case 'scene': case 'script': case 'button': case 'input_button': return {token: 'action'};
      default: return {token: 'active'};
    }
  }

  // What tapping the tile's icon does, and what controls its feature row offers.
  function control(e) {
    if (!e || unavailable(e)) return 'none';
    const domain = domainOf(e.id);
    if (['light', 'switch', 'input_boolean', 'fan'].includes(domain)) return 'toggle';
    if (['scene', 'script', 'button', 'input_button'].includes(domain)) return 'run';
    if (['lock', 'cover', 'climate', 'media_player'].includes(domain)) return domain;
    return 'none';
  }

  // The service a tap on the icon calls, or null. Locks always ask first.
  function tapAction(e) {
    const domain = domainOf(e?.id), c = control(e);
    if (c === 'toggle') return {service: 'toggle'};
    if (c === 'run') return {service: domain === 'button' || domain === 'input_button' ? 'press' : 'turn_on'};
    if (c === 'cover') return {service: e.state === 'open' || e.state === 'opening' ? 'close_cover' : 'open_cover'};
    if (c === 'media_player') return {service: 'media_play_pause'};
    if (c === 'lock') return {service: e.state === 'locked' ? 'unlock' : 'lock', confirm: e.state === 'locked'};
    return null;
  }

  const brightness = e => finite(e?.attributes?.brightness) && e.state === 'on' ? Math.max(1, Math.round(e.attributes.brightness / 255 * 100)) : 0;
  const dimmable = e => (e?.attributes?.supported_color_modes || []).some(m => m !== 'onoff');
  const colorable = e => (e?.attributes?.supported_color_modes || []).some(m => ['hs', 'rgb', 'rgbw', 'rgbww', 'xy'].includes(m));

  // Target temperature after one step up (+1) or down (-1), kept inside the entity's range.
  function stepTarget(e, step) {
    const a = e?.attributes || {};
    if (!finite(a.temperature)) return null;
    const size = finite(a.target_temp_step) ? Number(a.target_temp_step) : (a.temperature_unit === '°F' || Number(a.max_temp) > 50 ? 1 : 0.5);
    const lo = finite(a.min_temp) ? Number(a.min_temp) : 7, hi = finite(a.max_temp) ? Number(a.max_temp) : 35;
    const next = Math.round((Number(a.temperature) + step * size) / size) * size;
    return Math.min(hi, Math.max(lo, Math.round(next * 10) / 10));
  }

  // A sparkline's SVG path through the points (nulls skipped) in a w × h box.
  function sparkline(points, w, h, pad = 2) {
    const values = (points || []).map(v => (v === null || v === undefined ? null : Number(v)));
    const real = values.filter(v => Number.isFinite(v));
    if (real.length < 2) return '';
    let lo = Math.min(...real), hi = Math.max(...real);
    if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
    const step = w / (values.length - 1);
    let d = '', pen = false;
    values.forEach((v, i) => {
      if (!Number.isFinite(v)) { pen = false; return; }
      const x = Math.round(i * step * 10) / 10, y = Math.round((pad + (h - 2 * pad) * (1 - (v - lo) / (hi - lo))) * 10) / 10;
      d += (pen ? 'L' : 'M') + x + ' ' + y;
      pen = true;
    });
    return d;
  }

  // The thermostat dial: a 270° arc from min to max, open at the bottom, as Home Assistant's.
  const DIAL_FROM = 135, DIAL_SWEEP = 270;
  function dialPoint(t, r, c = 100) {
    const a = (DIAL_FROM + DIAL_SWEEP * Math.max(0, Math.min(1, t))) * Math.PI / 180;
    return [Math.round((c + r * Math.cos(a)) * 100) / 100, Math.round((c + r * Math.sin(a)) * 100) / 100];
  }
  function dialArc(t0, t1, r, c = 100) {
    const a = Math.max(0, Math.min(1, t0)), b = Math.max(a, Math.min(1, t1));
    const [x0, y0] = dialPoint(a, r, c), [x1, y1] = dialPoint(b, r, c);
    const large = (b - a) * DIAL_SWEEP > 180 ? 1 : 0;
    return 'M' + x0 + ' ' + y0 + 'A' + r + ' ' + r + ' 0 ' + large + ' 1 ' + x1 + ' ' + y1;
  }
  // Where the dial's arcs and marks fall for a climate entity, as fractions of its range.
  function dial(e) {
    const a = e?.attributes || {};
    const lo = finite(a.min_temp) ? Number(a.min_temp) : 7, hi = finite(a.max_temp) ? Number(a.max_temp) : 35;
    const at = v => (finite(v) ? (Number(v) - lo) / (hi - lo || 1) : null);
    const dual = finite(a.target_temp_low) && finite(a.target_temp_high);
    return {lo, hi, current: at(a.current_temperature), target: dual ? null : at(a.temperature),
      low: dual ? at(a.target_temp_low) : null, high: dual ? at(a.target_temp_high) : null};
  }
  // Media progress at `now`: position plus the time since Home Assistant last reported it.
  function progress(e, now = Date.now()) {
    const a = e?.attributes || {};
    if (!finite(a.media_duration) || !finite(a.media_position) || Number(a.media_duration) <= 0) return null;
    const since = e.state === 'playing' && a.media_position_updated_at ? Math.max(0, (now - Date.parse(a.media_position_updated_at)) / 1000) : 0;
    const position = Math.min(Number(a.media_duration), Number(a.media_position) + (Number.isFinite(since) ? since : 0));
    return {position, duration: Number(a.media_duration), fraction: position / Number(a.media_duration)};
  }
  const clock = seconds => {
    const s = Math.max(0, Math.round(seconds)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(r).padStart(2, '0');
  };
  const initials = name => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?';

  // Which whole-widget screen shows, if any.
  function screen(data, ids, stopped) {
    if (stopped && !data) return 'stopped';
    if (!data) return 'loading';
    if (data.status === 'refused') return 'refused';
    // Failing with nothing read since the connector started: a restart while it's down.
    if ((data.status === 'error' || data.status === 'stale') && !data.count) return 'unavailable';
    if (data.status === 'connecting' && !data.count) return 'loading';
    if (!ids.length) return 'empty';
    return 'ready';
  }

  // "Rooms didn’t load" while Home Assistant refuses the areas template (the connector's
  // areasError), else "Updated 3 minutes ago" once the last good read is older than STALE_AFTER.
  function freshness(data, now) {
    if (!data || !data.lastOk) return '';
    if (data.areasError) return 'Rooms didn’t load';
    if (data.status === 'stale' || now - data.lastOk > STALE_AFTER) return 'Updated ' + relative(data.lastOk, now).toLowerCase();
    return '';
  }


  // --- what a tap should show at once --------------------------------------------------
  // The view shows a call's result as soon as it's sent and keeps it until Home Assistant
  // agrees. `expect` returns the entity as the call will leave it, and the fields that say so,
  // or null for a call whose result can't be known (a scene, a script, a button, Next track).
  // `last` is the light's last brightness while on (0-255): Home Assistant turns it back on there.
  const ON_OFF = new Set(['light', 'switch', 'fan', 'input_boolean', 'automation', 'siren', 'humidifier', 'climate', 'media_player', 'remote', 'water_heater', 'vacuum']);
  function expect(e, service, extra = {}, last) {
    if (!e || typeof e !== 'object') return null;
    const domain = domainOf(e.id), a = {...(e.attributes || {})};
    let state = e.state;
    const keys = [];
    const set = (key, value) => { a[key] = value; keys.push(key); };
    const turn = on => {
      state = on ? 'on' : 'off';
      keys.push('state');
      if (domain === 'light') a.brightness = on ? (finite(a.brightness) && a.brightness > 0 ? a.brightness : finite(last) ? last : 255) : null;
    };
    if (service === 'toggle' && ON_OFF.has(domain)) turn(e.state !== 'on');
    else if ((service === 'turn_on' || service === 'turn_off') && ON_OFF.has(domain)) {
      if (service === 'turn_off' && domain === 'media_player') { state = 'off'; keys.push('state'); }
      else if (domain !== 'media_player') turn(service === 'turn_on');
      else return null;
      if (domain === 'light' && service === 'turn_on' && finite(extra.brightness_pct)) {
        set('brightness', Math.max(1, Math.round(Number(extra.brightness_pct) / 100 * 255)));
      }
      if (domain === 'light' && service === 'turn_on' && (extra.color_temp_kelvin || extra.rgb_color)) return keys.includes('state') && e.state !== 'on' ? {entity: {...e, state, attributes: a}, keys} : null;
    } else if (service === 'set_percentage' && domain === 'fan' && finite(extra.percentage)) {
      state = Number(extra.percentage) > 0 ? 'on' : 'off'; keys.push('state'); set('percentage', Number(extra.percentage));
    } else if (service === 'set_cover_position' && finite(extra.position)) set('current_position', Number(extra.position));
    else if (service === 'open_cover' || service === 'close_cover') { state = service === 'open_cover' ? 'opening' : 'closing'; keys.push('state'); }
    else if (service === 'media_play_pause') { state = e.state === 'playing' ? 'paused' : 'playing'; keys.push('state'); }
    else if (service === 'volume_set' && finite(extra.volume_level)) set('volume_level', Number(extra.volume_level));
    else if (service === 'volume_mute' && typeof extra.is_volume_muted === 'boolean') set('is_volume_muted', extra.is_volume_muted);
    else if (service === 'lock' || service === 'unlock') { state = service === 'lock' ? 'locking' : 'unlocking'; keys.push('state'); }
    else if (service === 'set_hvac_mode' && typeof extra.hvac_mode === 'string') { state = extra.hvac_mode; keys.push('state'); }
    else return null;
    return {entity: {...e, state, attributes: a}, keys};
  }
  // Whether Home Assistant's reading `now` settles what `want` expected of `base`: every
  // expected field arrived (numbers within a step of rounding), or the state moved somewhere
  // else on its own (a lock goes straight to locked, a light that refused stays as it was is
  // left to the timeout).
  const NEAR = {brightness: 3, volume_level: 0.02, percentage: 1, current_position: 1};
  function agrees(now, want) {
    if (!now || !want) return true;
    const field = (e, key) => key === 'state' ? e.state : e.attributes?.[key];
    const same = (key, x, y) => NEAR[key] !== undefined && finite(x) && finite(y) ? Math.abs(Number(x) - Number(y)) <= NEAR[key] : x === y;
    if (want.keys.every(key => same(key, field(now, key), field(want.entity, key)))) return true;
    return want.keys.includes('state') && now.state !== want.base && now.state !== want.entity.state;
  }

  root.HassModel = {expect, agrees, STALE_AFTER, settings, mode, domainOf, offers, stateText, relative, active, icon, color, control, tapAction,
    brightness, dimmable, colorable, stepTarget, sparkline, dialPoint, dialArc, dial, progress, clock, initials, screen, freshness, number, withUnit, HVAC,
    tintRgb, accentColor, rowsOf, roomList, tabRooms, roomThings, sceneGroups, roomOffers, favoriteOffers, hiddenOffers, pinnedRoom, groupsWith,
    pinnedIndex, favoriteIds, toggleItem, addGroup, togglePin, toggleHidden, picture, roomLine};
})(typeof window !== 'undefined' ? window : globalThis);
