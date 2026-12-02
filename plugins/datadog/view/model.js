// Datadog view model: pure functions, no DOM, so tests can load them with loadViewScript.
// The view draws what these return.
(function (root) {
  const LOOKS = ['console', 'hexmap'];
  const SHOW = ['incidents', 'slos', 'metric'];
  // How old a section may get before the view calls it stale, per its refresh interval.
  const MAX_AGE = {monitors: 3 * 60 * 1000, incidents: 5 * 60 * 1000, slos: 20 * 60 * 1000, metric: 5 * 60 * 1000};
  // Most severe first: how Datadog orders a triggered list.
  const ORDER = {alert: 0, warn: 1, nodata: 2, unknown: 3, ignored: 4, skipped: 5, ok: 6};
  const LABEL = {alert: 'Alert', warn: 'Warn', nodata: 'No Data', ok: 'OK', unknown: 'Unknown', ignored: 'Ignored', skipped: 'Skipped'};

  const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

  // Metrics people graph most, with a plain name and how to aggregate them. `sum` ones are
  // counts, graphed with .as_count(); `avg` ones are gauges. Offered first when the org has them.
  const RECIPES = [
    ['system.cpu.user', 'CPU user', 'avg'], ['system.load.1', 'Load', 'avg'], ['system.mem.pct_usable', 'Memory usable', 'avg'],
    ['system.disk.in_use', 'Disk in use', 'avg'], ['system.net.bytes_rcvd', 'Network in', 'avg'],
    ['container.cpu.usage', 'Container CPU', 'avg'], ['kubernetes.cpu.usage.total', 'Kubernetes CPU', 'avg'], ['kubernetes.memory.usage', 'Kubernetes memory', 'avg'],
    ['trace.http.request.hits', 'APM requests', 'sum'], ['trace.http.request.errors', 'APM errors', 'sum'], ['trace.http.request', 'APM latency', 'avg'],
    ['aws.applicationelb.request_count', 'Load balancer requests', 'sum'], ['aws.applicationelb.httpcode_target_5xx', 'Load balancer 5xx', 'sum'],
    ['aws.applicationelb.target_response_time.average', 'Load balancer response time', 'avg'],
    ['aws.lambda.invocations', 'Lambda invocations', 'sum'], ['aws.lambda.errors', 'Lambda errors', 'sum'], ['aws.lambda.duration', 'Lambda duration', 'avg'],
    ['aws.lambda.throttles', 'Lambda throttles', 'sum'], ['aws.ecs.cpuutilization', 'ECS CPU', 'avg'], ['aws.ecs.memory_utilization', 'ECS memory', 'avg'],
    ['aws.apigateway.count', 'API Gateway requests', 'sum'], ['aws.apigateway.latency', 'API Gateway latency', 'avg'], ['aws.apigateway.5xxerror', 'API Gateway 5xx', 'sum'],
    ['aws.sqs.approximate_number_of_messages_visible', 'SQS backlog', 'avg'], ['aws.sqs.approximate_age_of_oldest_message', 'SQS oldest message', 'avg'],
    ['aws.rds.cpuutilization', 'RDS CPU', 'avg'], ['aws.rds.database_connections', 'RDS connections', 'avg'],
    ['aws.dynamodb.consumed_read_capacity_units', 'DynamoDB reads', 'sum'], ['aws.dynamodb.consumed_write_capacity_units', 'DynamoDB writes', 'sum'],
    ['aws.ec2.cpuutilization', 'EC2 CPU', 'avg'], ['aws.cloudfront.requests', 'CloudFront requests', 'sum'], ['aws.cloudfront.5xx_error_rate', 'CloudFront 5xx rate', 'avg'],
    ['gcp.cloudsql.database.cpu.utilization', 'Cloud SQL CPU', 'avg'], ['azure.vm.percentage_cpu', 'Azure VM CPU', 'avg'],
    ['vercel.functions.invocations', 'Vercel invocations', 'sum'], ['vercel.functions.errors', 'Vercel errors', 'sum'], ['vercel.functions.duration', 'Vercel duration', 'avg'],
    ['rum.measure.session', 'RUM sessions', 'sum'], ['rum.measure.error', 'RUM errors', 'sum'],
    ['synthetics.browser.step.duration', 'Synthetic step time', 'avg'], ['synthetics.http.response.time', 'Synthetic response time', 'avg'],
    ['nginx.net.request_per_s', 'Nginx requests', 'avg'], ['postgresql.connections', 'Postgres connections', 'avg'], ['redis.net.clients', 'Redis clients', 'avg'],
    ['datadog.estimated_usage.hosts', 'Billable hosts', 'avg'], ['datadog.estimated_usage.logs.ingested_events', 'Logs ingested', 'sum'],
    ['datadog.apis.rate_limit.usage.per_org_pct', 'Datadog API quota', 'avg'],
  ];
  const RECIPE = new Map(RECIPES.map(([metric, label, agg]) => [metric, {label, agg}]));
  // Variants of a metric that would crowd the list: percentiles, statistics and breakdowns.
  const VARIANT = /\.(p50|p75|p90|p95|p99|maximum|minimum|samplecount|sum|average|avg|max|min|median|count|distrib|by_tag|by_http_status|95percentile)$|_by_(host|tag)$/;
  const COUNTISH = /(\.|_)(count|hits|errors?|invocations|requests?|events|throttles|failures|5xx\w*|4xx\w*)$/;
  // The query for a metric picked from the list, narrowed by the placement's tags.
  function metricQuery(name, tags) {
    const scope = (typeof tags === 'string' && tags.replace(/[{}\s]+/g, '').replace(/[^A-Za-z0-9_.:\/,!*-]/g, '')) || '*';
    const agg = RECIPE.get(name)?.agg || (COUNTISH.test(name) ? 'sum' : 'avg');
    return agg + ':' + name + '{' + scope + '}' + (agg === 'sum' ? '.as_count()' : '');
  }
  // A plain name for a metric: its recipe's, else its last parts made readable.
  function metricLabel(name) {
    if (RECIPE.has(name)) return RECIPE.get(name).label;
    const parts = String(name).split('.');
    const words = parts.slice(-2).join(' ').replace(/_/g, ' ');
    return (words.charAt(0).toUpperCase() + words.slice(1)).slice(0, 64);
  }
  // The org's metrics as setting options: the known ones first, then the rest without their
  // variants, alphabetically, up to Dashledge's 64 (always keeping the ones already picked).
  function metricOffers(names, picked = []) {
    const have = new Set(Array.isArray(names) ? names : []);
    const out = [], seen = new Set();
    const add = (value, detail) => { if (out.length < 64 && !seen.has(value)) { seen.add(value); out.push({value, label: metricLabel(value), detail}); } };
    for (const [metric] of RECIPES) if (have.has(metric)) add(metric, metric);
    for (const n of Array.isArray(picked) ? picked : []) {
      if (typeof n === 'string' && /^[A-Za-z0-9_.]{1,128}$/.test(n)) add(n, have.has(n) ? n : n + ' · not reported in the last day');
    }
    for (const n of [...have].filter(n => !RECIPE.has(n) && !VARIANT.test(n)).sort()) add(n, n);
    return out;
  }
  // The graphs a placement shows: its picked metrics, then its custom query. Eight at most.
  function metricList(prefs, available = []) {
    // Every metric picked: the first eight the list offers, so the common ones.
    const names = prefs.metrics.includes('*') ? metricOffers(available, []).slice(0, 8).map(o => o.value) : prefs.metrics;
    const list = names.map(name => ({query: metricQuery(name, prefs.metricTags), label: metricLabel(name)}));
    if (prefs.metric) list.push({query: prefs.metric, label: prefs.metricLabel || ''});
    const seen = new Set();
    return list.filter(m => !seen.has(m.query) && seen.add(m.query)).slice(0, 8);
  }
  // Which graphs a page shows, `per` at a time, with the page clamped to the ones there are.
  function graphPage(count, per, page) {
    const pages = Math.max(1, Math.ceil(count / Math.max(1, per)));
    const at = Math.min(Math.max(0, page | 0), pages - 1);
    return {page: at, pages, from: at * per, to: Math.min(count, (at + 1) * per)};
  }

  function settings(values) {
    const v = values && typeof values === 'object' ? values : {};
    const show = Array.isArray(v.show) ? (v.show.includes('*') ? SHOW.slice() : v.show.filter(s => SHOW.includes(s))) : SHOW.slice();
    return {
      look: LOOKS.includes(v.look) ? v.look : 'console',
      monitors: text(v.monitors, 200),
      metric: text(v.metric, 300),
      metricLabel: text(v.metricLabel, 40),
      // ["*"] is every option: the view fills it from the org's metrics (metricList).
      metrics: Array.isArray(v.metrics) ? (v.metrics.includes('*') ? ['*'] : v.metrics.filter(n => typeof n === 'string' && /^[A-Za-z0-9_.]{1,128}$/.test(n)).slice(0, 8)) : [],
      metricTags: text(v.metricTags, 120),
      show,
      appearance: ['light', 'dark'].includes(v.appearance) ? v.appearance : 'auto',
    };
  }

  // Datadog's light or dark theme: the placement's Appearance, else Dashledge's theme.
  function mode(prefs, theme) {
    if (prefs.appearance === 'light' || prefs.appearance === 'dark') return prefs.appearance;
    return theme?.mode === 'light' ? 'light' : 'dark';
  }

  // The web app for an API host: api.datadoghq.com → app.datadoghq.com, api.us3.datadoghq.com
  // → us3.datadoghq.com, api.datadoghq.eu → app.datadoghq.eu, api.ddog-gov.com → app.ddog-gov.com.
  // Another host on a Datadog domain (an org's own subdomain) is its own app. Anything else: none.
  const DOMAINS = ['datadoghq.com', 'datadoghq.eu', 'ddog-gov.com'];
  function appOrigin(site) {
    const host = text(site, 253).toLowerCase();
    const domain = DOMAINS.find(d => host === d || host.endsWith('.' + d));
    if (!domain || !/^[a-z0-9.-]+$/.test(host)) return '';
    if (host === 'api.' + domain) return 'https://app.' + domain;
    const region = host.match(/^api\.([a-z0-9-]+)\./);
    if (region && host === 'api.' + region[1] + '.' + domain) return 'https://' + region[1] + '.' + domain;
    return host === domain ? '' : 'https://' + host;
  }
  // The site's short name, as Datadog calls it.
  const SITES = {'api.datadoghq.com': 'US1', 'api.us3.datadoghq.com': 'US3', 'api.us5.datadoghq.com': 'US5', 'api.datadoghq.eu': 'EU1',
    'api.ap1.datadoghq.com': 'AP1', 'api.ap2.datadoghq.com': 'AP2', 'api.uk1.datadoghq.com': 'UK1', 'api.ddog-gov.com': 'US1-FED', 'api.us2.ddog-gov.com': 'US2-FED'};
  const siteName = site => SITES[text(site, 253).toLowerCase()] || '';

  const links = app => ({
    monitor: id => (app && id ? app + '/monitors/' + encodeURIComponent(id) : ''),
    incident: id => (app && id ? app + '/incidents/' + encodeURIComponent(id) : ''),
    slo: id => (app && id ? app + '/slo?slo_id=' + encodeURIComponent(id) : ''),
    manage: q => (app ? app + '/monitors/manage' + (q ? '?q=' + encodeURIComponent(q) : '') : ''),
    incidents: () => (app ? app + '/incidents' : ''),
    slos: () => (app ? app + '/slo' : ''),
  });

  // "47m", "3h 12m", "2d 4h": how long a monitor has been in its state.
  function since(at, now) {
    if (!at || at > now + 60 * 1000) return '';
    const m = Math.max(0, Math.floor((now - at) / 60000));
    if (m < 1) return 'now';
    if (m < 60) return m + 'm';
    const h = Math.floor(m / 60);
    if (h < 24) return h + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
    const d = Math.floor(h / 24);
    return d + 'd' + (h % 24 ? ' ' + (h % 24) + 'h' : '');
  }
  function ago(at, now) {
    if (!at) return '';
    const s = Math.max(0, Math.round((now - at) / 1000));
    if (s < 60) return 'just now';
    return since(at, now) + ' ago';
  }

  // A section's state: loading (nothing read yet), failed (nothing to show and the read
  // failed), stale (old data and a failure or old age), or ok.
  function sectionState(s, now, maxAge) {
    if (!s) return {kind: 'loading'};
    const error = s.error || null;
    if (!s.at) return error ? {kind: 'failed', error, auth: error.kind === 'auth', query: error.kind === 'query'} : {kind: 'loading'};
    if (error || now - s.at > maxAge) return {kind: 'stale', error, auth: error?.kind === 'auth', at: s.at};
    return {kind: 'ok', at: s.at};
  }

  // Tags worth showing beside a monitor's name: the service, team and env first.
  function shownTags(tags, limit = 3) {
    const list = Array.isArray(tags) ? tags.filter(t => typeof t === 'string' && t) : [];
    const rank = t => (/^service:/.test(t) ? 0 : /^team:/.test(t) ? 1 : /^env:/.test(t) ? 2 : 3);
    return list.slice().sort((a, b) => rank(a) - rank(b)).slice(0, limit);
  }

  function monitorRows(section, {now, app}) {
    const link = links(app);
    const items = Array.isArray(section?.items) ? section.items : [];
    const rows = items.map(m => ({
      key: 'm' + m.id, id: m.id, name: m.name || 'Monitor ' + m.id, status: ORDER[m.status] === undefined ? 'unknown' : m.status,
      label: LABEL[m.status] || 'Unknown', kind: kind(m.type), tags: shownTags(m.tags), allTags: Array.isArray(m.tags) ? m.tags : [], since: m.status === 'ok' ? '' : since(m.since, now),
      at: m.since || 0, priority: m.priority ? 'P' + m.priority : '', link: link.monitor(m.id),
    }));
    // Most severe first, then the longest in that state, then by name.
    rows.sort((a, b) => ORDER[a.status] - ORDER[b.status] || (a.at || Infinity) - (b.at || Infinity) || a.name.localeCompare(b.name));
    return {all: rows, triggered: rows.filter(r => ['alert', 'warn', 'nodata'].includes(r.status))};
  }

  function counts(section) {
    const c = section?.counts;
    if (!c) return null;
    const n = k => (Number.isFinite(c[k]) && c[k] > 0 ? c[k] : 0);
    return {alert: n('alert'), warn: n('warn'), nodata: n('nodata'), ok: n('ok'), muted: n('muted'), total: n('total') || n('alert') + n('warn') + n('nodata') + n('ok')};
  }

  // The whole org at a glance: the worst status with anything in it.
  function overall(c) {
    if (!c) return 'unknown';
    return c.alert ? 'alert' : c.warn ? 'warn' : c.nodata ? 'nodata' : c.ok ? 'ok' : 'unknown';
  }

  const SEV_ORDER = {'SEV-0': 0, 'SEV-1': 1, 'SEV-2': 2, 'SEV-3': 3, 'SEV-4': 4, 'SEV-5': 5, UNKNOWN: 6};
  function incidentRows(section, {now, app}) {
    const link = links(app);
    const items = Array.isArray(section?.items) ? section.items : [];
    return items.map(i => ({
      key: 'i' + i.id, title: i.title || 'Incident', severity: SEV_ORDER[i.severity] === undefined ? 'UNKNOWN' : i.severity,
      sev: SEV_ORDER[i.severity] ?? 6, state: i.state === 'stable' ? 'Stable' : 'Active', active: i.state !== 'stable',
      number: i.publicId ? '#' + i.publicId : '', age: since(i.created, now), impacted: Boolean(i.customerImpacted),
      link: link.incident(i.publicId),
    })).sort((a, b) => Number(b.active) - Number(a.active) || a.sev - b.sev);
  }

  // A percentage with Datadog's precision: 99.87%, 100%, –32.5%.
  function percent(v, digits = 2) {
    if (!Number.isFinite(v)) return '–';
    const fixed = v.toFixed(digits).replace(/\.?0+$/, '');
    return fixed.replace('-', '−') + '%';
  }

  const SLO_ORDER = {breached: 0, warning: 1, no_data: 2, ok: 3, '': 4};
  function sloRows(section, {app}) {
    const link = links(app);
    const items = Array.isArray(section?.items) ? section.items : [];
    return items.map(s => {
      const state = s.state in SLO_ORDER ? s.state : '';
      const budget = Number.isFinite(s.budget) ? s.budget : null;
      return {
        key: 's' + s.id, name: s.name, state: state || 'ok', stateLabel: {breached: 'Breached', warning: 'Warning', no_data: 'No Data', ok: 'OK'}[state || 'ok'],
        sli: percent(s.sli), target: Number.isFinite(s.target) ? percent(s.target, 3) : '', timeframe: s.timeframe || '',
        // Datadog reports a long-breached SLO's budget as, say, −99900%: past −100% it's simply over.
        budget: budget === null ? '' : budget < -100 ? 'Over' : percent(budget, 1), budgetFill: budget === null ? 0 : Math.max(0, Math.min(100, budget)),
        overspent: budget !== null && budget < 0, link: link.slo(s.id),
      };
    }).sort((a, b) => SLO_ORDER[a.state] - SLO_ORDER[b.state] || a.name.localeCompare(b.name));
  }

  // A metric's latest value with its unit, in at most four significant digits.
  function reading(metric) {
    const points = Array.isArray(metric?.points) ? metric.points : [];
    let last = points.length ? points[points.length - 1][1] : null;
    if (!Number.isFinite(last)) return {value: '', unit: metric?.unit || ''};
    // A time in nanoseconds or microseconds reads better in ms or s: Datadog's scale_factor
    // is the unit's size in seconds.
    if (metric.unitFamily === 'time' && Number.isFinite(metric.scale) && metric.scale > 0) {
      const seconds = last * metric.scale, a = Math.abs(seconds);
      const [v, u] = a >= 60 ? [seconds, 's'] : a >= 1 ? [seconds, 's'] : [seconds * 1000, 'ms'];
      return {value: (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2)).replace('-', '−'), unit: u};
    }
    const abs = Math.abs(last);
    let value, unit = metric.unit || '';
    if (abs >= 1e9) value = (last / 1e9).toPrecision(3) + 'B';
    else if (abs >= 1e6) value = (last / 1e6).toPrecision(3) + 'M';
    else if (abs >= 1e4) value = (last / 1e3).toPrecision(3) + 'k';
    else value = abs >= 100 ? last.toFixed(0) : abs >= 10 ? last.toFixed(1) : last.toFixed(2);
    return {value: value.replace('-', '−'), unit};
  }

  // A sparkline path in a width × height box, with the range it spans.
  // Round axis ticks spanning the values, as a Timeseries widget labels its y-axis.
  function ticks(min, max, count = 4) {
    if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
    if (max === min) { max += 1; min = Math.max(0, min - 1); }
    const raw = (max - min) / Math.max(1, count - 1);
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(f => f * mag).find(s => s >= raw) || 10 * mag;
    const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
    const out = [];
    for (let v = lo; v <= hi + step / 2 && out.length < 8; v += step) out.push(+v.toPrecision(12));
    return out;
  }
  // A short label for an axis value: 1.2k, 3.4M, 0.25.
  function short(v) {
    const a = Math.abs(v);
    const t = a >= 1e9 ? +(v / 1e9).toPrecision(3) + 'B' : a >= 1e6 ? +(v / 1e6).toPrecision(3) + 'M' : a >= 1e3 ? +(v / 1e3).toPrecision(3) + 'k' : String(+v.toPrecision(3));
    return t.replace('-', '−');
  }

  function sparkline(points, width, height, pad = 2, range = null) {
    const list = (Array.isArray(points) ? points : []).filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (list.length < 2) return {line: '', area: '', min: null, max: null};
    const t0 = list[0][0], t1 = list[list.length - 1][0];
    let min = range ? range[0] : Math.min(...list.map(p => p[1])), max = range ? range[1] : Math.max(...list.map(p => p[1]));
    if (max === min) { max += 1; min -= 1; }
    const x = t => pad + ((t - t0) / Math.max(1, t1 - t0)) * (width - pad * 2);
    const y = v => pad + (1 - (v - min) / (max - min)) * (height - pad * 2);
    const line = list.map((p, i) => (i ? 'L' : 'M') + x(p[0]).toFixed(1) + ' ' + y(p[1]).toFixed(1)).join('');
    const area = line + 'L' + x(t1).toFixed(1) + ' ' + (height - pad) + 'L' + x(t0).toFixed(1) + ' ' + (height - pad) + 'Z';
    return {line, area, min, max};
  }

  // The side panes a placement shows. A medium placement has room for the metric and one
  // list: the incidents while there are any, else the SLOs. A narrow or short one has none.
  function sidePanes(layout, prefs, incidentsNow) {
    const want = {metric: prefs.show.includes('metric') && (Boolean(prefs.metric) || prefs.metrics.length > 0), incidents: prefs.show.includes('incidents'), slos: prefs.show.includes('slos')};
    if (layout === 'wide') return want;
    if (layout !== 'medium') return {metric: false, incidents: false, slos: false};
    if (want.metric && want.incidents && want.slos) return {metric: true, incidents: incidentsNow, slos: !incidentsNow};
    return want;
  }

  // One count's trend from the connector's history ([[t, alert, warn, nodata, ok], …]): its
  // points, and how much it changed against the reading closest to an hour ago.
  const COLUMN = {alert: 1, warn: 2, nodata: 3, ok: 4};
  function trend(history, key, now) {
    const col = COLUMN[key];
    const list = (Array.isArray(history) ? history : []).filter(h => Array.isArray(h) && Number.isFinite(h[0]) && Number.isFinite(h[col]));
    const points = list.map(h => [h[0], h[col]]);
    if (points.length < 2) return {points, delta: null, span: ''};
    const target = now - 60 * 60 * 1000;
    const then = points.reduce((best, p) => (Math.abs(p[0] - target) < Math.abs(best[0] - target) ? p : best), points[0]);
    const age = now - then[0];
    if (age < 5 * 60 * 1000) return {points, delta: null, span: ''};
    const mins = Math.round(age / 60000);
    return {points, delta: points[points.length - 1][1] - then[1], span: mins >= 55 ? '1h' : mins + 'm'};
  }
  // A change, as Datadog's change widgets show it: ▲2, ▼1, or no change. For OK, up is good.
  function change(t, key) {
    if (!t || t.delta === null) return {text: '', tone: ''};
    if (t.delta === 0) return {text: '±0 · ' + t.span, tone: 'flat'};
    const good = key === 'ok' ? t.delta > 0 : t.delta < 0;
    return {text: (t.delta > 0 ? '▲' : '▼') + Math.abs(t.delta) + ' · ' + t.span, tone: good ? 'good' : 'bad'};
  }
  // What kind of monitor, for its icon: synthetics, log, apm, metric, check, event or other.
  function kind(type) {
    const t = typeof type === 'string' ? type.toLowerCase() : '';
    if (t.startsWith('synthetics')) return 'synthetics';
    if (t.startsWith('log')) return 'log';
    if (t.startsWith('trace') || t.startsWith('apm') || t.includes('error-tracking')) return 'apm';
    if (t.startsWith('service check') || t.startsWith('process')) return 'check';
    if (t.startsWith('event')) return 'event';
    if (/^(query|metric|composite|slo)/.test(t)) return 'metric';
    return 'other';
  }

  // Which arrangement fits a placement, from its size in reference pixels (CSS px ÷ scale).
  //   wide    the full Edge: summary, the monitors and a side column
  //   medium  a large split: the monitors and a side column under a summary strip
  //   column  a tall narrow tile: summary strip and the monitors
  //   strip   a short wide tile: the four counts and the worst monitor
  //   tiny    a small tile: the overall state and its count
  function layout(width, height) {
    if (height < 330) return width < 520 ? 'tiny' : 'strip';
    if (width >= 1800) return 'wide';
    if (width >= 1000) return 'medium';
    return 'column';
  }

  // Lay hexagons out to fill a box: the largest size at which `n` fit, in rows offset by half.
  function hexGrid(n, width, height, gap = 4) {
    if (!n || width <= 0 || height <= 0) return {size: 0, cols: 0, rows: 0};
    let best = {size: 0, cols: 1, rows: n};
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      // A pointy-top hexagon of width w is w·2/√3 tall; rows overlap by a quarter.
      const half = rows > 1 ? 0.5 : 0, byWidth = (width - gap * (cols + half)) / (cols + half);
      const byHeight = (height - gap * rows) / (1 + (rows - 1) * 0.75) * (Math.sqrt(3) / 2);
      const size = Math.min(byWidth, byHeight, 140);
      if (size > best.size) best = {size, cols, rows};
    }
    return {size: Math.floor(best.size), cols: best.cols, rows: best.rows};
  }
  // The most of `n` hexagons that fit at no less than `min` across, and their grid.
  function hexFit(n, width, height, gap, min) {
    let count = n, grid = hexGrid(count, width, height, gap);
    while (count > 1 && grid.size < min) {
      count = Math.max(1, Math.min(count - 1, Math.floor(count * 0.9)));
      grid = hexGrid(count, width, height, gap);
    }
    return Object.assign(grid, {count: grid.size >= min ? count : 0});
  }

  root.DatadogModel = {LOOKS, SHOW, MAX_AGE, LABEL, settings, mode, appOrigin, siteName, links, since, ago, sectionState,
    shownTags, monitorRows, counts, overall, incidentRows, sloRows, percent, reading, sparkline, ticks, short, trend, metricQuery, metricLabel, metricOffers, metricList, graphPage, RECIPES, change, kind, sidePanes, layout, hexGrid, hexFit};
})(typeof window === 'undefined' ? globalThis : window);
