// A Sonos household for the tests, from the recorded replies in this folder: the devices
// Dashledge would discover, a WebSocket server for each speaker and a SOAP responder.
import {readFileSync} from 'node:fs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const read = f => readFileSync(join(here, f), 'utf8');
const json = f => JSON.parse(read(f));

export function household({change} = {}) {
  // Spotify's search replies, written in the shape its music-service endpoint answers.
  const spotify = ({method, args}) => method === 'getMetadata' && args.id === 'search' ? read('spotify-categories.xml')
    : method === 'search' ? read(args.id === 'albums' ? 'spotify-search-albums.xml' : 'spotify-search.xml') : '<getMetadataResult><total>0</total></getMetadataResult>';
  const groupsReply = json('groups.json');
  const data = {
    groups: groupsReply[1],
    favorites: json('favorites.json')[1],
    playlists: json('playlists.json')[1],
    perGroup: json('per-group.json'),
    perPlayer: json('per-player.json'),
  };
  change?.(data);
  const hh = groupsReply[0].householdId;
  const hostOf = id => new URL(data.groups.players.find(p => p.id === id).websocketUrl).hostname;
  const devices = data.groups.players.map(p => ({id: `${p.id}@${p.name}`, name: p.name, host: hostOf(p.id), port: 1443,
    household: hh, txt: {mhhid: hh, hhid: hh.split('.')[0], uuid: p.id}}));

  const log = [];       // every WebSocket command, as [host, namespace, command, ids]
  const sockets = [];   // the server side of every socket
  const coordinatorOf = groupId => data.groups.groups.find(g => g.id === groupId)?.coordinatorId;
  const ws = socket => {
    sockets.push(socket);
    const host = new URL(socket.url).hostname;
    socket.onmessage = text => {
      const [h, sent] = JSON.parse(text);
      log.push([host, h.namespace, h.command, h.groupId || h.playerId || '', sent]);
      const reply = (body, extra = {}) => socket.send(JSON.stringify([{namespace: h.namespace, householdId: hh, groupId: h.groupId, response: h.command, success: true, type: body?._objectType || 'none', cmdId: h.cmdId, ...extra}, body]));
      const event = body => socket.send(JSON.stringify([{namespace: h.namespace, householdId: hh, groupId: h.groupId, name: body._objectType, type: body._objectType}, body]));
      const group = h.groupId && data.perGroup[h.groupId];
      // Group calls answer only on the coordinator, as real speakers do.
      if (h.groupId && coordinatorOf(h.groupId) && hostOf(coordinatorOf(h.groupId)) !== host) {
        return reply({_objectType: 'groupCoordinatorChanged', groupStatus: 'GROUP_STATUS_MOVED', websocketUrl: `wss://${hostOf(coordinatorOf(h.groupId))}:1443/websocket/api`}, {success: false, type: 'groupCoordinatorChanged'});
      }
      const own = {
        'groups:1': () => data.groups, 'favorites:1': () => data.favorites, 'playlists:1': () => data.playlists,
        'playback:1': () => group?.playback[1], 'playbackMetadata:1': () => group?.metadata[1], 'groupVolume:1': () => group?.volume[1],
      }[h.namespace];
      if (h.command === 'subscribe') {
        reply({});
        const body = own?.();
        if (body && h.namespace !== 'favorites:1' && h.namespace !== 'playlists:1') event(body);
        return;
      }
      if (!/^get/.test(h.command)) return reply({});   // play, setVolume, loadFavorite…: accepted
      const body = own?.();
      if (body) reply(body);
      else reply({_objectType: 'globalError', errorCode: 'ERROR_INVALID_OBJECT_ID'}, {success: false, type: 'globalError'});
    };
  };

  const soapLog = [];
  const browse = {'A:': read('library-root.xml'), 'FV:2': read('favorites-upnp.xml'), 'SQ:': read('playlists-upnp.xml'), 'R:0/0': read('radio-root.xml')};
  const media = {};   // host → the URI GetMediaInfo reports, when not the queue
  const alarms = read('alarms.xml');
  const respond = (url, init = {}) => {
    const u = new URL(url), host = u.hostname;
    const action = /#(\w+)"/.exec(init.headers?.SOAPACTION || '')?.[1];
    const body = String(init.body || '');
    soapLog.push([host, action, body]);
    const player = data.groups.players.find(p => hostOf(p.id) === host);
    const group = data.groups.groups.find(g => g.coordinatorId === player?.id);
    const pg = group && data.perGroup[group.id], pp = player && data.perPlayer[player.id];
    const eq = /<EQType>(\w+)</.exec(body)?.[1];
    const text = {
      GetTransportInfo: pg?.transport, GetPositionInfo: pg?.position, GetRemainingSleepTimerDuration: pg?.sleep,
      GetVolume: pp?.volume, GetMute: '<CurrentMute>0</CurrentMute>', GetBass: pp?.bass, GetTreble: pp?.treble, GetLoudness: pp?.loudness,
      GetEQ: eq && pp?.[eq],
    }[action];
    // TuneIn's music-service endpoint, searched anonymously.
    if (host === 'legato.radiotime.com') return action === 'search' ? {text: read('tunein-search.xml')} : {status: 500, text: '<s:Fault/>'};
    if (action === 'GetString' && /R_TrialZPSerial/.test(body)) return {text: '<StringValue>00-00-5E-00-53-00:1</StringValue>'};
    if (action === 'GetHouseholdID') return {text: `<CurrentHouseholdID>${hh.split('.')[0]}</CurrentHouseholdID>`};
    const object = /<ObjectID>([^<]*)</.exec(body)?.[1];
    if (action === 'Browse' && object === 'Q:0') return {text: pg?.queue || ''};
    if (action === 'Browse' && browse[object]) return {text: browse[object]};
    if (action === 'Browse') return {text: '<TotalMatches>0</TotalMatches><Result></Result>'};
    if (action === 'GetMediaInfo') return {text: `<CurrentURI>${media[host] ?? `x-rincon-queue:${player?.id}#0`}</CurrentURI>`};
    if (action === 'AddURIToQueue') return {text: '<FirstTrackNumberEnqueued>1</FirstTrackNumberEnqueued>'};
    if (action === 'ListAlarms') return {text: alarms};
    if (/^(Set|Play|Pause|Seek|Remove|Configure|Update)/.test(action)) return {text: '<ok/>'};
    if (text === undefined || text === null) return {status: 500, text: '<errorCode>401</errorCode>'};
    return /<errorCode>/.test(text) ? {status: 500, text} : {text};
  };

  const players = data.groups.players;
  return {data, devices, ws, respond, spotify, log, sockets, soapLog, hh, hostOf, players, media,
    // SOAP calls of one action, as [host, body].
    calls: action => soapLog.filter(([, a]) => a === action).map(([host, , body]) => [host, body]),
    // The group a room coordinates.
    groupOf: name => data.groups.groups.find(g => g.coordinatorId === players.find(p => p.name === name).id),
  };
}
