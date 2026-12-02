// Records Datadog's replies for tests/datadog/recorded/, scrubbed of anything about the org.
//
//   DD_API=https://api.datadoghq.com DD_TOKEN=ddsat_… [DD_METRIC='avg:system.cpu.user{*}'] \
//     node scripts/datadog/record.mjs
//
// Or with an API and application key pair instead of a token: DD_API_KEY and DD_APP_KEY.
//
// Only the read-only GETs the connector makes. The token is read from the environment and is
// never printed or written. Names, titles, tags, handles, emails, queries and IDs are replaced
// with neutral placeholders, consistently, so the shapes and the relations stay real. Times
// are shifted so the newest is 5 minutes before the tests' clock (2026-11-27 19:00 UTC).
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';

const api = (process.env.DD_API || '').replace(/\/+$/, '');
const token = process.env.DD_TOKEN || '';
const pair = process.env.DD_API_KEY && process.env.DD_APP_KEY ? {'DD-API-KEY': process.env.DD_API_KEY, 'DD-APPLICATION-KEY': process.env.DD_APP_KEY} : null;
if (!/^https:\/\/api\.[a-z0-9.-]+$/.test(api) || !(token || pair)) {
  console.error('Set DD_API (such as https://api.datadoghq.com) and DD_TOKEN (a ddsat_ or ddpat_ token), or DD_API_KEY and DD_APP_KEY.');
  process.exit(1);
}
const metric = process.env.DD_METRIC || 'avg:system.cpu.user{*}';
const out = join(new URL('../..', import.meta.url).pathname, 'tests', 'datadog', 'recorded');
const CLOCK = Date.UTC(2026, 10, 27, 19);

async function get(path) {
  const r = await fetch(api + '/' + path, {headers: {accept: 'application/json', ...(token ? {authorization: 'Bearer ' + token} : pair)}});
  if (!r.ok) throw new Error(path.split('?')[0] + ' answered HTTP ' + r.status);
  return r.json();
}

