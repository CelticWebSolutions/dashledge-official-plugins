// Tailscale view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads the tailnet's devices and emits
// {connected, tailnet, devices}. This view flags them by its placement's settings and
// draws the tailnet's counts, the machines that need attention and the machine list,
// laid out like the Machines page of Tailscale's admin console.
(function () {
  const M = window.TailscaleModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);
  // The most machines the hero's dot field draws; a larger tailnet shows the proportion.
  const FIELD_MAX = 96;
  // Flag tones in Tailscale's badge colours.
  const BADGE = {danger: 'red', warning: 'yellow', update: 'blue', info: 'gray'};

  let data = null, stopped = '', prefs = M.settings(D.settings?.values), shown = '', chosen = false;

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  const node = (tag, className, text) => { const el = document.createElement(tag); if (className) el.className = className; if (text !== undefined) el.textContent = text; return el; };

  // Keyed reuse, so a refresh never rebuilds rows or loses the scroll position.
  function reconcile(list, rows, make, fill) {
    const existing = new Map([...list.children].map(el => [el.dataset.key, el]));
    rows.forEach((row, i) => {
      let el = existing.get(row.key);
      if (el) existing.delete(row.key); else { el = make(); el.dataset.key = row.key; }
      fill(el, row);
      if (list.children[i] !== el) list.insertBefore(el, list.children[i] || null);
    });
    for (const el of existing.values()) el.remove();
  }

  // One machine: name and flags, owner and tags, its 100.x address, OS and version, and
  // Connected or when it was last seen.
  function makeRow() {
    const li = node('li', 'device');
    const who = node('div', 'who');
    const name = node('p', 'name');
    name.append(node('span', 'state'), node('span', 'name-text'));
    const owner = node('p', 'owner');
    owner.append(node('span', 'os-inline'), node('span', 'user'), node('span', 'tags'));
    who.append(name, owner, node('ul', 'flags'));
    const os = node('p', 'os');
    os.append(node('span', 'os-name'), node('span', 'ver'));
    const seen = node('p', 'seen');
    seen.append(node('span', 'seen-dot'), node('span', 'seen-text'));
    li.append(who, node('p', 'ip'), os, seen);
    return li;
  }

  function fillTags(box, tags) {
    const key = tags.join('\n');
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.replaceChildren(...tags.map(t => {
      const pill = node('span', 'tag');
      pill.append(node('b', '', 'tag:'), node('span', '', t));
      return pill;
    }));
  }

  // `only` limits the flags to those that need attention, for the attention list.
  const fillWith = only => (li, row) => {
    li.dataset.status = row.status;
    li.dataset.tone = row.tone || '';
    set(li.querySelector('.name-text'), row.name);
    set(li.querySelector('.ip'), row.ip || '—');
    set(li.querySelector('.os-inline'), row.os || '');
    set(li.querySelector('.user'), row.user || '');
    fillTags(li.querySelector('.tags'), row.tags || []);
    set(li.querySelector('.os-name'), row.os || '—');
    set(li.querySelector('.ver'), row.version || '');
    const seenText = row.status === 'online' ? 'Connected' : row.seen === 'Never' ? 'Never connected' : row.seen === '—' ? 'Unknown' : row.seen;
    set(li.querySelector('.seen-text'), seenText);
    li.querySelector('.seen').dataset.last = String(row.status !== 'online' && row.seen !== 'Never' && row.seen !== '—');
    const flags = only ? row.flags.filter(f => f.attention) : row.flags;
    const box = li.querySelector('.flags');
    const key = JSON.stringify(flags.map(f => [f.tone, f.text]));
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      box.replaceChildren(...flags.map(f => {
        const item = node('li', 'badge', f.text);
        item.dataset.color = BADGE[f.tone] || 'gray';
        return item;
      }));
    }
    li.setAttribute('aria-label', [row.name, row.status === 'online' ? 'connected' : row.status === 'offline' ? 'offline, last seen ' + row.seen : 'status unknown', row.ip, row.os, row.user, ...(row.tags || []).map(t => 'tag ' + t), ...flags.map(f => f.text)].filter(Boolean).join(', '));
  };

  // The hero's field: a dot per machine, connected first, ringed where one needs attention.
  function drawField(rows) {
    const field = $('field');
    const shownRows = rows.length > FIELD_MAX ? sample(rows, FIELD_MAX) : rows;
    const key = shownRows.map(r => r.status[0] + (r.attention ? r.tone[0] : '')).join('');
    if (field.dataset.key === key) return;
    field.dataset.key = key;
    field.dataset.size = shownRows.length <= 24 ? 'large' : shownRows.length <= 48 ? 'medium' : 'small';
    field.replaceChildren(...shownRows.map(r => {
      const dot = node('i');
      dot.dataset.status = r.status;
      if (r.attention) dot.dataset.tone = r.tone;
      return dot;
    }));
  }
  // An evenly spaced pick that keeps the online/offline proportion of a sorted list.
  function sample(rows, n) {
    const out = [];
    for (let i = 0; i < n; i++) out.push(rows[Math.floor(i * rows.length / n)]);
    return out;
  }

  function drawHeader(now) {
    const name = data?.connected ? D.displayName(data.tailnet) || '' : '';
    set($('server'), name);
    const f = data?.connected ? M.freshness(data.devices, now) : {kind: 'loading', label: data ? 'Not set up' : 'Connecting', short: '', note: ''};
    const status = $('status');
    status.dataset.kind = f.kind;
    set($('statusText'), f.label);
    set($('statusShort'), f.short || '');
    status.title = f.note || '';
    // A refused token, or one that can't see the tailnet, is the connection's to fix.
    const retryButton = $('statusRetry');
    retryButton.hidden = f.kind !== 'stale';
    set(retryButton, f.auth ? 'Check connection' : 'Retry');
    retryButton.toggleAttribute('data-fix', Boolean(f.auth));
    retryButton.toggleAttribute('data-retry', !f.auth);
    status.dataset.fix = String(Boolean(f.auth));
  }

  function show(id) {
    for (const panel of ['loading', 'unconnected', 'unavailable', 'stopped']) $(panel).hidden = panel !== id;
    $('stage').hidden = Boolean(id);
    $('main').dataset.state = id || 'ready';
  }

  function select(pane) {
    shown = pane;
    $('main').dataset.show = pane;
    $('tabAttention').setAttribute('aria-pressed', String(pane === 'attention'));
    $('tabAll').setAttribute('aria-pressed', String(pane === 'all'));
  }

  // The machine table's columns follow its own width, in reference pixels: all four,
  // then the OS folds into the owner line, then the address and last seen stack.
  const scale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--px-scale')) || 1;
  function fitTable() {
    const pane = $('allPane');
    const width = pane.clientWidth / scale();
    pane.dataset.cols = width >= 840 ? 'full' : width >= 600 ? 'mid' : 'narrow';
  }
  const short = () => matchMedia('(max-height:420px)').matches;

  function draw() {
    const now = Date.now();
    drawHeader(now);
    if (stopped && !data) {
      set($('stoppedText'), 'The Tailscale connector stopped: ' + stopped);
      return show('stopped');
    }
    if (!data) return show('loading');
    if (!data.connected) return show('unconnected');
    const s = M.listState(data.devices, now);
    if (s.kind === 'loading') return show('loading');
    if (s.kind === 'failed') {
      const kind = data.devices.error?.kind;
      set($('unavailableTitle'), kind === 'auth' ? 'Tailscale refused the token' : kind === 'forbidden' ? 'This token can’t list machines' : kind === 'missing' ? 'No tailnet for this token' : kind === 'limited' ? 'Tailscale asked for fewer requests' : 'Tailscale is unavailable');
      set($('unavailableText'), s.error);
      $('unavailable').querySelector('[data-fix]').hidden = !s.auth;
      return show('unavailable');
    }
    show('');

    const all = M.rows(data.devices.items, prefs, now);
    const attention = M.attention(all);
    const c = M.counts(all);
    set($('tailnet'), D.displayName(data.tailnet) || 'Your tailnet');
    set($('onlineCount'), String(c.online));
    set($('ofCount'), c.all ? '/' + c.all : '');
    set($('onlineUnit'), c.all ? (c.all === 1 ? 'machine connected' : 'machines connected') : 'no machines');
    set($('offlineCount'), String(c.offline + c.unknown));
    set($('attentionCount'), String(c.attention));
    set($('attentionWord'), c.attention === 1 ? 'needs attention' : 'need attention');
    const figure = $('figures').querySelector('[data-kind=attention]');
    figure.dataset.some = String(c.attention > 0);
    figure.dataset.tone = attention[0]?.tone || '';
    $('reading').setAttribute('aria-label', c.online + ' of ' + c.all + ' machines connected');
    $('main').dataset.calm = String(!attention.length);
    drawField(all);

    set($('tabAttentionCount'), attention.length ? String(attention.length) : '');
    set($('tabAllCount'), c.all ? String(c.all) : '');
    set($('attentionPaneCount'), attention.length ? String(attention.length) : '');
    const hidden = (data.devices.total || 0) - (data.devices.items?.length || 0);
    set($('allCount'), c.all ? String(c.all) + (hidden > 0 ? ' · ' + hidden + ' more not shown' : '') : '');

    $('attentionList').hidden = !attention.length;
    $('attentionEmpty').hidden = attention.length > 0;
    set($('attentionEmptyText'), c.all ? (c.all === 1 ? 'The machine looks healthy.' : 'All ' + c.all + ' machines look healthy.') : 'Nothing needs attention.');
    reconcile($('attentionList'), attention, makeRow, fillWith(true));

    const sharedHidden = !prefs.shared && (data.devices.items || []).some(d => d.external);
    $('allList').hidden = !all.length;
    $('allPane').querySelector('.thead').hidden = !all.length;
    $('allEmpty').hidden = all.length > 0;
    set($('allEmptyTitle'), sharedHidden ? 'Only shared machines' : 'No machines yet');
    set($('allEmptyText'), sharedHidden ? 'Every machine here is shared in from another tailnet, and those are hidden.' : 'Machines appear here once they join this tailnet.');
    $('allEmptyButton').hidden = !sharedHidden;
    reconcile($('allList'), all, makeRow, fillWith(false));

    // A small placement opens on Attention when something needs it, else on Machines,
    // decided once the list is in; then it stays where the user puts it. A short one has
    // no tabs, so it always shows what needs attention, or every machine when nothing does.
    if (short()) select(M.firstPane(all));
    else if (!chosen) { select(M.firstPane(all)); chosen = true; }
    else if (!shown) select('attention');
    fitTable();
    fitShort();
    fitLists();
  }

  // A scrolling list ends on a whole row: its height stops at the last row that fits from
  // where it's scrolled to, so the card's edge never cuts a row in half.
  function fitList(list) {
    list.style.height = '';
    if (list.hidden || short() || !list.children.length) return;
    const card = list.closest('.card');
    const style = getComputedStyle(card);
    const room = card.getBoundingClientRect().bottom - parseFloat(style.borderBottomWidth) - list.getBoundingClientRect().top;
    if (room <= 0) return;
    const top = list.scrollTop;
    // Measured with fractional rects: rounded offsets would leave a sliver of the next row.
    const origin = list.getBoundingClientRect().top - top;
    let end = 0;
    for (const li of list.children) {
      if (li.offsetParent !== list) continue;
      const r = li.getBoundingClientRect();
      const start = r.top - origin, bottom = r.bottom - origin;
      if (start < top - 0.5) continue;
      if (bottom - top <= room + 0.5) end = bottom; else break;
    }
    if (end > top) list.style.height = Math.floor((end - top) * 100) / 100 + 'px';
  }
  function fitLists() { fitList($('attentionList')); fitList($('allList')); }

  // A short placement has no room to scroll: it shows only the rows that fit whole.
  function fitShort() {
    const isShort = short();
    for (const list of [$('attentionList'), $('allList')]) {
      for (const li of list.children) li.dataset.fits = 'true';
      if (!isShort) continue;
      // The card sizes to its rows, so measure against the stage it must stay inside.
      const bottom = Math.min(list.getBoundingClientRect().bottom, $('stage').getBoundingClientRect().bottom - 1) + 0.5;
      const cut = [...list.children].filter(li => li.getBoundingClientRect().bottom > bottom);
      for (const li of cut) li.dataset.fits = 'false';
    }
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    draw();
  }

  D.subscribe(state => {
    prefs = M.settings(state.settings);
    document.documentElement.dataset.mode = state.theme?.mode === 'light' ? 'light' : 'dark';
    draw();
  });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'devices' in next) data = next;
    draw();
  });

  window.addEventListener('resize', draw);
  // After a scroll settles on a row, end the list on a whole row again.
  for (const list of [$('attentionList'), $('allList')]) {
    let settle = 0;
    list.addEventListener('scroll', () => { clearTimeout(settle); settle = setTimeout(() => fitList(list), 160); }, {passive: true});
  }
  // Where the chip has no room for its button, the stale chip itself retries, or opens the
  // connection when the token is the problem.
  $('status').addEventListener('click', event => {
    if ($('status').dataset.kind !== 'stale' || event.target.closest('button')) return;
    if ($('status').dataset.fix === 'true') D.settings.open(); else retry();
  });
  for (const tab of [$('tabAttention'), $('tabAll')]) tab.addEventListener('click', () => { chosen = true; select(tab.dataset.pane); });
  document.addEventListener('click', event => {
    const target = event.target.closest('button');
    if (!target) return;
    if (target.hasAttribute('data-retry')) retry();
    if (target.hasAttribute('data-settings') || target.hasAttribute('data-fix')) D.settings.open();
  });
  // Keep "3 min ago" and key expiry true while nothing new arrives.
  setInterval(draw, 60 * 1000);

  draw();
})();
