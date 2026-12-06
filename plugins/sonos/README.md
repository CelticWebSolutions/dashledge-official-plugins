# Sonos

Every room on your Sonos system, on the Edge: what's playing everywhere, grouping, each room's volume, the queue, favorites and playlists, your music library and shares, the TV and line-in sources, sound settings, the sleep timer and alarms. It finds your speakers on its own and talks to them on your network, with no Sonos account, no cloud and nothing to type. It needs Dashledge 0.35.0 or later: 0.34.0 lets a plugin find devices over Bonjour, and 0.35.0 adds the music-service sign-in Search uses.

## What it shows

- **Rooms:** every room and group, playing first, then paused, then idle; the list keeps its order while you're using it. Each card shows the room or the rooms grouped together, the album art or a glyph for TV and line-in, the track and artist, a play button with a ring that fills as the track plays, and the group's volume. A portable speaker shows its battery. Tap a card to control that group. Hold one for its quick actions: play or pause it, join it to the group you're controlling, ungroup it, or control it.
- **Now playing:** the album art large, the title, artist and album, a progress bar with times, previous, play or pause, next, shuffle and repeat (off, all, one), and the group's volume. The page glows with the cover's colour, chosen once per track, and its most vivid colour fills the progress and volume bars, the meters and the open tab, lightened or darkened to stand out. Under the volume, **Rooms**, **Sound** and **Sleep** open their sheets; Sleep shows the minutes left while a timer runs. Slide the cover left for the next track or right for the previous one.
- **The group chip:** "Kitchen + 2" opens the Rooms sheet.
- **The panel** holds things to play, under the tabs **Up Next**, **Lyrics** (with the Lyrics setting on), **Favorites**, **Browse** and **Search**. With all five, the open tab shows its name and the others their icon.
- **Up Next:** the queue, opened at the track that's playing, with the tracks already played folded behind a button above it. Tap a track to play from there. Slide one left to show **Remove**, or slide it all the way to remove it. **Clear queue** (tap twice) empties it. TV and line-in have no queue, and it says so.
- **Lyrics:** the song's synced lyrics from LRCLIB, large; the line playing lights up and the list scrolls with the song, and a tap on a line plays from there. A finger on the lyrics pauses the scrolling for a few seconds.
- **Favorites:** your presets, Sonos Favorites and Sonos Playlists. One tap plays one on the group.
- **Search:** pick **TuneIn** or **Spotify**, tap the field for the touch keyboard, and search. The best matches appear beside the keys as you type, and tapping one plays it right away; **Search** lists every match. TuneIn finds stations by name, city or genre, with no sign-in. Spotify finds tracks, albums, artists and playlists once you tap **Sign in to Spotify** and finish on Spotify's page in this computer's browser; Dashledge keeps that sign-in, and the widget never sees it. Play a result now, or queue it next; open an artist to see more. Everything plays in the group you're controlling through your speakers' own TuneIn or Spotify account, so Spotify plays only if your speakers already have it. Searching music services isn't something Sonos documents for other apps, so a service may change it and break search.
- **Browse:** your Music Library, music shares, Sonos Playlists, Favorites and radio. Only the sources your system has are listed. Play an album or track now, or next after the current track. Art loads as rows come on screen, with a pulsing placeholder; folders and entries without art show what they are: library, shares, artists, albums, genres, songs, playlists or radio.
- **Sheets** close with ✕, with their button again, or by dragging the header down.
- **Rooms sheet:** check the rooms to group with this one, and set each room's own volume.
- **Sound sheet:** the room's bass, treble and loudness, and on a soundbar Night Sound, Speech Enhancement, the Sub and its level, and the surrounds and their level. Only the settings that speaker has are shown. **Sound profiles** save a room's sound and volume under a name to apply to any room; settings another speaker doesn't have are skipped.
- **Sleep & alarms sheet:** the **sleep timer** (Off, 15 or 30 minutes, 1 hour or 90 minutes, and **+15** while it runs) and your **alarms**, which you can turn on and off.
- **On a TV:** a home theater shows how its speakers are set up (soundbar, Sub, rears) and its Night Sound, Speech Enhancement and Sub.
- **StandBy:** with **StandBy clock** on, after 10 minutes with nothing playing it shows a large clock, tinted from the last album art. A tap brings the controls back.
- **Layout:** the full Edge shows the rooms, now playing and the side panel side by side; the panel button hides the panel to give Now Playing the room. A smaller placement drops the tabs, then the room list, and the smallest is one room's card.
- **States:** finding your system, a network with no Sonos speakers yet, and a system that stopped answering, with **Try again**.

## Connection

There isn't one. Your Sonos speakers announce themselves on your network over Bonjour (`_sonos._tcp`), and Dashledge tells the plugin where they are. On the Mac, the first time, macOS asks to let Dashledge find devices on your local network; allow it. On Windows, allow Dashledge through the firewall on private networks if asked.

With more than one Sonos system on the network, the widget controls the largest one, or the one you choose under **Sonos system**.

Local control needs UPnP, which is on unless you turned it off. In the Sonos app, check Settings › System › Network › UPnP. If **Authentication** is on there for local control, Sonos asks other apps for a code, and this plugin can't control your speakers.

## Settings (per placement)