// Consistent stand-ins: the same real value always becomes the same placeholder.
const maps = new Map();
const stand = (kind, value, make) => {
  if (value === null || value === undefined || value === '') return value;
  if (!maps.has(kind)) maps.set(kind, new Map());
  const m = maps.get(kind);
  if (!m.has(value)) m.set(value, make(m.size + 1));
  return m.get(value);
};
const tag = t => {
  if (typeof t !== 'string') return t;
  const [key, ...rest] = t.split(':');
  const k = stand('tagkey', key, n => ['env', 'service', 'team'].includes(key) ? key : 'key' + n);
  return rest.length ? k + ':' + stand('tag:' + k, rest.join(':'), n => (k === 'env' ? ['prod', 'staging', 'dev'][n - 1] || 'env' + n : k + '-' + n)) : k;
};
const tags = list => (Array.isArray(list) ? list.map(tag) : list);
const num = (kind, v) => stand(kind, v, n => 48213000 + n);
const hex = (kind, v) => stand(kind, v, n => 'a1b2c3d4e5f6' + String(n).padStart(20, '0'));
const uuid = (kind, v) => stand(kind, v, n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0'));

// The newest time in a reply, to shift every time by the same amount.
let shift = 0;
const later = (s, ms) => (s ? (typeof s === 'string' ? new Date(Date.parse(s) + ms).toISOString() : s + (s < 1e11 ? ms / 1000 : ms)) : s);

// Only the fields Datadog's monitor search returns that the connector reads, plus the shape's
// identifiers. Messages, notification rules, roles and queries never leave the org.
function monitorReply(json) {
  json.monitors = (json.monitors || []).map(m => ({
    id: num('monitor', m.id),
    org_id: 1000001,
    name: stand('monitorname', m.name, n => (m.type || 'metric') + ' monitor ' + n),
    type: m.type,
    classification: m.classification,
    status: m.status,
    overall_state_modified: later(m.overall_state_modified, shift),
    last_triggered_ts: later(m.last_triggered_ts, shift),
    priority: m.priority,
    tags: tags(m.tags),
    scopes: tags(m.scopes),
    creator: {name: 'Platform Team', handle: 'platform@example.com', id: 1001},
    metrics: (m.metrics || []).map(x => stand('metric', x, n => 'custom.metric.' + n)),
    notifications: [],
    query: 'avg(last_5m):…',
    quality_issues: [],
  }));
  for (const t of json.counts?.tag || []) t.name = tag(t.name);
  return json;
}

function incidentReply(json) {
  for (const entry of json.data?.attributes?.incidents || []) {
    const i = entry.data || entry, a = i.attributes || {};
    i.id = uuid('incident', i.id);
    a.title = stand('incidenttitle', a.title, n => 'Incident ' + n);
    for (const k of ['created', 'modified', 'declared', 'detected', 'resolved']) a[k] = later(a[k], shift);
    a.fields = {};
    for (const k of Object.keys(a)) if (/commander|customer_impact_scope|notification|handle|email/.test(k)) delete a[k];
    i.relationships = undefined;
  }
  if (json.data?.attributes?.facets) json.data.attributes.facets = {};
  if (json.data) json.data.id = uuid('search', json.data.id);
  return json;
}

function sloReply(json) {
  for (const entry of json.data?.attributes?.slos || []) {
    const s = entry.data || entry, a = s.attributes || {};
    s.id = hex('slo', s.id);
    a.name = stand('sloname', a.name, n => 'SLO ' + n);
    a.description = '';
    for (const k of ['all_tags', 'tags', 'env_tags', 'service_tags', 'team_tags']) if (a[k]) a[k] = tags(a[k]);
    a.creator = {name: 'Platform Team'};
    a.monitor_ids = (a.monitor_ids || []).map(id => num('monitor', id));
    if (a.query) a.query = {numerator: 'sum:custom.good{*}.as_count()', denominator: 'sum:custom.total{*}.as_count()'};
  }
  return json;
}

function queryReply(json) {
  json.query = 'avg:custom.metric{*}';
  for (const s of json.series || []) {
    s.metric = 'custom.metric';
    s.display_name = 'custom.metric';
    s.expression = 'avg:custom.metric{*}';
    s.scope = '*';
    s.tag_set = [];
    s.pointlist = (s.pointlist || []).map(([t, v]) => [later(t, shift), v]);
    s.start = later(s.start, shift);
    s.end = later(s.end, shift);
  }
  json.from_date = later(json.from_date, shift);
  json.to_date = later(json.to_date, shift);
  return json;
}

const search = q => 'api/v1/monitor/search?query=' + encodeURIComponent(q) + '&per_page=100&page=0';
const now = Math.floor(Date.now() / 1000);
const raw = {
  monitors: await get(search('')),
  triggered: await get(search('status:(alert OR warn OR "no data")')),
  incidents: await get('api/v2/incidents/search?query=' + encodeURIComponent('state:(active OR stable)') + '&sort=-created&page[size]=25').catch(e => ({error: e.message})),
  slos: await get('api/v1/slo/search?page[size]=50&page[number]=0').catch(e => ({error: e.message})),
  metrics: await get('api/v1/metrics?from=' + (now - 86400)).catch(e => ({error: e.message})),
  query: await get('api/v1/query?from=' + (now - 3600) + '&to=' + now + '&query=' + encodeURIComponent(metric)).catch(e => ({error: e.message})),
};
// Shift every time so this moment lands 5 minutes before the tests' clock.
shift = CLOCK - 5 * 60 * 1000 - now * 1000;

mkdirSync(out, {recursive: true});
const write = (file, json) => { writeFileSync(join(out, file), JSON.stringify(json, null, 1) + '\n'); console.log('wrote tests/datadog/recorded/' + file); };
write('monitor-search.json', monitorReply(raw.monitors));
write('monitor-search-triggered.json', monitorReply(raw.triggered));
// Only integrations' own metrics: an org's custom metric names can say what it builds.
const INTEGRATION = /^(aws|azure|gcp|system|container|kubernetes|docker|trace|rum|synthetics|vercel|datadog|nginx|postgresql|redis)\./;
const metricReply = json => ({metrics: (json.metrics || []).filter(n => INTEGRATION.test(n)), from: json.from});
for (const [name, fn, file] of [['metrics', metricReply, 'metrics.json'], ['incidents', incidentReply, 'incidents-search.json'], ['slos', sloReply, 'slo-search.json'], ['query', queryReply, 'query.json']]) {
  if (raw[name].error) console.log('skipped ' + file + ': ' + raw[name].error);
  else write(file, fn(raw[name]));
}
console.log('Check the files for anything about your org before committing them.');
