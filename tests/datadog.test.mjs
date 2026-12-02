import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {loadConnector, loadViewScript, manifest, pluginDir, sample} from './harness.mjs';

// tests/datadog/SOURCES.md says where each reply comes from and what was changed.
const all = sample('datadog', 'monitor-search.json');
const triggered = sample('datadog', 'monitor-search-triggered.json');
const incidents = sample('datadog', 'incidents-search.json');
const slos = sample('datadog', 'slo-search.json');
const query = sample('datadog', 'query.json');
const metricList = sample('datadog', 'metrics.json');

const ADDRESS = 'https://api.datadoghq.com/';
const connections = [{address: ADDRESS, name: '', type: ''}];
const START = Date.UTC(2026, 10, 27, 19);
const none = {counts: {status: [], muted: []}, metadata: {total_count: 0}, monitors: []};

// Replies by route. `o[name]` replaces one; a function is called with the URL.
const datadog = (o = {}) => url => {
  const u = new URL(url), route = u.pathname.slice(1), q = u.searchParams.get('query') || '';
  const pick = (name, reply) => (o[name] === undefined ? reply : typeof o[name] === 'function' ? o[name](url) : o[name]);
  if (route === 'api/v1/monitor/search') return q.includes('status:(') ? pick('triggered', {json: triggered}) : pick('monitors', {json: all});
  if (route === 'api/v2/incidents/search') return pick('incidents', {json: incidents});
  if (route === 'api/v1/slo/search') return pick('slos', {json: slos});
  if (route === 'api/v1/query') return pick('query', {json: query});
  if (route === 'api/v1/metrics') return pick('metrics', {json: metricList});
  return {status: 404};
};
const start = (options = {}) => loadConnector('datadog', {connections, start: START, ...options});
const reads = (c, route) => c.requests.filter(r => new URL(r.url).pathname === '/' + route);
const queries = (c, route) => reads(c, route).map(r => new URL(r.url).searchParams.get('query'));

function model() {
  const {DatadogModel: m} = loadViewScript('datadog', 'view/model.js');
  return Object.fromEntries(Object.entries(m).map(([k, f]) =>
    [k, typeof f === 'function' ? (...a) => JSON.parse(JSON.stringify(f(...a)) ?? 'null') : JSON.parse(JSON.stringify(f))]));
}

test('the manifest asks for a read-only bearer connection to the API origin and Datadog’s app origins', () => {
  const m = manifest('datadog');
  assert.equal(m.sources.auth, 'bearer', 'a personal or service access token, sent as Authorization: Bearer');
  assert.equal(m.sources.address, 'origin');
  assert.deepEqual(m.sources.test, ['api/v1/monitor/search?per_page=1'], 'Test needs the token and monitors_read');
  assert.deepEqual(m.links, ['https://*.datadoghq.com', 'https://*.datadoghq.eu', 'https://*.ddog-gov.com']);
  assert.deepEqual(m.permissions, ['links', 'settings', 'settings.choices', 'ui']);
  assert.deepEqual(m.connector.commands, ['refresh', 'watch'], 'nothing that mutes, resolves or changes');
  assert.ok(m.permissions.includes('settings.choices'), 'offers the org’s metrics');
  assert.equal(m.connector.hosts, undefined, 'nothing but the connection');
  assert.ok(m.description.length <= 140);
  for (const scope of ['monitors_read', 'incident_read', 'slos_read', 'metrics_read', 'timeseries_query']) {
    assert.ok(m.sources.setup.steps.join(' ').includes(scope), 'the setup names ' + scope);
  }
});

