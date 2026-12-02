#!/usr/bin/env node
// Records the replies the Audiobookshelf connector reads into tests/audiobookshelf/recorded/,
// with listener names, addresses, device IDs, file paths and descriptions replaced.
//   node scripts/audiobookshelf/record.mjs http://192.168.1.8:13378/audiobookshelf/
// It asks for the API key without echoing it, and only sends GET requests to that address.
// The recorded folder is git-ignored: look through it before committing any of it.
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

const base = (process.argv[2] || '').replace(/\/?$/, '/');
if (!/^https?:\/\//.test(base)) { console.error('Usage: node scripts/audiobookshelf/record.mjs <server URL>'); process.exit(1); }
const out = join(new URL('../../tests/audiobookshelf/recorded/', import.meta.url).pathname);
mkdirSync(out, {recursive: true});

async function askKey() {
  process.stdout.write('Audiobookshelf API key (not shown): ');
  process.stdin.setRawMode?.(true);
  let key = '';
  for await (const chunk of process.stdin) {
    for (const ch of chunk.toString('utf8')) {
      if (ch === '\r' || ch === '\n') { process.stdin.setRawMode?.(false); process.stdin.pause(); process.stdout.write('\n'); return key; }
      if (ch === '\u0003') process.exit(130);
      if (ch === '\u007f') key = key.slice(0, -1); else key += ch;
    }
  }
  return key;
}
const key = (await askKey()).trim();

// Scrub: names, addresses, IDs of devices, paths and long text.
const names = new Map();
const nameOf = n => { if (!names.has(n)) names.set(n, 'listener' + (names.size + 1)); return names.get(n); };
function scrub(v, k = '') {
  if (Array.isArray(v)) return v.map(x => scrub(x, k));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([kk, x]) => [kk, scrub(x, kk)]));
  if (typeof v !== 'string') return v;
  if (['username', 'email'].includes(k)) return nameOf(v);
  if (k === 'ipAddress') return '192.0.2.10';
  if (['deviceId', 'token', 'accessToken', 'refreshToken'].includes(k)) return 'redacted';
  if (['path', 'relPath', 'fullPath', 'coverPath', 'filename'].includes(k)) return '/redacted/' + k;
  if (['description', 'subtitle', 'url', 'feedUrl', 'imageUrl', 'itunesPageUrl', 'guid', 'contentUrl'].includes(k)) return '';
  return v;
}

const get = async path => {
  const r = await fetch(base + path, {headers: {authorization: 'Bearer ' + key, accept: 'application/json'}, redirect: 'error'});
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  return {status: r.status, json};
};
const save = (file, reply) => {
  writeFileSync(join(out, file), JSON.stringify(reply.json === null ? {status: reply.status} : scrub(reply.json), null, 2) + '\n');
  console.log(String(reply.status).padEnd(4), file);
};

save('status.json', await get('status'));
const libs = await get('api/libraries');
save('libraries.json', libs);
for (const l of libs.json?.libraries || []) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(l.id)) continue;
  save(`stats-${l.id}.json`, await get(`api/libraries/${l.id}/stats`));
  if (l.mediaType === 'podcast') save(`recent-episodes-${l.id}.json`, await get(`api/libraries/${l.id}/recent-episodes?limit=12&page=0`));
  else save(`items-recent-${l.id}.json`, await get(`api/libraries/${l.id}/items?sort=addedAt&desc=1&limit=12&page=0&minified=1`));
}
save('sessions-open.json', await get('api/sessions/open'));
save('users-online.json', await get('api/users/online'));
save('items-in-progress.json', await get('api/me/items-in-progress?limit=12'));
save('me-progress.json', await get('api/me/progress'));
save('listening-stats.json', await get('api/me/listening-stats'));
const cover = (libs.json?.libraries || []).length ? await get('api/me/items-in-progress?limit=1') : null;
const first = cover?.json?.libraryItems?.[0]?.id;
if (first) {
  const r = await fetch(base + 'api/items/' + first + '/cover?width=480', {headers: {authorization: 'Bearer ' + key}});
  writeFileSync(join(out, 'cover-check.json'), JSON.stringify({status: r.status, type: r.headers.get('content-type'), bytes: (await r.arrayBuffer()).byteLength}, null, 2) + '\n');
  console.log(String(r.status).padEnd(4), 'cover-check.json');
}
console.log('\nSaved to ' + out + '. Play something in Audiobookshelf first to record a live session.');
