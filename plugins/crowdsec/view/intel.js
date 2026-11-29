// Intel: who is attacking, with what, and who is banned now, with an Unban that asks twice.
(function (root) {
  'use strict';
  const M = root.CrowdModel, C = root.CrowdCanvas;
  const $ = id => document.getElementById(id);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

  let model = null, serverName = 'CrowdSec', accent = '#2de2e6', running = false;
  let armed = null, armedTimer = 0;
  const pending = new Set();
  let unban = null;

  function bars(listId, rows, render) {
    const list = $(listId);
    const max = Math.max(1, ...rows.map(r => r.count));
    list.replaceChildren(...rows.slice(0, 12).map(r => {
      const li = el('li', 'bar-row');
      li.style.setProperty('--fill', (r.count / max).toFixed(3));
      const label = el('span', 'bar-label');
      render(label, r);
      li.append(label, el('span', 'bar-count', M.number(r.count)));
      return li;
    }));
    if (!rows.length) list.replaceChildren(el('li', 'dl-empty', 'Nothing yet.'));
  }

  function chart() {
    const canvas = $('intel-chart');
    if (!canvas || !model || !running) return;
    const {ctx: g, w, h} = C.fit(canvas);
    g.clearRect(0, 0, w, h);
    const b = model.buckets, max = Math.max(1, ...b);
    const gap = Math.max(2, w / b.length * 0.18), bw = w / b.length - gap;
    b.forEach((v, i) => {
      const bh = v ? Math.max(3, (v / max) * (h - 18)) : 2;
      g.fillStyle = accent;
      g.globalAlpha = i === b.length - 1 ? 1 : 0.55;
      g.fillRect(i * (bw + gap) + gap / 2, h - bh, bw, bh);
    });
    g.globalAlpha = 1;
    g.fillStyle = 'rgba(255,255,255,0.55)';
    g.font = `${Math.max(11, h * 0.12)}px -apple-system, system-ui, sans-serif`;
    g.textBaseline = 'top';
    g.fillText(`peak ${M.number(max)} ${model.hours <= 1 ? 'per 5 min' : model.hours <= 6 ? 'per 15 min' : 'per hour'}`, 0, 0);
  }

  function disarm() { armed = null; clearTimeout(armedTimer); renderBans(); }

  async function onUnban(ip) {
    if (armed !== ip) {
      armed = ip;
      clearTimeout(armedTimer);
      armedTimer = setTimeout(disarm, 5000);
      renderBans();
      return;
    }
    armed = null; clearTimeout(armedTimer);
    pending.add(ip);
    renderBans();
    try {
      await unban(ip);
    } catch (error) {
      pending.delete(ip);
      renderBans(`${ip}: ${error.message || error}`);
      return;
    }
    pending.delete(ip);
    renderBans();
  }

  function renderBans(error) {
    if (!model) return;
    const list = $('intel-bans');
    $('intel-bans-count').textContent = model.bans.length ? `· ${M.number(model.bans.length)}` : '';
    const rows = model.bans.slice(0, 60).map(b => {
      const li = el('li', 'ban-row');
      const who = el('div', 'ban-who');
      who.append(el('span', 'ban-flag', M.flag(b.cc)), el('span', 'ban-ip', b.ip));
      const why = el('div', 'ban-why dl-caption', `${M.scenarioLabel(b.scenario)} · ${b.type} · ${M.remaining(b.until, model.now)} left`);
      const button = el('button', 'dl-button ban-action');
      button.type = 'button';
      const busy = pending.has(b.ip);
      button.textContent = busy ? 'Unbanning…' : armed === b.ip ? 'Tap to confirm' : 'Unban';
      button.classList.toggle('armed', armed === b.ip);
      button.disabled = busy;
      button.setAttribute('aria-label', armed === b.ip ? `Confirm unbanning ${b.ip}` : `Unban ${b.ip}`);
      button.addEventListener('click', () => onUnban(b.ip));
      li.append(who, why, button);
      return li;
    });
    if (error) rows.unshift(el('li', 'dl-error', error));
    if (!model.bans.length) rows.push(el('li', 'dl-empty', 'No IP is banned right now.'));
    list.replaceChildren(...rows);
  }

  function render() {
    if (!model) return;
    $('intel-server').textContent = serverName;
    const t = model.totals;
    const span = model.spanText;
    $('intel-summary').textContent = t.alerts
      ? `${M.number(t.alerts)} attacks from ${M.number(t.ips)} IPs in ${M.number(t.countries)} countries in ${span} · DEFCON ${model.defcon}`
      : `No attacks in ${span}.`;
    bars('intel-countries', model.countries, (label, c) => { label.append(el('span', 'flag', M.flag(c.cc)), el('span', '', c.name)); });
    bars('intel-scenarios', model.scenarios, (label, s) => {
      label.append(el('span', '', s.label));
      if (s.author) label.append(el('span', 'bar-sub', s.author));
    });
    bars('intel-attackers', model.attackers, (label, a) => {
      label.append(el('span', 'flag', M.flag(a.cc)), el('span', 'mono', a.ip));
      if (a.as) label.append(el('span', 'bar-sub', a.as));
    });
    renderBans();
    chart();
  }

  root.CrowdIntel = {
    init({onUnban: handler}) { unban = handler; },
    setModel(next) { model = next; if (running) render(); },
    setServer(name, color) { serverName = name; accent = color || accent; if (running) render(); },
    start() { running = true; render(); },
    stop() { running = false; disarm(); },
    resize() { chart(); },
  };
})(window);
