# Synology DSM

Your Synology NAS at a glance: how full each volume is, then CPU, memory and network, the drives' health and temperatures, and whether a DSM update is waiting. It connects to one NAS running DSM 7 with a DSM username and password, which stay in Dashledge. It only reads: it never changes a setting, starts a scrub or drive test, or installs an update.

It is drawn in DSM's look: Synology Blue, Storage Manager's status words and colours (**Healthy**, **Warning**, **Critical**, **Crashed**) on volume cards and drives, and Resource Monitor's filled charts for CPU, memory and network, in a calmer, modern layout of neutral cards with hairlines. It has a light and a dark design, as DSM 7.2 does, matching Dashledge's appearance (or the **Appearance** setting), laid out for a touch display.

## What it shows

- **Header:** the NAS's name, then its model, DSM version, uptime and system temperature (orange when DSM warns about it). **Update available** shows when DSM has a newer version, with the version on hover. A status chip reads **Live**, **Updated 5 min ago** with **Retry** when the data is stale, or **Signed out** / **Can't sign in** in red.
- **Storage (noticed first):** beside the title, one verdict for the whole NAS in Storage Manager's words: **Healthy**, **Warning** (a degraded volume, a drive with bad sectors or running hot, a volume 80 % full) or **Critical** (a crashed or read-only volume, a failing drive, a volume 90 % full). Then a card per volume, with how full it is as the big reading, a bar, what's used of the size and what's free. Its RAID type (SHR, SHR-2, RAID 5, Basic…), file system and description sit beside its name.
  - Its status pill uses Storage Manager's headline words, **Healthy**, **Warning**, **Critical** or **Crashed**, and the condition behind it sits under the bar: **Degraded**, **Repairing**, **Scrubbing**, **Expanding** and so on.
  - The bar turns orange at 80 % full and red at 90 %, as DSM warns at 20 % and 10 % left.
  - Up to three cards share the height. Cards that don't fit whole are left out, never cut, and the head says how many more there are. Where a full card wouldn't fit, the cards go compact, the reading beside its bar.
- **Performance:** CPU in percent with a 6-minute filled chart, and user and system load. Memory in percent with its own chart and what's used of the total. Network down and up speeds on the tile's top row, with their chart below.
- **Drives:** a bay per drive with its status light, then each drive with its model, size, temperature (orange from 50 °C, red from 60 °C), the SSD's remaining life, and its health in DSM's words: **Healthy**, **Warning** (bad sectors, wearing out), **Critical** (failing), **Crashed** or **Not in use**. Rows that don't fit whole are left out, and the head says how many more.
- **Layout:**
  - The full Edge, or any placement 1000 pixels wide or more, shows storage, performance and drives side by side, storage widest. Below 1600 pixels the bays, the volume's description and the CPU detail are left out.
  - A smaller placement shows the volumes, then CPU and memory in a strip under them. The drives and network drop out, but a drive that needs a look still says so under the volumes ("Drive 3: failing").
  - A short placement slims the header and the volume cards. A short, small one (a strip or small split) leaves out CPU and memory so a whole volume card fits, and while DSM won't let Dashledge read, its message fills the widget.
- **States:**
  - Connecting, and no NAS chosen (with **Choose a NAS**).
  - No volumes yet.
  - The NAS unreachable, or an address that isn't DSM, with **Retry** and **Check connection**.
  - A section this account may not read: it says to add the account to the administrators group, and the other sections still show.
  - **DSM ended the session**, as after the NAS restarts: a banner over the last good data says how to recover: open **Settings → Widgets → Synology DSM** and press **Test** on the connection, which signs in again, then **Retry**. The widget can't do this itself. See *Sessions* below.
  - **DSM refused the session right after signing in**, before anything was read: it says to check the account's username, password and group, and that DSM's CSRF protection may want a token Dashledge can't send yet (see *Known limits*).
  - **Sign-in failed**: a wrong password, or an account with 2-step verification. Reads stop for 5 minutes, or until **Retry**, so Dashledge never trips DSM's auto block.
  - Stale data after a failed refresh or a restart: the last good storage and system stay, and the chip says how old they are.

## Settings (per placement)

- **Temperatures in:** Celsius (the default) or Fahrenheit.
- **Network speed in:** bytes per second (MB/s, the default) or bits per second (Mbps).
- **Appearance:** **Automatic** (the default) follows Dashledge's light or dark appearance; **Light** or **Dark** keeps this placement in DSM's light or dark design.

## Connecting

The connection form in Widget Studio walks you through it. Dashledge 0.10.0 or later, and DSM 7.

