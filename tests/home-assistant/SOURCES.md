# Where these replies came from

Every reply here was recorded on 2026-12-02 by `scripts/home-assistant/record.mjs` from a real
Home Assistant 2026.11.3 (`ghcr.io/home-assistant/home-assistant:stable`) in a throwaway
container, running Home Assistant's own `demo` integration. Nothing in them is anyone's home.

What was added to the demo before recording, through Home Assistant's own APIs:

- Areas (Office, Hallway, Garage, Outside) and device areas, over the WebSocket API
  (`config/area_registry/create`, `config/device_registry/update`). The demo's locks and media
  players have no registry entry, so they have no area, as such entities do in real homes.
- Two scenes, a script and a toggle helper in `configuration.yaml`.
- Three people (`person/create`) following the demo's device trackers, two of them home.
- Forty-eight readings for four sensors over about two minutes (`POST /api/states/<id>`), so
  history has a shape. The gallery spreads those timestamps over 24 hours; the tests don't.

Files:

- `config.json`: `GET /api/config`, trimmed to the fields the connector reads.
- `states.json`: `GET /api/states`.
- `areas.json`: `POST /api/template` with the connector's area template. Recorded again on
  2026-12-03 from a fresh Home Assistant 2026.11.3 demo set up the same way, with the 2.0
  template: `order` (the seven areas as `[id, name]` pairs, in Home Assistant's order),
  `entities` (the same 23 entity → area pairs as before), `devices` (77 entities on 63
  devices) and `hidden` (`number.volume`, hidden with `config/entity_registry/update`,
  `hidden_by: "user"`). The demo gives most devices a single entity; the only devices with
  several are sensor groups (Outside Temperature with its battery, Carbon dioxide with its
  battery, Sun, Backup, the Push button and its event). No device pairs a light or media
  player with a switch, select or number, and the media players have no device. Device IDs
  are that container's random ones. `weather.home` (from `default_config`'s forecast) has a
  device but isn't in `states.json`, which is from the earlier recording.
- `devices.json` and the split of `areas.json`: on 2026-12-06 the connector's one template was
  split in two, because its entity → device map passed Home Assistant's 256 KB template output
  limit on a home with 3,476 entities (dashledge#272). `areas.json` is the 2026-12-03 recording
  with its `devices` map taken out. `devices.json` is that map turned into what the new device
  template returns: for each device with a switch, select, number, button, text, time, date or
  update entity, its entities in those domains or a primary domain, when there are at least
  two. The demo has no such device, so `groups` is empty; the settings test supplies its own.
  Both templates were rendered on a fresh Home Assistant (`:stable`) demo container the same
  day to check their syntax and shape.
- `history.json`: `GET /api/history/period/<24 h ago>?filter_entity_id=…&minimal_response&no_attributes`.
- `service-light.json`, `service-climate.json`, `service-lock.json`: `POST /api/services/…`
  replies, the states each call changed.
- `service-unknown.json`: a call for an entity that doesn't exist: `200` and `[]`.
- `unauthorized.json`: `GET /api/states` with a wrong token: `401: Unauthorized`.
