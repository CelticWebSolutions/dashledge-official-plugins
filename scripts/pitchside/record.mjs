// Records real ESPN soccer replies for Pitchside's test fixtures, once, politely: one request
// at a time, two seconds apart. Dates are fixed so a rerun records the same matches.
//   node scripts/pitchside/record.mjs
import {writeFile, mkdir} from 'node:fs/promises';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer';
const TABLE = 'https://site.api.espn.com/apis/v2/sports/soccer';
// The weekend of 29 November 2026, and that week's European nights.
const LEAGUES = {
  'eng.1': '20261129', 'esp.1': '20261129', 'ger.1': '20261129', 'ita.1': '20261129', 'fra.1': '20261129',
  'usa.1': '', // MLS Cup playoffs: the next scheduled match
  'uefa.champions': '20261125', 'uefa.europa': '20261126',
};
// One finished LaLiga match with highlights, one Champions League night match.
const SUMMARIES = [['esp.1', '401882787']];

const dir = new URL('../../tests/pitchside/espn/', import.meta.url);
await mkdir(dir, {recursive: true});
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function save(name, url) {
  const res = await fetch(url, {headers: {Accept: 'application/json', 'User-Agent': 'dashledge-pitchside-fixtures/1.0'}});
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const text = await res.text();
  await writeFile(new URL(name, dir), JSON.stringify(JSON.parse(text)) + '\n');
  console.log('saved', name, text.length, 'bytes');
  await sleep(2000);
  return JSON.parse(text);
}

for (const [league, date] of Object.entries(LEAGUES)) {
  const board = await save(`${league}-scoreboard.json`, `${SITE}/${league}/scoreboard${date ? '?dates=' + date : ''}`);
  await save(`${league}-teams.json`, `${SITE}/${league}/teams`);
  await save(`${league}-standings.json`, `${TABLE}/${league}/standings`);
  if (league === 'uefa.champions') {
    const event = board.events?.find(e => e.status?.type?.completed);
    if (event) SUMMARIES.push([league, event.id]);
  }
}
for (const [league, event] of SUMMARIES) await save(`${league}-summary-${event}.json`, `${SITE}/${league}/summary?event=${event}`);
