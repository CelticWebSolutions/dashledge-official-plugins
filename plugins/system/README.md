# System

Your machines' CPU, memory, GPU, temperatures, disks and network, live on the Edge: a Mac Studio in the closet, a Linux server with a GPU. One placement shows one machine as a full board, or several side by side, a card each. Mac and Linux for now; Host Helper for Windows comes in a later release. Each machine runs [Dashledge Host Helper](https://github.com/dgruhin-hrizn/dashledge-helper), a small read-only service, and this plugin reads it. It never changes anything on the machine.

## What it shows

- **CPU:** the load across all cores, its peak over the last 90 seconds, the load average where the OS reports one, and a heatmap of every core over the last 90 seconds.
- **Memory:** how much is in use of the total, what's available, and swap.
- **Disks:** free space on the startup volume, its read and write activity, and up to four volumes as wells filled to their use. A volume over 90 % full turns red.
- **Network:** download and upload right now, their peaks, and 90 seconds of traffic, each direction on its own scale. Only physical interfaces count. Loopback, VPN tunnels, and VM and container bridges are left out, so no traffic is counted twice.
- **GPU:** the main GPU's load and its last 90 seconds, its memory, and its temperature, power and busiest processes where the machine reports them. On Apple silicon the GPU shares the machine's memory and reports no temperature or power. On Linux, NVIDIA cards read through `nvidia-smi` and AMD cards through amdgpu; an Intel GPU is listed without readings.
- **Sensors:** the hottest CPU sensor, then the hottest of each other kind (storage, board, battery and so on), the fastest fan, the largest power draws and the battery. A Mac reports temperatures and its battery; fans and power come from Linux's hwmon.
- The CPU panel's head also shows the hottest CPU temperature.

A panel stands only when the machine has its readings: no GPU panel on a machine without a GPU. A helper from before GPU and sensors (0.1.0) still shows everything else; choosing **GPU** or **Sensors** alone then says to update it.

The header names the machine (the connection's name, else its host name) and what it runs: the OS, the CPU and how long it has been up.

The view changes with the section's size:
- **The full Edge** shows six panels side by side, each with its chart. **Wide sections** show as many as fit at a readable width, giving way in this order: sensors, network, disks, GPU.
- **Squarer sections** show them two or three across in two rows. A panel whose chart can't fit whole leaves it out.
- **A short band** shows each panel's reading and meter, without charts.
- **The smallest sections** show only CPU and memory.

### Several machines

Add a connection for each machine, then tick them under **Machines** in the placement's settings, in the order you want them. Each gets a card: its name and state, CPU, memory, GPU, CPU temperature, free space on its startup volume and network. A small card leaves out its last readings rather than shrink them, and a section too small for every card shows as many as fit and says so. Each card has its own **Retry** or **Check connection**.

A machine is read every second only while a placement shows it; the others are read once a minute, for their names in the list.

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
| **Machines** | Which of your Host Helper machines this placement shows, in order. None ticked (the default) shows the placement's own connection, as 1.0.0 did. |
| **Show** | With one machine: **Everything that fits** (the default), or CPU, memory, GPU, disks, network or sensors alone, to fill a section with it. |

## Grants

| Grant | Why |
| --- | --- |
| Up to eight connections, each with its own token sent as `Authorization: Bearer …` | To read Host Helper on each machine. Dashledge adds each token and checks each helper's certificate; the widget never sees either. |
| `settings` | The **Machines** and **Show** choices for each placement. |
| `settings.choices` | To list your machines under **Machines**. |
| `ui` | Dashledge's kit, for its buttons and theme. |
| Connector | Keeps 90 seconds of history for the charts, and each machine's last reading across a restart. It reaches only the connections: no other host. Its `watch` command is how a placement says which machines it shows. |

The connector makes these requests, all `GET`:

| Route | For | How often |
| --- | --- | --- |
| `v1/health` | The helper's API version, which must be 1 | at start, and after a failure |
| `v1/live` | CPU, each core, memory, swap, network and disk activity | every second; after a failure 1 s, 5 s, 15 s, 30 s, then every minute |
| `v1/gpu` | GPUs: load, memory, temperature, power, processes | every 2 s; every 5 minutes on a helper without it |
| `v1/sensors` | Temperatures, fans, power and batteries | every 2 s; every 5 minutes on a helper without it |
| `v1/disks` | Volumes and their space | every 30 s |
| `v1/system` | Host name, OS, CPU model, memory size, boot time | every minute |

Those rates are for a machine a placement shows. Each other machine of the placement gets `v1/health` and `v1/system` once a minute.

## Tests

`tests/system.test.mjs` runs the connector against replies recorded with the helper's `scripts/record.sh`, which replaces the host name and external volume names:
- Host Helper 0.1.0 on a Mac and on a Fedora 45 VM (`recorded/macos-arm64`, `recorded/linux-fedora-arm64`), published with the helper in its `docs/recorded/`. They have no GPU or sensors, so they also stand for an older helper.
- The helper's `main` at `5ea0dd4` on an Apple M5 Max (`recorded/main-5ea0dd4/macos-arm64`), with GPU and sensors.

`assembled/linux-nvidia` is not a recording: it is built by hand from the Linux NVIDIA readings the helper's pull request #5 reports, until a recording from such a machine replaces it.

## Changes

- **1.1.0:** Several machines in one placement: add a connection for each, then choose them under Machines. Each gets a card.
  The GPU's load, memory, temperature and power, and the machine's temperatures, fans, power and battery, from Host Helper's v1/gpu and v1/sensors.
  A helper without them still shows the rest. The description no longer says Windows, which Host Helper doesn't support yet.

- **1.0.0:** First release. A machine's CPU, memory, disks and network from Dashledge Host Helper's API version 1. Paste the pairing code `dashledge-helper pair` prints to connect.
