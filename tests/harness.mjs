// Runs a first-party plugin's connector or view script in Node, the way Dashledge does:
// a fresh context with the connector globals, a fetch that reaches only the manifest's
// connector hosts and the placement's connections, and a clock the test moves by hand.
// Replies come from recorded server responses, never the network.
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

export const root = new URL('..', import.meta.url).pathname;
export const pluginDir = name => join(root, 'plugins', name);
export const manifest = name => JSON.parse(readFileSync(join(pluginDir(name), 'widget.json'), 'utf8'));
export const sample = (name, file) => JSON.parse(readFileSync(join(root, 'tests', name, file), 'utf8'));

// A clock and timers the test controls.
function fakeClock(start) {
  let now = start, seq = 0;
  const timers = new Map();
  const add = (fn, ms, repeat) => { const id = ++seq; timers.set(id, {fn, at: now + Math.max(0, ms || 0), every: repeat ? Math.max(1, ms || 0) : 0}); return id; };
  return {
    get now() { return now; },
    setTimeout: (fn, ms) => add(fn, ms, false),
    setInterval: (fn, ms) => add(fn, ms, true),
    clear: id => timers.delete(id),
    // Run every timer due within `ms`, in time order, letting promises settle between them.
    async advance(ms, settle) {
      const end = now + ms;
      for (;;) {
        const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        const [id, t] = next;
        now = t.at;
        if (t.every) t.at += t.every; else timers.delete(id);
        t.fn();
        await settle();
      }
      now = end;
      await settle();
    },
  };
}

// A Response-like object for a recorded reply: {status?, json?, text?, bytes?, headers?}.
// `bytes` is a body that isn't UTF-8, such as UTF-16: Dashledge passes it as base64, so
// `arrayBuffer()` gives the bytes as they came and `text()` reads them as UTF-8.
function response(reply) {
  const status = reply.status ?? 200;
  if (reply.bytes) {
    const bytes = new Uint8Array(reply.bytes);
    return {...response({...reply, bytes: undefined, text: new TextDecoder().decode(bytes)}),
      arrayBuffer: async () => bytes.slice().buffer};
  }
  const text = reply.text ?? (reply.json === undefined ? '' : JSON.stringify(reply.json));
  const headers = new Map(Object.entries(reply.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return {
    ok: status >= 200 && status < 300, status,
    headers: {get: name => headers.get(String(name).toLowerCase()) ?? null},
    json: async () => JSON.parse(text),
    text: async () => text,
    arrayBuffer: async () => new TextEncoder().encode(text).buffer,
  };
}

// --- SNMP -------------------------------------------------------------------------
// `dashledge.snmp` as Dashledge answers it: OIDs must lie inside the manifest's
// `snmp.oids`, values past them are dropped (`next` keeps an endOfMibView in place), and
// only SNMP connections can be read. Each device is a list of recorded values,
// [{oid, type, value, hex?}], read through `snmp(index)` at call time so a test can
// change what the device reports between polls, or throw to make it fail.
const arcs = oid => String(oid).replace(/^\./, '').split('.').map(Number);
const compare = (a, b) => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
};
const under = (subtree, oid) => subtree.length <= oid.length && subtree.every((n, i) => n === oid[i]);

// dashledge.musicService, as Dashledge 0.35.0 checks it: a service the manifest's
// `musicServices` declare, a read-only method with only its own arguments, and a household.
// `music({service, method, args, household})` plays the service and returns its XML; with
// none, the call rejects as it does before the user signs in.
const MUSIC_METHODS = {getMetadata: ['id', 'index', 'count', 'recursive'], search: ['id', 'term', 'index', 'count'],
  getMediaMetadata: ['id'], getExtendedMetadata: ['id'], getLastUpdate: []};
function musicHost(m, music, calls) {
  return (service, method, args = {}, {household} = {}) => {
    const declared = (m.musicServices || []).find(s => s.id === Number(service));
    if (!declared) return Promise.reject(new Error(`Music service ${service} isn’t one this widget declares.`));
    if (!Object.hasOwn(MUSIC_METHODS, method)) return Promise.reject(new Error(`“${method}” isn’t a call Dashledge sends.`));
    const extra = Object.keys(args || {}).find(k => !MUSIC_METHODS[method].includes(k));
    if (extra) return Promise.reject(new Error(`${method} takes no “${extra}”.`));
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(String(household ?? ''))) return Promise.reject(new Error('Name the household the sign-in is for.'));
    calls.push({service: Number(service), method, args: {...args}, household});
    if (!music) return Promise.reject(new Error(`Sign in to ${declared.name} first.`));
    return Promise.resolve().then(() => music({service: Number(service), method, args: {...args}, household})).then(xml => ({xml: String(xml)}));
  };
}

