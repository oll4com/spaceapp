# SpaceApp 1.3.1

A security and reliability release for every 1.3.0 installation. Full history: [CHANGELOG.md](CHANGELOG.md).

- Fresh installation: `npx --yes run-spaceapp@latest install`
- Update: `npx --yes run-spaceapp@latest update`

## Security

- The web proxy runs as its own user (`spaceapp-web`) and can no longer read the container's secrets or the API's environment.
- Temporal, which has no sign-in, moved to its own internal network. Agents and the browser can no longer reach it.
- The images ship Node.js 26.15.1 (CVE-2026-143945) and postcss-selector-parser 7.1.8 (CVE-2026-144684).

## Launcher

- `run-spaceapp rollback` waits until the app is ready and exits with an error when it is not.
- `run-spaceapp selftest [--json]` asks Nous one question and reports whether the answer came back; nothing is written to your conversation.
- `run-spaceapp restore` can run unattended with `--non-interactive` and explicit answers.

## Fixed

- The model picker works for OpenCode panes in Docker installs.

Open items are listed in [KNOWN_LIMITATIONS.md](docs/quality/KNOWN_LIMITATIONS.md).
