// A Docker Engine (behind a socket proxy) answering from the recorded replies in this folder,
// for tests/docker.test.mjs and the plugin gallery. SOURCES.md says how each was recorded.
//   engine(sample, {host: 'mac' | 'unraid', over}) → (url, init) => reply
// `over` replaces a route's reply: keys are 'version', 'info', 'containers', 'images', 'df',
// 'inspect', 'stats' and 'action'; a value is a reply or a function (url, init, id) => reply.
import {createHash} from 'node:crypto';

export const MAC = 'http://127.0.0.1:2375/';
export const UNRAID = 'http://tower.test:2375/';
// Just after the Mac recordings were made.
export const START = Date.parse('2026-12-02T12:38:00Z');

const RECORDED = {'shop-web-1': 'web', 'shop-api-1': 'api', 'shop-worker-1': 'worker', 'shop-cache-1': 'cache'};
const hash = text => parseInt(createHash('sha256').update(text).digest('hex').slice(0, 8), 16);

export function engine(sample, {host = 'mac', over = {}} = {}) {
  const R = name => sample('docker', name + '.json');
  const files = host === 'unraid'
    ? {version: 'unraid-version', info: 'unraid-info', containers: 'unraid-containers', df: 'df-legacy', images: 'images'}
    : {version: 'version', info: 'info', containers: 'containers', df: 'df', images: 'images'};
  const calls = new Map(), cpuUsed = new Map();
  const pick = (name, url, init, id) => {
    const o = over[name];
    if (o === undefined) return undefined;
    return typeof o === 'function' ? o(url, init, id) : o;
  };
  const list = () => {
    const o = over.containers;
    if (o && o.json) return o.json;
    return R(files.containers);
  };
  return (url, init = {}) => {
    const base = url.startsWith(UNRAID) ? UNRAID : MAC;
    const path = url.slice(base.length).replace(/\?.*$/, '');
    if (init.method === 'POST') {
      const m = /^containers\/([0-9a-f]+)\/(start|stop|restart)$/.exec(path);
      const id = m ? m[1] : '';
      return pick('action', url, init, id) ?? {status: m ? 204 : 403, text: m ? '' : 'Forbidden'};
    }
    for (const name of ['version', 'info', 'images', 'df']) {
      if (path === (name === 'df' ? 'system/df' : name === 'images' ? 'images/json' : name)) return pick(name, url, init) ?? {json: R(files[name])};
    }
    if (path === 'containers/json') return pick('containers', url, init) ?? {json: list()};
    const m = /^containers\/([0-9a-f]+)\/(json|stats)$/.exec(path);
    if (!m) return {status: 403, text: 'Forbidden'};
    const [, id, kind] = m;
    const c = list().find(x => x.Id === id);
    if (!c) return {status: 404, json: {message: 'No such container: ' + id}};
    const name = c.Names[0].slice(1);
    if (kind === 'json') {
      const own = pick('inspect', url, init, id);
      if (own !== undefined) return own;
      if (RECORDED[name]) return {json: R('inspect-' + RECORDED[name])};
      // Others: the recorded cache container's reply, with this one's state and times.
      const body = R('inspect-cache');
      const up = /Up (\d+) (second|minute|hour|day|week)/.exec(c.Status);
      const unit = {second: 1, minute: 60, hour: 3600, day: 86400, week: 604800};
      body.Id = id;
      body.Name = '/' + name;
      body.RestartCount = c.State === 'restarting' ? 7 : 0;
      body.State = {...body.State, Status: c.State, Running: c.State === 'running',
        StartedAt: new Date(START - (up ? Number(up[1]) * unit[up[2]] * 1000 : 9 * 86400e3)).toISOString(),
        ExitCode: (/Exited \((\d+)\)/.exec(c.Status) || [0, c.State === 'restarting' ? 1 : 0])[1] * 1,
        FinishedAt: c.State === 'exited' ? new Date(START - 3 * 86400e3).toISOString() : '0001-01-01T00:00:00Z'};
      return {json: body};
    }
    const own = pick('stats', url, init, id);
    if (own !== undefined) return own;
    const n = (calls.get(id) || 0) + 1;
    calls.set(id, n);
    const which = RECORDED[name] || 'cache';
    const body = R('stats-' + which + '-' + (n === 1 ? 1 : 2));
    if (!RECORDED[name]) {
      // Spread the borrowed counters so each container reads its own CPU and memory.
      const k = 1 + (hash(name) % 6);
      body.cpu_stats.cpu_usage.total_usage *= k;
      body.memory_stats.usage = Math.round(body.memory_stats.usage * (1 + (hash(name) % 90)));
    }
    if (n > 2) {
      // Later samples move the counters on, as a running container's do: by an amount that
      // wanders from sample to sample, so CPU (and its sparkline) varies like a real one.
      const h = hash(name);
      let used = cpuUsed.get(id) || 0;
      used += 3e6 * (1 + (h % 5)) * (0.55 + 0.45 * Math.sin(n * 0.6 + (h % 7)) + 0.25 * Math.sin(n * 1.7 + (h % 3)));
      cpuUsed.set(id, used);
      body.cpu_stats.cpu_usage.total_usage += Math.round(Math.max(0, used));
      body.cpu_stats.system_cpu_usage += (n - 2) * 1e10;
    }
    return {json: body};
  };
}
