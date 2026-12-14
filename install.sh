#!/bin/sh
# SpaceApp one-command install for Linux:  curl -fsSL https://spaceapp.dev/install.sh | sh
# Checks the OS, Docker and resources, downloads the run-spaceapp launcher (and Node.js if missing), verifies both
# against the Ed25519-signed launcher manifest (fail closed), runs the unattended install and prints the claim code.
set -eu

MANIFEST_URL="${SPACEAPP_MANIFEST_URL:-https://github.com/oll4com/spaceapp/releases/latest/download/launcher-manifest.txt}"
# Relay hook (plan step 7β): the web relay sets the public claim URL; without it the owner claims on 127.0.0.1:4911.
CLAIM_URL="${SPACEAPP_RELAY_URL:-http://127.0.0.1:4911}"
ANSWERS='{"confirm":true,"profile":"auto","access":"isolated","companions":false,"telemetry":false,"open":false}'
# Release signing key: verifies launcher-manifest.txt (scripts/launcher-manifest.mjs signs it at release).
PUBKEY='-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAWPfIO3NC6B6W7nblfsAZP4PbviPNSgZlwXErazVaNL4=
-----END PUBLIC KEY-----'
# Rollback guard: a replayed older signed manifest cannot install a launcher below this; raise it to each release's version.
MIN_LAUNCHER_VERSION=1.2.7
# The first launcher with the web relay and its --no-web-relay option; an older one is LAN-only already.
WEB_RELAY_LAUNCHER=1.3.0
# The smallest profile the launcher accepts (2 GB class, light): it re-checks the exact profile itself.
MIN_MEMORY_KB=1782580
MIN_CPUS=4
MIN_DISK_KB=6815744

say() { printf '%s\n' "$*"; }
fail() { printf 'SpaceApp install: %s\n' "$*" >&2; exit 1; }
have() { command -v "$1" >/dev/null 2>&1; }
as_root() { if [ "$(id -u)" = 0 ]; then "$@"; else sudo "$@"; fi; }
fetch() { curl -fsSL --proto '=https' --tlsv1.2 --retry 3 -o "$2" "$1" || fail "download failed: $1"; }
# curl | sh gives the script's stdin to the pipe, so questions go to the terminal.
# True when dotted version $1 is below $2 (numeric per part, so 1.10.0 is above 1.9.9).
version_below() { awk -v a="$1" -v b="$2" 'BEGIN { split(a, x, "."); split(b, y, "."); for (i = 1; i <= 3; i++) if (x[i] + 0 != y[i] + 0) exit !(x[i] + 0 < y[i] + 0); exit 1 }'; }
ask() {
  [ -r /dev/tty ] || return 1
  printf '%s [y/N] ' "$1" 2>/dev/null >/dev/tty || return 1
  read -r reply 2>/dev/null </dev/tty || return 1
  case "$reply" in y|Y|yes|YES|Yes) return 0;; *) return 1;; esac
}

# Prints the field of a manifest line "<kind> <name> <version> <sha256>"; fails when the manifest has no such line.
manifest_field() {
  awk -v k="$1" -v n="$2" -v f="$3" '$1 == k && $2 == n { print $f; found = 1; exit } END { exit !found }' "$WORK/manifest" \
    || fail "the launcher manifest has no entry for $1 $2"
}

verify_sha256() {
  expected="$2"
  printf '%s' "$expected" | grep -Eq '^[0-9a-f]{64}$' || fail "the launcher manifest has a malformed hash for $1"
  actual="$(sha256sum "$1" | cut -d' ' -f1)"
  [ "$actual" = "$expected" ] || fail "checksum mismatch for $(basename "$1"): expected $expected, got $actual"
}

