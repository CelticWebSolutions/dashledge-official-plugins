# Plex

Who's watching on your [Plex Media Server](https://www.plex.tv/media-server-downloads/) right now and how each stream reaches its player, beside what was recently added, with posters. It connects to one Plex Media Server with the owner's `X-Plex-Token`, which stays in Dashledge. It only reads: it never stops a stream or changes the server.

## What it shows

It is laid out as Plex Web (app.plex.tv) lays it out: its dark top bar, its Dashboard's Now Playing cards and its home hubs, in Plex Web's charcoal greys with Plex's yellow-orange (#e5a00d) for progress, focus and what's active. The colours and radii come from Plex Web's stylesheet (`view/style.css` lists each). **Plex Web is dark-only, so the widget stays dark whatever Dashledge's theme is.** Plex sets headings in Circular, which isn't open-licensed, so the view uses the system typeface Plex Web itself falls back to; no font is bundled.

- **Top bar**, Plex Web's dark bar: the mark, then the server's name where Plex names the server or library. At the right, quietly, the streams in figures, such as "4 streams · 1 transcoding · 26.1 Mbps · WAN 8.4 Mbps", and the status: an orange dot and **Live** while someone watches, **Up to date**, or **Updated 3 min ago** with **Retry** when the data is stale.
- **Now Playing** (noticed first), as Plex Web's Dashboard (Settings → Status → Now Playing) draws it: a horizontal card per session.
  - The poster on the left (the show's for an episode, the album's cover for a track), with a play or pause mark on its corner, over the item's art dimmed behind the card.
  - Beside it, the title and the line under it ("S2 · E3 — The Night Ferry", the artist and album, or the year), then the user's initial and name, the player and its platform.
  - Plex's stream detail lines, in Plex's words: **Stream** (Direct Play in green, Direct Stream, or Transcode in orange, written "Transcode (hw)" when the GPU does the work, with the quality change such as "4K → 1080p"), **Video** ("Transcode (HEVC 4K → H.264 1080p)"), **Audio**, **Subtitle** ("Burn (PGS)"), **Container** and **Location** (LAN or WAN, and the bandwidth). A card shows as many whole lines as fit, in that order, and leaves out the rest.
  - The elapsed and total time over Plex's orange progress bar along the card's foot, with the time left, or Paused. Playing cards move on between reads; paused ones grey their bar.
  - Playing comes first, then buffering and paused. The pane shows as many whole cards as it holds (two by two on the full Edge), and the rest scroll down a row at a time, counted in the heading, such as **+2 more**.
- **Home**, as Plex Web's home hubs, each a row headed with its title and a chevron:
  - **Continue Watching** first: Plex's On Deck, as 16:9 stills with an orange bar under each for how far in, the show and "S2 · E5" or the title and year under them.
  - Then **Recently Added Movies**, **Recently Added TV Shows** and so on, a poster row per library, the library with the newest arrival first: up to 40 of the newest arrivals of the kinds the placement shows, 2:3 posters with Plex's small radius, the title in white and the year, season or "S1 · E12" in grey under each. Albums are square.
  - Rows show only whole posters, and the pane only whole hubs; the next hub's heading shows below the last one that fits, and the rest scroll down.
- **Nobody watching:** the hubs become the hero. The newest arrival takes a spotlight over its artwork, and the hubs get the room.
- **Layout:**
  - The full Edge, or any placement 1000 pixels wide or more, shows Now Playing and Home side by side.
  - A smaller placement shows one, with the other a tap away on Plex-style underlined tabs in the top bar. It opens on Now Playing while someone watches, else on Home.
  - Short cards leave out whole detail lines, least important first; a narrow placement stacks the cards.
  - Until a poster loads, or when Plex has none of its own, a title card stands in, as Plex draws one: the title on grey.
