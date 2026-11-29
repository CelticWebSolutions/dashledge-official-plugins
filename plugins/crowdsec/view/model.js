// Pure helpers the three views share: windowing, aggregation, the DEFCON level and
// formatting. No DOM here, so tests can load it in Node.
(function (root) {
  'use strict';

  const HOUR = 3600e3;

  const names = (() => {
    try { return new Intl.DisplayNames(['en'], {type: 'region'}); } catch { return null; }
  })();

  function countryName(cc) {
    if (!cc || cc.length !== 2) return 'Unknown';
    try { return names?.of(cc) || cc; } catch { return cc; }
  }

  function flag(cc) {
    if (!/^[A-Z]{2}$/.test(cc || '')) return '🏴';
    return String.fromCodePoint(...[...cc].map(c => 0x1f1a5 + c.charCodeAt(0)));
  }

  // crowdsecurity/http-probing → HTTP probing; LePresidente/http-generic-401-bf → HTTP generic 401 BF
  const UPPER = new Set(['http', 'ssh', 'ftp', 'smb', 'rdp', 'sql', 'cve', 'bf', 'xss', 'lfi', 'rce', 'api', 'dns', 'ldap', 'smtp', 'imap', 'pop3', 'vpn', 'wp', 'tcp', 'udp', 'ip', 'ua', 'ai', 'jwt', 'cms', 'php', 'url', 'nginx']);
  function scenarioLabel(scenario) {
    const tail = String(scenario || 'unknown').split('/').pop();
    const words = tail.replace(/[_]+/g, '-').split('-').filter(Boolean);
    const out = words.map((w, i) => {
      const lower = w.toLowerCase();
      if (UPPER.has(lower) || /^cve\d/i.test(w)) return w.toUpperCase();
      return i === 0 ? lower[0].toUpperCase() + lower.slice(1) : lower;
    }).join(' ').replace(/\bCVE (\d{4}) (\d+)/g, 'CVE-$1-$2');
    return out || 'Unknown';
  }
  const scenarioAuthor = scenario => String(scenario || '').includes('/') ? String(scenario).split('/')[0] : '';

  // Where to draw an alert: its GeoIP point, else the middle of its country.
  function locate(alert, geo) {
    if (alert.geo) return {lat: alert.geo[0], lon: alert.geo[1], precise: true};
    const c = geo?.centroids?.[alert.cc];
    return c ? {lat: c[0], lon: c[1], precise: false} : null;
  }

  function bucketPlan(hours) {
    if (hours <= 1) return {count: 12, size: 5 * 60e3};
    if (hours <= 6) return {count: 24, size: 15 * 60e3};
    return {count: 24, size: HOUR};
  }

  // DEFCON from the last hour against the hourly average of the 23 before it.
  // 5: quiet · 4: normal · 3: rising · 2: heavy · 1: under siege.
  function defcon(lastHour, previous, previousHours = 23) {
    if (lastHour <= 0) return 5;
    const baseline = Math.max(1, previous / Math.max(1, previousHours));
    const ratio = lastHour / baseline;
    if (ratio >= 6 && lastHour >= 15) return 1;
    if (ratio >= 3 && lastHour >= 6) return 2;
    if (ratio >= 1.5 && lastHour >= 3) return 3;
    return 4;
  }

  const DEFCON_TEXT = {
    5: 'Quiet. No attacks in the last hour.',
    4: 'Normal background noise.',
    3: 'Attack rate rising above normal.',
    2: 'Heavy attack activity.',
    1: 'Maximum readiness. Sustained attack.',
  };

  function topList(map, n) {
    return [...map.values()].sort((a, b) => b.count - a.count || b.last - a.last).slice(0, n);
  }

  /**
   * Shapes the connector's payload for drawing.
   * @param payload  what connector.js emits
   * @param options  {hours, now, geo}
   */
  function build(payload, {hours = 24, now = Date.now(), geo = null} = {}) {
    const all = Array.isArray(payload?.alerts) ? payload.alerts : [];
    // A busy day may not fit in what the connector can read: then the window starts at
    // the oldest alert it holds, and the labels say so.
    const since = Math.max(now - hours * HOUR, Number(payload?.coveredFrom) || 0);
    const coveredHours = (now - since) / HOUR;
    const partial = coveredHours < hours - 0.05;
    const alerts = all.filter(a => a.at >= since && a.at <= now + 5 * 60e3 && !a.simulated);
    const bans = (payload?.bans || []).filter(b => b.until > now);
    const bannedIps = new Set(bans.map(b => b.ip));

    const points = new Map(), countries = new Map(), scenarios = new Map(), attackers = new Map(), networks = new Map();
    const ips = new Set();
    for (const a of alerts) {
      ips.add(a.ip);
      const where = locate(a, geo);
      if (where) {
        const key = where.precise ? `${where.lat.toFixed(1)},${where.lon.toFixed(1)}` : `cc:${a.cc}`;
        let p = points.get(key);
        if (!p) points.set(key, p = {key, lat: where.lat, lon: where.lon, precise: where.precise, cc: a.cc, count: 0, ips: new Set(), last: 0, lastAlert: null, banned: false});
        p.count++;
        p.ips.add(a.ip);
        if (a.at > p.last) { p.last = a.at; p.lastAlert = a; }
        if (bannedIps.has(a.ip)) p.banned = true;
      }
      const cc = a.cc || '??';
      const c = countries.get(cc) || {cc, name: countryName(a.cc), count: 0, ips: new Set(), last: 0};
      c.count++; c.ips.add(a.ip); c.last = Math.max(c.last, a.at); countries.set(cc, c);

      const s = scenarios.get(a.scenario) || {scenario: a.scenario, label: scenarioLabel(a.scenario), author: scenarioAuthor(a.scenario), count: 0, last: 0};
      s.count++; s.last = Math.max(s.last, a.at); scenarios.set(a.scenario, s);

      const t = attackers.get(a.ip) || {ip: a.ip, cc: a.cc, as: a.as, asn: a.asn, count: 0, events: 0, last: 0, scenario: a.scenario, banned: bannedIps.has(a.ip)};
      t.count++; t.events += a.events || 0;
      if (a.at > t.last) { t.last = a.at; t.scenario = a.scenario; }
      attackers.set(a.ip, t);

      if (a.as) {
        const n = networks.get(a.as) || {as: a.as, asn: a.asn, count: 0, ips: new Set(), last: 0};
        n.count++; n.ips.add(a.ip); n.last = Math.max(n.last, a.at); networks.set(a.as, n);
      }
    }

    const plan = bucketPlan(hours);
    const buckets = new Array(plan.count).fill(0);
    const start = now - plan.count * plan.size;
    for (const a of alerts) {
      const i = Math.floor((a.at - start) / plan.size);
      if (i >= 0 && i < plan.count) buckets[i]++;
    }

    // DEFCON always reads the full 24 hours the connector keeps, whatever the map shows.
    const dayStart = Math.max(now - 24 * HOUR, Number(payload?.coveredFrom) || 0);
    let lastHour = 0, previous = 0;
    for (const a of all) {
      if (a.simulated) continue;
      if (a.at >= now - HOUR) lastHour++;
      else if (a.at >= dayStart) previous++;
    }
    const level = defcon(lastHour, previous, (now - HOUR - dayStart) / HOUR);

    return {
      now, hours, partial,
      span: partial ? `last ${Math.max(1, Math.round(coveredHours))} h` : `${hours} h`,
      spanText: partial ? `the last ${Math.max(1, Math.round(coveredHours))} hours (more than CrowdSec can send at once)` : hours === 1 ? 'the last hour' : `the last ${hours} hours`,
      status: payload?.status || 'loading',
      error: payload?.error || null,
      syncedAt: payload?.syncedAt || null,
      alerts,
      bans,
      points: [...points.values()].sort((a, b) => b.last - a.last),
      countries: topList(countries, 12),
      scenarios: topList(scenarios, 12),
      attackers: topList(attackers, 12),
      networks: topList(networks, 12),
      buckets, bucketSize: plan.size,
      totals: {alerts: alerts.length, ips: ips.size, countries: countries.size, bans: bans.length, lastHour},
      defcon: level,
      defconText: DEFCON_TEXT[level],
      latest: alerts[0] || null,
    };
  }

  // ── Formatting ────────────────────────────────────────────────────────────────────────

  function ago(t, now = Date.now()) {
    const s = Math.max(0, Math.round((now - t) / 1000));
    if (s < 45) return 'now';
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min ago`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h} h ${m % 60 ? (m % 60) + ' min ' : ''}ago`;
    return `${Math.floor(h / 24)} d ago`;
  }

  function remaining(until, now = Date.now()) {
    const m = Math.max(0, Math.round((until - now) / 60e3));
    if (m < 1) return 'under a minute';
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    if (h < 48) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
    return `${Math.round(h / 24)} days`;
  }

  const clock = (t, utc) => {
    const d = new Date(t);
    const p = n => String(n).padStart(2, '0');
    return utc ? `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}` : `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  };

  const number = n => Number(n || 0).toLocaleString('en-US');

  // Equirectangular projection fitted into a box, cropped to the inhabited latitudes.
  function projection(width, height, {north = 78, south = -56, pad = 0} = {}) {
    const span = north - south;
    const scale = Math.min((width - pad * 2) / 360, (height - pad * 2) / span);
    const ox = (width - 360 * scale) / 2, oy = (height - span * scale) / 2;
    return {
      scale, north, south, ox, oy,
      x: lon => ox + (lon + 180) * scale,
      y: lat => oy + (north - lat) * scale,
    };
  }

  // The control point that bows an arc upward, more for longer flights.
  function arcControl(x1, y1, x2, y2, lift = 0.35) {
    const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
    const dx = x2 - x1, dy = y2 - y1;
    const d = Math.hypot(dx, dy) || 1;
    // Perpendicular pointing up the screen.
    let nx = -dy / d, ny = dx / d;
    if (ny > 0) { nx = -nx; ny = -ny; }
    const h = d * lift;
    return [mx + nx * h, my + ny * h];
  }

  const quad = (x1, y1, cx, cy, x2, y2, t) => {
    const u = 1 - t;
    return [u * u * x1 + 2 * u * t * cx + t * t * x2, u * u * y1 + 2 * u * t * cy + t * t * y2];
  };

  // ── Your server's place ───────────────────────────────────────────────────────────────

  const fold = text => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

  const US_STATES = {AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming'};

  const placeOf = c => ({name: c[0], region: c[2], cc: c[3], lat: c[4], lon: c[5]});

  function placeLabel(p) {
    if (!p) return '';
    if (p.label) return p.label;
    if (p.coordinates) return `${p.lat.toFixed(2)}, ${p.lon.toFixed(2)}`;
    const region = p.region && fold(p.region) !== fold(p.name) ? p.region : '';
    const city = [p.name, region, p.cc && p.cc !== 'US' ? countryName(p.cc) : p.cc === 'US' && !region ? 'United States' : ''].filter(Boolean).join(', ');
    return p.zip ? `${p.zip} · ${p.near ? 'near ' : ''}${city}` : city;
  }

  // US ZIP codes: the Census Bureau's point for each, decoded from zips.js on first use.
  let zipIndex = null, zipSource = null;
  function zipPoint(code, zips) {
    if (!zips) return null;
    if (zipSource !== zips) {
      zipIndex = new Map();
      let z = 0, lat = 0, lon = 0;
      for (let i = 0; i < zips.zip.length; i++) {
        z += zips.zip[i]; lat += zips.lat[i]; lon += zips.lon[i];
        zipIndex.set(z, [lat / 100, lon / 100]);
      }
      zipSource = zips;
    }
    return zipIndex.get(Number(code)) || null;
  }

  // The nearest listed city, and how far it is in kilometres.
  function nearestCity(lat, lon, places) {
    let best = null, bestKm = Infinity;
    const k = Math.cos(lat * Math.PI / 180);
    for (const c of places?.cities || []) {
      const km = 111.2 * Math.hypot(c[4] - lat, (c[5] - lon) * k);
      if (km < bestKm) { best = c; bestKm = km; }
    }
    return best ? {city: best, km: bestKm} : null;
  }

  function zipPlace(code, places, zips) {
    const point = zipPoint(code, zips);
    if (!point) return null;
    const [lat, lon] = point;
    const near = nearestCity(lat, lon, places);
    const base = near ? placeOf(near.city) : {name: '', region: '', cc: 'US'};
    return {...base, lat, lon, zip: String(code).padStart(5, '0'), near: !near || near.km > 12};
  }

  // "40.71, -74.01", "40.7128 -74.006" or "40.71N 74.01W".
  function parseCoordinates(text) {
    const m = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*°?\s*([NS])?\s*[,; ]\s*(-?\d{1,3}(?:\.\d+)?)\s*°?\s*([EW])?\s*$/i.exec(String(text || ''));
    if (!m) return null;
    let lat = Number(m[1]), lon = Number(m[3]);
    if (/s/i.test(m[2] || '')) lat = -Math.abs(lat);
    if (/w/i.test(m[4] || '')) lon = -Math.abs(lon);
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return {name: '', region: '', cc: '', lat: Math.round(lat * 100) / 100, lon: Math.round(lon * 100) / 100, coordinates: true};
  }

  // Does a qualifier such as "NY", "New York", "DE" or "Germany" describe this city?
  function qualifies(city, qualifier) {
    const q = fold(qualifier);
    if (!q) return true;
    const cc = city[3], region = fold(city[2]);
    if (q === fold(cc)) return true;
    if (cc === 'US' && US_STATES[q.toUpperCase()] && fold(US_STATES[q.toUpperCase()]) === region) return true;
    if (region.startsWith(q)) return true;
    const country = fold(countryName(cc));
    return country.startsWith(q) || (cc === 'US' && ['usa', 'us', 'united states', 'america'].includes(q)) || (cc === 'GB' && ['uk', 'england', 'scotland', 'wales'].includes(q));
  }

  // "St. Louis" is found as "Saint Louis" and the other way round; so are Mount and Fort.
  const SHORT = {st: 'saint', ste: 'sainte', mt: 'mount', ft: 'fort'};
  const LONG = Object.fromEntries(Object.entries(SHORT).map(([k, v]) => [v, k]));
  const spellOut = name => {
    const words = name.split(' ');
    const swapped = words.map(w => SHORT[w] || LONG[w] || w);
    return swapped.some((w, i) => w !== words[i]) ? swapped.join(' ') : '';
  };

  // Every city's folded names and words, made once per list: typeahead searches on each pause.
  let cityIndex = null, citySource = null;
  function indexCities(places) {
    if (citySource !== places) {
      cityIndex = (places?.cities || []).map(c => {
        const own = [fold(c[0]), fold(c[1])].filter(Boolean);
        const names = [...new Set([...own, ...own.map(spellOut).filter(Boolean)])];
        return {c, names, words: [...new Set(names.flatMap(n => n.split(' ')))]};
      });
      citySource = places;
    }
    return cityIndex;
  }

  // Edits (insert, delete, change, swap two letters) between a and b, or max + 1 once past max.
  function distance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev2 = null, prev = Array.from({length: b.length + 1}, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const row = [i];
      let best = i;
      for (let j = 1; j <= b.length; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        let d = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, prev2[j - 2] + 1);
        row.push(d);
        if (d < best) best = d;
      }
      if (best > max) return max + 1;
      prev2 = prev; prev = row;
    }
    return prev[b.length];
  }

  // Does the start of `name` read as `term` with a typo or two? One for 4–7 letters, two from 8.
  function nearly(name, term) {
    const max = term.length >= 8 ? 2 : 1;
    for (let n = Math.max(1, term.length - max); n <= term.length + max; n++)
      if (n <= name.length && distance(term, name.slice(0, n), max) <= max) return true;
    return false;
  }

  // 4: the whole name · 3: its start · 2: the start of a later word · 1: either, with a typo.
  function rank(entry, term) {
    if (entry.names.includes(term)) return 4;
    if (entry.names.some(n => n.startsWith(term))) return 3;
    if (entry.names.some(n => (' ' + n).includes(' ' + term))) return 2;
    if (term.length >= 4 && (entry.names.some(n => nearly(n, term)) || entry.words.some(w => w.length >= 4 && nearly(w, term)))) return 1;
    return 0;
  }

  // ZIP codes beginning with 3 or 4 typed digits, in order: the list has no populations to rank by.
  let zipList = null, zipListSource = null;
  function zipsStarting(digits, places, zips, limit) {
    if (!zips) return [];
    if (zipListSource !== zips) {
      zipList = [];
      let z = 0;
      for (const step of zips.zip) zipList.push(z += step);
      zipListSource = zips;
    }
    const scale = 10 ** (5 - digits.length), lo = Number(digits) * scale, hi = lo + scale;
    let a = 0, b = zipList.length;
    while (a < b) { const m = (a + b) >> 1; if (zipList[m] < lo) a = m + 1; else b = m; }
    const found = [];
    for (let i = a; i < zipList.length && zipList[i] < hi && found.length < limit; i++) found.push(zipPlace(zipList[i], places, zips));
    return found.filter(Boolean);
  }

  /** Cities matching what the user typed, best match first and the biggest within each: "Buffalo", "bufalo", "Buffalo, NY",
   *  "Springfield Illinois", a US ZIP code or its first digits ("142"), or "40.71, -74.01". Accents and case don't matter. */
  function searchPlaces(query, places, limit = 8, zips = root.CROWDSEC_ZIPS) {
    const coordinates = parseCoordinates(query);
    if (coordinates) return [coordinates];
    const zip = /^\s*(\d{5})(?:-\d{0,4})?\s*$/.exec(String(query || ''));
    if (zip) {
      const found = zipPlace(zip[1], places, zips);
      return found ? [found] : [];
    }
    const prefix = /^\s*(\d{3,4})\s*$/.exec(String(query || ''));
    if (prefix) return zipsStarting(prefix[1], places, zips, limit);
    const cities = indexCities(places);
    // Matches for a name and an optional region or country, with the best tier among them.
    const search = (term, qualifier) => {
      const t = fold(term);
      if (!t) return {best: 0, hits: []};
      const hits = [];
      for (const entry of cities) {
        const r = rank(entry, t);
        if (r && qualifies(entry.c, qualifier)) hits.push([r, entry.c]);
      }
      hits.sort((a, b) => b[0] - a[0] || b[1][6] - a[1][6]);
      return {best: hits[0]?.[0] || 0, hits: hits.slice(0, limit).map(([, c]) => placeOf(c))};
    };
    const text = String(query || '').trim();
    if (text.includes(',')) {
      const [term, ...rest] = text.split(',');
      return search(term, rest.join(' ')).hits;
    }
    // "Springfield Illinois": the last words may be the region or country. A reading that
    // matches better than the whole text with a typo wins.
    let found = search(text, '');
    const words = text.split(/\s+/);
    for (let k = 1; k < words.length && found.best < 2; k++) {
      const again = search(words.slice(0, -k).join(' '), words.slice(-k).join(' '));
      if (again.best > found.best) found = again;
    }
    return found.hits;
  }

  // Where this Mac's time zone points, as a starting guess: the zone's own city.
  function zonePlace(zone, places) {
    const point = places?.zones?.[zone];
    if (!point) return null;
    const cityName = String(zone).split('/').pop().replace(/_/g, ' ');
    const near = (places.cities || []).find(c => Math.abs(c[4] - point[0]) < 0.6 && Math.abs(c[5] - point[1]) < 0.6 && fold(c[0]) === fold(cityName))
      || (places.cities || []).find(c => Math.abs(c[4] - point[0]) < 0.3 && Math.abs(c[5] - point[1]) < 0.3);
    const p = near ? placeOf(near) : {name: cityName, region: '', cc: '', lat: point[0], lon: point[1]};
    return {...p, lat: point[0], lon: point[1], zone, fromZone: true};
  }

  root.CrowdModel = {build, defcon, scenarioLabel, countryName, flag, locate, ago, remaining, clock, number, projection, arcControl, quad, DEFCON_TEXT, HOUR,
    searchPlaces, parseCoordinates, zonePlace, zipPlace, placeLabel};
})(typeof window !== 'undefined' ? window : globalThis);
