// Tautulli view model: what each pane shows, with no DOM, so tests run it in Node. view.js
// draws it. Every function that depends on the time takes `now`, so nothing here reads the
// clock.
(function (root) {
  // Older than this, a section's data is stale even without an error, as after a restart.
  const MAX_AGE = {activity: 2 * 60 * 1000, recent: 60 * 60 * 1000, stats: 2 * 60 * 60 * 1000, plays: 3 * 60 * 60 * 1000};
  const ART = /^\/library\/metadata\/\d{1,12}\/(thumb|art)\/\d{1,14}$/;
  const LOOKS = ['activity', 'overview'];

  // This placement's settings, tidied.
  function settings(values) {
    return {
      look: LOOKS.includes(values?.look) ? values.look : 'activity',
      appearance: ['light', 'dark'].includes(values?.appearance) ? values.appearance : 'auto',
      users: values?.users !== false,
    };
  }
  // Light or dark: this placement's Appearance, or Dashledge's theme when it's Automatic.
  function mode(prefs, theme) {
    if (prefs?.appearance === 'light' || prefs?.appearance === 'dark') return prefs.appearance;
    return theme?.mode === 'light' ? 'light' : 'dark';
  }

  // Only Plex artwork under library/metadata reaches Tautulli's image proxy.
  const isArt = path => typeof path === 'string' && ART.test(path);
  // The image proxy route for one piece of artwork, as Tautulli's own pages ask for it. The
  // manifest pins `cmd=pms_image_proxy`, so this grant can't reach any other API command.
  // Backdrops come back dimmed and blurred by Tautulli itself, onto the page's own colour, so
  // the view paints no filter over them.
  const SHAPES = {
    poster: 'width=300&height=450&fallback=poster',
    cover: 'width=300&height=300&fallback=cover',
    art: 'width=800&height=450&blur=3&fallback=art',
  };
  function image(path, shape = 'poster', page = '282828') {
    if (!isArt(path) || !SHAPES[shape]) return '';
    // Dimmed onto the page: 40% on Tautulli's charcoal, as its own cards are; paler on the light
    // page, so dark text stays readable over it.
    const hex = /^[0-9a-f]{6}$/i.test(page) ? page : '282828';
    const bg = shape === 'art' ? '&opacity=' + (hex === '282828' ? 40 : 22) + '&background=' + hex : '';
    return 'api/v2?cmd=pms_image_proxy&img=' + encodeURIComponent(path) + '&' + SHAPES[shape] + bg + '&img_format=jpg';
  }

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
  // Tautulli reports bandwidth in kilobits a second: "8.4 Mbps", "900 kbps", "0 Mbps".
  function mbps(kbps, zero = '') {
    if (typeof kbps !== 'number' || !Number.isFinite(kbps) || kbps <= 0) return zero;
    if (kbps < 1000) return Math.round(kbps) + ' kbps';
    const m = kbps / 1000;
    return (m >= 100 ? Math.round(m) : m.toFixed(1)) + ' Mbps';
  }
  // The number and its unit apart, for a reading: {value: '34.2', unit: 'Mbps'}.
  function rate(kbps) {
    const text = mbps(kbps, '0 Mbps');
    const i = text.lastIndexOf(' ');
    return {value: text.slice(0, i), unit: text.slice(i + 1)};
  }
  // Seconds watched as Tautulli's stat cards print them: "3 hrs", "45 mins", "2 days".
  function hours(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return '';
    const m = Math.round(seconds / 60);
    if (m < 60) return m + (m === 1 ? ' min' : ' mins');
    const h = Math.round(m / 60);
    if (h < 48) return h + (h === 1 ? ' hr' : ' hrs');
    return Math.round(h / 24) + ' days';
  }
  function ageLabel(at, now) {
    if (!at) return '';
    const minutes = Math.max(0, Math.round((now - at) / 60000));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + ' min ago';
    const h = Math.round(minutes / 60);
    if (h < 48) return h + (h === 1 ? ' hour ago' : ' hours ago');
    return Math.round(h / 24) + ' days ago';
  }
  // When something was added: "Just now", "3 h ago", "Yesterday", "4 days ago", "3 weeks ago".
  function addedLabel(added, now) {
    if (!added) return '';
    const h = Math.max(0, (now - added) / 3600000);
    if (h < 1) return 'Just now';
    if (h < 24) return Math.floor(h) + ' h ago';
    const days = Math.floor(h / 24);
    if (days === 1) return 'Yesterday';
    if (days < 14) return days + ' days ago';
    return Math.floor(days / 7) + ' weeks ago';
  }

  // Tautulli's words for a decision, and the tone the view colours it with.
  const DECISION = {
    directplay: {label: 'Direct Play', short: 'DP', tone: 'direct'},
    directstream: {label: 'Direct Stream', short: 'DS', tone: 'stream'},
    transcode: {label: 'Transcode', short: 'TC', tone: 'transcode'},
  };
  const WORD = {directplay: 'Direct Play', directstream: 'Direct Stream', transcode: 'Transcode', burn: 'Burn'};
  const STATE = {playing: 'Playing', paused: 'Paused', buffering: 'Buffering'};
  const ORDER = {playing: 0, buffering: 1, paused: 2};

  // Where playback is now: Tautulli's position plus the time since it was read, while playing
  // and only while that read is fresh. Stale sessions hold their last known position.
  function position(item, at, now) {
    const offset = item.offset || 0, duration = item.duration || 0;
    const moved = item.state === 'playing' && at && now > at && now - at <= MAX_AGE.activity ? now - at : 0;
    return duration ? Math.min(duration, offset + moved) : offset + moved;
  }

  // "Transcode (HEVC 4K HDR10 → H.264 1080p)", "Direct Play (H.264 1080p)", as Tautulli's
  // activity card writes a stream line.
  function streamLine(part, extra) {
    if (!part || !part.decision) return '';
    const from = [part.from, extra?.from].filter(Boolean).join(' '), to = [part.to, extra?.to].filter(Boolean).join(' ');
    const what = part.decision === 'transcode' || part.decision === 'burn'
      ? (from && to && from !== to ? from + ' → ' + to : from || to)
      : from || to;
    return WORD[part.decision] + (what ? ' (' + what + ')' : '');
  }

  // The card's detail lines, in Tautulli's order. `drop` is the order a short card leaves
  // them out in, least telling first; Stream always stays.
  const DROP = ['product', 'container', 'location', 'subtitle', 'audio', 'bandwidth', 'quality', 'player', 'video'];
  function detailLines(item) {
    const d = DECISION[item.decision] || DECISION.directplay;
    const lines = [];
    const add = (id, label, value, tone = '') => { if (value) lines.push({id, label, value, tone, drop: DROP.indexOf(id)}); };
    add('product', 'Product', item.product);
    add('player', 'Player', [item.player, item.platform && item.platform !== item.player ? '(' + item.platform + ')' : ''].filter(Boolean).join(' '));
    add('quality', 'Quality', [item.quality, item.bitrate ? '(' + mbps(item.bitrate) + ')' : ''].filter(Boolean).join(' '));
    const notes = [];
    if (item.decision === 'transcode' && item.throttled) notes.push('Throttled');
    else if (item.decision === 'transcode' && item.speed) notes.push('Speed: ' + item.speed);
    if (item.decision === 'transcode' && item.hardware) notes.push('HW');
    add('stream', 'Stream', d.label + (notes.length ? ' (' + notes.join(', ') + ')' : ''), d.tone);
    add('container', 'Container', streamLine(item.container), item.container?.decision === 'transcode' ? 'stream' : '');
    add('video', 'Video', streamLine(item.video, {from: item.video?.hdr, to: item.video?.hdrTo}), item.video?.decision === 'transcode' ? 'transcode' : '');
    add('audio', 'Audio', streamLine(item.audio), item.audio?.decision === 'transcode' ? 'transcode' : '');
    add('subtitle', 'Subtitle', streamLine(item.subs), item.subs?.decision === 'burn' || item.subs?.decision === 'transcode' ? 'transcode' : '');
    add('location', 'Location', [item.remote ? 'WAN' : 'LAN', item.relayed ? 'Relayed' : '', item.secure ? 'Secure' : ''].filter(Boolean).join(' · '), item.relayed ? 'transcode' : '');
    add('bandwidth', 'Bandwidth', mbps(item.bandwidth));
    return lines;
  }

  // One card per session: playing first, then buffering and paused, each by title.
  function sessionRows(items, {at = 0, now = 0, users = true} = {}) {
    return (items || []).filter(i => i && i.id).map(item => {
      const d = DECISION[item.decision] || DECISION.directplay;
      const pos = position(item, at, now);
      const progress = item.duration ? Math.min(1, Math.max(0, pos / item.duration)) : null;
      const user = users && item.user ? item.user : '';
      return {
        key: 's' + item.id, title: item.title || 'Untitled', subtitle: item.subtitle || (item.year ? String(item.year) : ''),
        kind: item.kind || 'other', poster: isArt(item.poster) ? item.poster : '', backdrop: isArt(item.backdrop) ? item.backdrop : '',
        square: Boolean(item.square), state: item.state, phase: STATE[item.state] || 'Playing',
        decision: d.label, short: d.short, tone: d.tone, why: (item.reasons || []).join(' · '),
        hardware: Boolean(item.hardware), throttled: Boolean(item.throttled),
        lines: detailLines(item), user, player: item.player || '', platform: item.platform || '',
        who: user ? user + ' · ' + item.player : item.player || '',
        remote: Boolean(item.remote), rate: mbps(item.bandwidth),
        progress, elapsed: clock(pos), length: clock(item.duration), left: item.duration ? left(item.duration - pos) : '',
        sort: [ORDER[item.state] ?? 9, item.title || ''],
      };
    }).sort((a, b) => a.sort[0] - b.sort[0] || a.sort[1].localeCompare(b.sort[1]));
  }

  // Tautulli's activity header: "3 streams (1 direct play, 1 direct stream, 1 transcode)".
  function streamSummary(activity) {
    const n = activity?.total ?? (activity?.items || []).length;
    if (!n) return 'Nothing playing';
    const c = activity?.counts || {};
    const parts = [[c.directplay, 'direct play'], [c.directstream, 'direct stream'], [c.transcode, 'transcode']]
      .filter(([k]) => k > 0).map(([k, w]) => k + ' ' + w + (k > 1 && w === 'transcode' ? 's' : k > 1 ? 's' : ''));
    return n + (n === 1 ? ' stream' : ' streams') + (parts.length ? ' (' + parts.join(', ') + ')' : '');
  }
  // "34.2 Mbps (LAN: 25.3 Mbps, WAN: 8.4 Mbps)".
  function bandwidthSummary(activity) {
    const b = activity?.bandwidth || {};
    if (!b.total) return '0 Mbps';
    return mbps(b.total) + ' (LAN: ' + mbps(b.lan, '0 Mbps') + ', WAN: ' + mbps(b.wan, '0 Mbps') + ')';
  }
  // The decisions as shares of the streams, for the Overview's bar: [{tone, count, share}].
  function decisionShares(activity) {
    const c = activity?.counts || {};
    const total = (c.directplay || 0) + (c.directstream || 0) + (c.transcode || 0);
    return ['directplay', 'directstream', 'transcode'].map(k => ({
      key: k, label: DECISION[k].label, short: DECISION[k].short, tone: DECISION[k].tone,
      count: c[k] || 0, share: total ? (c[k] || 0) / total : 0,
    }));
  }

  // Recently added, as Tautulli's poster row: newest first.
  function recentRows(items, now) {
    return (items || []).filter(i => i && i.id).map(i => ({
      key: 'r' + i.id, title: i.title || 'Untitled', subtitle: i.subtitle || (i.year ? String(i.year) : ''),
      poster: isArt(i.poster) ? i.poster : '', square: Boolean(i.square), kind: i.kind,
      chip: addedLabel(i.added, now), fresh: Boolean(i.added) && now - i.added < 24 * 3600000, library: i.library || '',
    }));
  }

  // The watch statistics cards, as Tautulli's home page titles them, each with its rows and
  // the top row's artwork. Cards with no rows are left out.
  const CARDS = [
    {id: 'tv', title: 'Most Watched TV Shows', unit: 'Plays'},
    {id: 'movies', title: 'Most Watched Movies', unit: 'Plays'},
    {id: 'users', title: 'Most Active Users', unit: 'Plays'},
    {id: 'music', title: 'Most Played Artists', unit: 'Plays'},
    {id: 'platforms', title: 'Most Active Platforms', unit: 'Plays'},
  ];
  function statCards(stats, {users = true} = {}) {
    return CARDS.filter(c => Array.isArray(stats?.[c.id]) && stats[c.id].length && (users || c.id !== 'users')).map(c => {
      const rows = stats[c.id].map((r, i) => ({key: c.id + i, rank: i + 1, name: r.name || '', plays: r.plays || 0, time: hours(r.seconds),
        year: r.year || 0}));
      const top = stats[c.id][0];
      return {key: 'c' + c.id, id: c.id, title: c.title, unit: c.unit, rows, poster: isArt(top.poster) ? top.poster : '',
        square: Boolean(top.square), backdrop: isArt(top.backdrop) ? top.backdrop : '', initial: (top.name || '?').trim().charAt(0).toUpperCase(),
        days: stats.days || 30};
    });
  }

  // Plays per day as stacked columns, in Tautulli's graph colours by series name. `max` is
  // the tallest day's total, and `ticks` the dates to label: the first of each week.
  const SERIES_TONE = {TV: 'tv', Movies: 'movies', Music: 'music', 'Live TV': 'live'};
  function playsChart(plays) {
    const days = Array.isArray(plays?.days) ? plays.days : [];
    const series = (plays?.series || []).filter(s => SERIES_TONE[s.name]);
    const totals = days.map((_, i) => series.reduce((n, s) => n + (s.data[i] || 0), 0));
    const max = Math.max(0, ...totals);
    const columns = days.map((day, i) => ({day, total: totals[i],
      parts: series.map(s => ({tone: SERIES_TONE[s.name], value: s.data[i] || 0, share: max ? (s.data[i] || 0) / max : 0}))}));
    const sum = totals.reduce((a, b) => a + b, 0);
    const label = day => { const [, m, d] = day.split('-').map(Number); return ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1] + ' ' + d; };
    return {columns, max, total: sum, average: days.length ? Math.round(sum / days.length * 10) / 10 : 0,
      legend: series.map(s => ({name: s.name, tone: SERIES_TONE[s.name], total: s.data.reduce((a, b) => a + (b || 0), 0)})),
      ticks: days.map((day, i) => ({i, text: label(day)})).filter(t => (days.length - 1 - t.i) % 7 === 0),
      busiest: max ? label(days[totals.indexOf(max)]) : ''};
  }

  // A pane's state: loading (nothing yet), failed (nothing to show and the read failed), or
  // ready, which is stale when the latest read failed or the data is old.
  function paneState(section, now, maxAge) {
    const at = section?.at || 0, error = section?.error || null;
    if (!at) return error ? {kind: 'failed', error: error.message, auth: error.kind === 'auth', plex: error.kind === 'plex'} : {kind: 'loading'};
    const stale = Boolean(error) || now - at > maxAge;
    const note = stale ? ['Last updated ' + ageLabel(at, now), error?.message].filter(Boolean).join(' · ') : '';
    return {kind: 'ready', stale, note, auth: error?.kind === 'auth', plex: error?.kind === 'plex'};
  }

  // Whether Tautulli reaches Plex: up, down, or unknown, with the words the header shows.
  function plexState(data) {
    const up = data?.status?.plex;
    if (up === false || data?.activity?.error?.kind === 'plex') return {kind: 'down', label: 'Plex unreachable'};
    if (up === true) return {kind: 'up', label: 'Plex online'};
    return {kind: 'unknown', label: ''};
  }

  // The header's status chip: live (someone is watching), idle, stale (with when and why, and
  // Retry) or connecting. A stopped connector wins over everything.
  function freshness(data, now, stopped = '') {
    if (stopped) return {kind: 'stopped', label: 'Connector stopped', short: 'Stopped', note: 'The Tautulli connector stopped: ' + stopped, auth: false};
    const a = paneState(data?.activity, now, MAX_AGE.activity), r = paneState(data?.recent, now, MAX_AGE.recent);
    if (a.kind === 'loading' && r.kind === 'loading') return {kind: 'loading', label: 'Connecting', note: ''};
    const stale = [a, r].find(p => p.stale || p.kind === 'failed');
    if (stale) {
      const at = Math.max(data?.activity?.at || 0, data?.recent?.at || 0);
      const age = at ? ageLabel(at, now) : '';
      return {kind: 'stale', label: at ? 'Updated ' + age : 'Unavailable', short: age ? age[0].toUpperCase() + age.slice(1) : 'Offline',
        note: stale.note || stale.error || '', auth: Boolean(stale.auth)};
    }
    const busy = (data?.activity?.items || []).length > 0;
    return {kind: busy ? 'live' : 'idle', label: busy ? 'Live' : 'Up to date', note: ''};
  }

  // A placement's size class, from its CSS size over Dashledge's scale: the whole Edge, a wide
  // or a tall split, a strip, or a small tile.
  function sizeOf(width, height, scale = 1) {
    const w = width / (scale || 1), h = height / (scale || 1);
    if (w >= 1700 && h >= 480) return 'edge';
    if (h < 400) return w >= 560 ? 'strip' : 'tiny';
    return w >= 1000 ? 'wide' : 'tall';
  }

  // Which panes show together, per look and size. The whole Edge shows every pane of its look
  // at once; smaller placements show one group at a time behind tabs, and leave out whole
  // panes, never squeeze them. `form` is how Activity draws: Tautulli's cards, or rows.
  const TAB = {activity: 'Activity', stats: 'Statistics', recent: 'Recent', overview: 'Overview', plays: 'Plays', all: ''};
  function layout(look, size) {
    const tabs = groups => groups.map(([id, panes]) => ({id, label: TAB[id], panes}));
    if (look === 'overview') {
      if (size === 'edge') return {form: 'rows', tabs: tabs([['all', ['overview', 'plays', 'stats', 'activity']]])};
      if (size === 'wide' || size === 'tall') return {form: 'rows', tabs: tabs([['overview', ['overview', 'plays']], ['activity', ['activity']], ['stats', ['stats']]])};
      return {form: 'rows', tabs: tabs([['overview', ['overview']], ['activity', ['activity']], ['plays', ['plays']]])};
    }
    // The whole Edge keeps Activity on screen; the tabs pick what shows beside it.
    if (size === 'edge') return {form: 'cards', tabs: tabs([['stats', ['activity', 'stats']], ['recent', ['activity', 'recent']]])};
    return {form: size === 'strip' || size === 'tiny' ? 'rows' : 'cards', tabs: tabs([['activity', ['activity']], ['stats', ['stats']], ['recent', ['recent']]])};
  }

  // Which tab a placement opens on: Activity while someone watches, else Statistics; the
  // Overview's own tab in that look.
  function firstPane(data, plan) {
    const ids = (plan?.tabs || []).map(t => t.id);
    const busy = (data?.activity?.items || []).length > 0;
    const want = ids.includes('overview') ? 'overview' : busy && ids.includes('activity') ? 'activity' : 'stats';
    return ids.includes(want) ? want : ids[0];
  }

  // Artwork, fetched once per route and kept in a bounded cache, least recently used first
  // out (as Plex's view keeps it). A failed route is asked for again after `retryAfter`.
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

  root.TautulliModel = {MAX_AGE, LOOKS, settings, mode, isArt, image, clock, left, mbps, rate, hours, ageLabel, addedLabel, position,
    detailLines, sessionRows, streamSummary, bandwidthSummary, decisionShares, recentRows, statCards, playsChart, paneState,
    plexState, freshness, sizeOf, layout, firstPane, artCache};
})(globalThis);
