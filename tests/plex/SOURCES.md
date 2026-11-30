# Where these replies come from

No Plex Media Server was at hand, so **every file here is written from the documentation**, not recorded. Titles, users, addresses and IDs are invented: player addresses use the documentation ranges 192.0.2.0/24 and 203.0.113.0/24, and IDs are zeros.

| File | Route | Written from |
|---|---|---|
| `server.json` | `GET /` | The `GET /` sample for PMS 1.40.2 at <https://developer.plex.tv/pms/>, and the ServerInfo schema at <https://plexapi.dev/api-reference/server/get-server-information.md>. |
| `sessions.json`, `sessions-empty.json` | `GET /status/sessions` | The Session, Player, User and TranscodeSession schemas at <https://plexapi.dev/api-reference/sessions/list-active-sessions.md>, and the `TranscodeSession`, `Session`, `MediaPart` and `MediaPartStream` attributes in python-plexapi's [`plexapi/media.py`](https://github.com/pkkid/python-plexapi/blob/master/plexapi/media.py). Episode and track title fields (`grandparentTitle`, `parentIndex`, `index`, `parentThumb`, `grandparentThumb`) follow python-plexapi's `Episode` and `Track` classes. |
| `recently-added.json`, `recently-added-empty.json` | `GET /library/recentlyAdded` | The LibraryItems container at <https://plexapi.dev/api-reference/library/get-recently-added.md>, with item fields as above. `X-Plex-Container-Start` and `X-Plex-Container-Size` as query parameters follow developer.plex.tv's note that every `X-Plex-` header may be sent in the query. |

Assumptions to confirm against a real server:

- `Session.bandwidth` is in kilobits per second. No source states the unit.
- `Session.location` is `lan` or `wan`.
- A shared user's token is refused by `status/sessions` with 401 or 403.
- `/library/recentlyAdded` honours `X-Plex-Container-Size` in the query.

To record real replies, save the three routes with `Accept: application/json` into `tests/plex/recorded/` as `server.json`, `sessions.json` and `recently-added.json`, after stripping names, addresses, paths and tokens. The last test in `tests/plex.test.mjs` then runs over them.
