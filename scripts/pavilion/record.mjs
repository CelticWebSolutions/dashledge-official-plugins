// Records real ESPN cricket replies for Pavilion's test fixtures, politely: one request at a
// time, two seconds apart.
//   node scripts/pavilion/record.mjs                 the fixed set below
//   node scripts/pavilion/record.mjs --live 6 2026-12-02T13:00Z 24273:1528710 …
//                                                    every 6 minutes until then: the score panel
//                                                    and each match's summary while it is on
//   node scripts/pavilion/record.mjs --only <name> one fixture from the set below
//   node scripts/pavilion/record.mjs --check         every fixture parses and is the state its name says
// Replies are kept as ESPN sent them, less what Pavilion never reads (news, articles, leaders,
// standings, player links and headshots, zero-valued player stats), to keep the files small.
import {writeFile, readFile, readdir, mkdir} from 'node:fs/promises';

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/cricket';
const dir = new URL('../../tests/pavilion/espn/', import.meta.url);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// name → [path, expected header state, or '' for a score panel]
const FIXED = {
  'scorepanel': ['scorepanel', ''],
  'scorepanel-20261215': ['scorepanel?dates=20261215', ''],
  'scorepanel-20261129': ['scorepanel?dates=20261129', ''],
  'summary-1528709-t20i-result': ['24273/summary?event=1528709', 'post'],
  'summary-1528708-t20i-dls': ['24273/summary?event=1528708', 'post'],
  'summary-1528706-t20i-last-over': ['24273/summary?event=1528706', 'post'],
  'summary-1561030-fc-innings-win': ['1561011/summary?event=1561030', 'post'],
  'summary-1561032-fc-chase-win': ['1561011/summary?event=1561032', 'post'],
  'summary-1521255-hundred-result': ['19601/summary?event=1521255', 'post'],
  'summary-1539443-test-drawn': ['24469/summary?event=1539443', 'post'],
  'summary-1564166-odi-live': ['1564156/summary?event=1564166', 'in'],
  'summary-1561034-fc-stumps': ['1561011/summary?event=1561034', 'in'],
};

function trim(json) {
  for (const k of ['article', 'news', 'leaders', 'standings', 'matchcards', 'pickcenter', 'odds', 'againstTheSpread']) delete json[k];
  for (const r of json.rosters || []) for (const p of r.roster || []) {
    if (p.athlete) { delete p.athlete.links; delete p.athlete.headshot; delete p.athlete.guid; }
    const walk = o => {
      if (Array.isArray(o)) return o.forEach(walk);
      if (!o || typeof o !== 'object') return;
      if (Array.isArray(o.stats)) o.stats = o.stats.filter(s => !['0', '', '-', 0].includes(s.displayValue ?? s.value));
      Object.values(o).forEach(walk);
    };
    walk(p.linescores);
  }
  return json;
}

async function get(path) {
  const res = await fetch(`${SITE}/${path}`, {headers: {Accept: 'application/json', 'User-Agent': 'dashledge-pavilion-fixtures/1.0'}});
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}
async function save(name, json) {
  const body = JSON.stringify(json.header ? trim(json) : json) + '\n';
  await writeFile(new URL(`${name}.json`, dir), body);
  console.log('saved', name, body.length, 'bytes');
}

async function check() {
  let bad = 0;
  for (const file of (await readdir(dir)).filter(f => f.endsWith('.json'))) {
    const json = JSON.parse(await readFile(new URL(file, dir), 'utf8'));
    const want = /^summary-.*-(live|stumps|session)/.test(file) ? 'in' : file.startsWith('summary-') ? 'post' : '';
    const got = json.header?.competitions?.[0]?.status?.type?.state;
    const ok = want ? got === want : Array.isArray(json.scores);
    if (!ok) { bad++; console.error(`${file}: expected ${want || 'a score panel'}, got ${got}`); }
  }
  if (bad) process.exit(1);
  console.log('fixtures ok');
}

const [mode, ...rest] = process.argv.slice(2);
await mkdir(dir, {recursive: true});
if (mode === '--check') await check();
else if (mode === '--live') {
  const [mins, until, ...pairs] = rest;
  while (Date.now() < Date.parse(until)) {
    const t = new Date().toISOString().replace(/[-:]/g, '').slice(0, 13);
    await save(`live/${t}-scorepanel`, await get('scorepanel')).catch(e => console.warn(e.message));
    for (const pair of pairs) {
      const [series, event] = pair.split(':');
      await sleep(2000);
      const json = await get(`${series}/summary?event=${event}`).catch(e => console.warn(e.message));
      if (json && json.header?.competitions?.[0]?.status?.type?.state !== 'pre') await save(`live/${t}-${event}`, json);
    }
    await sleep(Number(mins) * 60_000);
  }
} else {
  const only = mode === '--only' ? rest[0] : '';
  for (const [name, [path]] of Object.entries(FIXED).filter(([n]) => !only || n === only)) { await save(name, await get(path)); await sleep(2000); }
}
