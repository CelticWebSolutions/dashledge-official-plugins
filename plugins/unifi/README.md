# UniFi Network

Your UniFi network at a glance: the internet link and its throughput, every gateway, switch and access point with what needs attention, and how many clients are connected. It reads one UniFi OS console (a Cloud Gateway, Dream Machine, Cloud Key or UniFi OS Server) through UniFi's official **Network integration API**, with an API key that stays in Dashledge. It only reads: it restarts, adopts, updates and blocks nothing.

## What it shows

It's drawn in the look of UniFi Network's own dashboard: white cards with hairline borders on a light grey page, or the same in UniFi's dark theme, with UniFi blue for the chosen pills. Download is always cyan with ↓ and upload always purple with ↑, as in UniFi. Colours come from the UniFi design system's tokens.

- **Header:** a UniFi mark, the connection's name (or the site's, when the console has several sites or yours isn't called Default), the devices as status chips, such as "5 of 7 online · 1 offline · 1 update", and a status chip: **Live**, or **Updated 4 min ago** with **Retry** when the data is stale.
- **Gateway column:** a neutral drawing of a gateway (not Ubiquiti's product image), its name and model, the UniFi Network version, system uptime, CPU and memory. Under a **WAN** pill: the internet's health and its activity, ↓ and ↑. Then the devices in figures.
- **Internet Activity**, noticed first: the gateway's health (**Online**, **Offline**, or what it's doing, such as Updating) and its live **download** and **upload** rates as the large readings, over a chart of the last 15 minutes: download as a cyan filled area, upload as a purple line, on a round Mbps scale. **All**, **Download** and **Upload** choose what the chart shows.
  - The integration API has no separate WAN health, no ISP or WAN name and no WAN availability, so the gateway being online and reporting is the health, and the pill says only **WAN**. With the gateway offline it reads **No internet**.
  - Rates come from the gateway's uplink, read every 10 seconds. The chart starts when the widget does and fills over 15 minutes. If rates stop arriving, the last ones stay, dimmed, with how old they are and why.
  - **Unverified:** UniFi's API documents don't say whether the uplink's `rxRateBps` and `txRateBps` are bits or bytes per second. The plugin reads them as bits per second; that hasn't been checked against a real console yet. If your readings look 8 times too low, that's why.
  - A site without a UniFi gateway says it isn't measured there.
- **Clients:** a ring, like UniFi's WiFi Technology card, with the number connected in its centre, and beside it the WiFi, wired and (when there are any) VPN and Teleport counts with their share. Nothing on it animates. Over 2,000 clients it says it counted the first 2,000.
- **Most Active Access Points:** tiles for the access points with the most WiFi clients, busiest first, with their count.
- **Devices:** UniFi's device table, a row per adopted device with a status dot, its kind, name and model, its clients (for access points), uptime and status.
  - Devices that are **offline** (also *connection lost* or *isolated*) come first, marked red. Then devices that need attention (such as waiting for adoption), marked amber, then devices with a **firmware update available**, marked blue with their current version. Then the gateway, switches and access points by name.
  - A device that's updating, adopting or getting ready shows that in blue and isn't counted as a problem.
- **Layout:**
  - The full Edge shows the gateway column; the clients ring and busiest access points over Internet Activity; and the device table.
  - A featured placement shows the gateway column beside Internet Activity, over the clients ring and the devices. Narrower tables leave out uptime, then clients.
  - A smaller placement shows Internet Activity over the clients ring and the devices, offline and updatable first.
  - A short placement (a strip) keeps ↓ and ↑, the clients ring and one device line, such as "5 of 7 online · 1 offline · 1 update". A short, narrow one keeps ↓ and ↑ and the device line.
- **States:** connecting; the console refused the key or didn't answer (the chip reads **Key refused** or **Unavailable**); no console chosen (with **Choose a console**); the console unavailable, with the reason and **Retry** (a refused key also offers **Check connection**); a site that has gone (with **Choose a site**); a site with no devices; and stale data after a failed refresh or a restart, until the console answers.
- **Type:** UniFi's own typeface isn't open-licensed, so the view uses the system's UI font, which matches it closely. No font is bundled.

## Settings (per placement)

- **Site:** which UniFi site the placement shows, from the console's own list. Until you choose, it shows the console's first site.
- **Appearance:** **Automatic** (the default) follows Dashledge's light or dark theme; **Light** and **Dark** keep UniFi's light or dark look whatever the theme.

## Connecting

The connection form in Widget Studio walks you through it, with a link to UniFi's guide. Dashledge 0.11.0 or later, the first release with the **CA certificate** field on plugin connections, which consoles need.

- **Console address:** the console's own address, such as `https://192.168.1.1/`. Not `unifi.ui.com`. The plugin adds `proxy/network/integration/v1/` itself.
- **API key:** in UniFi Network, **Settings → Control Plane → Integrations**, create an API key and copy it. UniFi shows it once.
- **CA certificate:** consoles use a self-signed certificate. If Test says it isn't trusted, export the console's certificate from your browser and paste it in the form's **CA certificate** field. It's trusted for that console's address only. The certificate names the console `unifi.local`, not its IP address, so with an address like `https://192.168.1.1/` Test still reports a name mismatch. Use `https://unifi.local/` instead. If your network doesn't resolve that name, add it to your hosts file with an IPv6 line as well as the IPv4 one: with only an IPv4 line, macOS waits 5 seconds for an IPv6 answer, which uses up the connection's whole timeout.

**Test** reads `proxy/network/integration/v1/sites`. A wrong key fails with HTTP 401.

## What it may do

| Grant | Why |
|---|---|
| A connection (`X-API-KEY` header) | Reads your UniFi console. Dashledge adds the key to requests for that address only, so the plugin never sees it. |
| Connector, no other hosts | It reads only GET routes under `proxy/network/integration/v1/`: `info` and `sites` every 10 minutes; for each site a placement shows, `sites/{site}/devices` and `sites/{site}/clients` every 30 seconds, and `sites/{site}/devices/{device}/statistics/latest` for online devices (the gateway every 10 seconds, the rest every minute, at most 64 per site and 4 requests at a time). On UniFi Network versions whose device list leaves out firmware, it reads `sites/{site}/devices/{device}` every 30 minutes for it. It never calls an `actions` route. MAC and IP addresses stay in the connector. |
| Command `watch` | Each placement on screen tells the connector which site it shows, and **Retry** asks it to read that site now. Sites nobody asks about for 10 minutes are no longer read. |
| `settings` and `settings.choices` | Each placement keeps its own site, chosen from the console's list of sites, and its appearance. |
| `ui` | Dashledge's look: its tokens, panels, rows, buttons and state styles. |

One connector serves every placement on a connection. The last good data is stored so a restart shows it at once, marked stale until the console answers: the sites, and for each site recently shown its devices (up to 300), clients and statistics, with the gateway's rates from the last 15 minutes (at most 90 samples) for the throughput line. Samples older than 15 minutes are dropped when it restarts. It stays under the 256 KiB limit by dropping sites and then devices; if storing still fails, the widget carries on without it.

## Icon

The icon and header mark are drawn for this plugin: a wireless arc over a dot on UniFi's blue. It isn't Ubiquiti's logo and implies no endorsement.

## Changes

- **1.0.1:** A console whose device list leaves out the gateway feature, such as a UDM Pro Max on UniFi Network 11.1, is read as the gateway again, so Internet Activity shows its rates.
- **1.0.0:** First release. The internet link's health and throughput, every UniFi device with offline devices and firmware updates flagged, and the wired and wireless client count, for the site each placement chooses.
