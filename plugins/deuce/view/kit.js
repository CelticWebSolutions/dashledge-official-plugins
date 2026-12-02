// Shared helpers for Deuce's three looks: escaping, times, names and the score cells.
(function (root) {
  const M = root.DeuceModel;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const clock = ms => (ms ? new Date(ms).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'}) : '');
  const dayName = ms => new Date(ms).toLocaleDateString([], {weekday: 'short'});
  const isToday = (ms, now) => new Date(ms).toDateString() === new Date(now).toDateString();
  // "4:30 PM", or "Thu 4:30 PM" when it isn't today; "Time TBA" when ESPN has no time yet.
  const when = (m, now) => (!m.start || m.timeValid === false ? 'Time TBA' : (isToday(m.start, now) ? '' : dayName(m.start) + ' ') + clock(m.start));
  const dates = (a, b) => {
    const f = ms => new Date(ms).toLocaleDateString([], {month: 'short', day: 'numeric'});
    return a && b ? `${f(a)} – ${f(b - 1)}` : a ? f(a) : '';
  };
  // A player's surname for the big boards: "Auger-Aliassime", "de Minaur", "Van De Zandschulp".
  const surname = side => {
    if (side.tbd) return 'TBD';
    if (side.players?.length === 2) return side.players.map(p => p.name.replace(/^\w\.\s*/, '')).join(' / ');
    const full = side.full || side.name || '';
    const parts = full.split(' ');
    const lower = parts.findIndex((p, i) => i > 0 && /^(de|da|van|von|del|di|le|la|dos|du)$/i.test(p));
    return parts.slice(lower > 0 ? lower : Math.min(1, parts.length - 1)).join(' ');
  };
  const SURFACE = {hard: 'Hard', clay: 'Clay', grass: 'Grass', indoor: 'Indoor hard'};
  const tourLabel = m => (m.kind === 'doubles' ? (m.tour === 'Mixed' ? 'Mixed doubles' : `${m.tour} doubles`) : m.tour);
  // The serve marker: a ball beside the server's name, only when ESPN says who serves.
  const ball = (on, cls = 'dc-ball') => (on ? `<i class="${cls}" role="img" aria-label="Serving"></i>` : '');
  const seed = s => (s.seed ? `<span class="dc-seed">${s.seed}</span>` : '');
  root.DeuceKit = {M, esc, clock, when, dates, surname, SURFACE, tourLabel, ball, seed};
})(window);
