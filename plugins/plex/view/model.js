// Plex view model: what each pane shows, with no DOM, so tests run it in Node. view.js
// draws it. Every function that depends on the time takes `now`, so nothing here reads
// the clock.
(function (root) {
  const KINDS = ['movie', 'show', 'music'];
  // Older than this, a section's data is stale even without an error, as after a restart.
  const MAX_AGE = {sessions: 2 * 60 * 1000, recent: 60 * 60 * 1000};
  const ART = /^library\/metadata\/\d{1,12}\/(thumb|art)\/\d{1,14}$/;

  // This placement's settings, tidied. `kinds` is what Recently added lists; `all` also
  // lets in what fits none of them, such as photos and clips.
  function settings(values) {
    const chosen = Array.isArray(values?.libraries) ? values.libraries : ['*'];
    const all = chosen.includes('*');
    return {kinds: all ? KINDS.slice() : KINDS.filter(k => chosen.includes(k)), all, users: values?.users !== false};
  }

  // Only artwork the manifest's `images` patterns allow.
  const isArt = path => typeof path === 'string' && ART.test(path);

  // Milliseconds as "4:05", "23:14" or "1:21:08".
  function clock(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '';
    const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = s % 60;
    return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(sec).padStart(2, '0');
  }

  // Time left as "45 s left", "21 min left" or "1 h 05 min left".
  function left(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '';
    const s = Math.round(ms / 1000);
    if (s < 60) return s + ' s left';
    const minutes = Math.round(s / 60);
    if (minutes < 60) return minutes + ' min left';
    return Math.floor(minutes / 60) + ' h ' + String(minutes % 60).padStart(2, '0') + ' min left';
  }

  // Plex reports a session's bandwidth in kilobits a second.
  function mbps(kbps) {
    if (typeof kbps !== 'number' || !Number.isFinite(kbps) || kbps <= 0) return '';
    if (kbps < 1000) return Math.round(kbps) + ' kbps';
    const m = kbps / 1000;
    return (m >= 100 ? Math.round(m) : m.toFixed(1)) + ' Mbps';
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

  // When something was added, for its chip: "Just now", "3 h ago", "Yesterday", "4 days
  // ago", then "3 weeks ago".
  function addedLabel(added, now) {
    if (!added) return '';
    const hours = Math.max(0, (now - added) / 3600000);
    if (hours < 1) return 'Just now';
    if (hours < 24) return Math.floor(hours) + ' h ago';
    const days = Math.floor(hours / 24);
    if (days === 1) return 'Yesterday';
    if (days < 14) return days + ' days ago';
    return Math.floor(days / 7) + ' weeks ago';
  }

  // The same, for a narrow tile's chip: "Now", "3 h", "1 d", "4 d", "3 wk".
  function addedShort(added, now) {
    if (!added) return '';
    const hours = Math.max(0, (now - added) / 3600000);
    if (hours < 1) return 'Now';
    if (hours < 24) return Math.floor(hours) + ' h';
    const days = Math.floor(hours / 24);
    return days < 14 ? days + ' d' : Math.floor(days / 7) + ' wk';
  }

  const DECISION = {
    directplay: {label: 'Direct Play', tone: 'direct'},
    directstream: {label: 'Direct Stream', tone: 'stream'},
    transcode: {label: 'Transcode', tone: 'transcode'},
  };
  const STATE = {playing: 'Playing', paused: 'Paused', buffering: 'Buffering'};
  const ORDER = {playing: 0, buffering: 1, paused: 2};

  // Where playback is now: Plex's position plus the time since it was read, while playing
  // and only while that read is fresh. Stale sessions hold their last known position, so a
  // card never looks live after Plex stops answering or the app restarts.
  function position(item, at, now) {
    const offset = item.offset || 0, duration = item.duration || 0;
    const moved = item.state === 'playing' && at && now > at && now - at <= MAX_AGE.sessions ? now - at : 0;
    return duration ? Math.min(duration, offset + moved) : offset + moved;
  }

  // Plex's words for one stream's decision.
  const WORD = {directplay: 'Direct Play', copy: 'Direct Stream', transcode: 'Transcode', burn: 'Burn'};
  const word = d => WORD[d] || 'Direct Play';
  const join = (...parts) => parts.filter(Boolean).join(' ');

  // The card's detail lines, in the order Plex's dashboard lists them and the order a short
  // card leaves them out from the end: Stream, Video, Audio, Subtitle, Container, Location.
  function detailLines(item) {
    const src = item.source || {}, dst = item.target || {}, dec = item.decisions || {};
    const d = DECISION[item.decision] || DECISION.directplay;
    const lines = [];
    const change = item.decision === 'transcode' && src.resolution && dst.resolution && src.resolution !== dst.resolution ? src.resolution + ' → ' + dst.resolution : '';
    lines.push({label: 'Stream', value: [d.label + (item.hardware ? ' (hw)' : ''), change].filter(Boolean).join(' · '), tone: d.tone});
    if (dec.video) {
      const from = join(src.video, src.resolution), to = join(dst.video, dst.resolution);
      lines.push({label: 'Video', value: dec.video === 'transcode' && to ? 'Transcode (' + from + ' → ' + to + ')' : word(dec.video) + (from ? ' (' + from + ')' : ''), tone: dec.video === 'transcode' ? 'transcode' : ''});
    }
    if (dec.audio) {
      lines.push({label: 'Audio', value: dec.audio === 'transcode' && dst.audio ? 'Transcode (' + (src.audio ? src.audio + ' → ' : '') + dst.audio + ')' : word(dec.audio) + (src.audio ? ' (' + src.audio + ')' : ''), tone: dec.audio === 'transcode' ? 'transcode' : ''});
    }
    if (dec.subtitle) lines.push({label: 'Subtitle', value: word(dec.subtitle) + (item.subtitleCodec ? ' (' + item.subtitleCodec + ')' : ''), tone: dec.subtitle === 'burn' ? 'transcode' : ''});
    const box = (src.container || '').toUpperCase(), out = (dst.container || '').toUpperCase();
    if (box) lines.push({label: 'Container', value: out && out !== box ? 'Converting (' + box + ' → ' + out + ')' : box, tone: ''});
    const where = item.remote ? (item.relayed ? 'WAN, relayed' : 'WAN') : 'LAN';
    lines.push({label: 'Location', value: [where, mbps(item.bandwidth)].filter(Boolean).join(' · '), tone: ''});
    return lines;
  }

  // One card per session: playing first, then buffering and paused, each by title.
  function sessionRows(items, {at = 0, now = 0, users = true} = {}) {
    return (items || []).map(item => {
      const d = DECISION[item.decision] || DECISION.directplay;
      const pos = position(item, at, now);
      const progress = item.duration ? Math.min(1, Math.max(0, pos / item.duration)) : null;
      const where = item.remote ? (item.relayed ? 'Remote, relayed' : 'Remote') : 'Local';
      const who = users && item.user ? item.user + ' on ' + item.player : item.player;
      const quality = item.decision === 'transcode' && item.target?.resolution && item.source?.resolution && item.target.resolution !== item.source.resolution
        ? item.source.resolution + ' → ' + item.target.resolution : item.source?.resolution || '';
      return {
        key: 's' + item.id, title: item.title, subtitle: item.subtitle || (item.year ? String(item.year) : ''),
        poster: isArt(item.poster) ? item.poster : '', backdrop: isArt(item.backdrop) ? item.backdrop : '', square: Boolean(item.square),
        state: item.state, phase: STATE[item.state] || 'Playing', decision: d.label, tone: d.tone,
        why: (item.reasons || []).join(' · '), hardware: Boolean(item.hardware), throttled: Boolean(item.throttled),
        lines: detailLines(item), platform: item.platform || '',
        who, user: users && item.user ? item.user : '', player: item.player || '', product: item.product || '', where, rate: mbps(item.bandwidth),
        meta: [item.product, where, mbps(item.bandwidth)].filter(Boolean).join(' · '), quality,
        remote: Boolean(item.remote), progress, percent: progress === null ? '' : Math.floor(progress * 100) + '%',
        elapsed: clock(pos), length: clock(item.duration), left: item.duration ? left(item.duration - pos) : '',
        sort: [ORDER[item.state] ?? 9, item.title || ''],
      };
    }).sort((a, b) => a.sort[0] - b.sort[0] || a.sort[1].localeCompare(b.sort[1]));
  }

  // Bandwidth across sessions, and the part leaving the network.
  function totals(items) {
    const list = items || [];
    const sum = xs => xs.reduce((n, i) => n + (i.bandwidth || 0), 0);
    return {
      count: list.length,
      playing: list.filter(i => i.state !== 'paused').length,
      transcodes: list.filter(i => i.decision === 'transcode').length,
      bandwidth: sum(list),
      wan: sum(list.filter(i => i.remote)),
      remote: list.filter(i => i.remote).length,
    };
  }

  // The header's figures: [{text, tone}], such as "3 streams", "1 transcoding" (tone
  // warning), "26.1 Mbps" and "WAN 8.4 Mbps", or "Nobody's watching".
  function headerStats(items) {
    const t = totals(items);
    if (!t.count) return [{text: 'Nobody’s watching', tone: ''}];
    const stats = [{text: t.count + (t.count === 1 ? ' stream' : ' streams'), tone: ''}];
    if (t.transcodes) stats.push({text: t.transcodes + ' transcoding', tone: 'warning'});
    if (t.bandwidth) stats.push({text: mbps(t.bandwidth), tone: ''});
    stats.push({text: 'WAN ' + (mbps(t.wan) || '0 Mbps'), tone: t.wan ? 'remote' : ''});
    return stats;
  }
  const headerSummary = items => headerStats(items).map(s => s.text).join(' · ');

  // How many arrivals the shelf shows at most.
  const SHELF = 40;

  // Every arrival in the connector's per-kind lists ({movie, show, music, other}), however
  // many kinds this placement shows, so the view can tell "nothing added" from "nothing of
  // these kinds".
  const recentCount = lists => Object.values(lists || {}).reduce((n, l) => n + (Array.isArray(l) ? l.length : 0), 0);

  // Recently added, as a shelf: the lists of the kinds this placement shows, merged newest
  // first. `all` also lets in what fits none of them, such as photos.
  function recentRows(lists, {kinds = KINDS, all = true, now = 0} = {}) {
    const chosen = Object.entries(lists || {}).filter(([kind, l]) => Array.isArray(l) && (kinds.includes(kind) || (all && !KINDS.includes(kind))));
    const seen = new Set();
    return chosen.flatMap(([, l]) => l)
      .filter(i => i && i.id && !seen.has(i.id) && seen.add(i.id))
      .sort((a, b) => (b.added || 0) - (a.added || 0))
      .slice(0, SHELF)
      .map(i => ({
        key: 'r' + i.id, title: i.title, subtitle: i.subtitle || (i.year ? String(i.year) : ''),
        poster: isArt(i.poster) ? i.poster : '', backdrop: isArt(i.backdrop) ? i.backdrop : '', square: Boolean(i.square),
        chip: addedLabel(i.added, now), chipShort: addedShort(i.added, now), fresh: Boolean(i.added) && now - i.added < 24 * 3600000,
        section: i.section || '', kind: i.kind,
      }));
  }

  // Continue Watching, as Plex's row of 16:9 stills with an orange bar under each.
  function deckRows(items) {
    return (items || []).filter(i => i && i.id).map(i => {
      const progress = i.duration ? Math.min(1, Math.max(0, (i.offset || 0) / i.duration)) : 0;
      return {key: 'd' + i.id, title: i.title || '', subtitle: i.subtitle || '', still: isArt(i.still) ? i.still : '',
        progress: Math.round(progress * 100) / 100, left: progress > 0 && i.duration ? left(i.duration - i.offset) : ''};
    });
  }

  // Recently added as Plex's home hubs: one shelf per library, the library with the newest
  // arrival first, each newest first. A row without a library name goes under its kind's.
  const KIND_NAME = {movie: 'Movies', show: 'TV Shows', music: 'Music'};
  function recentHubs(rows) {
    const hubs = new Map();
    for (const row of rows || []) {
      const name = row.section || KIND_NAME[row.kind] || 'Other';
      if (!hubs.has(name)) hubs.set(name, {key: 'h' + name, name, rows: []});
      hubs.get(name).rows.push(row);
    }
    return [...hubs.values()];
  }

  // A pane's state: loading (nothing yet), failed (nothing to show and the read failed),
  // or ready, which is stale when the latest read failed or the data is old.
  function paneState(section, now, maxAge) {
    const at = section?.at || 0, error = section?.error || null;
    if (!at) return error ? {kind: 'failed', error: error.message, auth: error.kind === 'auth'} : {kind: 'loading'};
    const stale = Boolean(error) || now - at > maxAge;
    const note = stale ? ['Last updated ' + ageLabel(at, now), error?.message].filter(Boolean).join(' · ') : '';
    return {kind: 'ready', stale, note, auth: error?.kind === 'auth'};
  }

  // The header's status chip: live (someone is watching), idle, stale (with when and why,
  // and Retry) or connecting. Stale wins when either section is, and a stopped connector
  // wins over everything: its last data stays on screen, but nothing will refresh it.
  function freshness(data, now, stopped = '') {
    if (stopped) return {kind: 'stopped', label: 'Connector stopped', short: 'Stopped', note: 'The Plex connector stopped: ' + stopped, auth: false};
    const s = paneState(data?.sessions, now, MAX_AGE.sessions), r = paneState(data?.recent, now, MAX_AGE.recent);
    if (s.kind === 'loading' && r.kind === 'loading') return {kind: 'loading', label: 'Connecting', note: ''};
    const stale = [s, r].find(p => p.stale || p.kind === 'failed');
    if (stale) {
      const at = Math.max(data?.sessions?.at || 0, data?.recent?.at || 0);
      const age = at ? ageLabel(at, now) : '';
      return {kind: 'stale', label: at ? 'Updated ' + age : 'Unavailable', short: age ? age[0].toUpperCase() + age.slice(1) : 'Offline',
        note: stale.note || stale.error || '', auth: Boolean(stale.auth)};
    }
    const busy = (data?.sessions?.items || []).length > 0;
    return {kind: busy ? 'live' : 'idle', label: busy ? 'Live' : 'Up to date', note: ''};
  }

  // Which pane a small placement opens on: Now playing while someone watches.
  const firstPane = sessions => ((sessions || []).length ? 'playing' : 'recent');

  // Artwork, fetched once per path and kept in a bounded cache, least recently used first
  // out. `load(path, fresh)` resolves with a blob: URL (Dashledge.image); `revoke` frees
  // one. A failed path is forgotten, so it is asked for again once `retryAfter` has passed,
  // rather than failing for good. An evicted path's URL is revoked, and the next ask for it
  // is `fresh`, so Dashledge doesn't hand back the revoked URL. The cap sits well above
  // what one placement shows (24 sessions with two images each, and a 40-poster shelf).
  function artCache({load, now, revoke = () => {}, max = 300, retryAfter = 2 * 60000}) {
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
        // Evicted while it loaded: let it go, and ask afresh if it's wanted again.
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

  root.PlexModel = {KINDS, MAX_AGE, SHELF, settings, isArt, clock, left, mbps, ageLabel, addedLabel, addedShort, position,
    sessionRows, totals, headerStats, headerSummary, recentCount, recentRows, recentHubs, deckRows, detailLines, paneState, freshness, firstPane, artCache};
})(globalThis);
