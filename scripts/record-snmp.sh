#!/usr/bin/env bash
# Records a real SNMP agent for the SNMP plugin's tests, with everything personal replaced:
# names, contacts, locations, MAC addresses and the host name inside sysDescr.
#
# The walks run on the agent's own machine over ssh, with net-snmp's snmpbulkwalk reading
# 127.0.0.1, so they use the same v2c community Dashledge would and the Mac needs no
# net-snmp of its own (macOS's is too old for the agent's SHA-2 users anyway). The community
# reaches the machine on ssh's stdin inside a temporary client config, never on a command
# line. Dashledge's scripts/dev/snmp-target.sh sets such an agent up and writes the env file.
#
#   SNMP_SSH=ubuntu@192.168.1.212 SNMP_SSH_KEY=~/.ssh/proxmox \
#   SNMP_ENV=~/.config/dashledge-snmp-test/192.168.1.212.env \
#     bash scripts/record-snmp.sh
#
# It walks twice, 10 seconds apart, so the tests see real counters move. Replies land in
# tests/snmp/recorded/ as lists of {oid, type, value, hex?}, the shape dashledge.snmp
# returns. Read them before you commit.
set -euo pipefail

target=${SNMP_SSH:?Set SNMP_SSH to user@host of the agent.}
env_file=${SNMP_ENV:?Set SNMP_ENV to the env file with COMMUNITY=…}
ssh_opts=(-o BatchMode=yes -o ConnectTimeout=10)
[ -n "${SNMP_SSH_KEY:-}" ] && ssh_opts+=(-i "${SNMP_SSH_KEY/#\~/$HOME}")
community=$(grep '^COMMUNITY=' "${env_file/#\~/$HOME}" | cut -d= -f2-)
[ -n "$community" ] || { echo "No COMMUNITY in $env_file." >&2; exit 1; }

out=tests/snmp/recorded
mkdir -p "$out"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# system, ifTable, ifXTable, hrSystem, hrStorage, hrProcessorLoad, UCD load, memory and
# lm-sensors: what the plugin's profiles read.
subtrees="1.3.6.1.2.1.1 1.3.6.1.2.1.2.2 1.3.6.1.2.1.31.1.1 1.3.6.1.2.1.25.1 1.3.6.1.2.1.25.2.3 1.3.6.1.2.1.25.3.3 1.3.6.1.4.1.2021.10 1.3.6.1.4.1.2021.4 1.3.6.1.4.1.2021.13.16"

walk() {
  cat > "$tmp/remote.sh" <<REMOTE
set -euo pipefail
conf=\$(mktemp -d)
trap 'rm -rf "\$conf"' EXIT
printf 'defCommunity %s\ndefVersion 2c\n' '$community' > "\$conf/snmp.conf"
for oid in $subtrees; do
  SNMPCONFPATH="\$conf" snmpbulkwalk -m '' -On -Ot -Oe -Ox -Cr25 127.0.0.1 "\$oid" 2>/dev/null || true
done
REMOTE
  ssh "${ssh_opts[@]}" "$target" bash -s < "$tmp/remote.sh"
}

convert() { # raw walk on stdin → JSON list on stdout
  node --input-type=module -e '
    import {readFileSync} from "node:fs";
    // snmpbulkwalk wraps long hex strings onto further lines: join them to their value.
    const lines = [];
    for (const line of readFileSync(0, "utf8").split("\n")) {
      if (/^\.?[\d.]+ = /.test(line) || !lines.length) lines.push(line); else lines[lines.length - 1] += " " + line;
    }
    const out = [];
    let host = null;
    const hex = s => s.replace(/\s+/g, "").toLowerCase();
    const text = h => { const b = Buffer.from(h, "hex"); const s = b.toString("utf8"); return Buffer.from(s, "utf8").equals(b) && !/[\u0000-\u0008\u000e-\u001f]/.test(s) ? s : null; };
    for (const line of lines) {
      const m = line.match(/^\.?([\d.]+) = (?:([\w-]+): )?(.*)$/);
      if (!m) continue;
      const [, oid, kind = "", raw] = m;
      let v;
      switch (kind) {
        case "INTEGER": v = {type: "integer", value: Number(raw.replace(/\D*\((-?\d+)\)$/, "$1"))}; break;
        case "Counter32": v = {type: "counter32", value: Number(raw)}; break;
        case "Gauge32": v = {type: "gauge32", value: Number(raw)}; break;
        case "Counter64": v = {type: "counter64", value: raw.trim()}; break;
        case "Timeticks": v = {type: "timeticks", value: Number(raw)}; break;
        case "OID": v = {type: "oid", value: raw.replace(/^\./, "")}; break;
        case "IpAddress": v = {type: "ipaddress", value: "192.0.2.1"}; break;
        case "Hex-STRING": { const h = hex(raw); v = {type: "string", value: text(h), hex: h}; break; }
        case "STRING": { const s = raw.replace(/^"|"$/g, ""); v = {type: "string", value: s, hex: Buffer.from(s).toString("hex")}; break; }
        case "Opaque": v = {type: "opaque", value: null, hex: hex(raw.replace(/^.*?:/, ""))}; break;
        // An empty subtree prints its root as "No Such Object", which is not a value.
        // -Ot prints TimeTicks as a bare number, with no type in front.
        case "": if (/^\d+$/.test(raw.trim())) v = {type: "timeticks", value: Number(raw)}; else if (/""/.test(raw)) v = {type: "string", value: "", hex: ""}; else continue; break;
        default: continue;
      }
      out.push({oid, ...v});
    }
    const str = (o, value) => Object.assign(o, {value, hex: Buffer.from(value).toString("hex")});
    for (const v of out) {
      if (v.oid === "1.3.6.1.2.1.1.5.0") { host = v.value; str(v, "lab-host"); }
    }
    for (const v of out) {
      if (v.oid === "1.3.6.1.2.1.1.4.0") str(v, "noc@example.com");
      else if (v.oid === "1.3.6.1.2.1.1.6.0") str(v, "Rack 1");
      else if (v.oid === "1.3.6.1.2.1.25.1.4.0") str(v, "BOOT_IMAGE=/vmlinuz root=/dev/sda1 ro");
      else if (v.oid === "1.3.6.1.2.1.1.1.0" && host) str(v, v.value.split(host).join("lab-host"));
      else if (v.oid.startsWith("1.3.6.1.2.1.2.2.1.6.")) { const n = v.hex.length / 2; v.hex = n ? "02" + "00".repeat(n - 2) + v.oid.split(".").at(-1).padStart(2, "0").slice(-2) : ""; v.value = null; }
      else if (v.oid.startsWith("1.3.6.1.2.1.31.1.1.1.18.")) str(v, "");
      // Mount points can name people and projects: keep only the standard ones.
      else if (v.oid.startsWith("1.3.6.1.2.1.25.2.3.1.3.") && v.value?.startsWith("/") && !["/", "/boot", "/boot/efi", "/run", "/run/lock", "/dev/shm"].includes(v.value))
        str(v, "/mnt/volume" + v.oid.split(".").at(-1));
    }
    process.stdout.write(JSON.stringify(out, null, 1) + "\n");
  '
}

walk > "$tmp/first.txt"
sleep 10
walk > "$tmp/second.txt"
convert < "$tmp/first.txt" > "$out/linux-host-1.json"
convert < "$tmp/second.txt" > "$out/linux-host-2.json"
echo "Recorded $(jq length "$out/linux-host-1.json") values twice into $out/."
