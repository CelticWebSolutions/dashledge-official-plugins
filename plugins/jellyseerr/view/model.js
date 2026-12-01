// Jellyseerr view model: what each pane shows, with no DOM, so tests run it in Node.
// view.js draws it. Every function that depends on the time takes `now`, so nothing here
// reads the clock or the time zone.
(function (root) {
  const POSTER_BASE = 'https://image.tmdb.org/t/p/w300';
  const POSTER = /^\/[A-Za-z0-9_-]{1,80}\.(?:jpg|jpeg|png|webp)$/;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  // Older than this, the requests are stale even without an error, as after a restart.
  const MAX_AGE = 5 * 60 * 1000;
  const PRODUCTS = {jellyseerr: 'Jellyseerr', overseerr: 'Overseerr'};

  // This placement's settings, tidied.
  function settings(values) {
    const first = ['pending', 'recent'].includes(values?.first) ? values.first : 'auto';
    return {first, actions: values?.actions !== false};
  }

  const productName = product => PRODUCTS[product] || PRODUCTS.jellyseerr;

  // The TMDB poster (or backdrop, at the same width) for a path the connector kept, or '' for none.
  const posterUrl = path => (typeof path === 'string' && POSTER.test(path) ? POSTER_BASE + path : '');

  // The season numbers as Jellyseerr's badges show them: "Specials" for season 0.
  const seasonBadges = item => (item.type === 'tv' && Array.isArray(item.seasons) ? item.seasons : [])
    .filter(n => Number.isInteger(n) && n >= 0).slice(0, 12).map(n => (n === 0 ? 'Specials' : String(n)));

  function ageLabel(at, now) {
    if (!at) return '';
    const minutes = Math.max(0, Math.round((now - at) / 60000));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + ' min ago';
    const hours = Math.round(minutes / 60);
    if (hours < 48) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
    return Math.round(hours / 24) + ' days ago';
  }

  // When something happened, short: "just now", "12 min ago", "3 h ago", "2 days ago",
  // then the date ("Mar 4", with the year when it isn't this one).
  function since(iso, now) {
    const at = Date.parse(iso || '');
    if (!Number.isFinite(at)) return '';
    const minutes = Math.max(0, Math.floor((now - at) / 60000));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + ' min ago';
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + ' h ago';
    const days = Math.floor(hours / 24);
    if (days < 14) return days === 1 ? 'yesterday' : days + ' days ago';
    const d = new Date(at), n = new Date(now);
    const label = MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate();
    return d.getUTCFullYear() === n.getUTCFullYear() ? label : label + ', ' + d.getUTCFullYear();
  }

  // "Season 2", "Seasons 1–3", "Seasons 1, 3, 5", or "7 seasons" when the list is long.
  function seasonsLabel(seasons) {
    const list = (Array.isArray(seasons) ? seasons : []).filter(n => Number.isInteger(n) && n >= 0);
    if (!list.length) return '';
    if (list.length === 1) return (list[0] === 0 ? 'Specials' : 'Season ' + list[0]);
    const run = list.every((n, i) => i === 0 || n === list[i - 1] + 1);
    if (run) return 'Seasons ' + list[0] + '–' + list[list.length - 1];
    return list.length <= 4 ? 'Seasons ' + list.join(', ') : list.length + ' seasons';
  }

  const typeLabel = item => (item.type === 'tv' ? 'Series' : 'Movie');
  const titleOf = item => item.title || (item.type === 'tv' ? 'Series' : 'Movie') + ' (TMDB ' + (item.tmdbId || '?') + ')';

  // Where a request stands, in the words and colours the product uses: `tone` is pending,
  // approved, processing, available, declined, failed or gone.
  function statusOf(item) {
    const is = (label, tone) => ({label, tone});
    if (item.status === 'pending') return is('Pending', 'pending');
    if (item.status === 'declined') return is('Declined', 'declined');
    if (item.status === 'failed') return is('Failed', 'failed');
    if (item.media === 'deleted') return is('Deleted', 'gone');
    if (item.media === 'blocklisted') return is('Blocklisted', 'gone');
    if (item.media === 'available' || item.status === 'completed') return is('Available', 'available');
    if (item.media === 'partial') return is('Partially Available', 'available');
    if (item.media === 'processing') return is('Processing', 'processing');
    if (item.status === 'approved') return is('Approved', 'approved');
    return is('Requested', 'approved');
  }

  // What the request is for: "Movie", or "Series · Seasons 1–2".
  function kindLine(item) {
    return [typeLabel(item), item.type === 'tv' ? seasonsLabel(item.seasons) : ''].filter(Boolean).join(' · ');
  }

  // Waiting requests, newest first as the product lists them. `acting` maps an id to the
  // change in flight.
  function pendingRows(items, now, acting = {}) {
    return (items || []).filter(i => i && i.id).map(item => ({
      key: 'p' + item.id, id: item.id, title: titleOf(item), named: Boolean(item.title), year: item.year ? String(item.year) : '',
      poster: posterUrl(item.poster), backdrop: posterUrl(item.backdrop), kind: kindLine(item), is4k: item.is4k === true,
      type: typeLabel(item), seasons: seasonBadges(item), badge: (item.is4k === true ? '4K ' : '') + 'Pending',
      by: item.by || 'Someone', ago: since(item.created, now),
      busy: acting[item.id] || '',
    }));
  }

  // The latest changes, most recently changed first, each with its status.
  function recentRows(items, now) {
    return (items || []).filter(i => i && i.id).map(item => {
      const s = statusOf(item);
      return {
        key: 'r' + item.id, id: item.id, title: titleOf(item), named: Boolean(item.title), year: item.year ? String(item.year) : '',
        poster: posterUrl(item.poster), backdrop: posterUrl(item.backdrop), kind: kindLine(item), is4k: item.is4k === true,
        status: s.label, badge: (item.is4k === true ? '4K ' : '') + s.label, tone: s.tone, by: item.by || '',
        when: since(item.updated || item.created, now),
        line: [item.by ? 'by ' + item.by : '', since(item.updated || item.created, now)].filter(Boolean).join(' · '),
      };
    });
  }

  // The header's figures, pending first. Values are '' until counts arrive.
  function countReadings(counts) {
    const value = key => (counts && Number.isInteger(counts[key]) ? String(counts[key]) : '');
    return [
      {id: 'pending', label: 'Pending', value: value('pending')},
      {id: 'approved', label: 'Approved', value: value('approved')},
      {id: 'processing', label: 'Processing', value: value('processing')},
      {id: 'available', label: 'Available', value: value('available')},
    ];
  }

  // The requests' state: loading (nothing yet), failed (nothing to show and the read
  // failed), or ready, which is stale when the latest read failed or the data is old.
  function paneState(section, now, maxAge = MAX_AGE) {
    const at = section?.at || 0, error = section?.error || null;
    if (!at) return error ? {kind: 'failed', error: error.message, auth: error.kind === 'auth'} : {kind: 'loading'};
    const stale = Boolean(error) || now - at > maxAge;
    const note = stale ? ['Last updated ' + ageLabel(at, now), error?.message].filter(Boolean).join(' · ') : '';
    return {kind: 'ready', stale, note, auth: error?.kind === 'auth'};
  }

  // The header's status chip: waiting (requests need an answer), idle, stale (with when
  // and why, and Retry) or connecting.
  function freshness(data, now) {
    const s = paneState(data?.requests, now);
    if (s.kind === 'loading') return {kind: 'loading', label: 'Connecting', short: '', note: ''};
    if (s.kind === 'failed' || s.stale) {
      const at = data?.requests?.at || 0;
      const age = at ? ageLabel(at, now) : '';
      return {kind: 'stale', label: at ? 'Updated ' + age : 'Unavailable', short: age ? age[0].toUpperCase() + age.slice(1) : 'Offline',
        note: s.note || s.error || '', auth: Boolean(s.auth)};
    }
    const waiting = pendingCount(data);
    return waiting ? {kind: 'waiting', label: waiting + ' waiting', short: '', note: ''} : {kind: 'idle', label: 'All answered', short: '', note: ''};
  }

  // How many requests wait: the server's count, else the list's length.
  function pendingCount(data) {
    const r = data?.requests;
    if (!r) return 0;
    return Math.max(Number.isInteger(r.pendingTotal) ? r.pendingTotal : 0, (r.pending || []).length);
  }

  // Which pane a small placement opens on.
  function firstPane(choice, pending) {
    if (choice === 'pending' || choice === 'recent') return choice;
    return (pending || []).length ? 'pending' : 'recent';
  }

  root.JellyseerrModel = {POSTER_BASE, MAX_AGE, settings, productName, posterUrl, ageLabel, since, seasonsLabel, statusOf, kindLine,
    seasonBadges, pendingRows, recentRows, countReadings, paneState, freshness, pendingCount, firstPane};
})(globalThis);
