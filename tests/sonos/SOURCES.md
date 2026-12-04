# Sonos test replies

Recorded on 2026-12-03 from a real S2 household (14 rooms, firmware 98.1, Control API 1.55.0) with `scripts/sonos/record.mjs`, which only reads: WebSocket `get…` commands on port 1400 and UPnP `Get…`, `Browse` and `ListAlarms`. `scripts/sonos/anonymize.mjs` then replaced everything personal and checked the result:

- room names with made-up ones (Office, Guest Room, Studio, Kitchen, Move, Living Room, …);
- the household (`Sonos_TESTHOUSEHOLD…`) and location IDs;
- each device's 12-digit ID in its `RINCON_…` name, serial number and MAC (`000000000001` …);
- addresses (`192.168.1.x` → `10.20.0.x`);
- a personal library playlist's name.

| File | What |
| --- | --- |
| `groups.json` | `groups:1 getGroups`: groups, players, bonded sets (Arc + Sub + rears) |
| `favorites.json`, `playlists.json` | `favorites:1 getFavorites`, `playlists:1 getPlaylists` |
| `per-group.json` | per group: `getPlaybackStatus`, `getMetadataStatus`, `getVolume`, `homeTheater getOptions`, UPnP `GetTransportInfo`, `GetPositionInfo`, `GetRemainingSleepTimerDuration`, `Browse Q:0` |
| `per-player.json` | per player: `GetVolume`, `GetBass`, `GetTreble`, `GetLoudness`, `GetEQ` (NightMode, DialogLevel, SubEnable, SubGain, SurroundEnable, SurroundLevel; 402 where a speaker has none), `/status/batterystatus` |
| `favorites-upnp.xml`, `playlists-upnp.xml`, `root.xml`, `library-root.xml`, `radio-root.xml` | `Browse FV:2`, `SQ:`, `0`, `A:`, `R:0` |
| `alarms.xml` | `ListAlarms` |
| `device_description.xml` | one speaker's UPnP description |
| `art/*.svg` | covers made for these tests (`scripts/sonos/make-art.py`), no real album art |

Nothing was playing when recorded except one room paused on line-in, so tests that need a playing track change the recorded shapes (state, position) rather than invent new ones.
| `tunein-search.xml` | TuneIn's anonymous SMAPI `search` for `search:station`, term `jazz`, 4 results (no device or household values in the reply) |
| `spotify-categories.xml`, `spotify-search.xml`, `spotify-search-albums.xml` | Written in the shape of Spotify's music-service replies (`getMetadata` id `search`, `search` for tracks and albums), with this folder's made-up tracks: a real search needs a user's sign-in, which never goes in a test |
