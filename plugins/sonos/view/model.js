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
  // Dashledge takes an image query of letters, digits and - _ . ~ = & , : % + only; a local
  // file's art names its path, with characters such as ( ) ! ' that are escaped here.
  const safeQuery = q => q.replace(/[^A-Za-z0-9\-_.~=&,:%+]/gu, c => encodeURIComponent(c).replace(/[!'()*]/g, x => '%' + x.charCodeAt(0).toString(16).toUpperCase()));
  function artPath(url) {
    if (!url || typeof url !== 'string') return '';
    const m = /^https?:\/\/[^/]+:1400\/(getaa\?.+)$/.exec(url) || /^\/?(getaa\?.+)$/.exec(url);
    if (m) { const [route, query] = [m[1].slice(0, 6), m[1].slice(6)]; return route + safeQuery(query); }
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

  // Changes the view shows before the speakers confirm them. A snapshot can leave the
  // speakers before a tap reaches them, so each one is drawn with these laid over it until
  // it agrees, or for at most `ttl` ms. A change is {kind, room, value, sent}: `room` is the
  // group's coordinator (state, volume, shuffle, repeat, members, position) or a room
  // (roomVolume, roomMute).
  const groupWith = (snap, room) => (snap?.groups || []).find(g => g.coordinator === room) || (snap?.groups || []).find(g => (g.rooms || []).includes(room));
  const roomOf = (snap, id) => (snap?.rooms || []).find(r => r.id === id);
  // Which track a group shows, to tell when a change has landed.
  const trackKey = n => n ? [n.title, n.artist, n.art].join('|') : '';
  // A group between two tracks, or catching up: it shows its last track, loading.
  const loading = g => !!g?.now?.changing || g?.state === 'buffering';
  const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
  function holds(snap, p) {
    const g = groupWith(snap, p.room), r = roomOf(snap, p.room);
    switch (p.kind) {
      case 'state': return !g || (p.value === 'playing') === active(g);
      case 'volume': return !g || g.volume === p.value;
      case 'mute': return !g || !!g.muted === p.value;
      case 'roomVolume': return !r || r.volume === p.value;
      case 'roomMute': return !r || !!r.muted === p.value;
      case 'shuffle': return !g || !!g.modes?.shuffle === p.value;
      case 'repeat': return !g || (g.modes?.repeat || 'off') === p.value;
      case 'members': return !g || sameSet(g.rooms || [], p.value);
      case 'changing': return !g || (!!g.now && !g.now.changing && trackKey(g.now) !== p.value);
      case 'position': return !g?.now || Math.abs(position(g.now, p.sent) - p.value) < 3000;
      default: return true;
    }
  }
  function apply(snap, p, now) {
    const g = groupWith(snap, p.room), r = roomOf(snap, p.room);
    if (p.kind === 'roomVolume' && r) r.volume = p.value;
    if (p.kind === 'roomMute' && r) r.muted = p.value;
    if (!g) return;
    if (p.kind === 'state') { g.state = p.value; if (g.now) { g.now.position = position(g.now, now); g.now.at = now; g.now.playing = p.value === 'playing'; } }
    if (p.kind === 'changing') g.now = g.now ? {...g.now, changing: true}
      : {title: '', artist: '', album: '', art: '', source: '', kind: 'track', duration: 0, position: 0, at: now, playing: false, changing: true};
    if (p.kind === 'volume') g.volume = p.value;
    if (p.kind === 'mute') g.muted = p.value;
    if (p.kind === 'shuffle') g.modes = {...g.modes, shuffle: p.value};
    if (p.kind === 'repeat') g.modes = {...g.modes, repeat: p.value};
    if (p.kind === 'position' && g.now) { g.now.position = p.value + (g.now.playing ? now - p.sent : 0); g.now.at = now; }
    if (p.kind === 'members') {
      const want = new Set(p.value);
      // Rooms leaving this group stand alone; rooms joining leave the group they were in.
      const left = (g.rooms || []).filter(id => !want.has(id));
      for (const other of snap.groups) {
        if (other === g) continue;
        other.rooms = (other.rooms || []).filter(id => !want.has(id));
        if (!other.rooms.includes(other.coordinator)) other.coordinator = other.rooms[0];
      }
      snap.groups = snap.groups.filter(o => o === g || o.rooms.length);
      g.rooms = [...p.value];
      for (const id of left) {
        if (snap.groups.some(o => o.rooms.includes(id))) continue;
        const room = roomOf(snap, id);
        snap.groups.push({id: 'pending:' + id, coordinator: id, rooms: [id], state: 'idle', volume: room?.volume ?? 0, muted: !!room?.muted, modes: {}, can: {}});
      }
      for (const room of snap.rooms || []) {
        if (want.has(room.id)) room.group = g.id;
        else if (left.includes(room.id)) room.group = 'pending:' + room.id;
      }
    }
  }
  // Lays the changes still waiting over `snap` (changing it) and returns those still waiting.
  function overlay(snap, pending, now, ttl = 5000) {
    const waiting = [];
    for (const p of pending || []) {
      if (now - p.sent > ttl || holds(snap, p)) continue;
      apply(snap, p, now);
      waiting.push(p);
    }
    return waiting;
  }

  // What a browse entry is, for its icon when it has no art: the sources and library
  // indexes by their id, everything else by its UPnP class.
  const BY_ID = {'A:': 'library', 'S:': 'shares', 'SQ:': 'playlists', 'FV:2': 'favorites', 'R:0/0': 'radio', 'R:0/1': 'shows',
    'A:ARTIST': 'artists', 'A:ALBUMARTIST': 'artists', 'A:ALBUM': 'albums', 'A:GENRE': 'genres', 'A:COMPOSER': 'composers',
    'A:TRACKS': 'songs', 'A:PLAYLISTS': 'playlists'};
  const GLYPH = {library: 'library', shares: 'server', playlists: 'playlist', favorites: 'star', radio: 'radio', shows: 'podcast',
    artists: 'artist', albums: 'album', genres: 'genre', composers: 'composer', songs: 'note',
    artist: 'artist', album: 'album', genre: 'genre', composer: 'composer', playlist: 'playlist', track: 'note', station: 'radio', folder: 'folder'};
  function browseKind(item) {
    const byId = BY_ID[item?.id];
    if (byId) return byId;
    const c = String(item?.cls || '');
    if (/musicArtist|person\.artist/.test(c)) return 'artist';
    if (/composer/i.test(c)) return 'composer';
    if (/album/i.test(c)) return 'album';
    if (/genre/i.test(c)) return 'genre';
    if (/playlist/i.test(c)) return 'playlist';
    if (/audioBroadcast|radio/i.test(c)) return 'station';
    if (/^object\.item/.test(c)) return 'track';
    return item?.container ? 'folder' : 'track';
  }
  const browseGlyph = item => GLYPH[browseKind(item)] || 'folder';

  const api = {trackKey, loading, browseKind, browseGlyph, overlay, groupWith, groupName, artPath, position, clockText, subtitle, stateText, active, orderGroups, nextRepeat, throttle, averageVolume, family, recurrence, lyricAt};
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SonosModel = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
