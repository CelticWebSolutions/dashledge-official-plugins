// Records real ESPN lacrosse replies for Crease's test fixtures, once, politely: one request at
// a time, two seconds apart. Dates are fixed so a rerun records the same games.
//   node scripts/crease/record.mjs
import {writeFile, mkdir} from 'node:fs/promises';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/lacrosse';
const TABLE = 'https://site.api.espn.com/apis/v2/sports/lacrosse';
// Each league's recorded days ('' = the default scoreboard on 1 December 2026).
const LEAGUES = {
  pll: ['20260801', '20260816', ''],             // two summer days; today's international games
  nll: ['20261128', '20261204', ''],             // opening night, the next Friday, today
  'mens-college-lacrosse': ['20260418', ''],     // a ranked Saturday; the off-season default
  'womens-college-lacrosse': ['20260418', ''],
};
const RANKED = ['mens-college-lacrosse', 'womens-college-lacrosse'];
// A finished PLL game whose clips include a 2-point goal.
const SUMMARIES = [['pll', '401867242']];

const dir = new URL('../../tests/crease/espn/', import.meta.url);
await mkdir(dir, {recursive: true});
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function save(name, url) {
  const res = await fetch(url, {headers: {Accept: 'application/json', 'User-Agent': 'dashledge-crease-fixtures/1.0'}});
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const text = await res.text();
  await writeFile(new URL(name, dir), JSON.stringify(JSON.parse(text)) + '\n');
  console.log('saved', name, text.length, 'bytes');
  await sleep(2000);
}

for (const [league, days] of Object.entries(LEAGUES)) {
  for (const day of days) await save(`${league}-scoreboard${day ? '-' + day : ''}.json`, `${SITE}/${league}/scoreboard${day ? '?dates=' + day : ''}`);
  await save(`${league}-teams.json`, `${SITE}/${league}/teams`);
  await save(`${league}-standings.json`, `${TABLE}/${league}/standings`);
  if (RANKED.includes(league)) await save(`${league}-rankings.json`, `${SITE}/${league}/rankings`);
}
for (const [league, event] of SUMMARIES) await save(`${league}-summary-${event}.json`, `${SITE}/${league}/summary?event=${event}`);
