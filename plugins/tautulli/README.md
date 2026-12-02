# Tautulli

What your Plex server is streaming, read through [Tautulli](https://tautulli.com): who's watching what, how each stream reaches its player and why it transcodes, the bandwidth on your network and off it, what was recently added, who and what is watched most, and plays per day over the last 30 days. It connects to one Tautulli server with its API key, which stays in Dashledge. It only reads: it never stops a stream or changes Tautulli or Plex.

## What it shows

It is laid out as Tautulli's own home page lays it out: its black navigation bar, its Activity cards over blurred artwork with the uppercase detail list, its Watch Statistics cards and its Recently Added posters, and its Plays by Date graph. The colours come from Tautulli's stylesheet and graph page (`view/style.css` lists each): charcoal `#282828` cards on `#1f1f1f`, `#e9a049` orange, `#f9be03` for what's active, and the graph's own series colours. The type is Open Sans, Tautulli's own face, bundled under the OFL.

**Tautulli has a dark interface only.** The **Appearance** setting also offers a light version, which is Dashledge's own take: the same orange and graph colours on white and pale grey, with dark grey standing in for Tautulli's white series, since white doesn't show on white.

### Looks

Each placement chooses one with **Look**.

- **Activity: Tautulli's home page** (the default).
  - **Activity** (noticed first): a card per stream, as Tautulli's home page draws them.
    - The poster on the left, over the item's backdrop, which Tautulli's image proxy dims and blurs itself.
    - Tautulli's detail list beside it, with its uppercase labels: **Product**, **Player**, **Quality** ("8 Mbps 1080p (7.7 Mbps)"), **Stream** ("Direct Play", "Direct Stream", or "Transcode (Speed: 2.1, HW)" or "(Throttled)"), **Container**, **Video** ("Transcode (HEVC 4K HDR10 → H.264 1080p)"), **Audio**, **Subtitle** ("Burn (PGS)"), **Location** (LAN or WAN, relayed, secure) and **Bandwidth**. Transcoded parts are in Tautulli's red, Direct Play in its orange. A short card leaves out whole lines, least telling first (product, container, location…); Stream always stays.
    - Under the card, the progress bar in Tautulli's orange (grey when paused), the title and who is watching, then the episode or year and the time.
    - The heading says what Tautulli's does: "4 streams (2 direct plays, 1 direct stream, 1 transcode)". Playing streams come first; more than fit scroll a whole card at a time, counted as **+2 more**.
  - Beside it on the whole Edge, **Watch Statistics** or **Recently Added**, switched in the top bar:
    - Watch Statistics: Tautulli's cards for **Most Watched TV Shows**, **Most Watched Movies** and **Most Active Users** over 30 days, each with the top title's poster and a ranked list, the leader in yellow. Smaller placements add **Most Played Artists** and **Most Active Platforms** where there's room.
    - Recently Added: the newest arrivals as posters, with how long ago each came.
  - **Nobody watching:** a short line says so, and the newest arrivals fill the room as a row of large posters.
- **Overview: readings and graphs.**
  - **Streams**, large, with a bar split into Direct Play, Direct Stream and Transcode in Tautulli's graph colours.
  - **Bandwidth**, large, with LAN and WAN under it.
  - **Plays · 30 days**.
  - **Plays by Date**: Tautulli's graph as stacked columns per day, TV, Movies, Music and Live TV in its own colours, with a legend of the totals.
  - Two stat cards under the graph, and the streams as rows beside it: poster, title, who and where, the decision with why it transcodes ("Video HEVC 4K → H.264 1080p · Subtitles burned in (PGS)"), and progress.

### Sizes

- The whole Edge shows everything of its look at once.
- Smaller placements show one part at a time, behind tabs in the top bar (Activity, Statistics, Recent; or Overview, Activity, Statistics or Plays). A placement opens on Activity while someone watches, else Statistics; the Overview look opens on Overview.
- Strips and small tiles draw streams as rows, keep only whole rows, cards and posters, and leave out what can't fit, such as a third reading or the poster beside a stat list.

### States

- Connecting, and no server chosen (with **Choose a server**).
- Tautulli up but **Plex unreachable**: the top bar says so in red, Activity explains, and the statistics and graph, which Tautulli keeps itself, still show.
- A refused key (with **Check connection**), Tautulli's API turned off (the message says to tick **Enable API**), an unreachable server, and an address that isn't Tautulli.
- Stale data after a failed refresh, or after a restart until Tautulli answers: the last good data stays, positions hold, and the status says how old it is, with **Retry**.
- The connector stopped: the last data stays, and a line above it says why, with **Retry**.

## Settings (per placement)

- **Look:** Activity (Tautulli's home page) or Overview (readings and graphs).
- **Appearance:** Automatic (follows Dashledge), Dark (Tautulli's own) or Light.
- **Show who's watching:** on by default. Turn it off to keep Plex user names off a shared screen: the player's name stands in, and Most Active Users is left out.

## Connecting

Needs **Dashledge 0.29.0 or later**, the first whose `images` routes can pin a query parameter (see the grants below).

1. Copy the address you open Tautulli at, with its port, such as `http://tautulli.local:8181/`. Include the HTTP root if you set one.
2. In Tautulli, open **Settings → Web Interface**, scroll to **API**, tick **Enable API** and save.
3. Copy the **API key** shown there (use **Generate** if it's empty).

**Test** runs `get_tautulli_info`, which Tautulli answers with 401 for a wrong key and 404 when its API is off. The widget names the server with the name you gave the connection, else the Plex server's name from Tautulli.

## What it may do

| Grant | Why |
|---|---|
| A connection (`apikey` query parameter) | Reads your Tautulli server. Dashledge adds the key to requests for that address only, so the plugin never sees it. |
| Connector, no other hosts | It runs read-only commands of Tautulli's API v2 (`api/v2?cmd=…`): `get_activity` every 5 seconds while someone watches, else 15; `server_status` (whether Tautulli reaches Plex) every 30 seconds; `get_server_friendly_name` and `get_tautulli_info` hourly; `get_recently_added` (24 items) every 10 minutes; `get_home_stats` for `top_tv`, `top_movies`, `top_music`, `top_users` and `top_platforms`, one call each so the cards don't depend on which ones Tautulli's own page shows, over 30 days, every 15 minutes; and `get_plays_by_date` over 30 days every 30 minutes. It reaches nothing but your Tautulli, and keeps IP addresses, emails, file paths, machine and session IDs and plex.tv avatars out of what the view gets. |
| Command `refresh` | **Retry**: reads everything again now. |
| `images` for `api/v2?cmd=pms_image_proxy` | Posters and blurred backdrops through Tautulli's image proxy, by Plex's own `/library/metadata/…` paths. The pattern pins `cmd=pms_image_proxy`, so this grant can't run any other API command. |
| `settings` | Each placement keeps its own look, appearance and whether names show. |
| `ui` | Dashledge's sizing, buttons and state styles, in Tautulli's colours. |

One connector serves every placement on a connection. The last good data is stored, up to 256 KiB, so a restart shows it at once, marked stale until Tautulli answers.

## Credits

The colours, type and layout follow Tautulli's own web interface (GPL-3.0), read from its stylesheet; no code, icons or artwork of Tautulli's are used. The icon is an original mark. Open Sans is © The Open Sans Project Authors, under the SIL Open Font License (`view/fonts/OFL-open-sans.txt`). This plugin is not made by or affiliated with Tautulli or Plex.

## Changes

- **1.0.0:** First release. Needs Dashledge 0.29.0 for pinned image routes. Tautulli's home page on the Edge: activity cards with its detail lines (Direct Play, Direct Stream or Transcode and why, quality, container, video, audio, subtitles, location, bandwidth), watch statistics and recently added; or an Overview of streams, bandwidth and Tautulli's plays-by-date graph. Shows when Tautulli can't reach Plex. Dark like Tautulli, or light. Each placement chooses its look, appearance and whether user names show.
