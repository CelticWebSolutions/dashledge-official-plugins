// Status Wall connector. Reads public status pages, keyless, and turns each format into
// one shape the view draws. Built-in services come from CATALOG, each on a host the
// manifest declares. The user's own pages are their saved connections (auth "none"):
// Dashledge lets this connector reach only those origins, and Test checks the format.
//
// The view sends `watch` with the services its placement shows. The connector polls the
// union of what's been asked for in the last 15 minutes, about every 3 minutes per
// service (backing off on failures), and forgets the rest.

// One entry per built-in service: id, name, brand colour (identifies the service only),
// category (for the picker), status page address, format and, for some, a page ID.
const CATALOG = [
  // Developer tools and hosting
  {id: 'github', name: 'GitHub', color: '#24292f', category: 'Developer tools', url: 'https://www.githubstatus.com/', format: 'statuspage'},
  {id: 'gitlab', name: 'GitLab', color: '#fc6d26', category: 'Developer tools', url: 'https://status.gitlab.com/', format: 'statusio', page: '5b36dc6502d06804c08349f7'},
  {id: 'bitbucket', name: 'Bitbucket', color: '#2684ff', category: 'Developer tools', url: 'https://bitbucket.status.atlassian.com/', format: 'statuspage'},
  {id: 'npm', name: 'npm', color: '#cb3837', category: 'Developer tools', url: 'https://status.npmjs.org/', format: 'statuspage'},
  {id: 'docker', name: 'Docker', color: '#1d63ed', category: 'Developer tools', url: 'https://www.dockerstatus.com/', format: 'statuspage'},
  {id: 'circleci', name: 'CircleCI', color: '#161616', category: 'Developer tools', url: 'https://status.circleci.com/', format: 'statuspage'},
  {id: 'sentry', name: 'Sentry', color: '#362d59', category: 'Developer tools', url: 'https://status.sentry.io/', format: 'statuspage'},
  {id: 'postman', name: 'Postman', color: '#ff6c37', category: 'Developer tools', url: 'https://status.postman.com/', format: 'statuspage'},
  {id: 'grafana', name: 'Grafana Cloud', color: '#f46800', category: 'Developer tools', url: 'https://status.grafana.com/', format: 'statuspage'},
  {id: 'vercel', name: 'Vercel', color: '#000000', category: 'Hosting and cloud', url: 'https://www.vercel-status.com/', format: 'statuspage'},
  {id: 'netlify', name: 'Netlify', color: '#00ad9f', category: 'Hosting and cloud', url: 'https://www.netlifystatus.com/', format: 'statuspage'},
  {id: 'cloudflare', name: 'Cloudflare', color: '#f38020', category: 'Hosting and cloud', url: 'https://www.cloudflarestatus.com/', format: 'statuspage'},
  {id: 'digitalocean', name: 'DigitalOcean', color: '#0080ff', category: 'Hosting and cloud', url: 'https://status.digitalocean.com/', format: 'statuspage'},
  {id: 'heroku', name: 'Heroku', color: '#79589f', category: 'Hosting and cloud', url: 'https://status.heroku.com/', format: 'heroku'},
  {id: 'flyio', name: 'Fly.io', color: '#7b3be2', category: 'Hosting and cloud', url: 'https://status.flyio.net/', format: 'statuspage'},
  {id: 'render', name: 'Render', color: '#4351e8', category: 'Hosting and cloud', url: 'https://status.render.com/', format: 'statuspage'},
  {id: 'supabase', name: 'Supabase', color: '#3ecf8e', category: 'Hosting and cloud', url: 'https://status.supabase.com/', format: 'statuspage'},
  {id: 'mongodb', name: 'MongoDB Cloud', color: '#00a35c', category: 'Hosting and cloud', url: 'https://status.mongodb.com/', format: 'statuspage'},
  {id: 'hashicorp', name: 'HashiCorp', color: '#7b42bc', category: 'Hosting and cloud', url: 'https://status.hashicorp.com/', format: 'statuspage'},
  {id: 'gcp', name: 'Google Cloud', color: '#4285f4', category: 'Hosting and cloud', url: 'https://status.cloud.google.com/', format: 'gcp'},
  {id: 'aws', name: 'AWS', color: '#ff9900', category: 'Hosting and cloud', url: 'https://health.aws.amazon.com/', format: 'aws'},
  // AI
  {id: 'openai', name: 'OpenAI', color: '#10a37f', category: 'AI', url: 'https://status.openai.com/', format: 'statuspage'},
  {id: 'anthropic', name: 'Claude', color: '#d97757', category: 'AI', url: 'https://status.claude.com/', format: 'statuspage'},
  // Work and communication
  {id: 'slack', name: 'Slack', color: '#4a154b', category: 'Work', url: 'https://slack-status.com/', format: 'slack'},
  {id: 'jira', name: 'Jira', color: '#0052cc', category: 'Work', url: 'https://jira-software.status.atlassian.com/', format: 'statuspage'},
  {id: 'confluence', name: 'Confluence', color: '#1868db', category: 'Work', url: 'https://confluence.status.atlassian.com/', format: 'statuspage'},
  {id: 'trello', name: 'Trello', color: '#0079bf', category: 'Work', url: 'https://trello.status.atlassian.com/', format: 'statuspage'},
  {id: 'linear', name: 'Linear', color: '#5e6ad2', category: 'Work', url: 'https://linearstatus.com/', format: 'statuspage'},
  {id: 'notion', name: 'Notion', color: '#191919', category: 'Work', url: 'https://www.notion-status.com/', format: 'statuspage'},
  {id: 'figma', name: 'Figma', color: '#a259ff', category: 'Work', url: 'https://status.figma.com/', format: 'statuspage'},
  {id: 'zoom', name: 'Zoom', color: '#0b5cff', category: 'Work', url: 'https://www.zoomstatus.com/', format: 'statuspage'},
  {id: 'dropbox', name: 'Dropbox', color: '#0061fe', category: 'Work', url: 'https://status.dropbox.com/', format: 'statuspage'},
  {id: 'box', name: 'Box', color: '#0061d5', category: 'Work', url: 'https://status.box.com/', format: 'statuspage'},
  {id: '1password', name: '1Password', color: '#0572ec', category: 'Work', url: 'https://status.1password.com/', format: 'statuspage'},
  {id: 'tailscale', name: 'Tailscale', color: '#242424', category: 'Work', url: 'https://status.tailscale.com/', format: 'statuspage'},
  {id: 'discord', name: 'Discord', color: '#5865f2', category: 'Communication', url: 'https://discordstatus.com/', format: 'statuspage'},
  {id: 'twilio', name: 'Twilio', color: '#f22f46', category: 'Communication', url: 'https://status.twilio.com/', format: 'statuspage'},
  {id: 'reddit', name: 'Reddit', color: '#ff4500', category: 'Communication', url: 'https://www.redditstatus.com/', format: 'statuspage'},
  {id: 'shopify', name: 'Shopify', color: '#5e8e3e', category: 'Commerce', url: 'https://www.shopifystatus.com/', format: 'statuspage'},
];
const BY_ID = new Map(CATALOG.map(service => [service.id, service]));
const STATUSIO_API = 'https://api.status.io/1.0/status/';

