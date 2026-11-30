// SNMP Monitor: switches, servers, UPSes and printers over SNMP v2c or v3.
//
// Each of the placement's connections is one device. Every ten seconds the connector reads
// what the device has: its system group, interface traffic, and, every thirty seconds, CPU,
// memory, storage, UPS and printer readings. It turns interface counters into rates,
// minding counters that wrap and devices that restart, and emits every device together.
//
// Dashledge makes every SNMP request and adds the community or the SNMPv3 keys itself; this
// script only sees values. It reads the OID subtrees the manifest declares and never sets.

const TICK = 10000;               // traffic and status
const SLOW_EVERY = 30000;         // CPU, memory, storage, UPS and printer readings
const SAVE_EVERY = 60000;         // the last good reading, for a restart
const STALE_AFTER = 45000;        // a reading this old is shown as stale
const WATCH_FOR = 10 * 60000;     // a placement's extra readings are kept this long after it last asked
const MAX_INTERFACES = 64;
const MAX_STORAGE = 16;
const MAX_CUSTOM = 16;

const O = {
  sysDescr: '1.3.6.1.2.1.1.1.0',
  sysObjectID: '1.3.6.1.2.1.1.2.0',
  sysUpTime: '1.3.6.1.2.1.1.3.0',
  sysName: '1.3.6.1.2.1.1.5.0',
  ifOperStatus: '1.3.6.1.2.1.2.2.1.8',
  ifInOctets: '1.3.6.1.2.1.2.2.1.10',
  ifOutOctets: '1.3.6.1.2.1.2.2.1.16',
  ifDescr: '1.3.6.1.2.1.2.2.1.2',
  ifName: '1.3.6.1.2.1.31.1.1.1.1',
  ifHCInOctets: '1.3.6.1.2.1.31.1.1.1.6',
  ifHCOutOctets: '1.3.6.1.2.1.31.1.1.1.10',
  ifHighSpeed: '1.3.6.1.2.1.31.1.1.1.15',
  ifAlias: '1.3.6.1.2.1.31.1.1.1.18',
  hrProcessorLoad: '1.3.6.1.2.1.25.3.3.1.2',
  hrStorageType: '1.3.6.1.2.1.25.2.3.1.2',
  hrStorageDescr: '1.3.6.1.2.1.25.2.3.1.3',
  hrStorageUnits: '1.3.6.1.2.1.25.2.3.1.4',
  hrStorageSize: '1.3.6.1.2.1.25.2.3.1.5',
  hrStorageUsed: '1.3.6.1.2.1.25.2.3.1.6',
  laLoad: ['1.3.6.1.4.1.2021.10.1.3.1', '1.3.6.1.4.1.2021.10.1.3.2', '1.3.6.1.4.1.2021.10.1.3.3'],
  memTotalReal: '1.3.6.1.4.1.2021.4.5.0',
  memAvailReal: '1.3.6.1.4.1.2021.4.6.0',
  memBuffer: '1.3.6.1.4.1.2021.4.14.0',
  memCached: '1.3.6.1.4.1.2021.4.15.0',
  memSysAvail: '1.3.6.1.4.1.2021.4.27.0',
  upsBatteryStatus: '1.3.6.1.2.1.33.1.2.1.0',
  upsSecondsOnBattery: '1.3.6.1.2.1.33.1.2.2.0',
  upsMinutesRemaining: '1.3.6.1.2.1.33.1.2.3.0',
  upsChargeRemaining: '1.3.6.1.2.1.33.1.2.4.0',
  upsOutputPercentLoad: '1.3.6.1.2.1.33.1.4.4.1.5.1',
  prtMarkerSuppliesDescription: '1.3.6.1.2.1.43.11.1.1.6',
  prtMarkerSuppliesMaxCapacity: '1.3.6.1.2.1.43.11.1.1.8',
  prtMarkerSuppliesLevel: '1.3.6.1.2.1.43.11.1.1.9',
};
const HR_FIXED_DISK = '1.3.6.1.2.1.25.2.1.4', HR_RAM = '1.3.6.1.2.1.25.2.1.2', HR_NETWORK_DISK = '1.3.6.1.2.1.25.2.1.10';
const BATTERY = {1: 'unknown', 2: 'normal', 3: 'low', 4: 'depleted'};
const TWO_32 = 4294967296n, TWO_64 = 18446744073709551616n;

