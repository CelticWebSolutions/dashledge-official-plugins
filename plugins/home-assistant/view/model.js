// What the Home Assistant view shows, as pure functions the tests load with loadViewScript.
// State words follow Home Assistant's own English strings (frontend translations), and
// state colours its --state-*-color tokens (see style.css).
(function (root) {
  const LOOKS = ['edge', 'tiles', 'entities'];
  const APPEARANCES = ['auto', 'light', 'dark'];
  const STALE_AFTER = 60 * 1000;
  const ENTITY = /^[a-z0-9_]+\.[a-z0-9_]+$/;

  function settings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const entities = Array.isArray(s.entities) ? s.entities.filter(id => typeof id === 'string' && (id === '*' || ENTITY.test(id))) : [];
    return {
      entities,
      look: LOOKS.includes(s.look) ? s.look : 'edge',
      areas: s.areas !== false,
      history: s.history !== false,
      appearance: APPEARANCES.includes(s.appearance) ? s.appearance : 'auto',
    };
  }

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

  // Sections to draw: by area in the order each first appears in the list, or one section.
  function sections(ids, entities, areaNames, byArea) {
    const list = ids.map(id => ({id, entity: entities?.[id] || null}));
    if (!byArea) return [{key: '', title: '', items: list}];
    const out = new Map();
    for (const item of list) {
      const area = item.entity?.area && areaNames?.[item.entity.area] ? item.entity.area : '';
      if (!out.has(area)) out.set(area, {key: area, title: area ? String(areaNames[area]) : '', items: []});
      out.get(area).items.push(item);
    }
    // Entities without an area go last, under "Other" when there are areas too.
    const sorted = [...out.values()].sort((a, b) => (!a.key - !b.key));
    if (sorted.length > 1) for (const s of sorted) if (!s.key) s.title = 'Other';
    return sorted;
  }

  // Sections into columns, Home Assistant's masonry way: each to the shortest column so far,
  // by its estimated height, so a wide Edge fills across before it scrolls.
  function columns(heights, count) {
    const n = Math.max(1, Math.min(count, heights.length)), cols = Array.from({length: n}, () => ({height: 0, items: []}));
    heights.forEach((h, i) => {
      const col = cols.reduce((best, c) => (c.height < best.height - 1 ? c : best), cols[0]);
      col.items.push(i);
      col.height += h + 16;
    });
    return cols.map(c => c.items);
  }


  // --- the Edge look ------------------------------------------------------------------
  const ALERT_CLASSES = ['moisture', 'smoke', 'gas', 'carbon_monoxide', 'problem', 'safety', 'tamper', 'heat'];
  const nameOf = e => String(e?.attributes?.friendly_name || e?.id || '');
  // What the Edge look puts where: badges across the top (people, the first temperature and
  // humidity, and anything that needs attention), a hero climate and a hero player, and
  // the rest by room.
  function edgePlan(ids, entities, areaNames, byArea = true) {
    const list = ids.map(id => entities?.[id]).filter(Boolean);
    const of = domain => list.filter(e => domainOf(e.id) === domain);
    const climate = of('climate').find(e => e.state !== 'off' && e.state !== 'unavailable') || of('climate')[0] || null;
    const media = of('media_player').find(e => e.state === 'playing') || of('media_player').find(e => e.state === 'paused') || null;
    const people = of('person');
    const sensor = cls => of('sensor').find(e => e.attributes?.device_class === cls && finite(e.state)) || null;
    const alerts = [];
    for (const e of list) {
      const d = domainOf(e.id), a = e.attributes || {};
      if (d === 'lock' && (e.state === 'unlocked' || e.state === 'open' || e.state === 'jammed')) alerts.push({id: e.id, text: nameOf(e) + ' ' + (e.state === 'jammed' ? 'jammed' : 'unlocked')});
      if (d === 'cover' && ['garage', 'door', 'gate'].includes(a.device_class) && e.state === 'open') alerts.push({id: e.id, text: nameOf(e) + ' open'});
      if (d === 'binary_sensor' && e.state === 'on' && ALERT_CLASSES.includes(a.device_class)) alerts.push({id: e.id, text: nameOf(e) + ': ' + stateText(e)});
    }
    const placed = new Set([climate?.id, media?.id, ...people.map(e => e.id)].filter(Boolean));
    const rest = ids.filter(id => !placed.has(id));
    return {people, temperature: sensor('temperature'), humidity: sensor('humidity'), alerts, climate, media,
      rooms: sections(rest, entities, areaNames, byArea)};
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

  // The ids a placement shows: its saved list, or every offered entity for "All".
  function chosen(prefs, data) {
    if (prefs.entities.length === 1 && prefs.entities[0] === '*') {
      return offers(data?.catalog, data?.areas, 64).map(o => o.value);
    }
    return prefs.entities.slice(0, 64);
  }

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

  // "Updated 3 minutes ago" once the last good read is older than STALE_AFTER.
  function freshness(data, now) {
    if (!data || !data.lastOk) return '';
    if (data.status === 'stale' || now - data.lastOk > STALE_AFTER) return 'Updated ' + relative(data.lastOk, now).toLowerCase();
    return '';
  }

  root.HassModel = {STALE_AFTER, settings, mode, domainOf, offers, stateText, relative, active, icon, color, control, tapAction,
    brightness, dimmable, colorable, stepTarget, sparkline, sections, columns, chosen, edgePlan, dialPoint, dialArc, dial, progress, clock, initials, screen, freshness, number, withUnit, HVAC};
})(typeof window !== 'undefined' ? window : globalThis);
