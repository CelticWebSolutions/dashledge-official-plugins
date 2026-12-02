# Docker

Every container on your Docker hosts, grouped by Compose project as Docker Desktop groups them, with each one's state, health, uptime, restarts, CPU and memory, and each host's counts, version and disk use. Containers that need attention come first. **Start**, **Stop** and **Restart** a container from the widget. Add several hosts, such as this Mac's Docker Desktop and an Unraid or TrueNAS server, and the widget shows them side by side.

Docker only answers on its own socket, so the widget reaches each host through a small socket proxy, [wollomatic/socket-proxy](https://github.com/wollomatic/socket-proxy), that you run beside Docker. The proxy passes on only the requests this widget makes and refuses everything else, such as creating, removing or exec-ing into containers.

## What it shows

It looks like Docker Desktop's **Containers** page, laid out for a touch display, in a light and a dark design that follow Dashledge's appearance (or the **Appearance** setting). The **Look** setting picks between Docker Desktop's table and a tile per container.

- **What needs attention**, noticed first: a red line under the title names the containers that are unhealthy, restarting, dead, killed for memory, exited with an error, or restarted in the last 15 minutes. A container someone stopped (Exited (143) or (137), from `docker stop` or `docker kill`) isn't a problem, and a stopped container's last health result doesn't count. Their rows sit at the top of their project, tinted, with a badge in Docker's words (**Unhealthy**, **Restarting**, **Exited (137)**, **Restarted**). Projects with a problem come first.
- **Each host:** its name (the connection's name, else the host name Docker reports), its Docker Engine version and OS, then Docker Desktop's summary: **Container CPU usage** out of the host's CPUs (such as 1.23% / 400%), **Container memory usage** out of the host's memory, **Running**, **Stopped** and **Need attention** counts, and disk use: **Images**, **Volumes**, **Build cache** and what's **Reclaimable**.
- **Containers** look: Docker Desktop's table. A row per Compose project, with its stack icon, how many of its containers run and their CPU, then a row per container:
  - a status dot (green running, amber starting or just restarted, red in trouble, grey stopped);
  - the service name, with a **Healthy** badge from its health check, and **New image** when a newer image for its tag has been pulled but the container still runs the old one;
  - **Image**, **Port(s)**, **CPU (%)**, **Memory**, **Status** (such as Up 3 hours, Exited (0) 2 days ago), **Restarts** and **Actions**.
  - Containers outside a Compose project, such as Unraid's templates, are under **Standalone containers**.
- **Tiles** look: a tile per container under its project's heading, with its state, CPU and memory, so a whole host fits at a glance. Tap a tile for its buttons.
- **Actions:** **Start** on a stopped container; **Stop** and **Restart** on a running one. Stop and Restart turn into **Stop?** and **Restart?** on the first tap, and act on a second tap within four seconds. While Docker answers, the row says **Stopping…**. Dashledge lets these through only while the widget is on screen, right after a tap in it. The widget never offers to stop the socket proxy it reaches Docker through, which would cut it off.
- **Layout:**
  - Several hosts sit side by side when each gets room; otherwise tabs in the header pick one, each with a red dot when it needs attention.
  - As a host's panel narrows, columns are left out in order (ports and restarts, then image and status, which move under the name, then memory and CPU), and the summary cards fold away (the CPU note, disk, counts, then all), rather than anything shrinking. The list scrolls.
- **States:** connecting; no host chosen (with **Choose a Docker host**); a host not answering, refusing the container list, refusing the sign-in, or not being Docker, each said so with **Retry**; an empty host; and stale data after a failed refresh or a restart, with how old it is. With several hosts, the others carry on.

## Settings (per placement)

- **Look:** **Containers** (the default), Docker Desktop's table, or **Tiles**.
- **Appearance:** **Automatic** (the default) follows Dashledge's light or dark appearance; **Light** or **Dark** keeps this placement in one.
- **Show stopped containers:** on by default. Off shows only running ones, as Docker Desktop's "Only show running containers" does; containers that need attention always show.
- **Container controls:** on by default. Off leaves out Start, Stop and Restart, for a host whose proxy allows only reading.

## Connecting

Dashledge 0.30.0 or later. Add up to four connections to a placement, one per Docker host.

**Socket proxy** (most hosts). On the Docker host, run the proxy. On this Mac, in Terminal:

```sh
docker run -d --name dashledge-socket-proxy --restart unless-stopped \
  --cap-drop ALL --security-opt no-new-privileges --read-only --user 0:0 \
  -p 127.0.0.1:2375:2375 -v /var/run/docker.sock:/var/run/docker.sock:ro \
  wollomatic/socket-proxy:1 -listenip=0.0.0.0 -allowfrom=0.0.0.0/0 \
  '-allowGET=^/(v1\.[0-9]+/)?(_ping|version|info|containers/json|containers/[a-zA-Z0-9_.-]+/(json|stats)|images/json|system/df)$' \
  '-allowPOST=^/(v1\.[0-9]+/)?containers/[a-zA-Z0-9_.-]+/(start|stop|restart)$'
```

- On Unraid, open the terminal from the **>_** button at the top right; on TrueNAS, from **System → Shell**. Run the same command with `-p 2375:2375` instead of `-p 127.0.0.1:2375:2375`, and `-allowfrom` set to this Mac's address, such as `-allowfrom=192.168.1.20/32`, so the proxy answers only this Mac.
- To only watch, leave out the `-allowPOST` line and turn off **Container controls**.
- The address is the proxy's: `http://127.0.0.1:2375/` on this Mac, or the host's address with port 2375, such as `http://192.168.1.10:2375/`.
- Never expose Docker's own TCP port (`dockerd -H tcp://…`) instead: whoever reaches it controls the host. The proxy refuses everything the widget doesn't use, including logs, exec, create, remove and kill.

Older proxies such as Tecnativa's `docker-socket-proxy` can't allow only start, stop and restart: their `ALLOW_START` and `ALLOW_STOP` need `POST=1`, which with `CONTAINERS=1` also allows creating, removing and exec. Use them for reading only (`CONTAINERS=1 INFO=1 IMAGES=1 SYSTEM=1`, `POST=0`).

**Socket proxy behind a sign-in.** If you put the proxy behind a reverse proxy (Nginx Proxy Manager, Traefik, Caddy) with a username and password, choose this type and enter its `https://` address with that username and password. Paste a self-signed certificate under **CA certificate**.

**Test** reads `version`.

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

- Type: [Roboto](https://github.com/googlefonts/roboto-classic) and [Roboto Mono](https://github.com/googlefonts/RobotoMono) by The Roboto Project Authors, which Docker Desktop uses, subset to Latin (`view/fonts/`), under the SIL Open Font License 1.1 (`view/fonts/OFL-roboto.txt`, `view/fonts/OFL-roboto-mono.txt`).
- Colours: Docker Desktop's own theme, the palette Docker publishes for extensions as `@docker/docker-mui-theme`: Docker blue `#1D63ED`, its greys, green, red and amber in light and dark. `view/style.css` lists each value.
- The icon and every glyph are the plugin's own drawings, not Docker's logo.

Docker and Docker Desktop are trademarks of Docker, Inc. This plugin is not made by or affiliated with Docker, Inc.; it borrows only Docker's name, its words and its colours.

## Changes

- **1.0.0:** First release. Containers by Compose project with state, health, uptime, restarts, CPU and memory; each host's counts, engine and disk use; Start, Stop and Restart with a second tap for Stop and Restart; several hosts side by side; Containers and Tiles looks, each light and dark.
