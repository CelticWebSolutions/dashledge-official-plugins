import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pluginDir} from './harness.mjs';

// Rules the view must keep (AGENTS.md → The look; Dashledge's rules for package frames).
const dir = pluginDir('pavilion');
const css = readFileSync(`${dir}/view/style.css`, 'utf8');
const js = readFileSync(`${dir}/view/view.js`, 'utf8') + readFileSync(`${dir}/view/model.js`, 'utf8');

test('no gradients and no blurred shadows: WebKit repaints them every frame', () => {
  assert.doesNotMatch(css, /gradient\(/);
  assert.doesNotMatch(js, /gradient|shadowBlur/i);
});

test('text goes in as text: no innerHTML, outerHTML or insertAdjacentHTML', () => {
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML/);
});

test('views have no network of their own', () => {
  assert.doesNotMatch(js, /\bfetch\(|XMLHttpRequest|WebSocket/);
});

test('every button is at least the tap size, and sizes follow Dashledge’s scale', () => {
  for (const sel of ['.auto', '.row', '.act', '.mini']) {
    const rule = new RegExp(`\\${sel} \\{[^}]*min-height: var\\(--dl-tap\\)`);
    assert.match(css, rule, sel);
  }
  assert.match(css, /--u: calc\(\.75px \* var\(--dl-scale, 1\)\)/);
  assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\b1px solid/g, ''), /:\s*\d+px/, 'no fixed pixel sizes but hairlines');
});

test('Pavilion’s own custom properties are prefixed', () => {
  const own = [...css.matchAll(/(--[\w-]+):/g)].map(m => m[1]).filter(p => !['--u', '--pw', '--ph', '--bar'].includes(p));
  assert.ok(own.every(p => p.startsWith('--pv-')), own.filter(p => !p.startsWith('--pv-')).join());
});

test('no user-facing text names the data source; only the hosts do', () => {
  const noComments = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
  const m = JSON.parse(readFileSync(`${dir}/widget.json`, 'utf8'));
  assert.doesNotMatch(JSON.stringify({title: m.title, description: m.description, settings: m.settings}), /espn/i);
  const readme = readFileSync(`${dir}/README.md`, 'utf8').split('\n').filter(l => !l.startsWith('| ')).join('\n');
  assert.doesNotMatch(readme, /espn/i, 'only the grants table names hosts');
  for (const file of ['view/view.js', 'view/model.js', 'connector.js']) {
    assert.doesNotMatch(noComments(readFileSync(`${dir}/${file}`, 'utf8')).replace(/https:\/\/[^'"`\s]+/g, ''), /ESPN/, file);
  }
});