check_os() {
  [ "$(uname -s)" = Linux ] || fail "install.sh is for Linux; on macOS or Windows run: npx --yes run-spaceapp@latest install"
  case "$(uname -m)" in
    x86_64|amd64) ARCH=x64;;
    aarch64|arm64) ARCH=arm64;;
    *) fail "unsupported CPU architecture $(uname -m) (x86_64 or arm64 required)";;
  esac
  [ -r /etc/os-release ] || fail "/etc/os-release is missing; cannot identify the Linux distribution"
  # shellcheck disable=SC1091
  . /etc/os-release
  say "SpaceApp install on ${PRETTY_NAME:-Linux} ($ARCH)"
  for tool in curl sha256sum tar awk openssl base64 nproc; do have "$tool" || fail "$tool is required"; done
}

check_resources() {
  cpus="$(nproc)"
  [ "$cpus" -ge "$MIN_CPUS" ] || fail "at least $MIN_CPUS CPUs are required (found $cpus)"
  mem_kb="$(awk '/^MemTotal:/ { print $2 }' /proc/meminfo)"
  [ "${mem_kb:-0}" -ge "$MIN_MEMORY_KB" ] || fail "at least 2 GB RAM is required (found $((mem_kb / 1024)) MiB)"
  disk_kb="$(df -Pk "$HOME" | awk 'NR == 2 { print $4 }')"
  [ "${disk_kb:-0}" -ge "$MIN_DISK_KB" ] || fail "at least 6.5 GiB free disk is required (found $((disk_kb / 1024)) MiB)"
}

check_docker() {
  have docker && return 0
  # The launcher installs Docker Engine from download.docker.com with its signed repository; it only needs the yes.
  ask "Docker Engine is not installed. Install it now from download.docker.com (needs sudo)?" \
    || fail "Docker is required. Install it, or run install.sh again in a terminal and answer y."
}

verify_manifest() {
  fetch "$MANIFEST_URL" "$WORK/manifest"
  fetch "$MANIFEST_URL.sig" "$WORK/manifest.sig.b64"
  printf '%s\n' "$PUBKEY" >"$WORK/release.pub"
  base64 -d "$WORK/manifest.sig.b64" >"$WORK/manifest.sig" 2>/dev/null || fail "the launcher manifest signature is not valid base64"
  openssl pkeyutl -verify -pubin -inkey "$WORK/release.pub" -rawin -in "$WORK/manifest" -sigfile "$WORK/manifest.sig" >/dev/null 2>&1 \
    || fail "the launcher manifest signature does not verify; nothing was installed"
  [ "$(head -n 1 "$WORK/manifest")" = "spaceapp-launcher-manifest 1" ] || fail "unknown launcher manifest format"
}

ensure_node() {
  dir="${XDG_DATA_HOME:-$HOME/.local/share}/spaceapp/node"
  # A Node.js an earlier run installed here is reused.
  [ -x "$dir/bin/node" ] && PATH="$dir/bin:$PATH" && export PATH
  if have node && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>20||(a===20&&b>=11)?0:1)' 2>/dev/null; then
    NODE="$(command -v node)"
    return 0
  fi
  version="$(manifest_field node "linux-$ARCH" 3)"
  ask "Node.js 20.11 or newer is required. Download Node.js $version into ~/.local/share/spaceapp/node (and its libatomic1 package if missing, needs sudo)?" \
    || fail "Node.js 20.11 or newer is required."
  fetch "https://nodejs.org/dist/v$version/node-v$version-linux-$ARCH.tar.gz" "$WORK/node.tgz"
  verify_sha256 "$WORK/node.tgz" "$(manifest_field node "linux-$ARCH" 4)"
  rm -rf "$dir" && mkdir -p "$dir"
  tar -xzf "$WORK/node.tgz" -C "$dir" --strip-components=1
  NODE="$dir/bin/node"
  # Official Node.js builds need libatomic.so.1, which minimal cloud images (Debian 12 genericcloud) lack.
  if ! "$NODE" --version >/dev/null 2>&1 && have apt-get; then
    # A fresh cloud VM's own apt run (cloud-init, apt-daily) holds the dpkg lock for minutes after boot: wait for it.
    as_root apt-get -o DPkg::Lock::Timeout=600 update -qq \
      && as_root env DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=600 install -y -qq libatomic1 >/dev/null
  fi
  "$NODE" --version >/dev/null 2>&1 || fail "the downloaded Node.js does not run here (install libatomic1 and run install.sh again)"
  say "Node.js $version installed in $dir (add $dir/bin to your PATH for the spaceapp commands)."
}

