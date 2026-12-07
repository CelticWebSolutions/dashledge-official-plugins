// Emby: who is watching, what the server is doing, and what arrived, from one Emby Server.
//
// Dashledge adds the API key (X-Emby-Token) to every request to the connection, so this
// file never sees it. Every read is a GET except the Playback Reporting query, a POST that
// only reads. The routes, relative to the connection's address (such as …:8096/emby/):
//   Sessions                     who is connected and what plays, every 6 seconds
//   Items?Ids=…                  overview, genres and ratings for what plays, cached an hour
//   Items?…SortBy=DateCreated    the 8 newest movies and series, every 10 minutes
//   System/Info                  the server's name, version and update state, every 2 minutes
//   System/ReleaseNotes/Versions the notes for an available update, while one is offered
//   ScheduledTasks               running tasks, every 30 seconds
//   System/ActivityLog/Entries   the latest activity entry, every minute
//   Items/Counts                 library totals, every 10 minutes
//   user_usage_stats/…           the week's most watched, from the Playback Reporting plugin,
//                                every 15 minutes; without it, each user's recently played
//                                items (Users, Users/<id>/Items), ranked by how many watched
// When Emby has no notes for an update, it reads them from Emby's public release list on
// GitHub (api.github.com), which never gets the key.
//
// It emits {connected, at, server: {name}, sections: {sessions, recent, info, tasks, event,
// counts, weekly}, rates}. Each section keeps its last good value and says why the latest
// read failed, if it did. Artwork goes out as image paths the manifest allows, for
// Dashledge.image; nothing that could identify a viewer's network (IPs, paths) leaves here.

const EVERY = {sessions: 6, recent: 600, info: 120, tasks: 30, event: 60, counts: 600, weekly: 900};
const TICK = 1000;
const RATE_WINDOW = 5 * 60 * 1000;
const MAX_SESSIONS = 24;
const RELEASES = 'https://api.github.com/repos/MediaBrowser/Emby.Releases/releases';

