// Audiobookshelf view model: what each look shows, with no DOM, so tests run it in Node.
// view.js draws it. Every function that depends on the time takes `now`, so nothing here
// reads the clock. Times from Audiobookshelf are in seconds; dates are epoch milliseconds.
(function (root) {
  // Older than this, a section's data is stale even without an error, as after a restart.
  const MAX_AGE = {live: 2 * 60 * 1000, progress: 5 * 60 * 1000, shelves: 60 * 60 * 1000};
  const COVER = /^api\/(items\/[A-Za-z0-9_-]{1,64}\/cover|authors\/[A-Za-z0-9_-]{1,64}\/image)\?width=\d{1,4}$/;
  const LOOKS = ['player', 'library'];
  const MODES = ['light', 'dark', 'black'];

  // This placement's settings, tidied.
  function settings(values) {
    const v = values || {};
    const chosen = Array.isArray(v.libraries) ? v.libraries.filter(x => typeof x === 'string') : ['*'];
    return {
      look: LOOKS.includes(v.look) ? v.look : 'player',
      appearance: MODES.includes(v.appearance) ? v.appearance : 'auto',
      libraries: chosen.includes('*') || !chosen.length ? null : chosen,
      users: v.users !== false,
      rewind: v.rewind !== false,
      goal: [0, 15, 30, 45, 60, 90, 120].includes(Number(v.goal)) ? Number(v.goal) : 30,
    };
  }

  // Which of Audiobookshelf's themes to draw: the one chosen, or Dashledge's light or dark.
  const mode = (appearance, themeMode) => (MODES.includes(appearance) ? appearance : themeMode === 'light' ? 'light' : 'dark');

  // Only covers and author portraits the manifest's `images` patterns allow.
  const isCover = path => typeof path === 'string' && COVER.test(path);
  // The same cover, larger, for the stage and the dock: a separate cache entry from the
  // shelves' 480-pixel one.
  const big = path => (isCover(path) ? path.replace(/width=\d{1,4}$/, 'width=1024') : '');

  // Seconds as "4:05", "23:14" or "1:21:08", as Audiobookshelf's player writes them.
  function clock(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '';
    const s = Math.floor(seconds), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(sec).padStart(2, '0');
  }

  // A length as "45 s", "21 min" or "48 h 39 min".
  function span(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return '';
    const s = Math.round(seconds);
    if (s < 60) return s + ' s';
    const minutes = Math.round(s / 60);
    if (minutes < 60) return minutes + ' min';
    return Math.floor(minutes / 60) + ' h ' + String(minutes % 60).padStart(2, '0') + ' min';
  }
  const left = seconds => { const t = span(seconds); return t ? t + ' left' : ''; };

  // Library totals as Audiobookshelf's Library Stats page reads them: whole hours, and sizes
  // in decimal units.
  const group = n => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  function hours(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return '';
    return group(seconds / 3600) + ' h';
  }
  function bytes(n) {
    if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) return '';
    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    let i = 0, v = n;
    while (v >= 1000 && i < units.length - 1) { v /= 1000; i += 1; }
    return (v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)) + ' ' + units[i];
  }

  function ageLabel(at, now) {
    if (!at) return '';
    const minutes = Math.max(0, Math.round((now - at) / 60000));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + ' min ago';
    const hrs = Math.round(minutes / 60);
    if (hrs < 48) return hrs + (hrs === 1 ? ' hour ago' : ' hours ago');
    return Math.round(hrs / 24) + ' days ago';
  }

  // When something was added: "Just now", "3 h ago", "Yesterday", "4 days ago", "3 weeks ago".
  function addedLabel(added, now) {
    if (!added) return '';
    const hrs = Math.max(0, (now - added) / 3600000);
    if (hrs < 1) return 'Just now';
    if (hrs < 24) return Math.floor(hrs) + ' h ago';
    const days = Math.floor(hrs / 24);
    if (days === 1) return 'Yesterday';
    if (days < 14) return days + ' days ago';
    return Math.floor(days / 7) + ' weeks ago';
  }

  const inLibraries = (libraryId, libraries) => !libraries || libraries.includes(libraryId);
  const frac = (a, b) => (b > 0 ? Math.max(0, Math.min(1, a / b)) : 0);

  // Audiobookshelf's own words for how a session plays (its Sessions page).
  const METHOD = {directplay: 'Direct play', directstream: 'Direct stream', transcode: 'Transcode', local: 'Local'};

  // One listener as the cards draw it. Positions are where the player last synced, never
  // guessed between syncs.
  function liveRow(item, {users}) {
    const duration = item.duration || 0, at = Math.min(item.position || 0, duration || Infinity);
    const ch = item.chapter && item.chapter.end > item.chapter.start ? item.chapter : null;
    const inChapter = ch ? Math.max(0, Math.min(at, ch.end) - ch.start) : 0;
    return {
      id: item.id, itemId: item.itemId || '', episodeId: item.episodeId || '', kind: item.kind, cover: isCover(item.cover) ? item.cover : '',
      title: item.title || 'Untitled', episode: item.episode || '', author: item.author || '', narrator: item.narrator || '',
      state: item.state === 'playing' ? 'playing' : 'paused',
      who: users ? item.user || '' : '', device: item.device || '', method: METHOD[item.method] || '',
      chapter: ch ? {index: ch.index, count: ch.count, title: ch.title, progress: frac(inChapter, ch.end - ch.start),
        elapsed: clock(inChapter), remaining: '-' + clock(Math.max(0, ch.end - Math.max(at, ch.start)))} : null,
      progress: frac(at, duration),
      elapsed: clock(at), total: clock(duration), left: duration ? left(Math.max(0, duration - at)) : '',
      updated: item.updated || 0,
    };
  }

  function liveRows(live, {users = true, libraries = null} = {}) {
    return (live?.items || []).filter(i => inLibraries(i.libraryId, libraries)).map(i => liveRow(i, {users}));
  }

  // Continue Listening, as Audiobookshelf's shelf orders it: last listened first.
  function progressRows(progress, {libraries = null, now} = {}) {
    return (progress?.items || []).filter(i => inLibraries(i.libraryId, libraries)).map(i => ({
      id: i.id, itemId: i.itemId || '', episodeId: i.episodeId || '', kind: i.kind, cover: isCover(i.cover) ? i.cover : '',
      title: i.title || 'Untitled', episode: i.episode || '', author: i.author || '', narrator: i.narrator || '', series: i.series || '',
      length: span(i.duration || 0),
      progress: typeof i.progress === 'number' ? Math.max(0, Math.min(1, i.progress)) : 0,
      left: i.duration ? left(Math.max(0, i.duration - (i.position || 0))) : '',
      elapsed: clock(i.position || 0), total: clock(i.duration || 0),
      when: i.updated ? ageLabel(i.updated, now) : '',
      updated: i.updated || 0,
      where: i.lastDevice ? [i.lastDevice === 'Dashledge' ? 'Dashledge' : i.lastDevice.split(' · ').pop(), i.lastAt ? ageLabel(i.lastAt, now) : ''].filter(Boolean).join(' · ') : '',
    }));
  }

  // The shelves the Bookshelf look stacks, as Audiobookshelf's Home names them: Continue
  // Listening, then each chosen library's Recently Added or Newest Episodes. A library's
  // name goes on its placard only when two libraries of the same kind would read alike.
  function shelves(data, {libraries = null, now} = {}) {
    const out = [];
    const going = progressRows(data?.progress, {libraries, now});
    if (going.length) out.push({id: 'continue', label: 'Continue', items: going.map(i => ({...i, chip: ''}))});
    const libs = (data?.libraries?.items || []).filter(l => inLibraries(l.id, libraries));
    const count = {book: libs.filter(l => l.type === 'book').length, podcast: libs.filter(l => l.type === 'podcast').length};
    for (const l of libs) {
      const items = (l.recent || []).map(i => ({
        id: i.id, itemId: i.itemId || '', episodeId: i.episodeId || '', kind: i.kind, cover: isCover(i.cover) ? i.cover : '',
        title: i.title || 'Untitled', episode: i.episode || '', author: i.author || '', narrator: i.narrator || '', series: i.series || '', progress: 0, left: '', length: span(i.duration || 0),
        when: addedLabel(i.added, now), chip: '', updated: i.added || 0,
      }));
      if (!items.length) continue;
      const base = l.type === 'podcast' ? 'New episodes' : 'New books';
      out.push({id: 'recent-' + l.id, label: count[l.type] > 1 ? base + ' · ' + l.name : base, items});
    }
    return out;
  }

  // The header's totals, as the Library Stats page sums them: books, podcasts and hours,
  // over the libraries this placement shows.
  function totals(data, {libraries = null} = {}) {
    const libs = (data?.libraries?.items || []).filter(l => inLibraries(l.id, libraries) && l.stats);
    if (!libs.length) return [];
    const sum = (type, key) => libs.filter(l => !type || l.type === type).reduce((a, l) => a + (l.stats[key] || 0), 0);
    const books = sum('book', 'items'), podcasts = sum('podcast', 'items'), authors = sum('book', 'authors');
    const out = [];
    if (libs.some(l => l.type === 'book')) out.push({value: group(books), label: books === 1 ? 'book' : 'books', key: 'books'});
    if (authors) out.push({value: group(authors), label: authors === 1 ? 'author' : 'authors', key: 'authors'});
    if (libs.some(l => l.type === 'podcast')) out.push({value: group(podcasts), label: podcasts === 1 ? 'podcast' : 'podcasts', key: 'podcasts'});
    const h = hours(sum('', 'duration'));
    if (h) out.push({value: h.replace(' h', ''), label: 'hours', key: 'hours'});
    const size = bytes(sum('', 'size'));
    if (size) out.push({value: size.split(' ')[0], label: size.split(' ')[1], key: 'size'});
    return out;
  }

  // The last seven days of the key's own listening, oldest first, as the bars on
  // Audiobookshelf's Your Stats page: minutes per day, with the day's initial.
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function week(listening, goal = 0) {
    const days = Array.isArray(listening?.week) ? listening.week.slice(-7) : [];
    if (!days.length) return null;
    const minutes = days.map(d => Math.round((d.seconds || 0) / 60));
    const max = Math.max(...minutes, goal || 0, 1);
    const total = minutes.reduce((a, b) => a + b, 0);
    return {
      bars: days.map((d, i) => {
        const date = /^\d{4}-\d{2}-\d{2}$/.test(d.date || '') ? new Date(d.date + 'T12:00:00') : null;
        return {date: d.date, day: date ? DAYS[date.getDay()] : '', minutes: minutes[i], height: minutes[i] / max, today: i === days.length - 1};
      }),
      total: span(total * 60), today: span(listening.today || 0) || '0 min', max,
      days: listening.days || 0, finished: null,
      streak: listening.streak || 0,
      goal: goal > 0 ? {minutes: goal, height: Math.min(1, goal / max), met: (listening.today || 0) / 60 >= goal} : null,
    };
  }

  // A section's state for its pane: loading, failed (nothing to show), or ready, and stale
  // with when and why.
  function paneState(section, now, maxAge) {
    const at = section?.at || 0, error = section?.error || null;
    if (!at) return error ? {kind: 'failed', error: error.message, auth: error.kind === 'auth'} : {kind: 'loading'};
    const stale = Boolean(error) || now - at > maxAge;
    const note = stale ? ['Last updated ' + ageLabel(at, now), error?.message].filter(Boolean).join(' · ') : '';
    return {kind: 'ready', stale, note, auth: error?.kind === 'auth'};
  }

  // The shelves' state, from the libraries and the reads that fill them.
  function shelfState(data, now) {
    const libs = data?.libraries;
    const lib = paneState(libs, now, MAX_AGE.shelves);
    const progress = paneState(data?.progress, now, MAX_AGE.progress);
    if (lib.kind === 'failed' && progress.kind !== 'ready') return lib;
    if (lib.kind === 'loading' && progress.kind === 'loading') return {kind: 'loading'};
    const recent = paneState({at: libs?.recentAt, error: libs?.recentError}, now, MAX_AGE.shelves);
    const parts = [lib, progress, recent].filter(p => p.kind === 'ready' || p.kind === 'failed');
    const stale = parts.find(p => p.stale || p.kind === 'failed');
    return {kind: 'ready', stale: Boolean(stale), note: stale ? stale.note || stale.error || '' : '', auth: parts.some(p => p.auth)};
  }

  // The header's status chip: live (someone is listening), idle, stale (with when and
  // why, and Retry), or connecting. A stopped connector wins over everything: its last data
  // stays on screen, but nothing will refresh it.
  function freshness(data, now, stopped = '') {
    if (stopped) return {kind: 'stopped', label: 'Connector stopped', short: 'Stopped', note: 'The Audiobookshelf connector stopped: ' + stopped, auth: false};
    const parts = [paneState(data?.live, now, MAX_AGE.live), paneState(data?.progress, now, MAX_AGE.progress), paneState(data?.libraries, now, MAX_AGE.shelves)];
    if (parts.every(p => p.kind === 'loading')) return {kind: 'loading', label: 'Connecting', note: ''};
    const stale = parts.find(p => p.stale || p.kind === 'failed');
    if (stale) {
      const at = Math.max(data?.live?.at || 0, data?.progress?.at || 0, data?.libraries?.at || 0);
      const age = at ? ageLabel(at, now) : '';
      return {kind: 'stale', label: at ? 'Updated ' + age : 'Unavailable', short: age ? age[0].toUpperCase() + age.slice(1) : 'Offline',
        note: stale.note || stale.error || '', auth: Boolean(stale.auth)};
    }
    const busy = (data?.live?.items || []).some(i => i.state === 'playing');
    return {kind: busy ? 'live' : 'idle', label: busy ? 'Listening' : 'Up to date', note: ''};
  }

  // Everything failed before anything arrived: one message for the whole widget.
  function unavailable(data, now) {
    const parts = [paneState(data?.live, now, MAX_AGE.live), paneState(data?.progress, now, MAX_AGE.progress), paneState(data?.libraries, now, MAX_AGE.shelves)];
    if (!parts.every(p => p.kind === 'failed')) return null;
    const auth = parts.find(p => p.auth);
    return {error: (auth || parts[0]).error, auth: Boolean(auth)};
  }

  // Which pane a small Bookshelf placement opens on: Listening while someone listens.
  const firstPane = rows => ((rows || []).some(r => r.state === 'playing') ? 'listen' : 'home');

  // The libraries a placement may choose from, for the dynamic Libraries setting.
  const libraryOptions = data => (data?.libraries?.items || []).map(l => ({value: l.id, label: (l.name || 'Library').slice(0, 64)}));

  // The Player look's featured item: the chosen listener while they're still there, else the
  // first one playing, else the newest session, else the last Continue Listening item.
  function featured(rows, chosen, going) {
    const pick = rows.find(r => r.id === chosen) || rows.find(r => r.state === 'playing') || rows[0];
    if (pick) return {kind: 'live', row: pick};
    if (going && going.length) return {kind: 'resume', row: going[0]};
    return null;
  }

  // A cover's colour, for the Now Playing backdrop: the most common vivid hue among its
  // pixels (RGBA bytes from a small canvas), darkened for a backdrop under light text, or
  // lightened for one under dark text. Flat colours only: no gradient sits under the
  // progress, which moves. Null for a cover with no colour to speak of.
  function tint(pixels, mode) {
    const bins = new Map();
    for (let i = 0; i + 3 < pixels.length; i += 4) {
      const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const sat = max ? (max - min) / max : 0;
      if (max < 28 || sat < 0.18) continue;
      const key = (r >> 5) + ',' + (g >> 5) + ',' + (b >> 5);
      const bin = bins.get(key) || {n: 0, r: 0, g: 0, b: 0, w: 0};
      const w = 0.5 + sat;
      bin.n += 1; bin.w += w; bin.r += r * w; bin.g += g * w; bin.b += b * w;
      bins.set(key, bin);
    }
    let best = null;
    for (const bin of bins.values()) if (!best || bin.w > best.w) best = bin;
    if (!best || best.n < 3) return null;
    const rgb = [best.r / best.w, best.g / best.w, best.b / best.w];
    // The accent: the cover's most vivid bright colour (the orange on a navy cover), when it
    // covers enough of it to be the cover's own; else the backdrop's hue.
    const vivid = bin => { const c = [bin.r / bin.w, bin.g / bin.w, bin.b / bin.w]; const mx = Math.max(...c), mn = Math.min(...c); return mx < 110 ? 0 : ((mx - mn) / mx) * (mx / 255); };
    let pop = null;
    for (const bin of bins.values()) if (bin.n >= Math.max(3, best.n * 0.08) && (!pop || vivid(bin) * Math.sqrt(bin.n) > vivid(pop) * Math.sqrt(pop.n))) pop = bin;
    const hue = pop && vivid(pop) > vivid(best) * 1.15 ? [pop.r / pop.w, pop.g / pop.w, pop.b / pop.w] : rgb;
    const mix = (c, to, f) => Math.round(c + (to - c) * f);
    const hex = a => '#' + a.map(c => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0')).join('');
    const light = mode === 'light';
    // The accent for text and progress: the hue kept, its brightness pushed until it reads on
    // the backdrop (bright on dark themes, deep on light).
    const accent = (c, lit) => {
      const m = lit ? c.map(v => mix(v, 0, 0.25)) : c.map(v => mix(v, 255, 0.25));
      const top = Math.max(...m);
      if (!lit && top < 210) return m.map(v => Math.min(255, v + (210 - top) + (v / top) * 20));
      if (lit && top > 150) return m.map(v => v * 150 / top);
      return m;
    };
    return {
      backdrop: hex(rgb.map(c => (light ? mix(c, 255, 0.86) : mix(c, mode === 'black' ? 0 : 14, 0.78)))),
      surface: hex(rgb.map(c => (light ? mix(c, 255, 0.74) : mix(c, 20, 0.66)))),
      glow: hex(accent(hue, light)),
    };
  }

  // A listener's initials for their avatar: "margaret" → "M", "Theo Lin" → "TL".
  function initials(name) {
    const words = String(name || '').trim().split(/[\s._-]+/).filter(Boolean);
    return (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?')[0]).toUpperCase();
  }

  // Covers, fetched once per path and kept in a bounded cache, least recently used first
  // out. `load(path, fresh)` resolves with a blob: URL (Dashledge.image); `revoke` frees
  // one. A failed path is forgotten, so it is asked for again once `retryAfter` has passed.
  // An evicted path's URL is revoked, and the next ask for it is `fresh`.
  function artCache({load, now, revoke = () => {}, max = 200, retryAfter = 2 * 60000}) {
    const live = new Map(), failed = new Map(), evicted = new Set();
    const bound = (set, size) => { while (set.size > size) set.delete(set.keys().next().value); };
    function get(path) {
      const hit = live.get(path);
      if (hit) { live.delete(path); live.set(path, hit); return hit.promise; }
      if (failed.has(path) && now() - failed.get(path) < retryAfter) return Promise.resolve(null);
      failed.delete(path);
      const fresh = evicted.delete(path);
      const entry = {url: ''};
      entry.promise = Promise.resolve().then(() => load(path, fresh)).then(url => {
        if (typeof url !== 'string' || !url) throw new Error('No image');
        if (live.get(path) !== entry) { revoke(url); evicted.add(path); bound(evicted, max); return null; }
        entry.url = url;
        return url;
      }).catch(() => {
        if (live.get(path) === entry) live.delete(path);
        failed.set(path, now());
        bound(failed, max);
        return null;
      });
      live.set(path, entry);
      while (live.size > max) {
        const [old, gone] = live.entries().next().value;
        live.delete(old);
        if (gone.url) { revoke(gone.url); evicted.add(old); bound(evicted, max); }
      }
      return entry.promise;
    }
    return {get, size: () => live.size};
  }

  // ---- Playing on this Mac (Dashledge's player; the connector keeps Audiobookshelf in step)

  // The key the view gives Dashledge's player, and back: "<itemId>/<episodeId>".
  const playKey = row => (row && row.itemId ? row.itemId + '/' + (row.episodeId || '') : '');
  const ACTIVE = ['loading', 'playing', 'paused', 'error'];
  const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5];
  const SLEEPS = [15, 30, 45, 60];
  const nextRate = rate => RATES.find(r => r > (rate || 1) + 0.01) ?? RATES[0];
  const rateLabel = rate => { const r = Math.round((rate || 1) * 100) / 100; return (Number.isInteger(r) ? r.toFixed(1) : String(r)) + '×'; };
  // Sleep: off → 15 → 30 → 45 → 60 → off, stepping on from the minutes left (or null).
  const nextSleep = left => (left == null ? SLEEPS[0] : SLEEPS.find(m => m > left / 60 + 1.5) ?? null);
  const sleepLabel = left => (left == null ? 'Sleep' : Math.max(1, Math.ceil(left / 60)) + ' min');

  // Which chapter `at` is in: {index (1-based), count, start, end, title}.
  function chapterOf(chapters, at) {
    const list = (Array.isArray(chapters) ? chapters : []).filter(c => c && c.end > c.start);
    if (!list.length) return null;
    let i = list.findIndex(c => at >= c.start && at < c.end);
    if (i < 0) i = at >= list[list.length - 1].end ? list.length - 1 : 0;
    return {index: i + 1, count: list.length, start: list[i].start, end: list[i].end, title: list[i].title || ''};
  }

  // Where the previous / next chapter button goes: back to this chapter's start unless within
  // its first 3 seconds, as Audiobookshelf's player does; null at either end.
  function chapterJump(chapters, at, dir) {
    const list = (Array.isArray(chapters) ? chapters : []).filter(c => c && c.end > c.start);
    const ch = chapterOf(list, at);
    if (!ch) return null;
    if (dir > 0) return ch.index < list.length ? list[ch.index].start : null;
    if (at - ch.start > 3) return ch.start;
    return ch.index > 1 ? list[ch.index - 2].start : 0;
  }

  // What Dashledge's player reports, as the stage draws it; null when nothing of ours plays.
  function localRow(state) {
    if (!state || !ACTIVE.includes(state.status)) return null;
    const [itemId, episodeId = ''] = String(state.key || '').split('/');
    if (!itemId) return null;
    const meta = state.meta || {};
    const duration = state.duration || 0, at = Math.min(state.position || 0, duration || Infinity);
    const ch = chapterOf(meta.chapters, at);
    const inChapter = ch ? Math.max(0, at - ch.start) : 0;
    const episode = Boolean(episodeId);
    return {
      id: 'local', local: true, itemId, episodeId, key: state.key,
      cover: 'api/items/' + itemId + '/cover?width=480',
      title: episode ? meta.album || meta.title || 'Podcast' : meta.title || 'Untitled', episode: episode ? meta.title || '' : '',
      author: meta.artist || '', narrator: '',
      status: state.status, state: state.status === 'playing' ? 'playing' : 'paused', error: state.error || '',
      chapter: ch ? {index: ch.index, count: ch.count, title: ch.title, progress: frac(inChapter, ch.end - ch.start),
        elapsed: clock(inChapter), remaining: '-' + clock(Math.max(0, ch.end - at))} : null,
      progress: frac(at, duration), position: at, duration, length: span(duration),
      elapsed: clock(at), total: clock(duration), left: duration ? left(Math.max(0, duration - at)) : '',
      rate: state.rate || 1, rateLabel: rateLabel(state.rate || 1),
      sleep: typeof state.sleep === 'number' ? state.sleep : null, sleepLabel: sleepLabel(typeof state.sleep === 'number' ? state.sleep : null),
    };
  }

  // Books from the connector's `browse` (a library page or a search), as tiles and the sheet
  // draw them, with this user's progress where Continue listening has it.
  function browseRows(items, going = []) {
    const byId = new Map(going.map(g => [g.id, g]));
    return (Array.isArray(items) ? items : []).filter(i => i && i.itemId).map(i => {
      const g = byId.get(i.id);
      return g ? {...g, chip: ''} : {
        id: i.id, itemId: i.itemId, episodeId: i.episodeId || '', kind: i.kind || 'book', cover: isCover(i.cover) ? i.cover : '',
        title: i.title || 'Untitled', episode: i.episode || '', author: i.author || '', narrator: i.narrator || '', series: i.series || '',
        progress: 0, left: '', length: span(i.duration || 0), when: '', chip: '', updated: i.added || 0,
      };
    });
  }

  // The book libraries a placement browses whole: [{id, label}], named only when two would
  // read alike.
  function bookLibraries(data, libraries = null) {
    const libs = (data?.libraries?.items || []).filter(l => l.type !== 'podcast' && inLibraries(l.id, libraries));
    return libs.map(l => ({id: l.id, label: libs.length > 1 ? 'All books · ' + (l.name || 'Library') : 'All books'}));
  }

  // A book's chapters as the list draws them, with the one `at` is in marked.
  function chapterList(chapters, at) {
    const list = (Array.isArray(chapters) ? chapters : []).filter(c => c && c.end > c.start);
    const ch = chapterOf(list, at);
    return list.map((c, i) => ({index: i + 1, title: c.title || 'Chapter ' + (i + 1), start: c.start, at: clock(c.start),
      length: span(c.end - c.start) || clock(c.end - c.start), current: Boolean(ch && ch.index === i + 1)}));
  }

  // The book that stopped, kept on the stage ready to resume rather than swapped for another.
  function stoppedRow(local) {
    if (!local || !local.itemId) return null;
    return {id: local.key, itemId: local.itemId, episodeId: local.episodeId || '', kind: local.episodeId ? 'podcast' : 'book',
      cover: local.cover, title: local.title, episode: local.episode, author: local.author, narrator: '', series: '',
      length: local.length, progress: local.progress, left: local.left, elapsed: local.elapsed, total: local.total, when: '', chip: '', updated: 0};
  }

  // How far back to start after time away, as audiobook players do: nothing within 5
  // minutes, 10 seconds within an hour, 20 within a day, 30 after that.
  const rewindFor = away => (!(away >= 300) ? 0 : away < 3600 ? 10 : away < 86400 ? 20 : 30);
  // Where to resume: back by that much, but not past the start of the chapter it's in.
  function resumeAt(position, chapters, away) {
    const back = rewindFor(away);
    if (!back) return position;
    const ch = chapterOf(chapters, position);
    return Math.max(ch && position - ch.start > 1 ? ch.start : 0, position - back);
  }
  // Minutes of real time until the chapter ends, at this speed; null without chapters.
  function chapterSleep(chapters, at, rate) {
    const ch = chapterOf(chapters, at);
    if (!ch) return null;
    return Math.max(5, ch.end - at) / Math.max(0.5, rate || 1) / 60;
  }
  // Bookmarks and past sessions, as the contents sheet lists them.
  const bookmarkRows = list => (Array.isArray(list) ? list : []).map(b => ({time: b.time || 0, at: clock(b.time || 0), title: b.title || 'Bookmark'}));
  const historyRows = (list, now) => (Array.isArray(list) ? list : []).filter(h => h.updated).map(h => ({
    time: h.at || 0, at: clock(h.at || 0), when: ageLabel(h.updated, now), device: h.device || '', listened: span(h.listened || 0)}));

  // ---- ChapterCue: the wide app's screens.

  // Where the app is: a stack of screens. A rail button starts a new stack at its screen;
  // a book, series or author opens on top; Back goes down one. The same screen twice in a
  // row is one entry, and the stack never grows past 12.
  const ROOTS = ['now', 'library', 'series', 'authors', 'search'];
  const sameScreen = (a, b) => a && b && a.name === b.name && (a.id || '') === (b.id || '') && (a.by || '') === (b.by || '') && (a.query || '') === (b.query || '');
  function navigate(stack, to) {
    if (!to || !to.name) return stack;
    if (ROOTS.includes(to.name) && !to.keep) return [{name: to.name}];
    const now = Array.isArray(stack) && stack.length ? stack : [{name: 'now'}];
    if (sameScreen(now[now.length - 1], to)) return now;
    return now.concat([to]).slice(-12);
  }
  const back = stack => (Array.isArray(stack) && stack.length > 1 ? stack.slice(0, -1) : stack && stack.length ? stack : [{name: 'now'}]);
  // The rail button a screen belongs to.
  const railOf = stack => {
    const s = Array.isArray(stack) ? stack : [];
    for (let i = s.length - 1; i >= 0; i--) if (ROOTS.includes(s[i].name)) return s[i].name;
    return 'now';
  };

  // The daily goal as the rail's ring: an SVG circle's dash, never a gradient. `r` is the
  // circle's radius; the fraction stops at a whole circle.
  function ring(listening, goal, r = 25) {
    const today = Math.max(0, (listening?.today || 0) / 60);
    const length = 2 * Math.PI * r;
    const f = goal > 0 ? Math.min(1, today / goal) : 0;
    return {minutes: Math.floor(today), goal: goal > 0 ? goal : 0, met: goal > 0 && today >= goal, fraction: f,
      length: +length.toFixed(2), dash: +(length * f).toFixed(2), streak: listening?.streak || 0};
  }

  // Series and authors as their pages tile them.
  function seriesRows(items) {
    return (Array.isArray(items) ? items : []).filter(x => x && x.id).map(x => ({
      id: x.id, libraryId: x.libraryId || '', name: x.name || 'Series', count: x.count || 0,
      covers: (x.covers || []).filter(isCover).slice(0, 4),
      detail: [x.count ? x.count + (x.count === 1 ? ' book' : ' books') : '', span(x.duration || 0)].filter(Boolean).join(' · '),
    }));
  }
  function authorRows(items) {
    return (Array.isArray(items) ? items : []).filter(x => x && x.id).map(x => ({
      id: x.id, libraryId: x.libraryId || '', name: x.name || 'Unknown author', image: isCover(x.image) ? x.image : '',
      initials: initials(x.name), detail: x.books ? x.books + (x.books === 1 ? ' book' : ' books') : '',
    }));
  }
  // A book page's facts, from the row and `prepare`'s about.
  function bookFacts(row, about) {
    const a = about || {};
    const out = [];
    if (row?.length) out.push(['Length', row.length]);
    if (a.series) out.push(['Series', a.series.name + (a.series.sequence ? ' · ' + a.series.sequence : '')]);
    if (row?.progress > 0 && row.left) out.push(['Left', row.left.replace(/ left$/, '')]);
    else if (a.year) out.push(['Published', a.year]);
    if (a.genres?.length && out.length < 4) out.push(['Genre', a.genres.slice(0, 2).join(', ')]);
    return out;
  }

  // Others' rows without the one this Mac plays (its session shows on the stage instead).
  const withoutLocal = (rows, local) => (local ? rows.filter(r => !(r.itemId === local.itemId && (r.episodeId || '') === local.episodeId)) : rows);

  root.AbsModel = {MAX_AGE, settings, mode, isCover, clock, span, left, hours, bytes, ageLabel, addedLabel, liveRows, progressRows,
    shelves, totals, week, paneState, shelfState, freshness, unavailable, firstPane, libraryOptions, featured, tint, initials, artCache,
    playKey, RATES, nextRate, rateLabel, nextSleep, sleepLabel, chapterOf, chapterJump, localRow, withoutLocal, browseRows, bookLibraries,
    chapterList, stoppedRow, rewindFor, resumeAt, chapterSleep, bookmarkRows, historyRows,
    big, navigate, back, railOf, ring, seriesRows, authorRows, bookFacts, group};
})(globalThis);