const POLL = 3 * 60 * 1000;          // a service's normal refresh
const BACKOFF_MAX = 15 * 60 * 1000;  // the longest wait after failures
const FORGET = 15 * 60 * 1000;       // stop polling a service nobody asked about since
const TICK = 20 * 1000;              // how often due services are checked
const BATCH = 6;                     // services fetched at once
const MAX_COMPONENTS = 160;          // components kept per service, problems first
const MAX_TEXT = 600;                // characters kept of an update's message
const MAX_ITEMS = 8;                 // incidents or maintenance windows kept per service

// Statuses, mildest first. Every format maps onto these.
const LEVEL = {operational: 0, maintenance: 1, degraded: 2, partial: 3, major: 4};
const worst = list => list.filter(s => s in LEVEL).reduce((a, b) => (LEVEL[b] > LEVEL[a] ? b : a), 'operational');

const clip = (text, limit = MAX_TEXT) => {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > limit ? s.slice(0, limit - 1).trimEnd() + '…' : s;
};
const iso = value => {
  if (value == null || value === '') return null;
  const n = typeof value === 'number' ? (value < 1e12 ? value * 1000 : value) : /^\d+$/.test(String(value)) ? Number(value) * 1000 : Date.parse(value);
  return Number.isFinite(n) ? new Date(n).toISOString() : null;
};
// Markdown and a little HTML out of status messages: they show as plain text.
const plain = text => clip(String(text ?? '').replace(/<[^>]*>/g, ' ').replace(/[#*_`>]+/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1'));

// --- Formats -----------------------------------------------------------------------
// Each reader turns one reply into {name, status, description, incidents, maintenance,
// groups}. `status` is worst of everything the page reports.

const SP_COMPONENT = {operational: 'operational', degraded_performance: 'degraded', partial_outage: 'partial', major_outage: 'major', under_maintenance: 'maintenance'};
const SP_INDICATOR = {none: 'operational', minor: 'degraded', major: 'partial', critical: 'major', maintenance: 'maintenance'};

// Groups of components, problems first within the kept budget. `list` is
// [{name, status, group}] in the page's order; group null is "no group".
function grouped(list) {
  const ranked = list.map((c, i) => ({...c, i}));
  const keep = new Set([...ranked].sort((a, b) => LEVEL[b.status] - LEVEL[a.status] || a.i - b.i).slice(0, MAX_COMPONENTS).map(c => c.i));
  const groups = new Map();
  for (const c of ranked) {
    const key = c.group || '';
    if (!groups.has(key)) groups.set(key, {name: c.group || null, status: 'operational', total: 0, affected: 0, components: []});
    const g = groups.get(key);
    g.total++;
    if (c.status !== 'operational') g.affected++;
    g.status = worst([g.status, c.status]);
    if (keep.has(c.i)) g.components.push({name: clip(c.name, 120), status: c.status});
  }
  return [...groups.values()];
}
const counts = groups => ({total: groups.reduce((n, g) => n + g.total, 0), affected: groups.reduce((n, g) => n + g.affected, 0)});

function readStatuspage(json) {
  const components = Array.isArray(json.components) ? json.components : [];
  const groupName = new Map(components.filter(c => c.group).map(c => [c.id, c.name]));
  const list = components.filter(c => !c.group).map(c => ({
    name: c.name, status: SP_COMPONENT[c.status] || 'operational', group: groupName.get(c.group_id) || null,
  }));
  const names = new Map(components.map(c => [c.id, c.name]));
  const affected = item => (item.components || []).map(c => names.get(c.id) || c.name).filter(Boolean).slice(0, 12);
  const latest = item => (item.incident_updates || [])[0] || {};
  const incidents = (json.incidents || []).filter(i => !['resolved', 'postmortem', 'completed'].includes(i.status)).map(i => ({
    id: String(i.id), name: clip(i.name, 200), status: i.status || '', impact: SP_INDICATOR[i.impact] || 'degraded',
    startedAt: iso(i.started_at || i.created_at), updatedAt: iso(latest(i).display_at || i.updated_at),
    message: plain(latest(i).body), components: affected(i), url: i.shortlink || '',
  }));
  const maintenance = (json.scheduled_maintenances || []).filter(m => ['scheduled', 'in_progress', 'verifying'].includes(m.status)).map(m => ({
    id: String(m.id), name: clip(m.name, 200), status: m.status === 'scheduled' ? 'scheduled' : 'in_progress',
    startsAt: iso(m.scheduled_for), endsAt: iso(m.scheduled_until), message: plain(latest(m).body), components: affected(m),
  }));
  const groups = grouped(list);
  const indicator = SP_INDICATOR[json.status?.indicator] || 'operational';
  const inProgress = maintenance.some(m => m.status === 'in_progress') ? 'maintenance' : 'operational';
  return {
    name: json.page?.name || '', groups, incidents, maintenance,
    status: worst([indicator, inProgress, ...incidents.map(i => i.impact), ...groups.map(g => g.status)]),
    description: clip(json.status?.description || '', 120),
  };
}

// incident.io's public page data (`/proxy/<host>`): components, groups, ongoing incidents
// and maintenance. Its Statuspage-style summary.json leaves incidents out.
const IO_STATUS = {operational: 'operational', degraded_performance: 'degraded', partial_outage: 'partial', full_outage: 'major', under_maintenance: 'maintenance'};
function readIncidentIo(json) {
  const s = json.summary || {};
  const names = new Map((s.components || []).map(c => [c.id, c.name]));
  const current = new Map((s.affected_components || []).map(c => [c.component_id, IO_STATUS[c.status] || 'degraded']));
  const list = [];
  const add = (id, name, group) => list.push({name: name || names.get(id) || '', status: current.get(id) || 'operational', group});
  for (const item of s.structure?.items || []) {
    if (item.group && !item.group.hidden) for (const c of item.group.components || []) { if (!c.hidden) add(c.component_id, c.name, item.group.name); }
    else if (item.component && !item.component.hidden) add(item.component.component_id, item.component.name, null);
  }
  if (!list.length) for (const c of s.components || []) add(c.id, c.name, null);
  const update = item => (item.updates || [])[0] || {};
  const componentsOf = item => (item.affected_components || item.component_impacts || []).map(c => names.get(c.component_id) || c.name).filter(Boolean);
  const impactOf = item => IO_STATUS[item.current_worst_impact] || worst((item.affected_components || item.component_impacts || []).map(c => IO_STATUS[c.status])) || 'degraded';
  const incidents = (s.ongoing_incidents || []).map(i => ({
    id: String(i.id), name: clip(i.name, 200), status: i.status || '', impact: impactOf(i) === 'operational' ? 'degraded' : impactOf(i),
    startedAt: iso(i.published_at || i.started_at), updatedAt: iso(update(i).published_at || i.last_update_at),
    message: plain(update(i).message_string || i.last_update_message), components: [...new Set(componentsOf(i))].slice(0, 12), url: '',
  }));
  const window = m => (m.component_impacts || m.status_summaries || [])[0] || {};
  const maintenance = (s.scheduled_maintenances || []).filter(m => m.status !== 'maintenance_complete').map(m => ({
    id: String(m.id), name: clip(m.name, 200), status: m.status === 'maintenance_in_progress' ? 'in_progress' : 'scheduled',
    startsAt: iso(window(m).start_at || m.starts_at), endsAt: iso(window(m).end_at || m.ends_at),
    message: plain(update(m).message_string), components: [...new Set(componentsOf(m))].slice(0, 12),
  }));
  const groups = grouped(list);
  const inProgress = maintenance.some(m => m.status === 'in_progress') ? 'maintenance' : 'operational';
  return {name: s.name || '', groups, incidents, maintenance, description: '',
    status: worst([inProgress, ...incidents.map(i => i.impact), ...groups.map(g => g.status)])};
}

const INSTATUS = {OPERATIONAL: 'operational', UNDERMAINTENANCE: 'maintenance', DEGRADEDPERFORMANCE: 'degraded', PARTIALOUTAGE: 'partial', MAJOROUTAGE: 'major'};
function readInstatus(summary, components) {
  const list = (components?.components || []).map(c => ({name: c.name, status: INSTATUS[c.status] || 'operational', group: c.group?.name || null}));
  const incidents = (summary.activeIncidents || []).filter(i => i.status !== 'RESOLVED').map(i => ({
    id: String(i.id), name: clip(i.name, 200), status: String(i.status || '').toLowerCase(), impact: INSTATUS[i.impact] || 'degraded',
    startedAt: iso(i.started), updatedAt: iso(i.lastUpdate?.createdAt || i.updatedAt), message: plain(i.lastUpdate?.message), components: [], url: i.url || '',
  }));
  const maintenance = (summary.activeMaintenances || []).filter(m => m.status !== 'COMPLETED').map(m => ({
    id: String(m.id), name: clip(m.name, 200), status: m.status === 'INPROGRESS' ? 'in_progress' : 'scheduled',
    startsAt: iso(m.start), endsAt: iso(m.end || (m.start && m.duration ? Date.parse(m.start) + m.duration * 60000 : null)), message: '', components: [],
  }));
  const groups = grouped(list);
  const page = {UP: 'operational', HASISSUES: 'degraded', UNDERMAINTENANCE: 'maintenance'}[summary.page?.status] || 'operational';
  return {name: summary.page?.name || '', groups, incidents, maintenance, description: '',
    status: worst([page, ...incidents.map(i => i.impact), ...groups.map(g => g.status), ...maintenance.filter(m => m.status === 'in_progress').map(() => 'maintenance')])};
}

const BETTER = {operational: 'operational', maintenance: 'maintenance', degraded: 'degraded', downtime: 'major'};
function readBetterStack(json) {
  const included = json.included || [];
  const of = type => included.filter(x => x.type === type);
  const sections = new Map(of('status_page_section').map(s => [String(s.id), String(s.attributes?.name || '').trim() || null]));
  const resources = of('status_page_resource').sort((a, b) => (a.attributes?.position ?? 0) - (b.attributes?.position ?? 0));
  const names = new Map(resources.map(r => [String(r.id), r.attributes?.public_name]));
  const list = resources.map(r => ({name: r.attributes?.public_name || '', status: BETTER[r.attributes?.status] || 'operational',
    group: sections.get(String(r.attributes?.status_page_section_id)) || null}));
  const updates = new Map(of('status_update').map(u => [String(u.id), u.attributes || {}]));
  const latest = report => (report.relationships?.status_updates?.data || []).map(d => updates.get(String(d.id))).filter(Boolean)
    .sort((a, b) => Date.parse(b.published_at) - Date.parse(a.published_at))[0] || {};
  const open = of('status_report').filter(r => r.attributes?.aggregate_state && r.attributes.aggregate_state !== 'resolved');
  const affected = r => (r.attributes.affected_resources || []).map(a => names.get(String(a.status_page_resource_id))).filter(Boolean).slice(0, 12);
  const incidents = open.filter(r => r.attributes.report_type !== 'maintenance').map(r => ({
    id: String(r.id), name: clip(r.attributes.title, 200), status: '', impact: BETTER[r.attributes.aggregate_state] || 'degraded',
    startedAt: iso(r.attributes.starts_at), updatedAt: iso(latest(r).published_at), message: plain(latest(r).message), components: affected(r), url: '',
  }));
  const maintenance = open.filter(r => r.attributes.report_type === 'maintenance').map(r => ({
    id: String(r.id), name: clip(r.attributes.title, 200),
    status: Date.parse(r.attributes.starts_at) > Date.now() ? 'scheduled' : 'in_progress',
    startsAt: iso(r.attributes.starts_at), endsAt: iso(r.attributes.ends_at), message: plain(latest(r).message), components: affected(r),
  }));
  const groups = grouped(list);
  const page = BETTER[json.data?.attributes?.aggregate_state] || 'operational';
  return {name: String(json.data?.attributes?.company_name || '').trim(), groups, incidents, maintenance, description: '',
    status: worst([page, ...incidents.map(i => i.impact), ...groups.map(g => g.status)])};
}

// status.io codes: 100 operational, 200 planned maintenance, 300 degraded, 400 partial
// disruption, 500 service disruption, 600 security event.
const STATUSIO = code => ({100: 'operational', 200: 'maintenance', 300: 'degraded', 400: 'partial', 500: 'major', 600: 'major'})[Math.floor(Number(code) / 100) * 100] || 'operational';
function readStatusIo(json) {
  const r = json.result || {};
  const list = (r.status || []).map(c => ({name: c.name, status: STATUSIO(c.status_code), group: null}));
  const latest = item => (item.messages || [])[0] || {};
  const incidents = (r.incidents || []).map(i => ({
    id: String(i._id || i.id || i.name), name: clip(i.name, 200), status: '', impact: STATUSIO(latest(i).status || 300),
    startedAt: iso(i.datetime_open), updatedAt: iso(latest(i).datetime), message: plain(latest(i).details), components: [], url: '',
  }));
  const maint = (state, items) => (items || []).map(m => ({
    id: String(m._id || m.id || m.name), name: clip(m.name, 200), status: state,
    startsAt: iso(m.datetime_planned_start), endsAt: iso(m.datetime_planned_end), message: plain(latest(m).details), components: [],
  }));
  const maintenance = [...maint('in_progress', r.maintenance?.active), ...maint('scheduled', r.maintenance?.upcoming)];
  const groups = grouped(list);
  return {name: '', groups, incidents, maintenance, description: clip(r.status_overall?.status || '', 120),
    status: worst([STATUSIO(r.status_overall?.status_code), ...incidents.map(i => i.impact), ...groups.map(g => g.status)])};
}

// Slack's own status API: an incident, outage or notice per active item.
function readSlack(json) {
  const items = (json.active_incidents || []).filter(i => i.status !== 'resolved');
  const impact = type => ({outage: 'major', incident: 'partial', notice: 'degraded'})[type] || 'degraded';
  const note = i => (i.notes || []).slice().sort((a, b) => Date.parse(b.date_created) - Date.parse(a.date_created))[0] || {};
  const all = items.map(i => ({
    id: String(i.id), name: clip(i.title, 200), status: i.status || '', impact: i.type === 'maintenance' ? 'maintenance' : impact(i.type),
    startedAt: iso(i.date_created), updatedAt: iso(note(i).date_created || i.date_updated), message: plain(note(i).body),
    components: (i.services || []).slice(0, 12).map(String), url: i.url || '',
  }));
  const incidents = all.filter(i => i.impact !== 'maintenance');
  const maintenance = all.filter(i => i.impact === 'maintenance').map(i => ({id: i.id, name: i.name, status: 'in_progress',
    startsAt: i.startedAt, endsAt: null, message: i.message, components: i.components}));
  const services = new Map();
  for (const i of all) for (const name of i.components) services.set(name, worst([services.get(name) || 'operational', i.impact]));
  const groups = services.size ? grouped([...services].map(([name, status]) => ({name, status, group: null}))) : [];
  return {name: 'Slack', groups, incidents, maintenance, description: '',
    status: worst([json.status === 'ok' ? 'operational' : 'degraded', ...all.map(i => i.impact)])};
}

// Heroku's own status API: green, yellow or red per system.
function readHeroku(json) {
  const color = {green: 'operational', yellow: 'degraded', red: 'major', blue: 'maintenance'};
  const list = (json.status || []).map(s => ({name: s.system, status: color[s.status] || 'operational', group: null}));
  const update = i => (i.updates || [])[0] || {};
  const incidents = (json.incidents || []).filter(i => !i.resolved).map(i => ({
    id: String(i.id), name: clip(i.title, 200), status: update(i).update_type || '',
    impact: worst((i.systems || []).map(s => color[s.status])) === 'operational' ? 'degraded' : worst((i.systems || []).map(s => color[s.status])),
    startedAt: iso(i.created_at), updatedAt: iso(update(i).updated_at || i.updated_at), message: plain(update(i).contents),
    components: (i.systems || []).map(s => s.name), url: i.full_url || '',
  }));
  // Heroku leaves finished windows listed as upcoming: skip those whose last update closed
  // them, and any announced more than a month ago.
  const open = m => !m.resolved && !['resolved', 'completed'].includes(update(m).update_type)
    && !(Date.now() - Date.parse(m.created_at) > 30 * 864e5);
  const maintenance = (json.scheduled || []).filter(open).map(m => ({
    id: String(m.id), name: clip(m.title, 200), status: m.state === 'upcoming' ? 'scheduled' : 'in_progress',
    startsAt: iso(m.starts_at || m.created_at), endsAt: iso(m.ends_at), message: plain(update(m).contents), components: (m.systems || []).map(s => s.name),
  }));
  const groups = grouped(list);
  return {name: 'Heroku', groups, incidents, maintenance, description: '',
    status: worst([...incidents.map(i => i.impact), ...groups.map(g => g.status)])};
}

// Google Cloud's incidents feed: the ones without an end are open.
function readGcp(json, now) {
  const open = (Array.isArray(json) ? json : []).filter(i => !i.end && Date.parse(i.begin) <= now);
  const impact = i => i.status_impact === 'SERVICE_OUTAGE' ? (i.severity === 'high' ? 'major' : 'partial')
    : i.status_impact === 'SERVICE_DISRUPTION' ? (i.severity === 'high' ? 'partial' : 'degraded') : 'degraded';
  const incidents = open.map(i => ({
    id: String(i.id), name: clip(i.external_desc, 200), status: '', impact: impact(i),
    startedAt: iso(i.begin), updatedAt: iso(i.most_recent_update?.when || i.modified), message: plain(i.most_recent_update?.text),
    components: (i.affected_products || []).map(p => p.title).slice(0, 12), url: i.uri ? 'https://status.cloud.google.com/' + i.uri : '',
  }));
  const products = new Map();
  for (const i of incidents) for (const name of i.components) products.set(name, worst([products.get(name) || 'operational', i.impact]));
  const groups = products.size ? grouped([...products].map(([name, status]) => ({name, status, group: null}))) : [];
  return {name: 'Google Cloud', groups, incidents, maintenance: [], description: '', status: worst(incidents.map(i => i.impact))};
}

// AWS Health's public events. Status 1 is informational, 2 degraded, 3 disrupted; 0 resolved.
function readAws(list) {
  const level = code => ({1: 'degraded', 2: 'partial', 3: 'major'})[Number(code)] || 'operational';
  const open = (Array.isArray(list) ? list : []).filter(e => Number(e.status) > 0);
  const latest = e => (e.event_log || []).slice().sort((a, b) => b.timestamp - a.timestamp)[0] || {};
  const incidents = open.map(e => ({
    id: String(e.arn || e.service + e.date), name: clip([e.service_name + (e.region_name ? ' in ' + e.region_name : ''), e.summary].filter(Boolean).join(': '), 200), status: '',
    impact: level(e.status), startedAt: iso(e.date), updatedAt: iso(latest(e).timestamp), message: plain(latest(e).message),
    components: [...new Set(Object.values(e.impacted_services || {}).map(s => s.service_name))].slice(0, 12),
    region: e.region_name || '', url: '',
  }));
  const regions = new Map();
  for (const i of incidents) regions.set(i.region || 'Global', worst([regions.get(i.region || 'Global') || 'operational', i.impact]));
  const groups = regions.size ? grouped([...regions].map(([name, status]) => ({name, status, group: null}))) : [];
  return {name: 'AWS', groups, incidents, maintenance: [], description: '', status: worst(incidents.map(i => i.impact))};
}

// --- Fetching ----------------------------------------------------------------------

class Failure extends Error {
  constructor(kind, message) { super(message); this.kind = kind; }
}
async function get(url, init) {
  let r;
  try { r = await fetch(url, init); } catch (error) {
    throw new Failure('unreachable', /not a connector host|declared/i.test(String(error?.message)) ? 'Dashledge refused this address.' : 'Couldn’t reach the status page.');
  }
  if (!r.ok) throw new Failure(r.status === 404 ? 'format' : 'unreachable', 'The status page answered HTTP ' + r.status + '.');
  return r;
}
async function getJson(url, init) {
  const r = await get(url, init);
  try { return await r.json(); } catch { throw new Failure('format', 'The status page didn’t answer with status data.'); }
}
// AWS answers UTF-16. Decode it by hand: the connector has no TextDecoder.
async function getUtf16Json(url) {
  const r = await get(url);
  const bytes = new Uint8Array(await r.arrayBuffer());
  let text;
  const be = bytes[0] === 0xfe && bytes[1] === 0xff, le = bytes[0] === 0xff && bytes[1] === 0xfe;
  if (be || le || (bytes.length > 1 && (bytes[0] === 0 || bytes[1] === 0))) {
    const bigEndian = be || (!le && bytes[0] === 0);
    const units = [];
    let out = '';
    for (let i = be || le ? 2 : 0; i + 1 < bytes.length; i += 2) {
      units.push(bigEndian ? (bytes[i] << 8) | bytes[i + 1] : (bytes[i + 1] << 8) | bytes[i]);
      if (units.length >= 8192) { out += String.fromCharCode.apply(null, units); units.length = 0; }
    }
    text = out + String.fromCharCode.apply(null, units);
  } else text = await r.text();
  try { return JSON.parse(text); } catch { throw new Failure('format', 'The status page didn’t answer with status data.'); }
}

const HOSTED_STATUSPAGE = /^https:\/\/[^/]+\/$/;
// A Statuspage-style summary without incidents is incident.io's: read its page data.
async function statuspage(base) {
  const json = await getJson(base + 'api/v2/summary.json');
  if (!json || typeof json !== 'object' || !json.status) throw new Failure('format', 'Not a Statuspage summary.');
  if (Array.isArray(json.incidents)) return {format: 'statuspage', ...readStatuspage(json)};
  const host = base.replace(/^https?:\/\//, '').replace(/\/$/, '');
  if (!HOSTED_STATUSPAGE.test(base) || /[/?#]/.test(host)) return {format: 'statuspage', ...readStatuspage(json)};
  try {
    const page = await getJson(base + 'proxy/' + host);
    if (page?.summary) return {format: 'incidentio', ...readIncidentIo(page)};
  } catch {}
  return {format: 'statuspage', ...readStatuspage(json)};
}
async function instatus(base) {
  const summary = await getJson(base + 'summary.json');
  if (!summary?.page || !Array.isArray(summary.activeIncidents)) throw new Failure('format', 'Not an Instatus summary.');
  let components = null;
  try { components = await getJson(base + 'v2/components.json'); } catch {}
  return {format: 'instatus', ...readInstatus(summary, components)};
}
async function betterstack(base) {
  const json = await getJson(base + 'index.json');
  if (json?.data?.type !== 'status_page') throw new Failure('format', 'Not a Better Stack status page.');
  return {format: 'betterstack', ...readBetterStack(json)};
}
const DETECT = {statuspage, instatus, betterstack};
const ORDER = ['statuspage', 'instatus', 'betterstack'];

// Read one built-in service.
async function readCatalog(service, now) {
  switch (service.format) {
    case 'statuspage': return statuspage(service.url);
    case 'statusio': return {format: 'statusio', ...readStatusIo(await getJson(STATUSIO_API + service.page))};
    case 'slack': return {format: 'slack', ...readSlack(await getJson(service.url + 'api/v2.0.0/current'))};
    case 'heroku': return {format: 'heroku', ...readHeroku(await getJson(service.url + 'api/v4/current-status'))};
    case 'gcp': return {format: 'gcp', ...readGcp(await getJson(service.url + 'incidents.json'), now)};
    case 'aws': return {format: 'aws', ...readAws(await getUtf16Json(service.url + 'public/currentevents'))};
    default: throw new Failure('format', 'Unknown format.');
  }
}

// Read one of the user's pages: the format it was last read in, else the type the user
// chose, else every known format in turn.
async function readCustom(page) {
  const tried = [...new Set([known.get(page.id), page.type, ...ORDER].filter(f => DETECT[f]))];
  let last = null;
  for (const format of tried) {
    try {
      const result = await DETECT[format](page.address);
      known.set(page.id, format === 'statuspage' && result.format === 'incidentio' ? 'statuspage' : format);
      return result;
    } catch (error) {
      last = error;
      if (error.kind === 'unreachable') break;
    }
  }
  throw last?.kind === 'format' ? new Failure('format', 'This page isn’t in a format Status Wall reads: Atlassian Statuspage, incident.io, Instatus or Better Stack.') : last;
}

// --- State ---------------------------------------------------------------------------

const pageId = address => 'page:' + String(address).replace(/^https?:\/\//, '').replace(/\/+$/, '').toLowerCase();
const pages = () => (dashledge.connections || []).filter(c => c && c.address).map(c => ({
  id: pageId(c.address), address: c.address.endsWith('/') ? c.address : c.address + '/', name: c.name || '', type: c.type || '',
}));
const known = new Map(Object.entries(dashledge.storage.get('formats') || {}));
const entries = new Map();   // id → {status data…, checkedAt, error, failures}
const asked = new Map();     // id → when a view last asked for it
const due = new Map();       // id → when to read it next
const reading = new Set();

// What a view needs about each service, so it can name and colour the ones it shows.
function catalog() {
  return [
    ...CATALOG.map(({id, name, color, category, url}) => ({id, name, color, category, url})),
    ...pages().map(p => ({id: p.id, name: p.name || entries.get(p.id)?.name || p.id.slice(5), color: '', category: 'Your status pages', url: p.address, own: true})),
  ];
}

function restore() {
  const saved = dashledge.storage.get('entries') || {};
  for (const [id, entry] of Object.entries(saved)) entries.set(id, entry);
  const watched = dashledge.storage.get('asked') || {};
  for (const [id, at] of Object.entries(watched)) asked.set(id, at);
}

let saveTimer = null;
function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    // Keep the last good reading of each watched service, smallest first if space runs short.
    const keep = {};
    for (const [id, e] of entries) if (asked.has(id) && e.checkedAt) keep[id] = {...e, groups: e.groups.map(g => ({...g, components: g.components.filter(c => c.status !== 'operational').slice(0, 20)}))};
    try {
      dashledge.storage.set('entries', keep);
    } catch {
      for (const id of Object.keys(keep)) keep[id] = {...keep[id], groups: [], incidents: keep[id].incidents.slice(0, 2), maintenance: keep[id].maintenance.slice(0, 2)};
      try { dashledge.storage.set('entries', keep); } catch {}
    }
    try { dashledge.storage.set('asked', Object.fromEntries(asked)); } catch {}
    try { dashledge.storage.set('formats', Object.fromEntries(known)); } catch {}
  }, 5000);
}

let emitTimer = null;
function emitSoon() {
  if (emitTimer) return;
  emitTimer = setTimeout(() => {
    emitTimer = null;
    const services = {};
    for (const [id, e] of entries) if (asked.has(id)) services[id] = e;
    dashledge.emit({catalog: catalog(), services, at: new Date().toISOString()});
  }, 50);
}

async function refresh(id) {
  if (reading.has(id)) return;
  const service = BY_ID.get(id), page = service ? null : pages().find(p => p.id === id);
  if (!service && !page) { entries.delete(id); return; }
  reading.add(id);
  const now = Date.now(), before = entries.get(id);
  try {
    const result = service ? await readCatalog(service, now) : await readCustom(page);
    const groups = result.groups || [];
    entries.set(id, {
      id, name: service?.name || page.name || result.name || id.slice(5), format: result.format,
      url: service?.url || page.address, status: result.status, description: result.description || '',
      incidents: result.incidents.slice(0, MAX_ITEMS), maintenance: result.maintenance
        .sort((a, b) => Date.parse(a.startsAt || 0) - Date.parse(b.startsAt || 0)).slice(0, MAX_ITEMS),
      groups, components: counts(groups), checkedAt: new Date(now).toISOString(), error: null, failures: 0,
    });
    due.set(id, now + POLL);
  } catch (error) {
    const failures = (before?.failures || 0) + 1;
    const failure = {kind: error.kind || 'unreachable', message: error.kind ? error.message : 'Couldn’t read the status page.'};
    // Keep the last good reading beside the error, so the view can show it as stale.
    entries.set(id, before?.checkedAt ? {...before, error: failure, failures} : {
      id, name: service?.name || page?.name || id.slice(5), url: service?.url || page?.address, status: 'unknown', format: '',
      description: '', incidents: [], maintenance: [], groups: [], components: {total: 0, affected: 0}, checkedAt: null, error: failure, failures,
    });
    due.set(id, now + Math.min(BACKOFF_MAX, POLL * 2 ** failures));
  } finally {
    reading.delete(id);
  }
  emitSoon();
  save();
}

// Read what's due, a few at a time, and forget what nobody has asked about lately.
let running = false;
async function tick() {
  if (running) return;
  running = true;
  try {
    const now = Date.now();
    let forgot = false;
    for (const [id, at] of asked) if (now - at > FORGET) { asked.delete(id); due.delete(id); entries.delete(id); forgot = true; }
    if (forgot) { emitSoon(); save(); }
    const ready = [...asked.keys()].filter(id => (due.get(id) ?? 0) <= now);
    for (let i = 0; i < ready.length; i += BATCH) await Promise.all(ready.slice(i, i + BATCH).map(refresh));
  } finally {
    running = false;
  }
}

// The view asks for the services its placement shows. `refresh` reads them now.
dashledge.onCommand('watch', async ({services, refresh: now} = {}) => {
  const valid = new Set([...BY_ID.keys(), ...pages().map(p => p.id)]);
  const ids = (Array.isArray(services) ? services : []).map(String).filter(id => valid.has(id)).slice(0, 64);
  const time = Date.now();
  for (const id of ids) {
    const fresh = !asked.has(id);
    asked.set(id, time);
    if (fresh || now) due.set(id, 0);
  }
  emitSoon();
  await tick();
  return {ok: true, services: ids};
});

restore();
emitSoon();
setInterval(tick, TICK);
tick();
