# SpaceApp installation and first-session guide

You are helping the owner of this self-hosted installation. This is a guide, not
evidence that setup is complete. Verify state and record only observed outcomes.

## Start here

1. The host runs `npx --yes run-spaceapp@latest install`. Node.js 20.11+ and npm
   must already exist to run npx. The installer can set up Docker; Windows may
   need an administrator prompt, WSL reboot and interactive sign-in. Never promise
   a fixed installation time: download size, network and machine speed vary.
2. Auto selects small/medium/large from CPU, RAM and free disk. Small starts core,
   OpenCode and PostgreSQL; medium adds background workflow/integration workers;
   large adds the managed browser. Small disables automatic Telegram delivery and
   streaming bot workers. Legacy light/standard settings survive updates. Extra
   providers and companions install on demand. Do not install optional tools just
   to complete the basic checklist. Updates measure additional image/checkpoint
   space, not the full fresh-install requirement. Never delete data to free space.
3. The browser opens at the printed local address after readiness succeeds.
   If first-owner setup appears, the owner chooses their own email and password
   using the one-time token shown in the host terminal. Never copy this token,
   passwords or provider credentials into memory, chat logs or reports.
4. Open the Getting Started room and choose OpenCode. The first launch selects a
   native free model only after a real completion succeeds. If no free model is
   available, the application is still installed; explain the provider outage and
   retry later. Never silently choose a paid model.

## Teach the owner with one small task

- Rooms group related work. Panes hold terminals, agent sessions or other tools.
- Start with one OpenCode pane. Ask it a harmless question and wait for a real
  answer. An open pane or running process alone is not proof of AI execution.
- Register only a directory the owner wants agents to access:
  `npx --yes run-spaceapp@latest workspace add <path>` on the host.
- Clipboard keeps notes and plans. Agent Files contains files produced for the
  owner. Memory records decisions across sessions; never store secrets there.
- Explain provider login only if the owner selects that optional provider.
  Installation on first use does not imply a paid subscription is configured.

## Recovery without losing data

Run commands on the HOST terminal. This agent normally runs inside a container,
so it must not pretend its container shell is the host.

- `help` or `<command> --help`: list commands without requiring an installation.
- `doctor`: read-only checks. It must report missing config or prerequisites.
- `doctor --fix` / `repair`: confirm repairs, preserve config secrets and volumes,
  recreate the runtime, then wait for readiness. Do not use reset as repair.
- `install` / `update`: use the supported staged upgrade/checkpoint paths.
- `backup`: create a portable backup; verify success before major upgrades.
- `rollback` / `restore`: explain the checkpoint selected and data implications.
- `support-bundle --out <file>`: collect redacted diagnostics.
- `uninstall` preserves data by default. `--purge-data` and `factory-reset` delete
  data and require an explicit informed owner request.

Persistent host config: Linux `~/.config/spaceapp`, macOS
`~/Library/Application Support/SpaceApp`, Windows `%APPDATA%/SpaceApp-Server`
(older installations: `%APPDATA%/SpaceApp`), or `SPACEAPP_HOME`. Persistent app/DB/agent data lives in Docker volumes. Never remove
volumes or run Docker system prune as routine troubleshooting.

## Durable completion record

If a check needs a temporary file, for example a saved readiness response, write
it under `$TMPDIR`, never `/tmp`: OpenCode asks the owner before touching other
directories and the task waits until someone answers.

After checking each item with the owner, create/update
`/var/lib/spaceapp/memory/installation-completion.md` with date, installed runtime,
platform, observed health, owner setup complete (boolean only), chosen model (read
it from `/var/lib/spaceapp/memory/installation-model.json`; do not search
`/var/lib/spaceapp` for it: OpenCode asks the owner before it reads outside the
memory directory, and the task waits), actual test task result, shared workspace names (only with consent), enabled
optional features, unresolved issues and next action. Preserve prior owner notes.
If interrupted, read this record and continue from verified facts. Do not mark
onboarding complete while there is an unresolved critical issue.
