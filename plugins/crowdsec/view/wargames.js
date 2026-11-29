// The war board: a vector world on a missile-warning display. Each alert is a launch
// from its source to your server. A launch from an IP CrowdSec has banned is shot down
// short of the target; the rest strike it. A teletype logs every track.
(function (root) {
  'use strict';
  const M = root.CrowdModel, C = root.CrowdCanvas;

  const BLUE = '#2f8cff', RED = '#ff2b2b', WHITE = '#e8f4ff', GREEN = '#41ff8a';
  const $ = id => document.getElementById(id);

  let canvas, model = null, home = null, hostName = 'YOUR SERVER', running = false, frame = 0;
  let size = null, proj = null, base = null, rect = null;
  let lastDefcon = null, announce = false, onDefcon = null;
  const launcher = new C.Launcher({replayEvery: 1600, duration: 3000, max: 24});
  const bursts = [];

  // ── Teletype ──────────────────────────────────────────────────────────────────────────
  // Types one line at a time into a single text node. Lines are added and dropped one at a
  // time, and the row count is measured only on layout, so typing never rebuilds the
  // teletype or makes the page recalculate its styles.
  const tty = {queue: [], typing: null, text: null, pos: 0, last: 0, rows: 8, booted: false};
  function say(text, cls) { tty.queue.push({text, cls}); if (tty.queue.length > 30) tty.queue.splice(0, tty.queue.length - 30); }
  function ttyMeasure() {
    const el = $('war-tty');
    if (!el || !el.clientHeight) return;   // hidden: keep the lines for when it shows
    const lineHeight = parseFloat(getComputedStyle(el).fontSize) * 1.08 || 20;
    tty.rows = Math.max(3, Math.floor((el.clientHeight - 6) / lineHeight));
    while (el.childElementCount > tty.rows) el.firstElementChild.remove();
  }
  function ttyTick(now) {
    const el = $('war-tty');
    if (!el) return;
    if (!tty.typing && tty.queue.length) {
      tty.typing = tty.queue.shift();
      tty.pos = 0;
      const line = document.createElement('div');
      line.className = 'tty-line' + (tty.typing.cls ? ' ' + tty.typing.cls : '');
      tty.text = document.createTextNode('');
      line.append(tty.text);
      el.append(line);
      if (el.childElementCount > tty.rows) el.firstElementChild.remove();
      el.classList.add('typing');
    }
    // About 30 steps a second, a few characters each: as fast as before, half the repaints.
    if (tty.typing && now - tty.last > 32) {
      tty.last = now;
      tty.pos = Math.min(tty.typing.text.length, tty.pos + (tty.queue.length > 4 ? 12 : 6));
      tty.text.data = tty.typing.text.slice(0, tty.pos);
      if (tty.pos >= tty.typing.text.length) { tty.typing = null; if (!tty.queue.length) el.classList.remove('typing'); }
    }
  }

  const pad = (s, n) => String(s).toUpperCase().slice(0, n).padEnd(n, ' ');
  function trackLine(alert, live, intercepted) {
    const when = M.clock(alert.at, true).slice(0, 5) + 'Z';
    const ip = alert.ip.length > 15 ? alert.ip.slice(0, 14) + '…' : alert.ip;
    return `${when} ${live ? 'LAUNCH' : 'TRACK '} ${pad(alert.cc || '??', 2)} ${ip.padEnd(15)} ${pad(M.scenarioLabel(alert.scenario), 18)} ${intercepted ? 'INTERCEPT' : 'IMPACT'}`;
  }

  // ── Drawing ───────────────────────────────────────────────────────────────────────────

  let laidOut = '';
  function layout() {
    size = C.fit(canvas);
    ttyMeasure();
    // The map takes everything the stylesheet's panels leave: right of the status column
    // on a full Edge page, or between the title and the teletype in a smaller placement.
    const box = sel => document.querySelector(sel)?.getBoundingClientRect();
    const side = box('.war-side');
    const column = side && side.width > 0 && side.width < size.w * 0.6;
    const pad = 8;
    if (column) {
      rect = {x: side.right + pad, y: pad, w: size.w - side.right - pad * 2, h: size.h - pad * 2};
    } else {
      const head = box('.war-head'), tty = box('.war-tty');
      const top = (head?.bottom || size.h * 0.12) + pad;
      const bottom = (tty?.top || size.h * 0.8) - pad;
      rect = {x: pad, y: top, w: size.w - pad * 2, h: Math.max(60, bottom - top)};
    }
    // A resize that changes nothing keeps the drawn board.
    const key = [size.w, size.h, size.dpr, rect.x, rect.y, rect.w, rect.h].map(Math.round).join();
    if (key === laidOut && base) return;
    laidOut = key;
    const p = M.projection(rect.w, rect.h, {north: 78, south: -56, pad: 2});
    proj = {...p, x: lon => rect.x + p.x(lon), y: lat => rect.y + p.y(lat)};
    drawBase();
    sprites();
  }

  function polyline(g, flat) {
    g.beginPath();
    let prevLon = null;
    for (let i = 0; i < flat.length; i += 2) {
      const lon = flat[i], lat = flat[i + 1];
      const x = proj.x(lon), y = proj.y(Math.max(proj.south, Math.min(proj.north, lat)));
      if (prevLon === null || Math.abs(lon - prevLon) > 180) g.moveTo(x, y); else g.lineTo(x, y);
      prevLon = lon;
    }
    g.stroke();
  }

  function drawBase() {
    const {w, h, dpr} = size;
    base = C.layer(w, h, dpr);
    const g = base.ctx;
    g.fillStyle = '#010308';
    g.fillRect(0, 0, w, h);
    // Map frame and graticule.
    const x0 = proj.x(-180), x1 = proj.x(180), y0 = proj.y(proj.north), y1 = proj.y(proj.south);
    g.strokeStyle = 'rgba(47,140,255,0.13)';
    g.lineWidth = 1;
    g.setLineDash([2, 5]);
    g.beginPath();
    for (let lon = -165; lon < 180; lon += 15) { g.moveTo(proj.x(lon), y0); g.lineTo(proj.x(lon), y1); }
    for (let lat = -45; lat <= 75; lat += 15) { g.moveTo(x0, proj.y(lat)); g.lineTo(x1, proj.y(lat)); }
    g.stroke();
    g.setLineDash([]);
    g.strokeStyle = 'rgba(47,140,255,0.45)';
    g.strokeRect(x0 - 0.5, y0 - 0.5, x1 - x0 + 1, y1 - y0 + 1);
    // Tick marks along the frame.
    g.beginPath();
    for (let lon = -180; lon <= 180; lon += 5) { const x = proj.x(lon), l = lon % 30 ? 4 : 9; g.moveTo(x, y0); g.lineTo(x, y0 + l); g.moveTo(x, y1); g.lineTo(x, y1 - l); }
    g.stroke();

    const geo = root.CROWDSEC_GEO;
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(47,140,255,0.22)';
    g.lineWidth = 0.8;
    for (const line of geo.borders) polyline(g, line);
    g.shadowColor = BLUE; g.shadowBlur = 8;
    g.strokeStyle = BLUE;
    g.lineWidth = Math.max(1.1, proj.scale * 0.28);
    for (const ring of geo.coast) polyline(g, ring);
    g.shadowBlur = 0;
  }

  // Glows drawn once and stamped every frame. A canvas shadow or gradient is rebuilt on
  // each call, and the board would otherwise make dozens of them a frame.
  let glow = null, bloom = null, beam = null, crt = null;
  function sprite(w, h, paint) { const s = C.layer(w, h, size.dpr); paint(s.ctx); return s.canvas; }
  function sprites() {
    glow = sprite(40, 40, g => {
      const r = g.createRadialGradient(20, 20, 0, 20, 20, 20);
      r.addColorStop(0, 'rgba(232,244,255,1)'); r.addColorStop(0.14, 'rgba(232,244,255,1)');
      r.addColorStop(0.24, 'rgba(255,43,43,0.7)'); r.addColorStop(1, 'rgba(255,43,43,0)');
      g.fillStyle = r; g.fillRect(0, 0, 40, 40);
    });
    bloom = sprite(128, 128, g => {
      const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      r.addColorStop(0, 'rgba(255,255,255,0.9)'); r.addColorStop(0.4, 'rgba(255,191,58,0.6)'); r.addColorStop(1, 'rgba(255,43,43,0)');
      g.fillStyle = r; g.fillRect(0, 0, 128, 128);
    });
    // The CRT's scanlines and vignette, stamped over each frame. As a CSS overlay they
    // were repainted with every frame, and inside Dashledge each gradient paint builds
    // a new colour converter in WebKit's GPU process: the board fell to about 1 fps.
    crt = sprite(size.w, size.h, g => {
      g.fillStyle = 'rgba(0,0,0,0.16)';
      for (let y = 2; y < size.h; y += 4) g.fillRect(0, y, size.w, 1.4);
      const cx = size.w / 2, cy = size.h / 2;
      g.translate(cx, cy); g.scale(cx * Math.SQRT2, cy * Math.SQRT2);
      const v = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      v.addColorStop(0.55, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.55)');
      g.fillStyle = v; g.fillRect(-1, -1, 2, 2);
    });
    beam = sprite(120, 1, g => {
      const r = g.createLinearGradient(0, 0, 120, 0);
      r.addColorStop(0, 'rgba(47,140,255,0)'); r.addColorStop(1, 'rgba(47,140,255,0.10)');
      g.fillStyle = r; g.fillRect(0, 0, 120, 1);
    });
  }

  // A point on the flight's curve, without making an array for it.
  const qx = (f, t) => (1 - t) * (1 - t) * f.x + 2 * (1 - t) * t * f.cx + t * t * f.hx;
  const qy = (f, t) => (1 - t) * (1 - t) * f.y + 2 * (1 - t) * t * f.cy + t * t * f.hy;

  function makeFlight(alert, live, now) {
    if (!home) return null;
    const where = M.locate(alert, root.CROWDSEC_GEO);
    if (!where) return null;
    const x = proj.x(where.lon), y = proj.y(where.lat);
    const hx = proj.x(home.lon), hy = proj.y(home.lat);
    const d = Math.hypot(hx - x, hy - y);
    const [cx, cy] = M.arcControl(x, y, hx, hy, 0.42);
    const intercepted = Boolean(model?.bans.some(b => b.ip === alert.ip)) || Boolean(alert.decision && !alert.decision.expired);
    say(trackLine(alert, live, intercepted), live ? 'live' : '');
    return {x, y, cx, cy, hx, hy, born: now, duration: (1800 + d * 2.2) * (live ? 0.85 : 1), linger: 2600, live, intercepted, end: intercepted ? 0.86 : 1, cc: alert.cc};
  }

  function drawFlight(g, f, now) {
    const age = now - f.born;
    const t = Math.min(f.end, age / f.duration);
    const fade = age > f.duration * f.end ? 1 - (age - f.duration * f.end) / f.linger : 1;
    if (fade <= 0) return;
    // The track so far, as dashes, like a plotted course.
    g.strokeStyle = `rgba(255,43,43,${0.85 * fade})`;
    g.lineWidth = f.live ? 2.2 : 1.6;
    g.setLineDash([6, 4]);
    g.beginPath();
    const steps = 32;
    g.moveTo(f.x, f.y);
    for (let i = 1; i <= steps; i++) g.lineTo(qx(f, (t * i) / steps), qy(f, (t * i) / steps));
    g.stroke();
    g.setLineDash([]);
    // Launch site.
    g.fillStyle = `rgba(255,43,43,${fade})`;
    g.fillRect(f.x - 2.5, f.y - 2.5, 5, 5);
    if (age < f.duration * f.end) {
      const r = f.live ? 20 : 16;
      g.drawImage(glow, qx(f, t) - r, qy(f, t) - r, r * 2, r * 2);
    } else if (!f.done) {
      f.done = true;
      bursts.push({x: qx(f, f.end), y: qy(f, f.end), born: now, intercepted: f.intercepted, live: f.live});
    }
  }

  function drawBursts(g, now) {
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      const t = (now - b.born) / (b.intercepted ? 900 : 1300);
      if (t >= 1) { bursts.splice(i, 1); continue; }
      if (b.intercepted) {
        // A white flash with sparks: shot down.
        g.strokeStyle = `rgba(232,244,255,${1 - t})`;
        g.lineWidth = 1.5;
        g.beginPath(); g.arc(b.x, b.y, 3 + t * 16, 0, Math.PI * 2); g.stroke();
        g.beginPath();
        for (let k = 0; k < 8; k++) {
          const a = (k / 8) * Math.PI * 2, r0 = 4 + t * 10, r1 = 8 + t * 22;
          g.moveTo(b.x + Math.cos(a) * r0, b.y + Math.sin(a) * r0);
          g.lineTo(b.x + Math.cos(a) * r1, b.y + Math.sin(a) * r1);
        }
        g.stroke();
      } else {
        // A strike: a filled bloom, then a ring.
        const r = 4 + t * (b.live ? 40 : 26);
        g.globalAlpha = 1 - t;
        g.drawImage(bloom, b.x - r, b.y - r, r * 2, r * 2);
        g.globalAlpha = 1;
        g.strokeStyle = `rgba(255,43,43,${1 - t})`;
        g.lineWidth = 1.4;
        g.beginPath(); g.arc(b.x, b.y, r * 1.2, 0, Math.PI * 2); g.stroke();
      }
    }
  }

  function render(now) {
    if (!running) return;
    frame = requestAnimationFrame(render);
    if (!size || !base || !glow) return;
    const g = size.ctx;
    g.clearRect(0, 0, size.w, size.h);
    g.drawImage(base.canvas, 0, 0, size.w, size.h);

    // A sweep crossing the board every eight seconds.
    const sweep = proj.x(-180) + ((now % 8000) / 8000) * (proj.x(180) - proj.x(-180));
    g.drawImage(beam, sweep - 120, proj.y(proj.north), 120, proj.y(proj.south) - proj.y(proj.north));

    // Hostile sites from the last hours, blinking.
    if (model) {
      const blink = (now / 600 | 0) % 2;
      g.font = `${Math.max(11, proj.scale * 2.2)}px VT323, ui-monospace, monospace`;
      g.textBaseline = 'bottom';
      for (const p of model.points.slice(0, 80)) {
        const x = proj.x(p.lon), y = proj.y(p.lat);
        const recent = model.now - p.last < 3600e3;
        g.fillStyle = recent && blink ? WHITE : RED;
        g.beginPath(); g.moveTo(x, y - 4); g.lineTo(x + 3.5, y + 3); g.lineTo(x - 3.5, y + 3); g.closePath(); g.fill();
      }
      g.fillStyle = 'rgba(255,90,90,0.9)';
      const named = new Set();
      for (const c of model.countries.slice(0, 8)) {
        const p = model.points.find(q => q.cc === c.cc);
        if (!p || named.has(c.cc)) continue;
        named.add(c.cc);
        g.fillText(c.cc, proj.x(p.lon) + 6, proj.y(p.lat) - 4);
      }
    }

    if (model) for (const f of launcher.tick(now, makeFlight)) drawFlight(g, f, now);
    drawBursts(g, now);

    if (home) {
      const x = proj.x(home.lon), y = proj.y(home.lat);
      const on = (now / 450 | 0) % 2;
      g.strokeStyle = on ? GREEN : 'rgba(65,255,138,0.45)';
      g.lineWidth = 1.5;
      g.strokeRect(x - 7, y - 7, 14, 14);
      g.beginPath(); g.moveTo(x - 14, y); g.lineTo(x - 9, y); g.moveTo(x + 9, y); g.lineTo(x + 14, y); g.moveTo(x, y - 14); g.lineTo(x, y - 9); g.moveTo(x, y + 9); g.lineTo(x, y + 14); g.stroke();
      g.font = `${Math.max(14, proj.scale * 2.8)}px VT323, ui-monospace, monospace`;
      g.fillStyle = GREEN;
      g.textBaseline = 'top';
      const label = hostName.toUpperCase();
      const tw = g.measureText(label).width;
      g.fillText(label, x + tw + 22 > proj.x(180) ? x - tw - 16 : x + 16, y + 6);
    }
    g.drawImage(crt, 0, 0, size.w, size.h);
    ttyTick(now);
  }

  // ── Panels ────────────────────────────────────────────────────────────────────────────

  function panels() {
    if (!model) return;
    const t = model.totals;
    $('war-launches').textContent = M.number(t.alerts);
    $('war-launches-label').textContent = `LAUNCHES · ${model.span.toUpperCase()}`;
    $('war-hour').textContent = M.number(t.lastHour);
    $('war-nations').textContent = M.number(t.countries);
    $('war-intercepts').textContent = M.number(t.bans);
    for (const step of document.querySelectorAll('.defcon-steps span')) step.classList.toggle('on', Number(step.dataset.level) === model.defcon);
    $('war-defcon').dataset.level = model.defcon;
    $('war-defcon').setAttribute('aria-label', `DEFCON ${model.defcon}. ${model.defconText}`);
    $('war-defcon-text').textContent = model.defconText.toUpperCase();
    $('war-defcon-mini').textContent = `DEFCON ${model.defcon}`;
    $('war-defcon-mini').dataset.level = model.defcon;
    const list = $('war-hostiles');
    const head = document.createElement('div');
    head.className = 'hostile head';
    head.textContent = 'HOSTILE ORIGINS';
    list.replaceChildren(head, ...model.countries.slice(0, 5).map(c => {
      const row = document.createElement('div');
      row.className = 'hostile';
      const name = document.createElement('span'); name.textContent = `${c.cc || '??'}  ${c.name.toUpperCase()}`;
      const n = document.createElement('b'); n.textContent = M.number(c.count);
      row.append(name, n);
      return row;
    }));
    if (!model.countries.length) {
      const row = document.createElement('div'); row.className = 'hostile'; row.textContent = 'NO LAUNCHES DETECTED';
      list.append(row);
    }

    if (lastDefcon !== null && model.defcon !== lastDefcon) {
      const up = model.defcon < lastDefcon;
      say(`*** DEFCON ${model.defcon} *** ${model.defconText.toUpperCase()}`, up ? 'alarm' : 'calm');
      if (announce && running && onDefcon) onDefcon(model.defcon, up);
    }
    lastDefcon = model.defcon;
    // The panels above the teletype just changed height; so may its row count.
    ttyMeasure();
  }

  function boot() {
    if (tty.booted || !model) return;
    tty.booted = true;
    say('CROWDSEC WARNING NET · LINK ESTABLISHED');
    say(`${M.number(model.totals.alerts)} TRACKS IN ${model.span.toUpperCase()} · ${M.number(model.totals.bans)} INTERCEPTS HOLDING`);
    say(`DEFCON ${model.defcon} · ${model.defconText.toUpperCase()}`, model.defcon <= 2 ? 'alarm' : '');
    if (!home) say('NO TARGET. TAP TARGET TO SET YOUR SERVER\'S CITY.', 'alarm');
  }

  setInterval(() => { const el = $('war-clock'); if (el && running) el.textContent = M.clock(Date.now(), true) + ' Z'; }, 1000);

  root.CrowdWar = {
    init({onDefconChange} = {}) { canvas = $('war-canvas'); onDefcon = onDefconChange; document.fonts?.ready.then(ttyMeasure); },
    setModel(next) {
      model = next;
      launcher.update(model.alerts);
      panels();
      if (running) boot();
    },
    setHome(next, name, wantsAnnounce, place) {
      // Only a new place sends the flights elsewhere. The map itself doesn't depend on it.
      if ((next?.lat ?? null) !== (home?.lat ?? null) || (next?.lon ?? null) !== (home?.lon ?? null)) { launcher.clear(); bursts.length = 0; }
      home = next; hostName = name || hostName; announce = Boolean(wantsAnnounce);
      const where = place ? (place.label || (place.coordinates ? M.placeLabel(place) : place.zip ? `${place.name || 'ZIP'} ${place.zip}` : place.name)) : 'NO COORDINATES';
      $('war-target').textContent = `TARGET: ${hostName.toUpperCase()} · ${String(where).toUpperCase()}`;
      $('war-target').setAttribute('aria-label', `Target ${hostName}, ${where}. Change location`);
    },
    start() {
      if (running) return;
      running = true;
      layout();
      boot();
      frame = requestAnimationFrame(render);
    },
    stop() { running = false; cancelAnimationFrame(frame); launcher.clear(); bursts.length = 0; },
    resize() { if (running) layout(); },
  };
})(window);
