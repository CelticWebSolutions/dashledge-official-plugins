// The harness's own LEAP fixture: reads zones, follows /zone/status, sets a level.
const bridge = dashledge.leap();
const levels = {};
bridge.onclose = ({reason}) => dashledge.emit({closed: reason, levels});
bridge.onevent = message => dashledge.emit({unsolicited: message.Header.Url, levels});
(async () => {
  const zones = await bridge.request('ReadRequest', '/zone/status');
  for (const z of zones.Body.ZoneStatuses) levels[z.Zone.href] = z.Level;
  const sub = await bridge.subscribe('/zone/status', m => { levels[m.Body.ZoneStatus.Zone.href] = m.Body.ZoneStatus.Level; dashledge.emit({levels}); });
  const missing = await bridge.request('ReadRequest', '/nothing');
  dashledge.emit({levels, tag: sub.tag, missing: missing.Header.StatusCode});
})().catch(() => {});
dashledge.onCommand('level', ({zone, level}) => bridge.request('CreateRequest', `/zone/${zone}/commandprocessor`, {Command: {CommandType: 'GoToLevel', Parameter: [{Type: 'Level', Value: level}]}}).then(r => r.Header.StatusCode));
