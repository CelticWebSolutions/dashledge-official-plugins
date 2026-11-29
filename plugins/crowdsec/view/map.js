// The threat map: a dot-matrix world, glowing sources sized by how often they attacked,
// and comets flying from each source to your server.
(function (root) {
  'use strict';
  const M = root.CrowdModel, C = root.CrowdCanvas;

  const SEV = ['#3dffb0', '#ffe14d', '#ff9a3d', '#ff3d6e'];
  const sev = count => count >= 20 ? 3 : count >= 5 ? 2 : count >= 2 ? 1 : 0;
  const rgba = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
  };

  const $ = id => document.getElementById(id);
  let canvas, model = null, home = null, accent = '#2de2e6', running = false, frame = 0;
  let size = null, proj = null, base = null, data = null, feedWidth = 0;
  const launcher = new C.Launcher({replayEvery: 900, max: 36});
  const impacts = [];
  const shown = new Set();       // feed rows already on screen, so new ones can slide in

  function layout() {
    size = C.fit(canvas);
    const feed = document.querySelector('.mode-map .feed');
    feedWidth = feed && getComputedStyle(feed).display !== 'none' ? feed.getBoundingClientRect().width : 0;
    const mapW = size.w - feedWidth;
    proj = M.projection(mapW, size.h, {pad: Math.min(24, size.h * 0.03)});
    drawBase();
    drawData();
  }

  function drawBase() {
    const {w, h, dpr} = size;
    base = C.layer(w, h, dpr);
    const g = base.ctx;
    const bg = g.createRadialGradient(w * 0.42, h * 0.45, 0, w * 0.42, h * 0.45, Math.max(w, h) * 0.75);
    bg.addColorStop(0, '#0b1828');
    bg.addColorStop(0.55, '#060d18');
    bg.addColorStop(1, '#02050a');
    g.fillStyle = bg;
    g.fillRect(0, 0, w, h);

    // Graticule, barely there.
    g.strokeStyle = 'rgba(90,150,210,0.06)';
    g.lineWidth = 1;
    g.beginPath();
    for (let lon = -150; lon <= 180; lon += 30) { g.moveTo(proj.x(lon), proj.y(proj.north)); g.lineTo(proj.x(lon), proj.y(proj.south)); }
    for (let lat = -30; lat <= 60; lat += 30) { g.moveTo(proj.x(-180), proj.y(lat)); g.lineTo(proj.x(180), proj.y(lat)); }
    g.stroke();

    // Land as dots. Larger maps get the full half-degree grid.
    const every = proj.scale > 3.2 ? 1 : 2;
    const r = Math.max(0.55, Math.min(1.5, proj.scale * 0.5 * every * 0.34));
    g.fillStyle = 'rgba(96,150,205,0.34)';
    for (const [lat, lon] of C.landCells(root.CROWDSEC_GEO, every)) {
      if (lat > proj.north || lat < proj.south) continue;
      g.beginPath();
      g.arc(proj.x(lon), proj.y(lat), r, 0, Math.PI * 2);
      g.fill();
    }
  }

  // Everything that changes only with new data: glows, standing arcs, labels.
  function drawData() {
    if (!size) return;
    const {w, h, dpr} = size;
    data = C.layer(w, h, dpr);
    const g = data.ctx;
    if (!model) return;
    const points = model.points;
    const max = Math.max(1, ...points.map(p => p.count));
    g.globalCompositeOperation = 'lighter';
    for (const p of points) {
      const x = proj.x(p.lon), y = proj.y(p.lat);
      const color = SEV[sev(p.count)];
      const radius = (10 + 34 * Math.sqrt(p.count / max)) * Math.max(0.6, proj.scale / 5);
      const glow = g.createRadialGradient(x, y, 0, x, y, radius);
      glow.addColorStop(0, rgba(color, 0.45));
      glow.addColorStop(0.35, rgba(color, 0.14));
      glow.addColorStop(1, rgba(color, 0));
      g.fillStyle = glow;
      g.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }
    // Standing arcs from the most recent sources.
    if (home) {
      const hx = proj.x(home.lon), hy = proj.y(home.lat);
      for (const p of points.slice(0, 60)) {
        const x = proj.x(p.lon), y = proj.y(p.lat);
        if (Math.hypot(hx - x, hy - y) < 6) continue;
        const [cx, cy] = M.arcControl(x, y, hx, hy, 0.32);
        const line = g.createLinearGradient(x, y, hx, hy);
        const color = SEV[sev(p.count)];
        line.addColorStop(0, rgba(color, 0.32));
        line.addColorStop(1, rgba(accent, 0.05));
        g.strokeStyle = line;
        g.lineWidth = 1;
        g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(cx, cy, hx, hy); g.stroke();
      }
    }
    g.globalCompositeOperation = 'source-over';
    for (const p of points) {
      const x = proj.x(p.lon), y = proj.y(p.lat);
      const color = SEV[sev(p.count)];
      const r = 2.2 + 3.5 * Math.sqrt(p.count / max);
      g.fillStyle = color;
      g.shadowColor = color; g.shadowBlur = 10;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
      if (p.banned) {
        g.shadowBlur = 0;
        g.strokeStyle = rgba('#ffffff', 0.7);
        g.lineWidth = 1;
        g.beginPath(); g.arc(x, y, r + 3, 0, Math.PI * 2); g.stroke();
      }
    }
    g.shadowBlur = 0;
    // Name the biggest few sources.
    const px = n => n * Math.max(1, size.w / 1920) ;
    g.font = `600 ${px(12)}px ui-monospace, "SF Mono", Menlo, monospace`;
    g.textBaseline = 'middle';
    const labelled = [...points].sort((a, b) => b.count - a.count).slice(0, 8);
    const placed = [];
    for (const p of labelled) {
      const x = proj.x(p.lon) + 9, y = proj.y(p.lat) - 10;
      if (placed.some(([px2, py2]) => Math.abs(px2 - x) < 70 && Math.abs(py2 - y) < 16)) continue;
      placed.push([x, y]);
      const text = `${p.cc || '??'} ${p.count}`;
      g.fillStyle = 'rgba(2,6,12,0.65)';
      const tw = g.measureText(text).width;
      g.fillRect(x - 4, y - px(9), tw + 8, px(18));
      g.fillStyle = rgba(SEV[sev(p.count)], 0.95);
      g.fillText(text, x, y);
    }
  }

  function makeFlight(alert, live, now) {
    const where = M.locate(alert, root.CROWDSEC_GEO);
    if (!where) return null;
    const x = proj.x(where.lon), y = proj.y(where.lat);
    const count = model?.points.find(p => Math.abs(p.lat - where.lat) < 0.06 && Math.abs(p.lon - where.lon) < 0.06)?.count || 1;
    const color = SEV[sev(count)];
    if (!home) return {x, y, born: now, duration: 0, linger: 1400, live, color, ping: true};
    const hx = proj.x(home.lon), hy = proj.y(home.lat);
    const d = Math.hypot(hx - x, hy - y);
    const [cx, cy] = M.arcControl(x, y, hx, hy, 0.32);
    return {x, y, hx, hy, cx, cy, born: now, duration: 1100 + d * 1.1 * (live ? 0.8 : 1), linger: 700, live, color, alert};
  }

  function drawFlight(g, f, now) {
    const age = now - f.born;
    if (f.ping) {
      const t = age / f.linger;
      g.strokeStyle = rgba(f.color, (1 - t) * (f.live ? 0.9 : 0.5));
      g.lineWidth = f.live ? 2 : 1.2;
      g.beginPath(); g.arc(f.x, f.y, 4 + t * (f.live ? 40 : 22), 0, Math.PI * 2); g.stroke();
      return;
    }
    // Launch flash.
    if (age < 600) {
      const t = age / 600;
      g.strokeStyle = rgba(f.color, (1 - t) * 0.8);
      g.lineWidth = 1.5;
      g.beginPath(); g.arc(f.x, f.y, 3 + t * (f.live ? 26 : 14), 0, Math.PI * 2); g.stroke();
    }
    const t = Math.min(1, age / f.duration);
    if (t < 1) {
      const ease = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const tail = 0.22;
      const steps = 18;
      for (let i = 0; i < steps; i++) {
        const a = Math.max(0, ease - tail * (1 - i / steps));
        const b = Math.max(0, ease - tail * (1 - (i + 1) / steps));
        const [x1, y1] = M.quad(f.x, f.y, f.cx, f.cy, f.hx, f.hy, a);
        const [x2, y2] = M.quad(f.x, f.y, f.cx, f.cy, f.hx, f.hy, b);
        g.strokeStyle = rgba(f.color, (i / steps) * (f.live ? 1 : 0.75));
        g.lineWidth = (f.live ? 3 : 2) * (i / steps) + 0.4;
        g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke();
      }
      const [hx, hy] = M.quad(f.x, f.y, f.cx, f.cy, f.hx, f.hy, ease);
      g.fillStyle = '#ffffff';
      g.shadowColor = f.color; g.shadowBlur = f.live ? 22 : 14;
      g.beginPath(); g.arc(hx, hy, f.live ? 3.2 : 2.2, 0, Math.PI * 2); g.fill();
      g.shadowBlur = 0;
    } else if (!f.landed) {
      f.landed = true;
      impacts.push({x: f.hx, y: f.hy, born: now, color: f.color, live: f.live});
    }
  }

  function render(now) {
    if (!running) return;
    frame = requestAnimationFrame(render);
    if (!size || !base) return;
    const g = size.ctx;
    g.clearRect(0, 0, size.w, size.h);
    g.drawImage(base.canvas, 0, 0, size.w, size.h);
    if (data) g.drawImage(data.canvas, 0, 0, size.w, size.h);

    // Sources active in the last ten minutes breathe.
    if (model) {
      const pulse = (Math.sin(now / 420) + 1) / 2;
      for (const p of model.points) {
        if (model.now - p.last > 10 * 60e3) break;
        const x = proj.x(p.lon), y = proj.y(p.lat);
        g.strokeStyle = rgba(SEV[sev(p.count)], 0.25 + pulse * 0.45);
        g.lineWidth = 1.2;
        g.beginPath(); g.arc(x, y, 6 + pulse * 6, 0, Math.PI * 2); g.stroke();
      }
    }

    g.globalCompositeOperation = 'lighter';
    if (model) for (const f of launcher.tick(now, makeFlight)) drawFlight(g, f, now);
    for (let i = impacts.length - 1; i >= 0; i--) {
      const im = impacts[i], t = (now - im.born) / 900;
      if (t >= 1) { impacts.splice(i, 1); continue; }
      g.strokeStyle = rgba(im.color, (1 - t) * 0.9);
      g.lineWidth = im.live ? 2.4 : 1.4;
      g.beginPath(); g.arc(im.x, im.y, 4 + t * (im.live ? 46 : 26), 0, Math.PI * 2); g.stroke();
    }
    g.globalCompositeOperation = 'source-over';

    if (home) {
      const x = proj.x(home.lon), y = proj.y(home.lat);
      const beat = (now % 2400) / 2400;
      for (const k of [0, 0.5]) {
        const t = (beat + k) % 1;
        g.strokeStyle = rgba(accent, (1 - t) * 0.7);
        g.lineWidth = 1.5;
        g.beginPath(); g.arc(x, y, 6 + t * 30, 0, Math.PI * 2); g.stroke();
      }
      g.fillStyle = accent; g.shadowColor = accent; g.shadowBlur = 18;
      g.beginPath(); g.arc(x, y, 5, 0, Math.PI * 2); g.fill();
      g.shadowBlur = 0;
      g.fillStyle = '#ffffff';
      g.beginPath(); g.arc(x, y, 2, 0, Math.PI * 2); g.fill();
      const fs = 13 * Math.max(1, size.w / 1920);
      g.font = `700 ${fs}px ui-monospace, "SF Mono", Menlo, monospace`;
      g.textBaseline = 'middle';
      const label = home.name.toUpperCase();
      const tw = g.measureText(label).width;
      const lx = x + tw + 24 > proj.x(180) ? x - tw - 14 : x + 12;
      g.fillStyle = 'rgba(2,6,12,0.7)';
      g.fillRect(lx - 5, y + 10 - fs * 0.7, tw + 10, fs * 1.4);
      g.fillStyle = accent;
      g.fillText(label, lx, y + 10);
    }
  }

  // ── DOM: stats, sparkline, feed ───────────────────────────────────────────────────────

  function spark() {
    const el = $('st-spark');
    if (!el || !model) return;
    const {ctx: g, w, h} = C.fit(el);
    g.clearRect(0, 0, w, h);
    const b = model.buckets, max = Math.max(1, ...b);
    const step = w / (b.length - 1 || 1);
    const pts = b.map((v, i) => [i * step, h - 2 - (v / max) * (h - 6)]);
    const fill = g.createLinearGradient(0, 0, 0, h);
    fill.addColorStop(0, rgba(accent, 0.45)); fill.addColorStop(1, rgba(accent, 0));
    g.beginPath(); g.moveTo(0, h);
    for (const [x, y] of pts) g.lineTo(x, y);
    g.lineTo(w, h); g.closePath(); g.fillStyle = fill; g.fill();
    g.beginPath();
    pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y));
    g.strokeStyle = accent; g.lineWidth = 1.6; g.stroke();
    const [lx, ly] = pts[pts.length - 1];
    g.fillStyle = '#fff'; g.beginPath(); g.arc(lx - 1, ly, 2.4, 0, Math.PI * 2); g.fill();
  }

  function feed() {
    const list = $('feed-list');
    if (!list || !model) return;
    const items = model.alerts.slice(0, 40);
    const banned = new Set(model.bans.map(b => b.ip));
    const counts = new Map(model.points.map(p => [p.key, p.count]));
    const rows = items.map(a => {
      const li = document.createElement('li');
      const where = M.locate(a, root.CROWDSEC_GEO);
      const key = where ? (where.precise ? `${where.lat.toFixed(1)},${where.lon.toFixed(1)}` : `cc:${a.cc}`) : '';
      li.className = `feed-item sev${sev(counts.get(key) || 1) + 1}`;
      if (!shown.has(a.id) && shown.size) li.classList.add('new');
      const flagEl = document.createElement('span'); flagEl.className = 'fi-flag'; flagEl.textContent = M.flag(a.cc);
      const main = document.createElement('div'); main.className = 'fi-main';
      const ip = document.createElement('span'); ip.className = 'fi-ip'; ip.textContent = a.ip;
      const scn = document.createElement('span'); scn.className = 'fi-scn'; scn.textContent = M.scenarioLabel(a.scenario);
      main.append(ip, scn);
      const meta = document.createElement('div'); meta.className = 'fi-meta';
      const origin = document.createElement('span'); origin.className = 'fi-origin';
      origin.textContent = [M.countryName(a.cc), a.as].filter(Boolean).join(' · ');
      const time = document.createElement('span'); time.className = 'fi-time'; time.textContent = M.ago(a.at, model.now);
      meta.append(origin, time);
      li.append(flagEl, main, meta);
      if (banned.has(a.ip)) {
        const ban = document.createElement('span'); ban.className = 'fi-ban'; ban.textContent = 'Banned';
        li.append(ban);
      }
      return li;
    });
    shown.clear();
    for (const a of items) shown.add(a.id);
    if (!shown.size) shown.add(-1);
    list.replaceChildren(...rows);
    $('feed-count').textContent = model.totals.alerts ? M.number(model.totals.alerts) : '';
    if (!rows.length) {
      const li = document.createElement('li');
      li.className = 'feed-empty';
      li.textContent = `No attacks in the last ${model.hours === 1 ? 'hour' : model.hours + ' hours'}.`;
      list.replaceChildren(li);
    }
  }

  function stats() {
    if (!model) return;
    const t = model.totals;
    $('st-alerts').textContent = M.number(t.alerts);
    $('st-alerts-label').textContent = `attacks · ${model.span}`;
    $('st-ips').textContent = M.number(t.ips);
    $('st-countries').textContent = M.number(t.countries);
    $('st-bans').textContent = M.number(t.bans);
    $('st-spark-label').textContent = model.hours <= 1 ? 'per 5 min' : model.hours <= 6 ? 'per 15 min' : 'per hour';
    spark();
  }

  root.CrowdMap = {
    init() {
      canvas = $('map-canvas');
    },
    setModel(next) {
      model = next;
      launcher.update(model.alerts);
      stats();
      feed();
      drawData();
    },
    setHome(next, color) {
      const changed = JSON.stringify(next) !== JSON.stringify(home) || color !== accent;
      home = next; accent = color || accent;
      if (changed) { launcher.clear(); if (size) { drawData(); spark(); } }
    },
    start() {
      if (running) return;
      running = true;
      layout();
      spark();
      frame = requestAnimationFrame(render);
    },
    stop() { running = false; cancelAnimationFrame(frame); launcher.clear(); },
    resize() { if (running) { layout(); spark(); } },
  };
})(window);
