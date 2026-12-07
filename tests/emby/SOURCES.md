# Where these replies come from

No Emby Server was at hand, so **every file here is written from the documentation**, not recorded. Titles, users, addresses and IDs are invented: addresses use the documentation ranges 192.0.2.0/24 and 203.0.113.0/24.

| File | Route | Written from |
|---|---|---|
| `sessions.json`, `sessions-idle.json` | `GET /Sessions` | The `Session.SessionInfo`, `PlayState`, `TranscodingInfo` and `BaseItemDto` schemas in Emby's REST API reference (<https://dev.emby.media/reference/RestAPI/SessionsService/getSessions.html>), and the fields the bundled Emby widget's collector read from a real server. One playing episode transcodes, one movie is paused in direct play, one client is idle 8 minutes, one has been idle since noon, and one is the server's own session with no user. |
| `items-lookup.json` | `GET /Items?Ids=…&Fields=Overview,Genres` | `QueryResult_BaseItemDto` and `BaseItemDto` in the same reference. |
| `recent.json`, `recent-empty.json` | `GET /Items?Recursive=true&IncludeItemTypes=Movie,Series&SortBy=DateCreated…` | As above. |
| `system-info.json`, `system-info-update.json` | `GET /System/Info` | `System.SystemInfo` in the reference. |
| `release-notes.json` | `GET /System/ReleaseNotes/Versions` | The fields the bundled collector read (`versionStr`, `description`, `classification`), with either casing. |
| `github-latest.json` | `GET https://api.github.com/repos/MediaBrowser/Emby.Releases/releases/latest` | GitHub's REST reference for releases. |
| `scheduled-tasks.json` | `GET /ScheduledTasks` | `Tasks.TaskInfo` in the reference. |
| `activity-log.json` | `GET /System/ActivityLog/Entries?Limit=1` | `QueryResult_ActivityLogEntry`. |
| `counts.json` | `GET /Items/Counts` | `ItemCounts`. |
| `reporting.json`, `reporting-error.json` | `POST /user_usage_stats/submit_custom_query` | The Playback Reporting plugin's query endpoint, as the bundled collector called it: `{colums, results, message}`, with values as strings. The error reply is what it answers when its table is missing. |
| `users.json`, `user-items-*.json` | `GET /Users`, `GET /Users/{id}/Items?SortBy=DatePlayed…` | `UserDto`, and `BaseItemDto.UserData.LastPlayedDate`. |

Assumptions to confirm against a real server:

- Image requests under the connection's `/emby/` path, `Items/{id}/Images/Primary` with `MaxWidth`, `Quality`, `Format` and `Tag` in the query, answer JPEG. The bundled collector made these same requests.
- `PlayState.PositionTicks` and `RunTimeTicks` are in 100-nanosecond ticks.
- A refused or missing key answers 401.

`scripts/record-emby.sh` records the main routes into `tests/emby/recorded/`, with names, addresses and paths replaced. The last test in `tests/emby.test.mjs` then runs over them.
