// Records real ESPN MMA replies for Walkout's test fixtures, once, politely: one request at a
// time, two seconds apart. Dates are fixed so a rerun records the same cards.
//   node scripts/walkout/record.mjs
import {writeFile, mkdir, rm} from 'node:fs/promises';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/mma';
const ATHLETE = 'https://site.api.espn.com/apis/common/v3/sports/mma/athletes';
const HEADSHOT = 'https://a.espncdn.com/i/headshots/mma/players/full';
// The next card of each league (as recorded on 1 December 2026) and the last finished one.
const BOARDS = [
  ['ufc', ''], ['ufc', '20261121'],
  // UFC 334: three segments, and a main card that starts after midnight UTC. ESPN files a card
  // under the US Eastern day its first bout starts.
  ['ufc', '20261114'],
  ['pfl', ''], ['pfl', '20261114'],
];

const dir = new URL('../../tests/walkout/espn/', import.meta.url);
const img = new URL('../../tests/walkout/img/', import.meta.url);
await rm(img, {recursive: true, force: true});
await mkdir(dir, {recursive: true});
await mkdir(img, {recursive: true});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const UA = {'User-Agent': 'dashledge-walkout-fixtures/1.0'};

// An athlete reply is mostly videos, news and fight history Walkout never reads: keep the
// `athlete` object, which holds the tale of the tape, as ESPN sent it.
const trim = (name, json) => (name.startsWith('athlete-') ? {athlete: json.athlete} : json);

async function save(name, url) {
  const res = await fetch(url, {headers: {Accept: 'application/json', ...UA}});
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const text = await res.text();
  await writeFile(new URL(name, dir), JSON.stringify(trim(name, JSON.parse(text))) + '\n');
  console.log('saved', name, text.length, 'bytes');
  await sleep(2000);
  return JSON.parse(text);
}

async function picture(id) {
  const res = await fetch(`${HEADSHOT}/${id}.png`, {headers: UA});
  if (res.ok) {
    // Headshots arrive at 600 px; the tests and gallery need far less. macOS's sips shrinks them.
    const file = fileURLToPath(new URL(`${id}.png`, img));
    await writeFile(file, Buffer.from(await res.arrayBuffer()));
    await promisify(execFile)('sips', ['-Z', '300', file]);
    console.log('saved', `${id}.png`);
  }
  await sleep(2000);
}

for (const [league, date] of BOARDS) {
  const board = await save(`${league}-scoreboard${date ? '-' + date : ''}.json`, `${SITE}/${league}/scoreboard${date ? '?dates=' + date : ''}`);
  // The tale of the tape for the main and co-main events: the card's last two bouts.
  const bouts = board.events?.[0]?.competitions || [];
  for (const bout of bouts.slice(-2)) {
    for (const c of bout.competitors || []) {
      await save(`athlete-${c.id}.json`, `${ATHLETE}/${c.id}`);
      await picture(c.id);
    }
  }
}
