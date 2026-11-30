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
        who, meta: [item.product, where, mbps(item.bandwidth)].filter(Boolean).join(' · '), quality,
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

  // Recently added, as a shelf: newest first, of the kinds this placement lists.
  function recentRows(items, {kinds = KINDS, all = true, now = 0} = {}) {
    return (items || [])
      .filter(i => kinds.includes(i.kind) || (all && !KINDS.includes(i.kind)))
      .slice().sort((a, b) => (b.added || 0) - (a.added || 0))
      .map(i => ({
        key: 'r' + i.id, title: i.title, subtitle: i.subtitle || (i.year ? String(i.year) : ''),
        poster: isArt(i.poster) ? i.poster : '', backdrop: isArt(i.backdrop) ? i.backdrop : '', square: Boolean(i.square),
        chip: addedLabel(i.added, now), fresh: Boolean(i.added) && now - i.added < 24 * 3600000,
        section: i.section || '', kind: i.kind,
      }));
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
  // and Retry) or connecting. Stale wins when either section is.
  function freshness(data, now) {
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

  root.PlexModel = {KINDS, MAX_AGE, settings, isArt, clock, left, mbps, ageLabel, addedLabel, position,
    sessionRows, totals, headerStats, headerSummary, recentRows, paneState, freshness, firstPane};
})(globalThis);
