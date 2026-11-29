// A Dispatcharr channel played live with Media Source Extensions.
//
// Dashledge relays the channel's HTTP body (the manifest's `tv` stream) as it arrives.
// Dispatcharr 0.34 and later send fragmented MP4 when asked (`output_format=fmp4`), which
// goes straight into a SourceBuffer once its init segment says which codecs it holds.
// Older Dispatcharr, or a channel it can't repackage, sends MPEG-TS instead: that goes
// through mux.js (view/vendor/mux.min.js) into fragmented MP4 first.
//
// The view runs in a sandboxed frame with an opaque origin, where a blob: media URL doesn't
// play, so the MediaSource is attached with `video.srcObject`.
//
// States reported to onState(state, why): connecting, live, reconnecting, and the ones
// DispatcharrModel.streamProblem names (limit, refused, missing, unavailable, capped),
// plus unsupported (this Mac can't decode the channel's video or audio).
(() => {
  const M = window.DispatcharrModel;
  const Source = window.ManagedMediaSource || window.MediaSource;
  const STALL = 15000;
  // Video arrives a whole fragment at a time: Dispatcharr's fMP4 sends one per keyframe, often
  // 2–3 s long. Playing from the moment the first one lands leaves nothing in hand when the next
  // is a little late, so playback starts a second after the first frames are buffered, from one
  // fragment and a second behind the newest video (Dispatcharr may send several seconds it had
  // buffered at once). After that it never jumps ahead to catch up: jumping closer than a
  // fragment to the live edge only runs dry again.
  const CUSHION = 1000;
  const KEEP = 20;           // seconds of played video kept for a small rewind
  const TS_FLUSH = 900;      // ms of MPEG-TS gathered per transmux

  window.DispatcharrPlayer = function play(video, {channel, output = 'default', onState = () => {}, onInfo = () => {}}) {
    let stream = null, source = null, buffer = null, queue = [], stopped = false, timer = 0, watchdog = 0;
    let retry = 1000, lastData = 0, lastTrim = 0, objectURL = '', format = 'fmp4', head = null, mode = '', transmuxer = null;
    let pendingTs = null, tsTimer = 0, initSent = false, info = {}, starting = false, startTimer = 0, lastEnd = 0, piece = 0;
    video.playsInline = true;
    video.disableRemotePlayback = true; // ManagedMediaSource needs this before attaching.

    const reset = () => {
      queue = [];
      buffer = null;
      head = null;
      mode = '';
      transmuxer?.dispose?.();
      transmuxer = null;
      pendingTs = null;
      initSent = false;
      starting = false;
      lastEnd = 0;
      piece = 0;
      clearTimeout(tsTimer);
      clearTimeout(startTimer);
      if (source && video.srcObject === source) video.srcObject = null;
      if (objectURL) { video.removeAttribute('src'); video.load(); URL.revokeObjectURL(objectURL); objectURL = ''; }
      source = null;
    };

    // Append queued data one piece at a time, skip gaps and trim what's played.
    const pump = () => {
      if (!buffer || buffer.updating) return;
      const ranges = buffer.buffered;
      if (ranges.length) {
        const last = ranges.length - 1, end = ranges.end(last), oldest = ranges.start(0);
        // The longest fragment so far: how far the buffered end moves in one step.
        if (end > lastEnd) { if (lastEnd) piece = Math.max(piece, Math.min(end - lastEnd, 6)); lastEnd = end; }
        if (!video.seeking && video.currentTime < ranges.start(last) && end - ranges.start(last) > 0.5) video.currentTime = ranges.start(last);
        if (starting) { starting = false; startTimer = setTimeout(begin, CUSHION); }
        const now = Date.now();
        if (now - lastTrim > 5000 && video.currentTime - oldest > KEEP * 1.5) {
          lastTrim = now;
          const to = video.currentTime - KEEP;
          if (to > oldest + 0.05) {
            try { buffer.remove(oldest, to); return; } catch {}
          }
        }
        if (end - oldest > 240) return restart('reconnecting', 'buffer full');
      }
      const next = queue.shift();
      if (next) {
        try { buffer.appendBuffer(next); } catch (error) {
          if (error?.name === 'QuotaExceededError') { queue.unshift(next); lastTrim = 0; return; }
          restart('reconnecting', 'append: ' + (error?.name || error));
        }
      }
    };
    const enqueue = bytes => {
      queue.push(bytes);
      if (queue.length > 200) queue.splice(0, queue.length - 100); // fell far behind: drop the oldest
      pump();
    };

    const begin = () => {
      const ranges = buffer?.buffered;
      if (ranges?.length && piece) {
        const end = ranges.end(ranges.length - 1), from = end - piece - CUSHION / 1000;
        if (from > video.currentTime + 0.5) video.currentTime = from;
      }
      play();
    };
    const play = () => video.play().catch(error => {
      // Sound needs a tap first: play muted and let the view offer sound.
      if (!video.muted) { video.muted = true; onInfo({...info, muted: 'blocked'}); video.play().catch(() => {}); }
      else onState('reconnecting', 'play: ' + (error?.name || error));
    });

    const attach = mime => new Promise((resolve, reject) => {
      if (!Source.isTypeSupported(mime)) return reject(new Error(mime));
      source = new Source();
      // Held until the cushion is buffered (a play() from the tap would start at the first frame).
      video.pause();
      try {
        video.srcObject = source;
      } catch {
        // Engines without MediaSource as srcObject (Chromium) play a blob: URL instead.
        objectURL = URL.createObjectURL(source);
        video.src = objectURL;
      }
      source.addEventListener('sourceopen', () => {
        try {
          buffer = source.addSourceBuffer(mime);
          buffer.mode = 'segments';
          buffer.addEventListener('updateend', pump);
          starting = true;
          resolve();
          pump();
        } catch (error) {
          reject(error);
        }
      }, {once: true});
    });

    // Fragmented MP4: hold the start until the whole init segment is here, read its codecs,
    // then pass everything through.
    const takeMp4 = bytes => {
      if (buffer || mode === 'attaching') return buffer ? enqueue(bytes) : queue.push(bytes);
      head = head ? concat(head, bytes) : bytes;
      const init = M.initSegment(head);
      if (!init.complete) {
        if (head.length > 4 * 1024 * 1024) end('unsupported', 'no init segment in the first 4 MB');
        return;
      }
      if (init.unsupported.length || !init.codecs.length) return end('unsupported', (init.unsupported.join(' and ') || 'no tracks') + ' can’t play here');
      info = {codecs: init.codecs, container: 'fMP4'};
      onInfo(info);
      mode = 'attaching';
      queue.push(head);
      head = null;
      attach(init.mime).then(() => { mode = 'mp4'; retry = 1000; onState('live'); }, error => end('unsupported', describe(init.codecs) + ' can’t play on this Mac (' + (error?.message || error) + ')'));
    };

    // MPEG-TS: transmux whole video frames at a time into fragmented MP4.
    const takeTs = bytes => {
      if (!window.muxjs?.mp4?.Transmuxer) return end('unsupported', 'MPEG-TS needs the transmuxer, which didn’t load');
      if (!transmuxer) {
        transmuxer = new window.muxjs.mp4.Transmuxer({remux: true});
        transmuxer.on('data', segment => {
          const data = new Uint8Array(segment.data);
          if (!initSent) {
            const init = M.initSegment(new Uint8Array(segment.initSegment));
            if (!init.complete || !init.codecs.length) return end('unsupported', 'the channel’s MPEG-TS has no video or audio this Mac plays');
            initSent = true;
            info = {codecs: init.codecs, container: 'MPEG-TS'};
            onInfo(info);
            queue.push(concat(new Uint8Array(segment.initSegment), data).buffer);
            attach(init.mime).then(() => { retry = 1000; onState('live'); }, error => end('unsupported', describe(init.codecs) + ' can’t play on this Mac (' + (error?.message || error) + ')'));
            return;
          }
          buffer ? enqueue(data.buffer) : queue.push(data.buffer);
        });
      }
      pendingTs = pendingTs ? concat(pendingTs, bytes) : bytes;
      if (!tsTimer) tsTimer = setTimeout(flushTs, TS_FLUSH);
    };
    function flushTs() {
      tsTimer = 0;
      if (!transmuxer || !pendingTs) return;
      const cut = M.lastVideoStart(pendingTs, Math.max(0, pendingTs.length - 4 * 1024 * 1024));
      if (cut <= 0) { tsTimer = setTimeout(flushTs, TS_FLUSH); return; }
      const whole = pendingTs.subarray(0, cut);
      pendingTs = pendingTs.slice(cut);
      transmuxer.push(whole);
      transmuxer.flush();
      if (pendingTs.length) tsTimer = setTimeout(flushTs, TS_FLUSH);
    }

    const take = data => {
      lastData = Date.now();
      const bytes = new Uint8Array(data);
      if (!mode || mode === 'sniff') {
        head = head ? concat(head, bytes) : bytes;
        if (head.length < 400) return;
        const first = head;
        head = null;
        if (M.isMp4(first)) { mode = 'fmp4'; return takeMp4(first); }
        if (M.isTransportStream(first)) { mode = 'ts'; return takeTs(first); }
        return end('unsupported', 'Dispatcharr sent neither MP4 nor MPEG-TS');
      }
      if (mode === 'ts') return takeTs(bytes);
      return takeMp4(bytes);
    };

    const drop = () => {
      const current = stream;
      stream = null;
      clearInterval(watchdog);
      current?.close();
      reset();
    };
    const restart = (state, why = '', after = retry) => {
      if (stopped) return;
      onState(state || 'reconnecting', why);
      drop();
      clearTimeout(timer);
      timer = setTimeout(start, after);
      retry = Math.min(retry * 2, 15000);
    };
    const end = (state, why = '') => {
      stopped = true;
      clearTimeout(timer);
      drop();
      onState(state, why);
    };

    async function start() {
      if (stopped || stream) return;
      if (!Source) return end('unsupported', 'no Media Source Extensions');
      onState('connecting');
      let current;
      try {
        current = output !== 'default'
          ? await Dashledge.stream.open('tv-profile', {channel, format, profile: output})
          : await Dashledge.stream.open('tv', {channel, format});
      } catch (error) {
        const problem = M.streamProblem(0, String(error?.message || error));
        if (problem.state === 'capped') return end('capped', problem.text);
        return restart('reconnecting', problem.text);
      }
      if (stopped) return current.close();
      stream = current;
      lastData = Date.now();
      let opened = false, refused = null, lastTime = -1, still = Date.now();
      watchdog = setInterval(() => {
        const now = Date.now();
        if (now - lastData > STALL) return restart('reconnecting', opened ? 'no video for 15 s' : 'Dispatcharr didn’t start the channel');
        if (!buffer || video.paused || document.hidden) { still = now; return; }
        if (video.currentTime !== lastTime) { lastTime = video.currentTime; still = now; }
        else if (now - still > STALL) restart('reconnecting', 'the picture stopped');
      }, 3000);
      // The body's first bytes say what it is: an output profile's ffmpeg may send MPEG-TS
      // under a video/mp4 header, so the content type is only shown, never trusted.
      current.onopen = ({contentType = ''} = {}) => {
        opened = true;
        mode = 'sniff';
        info = {...info, contentType: contentType.split(';')[0].trim().toLowerCase()};
      };
      current.onerror = ({message, status}) => { refused = {status: Number(status) || 0, message: String(message || '')}; };
      current.onmessage = ({data}) => { if (stream === current && typeof data !== 'string') take(data); };
      current.onclose = () => {
        if (stream !== current) return;
        stream = null;
        if (refused && refused.status) {
          const problem = M.streamProblem(refused.status, refused.message);
          if (!problem.retry) return end(problem.state, problem.text);
          return restart(problem.state, problem.text, problem.retry);
        }
        restart('reconnecting', refused?.message || (opened ? 'Dispatcharr ended the stream' : 'the stream closed before it opened'));
      };
    }
    start();
    return {
      info: () => info,
      stop() {
        stopped = true;
        clearTimeout(timer);
        drop();
      },
    };
  };

  function concat(a, b) {
    const out = new Uint8Array(a.byteLength + b.byteLength);
    out.set(a instanceof Uint8Array ? a : new Uint8Array(a), 0);
    out.set(b instanceof Uint8Array ? b : new Uint8Array(b), a.byteLength);
    return out;
  }
  const NAMES = {avc1: 'H.264', avc3: 'H.264', hvc1: 'HEVC', hev1: 'HEVC', mp4a: 'AAC', 'ac-3': 'Dolby Digital', 'ec-3': 'Dolby Digital Plus', mp3: 'MP3', opus: 'Opus'};
  const describe = codecs => codecs.map(c => NAMES[c.split('.')[0]] || c).join(' + ');
})();
