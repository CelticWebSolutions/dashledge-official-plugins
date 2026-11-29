// Canvas plumbing shared by the map and the war board: sizing for the display's pixel
// density, the land mask, and the launcher that turns alerts into flights.
(function (root) {
  'use strict';

  function fit(canvas) {
    const dpr = Math.min(2, root.devicePixelRatio || 1);
    const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return {ctx, w, h, dpr};
  }

  function layer(w, h, dpr) {
    const c = document.createElement('canvas');
    c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return {canvas: c, ctx};
  }

  let maskBits = null;
  function landCells(geo, every = 1) {
    const m = geo.mask;
    if (!maskBits) {
      const raw = atob(m.bits);
      maskBits = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) maskBits[i] = raw.charCodeAt(i);
    }
    const out = [];
    for (let row = 0; row < m.h; row += every) {
      const lat = 90 - (row + 0.5) * m.step;
      for (let col = 0; col < m.w; col += every) {
        const n = row * m.w + col;
        if ((maskBits[n >> 3] >> (n & 7)) & 1) out.push([lat, -180 + (col + 0.5) * m.step]);
      }
    }
    return out;
  }

  // Turns alerts into flights. New alerts (ones that arrive after the first data) launch at
  // once and count as live. Between them, the board replays recent alerts so the screen
  // shows the shape of the last hours rather than sitting still.
  class Launcher {
    constructor({replayEvery = 1000, duration = 2200, max = 40} = {}) {
      // Reduced motion: far fewer replays; live alerts still show.
      const calm = root.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      this.replayEvery = calm ? replayEvery * 5 : replayEvery;
      this.duration = duration;
      this.max = max;
      this.seen = new Set();
      this.primed = false;
      this.queue = [];
      this.flights = [];
      this.nextReplay = 0;
      this.alerts = [];
    }

    update(alerts) {
      this.alerts = alerts;
      const fresh = [];
      for (const a of alerts) {
        if (!this.seen.has(a.id)) { this.seen.add(a.id); if (this.primed) fresh.push(a); }
      }
      this.primed = true;
      // Oldest first, and never a flood after a long gap.
      this.queue.push(...fresh.reverse().slice(-12));
      if (this.seen.size > 5000) this.seen = new Set(alerts.map(a => a.id));
    }

    tick(now, makeFlight) {
      if (this.queue.length && (!this.lastLive || now - this.lastLive > 350)) {
        const f = makeFlight(this.queue.shift(), true, now);
        if (f) { this.flights.push(f); this.lastLive = now; }
      }
      if (now >= this.nextReplay && this.alerts.length) {
        const n = this.alerts.length;
        const pick = this.alerts[Math.min(n - 1, Math.floor(n * Math.pow(Math.random(), 2.2)))];
        const f = makeFlight(pick, false, now);
        if (f) this.flights.push(f);
        // Busier windows replay faster.
        const pace = this.replayEvery * (n > 200 ? 0.5 : n > 50 ? 0.75 : 1);
        this.nextReplay = now + pace * (0.6 + Math.random() * 0.8);
      }
      if (this.flights.length > this.max) this.flights.splice(0, this.flights.length - this.max);
      this.flights = this.flights.filter(f => now - f.born < f.duration + f.linger);
      return this.flights;
    }

    clear() { this.flights = []; this.queue = []; }
  }

  root.CrowdCanvas = {fit, layer, landCells, Launcher};
})(window);