- **DSM address:** the https address and port you open DSM at on your network, such as `https://nas.local:5001/`. Dashledge doesn't follow redirects, so use https directly rather than an http address DSM redirects, and not a QuickConnect link. If DSM uses its own self-signed certificate, export it in **Control Panel → Security → Certificate** and add it as the connection's certificate.
- **Username and password:** a DSM user made for Dashledge in **Control Panel → User & Group**. DSM gives resource and storage readings only to administrators, so add it to the **administrators** group, then deny it every shared folder and application. Leave 2-step verification off for it: Dashledge can't answer a code.
- **Test** signs in afresh and asks for `SYNO.DSM.Info`. A wrong password fails with "Sign-in didn't start a session". DSM answers a request in a session it refuses with HTTP 200 and an error inside, so Test can't catch that case; the widget shows it instead.

The widget names the NAS with the name you gave the connection, else the server name DSM reports, else the address.

### Sessions

Dashledge posts DSM's sign-in form (`SYNO.API.Auth`, `format=cookie`) and keeps the `id` cookie DSM returns for this connection. DSM answers every request with HTTP 200, even when it has ended the session (errors 106, 107, 119 and 150), and Dashledge signs in again only on a 401 or 403. So when DSM forgets the session, usually because the NAS restarted, the widget says so and reads once a minute until you open **Settings → Widgets → Synology DSM** and press **Test** on the connection, which signs in again. Restarting Dashledge does the same.

### Known limits

- **An ended session doesn't recover on its own.** The connector can't sign in, and Dashledge signs in again only on HTTP 401 or 403, which DSM never sends. Fixing that needs a Dashledge change: a "session expired" check on the JSON reply for `login` connections.
- **DSM's CSRF token.** DSM can ask requests for a CSRF token (`SynoToken`). Dashledge's sign-in sessions can't send one yet. If DSM refuses the session before the first reading, the widget says so and asks you to check the account. Keep DSM's protections on; this needs SynoToken support in Dashledge.
- **SSD life.** DSM sends an SSD's remaining life as a number, and DSM 7.2 may send `{trustable, value}`. Both are read; a value DSM marks untrustable isn't shown. Neither shape has been checked on a real NAS.

## What it may do

| Grant | Why |
|---|---|
| A connection (DSM sign-in, cookie session) | Reads your NAS. Dashledge signs in with the saved username and password and adds DSM's session cookie to requests for that address only, so the plugin never sees either. |
| Connector, no other hosts | It reads six read-only DSM Web API methods at `webapi/entry.cgi`: `SYNO.API.Info` `query` (where the others live, hourly), `SYNO.Core.System.Utilization` `get` (CPU, memory, network, every 5 seconds), `SYNO.Storage.CGI.Storage` `load_info` (volumes, pools, drives, every minute), `SYNO.DSM.Info` `getinfo` (model, version, temperature, uptime, every minute), `SYNO.Core.System` `info` with `type=network` (the server name only, every 10 minutes) and `SYNO.Core.Upgrade.Server` `check` (a newer DSM, every 6 hours). It reaches nothing but your NAS, never signs out, and never calls a method that changes it. |
| Command `refresh` | **Retry**: reads everything now, and lets a failed sign-in try again. |
| `settings` | Each placement keeps its own temperature and network units and appearance. |
| `ui` | Dashledge's kit: its buttons and state styles, restyled in DSM's colours. |

The last good storage, system, server name and update are stored, up to 64 KiB, so a restart shows them at once, marked stale until DSM answers. Load isn't stored: an old CPU reading would mislead. Drive serial numbers and network settings other than the server name never leave the connector.

## Credits

- Type: [Inter](https://rsms.me/inter/) by The Inter Project Authors, which Synology names as its own UI typeface ([design.synology.com](https://design.synology.com/elements/typography)). The variable Latin subset (`view/fonts/inter-var-latin.woff2`, 38 KB) is bundled under the SIL Open Font License 1.1 (`view/fonts/OFL-inter.txt`).
- Colours: Synology Blue, Synology Green, the orange, red, purple and light-blue scales and the Cold-gray neutrals, all from Synology's published palette ([design.synology.com/elements/color](https://design.synology.com/elements/color)). Each value and the step it comes from is listed at the top of `view/style.css`. The status words are Storage Manager's. The radii, spacing and layout are this plugin's own, and the NAS glyph is drawn for it; no Synology logo or artwork is used.

Synology and DSM are trademarks or registered trademarks of Synology Inc. This plugin is not made by or affiliated with Synology Inc.; it borrows only DSM's name, its status words and its published colours.

## Changes

- **1.0.1:** When DSM ends the session because the address changed, the message says "this computer" in place of "this Mac".
- **1.0.0:** First release. Volumes first, with how full each is, its RAID type and health; CPU, memory and network with filled charts; each drive's health and temperature; the model, DSM version, uptime and any DSM update. Drawn in DSM's look, light and dark, with Storage Manager's status words and an **Appearance** setting.