test('monitors, incidents and SLOs arrive in one object, with only GETs', async () => {
  const c = start({respond: datadog()});
  await c.settle();
  assert.ok(c.requests.every(r => r.method === 'GET'), 'read-only');
  assert.ok(c.requests.every(r => r.url.startsWith(ADDRESS)), 'only the connection');
  assert.deepEqual(queries(c, 'api/v1/monitor/search'), ['', 'status:(alert OR warn OR "no data")']);
  assert.equal(queries(c, 'api/v2/incidents/search')[0], 'state:(active OR stable)');
  const data = c.last();
  assert.equal(data.connected, true);
  assert.equal(data.site, 'api.datadoghq.com');
  const m = data.monitors[''];
  assert.equal(m.at, START);
  assert.deepEqual(m.counts, {alert: 3, warn: 2, nodata: 1, ok: 38, muted: 2, total: 44});
  assert.equal(m.items.length, 44, 'the triggered ones and the rest, each once');
  assert.deepEqual(m.items.slice(0, 6).map(i => i.status), ['alert', 'alert', 'alert', 'warn', 'warn', 'nodata']);
  const disk = m.items.find(i => i.name.startsWith('Disk space'));
  assert.equal(disk.since, START - (3 * 3600 + 12 * 60) * 1000, 'last_triggered_ts in seconds becomes milliseconds');
  assert.deepEqual([disk.priority, disk.tags.includes('team:data')], [2, true]);
  assert.ok(!JSON.stringify(data).includes('platform@example.com'), 'no creator email reaches the view');
  assert.deepEqual(data.incidents.items.map(i => [i.publicId, i.severity, i.state, i.customerImpacted]),
    [[312, 'SEV-2', 'active', true], [311, 'SEV-4', 'stable', false]]);
  const checkout = data.slos.items.find(s => s.name === 'Checkout API availability');
  assert.deepEqual([checkout.timeframe, checkout.target, checkout.sli, checkout.budget, checkout.state], ['30d', 99.9, 99.87, -32.5, 'breached'],
    'the overall_status for the primary threshold’s timeframe, not the first entry (90d)');
  assert.deepEqual(data.metrics, {}, 'no metric until a view asks');
  assert.equal(data.available.names.length, 17, 'what can be graphed');
});

test('the view lists the triggered monitors most severe first, each opening its monitor on the right site', async () => {
  const c = start({respond: datadog()});
  await c.settle();
  const M = model();
  const app = M.appOrigin(c.last().site);
  const rows = M.monitorRows(c.last().monitors[''], {now: START, app});
  assert.deepEqual(rows.triggered.map(r => [r.label, r.since]), [
    ['Alert', '3h 12m'], ['Alert', '47m'], ['Alert', '6m'], ['Warn', '2h 5m'], ['Warn', '22m'], ['No Data', '1d 2h']],
    'most severe first, the longest in that state first');
  assert.equal(rows.triggered[0].link, 'https://app.datadoghq.com/monitors/48213002');
  assert.deepEqual(rows.triggered[1].tags, ['service:checkout-api', 'team:payments', 'env:prod']);
  assert.equal(rows.all.length, 44);
  assert.equal(rows.all.at(-1).since, '', 'an OK monitor has no duration');
  assert.equal(M.overall(M.counts(c.last().monitors[''])), 'alert');
  const inc = M.incidentRows(c.last().incidents, {now: START, app});
  assert.deepEqual(inc.map(i => [i.severity, i.state, i.age, i.link]), [
    ['SEV-2', 'Active', '38m', 'https://app.datadoghq.com/incidents/312'],
    ['SEV-4', 'Stable', '5h', 'https://app.datadoghq.com/incidents/311']]);
  const s = M.sloRows(c.last().slos, {app});
  assert.deepEqual(s.map(r => r.state), ['breached', 'warning', 'ok', 'ok', 'ok'], 'breached first');
  assert.deepEqual([s[0].sli, s[0].target, s[0].budget, s[0].overspent, s[0].budgetFill], ['99.87%', '99.9%', '−32.5%', true, 0]);
  assert.match(s[0].link, /^https:\/\/app\.datadoghq\.com\/slo\?slo_id=a1b2c3d4e5f6/);
});

