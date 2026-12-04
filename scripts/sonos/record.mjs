#!/usr/bin/env node
// Records replies from a real Sonos household for the plugin's tests. Read-only: every
// call is a Get, Browse or List, and every WebSocket command a get. Writes raw replies to
// <out> (keep it outside the repository); anonymize.mjs turns them into tests/sonos/.
//
//   node scripts/sonos/record.mjs <any speaker's IP> <out dir>
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

const [anchor, out] = process.argv.slice(2);
if (!anchor || !out) { console.error('usage: record.mjs <speaker IP> <out dir>'); process.exit(2); }
mkdirSync(out, {recursive: true});
const KEY = '123e4567-e89b-12d3-a456-426655440000';
const save = (name, body) => writeFileSync(join(out, name), typeof body === 'string' ? body : JSON.stringify(body, null, 1));

// One socket, commands in, replies matched by cmdId.
function session(ip) {
  const ws = new WebSocket(`ws://${ip}:1400/websocket/api?key=${KEY}`);
  const waiting = new Map();
  let next = 1;
  ws.onmessage = e => { const [h, b] = JSON.parse(e.data); const w = waiting.get(h.cmdId); if (w) { waiting.delete(h.cmdId); w([h, b]); } };
  const ready = new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = () => fail(new Error('socket to ' + ip + ' failed')); });
  return {
    async send(header) {
      await ready;
      const cmdId = String(next++);
      return new Promise(ok => { waiting.set(cmdId, ok); ws.send(JSON.stringify([{...header, cmdId}, {}])); setTimeout(() => { if (waiting.delete(cmdId)) ok([{cmdId, timeout: true}, null]); }, 5000); });
    },
    close: () => ws.close(),
  };
}

const SERVICES = {
  AVTransport: ['MediaRenderer/AVTransport/Control', 'urn:schemas-upnp-org:service:AVTransport:1'],
  RenderingControl: ['MediaRenderer/RenderingControl/Control', 'urn:schemas-upnp-org:service:RenderingControl:1'],
  ContentDirectory: ['MediaServer/ContentDirectory/Control', 'urn:schemas-upnp-org:service:ContentDirectory:1'],
  AlarmClock: ['AlarmClock/Control', 'urn:schemas-upnp-org:service:AlarmClock:1'],
  DeviceProperties: ['DeviceProperties/Control', 'urn:schemas-upnp-org:service:DeviceProperties:1'],
};
async function soap(ip, service, action, args = '') {
  const [path, urn] = SERVICES[service];
  const body = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${urn}">${args}</u:${action}></s:Body></s:Envelope>`;
  const r = await fetch(`http://${ip}:1400/${path}`, {method: 'POST', headers: {'Content-Type': 'text/xml; charset="utf-8"', SOAPACTION: `"${urn}#${action}"`}, body});
  return r.text();
}
const browse = (ip, id, count = 100) => soap(ip, 'ContentDirectory', 'Browse',
  `<ObjectID>${id}</ObjectID><BrowseFlag>BrowseDirectChildren</BrowseFlag><Filter>*</Filter><StartingIndex>0</StartingIndex><RequestedCount>${count}</RequestedCount><SortCriteria></SortCriteria>`);

const home = session(anchor);
const [, info] = await fetch(`http://${anchor}:1400/xml/device_description.xml`).then(r => r.text()).then(t => [null, t]);
save('device_description.xml', info);
// The Control API's household ID is the TXT record's `mhhid` (UPnP's ID plus a suffix);
// every reply header carries it, so ask once with UPnP's and take it from the answer.
const upnp = /<CurrentHouseholdID>([^<]+)</.exec(await soap(anchor, 'DeviceProperties', 'GetHouseholdID'))[1];
const household = (await home.send({householdId: upnp, namespace: 'groups:1', command: 'getGroups'}))[0].householdId;
const [gh, groups] = await home.send({householdId: household, namespace: 'groups:1', command: 'getGroups'});
const send = (s, h) => s.send({householdId: household, ...h});
save('groups.json', [gh, groups]);
save('favorites.json', await send(home, {namespace: 'favorites:1', command: 'getFavorites'}));
save('playlists.json', await send(home, {namespace: 'playlists:1', command: 'getPlaylists'}));
home.close();

const ipOf = id => new URL(groups.players.find(p => p.id === id).websocketUrl).hostname;
const perGroup = {};
for (const g of groups.groups) {
  const ip = ipOf(g.coordinatorId), s = session(ip);
  const ht = groups.players.find(p => p.id === g.coordinatorId).capabilities.includes('HT_PLAYBACK');
  perGroup[g.id] = {
    playback: await send(s, {namespace: 'playback:1', command: 'getPlaybackStatus', groupId: g.id}),
    metadata: await send(s, {namespace: 'playbackMetadata:1', command: 'getMetadataStatus', groupId: g.id}),
    volume: await send(s, {namespace: 'groupVolume:1', command: 'getVolume', groupId: g.id}),
    ...(ht ? {homeTheater: await send(s, {namespace: 'homeTheater:1', command: 'getOptions', playerId: g.coordinatorId})} : {}),
    transport: await soap(ip, 'AVTransport', 'GetTransportInfo', '<InstanceID>0</InstanceID>'),
    position: await soap(ip, 'AVTransport', 'GetPositionInfo', '<InstanceID>0</InstanceID>'),
    sleep: await soap(ip, 'AVTransport', 'GetRemainingSleepTimerDuration', '<InstanceID>0</InstanceID>'),
    queue: await browse(ip, 'Q:0'),
  };
  s.close();
}
save('per-group.json', perGroup);

const perPlayer = {};
for (const p of groups.players) {
  const ip = ipOf(p.id);
  perPlayer[p.id] = {
    volume: await soap(ip, 'RenderingControl', 'GetVolume', '<InstanceID>0</InstanceID><Channel>Master</Channel>'),
    bass: await soap(ip, 'RenderingControl', 'GetBass', '<InstanceID>0</InstanceID>'),
    treble: await soap(ip, 'RenderingControl', 'GetTreble', '<InstanceID>0</InstanceID>'),
    loudness: await soap(ip, 'RenderingControl', 'GetLoudness', '<InstanceID>0</InstanceID><Channel>Master</Channel>'),
    ...Object.fromEntries(await Promise.all(['NightMode', 'DialogLevel', 'SubEnable', 'SubGain', 'SurroundEnable', 'SurroundLevel'].map(async t =>
      [t, await soap(ip, 'RenderingControl', 'GetEQ', `<InstanceID>0</InstanceID><EQType>${t}</EQType>`)]))),
    battery: p.capabilities.includes('LINE_IN') ? await fetch(`http://${ip}:1400/status/batterystatus`).then(r => r.text()).catch(() => '') : '',
  };
}
save('per-player.json', perPlayer);

save('favorites-upnp.xml', await browse(anchor, 'FV:2'));
save('playlists-upnp.xml', await browse(anchor, 'SQ:'));
save('root.xml', await browse(anchor, '0'));
save('library-root.xml', await browse(anchor, 'A:'));
save('radio-root.xml', await browse(anchor, 'R:0'));
save('alarms.xml', await soap(anchor, 'AlarmClock', 'ListAlarms'));
console.log('recorded', groups.groups.length, 'groups,', groups.players.length, 'players into', out);
process.exit(0);
