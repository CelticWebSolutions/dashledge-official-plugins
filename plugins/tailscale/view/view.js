// Tailscale view. It runs in a sandboxed frame and reaches Dashledge only through
// window.Dashledge. The connector reads the tailnet's devices and emits
// {connected, tailnet, devices}. This view flags them by its placement's settings and
// draws the counts, the devices that need attention and the whole list.
(function () {
  const M = window.TailscaleModel;
  const D = window.Dashledge;
  const $ = id => document.getElementById(id);

  let data = null, stopped = '', prefs = M.settings(D.settings?.values), shown = '', chosen = false;

  function set(el, text) { if (el.textContent !== text) el.textContent = text; }
  const html = markup => { const t = document.createElement('template'); t.innerHTML = markup.trim(); return t.content.firstChild; };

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

  const makeRow = () => html(`
    <li class="dl-row device">
      <span class="state" aria-hidden="true"></span>
      <p class="name"></p><p class="ip"></p>
      <p class="meta"></p><p class="seen"></p>
      <ul class="flags"></ul>
    </li>`);

  // `only` limits the flags to those that need attention, for the attention list.
  const fillWith = only => (li, row) => {
    li.dataset.status = row.status;
    set(li.querySelector('.name'), row.name);
    set(li.querySelector('.ip'), row.ip);
    set(li.querySelector('.meta'), [row.os, row.owner].filter(Boolean).join(' · '));
    set(li.querySelector('.seen'), row.seen);
    const flags = only ? row.flags.filter(f => f.attention) : row.flags;
    const box = li.querySelector('.flags');
    const key = JSON.stringify(flags.map(f => [f.tone, f.text]));
    if (box.dataset.key !== key) {
      box.dataset.key = key;
      box.replaceChildren(...flags.map(f => {
        const item = document.createElement('li');
        item.className = 'flag';
        item.dataset.tone = f.tone;
        item.textContent = f.text;
        return item;
      }));
    }
    li.setAttribute('aria-label', [row.name, row.status === 'online' ? 'online' : row.status === 'offline' ? 'offline, last seen ' + row.seen : 'status unknown', row.ip, ...flags.map(f => f.text)].filter(Boolean).join(', '));
  };

  function drawHeader(now) {
    set($('server'), data?.connected ? D.displayName(data.tailnet) || '' : '');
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
      set($('unavailableText'), s.error);
      $('unavailable').querySelector('[data-fix]').hidden = !s.auth;
      return show('unavailable');
    }
    show('');

    const all = M.rows(data.devices.items, prefs, now);
    const attention = M.attention(all);
    const c = M.counts(all);
    set($('onlineCount'), String(c.online));
    set($('onlineUnit'), c.all ? 'of ' + c.all + ' online' : 'online');
    set($('offlineCount'), String(c.offline + c.unknown));
    set($('attentionCount'), String(c.attention));
    set($('attentionWord'), c.attention === 1 ? 'needs attention' : 'need attention');
    const figure = $('figures').querySelector('[data-kind=attention]');
    figure.dataset.some = String(c.attention > 0);
    figure.dataset.tone = attention[0]?.tone || '';
    $('reading').setAttribute('aria-label', c.online + ' of ' + c.all + ' devices online');
    $('main').dataset.calm = String(!attention.length);

    set($('tabAttentionCount'), attention.length ? String(attention.length) : '');
    set($('tabAllCount'), c.all ? String(c.all) : '');
    const hidden = (data.devices.total || 0) - (data.devices.items?.length || 0);
    set($('allCount'), c.all ? c.all + (c.all === 1 ? ' device' : ' devices') + (hidden > 0 ? ' · ' + hidden + ' more not shown' : '') : '');

    $('attentionList').hidden = !attention.length;
    $('attentionEmpty').hidden = attention.length > 0;
    set($('attentionEmpty'), c.all ? 'Nothing needs attention. All ' + c.all + (c.all === 1 ? ' device looks fine.' : ' devices look fine.') : 'Nothing needs attention.');
    reconcile($('attentionList'), attention, makeRow, fillWith(true));

    const sharedHidden = !prefs.shared && (data.devices.items || []).some(d => d.external);
    $('allList').hidden = !all.length;
    $('allEmpty').hidden = all.length > 0;
    set($('allEmptyText'), sharedHidden ? 'Only devices shared in from other tailnets are here, and they’re hidden.' : 'This tailnet has no devices yet.');
    $('allEmptyButton').hidden = !sharedHidden;
    reconcile($('allList'), all, makeRow, fillWith(false));

    // A small placement opens on Attention when something needs it, else on All, decided
    // once the list is in; then it stays where the user puts it.
    if (!chosen) { select(M.firstPane(all)); chosen = true; }
    else if (!shown) select('attention');
  }

  async function retry() {
    stopped = '';
    try { await D.command('refresh', {}); } catch (error) { stopped = String(error?.message || error); }
    draw();
  }

  D.subscribe(state => {
    prefs = M.settings(state.settings);
    draw();
  });
  D.onData(({data: next, error}) => {
    stopped = error ? String(error) : '';
    if (next && typeof next === 'object' && 'devices' in next) data = next;
    draw();
  });

  window.addEventListener('resize', draw);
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
