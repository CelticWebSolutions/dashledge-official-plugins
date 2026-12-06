// Web page: the view's pure logic, tested by tests/webpage.test.mjs. Dashledge lays the page
// itself over this view on the Edge (the `webview` capability); the view draws what sits
// under it (a note when the page can't show) and, if the placement wants it, a bar of controls.
var WebpageModel = (() => {
  const RELOADS = {'1': 1, '5': 5, '15': 15, '60': 60};
  // How often to reload the page, in milliseconds, or 0 for never.
  const reloadMs = value => (RELOADS[String(value)] || 0) * 60000;
  // The zoom Dashledge applies to the page: the setting's percent, kept to 50–200.
  const zoom = value => {
    const percent = Number(value);
    return Number.isFinite(percent) ? Math.min(200, Math.max(50, Math.round(percent))) / 100 : 1;
  };
  const barShown = controls => controls !== 'none';
  // What to leave uncovered under the page: the bar's height, in the view's CSS pixels.
  const insets = (controls, barHeight) => barShown(controls) ? {bottom: Math.max(0, Math.round(barHeight))} : {};
  // The note under the page, for each reason it isn't showing. `null` while it shows.
  function note(state) {
    const host = state.host || '';
    if (state.shown) return null;
    switch (state.reason) {
      case 'address':
        return {kind: 'empty', title: 'Choose a page to show', detail: 'Type the address of a dashboard, status page or admin page.', action: 'Choose page'};
      case 'edge':
        return {kind: 'info', title: host, detail: 'This page shows on the Edge, where you can tap and scroll it.'};
      case 'unsupported':
        return {kind: 'error', title: 'Web pages aren’t available here yet', detail: 'Dashledge shows web pages on macOS and Windows.'};
      case 'hidden':
        return {kind: 'info', title: host, detail: ''};
      default:
        return {kind: 'loading', title: host ? 'Opening ' + host + '…' : 'Opening the page…', detail: ''};
    }
  }
  return {reloadMs, zoom, barShown, insets, note};
})();
