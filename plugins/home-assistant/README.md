# Home Assistant

Your Home Assistant rooms as tabs, a **Favorites** tab of rooms and groups you make, and your
**Scenes**, drawn the way Home Assistant draws them. Tap to control them from the Edge.

- **The rail:** Favorites first, then each room in Home Assistant's order with what's on and its
  temperature ("2 on · 71°"), then Scenes. A long list scrolls under the widget's name, and
  fades at the end that has more.
- **A room:** its lights as brightness bars you drag, its thermostat as Home Assistant's dial,
  what's playing, then its switches, covers, locks and fans, then its sensors. A device's own
  settings, such as a speaker's Crossfade or Loudness switch, are folded into one "device
  settings" row, as Home Assistant's dashboards leave them out; tap Show to see them.
- **Favorites:** rooms you pin and groups you make, such as Movie night or Pinball. A group
  holds things from any room, scenes and rooms. **All off** turns off what's on in it.
- **Scenes:** your scenes and scripts as large buttons, by room.
- **Pictures:** a thing with a picture set in Home Assistant (`entity_picture`, such as a
  pinball machine's plug) shows as a picture tile, with a ring in the accent when it's on.

**Hold** anything still for about a second to add it to a group, start a new group (named on
the touch keyboard), or hide it from its room. The same actions are in its details: tap its name,
then **Add to group…** or **Hide from** its room. Scrolling never counts as a hold. Tap **Pin** on a
room's tab to pin it to Favorites.

- **Lights:** on and off from the icon, brightness on the bar, colour and white presets in
  the details.
- **Switches, toggle helpers and fans:** on and off; fan speed in the details.
- **Climate:** the target temperature with − and +, the current action (Heating, Cooling), and
  the modes in the details.
- **Covers:** open, stop and close; position in the details.
- **Locks:** lock from the row. Unlocking always asks you to confirm.
- **Media players:** what's playing, previous, play or pause and next; volume in the details.
- **Sensors:** the reading with its unit, and the last 24 hours in the details. Binary sensors
  in Home Assistant's own words: Wet or Dry, Detected or Clear, Open or Closed.
- **Scenes, scripts and buttons:** tap to run.

Tap a thing's name for its details. A whole-widget screen says when Home Assistant lists
nothing, the token is refused, or Home Assistant can't be reached, with Retry or the
connection's fix; a reading that's out of date says when it was last updated. Placements
narrower than about 1000 points put a room picker on top instead of the rail.

## Connecting

1. Copy the address you open Home Assistant at, such as `http://homeassistant.local:8123/`.
2. In Home Assistant, open your **Profile** (your name at the bottom of the sidebar) →
   **Security** → **Long-lived access tokens** → **Create token**. Name it Dashledge and copy it.
3. Paste both into the connection form and press **Test**.

Rooms come from Home Assistant's template API, which needs an administrator's token. Any other
user's token connects, but without rooms; Favorites and Scenes still work.

A refused token stops the widget from asking again until you press **Retry**, so Home
Assistant's IP ban (`http: ip_ban_enabled`) never locks this computer out.

## Settings

Each placement keeps its own:

- **Rooms:** the rooms shown as tabs, in your order. **All** includes rooms you add in Home
  Assistant later.
- **Favorites:** your groups, each a name and its things in order. A group that holds only a
  room pins that room. Long-press on the Edge edits these too.
- **Hidden:** things left out of their room, grouped by room. Device settings are hidden
  already; this list says which entries are one.
- **Scenes tab**, **Pictures** and **Sensor history:** on or off.
- **Widget color:** the tint of the widget's background: Home Assistant blue, violet, green,
  amber or none.
- **Accent:** switches, sliders, rings and buttons in Home Assistant's amber, or in Dashledge's
  accent, which follows this placement's Highlight color, else your Appearance setting.
- **Appearance:** Automatic (follows Dashledge), Light or Dark, each with Home Assistant's own
  colours for that theme.

### From 1.0

1.0's entity list, look and grouping settings are gone. A placement made with 1.0 opens on
its rooms, with Favorites empty: long-press what you had chosen to add it to a group.

## How it works

The connector reads Home Assistant's REST API. Dashledge adds the token to each request; the
connector and the view never see it.

- `GET /api/config` once, for the home's name.
- `GET /api/states` every 5 seconds while a placement shows something, every minute otherwise.
  Each room's "on" count and temperature come from this read.
- `POST /api/template` twice every 10 minutes: once for rooms, each entity's room and the
  entities hidden in Home Assistant, and once for which entities share a device, to fold a
  device's settings away. Home Assistant refuses a template whose output passes 256 KB, so
  they're split; if the rooms one is refused anyway, the header says **Rooms didn’t load**.
- `GET /api/history/period/…` every 5 minutes, for the number sensors on screen.
- `POST /api/services/<domain>/<service>` when you tap a control.

Each view tells the connector which entities its shown tab draws (at most 64), and the connector forgets entities no
placement has asked about for 10 minutes. Service calls are limited to the controls above, with
their values checked, and only for entities a placement shows. Dashledge forwards a service
call only while the widget is on screen and right after a tap in it (`connector.touchCommands`).

Live updates over Home Assistant's WebSocket API aren't used yet: that needs Dashledge to put
the token into the socket's first message itself, which it doesn't do today.

## Grants

| Grant | Why |
| --- | --- |
| Connection: your Home Assistant, with a long-lived access token (bearer) | To read states, areas and history and call services. No other host is contacted. |
| `settings` | Per-placement rooms, favorites, hidden things, colours and appearance; long-press changes favorites and hidden things after your tap. |
| `settings.choices` | To list your rooms and things, grouped by room, in the settings editor. |
| `ui` | Dashledge's sizing tokens. |
| `images` | Pictures set in Home Assistant, from your connection only: `local/…` (its `www` folder), `api/image/serve/…`, `api/image_proxy/…` and `api/media_player_proxy/…`. |
| `keyboard` | To name a new group on the touch keyboard. |

## Credits

Not made by or affiliated with Home Assistant or the Open Home Foundation. Colours, radii and
type follow Home Assistant's frontend theme (Apache License 2.0); the sources are listed at the
top of `view/style.css`. Icons are from Material Design Icons by Pictogrammers (Apache License
2.0), the set Home Assistant uses. Roboto is under the SIL Open Font License 1.1
(`view/fonts/OFL-roboto.txt`). The plugin's icon is its own.

## Changes

- **2.0.5:** Rooms show on homes with thousands of entities. Home Assistant refuses a template
  whose output passes 256 KB, and the one that read rooms passed it, so such a home showed no
  rooms and no error. It is now two smaller templates. If Home Assistant still refuses the
  rooms, the header says **Rooms didn’t load**. Things in a room are always in the settings
  list, however many entities the home has.
- **2.0.4:** The connection form and this page say "this computer" instead of "this Mac",
  since Dashledge runs on Windows and Linux too.
- **2.0.3:** Taps and slider changes show at once. A switch or light flips the moment you tap it,
  and a slider stays where you let go instead of jumping back while Home Assistant catches
  up. If Home Assistant refuses the change or nothing changes within 8 seconds, the control
  goes back to what Home Assistant reports. Scenes, scripts and buttons still pulse until
  Home Assistant answers.
- **2.0.2:** Light and volume sliders follow your finger on the Edge, and dragging one
  no longer swipes to another page. In a list, dragging up or down over a slider scrolls the
  list; tap a slider to set it where you tap.
- **2.0.1:** Scrolling no longer opens the Add to group sheet: on the Edge a scroll could last
  past the hold, so any scroll now cancels it, and a hold takes about a second. Add to group
  and Hide are also in each thing's details, by tap. Rooms in the rail no longer react to a
  hold; pin a room with Pin on its tab.
- **2.0.0:** Rooms as tabs in a rail, a Favorites tab of pinned rooms and your own groups, a
  Scenes tab, long-press to add to a group or hide, device settings folded away, pictures set
  in Home Assistant, the widget color and accent settings, and sizes for the Edge at desk
  distance. Replaces 1.0's looks and entity list. Needs Dashledge 0.33.0.
- **1.0.0:** First release: the Edge look, tiles and entities card, grouped by area, with lights, switches,
  fans, climate, covers, locks, media players, sensors with history, binary sensors, scenes,
  scripts, buttons and people. Needs Dashledge 0.31.0.
