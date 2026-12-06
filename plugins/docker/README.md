# Docker

Every container on your Docker hosts, grouped by Compose project as Docker Desktop groups them, with each one's state, health, uptime, restarts, CPU and memory, and each host's counts, version and disk use. Containers that need attention come first. **Start**, **Stop** and **Restart** a container from the widget. Add several hosts, such as this computer's Docker Desktop and an Unraid or TrueNAS server, and the widget shows them side by side.

Docker only answers on its own socket, so the widget reaches each host through a small socket proxy, [wollomatic/socket-proxy](https://github.com/wollomatic/socket-proxy), that you run beside Docker. The proxy passes on only the requests this widget makes and refuses everything else, such as creating, removing or exec-ing into containers.

## What it shows

It looks like Docker Desktop's **Containers** page, laid out for a touch display, in a light and a dark design that follow Dashledge's appearance (or the **Appearance** setting). The **Look** setting picks one of three designs: **Command center**, **Stacks board** or **Live table**.

- **What needs attention**, noticed first: a red line under the title names the containers that are unhealthy, restarting, dead, killed for memory, exited with an error, or restarted in the last 15 minutes. A container someone stopped (Exited (143) or (137), from `docker stop` or `docker kill`) isn't a problem, and a stopped container's last health result doesn't count. Their rows sit at the top of their project, tinted, with a badge in Docker's words (**Unhealthy**, **Restarting**, **Exited (137)**, **Restarted**). Projects with a problem come first.
- **Each host:** its name (the connection's name, else the host name Docker reports), its Docker Engine version and OS, then Docker Desktop's summary: **Container CPU usage** out of the host's CPUs (such as 1.23% / 400%), **Container memory usage** out of the host's memory, **Running**, **Stopped** and **Need attention** counts, and disk use: **Images**, **Volumes**, **Build cache** and what's **Reclaimable**.
- **Each container**, in every look:
  - a status colour (green running, amber starting or just restarted, red in trouble, grey stopped);
  - its service name, with a **Healthy** badge from its health check, and **New image** when a newer image for its tag has been pulled but the container still runs the old one;
  - its CPU now and a **sparkline** of its CPU over the last 7½ minutes, its memory and its status (such as Up 3 hours, Exited (0) 2 days ago).
  - Containers outside a Compose project, such as Unraid's templates, are under **Standalone containers**.
- **Command center** look (the default): for each host, big **CPU** and **memory** rings (out of its CPUs and memory), **Running**, **Stopped** and **Attention** counts, and a disk bar of images, volumes and build cache. Beside them, a tile per container under its project's heading, its sparkline along the bottom. Tap a tile for its buttons.
- **Stacks board** look: every Compose project, from every host, as a card across the Edge, with a strip of its containers' states and a row per service with its sparkline. Projects with a problem come first, then the busiest. The header names each host with its running count, CPU, memory and a trace of its CPU over 15 minutes. More cards than fit scroll sideways; tap a service for its buttons.
- **Live table** look: Docker Desktop's table, under a band in Docker's dark blue with the host's big CPU, memory, running and attention figures over a graph of its CPU for the last 15 minutes. Each row has its CPU sparkline and a memory bar, and the **Actions** column.
- **Actions:** **Start** on a stopped container; **Stop** and **Restart** on a running one. Stop and Restart turn into **Stop?** and **Restart?** on the first tap, and act on a second tap within four seconds. While Docker answers, the row says **Stopping…**. Dashledge lets these through only while the widget is on screen, right after a tap in it. The widget never offers to stop the socket proxy it reaches Docker through, which would cut it off.
- **Layout:**
  - Several hosts sit side by side when each gets room; otherwise tabs in the header pick one, each with a red dot when it needs attention.
  - As a host's panel narrows, pieces are left out in order rather than anything shrinking: in Command center the disk bar, then the rings, then the counts; in Live table the image, then status and memory, which move under the name, then the sparkline. The lists scroll.
- **States:** connecting; no host chosen (with **Choose a Docker host**); a host not answering, refusing the container list, refusing the sign-in, or not being Docker, each said so with **Retry**; an empty host; and stale data after a failed refresh or a restart, with how old it is. With several hosts, the others carry on.

## Settings (per placement)

- **Look:** **Command center** (the default), **Stacks board** or **Live table**. A placement set to 1.0's **Tiles** opens as Command center, and one set to **Containers** as Live table.
- **Appearance:** **Automatic** (the default) follows Dashledge's light or dark appearance; **Light** or **Dark** keeps this placement in one.
- **Show stopped containers:** on by default. Off shows only running ones, as Docker Desktop's "Only show running containers" does; containers that need attention always show.
- **Container controls:** on by default. Off leaves out Start, Stop and Restart, for a host whose proxy allows only reading.

## Connecting

Dashledge 0.30.0 or later. Add up to four connections to a placement, one per Docker host. Setting up a host takes two steps: run a small **socket proxy** container on it, then add its address in Dashledge.

### Why a socket proxy

Docker answers only on a socket file on its own machine (`/var/run/docker.sock`), and whoever can talk to that socket controls the machine. So the widget never touches it. Instead you run [wollomatic/socket-proxy](https://github.com/wollomatic/socket-proxy), a tiny container that sits next to Docker, reads the socket, and passes on **only** the requests this widget makes:

- reading: the engine version, host info, the container list, each container's details and CPU and memory, the image list and disk use;
- changing: start, stop and restart a container, and nothing else.

Everything else, such as creating or removing containers, opening a shell in one or reading its logs, is refused. It mounts the socket read-only, runs with no extra privileges, and can be limited to answering only your computer.

### Connection types

| Type | Use it when | Address | Sign-in |
|---|---|---|---|
| **Socket proxy** | Docker Desktop on this computer, or a server on your home network (Unraid, TrueNAS, Synology, a Linux box) | `http://127.0.0.1:2375/` on this computer; `http://<server address>:2375/` on a server | None. The proxy answers only the addresses you allow. |
| **Socket proxy behind a sign-in** | The proxy sits behind a reverse proxy with a username and password, for example to reach it over https or from outside one network | `https://docker.example.lan/` | The reverse proxy's username and password. Dashledge keeps them in its encrypted store. |

### This computer's address

A proxy on another machine should answer only your computer. In the commands below, replace `192.168.1.20/32` with your computer's address followed by `/32`. Dashledge's connection form fills this in for you when you copy a command from it. To look it up yourself on a Mac: **System Settings → Network**, choose the connection you're using (Wi-Fi or Ethernet), then **Details**, and use **IP address**. On Windows: **Settings → Network & internet**, choose the connection, then **Properties**, and use **IPv4 address**. On Linux, run `ip -4 addr` and use the `inet` address of the connection you're using. If your computer is on both Wi-Fi and Ethernet, list both, separated by a comma: `-allowfrom=192.168.1.20/32,192.168.1.21/32`.

Give your computer a fixed address in your router (often called a DHCP reservation), so the proxy keeps recognising it.

### Docker Desktop on this computer

Open a terminal (Terminal on the Mac, PowerShell on Windows), paste this, and press Enter:

```sh
docker run -d --name dashledge-socket-proxy --restart unless-stopped \
  --cap-drop ALL --security-opt no-new-privileges --read-only --user 0:0 \
  -p 127.0.0.1:2375:2375 -v /var/run/docker.sock:/var/run/docker.sock:ro \
  wollomatic/socket-proxy:1 -listenip=0.0.0.0 -allowfrom=0.0.0.0/0 \
  '-allowGET=^/(v1\.[0-9]+/)?(_ping|version|info|containers/json|containers/[a-zA-Z0-9_.-]+/(json|stats)|images/json|system/df)$' \
  '-allowPOST=^/(v1\.[0-9]+/)?containers/[a-zA-Z0-9_.-]+/(start|stop|restart)$'
```

`-p 127.0.0.1:2375:2375` makes it reachable from this computer only, so it can allow any caller (`-allowfrom=0.0.0.0/0`). In Dashledge, use the address `http://127.0.0.1:2375/`. On Windows, Docker Desktop takes the same command in PowerShell, written on one line.

### Unraid

No terminal needed. In the Unraid web interface:

1. Open the **Docker** tab and choose **Add Container** at the bottom.
2. Switch the form to **Advanced View** with the toggle at the top right.
3. Fill in:
   - **Name:** `dashledge-socket-proxy`
   - **Repository:** `wollomatic/socket-proxy:1`
   - **Network Type:** `Bridge`
   - **Extra Parameters:** `--cap-drop ALL --security-opt no-new-privileges --read-only --user 0:0`
   - **Post Arguments** (all on one line, with this computer's address in `-allowfrom`):

     ```text
     -listenip=0.0.0.0 -allowfrom=192.168.1.20/32 '-allowGET=^/(v1\.[0-9]+/)?(_ping|version|info|containers/json|containers/[a-zA-Z0-9_.-]+/(json|stats)|images/json|system/df)$' '-allowPOST=^/(v1\.[0-9]+/)?containers/[a-zA-Z0-9_.-]+/(start|stop|restart)$'
     ```
4. Choose **Add another Path, Port, Variable, Label or Device** twice:
   - **Config Type** `Path`: Name `Docker socket`, **Container Path** `/var/run/docker.sock`, **Host Path** `/var/run/docker.sock`, **Access Mode** `Read Only`.
   - **Config Type** `Port`: Name `Proxy`, **Container Port** `2375`, **Host Port** `2375`, **Connection Type** `TCP`.
5. Choose **Apply**. Unraid pulls the image and starts it.

If you'd rather use Unraid's terminal (the **>_** button at the top right), run the Docker Desktop command above with `-p 2375:2375` instead of `-p 127.0.0.1:2375:2375`, and your computer's address in `-allowfrom`. In Dashledge, use `http://<Unraid address>:2375/`, such as `http://192.168.1.8:2375/`.

### TrueNAS SCALE (24.10 and later)

1. Open **Apps**, choose **Discover Apps**, then the **⋮** menu at the top right, and **Install via YAML**.
2. Name it `dashledge-socket-proxy`, paste the compose file below with your computer's address in `-allowfrom`, and choose **Save**.
3. In Dashledge, use `http://<TrueNAS address>:2375/`.

### Synology (DSM 7.2, Container Manager)

1. Open **Container Manager**, choose **Project**, then **Create**.
2. Name it `dashledge-socket-proxy`, pick a folder for it, and for **Source** choose **Create docker-compose.yml**.
3. Paste the compose file below with your computer's address in `-allowfrom`, then **Next** and **Done**.
4. In Dashledge, use `http://<Synology address>:2375/`.

### Portainer, Dockge or any Linux host

Create a stack (Portainer: **Stacks → Add stack → Web editor**; Dockge: **+ Compose**) from the compose file below, or save it as `compose.yaml` in an empty folder and run `docker compose up -d` there. In Dashledge, use `http://<host address>:2375/`.

### The compose file

```yaml
services:
  dashledge-socket-proxy:
    image: wollomatic/socket-proxy:1
    container_name: dashledge-socket-proxy
    restart: unless-stopped
    user: "0:0"
    read_only: true
    cap_drop: [ALL]
    security_opt: [no-new-privileges]
    ports: ["2375:2375"]
    volumes: ["/var/run/docker.sock:/var/run/docker.sock:ro"]
    command:
      - -listenip=0.0.0.0
      - -allowfrom=192.168.1.20/32 # this computer's address
      - -allowGET=^/(v1\.[0-9]+/)?(_ping|version|info|containers/json|containers/[a-zA-Z0-9_.-]+/(json|stats)|images/json|system/df)$$
      - -allowPOST=^/(v1\.[0-9]+/)?containers/[a-zA-Z0-9_.-]+/(start|stop|restart)$$
```

Compose files write `$` as `$$`, so the lines end in `$$` here and in `$` in the `docker run` command. Both mean the same thing.

### Behind a sign-in (example: Caddy)

Put the proxy and a reverse proxy in one compose project. The socket proxy publishes no port and answers only the reverse proxy (`-allowfrom=caddy`, by its service name). The reverse proxy asks for a username and password:

```yaml
services:
  socket-proxy:
    image: wollomatic/socket-proxy:1
    restart: unless-stopped
    user: "0:0"
    read_only: true
    cap_drop: [ALL]
    security_opt: [no-new-privileges]
    volumes: ["/var/run/docker.sock:/var/run/docker.sock:ro"]
    command:
      - -listenip=0.0.0.0
      - -allowfrom=caddy
      - -allowGET=^/(v1\.[0-9]+/)?(_ping|version|info|containers/json|containers/[a-zA-Z0-9_.-]+/(json|stats)|images/json|system/df)$$
      - -allowPOST=^/(v1\.[0-9]+/)?containers/[a-zA-Z0-9_.-]+/(start|stop|restart)$$
  caddy:
    image: caddy:2
    restart: unless-stopped
    ports: ["443:443"]
    volumes: ["./Caddyfile:/etc/caddy/Caddyfile:ro", "caddy-data:/data"]
volumes:
  caddy-data:
```

`Caddyfile`, beside it:

```text
docker.example.lan {
	tls internal
	basic_auth {
		dashledge $2a$14$...paste the hash here...
	}
	reverse_proxy socket-proxy:2375
}
```

Make the hash with `docker run --rm caddy:2 caddy hash-password --plaintext 'your password'`. `tls internal` has Caddy sign its own certificate. Copy it from the `caddy-data` volume (`caddy/pki/authorities/local/root.crt`) and paste it under **CA certificate** in Dashledge. With Nginx Proxy Manager, add a Proxy Host forwarding to `socket-proxy` port `2375` with an **Access List** that has a username and password, and set `-allowfrom` to its container's name.

In Dashledge, choose **Socket proxy behind a sign-in**, enter `https://docker.example.lan/` and the username and password.

### Add it in Dashledge

In Dashledge, add a Docker widget (or open its settings), choose **Add connection**, pick the connection type, enter the address, and choose **Test**. Test reads `version`. Add each further host the same way.

### Only watching

To see containers without being able to start or stop them, leave out the `-allowPOST` line (or its list entry), and turn off **Container controls** in the widget's settings.

### If it doesn't connect

| What you see | Why | Fix |
|---|---|---|
| Test fails, or "Docker didn't answer" | The proxy isn't running, or the port is blocked | Check the container is running on the host, and that the address and port 2375 are right. |
| "Not Docker" | The address is something else, such as Docker's own TLS port 2376 or the host's web interface | Use the proxy's port, 2375. |
| Test returns 403, or "Proxy refuses" | The proxy doesn't recognise your computer's address in `-allowfrom`, or the `-allowGET` line is missing | Check this computer's address, including a second network connection. The proxy's log (`docker logs dashledge-socket-proxy`) names the address it refused. |
| "The socket proxy doesn't allow stopping containers" | `-allowPOST` is missing | Add the `-allowPOST` line, or turn off Container controls. |
| "Sign-in refused" | The reverse proxy's username or password is wrong | Check them in the connection. |

Never expose Docker's own TCP port (`dockerd -H tcp://…`) instead of a proxy: whoever reaches it controls the host. Tecnativa's `docker-socket-proxy` can't allow only start, stop and restart: its `ALLOW_START` and `ALLOW_STOP` need `POST=1`, which with `CONTAINERS=1` also allows creating, removing and exec. Use it only for watching (`CONTAINERS=1 INFO=1 IMAGES=1 SYSTEM=1`, `POST=0`).

## What it may do

| Grant | Why |
|---|---|
| Connections (no credential, or HTTP basic auth behind a reverse proxy) | Reads your Docker hosts through their socket proxies. Behind a sign-in, Dashledge adds the username and password to requests for each connection's own address only, so the plugin never sees them. |
| Connector, no other hosts | It reads, one request at a time per host: `containers/json?all=1` every 10 seconds; `info` every 30 seconds; `containers/<id>/json` (restart count, start and finish times, exit code) when a container changes and otherwise every 2 minutes; `containers/<id>/stats?stream=false&one-shot=true` for each running container every 15 seconds; `images/json` every 5 minutes; `version` and `system/df` every 10 minutes. At most 12 inspects and 12 stats a round, so a host with hundreds of containers costs the same per round, and at most 300 containers per host. It backs off from 10 seconds to 5 minutes when a host doesn't answer. A proxy that refuses `images/json` or `system/df` turns that reading off for half an hour. It reaches nothing but your Docker hosts. |
| Command `refresh` | **Retry**: reads everything again now. |
| Commands `start`, `stop` and `restart` (touch commands) | **Start**, **Stop** and **Restart** send `POST containers/<id>/start`, `/stop` or `/restart` for one container the host lists, one change at a time, then read the list again. Dashledge forwards them only while the widget is on screen, right after a tap in it or with keyboard focus in it. The connector refuses any other ID and won't stop a socket proxy. Nothing else changes Docker. |
| `settings` | Each placement keeps its own look, appearance, stopped containers and controls. |
| `ui` | Dashledge's kit, restyled in Docker Desktop's colours. |

The last good list is stored, up to 256 KiB, so a restart shows it at once, marked stale until the host answers.

## Credits

- Type: docker.com sets GT Standard, GT Planar and GT Standard Mono, Grilli Type's commercial faces, which a plugin may not bundle. The closest open faces stand in: [Inter](https://github.com/rsms/inter) by The Inter Project Authors (variable, Latin) for GT Standard, Inter Light at display sizes for GT Planar, and [Geist Mono](https://github.com/vercel/geist-font) by Vercel for GT Standard Mono, both under the SIL Open Font License 1.1 (`view/fonts/OFL-inter.txt`, `view/fonts/OFL-geist.txt`).
- Colours: Docker Desktop's own theme, the palette Docker publishes for extensions as `@docker/docker-mui-theme`: Docker blue `#1D63ED`, its greys, green, red and amber in light and dark. `view/style.css` lists each value.
- The icon and every glyph are the plugin's own drawings, not Docker's logo.

Docker and Docker Desktop are trademarks of Docker, Inc. This plugin is not made by or affiliated with Docker, Inc.; it borrows only Docker's name, its words and its colours.

## Changes

- **1.1.1:** Setup steps and this README work on any system: they say "this computer" instead of "this Mac", and say how to run the command and find the computer's address on Windows and Linux.
- **1.1.0:** Three looks: Command center (the new default), Stacks board and Live table, with a CPU sparkline for every running container and a CPU graph for each host. Type in Inter and Geist Mono, the closest open faces to docker.com's.
- **1.0.0:** First release. Containers by Compose project with state, health, uptime, restarts, CPU and memory; each host's counts, engine and disk use; Start, Stop and Restart with a second tap for Stop and Restart; several hosts side by side; Containers and Tiles looks, each light and dark.
