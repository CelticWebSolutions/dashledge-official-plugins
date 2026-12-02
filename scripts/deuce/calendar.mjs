// Lists the year's tournaments with their ESPN ids, to keep the surface table in
// plugins/deuce/connector.js current. One request every 2 seconds: a Monday a week per tour.
//   node scripts/deuce/calendar.mjs 2026
const year = Number(process.argv[2]) || new Date().getUTCFullYear();
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/tennis';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const seen = new Map();
for (let d = new Date(Date.UTC(year, 0, 5)); d.getUTCFullYear() === year; d.setUTCDate(d.getUTCDate() + 7)) {
  const day = d.toISOString().slice(0, 10).replace(/-/g, '');
  for (const tour of ['atp', 'wta']) {
    const res = await fetch(`${SITE}/${tour}/scoreboard?dates=${day}`, {headers: {'User-Agent': 'dashledge-deuce-calendar/1.0'}});
    if (res.ok) for (const e of (await res.json()).events || []) {
      const key = String(e.id).split('-')[0];
      if (!seen.has(key)) seen.set(key, {id: key, tours: new Set(), name: e.name, place: e.venue?.displayName || '', start: e.date?.slice(0, 10)});
      seen.get(key).tours.add(tour);
    }
    await sleep(2000);
  }
}
for (const e of [...seen.values()].sort((a, b) => a.start.localeCompare(b.start)))
  console.log([e.id, [...e.tours].join('+'), e.start, e.name, e.place].join('\t'));
