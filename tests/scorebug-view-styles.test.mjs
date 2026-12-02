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

// A 103-102 basketball score ran over both team logos: the spotlight's middle column is `auto`,
// so three-digit scores pushed the sides down to nothing.
test('spotlight scores shrink to fit three digits between the logos', () => {
  const js = view('view.js');
  assert.match(js, /--dg:\$\{digits\}/, 'the spotlight card sets its widest score\'s digit count');
  assert.match(css, /\.spot \{[^}]*container-type:\s*inline-size/, 'the card is a size container');
  const rule = css.match(/\.spot \.score \{([^}]*)\}/)?.[1] || '';
  assert.match(rule, /font-size:\s*min\(.*cqi.*var\(--dg/, 'the score size depends on card width and digits');
});

// In the column, a live card's status ("Q4 1:09", a broadcast) was wider than a final's, so
// the scores sat at different places down the list.
test('column cards give the status one width, so the scores line up', () => {
  assert.match(css, /\.mode-column:not\(\.narrow\) \.card \{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) calc\(var\(--card-h\) \* [\d.]+\)/);
  assert.match(css, /\.mode-column \.card \.side > \* \{[^}]*text-overflow:\s*ellipsis/);
});

// The line score ran past its panel with overtimes or in a small placement. It now drops the
// logos, then its earliest periods, and only then shrinks a little; never past MIN_ZOOM.
test('a line score fits its panel by leaving out early periods, not by shrinking far', () => {
  assert.match(detail, /fitTables\(host\);/, 'every detail render fits its line scores');
  assert.match(detail, /const MIN_ZOOM = \.8\d?;/);
  assert.match(detail, /row\.cells\[hide\]\.hidden = true/, 'earliest periods go first');
  assert.match(css, /\.d-ls \[hidden\] \{ display: none; \}/);
  assert.match(css, /\.d-sec \{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/, 'a section never grows past its panel');
  assert.match(css, /\.chips \.chip \{[^}]*max-width:\s*100%[^}]*text-overflow:\s*ellipsis/);
});

// The user asked that the widget never name its data provider. Host names stay where the
// platform needs them (the manifest's grants, the README's grants table), always lowercase.
test('nothing a user reads names the data provider', () => {
  const plugin = name => readFileSync(new URL(`../plugins/scorebug/${name}`, import.meta.url), 'utf8');
  const code = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  for (const name of ['widget.json', 'README.md']) assert.doesNotMatch(plugin(name), /ESPN/, name);
  for (const name of ['connector.js', 'view/view.js', 'view/detail.js']) assert.doesNotMatch(code(plugin(name)), /ESPN/, name);
});