test('every Datadog site maps its API host to its own web app', () => {
  const M = model();
  const sites = {
    'api.datadoghq.com': ['https://app.datadoghq.com', 'US1'],
    'api.us3.datadoghq.com': ['https://us3.datadoghq.com', 'US3'],
    'api.us5.datadoghq.com': ['https://us5.datadoghq.com', 'US5'],
    'api.datadoghq.eu': ['https://app.datadoghq.eu', 'EU1'],
    'api.ap1.datadoghq.com': ['https://ap1.datadoghq.com', 'AP1'],
    'api.ap2.datadoghq.com': ['https://ap2.datadoghq.com', 'AP2'],
    'api.uk1.datadoghq.com': ['https://uk1.datadoghq.com', 'UK1'],
    'api.ddog-gov.com': ['https://app.ddog-gov.com', 'US1-FED'],
    'api.us2.ddog-gov.com': ['https://us2.ddog-gov.com', 'US2-FED'],
  };
  for (const [api, [app, name]] of Object.entries(sites)) {
    assert.equal(M.appOrigin(api), app, api);
    assert.equal(M.siteName(api), name);
    assert.match(app, /\.(datadoghq\.com|datadoghq\.eu|ddog-gov\.com)$/, 'inside the manifest’s link origins');
  }
  assert.equal(M.appOrigin('acme.datadoghq.com'), 'https://acme.datadoghq.com', 'an org’s own subdomain is its app');
  assert.equal(M.appOrigin('datadog.example.com'), '', 'no links for a host that isn’t Datadog’s');
  assert.equal(M.appOrigin('api.datadoghq.com.evil.test'), '');
  assert.equal(M.appOrigin('datadoghq.com'), '');
});

test('a view’s monitor filter and metric are read for it, URL-encoded, and forgotten when nobody asks', async () => {
  const c = start({respond: datadog()});
  await c.settle();
  const answer = await c.command('watch', {monitors: 'tag:team:payments env:prod', metric: 'avg:system.cpu.user{env:prod} by {host}'});
  assert.deepEqual([answer.monitors, answer.metric], [true, true]);
  await c.settle();
  assert.ok(queries(c, 'api/v1/monitor/search').includes('tag:team:payments env:prod'));
  assert.ok(queries(c, 'api/v1/monitor/search').includes('tag:team:payments env:prod status:(alert OR warn OR "no data")'));
  const metric = reads(c, 'api/v1/query')[0];
  assert.ok(metric.url.includes('query=avg%3Asystem.cpu.user%7Benv%3Aprod%7D%20by%20%7Bhost%7D'), 'encoded, never pasted into the path');
  const u = new URL(metric.url);
  assert.equal(Number(u.searchParams.get('to')) - Number(u.searchParams.get('from')), 3600, 'the past hour');
  const data = c.last();
  assert.equal(data.monitors['tag:team:payments env:prod'].counts.total, 44);
  const m = data.metrics['avg:system.cpu.user{env:prod} by {host}'];
  assert.deepEqual([m.unit, m.points.length, m.points.at(-1)[0]], ['%', 120, query.series[0].pointlist.at(-1)[0]], 'at most 120 points, always the newest');
  const M = model();
  assert.deepEqual(M.reading(m), {value: '79.8', unit: '%'});
  assert.ok(M.sparkline(m.points, 400, 96).line.startsWith('M'));

  // Nobody asks again for 10 minutes: both are dropped, and every monitor is still read.
  await c.advance(11 * 60 * 1000);
  assert.deepEqual(Object.keys(c.last().monitors), ['']);
  assert.deepEqual(Object.keys(c.last().metrics), []);
});

test('views can’t make the connector read without limit', async () => {
  const c = start({respond: datadog()});
  await c.settle();
  for (let i = 0; i < 12; i++) await c.command('watch', {monitors: 'tag:team:t' + i, metric: 'avg:m' + i + '{*}'});
  await c.settle();
  const data = c.last();
  assert.equal(Object.keys(data.monitors).length, 9, 'every monitor plus 8 filters');
  assert.equal(Object.keys(data.metrics).length, 12, 'up to 16 metrics across every placement');
  const refused = await c.command('watch', {monitors: 'tag:team:new'});
  assert.equal(refused.monitors, false, 'no room while the others were asked for within a minute');
  // A long or odd query is trimmed and cleaned, never sent raw.
  await c.advance(61 * 1000);
  await c.command('watch', {monitors: 'x'.repeat(1000) + '\n\u0000'});
  await c.settle();
  const long = Object.keys(c.last().monitors).find(k => k.startsWith('xxx'));
  assert.equal(long.length, 300);
  const odd = await c.command('watch', {monitors: 42, metric: {}});
  assert.deepEqual([odd.monitors, odd.metric, odd.metrics], [true, true, {}], 'not text: nothing new is read');
});

