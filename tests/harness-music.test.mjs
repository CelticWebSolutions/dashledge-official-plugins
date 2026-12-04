// The harness's music services behave as Dashledge 0.35.0's dashledge.musicService does.
import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {loadConnector, root} from './harness.mjs';

const dir = join(root, 'tests', 'harness-music');

test('a declared service answers once signed in, and rejects as Dashledge does before', async () => {
  const signedOut = loadConnector('harness-music', {dir});
  await assert.rejects(signedOut.command('search'), /Sign in to Spotify first\./);
  assert.equal(signedOut.musicCalls.length, 1, 'the call passed the checks');

  const c = loadConnector('harness-music', {dir, music: ({method, args, household}) => `<${method}>${args.term}@${household}</${method}>`});
  assert.deepEqual(await c.command('search'), {xml: '<search>jazz@Sonos_H</search>'});
  assert.deepEqual(c.musicCalls.at(-1), {service: 12, method: 'search', args: {id: 'tracks', term: 'jazz'}, household: 'Sonos_H'});
});

test('undeclared services, writes, extra arguments and bad households are refused before the service', async () => {
  const c = loadConnector('harness-music', {dir, music: () => { throw new Error('reached the service'); }});
  await assert.rejects(c.command('search', {service: 204}), /isn’t one this widget declares/);
  await assert.rejects(c.command('search', {method: 'deleteItem', args: {id: 'x'}}), /isn’t a call Dashledge sends/);
  await assert.rejects(c.command('search', {method: 'getMediaURI', args: {id: 'x'}}), /isn’t a call Dashledge sends/);
  await assert.rejects(c.command('search', {args: {id: 'x', loginToken: 't'}}), /takes no “loginToken”/);
  await assert.rejects(c.command('search', {household: 'Sonos <H>'}), /household/);
  assert.equal(c.musicCalls.length, 0);
});
