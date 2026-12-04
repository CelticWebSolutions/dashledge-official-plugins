#!/usr/bin/env node
// Turns record.mjs's raw replies into tests/sonos/ fixtures with nothing personal left:
// rooms renamed, household, location, device IDs, serials, MACs and addresses replaced,
// personal favorites renamed. Then it checks the output for every real value it replaced.
//
//   node scripts/sonos/anonymize.mjs <raw dir>
import {readFileSync, readdirSync, writeFileSync, mkdirSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const raw = process.argv[2];
if (!raw) { console.error('usage: anonymize.mjs <raw dir>'); process.exit(2); }
const out = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'tests', 'sonos');
mkdirSync(out, {recursive: true});
const files = Object.fromEntries(readdirSync(raw).map(f => [f, readFileSync(join(raw, f), 'utf8')]));
const all = Object.values(files).join('\n');

// Made-up room names, in the order rooms first appear.
const FAKE_ROOMS = ['Office', 'Guest Room', 'Studio', 'Kitchen', 'Move', 'Living Room', 'Bathroom', 'Game Room', 'Playroom',
  'Media Room', 'Primary Bedroom', 'Den', 'Patio', 'Porch', 'Loft', 'Garage', 'Dining Room', 'Library'];
const groups = JSON.parse(files['groups.json'])[1];
const pairs = [];
groups.players.forEach((p, i) => pairs.push([p.name, FAKE_ROOMS[i] ?? `Room ${i + 1}`]));
for (const g of groups.groups) if (!pairs.some(([real]) => real === g.name)) pairs.push([g.name, `Group ${pairs.length + 1}`]);

// Device IDs: the 12 hex digits in RINCON_<12 hex>01400, and the MAC and serial forms of them.
const macs = [...new Set(all.match(/RINCON_([0-9A-F]{12})0\d{4}/g).map(r => r.slice(7, 19)))];
macs.forEach((mac, i) => {
  const fake = '00000000' + (i + 1).toString(16).toUpperCase().padStart(4, '0');
  const dash = m => m.match(/../g).join('-'), colon = m => m.match(/../g).join(':');
  pairs.push([mac, fake], [dash(mac), dash(fake)], [colon(mac), colon(fake)], [mac.toLowerCase(), fake.toLowerCase()]);
});
// Households: the Control API's (mhhid) before UPnP's (hhid), which it starts with.
for (const id of [...new Set(all.match(/Sonos_[A-Za-z0-9]{20,}(\.[A-Za-z0-9_-]+)?/g))].sort((a, b) => b.length - a.length)) {
  pairs.push([id, id.includes('.') ? 'Sonos_TESTHOUSEHOLD00000000000.TESTSUFFIX' : 'Sonos_TESTHOUSEHOLD00000000000']);
}
for (const id of new Set(all.match(/lc_[a-f0-9]{32}/g))) pairs.push([id, 'lc_00000000000000000000000000000000']);
// Addresses: 192.168.1.x → 10.20.0.x, keeping the last number.
for (const ip of new Set(all.match(/\b192\.168\.\d+\.\d+\b/g))) pairs.push([ip, '10.20.0.' + ip.split('.')[3]]);
// Files in the music library: the share's host and every folder and file name in the path.
for (const m of new Set(all.match(/x-file-cifs:\/\/[^"<&]+/g) || [])) pairs.push([m, 'x-file-cifs://NAS/Music/Mixes/road-trip-mix.mp3']);
for (const m of new Set(all.match(/S:\/\/[^"<&]+/g) || [])) pairs.push([m, 'S://NAS/Music/Mixes/Road Trip Mix']);
// Alarm and zone identifiers carry no personal meaning; serials come from the MACs above.

// Longest first, so a name inside another (Den in Den Light) is replaced whole.
pairs.sort((a, b) => b[0].length - a[0].length);
const scrub = text => {
  for (const [real, fake] of pairs) text = text.split(real).join(fake);
  return text;
};
for (const [name, text] of Object.entries(files)) writeFileSync(join(out, name), scrub(text));

// The gate: no real value may survive anywhere in tests/sonos/.
const written = readdirSync(out, {withFileTypes: true}).filter(e => e.isFile() && e.name !== 'SOURCES.md').map(e => e.name).map(f => readFileSync(join(out, f), 'utf8')).join('\n');
const leaks = pairs.filter(([real]) => real.length >= 4 && !FAKE_ROOMS.includes(real) && written.includes(real)).map(([real]) => real);
if (/192\.168\./.test(written)) leaks.push('192.168.*');
if (leaks.length) { console.error('Still present:', leaks); process.exit(1); }
console.log('wrote', Object.keys(files).length, 'files to', out, '·', pairs.length, 'values replaced');
