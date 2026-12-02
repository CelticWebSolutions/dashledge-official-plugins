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
- `areas.json`: `POST /api/template` with the connector's area template.
- `history.json`: `GET /api/history/period/<24 h ago>?filter_entity_id=…&minimal_response&no_attributes`.
- `service-light.json`, `service-climate.json`, `service-lock.json`: `POST /api/services/…`
  replies, the states each call changed.
- `service-unknown.json`: a call for an entity that doesn't exist: `200` and `[]`.
- `unauthorized.json`: `GET /api/states` with a wrong token: `401: Unauthorized`.
