# System

One machine's CPU, memory, disks and network, live on the Edge: a Mac Studio in the closet, a Linux server. Host Helper for Windows comes in a later release. The machine runs [Dashledge Host Helper](https://github.com/dgruhin-hrizn/dashledge-helper), a small read-only service, and this plugin reads it. It never changes anything on the machine.

## What it shows

- **CPU:** the load across all cores, its peak over the last 90 seconds, the load average where the OS reports one, and a heatmap of every core over the last 90 seconds.
- **Memory:** how much is in use of the total, what's available, and swap.
- **Disks:** free space on the startup volume, its read and write activity, and up to four volumes as wells filled to their use. A volume over 90 % full turns red.
- **Network:** download and upload right now, their peaks, and 90 seconds of traffic, each direction on its own scale. Only physical interfaces count. Loopback, VPN tunnels, and VM and container bridges are left out, so no traffic is counted twice.

The header names the machine (the connection's name, else its host name) and what it runs: the OS, the CPU and how long it has been up.

The view changes with the section's size:
- **The full Edge and wide sections** show the four panels side by side, each with its chart.
- **Squarer sections** show them two by two. A panel whose chart can't fit whole leaves it out.
- **A short band** shows each panel's reading and meter, without charts.
- **The smallest sections** show only CPU and memory.

The header says **Live**, **Stale** (no new reading for 6 seconds, so it shows the last one) or **Offline**. When the token, the address or the helper's allow list is wrong, the notice says which and offers **Check connection**; otherwise it offers **Retry**.

The design is the one Dashledge's own CPU, Memory, Disk and Network widgets use: warm dark cards, a cream card for each reading, segment meters, and orange for activity. Dashledge's highlight colour, General's or the placement's own, replaces the orange when you set one.

## Connecting

1. Install Host Helper on the machine from its [releases](https://github.com/dgruhin-hrizn/dashledge-helper/releases): the `.pkg` on a Mac, the `.deb` or `.rpm` on Linux. Its service starts on its own.
2. On that machine, run `sudo dashledge-helper pair --name "Dashledge"`. It prints a pairing code, one line starting with `dlh1.`, and the address, token and CA certificate it holds. The token is shown only once.
3. In Dashledge, add a System connection and paste the line under **Pairing code**. It fills in the **Address**, the **Token** and the **CA certificate**; check them and connect.
4. Without the code, enter the address and the token, and paste the whole CA certificate block, from `BEGIN CERTIFICATE` to `END CERTIFICATE`, under **CA certificate**. The helper signs its own certificate, so Dashledge trusts it only for this connection.

**Test** reads `v1/system`, which needs the token, so it checks the address, the certificate and the token at once.

The helper answers only addresses on your own network: private ranges, link-local and Tailscale. To revoke Dashledge's access, run `dashledge-helper revoke "Dashledge"` on the machine.

## Settings

| Setting | Choices |
| --- | --- |
| **Show** | **Everything** (the default): CPU, memory, disks and network. Or one of them alone, to fill a section with it. |

## Grants

| Grant | Why |
| --- | --- |
| A connection, with a token sent as `Authorization: Bearer …` | To read Host Helper on the machine. Dashledge adds the token and checks the helper's certificate; the widget never sees either. |
| `settings` | The **Show** choice for each placement. |
| `ui` | Dashledge's kit, for its buttons and theme. |
| Connector | Keeps 90 seconds of history for the charts, and the last reading across a restart. It reaches only the connection: no other host. |

The connector makes these requests, all `GET`:

| Route | For | How often |
| --- | --- | --- |
| `v1/health` | The helper's API version, which must be 1 | at start, and after a failure |
| `v1/live` | CPU, each core, memory, swap, network and disk activity | every second; after a failure 1 s, 5 s, 15 s, 30 s, then every minute |
| `v1/disks` | Volumes and their space | every 30 s |
| `v1/system` | Host name, OS, CPU model, memory size, boot time | every minute |

## Tests

`tests/system.test.mjs` runs the connector against replies recorded from Host Helper 0.1.0 on a Mac and on a Fedora 45 VM, published with the helper in its `docs/recorded/`. The helper's recording script replaces the host name and external volume names.

## Changes

- **1.0.0:** First release. A machine's CPU, memory, disks and network from Dashledge Host Helper's API version 1. Paste the pairing code `dashledge-helper pair` prints to connect.
