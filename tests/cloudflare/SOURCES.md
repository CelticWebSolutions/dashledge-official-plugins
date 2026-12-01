# Where these replies come from

**None of these files was recorded from a real Cloudflare account.** No API token was available when the plugin was built. Every file was written by hand from Cloudflare's published API docs, with Cloudflare's own example IDs or invented ones, example domains (`example.com`, `example.net` …) and documentation IP ranges. Re-record them from a real account before the first release, and strip account IDs, zone names and IPs.

| File | Written from |
|---|---|
| `zones-page1.json`, `zones-page2.json` | `GET /zones`: https://developers.cloudflare.com/api/resources/zones/methods/list/ |
| `accounts.json` | `GET /accounts`: https://developers.cloudflare.com/api/resources/accounts/methods/list/ |
| `tunnels.json`, `tunnels-empty.json` | `GET /accounts/{id}/cfd_tunnel`: https://developers.cloudflare.com/api/resources/zero_trust/subresources/tunnels/subresources/cloudflared/methods/list/ |
| `pages-projects.json`, `pages-empty.json` | `GET /accounts/{id}/pages/projects`: https://developers.cloudflare.com/api/resources/pages/subresources/projects/methods/list/ |
| `graphql-traffic.json`, `graphql-traffic-24h.json` | GraphQL Analytics, `httpRequests1hGroups`. The `sum` field names (`requests`, `cachedRequests`, `bytes`, `cachedBytes`, `threats`) and the `datetime_geq`/`datetime_lt` filter follow the zone analytics migration guide, which shows them on `httpRequests1mGroups`: https://developers.cloudflare.com/analytics/graphql-api/migration-guides/zone-analytics/ . The hourly numbers are invented. **Check these field names against a real token first.** |
| `graphql-too-old.json` | The retention error quoted on https://developers.cloudflare.com/analytics/graphql-api/limits/ ("cannot request data older than …"), in GraphQL's `errors` shape. |
| `graphql-no-access.json` | The "does not have access to the path" error from https://developers.cloudflare.com/analytics/graphql-api/limits/ |
| `error-auth.json`, `error-denied.json`, `error-rate.json` | Cloudflare's v4 error envelope (`success`, `errors[].code`, `errors[].message`): https://developers.cloudflare.com/fundamentals/api/troubleshooting/ . The codes (9109 invalid token, 10000 authentication error on 403, 971 throttling) are those Cloudflare commonly returns; confirm them against a real token. |
