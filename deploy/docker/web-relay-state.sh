#!/bin/sh
# Usage: web-relay-state.sh <old folder> <new folder>
# The web proxy's relay identity and certificate, in a folder only the web proxy (uid 10002) reads (SEC-014). Up to 1.3.0 they were in
# spaceapp-data: copied once and left there, so a rollback finds the same address. The identity goes last: it marks the copy done.
set -eu
install -d -o 10002 -g 10002 -m 0700 "$2"
[ ! -e "$2/identity.pem" ] || exit 0
for file in acme-account.pem key.pem cert.pem identity.pem; do
  if [ -f "$1/$file" ]; then install -o 10002 -g 10002 -m 0600 "$1/$file" "$2/$file"; fi
done