function snmpHost(m, connections, snmp, requests) {
  const subtrees = (m.snmp?.oids || []).map(arcs);
  const allowed = oid => subtrees.some(s => under(s, oid));
  const check = oid => {
    if (!/^\.?\d+(\.\d+)+$/.test(String(oid))) throw new Error('“' + oid + '” isn’t a dotted OID.');
    if (!allowed(arcs(oid))) throw new Error(String(oid).replace(/^\./, '') + ' is outside the OIDs this widget declares in snmp.oids.');
    return arcs(oid);
  };
  const list = oids => {
    const all = Array.isArray(oids) ? oids : [oids];
    if (!all.length || all.length > 64) throw new Error('Ask for 1–64 OIDs at a time.');
    return all.map(check);
  };
  const device = async (options = {}) => {
    const index = options.connection ?? 0;
    if (!(m.permissions || []).includes('snmp')) throw new Error('This widget doesn’t declare the snmp permission.');
    if (!connections[index]?.address?.startsWith('snmp://')) throw new Error('Connection ' + index + ' isn’t an SNMP device.');
    const values = await snmp(index);
    return [...values].map(v => ({...v, arcs: arcs(v.oid)})).sort((a, b) => compare(a.arcs, b.arcs));
  };
  const plain = ({arcs: _, ...v}) => v;
  const after = (rows, oid) => rows.find(v => compare(v.arcs, oid) > 0);
  const call = (op, fn) => async (target, options = {}) => {
    requests.push({op, target, options});
    return fn(target, options);
  };
  return Object.freeze({
    get: call('get', async (oids, o) => { const want = list(oids), rows = await device(o);
      return want.map(oid => plain(rows.find(v => compare(v.arcs, oid) === 0) || {arcs: oid, oid: oid.join('.'), type: 'noSuchInstance', value: null})); }),
    next: call('next', async (oids, o) => { const want = list(oids), rows = await device(o);
      return want.map(oid => { const v = after(rows, oid); return v && allowed(v.arcs) ? plain(v) : {oid: oid.join('.'), type: 'endOfMibView', value: null}; }); }),
    bulk: call('bulk', async (oids, o) => { const want = list(oids), rows = await device(o), out = [];
      for (let start of want) for (let i = 0; i < (o.maxRepetitions ?? 10); i++) { const v = after(rows, start); if (!v) break; start = v.arcs; if (allowed(v.arcs)) out.push(plain(v)); }
      return out; }),
    walk: call('walk', async (oid, o) => { const root = check(oid), rows = await device(o);
      return rows.filter(v => under(root, v.arcs)).slice(0, Math.min(o.limit ?? 500, 2000)).map(plain); }),
  });
}

