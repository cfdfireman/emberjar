#!/bin/bash
# Makes an LXC container on a Proxmox VE host and sets up the Emberjar hub in it. In the host's shell, as root:
#   bash proxmox.sh [emberjar-hub.tar.gz]
# To change something: CTID=150 STORAGE=local-zfs BRIDGE=vmbr0 IP=192.168.1.50/24 GATEWAY=192.168.1.1 DISK=12 MEMORY=2048 CORES=2 bash proxmox.sh
set -euo pipefail
main() {
  [ "$(id -u)" -eq 0 ] && command -v pct >/dev/null || { echo "Run this as root on a Proxmox VE host." >&2; exit 1; }
  local file="${1:-}" here; here="$(cd "$(dirname "${BASH_SOURCE[0]:-.}")" && pwd)"
  [ -z "$file" ] || [ -f "$file" ] || { echo "There is no file $file." >&2; exit 1; }
  local id="${CTID:-$(pvesh get /cluster/nextid)}"
  ! pct status "$id" >/dev/null 2>&1 || { echo "There is a container $id already. Nothing was changed." >&2; exit 1; }
  local storage="${STORAGE:-$(pvesm status --content rootdir --enabled 1 | awk 'NR>1 && $3=="active"{print $1; exit}')}"
  local shelf="${TEMPLATES:-$(pvesm status --content vztmpl --enabled 1 | awk 'NR>1 && $3=="active"{print $1; exit}')}"
  [ -n "$storage" ] && [ -n "$shelf" ] || { echo "No storage for containers or templates was found. Name them: STORAGE=... TEMPLATES=..." >&2; exit 1; }

  echo "Container $id on $storage"
  pveam update >/dev/null
  local template; template="$(pveam available --section system | awk '{print $2}' | grep -E '^debian-13-standard_.*_amd64' | sort -V | tail -1)"
  [ -n "$template" ] || { echo "Proxmox does not offer a Debian 13 template." >&2; exit 1; }
  pveam list "$shelf" | grep -q "$template" || pveam download "$shelf" "$template"
  local net="name=eth0,bridge=${BRIDGE:-vmbr0},ip=${IP:-dhcp}"; [ -z "${GATEWAY:-}" ] || net="$net,gw=$GATEWAY"
  # Not privileged: root in it is nobody on the host. Debian 13's systemd needs nesting.
  pct create "$id" "$shelf:vztmpl/$template" --hostname "${NAME:-emberjar}" --unprivileged 1 --features nesting=1 \
    --cores "${CORES:-2}" --memory "${MEMORY:-2048}" --swap 512 --rootfs "$storage:${DISK:-12}" --net0 "$net" --onboot 1 --tags emberjar
  pct start "$id"
  local i; for i in $(seq 40); do pct exec "$id" -- getent hosts deb.debian.org >/dev/null 2>&1 && break; sleep 1; done
  pct exec "$id" -- getent hosts deb.debian.org >/dev/null || { echo "Container $id has no net. Look at BRIDGE, IP and GATEWAY. To take it away: pct destroy $id" >&2; exit 1; }

  if [ -f "$here/container.sh" ]; then pct push "$id" "$here/container.sh" /root/container.sh
  else pct exec "$id" -- bash -c 'apt-get update -qq && apt-get install -y -qq curl ca-certificates >/dev/null && curl -fsSL https://raw.githubusercontent.com/cfdfireman/emberjar/main/install/container.sh -o /root/container.sh'; fi
  if [ -n "$file" ]; then pct push "$id" "$file" /root/emberjar-hub.tar.gz; pct exec "$id" -- bash /root/container.sh /root/emberjar-hub.tar.gz
  else pct exec "$id" -- bash /root/container.sh; fi
  pct exec "$id" -- rm -f /root/container.sh /root/emberjar-hub.tar.gz
}
main "$@"
