# ChapterCue

ChapterCue is an audiobook player for [Audiobookshelf](https://www.audiobookshelf.org/). Play your Audiobookshelf books and podcasts on this computer, and see who's listening right now, with the chapter and the time left, beside your Continue Listening, the newest books and podcast episodes, and your libraries' totals. It connects to one Audiobookshelf server with an API key, which stays in Dashledge.

Books play through Dashledge's own player, which streams them from Audiobookshelf as they play, a megabyte at a time, and never downloads a whole file. Playback keeps going when you change pages, and Audiobookshelf hears about it like any other app: your phone and the web player pick up where you stopped. Needs Dashledge 0.31.1 or later.

## What it shows

On a wide placement, such as the whole Edge, ChapterCue is a whole app:

- **A rail** down the left: Now Playing, Library, Series, Authors and Search. Below them is today's listening against your daily goal, as a ring, and your streak.
- **Now Playing:** the cover, large, beside the book, its chapter and the book's progress, the transport, speed, sleep and bookmark. On the right are the book's chapters, bookmarks and history, and **Read along** when the book has a transcript.
- **Library:** Continue listening as large cards in each cover's colour, each saying which device it last played on, with a play button. Below them, the newest books and episodes, and **All books** for each book library.
- **A book's page:** the cover, length, series, time left, year and genre, the description, and its series, author and narrator a tap away. It has its own chapters, bookmarks and history: tap a chapter to play from there.
- **Series** and **Authors:** every series with its covers stacked and its length, and every author with a portrait. Each opens its books, a series in order with each book's number.
- **Search** with Dashledge's keyboard: matches show as you type.
- **The dock** on the right: what plays here, its cover across the dock's width, with the transport, speed, sleep, bookmark and contents.

**Read along** needs a timed transcript in the book's folder on the server: a WebVTT (`.vtt`), SubRip (`.srt`) or LRC (`.lrc`) file. Name it like its audio file, such as `Part 1.vtt` beside `Part 1.mp3`, for a book in parts; a single transcript beside the book covers all of it. The line being read is bold, and tapping a line goes there. Books without one don't show the tab.

The background follows the cover of the book on screen, with the accent taken from the cover's most vivid colour. Narrower placements keep the two looks below.

It's a modern audiobook player in Audiobookshelf's colours: large rounded covers, one strong reading, and Audiobookshelf's green (#1ad691) for what's playing and how far in. Type is Source Sans Pro, Audiobookshelf's typeface. The dark theme is the web app's; the light and black themes are the mobile app's. `view/style.css` lists each token and where it came from.

Each placement picks one of two **looks** to open with. A button in the top bar switches between them at any time: **Library** from Now Playing, **Now Playing** from the Library.

Each placement picks its look:

- **Now Playing** (the default). The book being heard gets the widget, on a backdrop in its cover's colour, read once from the cover and laid down flat:
  - a large cover; a pill with who's listening ("Margaret · Listening now");
  - the title, large; the author and narrator;
  - the chapter ("Chapter 9 of 117 · The Evening of the Betrothal") with a thick progress bar, its elapsed time and the time left in the chapter ("-10:13");
  - the book's bar with the position, the length and the time left ("48 h 39 min left");
  - the app and device, and how it plays ("Abs Web · Safari on macOS · Direct play").
  - With several listeners, a row of round covers, each with the listener's initial, puts any of them on the stage with a tap.
  - Beside it, on a card: **Continue listening** (tap one for its details) and **This week**, minutes a day, with today in green, a dashed line at your **daily goal** ("41 min today · goal met"), and your streak of days in a row ("5-day streak").
  - When nobody is listening, it features your most recent book: "Pick up where you left off · 6 min ago".
- **Library**. Covers to browse, with a mini player:
  - Chips in the bar choose **Continue**, **New books**, **New episodes** or **All books**: every book in the library by title, a page at a time as you scroll. With two libraries of one kind, each gets its own chip, named after the library.
  - **Search** (the magnifier) opens Dashledge's keyboard. Matching books show beside the keys as you type: tap one for its sheet, or **Search** for a row of them.
  - Covers as large as the height allows, in a row that scrolls sideways. A Continue cover carries its progress bar and the time left; a new one says when it arrived.
  - Tap a cover for its details: a sheet with the cover, title, author, narrator, series, length and progress. Tap outside it or **✕** to close.
  - The **mini player** at the foot shows whoever is listening, first playing: the cover, the title, the chapter, the time left and who, tinted in the cover's colour. Tap it for the same sheet, with the chapter and the device.

- **Playing here.** Tap **Resume** under a book you've started (Now Playing), or **Play** or **Resume** on any book's sheet (Library). In Now Playing, a book tapped in Continue listening comes onto the stage, ready to resume. While it plays:
  - Now Playing gives it the stage, "Playing here", with the chapter and the book's progress. Tap the chapter line for the **chapter list**, with the current chapter marked, and tap a chapter to go there. Where the chapter line doesn't fit, a **Chapters** chip opens it. The controls: previous chapter, back 15 seconds, play and pause, ahead 30 seconds, next chapter; then the speed (0.75× to 2.0×, tap to step), a sleep timer (15, 30, 45 or 60 minutes, tap to step, then off), **Bookmark** and **Stop**.
  - The Library's mini player shows it with a play and pause button; tap the rest of the bar for its sheet, with the same controls.
  - Its own Audiobookshelf session isn't listed a second time among the listeners.
  - **Stop** leaves that book on the stage, ready to resume, rather than moving to another. When a book ends, the next one in its series comes onto the stage: "Up next in Austen Novels".
  - **Contents** (the chapter line, or the Chapters chip) has three tabs: **Chapters**, **Bookmarks** (tap one to go there, the pencil to rename it on Dashledge's keyboard, the bin and then **Delete** to remove it) and **History**, where earlier listening sessions stopped, newest first, with **Go back** after an accidental skip.
  - **Sleep** steps 15, 30, 45 and 60 minutes, then **End of chapter** (which follows speed changes and skips), then off, and fades out over its last 10 seconds.
  - **Rewind a little on resume** (on unless you turn it off): after 5 minutes away it starts 10 seconds back, after an hour 20, after a day 30, never past the chapter's start.
  - A book's sheet offers **its series** (with the book's number), **More by** its author and **Read by** its narrator: each opens a row of those books in the Library, the series in order.
  - **Books in any format.** A file Dashledge's player can't play as it is (Matroska `.mka`/`.mkv`, or a codec outside MP3, AAC, ALAC, FLAC, Opus, Vorbis and PCM) plays anyway: Audiobookshelf converts it as it plays, the way its own apps ask, and the note says so while it starts.
  - When it can't play, the widget says why, and tapping play tries again from the same place.
  - It resumes where Audiobookshelf last had you, from any app.
  - A sheet's **Mark finished** marks a book or episode finished in Audiobookshelf.
- **Top bar:** small, out of the way. In Now Playing, the library totals as Audiobookshelf's Library Stats page sums them: books, authors, podcasts, hours and size. Then the status pill: a green dot and **Listening** while someone listens, **Up to date**, or **Updated 3 min ago** with **Retry** when the data is stale.
- **Layout:**
  - At 1,000 reference pixels wide or more, the full Edge included, Now Playing shows its side card.
  - Narrower placements drop the side card and give the cover and the reading the room.
  - Narrow placements keep back, play and ahead, and leave the chips out; the smallest also drop the chapter buttons.
  - Short placements keep the book's bar and time left and leave the chapter out; while a book plays here, its controls take the bar's place. The Library leaves the captions off its covers rather than shrink them.
  - Until a cover loads, or when an item has none, a title card stands in: the title and author on grey.
- **States:**
  - Connecting, and no server chosen (with **Choose a server**).
  - Nobody listening, and nothing started yet.
  - Nothing to browse (with **Choose libraries**), and no libraries the key's user can open (with **Check connection**).
  - **An API key that isn't an admin's.** Audiobookshelf shows open sessions only to admins, so the widget follows the key's own user. Their item is "listening now" while its position moved in the last 90 seconds.
  - Audiobookshelf unavailable, with the reason and **Retry**. A refused key also offers **Check connection**. An address that answers with a web page says so.
  - Stale data after a failed refresh, or after a restart until Audiobookshelf answers. The last good data stays, and the status says how old it is.
  - The connector stopped. The last data stays, and a line above it says why, with **Retry**.

Other people's sessions are theirs: Audiobookshelf's API has no way to play, pause or seek a session on another device, so the widget only shows them. Their positions are where each player last synced, about every 15 seconds while it plays. The widget never guesses between syncs.

## Settings (per placement)

- **Look:** Now Playing (the default) or Library.
- **Appearance:** Automatic (the default, following Dashledge's theme), Light, Dark or Black. These are Audiobookshelf's own three themes.
- **Libraries:** which libraries the covers, totals, Continue listening and listeners cover. All of them unless you choose. The list comes from the server.
- **Show who's listening:** on by default. Turn it off to keep Audiobookshelf user names off a shared screen. The app and device still show.

## Connecting

The connection form walks you through it, with a link to Audiobookshelf's API guide.

1. Copy the address you open Audiobookshelf at, with its port, such as `http://tower.local:13378/`. If it sits behind a path, such as `/audiobookshelf`, include the path.
2. Sign in as an admin, open **Settings → API Keys** and choose **Add API Key**.
3. Give the key a name and leave it without an expiry. Under **Act on behalf of user**, choose:
   - an admin, to see everyone who's listening;
   - your own user, to see only your listening.
4. Create the key and copy it. Audiobookshelf shows it only once.

Servers before 2.26 have no API keys. There, use the API token under **Settings → Users → your user**. **Test** reads `api/libraries`, which works for any user.

## What it may do

| Grant | Why |
|---|---|
| A connection (`Authorization: Bearer` API key) | Reads your Audiobookshelf. Dashledge adds the key to requests for that address only, so the plugin never sees it. |
| Connector, no other hosts | Reads these routes, each a GET:<br>• `status`: the server's version, every 30 minutes.<br>• `api/libraries`: the libraries and their kinds, every 10 minutes.<br>• `api/libraries/:id/stats`: each library's totals, every 30 minutes.<br>• `api/libraries/:id/items?sort=addedAt` (book libraries) and `api/libraries/:id/recent-episodes` (podcast libraries): the newest 12, every 5 minutes.<br>• `api/sessions/open`: everyone's open playback sessions, every 5 seconds while someone listens, else every 15. Older servers use `api/users/online` instead. A non-admin key gets 404 or 403 there, and is asked again every 10 minutes.<br>• `api/me/items-in-progress` and `api/me/progress`: the key's own Continue Listening and its positions, every 30 seconds. Older servers without `api/me/progress` use `api/me/progress/:id` per item.<br>• `api/me/listening-stats`: the key's own listening by day, every 10 minutes.<br>• `api/me/listening-sessions`: the key's newest 60 sessions, for the device each book last played on, every 10 minutes. Only the app's and the device's names are kept.<br>When you play a book here, it also:<br>• `GET api/items/:id?expanded=1` and `api/me/progress/:id`: the book's or episode's tracks, chapters and your place, when its Play button shows. This starts nothing.<br>• `POST api/items/:id/play` (or `/play/:episodeId`): opens a playback session, as any Audiobookshelf app does, asking for direct play.<br>• `POST api/session/:id/sync`: where you are and the seconds heard, about every 15 seconds while it plays and at each pause.<br>• `POST api/session/:id/close`: when you stop, it ends, or another book takes over.<br>It reaches nothing but your Audiobookshelf. Listener IP addresses, device IDs, file and cover paths, and descriptions never reach the view. |
| `audio`, with `media` for `api/items/*/file/*` and `hls/*/*` | Dashledge's player streams the book's audio files from those routes only, in byte ranges as it plays, or Audiobookshelf's converted stream (`hls/:session/output.m3u8` and its segments) for a file it can't play as it is. It keeps playing across pages until you stop it, and plays only after a tap on the widget. |
| Commands `refresh`, `prepare`, `bookmark`, `finish`, `browse`, `related`, `nextInSeries`, `bookmarks`, `editBookmark`, `history`, `restore`, `stream`, `books`, `series`, `authors`, `transcript` | **Retry** reads everything again now. **Play** reads a book's tracks first (`prepare`); for a file it can't play as it is, **Play** opens a converting session instead (`POST api/items/:id/play` asking Audiobookshelf to transcode). **Series**, **More by** and **Read by** read the library filtered by series, author or narrator (`GET api/libraries/:id/items?filter=…`), as does **Up next** for a finished book. **Bookmarks** reads `GET api/me/bookmarks/:id` (your own, in that book) and renames or removes one (`PATCH`, `DELETE api/me/item/:id/bookmark`). **History** reads `GET api/me/item/listening-sessions/:id`, without listener addresses. **Restore** sets a book's place (`PATCH api/me/progress/:id`). **All books** and **Search** read a book library a page of 48 at a time by title (`GET api/libraries/:id/items?sort=media.metadata.title`) or search it (`GET api/libraries/:id/search`), only when you open them. **Series** and **Authors** read a book library's series (`GET api/libraries/:id/series`, 36 at a time) and authors (`GET api/libraries/:id/authors`, 60 at a time), only when you open them, and a series' or author's books by its ID (`books`). An author's portrait's file path stays in the connector. **Read along** reads the book's transcript files (`GET api/items/:id/file/:ino`, only `.vtt`, `.srt` and `.lrc`, up to 6 MB each) once, when you open it, and hands the view half an hour of lines at a time. **Bookmark** saves one where you are (`POST api/me/item/:id/bookmark`), and **Mark finished** sets it finished (`PATCH api/me/progress/:id`). |
| `images` for `api/items/*/cover` and `api/authors/*/image` | Covers, from Audiobookshelf's own cover cache, 480 pixels wide, and 1024 for Now Playing, a book's page and the dock. Author portraits, 320 pixels wide. |
| `keyboard` | Dashledge's touch keyboard, for **Search**. |
| `settings`, `settings.choices` | Each placement keeps its own look, appearance, libraries, whether names show, the rewind on resume and the daily goal. The view offers the server's libraries for the Libraries setting. |
| `ui` | Dashledge's kit, used for its sizes, tap targets and states. The colours are Audiobookshelf's. |

One connector serves every placement on a connection, and keeps running while a book plays, so Audiobookshelf hears about it with no widget on screen. The open session is stored too, so a restart closes it. Placement settings reach only the view, so each view filters by library itself. The last good data is stored, up to 256 KiB, so a restart shows it at once, marked stale until Audiobookshelf answers.

## Credits

- **Colours:** Audiobookshelf's own tokens, from `client/assets/tailwind.css` in [advplyr/audiobookshelf](https://github.com/advplyr/audiobookshelf) and `assets/tailwind.css` in [advplyr/audiobookshelf-app](https://github.com/advplyr/audiobookshelf-app). No Audiobookshelf image is used.
- **Type:** Source Sans Pro by Adobe, the typeface Audiobookshelf uses. It is bundled as a Latin subset (`view/fonts/`, about 12 KB per weight) under the SIL Open Font License 1.1 (`view/fonts/OFL-source-sans-pro.txt`).
- **Icon:** an original mark of books on a shelf with headphones, in Audiobookshelf's green. It isn't Audiobookshelf's logo.

This plugin isn't made by or affiliated with Audiobookshelf or its developers, and implies no endorsement.

## Changes

- **2.0.1:** Says "here" and "this computer" instead of "this Mac", now that Dashledge also runs on Windows and Linux: "Playing here", "Paused here" and the connection form. Audiobookshelf's Sessions page lists the player as Dashledge, not as an Apple Mac.
- **2.0.0:** ChapterCue. On a wide placement the widget is a whole audiobook app: a rail of screens, Now Playing with the contents beside it, a Library home with Continue listening cards in each cover's colour and where each book last played, a page for every book, Series and Authors, Search, and a dock for what plays here. The background follows the cover. Speed goes up to 2.5×. Book details: description, year and genre. Read along, for books with a timed transcript (`.vtt`, `.srt` or `.lrc`) in their folder. The accent follows the cover's most vivid colour. Narrower placements keep the two looks.
- **1.2.0:** Needs Dashledge 0.31.1. Books in any format play: what Dashledge can't play as it is, Audiobookshelf converts as it plays. A button in the top bar switches between Now Playing and the Library. The Library browses every book by title, searches them with Dashledge's keyboard, and opens a book's series, author or narrator. Contents: chapters, bookmarks you can rename and remove, and history to go back after a skip. Sleep at the end of the chapter, fading out. A little rewind on resume. Up next in the series when a book ends. A daily goal and streak beside This week. Stop keeps that book on the stage. When a book can't play, the widget says why, and play tries again. Fixes a Library sheet that slid sideways in narrow placements, and a note that was cut off.
- **1.1.0:** Plays books and podcast episodes on this Mac through Dashledge's player (Dashledge 0.31.0 or later), streamed as they play. Resume and Play, chapter and 15- and 30-second skips, speed, a sleep timer, bookmarks and Mark finished. Audiobookshelf gets a playback session synced about every 15 seconds, so your other apps keep your place. In Now Playing, tapping a book in Continue listening puts it on the stage.
- **1.0.0:** First release. A modern audiobook player in Audiobookshelf's colours, with its light, dark and black themes. Two looks per placement:
  - Now Playing: the book being heard, large, on its cover's colour, with the chapter, the time left, every listener a tap away, Continue listening and your week.
  - Library: Continue, New books and New episodes as large covers, a detail sheet for any of them, and a mini player.

  A key that isn't an admin's follows its own listening.
