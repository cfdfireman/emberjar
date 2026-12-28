#!/bin/sh
# Connects this Linux computer with the Emberjar hub at __HUB__
# Puts the program into ~/.local/bin, pairs it and runs it as a service of this user. Needs no root.
set -eu
main() {
  HUB='__HUB__'; CODE='__CODE__'
  case "$(uname -m)" in
    x86_64|amd64) ASSET=emberjar-node-linux-x64; SHA='__X64__' ;;
    aarch64|arm64) ASSET=emberjar-node-linux-arm64; SHA='__ARM64__' ;;
    *) echo "There is no version for $(uname -m)." >&2; exit 1 ;;
  esac
  [ -n "$SHA" ] || { echo "The hub does not have this program yet. Look at its page under Settings, then make a new line." >&2; exit 1; }
  [ "$(id -u)" -ne 0 ] || echo "Note: this installs it for root. Your AI tools' files are looked for in $HOME."
  BIN="$HOME/.local/bin"; UNIT="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
  WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
  echo "Downloading the Emberjar node from your hub..."
  curl -fsSL "$HUB/dl/$ASSET" -o "$WORK/new"
  echo "$SHA  $WORK/new" | sha256sum -c - >/dev/null 2>&1 || { echo "The file is not the one expected. Nothing was changed." >&2; exit 1; }
  mkdir -p "$BIN"
  chmod 755 "$WORK/new"
  mv -f "$WORK/new" "$BIN/emberjar-node"
  "$BIN/emberjar-node" --pair "$HUB" "$CODE"
  if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
    mkdir -p "$UNIT"
    cat > "$UNIT/emberjar-node.service" <<UNITFILE
[Unit]
Description=Tells the Emberjar hub what the AI tools here are doing
[Service]
ExecStart="$BIN/emberjar-node"
Restart=always
RestartSec=5
RestartPreventExitStatus=2 3
[Install]
WantedBy=default.target
UNITFILE
    systemctl --user daemon-reload
    systemctl --user enable --quiet emberjar-node
    systemctl --user restart emberjar-node
    loginctl enable-linger "$(id -un)" 2>/dev/null || echo "It runs while you are signed in. To let it run always: sudo loginctl enable-linger $(id -un)"
    echo "Done. $(hostname) shows on $HUB within a few seconds."
  else
    echo "Paired. There is no systemd for users here, so start it yourself: $BIN/emberjar-node"
  fi
}
main
