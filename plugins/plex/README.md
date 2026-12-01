# Plex

Who's watching on your [Plex Media Server](https://www.plex.tv/media-server-downloads/) right now and how each stream reaches its player, beside what was recently added, with posters. It connects to one Plex Media Server with the owner's `X-Plex-Token`, which stays in Dashledge. It only reads: it never stops a stream or changes the server.

## What it shows

It looks like Plex's own apps: Plex Web's charcoal greys, posters first, and Plex's yellow-orange (#e5a00d) for progress, focus and what's active. The colours and radii come from Plex Web's stylesheet (`view/style.css` lists each). Plex sets headings in Circular, which isn't open-licensed, so the view uses the system typeface Plex Web itself falls back to; no font is bundled.

- **Header:** a Plex-coloured mark and the server's name. Then the streams in figures, such as "4 streams · 1 transcoding · 26.1 Mbps · WAN 8.4 Mbps". A status chip reads **Live** in Plex's orange while someone watches, **Up to date**, or **Updated 3 min ago** with **Retry** when the data is stale.
- **Now Playing** (noticed first), a card for each session as Plex's dashboard draws it:
  - The item's art behind its poster (the show's for an episode, the album's cover for a track), with a play or pause mark on the poster's corner. The title, and the line under it: "S2 · E3 — The Night Ferry", the artist and album, or the year.
  - Who is watching, with their initial, and on which player. Then how it streams, in Plex's words and colours: **Direct Play** in green, **Direct Stream**, or **Transcode** in orange, written **Transcode (hw)** when the GPU does the work, with the quality change such as "4K → 1080p", **Local** or **Remote** (and relayed), and the bandwidth. A transcode or direct stream says why, such as "Video HEVC → H.264 · Subtitles burned in · Audio TrueHD → AAC".
  - The position, the length and the time left, over a progress bar in Plex's orange along the card's foot. Playing cards move on between reads; paused ones grey their bar.
  - Playing comes first, then buffering and paused. Up to three cards share the width, more scroll sideways.
- **Recently Added**, as Plex's home hubs: a poster shelf per library, headed "Recently Added in Movies", "… in TV Shows" and so on, the library with the newest arrival first. Up to 40 of the newest arrivals of the kinds the placement shows, newest first, each poster with a corner tag saying when it arrived (**2 h ago** in Plex's orange for the last day, then "Yesterday", "4 days ago"), its title and the year, season or episode under it. Albums are square. The first library fills the pane, the next one's heading shows below it, and the rest scroll down.
- **Nobody watching:** Recently Added becomes the hero. The newest arrival takes a spotlight over its artwork, and the shelves get the room.
- **Layout:**
  - The full Edge, or any placement 1000 pixels wide or more, shows Now Playing and Recently Added side by side.
  - A smaller placement shows one, with the other a tap away on Plex-style underlined tabs at the top. It opens on Now Playing while someone watches, else on Recently Added.
  - A narrow or short placement draws compact cards, the poster down the left. A tall, narrow one stacks them. Short cards leave out whole lines, least important first.
  - Until a poster loads, or when Plex has none of its own, a title card stands in, as Plex draws one: the title on grey.
- **States:**
  - Connecting, and no server chosen (with **Choose a server**).
  - The connector stopped: the last data stays, playback positions hold, the status chip reads **Stopped**, and a line above the panes says why, with **Retry**.
  - Nobody watching, and nothing recently added of the chosen kinds (with **Change what's shown**).
  - Plex unavailable, with the reason and **Retry**. A refused token also offers **Check connection**. An address that answers XML or a web page says so.
  - Stale data after a failed refresh, or after a restart until Plex answers: the last good data stays, and the status chip says how old it is.

How a stream is delivered comes from Plex's own decisions (`videoDecision`, `audioDecision`, `subtitleDecision` in the session's `TranscodeSession`). Plex doesn't send a reason, so the reason is read from what changes between the source and what's sent: the video or audio codec, the resolution, burned-in subtitles or the container, as Plex's dashboard and Tautulli describe them.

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
| Connector, no other hosts | It reads three kinds of route, all read-only, each with `Accept: application/json` because Plex answers XML otherwise. The server's root gives its friendly name and version, every 10 minutes. `status/sessions` gives who is watching: every 5 seconds while someone does, else every 20. `hubs/home/recentlyAdded` gives the newest 24 of each kind, every 10 minutes: one read each for movies (`type=1`), TV (`type=2`), music (`type=8`) and photos (`type=13`), Plex's own Recently Added hubs. Reading each kind on its own keeps a big TV or music import from pushing the movies out of a Movies-only placement. It reaches nothing but your Plex, and keeps player addresses, file paths, device IDs, avatars and the owner's plex.tv name out of what the view gets. |
| Command `refresh` | **Retry**: reads everything again now. |
| `images` for `library/metadata/*/thumb/*` and `library/metadata/*/art/*` | Posters and backdrops, from the server's own copies of each item's artwork. Artwork Plex links elsewhere, such as agent or Live TV URLs, isn't asked for. |
| `settings` | Each placement keeps its own kinds of media and whether names show. |
| `ui` | Dashledge's look: its tokens, panels, rows, buttons and state styles. |

One connector serves every placement on a connection. Placement settings reach only the view, so each view filters Recently added itself. The last good sessions and arrivals are stored, up to 256 KiB, so a restart shows them at once, marked stale until Plex answers.

The icon is an original mark in Plex's amber. It isn't Plex's logo and implies no endorsement.

## Changes

- **1.0.0:** First release. Needs Dashledge 0.28.1, whose connection Test asks Plex for JSON. Now Playing as Plex-style cards over each item's artwork, with who is watching, Direct Play, Direct Stream or Transcode and why, bandwidth and progress in Plex's orange, beside Recently Added as Plex's home hubs, a poster shelf per library. Each placement chooses the kinds of media it lists and whether user names show.