// A LEAP bridge for a connector with "lutron-leap" auth, as Dashledge's `dashledge.leap()`
// presents it: sessions that open on the next turn, requests answered by `respond(type,
// url, body)`, subscriptions the test feeds with `event`, and closes the test causes.
// `respond` returns a whole message (with `Header`), a `Body` (sent as 200 OK), or
// undefined (404 NotFound); throwing fails the request.
function fakeLeap({respond = () => undefined, refuse = null} = {}, connections, auth, settle) {
  const sessions = [], requests = [];
  let tags = 0;
  const message = (type, url, reply) => {
    const base = {CommuniqueType: type.replace(/Request$/, 'Response'), Header: {StatusCode: '200 OK', Url: url}};
    if (reply === undefined) return {...base, Header: {StatusCode: '404 NotFound', Url: url}};
    if (reply && reply.Header) return {...base, ...reply, Header: {...base.Header, ...reply.Header}};
    return {...base, Body: reply};
  };
  const open = connection => {
    if (auth !== 'lutron-leap') throw new Error('dashledge.leap() needs a connection with lutron-leap auth.');
    if (!connections[connection]) throw new Error('That connection isn’t part of this placement.');
    if (sessions.some(s => s.connection === connection && s.state !== 'closed')) throw new Error('A connector keeps one LEAP session per connection.');
    let opened, failed;
    const session = {
      connection, state: 'opening', onopen: null, onevent: null, onclose: null, subscriptions: new Map(),
      ready: new Promise((resolve, reject) => { opened = resolve; failed = reject; }),
      async request(type, url, body) {
        await session.ready;
        requests.push(JSON.parse(JSON.stringify({type, url, body: body ?? null})));
        return JSON.parse(JSON.stringify(message(type, url, await respond(type, url, body ?? null))));
      },
      async subscribe(url, handler, body) {
        await session.ready;
        const tag = 'dl-sub-' + (++tags);
        requests.push(JSON.parse(JSON.stringify({type: 'SubscribeRequest', url, body: body ?? null})));
        const reply = message('SubscribeRequest', url, await respond('SubscribeRequest', url, body ?? null));
        if (reply.Header.StatusCode.startsWith('2')) session.subscriptions.set(tag, {url, handler});
        return {...JSON.parse(JSON.stringify(reply)), tag};
      },
      unsubscribe(tag) { session.subscriptions.delete(tag); },
      close() { end(session, 'The session closed.'); },
    };
    session.ready.catch(() => {});
    session.fail = failed;
    sessions.push(session);
    Promise.resolve().then(() => {
      if (session.state !== 'opening') return;
      if (refuse) { end(session, refuse); return; }
      session.state = 'open'; opened(); session.onopen?.({type: 'open'});
    });
    return session;
  };
  const end = (session, reason) => {
    if (session.state === 'closed') return;
    session.state = 'closed';
    session.fail(new Error(reason));
    session.onclose?.({type: 'close', reason});
  };
  const live = () => sessions.filter(s => s.state === 'open');
  return {
    open, sessions, requests,
    set refuse(reason) { refuse = reason; },
    // Deliver a message on every live subscription to `subscribed` (such as /zone/status).
    async event(subscribed, body, url = subscribed) {
      for (const s of live()) for (const {url: u, handler} of s.subscriptions.values()) if (u === subscribed) handler({CommuniqueType: 'ReadResponse', Header: {StatusCode: '200 OK', Url: url}, Body: body});
      await settle();
    },
    // A message with no tag, such as a status the bridge pushes.
    async unsolicited(msg) { for (const s of live()) s.onevent?.(msg); await settle(); },
    // The bridge goes away: every session closes with `reason`.
    async drop(reason = 'The bridge closed the connection.') { for (const s of live()) end(s, reason); await settle(); },
  };
}

// A `respond` for fakeLeap from recorded replies keyed by "CommuniqueType Url", such as
// {"ReadRequest /device": {...Body}}. Unknown keys answer 404.
export const recordedLeap = replies => (type, url) => replies[type + ' ' + url];

/**
 * Load plugins/<name>/<connector entry> with:
 * - `respond(url, init)`: returns a recorded reply, or throws to fail the request;
 * - `connections`: [{address, name, type}] for plugins that use them;
 * - `storage`: an object shared across loads, to test a restart.
 * - `random`: replaces `Math.random`, for a connector that adds jitter.
 * - `snmp(index)`: the values SNMP connection `index` reports now, or throws to fail.
 * - `leap`: `{respond, refuse}` for a "lutron-leap" connector; see fakeLeap.
 * - `dir`: load from this folder instead of plugins/<name> (the harness's own tests).
 * - `devices`: for a manifest with `discover`, the devices found on the network, as
 *   Dashledge 0.34.0+ hands them over: [{id, name, host, port, household, txt}] (`port`
 *   defaults to the declared one). `c.devices(list)` changes them later.
 * - `ws(socket)`: plays the server for each WebSocket the connector opens. `socket.url`,
 *   `socket.received` (texts the connector sent), `socket.onmessage = text => …`,
 *   `socket.send(text)`, `socket.close(code)`, `socket.refuse(message)`. Sockets open on
 *   the next settle unless refused. `c.sockets` lists every one.
 * - `music({service, method, args, household})`: for a manifest with `musicServices`, plays
 *   the signed-in service and returns its XML reply. Without it, calls reject as before the
 *   user signs in. `c.musicCalls` lists every call that passed Dashledge's checks.
 */
