// Dispatcharr view logic that doesn't touch the page, so tests can run it on its own:
// settings, which channels a placement shows, what's on now, the guide's timeline, the
// codecs in a fragmented MP4's init segment, and what a refused stream means.
(function (global) {
  const MIN = 60 * 1000;

  function settings(values = {}) {
    const choice = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);
    return {
      profile: typeof values.profile === 'string' && values.profile ? values.profile : 'all',
      output: typeof values.output === 'string' && values.output ? values.output : 'default',
      layout: choice(values.layout, ['guide', 'activity', 'none', 'stats'], 'guide'),
      logos: choice(values.logos, ['channel', 'm3u', 'epg'], 'channel'),
      admin: values.admin !== false,
    };
  }

  // The placement's channels: all of them, or one channel profile's. A profile that no
  // longer exists shows everything rather than nothing.
  function visibleChannels(data, profile) {
    const all = Array.isArray(data?.channels) ? data.channels : [];
    if (profile === 'all') return all;
    const chosen = (data.profiles || []).find(p => String(p.id) === String(profile));
    if (!chosen) return all;
    const ids = new Set(chosen.channels);
    return all.filter(c => ids.has(c.id));
  }

  // The image path for a channel's logo from `source` (channel, m3u or epg), falling back to
  // the channel's own logo: a logo Dispatcharr caches, or a Schedules Direct station logo.
  function logoPath(c, source = 'channel') {
    if (!c) return '';
    const cached = id => (id === null || id === undefined ? '' : 'api/channels/logos/' + id + '/cache');
    if (source === 'epg' && c.epgArt) return 'https://logos.json.schedulesdirect.org/' + c.epgArt;
    if (source === 'epg' && c.epgLogo !== null && c.epgLogo !== undefined) return cached(c.epgLogo);
    if (source === 'm3u' && c.m3uLogo !== null && c.m3uLogo !== undefined) return cached(c.m3uLogo);
    return cached(c.logo);
  }

  // The programme on now and the one after it, from a channel's [start, end, title, subtitle,
  // flags, id] rows.
  function nowAndNext(rows, now) {
    if (!Array.isArray(rows)) return {now: null, next: null, progress: 0};
    let current = null, next = null;
    for (const row of rows) {
      if (row[0] <= now && now < row[1]) current = row;
      else if (row[0] >= now && (!next || row[0] < next[0])) next = row;
    }
    const progress = current ? Math.min(1, Math.max(0, (now - current[0]) / (current[1] - current[0]))) : 0;
    return {now: current, next, progress};
  }

  // The guide's window: from the last half hour mark before now, `span` ms wide.
  function guideWindow(now, span) {
    const from = Math.floor((now - 15 * MIN) / (30 * MIN)) * 30 * MIN;
    return {from, to: from + span};
  }

  // A channel's programmes laid out in a window `width` px wide: [{row, x, w, cut}] where
  // `cut` marks a programme that started before the window.
  function timeline(rows, from, to, width) {
    if (!Array.isArray(rows) || to <= from) return [];
    const scale = width / (to - from);
    const out = [];
    for (const row of rows) {
      if (row[1] <= from || row[0] >= to) continue;
      const start = Math.max(row[0], from), end = Math.min(row[1], to);
      out.push({row, x: (start - from) * scale, w: (end - start) * scale, cut: row[0] < from});
    }
    return out;
  }

  const pad = n => String(n).padStart(2, '0');
  function clock(ms, hour12 = true) {
    const d = new Date(ms);
    if (!hour12) return pad(d.getHours()) + ':' + pad(d.getMinutes());
    const h = d.getHours() % 12 || 12;
    return h + ':' + pad(d.getMinutes()) + (d.getHours() < 12 ? ' AM' : ' PM');
  }
  function duration(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '';
    const h = Math.floor(seconds / 3600), m = Math.floor(seconds % 3600 / 60);
    if (h) return h + ' h ' + pad(m) + ' min';
    if (m) return m + ' min';
    return Math.max(0, Math.round(seconds)) + ' s';
  }
  function bitrate(kbps) {
    if (!Number.isFinite(kbps) || kbps <= 0) return '';
    return kbps >= 1000 ? (kbps / 1000).toFixed(1) + ' Mb/s' : Math.round(kbps) + ' kb/s';
  }
  const channelNumber = c => (c && Number.isFinite(c.number) ? (Number.isInteger(c.number) ? String(c.number) : c.number.toFixed(1)) : '');

  // ---- Fragmented MP4 -------------------------------------------------------------------

  const type = (b, at) => String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
  const u32 = (b, at) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];
  const hex = n => n.toString(16).padStart(2, '0');

  // Top-level boxes in `b`, stopping at one that isn't all there yet.
  function boxes(b, start = 0, end = b.length) {
    const out = [];
    let at = start;
    while (at + 8 <= end) {
      let size = u32(b, at), header = 8;
      if (size === 1) { if (at + 16 > end) break; size = u32(b, at + 12) + u32(b, at + 8) * 2 ** 32; header = 16; }
      else if (size === 0) size = end - at;
      if (size < header) break;
      if (at + size > end) { out.push({type: type(b, at + 4), start: at, header, end: at + size, partial: true}); break; }
      out.push({type: type(b, at + 4), start: at, header, end: at + size});
      at += size;
    }
    return out;
  }
  const child = (b, box, name, skip = 0) => boxes(b, box.start + box.header + skip, box.end).find(x => x.type === name);

  // An MP4 descriptor's length: up to four bytes of 7 bits.
  function descriptor(b, at) {
    let size = 0, i = 0;
    for (; i < 4; i++) { const byte = b[at + 1 + i]; size = (size << 7) | (byte & 0x7f); if (!(byte & 0x80)) break; }
    return {tag: b[at], size, body: at + 2 + i};
  }

  // The RFC 6381 codec string for one sample entry, or {unsupported} for one MSE can't play.
  function sampleCodec(b, entry) {
    const name = entry.type;
    if (name === 'avc1' || name === 'avc3') {
      const avcC = child(b, entry, 'avcC', 78);
      if (!avcC) return {codec: 'avc1.640028'};
      const p = avcC.start + avcC.header;
      return {codec: name + '.' + hex(b[p + 1]) + hex(b[p + 2]) + hex(b[p + 3])};
    }
    if (name === 'hvc1' || name === 'hev1') {
      const hvcC = child(b, entry, 'hvcC', 78);
      if (!hvcC) return {codec: name + '.1.6.L93.B0'};
      const p = hvcC.start + hvcC.header;
      const space = ['', 'A', 'B', 'C'][b[p + 1] >> 6], tier = b[p + 1] & 0x20 ? 'H' : 'L', profile = b[p + 1] & 0x1f;
      let compat = u32(b, p + 2), reversed = 0;
      for (let i = 0; i < 32; i++) { reversed = (reversed << 1) | (compat & 1); compat >>>= 1; }
      return {codec: name + '.' + space + profile + '.' + (reversed >>> 0).toString(16) + '.' + tier + b[p + 12] + '.B0'};
    }
    if (name === 'mp4a') {
      const esds = child(b, entry, 'esds', 28);
      if (!esds) return {codec: 'mp4a.40.2'};
      let at = esds.start + esds.header + 4;                     // version and flags
      let d = descriptor(b, at);                                 // ES_Descriptor
      if (d.tag !== 3) return {codec: 'mp4a.40.2'};
      at = d.body + 3;
      const flags = b[d.body + 2];
      if (flags & 0x80) at += 2;
      if (flags & 0x40) at += 1 + b[at];
      if (flags & 0x20) at += 2;
      d = descriptor(b, at);                                     // DecoderConfigDescriptor
      if (d.tag !== 4) return {codec: 'mp4a.40.2'};
      const object = b[d.body];
      if (object === 0x6b || object === 0x69) return {codec: 'mp3'};
      if (object !== 0x40) return {codec: 'mp4a.' + hex(object).toUpperCase(), unsupported: 'audio type 0x' + hex(object)};
      const config = descriptor(b, d.body + 13);                 // DecoderSpecificInfo
      const aot = config.tag === 5 ? b[config.body] >> 3 : 2;
      return {codec: 'mp4a.40.' + (aot || 2)};
    }
    if (name === 'ac-3' || name === 'ec-3') return {codec: name};
    if (name === 'Opus') return {codec: 'opus'};
    if (name === 'fLaC') return {codec: 'flac'};
    if (name === 'mp4v') return {codec: 'mp4v', unsupported: 'MPEG-2 or MPEG-4 Part 2 video'};
    return {codec: name, unsupported: name};
  }

  // The codecs in a fragmented MP4's init segment (ftyp + moov), once all of moov has
  // arrived: {complete, end (bytes the init takes), codecs, mime, unsupported}.
  function initSegment(b) {
    const top = boxes(b);
    const moov = top.find(x => x.type === 'moov');
    if (!moov || moov.partial) return {complete: false};
    const codecs = [], unsupported = [];
    for (const trak of boxes(b, moov.start + moov.header, moov.end).filter(x => x.type === 'trak')) {
      const mdia = child(b, trak, 'mdia'), minf = mdia && child(b, mdia, 'minf'), stbl = minf && child(b, minf, 'stbl'), stsd = stbl && child(b, stbl, 'stsd', 0);
      if (!stsd) continue;
      const entry = boxes(b, stsd.start + stsd.header + 8, stsd.end)[0];
      if (!entry) continue;
      const found = sampleCodec(b, entry);
      if (found.unsupported) unsupported.push(found.unsupported);
      else codecs.push(found.codec);
    }
    return {complete: true, end: moov.end, codecs, unsupported, mime: 'video/mp4; codecs="' + codecs.join(',') + '"'};
  }

  // MPEG-TS starts every 188 bytes with 0x47.
  const isTransportStream = b => b.length >= 377 && b[0] === 0x47 && b[188] === 0x47;
  const isMp4 = b => b.length >= 8 && ['ftyp', 'styp', 'moov', 'moof'].includes(type(b, 4));

  // Where in `b` (188-byte TS packets from offset 0) the last video PES starts: cutting
  // there hands the transmuxer whole video frames. -1 when there's none after `from`.
  function lastVideoStart(b, from = 0) {
    let found = -1;
    for (let at = from - (from % 188); at + 188 <= b.length; at += 188) {
      if (b[at] !== 0x47 || !(b[at + 1] & 0x40)) continue;
      let p = at + 4;
      if (b[at + 3] & 0x20) p += 1 + b[at + 4];
      if (p + 4 <= at + 188 && b[p] === 0 && b[p + 1] === 0 && b[p + 2] === 1 && (b[p + 3] & 0xf0) === 0xe0) found = at;
    }
    return found;
  }

  // What a refused or failed stream means for the pane, and when to try again (ms; 0 never).
  function streamProblem(status, message = '') {
    const text = String(message || '');
    if (/^Stream limit:/.test(text)) return {state: 'capped', text: 'Dashledge is already playing as many streams as this widget may keep.', retry: 0};
    if (status === 429) return {state: 'limit', text: 'Dispatcharr’s stream limit for this user is reached.', retry: 30000};
    if (status === 401) return {state: 'refused', text: 'Dispatcharr refused the API key. Check the connection.', retry: 0};
    if (status === 403) return {state: 'refused', text: 'Dispatcharr’s network settings don’t allow streams from this computer.', retry: 0};
    if (status === 404) return {state: 'missing', text: 'This channel isn’t on Dispatcharr anymore.', retry: 0};
    if (status >= 300 && status < 400) return {state: 'refused', text: 'This channel only redirects to its provider, which plays outside Dispatcharr.', retry: 0};
    if (status === 502 || status === 503) return {state: 'unavailable', text: 'None of this channel’s sources is working right now.', retry: 15000};
    if (status >= 500) return {state: 'unavailable', text: 'Dispatcharr couldn’t start this channel (HTTP ' + status + ').', retry: 15000};
    return {state: 'reconnecting', text: text || 'The stream stopped.', retry: 3000};
  }

  // An SVG path for a bitrate graph in a 100 × 30 box: {line, area}, scaled to the largest
  // value (at least 1 Mb/s, so a quiet channel doesn't look busy).
  function sparkPath(values) {
    // Each point is the mean of three readings: Dispatcharr's counts arrive in uneven bursts.
    const raw = (values || []).filter(Number.isFinite);
    const v = raw.map((_, i) => { const w = raw.slice(Math.max(0, i - 1), i + 2); return w.reduce((a, b) => a + b, 0) / w.length; });
    if (v.length < 2) return {line: '', area: ''};
    const top = Math.max(1000, ...v) * 1.1;
    const pts = v.map((x, i) => [(i / (v.length - 1)) * 100, 30 - (x / top) * 30].map(n => Math.round(n * 10) / 10));
    const line = 'M' + pts.map(p => p.join(' ')).join('L');
    return {line, area: line + 'L100 30L0 30Z'};
  }
  // ffmpeg's speed as shown, and whether it's keeping up (below 0.95× it falls behind).
  function speed(x) {
    if (!Number.isFinite(x) || x <= 0) return {text: '', slow: false};
    return {text: x.toFixed(2) + '×', slow: x < 0.95};
  }
  // A playlist's connections in use: {text, share (0–1, or null without a limit), full}.
  function usage(account) {
    const used = account.inUse || 0, cap = account.capacity;
    if (!cap) return {text: used + ' in use · no limit', share: null, full: false};
    return {text: used + ' of ' + cap + ' in use', share: Math.min(1, used / cap), full: used >= cap};
  }

  // The admin activity list: live channels, busiest first, with their guide channel.
  function activity(data, byUuid) {
    return (data?.live || []).map(l => ({...l, channelInfo: byUuid.get(l.channel) || null}))
      .sort((a, b) => b.viewers - a.viewers || a.name.localeCompare(b.name));
  }

  global.DispatcharrModel = {settings, logoPath, visibleChannels, nowAndNext, guideWindow, timeline, clock, duration, bitrate, channelNumber,
    boxes, initSegment, isTransportStream, isMp4, lastVideoStart, streamProblem, activity, sparkPath, speed, usage};
})(typeof window !== 'undefined' ? window : globalThis);
