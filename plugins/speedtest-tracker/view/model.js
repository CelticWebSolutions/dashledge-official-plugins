// Speedtest Tracker view model: what the widget shows, with no DOM, so tests run it in
// Node. view.js draws it. Everything that depends on the time takes `now`, so nothing here
// reads the clock.
(function (root) {
  const MINUTE = 60 * 1000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
  const WINDOWS = {'24h': DAY, '7d': 7 * DAY};
  const RUNNING = ['started', 'checking', 'running', 'benchmarking', 'waiting'];
  const SCHEDULES = [15, 30, 60, 120, 360, 720, 1440];
  // A read older than this, with no error, is still worth a "stale" chip (after a restart).
  const MAX_READ_AGE = 5 * MINUTE;

  // This placement's settings, tidied.
  function settings(values) {
    const limit = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(n, 100000) : 0; };
    const minutes = Number(values?.schedule);
    return {
      window: values?.window === '7d' ? '7d' : '24h',
      down: limit(values?.download),
      up: limit(values?.upload),
      schedule: SCHEDULES.includes(minutes) ? minutes : null,
      run: values?.run === true,
      appearance: ['light', 'dark'].includes(values?.appearance) ? values.appearance : 'auto',
    };
  }

  // A speed as its reading and unit: "943" Mbps, "1.21" Gbps, "8.4" Mbps. Never more than
  // four characters, so the reading's reserved width always fits it.
  function speed(mbps) {
    if (typeof mbps !== 'number' || !Number.isFinite(mbps) || mbps < 0) return {value: '–', unit: 'Mbps'};
    if (mbps >= 1000) return {value: (mbps / 1000).toFixed(mbps >= 10000 ? 1 : 2), unit: 'Gbps'};
    if (mbps >= 100) return {value: String(Math.round(mbps)), unit: 'Mbps'};
    if (mbps >= 10) return {value: mbps.toFixed(1), unit: 'Mbps'};
    return {value: mbps.toFixed(mbps >= 1 ? 1 : 2), unit: 'Mbps'};
  }
  const speedText = mbps => { const s = speed(mbps); return s.value + ' ' + s.unit; };
  const ms = v => (typeof v === 'number' && Number.isFinite(v) ? (v >= 100 ? String(Math.round(v)) : v.toFixed(v >= 10 ? 1 : 2)) : '–');

  function ageLabel(at, now) {
    if (!at) return '';
    const minutes = Math.max(0, Math.round((now - at) / MINUTE));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + ' min ago';
    const hours = Math.round(minutes / 60);
    if (hours < 48) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
    return Math.round(hours / 24) + ' days ago';
  }

  // "1 h", "15 min", "1 day".
  function every(minutes) {
    if (minutes % 1440 === 0) return minutes === 1440 ? 'day' : minutes / 1440 + ' days';
    if (minutes % 60 === 0) return minutes === 60 ? 'hour' : minutes / 60 + ' hours';
    return minutes + ' min';
  }

  // The time of day, in the viewer's zone: "18:05", or "Thu 18:05" when it isn't today.
  function clock(at, now, offsetMinutes) {
    const shift = t => new Date(t - (offsetMinutes || 0) * MINUTE);
    const d = shift(at), today = shift(now);
    const hm = String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0');
    if (d.toISOString().slice(0, 10) === today.toISOString().slice(0, 10)) return hm;
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()] + ' ' + hm;
  }

  // How often scheduled tests run, in minutes, from the gaps between them: the median gap,
  // rounded to a whole minute. Null with fewer than three gaps to go on.
  function interval(items) {
    const times = (items || []).filter(i => i.scheduled && (i.status === 'completed' || i.status === 'failed'))
      .map(i => i.at).sort((a, b) => a - b);
    const gaps = [];
    for (let i = 1; i < times.length; i++) if (times[i] - times[i - 1] >= MINUTE) gaps.push(times[i] - times[i - 1]);
    if (gaps.length < 3) return null;
    gaps.sort((a, b) => a - b);
    return Math.max(1, Math.round(gaps[Math.floor(gaps.length / 2)] / MINUTE));
  }

  // The newest completed result: the reading to show, even when a later test failed.
  const reading = (latest, items) => {
    if (latest?.status === 'completed') return latest;
    return (items || []).find(i => i.status === 'completed') || null;
  };

  // Which of a result's figures are below what this placement expects. Its own settings
  // win; a setting left at 0 falls back to Speedtest Tracker's own benchmark, if it has one.
  function low(item, prefs) {
    if (!item || item.status !== 'completed') return {down: false, up: false, ping: false, any: false};
    const below = (key, limit) => (limit > 0 ? typeof item[key] === 'number' && item[key] < limit : item.bench?.[key]?.passed === false);
    const out = {down: below('down', prefs.down), up: below('up', prefs.up), ping: item.bench?.ping?.passed === false};
    out.any = out.down || out.up || out.ping;
    return out;
  }

  // The thresholds the chart draws: the placement's, else Speedtest Tracker's.
  function limits(items, prefs) {
    const from = key => (items || []).map(i => i.bench?.[key]?.limit).find(v => typeof v === 'number' && v > 0) || 0;
    return {down: prefs.down || from('down'), up: prefs.up || from('up')};
  }

  // The widget's state, in the order it matters:
  // - loading: nothing read yet. unconnected: no server chosen.
  // - unavailable: never read, and the read failed (with the reason, and whether it's the token).
  // - empty: no completed test yet; `latest` is a failed or running first test, if any.
  // - ready, with `chip`, the header's status:
  //   offline: the latest read failed, so what's shown is as old as the last good read;
  //   running: a test is running now; failed: the newest test failed;
  //   overdue: the newest result is older than twice the schedule; ok otherwise.
  function status(data, prefs, now) {
    if (!data) return {kind: 'loading'};
    if (!data.connected) return {kind: 'unconnected'};
    const latest = data.latest || {};
    const items = data.history?.items || [];
    if (!latest.at) {
      if (latest.error) return {kind: 'unavailable', error: latest.error.message, auth: latest.error.kind === 'auth'};
      return {kind: 'loading'};
    }
    const item = latest.item;
    if (!item && !items.length && !latest.error) return {kind: 'empty'};
    const shown = reading(item, items);
    const minutes = prefs.schedule || interval(items);
    const overdueAfter = minutes ? 2 * minutes * MINUTE : 2 * DAY;
    const age = item ? now - item.at : Infinity;
    let chip;
    if (latest.error || now - latest.at > MAX_READ_AGE) {
      chip = {kind: 'offline', label: 'Updated ' + ageLabel(latest.at, now), short: ageLabel(latest.at, now),
        note: latest.error?.message || 'Waiting for Speedtest Tracker.', auth: latest.error?.kind === 'auth'};
    } else if (item && RUNNING.includes(item.status)) {
      chip = {kind: 'running', label: 'Testing now', short: 'Testing', note: 'Speedtest Tracker is running a test.'};
    } else if (item && item.status === 'failed') {
      chip = {kind: 'failed', label: 'Last test failed', short: 'Failed', note: item.error || 'The test failed.'};
    } else if (item && item.status === 'skipped') {
      chip = {kind: 'failed', label: 'Last test skipped', short: 'Skipped', note: 'Speedtest Tracker skipped the last test.'};
    } else if (age > overdueAfter) {
      chip = {kind: 'overdue', label: 'No test for ' + ageLabel(item?.at, now).replace(/ ago$/, ''), short: 'Overdue',
        note: minutes ? 'Tests run every ' + every(minutes) + '. The newest is ' + ageLabel(item?.at, now) + '.' : 'The newest test is ' + ageLabel(item?.at, now) + '.'};
    } else {
      chip = {kind: 'ok', label: 'Tested ' + ageLabel(shown?.at, now), short: ageLabel(shown?.at, now), note: ''};
    }
    // No completed test yet, but one failed or is running: still "empty", saying which.
    if (!shown) return {kind: 'empty', chip, latest: item || null};
    return {kind: 'ready', chip, reading: shown, latest: item, interval: minutes};
  }

  // The window's figures: tests, failures, results below expectations, and averages.
  function summary(items, prefs, now) {
    const from = now - WINDOWS[prefs.window];
    const inWindow = (items || []).filter(i => i.at >= from && i.at <= now + MINUTE);
    const done = inWindow.filter(i => i.status === 'completed');
    const avg = key => { const v = done.map(i => i[key]).filter(n => typeof n === 'number'); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const min = key => { const v = done.map(i => i[key]).filter(n => typeof n === 'number'); return v.length ? Math.min(...v) : null; };
    return {
      tests: inWindow.length,
      failed: inWindow.filter(i => i.status === 'failed').length,
      low: done.filter(i => low(i, prefs).any).length,
      down: avg('down'), up: avg('up'), ping: avg('ping'), minDown: min('down'),
    };
  }

  // A "nice" top for the speed axis, above the highest value and the thresholds.
  function niceTop(v) {
    if (!(v > 0)) return 100;
    const step = 10 ** Math.floor(Math.log10(v));
    for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * step >= v) return m * step;
    return 10 * step;
  }

  // The chart, in the pixel box it's drawn in: a path for download and one for upload,
  // the thresholds as lines, results below expectations as marks, failed tests as ticks
  // along the foot, and axis labels. Upload has its own scale, on the right: most
  // connections upload a fraction of their download, and on one scale it would lie flat
  // along the foot.
  function chart(items, prefs, now, box) {
    const w = Math.max(1, box.width), h = Math.max(1, box.height);
    const pad = {l: box.left ?? 0, r: box.right ?? 0, t: box.top ?? 0, b: box.bottom ?? 0};
    const span = WINDOWS[prefs.window], from = now - span;
    const pts = (items || []).filter(i => i.at >= from && i.at <= now + MINUTE).sort((a, b) => a.at - b.at);
    const done = pts.filter(i => i.status === 'completed');
    const lim = limits(items, prefs);
    const top = {down: niceTop(Math.max(0, ...done.map(i => i.down || 0), lim.down) * 1.05),
      up: niceTop(Math.max(0, ...done.map(i => i.up || 0), lim.up) * 1.05)};
    const x = t => pad.l + (Math.min(Math.max(t, from), now) - from) / span * (w - pad.l - pad.r);
    const y = (v, key = 'down') => pad.t + (1 - Math.min(v, top[key]) / top[key]) * (h - pad.t - pad.b);
    const f = n => Math.round(n * 10) / 10;
    // A gap longer than three schedules breaks the line, so a dead day isn't drawn as a ramp.
    const gap = 3 * (prefs.schedule || interval(items) || 60) * MINUTE;
    const path = key => {
      let d = '', last = 0;
      for (const p of done) {
        if (typeof p[key] !== 'number') continue;
        d += (d && p.at - last <= gap ? 'L' : 'M') + f(x(p.at)) + ' ' + f(y(p[key], key));
        last = p.at;
      }
      return d;
    };
    // The same segments closed down to the foot, for the flat wash under each line.
    const base = f(h - pad.b);
    const area = key => {
      let d = '', seg = [], last = 0;
      const close = () => { if (seg.length > 1) d += 'M' + seg[0][0] + ' ' + base + seg.map(p => 'L' + p[0] + ' ' + p[1]).join('') + 'L' + seg[seg.length - 1][0] + ' ' + base + 'Z'; seg = []; };
      for (const p of done) {
        if (typeof p[key] !== 'number') continue;
        if (seg.length && p.at - last > gap) close();
        seg.push([f(x(p.at)), f(y(p[key], key))]);
        last = p.at;
      }
      close();
      return d;
    };
    const marks = [];
    for (const p of done) {
      const l = low(p, prefs);
      if (l.down) marks.push({key: 'd' + p.id, x: f(x(p.at)), y: f(y(p.down)), what: 'down'});
      if (l.up) marks.push({key: 'u' + p.id, x: f(x(p.at)), y: f(y(p.up, 'up')), what: 'up'});
    }
    const tick = v => (v >= 1000 ? +(v / 1000).toFixed(2) + ' G' : String(+v.toFixed(v >= 10 ? 0 : 1)));
    const ticks = [0, 0.5, 1].map(r => ({y: f(y(top.down * r)), label: tick(top.down * r), up: tick(top.up * r)}));
    const step = prefs.window === '7d' ? DAY : 6 * HOUR;
    const label = t => { const d = new Date(t - (box.offset || 0) * MINUTE);
      return prefs.window === '7d' ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()] : String(d.getUTCHours()).padStart(2, '0') + ':00'; };
    // Time marks on the viewer's own hours and midnights (offset as getTimezoneOffset gives it).
    const o = (box.offset || 0) * MINUTE, times = [];
    for (let t = Math.ceil((from - o) / step) * step + o; t <= now; t += step) times.push(t);
    return {
      top, down: path('down'), up: path('up'), downArea: area('down'), upArea: area('up'),
      limitDown: lim.down ? f(y(lim.down)) : null, limitUp: lim.up ? f(y(lim.up, 'up')) : null,
      marks, failed: pts.filter(i => i.status === 'failed').map(p => ({key: 'f' + p.id, x: f(x(p.at))})),
      ticks, times: times.map(t => ({t, x: f(x(t)), label: label(t)})), points: done.length,
    };
  }

  // The line under the readings: jitter, packet loss, the server and when.
  function details(item, now, offsetMinutes) {
    if (!item) return [];
    const out = [];
    if (typeof item.jitter === 'number') out.push({id: 'jitter', label: 'Jitter', value: ms(item.jitter) + ' ms'});
    if (typeof item.loss === 'number') out.push({id: 'loss', label: 'Loss', value: (item.loss === 0 ? '0' : item.loss.toFixed(item.loss >= 10 ? 0 : 1)) + ' %', bad: item.loss > 0});
    if (item.server) out.push({id: 'server', label: 'Server', value: item.server + (item.location ? ' · ' + item.location : '')});
    out.push({id: 'when', label: 'Tested', value: clock(item.at, now, offsetMinutes) + ' · ' + ageLabel(item.at, now)});
    return out;
  }

  // Whether Run a test now can be pressed, and why not.
  function runState(data, prefs, now) {
    if (!prefs.run) return {shown: false};
    const item = data?.latest?.item;
    if (item && RUNNING.includes(item.status)) return {shown: true, enabled: false, label: 'Testing…'};
    const at = data?.run?.at || 0, hold = data?.run?.hold || 5 * MINUTE;
    if (at && now - at < hold) return {shown: true, enabled: false, label: 'Started'};
    return {shown: true, enabled: Boolean(data?.connected), label: 'Run a test now', error: data?.run?.error || ''};
  }

  // The gauge: a speedometer's 270° arc with evenly spaced, non-linear marks, as speed tests
  // draw it. Up to 1 Gbps the marks run 0 to 1000; above it, 0 to 10 000. A value maps
  // linearly between its two neighbouring marks, to a fraction of the arc (0 to 1).
  const SCALES = [[0, 5, 10, 50, 100, 250, 500, 750, 1000], [0, 50, 100, 500, 1000, 2500, 5000, 7500, 10000]];
  function gauge(mbps) {
    const ok = typeof mbps === 'number' && Number.isFinite(mbps) && mbps >= 0;
    const marks = ok && mbps > 1000 ? SCALES[1] : SCALES[0];
    const n = marks.length - 1;
    let frac = 0;
    if (ok) {
      const v = Math.min(mbps, marks[n]);
      let i = 0;
      while (i < n - 1 && v > marks[i + 1]) i++;
      frac = (i + (v - marks[i]) / (marks[i + 1] - marks[i])) / n;
    }
    return {
      frac: Math.max(0, Math.min(1, frac)), known: ok,
      ticks: marks.map((v, i) => ({v, frac: i / n, label: v >= 10000 ? v / 1000 + 'G' : String(v)})),
    };
  }

  root.SpeedtestModel = {WINDOWS, RUNNING, settings, speed, speedText, ms, ageLabel, every, clock, interval, reading, low, limits,
    status, summary, niceTop, chart, details, runState, gauge};
})(globalThis);
