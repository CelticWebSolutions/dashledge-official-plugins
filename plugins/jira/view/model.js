// Jira view model: what each pane shows, with no DOM, so tests run it in Node. view.js draws
// it. Functions that depend on the date take `today` (YYYY-MM-DD in the viewer's time zone)
// or `now`, so nothing here reads the clock or the time zone.
(function (root) {
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const SECONDS = ['reported', 'watching', 'sprint', 'jql', 'none'];
  // Older than this, a list is stale even without an error, as after a restart.
  const MAX_AGE = 6 * 60 * 1000;
  // Status categories, in the order My work shows them: what's moving, then what's waiting.
  const CATEGORY = {indeterminate: {rank: 0, label: 'In progress'}, new: {rank: 1, label: 'To do'}, done: {rank: 2, label: 'Done'}};
  // Jira's priorities, highest first, including the older Blocker…Trivial scheme.
  const PRIORITY = {
    blocker: {rank: 0, tone: 'top', glyph: '⊘'}, highest: {rank: 0, tone: 'top', glyph: '⇈'}, critical: {rank: 1, tone: 'top', glyph: '⇈'},
    high: {rank: 1, tone: 'high', glyph: '↑'}, major: {rank: 2, tone: 'high', glyph: '↑'}, medium: {rank: 2, tone: 'medium', glyph: '='},
    low: {rank: 3, tone: 'low', glyph: '↓'}, minor: {rank: 3, tone: 'low', glyph: '↓'}, lowest: {rank: 4, tone: 'low', glyph: '⇊'}, trivial: {rank: 4, tone: 'low', glyph: '⇊'},
  };

  // This placement's settings, tidied.
  function settings(values) {
    const second = SECONDS.includes(values?.second) ? values.second : 'reported';
    const board = /^\d{1,12}$/.test(String(values?.board ?? '')) ? String(values.board) : '';
    const jql = typeof values?.jql === 'string' ? values.jql.trim().slice(0, 500) : '';
    const jqlTitle = typeof values?.jqlTitle === 'string' ? values.jqlTitle.trim().slice(0, 40) : '';
    const first = values?.first === 'second' ? 'second' : 'mine';
    const appearance = values?.appearance === 'light' || values?.appearance === 'dark' ? values.appearance : 'auto';
    return {second, board, jql, jqlTitle, first, appearance};
  }

  // Light or dark: the placement's Appearance, else Dashledge's own (state.theme.mode).
  function mode(prefs, theme) {
    if (prefs?.appearance === 'light' || prefs?.appearance === 'dark') return prefs.appearance;
    return theme?.mode === 'light' ? 'light' : 'dark';
  }

  // What the second pane asks the connector for, or what it still needs from the user.
  function query(prefs) {
    if (prefs.second === 'none') return {query: '', need: ''};
    if (prefs.second === 'sprint') return prefs.board ? {query: 'sprint:' + prefs.board, need: ''} : {query: '', need: 'board'};
    if (prefs.second === 'jql') return prefs.jql ? {query: 'jql:' + prefs.jql, need: ''} : {query: '', need: 'jql'};
    return {query: prefs.second, need: ''};
  }

  function title(prefs, result) {
    if (prefs.second === 'reported') return 'Reported by me';
    if (prefs.second === 'watching') return 'Watching';
    if (prefs.second === 'sprint') return result?.sprint?.name || 'Current sprint';
    if (prefs.second === 'jql') return prefs.jqlTitle || 'Custom search';
    return '';
  }

  // The viewer's date, given the time and their offset from UTC in minutes (as
  // Date#getTimezoneOffset reports it: positive west of Greenwich).
  const localDay = (now, offsetMinutes) => new Date(now - (offsetMinutes || 0) * 60000).toISOString().slice(0, 10);
  const dayNumber = date => Math.round(Date.parse(date + 'T00:00:00Z') / 86400000);
  const daysBetween = (from, to) => dayNumber(to) - dayNumber(from);

  // "Dec 4", plus the year when it isn't this year.
  function dateLabel(date, today) {
    const d = new Date(date + 'T00:00:00Z');
    if (Number.isNaN(d.getTime())) return '';
    const label = MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate();
    return date.slice(0, 4) === String(today).slice(0, 4) ? label : label + ', ' + date.slice(0, 4);
  }

  // A due date: overdue (red), today or tomorrow (amber), this week by weekday, else the date.
  function dueLabel(due, today) {
    if (!due) return {text: '', tone: ''};
    const n = daysBetween(today, due);
    if (!Number.isFinite(n)) return {text: '', tone: ''};
    if (n < 0) return {text: n === -1 ? 'Overdue · 1 day' : 'Overdue · ' + -n + ' days', tone: 'overdue'};
    if (n === 0) return {text: 'Due today', tone: 'soon'};
    if (n === 1) return {text: 'Due tomorrow', tone: 'soon'};
    if (n < 7) return {text: 'Due ' + WEEKDAYS[new Date(due + 'T00:00:00Z').getUTCDay()], tone: ''};
    return {text: 'Due ' + dateLabel(due, today), tone: ''};
  }

  // How long ago an issue changed: "just now", "12 min", "3 h", "5 d", then the date.
  function updatedLabel(at, now, today) {
    if (!at) return '';
    const minutes = Math.max(0, Math.floor((now - at) / 60000));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + ' min ago';
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + ' h ago';
    const days = Math.floor(hours / 24);
    if (days < 14) return days + ' d ago';
    return dateLabel(new Date(at).toISOString().slice(0, 10), today);
  }

  function ageLabel(at, now) {
    if (!at) return '';
    const minutes = Math.max(0, Math.round((now - at) / 60000));
    if (minutes < 1) return 'just now';
    if (minutes < 60) return minutes + ' min ago';
    const hours = Math.round(minutes / 60);
    if (hours < 48) return hours + (hours === 1 ? ' hour ago' : ' hours ago');
    return Math.round(hours / 24) + ' days ago';
  }

  // An issue type's colour family: Jira's own colours for its standard types.
  function typeTone(issue) {
    const name = String(issue?.type || '').toLowerCase();
    if (issue?.subtask || /sub-?task/.test(name)) return 'subtask';
    if (name === 'bug' || name === 'defect' || name === 'incident') return 'bug';
    if (name === 'story' || name === 'user story') return 'story';
    if (name === 'epic' || (issue?.level || 0) >= 1) return 'epic';
    if (name === 'task') return 'task';
    return 'other';
  }

  const priority = name => {
    const p = PRIORITY[String(name || '').toLowerCase()];
    return p ? {label: name, ...p} : {label: name || '', rank: 2.5, tone: name ? 'medium' : '', glyph: name ? '•' : ''};
  };

  // Only a real issue key on the connection's own site, never anything a reply could steer.
  function browseUrl(site, key) {
    if (typeof site !== 'string' || !/^https?:\/\/[a-z0-9.-]+(:\d{1,5})?$/i.test(site)) return '';
    if (typeof key !== 'string' || !/^[A-Z][A-Z0-9_]*-\d{1,10}$/.test(key)) return '';
    return site + '/browse/' + key;
  }

  // One row per issue.
  function row(issue, today, now, site) {
    const due = issue.category === 'done' ? {text: '', tone: ''} : dueLabel(issue.due, today);
    const p = priority(issue.priority);
    return {
      key: issue.key, summary: issue.summary, status: issue.status, category: issue.category,
      type: issue.type || 'Issue', typeTone: typeTone(issue), typeLetter: (issue.type || 'I').trim().charAt(0).toUpperCase(),
      priority: p.label, priorityTone: p.tone, priorityGlyph: p.glyph, rank: p.rank,
      due: due.text, dueTone: due.tone, updated: updatedLabel(issue.updated, now, today), at: issue.updated || 0,
      url: browseUrl(site, issue.key),
    };
  }

  // Overdue first (most overdue first), then due today or tomorrow, then by priority, then
  // the most recently changed.
  function compare(a, b) {
    const urgency = r => (r.dueTone === 'overdue' ? 0 : r.dueTone === 'soon' ? 1 : 2);
    return urgency(a) - urgency(b) || a.rank - b.rank || b.at - a.at || a.key.localeCompare(b.key);
  }

  // My work: one group per status, ordered by category (in progress, then to do), then the
  // fullest first, then by name. Jira has only three status categories, so "In Review" is
  // its own group inside the in-progress category, coloured like it.
  function groups(issues, {today, now, site}) {
    const map = new Map();
    for (const issue of issues || []) {
      const name = issue.status || 'Unknown';
      if (!map.has(name)) map.set(name, {name, category: issue.category, rows: []});
      map.get(name).rows.push(row(issue, today, now, site));
    }
    return [...map.values()]
      .map(g => ({...g, key: 'g:' + g.name, label: CATEGORY[g.category]?.label || '', count: g.rows.length, rows: g.rows.sort(compare)}))
      .sort((a, b) => (CATEGORY[a.category]?.rank ?? 9) - (CATEGORY[b.category]?.rank ?? 9) || b.count - a.count || a.name.localeCompare(b.name));
  }

  // The second pane as one list: what's moving, then waiting, then done, each by urgency.
  function list(issues, {today, now, site}) {
    return (issues || []).map(i => row(i, today, now, site))
      .sort((a, b) => (CATEGORY[a.category]?.rank ?? 9) - (CATEGORY[b.category]?.rank ?? 9) || compare(a, b));
  }

  // "12" or "100+" when Jira has more than the widget read.
  const count = result => (result?.at || (result?.issues || []).length ? (result?.issues || []).length + (result?.more ? '+' : '') : '');

  // The header's figures for My work: [{text, tone}], the first being the reading.
  function stats(mine, today) {
    if (!mine?.at) return [];
    const issues = mine.issues || [];
    if (!issues.length) return [{text: 'Nothing assigned to you', tone: ''}];
    const overdue = issues.filter(i => dueLabel(i.due, today).tone === 'overdue').length;
    const soon = issues.filter(i => { const n = i.due ? daysBetween(today, i.due) : NaN; return n >= 0 && n < 7; }).length;
    const moving = issues.filter(i => i.category === 'indeterminate').length;
    const out = [{text: count(mine) + ' assigned', tone: ''}];
    if (overdue) out.push({text: overdue + ' overdue', tone: 'overdue'});
    if (soon) out.push({text: soon + ' due this week', tone: 'soon'});
    if (moving) out.push({text: moving + ' in progress', tone: ''});
    return out;
  }

  // A sprint's progress by status category, and when it ends. `offsetMinutes` is the viewer's
  // offset from UTC (Date#getTimezoneOffset), so the end day is theirs, like `today`.
  function sprintSummary(result, today, now, offsetMinutes) {
    const s = result?.sprint;
    if (!s) return null;
    const issues = result.issues || [];
    const by = c => issues.filter(i => i.category === c).length;
    let ends = '';
    if (s.end) {
      const n = daysBetween(today, localDay(s.end, offsetMinutes));
      if (s.end < now) ends = n >= 0 ? 'Ended today' : n === -1 ? 'Ended yesterday' : 'Ended ' + -n + ' days ago';
      else ends = n <= 0 ? 'Ends today' : n === 1 ? 'Ends tomorrow' : 'Ends in ' + n + ' days';
    }
    return {todo: by('new'), doing: by('indeterminate'), done: by('done'), total: issues.length, ends, overdue: s.end > 0 && s.end < now,
      others: s.others > 0 ? '+' + s.others + ' more active' : '', goal: s.goal || ''};
  }

  // A pane's state: loading, failed (nothing to show and the read failed; `kind` tells a
  // refused token or search from an outage), none (nothing to list, with Jira's reason), or
  // ready, which is stale when the latest read failed or the data is old.
  function paneState(section, now) {
    const at = section?.at || 0, error = section?.error || null;
    if (!at) return error ? {kind: 'failed', error: error.message, reason: error.kind} : {kind: 'loading'};
    if (section.none) return {kind: 'none', note: section.none};
    // A refused search is the user's to fix, so it replaces the list rather than staling it.
    if (error?.kind === 'jql') return {kind: 'failed', error: error.message, reason: 'jql'};
    const stale = Boolean(error) || now - at > MAX_AGE;
    const note = stale ? ['Last updated ' + ageLabel(at, now), error?.message].filter(Boolean).join(' · ') : '';
    return {kind: 'ready', stale, note, reason: error?.kind || ''};
  }

  // The header's status chip: up to date, stale (with when and why, and Retry) or connecting.
  function freshness(mine, second, now) {
    const m = paneState(mine, now);
    if (m.kind === 'loading') return {kind: 'loading', label: 'Connecting', short: '', note: ''};
    const s = second ? paneState(second, now) : null;
    const stale = [m, s].find(x => x && (x.stale || (x.kind === 'failed' && x.reason !== 'jql')));
    if (stale) {
      const at = Math.max(mine?.at || 0, second?.at || 0);
      const age = at ? ageLabel(at, now) : '';
      return {kind: 'stale', label: at ? 'Updated ' + age : 'Unavailable', short: age ? age[0].toUpperCase() + age.slice(1) : 'Offline',
        note: stale.note || stale.error || '', auth: stale.reason === 'auth'};
    }
    return {kind: 'idle', label: 'Up to date', short: '', note: ''};
  }

  // Board choices for the settings editor, from the connector's boards command.
  const boardOptions = boards => (boards || []).slice(0, 64).map(b => ({value: String(b.id), label: b.name, ...(b.project ? {detail: b.project} : {})}));

  root.JiraModel = {MAX_AGE, settings, mode, query, title, localDay, daysBetween, dateLabel, dueLabel, updatedLabel, ageLabel,
    typeTone, priority, browseUrl, row, groups, list, count, stats, sprintSummary, paneState, freshness, boardOptions};
})(globalThis);
