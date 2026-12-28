#!/bin/bash
# Sets up the Emberjar hub in a Debian or Ubuntu container (or any such machine), as root:
#   bash container.sh [emberjar-hub.tar.gz]
# Without a file it fetches the newest release. Run again, it updates the hub and keeps all its data.
set -euo pipefail
# Proxmox's pct exec brings a short one.
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C.UTF-8
REPO=cfdfireman/emberjar
APP=/opt/emberjar; DATA=/var/lib/emberjar; PORT="${EMBERJAR_PORT:-8420}"

main() {
  [ "$(id -u)" -eq 0 ] || { echo "Run this as root." >&2; exit 1; }
  command -v apt-get >/dev/null || { echo "This needs Debian or Ubuntu." >&2; exit 1; }
  local file="${1:-}" work; work="$(mktemp -d)"; trap "rm -rf '$work'" EXIT
  export DEBIAN_FRONTEND=noninteractive
  echo "1/5  System packages"
  apt-get update -qq
  apt-get install -y -qq ca-certificates curl gnupg tar unattended-upgrades >/dev/null
  if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||a===22&&b>=14?0:1)' 2>/dev/null; then
    curl -fsSL https://deb.nodesource.com/gpgkey/nodesource.gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/nodesource.gpg
    echo "deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_24.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
    apt-get update -qq
    apt-get install -y -qq nodejs >/dev/null
  fi
  # The system and Node.js keep themselves up to date too.
  cat > /etc/apt/apt.conf.d/52emberjar <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
Unattended-Upgrade::Origins-Pattern { "site=deb.nodesource.com"; };
CONF

  echo "2/5  Emberjar"
  if [ -z "$file" ]; then
    curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" -o "$work/release.json" || { echo "No release could be fetched from github.com/$REPO. Give the file instead: bash container.sh emberjar-hub.tar.gz" >&2; exit 1; }
    node -e '
      const a = JSON.parse(require("fs").readFileSync(process.argv[1])).assets.find(a => a.name === "emberjar-hub.tar.gz")
      if (!a || !/^sha256:[0-9a-f]{64}$/.test(a.digest) || !a.browser_download_url.startsWith("https://github.com/")) process.exit(1)
      console.log(a.browser_download_url + " " + a.digest.slice(7))' "$work/release.json" > "$work/what"
    local url sum; read -r url sum < "$work/what"
    file="$work/hub.tar.gz"
    curl -fsSL "$url" -o "$file"
    echo "$sum  $file" | sha256sum -c --quiet - || { echo "The file is not the one that was released." >&2; exit 1; }
  fi
  id emberjar >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin emberjar
  install -d -o emberjar -g emberjar -m 755 "$APP" "$APP/releases"
  install -d -o emberjar -g emberjar -m 700 "$DATA"
  mkdir "$work/new"
  tar -xzf "$file" -C "$work/new" --no-same-owner
  local version; version="$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1])).version' "$work/new/package.json")"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "That is not an Emberjar hub." >&2; exit 1; }
  local to="$APP/releases/$version"
  rm -rf "$to.new"; mv "$work/new" "$to.new"; chown -R emberjar:emberjar "$to.new"

  echo "3/5  The docs engine (this takes a minute)"
  as() { runuser -u emberjar -- env HOME="$DATA" PATH=/usr/local/bin:/usr/bin:/bin "$@"; }
  (cd "$to.new" && as npm ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error)
  (cd "$to.new" && as node server.mjs --check) || { echo "It does not run here. Nothing was changed." >&2; rm -rf "$to.new"; exit 1; }
  systemctl stop emberjar 2>/dev/null || true
  rm -rf "$to"; mv "$to.new" "$to"
  as ln -sfn "$to" "$APP/current"

  echo "4/5  The service"
  cat > /etc/systemd/system/emberjar.service <<UNIT
[Unit]
Description=Emberjar hub
After=network-online.target
Wants=network-online.target
[Service]
User=emberjar
WorkingDirectory=$APP/current
ExecStart=/usr/bin/env node $APP/current/server.mjs
Environment=EMBERJAR_HOME=$APP EMBERJAR_DATA=$DATA EMBERJAR_PORT=$PORT HOME=$DATA NODE_ENV=production
# For https, or anything else of your own: EMBERJAR_CERT and EMBERJAR_KEY
EnvironmentFile=-/etc/emberjar.env
Restart=always
RestartSec=3
UMask=0077
NoNewPrivileges=yes
ProtectSystem=full
ProtectHome=yes
PrivateTmp=yes
[Install]
WantedBy=multi-user.target
UNIT
  cat > /usr/local/bin/emberjar <<CLI
#!/bin/sh
exec runuser -u emberjar -- env EMBERJAR_DATA=$DATA node $APP/current/cli.mjs "\$@"
CLI
  chmod 755 /usr/local/bin/emberjar
  systemctl daemon-reload
  systemctl enable --quiet --now emberjar

  echo "5/5  A first look"
  local i; for i in $(seq 30); do curl -fs "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 && break; sleep 1; done
  curl -fs "http://127.0.0.1:$PORT/healthz" >/dev/null || { [ -f /etc/emberjar.env ] || { echo "It did not start: journalctl -u emberjar" >&2; exit 1; }; }
  echo
  echo "Emberjar $version runs at  http://$(hostname -I | awk '{print $1}'):$PORT"
  if ! emberjar list | grep -q ' admin '; then
    local key; key="$(emberjar key admin)"
    echo "Your sign-in key:          $key"
    echo "Keep it safe. It is not shown again; 'emberjar key admin' makes another."
  fi
}
main "$@"
