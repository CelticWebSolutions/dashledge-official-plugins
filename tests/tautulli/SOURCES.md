# Where these replies come from

No Tautulli server was at hand, so **every file here is written from Tautulli's own source**, not recorded: the API docstrings, and the code that builds each reply, on its `master` branch as of 2026-12-01. Titles, users, addresses and IDs are invented; addresses use the documentation ranges 192.168.1.0/24, 198.51.100.0/24 and 203.0.113.0/24, and emails `example.*`. Every reply is wrapped as `plexpy/api2.py` → `_api_responds` wraps it: `{"response": {"result", "message", "data"}}`.

| File | Command | Written from |
|---|---|---|
| `activity.json`, `activity-empty.json` | `get_activity` | The `get_activity` docstring in `plexpy/webserve.py` (every session field), its body (the `stream_count_*`, `total_bandwidth`, `lan_bandwidth` and `wan_bandwidth` totals it adds), and `plexpy/pmsconnect.py` → `get_session_each` (`transcode_decision` is `transcode` when the video or audio stream transcodes, else `copy` when either is copied, else `direct play`; `quality_profile` names from `common.VIDEO_QUALITY_PROFILES`). |
| `activity-no-plex.json` | `get_activity` | With Plex down, `get_current_activity` returns nothing, `get_activity` returns `{}`, and `api2._api_run` reports success with that empty object. |
| `recently-added.json`, `recently-added-empty.json` | `get_recently_added&count=24` | The `get_recently_added_details` docstring (`@addtoapi('get_recently_added')`). |
| `stats-*.json` | `get_home_stats&stat_id=…` | The docstring, and `plexpy/datafactory.py` → `get_home_stats`, which builds each stat's rows (`top_movies`, `top_tv`, `top_music`, `top_users`, `top_platforms`, `most_concurrent`). Without `stat_id` it returns only the cards set in `HOME_STATS_CARDS`, so the connector asks for each. `total_duration` is in seconds. |
| `plays-by-date.json`, `plays-by-date-empty.json` | `get_plays_by_date&time_range=30&y_axis=plays` | The docstring, and `plexpy/graphs.py` → `get_total_plays_per_day`: `categories` are dates, one series per library type present, plus `Total`. |
| `server-status.json`, `server-status-down.json` | `server_status` | `webserve.server_status`: `{"result": "success", "connected": plexpy.PLEX_SERVER_UP}`, with `result` moved to the envelope by `api2._api_run`. |
| `server-name.json` | `get_server_friendly_name` | Returns a string, which `api2` passes through as `data`. |
| `tautulli-info.json` | `get_tautulli_info` | The docstring. |
| `error-invalid-apikey.json`, `error-api-disabled.json` | any | `api2._api_validate`: a wrong key answers HTTP 401 "Invalid apikey"; a disabled API answers HTTP 404 "API not enabled". |

Assumptions to confirm against a real server:

- `pms_image_proxy` through `api/v2` returns the image bytes (`api2._api_out_as` returns `data` as-is for it), with `opacity`, `background` and `blur` applied by Tautulli.
- A Tautulli behind a reverse proxy that requires its own sign-in answers with a web page; the connector reports that as "not Tautulli's API".
