# Lutron Caseta

Your [Lutron Caseta](https://www.casetawireless.com) lights by room, on the Edge: tap a light to switch it, drag to dim it, and run fans, shades and scenes. It also shows Pico remote presses and occupancy sensors. It talks to the Caseta Smart Bridge on your network over LEAP, Lutron's local protocol, with no cloud account. It needs Dashledge 0.22.0 or later, the first with `lutron-leap` pairing.

## What it shows

- **Header:** the mark, the bridge's name, how many lights are on ("3 of 9 lights on"), and a status chip: **Live**, **Connecting**, **Reconnecting** with **Retry** while it waits to reconnect, or **Offline**.
- **Scenes:** the scenes you made in the Lutron app, one tap each, in a row that scrolls sideways. A scene glows briefly when the bridge runs it, and turns red if it refuses.
- **Rooms:** a panel per room, in the bridge's room names.
  - **Lights:** each light is a tap target with its name and state (**42%**, **On**, **Off**). A lit light glows warm. Tap to switch it: a dimmer comes back on at its last level. A dimmer has a bar under its name: drag along it to dim. The change shows at once, and the bridge's own status confirms it a moment later.
  - **Fans:** Off, Low, Med, Med+ and High. Tapping the fan switches it off, or back to its last speed.
  - **Shades:** Open, Stop and Close, plus a bar for the position. Tilt-only wood blinds have a bar for the tilt.
  - **Sensors:** an **Occupied** or **Vacant** chip for the room's occupancy sensor.
  - **Remotes:** the last Pico or remote press ("Kitchen Pico · Button 1", "(double tap)", "(held)") for 30 seconds. A room with only remotes or a sensor says so.
- **Layout:** on the full Edge, rooms sit side by side and scroll sideways, and each room scrolls its own devices. A smaller placement lays the rooms out in a grid that scrolls down, and a narrow one stacks them. Every control is at least 44 pixels.
- **States:** connecting, a bridge that isn't paired yet (it says to open the connection and press **Pair with bridge**), a bridge with no devices, no rooms matching this placement (with **Choose rooms**), and a dropped connection. The last rooms stay on screen, without controls, until the bridge is back.

## Connection

The connection form walks you through it. **Find bridge** runs as the form opens: Dashledge looks for Lutron bridges on your network over Bonjour and fills in the **Smart Bridge address** with the bridge's name, such as `lutron-01abc234.local`. The name keeps working when your router gives the bridge a new IP address, so there's nothing to reserve. If the bridge isn't found, type its IP address from the Lutron app (Settings › Advanced › Integration › Network Info).

If this Mac already paired with that bridge, the form says so and you can connect without pairing again.

Then press **Pair with bridge**, and press the small black button on the back of the Smart Bridge within 3 minutes. Dashledge makes its own key on this Mac and the bridge signs a certificate for it. Dashledge keeps both in its encrypted store; the plugin never sees them. The bridge lists the pairing as "Dashledge" in the Lutron app. **Test** pings the bridge with that certificate.

## Settings (per placement)

- **Rooms:** the rooms this placement shows. The list comes from the bridge. All rooms by default.
- **Show scenes:** the row of scenes. On by default.
- **Show remotes and sensors:** occupancy chips and Pico presses. On by default.

## What it may do

| Grant | Why |
|---|---|
| A Lutron bridge connection with `lutron-leap` pairing | One LEAP session with the bridge, through `dashledge.leap()`. Dashledge opens it with the paired certificate, which the plugin never sees. It reads `/area`, `/device`, `/virtualbutton`, `/button`, `/occupancygroup`, each zone's `/zone/{id}/status` and the ping, and follows `/occupancygroup/status`, each remote button's `/button/{id}/status/event` and the zone status the bridge pushes. |
| Connector, with no outside hosts | Keeps the session, joins the bridge's lists into rooms, and reconnects with backoff (2, 5, 15, 30 and 60 seconds). It pings the bridge every minute, and reconnects when a ping goes unanswered. It reaches only the bridge. |
| Connector commands `setLevel`, `toggle`, `setFan`, `shade`, `scene` | Your taps and drags. Each becomes one LEAP request to a device or scene the bridge listed: `GoToLevel`, `GoToFanSpeed`, `Raise`, `Lower`, `Stop`, `GoToTilt` or `PressAndRelease`. Nothing is sent while the bridge is away. |
| Connector command `refresh` | **Retry** reconnects now instead of waiting out the backoff. |
| `settings`, `settings.choices` | Each placement keeps its rooms and what it shows. The view offers the bridge's rooms as the Rooms choices. |
| `ui` | Dashledge's look: its tokens, panels, buttons and state styles. |

## Credits

The device model, the LEAP requests and the bridge's reply shapes follow [pylutron-caseta](https://github.com/gurumitts/pylutron-caseta), © the pylutron-caseta authors, under the Apache License 2.0. Dashledge's LEAP and pairing code is a Rust port of its `leap.py` and `pairing.py`. The tests replay bridge replies recorded in its test suite. Lutron, Caseta and Pico are trademarks of Lutron Electronics Co., Inc. This plugin isn't made or endorsed by Lutron.

## Changes

- **1.0.0:** first release. Lights, dimmers, fans, shades and blinds by room, scenes, Pico presses and occupancy, over a paired LEAP session.
