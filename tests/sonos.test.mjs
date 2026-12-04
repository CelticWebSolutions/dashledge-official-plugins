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
  assert.equal(M.artPath('https://i.scdn.co/image/abc'), '');
  assert.equal(M.artPath(null), '');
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

// ------------------------------------------------------------- the connector ----
import {loadConnector} from './harness.mjs';
import {household} from './sonos/household.mjs';

async function start(options = {}) {
  const h = household(options);
  const c = loadConnector('sonos', {devices: h.devices, ws: h.ws, respond: h.respond, storage: options.storage || {}});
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
  const c = loadConnector('sonos', {devices: [], ws: h.ws, respond: h.respond});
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
  const c = loadConnector('sonos', {devices: h.devices, ws: h.ws, respond});
  await c.settle();
  const one = await c.command('lyrics', {artist: 'Goose', title: 'Good2B', album: 'BIG MODERN!', duration: 421000});
  assert.deepEqual(one, {synced: true, lines: [{at: 1500, text: 'Hello'}, {at: 62250, text: 'World'}]});
  await c.command('lyrics', {artist: 'Goose', title: 'Good2B', album: 'BIG MODERN!', duration: 421000});
  assert.equal(asked, 1);
  assert.match(c.requests.find(r => r.url.startsWith('https://lrclib')).url, /duration=421/);
});