test('a token without incident_read still shows its monitors and SLOs', async () => {
  const c = start({respond: datadog({incidents: {status: 403, json: {errors: ['Forbidden']}}})});
  await c.settle();
  const data = c.last();
  assert.equal(data.monitors[''].counts.alert, 3);
  assert.equal(data.slos.items.length, 5);
  assert.deepEqual([data.incidents.at, data.incidents.error.kind, data.incidents.error.status], [0, 'auth', 403]);
  assert.match(data.incidents.error.message, /incident_read/);
  const M = model();
  assert.equal(M.sectionState(data.incidents, START, M.MAX_AGE.incidents).kind, 'failed');
  assert.equal(M.sectionState(data.monitors[''], START, M.MAX_AGE.monitors).kind, 'ok');
  // A refused scope isn't asked again every few seconds.
  const before = reads(c, 'api/v2/incidents/search').length;
  await c.advance(4 * 60 * 1000);
  assert.equal(reads(c, 'api/v2/incidents/search').length, before);
});

test('a refused token, a rate limit and no answer each say why, and keep the last good data', async () => {
  let reply = null;
  const c = start({respond: datadog({monitors: () => reply || {json: all}, triggered: () => reply || {json: triggered}})});
  await c.settle();
  reply = {status: 429, json: {errors: ['Rate limit exceeded']}};
  await c.advance(31 * 1000);
  let m = c.last().monitors[''];
  assert.deepEqual([m.error.kind, m.items.length, m.at], ['rate', 44, START], 'the last good monitors stay');
  const count = reads(c, 'api/v1/monitor/search').length;
  await c.advance(100 * 1000);
  assert.equal(reads(c, 'api/v1/monitor/search').length, count, 'a rate limit waits two minutes');
  reply = {status: 401, json: {errors: ['Unauthorized']}};
  await c.advance(30 * 1000);
  m = c.last().monitors[''];
  assert.equal(m.error.kind, 'auth');
  assert.match(m.error.message, /expired or been revoked/);
  const M = model();
  assert.equal(M.sectionState(m, Date.now(), M.MAX_AGE.monitors).kind, 'stale');
});

test('no answer from the start fails the monitors, and Retry reads again at once', async () => {
  let down = true;
  const c = start({respond: url => { if (down) throw new Error('getaddrinfo ENOTFOUND api.datadoghq.com'); return datadog()(url); }});
  await c.settle();
  const m = c.last().monitors[''];
  assert.deepEqual([m.at, m.error.kind], [0, 'unreachable']);
  assert.match(m.error.message, /didn’t answer/);
  const M = model();
  assert.equal(M.sectionState(m, START, M.MAX_AGE.monitors).kind, 'failed');
  down = false;
  assert.deepEqual(await c.command('refresh', {}), {ok: true});
  await c.settle();
  assert.equal(c.last().monitors[''].counts.alert, 3);
  assert.equal(c.last().monitors[''].error, null);
});

test('an address that isn’t Datadog’s API, and a refused metric query, say so', async () => {
  const c = start({respond: datadog({monitors: {status: 404}, query: {status: 400, json: {errors: ['Error parsing query: unable to parse avg:{: Rule \'scope_expr\' didn\'t match']}}})});
  await c.settle();
  await c.command('watch', {metric: 'avg:{'});
  await c.settle();
  const data = c.last();
  assert.equal(data.monitors[''].error.kind, 'format');
  assert.match(data.monitors[''].error.message, /api\.datadoghq\.com/);
  assert.equal(data.metrics['avg:{'].error.kind, 'query');
  assert.match(data.metrics['avg:{'].error.message, /Error parsing query/, 'Datadog’s own words');
});

test('after a restart the last monitors, incidents and SLOs show until Datadog answers', async () => {
  const first = start({respond: datadog()});
  await first.settle();
  const again = start({storage: first.storage, respond: () => new Promise(() => {})});
  await again.settle();
  const data = again.last();
  assert.equal(data.monitors[''].at, START);
  assert.equal(data.monitors[''].counts.alert, 3);
  assert.equal(data.incidents.items.length, 2);
  assert.equal(data.slos.items.length, 5);
});

