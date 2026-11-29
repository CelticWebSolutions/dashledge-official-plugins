import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

// 1.0.1 drew a black screen in Dashledge: the highlight layer was named .d-stage, the same
// class the detail takes on a stage-sized view, so that layout's `display: grid` beat the
// layer's `hidden` attribute and its black background covered the whole view.
const view = name => readFileSync(new URL(`../plugins/scorebug/view/${name}`, import.meta.url), 'utf8');
const css = view('style.css'), detail = view('detail.js');

test('the highlight layer stays hidden until a clip plays', () => {
  const layer = detail.match(/stage\.className = '([\w-]+)'/)?.[1];
  assert.ok(layer, 'detail.js names the highlight layer');
  // The detail's layout classes: d- plus every mode it can take.
  const layouts = ['full', 'stage', 'strip', 'column', 'tile', 'micro'].map(mode => `d-${mode}`);
  assert.ok(!layouts.includes(layer), `${layer} is also a detail layout class`);
  assert.match(css, new RegExp(`\\.${layer}\\[hidden\\]\\s*\\{\\s*display:\\s*none;?\\s*\\}`), `${layer} has a [hidden] rule`);
  assert.match(detail, /stage\.hidden = true;/);
});

test('every full-screen layer the view hides has a [hidden] rule', () => {
  // Classes whose rule sets position: fixed and a display, which would override `hidden`.
  for (const [, cls] of css.matchAll(/\.([\w-]+)\s*\{[^}]*position:\s*fixed[^}]*\}/g)) {
    if (!new RegExp(`\\.${cls}\\s*\\{[^}]*display:`).test(css)) continue;
    assert.match(css, new RegExp(`\\.${cls}\\[hidden\\]`), `.${cls} needs a [hidden] rule`);
  }
});
