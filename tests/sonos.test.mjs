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
