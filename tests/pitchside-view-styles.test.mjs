import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const view = name => readFileSync(new URL(`../plugins/pitchside/view/${name}`, import.meta.url), 'utf8');
const css = view('style.css'), js = view('view.js'), detail = view('detail.js'), table = view('table.js');
// Rules without their comments, so a word in a comment never passes or fails a check.
const rules = css.replace(/\/\*[\s\S]*?\*\//g, '');
const block = selector => rules.match(new RegExp(`(^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[2] || '';

test('the highlight layer and the match centre stay hidden until opened', () => {
  const layer = detail.match(/stage\.className = '([\w-]+)'/)?.[1];
  assert.equal(layer, 'mc-clip');
  const layouts = ['full', 'stage', 'strip', 'column', 'tile'].map(mode => `mc-${mode}`);
  assert.ok(!layouts.includes(layer), `${layer} is also a match-centre layout class`);
  for (const [, cls] of rules.matchAll(/\.([\w-]+)\s*\{[^}]*position:\s*fixed[^}]*\}/g)) {
    assert.match(rules, new RegExp(`\\.${cls}\\[hidden\\]\\s*\\{\\s*display:\\s*none`), `.${cls} needs a [hidden] rule`);
  }
});

// While drawing it, a yellow card in the timeline took the ticker's `.card` styles and a
// followed club's table row took the star's `.fav` clip-path, which hid the whole row.
test('the match centre and the table never reuse the ticker’s component classes', () => {
  // Classes with an unscoped rule of their own in style.css.
  const owned = ['card', 'fav', 'red', 'board', 'spot', 'bug', 'ball', 'status', 'logo'];
  for (const cls of owned) assert.match(rules, new RegExp(`(^|\\n)\\.${cls}[ {.:]`), `.${cls} has a rule of its own`);
  const classes = src => [...src.matchAll(/class="([^"$]*)/g)].flatMap(m => m[1].split(/\s+/)).filter(Boolean);
  // The ones a match centre or table may use on purpose: the same scoreboard, star, ball,
  // status and crest.
  const allowed = {detail: new Set(['board', 'fav', 'ball', 'status', 'logo']), table: new Set(['fav', 'logo'])};
  for (const [name, src] of [['detail', detail], ['table', table]]) {
    for (const cls of classes(src)) if (owned.includes(cls)) assert.ok(allowed[name].has(cls), `${name}.js uses .${cls}`);
  }
  assert.doesNotMatch(table, /tb-row\$\{fav \? ' fav'/, 'a followed row is .followed, not .fav');
  assert.match(detail, /yellow: 'bk yellow', red: 'bk red'/);
});

// WebKit repaints a gradient behind moving content on every frame: the ticker would drop to
// about one frame a second.
test('no CSS gradient anywhere in the view', () => {
  assert.doesNotMatch(rules, /gradient\(/);
  assert.doesNotMatch(js + detail + table, /createLinearGradient|createRadialGradient|shadowBlur/);
});

test('every control is at least a fingertip in size', () => {
  for (const sel of ['.pause', '.mc-back']) {
    const r = block(sel);
    assert.match(r, /width:\s*var\(--dl-tap\)/, `${sel} width`);
    assert.match(r, /height:\s*var\(--dl-tap\)/, `${sel} height`);
  }
  for (const sel of ['.mc-tabs button', '.notice button, .choose', '.vhead']) assert.match(block(sel), /min-height:\s*var\(--dl-tap\)/, sel);
  for (const sel of ['.bug', '.card']) assert.match(block(sel), /min-width:\s*var\(--dl-tap\)/, sel);
});

test('scores and minutes use tabular, fixed-width digits', () => {
  assert.match(block('body'), /font-variant-numeric:\s*tabular-nums/);
  assert.match(block('.board .digit'), /min-width:\s*1\.05em/, 'a digit panel keeps its width as the score changes');
});

test('sport words come from terms.js, never written into the view', () => {
  const words = /\b(Kick-off|Start time|Half time|Halftime|Full time|Fixtures|Schedule|Standings|Line-ups|Lineups|Soccer|Football)\b/;
  for (const [name, src] of [['view', js], ['detail', detail], ['table', table]]) {
    const code = src.replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(code, words, `${name}.js writes a sport word itself`);
  }
});

// The user asked that the widget never name its data provider. Host names stay where the
// platform needs them (the manifest's grants, the README's grants table), always lowercase.
test('nothing a user reads names the data provider', () => {
  const plugin = name => readFileSync(new URL(`../plugins/pitchside/${name}`, import.meta.url), 'utf8');
  const code = src => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  for (const name of ['widget.json', 'README.md']) assert.doesNotMatch(plugin(name), /ESPN/, name);
  for (const name of ['connector.js', 'view/view.js', 'view/detail.js', 'view/table.js', 'view/terms.js']) {
    assert.doesNotMatch(code(plugin(name)), /ESPN/, name);
  }
});
