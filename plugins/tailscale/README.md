# Tailscale

The devices in your [Tailscale](https://tailscale.com) tailnet: how many are online, which need attention, and the whole list, online first. It reads the Tailscale API v2 with an API access token, which stays in Dashledge.

## What it shows

The view is dressed as the **Machines** page of Tailscale's admin console: its warm neutral grays, Inter, the 100.x addresses in a monospace font, green dots for connected machines and its quiet status badges. It follows Dashledge's theme, light or dark, unless the placement's **Appearance** setting picks one.

- **Header:** the plugin's mesh mark, **Tailscale / Machines**, and the status: **Up to date** with a green dot, or a stale chip such as **Updated 5 min ago** with **Retry**, or **Token refused** with **Check connection**.
- **Hero:** the tailnet's name (the connection's name, else its MagicDNS domain, such as `tailfe8c.ts.net`), machines connected out of all, "4/7 machines connected", a dot per machine (green when connected), and how many are offline and need attention (amber, red when one is serious).
- **Needs attention:** each machine with a problem, most serious first, as badges:
  - **Key expired** (red) and **Key expires in 3 days** (amber), within the days the placement chooses. Machines whose key never expires, such as tagged servers, are never flagged.
  - **Tailnet lock** errors and **Connected from several machines** (red): Tailscale's sign that a device's state was copied.
  - **Needs approval**: a machine waiting for device approval.
  - **Not seen for 45 days**: an offline machine last seen longer ago than the placement allows.
  - **Exit node awaiting approval** and **2 routes awaiting approval**: routes it advertises that an admin hasn't approved yet.
  - **Update available** (blue): a newer Tailscale client is out for it.
- **Machines:** a table like the console's, connected first, then by name: **Machine** (its name, its owner's email and its tags as `tag:name` pills, with its badges under them), **Address** (its Tailscale IPv4), **OS** (with its client version) and **Last seen** (**Connected**, or how long ago). Approved routes show as gray badges: **Exit node**, **Subnet 192.168.1.0/24** or **3 subnet routes**. A machine shared in from another tailnet is marked **Shared in**; its key and version are its owner's to manage, so they're never flagged.
- **Layout:**
  - The full Edge shows the hero, Needs attention and Machines side by side. When nothing needs attention, that card says **All clear** and Machines takes the room. A narrower table folds the OS into the owner line, then stacks the address and last seen.
  - A placement under 1000 pixels wide keeps the counts at the top and shows one list below them. It opens on **Attention** when something needs it, else **Machines**, with tabs to switch.
  - A short placement, such as a strip, shows the counts and one line per machine that needs attention: its name, its most serious badge and its address, as many as fit whole.
- **States:** connecting; no connection chosen (with **Connect Tailscale**); an empty tailnet; nothing needing attention; Tailscale unavailable, with the reason and **Retry** (a refused or expired token also offers **Check connection**, and the header chip says **Token refused**); and stale data after a failed refresh or a restart, with its age.

## Type

The view bundles [Inter](https://rsms.me/inter/), the typeface of Tailscale's admin console, as the variable Latin subset Tailscale ships in its own web client (`view/fonts/inter-var-latin.woff2`, 38 KB). Inter is under the SIL Open Font License 1.1, in `view/fonts/OFL-inter.txt`.

Tailscale is a trademark of Tailscale Inc. This plugin is not made by or affiliated with Tailscale; it borrows only the admin console's colours and type.

## Settings (per placement)

- **Warn about keys expiring within:** 1 to 90 days. The default is 14.
- **Flag devices not seen for:** 1 to 365 days. The default is 30.
- **Show devices shared in from other tailnets:** on by default.
- **Appearance:** Automatic (the default) follows Dashledge's light or dark theme; Light or Dark keeps the admin console's light or dark look whatever Dashledge uses.

## Connecting

The connection form walks you through it. Dashledge 0.10.0 or later.

1. **API address:** `https://api.tailscale.com/`. The widget uses only its origin, so a path after it is ignored.
2. **API access token:** in the Tailscale admin console, open **Settings → Keys** and choose **Generate access token**. Choose how many days it lasts (1 to 90), generate it and copy it: Tailscale shows it once. It starts with `tskey-api-`. Only a tailnet Owner, Admin, IT admin or Network admin can generate one, and it sees what its owner sees.

The token expires after the days you chose. The widget then says Tailscale refused it and offers **Check connection**: generate a new token and paste it into the same connection. **Test** reads `api/v2/tailnet/-/devices?fields=default`, which fails with HTTP 401 for a wrong or expired token. See Tailscale's [API reference](https://tailscale.com/docs/reference/tailscale-api).

## What it may do

| Grant | Why |
|---|---|
| A connection (`Authorization: Bearer`) | Reads your tailnet. Dashledge adds the token to requests for the API address only, so the plugin never sees it. |
| Connector, no other hosts | It reads one route, read-only: `api/v2/tailnet/-/devices?fields=all`, the tailnet's devices, once a minute. `fields=all` is what carries the advertised and approved routes. After a failure it waits 15 seconds, then longer, up to 5 minutes, and 2 minutes after Tailscale asks for fewer requests (HTTP 429). It never changes anything in your tailnet. |
| Command `refresh` | **Retry**: reads the devices again now. |
| `settings` | Each placement keeps its own expiry warning, quiet days and shared-device choice. |
| `ui` | Dashledge's look: its tokens, panels, rows, buttons and state styles. |

The connector trims each device to what the view shows before it reaches the view: names, OS, owner and tags, Tailscale addresses, online and last seen, key expiry, update, approval and lock status, and routes. Machine, node and tailnet lock keys, the device's public endpoints and latency, and posture serial numbers are dropped. It shows up to 500 devices and counts the rest. The last good list is stored so a restart shows it at once, marked stale until Tailscale answers. What is stored stays under 256 KiB: a very large tailnet stores as many devices as fit, and a refused write never fails a read.

A connector, rather than declarative `data`, because Retry has to read at once, a restart has to show the last list, and the reply has to be trimmed.

## Changes

- **1.0.0:** First release.
