// Records real ESPN golf replies for Clubhouse's test fixtures, once, politely: one request at
// a time, two seconds apart. Events are fixed by ID where ESPN allows it, so a rerun records
// the same tournaments; the "current" replies are whatever ESPN shows that day.
//   node scripts/clubhouse/record.mjs              the fixed set
//   node scripts/clubhouse/record.mjs --live eur   a round in progress on that tour
import {writeFile, mkdir} from 'node:fs/promises';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/golf';
const dir = new URL('../../tests/clubhouse/espn/', import.meta.url);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Fields Clubhouse never reads, dropped so the fixtures stay small: links, headshots,
// broadcast regions, stat leaders and per-round stat blocks.
const DROP = new Set(['links', 'headshot', 'geoBroadcasts', 'leaders', 'statistics', 'highlights', 'logos', 'guid', 'uid']);
function trim(value) {
  if (Array.isArray(value)) return value.map(trim);
  if (!value || typeof value !== 'object') return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === 'competitors' && Array.isArray(v)) {
      // A player's own `statistics` holds the to-par and earnings; only the rounds' go.
      out[k] = v.map(p => ({...trim(p), ...(p.statistics ? {statistics: p.statistics} : {})}));
    } else if (!DROP.has(k)) out[k] = trim(v);
  }
  return out;
}

async function save(name, url) {
  const res = await fetch(url, {headers: {Accept: 'application/json', 'User-Agent': 'dashledge-clubhouse-fixtures/1.0'}});
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const text = JSON.stringify(trim(JSON.parse(await res.text())));
  await writeFile(new URL(name, dir), text + '\n');
  console.log('saved', name, text.length, 'bytes');
  await sleep(2000);
}

await mkdir(dir, {recursive: true});
const live = process.argv.indexOf('--live');
if (live > -1) {
  const tour = process.argv[live + 1];
  if (!/^(pga|lpga|liv|eur)$/.test(tour || '')) throw new Error('--live needs pga, lpga, liv or eur');
  await save(`live-${tour}-leaderboard.json`, `${SITE}/leaderboard?league=${tour}`);
  await save(`live-${tour}-scoreboard.json`, `${SITE}/${tour}/scoreboard`);
} else {
  // The RSM Classic 2026: a cut after round 2 and a four-way playoff.
  await save('pga-final-leaderboard.json', `${SITE}/leaderboard?league=pga&event=401850981`);
  await save('pga-final-scoreboard.json', `${SITE}/pga/scoreboard?dates=20261122`);
  // Hero World Challenge 2026 before round 1: tee times, no cut.
  await save('pga-pre-leaderboard.json', `${SITE}/leaderboard?league=pga`);
  await save('pga-scoreboard.json', `${SITE}/pga/scoreboard`);
  // CME Group Tour Championship 2026, the LPGA finale.
  await save('lpga-final-leaderboard.json', `${SITE}/leaderboard?league=lpga&event=401835177`);
  await save('lpga-scoreboard.json', `${SITE}/lpga/scoreboard`);
  // LIV Golf Indianapolis 2026, and the canceled Michigan stroke play that ended the season.
  await save('liv-final-leaderboard.json', `${SITE}/leaderboard?league=liv&event=401811430`);
  await save('liv-canceled-leaderboard.json', `${SITE}/leaderboard?league=liv`);
  await save('liv-scoreboard.json', `${SITE}/liv/scoreboard`);
  // DP World Tour: the Australian Open before round 1, 156 players.
  await save('eur-pre-leaderboard.json', `${SITE}/leaderboard?league=eur`);
  await save('eur-scoreboard.json', `${SITE}/eur/scoreboard`);
}
