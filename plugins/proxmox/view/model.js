// Proxmox view model: pure functions the view and tests share. A classic script, since
// views load their files with <script>; it sets globalThis.ProxmoxModel.
(() => {
  const STALE = 20000, WINDOW = 600000;

  // Which composition a placement gets. width and height are the frame's CSS px; scale is
  // --dl-scale, so the tiers are in reference-canvas px (1920 × 540 is the whole Edge).
  //   full   the whole Edge: metrics, trend, node cards and the VM panel
  //   wide   a wide section: the same, with fewer node cards per page
  //   tall   a column: dials over node cards; the VM list opens from the Running VMs card
  //   strip  a short band: VM count, CPU and memory dials, nodes online and quorum
  //   tiny   just the CPU and memory dials
  function layoutFor(width, height, scale = 1) {
    const factor = Number.isFinite(scale) && scale > 0 ? scale : 1;
    const w = width / factor, h = height / factor;
    if (!(w > 0 && h > 0)) return 'full';
    if (w < 300 || h < 170) return 'tiny';
    if (h < 330) return 'strip';
    if (w < 900) return 'tall';
    return w < 1700 ? 'wide' : 'full';
  }

  // What the header and notice say about the connector's latest snapshot.
  //   kind  loading | live | stale | error (no reading yet) | unconnected
  //   fix   true when the connection itself needs changing (token, permission, address)
  function status(snapshot, now = Date.now()) {
    const error = snapshot?.error || null;
    const fix = ['auth', 'permission', 'missing', 'format'].includes(error?.kind);
    if (snapshot && snapshot.connected === false)
      return {kind: 'unconnected', signal: 'Not connected', stamp: '', notice: 'Choose a Proxmox connection for this section.', fix: true};
    if (!snapshot?.data) {
      if (error) return {kind: 'error', signal: 'Offline', stamp: '', notice: error.message, fix};
      return {kind: 'loading', signal: 'Connecting', stamp: '', notice: '', fix: false};
    }
    const at = snapshot.sampleAt ? new Date(snapshot.sampleAt).toLocaleTimeString() : '';
    if (!error && snapshot.sampleAt && now - snapshot.sampleAt < STALE) return {kind: 'live', signal: 'Live', stamp: at, notice: '', fix: false};
    return {kind: 'stale', signal: 'Stale', stamp: at,
      notice: error ? error.message.trim().replace(/([^.!?])$/, '$1.') + ' Showing the last reading.' : 'No new reading for a while. Showing the last one.', fix};
  }

  // SVG paths for the ten-minute trend in a 500 × 88 box: a line per metric, and the area
  // under the CPU line. A missing sample, or one more than 16 s after the last, starts a
  // new segment, so a gap stays a gap.
  function trend(history, at) {
    const out = {cpu: '', ram: '', area: ''};
    for (const metric of ['cpu', 'ram']) {
      let path = '', area = '', previous = 0, firstX = null, lastX = null;
      const close = () => { if (firstX !== null) area += 'L' + lastX + ' 88 L' + firstX + ' 88 Z '; firstX = null; };
      for (const point of history || []) {
        const v = point[metric];
        if (v == null || !(point.at >= at - WINDOW)) { previous = 0; close(); continue; }
        const x = (500 * (1 - (at - point.at) / WINDOW)).toFixed(1), y = (87 - 86 * Math.max(0, Math.min(1, v))).toFixed(1);
        const joined = previous && point.at - previous < 16000;
        if (!joined) { close(); firstX = x; }
        lastX = x;
        const step = (joined ? 'L' : 'M') + x + ' ' + y + ' ';
        path += step; area += step; previous = point.at;
      }
      close();
      out[metric] = path.trim();
      if (metric === 'cpu') out.area = area.trim();
    }
    return out;
  }

  const pct = n => n == null ? '—' : Math.round(100 * n) + '%';
  const gib = n => n == null ? '—' : (n / 2 ** 30).toLocaleString('en-US', {maximumFractionDigits: 1}) + ' GiB';
  const uptime = seconds => {
    if (seconds == null) return '—';
    const hours = Math.floor(seconds / 3600);
    return 'Up ' + (hours >= 24 ? Math.floor(hours / 24) + 'd' : hours + 'h');
  };

  // A node card's lines.
  function nodeCard(n) {
    const ram = n.online && n.capacity && n.used != null ? n.used / n.capacity : null, cpu = n.online ? n.cpu : null;
    return {
      name: n.name, online: n.online, state: n.online ? 'Online' : 'Offline', busy: !!(n.online && n.cpu > 0 && n.vms > 0),
      cpu, cpuText: n.online && n.cores ? pct(cpu) + ' · ' + n.cores + ' cores' : pct(cpu),
      ram, ramText: ram == null ? '—' : gib(n.used) + ' / ' + gib(n.capacity) + ' · ' + pct(ram),
      vms: n.online ? n.vms + (n.vms === 1 ? ' running VM' : ' running VMs') : 'VM count unavailable',
      uptime: n.online ? uptime(n.uptime) : '—',
    };
  }

  // A running VM's card.
  function vmCard(vm) {
    const ram = vm.used != null && vm.capacity > 0 ? vm.used / vm.capacity : null;
    return {
      id: vm.id, name: vm.name, where: vm.node + ' · VM ' + vm.id, busy: vm.cpu > 0,
      cpu: vm.cpu, cpuText: pct(vm.cpu), cores: vm.cores == null ? 'vCPU count unavailable' : vm.cores + ' vCPU',
      ram, ramText: pct(ram), memory: gib(vm.used) + ' / ' + gib(vm.capacity),
    };
  }

  // The summary line under the Running VMs count.
  const guests = data => data ? data.total + (data.total === 1 ? ' VM' : ' VMs') + ' total · ' + data.containers + ' LXC running' : 'Waiting for the cluster';

  globalThis.ProxmoxModel = {layoutFor, status, trend, nodeCard, vmCard, guests, pct, gib};
})();
