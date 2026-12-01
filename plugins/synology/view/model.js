// Synology DSM view model: what each pane shows, with no DOM, so tests run it in Node.
// view.js draws it. Every function that depends on the time takes `now`, so nothing here
// reads the clock.
(function (root) {
  // Older than this, a section's data is stale even without an error, as after a restart.
  const MAX_AGE = {load: 60 * 1000, storage: 5 * 60 * 1000, system: 5 * 60 * 1000};
  // DSM warns when a volume has 20 % left, and calls it critical at 10 %.
  const FULL = {warning: 80, critical: 90};
  // Drive temperatures that deserve a look: hard drives run hotter than they should past these.
  const HOT = {warning: 50, critical: 60};

  function settings(values) {
    return {
      temperature: values?.temperature === 'f' ? 'f' : 'c',
      network: values?.network === 'bits' ? 'bits' : 'bytes',
      appearance: values?.appearance === 'light' || values?.appearance === 'dark' ? values.appearance : 'auto',
    };
  }

  // Light or dark: this placement's Appearance, or Dashledge's theme when it's Automatic.
  function mode(prefs, theme) {
    if (prefs?.appearance === 'light' || prefs?.appearance === 'dark') return prefs.appearance;
    return theme?.mode === 'light' ? 'light' : 'dark';
  }

  const finite = n => typeof n === 'number' && Number.isFinite(n);

  // Bytes as DSM shows them, in binary steps: "10.4 TB", "512 GB". `parts` splits value and unit.
  function sizeParts(n) {
    if (!finite(n) || n < 0) return {value: '–', unit: ''};
    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    let i = 0;
    // Binary steps, but never four digits: 1012 GB reads 1.0 TB.
    while (n >= 1000 && i < units.length - 1) { n /= 1024; i++; }
    return {value: n >= 100 || i === 0 ? String(Math.round(n)) : n.toFixed(1), unit: units[i]};
  }
  const size = n => { const p = sizeParts(n); return p.unit ? p.value + ' ' + p.unit : p.value; };

  // A network rate in bytes per second, as MB/s (binary, like DSM) or Mbps (decimal bits).
  function rate(n, mode) {
    if (!finite(n) || n < 0) return {value: '–', unit: mode === 'bits' ? 'Mbps' : 'MB/s'};
    if (mode === 'bits') {
      const bits = n * 8;
      const units = ['bps', 'Kbps', 'Mbps', 'Gbps'];
      let v = bits, i = 0;
      while (v >= 1000 && i < units.length - 1) { v /= 1000; i++; }
      return {value: v >= 100 || i === 0 ? String(Math.round(v)) : v.toFixed(1), unit: units[i]};
    }
    const units = ['B/s', 'KB/s', 'MB/s', 'GB/s'];
    let v = n, i = 0;
    while (v >= 1000 && i < units.length - 1) { v /= 1024; i++; }
    return {value: v >= 100 || i === 0 ? String(Math.round(v)) : v.toFixed(1), unit: units[i]};
  }

  function temperature(celsius, unit) {
    if (!finite(celsius)) return '';
    return unit === 'f' ? Math.round(celsius * 9 / 5 + 32) + ' °F' : Math.round(celsius) + ' °C';
  }

  // Seconds of uptime as "12 d 16 h", "5 h 12 min" or "8 min".
  function uptime(seconds) {
    if (!finite(seconds) || seconds < 0) return '';
    const minutes = Math.floor(seconds / 60), hours = Math.floor(minutes / 60), days = Math.floor(hours / 24);
    if (days >= 1) return days + ' d ' + (hours % 24) + ' h';
    if (hours >= 1) return hours + ' h ' + (minutes % 60) + ' min';
    return Math.max(1, minutes) + ' min';
  }

  function ageLabel(at, now) {
    if (!at) return '';
    const minutes = Math.max(0, Math.round((now - at) / 60000));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + ' min ago';
    const hours = Math.round(minutes / 60);
    if (hours < 48) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
    return Math.round(hours / 24) + ' days ago';
  }

  const title = text => String(text || '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());

  // A volume or pool status in DSM's words, and its tone: ok, info, warning or danger.
  const VOLUME = {
    normal: ['Healthy', 'ok'], background_check: ['Checking', 'info'], data_scrubbing: ['Scrubbing', 'info'],
    expanding: ['Expanding', 'info'], repairing: ['Repairing', 'warning'], migrating: ['Migrating', 'info'],
    degrade: ['Degraded', 'warning'], degraded: ['Degraded', 'warning'], attention: ['Needs attention', 'warning'],
    crashed: ['Crashed', 'danger'], read_only: ['Read-only', 'danger'], readonly: ['Read-only', 'danger'],
  };
  function volumeStatus(status) {
    const key = String(status || '').toLowerCase();
    const known = VOLUME[key];
    const out = known ? {label: known[0], tone: known[1]} : {label: status ? title(status) : 'Unknown', tone: 'warning'};
    out.word = headline(out.tone, /crash/.test(key) ? 'Crashed' : '');
    return out;
  }

  // Storage Manager's headline word for a tone: Healthy, Warning, Critical or Crashed. A volume
  // busy scrubbing or expanding is still Healthy; the condition is said beside it.
  function headline(tone, crashed) {
    if (tone === 'danger') return crashed || 'Critical';
    if (tone === 'warning') return 'Warning';
    if (tone === 'muted') return '';
    return 'Healthy';
  }

  // Volumes, in name order, with how full each is.
  function volumeRows(storage) {
    return (storage?.volumes || []).map(v => {
      const total = finite(v.total) && v.total > 0 ? v.total : null;
      const used = finite(v.used) ? Math.max(0, v.used) : null;
      const percent = total !== null && used !== null ? Math.min(100, used / total * 100) : null;
      const status = volumeStatus(v.status);
      const fill = percent === null ? 'ok' : percent >= FULL.critical ? 'danger' : percent >= FULL.warning ? 'warning' : 'ok';
      const tone = status.tone === 'danger' || fill === 'danger' ? 'danger' : status.tone === 'warning' || fill === 'warning' ? 'warning' : 'ok';
      return {
        key: v.id || v.name, name: v.name, description: v.description || '',
        kind: [v.raid, v.fs ? v.fs.replace(/^btrfs$/, 'Btrfs').replace(/^ext4$/, 'ext4') : ''].filter(Boolean).join(' · '),
        percent, reading: percent === null ? '–' : String(Math.round(percent)),
        amount: total !== null && used !== null ? size(used) + ' of ' + size(total) : '',
        free: total !== null && used !== null ? size(Math.max(0, total - used)) + ' free' : '',
        status: status.label, statusTone: status.tone, fill, tone,
        word: status.word, note: status.word && status.label !== status.word ? status.label : '',
      };
    });
  }

  // How a drive is doing, from DSM's status, its S.M.A.R.T. verdict and its thresholds.
  function diskHealth(d) {
    const words = [d.status, d.smart, d.overview].map(s => String(s || '').toLowerCase());
    if (words.some(w => /crash|fail|abnormal|damage/.test(w))) return {label: 'Failing', tone: 'danger'};
    if (d.badSectors) return {label: 'Bad sectors', tone: 'warning'};
    if (d.lowLife) return {label: 'Wearing out', tone: 'warning'};
    if (words.some(w => /warn|attention|degrade/.test(w))) return {label: 'Warning', tone: 'warning'};
    if (words.some(w => /not_?use|uninit|not_?init/.test(w))) return {label: 'Not in use', tone: 'muted'};
    if (words[0] === 'normal' || words[0] === 'initialized') return {label: 'Healthy', tone: 'ok'};
    return {label: words[0] ? title(words[0]) : 'Unknown', tone: 'muted'};
  }

  function diskRows(storage, unit) {
    return (storage?.disks || []).map(d => {
      const health = diskHealth(d);
      const hot = finite(d.temp) ? (d.temp >= HOT.critical ? 'danger' : d.temp >= HOT.warning ? 'warning' : 'ok') : 'ok';
      return {
        key: d.id || d.name, name: d.name, model: [d.model, size(d.size) !== '–' ? size(d.size) : ''].filter(Boolean).join(' · '),
        temp: temperature(d.temp, unit), tempTone: hot, health: health.label, tone: health.tone,
        word: headline(health.tone, /crash/.test(String(d.status || '').toLowerCase()) ? 'Crashed' : '') || health.label,
        life: finite(d.life) && d.ssd ? d.life + ' % life' : '',
      };
    });
  }

  // One line about the drives: "4 drives, all healthy", or what needs a look.
  function drivesSummary(rows) {
    if (!rows.length) return '';
    const bad = rows.filter(r => r.tone === 'danger' || r.tone === 'warning' || r.tempTone !== 'ok');
    const count = rows.length + (rows.length === 1 ? ' drive' : ' drives');
    if (!bad.length) return count + ', all healthy';
    return bad.length === 1 ? bad[0].name + ': ' + (bad[0].tone === 'ok' ? 'running hot' : bad[0].health.toLowerCase()) : bad.length + ' drives need a look';
  }

  // The whole NAS's storage in one of Storage Manager's words, from its volumes and drives:
  // Healthy, Warning or Critical. A crashed volume or a failing drive makes it Critical.
  function health(volumes, disks) {
    const rows = [...(volumes || []), ...(disks || [])];
    if (!rows.length) return null;
    const tones = rows.map(r => r.statusTone || r.tone);
    const hot = (disks || []).some(d => d.tempTone && d.tempTone !== 'ok');
    if (tones.includes('danger') || (volumes || []).some(v => v.fill === 'danger')) return {word: 'Critical', tone: 'danger'};
    if (tones.includes('warning') || hot || (volumes || []).some(v => v.fill === 'warning')) return {word: 'Warning', tone: 'warning'};
    return {word: 'Healthy', tone: 'ok'};
  }

  // Free space and volume count for the storage pane's head.
  function storageSummary(rows) {
    if (!rows.length) return '';
    return rows.length + (rows.length === 1 ? ' volume' : ' volumes');
  }

  // A section's state for its pane: loading, ready, stale (data with a failed refresh or
  // old data), failed (no data), permission, or missing (this DSM doesn't offer it).
  function sectionState(section, now, maxAge) {
    const error = section?.error || null;
    if (!section?.at) {
      if (!error) return {kind: 'loading'};
      if (error.kind === 'permission' || error.kind === 'missing') return {kind: error.kind, error: error.message};
      // "Check connection" opens this placement's settings, which can't sign in again, so a
      // session DSM ended gets no such button: its message says where Test is.
      return {kind: 'failed', error: error.message, fix: error.kind === 'signin' || error.kind === 'format'};
    }
    if (error && error.kind !== 'missing') return {kind: 'stale', error: error.message, age: section.at};
    if (section.restored || (maxAge && now - section.at > maxAge)) return {kind: 'stale', age: section.at};
    return {kind: 'ready'};
  }

  // The header's status chip.
  function freshness(data, now) {
    if (!data) return {kind: 'loading', label: 'Connecting', short: '', note: ''};
    if (data.connected === false) return {kind: 'loading', label: 'Not set up', short: '', note: ''};
    if (data.problem?.kind === 'signin') return {kind: 'problem', label: 'Can’t sign in', short: 'Sign-in', note: data.problem.message};
    if (data.problem?.kind === 'session') return {kind: 'problem', label: 'Signed out', short: 'Signed out', note: data.problem.message};
    const load = sectionState(data.load, now, MAX_AGE.load);
    if (load.kind === 'ready') return {kind: 'live', label: 'Live', short: '', note: ''};
    const at = Math.max(data.load?.at || 0, data.storage?.at || 0);
    if (!at) return {kind: 'loading', label: 'Connecting', short: '', note: load.error || ''};
    const age = ageLabel(at, now);
    return {kind: 'stale', label: 'Updated ' + age, short: age.replace(' ago', ''), note: load.error || ''};
  }

  // The model, DSM version, uptime and system temperature, for the header.
  function facts(data, unit) {
    const s = data?.system;
    if (!s?.at) return [];
    const out = [];
    if (s.model) out.push({text: s.model});
    if (s.version) out.push({text: s.version});
    if (finite(s.uptime)) out.push({text: 'Up ' + uptime(s.uptime)});
    if (finite(s.temperature)) out.push({text: temperature(s.temperature, unit), tone: s.temperatureWarn ? 'warning' : ''});
    return out;
  }

  function update(data) {
    const u = data?.update;
    if (!u?.at || !u.available) return null;
    return {label: 'Update available', detail: u.version || ''};
  }

  // CPU, memory and network readings.
  function vitals(load, mode) {
    const cpu = load?.cpu || {}, memory = load?.memory || {}, net = load?.network || {};
    const percent = v => (finite(v) ? String(Math.round(v)) : '–');
    return {
      cpu: {value: percent(cpu.total), percent: finite(cpu.total) ? cpu.total : null,
        detail: finite(cpu.user) ? 'User ' + Math.round(cpu.user) + ' % · System ' + Math.round(cpu.system || 0) + ' %' : ''},
      memory: {value: percent(memory.percent), percent: finite(memory.percent) ? memory.percent : null,
        detail: finite(memory.used) && finite(memory.total) ? size(memory.used) + ' of ' + size(memory.total) : ''},
      down: rate(net.rx, mode), up: rate(net.tx, mode),
    };
  }

  // An SVG path for a trend line through `values` (nulls break it), in a `width` × `height`
  // box, scaled to `max`. The newest sample is at the right edge.
  function trend(values, width, height, max) {
    const list = Array.isArray(values) ? values : [];
    if (list.length < 2) return '';
    const top = finite(max) && max > 0 ? max : Math.max(1, ...list.filter(finite));
    const step = width / (list.length - 1);
    let d = '', pen = false;
    list.forEach((v, i) => {
      if (!finite(v)) { pen = false; return; }
      const x = (i * step).toFixed(1), y = (height - Math.min(1, Math.max(0, v / top)) * height).toFixed(1);
      d += (pen ? 'L' : 'M') + x + ' ' + y;
      pen = true;
    });
    return d;
  }

  // The same line closed down to the baseline, for Resource Monitor's filled charts: one
  // closed shape per unbroken run.
  function area(values, width, height, max) {
    const line = trend(values, width, height, max);
    if (!line) return '';
    return line.split('M').filter(Boolean).map(run => {
      const points = run.split('L');
      const first = points[0].split(' ')[0], last = points[points.length - 1].split(' ')[0];
      return 'M' + first + ' ' + height + 'L' + points.join('L') + 'L' + last + ' ' + height + 'Z';
    }).join('');
  }

  // The widest network sample in the window, so both lines share one scale.
  function networkScale(history) {
    const all = [...(history?.rx || []), ...(history?.tx || [])].filter(finite);
    return Math.max(64 * 1024, ...all) * 1.1;
  }

  // What the banner says when DSM won't let Dashledge read, and what fixes it.
  function problemText(problem) {
    if (!problem) return '';
    if (problem.kind === 'session' && problem.early) return problem.message;
    if (problem.kind === 'session') return problem.message + ' To sign in again, open Settings → Widgets → Synology DSM and press Test on this connection, then Retry here.';
    if (problem.kind === 'signin') return 'Dashledge couldn’t sign in to DSM. ' + problem.message + ' It tries again in 5 minutes, or now with Retry.';
    return problem.message || '';
  }

  root.SynologyModel = {
    MAX_AGE, FULL, HOT, settings, mode, headline, health, area, size, sizeParts, rate, temperature, uptime, ageLabel, volumeStatus, volumeRows,
    diskHealth, diskRows, drivesSummary, storageSummary, sectionState, freshness, facts, update, vitals, trend,
    networkScale, problemText,
  };
})(typeof window !== 'undefined' ? window : globalThis);