run_launcher() {
  version="$(manifest_field launcher run-spaceapp 3)"
  ! version_below "$version" "$MIN_LAUNCHER_VERSION" \
    || fail "the launcher manifest names run-spaceapp $version, older than $MIN_LAUNCHER_VERSION; nothing was installed"
  fetch "https://registry.npmjs.org/run-spaceapp/-/run-spaceapp-$version.tgz" "$WORK/launcher.tgz"
  verify_sha256 "$WORK/launcher.tgz" "$(manifest_field launcher run-spaceapp 4)"
  mkdir -p "$WORK/launcher"
  tar -xzf "$WORK/launcher.tgz" -C "$WORK/launcher" --strip-components=1
  say "run-spaceapp $version verified against the signed manifest."
  if [ -n "${RELAY_FLAG:-}" ] && version_below "$version" "$WEB_RELAY_LAUNCHER"; then
    say "run-spaceapp $version has no web relay, so this install is LAN-only already; --no-web-relay is not needed."
    RELAY_FLAG=
  fi
  "$NODE" "$WORK/launcher/bin/spaceapp.mjs" install --non-interactive --answers "$ANSWERS" ${RELAY_FLAG:+"$RELAY_FLAG"} </dev/null
}

# The instance's web relay client reports https://<id>.on.spaceapp.dev once it holds its certificate (about a minute).
# RELAY_WAIT_TRIES x 3 s is how long install.sh waits; later the address is in Settings › Accounts & connections › Web relay.
RELAY_WAIT_TRIES=60
discover_relay() {
  [ -z "${SPACEAPP_RELAY_URL:-}" ] || return 0
  tries=0
  while [ "$tries" -lt "$RELAY_WAIT_TRIES" ]; do
    status="$(curl -fsS --max-time 3 http://127.0.0.1:4911/web-relay/status 2>/dev/null || true)"
    host="$("$NODE" -e 'try { const j = JSON.parse(process.argv[1]); if (j.state === "off") console.log("off"); else if (j.state === "online" && j.certificateExpires && /^[a-z2-7]{26}\.[a-z0-9.-]+$/.test(j.host)) console.log(j.host); } catch {}' "$status")"
    case "$host" in off) return 0;; ?*) CLAIM_URL="https://$host/setup"; return 0;; esac
    tries=$((tries + 1)); sleep 3
  done
  say "The web relay has no address yet; this machine's own address follows."
}

print_claim() {
  token_file="${SPACEAPP_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}/spaceapp}/secrets/setup-token"
  [ -r "$token_file" ] || { say "SpaceApp is installed. Run: npx --yes run-spaceapp@latest owner rotate-setup-token"; return 0; }
  say ""
  say "SpaceApp is ready. Claim it within 15 minutes:"
  say "  Open:        $CLAIM_URL"
  say "  Claim code:  $(cat "$token_file")"
  case "$CLAIM_URL" in
    http://127.0.0.1*|http://localhost*)
      say "  From another computer: ssh -N -L 4911:127.0.0.1:4911 $(id -un)@<this-server>, then open $CLAIM_URL";;
    *)
      # shortcut: the QR needs qrencode on the host; render it in the launcher once install.sh ships the relay.
      if have qrencode; then qrencode -t ANSIUTF8 "$CLAIM_URL"; else say "  (install qrencode to show this link as a QR code)"; fi;;
  esac
  say "If the code expires: npx --yes run-spaceapp@latest owner rotate-setup-token"
}

main() {
  case "${1:-}" in
    --no-web-relay) RELAY_FLAG=--no-web-relay ;;
    "") ;;
    *) fail "unknown option $1 (the only option is --no-web-relay)" ;;
  esac
  check_os
  check_resources
  check_docker
  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' EXIT INT TERM
  verify_manifest
  ensure_node
  run_launcher
  discover_relay
  print_claim
}

main "$@"
