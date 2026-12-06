# SNMP Monitor

Watch the network gear and servers SNMP can read: a switch's ports, a Linux or Proxmox host's CPU, memory and disks, a UPS's battery, a printer's toner. It reads SNMP v2c or v3 and never changes a device.

## Connect a device

In Widget Studio, open **SNMP Monitor** and add a connection for each device. It needs Dashledge 0.20.0 or later, the first with SNMP.

| Type | Address | Credential |
|---|---|---|
| SNMP v2c | The device's host name or IP address, such as `switch.local` or `192.168.1.2:161`. Port 161 unless you give another. | The read-only **community**. |
| SNMP v3 | The same. | The **SNMPv3 user**, its **security level**, its **authentication protocol and passphrase**, and for authPriv its **privacy protocol and passphrase**. MD5, SHA-1 and SHA-224 to SHA-512 authenticate; AES-128, AES-192 and AES-256 encrypt, with or without Cisco's key extension (the “C” choices). DES isn't offered: it's broken. |

**Test** reads the device's system group (its name, description and uptime), so a wrong community, user or passphrase fails there and not on the dashboard. The device's `sysName` names it unless you give the connection a name.

Turning SNMP on:

- **Linux, Proxmox nodes and VMs:** install `snmpd`. For v2c, add `rocommunity <community> <this computer's IP>` to `/etc/snmp/snmpd.conf`. For v3, stop `snmpd`, add `createUser <name> SHA-256 <passphrase> AES <passphrase>` to `/var/lib/snmp/snmpd.conf` and `rouser <name> priv` to `/etc/snmp/snmpd.conf`, then start it. Make sure it listens beyond localhost (`agentAddress udp:161`).
- **Unraid:** install the SNMP plugin from Community Applications and set its community.
- **Switches, routers, UPS cards and printers:** turn on read-only SNMP in their web interface. Prefer v3 where the device offers it, and avoid the default `public` community.

## What it shows

- **The header:** the device's name, its address, the SNMP version and uptime, and a status: **Live**, **Stale** when the last reading is older than 45 seconds, or **Offline** when it stops answering.
- **The hero:** total traffic on the interfaces you show, with in and out below it. For a UPS, the battery charge with runtime and load. For a printer, its lowest supply.
- **Traffic:** in (teal) and out (orange) over the last ten minutes. It starts when the widget opens.
- **Gauges:** CPU across all cores, memory in use (Linux's available memory counts as free), and the fullest disks with `/` first. For a switch, how many ports are up. For a printer, each supply's level.
- **Interfaces:** each port with its status, description, and traffic in and out, busiest first.
- **Several devices:** a card per device with CPU and memory meters, or battery for a UPS, and its traffic and uptime.
- **States:** reading the device, no interfaces chosen (with **Choose interfaces**), a device that doesn't answer (with **Retry**) and a stale reading.

The full Edge puts the reading, the traffic chart, the gauges and the interface list side by side. Between 1000 and 1600 pixels wide, the gauges and interfaces move under the reading and the chart. Smaller placements keep the reading at full size, beside the chart when there's width and above it otherwise. The smallest tiles show the reading alone.

## Settings (per placement)

- **Show:** what the device has (the default), or a server, switch, UPS or printer view.
- **Interfaces:** every port that's up except loopback (the default), or the ones you pick. The list comes from the device.
- **Extra readings:** any other OIDs, as `Label = OID`, optionally `× scale` and a unit, separated by semicolons. For example `Inlet = 1.3.6.1.4.1.9.9.13.1.3.1.3.1 °C; Fan = 1.3.6.1.4.1.2021.13.16.3.1.3.1 rpm`. They must be under `1.3.6.1.2.1` or `1.3.6.1.4.1`.

## What it may do

| Grant | Why |
|---|---|
| SNMP connections, types SNMP v2c and SNMP v3 | One widget for both versions. Dashledge keeps the community or the SNMPv3 passphrases and adds them to each request; the plugin never sees them. |
| Up to 8 connections per placement | Several devices in one placement. |
| `snmp`: read `1.3.6.1.2.1` (all of MIB-2) and `1.3.6.1.4.1` (vendor MIBs) | MIB-2 holds the system group, interfaces and their 64-bit counters, HOST-RESOURCES (CPU, memory, disks), the UPS and Printer MIBs and ENTITY-SENSOR. The vendor subtree holds Net-SNMP's load and memory and the readings you add under Extra readings. Dashledge only reads: it never sends a SET. |
| Connector, no other hosts | It reads only your devices, over SNMP. It makes no HTTP requests. |
| Command `watch` | The view asks the connector to read its Extra readings. The connector reads what placements asked for in the last ten minutes, then stops. |
| Command `refresh` | **Retry**: read the devices again now. |
| `settings` and `settings.choices` | Each placement keeps its own view, interfaces and extra readings, and the interface list comes from the device. |
| `ui` | Dashledge's look: its tokens, button and state styles. |

## How it reads

The connector reads every device every 10 seconds: its system group, then each interface's name, status, 64-bit traffic counters, speed and description (32-bit counters on devices without them). CPU, memory, disks, UPS and printer readings follow every 30 seconds. Traffic is the counter change over the time between readings. A 32-bit counter that wraps still counts, and a device that restarted starts measuring again rather than showing a spike. Each device's last good reading is stored once a minute, so a restart shows it at once, marked stale until the device answers.

## Limits

- SNMPv1 isn't supported. Nearly every device that has v1 also has v2c.
- It doesn't receive traps.
- It reads MIBs by number. Extra readings need the OID, not the MIB name.

## Changes

- **1.0.1:** The setup steps say "this computer" in place of "this Mac", since Dashledge runs on Windows and Linux too.
- **1.0.0:** First release.
