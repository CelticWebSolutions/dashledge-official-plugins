import test from 'node:test';
import assert from 'node:assert/strict';
import {loadViewScript, manifest} from './harness.mjs';

// Web page has no connection and no connector: Dashledge shows the page itself. These tests
// cover the manifest the host relies on and the view's pure logic in view/model.js.
const {WebpageModel: m} = loadViewScript('webpage', 'view/model.js');
// The view's objects come from its own realm: compare plain copies.
const plain = value => JSON.parse(JSON.stringify(value));

test('the manifest names a text setting for the address and runs where web pages do', () => {
  const w = manifest('webpage');
  assert.deepEqual(w.permissions.sort(), ['settings', 'ui', 'webview']);
  const address = w.settings.find(s => s.id === w.webview.address);
  assert.equal(address.type, 'text');
  assert.equal(address.default, undefined, 'no page is chosen for the user');
  assert.deepEqual(w.platforms, ['macos', 'windows']);
  assert.equal(w.minAppVersion, '0.43.0');
  assert.equal(w.sources, undefined);
  assert.equal(w.connector, undefined);
});

test('reload and zoom follow the settings, within their ranges', () => {
  assert.equal(m.reloadMs('off'), 0);
  assert.equal(m.reloadMs('5'), 300000);
  assert.equal(m.reloadMs('60'), 3600000);
  assert.equal(m.reloadMs('7'), 0);
  assert.equal(m.reloadMs(undefined), 0);
  assert.equal(m.zoom(100), 1);
  assert.equal(m.zoom(150), 1.5);
  assert.equal(m.zoom(400), 2);
  assert.equal(m.zoom(10), 0.5);
  assert.equal(m.zoom('x'), 1);
});

test('the bar leaves room under the page only when it shows', () => {
  assert.equal(m.barShown('bar'), true);
  assert.equal(m.barShown(undefined), true);
  assert.equal(m.barShown('none'), false);
  assert.deepEqual(plain(m.insets('bar', 63.6)), {bottom: 64});
  assert.deepEqual(plain(m.insets('none', 64)), {});
});

test('the note under the page says why it isn’t showing', () => {
  assert.equal(m.note({shown: true, host: 'grafana.lan'}), null);
  const empty = m.note({shown: false, reason: 'address', host: ''});
  assert.equal(empty.kind, 'empty');
  assert.equal(empty.action, 'Choose page');
  assert.deepEqual(plain(m.note({shown: false, reason: 'edge', host: 'grafana.lan:3000'})),
    {kind: 'info', title: 'grafana.lan:3000', detail: 'This page shows on the Edge, where you can tap and scroll it.'});
  assert.equal(m.note({shown: false, reason: 'unsupported', host: 'x'}).kind, 'error');
  assert.equal(m.note({shown: false, reason: 'hidden', host: 'nas.lan'}).title, 'nas.lan');
  assert.equal(m.note({shown: false, reason: '', host: 'nas.lan'}).title, 'Opening nas.lan…');
  assert.equal(m.note({shown: false, reason: '', host: ''}).title, 'Opening the page…');
});

test('the bar says what a button did, and why one was turned down', () => {
  assert.deepEqual(plain(m.feedback('reload')), {kind: 'done', text: 'Reloading'});
  assert.deepEqual(plain(m.feedback('home')), {kind: 'done', text: 'Home page'});
  assert.deepEqual(plain(m.feedback('keyboard', new Error('Tap a text field in the page first'))),
    {kind: 'error', text: 'Tap a text field in the page first'});
  assert.equal(m.feedback('keyboard'), null, 'the keyboard opening speaks for itself');
  assert.equal(m.feedback('unknown'), null);
  assert.ok(m.FEEDBACK_MS >= 2000);
});