export function loadConnector(name, {respond = () => ({status: 404}), connections = [], storage = {}, start = Date.UTC(2026, 10, 27, 19), random, snmp, leap, dir, devices = [], ws = () => {}, music} = {}) {
  const base = dir || pluginDir(name);
  const m = dir ? JSON.parse(readFileSync(join(dir, 'widget.json'), 'utf8')) : manifest(name);
  const hosts = m.connector?.hosts || [];
  const storageLimit = m.connector?.storage ?? 64 * 1024;
  // Like Dashledge's check_reach: a declared host or a connection, else (with `discover`)
  // a device found right now, at its address, on the declared port and schemes only.
  const discover = m.discover;
  let found = [];
  const setDevices = list => { found = (list || []).map(d => Object.freeze({name: d.id?.split('@')[1] ?? d.id, port: discover?.port, household: null, txt: {}, addresses: [d.host], announcedPort: d.port ?? discover?.port, ...d, ...(discover ? {port: discover.port} : {})})); };
  setDevices(devices);
  const onDevice = url => {
    if (!discover) return false;
    let u;
    try { u = new URL(url); } catch { return false; }
    const scheme = u.protocol.slice(0, -1);
    const port = Number(u.port || (scheme === 'http' || scheme === 'ws' ? 80 : 443));
    return (discover.schemes || ['http']).includes(scheme) && port === discover.port && !u.username && found.some(d => d.host === u.hostname);
  };
  const asHttp = url => url.replace(/^ws(s?):/, 'http$1:');
  const allowed = url => hosts.some(h => asHttp(url) === h || asHttp(url).startsWith(h + '/')) || connections.some(c => asHttp(url).startsWith(c.address)) || onDevice(url);
  const deviceHandlers = [];
  const sockets = [];
  let nextSocket = 1;
  const clock = fakeClock(start);
  const emitted = [], requests = [], logs = [], commands = new Map(), snmpRequests = [], musicCalls = [];
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };
  let audioHandler = null;
  const bridge = fakeLeap(leap, connections, m.sources?.auth, settle);

  // The connector's WebSocket, as Dashledge's prelude gives it; the test plays the server.
  class FakeSocket {
    constructor(url) {
      url = String(url);
      this.url = url;
      this.readyState = 0;
      this.onopen = this.onmessage = this.onclose = this.onerror = null;
      if (!allowed(url)) throw new Error('Dashledge refuses ' + url + ': not a connector host, the connection or a device found');
      if (sockets.filter(s => s.client.readyState < 2).length >= 8) throw new Error('A connector may keep at most 8 sockets open.');
      const client = this;
      const server = {
        id: nextSocket++, url, received: [], onmessage: null, refused: false, client,
        send: text => { if (client.readyState === 1) client.onmessage?.({type: 'message', data: String(text)}); },
        close: (code = 1000) => { if (client.readyState < 3) { client.readyState = 3; client.onclose?.({type: 'close', code}); } },
        refuse: message => { server.refused = true; client.readyState = 3; client.onerror?.({type: 'error', message}); client.onclose?.({type: 'close', code: 1006}); },
      };
      this.server = server;
      sockets.push(server);
      ws(server);
      queueMicrotask(() => { if (!server.refused && client.readyState === 0) { client.readyState = 1; client.onopen?.({type: 'open'}); } });
    }
    send(data) {
      if (this.readyState !== 1) throw new Error('WebSocket is not open');
      this.server.received.push(String(data));
      this.server.onmessage?.(String(data));
    }
    close() {
      if (this.readyState >= 2) return;
      this.readyState = 3;
      Promise.resolve().then(() => this.onclose?.({type: 'close', code: 1000}));
    }
  }
  Object.assign(FakeSocket, {CONNECTING: 0, OPEN: 1, CLOSING: 2, CLOSED: 3});

  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock.now])); }
    static now() { return clock.now; }
  }
  const log = level => (...args) => logs.push({level, text: args.map(String).join(' ')});
  const context = vm.createContext({
    dashledge: {
      connection: connections[0] || null,
      connections,
      onCommand: (command, handler) => commands.set(command, handler),
      // What the package's audio is doing (Dashledge 0.31.0+, the `audio` permission). The
      // test plays the player's part with `audio(state)`.
      onAudio: handler => { audioHandler = handler; },
      emit: data => emitted.push(JSON.parse(JSON.stringify(data))),
      leap: (connection = 0) => bridge.open(Number(connection) || 0),
      // Like Dashledge (package_connector.rs storageSet): the whole stored object, as JSON,
      // must fit in the manifest's connector.storage (64 KiB unless it says more), or the
      // write is refused with that message and nothing changes.
      storage: {
        get: key => (key in storage ? JSON.parse(storage[key]) : undefined),
        set: (key, value) => {
          key = String(key);
          if (!key || key.length > 128) throw new Error('Storage keys are 1–128 characters.');
          const next = Object.fromEntries(Object.entries(storage).map(([k, v]) => [k, JSON.parse(v)]));
          if (value === undefined || value === null) delete next[key]; else next[key] = value;
          if (Buffer.byteLength(JSON.stringify(next)) > storageLimit) throw new Error('Storage is limited to ' + storageLimit + ' bytes.');
          if (value === undefined || value === null) delete storage[key]; else storage[key] = JSON.stringify(value);
        },
      },
      ...(snmp ? {snmp: snmpHost(m, connections, snmp, snmpRequests)} : {}),
      ...(m.permissions?.includes('music.services') ? {musicService: musicHost(m, music, musicCalls)} : {}),
      devices: () => found,
      onDevices: handler => { if (typeof handler !== 'function') throw new Error('onDevices needs a function'); deviceHandlers.push(handler); },
    },
    WebSocket: FakeSocket,
    async fetch(url, init = {}) {
      url = String(url);
      requests.push({url, method: init.method || 'GET', body: init.body});
      if (!allowed(url)) throw new Error('Dashledge refuses ' + url + ': not a connector host or the connection');
      return response(await respond(url, init));
    },
    setTimeout: clock.setTimeout, setInterval: clock.setInterval, clearTimeout: clock.clear, clearInterval: clock.clear,
    queueMicrotask,
    console: {log: log('log'), info: log('info'), warn: log('warn'), error: log('error'), debug: log('debug')},
    Date: FakeDate,
    ...(random ? {Math: Object.assign(Object.create(Math), {random})} : {}),
  });
  vm.runInContext(readFileSync(join(base, m.connector.entry), 'utf8'), context, {filename: m.connector.entry});
  // Dashledge hands the first device list over just after the connector starts.
  if (discover) queueMicrotask(() => { for (const h of deviceHandlers) h(found); });

  return {
    emitted, requests, snmpRequests, musicCalls, logs, storage, clock, leap: bridge, sockets,
    // Devices appear, move or go away: the connector hears the new list.
    async devices(list) { setDevices(list); for (const h of deviceHandlers) h(found); await settle(); },
    last: () => emitted[emitted.length - 1],
    settle,
    advance: ms => clock.advance(ms, settle),
    // Report the package's audio as Dashledge's player does: {status, position, duration,
    // rate, key, listened, sleep, error}. A handler that throws is logged, as Dashledge does.
    async audio(state) {
      if (audioHandler) await Promise.resolve().then(() => audioHandler(JSON.parse(JSON.stringify(state)))).catch(e => logs.push({level: 'error', text: 'onAudio: ' + (e?.message || e)}));
      await settle();
    },
    // Send a command as a view would, and let the work it starts finish.
    async command(command, args) {
      const handler = commands.get(command);
      if (!handler) throw new Error('The connector has no ' + command + ' command');
      if (!(m.connector.commands || []).includes(command)) throw new Error(command + ' is not in connector.commands');
      const answer = await handler(args);
      return JSON.parse(JSON.stringify(answer ?? null));
    },
  };
}

// Run a classic view script, such as a model.js that sets a global, and return its globals.
export function loadViewScript(name, file) {
  const context = vm.createContext({});
  vm.runInContext(readFileSync(join(pluginDir(name), file), 'utf8'), context, {filename: file});
  return context;
}
