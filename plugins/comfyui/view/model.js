// ComfyUI view model: pure functions the view and tests share. A classic script, since views
// load their files with <script>; it sets globalThis.comfyModel.
(() => {
  // The layout for a section of w × h reference px (the view's size divided by --dl-scale).
  //   full, wide: both workers side by side with output preview and hardware bay
  //   tall:       workers side by side as columns: state, node, progress, GPU load and the
  //               queue button above the latest output
  //   strip:      workers side by side, the same readings, page title dropped
  //   tiny:       one line per worker: name, state and progress
  function layoutFor(w, h) {
    if (!(w > 0 && h > 0)) return 'wide';
    if (w < 300 || h < 170) return 'tiny';
    if (h < 330) return 'strip';
    if (w < 900) return 'tall';
    if (w < 1700) return 'wide';
    return 'full';
  }
  // Layouts with room for the output preview and the hardware bay.
  const roomy = layout => layout === 'wide' || layout === 'full';
  // Layouts that show the latest-output preview.
  const previews = layout => layout !== 'strip' && layout !== 'tiny';

  // Each placement chooses, for the image being generated and for the latest output, whether
  // it shows on its own, waits for a tap (and hides again after 15 s), or never shows.
  const POLICIES = ['show', 'reveal', 'hide'];
  function imageSettings(s) {
    return {
      live: POLICIES.includes(s?.live) ? s.live : 'show',
      output: POLICIES.includes(s?.output) ? s.output : 'reveal',
    };
  }
  // ComfyUI's light or dark theme: the placement's Appearance, else Dashledge's mode.
  function themeMode(settings, theme) {
    const a = settings?.appearance;
    if (a === 'light' || a === 'dark') return a;
    return theme?.mode === 'light' ? 'light' : 'dark';
  }

  // What worker w's image pane offers: the sampler's live frame while its job renders, else the
  // latest output, each unless this placement hides it. `live` is the newest frame the view's
  // stream decoded for this worker: {id (its job, or null), url}.
  function pickImage(w, live, settings, stale) {
    if (stale || !w || w.status !== 'Idle' && w.status !== 'Rendering') return {kind: null, key: null, policy: null};
    if (settings.live !== 'hide' && w.active?.id && live?.url && (!live.id || live.id === w.active.id))
      return {kind: 'live', key: live.url, policy: settings.live};
    if (settings.output !== 'hide' && typeof w.output?.path === 'string' && w.output.path)
      return {kind: 'output', key: w.output.path, policy: settings.output};
    return {kind: null, key: null, policy: null};
  }
  // Whether the settings hide the image the card would show now: its latest output, unless a job
  // is rendering and live frames are allowed. An expanded card then leaves out the empty frame;
  // a card that simply has no image yet keeps its "No preview" frame.
  function imageHeld(w, settings, stale) {
    if (stale || !w || w.status === 'Offline') return false;
    const live = w.status === 'Rendering' && !!w.active?.id && settings.live !== 'hide';
    return !live && settings.output === 'hide';
  }

  // ComfyUI's binary WebSocket frames, as `encode_bytes` in ComfyUI's server.py builds them: a
  // big-endian uint32 event type, then the payload. Only sampler previews travel as binary.
  //   1 PREVIEW_IMAGE                uint32 image type (1 JPEG, 2 PNG), then the image
  //   4 PREVIEW_IMAGE_WITH_METADATA  uint32 metadata length, that much JSON
  //                                  ({prompt_id, node_id, image_type, …}), then the image
  // A preview image as {type, bytes, promptId}, or null for anything else or anything malformed.
  const MAX_FRAME = 8000000, MAX_METADATA = 65536;
  const JPEG = [0xff, 0xd8, 0xff], PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const starts = (b, magic) => b.length > magic.length && magic.every((x, i) => b[i] === x);
  function image(type, bytes, promptId) {
    if (type === 'jpeg' ? !starts(bytes, JPEG) : type === 'png' ? !starts(bytes, PNG) : true) return null;
    return {type, bytes, promptId: typeof promptId === 'string' && promptId ? promptId : null};
  }
  function decodeFrame(data) {
    // ArrayBuffer.isView and the tag work across frames, where instanceof doesn't.
    const b = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : Object.prototype.toString.call(data) === '[object ArrayBuffer]' ? new Uint8Array(data) : null;
    if (!b || b.length < 8 || b.length > MAX_FRAME) return null;
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const event = v.getUint32(0);
    if (event === 1) {
      const kind = v.getUint32(4);
      return image(kind === 1 ? 'jpeg' : kind === 2 ? 'png' : null, b.subarray(8), null);
    }
    if (event === 4) {
      const length = v.getUint32(4);
      if (length > MAX_METADATA || 8 + length >= b.length) return null;
      let meta;
      const text = b.subarray(8, 8 + length);
      try { meta = JSON.parse(typeof TextDecoder === 'function' ? new TextDecoder().decode(text) : String.fromCharCode(...text)); } catch { return null; }
      if (!meta || typeof meta !== 'object') return null;
      const type = meta.image_type === 'image/png' ? 'png' : meta.image_type === 'image/jpeg' ? 'jpeg' : null;
      return image(type, b.subarray(8 + length), meta.prompt_id);
    }
    return null;
  }

  // ---- GPU load from Host Helper ----
  const hostname = host => String(host || '').toLowerCase().replace(/^\[|\](:\d+)?$/g, '').replace(/:\d+$/, '').replace(/\.$/, '');
  const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1']);
  const isIP = h => /^\d+(\.\d+){3}$/.test(h) || h.includes(':');
  const label = h => (isIP(h) ? h : h.split('.')[0]);
  // Whether helper h runs on the machine worker w's ComfyUI runs on: the same address, or the
  // same machine name (its first label), from the helper's address or the name it reports.
  function sameMachine(w, h) {
    const a = hostname(w?.host), b = hostname(h?.host);
    if (!a || !b) return false;
    if (a === b || (LOOPBACK.has(a) && LOOPBACK.has(b))) return true;
    const names = [b, String(h.hostName || '').toLowerCase()].filter(Boolean).map(label);
    return !isIP(a) && names.includes(label(a));
  }
  // Which helper reads worker w's GPU. `choice` is the placement's setting for that worker:
  // '' or 'auto' to match by machine, 'none', or a helper's key. Returns {helper, how}, where how
  // is 'chosen', 'auto', 'none' (the user turned it off), 'missing' (the chosen helper is gone),
  // 'choose' (helpers exist but none matches) or 'unpaired' (no helper at all).
  function helperFor(w, helpers, choice) {
    const list = Array.isArray(helpers) ? helpers : [];
    if (choice === 'none') return {helper: null, how: 'none'};
    if (choice && choice !== 'auto') {
      const h = list.find(x => x.key === choice);
      return h ? {helper: h, how: 'chosen'} : {helper: null, how: list.length ? 'missing' : 'unpaired'};
    }
    if (!list.length) return {helper: null, how: 'unpaired'};
    const h = list.find(x => sameMachine(w, x));
    return h ? {helper: h, how: 'auto'} : {helper: null, how: 'choose'};
  }
  // The options the gpu1 and gpu2 settings list: automatic, none, then each helper.
  function helperOptions(helpers) {
    const list = (Array.isArray(helpers) ? helpers : []).filter(h => h?.key);
    return [{value: 'auto', label: 'Automatic: the helper on the same machine'}, {value: 'none', label: 'None'},
      ...list.map(h => ({value: h.key, label: h.name || h.hostName || h.host, detail: h.host}))];
  }
  // Worker w's GPU load now: the matched helper's busiest GPU, else Crystools' or the Dashledge
  // observer's reading from ComfyUI itself. Each counts for 15 seconds. {percent, source} or null.
  const FRESH = 15000;
  function gpuLoad(w, helper, now) {
    if (!w || w.status === 'Offline') return null;
    const loads = (helper?.gpus || []).map(g => g?.load).filter(v => Number.isFinite(v));
    if (helper && !helper.error && loads.length && now - helper.at <= FRESH)
      return {percent: Math.max(...loads), source: 'Host Helper' + (helper.hostName ? ' on ' + helper.hostName : '')};
    const r = w.gpuLoad;
    if (r && Number.isFinite(r.percent) && now - r.at <= FRESH) return {percent: r.percent, source: r.source || 'ComfyUI'};
    return null;
  }
  // Why a worker has no GPU load, and what fixes it: {text, action} where action is 'pair'
  // (open the helper's guide), 'choose' (the placement's settings) or 'retry'. Null when it has one.
  function gpuHint(w, match, load) {
    if (load || !w || w.status === 'Offline' || w.status === 'Connecting') return null;
    if (match.how === 'none') return null;
    if (match.how === 'unpaired') return {text: 'Pair Dashledge Host Helper on this machine for GPU load', action: 'pair'};
    if (match.how === 'choose') return {text: 'Choose which Host Helper reads this GPU', action: 'choose'};
    if (match.how === 'missing') return {text: 'The chosen Host Helper is no longer connected', action: 'choose'};
    if (match.helper?.error) return {text: 'Host Helper: ' + match.helper.error, action: 'retry'};
    if (match.helper && Array.isArray(match.helper.gpus) && !match.helper.gpus.length) return {text: 'Host Helper found no GPU on this machine', action: null};
    return null;
  }

  // An Apple silicon worker as its hardware panel shows it. ComfyUI calls the GPU "mps" and counts the
  // one pool of unified memory twice, as VRAM and as RAM. The Dashledge observer's /dashledge/device,
  // else the matched Host Helper's GPU, names the chip; without either the panel says "Apple silicon".
  const count = n => (Number.isInteger(n) && n > 0 && n < 10000 ? n : null);
  const bytes = n => (Number.isFinite(n) && n >= 0 ? n : null);
  function appleSilicon(apple, hardware, device, gpu) {
    const a = apple || {}, hw = hardware || {}, d = device || {}, g = gpu?.vendor === 'apple' ? gpu : {};
    const named = typeof a.chip === 'string' && a.chip ? a.chip : typeof g.model === 'string' ? g.model : '';
    const chip = named.replace(/^Apple\s+/i, '').trim().slice(0, 40);
    const parts = chip.match(/^(M\d+)(?:\s+(Pro|Max|Ultra))?$/i);
    const gpuCores = count(a.gpuCores) || count(g.cores), cpuCores = Array.isArray(a.cpu)
      ? a.cpu.reduce((n, c) => n + (count(c?.cores) || 0), 0) : 0;
    const os = typeof a.os === 'string' && /^\d+(\.\d+){0,2}$/.test(a.os) ? a.os : '';
    const torch = typeof hw.torch === 'string' ? hw.torch.slice(0, 40) : '';
    const details = chip ? [gpuCores && gpuCores + '-core GPU', cpuCores && cpuCores + '-core CPU',
      torch && 'Torch ' + torch] : ['MPS', torch && 'Torch ' + torch];
    // Memory in use: the observer's Activity Monitor figure, else ComfyUI's RAM, else its device.
    const total = bytes(a.memory) || bytes(hw.ram) || bytes(d.total);
    let used = bytes(a.memoryUsed);
    if (used == null && bytes(hw.ram) && bytes(hw.ramFree) != null) used = hw.ram - hw.ramFree;
    if (used == null && bytes(d.total) && bytes(d.free) != null) used = d.total - d.free;
    const gpuMemory = bytes(a.gpu?.memory) ?? bytes(g.memoryUsed);
    return {
      chip: chip || 'Apple silicon',
      os: os ? 'macOS ' + os : '',
      family: parts ? parts[1].toUpperCase() : '',
      tier: parts?.[2] ? parts[2][0].toUpperCase() + parts[2].slice(1).toLowerCase() : '',
      metal: typeof a.metal === 'string' && /^Metal \d{1,2}$/.test(a.metal) ? a.metal : 'Metal',
      details: details.filter(Boolean),
      memory: total && used != null ? {total, used: Math.max(0, Math.min(total, used))} : null,
      gpuMemory: total && gpuMemory != null ? {total, used: Math.min(total, gpuMemory)} : null,
    };
  }
  // A non-Apple accelerator as its panel shows it, from ComfyUI's device name ("cuda:0 NVIDIA
  // GeForce RTX 5080 : cudaMallocAsync"), its type and the system's Torch build.
  function accelerator(d, system) {
    const raw = String(d?.name || 'Accelerator');
    const prefix = raw.match(/^(cuda|xpu|hip|rocm):(\d+)\s+/i);
    const type = String(d?.type || prefix?.[1] || '').toLowerCase();
    const allocator = raw.match(/\s+:\s+(\S+)\s*$/)?.[1] || null;
    const model = raw.replace(/^(cuda|xpu|hip|rocm):\d+\s+/i, '').replace(/\s+:\s*\S*\s*$/, '').trim();
    const rocm = ['hip', 'rocm'].includes(type) || (type === 'cuda' && /rocm/i.test(system?.torch || ''));
    let vendor = '';
    if (type !== 'cpu') {
      if (type === 'xpu' || /\bIntel\b/i.test(model)) vendor = 'Intel';
      else if (rocm || /\b(AMD|Radeon|Instinct)\b/i.test(model)) vendor = 'AMD';
      else if (/\bNVIDIA\b/i.test(model)) vendor = 'NVIDIA';
    }
    const backend = type === 'xpu' ? 'XPU' : rocm ? 'ROCm' : vendor === 'NVIDIA' && type === 'cuda' ? 'CUDA' : '';
    const index = prefix ? Number(prefix[2]) : Number.isInteger(d?.index) ? d.index : null;
    return {vendor, backend, model: model.replace(/^(NVIDIA|AMD|Intel)(?:\(R\))?\s+/i, '') || raw, index, allocator};
  }

  globalThis.comfyModel = {layoutFor, roomy, previews, imageSettings, themeMode, pickImage, imageHeld, decodeFrame,
    sameMachine, helperFor, helperOptions, gpuLoad, gpuHint, appleSilicon, accelerator};
})();
