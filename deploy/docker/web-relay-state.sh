#!/bin/sh
# Usage: web-relay-state.sh <old folder> <new folder>
# The web proxy's relay identity and certificate, in a folder only spaceapp-web reads (SEC-014). Up to 1.3.0 they were in
# spaceapp-data: copied once and left there, so a rollback finds the same address. The identity goes last: it marks the copy done.
set -eu
install -d -o spaceapp-web -g spaceapp-web -m 0700 "$2"
[ ! -e "$2/identity.pem" ] || exit 0
for file in acme-account.pem key.pem cert.pem identity.pem; do
  if [ -f "$1/$file" ]; then install -o spaceapp-web -g spaceapp-web -m 0600 "$1/$file" "$2/$file"; fi
done
