// Records real ESPN racing replies for Victory Lane's test fixtures, once, politely: one
// request at a time, two seconds apart. Races are fixed so a rerun records the same ones.
//   node scripts/victory-lane/record.mjs
// Ticket links are dropped; nothing else in these public replies is personal.
import {writeFile, mkdir} from 'node:fs/promises';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/racing';
const TABLE = 'https://site.api.espn.com/apis/v2/sports/racing';
const CORE = 'https://sports.core.api.espn.com/v2/sports/racing/leagues';
const SERIES = ['irl', 'nascar-premier', 'nascar-secondary', 'nascar-truck'];
// Race weekends with a finished race: [series, YYYYMMDD]. The default scoreboards are the
// off-season of December 2026; 24 May 2026 is the Indianapolis 500 and Charlotte.
const DATES = [['irl', '20260524'], ['nascar-premier', '20260524']];
// Finished races whose core records, statistics and track are recorded.
const RACES = [
  ['irl', '202609061784'], ['irl', '202605240106'],
  ['nascar-premier', '202611080042'], ['nascar-premier', '202605240003'],
  ['nascar-secondary', '202611070335'],
];

const dir = new URL('../../tests/victory-lane/espn/', import.meta.url);
await mkdir(dir, {recursive: true});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const strip = json => { for (const e of json.events || []) delete e.links; delete json.links; return json; };

async function save(name, url) {
  const res = await fetch(url, {headers: {Accept: 'application/json', 'User-Agent': 'dashledge-victory-lane-fixtures/1.0'}});
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const json = strip(await res.json());
  await writeFile(new URL(name, dir), JSON.stringify(json) + '\n');
  console.log('saved', name);
  await sleep(2000);
  return json;
}

for (const series of SERIES) {
  await save(`${series}-scoreboard.json`, `${SITE}/${series}/scoreboard`);
  await save(`${series}-standings.json`, `${TABLE}/${series}/standings`);
}
for (const [series, day] of DATES) await save(`${series}-scoreboard-${day}.json`, `${SITE}/${series}/scoreboard?dates=${day}`);
for (const [series, id] of RACES) {
  const event = await save(`${series}-event-${id}.json`, `${CORE}/${series}/events/${id}`);
  await save(`${series}-stats-${id}.json`, `${CORE}/${series}/events/${id}/competitions/${id}/statistics`);
  const venue = event.venues?.[0]?.$ref?.match(/\/venues\/(\d+)/)?.[1];
  if (venue) await save(`${series}-venue-${venue}.json`, `${CORE}/${series}/venues/${venue}`);
}
