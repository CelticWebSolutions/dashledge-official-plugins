# Lutron Caseta

Your [Lutron Caseta](https://www.casetawireless.com) home on the Edge, room by room, drawn as the Caseta hardware on your walls: press the dimmer's buttons, rock it up and down, press a Pico and the real remote's button fires. It also runs scenes, fans and shades, and shows occupancy sensors. It talks to the Caseta Smart Bridge on your network over LEAP, Lutron's local protocol, with no cloud account. It needs Dashledge 0.22.0 or later, the first with `lutron-leap` pairing.

## What it shows

- **Header:** the mark, the bridge's name, your scenes (one tap each; a scene turns blue when the bridge runs it, red if it refuses), how many lights are on ("10 of 26 lights on") and a status chip: **Live**, **Connecting**, **Reconnecting** with **Retry** while it waits to reconnect, or **Offline**.
- **Rooms:** a list of the bridge's rooms beside the stage, each with how many lights are on and a warm dot when any are. Tap a room to put it on the stage.
- **The stage:** the chosen room's name, "2 of 3 lights on", an **Occupied** or **Vacant** chip for its occupancy sensor, **All off** for its lights, and its devices drawn as Caseta hardware on a Lutron-blue wall:
  - **Wall dimmer:** on, a diagonal raise/lower rocker and off, with seven LEDs showing the level. On brings the light back to its last level, or to full when it's already on. Tap the rocker to step about one LED; hold it to keep going, as on the wall. Off is off.
  - **Plug-in lamp dimmer:** the tabletop body with its grey lower half; the same buttons as the wall dimmer and one LED.
  - **Wall switch:** on and off, with its LED.
  - **Fan control:** on, faster, a round button for medium, slower and off, with four LEDs for the speed.
  - **Shades and blinds:** drawn as Lutron's shade Pico: open, raise, stop, lower, close. Tilt-only blinds open to half tilt and close flat.
  - **Pico remotes:** the 5-button and 2-button Picos as they are, the size of a wall control. A tap presses that button on the real remote, through the bridge, so it does whatever the remote is programmed to do. The last press lights its button and blinks the LED, and the caption says which and when ("Favorite · just now").
  - Under each device are its name and state (**42%**, **On**, **Medium**, **45%**). A light or fan that's on has a warm glow. A change shows at once, and the bridge's own status confirms it a moment later.
- **Layout:** the devices are as tall as the wall allows. When a room has more than fits, the Picos step aside first, then the controls shrink, and past that the wall scrolls sideways. A compact placement swaps the room list for a strip of room chips. Every control is at least 44 pixels on the Edge.
- **States:** connecting, a bridge that isn't paired yet (it says to open the connection and press **Pair with bridge**), a bridge with no devices, no rooms matching this placement (with **Choose rooms**), and a dropped connection. The last room stays on screen, its buttons disabled, until the bridge is back.

## Connection

The connection form walks you through it. **Find bridge** runs as the form opens: Dashledge looks for Lutron bridges on your network over Bonjour and fills in the **Smart Bridge address** with the bridge's name, such as `lutron-01abc234.local`. The name keeps working when your router gives the bridge a new IP address, so there's nothing to reserve. If the bridge isn't found, type its IP address from the Lutron app (Settings › Advanced › Integration › Network Info).

If this computer already paired with that bridge, the form says so and you can connect without pairing again.

Then press **Pair with bridge**, and press the small black button on the back of the Smart Bridge within 3 minutes. Dashledge makes its own key on this computer and the bridge signs a certificate for it. Dashledge keeps both in its encrypted store; the plugin never sees them. The bridge lists the pairing as "Dashledge" in the Lutron app. **Test** pings the bridge with that certificate.

## Settings (per placement)

- **Rooms:** the rooms this placement shows. The list comes from the bridge. All rooms by default.
- **Finish:** White, Black, Light almond or Gray, to match the controls on your walls. White by default.
- **Show scenes:** the row of scenes. On by default.
- **Show remotes and sensors:** Pico remotes on the wall, and occupancy chips. On by default.

## What it may do

| Grant | Why |
|---|---|
| A Lutron bridge connection with `lutron-leap` pairing | One LEAP session with the bridge, through `dashledge.leap()`. Dashledge opens it with the paired certificate, which the plugin never sees. It reads `/area`, `/device`, `/virtualbutton`, `/button`, `/occupancygroup`, each zone's `/zone/{id}/status` and the ping, and follows `/occupancygroup/status`, each remote button's `/button/{id}/status/event` and the zone status the bridge pushes. |
| Connector, with no outside hosts | Keeps the session, joins the bridge's lists into rooms, and reconnects with backoff (2, 5, 15, 30 and 60 seconds). It pings the bridge every minute, and reconnects when a ping goes unanswered. It reaches only the bridge. |
| Connector commands `setLevel`, `toggle`, `setFan`, `shade`, `scene` | Your taps and drags. Each becomes one LEAP request to a device or scene the bridge listed: `GoToLevel`, `GoToFanSpeed`, `Raise`, `Lower`, `Stop`, `GoToTilt` or `PressAndRelease`. Nothing is sent while the bridge is away. |
| Connector command `press` | A tap on a Pico's button: one `PressAndRelease` to `/button/{id}/commandprocessor`, only for a button of a remote the bridge listed. |
| Connector command `refresh` | **Retry** reconnects now instead of waiting out the backoff. |
| `settings`, `settings.choices` | Each placement keeps its rooms and what it shows. The view offers the bridge's rooms as the Rooms choices. |
| `ui` | Dashledge's type and state styles. The device colours and Lutron's blues are the plugin's own. |

## Credits

The device model, the LEAP requests and the bridge's reply shapes follow [pylutron-caseta](https://github.com/gurumitts/pylutron-caseta), © the pylutron-caseta authors, under the Apache License 2.0. Dashledge's LEAP and pairing code is a Rust port of its `leap.py` and `pairing.py`. The tests replay bridge replies recorded in its test suite. Lutron, Caseta and Pico are trademarks of Lutron Electronics Co., Inc. This plugin isn't made or endorsed by Lutron.

## Changes

- **1.0.1:** The pairing steps say "this computer" instead of "this Mac", now that Dashledge also runs on Windows and Linux.
- **1.0.0:** first release. Rooms of Caseta hardware: wall and plug-in dimmers, switches, fan controls, shades and Pico remotes you can press, in four finishes, plus scenes and occupancy, over a paired LEAP session.
