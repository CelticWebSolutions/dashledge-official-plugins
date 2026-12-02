// Records real ESPN volleyball replies for Sideout's test fixtures, once, politely: one request
// at a time, two seconds apart. Dates are fixed so a rerun records the same matches.
//   node scripts/sideout/record.mjs
// ESPN's volleyball replies carry no personal data beyond public team and venue names.
import {writeFile, mkdir} from 'node:fs/promises';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/volleyball';
const W = 'womens-college-volleyball', M = 'mens-college-volleyball';
const FILES = [
  // The last regular-season Saturday: AVCA-ranked teams, five-set finals.
  ['w-scoreboard-20261128', `${W}/scoreboard?dates=20261128`],
  // The NCAA tournament's first round: `curatedRank` holds bracket seeds here.
  ['w-scoreboard-20261203', `${W}/scoreboard?dates=20261203`],
  // Last year's tournament, round by round, for the bracket's round names.
  ['w-scoreboard-20251204', `${W}/scoreboard?dates=20251204`],
  ['w-scoreboard-20251206', `${W}/scoreboard?dates=20251206`],
  ['w-scoreboard-20251212', `${W}/scoreboard?dates=20251212`],
  ['w-scoreboard-20251218', `${W}/scoreboard?dates=20251218`],
  ['w-scoreboard-20251221', `${W}/scoreboard?dates=20251221`],
  ['w-rankings', `${W}/rankings`],
  ['w-teams', `${W}/teams`],
  ['w-schedule-183', `${W}/teams/183/schedule`],
  ['w-summary-401883967', `${W}/summary?event=401883967`],
  // Men's: last spring's regional finals, and the default board out of season.
  ['m-scoreboard-20260502', `${M}/scoreboard?dates=20260502`],
  ['m-scoreboard-offseason', `${M}/scoreboard?dates=20261201`],
  ['m-rankings', `${M}/rankings`],
  ['m-teams', `${M}/teams`],
];

const dir = new URL('../../tests/sideout/espn/', import.meta.url);
await mkdir(dir, {recursive: true});
const sleep = ms => new Promise(r => setTimeout(r, ms));

for (const [name, path] of FILES) {
  const res = await fetch(`${SITE}/${path}`, {headers: {Accept: 'application/json', 'User-Agent': 'dashledge-sideout-fixtures/1.0'}});
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const text = await res.text();
  await writeFile(new URL(`${name}.json`, dir), JSON.stringify(JSON.parse(text)) + '\n');
  console.log('saved', name, text.length, 'bytes');
  await sleep(2000);
}
