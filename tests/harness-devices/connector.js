// Lists the devices it hears, opens a socket to the first and echoes what it says.
const state = {devices: [], said: [], closed: null};
dashledge.onDevices(list => {
  state.devices = list.map(d => `${d.name} ${d.host}:${d.port} ${d.household}`);
  dashledge.emit(state);
  if (!list.length || state.socket) return;
  const ws = new WebSocket(`ws://${list[0].host}:${list[0].port}/websocket/api?key=k`);
  state.socket = true;
  ws.onopen = () => ws.send('hello');
  ws.onmessage = e => { state.said.push(e.data); dashledge.emit(state); };
  ws.onclose = e => { state.closed = e.code; dashledge.emit(state); };
});
dashledge.onCommand('reach', async ({url}) => {
  try { await fetch(url); return 'ok'; } catch (e) { return String(e.message); }
});
