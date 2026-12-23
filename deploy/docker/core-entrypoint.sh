#!/bin/sh
set -eu

: "${SPACE_DATABASE_URL_SOURCE_FILE:=/run/secrets/database-url}"
: "${SPACE_DATABASE_URL_FILE:=/run/spaceapp/database-url}"
: "${SPACE_SESSION_SECRET_FILE:=/run/secrets/session-secret}"
: "${SPACE_AGENT_TOKEN_SECRET_FILE:=/run/secrets/agent-token-secret}"
: "${SPACE_SETUP_TOKEN_SOURCE_FILE:=/run/secrets/setup-token}"
: "${SPACE_SETUP_TOKEN_RUNTIME_FILE:=/run/spaceapp/setup-token}"
: "${SPACE_MEMORY_ROOT:=/var/lib/spaceapp/memory}"
: "${SPACE_STARTER_MEMORY_ROOT:=/opt/spaceapp/starter-memory}"
: "${SPACE_MEMORY_GRAPH_ROOT:=/var/lib/spaceapp/memory-graph}"
: "${SPACE_MEMORY_MONTHLY_PATH:=$SPACE_MEMORY_ROOT/space_memory_monthly.md}"
: "${SPACE_TELEGRAM_SECRET_ROOT:=/var/lib/spaceapp/telegram}"
: "${SPACE_TELEGRAM_OWNERSHIP_MANIFEST:=/var/lib/spaceapp/integrations/telegram/thread-ownership.json}"

if [ ! -r "$SPACE_DATABASE_URL_SOURCE_FILE" ]; then
  echo "SpaceApp database URL secret is unavailable." >&2
  exit 1
fi
if [ ! -r "$SPACE_SESSION_SECRET_FILE" ]; then
  echo "SpaceApp session secret is unavailable." >&2
  exit 1
fi
if [ ! -r "$SPACE_AGENT_TOKEN_SECRET_FILE" ]; then
  echo "SpaceApp agent token secret is unavailable; run the launcher's repair." >&2
  exit 1
fi
if [ ! -r "$SPACE_SETUP_TOKEN_SOURCE_FILE" ]; then
  echo "SpaceApp setup token secret is unavailable." >&2
  exit 1
fi

export SPACE_DATABASE_URL
SPACE_DATABASE_URL="$(cat "$SPACE_DATABASE_URL_SOURCE_FILE")"

install -d -o spaceapp -g spaceapp -m 0700 \
  /var/lib/spaceapp \
  /var/lib/spaceapp/artifacts \
  "$SPACE_MEMORY_ROOT" \
  "$SPACE_MEMORY_GRAPH_ROOT" \
  "$(dirname "$SPACE_MEMORY_MONTHLY_PATH")" \
  "$SPACE_TELEGRAM_SECRET_ROOT" \
  "$(dirname "$SPACE_TELEGRAM_OWNERSHIP_MANIFEST")" \
  /workspaces \
  /run/spaceapp \
  /run/spaceapp-cli

# run-spaceapp mounts the secrets 0644 (other containers read them as their own users): only root and the spaceapp group
# may enter the folder, so the web proxy (spaceapp-web) reads none of them (SEC-014).
install -d -o root -g spaceapp -m 0750 /run/secrets
# The same for the Make and Nous Cloud mounts: Docker Desktop's bind mounts need not keep the host's 0700 (SEC-014).
install -d -o root -g spaceapp -m 0750 /run/spaceapp-secrets
install -o spaceapp -g spaceapp -m 0400 \
  "$SPACE_DATABASE_URL_SOURCE_FILE" \
  "$SPACE_DATABASE_URL_FILE"
install -o spaceapp -g spaceapp -m 0400 \
  "$SPACE_SETUP_TOKEN_SOURCE_FILE" \
  "$SPACE_SETUP_TOKEN_RUNTIME_FILE"
export SPACE_SETUP_TOKEN_FILE
SPACE_SETUP_TOKEN_FILE="$SPACE_SETUP_TOKEN_RUNTIME_FILE"

# The Make app reads its key, IP allowlist and webhook files from the install root's secrets folder as spaceapp; a file
# removed from <home>/secrets/make goes with the next restart.
install -d -o spaceapp -g spaceapp -m 0700 /opt/spaceapp/secrets
rm -f /opt/spaceapp/secrets/space-make-*
for file in /run/spaceapp-secrets/make/space-make-*; do
  if [ -f "$file" ]; then install -o spaceapp -g spaceapp -m 0400 "$file" /opt/spaceapp/secrets/; fi
done

# Nous Cloud (plan clipboard:yw_pvUb_616N): the provisioner's per-account Space Gateway entry and key, so the box's Nous
# runs on Auto; absent, Nous runs as on any install.
rm -f /opt/spaceapp/secrets/nous-cloud-gateway.key
if [ -f /run/spaceapp-secrets/nous-cloud/gateway-url ] && [ -f /run/spaceapp-secrets/nous-cloud/gateway.key ]; then
  install -o spaceapp -g spaceapp -m 0400 /run/spaceapp-secrets/nous-cloud/gateway.key /opt/spaceapp/secrets/nous-cloud-gateway.key
  SPACE_NOUS_CLOUD_GATEWAY_URL="$(head -c 512 /run/spaceapp-secrets/nous-cloud/gateway-url | tr -d '[:space:]')"
  SPACE_NOUS_CLOUD_GATEWAY_KEY_FILE=/opt/spaceapp/secrets/nous-cloud-gateway.key
  export SPACE_NOUS_CLOUD_GATEWAY_URL SPACE_NOUS_CLOUD_GATEWAY_KEY_FILE
fi

export SPACE_WEB_RELAY_STATE_DIR=/var/lib/spaceapp-web
sh deploy/docker/web-relay-state.sh /var/lib/spaceapp/web-relay "$SPACE_WEB_RELAY_STATE_DIR"
sh deploy/docker/memory-names.sh "$SPACE_MEMORY_ROOT"
if [ ! -e "$SPACE_MEMORY_ROOT/space_memory.md" ]; then
  install -o spaceapp -g spaceapp -m 0600 \
    "$SPACE_STARTER_MEMORY_ROOT/space_memory.md" \
    "$SPACE_MEMORY_ROOT/space_memory.md"
fi
if [ ! -e "$SPACE_MEMORY_MONTHLY_PATH" ]; then
  install -o spaceapp -g spaceapp -m 0600 \
    "$SPACE_STARTER_MEMORY_ROOT/space_memory_monthly.md" \
    "$SPACE_MEMORY_MONTHLY_PATH"
fi

if [ ! -e "$SPACE_MEMORY_ROOT/installation-guide.md" ]; then
  install -o spaceapp -g spaceapp -m 0600 "$SPACE_STARTER_MEMORY_ROOT/installation-guide.md" "$SPACE_MEMORY_ROOT/installation-guide.md"
fi

gosu spaceapp node packages/db/dist/migrate.js
# Only the api needs the session secret; migrate.js reads only SPACE_DATABASE_URL (EXT-C-F8).
export SPACE_SESSION_SECRET
SPACE_SESSION_SECRET="$(cat "$SPACE_SESSION_SECRET_FILE")"
# The api signs the panes' bridge tokens with it; the worker and the web proxy never get it (core-supervisor.mjs).
export SPACE_AGENT_TOKEN_SECRET
SPACE_AGENT_TOKEN_SECRET="$(cat "$SPACE_AGENT_TOKEN_SECRET_FILE")"
# The supervisor stays root only to start each service under its own user (gosu in core-supervisor.mjs, SEC-014).
exec node deploy/docker/core-supervisor.mjs
