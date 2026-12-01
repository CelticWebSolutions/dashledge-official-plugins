# Where these replies come from

No Plex Media Server was at hand, so **every file here is written from the documentation**, not recorded. Titles, users, addresses and IDs are invented: player addresses use the documentation ranges 192.0.2.0/24 and 203.0.113.0/24, and IDs are zeros.

| File | Route | Written from |
|---|---|---|
| `server.json` | `GET /` | The `GET /` sample for PMS 1.40.2 at <https://developer.plex.tv/pms/>, and the ServerInfo schema at <https://plexapi.dev/api-reference/server/get-server-information.md>. |
| `sessions.json`, `sessions-empty.json` | `GET /status/sessions` | The Session, Player, User and TranscodeSession schemas at <https://plexapi.dev/api-reference/sessions/list-active-sessions.md>, and the `TranscodeSession`, `Session`, `MediaPart` and `MediaPartStream` attributes in python-plexapi's [`plexapi/media.py`](https://github.com/pkkid/python-plexapi/blob/master/plexapi/media.py). Episode and track title fields (`grandparentTitle`, `parentIndex`, `index`, `parentThumb`, `grandparentThumb`) follow python-plexapi's `Episode` and `Track` classes. |
| `recently-added.json`, `recently-added-empty.json` | `GET /hubs/home/recentlyAdded?type=1`, `2`, `8` and `13` | One file holding every kind, which the tests split by `type` so each hub answers with its own kind only. The hub keys come from the `GET /hubs` sample at <https://developer.plex.tv/pms/> ("Recently Added Movies" `type=1`, "Recently Added TV" `type=2`, a mix of seasons and episodes, "Recently Added Music" `type=8`, albums, and "Recently Added Photos" `type=13`). The container follows the LibraryItems schema at <https://plexapi.dev/api-reference/library/get-recently-added.md>, with item fields as above. `count` is the hub endpoints' documented limit; `X-Plex-Container-Start` and `X-Plex-Container-Size` as query parameters follow developer.plex.tv's note that every `X-Plex-` header may be sent in the query. |
| `on-deck.json`, `on-deck-empty.json` | `GET /library/onDeck` | python-plexapi's `Library.onDeck()` (<https://github.com/pkkid/python-plexapi/blob/master/plexapi/library.py>), which reads `/library/onDeck`, and the Episode and Movie fields above. `viewOffset` and `duration` are in milliseconds, like the sessions'. The third item's `thumb` points at plex.tv, as an agent's still can, to show the backdrop standing in. |

Assumptions to confirm against a real server:

- `Session.bandwidth` is in kilobits per second. No source states the unit.
- `Session.location` is `lan` or `wan`.
- A shared user's token is refused by `status/sessions` with 401 or 403.
- `GET /hubs/home/recentlyAdded?type=N` answers with that hub's items in `MediaContainer.Metadata`, like a library listing. developer.plex.tv shows these URLs only as each hub's `key` in `GET /hubs`, not as an endpoint of their own.
- The hub honours `count` or `X-Plex-Container-Size` in the query. The connector also keeps only the newest 24 of each kind, whatever comes back.
- `GET /library/onDeck` honours `X-Plex-Container-Size` in the query, and an episode's own `thumb` is a 16:9 still.
- A server with no library of a kind answers that kind's hub with 404 or an empty container. The connector treats both as empty.

To record real replies, save the routes with `Accept: application/json` into `tests/plex/recorded/` as `server.json`, `sessions.json` and `recently-added-movie.json`, `-show.json`, `-music.json` and `-other.json` (the hubs with `type=1`, `2`, `8` and `13`), after stripping names, addresses, paths and tokens. The last test in `tests/plex.test.mjs` then runs over them.
