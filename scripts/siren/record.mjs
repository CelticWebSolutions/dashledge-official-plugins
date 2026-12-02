// Records real ESPN AFL replies for Siren's test fixtures, once, politely: one request at a
// time, two seconds apart. Rounds and matches are fixed so a rerun records the same games.
//   node scripts/siren/record.mjs
import {writeFile, mkdir} from 'node:fs/promises';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/australian-football/afl';
const TABLE = 'https://site.api.espn.com/apis/v2/sports/australian-football/afl';
// Round 19 of 2026 (16–19 July): nine finished matches, two of which the tests put back into
// play. The 2026 finals, Wildcard Finals to the Grand Final. The default scoreboard: in
// December, the next season's Round 1.
const REPLIES = [
  ['scoreboard.json', `${SITE}/scoreboard`],
  ['round-19.json', `${SITE}/scoreboard?week=19&seasontype=2&dates=2026`],
  ...[1, 2, 3, 4, 5].map(w => [`finals-${w}.json`, `${SITE}/scoreboard?week=${w}&seasontype=3&dates=2026`]),
  ['standings.json', `${TABLE}/standings`],
  ['teams.json', `${SITE}/teams`],
];
const SUMMARIES = ['1133636', '1133637', '1133638', '1133639', '1133640', '1133641', '1133642', '1133643', '1133644', '1133709', '1133711'];

const dir = new URL('../../tests/siren/espn/', import.meta.url);
await mkdir(dir, {recursive: true});
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function save(name, url) {
  const res = await fetch(url, {headers: {Accept: 'application/json', 'User-Agent': 'dashledge-siren-fixtures/1.0'}});
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const text = await res.text();
  await writeFile(new URL(name, dir), JSON.stringify(JSON.parse(text)) + '\n');
  console.log('saved', name, text.length, 'bytes');
  await sleep(2000);
}

for (const [name, url] of REPLIES) await save(name, url);
for (const event of SUMMARIES) await save(`summary-${event}.json`, `${SITE}/summary?event=${event}`);