const connection = dashledge.connection;
const base = connection ? String(connection.address).replace(/\/*$/, '/') : '';

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined);
const num = v => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const list = v => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []);
const query = params => Object.entries(params).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
// Emby writes seven fractional digits (…:58.0000000Z); trim to three so any engine parses it.
const when = v => (typeof v === 'string' ? Date.parse(v.replace(/(\.\d{3})\d+/, '$1')) : NaN);
const select = (object, fields) => Object.fromEntries(fields.split(' ').filter(k => object && object[k] != null).map(k => [k, object[k]]));

// ---- Artwork: image paths the view may ask Dashledge for, in the manifest's `images`.
const ID = /^[A-Za-z0-9-]{1,64}$/;
const TAG = /^[A-Za-z0-9]{1,64}$/;
const IMAGE = /^(Items|Users)\/[A-Za-z0-9-]{1,64}\/Images\/(Primary|Backdrop\/0)\?MaxWidth=\d{2,4}&Quality=84&Format=jpg(&Tag=[A-Za-z0-9]{1,64})?$/;
function image(kind, id, route, tag, width) {
  id = str(id, 80); tag = str(tag, 80);
  if (!id || !ID.test(id)) return undefined;
  const path = kind + '/' + id + '/Images/' + route + '?MaxWidth=' + width + '&Quality=84&Format=jpg' + (tag && TAG.test(tag) ? '&Tag=' + tag : '');
  return IMAGE.test(path) ? path : undefined;
}
function poster(item) {
  if (!item) return undefined;
  const album = item.AlbumId && item.AlbumPrimaryImageTag;
  const id = item.SeriesId || (album ? item.AlbumId : item.Id);
  const tag = item.SeriesPrimaryImageTag || (album ? item.AlbumPrimaryImageTag : item.ImageTags?.Primary);
  return image('Items', id, 'Primary', tag, 440);
}
function backdrop(item) {
  if (!item) return undefined;
  const own = item.BackdropImageTags?.[0];
  const id = own ? item.Id : item.ParentBackdropItemId;
  const tag = own || item.ParentBackdropImageTags?.[0];
  return id && tag ? image('Items', id, 'Backdrop/0', tag, 1000) : undefined;
}

function media(item) {
  return {itemId: str(item?.Id, 64), overview: str(item?.Overview, 1200), critic: num(item?.CriticRating), community: num(item?.CommunityRating),
    genres: Array.isArray(item?.Genres) ? item.Genres.filter(g => typeof g === 'string').slice(0, 6) : undefined,
    title: str(item?.Name), series: str(item?.SeriesName), year: num(item?.ProductionYear),
    type: str(item?.Type, 40), season: num(item?.ParentIndexNumber), episode: num(item?.IndexNumber),
    rating: str(item?.OfficialRating, 20), poster: poster(item), backdrop: backdrop(item)};
}

// How a session reaches its player, as Emby's own dashboard names it.
function playbackMethod(reported, trans) {
  if (trans?.IsVideoDirect === false || trans?.IsAudioDirect === false) return 'Transcode';
  if (trans?.IsVideoDirect === true && trans?.IsAudioDirect === true) return 'Remux';
  if (trans) return reported === 'DirectStream' ? 'DirectStream' : reported === 'Transcode' ? 'Transcode' : null;
  if (reported === 'DirectStream' || reported === 'DirectPlay') return 'DirectPlay';
  return reported === 'Transcode' ? 'Transcode' : null;
}
function playback(session) {
  const item = session.NowPlayingItem ?? {}, play = session.PlayState ?? {}, trans = session.TranscodingInfo;
  const sources = list(item.MediaSources);
  const source = sources.find(src => src.Id === play.MediaSourceId) ?? (sources.length === 1 ? sources[0] : undefined);
  const tracks = list(source?.MediaStreams ?? item.MediaStreams);
  function track(type, index) {
    const matches = tracks.filter(t => t.Type === type);
    if (index != null) return matches.find(t => t.Index === index);
    return matches.find(t => t.IsDefault) ?? (matches.length === 1 ? matches[0] : undefined);
  }
  const video = track('Video', play.VideoStreamIndex), audio = track('Audio', play.AudioStreamIndex ?? source?.DefaultAudioStreamIndex);
  const method = playbackMethod(play.PlayMethod, trans);
  const mode = direct => (direct === false ? 'Transcode' : direct === true ? 'Stream copy' : method === 'DirectPlay' ? 'Direct play' : undefined);
  return {method, container: str(trans?.Container ?? source?.Container ?? item.Container, 20),
    bitrate: num(trans?.Bitrate ?? source?.Bitrate ?? item.Bitrate),
    video: str(video?.DisplayTitle, 80) || [video?.Height && video.Height + 'p', str(video?.Codec, 20)?.toUpperCase()].filter(Boolean).join(' '),
    audio: str(audio?.DisplayTitle, 80) || [str(audio?.Language, 20), str(audio?.Codec, 20)?.toUpperCase(), str(audio?.ChannelLayout, 20)].filter(Boolean).join(' '),
    videoMode: mode(trans?.IsVideoDirect), audioMode: mode(trans?.IsAudioDirect), clientVersion: str(session.ApplicationVersion, 40)};
}

// Who is connected: everyone playing, and anyone active in the last 15 minutes.
function parseSessions(sessions) {
  return list(sessions).filter(s => s.UserName && (s.NowPlayingItem || Date.now() - when(s.LastActivityDate) < 900000)).slice(0, MAX_SESSIONS).map(s => {
    const play = s.PlayState || {};
    return {...media(s.NowPlayingItem), id: str(s.Id, 80), user: str(s.UserName, 80), client: str(s.Client, 80), device: str(s.DeviceName, 80),
      avatar: image('Users', s.UserId, 'Primary', s.UserPrimaryImageTag, 96),
      last: str(s.LastActivityDate, 40), paused: !!play.IsPaused,
      duration: num(s.NowPlayingItem?.RunTimeTicks), position: num(play.PositionTicks), ...playback(s)};
  });
}

// ---- Versions, compared number by number (QuickJS has no Intl collation).
const valid = v => typeof v === 'string' && /^\d+(?:\.\d+){1,3}$/.test(v);
function compare(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  return 0;
}

// ---- Reads ---------------------------------------------------------------------------
// Why a read failed: `auth` (the key was refused), `format` (not Emby's JSON, such as a
// proxy's sign-in page) or `unreachable`.
class ReadError extends Error {
  constructor(kind, message, status) { super(message); this.kind = kind; this.status = status; }
}
async function json(url, init = {}) {
  let response;
  try {
    response = await fetch(url, {...init, headers: {accept: 'application/json', ...(init.headers || {})}});
  } catch (error) {
    throw new ReadError('unreachable', 'Server unreachable');
  }
  if (response.status === 401 || response.status === 403) throw new ReadError('auth', 'Access denied', response.status);
  if (!response.ok) throw new ReadError('unreachable', 'HTTP ' + response.status, response.status);
  const text = await response.text();
  try { return JSON.parse(text); } catch { throw new ReadError('format', 'Not Emby’s API'); }
}
const get = path => json(base + path);

// Overview, genres and ratings for what plays: Sessions leaves them out.
const catalog = new Map();
async function lookup(ids, now) {
  const missing = [...new Set(ids.filter(Boolean))].filter(id => !(catalog.get(id)?.until > now));
  if (!missing.length) return;
  let items = [];
  try { items = list((await get('Items?' + query({Ids: missing.join(','), Fields: 'Overview,Genres', Limit: String(missing.length)}))).Items); } catch {}
  for (const id of missing) {
    const item = items.find(i => String(i.Id) === String(id));
    catalog.set(id, {until: now + (item ? 3600000 : 60000), item: item ? media(item) : catalog.get(id)?.item});
  }
  for (const [k, v] of catalog) if (v.until < now) catalog.delete(k);
}

// The notes for an available update: Emby's own list first, then its GitHub releases.
async function updateDetails(info) {
  const explicit = [info.AvailableVersion, info.LatestVersion].find(v => valid(v) && valid(info.Version) && compare(v, info.Version) > 0);
  let version = explicit, notes = '';
  const channel = String(info.SystemUpdateLevel || '').toLowerCase();
  let rows = [];
  try { rows = await get('System/ReleaseNotes/Versions'); } catch {}
  const packages = list(rows).map(p => ({v: p.versionStr ?? p.VersionStr, notes: p.description ?? p.Description, channel: String(p.classification ?? p.Classification ?? '').toLowerCase()}));
  if (!version && valid(info.Version) && channel) {
    version = packages.filter(p => valid(p.v) && compare(p.v, info.Version) > 0 && (p.channel === 'release' || p.channel === channel))
      .sort((a, b) => compare(b.v, a.v))[0]?.v;
  }
  notes = packages.find(p => p.v === version)?.notes;
  if (!version || !notes) {
    try {
      const github = url => json(url, {headers: {accept: 'application/vnd.github+json'}});
      let release;
      if (version) release = await github(RELEASES + '/tags/' + encodeURIComponent(version));
      else if (valid(info.Version) && ['release', 'beta'].includes(channel)) {
        const items = await github(channel === 'release' ? RELEASES + '/latest' : RELEASES + '?per_page=12');
        release = [].concat(items).filter(r => r && !r.draft && valid(r.tag_name) && compare(r.tag_name, info.Version) > 0 && (channel === 'beta' || !r.prerelease))
          .sort((a, b) => compare(b.tag_name, a.tag_name))[0];
      }
      if (valid(release?.tag_name) && (!version || version === release.tag_name)) { version = release.tag_name; notes = release.body; }
    } catch {}
  }
  return {version, notes: typeof notes === 'string' ? notes.slice(0, 60000) : '', catalog: !!version && !explicit};
}

// The week's most watched, from the Playback Reporting plugin's database.
const WEEK_SQL = "SELECT ItemId, MAX(ItemName), SUM(PlayDuration) AS watched FROM PlaybackActivity WHERE DateCreated >= datetime('now','localtime','-7 days') AND ItemType IN ('Movie','Episode') AND PlayDuration > 0 GROUP BY ItemId ORDER BY watched DESC, ItemId LIMIT 8";
async function reportingRanks() {
  const data = await json(base + 'user_usage_stats/submit_custom_query', {method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({CustomQueryString: WEEK_SQL, ReplaceUserId: false})});
  const rows = data?.results ?? data?.Results;
  if (!Array.isArray(rows) || /error|exception/i.test(String(data.message ?? data.Message ?? ''))) throw new ReadError('format', 'Invalid report');
  return rows.filter(Array.isArray).map(([id, name, seconds]) => ({id: String(id), name: str(name), seconds: Number(seconds)})).filter(r => r.id && r.seconds > 0);
}
// Without the plugin: each user's items played in the last week, ranked by how many watched.
async function viewerRanks(now) {
  const users = list(await get('Users'));
  const titles = new Map(), cutoff = now - 7 * 86400000;
  for (const user of users) {
    const seen = new Set();
    for (let start = 0; ; start += 100) {
      const page = await get('Users/' + encodeURIComponent(user.Id) + '/Items?' + query({Recursive: 'true', IncludeItemTypes: 'Movie,Episode', SortBy: 'DatePlayed',
        SortOrder: 'Descending', EnableUserData: 'true', EnableImages: 'false', Limit: '100', StartIndex: String(start)}));
      const items = list(page?.Items), count = num(page?.TotalRecordCount) ?? 0;
      let reachedCutoff = false;
      for (const item of items) {
        const date = when(item.UserData?.LastPlayedDate);
        if (!Number.isFinite(date) || date < cutoff) { reachedCutoff = true; continue; }
        if (date > now || !item.Id || seen.has(item.Id)) continue;
        seen.add(item.Id);
        const title = titles.get(item.Id) ?? {id: String(item.Id), name: [str(item.SeriesName), str(item.Name)].filter(Boolean).join(' · '), viewers: 0, last: 0};
        title.viewers++; title.last = Math.max(title.last, date); titles.set(item.Id, title);
      }
      if (reachedCutoff || items.length < 100 || start + items.length >= count) break;
      if (start >= 9900) break;
    }
  }
  return [...titles.values()].sort((a, b) => b.viewers - a.viewers || b.last - a.last || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, 8);
}

// ---- State ---------------------------------------------------------------------------
const sections = {};
const due = {}, failures = {}, busy = {};
let rates = [], server = {name: ''}, releaseKey = '', releaseUntil = 0, release;

const readers = {
  async sessions(now) {
    const value = parseSessions(await get('Sessions'));
    await lookup(value.map(r => r.itemId), now);
    for (const row of value) {
      const item = catalog.get(row.itemId)?.item;
      if (item) for (const field of ['overview', 'community', 'critic', 'genres', 'rating']) row[field] ??= item[field];
    }
    const active = value.filter(s => s.title && !s.paused);
    rates.push({at: now, value: active.reduce((n, s) => n + (s.bitrate || 0), 0), known: active.every(s => s.bitrate > 0)});
    rates = rates.filter(r => r.at >= now - RATE_WINDOW);
    return value;
  },
  async recent() {
    const data = await get('Items?' + query({Recursive: 'true', IncludeItemTypes: 'Movie,Series', SortBy: 'DateCreated', SortOrder: 'Descending', Limit: '8'}));
    if (!Array.isArray(data?.Items)) throw new ReadError('format', 'Not Emby’s API');
    // Only the newest shows its artwork, as the idle screen's hero.
    return list(data.Items).slice(0, 8).map((item, i) => {
      const row = media(item);
      if (i) { delete row.poster; delete row.backdrop; }
      return row;
    });
  },
  async info(now) {
    const raw = await get('System/Info');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ReadError('format', 'Not Emby’s API');
    const value = select(raw, 'ServerName Version HasUpdateAvailable HasPendingRestart SystemUpdateLevel AvailableVersion LatestVersion');
    server.name = str(value.ServerName, 80) || '';
    if (value.HasUpdateAvailable) {
      const key = JSON.stringify(value);
      if (key !== releaseKey || now >= releaseUntil) {
        release = await updateDetails(value);
        releaseKey = key; releaseUntil = now + (release.notes ? 3600000 : 300000);
      }
      value.release = release;
    } else releaseKey = '';
    return value;
  },
  async tasks() {
    return list(await get('ScheduledTasks')).filter(t => t.State === 'Running').map(t => ({name: str(t.Name, 120), progress: num(t.CurrentProgressPercentage)}));
  },
  async event() {
    return list((await get('System/ActivityLog/Entries?Limit=1')).Items).slice(0, 1).map(e => ({name: str(e.Name, 200), at: str(e.Date, 40)}));
  },
  async counts() {
    return select(await get('Items/Counts'), 'MovieCount SeriesCount EpisodeCount SongCount');
  },
  async weekly(now) {
    let ranked, source;
    try { ranked = await reportingRanks(); source = 'Server history'; } catch {}
    if (!ranked?.length) { ranked = await viewerRanks(now); source = 'Emby viewers'; }
    await lookup(ranked.map(r => r.id), now);
    return {source, entries: ranked.map(r => ({id: r.id, title: r.name, seconds: r.seconds, viewers: r.viewers, poster: catalog.get(r.id)?.item?.poster}))};
  },
};

// Shown after a restart until the first read comes back, so the view isn't blank.
const saved = dashledge.storage.get('last');
let savedAt = 0;
if (saved && typeof saved === 'object') {
  for (const name of Object.keys(readers)) if (saved.sections?.[name] && 'value' in saved.sections[name]) sections[name] = {at: num(saved.sections[name].at) ?? 0, value: saved.sections[name].value};
  if (Array.isArray(saved.rates)) rates = saved.rates.filter(r => r && num(r.at) && num(r.value) !== undefined);
  server.name = str(saved.server?.name, 80) || '';
  savedAt = num(saved.at) ?? 0;
}

function remember() {
  const kept = {};
  for (const [name, s] of Object.entries(sections)) if ('value' in s) kept[name] = {at: s.at, value: s.value};
  // Release notes can be long; they're read again after a restart.
  if (kept.info?.value?.release) kept.info = {...kept.info, value: {...kept.info.value, release: {...kept.info.value.release, notes: ''}}};
  try { dashledge.storage.set('last', {at: Date.now(), server, sections: kept, rates}); } catch (error) { console.warn('Couldn’t save the last reading: ' + error.message); }
}

const publish = at => dashledge.emit({connected: Boolean(connection), at: at ?? Date.now(), server, sections, rates});

// After `n` failures in a row: 10 s, 30 s, 1, 2, then 5 minutes, never later than the section's own interval.
const retryDelay = (n, every) => Math.min(every, [10, 30, 60, 120, 300][Math.min(Math.max(n, 1), 5) - 1]) * 1000;

async function read(name) {
  busy[name] = true;
  const now = Date.now();
  try {
    const value = await readers[name](now);
    sections[name] = {at: Date.now(), value};
    failures[name] = 0;
    due[name] = now + EVERY[name] * 1000;
    remember();
  } catch (error) {
    failures[name] = (failures[name] || 0) + 1;
    const kind = error?.kind || 'unreachable';
    sections[name] = {...sections[name], error: error?.kind ? error.message : 'Server unreachable', kind};
    due[name] = now + retryDelay(failures[name], EVERY[name]);
  } finally {
    busy[name] = false;
    publish();
  }
}

function tick() {
  if (!connection) return;
  const now = Date.now();
  for (const name of Object.keys(readers)) if (!busy[name] && !(due[name] > now)) read(name);
}

// Retry: read everything now, forgetting the backoff.
dashledge.onCommand('refresh', () => {
  for (const name of Object.keys(readers)) { due[name] = 0; failures[name] = 0; }
  tick();
  return {ok: Boolean(connection)};
});

publish(savedAt || 0);
tick();
setInterval(tick, TICK);
