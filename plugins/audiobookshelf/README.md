# Audiobookshelf

Who's listening on your [Audiobookshelf](https://www.audiobookshelf.org/) server right now, with the chapter and the time left, beside your Continue Listening, the newest books and podcast episodes, and your libraries' totals. It connects to one Audiobookshelf server with an API key, which stays in Dashledge. It only reads: it never starts, stops or syncs playback, and never changes the server.

## What it shows

It looks like Audiobookshelf. The app bar is #232323 with "audiobookshelf" in lowercase. Home's covers rest on its wooden shelves, each named on a black-and-gold placard. Progress runs along the foot of a cover in Audiobookshelf's warning orange, and its green accent marks what's playing. Type is Source Sans Pro, as in Audiobookshelf. The colours come from Audiobookshelf's own stylesheets, and `view/style.css` lists each one. The dark theme is the web app's. The light and black themes are the mobile app's.

Each placement picks one of two **looks**:

- **Bookshelf** (the default), laid out like Audiobookshelf's Home page:
  - **Listening now**, on the left: a card per open session, playing first. Each card shows:
    - the square cover, the title and author (for a podcast, the episode and its show);
    - who is listening, with the app and device ("margaret · Abs Web · Safari on macOS");
    - the chapter ("Chapter 9 of 117 · The Evening of the Betrothal");
    - the book's track, with the position, the length and the time left ("48 h 39 min left").
    - A session that hasn't synced for 45 seconds reads **Paused** and greys its track.
    - When nobody is listening, the card shows your last seven days as minutes a day, with today in green.
  - **Shelves**, on the right: **Continue Listening** first (last listened first, with the time left on each cover), then each library's **Recently Added** (books) or **Newest Episodes** (podcasts), with how long ago each arrived. Shelves fill the pane's height. Each row scrolls sideways, and the stack scrolls a shelf at a time.
- **Player**, laid out like Audiobookshelf's expanded player. The book being heard gets the widget:
  - a large cover; the title; the author and narrator; the chapter with its own track ("16:42" and "-10:13"); the book's track with the time left; the device and how it plays ("Direct play").
  - Beside it, **Also listening** lists the other sessions. Tap one to feature it.
  - Under that, your **Minutes listening** for the last 7 days, today's and this week's totals, items finished and days listened.
  - When nobody is listening, it features your most recent Continue Listening item, with when you last listened.

- **Top bar:** the library totals, as Audiobookshelf's Library Stats page sums them: books, authors, podcasts, hours and size, over the libraries this placement shows. Then the status: a green dot and **Listening** while someone listens, **Up to date**, or **Updated 3 min ago** with **Retry** when the data is stale.
- **Layout:**
  - At 1,000 reference pixels wide or more, the full Edge included, both looks show everything side by side.
  - Narrower placements show one pane at a time. Bookshelf has **Listening** and **Home** tabs in the bar, and opens on Listening while someone listens, else on Home. Player drops its side column and moves between listeners with **‹ ›**.
  - Short placements show one card or one shelf, and Player drops the chapter for the book's track and time left.
  - Until a cover loads, or when an item has none, a title card stands in: the title and author on grey.
- **States:**
  - Connecting, and no server chosen (with **Choose a server**).
  - Nobody listening.
  - Nothing on the shelves (with **Choose libraries**), and no libraries the key's user can open (with **Check connection**).
  - **An API key that isn't an admin's.** Audiobookshelf shows open sessions only to admins, so the widget follows the key's own user. Their item is "listening now" while its position moved in the last 90 seconds, and a line says so.
  - Audiobookshelf unavailable, with the reason and **Retry**. A refused key also offers **Check connection**. An address that answers with a web page says so.
  - Stale data after a failed refresh, or after a restart until Audiobookshelf answers. The last good data stays, and the status says how old it is.
  - The connector stopped. The last data stays, and a line above it says why, with **Retry**.

Positions are where each player last synced, about every 15 seconds while it plays. The widget never guesses between syncs.

## Settings (per placement)

- **Look:** Bookshelf (the default) or Player.
- **Appearance:** Automatic (the default, following Dashledge's theme), Light, Dark or Black. These are Audiobookshelf's own three themes.
- **Libraries:** which libraries the shelves, totals, Continue Listening and listeners cover. All of them unless you choose. The list comes from the server.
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
| Connector, no other hosts | Reads these routes, every one a GET:<br>• `status`: the server's version, every 30 minutes.<br>• `api/libraries`: the libraries and their kinds, every 10 minutes.<br>• `api/libraries/:id/stats`: each library's totals, every 30 minutes.<br>• `api/libraries/:id/items?sort=addedAt` (book libraries) and `api/libraries/:id/recent-episodes` (podcast libraries): the newest 12, every 5 minutes.<br>• `api/sessions/open`: everyone's open playback sessions, every 5 seconds while someone listens, else every 15. Older servers use `api/users/online` instead. A non-admin key gets 404 or 403 there, and is asked again every 10 minutes.<br>• `api/me/items-in-progress` and `api/me/progress`: the key's own Continue Listening and its positions, every 30 seconds. Older servers without `api/me/progress` use `api/me/progress/:id` per item.<br>• `api/me/listening-stats`: the key's own listening by day, every 10 minutes.<br>It reaches nothing but your Audiobookshelf. Listener IP addresses, device IDs, file and cover paths, and descriptions never reach the view. |
| Command `refresh` | **Retry**: reads everything again now. |
| `images` for `api/items/*/cover` | Covers, from Audiobookshelf's own cover cache, 480 pixels wide. |
| `settings`, `settings.choices` | Each placement keeps its own look, appearance, libraries and whether names show. The view offers the server's libraries for the Libraries setting. |
| `ui` | Dashledge's kit, used for its sizes, tap targets and states. The colours are Audiobookshelf's. |

One connector serves every placement on a connection. Placement settings reach only the view, so each view filters by library itself. The last good data is stored, up to 256 KiB, so a restart shows it at once, marked stale until Audiobookshelf answers.

## Credits

- **Colours:** Audiobookshelf's own tokens, from `client/assets/tailwind.css` and `client/assets/app.css` in [advplyr/audiobookshelf](https://github.com/advplyr/audiobookshelf) and `assets/tailwind.css` in [advplyr/audiobookshelf-app](https://github.com/advplyr/audiobookshelf-app). The wooden shelf and its placard are drawn in CSS from those tokens. No Audiobookshelf texture or image is used.
- **Type:** Source Sans Pro by Adobe, the typeface Audiobookshelf uses. It is bundled as a Latin subset (`view/fonts/`, about 12 KB per weight) under the SIL Open Font License 1.1 (`view/fonts/OFL-source-sans-pro.txt`).
- **Icon:** an original mark of books on a shelf with headphones, in Audiobookshelf's green. It isn't Audiobookshelf's logo.

This plugin isn't made by or affiliated with Audiobookshelf or its developers, and implies no endorsement.

## Changes

- **1.0.0:** First release. Looks like Audiobookshelf, with its light, dark and black themes. Two looks per placement:
  - Bookshelf: who's listening, with the chapter and time left, beside the Home page's wooden shelves of Continue Listening, Recently Added and Newest Episodes.
  - Player: the book being heard, large, with your week of listening.

  Library totals sit in the bar. A key that isn't an admin's follows its own listening.
