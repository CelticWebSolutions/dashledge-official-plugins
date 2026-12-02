// Records real ESPN scoreboard replies while games are live, for test fixtures.
// Polite by design: one request per league every 5 minutes, at most one saved reply per
// league every 20 minutes and 8 per league in all, and it stops at the given UTC hour.
//   node scripts/record-live.mjs [stopHourUTC=5]
import {writeFile, mkdir} from 'node:fs/promises';

const BASE = 'https://site.api.espn.com/apis/site/v2/sports';
const LEAGUES = {
  nfl: 'football/nfl',
  nba: 'basketball/nba',
  wnba: 'basketball/wnba',
  nhl: 'hockey/nhl',
  'college-football': 'football/college-football?groups=80&limit=400',
  'mens-college-basketball': 'basketball/mens-college-basketball?groups=50&limit=400',
  'womens-college-basketball': 'basketball/womens-college-basketball?groups=50&limit=400',
};
const stopHour = Number(process.argv[2] ?? 5);
const stopAt = (() => {
  const d = new Date();
  d.setUTCHours(stopHour, 0, 0, 0);
  if (d <= new Date()) d.setUTCDate(d.getUTCDate() + 1);
  return d;
})();
const dir = new URL('../../tests/scorebug/espn/live/', import.meta.url);
await mkdir(dir, {recursive: true});
const saved = Object.fromEntries(Object.keys(LEAGUES).map(k => [k, {count: 0, last: 0, final: false}]));
const sleep = ms => new Promise(r => setTimeout(r, ms));

console.log(`recording until ${stopAt.toISOString()}`);
while (new Date() < stopAt) {
  for (const [name, route] of Object.entries(LEAGUES)) {
    const s = saved[name];
    if (s.count >= 8) continue;
    try {
      const res = await fetch(`${BASE}/${route.replace('?', '/scoreboard?').replace(/^([^?]*)$/, '$1/scoreboard')}`,
        {headers: {'User-Agent': 'dashledge-scorebug-fixtures/1.0'}});
      if (!res.ok) { console.log(name, 'HTTP', res.status); continue; }
      const text = await res.text();
      const events = JSON.parse(text).events ?? [];
      const live = events.filter(e => e.status?.type?.state === 'in');
      const states = live.map(e => e.status.type.shortDetail).slice(0, 3).join(' | ');
      const due = Date.now() - s.last > 20 * 60_000;
      const allFinal = events.length && events.every(e => e.status?.type?.state === 'post') && s.count > 0 && !s.final;
      if ((live.length && due) || allFinal) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        await writeFile(new URL(`${name}-${live.length ? 'live' : 'final'}-${stamp}.json`, dir), text);
        s.count++; s.last = Date.now(); if (allFinal) s.final = true;
        console.log(new Date().toISOString(), name, live.length ? `saved live (${live.length}): ${states}` : 'saved all-final');
      }
    } catch (error) {
      console.log(name, 'error', error.message);
    }
    await sleep(2000);
  }
  await sleep(5 * 60_000);
}
console.log('done', JSON.stringify(saved));
