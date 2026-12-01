# Tailscale

The devices in your [Tailscale](https://tailscale.com) tailnet: how many are online, which need attention, and the whole list, online first. It reads the Tailscale API v2 with an API access token, which stays in Dashledge.

## What it shows

- **Header:** a mesh mark, the tailnet's name (the connection's name, else the tailnet's MagicDNS domain, such as `tailfe8c.ts.net`), and a status chip: **Up to date**, or **Updated 5 min ago** with **Retry** when the list is stale.
- **The reading:** devices online, "7 of 9 online", noticed first. Under it, how many are offline and how many need attention, in amber (red when one is serious).
- **Needs attention:** each device with a problem, most serious first:
  - **Key expired** (red) and **Key expires in 3 days** (amber), within the days the placement chooses. Devices whose key never expires, such as tagged servers, are never flagged.
  - **Tailnet lock** errors and **Connected from several machines** (red): Tailscale's sign that a device's state was copied.
  - **Needs approval**: a device waiting for device approval.
  - **Not seen for 45 days**: an offline device last seen longer ago than the placement allows.
  - **Exit node awaiting approval** and **2 routes awaiting approval**: routes it advertises that an admin hasn't approved yet.
  - **Update available**: a newer Tailscale client is out for it.
- **All devices:** every device, online first, then by name. Each row shows its status dot, name, Tailscale IPv4 address, OS and owner (its tags, for a tagged device), and **Online** or when it was last seen. Flags sit under the name. Approved routes show as information: **Exit node**, **Subnet 192.168.1.0/24** or **3 subnet routes**. A device shared in from another tailnet is marked **Shared in**; its key and version are its owner's to manage, so they're never flagged.
- **Layout:**
  - The full Edge, or any placement 1000 pixels wide or more, shows the counts, Needs attention and All devices side by side. All devices wraps into columns. When nothing needs attention, All devices takes the room.
  - A smaller placement keeps the counts at the top at reading size, and shows one list below them. It opens on **Attention** when something needs it, else **All**, with tabs to switch.
  - A narrow placement moves the IP under the name and drops the owner. A short one slims the header and rows.
- **States:** connecting; no connection chosen (with **Connect Tailscale**); an empty tailnet; nothing needing attention; Tailscale unavailable, with the reason and **Retry** (a refused or expired token also offers **Check connection**, and the header chip says **Token refused**); and stale data after a failed refresh or a restart, with its age.

## Settings (per placement)

- **Warn about keys expiring within:** 1 to 90 days. The default is 14.
- **Flag devices not seen for:** 1 to 365 days. The default is 30.
- **Show devices shared in from other tailnets:** on by default.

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
