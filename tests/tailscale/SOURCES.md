# Where these replies come from

No reply here was recorded from a real server: the builder had no Tailscale API access
token and may not create one. Every file was written by hand from Tailscale's published
API v2 OpenAPI spec (https://api.tailscale.com/api/v2?outputOpenapiSchema=true, rendered at
https://tailscale.com/api), using its example values where it gives them (`pangolin`,
`tailfe8c.ts.net`, `amelie@example.com`, the `clientConnectivity` example) and generic
invented ones elsewhere. Dates are set relative to the harness clock, 2026-11-27 19:00 UTC.

| File | Source |
|---|---|
| `devices.json` | `GET /api/v2/tailnet/-/devices?fields=all`, from the `Device` schema. Seven devices covering an exit node with one subnet route approved and one waiting, an update available, a tagged device whose key never expires (`0001-01-01T00:00:00Z`), a device not seen for 45 days, an expired key, a device waiting for approval that never connected, and a device shared in from another tailnet. |
| `devices-empty.json` | The same route for a tailnet with no devices. |
| `error-401.json`, `error-429.json` | The spec's error body, `{"message": "…"}`. |

Re-record `devices.json` from a real tailnet before release (strip names, users, IPs,
keys and endpoints first), and keep these as the edge cases.