const devices = (dashledge.connections || []).map((connection, i) => ({
  i,
  key: connection.address,
  host: hostOf(connection.address),
  label: connection.name || '',
  version: connection.type === 'v3' ? 'v3' : 'v2c',
  busy: false, slowAt: 0, savedAt: 0,
  ok: false, error: null, at: 0, tried: 0, restored: false,
  uptime: null,            // sysUpTime in hundredths, to spot a restart
  counters: new Map(),     // ifIndex → {in, out (BigInt), at, wide}
  reading: null,           // the last good reading
}));

// Extra readings each placement asked for, by OID, with when it last asked.
const watched = new Map();

function hostOf(address) {
  const match = /^[a-z]+:\/\/([^/?#]+)/i.exec(address || '');
  return match ? match[1].replace(/:\d+$/, '') : '';
}

// ---- Reading values ---------------------------------------------------------------------

const present = v => v && !['noSuchObject', 'noSuchInstance', 'endOfMibView', 'null'].includes(v.type);
const num = v => (present(v) && v.value !== null && Number.isFinite(Number(v.value)) ? Number(v.value) : null);
const text = v => (present(v) && typeof v.value === 'string' ? v.value : null);
const big = v => (present(v) && v.value !== null && /^\d+$/.test(String(v.value)) ? BigInt(v.value) : null);
const lastArc = oid => Number(oid.slice(oid.lastIndexOf('.') + 1));

// A table column as Map(index → value). `index` is everything after the column's OID.
async function column(device, oid, limit = 200) {
  const rows = await dashledge.snmp.walk(oid, {connection: device.i, limit});
  const out = new Map();
  for (const row of rows) out.set(row.oid.slice(oid.length + 1), row);
  return out;
}

async function tryColumn(device, oid, limit) {
  try { return await column(device, oid, limit); } catch (error) { if (isUnreachable(error)) throw error; return new Map(); }
}

// Errors that mean the device isn't answering at all, as opposed to a missing table.
const isUnreachable = error => /didn’t answer|couldn’t be found|couldn’t reach|SNMPv3|community|passphrase|refused access|busy/i.test(String(error?.message || error));

// ---- Traffic -----------------------------------------------------------------------------

// Bits per second between two counter readings. A 32-bit counter may wrap once between polls;
// a 64-bit one won't in practice, so going backwards there means the counter was reset.
function rate(prev, now, seconds, wide) {
  if (prev === null || now === null || !(seconds > 0)) return null;
  let delta = now - prev;
  if (delta < 0n) {
    if (wide) return null;
    delta += TWO_32;
    if (delta < 0n || delta >= TWO_32) return null;
  }
  if (delta > (wide ? TWO_64 : TWO_32)) return null;
  return Number(delta) * 8 / seconds;
}

async function readInterfaces(device, now, restarted) {
  const names = await tryColumn(device, O.ifName, MAX_INTERFACES);
  const descrs = names.size ? new Map() : await tryColumn(device, O.ifDescr, MAX_INTERFACES);
  let hcIn = await tryColumn(device, O.ifHCInOctets, MAX_INTERFACES);
  let hcOut = hcIn.size ? await tryColumn(device, O.ifHCOutOctets, MAX_INTERFACES) : new Map();
  const wide = hcIn.size > 0;
  if (!wide) {
    hcIn = await tryColumn(device, O.ifInOctets, MAX_INTERFACES);
    hcOut = await tryColumn(device, O.ifOutOctets, MAX_INTERFACES);
  }
  const status = await tryColumn(device, O.ifOperStatus, MAX_INTERFACES);
  const speed = wide ? await tryColumn(device, O.ifHighSpeed, MAX_INTERFACES) : new Map();
  const alias = wide ? await tryColumn(device, O.ifAlias, MAX_INTERFACES) : new Map();
  const indexes = new Set([...names.keys(), ...descrs.keys(), ...hcIn.keys()]);
  const out = [];
  for (const index of [...indexes].sort((a, b) => Number(a) - Number(b)).slice(0, MAX_INTERFACES)) {
    const inOctets = big(hcIn.get(index)), outOctets = big(hcOut.get(index));
    const prev = device.counters.get(index);
    const seconds = prev ? (now - prev.at) / 1000 : 0;
    const fresh = !restarted && prev && prev.wide === wide;
    out.push({
      index: Number(index),
      name: text(names.get(index)) || text(descrs.get(index)) || 'Interface ' + index,
      alias: text(alias.get(index)) || '',
      up: num(status.get(index)) === 1,
      speed: num(speed.get(index)) ? num(speed.get(index)) * 1e6 : null,
      inBps: fresh ? rate(prev.in, inOctets, seconds, wide) : null,
      outBps: fresh ? rate(prev.out, outOctets, seconds, wide) : null,
      inOctets: inOctets === null ? null : String(inOctets),
      outOctets: outOctets === null ? null : String(outOctets),
    });
    if (inOctets !== null && outOctets !== null) device.counters.set(index, {in: inOctets, out: outOctets, at: now, wide});
  }
  return out;
}

// ---- Host, UPS and printer readings ------------------------------------------------------

async function readSlow(device) {
  const slow = {cpu: null, memory: null, load: null, storage: [], ups: null, supplies: []};
  const cores = [...(await tryColumn(device, O.hrProcessorLoad, 256)).values()].map(num).filter(n => n !== null);
  if (cores.length) slow.cpu = {average: cores.reduce((a, b) => a + b, 0) / cores.length, cores};

  const [load1, load5, load15, total, avail, buffer, cached, sysAvail] = await dashledge.snmp.get(
    [...O.laLoad, O.memTotalReal, O.memAvailReal, O.memBuffer, O.memCached, O.memSysAvail], {connection: device.i});
  const loads = [load1, load5, load15].map(v => (text(v) === null ? num(v) : Number(text(v))));
  if (loads.every(Number.isFinite)) slow.load = loads;

  const types = await tryColumn(device, O.hrStorageType, MAX_STORAGE * 4);
  if (types.size) {
    const [descr, units, size, used] = await Promise.all([O.hrStorageDescr, O.hrStorageUnits, O.hrStorageSize, O.hrStorageUsed].map(o => tryColumn(device, o, MAX_STORAGE * 4)));
    for (const [index, type] of types) {
      const unit = num(units.get(index)) || 1, bytes = n => (n === null ? null : n * unit);
      const entry = {name: text(descr.get(index)) || 'Storage ' + index, total: bytes(num(size.get(index))), used: bytes(num(used.get(index)))};
      if (!entry.total) continue;
      if (type.value === HR_RAM && !slow.memory) slow.memory = {total: entry.total, used: entry.used};
      else if ((type.value === HR_FIXED_DISK || type.value === HR_NETWORK_DISK) && slow.storage.length < MAX_STORAGE) slow.storage.push(entry);
    }
  }
  // UCD-SNMP counts cache and buffers as used memory in hrStorage; prefer its own numbers.
  if (num(total) && num(avail) !== null) {
    const kib = n => n * 1024;
    // memSysAvail is Linux's MemAvailable (net-snmp 5.9 and later); older agents get an estimate.
    const free = num(sysAvail) ?? num(avail) + (num(buffer) || 0) + (num(cached) || 0);
    slow.memory = {total: kib(num(total)), used: kib(Math.max(0, num(total) - free))};
  }

  const [battery, onBattery, minutes, charge, upsLoad] = await dashledge.snmp.get(
    [O.upsBatteryStatus, O.upsSecondsOnBattery, O.upsMinutesRemaining, O.upsChargeRemaining, O.upsOutputPercentLoad], {connection: device.i});
  if (present(battery) || present(charge)) {
    slow.ups = {battery: BATTERY[num(battery)] || 'unknown', onBattery: (num(onBattery) || 0) > 0, minutes: num(minutes), charge: num(charge), load: num(upsLoad)};
  }

  const supplies = await tryColumn(device, O.prtMarkerSuppliesDescription, 32);
  if (supplies.size) {
    const [max, level] = await Promise.all([O.prtMarkerSuppliesMaxCapacity, O.prtMarkerSuppliesLevel].map(o => tryColumn(device, o, 32)));
    for (const [index, name] of supplies) {
      const capacity = num(max.get(index)), now = num(level.get(index));
      // -3 means "some left", -2 "unknown": not a fraction.
      slow.supplies.push({name: text(name) || 'Supply', level: capacity > 0 && now >= 0 ? Math.min(1, now / capacity) : null, some: now === -3});
    }
  }
  return slow;
}

// What kind of device this looks like, for a placement that shows "what the device has".
function kindOf(r) {
  if (r.ups) return 'ups';
  if (r.supplies.length) return 'printer';
  if (r.cpu || r.memory) return 'host';
  if (r.interfaces.length > 4) return 'switch';
  return 'device';
}

async function readCustom(device) {
  const now = Date.now();
  for (const [oid, at] of watched) if (now - at > WATCH_FOR) watched.delete(oid);
  const oids = [...watched.keys()].slice(0, MAX_CUSTOM);
  if (!oids.length) return {};
  const values = await dashledge.snmp.get(oids, {connection: device.i});
  const out = {};
  values.forEach((v, i) => { out[oids[i]] = present(v) ? (text(v) ?? num(v) ?? v.value) : null; });
  return out;
}

// ---- Polling -----------------------------------------------------------------------------

async function poll(device, force = false) {
  if (device.busy) return;
  device.busy = true;
  device.tried = Date.now();
  try {
    const now = Date.now();
    const [descr, objectID, uptime, name] = await dashledge.snmp.get([O.sysDescr, O.sysObjectID, O.sysUpTime, O.sysName], {connection: device.i});
    const ticks = num(uptime);
    const restarted = device.uptime !== null && ticks !== null && ticks < device.uptime;
    if (restarted) device.counters.clear();
    device.uptime = ticks;
    const interfaces = await readInterfaces(device, now, restarted);
    const prior = device.reading || {};
    const slowDue = force || !device.slowAt || now - device.slowAt >= SLOW_EVERY;
    const slow = slowDue ? await readSlow(device) : {cpu: prior.cpu ?? null, memory: prior.memory ?? null, load: prior.load ?? null, storage: prior.storage || [], ups: prior.ups ?? null, supplies: prior.supplies || []};
    if (slowDue) device.slowAt = now;
    const custom = await readCustom(device).catch(() => prior.custom || {});
    const reading = {
      name: text(name) || '', descr: text(descr) || '', objectID: text(objectID) || '',
      uptime: ticks === null ? null : Math.floor(ticks / 100),
      interfaces, ...slow, custom,
    };
    reading.kind = kindOf(reading);
    device.reading = reading;
    device.ok = true;
    device.error = null;
    device.at = now;
    device.restored = false;
    save(device);
  } catch (error) {
    device.ok = false;
    device.error = String(error?.message || error).slice(0, 200);
  } finally {
    device.busy = false;
    emit();
  }
}

function save(device) {
  const now = Date.now();
  if (now - device.savedAt < SAVE_EVERY) return;
  device.savedAt = now;
  const {interfaces, ...rest} = device.reading;
  const slim = {...rest, interfaces: interfaces.map(({inOctets, outOctets, ...i}) => ({...i, inBps: null, outBps: null}))};
  try { dashledge.storage.set('d:' + device.key, {at: device.at, reading: slim}); } catch { /* storage full: skip */ }
}

function restore(device) {
  const saved = dashledge.storage.get('d:' + device.key);
  if (saved?.reading) Object.assign(device, {reading: saved.reading, at: saved.at, restored: true});
}

function view(device) {
  const now = Date.now();
  const state = device.ok ? 'ok' : device.error ? 'error' : 'connecting';
  return {
    index: device.i,
    name: device.reading?.name || device.label || device.host,
    label: device.label,
    host: device.host,
    version: device.version,
    state,
    error: device.error,
    at: device.at || null,
    stale: !!device.reading && (device.restored || now - device.at > STALE_AFTER),
    ...(device.reading || {kind: null, interfaces: [], storage: [], supplies: [], cpu: null, memory: null, load: null, ups: null, custom: {}}),
  };
}

function emit() {
  dashledge.emit({at: Date.now(), devices: devices.map(view)});
}

// ---- Commands from views -----------------------------------------------------------------

// A placement's extra readings: OIDs from its "Extra readings" setting. The connector reads
// the union of what placements asked for in the last ten minutes.
dashledge.onCommand('watch', args => {
  const oids = Array.isArray(args?.oids) ? args.oids.map(String).filter(o => /^\d+(\.\d+){5,}$/.test(o)).slice(0, MAX_CUSTOM) : [];
  const now = Date.now();
  for (const oid of oids) watched.set(oid, now);
  while (watched.size > MAX_CUSTOM) watched.delete(watched.keys().next().value);
  return {watching: oids.length};
});

dashledge.onCommand('refresh', async args => {
  const index = Number.isInteger(args?.device) ? args.device : null;
  await Promise.all(devices.filter(d => index === null || d.i === index).map(d => poll(d, true)));
  return {ok: devices.every(d => index !== null && d.i !== index || d.ok)};
});

devices.forEach(restore);
emit();
devices.forEach(d => poll(d, true));
setInterval(() => devices.forEach(d => poll(d)), TICK);
