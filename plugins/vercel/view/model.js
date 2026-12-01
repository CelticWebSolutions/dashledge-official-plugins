// Vercel view model: what each pane shows, with no DOM, so tests run it in Node. view.js
// draws it. Everything that depends on the time takes `now`, so nothing here reads the clock.
(function (root) {
  const ACTIVE = ['BUILDING', 'QUEUED', 'INITIALIZING'];
  const LABEL = {READY: 'Ready', ERROR: 'Error', CANCELED: 'Canceled', BUILDING: 'Building', QUEUED: 'Queued', INITIALIZING: 'Initializing', UNKNOWN: 'Unknown'};
  const TONE = {READY: 'ready', ERROR: 'error', CANCELED: 'canceled', BUILDING: 'building', QUEUED: 'queued', INITIALIZING: 'queued'};
  // Older than this, a section's data is stale even without an error, as after a restart.
  const MAX_AGE = {deployments: 3 * 60 * 1000, projects: 15 * 60 * 1000};
  const RECENT = 30;

  // This placement's settings, tidied. `teams` and `projects` are null for "all".
  function settings(values) {
    const all = v => !Array.isArray(v) || v.includes('*') ? null : v.filter(x => typeof x === 'string');
    return {
      teams: all(values?.teams), projects: all(values?.projects),
      targets: values?.targets === 'all' ? 'all' : 'production',
      appearance: values?.appearance === 'light' || values?.appearance === 'dark' ? values.appearance : 'auto',
    };
  }
  // Light or dark: the placement's Appearance, else Dashledge's theme (dark unless it says light).
  const mode = (prefs, theme) => (prefs?.appearance === 'light' || prefs?.appearance === 'dark' ? prefs.appearance
    : theme?.mode === 'light' ? 'light' : 'dark');
  const included = (item, prefs) => (!prefs.teams || prefs.teams.includes(item.scope)) &&
    (!prefs.projects || prefs.projects.includes(item.projectId || item.id));

  function ago(at, now) {
    if (!at) return '';
    const s = Math.max(0, Math.round((now - at) / 1000));
    if (s < 60) return 'just now';
    const m = Math.round(s / 60);
    if (m < 60) return m + 'm ago';
    const h = Math.round(m / 60);
    if (h < 48) return h + 'h ago';
    return Math.round(h / 24) + 'd ago';
  }
  // A build's length as "48s", "2m 05s" or "1h 04m".
  function duration(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '';
    const s = Math.round(ms / 1000);
    if (s < 60) return s + 's';
    const m = Math.floor(s / 60);
    if (m < 60) return m + 'm ' + String(s % 60).padStart(2, '0') + 's';
    return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm';
  }
  function ageLabel(at, now) {
    if (!at) return '';
    const minutes = Math.max(0, Math.round((now - at) / 60000));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + ' min ago';
    const hours = Math.round(minutes / 60);
    return hours < 48 ? hours + (hours === 1 ? ' hour ago' : ' hours ago') : Math.round(hours / 24) + ' days ago';
  }

  const SAFE = /^[A-Za-z0-9._-]{1,100}$/;
  // Where a row opens: the deployment's page in Vercel's dashboard, else the deployment itself.
  // Only https://vercel.com and https://*.vercel.app, the origins the manifest allows.
  function link(d, scopes) {
    if (typeof d.inspector === 'string' && d.inspector.startsWith('https://vercel.com/')) return d.inspector;
    const scope = (scopes || []).find(s => s.id === d.scope);
    const short = String(d.id || '').replace(/^dpl_/, '');
    if (scope && SAFE.test(scope.slug || '') && SAFE.test(d.project || '') && SAFE.test(short)) {
      return 'https://vercel.com/' + scope.slug + '/' + d.project + '/' + short;
    }
    if (typeof d.url === 'string' && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.vercel\.app$/i.test(d.url)) return 'https://' + d.url;
    return '';
  }

  // One row per deployment: its state, what and where it came from, and how long it took
  // (or has taken so far, while it builds).
  function deploymentRow(d, {now, scopes}) {
    const active = ACTIVE.includes(d.state);
    const started = d.buildingAt || d.created;
    const took = active ? (d.state === 'BUILDING' ? now - started : null) : d.ready && d.buildingAt ? d.ready - d.buildingAt : null;
    const scope = (scopes || []).find(s => s.id === d.scope);
    return {
      key: d.id, id: d.id, state: d.state, label: LABEL[d.state] || 'Unknown', tone: TONE[d.state] || 'canceled', active,
      failed: d.state === 'ERROR', project: d.project || 'Untitled project', projectId: d.projectId, team: scope?.name || '',
      target: d.target, targetLabel: d.target === 'production' ? 'Production' : 'Preview',
      branch: d.branch || '', message: d.message || (d.error ? '' : 'No commit message'), sha: d.sha || '', creator: d.creator || '',
      error: d.error || '', age: ago(d.created, now), duration: duration(took), link: link(d, scopes), created: d.created,
    };
  }

  // The deployments pane: everything building or waiting first (any target), then recent
  // deployments, newest first. Production only unless the placement asks for previews too.
  function deploymentRows(items, {now, prefs, scopes}) {
    const mine = (items || []).filter(d => included(d, prefs));
    const active = mine.filter(d => ACTIVE.includes(d.state)).sort((a, b) => a.created - b.created);
    const recent = mine.filter(d => !ACTIVE.includes(d.state) && (prefs.targets === 'all' || d.target === 'production'))
      .sort((a, b) => b.created - a.created).slice(0, RECENT);
    return {active: active.map(d => deploymentRow(d, {now, scopes})), recent: recent.map(d => deploymentRow(d, {now, scopes}))};
  }

  // Projects with their latest finished production deployment: the newer of the project's own
  // record and the deployments list, which is read more often. A build in progress rides along. Failing projects come first, then
  // building ones, then the most recently deployed.
  function projectRows(projects, deployments, {now, prefs, scopes}) {
    const newest = new Map(), building = new Map();
    for (const d of deployments || []) {
      if (ACTIVE.includes(d.state)) {
        const known = building.get(d.projectId);
        if (!known || d.created > known.created) building.set(d.projectId, d);
      }
      // Production's live state is its newest finished deployment; a build shows on its own.
      if (d.target !== 'production' || ACTIVE.includes(d.state)) continue;
      const known = newest.get(d.projectId);
      if (!known || d.created > known.created) newest.set(d.projectId, d);
    }
    const rank = {error: 0, building: 1, queued: 1};
    // Failing first, then anything building (production or a preview), then the rest.
    const order = row => rank[row.tone] ?? (row.building ? 1 : 2);
    return (projects || []).filter(p => included(p, prefs)).map(p => {
      const listed = newest.get(p.id);
      const own = p.production ? {...p.production, project: p.name, projectId: p.id, scope: p.scope, target: 'production'} : null;
      const ownDone = own && !ACTIVE.includes(own.state) ? own : null;
      const latest = (listed && (!ownDone || listed.created >= ownDone.created) ? listed : ownDone) || own;
      const row = latest ? deploymentRow({...latest, project: p.name}, {now, scopes}) : null;
      const scope = (scopes || []).find(s => s.id === p.scope);
      return {
        key: p.id, id: p.id, name: p.name || 'Untitled project', team: scope?.name || '', framework: p.framework || '',
        state: row ? row.state : '', label: row ? row.label : 'No production deployment', tone: row ? row.tone : 'none',
        age: row ? row.age : '', detail: row ? [row.branch, row.message].filter(Boolean).join(' · ') : '',
        branch: row ? row.branch : '', message: row ? (row.failed && row.error ? row.error : row.message) : '', sha: row ? row.sha : '',
        failed: Boolean(row?.failed), domain: p.domain || '', creator: row ? row.creator : '',
        // A build in progress for the project, on any target: the newest one.
        building: building.has(p.id) ? deploymentRow({...building.get(p.id), project: p.name}, {now, scopes}) : null,
        link: row ? row.link : '', created: latest?.created || 0,
      };
    }).sort((a, b) => order(a) - order(b) || b.created - a.created || a.name.localeCompare(b.name));
  }

  function domainRows(items, {prefs, scopes}) {
    return (items || []).filter(d => !prefs.teams || prefs.teams.includes(d.scope)).map(d => ({
      key: d.name, name: d.name, team: (scopes || []).find(s => s.id === d.scope)?.name || '',
      problem: d.misconfigured ? 'Misconfigured DNS' : 'Not verified',
    }));
  }

  // The header's figures: [{text, tone}], such as "1 building", "2 failed" and "6 projects".
  function stats(rows, projects) {
    const out = [];
    if (rows.active.length) out.push({text: rows.active.length + ' building', tone: 'building'});
    const failing = projects.filter(p => p.tone === 'error').length;
    if (failing) out.push({text: failing + (failing === 1 ? ' production failing' : ' productions failing'), tone: 'error'});
    if (!rows.active.length && !failing && projects.length) out.push({text: 'Production healthy', tone: 'ready'});
    if (projects.length) out.push({text: projects.length + (projects.length === 1 ? ' project' : ' projects'), tone: ''});
    return out;
  }

  // A pane's state: loading (nothing yet), failed (nothing to show and the read failed),
  // or ready, which is stale when the latest read failed or the data is old.
  function paneState(section, now, maxAge) {
    const at = section?.at || 0, error = section?.error || null;
    if (!at) return error ? {kind: 'failed', error: error.message, auth: error.kind === 'auth'} : {kind: 'loading'};
    const stale = Boolean(error) || now - at > maxAge;
    const note = stale ? ['Last updated ' + ageLabel(at, now), error?.message].filter(Boolean).join(' · ') : '';
    // Some teams read and others failed: the section is stale for those teams.
    const failed = Object.values(section?.scopeErrors || {});
    if (!stale && failed.length) {
      return {kind: 'ready', stale: true, partial: true, note: [...new Set(failed.map(e => e.message))].join(' · '), auth: failed.every(e => e.kind === 'auth')};
    }
    return {kind: 'ready', stale, note, auth: error?.kind === 'auth'};
  }

  // What the chip calls a failure, in full and where there's room for a word or two.
  const PROBLEM = {auth: ['Token refused', 'Token refused'], rate: ['Rate limited', 'Rate limited'],
    format: ['Not Vercel’s API', 'Wrong address'], unreachable: ['Unavailable', 'Offline']};
  const problem = kind => PROBLEM[kind] || PROBLEM.unreachable;

  // Teams whose latest read failed while others worked: "Team Acme: Vercel refused the token".
  function scopeNotes(data) {
    const notes = [];
    for (const name of ['deployments', 'projects']) {
      for (const [scope, error] of Object.entries(data?.[name]?.scopeErrors || {})) {
        const label = (data.scopes || []).find(s => s.id === scope)?.name || scope;
        const text = label + ': ' + error.message;
        if (!notes.includes(text)) notes.push(text);
      }
    }
    return notes;
  }

  // The status chip: live (something builds), idle, stale (with when and why) or connecting.
  function freshness(data, now) {
    const d = paneState(data?.deployments, now, MAX_AGE.deployments), p = paneState(data?.projects, now, MAX_AGE.projects);
    if (d.kind === 'loading' && p.kind === 'loading') {
      const a = data?.accountState?.error;
      if (!a) return {kind: 'loading', label: 'Connecting', note: ''};
      const [label, short] = problem(a.kind);
      return {kind: 'stale', label, short, note: a.message, auth: a.kind === 'auth'};
    }
    // Whole sections first; teams that failed beside others that worked come after.
    const stale = [d, p].find(s => (s.stale && !s.partial) || s.kind === 'failed') || [d, p].find(s => s.partial);
    if (stale?.partial) {
      const teams = new Set(['deployments', 'projects'].flatMap(k => Object.keys(data?.[k]?.scopeErrors || {}))).size;
      const many = teams === 1 ? '1 team' : teams + ' teams';
      return {kind: 'stale', label: stale.auth ? many + ' refused the token' : many + ' didn’t load',
        short: stale.auth ? (teams === 1 ? 'Team refused' : 'Teams refused') : 'Retry', note: scopeNotes(data).join(' · '), auth: stale.auth};
    }
    if (stale?.auth) {
      return {kind: 'stale', label: 'Token refused', short: 'Token refused',
        note: stale.note || stale.error || '', auth: true};
    }
    if (stale) {
      const at = Math.max(data?.deployments?.at || 0, data?.projects?.at || 0);
      const age = at ? ageLabel(at, now) : '';
      return {kind: 'stale', label: at ? 'Updated ' + age : 'Unavailable', short: age ? age[0].toUpperCase() + age.slice(1) : 'Offline',
        note: stale.note || stale.error || '', auth: Boolean(stale.auth)};
    }
    const busy = (data?.deployments?.items || []).some(x => ACTIVE.includes(x.state));
    return {kind: busy ? 'live' : 'idle', label: busy ? 'Building' : 'Up to date', note: scopeNotes(data).join(' · ')};
  }

  // What the settings editor lists for the dynamic Teams and Projects settings (at most 64).
  function offers(data) {
    const scopes = data?.scopes || [];
    const teams = scopes.map(s => ({value: s.id, label: s.name || s.slug || s.id, ...(s.slug ? {detail: s.team ? s.slug : 'Personal account'} : {})}));
    const projects = [...(data?.projects?.items || [])].sort((a, b) => b.updated - a.updated || a.name.localeCompare(b.name)).slice(0, 64)
      .map(p => ({value: p.id, label: p.name || p.id, detail: scopes.find(s => s.id === p.scope)?.name || ''}))
      .sort((a, b) => a.label.localeCompare(b.label));
    return {teams: teams.slice(0, 64), projects};
  }

  root.VercelModel = {ACTIVE, MAX_AGE, settings, mode, included, ago, duration, ageLabel, link, deploymentRow, deploymentRows,
    projectRows, domainRows, stats, paneState, scopeNotes, freshness, offers};
})(globalThis);
