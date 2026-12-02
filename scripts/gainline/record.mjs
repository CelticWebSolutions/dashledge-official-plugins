// Records real ESPN rugby replies for Gainline's test fixtures, once, politely: one request at
// a time, two seconds apart. Dates are fixed, and files already recorded are kept.
//   node scripts/gainline/record.mjs
import {writeFile, mkdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports';
const TABLE = 'https://site.api.espn.com/apis/v2/sports';
// key → [ESPN path, dates to record ('' = ESPN's default board, the next match day)]
const COMPETITIONS = {
  premiership: ['rugby/267979', ['20261031', '']], // Exeter 28–31 Harlequins; Bath v Bristol next
  urc: ['rugby/270557', ['20261031', '']],
  'top-14': ['rugby/270559', ['20261128']],         // Bayonne 41–12: a penalty try missing from details
  'champions-cup': ['rugby/271937', ['20261018', '']],
  'six-nations': ['rugby/180659', ['20260314', '']],  // on 1 Dec 2026 the default board is still March's
  'rugby-championship': ['rugby/244293', ['']],      // likewise October 2025's
  tests: ['rugby/289234', ['20261121']],
  'super-rugby': ['rugby/242041', ['']],             // off-season: next round in February
  nrl: ['rugby-league/3', ['20251005', '']],         // the 2025 Grand Final; next season in 2027
};
const SUMMARIES = [['premiership', '604635']];

const dir = new URL('../../tests/gainline/espn/', import.meta.url);
await mkdir(dir, {recursive: true});
const sleep = ms => new Promise(r => setTimeout(r, ms));

// A file already recorded stays as it is, so a rerun adds only what's new and the tests keep
// their replies. Delete a file to record it again.
async function save(name, url) {
  if (existsSync(new URL(name, dir))) { console.log('kept', name); return null; }
  const res = await fetch(url, {headers: {Accept: 'application/json', 'User-Agent': 'dashledge-gainline-fixtures/1.0'}});
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const json = await res.json();
  await writeFile(new URL(name, dir), JSON.stringify(json) + '\n');
  console.log('saved', name);
  await sleep(2000);
  return json;
}

for (const [key, [path, dates]] of Object.entries(COMPETITIONS)) {
  for (const date of dates) await save(`${key}-scoreboard${date ? '-' + date : ''}.json`, `${SITE}/${path}/scoreboard${date ? '?dates=' + date : ''}`);
  await save(`${key}-teams.json`, `${SITE}/${path}/teams`);
  await save(`${key}-standings.json`, `${TABLE}/${path}/standings`);
}
for (const [key, event] of SUMMARIES) await save(`${key}-summary-${event}.json`, `${SITE}/${COMPETITIONS[key][0]}/summary?event=${event}`);
