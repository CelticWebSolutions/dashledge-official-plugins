import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

// scripts/changes.sh gives release.sh the release notes and the listing's notes.
const changes = (readme, version) => {
  const file = join(mkdtempSync(join(tmpdir(), 'changes-')), 'README.md');
  writeFileSync(file, readme);
  return execFileSync('bash', ['scripts/changes.sh', file, version], {encoding: 'utf8'}).trimEnd();
};
const README = `# A plugin

## Changes

- **1.0.2:** Rooms show on large homes. Home Assistant refuses a template
  whose output passes 256 KB, so it is now two.
  If it still refuses, the header says so.
- **1.0.1:** One line.
- **1.0.10:** Not 1.0.1.

## Credits

- **1.0.3:** Not in Changes, but the same shape.
`;

test('a wrapped Changes entry comes out whole, on one line', () => {
  assert.equal(changes(README, '1.0.2'), 'Rooms show on large homes. Home Assistant refuses a template whose output passes 256 KB, so it is now two. If it still refuses, the header says so.');
});

test('a one-line entry stops at the next entry, and versions match exactly', () => {
  assert.equal(changes(README, '1.0.1'), 'One line.');
  assert.equal(changes(README, '1.0.10'), 'Not 1.0.1.');
});

test('a missing version prints nothing, and dots aren’t wildcards', () => {
  assert.equal(changes(README, '9.9.9'), '');
  assert.equal(changes(README, '1x0x1'), '');
});

test('the last entry before a heading stops at the blank line', () => {
  assert.equal(changes('- **2.0.0:** Last\n  entry.\n\n## Next\n  indented text\n', '2.0.0'), 'Last entry.');
});
