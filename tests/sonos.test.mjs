import {readFileSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {loadViewScript} from './harness.mjs';

const M = loadViewScript('sonos', 'view/model.js').SonosModel;
const rooms = [
  {id: 'A', name: 'Kitchen', volume: 30}, {id: 'B', name: 'Dining Room', volume: 20}, {id: 'C', name: 'Living Room', volume: 40},
];

test('group names lead with the coordinator, as Sonos shows them', () => {
  assert.equal(M.groupName({coordinator: 'A', rooms: ['A']}, rooms), 'Kitchen');
  assert.equal(M.groupName({coordinator: 'B', rooms: ['A', 'B']}, rooms), 'Dining Room + Kitchen');
  assert.equal(M.groupName({coordinator: 'A', rooms: ['A', 'B', 'C']}, rooms), 'Kitchen + 2');
  assert.equal(M.groupName({name: 'Porch', rooms: []}, rooms), 'Porch');
});

test('art is a getaa path on the anchor, whatever host the player named', () => {
  assert.equal(M.artPath('http://0.0.0.0:1400/getaa?s=1&u=x-sonos-spotify%3a1'), 'getaa?s=1&u=x-sonos-spotify%3a1');
  assert.equal(M.artPath('/getaa?s=1&u=x'), 'getaa?s=1&u=x');
  assert.equal(M.artPath('https://i.scdn.co/image/abc'), 'https://i.scdn.co/image/abc', 'a declared art server keeps its URL');
  assert.equal(M.artPath('https://evil.example/image/abc'), '');
  assert.equal(M.artPath(null), '');
  assert.equal(M.artPath('http://10.20.0.225:1400/getaa?u=x-file-cifs%3a%2f%2fNAS%2f311%2520(1995)%2fDown!.mp3&v=2175'),
    'getaa?u=x-file-cifs%3a%2f%2fNAS%2f311%2520%281995%29%2fDown%21.mp3&v=2175', 'a local file’s path escaped for Dashledge');
});

test('position runs on while playing and stops at the end', () => {
  const now = {position: 10_000, duration: 60_000, at: 1_000, playing: true};
  assert.equal(M.position(now, 6_000), 15_000);
  assert.equal(M.position({...now, playing: false}, 6_000), 10_000);
  assert.equal(M.position(now, 999_999), 60_000);
  assert.equal(M.clockText(61_000), '1:01');
  assert.equal(M.clockText(3_725_000), '1:02:05');
});

test('playing groups come first, then paused, then idle', () => {
  const groups = [{id: 'i', coordinator: 'C', rooms: ['C'], state: 'idle'}, {id: 'p', coordinator: 'B', rooms: ['B'], state: 'paused'},
    {id: 'r', coordinator: 'A', rooms: ['A'], state: 'playing'}];
  assert.deepEqual([...M.orderGroups(groups, rooms).map(g => g.id)], ['r', 'p', 'i']);
});

test('repeat cycles off, all, one', () => {
  assert.equal(M.nextRepeat('off'), 'all');
  assert.equal(M.nextRepeat('all'), 'one');
  assert.equal(M.nextRepeat('one'), 'off');
});

test('a slider sends at most one value a gap, and always its last', () => {
  let clock = 0;
  const sent = [], timers = [];
  const t = M.throttle(v => sent.push(v), 100, () => clock, (fn, ms) => timers.push([clock + ms, fn]));
  t(1); t(2); t(3);
  assert.deepEqual(sent, [1]);
  clock = 100; timers.shift()[1]();
  assert.deepEqual(sent, [1, 3]);
});

test('product families pick the room glyph', () => {
  assert.equal(M.family('Arc Ultra'), 'soundbar');
  assert.equal(M.family('Sub Mini'), 'sub');
  assert.equal(M.family('Move 2'), 'portable');
  assert.equal(M.family('Era 300'), 'era300');
  assert.equal(M.family('One SL'), 'speaker');
});

const snap = () => ({
  rooms: [{id: 'A', name: 'Kitchen', volume: 30, group: 'gA'}, {id: 'B', name: 'Office', volume: 20, group: 'gB'}, {id: 'C', name: 'Den', volume: 10, group: 'gC'}],
  groups: [{id: 'gA', coordinator: 'A', rooms: ['A'], state: 'paused', volume: 30, modes: {shuffle: false, repeat: 'off'}, now: {title: 'x', position: 1000, at: 0, duration: 60000}},
    {id: 'gB', coordinator: 'B', rooms: ['B'], state: 'idle', volume: 20}, {id: 'gC', coordinator: 'C', rooms: ['C'], state: 'playing', volume: 10}],
});

test('a tap stays on screen while older snapshots arrive, and lets go once the speakers agree', () => {
  const pending = [{kind: 'state', room: 'A', value: 'playing', sent: 1000}, {kind: 'volume', room: 'A', value: 45, sent: 1000}];
  const stale = snap();
  const left = M.overlay(stale, pending, 1500);
  assert.equal(stale.groups[0].state, 'playing');
  assert.equal(stale.groups[0].volume, 45);
  assert.equal(left.length, 2, 'still waiting');
  const fresh = snap(); fresh.groups[0].state = 'playing'; fresh.groups[0].volume = 45;
  assert.equal(M.overlay(fresh, left, 1800).length, 0, 'confirmed');
  const late = snap();
  assert.equal(M.overlay(late, left, 7000).length, 0, 'never confirmed: dropped after 5 seconds');
  assert.equal(late.groups[0].state, 'paused', 'and the speakers win');
});

test('grouping on screen moves rooms between groups until the speakers regroup', () => {
  const s = snap();
  M.overlay(s, [{kind: 'members', room: 'A', value: ['A', 'B'], sent: 0}], 100);
  assert.deepEqual(s.groups.map(g => [g.coordinator, g.rooms.join()]), [['A', 'A,B'], ['C', 'C']]);
  assert.equal(s.rooms.find(r => r.id === 'B').group, 'gA');
  const t = snap(); t.groups[0].rooms = ['A', 'B', 'C']; t.groups = [t.groups[0]];
  M.overlay(t, [{kind: 'members', room: 'A', value: ['A'], sent: 0}], 100);
  assert.deepEqual(t.groups.map(g => [g.coordinator, g.rooms.join()]).sort(), [['A', 'A'], ['B', 'B'], ['C', 'C']], 'rooms that left stand alone');
  // A room is found by membership, so a selection survives its group's new id.
  assert.equal(M.groupWith(s, 'B').id, 'gA');
});

// ------------------------------------------------------------- the connector ----
import {loadConnector} from './harness.mjs';
import {household} from './sonos/household.mjs';

// The connector's commands as the view sends them: related actions share a command.
const ROUTE = {
  play: ['transport', 'play'], pause: ['transport', 'pause'], next: ['transport', 'next'], previous: ['transport', 'previous'],
  seek: ['transport', 'seek'], modes: ['transport', 'modes'],
  volume: ['volume', 'group'], roomVolume: ['volume', 'room'], mute: ['volume', 'mute'],
  favorite: ['play', 'favorite'], playlist: ['play', 'playlist'], source: ['play', 'source'], browsePlay: ['play', 'browse'], searchPlay: ['play', 'search'], search: ['read', 'search'], services: ['read', 'services'], account: ['read', 'account'], open: ['read', 'open'],
  queueJump: ['queueEdit', 'jump'], queueRemove: ['queueEdit', 'remove'], queueClear: ['queueEdit', 'clear'],
  queue: ['read', 'queue'], browse: ['read', 'browse'], sound: ['read', 'sound'], alarms: ['read', 'alarms'], profiles: ['read', 'saved'], lyrics: ['read', 'lyrics'],
  applyProfile: ['apply', 'profile'], applyPreset: ['apply', 'preset'],
  saveProfile: ['save', 'saveProfile'], deleteProfile: ['save', 'deleteProfile'], savePreset: ['save', 'savePreset'], deletePreset: ['save', 'deletePreset'], household: ['save', 'household'],
};
function load(options) {
  const c = loadConnector('sonos', options);
  const raw = c.command.bind(c);
  c.raw = raw;
  c.command = (name, args = {}) => ROUTE[name] ? raw(ROUTE[name][0], {...args, action: ROUTE[name][1]}) : raw(name, args);
  return c;
}

async function start(options = {}) {
  const h = household(options);
  const c = load({devices: h.devices, ws: h.ws, respond: h.respond, storage: options.storage || {}, ...(options.signedIn ? {music: h.spotify} : {})});
  await c.settle();
  await c.advance(200);
  return {h, c};
}

test('the household reads from one anchor speaker, with every room and bonded set', async () => {
  const {h, c} = await start();
  const s = c.last();
  assert.equal(s.rooms.length, 14);
  assert.equal(s.groups.length, 14);
  assert.equal(s.household, h.hh);
  const living = s.rooms.find(r => r.name === 'Living Room');
  assert.equal(living.ht, true);
  assert.deepEqual(living.members.map(m => m.channels.join('/')), ['LF/RF', 'SW', 'LR/LTR', 'RR/RTR'], 'Arc, Sub and two rears');
  assert.ok(s.favorites.length >= 1);
  // The anchor is never the portable Move.
  const anchorHost = c.sockets[0].url.split('/')[2].split(':')[0];
  assert.notEqual(h.players.find(p => h.hostOf(p.id) === anchorHost).name, 'Move');
  assert.match(c.sockets[0].url, /^ws:\/\/10\.20\.0\.\d+:1400\/websocket\/api\?key=/);
});

test('a paused room gets its own socket and pushes its state; idle rooms are polled', async () => {
  const {h, c} = await start();
  const porch = h.groupOf('Porch');
  const g = c.last().groups.find(x => x.id === porch.id);
  assert.equal(g.state, 'paused');
  assert.equal(g.live, true);
  assert.equal(g.now.kind, 'linein');
  assert.equal(g.volume, 90);
  assert.ok(h.log.some(([host, ns, cmd]) => host === h.hostOf(porch.coordinatorId) && ns === 'playback:1' && cmd === 'subscribe'), 'subscribed on the coordinator itself');
  const office = c.last().groups.find(x => x.id === h.groupOf('Office').id);
  assert.equal(office.live, false);
  assert.equal(office.state, 'idle');
  assert.ok(h.soapLog.some(([host, action]) => host === h.hostOf(h.groupOf('Office').coordinatorId) && action === 'GetTransportInfo'));
});

test('an idle room shows its last track, read over UPnP, with art on the speaker', async () => {
  const {h, c} = await start();
  const den = c.last().groups.find(x => x.id === h.groupOf('Den').id);
  assert.equal(den.now.title, 'Good2B');
  assert.equal(den.now.artist, 'Goose');
  assert.match(den.now.art, /^\/getaa\?s=1&u=x-sonos-spotify/);
  assert.equal(den.now.duration, 421000);
});

test('watching a room keeps it hot and reads each of its rooms’ volumes', async () => {
  const {h, c} = await start();
  const office = h.groupOf('Office');
  assert.equal(await c.command('watch', {group: office.id}), true);
  await c.advance(200);
  const g = c.last().groups.find(x => x.id === office.id);
  assert.equal(g.live, true);
  assert.equal(c.last().rooms.find(r => r.name === 'Office').volume, 12);
});

test('no speakers yet says so; they appear later', async () => {
  const h = household();
  const c = load({devices: [], ws: h.ws, respond: h.respond});
  await c.settle();
  await c.advance(200);
  assert.match(c.last().error, /No Sonos speakers/);
  await c.devices(h.devices);
  await c.advance(200);
  assert.equal(c.last().rooms.length, 14);
  assert.equal(c.last().error, undefined);
});

test('the groups push carries no playback state; the first poll finds the paused room', async () => {
  const {h, c} = await start({change: data => { for (const g of data.groups.groups) delete g.playbackState; }});
  const porch = c.last().groups.find(x => x.id === h.groupOf('Porch').id);
  assert.equal(porch.state, 'paused');
  assert.equal(porch.live, true, 'promoted to a socket once the poll saw it paused');
});

// ---------------------------------------------------------------- commands ----

const sent = (h, ns, cmd) => h.log.filter(([, n, c]) => n === ns && c === cmd);

test('transport, modes, seek and group volume go to the coordinator’s socket', async () => {
  const {h, c} = await start();
  const office = h.groupOf('Office'), host = h.hostOf(office.coordinatorId);
  await c.command('play', {group: office.id});
  await c.command('modes', {group: office.id, shuffle: true, repeat: 'one'});
  await c.command('seek', {group: office.id, position: 61234.4});
  await c.command('volume', {group: office.id, volume: 140});
  const [play] = sent(h, 'playback:1', 'play');
  assert.equal(play[0], host, 'on the coordinator, which a socket was opened for');
  assert.deepEqual(sent(h, 'playback:1', 'setPlayModes')[0][4], {playModes: {shuffle: true, repeat: true, repeatOne: true}});
  assert.deepEqual(sent(h, 'playback:1', 'seek')[0][4], {positionMillis: 61234});
  assert.deepEqual(sent(h, 'groupVolume:1', 'setVolume')[0][4], {volume: 100}, 'clamped');
});

test('a room’s own volume and mute go to that speaker over UPnP', async () => {
  const {h, c} = await start();
  const kitchen = h.players.find(p => p.name === 'Kitchen');
  await c.command('roomVolume', {room: kitchen.id, volume: 33});
  await c.command('mute', {room: kitchen.id, muted: true});
  const [[host, body]] = h.calls('SetVolume');
  assert.equal(host, h.hostOf(kitchen.id));
  assert.match(body, /<Channel>Master<\/Channel><DesiredVolume>33<\/DesiredVolume>/);
  assert.match(h.calls('SetMute')[0][1], /<DesiredMute>1</);
});

test('grouping, favorites and playlists use the Control API', async () => {
  const {h, c} = await start();
  const office = h.groupOf('Office'), kitchen = h.players.find(p => p.name === 'Kitchen');
  await c.command('group', {group: office.id, rooms: [office.coordinatorId, kitchen.id, 'RINCON_NOT_A_PLAYER']});
  assert.deepEqual(sent(h, 'groups:1', 'setGroupMembers')[0][4], {playerIds: [office.coordinatorId, kitchen.id]}, 'unknown rooms dropped');
  await assert.rejects(c.command('group', {group: office.id, rooms: []}), /at least one room/);
  const fav = c.last().favorites[0];
  await c.command('favorite', {group: office.id, id: fav.id});
  assert.deepEqual(sent(h, 'favorites:1', 'loadFavorite')[0][4], {favoriteId: fav.id, action: 'REPLACE', playOnCompletion: true});
});

test('the queue reads in pages and plays from where you tap', async () => {
  const {h, c} = await start();
  const den = h.groupOf('Den');
  const q = await c.command('queue', {group: den.id});
  assert.equal(q.total, 1);
  assert.deepEqual([q.items[0].index, q.items[0].title, q.items[0].artist, q.items[0].duration], [1, 'Good2B', 'Goose', 421000]);
  h.media[h.hostOf(den.coordinatorId)] = 'x-rincon-stream:RINCON_X';   // playing line-in, not the queue
  await c.command('queueJump', {group: den.id, index: 1});
  assert.match(h.calls('SetAVTransportURI')[0][1], /x-rincon-queue:RINCON_\w+#0/, 'back to the queue first');
  assert.match(h.calls('Seek')[0][1], /<Unit>TRACK_NR<\/Unit><Target>1</);
  assert.equal(h.calls('Play').length, 1);
});

test('browsing lists only the sources this household has, and plays a favorite through the queue', async () => {
  const {h, c} = await start();
  const root = await c.command('browse', {});
  assert.deepEqual(root.items.map(i => i.id).sort(), ['A:', 'FV:2', 'R:0/0']);
  const favs = await c.command('browse', {id: 'FV:2'});
  assert.equal(favs.total, 4);
  const spotify = favs.items.find(i => i.playable && i.title === 'Brown Noise for Sleep');
  assert.ok(spotify, favs.items.map(i => i.title).join(', '));
  const office = h.groupOf('Office');
  await c.command('browsePlay', {group: office.id, id: spotify.id, mode: 'now'});
  assert.equal(h.calls('RemoveAllTracksFromQueue').length, 1);
  const [[, add]] = h.calls('AddURIToQueue');
  assert.match(add, /<EnqueuedURI>x-rincon-cpcontainer:/);
  assert.match(add, /<EnqueuedURIMetaData>&lt;DIDL-Lite/, 'the favorite’s own metadata, escaped once more for SOAP');
  await assert.rejects(c.command('browsePlay', {group: office.id, id: 'nope'}), /Browse to it again/);
});

test('sound settings show only what a speaker has, and set what you change', async () => {
  const {h, c} = await start();
  const office = h.players.find(p => p.name === 'Office'), living = h.players.find(p => p.name === 'Living Room');
  const plain = await c.command('sound', {room: office.id});
  assert.deepEqual([plain.bass, plain.treble, plain.loudness], [0, 6, true]);
  assert.equal(plain.night, undefined, 'no Night Sound on a One');
  const ht = await c.command('sound', {room: living.id});
  assert.deepEqual([ht.night, ht.speech, ht.subGain, ht.surround, ht.surroundLevel], [false, true, 3, true, 3]);
  await c.command('setSound', {room: living.id, night: true, subGain: 99, bass: -4});
  const eq = h.calls('SetEQ').map(([, b]) => b);
  assert.ok(eq.some(b => /<EQType>NightMode<\/EQType><DesiredValue>1</.test(b)));
  assert.ok(eq.some(b => /<EQType>SubGain<\/EQType><DesiredValue>15</.test(b)), 'clamped to ±15');
  assert.match(h.calls('SetBass')[0][1], /<DesiredBass>-4</);
});

test('the sleep timer is the speaker’s own', async () => {
  const {h, c} = await start();
  const office = h.groupOf('Office');
  assert.deepEqual(await c.command('sleep', {group: office.id, minutes: 90}), {sleep: 90});
  assert.match(h.calls('ConfigureSleepTimer')[0][1], /<NewSleepTimerDuration>01:30:00</);
  await c.command('sleep', {group: office.id, minutes: null});
  assert.match(h.calls('ConfigureSleepTimer')[1][1], /<NewSleepTimerDuration><\/NewSleepTimerDuration>/);
});

test('profiles save a room’s sound and apply only what another speaker has', async () => {
  const storage = {};
  const {h, c} = await start({storage});
  const living = h.players.find(p => p.name === 'Living Room'), office = h.players.find(p => p.name === 'Office');
  const saved = await c.command('saveProfile', {room: living.id, name: 'Movie Night'});
  const p = saved.profiles[0];
  assert.equal(p.name, 'Movie Night');
  assert.deepEqual(Object.keys(p.settings).sort(), ['bass', 'loudness', 'night', 'speech', 'sub', 'subGain', 'surround', 'surroundLevel', 'treble', 'volume'].sort());
  await c.command('applyProfile', {room: office.id, id: p.id});
  assert.ok(!h.calls('SetEQ').some(([host, b]) => host === h.hostOf(office.id) && /NightMode/.test(b)), 'no Night Sound sent to a One');
  assert.ok(h.calls('SetVolume').some(([host]) => host === h.hostOf(office.id)));
  // It survives a restart.
  const again = await start({storage});
  assert.equal((await again.c.command('profiles', {})).profiles[0].name, 'Movie Night');
});

test('lyrics come from LRCLIB, synced, and are asked for once per track', async () => {
  const h = household();
  let asked = 0;
  const respond = (url, init) => {
    if (url.startsWith('https://lrclib.net/')) { asked++; return {json: {syncedLyrics: '[00:01.50] Hello\n[01:02.25] World', plainLyrics: 'Hello\nWorld'}}; }
    return h.respond(url, init);
  };
  const c = load({devices: h.devices, ws: h.ws, respond});
  await c.settle();
  const one = await c.command('lyrics', {artist: 'Goose', title: 'Good2B', album: 'BIG MODERN!', duration: 421000});
  assert.deepEqual(one, {synced: true, lines: [{at: 1500, text: 'Hello'}, {at: 62250, text: 'World'}]});
  await c.command('lyrics', {artist: 'Goose', title: 'Good2B', album: 'BIG MODERN!', duration: 421000});
  assert.equal(asked, 1);
  assert.match(c.requests.find(r => r.url.startsWith('https://lrclib')).url, /duration=421/);
});

test('browse entries without art get the icon of what they are', () => {
  assert.equal(M.browseKind({id: 'A:'}), 'library');
  assert.equal(M.browseKind({id: 'A:ALBUMARTIST'}), 'artists');
  assert.equal(M.browseKind({id: 'A:GENRE'}), 'genres');
  assert.equal(M.browseKind({id: 'R:0/0'}), 'radio');
  assert.equal(M.browseKind({id: 'A:ALBUMARTIST/2Pac', cls: 'object.container.person.musicArtist', container: true}), 'artist');
  assert.equal(M.browseKind({cls: 'object.container.playlistContainer', container: true}), 'playlist');
  assert.equal(M.browseKind({cls: 'object.item.audioItem.musicTrack'}), 'track');
  assert.equal(M.browseKind({id: 'S://NAS/Music', cls: 'object.container', container: true}), 'folder');
  assert.equal(M.browseGlyph({id: 'S:'}), 'server');
});

test('a tap that changes track shows the old one loading until a different one arrives', () => {
  const s = snap();
  const p = {kind: 'changing', room: 'A', value: M.trackKey(s.groups[0].now), sent: 0};
  assert.equal(M.overlay(s, [p], 100).length, 1);
  assert.equal(s.groups[0].now.changing, true);
  assert.ok(M.loading(s.groups[0]));
  const landed = snap(); landed.groups[0].now = {title: 'Next one', position: 0, at: 0};
  assert.equal(M.overlay(landed, [p], 200).length, 0, 'a different track ends it');
  const fromNothing = snap();
  M.overlay(fromNothing, [{kind: 'changing', room: 'B', value: '', sent: 0}], 100);
  assert.equal(fromNothing.groups[1].now.changing, true, 'a stopped room shows a loading placeholder');
});

test('alarm days and the lyric at a moment read as people say them', () => {
  assert.equal(M.recurrence('WEEKDAYS'), 'Weekdays');
  assert.equal(M.recurrence('ON_06'), 'Sun, Sat');
  assert.equal(M.recurrence('ON_9'), '');
  const lines = [{at: 1000, text: 'one'}, {at: 5000, text: 'two'}];
  assert.equal(M.lyricAt(lines, 500), '');
  assert.equal(M.lyricAt(lines, 4999), 'one');
  assert.equal(M.lyricAt(lines, 9000), 'two');
});

// ------------------------------------------------------- routing and failure ----

const openSockets = c => c.sockets.filter(s => s.client.readyState < 2);
const liveGroups = c => c.last().groups.filter(g => g.live);

test('a group that moved follows its new coordinator and the command is sent again there', async () => {
  const {h, c} = await start();
  const office = h.groupOf('Office'), oldHost = h.hostOf(office.coordinatorId);
  await c.command('watch', {group: office.id});
  await c.advance(200);
  // Bathroom takes over Office's group on the speakers; the plugin hasn't heard yet.
  const bath = h.groupOf('Bathroom');
  h.data.groups.groups = h.data.groups.groups.filter(g => g !== bath);
  office.playerIds = [bath.coordinatorId, office.coordinatorId];
  office.coordinatorId = bath.coordinatorId;
  await c.command('play', {group: office.id});
  const plays = sent(h, 'playback:1', 'play').map(([host]) => host);
  assert.deepEqual(plays, [oldHost, h.hostOf(bath.coordinatorId)], 'refused on the old coordinator, sent once more to the new one');
  await c.advance(200);
  assert.equal(c.last().groups.length, 13);
});

test('at most seven rooms keep a socket; the one you touch gets one and the least used drops back to polling', async () => {
  const {h, c} = await start({change: data => {
    for (const g of data.groups.groups) g.playbackState = 'PLAYBACK_STATE_PLAYING';
    for (const pg of Object.values(data.perGroup)) pg.transport = pg.transport.replace(/<CurrentTransportState>\w+</, '<CurrentTransportState>PLAYING<');
    for (const pg of Object.values(data.perGroup)) if (pg.playback?.[1]) pg.playback[1].playbackState = 'PLAYBACK_STATE_PLAYING';
  }});
  await c.advance(500);
  assert.equal(liveGroups(c).length, 7);
  assert.ok(openSockets(c).length <= 8, 'the anchor plus seven');
  const cold = c.last().groups.find(g => !g.live);
  await c.command('pause', {group: cold.id});
  await c.advance(200);
  assert.equal(c.last().groups.find(g => g.id === cold.id).live, true);
  assert.equal(liveGroups(c).length, 7);
  assert.ok(openSockets(c).length <= 8);
  assert.ok(sent(h, 'playback:1', 'pause').length === 1);
});

test('when the anchor speaker leaves the network another takes over', async () => {
  const {h, c} = await start();
  const first = c.sockets[0], firstHost = new URL(first.url).hostname;
  await c.devices(h.devices.filter(d => d.host !== firstHost));
  first.close(1006);
  await c.advance(2500);
  const anchors = c.sockets.filter(s => h.log.some(([host, ns, cmd]) => ns === 'groups:1' && cmd === 'subscribe' && host === new URL(s.url).hostname));
  assert.ok(anchors.length >= 2, 'a second speaker subscribed to the groups');
  assert.notEqual(new URL(anchors.at(-1).url).hostname, firstHost);
  assert.equal(c.last().rooms.length, 14);
});

test('a refused anchor is skipped for the next speaker', async () => {
  const h = household();
  let refused = null;
  const ws = socket => { if (!refused) { refused = new URL(socket.url).hostname; queueMicrotask(() => socket.refuse('connection refused')); return; } h.ws(socket); };
  const c = load({devices: h.devices, ws, respond: h.respond});
  await c.settle();
  await c.advance(2500);
  assert.equal(c.last().rooms.length, 14);
  assert.equal(c.sockets[0].refused, true);
  assert.notEqual(new URL(c.sockets[1].url).hostname, refused, 'the next speaker, not the refused one again');
});

test('the system choice survives a restart, and an unknown one falls back to the household found', async () => {
  const storage = {};
  const {h, c} = await start({storage});
  await c.command('household', {id: h.hh});
  const again = await start({storage});
  assert.equal(again.c.last().household, h.hh);
  await again.c.command('household', {id: 'Sonos_gone'});
  await again.c.advance(500);
  assert.equal(again.c.last().household, h.hh);
});

test('TV, line-in, queue edits and alarms send what the speakers expect', async () => {
  const h = household();
  const alarm = '<Alarm ID="7" StartTime="06:45:00" Duration="01:00:00" Recurrence="WEEKDAYS" Enabled="1" RoomUUID="RINCON_00000000000201400" '
    + 'ProgramURI="x-rincon-buzzer:0" ProgramMetaData="" PlayMode="SHUFFLE" Volume="18" IncludeLinkedZones="0"/>';
  const respond = (url, init = {}) => /#ListAlarms"/.test(init.headers?.SOAPACTION || '')
    ? {text: `<CurrentAlarmList>${alarm.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')}</CurrentAlarmList>`}
    : h.respond(url, init);
  const c = load({devices: h.devices, ws: h.ws, respond});
  await c.settle();
  await c.advance(200);
  const living = h.groupOf('Living Room'), office = h.groupOf('Office'), move = h.players.find(p => p.name === 'Move');
  await c.command('source', {group: living.id, source: 'tv'});
  assert.match(h.calls('SetAVTransportURI')[0][1], new RegExp(`<CurrentURI>x-sonos-htastream:${living.coordinatorId}:spdif</CurrentURI>`));
  await c.command('source', {group: office.id, source: 'linein', room: move.id});
  assert.deepEqual(sent(h, 'playback:1', 'loadLineIn')[0][4], {deviceId: move.id, playOnCompletion: true});
  await assert.rejects(c.command('source', {group: office.id, source: 'radio'}), /TV or Line-In/);
  await c.command('queueRemove', {group: office.id, index: 3});
  assert.match(h.calls('RemoveTrackFromQueue')[0][1], /<ObjectID>Q:0\/3<\/ObjectID>/);
  await c.command('queueClear', {group: office.id});
  assert.equal(h.calls('RemoveAllTracksFromQueue')[0][0], h.hostOf(office.coordinatorId));
  const alarms = await c.command('alarms', {});
  assert.deepEqual(alarms.map(a => [a.id, a.time, a.recurrence, a.enabled, a.program, a.volume, 'raw' in a]), [['7', '06:45', 'WEEKDAYS', true, 'Sonos Chime', 18, false]]);
  await c.command('setAlarm', {id: alarms[0].id, enabled: !alarms[0].enabled});
  const [[, update]] = h.calls('UpdateAlarm');
  assert.match(update, new RegExp(`<ID>${alarms[0].id}</ID>`));
  assert.match(update, new RegExp(`<Enabled>${alarms[0].enabled ? 0 : 1}</Enabled>`));
  await assert.rejects(c.command('setAlarm', {id: '999', enabled: true}), /gone/);
});

test('a preset groups its rooms, sets each volume and plays its favorite', async () => {
  const {h, c} = await start();
  const office = h.groupOf('Office'), kitchen = h.players.find(p => p.name === 'Kitchen');
  const fav = c.last().favorites[0];
  const {presets: [p]} = await c.command('savePreset', {group: office.id, name: 'Dinner', favorite: fav.id});
  p.rooms.push(kitchen.id);
  await c.command('applyPreset', {id: p.id});
  // The command list stored the preset as saved; the push above only changes this copy.
  assert.deepEqual(sent(h, 'groups:1', 'setGroupMembers')[0][4], {playerIds: [office.coordinatorId]});
  assert.ok(h.calls('SetVolume').some(([host]) => host === h.hostOf(office.coordinatorId)));
  assert.equal(sent(h, 'favorites:1', 'loadFavorite')[0][4].favoriteId, fav.id);
  await assert.rejects(c.command('applyPreset', {id: 'gone'}), /gone/);
});

test('DIDL text is decoded once, so escaped names and art URLs come through whole', async () => {
  const h = household();
  const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const item = '<DIDL-Lite><item id="Q:0/1" parentID="Q:0"><dc:title>Rock &amp;amp; Roll &lt;Live&gt;</dc:title><dc:creator>AC&amp;DC</dc:creator>'
    + '<upnp:albumArtURI>/getaa?s=1&amp;u=x-sonos-spotify%3a1</upnp:albumArtURI><res duration="0:03:05.000">x-file-cifs://nas/a&amp;b.flac</res></item></DIDL-Lite>';
  const respond = (url, init = {}) => /<ObjectID>Q:0</.test(String(init.body || ''))
    ? {text: `<Result>${esc(item)}</Result><TotalMatches>1</TotalMatches>`} : h.respond(url, init);
  const c = load({devices: h.devices, ws: h.ws, respond});
  await c.settle();
  await c.advance(200);
  const {items: [q]} = await c.command('queue', {group: h.groupOf('Office').id});
  assert.equal(q.title, 'Rock &amp; Roll <Live>', 'decoded once: a literal “&amp;” in the name stays');
  assert.equal(q.artist, 'AC&DC');
  assert.equal(q.art, '/getaa?s=1&u=x-sonos-spotify%3a1');
  assert.equal(q.duration, 185000);
});

test('thirteen commands, each refusing an action it doesn’t have', async () => {
  const {c} = await start();
  const m = JSON.parse(readFileSync(new URL('../plugins/sonos/widget.json', import.meta.url), 'utf8'));
  assert.ok(m.connector.commands.length <= 16, 'Dashledge allows 16');
  for (const [name, [command]] of Object.entries(ROUTE)) assert.ok(m.connector.commands.includes(command), name);
  await assert.rejects(c.raw('transport', {action: 'reboot', group: 'x'}), /no action “reboot”/);
  await assert.rejects(c.raw('save', {action: 'constructor'}), /no action “constructor”/);
  await assert.rejects(c.raw('read', {}), /no action/);
  assert.ok(!m.connector.touchCommands.includes('read') && !m.connector.touchCommands.includes('refresh'), 'reads run without a tap');
});

test('between tracks the room keeps its last track, loading, instead of “nothing playing”', async () => {
  const {h, c} = await start();
  const office = h.groupOf('Office');
  await c.command('watch', {group: office.id});
  await c.advance(300);
  const sock = c.sockets.filter(x => new URL(x.url).hostname === h.hostOf(office.coordinatorId)).at(-1);
  const meta = body => sock.send(JSON.stringify([{namespace: 'playbackMetadata:1', groupId: office.id, name: 'metadataStatus', type: 'metadataStatus'}, {_objectType: 'metadataStatus', ...body}]));
  const now = () => c.last().groups.find(g => g.id === office.id).now;
  meta({container: {type: 'playlist'}, currentItem: {track: {name: 'First', artist: {name: 'Band'}}}});
  await c.advance(300);
  assert.deepEqual([now().title, !!now().changing], ['First', false]);
  await c.command('next', {group: office.id});
  await c.advance(300);
  assert.deepEqual([now().title, now().changing], ['First', true], 'loading at once');
  meta({});                                   // the speaker's empty moment
  await c.advance(300);
  assert.deepEqual([now()?.title, now()?.changing], ['First', true], 'still the last track, loading');
  sock.send(JSON.stringify([{namespace: 'playback:1', groupId: office.id, name: 'playbackStatus', type: 'playbackStatus'},
    {_objectType: 'playbackStatus', playbackState: 'PLAYBACK_STATE_PLAYING', positionMillis: 200000}]));
  await c.advance(300);
  meta({container: {type: 'playlist'}, currentItem: {track: {name: 'Second', artist: {name: 'Band'}}}});
  await c.advance(300);
  assert.deepEqual([now().title, !!now().changing], ['Second', false]);
  assert.ok(now().position < 1000, `a new track starts at 0, not the last one's ${now().position}`);
  const before = sent(h, 'playback:1', 'getPlaybackStatus').length;
  await c.advance(31_000);
  assert.ok(sent(h, 'playback:1', 'getPlaybackStatus').length > before, 'a playing group’s position is read again');
  await c.advance(16_000);
  meta({});                                   // stopped for real, long after any change
  await c.advance(300);
  assert.equal(now(), null);
});

test('TuneIn search finds stations anonymously, and one plays through the speaker', async () => {
  const {h, c} = await start();
  const r = await c.command('search', {service: 'tunein', term: 'jazz'});
  assert.equal(r.total, 92);
  assert.deepEqual(r.items.slice(0, 2).map(i => [i.id, i.title, i.detail]), [['tunein:s249973', 'Smooth Jazz', 'New Orleans, United States'], ['tunein:s328971', 'One Jazz', 'London, United Kingdom']]);
  assert.match(r.items[0].art, /^https:\/\/cdn-profiles\.tunein\.com\//);
  // The search names only the speaker's serial, read from the speaker, and no household.
  const sent = h.soapLog.find(([host]) => host === 'legato.radiotime.com');
  assert.match(sent[2], /<deviceId>00-00-5E-00-53-00:1<\/deviceId>/);
  assert.doesNotMatch(sent[2], /householdId|loginToken/);
  assert.match(sent[2], /<term>jazz<\/term>/);
  const office = h.groupOf('Office');
  await c.command('searchPlay', {group: office.id, id: 'tunein:s249973'});
  const [, body] = h.calls('SetAVTransportURI').at(-1);
  assert.match(body, /<CurrentURI>x-sonosapi-stream:s249973\?sid=254&amp;flags=8224&amp;sn=0<\/CurrentURI>/);
  assert.match(body, /SA_RINCON65031_/);
  assert.equal(h.calls('Play').length >= 1, true);
});

test('a search term is escaped, trimmed and capped, and other services are refused', async () => {
  const {h, c} = await start();
  assert.deepEqual((await c.command('search', {term: '   '})).items, []);
  await c.command('search', {term: '<b>&' + 'x'.repeat(300)});
  const [, , body] = h.soapLog.filter(([host]) => host === 'legato.radiotime.com').at(-1);
  assert.match(body, /<term>&lt;b&gt;&amp;x{96}<\/term>/);
  await assert.rejects(c.command('search', {service: 'deezer', term: 'jazz'}), /can’t be searched here yet/);
  await assert.rejects(c.command('searchPlay', {group: h.groupOf('Office').id, id: 'tunein:s1'}), /Browse to it again/);
});

test('Spotify waits for the sign-in, then searches by group and a result plays through the speakers’ account', async () => {
  {
    const {c} = await start();
    assert.deepEqual((await c.command('services')).map(x => x.id), ['tunein', 'spotify']);
    await assert.rejects(c.command('search', {service: 'spotify', term: 'jazz'}), /Sign in to Spotify first/);
  }
  const {h, c} = await start({signedIn: true});
  const acct = await c.command('account');
  assert.equal(acct.household, h.hh.split('.')[0], 'the UPnP household, as the sign-in is made for');
  assert.equal(acct.device, '00-00-5E-00-53-00:1');
  const r = await c.command('search', {service: 'spotify', term: 'jazz'});
  assert.deepEqual(r.groups.map(g => [g.title, g.total]), [['Tracks', 250], ['Albums', 40]]);
  const [track, other] = r.groups[0].items;
  assert.deepEqual([track.title, track.detail, track.kind, track.playable, track.duration], ['Low Tide Signals', 'The Coastline Society · Harbour Lights', 'track', true, 246000]);
  assert.equal(other.title, 'Paper & Lanterns');
  const [album, artist] = r.groups[1].items;
  assert.deepEqual([album.kind, album.playable, artist.kind, artist.playable, artist.container], ['album', true, 'artist', false, true]);
  // Every call went through Dashledge's music service for the household, never the network.
  assert.ok(c.musicCalls.every(x => x.service === 12 && x.household === acct.household));
  assert.ok(!h.soapLog.some(([host]) => /spotify|sonos\.com/.test(host)));

  const office = h.groupOf('Office');
  await c.command('searchPlay', {group: office.id, id: track.id, mode: 'next'});
  const [, queued] = h.calls('AddURIToQueue').at(-1);
  assert.match(queued, /<EnqueuedURI>x-sonos-spotify:spotify%3Atrack%3A4QxDOjgpYtQDxxbWPuEJOy\?sid=12&amp;flags=8224&amp;sn=2<\/EnqueuedURI>/);
  assert.match(queued, /00032020spotify%3Atrack%3A4QxDOjgpYtQDxxbWPuEJOy/);
  assert.match(queued, /SA_RINCON3079_X_#Svc3079-0-Token/);
  assert.match(queued, /<EnqueueAsNext>1<\/EnqueueAsNext>/);
  await c.command('searchPlay', {group: office.id, id: album.id, mode: 'now'});
  assert.match(h.calls('AddURIToQueue').at(-1)[1], /x-rincon-cpcontainer:1004206cspotify%3Aalbum%3A2\?sid=12&amp;flags=8300&amp;sn=2/);
  assert.ok(h.calls('RemoveAllTracksFromQueue').length >= 1, 'play now replaces the queue');
  const opened = await c.command('open', {service: 'spotify', id: artist.ref});
  assert.equal(c.musicCalls.at(-1).method, 'getMetadata');
  assert.equal(c.musicCalls.at(-1).args.id, 'spotify:artist:1');
  assert.ok(Array.isArray(opened.items));
});

