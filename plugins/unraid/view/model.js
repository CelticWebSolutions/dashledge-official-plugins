// Pure helpers for the Unraid view, with no DOM. The view loads this file with <script>; it sets
// globalThis.unraidModel. The tests load it the same way.
(() => {
  // Which composition a placement gets. w and h are in reference-canvas px (CSS px ÷ --dl-scale),
  // with the same tiers as the weather widget:
  //   full   the whole Edge: storage with the bay rack, every telemetry chart, health and Docker
  //   wide   a wide tile: the same three columns
  //   tall   a column: capacity, parity, health and the selected chart; the inspector holds the rest
  //   strip  a short band: capacity beside disk health
  //   tiny   just capacity and disk health
  function layoutFor(w, h) {
    if (!(w >= 300) || !(h >= 170)) return 'tiny';
    if (h < 330) return 'strip';
    if (w < 900) return 'tall';
    if (w < 1700) return 'wide';
    return 'full';
  }

  // How many container rows fit whole in the list. bottoms are each row's bottom edge measured
  // from the list's top, in order; a row that would run under the footer is left out, and so is
  // every row after it.
  function rowsThatFit(bottoms, height) {
    let n = 0;
    while (n < bottoms.length && bottoms[n] <= height + 0.5) n++;
    return n;
  }

  globalThis.unraidModel = {layoutFor, rowsThatFit};
})();
