# Home Assistant

The Home Assistant entities you choose, drawn the way Home Assistant draws them, in one of three
looks. Tap to control them from the Edge.

- **Edge** (the default): made for the wide Edge. Your people, the outside temperature and
  humidity sit in badges across the top, with anything that needs attention (an unlocked door, an
  open garage, a wet floor) in red, or "All quiet". A thermostat dial and what's playing take
  the front, as Home Assistant's own thermostat and player; your rooms sit beside them, lights as
  brightness bars you drag. Placements too small for it show Tiles.
- **Tiles:** Home Assistant's tile cards under area headings, each with its controls.
- **Entities card:** Home Assistant's compact list, with a switch or reading on each row.

- **Lights:** on and off from the icon, brightness on the tile, and in the details colour and
  white presets.
- **Switches, toggle helpers and fans:** on and off; fan speed on the tile.
- **Climate:** the target temperature with − and +, the current action (Heating, Cooling), and
  the modes in the details.
- **Covers:** open, stop and close; position in the details.
- **Locks:** lock from the tile. Unlocking always asks you to confirm.
- **Media players:** what's playing, previous, play or pause and next; volume in the details.
- **Sensors:** the reading with its unit and a line of the last 24 hours. Binary sensors in Home
  Assistant's own words: Wet or Dry, Detected or Clear, Open or Closed.
- **Scenes, scripts and buttons:** tap to run.
- **People:** Home or Away.

Tap a tile's name for its details. A whole-widget screen says when nothing is chosen yet, the
token is refused, or Home Assistant can't be reached, with Retry or the connection's fix; a
reading that's out of date says when it was last updated.

## Connecting

1. Copy the address you open Home Assistant at, such as `http://homeassistant.local:8123/`.
2. In Home Assistant, open your **Profile** (your name at the bottom of the sidebar) →
   **Security** → **Long-lived access tokens** → **Create token**. Name it Dashledge and copy it.
3. Paste both into the connection form and press **Test**.

Areas come from Home Assistant's template API, which needs an administrator's token. Any other
user's token works too; entities are then listed without areas.

A refused token stops the widget from asking again until you press **Retry**, so Home
Assistant's IP ban (`http: ip_ban_enabled`) never locks this Mac out.

## Settings

Each placement keeps its own:

- **Entities:** the entities to show, in your order. The list is grouped by area and searchable
  by name, area or entity ID.
- **Look:** **Edge**, **Tiles** or **Entities card**, as above.
- **Group by area:** a heading per area, in the order its first entity appears in your list.
- **Sensor history:** the 24-hour line on number sensors.
- **Appearance:** Automatic (follows Dashledge), Light or Dark, each with Home Assistant's own
  colours for that theme.

In compact placements the toolbar, then the controls under each tile and the area headings, are
left out before anything shrinks; the list scrolls.

## How it works

The connector reads Home Assistant's REST API. Dashledge adds the token to each request; the
connector and the view never see it.

- `GET /api/config` once, for the home's name.
- `GET /api/states` every 5 seconds while a placement shows something, every minute otherwise.
- `POST /api/template` every 10 minutes, for areas.
- `GET /api/history/period/…` every 5 minutes, for the number sensors on screen.
- `POST /api/services/<domain>/<service>` when you tap a control.

Each view tells the connector which entities it shows, and the connector forgets entities no
placement has asked about for 10 minutes. Service calls are limited to the controls above, with
their values checked, and only for entities a placement shows. Dashledge forwards a service
call only while the widget is on screen and right after a tap in it (`connector.touchCommands`).

Live updates over Home Assistant's WebSocket API aren't used yet: that needs Dashledge to put
the token into the socket's first message itself, which it doesn't do today.

## Grants

| Grant | Why |
| --- | --- |
| Connection: your Home Assistant, with a long-lived access token (bearer) | To read states, areas and history and call services. No other host is contacted. |
| `settings` | Per-placement entities, look, grouping, history and appearance. |
| `settings.choices` | To list your entities, grouped by area, in the settings editor. |
| `ui` | Dashledge's sizing tokens. |

## Credits

Not made by or affiliated with Home Assistant or the Open Home Foundation. Colours, radii and
type follow Home Assistant's frontend theme (Apache License 2.0); the sources are listed at the
top of `view/style.css`. Icons are from Material Design Icons by Pictogrammers (Apache License
2.0), the set Home Assistant uses. Roboto is under the SIL Open Font License 1.1
(`view/fonts/OFL-roboto.txt`). The plugin's icon is its own.

## Changes

- **1.0.0:** First release: the Edge look, tiles and entities card, grouped by area, with lights, switches,
  fans, climate, covers, locks, media players, sensors with history, binary sensors, scenes,
  scripts, buttons and people. Needs Dashledge 0.30.0.
