# Dispatcharr

Live TV from your [Dispatcharr](https://github.com/Dispatcharr/Dispatcharr) on the Edge. Watch a channel, or two side by side, pick from the channel guide, and see what's streaming on your server, with the controls an admin needs: stop a stream or one viewer, switch a channel to its next source, record from the guide, and refresh playlists and guide data.

## What it shows

- **The picture**, at 16:9 and the full height of the placement. Its channel number or logo, name, what's on, what's next and how far through it is ride on the picture, and fade while it plays. A tap brings them back with the controls:
  - **Channel up and down** through the placement's channels.
  - **Sound.** Only the selected picture plays sound. A channel Dashledge reopens by itself, such as the one you were watching last, starts silent until you tap.
  - **Side by side** opens a second picture and the guide to choose its channel. Tap a picture to select it: the guide plays into the selected one, and its sound plays.
  - **✕** stops watching here: it closes this widget's own stream, and anyone else watching the channel on Dispatcharr carries on. With two pictures it closes one; with one, it goes back to choosing a channel, and the channel doesn't come back the next time the widget opens.
  - **Guide** opens the guide over the picture when it isn't beside it.
- **The guide:** sized to read from desk distance on the Edge: tall rows, each channel's logo, name and number, and about 320 pixels per half hour so a half-hour show fits its title. It starts at the last half hour, and **‹ ›** page through the six hours ahead (**Now** comes back). Chips across the top narrow it to one of your channel groups. What's on now is tinted with its progress along its foot, what's ended fades, a red line and pill mark the time, *Live* and *New* programmes are tagged, and a dot marks channels someone is watching. Tap a channel to watch it. Tap a programme for its details and poster, with **Watch**, **Watch side by side** and, for admins, **Record**.
- **Streaming now** (admins): each channel Dispatcharr is streaming, busiest first, with its viewers, bitrate, resolution and codecs, how long it's been up, its health and the source it's using. Each viewer shows their address, player, format and how long they've watched. **Next source** switches the channel to its next stream, **Stop** stops it for everyone, and **Disconnect** drops one viewer. Stop and Disconnect ask to be tapped twice.
- **Streaming stats** (the **Show** setting's last choice; admins): a dashboard in place of the picture. Across the top: live channels, viewers (with on-demand and catch-up), bandwidth from providers and to viewers, and the busiest playlist's connections. A card for each live channel, busiest first, with its current bitrate as a large reading over a graph of the last five minutes, viewers, uptime, average bitrate, picture and sound, ffmpeg's speed (amber when it falls below 0.95×, when Dispatcharr transcodes), its source and the playlist connection it uses, its viewers with **Disconnect**, and **Next source** and **Stop**. Beside them, each playlist's connections in use against its limit (red when full, the usual cause of *stream limit reached*), and the movies, episodes and catch-up being watched. Dispatcharr updates a channel's byte count every few seconds; the current bitrate is measured across its changes in the last 15 seconds, so it doesn't jump between readings. A narrower placement stacks the playlists under the cards.
- **Server** (admins): your playlists (M3U and Xtream Codes accounts) with their state, last refresh, stream limit and expiry, each with **Refresh**, and **Refresh all**. Your guide sources with **Refresh**. Recordings scheduled, with **Cancel**, or under way, with **Stop**, which keeps what's recorded so far. Dispatcharr's version.
- **Layout:** on the full Edge the picture takes the left and the guide or Streaming now the right. Two pictures side by side take the whole width, and the guide opens over them. A narrower placement narrows the picture down to half its width to keep the guide beside it, then opens the guide over it instead.
- **States:** connecting; no connection chosen (with **Choose connection**); no channels; Dispatcharr unreachable or refusing the key (with **Retry** and **Check connection**). A picture says why it isn't playing: Dispatcharr's stream limit, no working source, network settings refusing this computer, or video this computer can't decode. It tries again by itself where trying again can help.

## Video

Dispatcharr 0.34 and later repackage a channel as fragmented MP4 when asked, and the view plays that directly with Media Source Extensions, H.264 or HEVC with AAC, AC-3, E-AC-3 or MP3 audio. Older Dispatcharr, or a channel it sends as MPEG-TS anyway, is converted in the view by [mux.js](https://github.com/videojs/mux.js) (Apache-2.0, `view/vendor/`). Channels in MPEG-2 video play only through an output profile that converts them: choose one in **Playback**.

Watching a channel counts as a viewer in Dispatcharr like any other player, and against the API key user's stream limit. The view stops its streams when the widget leaves the screen, so Dispatcharr can free the provider's connection.

## Connecting

The connection form in Widget Studio walks you through it. Add a connection with your **Dispatcharr URL**, such as `http://dispatcharr.local:9191/` (include a path if a proxy serves it under one), and an **API key**: in Dispatcharr, click your name at the bottom of the sidebar, open **API & XC**, and click **Generate API Key**. **Test** reads `api/accounts/users/me/`.

Any user's key can watch and read the guide. Streaming now, the Server tab, recording and every control need an **Admin** user's key; with another user's key they're hidden.

## Settings (per placement)

| Setting | What it does |
| --- | --- |
| Channels | All the channels you can watch (the default), or only one of Dispatcharr's channel profiles. |
| Playback | Dispatcharr's default, or one of its output profiles, such as one that converts to H.264 for channels that won't play here. |
| Channel logos | **Dispatcharr's logos (its M3U and EPG output)** (the default): the logo Dispatcharr gives each channel, which its `/output/m3u` and `/output/epg` link as `api/channels/logos/<id>/cache/`. Every channel has one, served by Dispatcharr. **The playlist source's own logos** or **The guide source's own logos (EPG data)** show the logo your provider's playlist or guide data gives a channel instead, where Dashledge can load it: one Dispatcharr keeps a copy of, or a Schedules Direct station logo. Other channels keep their Dispatcharr logo. |
| Show | The picture and the channel guide (the default), the picture and what's streaming, the picture alone, or **Streaming stats, without the picture**. |
| Admin controls | On by default. Off hides the controls even with an Admin key. |

## What it may do

| Grant | Why |
| --- | --- |
| A connection (`X-API-Key` header) | Reads your Dispatcharr. Dashledge adds the key to requests for that address only, so the plugin never sees it. |
| Connector, host `https://logos.json.schedulesdirect.org` | The only outside host: Schedules Direct's public station logos, which guide data from Schedules Direct points at. The view loads them for **From the guide data (EPG)**; nothing is sent there but the logo's address. Everything else is your Dispatcharr. Reads `api/channels/channels/` (with each channel's streams), `api/channels/streams/by-ids/` and `api/channels/logos/` (which logo the playlist gives each channel), `groups/` and `profiles/`, `api/core/outputprofiles/`, `api/epg/epgdata/`, `api/epg/sources/` and `api/core/version/` every 10 minutes; `api/epg/grid/` (half an hour back to six hours ahead) every 5 minutes; `proxy/stats/` (live channels, on-demand and catch-up sessions) every 3 seconds; `api/m3u/accounts/` and `api/channels/recordings/` every minute. Only while a placement is on screen. Playlist accounts carry your provider's address, username and password, their connections' search and replace patterns, which can hold them too, and streams their provider address; they stay in the connector and never reach the view, which gets only each connection's id, name and limit. |
| Commands `watch`, `remember` | Keep the data coming while a placement is on screen, and remember the channels you last watched (for this connection). |
| Commands `catalog`, `guide`, `details` | The channel list and the guide, fetched by the view only when they change, and a programme's description when its details open. Each reply stays under Dashledge's 1 MiB limit: a lineup too big for that gets as much of the guide ahead as fits, at least an hour. |
| Commands `stopChannel`, `stopClient`, `nextStream` | **Stop**, **Disconnect** and **Next source**: `POST proxy/ts/stop/<channel>`, `proxy/ts/stop_client/<channel>` and `proxy/ts/next_stream/<channel>`. |
| Commands `refreshPlaylists`, `refreshGuide` | **Refresh**: `POST api/m3u/refresh/` (all, or one account) and `api/epg/import/`. |
| Commands `record`, `cancelRecording`, `stopRecording` | **Record**: `POST api/channels/recordings/` for the programme's channel and times. **Cancel** a scheduled recording: `DELETE api/channels/recordings/<id>/`. **Stop** one under way, keeping what it recorded: `POST api/channels/recordings/<id>/stop/`. |
| Stream `tv`, `tv-profile` (HTTP) | Plays a channel: `GET proxy/ts/stream/<channel>?output_format=…&skip_redirect=true`, with an output profile for `tv-profile`. Dashledge relays the video to the view as it arrives; `skip_redirect` asks Dispatcharr to proxy channels it would otherwise hand straight to the provider. |
| Images `api/channels/logos/*/cache`, `api/epg/programs/*/poster`, `https://logos.json.schedulesdirect.org/stationLogos/*` | Channel logos Dispatcharr keeps, programme posters, and Schedules Direct station logos. |
| `settings`, `settings.choices` | Each placement's channels, playback and layout; the lists of channel and output profiles the settings offer. |
| `ui` | Dashledge's look. |

## Requirements

Dashledge 0.12.0 or later: the first release with HTTP streams. Tested against Dispatcharr 0.34.1.

## Changes

- **1.0.3:** The reasons a picture isn't playing say "this computer" or "here" instead of "this Mac", since Dashledge runs on Windows and Linux too.
- **1.0.2:** The picture is the video itself, composited by macOS at the channel's own frame rate, so it plays as smoothly on the Edge as on any display. It was drawn onto a canvas, which WebKit updated unevenly in a widget's frame; the video had shown black because the view cloned it from a template, which leaves a WebKit `<video>` without its video layer.
- **1.0.1:** Smoother playback: the picture stays a fragment and a second behind live (about 3.5 s with Dispatcharr's usual 2.5 s fragments) and never jumps ahead, which had made it stall every few seconds. Frames are drawn once each, at no more than the video's own size. The guide follows a finger on the Edge again: it no longer smooth-scrolls, which made each touch move restart an animation. **✕** now stops a single picture too, closing only this widget's stream.
- **1.0.0:** First release: live TV, two channels side by side, the channel guide with recording, what's streaming now, a streaming stats dashboard, and playlist and guide refreshes.
