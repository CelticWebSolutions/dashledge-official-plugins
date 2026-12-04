#!/usr/bin/env node
// Runs plugins/sonos/connector.js against a real household from Node, the way Dashledge
// would: real fetch and WebSocket, limited to the speakers, which are found from one
// speaker's own list (Dashledge finds them over Bonjour). Prints each snapshot's summary.
// Sends no commands unless asked: `--command name '{json}'` after the snapshot settles.
//
//   node scripts/sonos/live.mjs <any speaker's IP> [seconds] [--command name '{args}']
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const [ip, seconds = '8', flag, command, args] = process.argv.slice(2);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const KEY = '123e4567-e89b-12d3-a456-426655440000';

// The household's players and their addresses, from one speaker.
const upnp = await fetch(`http://${ip}:1400/DeviceProperties/Control`, {method: 'POST', headers: {'Content-Type': 'text/xml', SOAPACTION: '"urn:schemas-upnp-org:service:DeviceProperties:1#GetHouseholdID"'},
  body: '<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:GetHouseholdID xmlns:u="urn:schemas-upnp-org:service:DeviceProperties:1"/></s:Body></s:Envelope>'}).then(r => r.text());
const hhid = /<CurrentHouseholdID>([^<]+)</.exec(upnp)[1];
const ask = household => new Promise(resolve => {
  const ws = new WebSocket(`ws://${ip}:1400/websocket/api?key=${KEY}`);
  ws.onopen = () => ws.send(JSON.stringify([{namespace: 'groups:1', command: 'getGroups', householdId: household, cmdId: '1'}, {}]));
  ws.onmessage = e => { ws.close(); resolve(JSON.parse(e.data)); };
});
const mhhid = (await ask(hhid))[0].householdId;
const [, groups] = await ask(mhhid);
const devices = groups.players.map(p => ({id: `${p.id}@${p.name}`, name: p.name, host: new URL(p.websocketUrl).hostname, addresses: [new URL(p.websocketUrl).hostname],
  port: 1400, announcedPort: 1443, household: mhhid, txt: {mhhid, hhid, uuid: p.id}}));
const hosts = new Set(devices.map(d => d.host));
const allowed = url => { const u = new URL(url); return hosts.has(u.hostname) && u.port === '1400' && /^(http|ws):$/.test(u.protocol); };

const handlers = new Map(), storage = {};
let deviceHandler = null;
const started = Date.now();
const context = vm.createContext({
  dashledge: {
    devices: () => devices, onDevices: fn => { deviceHandler = fn; },
    onCommand: (name, fn) => handlers.set(name, fn),
    emit: data => {
      const t = ((Date.now() - started) / 1000).toFixed(1);
      const live = data.groups?.filter(g => g.live).length, playing = data.groups?.filter(g => g.state === 'playing').map(g => data.rooms.find(r => r.id === g.coordinator)?.name);
      console.log(`[${t}s] ${data.rooms?.length ?? 0} rooms, ${data.groups?.length ?? 0} groups, ${live} live, playing: ${playing?.join(', ') || 'none'}${data.error ? ' error: ' + data.error : ''}`);
      context.__last = data;
    },
    storage: {get: k => storage[k], set: (k, v) => { storage[k] = v; }},
  },
  fetch: (url, init) => { if (!allowed(url)) throw new Error('refused ' + url); return fetch(url, {...init, signal: AbortSignal.timeout(8000)}); },
  WebSocket: class extends WebSocket { constructor(url) { if (!allowed(url)) throw new Error('refused ' + url); super(url); } },
  setTimeout, setInterval, clearTimeout, clearInterval, queueMicrotask, console, URL, AbortSignal,
});
vm.runInContext(readFileSync(join(root, 'plugins/sonos/connector.js'), 'utf8'), context);
deviceHandler?.(devices);
await new Promise(r => setTimeout(r, Number(seconds) * 1000));
if (flag === '--command') {
  console.log('command', command, args, '→', JSON.stringify(await handlers.get(command)(JSON.parse(args || '{}'))).slice(0, 400));
  await new Promise(r => setTimeout(r, 3000));
}
const last = context.__last;
if (last) for (const g of last.groups) console.log(' ', g.state.padEnd(9), g.live ? 'live ' : 'polled', last.rooms.find(r => r.id === g.coordinator)?.name.padEnd(16), g.volume ?? '-', g.now ? `${g.now.kind}: ${g.now.title} ${g.now.artist ? '· ' + g.now.artist : ''}` : '');
process.exit(0);
