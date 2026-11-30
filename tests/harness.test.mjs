// The harness's LEAP bridge behaves as Dashledge's dashledge.leap() does.
import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {loadConnector, recordedLeap, root} from './harness.mjs';

const dir = join(root, 'tests', 'harness-leap');
const connections = [{address: 'leap://bridge.test', name: '', type: ''}];
const replies = {
  'ReadRequest /zone/status': {ZoneStatuses: [{Zone: {href: '/zone/1'}, Level: 0}, {Zone: {href: '/zone/2'}, Level: 100}]},
  'SubscribeRequest /zone/status': {ZoneStatuses: []},
  'CreateRequest /zone/2/commandprocessor': {},
};

test('a LEAP connector reads, subscribes, gets events and sends commands', async () => {
  const c = loadConnector('harness-leap', {dir, connections, leap: {respond: recordedLeap(replies)}});
  await c.settle();
  assert.deepEqual(c.last(), {levels: {'/zone/1': 0, '/zone/2': 100}, tag: 'dl-sub-1', missing: '404 NotFound'});
  await c.leap.event('/zone/status', {ZoneStatus: {Zone: {href: '/zone/1'}, Level: 40}}, '/zone/1/status');
  assert.equal(c.last().levels['/zone/1'], 40);
  assert.equal(await c.command('level', {zone: 2, level: 25}), '200 OK');
  assert.deepEqual(c.leap.requests.at(-1), {type: 'CreateRequest', url: '/zone/2/commandprocessor', body: {Command: {CommandType: 'GoToLevel', Parameter: [{Type: 'Level', Value: 25}]}}});
  await c.leap.unsolicited({Header: {Url: '/system/away/1/status'}});
  assert.equal(c.last().unsolicited, '/system/away/1/status');
  await c.leap.drop();
  assert.equal(c.last().closed, 'The bridge closed the connection.');
});

test('a refused session closes before it opens, and leap needs lutron-leap auth', async () => {
  const c = loadConnector('harness-leap', {dir, connections, leap: {refuse: 'Pair with the bridge first.'}});
  await c.settle();
  assert.equal(c.last().closed, 'Pair with the bridge first.');
  assert.throws(() => loadConnector('harness-leap', {dir, connections: []}), /isn’t part of this placement/);
});
