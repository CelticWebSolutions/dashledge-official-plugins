// Records real ESPN tennis replies for Deuce's test fixtures, politely: one request at a time,
// two seconds apart. Dates are fixed so a rerun records the same tournaments.
//   node scripts/deuce/record.mjs          the fixed set below
//   node scripts/deuce/record.mjs --live   waits for a live match (one request a minute, at most
//                                          10 hours) and saves the first reply that has one
import {writeFile, mkdir} from 'node:fs/promises';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/tennis';
const FIXED = [
  ['atp-now.json', 'atp', ''],             // 1 Dec 2026: between events, the Next Gen Finals next
  ['wta-now.json', 'wta', ''],             // 1 Dec 2026: two WTA 125s, nothing live
  ['wta-20260601.json', 'wta', '20260601'], // Roland Garros (clay) plus Birmingham (grass)
  ['atp-20260705.json', 'atp', '20260705'], // Wimbledon (grass)
  ['atp-20260903.json', 'atp', '20260903'], // US Open (hard)
  ['atp-20270105.json', 'atp', '20270105'], // next season: events with no matches yet
];

const dir = new URL('../../tests/deuce/espn/', import.meta.url);
await mkdir(dir, {recursive: true});
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(tour, date) {
  const url = `${SITE}/${tour}/scoreboard${date ? '?dates=' + date : ''}`;
  const res = await fetch(url, {headers: {Accept: 'application/json', 'User-Agent': 'dashledge-deuce-fixtures/1.0'}});
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return JSON.parse(await res.text());
}
async function save(name, json) {
  await writeFile(new URL(name, dir), JSON.stringify(json) + '\n');
  console.log('saved', name);
}
const live = json => (json.events || []).some(e => (e.groupings || []).some(g => (g.competitions || []).some(c => c.status?.type?.state === 'in')));

if (process.argv.includes('--live')) {
  const until = Date.now() + 10 * 3600_000;
  const left = new Set(['atp', 'wta']);
  while (left.size && Date.now() < until) {
    for (const tour of [...left]) {
      const json = await get(tour, '').catch(error => (console.warn(error.message), null));
      if (json && live(json)) { await save(`${tour}-live.json`, json); left.delete(tour); }
      await sleep(2000);
    }
    if (left.size) await sleep(60_000);
  }
} else {
  for (const [name, tour, date] of FIXED) { await save(name, await get(tour, date)); await sleep(2000); }
}
