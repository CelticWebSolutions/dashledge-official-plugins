// GitHub view model: pure functions from the connector's snapshot and this placement's
// settings to rows and labels. No DOM, no clock of its own: `now` is always passed in.
(function (root) {
  const MINUTE = 60 * 1000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
  const HOURS = [6, 24, 72, 168];
  // Data older than this is shown as stale.
  const MAX_AGE = {prs: 5 * MINUTE, runs: 10 * MINUTE};

  function settings(values) {
    const v = values && typeof values === 'object' ? values : {};
    const owners = Array.isArray(v.owners) && v.owners.length && !v.owners.includes('*') ? v.owners.filter(o => typeof o === 'string') : ['*'];
    const hours = HOURS.includes(Number(v.hours)) ? Number(v.hours) : 24;
    const first = ['auto', 'review', 'mine', 'actions'].includes(v.first) ? v.first : 'auto';
    const appearance = v.appearance === 'light' || v.appearance === 'dark' ? v.appearance : 'auto';
    return {owners, contributed: v.contributed === true, hours, counts: v.counts !== false, first, appearance};
  }

  // Light or dark: this placement's Appearance, or Dashledge's theme when it's Automatic.
  function mode(prefs, theme) {
    if (prefs?.appearance === 'light' || prefs?.appearance === 'dark') return prefs.appearance;
    return theme?.mode === 'light' ? 'light' : 'dark';
  }
  // What the connector is asked for: the settings that change what it reads.
  const watched = prefs => ({owners: prefs.owners, contributed: prefs.contributed, hours: prefs.hours});

  // An item belongs to the placement when its owner was chosen. A choice that no longer
  // exists (a saved owner not offered now) matches nothing rather than everything.
  const chosen = (item, owners) => owners.includes('*') || owners.includes(item.ownerKey);
  const byOwner = (items, owners) => (Array.isArray(items) ? items : []).filter(i => i && chosen(i, owners));

  // ---- Times ------------------------------------------------------------------------------

  // Elapsed or run time, at a granularity that doesn't flicker: seconds under a minute.
  function duration(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '';
    const s = Math.floor(ms / 1000);
    if (s < 60) return s + ' s';
    const m = Math.floor(s / 60);
    if (m < 60) return m + ' min';
    const h = Math.floor(m / 60);
    if (h < 24) return h + ' h ' + String(m % 60).padStart(2, '0') + ' min';
    return Math.floor(h / 24) + ' d ' + (h % 24) + ' h';
  }
  // Running time on a live row: whole minutes, so the row changes once a minute.
  function elapsed(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '';
    if (ms < MINUTE) return '<1 min';
    return duration(Math.floor(ms / MINUTE) * MINUTE);
  }
  function ago(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '';
    if (ms < MINUTE) return 'just now';
    if (ms < HOUR) return Math.floor(ms / MINUTE) + ' min ago';
    if (ms < DAY) return Math.floor(ms / HOUR) + ' h ago';
    return Math.floor(ms / DAY) + ' d ago';
  }
  // Short ages for row asides: "4m", "3h", "2d".
  function age(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '';
    if (ms < HOUR) return Math.max(1, Math.floor(ms / MINUTE)) + 'm';
    if (ms < DAY) return Math.floor(ms / HOUR) + 'h';
    return Math.floor(ms / DAY) + 'd';
  }

  // ---- Pull requests ----------------------------------------------------------------------

  // The checks rollup as the row's icon: passing, failing, running, or none.
  function checks(state) {
    if (state === 'SUCCESS') return {tone: 'pass', label: 'Checks passing'};
    if (state === 'FAILURE' || state === 'ERROR') return {tone: 'fail', label: 'Checks failing'};
    if (state === 'PENDING' || state === 'EXPECTED') return {tone: 'pending', label: 'Checks running'};
    return {tone: 'none', label: 'No checks'};
  }

  // Badges after the title, most urgent first. UNKNOWN mergeability is GitHub still working
  // it out, which resolves on a later read, so it isn't shown as a conflict.
  function badges(pr) {
    const out = [];
    if (pr.draft) out.push({tone: 'muted', label: 'Draft'});
    if (pr.mergeable === 'CONFLICTING') out.push({tone: 'fail', label: 'Conflicts'});
    if (pr.review === 'CHANGES_REQUESTED') out.push({tone: 'warn', label: 'Changes requested'});
    else if (pr.review === 'APPROVED') out.push({tone: 'pass', label: 'Approved'});
    else if (pr.review === 'REVIEW_REQUIRED' && !pr.draft) out.push({tone: 'muted', label: 'Review required'});
    return out;
  }

  // How much a pull request of yours needs you: failing checks, then conflicts, then
  // changes requested, then running checks; drafts last.
  function urgency(pr) {
    if (pr.draft) return 5;
    if (pr.checks === 'FAILURE' || pr.checks === 'ERROR') return 0;
    if (pr.mergeable === 'CONFLICTING') return 1;
    if (pr.review === 'CHANGES_REQUESTED') return 2;
    if (pr.review === 'APPROVED' && pr.checks !== 'PENDING') return 3;
    return 4;
  }

  function prRow(pr, now, mine) {
    const c = checks(pr.checks);
    return {
      key: pr.key, url: pr.url, title: pr.title,
      repo: pr.repo, number: '#' + pr.number,
      meta: pr.repo + ' #' + pr.number + (mine || !pr.author ? '' : ' · ' + pr.author),
      when: age(now - pr.updatedAt), whenLabel: 'Updated ' + ago(now - pr.updatedAt),
      checks: c.tone, checksLabel: c.label, badges: badges(pr), draft: pr.draft,
      label: [pr.title, pr.repo + ' pull request ' + pr.number, c.label, ...badges(pr).map(b => b.label), 'updated ' + ago(now - pr.updatedAt)].join(', '),
    };
  }
  function reviewRows(prs, prefs, now) {
    return byOwner(prs, prefs.owners).sort((a, b) => b.updatedAt - a.updatedAt).map(pr => prRow(pr, now, false));
  }
  function mineRows(prs, prefs, now) {
    return byOwner(prs, prefs.owners).sort((a, b) => urgency(a) - urgency(b) || b.updatedAt - a.updatedAt).map(pr => prRow(pr, now, true));
  }

  // ---- Actions ----------------------------------------------------------------------------

  const STATUS = {queued: 'Queued', waiting: 'Waiting', requested: 'Requested', pending: 'Pending', in_progress: 'Running'};
  const FAILED = {failure: 'Failed', timed_out: 'Timed out', startup_failure: 'Couldn’t start'};

  function runRow(r, now) {
    const running = r.status === 'in_progress';
    const done = r.status === 'completed';
    const took = done ? duration(r.updatedAt - r.startedAt) : '';
    return {
      key: r.key, url: r.url, workflow: r.workflow,
      title: r.title || r.workflow,
      meta: [r.repo, r.branch, r.actor].filter(Boolean).join(' · '),
      repo: r.repo || '', branch: r.branch || '', actor: r.actor || '',
      state: done ? 'failed' : running ? 'running' : 'queued',
      phase: done ? (FAILED[r.conclusion] || 'Failed') : (STATUS[r.status] || 'Running'),
      when: done ? age(now - r.createdAt) : elapsed(now - r.startedAt),
      detail: done ? took : '',
      attempt: r.attempt > 1 ? 'Attempt ' + r.attempt : '',
      label: [r.workflow, r.title, r.repo, r.branch, done ? (FAILED[r.conclusion] || 'Failed') + ' ' + ago(now - r.createdAt) + (took ? ', took ' + took : '') : (STATUS[r.status] || 'Running') + ' for ' + elapsed(now - r.startedAt)].filter(Boolean).join(', '),
    };
  }
  function activeRows(runs, prefs, now) {
    return byOwner(runs, prefs.owners)
      .sort((a, b) => (a.status === 'in_progress' ? 0 : 1) - (b.status === 'in_progress' ? 0 : 1) || b.startedAt - a.startedAt)
      .map(r => runRow(r, now));
  }
  // Failures inside this placement's window, newest first, without ones fixed since.
  function failedRows(runs, prefs, now) {
    const from = now - prefs.hours * HOUR;
    return byOwner(runs, prefs.owners).filter(r => !r.fixed && r.createdAt >= from)
      .sort((a, b) => b.createdAt - a.createdAt).map(r => runRow(r, now));
  }

  // ---- States -----------------------------------------------------------------------------

  // A section ({at, error}) as the pane shows it: loading, failed, or ready (maybe stale).
  function paneState(s, now, maxAge) {
    if (!s || !s.at) {
      if (s && s.error) return {kind: 'failed', error: s.error.message, auth: s.error.kind === 'auth', fix: fix(s.error)};
      return {kind: 'loading'};
    }
    const old = now - s.at > maxAge;
    const note = s.error ? (old ? 'Last updated ' + ago(now - s.at) + ' · ' : '') + s.error.message : old ? 'Last updated ' + ago(now - s.at) : '';
    return {kind: 'ready', stale: Boolean(s.error) || old, note, auth: s.error?.kind === 'auth'};
  }
  // What a failure offers: check the connection when the token or address is the problem (a
  // refused token, one without a permission or SSO, a page that isn't GitHub), else Retry.
  const fix = error => (['auth', 'sso', 'forbidden', 'format'].includes(error?.kind) ? 'connection' : 'retry');

  // The header's status chip.
  function freshness(data, now) {
    if (!data || !data.prs || (!data.prs.at && !data.prs.error)) return {kind: 'loading', label: 'Connecting'};
    const hold = (data.accounts || []).map(a => a.hold).filter(Boolean).sort((a, b) => a - b)[0];
    if (hold) return {kind: 'stale', label: 'Rate limited', short: 'Paused', note: 'GitHub’s rate limit was reached. Reading again ' + until(hold - now) + '.', auth: false};
    const prs = paneState(data.prs, now, MAX_AGE.prs);
    const runs = paneState(data.runs, now, MAX_AGE.runs);
    const worst = [prs, runs].find(p => p.kind === 'failed' || p.stale);
    if (worst) {
      const at = data.prs.at || 0;
      return {kind: 'stale', label: at ? 'Updated ' + ago(now - at) : 'Not updated', short: at ? age(now - at) + ' ago' : 'Failed',
        note: worst.note || worst.error || '', auth: Boolean(worst.auth)};
    }
    if ((data.runs?.active || []).length) return {kind: 'live', label: 'Live'};
    return {kind: 'idle', label: 'Up to date'};
  }
  const until = ms => (ms <= MINUTE ? 'in under a minute' : 'in ' + Math.ceil(ms / MINUTE) + ' min');

  // A list's count, "25+" when GitHub has more than the widget read.
  const countLabel = (n, more) => String(n) + (more && n > 0 ? '+' : '');

  // The header's figures: what needs you, then what's moving. `more` is {review} from the
  // connector: GitHub has more review requests than it read.
  function stats(rows, more) {
    const out = [];
    const failing = rows.mine.filter(r => r.checks === 'fail').length;
    out.push({text: countLabel(rows.review.length, more?.review) + ' to review', tone: rows.review.length ? 'accent' : ''});
    if (failing) out.push({text: failing + ' failing', tone: 'fail'});
    if (rows.active.length) out.push({text: rows.active.length + ' running', tone: ''});
    if (rows.failed.length) out.push({text: plural(rows.failed.length, 'failed run', 'failed runs'), tone: 'warn'});
    return out;
  }
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

  // Which pane a small placement opens on.
  function firstPane(pref, rows) {
    if (pref !== 'auto') return pref;
    if (rows.review.length) return 'review';
    if (rows.mine.some(r => r.checks === 'fail' || r.badges.some(b => b.label === 'Conflicts'))) return 'mine';
    if (rows.active.length || rows.failed.length) return 'actions';
    return 'mine';
  }

  // Counts under Actions: "12" or "50+", with the page each opens. With connections on
  // several sites (GitHub.com and an Enterprise Server), each site gets its own pair, named
  // by its host and opening that site's pages.
  function counts(c, web) {
    if (!c) return [];
    const pair = (x, site, host) => {
      const base = typeof site === 'string' && /^https:\/\//.test(site) ? site.replace(/\/?$/, '/') : 'https://github.com/';
      const suffix = host ? ' · ' + host : '';
      return [
        {key: 'assigned' + suffix, label: 'Assigned issues' + suffix, value: x.assigned === null || x.assigned === undefined ? '–' : String(x.assigned), url: base + 'issues/assigned', note: ''},
        {key: 'notifications' + suffix, label: 'Notifications' + suffix, value: x.notifications === null || x.notifications === undefined ? '–' : x.notifications + (x.more ? '+' : ''), url: base + 'notifications', note: x.unavailable || ''},
      ];
    };
    const sites = Array.isArray(c.sites) ? c.sites.filter(x => x && typeof x.web === 'string') : [];
    if (sites.length > 1) return sites.flatMap(x => pair(x, x.web, String(x.host || '').slice(0, 60)));
    return pair(c, web ?? c.web, '');
  }

  // Repositories whose runs couldn't be read, while others could: a note under Actions.
  function runsNote(runs) {
    const list = Array.isArray(runs?.problems) ? runs.problems : [];
    if (!list.length) return '';
    const first = list[0];
    const name = String(first.repo || '');
    const what = first.kind === 'sso' ? 'needs the token authorized for single sign-on' : first.message || 'couldn’t be read';
    return name + (list.length > 1 ? ' and ' + (list.length - 1) + ' more' : '') + ': ' + what;
  }

  // Options for the owners setting, as the connector found them.
  function offer(owners) {
    return (Array.isArray(owners) ? owners : [])
      .filter(o => o && typeof o.value === 'string' && /^[A-Za-z0-9.:\/@_-]{1,128}$/.test(o.value))
      .slice(0, 64).map(o => ({value: o.value, label: String(o.label || o.value).slice(0, 80), ...(o.detail ? {detail: String(o.detail).slice(0, 80)} : {})}));
  }

  // Only GitHub pages open: the URLs come from GitHub's replies, so check them anyway.
  function linkable(url, accounts) {
    if (typeof url !== 'string' || !/^https:\/\/[^/@]+\//.test(url)) return false;
    const origin = url.slice(0, url.indexOf('/', 8));
    return origin === 'https://github.com' || (accounts || []).some(a => typeof a.web === 'string' && a.web.replace(/\/$/, '') === origin);
  }

  root.GitHubModel = {MAX_AGE, settings, mode, watched, byOwner, duration, elapsed, ago, age, checks, badges, urgency, countLabel, runsNote, reviewRows, mineRows, activeRows, failedRows, runRow, paneState, freshness, stats, firstPane, counts, offer, linkable};
})(typeof window !== 'undefined' ? window : globalThis);