- **Room:** the room this placement opens on. Picking a room in the widget saves it here, so a reload opens on it, or on the group it has joined. **Automatic** follows whatever is playing.
- **Sonos system:** with more than one system on the network, the one this widget controls.
- **Lyrics:** a Lyrics tab with the song's synced lyrics from LRCLIB, when it has some. Off by default.
- **Side panel:** Up Next, Lyrics, Favorites and Browse beside Now Playing on the full Edge. On by default; the panel button at the top right of Now Playing hides or shows it, and the choice is kept here.
- **StandBy clock:** the large clock after 10 minutes with nothing playing. Off by default.
- **Appearance:** Automatic, Dark or Light.

## What it may do

| Grant | Why |
|---|---|
| Finds Sonos devices on your network (`_sonos._tcp`), on port 1400 over `http` and `ws` | Dashledge gives the plugin the speakers it finds over Bonjour, and lets it reach only those, only on port 1400. The connector keeps one Control API WebSocket to a speaker that stays put (never a portable one) for the rooms, groups, favorites and playlists, and up to seven more, one per group that's playing, paused or that you're using, for its playback, track and volume. Rooms without one are asked over UPnP every 10 seconds. Room volume, sound settings, the queue, browsing, the sleep timer, TV and line-in and alarms are UPnP calls to the speaker itself. No credential is involved: Sonos local control has none. |
| Images: `getaa` on a speaker | Album art for a track, which every speaker serves at `/getaa`. |
| Images and connector hosts: `https://i.scdn.co`, `https://is1-ssl.mzstatic.com`, `https://is2-ssl.mzstatic.com`, `https://is3-ssl.mzstatic.com`, `https://is4-ssl.mzstatic.com`, `https://is5-ssl.mzstatic.com`, `https://m.media-amazon.com`, `https://resources.tidal.com`, `https://lh3.googleusercontent.com`, `https://cdn-profiles.tunein.com`, `https://cdn-radiotime-logos.tunein.com`, `https://e-cdns-images.dzcdn.net` | Art for favorites and radio stations, which music services keep on their own image servers (Spotify, Apple Music, Amazon Music, TIDAL, YouTube Music, TuneIn and Deezer). Dashledge fetches the picture for the view, and an image at a full URL must be on a connector host. The connector itself never contacts them. |
| Music service Spotify (`https://spotify-v5.ws.sonos.com/smapi`) | Only after you sign in from Search: what you search for and open, sent by Dashledge with your sign-in, for this household. Read-only: it can't change your Spotify library. Settings → Connections lists the sign-in, with Disconnect. |
| Connector host `https://legato.radiotime.com` | Only when you search: TuneIn's music-service endpoint, sent your search words and one of your speakers' serial numbers, the way the Sonos app sends them. No household ID, account or sign-in. |
| Connector host `https://lrclib.net` | Only with **Lyrics** on: the track's title, artist, album and length, asked once per track, to find its synced lyrics. |
| Connector commands | Your taps, each only after a tap in the widget: `transport` (play, pause, next, previous, seek, shuffle and repeat), `volume` (a group's, a room's, mute), `group`, `play` (a favorite, a playlist, the TV or a line-in, something you browsed), `queueEdit` (play from a track, remove one, clear), `setSound`, `sleep`, `setAlarm` and `apply` (a sound profile or preset). Reading, which the view does as you open a tab: `refresh`, `watch` (keeps the group on screen live) and `read` (the queue, a browse folder, a room's sound, alarms, your profiles and presets, lyrics). Saving on this computer: `save` (a profile or preset, deleting one, the Sonos system you chose). Each command takes an `action` and refuses any it doesn't list. A group command goes to that group's coordinator, and when the group has moved, it reads the groups again and sends it once more. |
| Connector storage | Your sound profiles and presets, and the Sonos system you chose. They stay on this computer. |
| `settings`, `settings.choices` | Each placement keeps its settings. The view offers your rooms and systems as the Room and Sonos system choices. |
| `ui` | Dashledge's type and state styles. The black canvas, the art tint and the controls are the plugin's own. |
| `images` | Album art, on the speaker and on the music services' image servers above. |
| `keyboard` | The touch keyboard, to name a sound profile or preset. |

## What needs the Sonos app

Searching a music service's catalog, signing in to a service, Trueplay tuning, adding or naming rooms and system updates all happen in the Sonos app. The plugin plays what your system already has: favorites, playlists, your library, radio and what's in the queue.

## Credits

The Control API commands and events follow Sonos's documentation for developers. The UPnP calls follow the community's work in [SoCo](https://github.com/SoCo/SoCo) and [node-sonos-ts](https://github.com/svrooij/node-sonos-ts). Lyrics come from [LRCLIB](https://lrclib.net). The type is Inter, under the SIL Open Font License. Sonos is a trademark of Sonos, Inc. This plugin isn't made or endorsed by Sonos, and it uses no Sonos logo.

## Changes

- **1.1.1:** the Spotify sign-in card and this page say "this computer" in place of "this Mac", and the setup notes cover the Windows firewall prompt.
- **1.1.0:** a Search tab: find TuneIn stations, and after signing in, Spotify tracks, albums, artists and playlists, with the touch keyboard, and play or queue them through your speakers. Needs Dashledge 0.35.0.
- **1.0.0:** first release. Every room and group on your Sonos system, found on its own: now playing, grouping, room volumes, the queue, favorites, playlists, browsing, TV and line-in, sound settings with profiles and presets, the sleep timer, alarms, lyrics and a StandBy clock.
