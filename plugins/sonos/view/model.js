// Pure logic for the Sonos view: no DOM. Tests load it with loadViewScript.
//
// The connector emits one snapshot of the household:
//   {updated, rooms: [{id, name, model, kind, ht, tv, lineIn, group, volume, muted, fixed}],
//    groups: [{id, name, coordinator, rooms, state, volume, muted, fixed, live,
//              now: {title, artist, album, art, source, kind, duration, position, at},
//              next: {title, artist}, modes: {shuffle, repeat, crossfade}, can: {...}}],
//    favorites: [{id, name, detail, art, service}], playlists: [{id, name, count}]}
(function (root) {
  'use strict';

  const STATES = {playing: 'Playing', paused: 'Paused', buffering: 'Loading', idle: ''};

  // "Kitchen", "Kitchen + Office", "Kitchen + 2": the coordinator's room first, as Sonos does.
  function groupName(group, rooms) {
    const names = (group?.rooms || []).map(id => rooms.find(r => r.id === id)?.name).filter(Boolean);
    const first = rooms.find(r => r.id === group?.coordinator)?.name || names[0] || group?.name || '';
    const others = names.filter(n => n !== first);
    if (!others.length) return first;
    return others.length === 1 ? `${first} + ${others[0]}` : `${first} + ${others.length}`;
  }

  // Art reaches the view as a path on the anchor player ("getaa?s=1&u=…"): the players
  // report it as http://0.0.0.0:1400/getaa?…, which only means "this player".
  // Art from a music service's own image server (favorites, radio logos) goes by its full
  // URL when the manifest declares that server; anything else has no picture.
  const ART_HOSTS = /^https:\/\/(i\.scdn\.co|is[1-5]-ssl\.mzstatic\.com|m\.media-amazon\.com|resources\.tidal\.com|lh3\.googleusercontent\.com|cdn-profiles\.tunein\.com|cdn-radiotime-logos\.tunein\.com|e-cdns-images\.dzcdn\.net)\//;
  function artPath(url) {
    if (!url || typeof url !== 'string') return '';
    const m = /^https?:\/\/[^/]+:1400\/(getaa\?.+)$/.exec(url) || /^\/?(getaa\?.+)$/.exec(url);
    if (m) return m[1];
    return ART_HOSTS.test(url) ? url : '';
  }

  // The position now, from the last reading and when it was taken.
  function position(now, clock) {
    if (!now || !Number.isFinite(now.position)) return 0;
    const base = now.position + (now.playing && Number.isFinite(now.at) ? Math.max(0, clock - now.at) : 0);
    return now.duration > 0 ? Math.min(base, now.duration) : base;
  }

  function clockText(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '0:00';
    const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), r = String(s % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
  }

  // What a group's line under its name says: the track, else the source, else nothing.
  function subtitle(group) {
    const n = group?.now;
    if (!n) return '';
    if (n.kind === 'tv') return 'TV';
    if (n.kind === 'linein') return n.title || 'Line-In';
    return [n.title, n.artist].filter(Boolean).join(' · ') || n.source || '';
  }

  function stateText(group) { return STATES[group?.state] ?? ''; }

  function active(group) { return group?.state === 'playing' || group?.state === 'buffering'; }

  // Rooms in the order a rail shows them: playing groups first, then paused, then idle, each
  // by name; members follow their coordinator.
  function orderGroups(groups, rooms) {
    const rank = g => g.state === 'playing' || g.state === 'buffering' ? 0 : g.state === 'paused' ? 1 : 2;
    return [...(groups || [])].sort((a, b) => rank(a) - rank(b) || groupName(a, rooms).localeCompare(groupName(b, rooms)));
  }

  // Repeat cycles off → all → one, as the Sonos app's button does.
  function nextRepeat(repeat) { return repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off'; }

  // A slider sends at most one value per `gap` ms, and always its last one.
  function throttle(send, gap = 100, clock = () => Date.now(), later = (fn, ms) => setTimeout(fn, ms)) {
    let last = -Infinity, pending = null, timer = null;
    return value => {
      pending = value;
      const wait = last + gap - clock();
      if (wait <= 0) { last = clock(); const v = pending; pending = null; send(v); return; }
      if (timer) return;
      timer = later(() => { timer = null; last = clock(); const v = pending; pending = null; if (v !== null) send(v); }, wait);
    };
  }

  // The group volume Sonos shows: the average of its rooms' volumes, which the players keep.
  function averageVolume(group, rooms) {
    const vs = (group?.rooms || []).map(id => rooms.find(r => r.id === id)?.volume).filter(Number.isFinite);
    return vs.length ? Math.round(vs.reduce((a, b) => a + b, 0) / vs.length) : group?.volume ?? 0;
  }

  // Product families for the room glyphs, from the model's display name.
  function family(model) {
    const m = String(model || '').toLowerCase();
    if (/arc|beam|ray|playbar|playbase/.test(m)) return 'soundbar';
    if (/sub/.test(m)) return 'sub';
    if (/move|roam/.test(m)) return 'portable';
    if (/amp|port|connect/.test(m)) return 'component';
    if (/era 300/.test(m)) return 'era300';
    if (/five|play:5/.test(m)) return 'five';
    return 'speaker';
  }

  // An alarm's recurrence in words: DAILY, WEEKDAYS, WEEKENDS, ONCE, ON_0123456 (0 = Sunday).
  function recurrence(r) {
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    if (r === 'DAILY') return 'Every day';
    if (r === 'WEEKDAYS') return 'Weekdays';
    if (r === 'WEEKENDS') return 'Weekends';
    if (r === 'ONCE') return 'Once';
    const m = /^ON_(\d+)$/.exec(r || '');
    return m ? [...m[1]].map(d => days[+d]).filter(Boolean).join(', ') : '';
  }

  // The synced lyric line playing at `position` (ms): the last line that has started.
  function lyricAt(lines, position) {
    let text = '';
    for (const l of lines || []) { if (l.at !== null && l.at <= position) text = l.text; else if (l.at > position) break; }
    return text;
  }

  const api = {groupName, artPath, position, clockText, subtitle, stateText, active, orderGroups, nextRepeat, throttle, averageVolume, family, recurrence, lyricAt};
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SonosModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