test('an empty org reads as empty, not as a failure', async () => {
  const c = start({respond: datadog({monitors: {json: none}, triggered: {json: none},
    incidents: {json: {data: {attributes: {incidents: []}}}}, slos: {json: {data: {attributes: {slos: []}}}}})});
  await c.settle();
  const data = c.last();
  assert.deepEqual(data.monitors[''].counts, {alert: 0, warn: 0, nodata: 0, ok: 0, muted: 0, total: 0});
  assert.deepEqual([data.incidents.items, data.slos.items, data.incidents.error, data.slos.error], [[], [], null, null]);
  assert.equal(model().overall(model().counts(data.monitors[''])), 'unknown');
});

test('settings, layouts and the status map keep every target a fingertip wide', () => {
  const M = model();
  assert.deepEqual(M.settings({}), {look: 'console', monitors: '', metric: '', metricLabel: '', metrics: [], metricTags: '', show: ['incidents', 'slos', 'metric'], appearance: 'auto'});
  assert.deepEqual(M.settings({look: 'hexmap', show: ['slos', 'nope'], appearance: 'light'}).show, ['slos']);
  assert.equal(M.mode({appearance: 'auto'}, {mode: 'light'}), 'light');
  assert.equal(M.mode({appearance: 'dark'}, {mode: 'light'}), 'dark');
  assert.deepEqual([M.layout(1920, 540), M.layout(1266, 540), M.layout(631, 540), M.layout(631, 263), M.layout(373, 263)],
    ['wide', 'medium', 'column', 'strip', 'tiny']);
  const prefs = M.settings({metric: 'avg:x{*}'});
  assert.deepEqual(M.sidePanes('medium', prefs, true), {metric: true, incidents: true, slos: false}, 'room for the metric and one list');
  assert.deepEqual(M.sidePanes('medium', prefs, false), {metric: true, incidents: false, slos: true});
  assert.deepEqual(M.sidePanes('column', prefs, true), {metric: false, incidents: false, slos: false});
  const fit = M.hexFit(500, 900, 400, 4, 44);
  assert.ok(fit.size >= 44 && fit.count < 500 && fit.count > 50, 'as many as fit at 44 px or more');
  const rows = Math.ceil(fit.count / fit.cols), h = fit.size * 2 / Math.sqrt(3);
  assert.ok(h + (rows - 1) * (h * 0.75 + 4) <= 400 + 0.5, 'the map stays inside its pane');
  assert.ok(fit.cols * (fit.size + 4) + (rows > 1 ? (fit.size + 4) / 2 : 0) <= 900 + 4.5);
  assert.deepEqual([M.since(START - 59 * 1000, START), M.since(START - 26 * 3600 * 1000, START), M.percent(99.95, 3), M.percent(NaN)],
    ['now', '1d 2h', '99.95%', '–']);
  const {DatadogModel: raw} = loadViewScript('datadog', 'view/model.js');
  assert.equal(raw.links('https://app.datadoghq.com').manage('env:prod status:alert'), 'https://app.datadoghq.com/monitors/manage?q=env%3Aprod%20status%3Aalert');
  assert.equal(raw.links('').monitor(5), '', 'no link off Datadog');
});

