// Usage: node scripts/speedtest-tracker/make-fixtures.mjs tests/speedtest-tracker
// Writes docs-derived Speedtest Tracker v1 fixtures. Shapes follow ResultResource.php,
// StatResource.php, ResultFactory.php and SpeedtestController.php at v1.15.2.
import {writeFileSync, mkdirSync} from 'node:fs';
const out = process.argv[2]; mkdirSync(out, {recursive: true});
const HOST = 'http://speedtest.test:8080';
const stamp = ms => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
const iso = ms => new Date(ms).toISOString().slice(0, 19) + 'Z';
// A deterministic wobble.
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const bitsHuman = bits => (bits / 1e6).toFixed(2) + ' Mbps';
const fileSize = b => (b / 1e6).toFixed(2) + ' MB';
function okData(ms, down, up, ping, jitter, loss) {
  return {
    isp: 'Example Fiber', ping: {low: +(ping - 1.2).toFixed(3), high: +(ping + 4.1).toFixed(3), jitter, latency: ping},
    type: 'result', result: {id: '00000000-0000-4000-8000-' + String(ms).slice(-12), url: 'https://www.speedtest.net/result/c/00000000-0000-4000-8000-000000000000', persisted: true},
    server: {id: 12345, ip: '192.0.2.10', host: 'speedtest.example.net', name: 'Example Networks', port: 8080, country: 'United States', location: 'Springfield, IL'},
    upload: {bytes: Math.round(up * 9.6), elapsed: 9628, latency: {iqm: 41.1, low: 16.6, high: 129.8, jitter: 7.5}, bandwidth: up},
    download: {bytes: Math.round(down * 14.3), elapsed: 14301, latency: {iqm: 24.1, low: 13.7, high: 69.5, jitter: 3.4}, bandwidth: down},
    interface: {name: 'eth0', isVpn: false, macAddr: '00:00:00:00:00:00', externalIp: '198.51.100.7', internalIp: '172.17.0.2'},
    timestamp: iso(ms), ...(loss === null ? {} : {packetLoss: loss}),
  };
}
function result(id, ms, {status = 'completed', down, up, ping, jitter = 1.9, loss = 0, scheduled = true, bench = true, message} = {}) {
  const completed = status === 'completed';
  const r = {id, service: 'ookla', ping: completed ? ping : null, download: completed ? down : null, upload: completed ? up : null};
  if (completed) Object.assign(r, {download_bits: down * 8, upload_bits: up * 8, download_bits_human: bitsHuman(down * 8), upload_bits_human: bitsHuman(up * 8)});
  r.download_bytes = completed ? Math.round(down * 14.3) : null;
  r.upload_bytes = completed ? Math.round(up * 9.6) : null;
  if (completed) Object.assign(r, {download_bytes_human: fileSize(r.download_bytes), upload_bytes_human: fileSize(r.upload_bytes)});
  let healthy = null, benchmarks = null;
  if (completed && bench) {
    const dm = Math.round(down * 8 / 1e6), um = Math.round(up * 8 / 1e6);
    benchmarks = {
      download: {bar: 'min', passed: dm >= 500, type: 'absolute', test_value: dm, benchmark_value: 500, unit: 'mbps'},
      upload: {bar: 'min', passed: um >= 20, type: 'absolute', test_value: um, benchmark_value: 20, unit: 'mbps'},
      ping: {bar: 'max', passed: ping <= 50, type: 'absolute', test_value: Math.round(ping), benchmark_value: 50, unit: 'ms'},
    };
    healthy = Object.values(benchmarks).every(b => b.passed);
  }
  Object.assign(r, {benchmarks, healthy, status, scheduled, dispatched_by: scheduled ? null : 1, comments: null,
    data: completed ? okData(ms, down, up, ping, jitter, loss) : status === 'failed'
      ? {type: 'log', level: 'error', message: message || 'Configuration - Could not retrieve or read configuration (ConfigurationError)', timestamp: iso(ms)}
      : null,
    created_at: stamp(ms), updated_at: stamp(ms + (completed || status === 'failed' ? 31000 : 2000))});
  return r;
}
const HOUR = 3600e3;
const LATEST = Date.UTC(2026, 10, 27, 18, 0, 2);
const items = [];
for (let i = 0; i < 168; i++) {
  const ms = LATEST - i * HOUR + Math.round(rnd() * 3000);
  const id = 1000 - i;
  if (i === 30 || i === 101) { items.push(result(id, ms, {status: 'failed'})); continue; }
  let mbpsDown = 880 + rnd() * 60, mbpsUp = 38 + rnd() * 5, ping = +(9 + rnd() * 4).toFixed(3);
  if (i === 5 || i === 6) { mbpsDown = 410 + rnd() * 30; ping = +(31 + rnd() * 5).toFixed(3); }  // an evening dip
  if (i === 72) { mbpsUp = 14.2; }
  items.push(result(id, ms, {down: Math.round(mbpsDown * 125000), up: Math.round(mbpsUp * 125000), ping, jitter: +(0.8 + rnd() * 2).toFixed(3), loss: i === 6 ? 1.2 : i % 9 === 0 ? null : 0}));
}
const page = (data, total, size, number = 1) => {
  const last = Math.max(1, Math.ceil(total / size));
  const q = n => HOST + '/api/v1/results?page%5Bnumber%5D=' + n;
  return {data, links: {first: q(1), last: q(last), prev: number > 1 ? q(number - 1) : null, next: number < last ? q(number + 1) : null},
    meta: {current_page: number, from: data.length ? (number - 1) * size + 1 : null, last_page: last, links: [], path: HOST + '/api/v1/results', per_page: size, to: data.length ? (number - 1) * size + data.length : null, total}};
};
const w = (f, v) => writeFileSync(out + '/' + f, JSON.stringify(v, null, 1) + '\n');
w('results-history.json', page(items, items.length, 500));
w('results-latest.json', page(items.slice(0, 1), items.length, 1));
w('results-empty.json', page([], 0, 500));
w('results-latest-failed.json', page([result(1001, LATEST + HOUR, {status: 'failed', message: 'Ookla server selection failed: no servers available'})], 169, 1));
w('results-latest-running.json', page([result(1001, LATEST + HOUR, {status: 'running'})], 169, 1));
const done = items.filter(i => i.status === 'completed');
const avg = k => done.reduce((s, i) => s + i[k], 0) / done.length;
const mm = (k, f) => f(...done.map(i => i[k]));
const bits = (k, v) => ({[k]: Math.round(v), [k + '_bits']: Math.round(v) * 8, [k + '_bits_human']: bitsHuman(Math.round(v) * 8)});
w('stats.json', {data: {ping: {avg: +avg('ping').toFixed(2), min: +mm('ping', Math.min).toFixed(2), max: +mm('ping', Math.max).toFixed(2)},
  download: {...bits('avg', avg('download')), ...bits('min', mm('download', Math.min)), ...bits('max', mm('download', Math.max))},
  upload: {...bits('avg', avg('upload')), ...bits('min', mm('upload', Math.min)), ...bits('max', mm('upload', Math.max))},
  total_results: items.length}, message: 'ok'});
w('run-created.json', {data: result(1001, LATEST + HOUR, {status: 'waiting', scheduled: true}), message: 'Speedtest added to the queue.'});
w('run-forbidden.json', {message: 'You do not have permission to run speedtests.'});
w('results-forbidden.json', {message: 'You do not have permission to view results.'});
w('unauthenticated.json', {message: 'Unauthenticated.'});
