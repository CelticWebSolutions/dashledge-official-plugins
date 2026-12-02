# Where these replies come from

No Audiobookshelf server was at hand, so **every file here is written from Audiobookshelf's source**, not recorded from a server. They follow the v2.38.0 tag of [advplyr/audiobookshelf](https://github.com/advplyr/audiobookshelf). The books are public-domain classics. Users, devices, podcasts and addresses are invented. IDs are UUIDs padded with zeros, and listener addresses are private-range examples, so the tests can check that none of them leaks.

| File | Route | Written from |
|---|---|---|
| `status.json` | `GET /status` | `server/Server.js`, the `/status` handler. |
| `libraries.json`, `libraries-empty.json` | `GET /api/libraries` | `LibraryController.findAll` and `Library.toOldJSON()` in `server/models/Library.js`. |
| `stats-books.json`, `stats-podcasts.json` | `GET /api/libraries/:id/stats` | `LibraryController.stats`, for book and podcast libraries. |
| `items-recent.json`, `items-recent-empty.json` | `GET /api/libraries/:id/items?sort=addedAt&desc=1&limit=12&page=0&minified=1` | `LibraryController.getLibraryItems`, and `LibraryItem.toOldJSONMinified()` with `Book.toOldJSONMinified()`. |
| `recent-episodes.json` | `GET /api/libraries/:id/recent-episodes?limit=12&page=0` | `LibraryController.getRecentEpisodes`, and `libraryItemsPodcastFilters.getRecentEpisodes` (`PodcastEpisode.toOldJSONExpanded()` with `podcast` and `libraryId`). |
| `sessions-open.json`, `sessions-open-empty.json` | `GET /api/sessions/open` | `SessionController.getOpenSessions` (admin only, 404 otherwise), `PlaybackSession.toJSON()` in `server/objects/PlaybackSession.js`, and `DeviceInfo`. `playMethod` follows `PlayMethod` in `server/utils/constants.js`. |
| `items-in-progress.json`, `items-in-progress-empty.json` | `GET /api/me/items-in-progress?limit=12` | `MeController.getAllLibraryItemsInProgress`: minified items with `progressLastUpdate`, and `recentEpisode` for podcasts. |
| `me-progress.json` | `GET /api/me/progress` | `MeController.getAllMediaProgress` and `MediaProgress.getOldMediaProgress()`. |
| `listening-stats.json`, `listening-stats-empty.json` | `GET /api/me/listening-stats` | `ApiRouter.getUserListeningStatsHelpers`: `days` keyed by `YYYY-MM-DD`, `today` and `totalTime` in seconds. |

`api/users/online`, the fallback for servers without `api/sessions/open`, is built in the tests from `UserController.getOnlineUsers`: `{usersOnline, openSessions}`, 403 for a non-admin.

`covers/*.png` are typographic covers made for the gallery: the title and author drawn in Source Sans Pro. They aren't any publisher's artwork, and the plugin doesn't ship them.

Assumptions to confirm against a real server:

- A client syncs a playing session about every 15 seconds, so 45 seconds without a sync means paused.
- `api/libraries/:id/items` honours `minified=1` and `limit` with `sort=addedAt&desc=1`.
- `GET /api/items/:id/cover?width=480` answers WebP or JPEG, and 404 for an item without a cover.

Playing on this Mac (1.1.0):

| File | Route | Written from |
|---|---|---|
| `item-book.json`, `item-podcast.json` | `GET /api/items/:id?expanded=1` | `LibraryItemController.findOne` with `LibraryItem.toOldJSONExpanded()`: a book's `media.tracks` (`AudioTrack`, with `contentUrl` `/api/items/:id/file/:ino` and no base path) and `chapters`; a podcast's `media.episodes[].audioTrack`. |
| `progress-book.json` | `GET /api/me/progress/:id` | `MeController.getMediaProgress` and `MediaProgress.getOldMediaProgress()`; 404 for an item never started. |
| `play-session.json` | `POST /api/items/:id/play[/:episodeId]` | `LibraryItemController.startPlaybackSession` → `PlaybackSessionManager.startSession`, answering `PlaybackSession.toJSONForClient()`. With `forceDirectPlay` and the file's MIME type in `supportedMimeTypes`, `playMethod` is 0 (direct play). |

`POST /api/session/:id/sync` and `/close` take `{currentTime, timeListening, duration}` and answer 200 (`PlaybackSessionManager.syncSessionRequest`, `closeSessionRequest`), 404 for a session the server no longer has. `POST /api/me/item/:id/bookmark` takes `{time, title}`, and `PATCH /api/me/progress/:id[/:episodeId]` takes `{isFinished}`.

Browsing (1.2.0):

| File | Route | Written from |
|---|---|---|
| `items-recent.json` (reused) | `GET /api/libraries/:id/items?minified=1&sort=media.metadata.title&limit=48&page=N` | The same `LibraryController.getLibraryItems` answer, sorted by title. |
| `library-search.json` | `GET /api/libraries/:id/search?limit=24&q=…` | `LibraryController.search` and `libraryItemsBookFilters.search`: `{book: [{libraryItem, matchKey, matchText}], podcast, tags, genres, authors, series, narrators}`. |

Checked against the v2.38.0 source (2026-12-02): `server/routers/ApiRouter.js` has every route the plugin calls. `MeController.getBookmarksForLibraryItem` answers `{bookmarks}`, `getItemListeningSessions` answers `{total, numPages, page, itemsPerPage, sessions}`, and `DELETE /me/item/:id/bookmark/:time` removes one. `PlaybackSessionManager.startSession` honours `forceTranscode`. `Stream.clientPlaylistUri` is `/hls/<session>/output.m3u8`, and `hlsPlaylistGenerator` lists relative `output-N.ts` segments. `libraryFilters.decode` reads a filter value as URI-decoded base64.

ChapterCue (2.0.0):

| File | Route | Written from |
|---|---|---|
| `me-listening-sessions.json` | `GET /api/me/listening-sessions?itemsPerPage=60&page=0` | `MeController.getListeningSessions` with `ApiRouter.getUserListeningSessionsHelper` (newest `updatedAt` first): `{total, numPages, page, itemsPerPage, sessions}`, each a `PlaybackSession` with `deviceInfo`. |
| `library-series.json` | `GET /api/libraries/:id/series?minified=1&sort=name&limit=36&page=0` | `LibraryController.getAllSeriesForLibrary` → `seriesFilters.getFilteredSeries`: `Series.toOldJSON()` with `books`, minified library items sorted by sequence. |
| `library-authors.json` | `GET /api/libraries/:id/authors?sort=name&limit=60&page=0` | `LibraryController.getAuthors`, paginated: `Author.toOldJSONExpanded(numBooks)` with `lastFirst`. `imagePath` is a file path on the server and never leaves the connector. |

`GET /api/authors/:id/image?width=320` answers the portrait from Audiobookshelf's cache (`AuthorController.getImage`, `width` clamped to 4096). Items listed with a `series.` filter carry their place as `series: {id, name, sequence}` on the item itself (`libraryItemsBookFilters`, "For showing sequence on book cover when filtering for series").