test('no gradients behind live values, no network in the view, and every size in Dashledge’s units', () => {
  const css = readFileSync(join(pluginDir('datadog'), 'view/style.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /gradient\s*\(/i);
  assert.doesNotMatch(css, /:\s*(?!1px)[1-9]\d*px/, 'sizes are calc(… * var(--s)); only hairlines are 1px');
  const js = ['view/view.js', 'view/model.js'].map(f => readFileSync(join(pluginDir('datadog'), f), 'utf8')).join('\n');
  assert.doesNotMatch(js, /shadowBlur|createLinearGradient|createRadialGradient/);
  assert.doesNotMatch(js, /\bfetch\(|XMLHttpRequest|WebSocket/);
  assert.doesNotMatch(js, /innerHTML\s*=(?!\s*markup\.trim\(\))/, 'server text goes in as text, never markup');
});

test('if Datadog won’t run the triggered search, the first page’s triggered monitors still show', async () => {
  const c = start({respond: datadog({triggered: {status: 400, json: {errors: ['Invalid query']}}})});
  await c.settle();
  const m = c.last().monitors[''];
  assert.equal(m.error, null, 'not a failure');
  assert.deepEqual(m.counts.alert, 3);
  assert.equal(m.items.filter(i => i.status !== 'ok').length, 6);
  const down = start({respond: datadog({triggered: {status: 503}})});
  await down.settle();
  assert.equal(down.last().monitors[''].error.kind, 'unreachable', 'an outage still fails the read');
});

// Replies recorded from a real org with scripts/datadog/record.mjs, when they're present.
const recorded = file => (existsSync(join(pluginDir('datadog'), '../../tests/datadog/recorded', file)) ? sample('datadog', 'recorded/' + file) : null);
test('recorded replies from a real org read without error', {skip: !recorded('monitor-search.json') && 'no recorded replies yet'}, async () => {
  const r = name => (recorded(name) ? {json: recorded(name)} : {status: 403, json: {errors: ['Forbidden']}});
  const c = start({respond: datadog({monitors: r('monitor-search.json'), triggered: r('monitor-search-triggered.json'),
    incidents: r('incidents-search.json'), slos: r('slo-search.json'), query: r('query.json')})});
  await c.settle();
  await c.command('watch', {metric: 'avg:custom.metric{*}'});
  await c.settle();
  const data = c.last(), m = data.monitors[''];
  assert.equal(m.error, null);
  assert.equal(m.counts.total, recorded('monitor-search.json').metadata.total_count);
  assert.ok(m.items.every(i => i.id > 0 && i.name && ['alert', 'warn', 'nodata', 'ok', 'unknown', 'ignored', 'skipped'].includes(i.status)));
  if (recorded('incidents-search.json')) assert.equal(data.incidents.error, null);
  if (recorded('slo-search.json')) {
    assert.equal(data.slos.error, null);
    assert.ok(data.slos.items.every(s => s.id && s.name));
  }
  if (recorded('query.json')) assert.equal(data.metrics['avg:custom.metric{*}'].error, null);
  const M = model();
  for (const s of M.sloRows(data.slos, {app: ''})) assert.ok(!/−\d{4,}/.test(s.budget), 'a long-breached SLO reads Over, not −99900%');
});

test('each read’s counts are kept for two hours, so the view can draw a trend and the change in an hour', async () => {
  let alerting = 1;
  const reply = () => {
    const json = JSON.parse(JSON.stringify(all));
    json.counts.status = [{name: 'Alert', count: alerting}, {name: 'OK', count: 40}];
    return {json};
  };
  const c = start({respond: datadog({monitors: reply})});
  await c.settle();
  await c.advance(60 * 60 * 1000);
  alerting = 4;
  await c.advance(60 * 1000);
  const m = c.last().monitors[''];
  assert.ok(m.history.length > 100 && m.history.length <= 240);
  assert.deepEqual(m.history.at(-1).slice(1), [4, 0, 0, 40]);
  const M = model();
  const t = M.trend(m.history, 'alert', c.clock.now);
  assert.deepEqual([t.delta, t.span], [3, '1h']);
  assert.deepEqual(M.change(t, 'alert'), {text: '▲3 · 1h', tone: 'bad'});
  assert.deepEqual(M.change(M.trend(m.history, 'ok', c.clock.now), 'ok'), {text: '±0 · 1h', tone: 'flat'});
  await c.advance(3 * 60 * 60 * 1000);
  assert.ok(c.last().monitors[''].history[0][0] > c.clock.now - 2 * 60 * 60 * 1000 - 1, 'nothing older than two hours');
  const again = start({storage: c.storage, respond: () => new Promise(() => {})});
  await again.settle();
  assert.ok(again.last().monitors[''].history.length > 100, 'the trend survives a restart');
  assert.deepEqual([M.kind('synthetics alert'), M.kind('log alert'), M.kind('query alert'), M.kind('service check'), M.kind('trace-analytics alert')],
    ['synthetics', 'log', 'metric', 'check', 'apm']);
});

test('a time metric in nanoseconds reads in ms or s', () => {
  const M = model();
  const ns = {unit: 'ns', unitFamily: 'time', scale: 1e-9};
  assert.deepEqual(M.reading({...ns, points: [[1, 75000000]]}), {value: '75.0', unit: 'ms'});
  assert.deepEqual(M.reading({...ns, points: [[1, 1444000000]]}), {value: '1.44', unit: 's'});
  assert.deepEqual(M.reading({unit: '%', unitFamily: 'percentage', scale: 1, points: [[1, 13.81]]}), {value: '13.8', unit: '%'});
});

test('the org’s metrics are offered by name, known ones first, and each picked one graphs with the right query', async () => {
  const c = start({respond: datadog()});
  await c.settle();
  assert.match(reads(c, 'api/v1/metrics')[0].url, /from=\d+$/, 'the last day');
  const M = model();
  const offers = M.metricOffers(c.last().available.names, []);
  assert.deepEqual(offers.slice(0, 4).map(o => o.label), ['CPU user', 'Load', 'Memory usable', 'APM requests'], 'known metrics first, by plain name');
  assert.ok(!offers.some(o => o.value.endsWith('.p99') || o.value.endsWith('.by_http_status')), 'no percentile or breakdown variants');
  assert.deepEqual(offers.find(o => o.value === 'checkout.orders.placed'), {value: 'checkout.orders.placed', label: 'Orders placed', detail: 'checkout.orders.placed'});
  assert.ok(offers.every(o => /^[A-Za-z0-9_.]{1,128}$/.test(o.value)), 'every value is a valid setting choice');
  assert.equal(M.metricOffers(c.last().available.names, ['gone.metric']).find(o => o.value === 'gone.metric').detail, 'gone.metric · not reported in the last day');
  const prefs = M.settings({metrics: ['aws.lambda.errors', 'system.cpu.user', 'checkout.payment.latency'], metricTags: 'env:prod', metric: 'avg:x{*}', metricLabel: 'X'});
  assert.deepEqual(M.metricList(prefs), [
    {query: 'sum:aws.lambda.errors{env:prod}.as_count()', label: 'Lambda errors'},
    {query: 'avg:system.cpu.user{env:prod}', label: 'CPU user'},
    {query: 'avg:checkout.payment.latency{env:prod}', label: 'Payment latency'},
    {query: 'avg:x{*}', label: 'X'}]);
  assert.equal(M.metricQuery('a.b', '{evil} } x'), 'avg:a.b{evilx}', 'tags can’t break out of the scope');
  // A placement watches all its graphs at once, and no more than eight.
  const answer = await c.command('watch', {metrics: M.metricList(prefs).map(m => m.query).concat(['avg:a{*}', 'avg:b{*}', 'avg:c{*}', 'avg:d{*}', 'avg:e{*}', 'avg:f{*}'])});
  assert.equal(Object.keys(answer.metrics).length, 8);
  await c.settle();
  assert.equal(Object.keys(c.last().metrics).length, 8);
});

test('a token without metrics_read still graphs a custom query', async () => {
  const c = start({respond: datadog({metrics: {status: 403, json: {errors: ['Forbidden']}}})});
  await c.settle();
  assert.equal(c.last().available.error.kind, 'auth');
  assert.match(c.last().available.error.message, /metrics_read/);
  await c.command('watch', {metrics: ['avg:system.cpu.user{*}']});
  await c.settle();
  assert.equal(c.last().metrics['avg:system.cpu.user{*}'].error, null);
});

test('picking every metric graphs the first eight the list offers, a page at a time', async () => {
  const c = start({respond: datadog()});
  await c.settle();
  const M = model();
  const prefs = M.settings({metrics: ['*']});
  assert.deepEqual(prefs.metrics, ['*']);
  assert.deepEqual(M.metricList(prefs, c.last().available.names).map(m => m.label),
    ['CPU user', 'Load', 'Memory usable', 'APM requests', 'APM errors', 'APM latency', 'Load balancer requests', 'Load balancer 5xx']);
  // Eight graphs: four pages of two on the overview, two of four on the Metrics view.
  assert.deepEqual(M.graphPage(8, 2, 3), {page: 3, pages: 4, from: 6, to: 8});
  assert.deepEqual(M.graphPage(7, 4, 1), {page: 1, pages: 2, from: 4, to: 7});
  assert.deepEqual(M.graphPage(7, 4, 9), {page: 1, pages: 2, from: 4, to: 7}, 'clamped');
  assert.deepEqual(M.graphPage(0, 4, 0), {page: 0, pages: 1, from: 0, to: 0});
  assert.deepEqual(M.metricList(prefs, []), [], 'nothing until the list arrives');
  assert.equal(M.sidePanes('wide', prefs, false).metric, true);
});
