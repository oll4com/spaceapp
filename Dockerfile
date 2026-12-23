# syntax=docker/dockerfile:1.7

FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS build
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential liblzma5 python3 pkg-config \
    && rm -rf /var/lib/apt/lists/*
COPY . .
# Trivy does not report CVEs of the Node binary itself, so the version is held to .nvmrc.
RUN test "$(node -v)" = "v$(cat .nvmrc)"
# TypeScript survives the prune as @t3-oss/env-core's optional peer; nothing loads it at runtime, and TypeScript 7's Go compiler
# would ship Go stdlib CVEs in every image.
RUN npm ci --no-audit --no-fund \
    && npm run build \
    && npm prune --omit=dev \
    && rm -rf node_modules/typescript node_modules/@typescript \
    && find node_modules -type f \( -name '*.js.map' -o -name '*.mjs.map' -o -name '*.cjs.map' -o -name '*.css.map' \) -delete

FROM node:26.15.1-trixie-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS runtime-base
ARG TARGETARCH
ARG NPM_VERSION=11.21.1
ENV NODE_ENV=production \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8
LABEL org.opencontainers.image.source=https://github.com/oll4com/spaceapp
LABEL org.opencontainers.image.licenses=MIT
RUN npm install --global --ignore-scripts --no-audit --no-fund "npm@${NPM_VERSION}" \
    && install -d /tmp/npm-security-patches \
    && npm pack --ignore-scripts --no-audit --no-fund --pack-destination /tmp/npm-security-patches \
      brace-expansion@5.0.12 tar@7.5.24 ip-address@10.7.4 undici@6.29.1 postcss-selector-parser@7.1.8 glob@13.0.7 semver@7.8.6 \
    && rm -rf \
      /usr/local/lib/node_modules/npm/node_modules/brace-expansion \
      /usr/local/lib/node_modules/npm/node_modules/tar \
      /usr/local/lib/node_modules/npm/node_modules/ip-address \
      /usr/local/lib/node_modules/npm/node_modules/undici \
      /usr/local/lib/node_modules/npm/node_modules/postcss-selector-parser \
      /usr/local/lib/node_modules/npm/node_modules/glob \
      /usr/local/lib/node_modules/npm/node_modules/semver \
    && install -d \
      /usr/local/lib/node_modules/npm/node_modules/brace-expansion \
      /usr/local/lib/node_modules/npm/node_modules/tar \
      /usr/local/lib/node_modules/npm/node_modules/ip-address \
      /usr/local/lib/node_modules/npm/node_modules/undici \
      /usr/local/lib/node_modules/npm/node_modules/postcss-selector-parser \
      /usr/local/lib/node_modules/npm/node_modules/glob \
      /usr/local/lib/node_modules/npm/node_modules/semver \
    && tar -xzf /tmp/npm-security-patches/brace-expansion-5.0.12.tgz \
      -C /usr/local/lib/node_modules/npm/node_modules/brace-expansion --strip-components=1 \
    && tar -xzf /tmp/npm-security-patches/tar-7.5.24.tgz \
      -C /usr/local/lib/node_modules/npm/node_modules/tar --strip-components=1 \
    && tar -xzf /tmp/npm-security-patches/ip-address-10.7.4.tgz \
      -C /usr/local/lib/node_modules/npm/node_modules/ip-address --strip-components=1 \
    && tar -xzf /tmp/npm-security-patches/undici-6.29.1.tgz \
      -C /usr/local/lib/node_modules/npm/node_modules/undici --strip-components=1 \
    && tar -xzf /tmp/npm-security-patches/postcss-selector-parser-7.1.8.tgz \
      -C /usr/local/lib/node_modules/npm/node_modules/postcss-selector-parser --strip-components=1 \
    && tar -xzf /tmp/npm-security-patches/glob-13.0.7.tgz \
      -C /usr/local/lib/node_modules/npm/node_modules/glob --strip-components=1 \
    && tar -xzf /tmp/npm-security-patches/semver-7.8.6.tgz \
      -C /usr/local/lib/node_modules/npm/node_modules/semver --strip-components=1 \
    && rm -rf /tmp/npm-security-patches \
    && npm cache clean --force \
    && apt-get update \
    && apt-get install -y --no-install-recommends bash ca-certificates curl git gosu liblzma5 postgresql-client procps ripgrep sqlite3 \
    && apt-get upgrade -y \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 spaceapp \
    && useradd --uid 10001 --gid 10001 --create-home --home-dir /var/lib/spaceapp-cli --shell /bin/bash spaceapp
WORKDIR /app
COPY --from=build --chown=spaceapp:spaceapp /app/package.json /app/package-lock.json ./
COPY --from=build --chown=spaceapp:spaceapp /app/node_modules ./node_modules
COPY --from=build --chown=spaceapp:spaceapp /app/apps ./apps
COPY --from=build --chown=spaceapp:spaceapp /app/packages ./packages
COPY --from=build --chown=spaceapp:spaceapp /app/agent-skills ./agent-skills
COPY --from=build --chown=spaceapp:spaceapp /app/LICENSE /app/NOTICE /app/THIRD_PARTY_NOTICES.md ./
COPY --from=build --chown=spaceapp:spaceapp /app/THIRD_PARTY_LICENSES ./THIRD_PARTY_LICENSES
COPY --from=build --chown=spaceapp:spaceapp /app/scripts/reset-owner-password.mjs ./scripts/reset-owner-password.mjs
COPY --from=build --chown=spaceapp:spaceapp /app/scripts/rotate-owner-setup-token.mjs ./scripts/rotate-owner-setup-token.mjs
COPY --from=build --chown=spaceapp:spaceapp /app/scripts/portable-backup.mjs ./scripts/portable-backup.mjs
COPY --from=build --chown=spaceapp:spaceapp /app/scripts/portable-restore.mjs ./scripts/portable-restore.mjs
# The scripts the API runs and agent-bootstrap.ts tells panes to run, with what they load (1.2.0; guard: public-docker-distribution
# "every script agent-bootstrap.ts names is in the image"). /opt/spaceapp/scripts points here in the core and CLI images.
COPY --from=build --chown=spaceapp:spaceapp \
  /app/scripts/cli-render-fixture.mjs /app/scripts/space-android-toolchain-setup.mjs /app/scripts/space-app-studio-build.mjs \
  /app/scripts/space-app-studio-mcp.mjs /app/scripts/space-design-motion.mjs /app/scripts/space-design-render.mjs /app/scripts/space-dots-home-check.mjs /app/scripts/space-engineer-copilot-mcp.mjs \
  /app/scripts/space-exec-helper.mjs \
  /app/scripts/space-nous-step-log.mjs /app/scripts/space-nous-step-log-metrics.mjs /app/scripts/space-nous-step-log-rounds.mjs \
  /app/scripts/space-load-gate.mjs /app/scripts/space-media-capture.mjs /app/scripts/space-monitoring-copilot-mcp.mjs \
  /app/scripts/space-progress.mjs /app/scripts/space-security-copilot-mcp.mjs /app/scripts/space-security-e2b.mjs /app/scripts/space-security-inventory.mjs \
  /app/scripts/space-security-probe.sh /app/scripts/space-security-scanner-setup.mjs /app/scripts/space-site-signins-tools.mjs \
  /app/scripts/space-task.mjs /app/scripts/space-task-triggers.mjs /app/scripts/space-test-resource.mjs /app/scripts/space-video-engine.mjs \
  /app/scripts/space-video-tools-setup.mjs /app/scripts/space-video-worker.py ./scripts/
COPY --from=build --chown=spaceapp:spaceapp /app/scripts/lib/mcp-result.mjs /app/scripts/lib/space-chrome-render.mjs /app/scripts/lib/space-design-checks.mjs \
  /app/scripts/lib/space-settings-category.mjs /app/scripts/lib/stated-ask.mjs ./scripts/lib/
COPY --from=build --chown=spaceapp:spaceapp /app/scripts/design-templates ./scripts/design-templates
COPY --from=build --chown=spaceapp:spaceapp /app/scripts/video-tools ./scripts/video-tools
COPY --from=build --chown=spaceapp:spaceapp /app/scripts/android-toolchain ./scripts/android-toolchain
COPY --from=build --chown=spaceapp:spaceapp /app/deploy/space-harness-pane-env.mjs ./deploy/space-harness-pane-env.mjs
COPY --chown=spaceapp:spaceapp deploy/docker ./deploy/docker
RUN chmod 0755 deploy/docker/core-entrypoint.sh deploy/docker/browser-entrypoint.sh deploy/docker/cli-entrypoint.sh \
    && install -m 0755 deploy/docker/public-cli-wrapper.sh /usr/local/bin/spaceapp-cli-wrapper \
    && for name in codex claude gemini opencode qwen kimi grok deepseek autohand cursor copilot qoder droid; do \
         ln -s /usr/local/bin/spaceapp-cli-wrapper "/usr/local/bin/${name}-vscode-parity"; \
       done

FROM runtime-base AS core
COPY --chown=spaceapp:spaceapp starter-memory /opt/spaceapp/starter-memory
# The API names its scripts under the install root (SPACE_INSTALL_ROOT, /opt/spaceapp): the ones the image carries in /app.
RUN ln -s /app/scripts /opt/spaceapp/scripts
# Python 3.12+ with its sqlite3 module; python3-minimal has no sqlite3 (1.1.7 review). shortcut: since 1.3.0 the Databases SQLite worker
# runs on node:sqlite (apps/api/src/databases/sqlite-worker.mjs), so this layer may go once nothing in the core image runs python3.
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -c 'import sqlite3, sys; assert sys.version_info >= (3, 12)'
RUN install -d -o spaceapp -g spaceapp -m 0700 \
      /var/lib/spaceapp \
      /var/lib/spaceapp/artifacts \
      /var/lib/spaceapp/memory \
      /run/spaceapp-cli
EXPOSE 4911
HEALTHCHECK --interval=15s --timeout=5s --start-period=45s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:4911/readyz').then(async r=>{const body=await r.json();if(!r.ok||body.ok !== true)process.exit(1)}).catch(()=>process.exit(1))"]
ENTRYPOINT ["/app/deploy/docker/core-entrypoint.sh"]

FROM runtime-base AS browser
# Noto, WenQuanYi (Chinese, Japanese, Korean) and emoji fonts: with Liberation alone a page in those scripts shows boxes.
RUN apt-get update \
    && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-color-emoji fonts-noto-core fonts-wqy-zenhei liblzma5 \
    && rm -rf /var/lib/apt/lists/* \
    && install -d -o spaceapp -g spaceapp -m 0700 \
      /var/lib/spaceapp \
      /var/lib/spaceapp/artifacts \
      /run/spaceapp-browser
# This image has no Xvfb: without the switch a browser pane on a Google account asks for a headed Chromium and never opens.
ENV SPACE_BROWSER_CHROME_PATH=/usr/bin/chromium \
    SPACE_BROWSER_SESSIONS_CHROME_PATH=/usr/bin/chromium \
    SPACE_BROWSER_SESSIONS_XVFB_ENABLED=false
ENTRYPOINT ["/app/deploy/docker/browser-entrypoint.sh"]

FROM runtime-base AS cli
COPY --chown=root:root starter-memory/AGENTS.md /etc/AGENTS.md
COPY --chown=root:root starter-memory/installation-guide.md /etc/spaceapp-installation-guide.md
RUN chmod 0644 /etc/AGENTS.md
ARG TARGETARCH
# python3-minimal (about 13 MB): agents often check their work with a short python3 script (pilot F18).
# OpenCode 2 (@opencode/cli): its postinstall links the native binary for the image's platform into its own bin/; the platform
# packages npm leaves beside it (four on x64, about 100 MB of download each) are not used after that.
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3-minimal \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global --no-audit --no-fund @opencode/cli@2.0.32 \
    && rm -rf /usr/local/lib/node_modules/@opencode/cli/node_modules \
    && test -x "$(readlink -f /usr/local/bin/opencode)" \
    && install -d -o spaceapp -g spaceapp -m 0700 /var/lib/spaceapp-cli/vendor \
    && npm cache clean --force \
    && install -d -o spaceapp -g spaceapp -m 0700 \
      /var/lib/spaceapp-cli \
      /var/lib/spaceapp-cli/providers \
      /var/lib/spaceapp-cli/imported-credentials \
      /var/lib/spaceapp/memory \
      /workspaces \
      /run/spaceapp-cli \
    && printf '%s\n' "$TARGETARCH" > /usr/local/share/spaceapp-cli-architecture
# The application's default room project is /opt/spaceapp. CLI sessions run in /etc, as
# /etc/AGENTS.md documents, so that path resolves to /etc in this image. Without it, the
# Getting Started OpenCode pane exits with "chdir(2) failed" before OpenCode starts. /etc/scripts makes the
# /opt/spaceapp/scripts/... commands agent-bootstrap.ts gives panes (space-progress, space-task, ...) resolve to /app/scripts.
RUN ln -s /etc /opt/spaceapp
RUN ln -s /app/scripts /etc/scripts
ENTRYPOINT ["/app/deploy/docker/cli-entrypoint.sh"]
