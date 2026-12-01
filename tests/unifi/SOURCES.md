# Where these replies come from

None of these files was recorded from a real console: no UniFi console was at hand. Every file was written by hand from Ubiquiti's official OpenAPI documents for the UniFi Network integration API, with invented names, RFC 5737 addresses (192.0.2.x) and locally administered MAC addresses:

- <https://developer.ui.com/network/v10.0.162/openapi.json> (UniFi Network 10.0.162)
- <https://developer.ui.com/network/v9.3.45/openapi.json> (UniFi Network 9.3.45)
- <https://apidoc-cdn.ui.com/network/v10.1.68/integration.json> (UniFi Network 10.1.68, checked for the statistics shape)

| File | Route under `proxy/network/integration/v1/` | Shape from |
|---|---|---|
| `info.json` | `info` | 10.0.162 |
| `sites.json` | `sites` | 10.0.162 (same in 9.3.45) |
| `devices.json` | `sites/{site}/devices` | 10.0.162: includes `firmwareVersion` and `firmwareUpdatable` |
| `devices-9.3.json` | `sites/{site}/devices` | 9.3.45: the list without firmware fields |
| `device-details.json` | `sites/{site}/devices/{device}` | 10.0.162 / 9.3.45 (`features` as an object) |
| `stats-gateway.json`, `stats-switch.json`, `stats-ap.json` | `sites/{site}/devices/{device}/statistics/latest` | 10.0.162 / 10.1.68 |
| `clients.json` | `sites/{site}/clients` | 10.0.162: WIRED and WIRELESS with `uplinkDeviceId`, one VPN |

The tests build larger lists in code from the same shapes, not from any reply: clients over the 200-per-page limit, and, for the storage-limit test, four sites with 2,000 devices each and long non-ASCII names.

**Unverified: the rate units.** The documents don't say whether `uplink.txRateBps` and `rxRateBps` are bits or bytes per second. The plugin reads them as bits (like the ports' `speedMbps`), in `view/model.js` → `rate`, and the README says so. Nobody has checked this against a real console. Re-record against a real console and replace these files before release.
