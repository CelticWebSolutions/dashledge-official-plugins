// A league's table, opened from its name in the ticker. Drawn as the ground's standings
// board: position, crest, club, the record and points, with the places that qualify or go
// down striped in ESPN's colours. A long table runs over as many columns as the frame
// holds, so every club stays on screen without scrolling on the Edge.
(() => {
  const K = window.__pitchKit;
  const {esc} = K;
  const app = document.getElementById('app');

  const back = () => `<button type="button" class="mc-back" data-act="close-table" aria-label="Back to the scores"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button>`;
  const signed = n => (n == null ? '' : n > 0 ? `+${n}` : String(n));

  function render(key) {
    const L = K.LEAGUE[key];
    if (!L) return false;
    const w = K.words(), table = K.state.data?.tables?.[key];
    const s = K.scale(), width = innerWidth / s, height = innerHeight / s;
    // Columns to show, widest first left out: a narrow table keeps P, GD and points.
    const full = width >= 760;
    const cols = full ? ['played', 'won', 'drawn', 'lost', 'gd', 'points'] : width >= 480 ? ['played', 'gd', 'points'] : ['gd', 'points'];
    const rowH = width >= 1500 ? 46 : 44;
    const head = `<header class="tb-head">${back()}<img data-src="${esc(L.logo)}" alt="" hidden><h1>${esc(L.label)}</h1><span class="tb-what">${esc(w.table)}</span>
      ${table?.at ? `<span class="tb-at">${esc(new Date(table.at).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}))}</span>` : ''}</header>`;
    app.className = `scores mode-table${width >= 1500 ? ' tb-wide' : ''}${width < 480 ? ' tb-small' : ''}`;
    if (!table) {
      app.innerHTML = `${head}<div class="empty"><h2>${esc(w.table)}</h2><p>Loading…</p></div>`;
      K.hydrate();
      return true;
    }
    const favs = K.state.data?.favs || new Set();
    const zones = new Map();
    const row = r => {
      if (r.zone?.label && r.zone.color) zones.set(r.zone.label, r.zone.color);
      const fav = favs.has(r.id);
      const cells = cols.map(c => `<span class="n ${c}">${esc(c === 'gd' ? signed(r.gd) : r[c] ?? '')}</span>`).join('');
      return `<div class="tb-row${fav ? ' followed' : ''}" style="--z:${r.zone?.color || 'transparent'}"><span class="pos">${esc(r.rank ?? '')}</span>${K.logo(r)}
        <span class="club">${esc(full ? r.short || r.name : r.abbr)}${fav ? '<i class="fav" aria-label="followed"></i>' : ''}</span>${cells}</div>`;
    };
    const legendRow = `<div class="tb-row tb-cols" aria-hidden="true"><span class="pos"></span><span></span><span class="club"></span>${cols.map(c => `<span class="n ${c}">${esc(w.cols[c])}</span>`).join('')}</div>`;
    // How many rows fit under the header: the rest run into the next column.
    const avail = height - 74 - (table.groups.length > 1 ? 34 : 0) - 46;
    // Only the wide Edge splits a table into columns; anything narrower scrolls one list.
    const wide = width >= 1500;
    const perCol = wide ? Math.max(6, Math.floor(avail / rowH) - 1) : Infinity;
    const groups = table.groups.map(g => {
      const chunks = [];
      for (let i = 0; i < g.rows.length; i += Math.min(perCol, g.rows.length)) chunks.push(g.rows.slice(i, i + perCol));
      return `<section class="tb-group">${g.name ? `<h2>${esc(g.name)}</h2>` : ''}<div class="tb-board">${chunks.map(c => `<div class="tb-col">${legendRow}${c.map(row).join('')}</div>`).join('')}</div></section>`;
    }).join('');
    const legend = zones.size ? `<footer class="tb-zones">${[...zones].map(([label, color]) => `<span><i style="background:${esc(color)}"></i>${esc(label)}</span>`).join('')}</footer>` : '';
    app.style.setProperty('--row-h', `${rowH * s}px`);
    app.style.setProperty('--nc', String(cols.length));
    app.innerHTML = `${head}<div class="tb-body">${groups}</div>${legend}`;
    K.hydrate();
    return true;
  }

  window.PitchsideTable = {render};
})();
