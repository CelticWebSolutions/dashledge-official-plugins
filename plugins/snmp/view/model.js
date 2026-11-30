// SNMP Monitor's view logic, kept apart from the page so tests can run it in Node:
// units, which interfaces a placement shows, extra readings, and each device's status.
(function (root) {
  const M = {};

  // Bits per second in the largest unit under 1000, three significant digits.
  M.bits = bps => {
    if (bps === null || bps === undefined || !Number.isFinite(bps)) return {value: '—', unit: 'b/s'};
    const units = ['b/s', 'kb/s', 'Mb/s', 'Gb/s', 'Tb/s'];
    let n = Math.max(0, bps), i = 0;
    while (n >= 999.5 && i < units.length - 1) { n /= 1000; i++; }
    return {value: n >= 100 || i === 0 ? String(Math.round(n)) : n.toFixed(n >= 10 ? 1 : 2), unit: units[i]};
  };
  M.bitsText = bps => { const b = M.bits(bps); return b.value + ' ' + b.unit; };

  M.bytes = n => {
    if (!Number.isFinite(n)) return '—';
    const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
    let i = 0;
    while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
    return (n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)) + ' ' + units[i];
  };

  M.uptime = seconds => {
    if (!Number.isFinite(seconds)) return '';
    const d = Math.floor(seconds / 86400), h = Math.floor(seconds % 86400 / 3600), m = Math.floor(seconds % 3600 / 60);
    return 'Up ' + (d ? d + 'd' : h ? h + 'h' : m + 'm');
  };

  M.percent = (used, total) => (Number.isFinite(used) && total > 0 ? Math.max(0, Math.min(100, used / total * 100)) : null);

  // What a placement shows of a device: its own setting, or what the device has.
  M.profile = (device, setting) => (setting && setting !== 'auto' ? setting : device.kind || 'device');

  const isLoopback = i => /^lo\d*$|loopback/i.test(i.name);
  M.interfaceValue = (device, i, many) => (many ? device.index + ':' : '') + i.name;

  // The interfaces a placement shows, busiest first. `chosen` is the setting's value:
  // ["*"] for all (loopback and down ports left out), else the values it picked.
  M.interfaces = (device, chosen, many) => {
    const all = device.interfaces || [];
    const every = !Array.isArray(chosen) || chosen.includes('*');
    const picked = every ? all.filter(i => !isLoopback(i) && i.up) : all.filter(i => chosen.includes(M.interfaceValue(device, i, many)));
    const traffic = i => (i.inBps || 0) + (i.outBps || 0);
    return [...picked].sort((a, b) => traffic(b) - traffic(a) || a.index - b.index);
  };

  M.traffic = interfaces => interfaces.reduce((t, i) => ({
    in: t.in + (i.inBps || 0), out: t.out + (i.outBps || 0), known: t.known || i.inBps !== null || i.outBps !== null,
  }), {in: 0, out: 0, known: false});

  // The options for the dynamic Interfaces setting.
  M.interfaceChoices = devices => {
    const many = devices.length > 1, out = [];
    for (const d of devices) for (const i of d.interfaces || []) {
      out.push({value: M.interfaceValue(d, i, many), label: (many ? d.name + ' · ' : '') + i.name,
        detail: [i.alias, i.speed ? M.bitsText(i.speed).replace('/s', '') : '', i.up ? '' : 'down'].filter(Boolean).join(' · ')});
    }
    return out.slice(0, 64);
  };

  // "Inlet = 1.3.6.1.4.1.9.9.13.1.3.1.3.1 °C; Fan = 1.3.6.1.4.1.2021.13.16.3.1.3.1 × 0.001 krpm"
  M.custom = text => String(text || '').split(';').map(part => {
    const m = part.trim().match(/^(.{1,24}?)\s*=\s*\.?(\d+(?:\.\d+){5,})\s*(?:[×x*]\s*(-?[\d.]+(?:e-?\d+)?))?\s*(.{0,8})$/i);
    return m && {label: m[1].trim(), oid: m[2], scale: m[3] ? Number(m[3]) : 1, unit: m[4].trim()};
  }).filter(Boolean).slice(0, 8);

  M.customValue = (spec, raw) => {
    if (raw === null || raw === undefined) return '—';
    const n = Number(raw);
    if (!Number.isFinite(n)) return String(raw).slice(0, 24);
    const v = n * spec.scale;
    return (Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2)) + (spec.unit ? ' ' + spec.unit : '');
  };

  // A status word and kind, as the bundled widgets show it: a dot and a word.
  M.status = device => {
    if (device.state === 'error') return {kind: 'error', word: device.stale || device.name ? 'Offline' : 'Unreachable'};
    if (device.state === 'connecting') return {kind: 'loading', word: 'Connecting'};
    if (device.stale) return {kind: 'stale', word: 'Stale'};
    return {kind: 'live', word: 'Live'};
  };

  // A short rolling history of one number, for the traffic chart.
  M.push = (history, at, value, keep = 60) => {
    if (history.length && history[history.length - 1].at === at) return history;
    const next = [...history, {at, value}];
    return next.length > keep ? next.slice(next.length - keep) : next;
  };

  // The polyline for `values` in a width × height box, highest at the top.
  M.path = (values, width, height, top) => {
    if (values.length < 2) return '';
    const max = Math.max(top || 0, ...values, 1);
    return values.map((v, i) => (i ? 'L' : 'M') + (i / (values.length - 1) * width).toFixed(1) + ' ' + (height - v / max * height).toFixed(1)).join(' ');
  };

  root.SnmpModel = M;
})(typeof window !== 'undefined' ? window : globalThis);
