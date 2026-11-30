# SNMP Monitor design rules

These apply to this plugin only. It follows the bundled family's look (Proxmox, oMLX, Unraid).

## What leads

- **One device:** the cream hero holds the number that matters most for the profile. A server, switch or plain device shows total traffic on the chosen interfaces (in plus out), with in and out below it in mono. A UPS shows battery charge, with runtime and load. A printer shows its lowest supply.
- **Several devices:** the hero holds traffic across every device. A card per device follows, in the Proxmox node card's form: name, a status dot and word, segmented CPU (orange) and memory (teal) meters, or the battery for a UPS, then traffic and uptime in mono.

## Layouts

- **Full Edge (≥ 1600 px):** one device shows the hero, a traffic chart (in teal, out orange, over 10 minutes), ring gauges (CPU, memory, then disks with `/` first; ports up for a switch; supplies for a printer), and the interface list, side by side. Several devices show hero and chart on top and the device cards below, scrolling sideways past four.
- **Split (1000–1599 px):** the hero and chart on top. Two rings and the extra readings sit under the hero, the interface list under the chart.
- **Compact (< 1000 px):** the reading stays full size. From 3:2 wide it sits beside the chart; narrower, above it. Gauges and the interface list drop away. Several devices stack their cards under the hero.
- **Smallest (≤ 640 × 320):** the hero alone.

## Rules

- Units come from the model: `b/s` to `Tb/s` in three significant digits, sizes in binary units. Readings use tabular digits, and an unknown value is `—`, never 0.
- The chart is two plain lines on a dashed grid. Nothing sits behind them: no gradient, no shadow.
- Interfaces default to every up port except loopback, busiest first. A placement that chose none gets an empty state whose button opens its settings.
- A device that stops answering keeps its last reading, marked Offline; after 45 seconds the reading shows as Stale. Retry asks the connector to read again.
- Status is a mono dot and word: Live (green), Stale (orange), Offline (red), Connecting (grey).