- **States:**
  - Connecting, and no server chosen (with **Choose a server**).
  - The connector stopped: the last data stays, playback positions hold, the status reads **Stopped**, and a line above the panes says why, with **Retry**.
  - Nobody watching, and nothing recently added of the chosen kinds (with **Change what's shown**).
  - Plex unavailable, with the reason and **Retry**. A refused token also offers **Check connection**. An address that answers XML or a web page says so.
  - Stale data after a failed refresh, or after a restart until Plex answers: the last good data stays, and the status says how old it is.

How a stream is delivered comes from Plex's own decisions: each selected stream's `decision` (`directplay`, `copy`, `transcode`, or `burn` for subtitles), else `videoDecision`, `audioDecision` and `subtitleDecision` in the session's `TranscodeSession`. Plex doesn't send a reason, so the reason is read from what changes between the source and what's sent: the video or audio codec, the resolution, burned-in subtitles or the container, as Plex's dashboard and Tautulli describe them.

## Settings (per placement)

- **Recently added shows:** movies, TV shows, music, or all of them (the default). With all of them, photos appear too.
- **Show who's watching:** on by default. Turn it off to keep Plex user names off a shared screen; the player's name still shows.

## Connecting

The connection form walks you through it, with a link to Plex's guide. Needs **Dashledge 0.28.1 or later**: Plex answers XML unless it's asked for JSON, and the connection form's **Test** sends `Accept: application/json` only from 0.28.1. On older releases Test fails against a working server.

Add a connection with your **Plex Media Server URL**, such as `http://plex.local:32400/` (the server itself, not app.plex.tv), and your **X-Plex-Token**. To find the token, sign in to Plex Web as the server's owner, open any movie or episode, choose **⋯ → Get Info → View XML**, and copy what follows `X-Plex-Token=` in the address of the page that opens. Only the owner's token can list everyone's sessions. **Test** reads `status/sessions`. The widget names the server with the name you gave the connection, else Plex's own friendly name.

## What it may do

| Grant | Why |
|---|---|
| A connection (`X-Plex-Token` header) | Reads your Plex Media Server. Dashledge adds the token to requests for that address only, so the plugin never sees it. |
| Connector, no other hosts | It reads four kinds of route, all read-only, each with `Accept: application/json` because Plex answers XML otherwise. The server's root gives its friendly name and version, every 10 minutes. `status/sessions` gives who is watching: every 5 seconds while someone does, else every 20. `hubs/home/recentlyAdded` gives the newest 24 of each kind, every 10 minutes: one read each for movies (`type=1`), TV (`type=2`), music (`type=8`) and photos (`type=13`), Plex's own Recently Added hubs. Reading each kind on its own keeps a big TV or music import from pushing the movies out of a Movies-only placement. `library/onDeck` gives Continue Watching, the newest 16, every 5 minutes; a server without it (404) just has no Continue Watching row. It reaches nothing but your Plex, and keeps player addresses, file paths, device IDs, avatars and the owner's plex.tv name out of what the view gets. |
| Command `refresh` | **Retry**: reads everything again now. |
| `images` for `library/metadata/*/thumb/*` and `library/metadata/*/art/*` | Posters and backdrops, from the server's own copies of each item's artwork. Artwork Plex links elsewhere, such as agent or Live TV URLs, isn't asked for. |
| `settings` | Each placement keeps its own kinds of media and whether names show. |
| `ui` | Dashledge's look: its tokens, panels, rows, buttons and state styles. |

One connector serves every placement on a connection. Placement settings reach only the view, so each view filters Recently added itself. The last good sessions and arrivals are stored, up to 256 KiB, so a restart shows them at once, marked stale until Plex answers.

The icon is an original mark in Plex's amber. It isn't Plex's logo and implies no endorsement.

## Changes

- **1.0.0:** First release. Needs Dashledge 0.28.1, whose connection Test asks Plex for JSON. Laid out as Plex Web: Now Playing as its Dashboard's cards, with who is watching and Plex's stream detail lines (Direct Play, Direct Stream or Transcode, video, audio, subtitles, container and location) and progress in Plex's orange, beside its home hubs: Continue Watching from On Deck, then a Recently Added poster row per library. Dark, as Plex Web is, whatever Dashledge's theme. Each placement chooses the kinds of media it lists and whether user names show.
