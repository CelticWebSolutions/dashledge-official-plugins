// The harness's discovered devices and WebSockets behave as Dashledge 0.34.0's do.
import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {loadConnector, root} from './harness.mjs';

const dir = join(root, 'tests', 'harness-devices');
const office = {id: 'RINCON_A@Office', host: '192.168.1.225', port: 1443, household: 'Sonos_H', txt: {hhid: 'Sonos_H'}};

test('a discovering connector hears its devices and talks to one over a socket', async () => {
  const c = loadConnector('harness-devices', {dir, devices: [office], respond: () => ({text: 'ok'}),
    ws: s => { s.onmessage = text => s.send('echo ' + text); }});
  await c.settle();
  assert.deepEqual(c.last().devices, ['Office 192.168.1.225:1400 Sonos_H'], 'the declared port, not the announced one');
  assert.equal(c.sockets[0].url, 'ws://192.168.1.225:1400/websocket/api?key=k');
  assert.deepEqual(c.sockets[0].received, ['hello']);
  assert.deepEqual(c.last().said, ['echo hello']);
  c.sockets[0].close(1001);
  await c.settle();
  assert.equal(c.last().closed, 1001);
  await c.devices([]);
  assert.deepEqual(c.last().devices, [], 'a device that goes away leaves the list');
});

test('requests reach found devices on the declared port and schemes only', async () => {
  const c = loadConnector('harness-devices', {dir, devices: [office], respond: () => ({text: 'ok'})});
  await c.settle();
  const reach = url => c.command('reach', {url});
  assert.equal(await reach('http://192.168.1.225:1400/xml/device_description.xml'), 'ok');
  assert.equal(await reach('https://lrclib.net/api/get'), 'ok');
  for (const url of ['http://192.168.1.225:1443/x', 'https://192.168.1.225:1400/x', 'http://192.168.1.1:1400/admin', 'http://192.168.1.225/x']) {
    assert.match(await reach(url), /Dashledge refuses/, url);
  }
  await c.devices([]);
  assert.match(await reach('http://192.168.1.225:1400/x'), /Dashledge refuses/, 'gone means refused');
});

test('a connector keeps at most 8 sockets, as in Dashledge', async () => {
  const c = loadConnector('harness-devices', {dir, devices: [office]});
  await c.settle();
  // The connector holds one; seven more fit, the ninth is refused.
  const open = () => new (c.sockets[0].client.constructor)('ws://192.168.1.225:1400/websocket/api');
  for (let i = 0; i < 7; i++) open();
  assert.throws(open, /at most 8 sockets/);
});
