# Operations

SpaceApp uses versioned Compose images and persistent Docker volumes. Run
launcher commands as the same host user and with the same `SPACEAPP_HOME` used
during installation.

## Command reference

Every command and option of the launcher, in the order of
`run-spaceapp help`. Run them as `npx --yes run-spaceapp@latest <command>` or,
with the optional global launcher, `spaceapp <command>`. `<command> --help`
works from any directory.

| Command | What it does |
| --- | --- |
| `init` | Create a local installation (config and secrets) without starting it |
| `install` | Install prerequisites, initialize and start; see the options below |
| `install --profile auto\|small\|medium\|large\|light\|standard` | Choose the profile ([installation profiles](getting-started.md#installation-profiles)) |
| `install --access isolated\|host-root` | Choose the [Linux access mode](#linux-access-mode) |
| `install --with-companions` | Also install the optional companion services |
| `install --no-open` | Do not open the browser when the install completes |
| `install --ref <channel>` | Record the referral channel code for the install telemetry; a malformed code is dropped, never an error |
| `reinstall` | Clean reinstallation that keeps data and credentials; takes no arguments |
| `repair [--dry-run]` | Verify and repair configuration and runtime files; `--dry-run` only lists the repairs |
| `up` · `down` · `status` · `logs` | Start, stop, check or read the logs of the Docker application ([routine status and logs](#routine-status-and-logs)) |
| `open` | Open the local web application in the default browser |
| `doctor [--fix]` | Diagnose the host and Docker; `--fix` repairs existing config and runtime |
| `support-bundle [--out <file>]` | Write a diagnostic JSON bundle for support, to `<file>` or a timestamped file |
| `selftest [--json]` | Ask Nous for one test answer that writes nothing to the chat; exits 0 only when it answers |
| `update [version]` | Update the images, to the latest or the named version ([update](#update)) |
| `rollback` | Return to the previously recorded image version ([rollback](#rollback)) |
| `backup` · `restore` | Back up or restore persistent state ([backup](#backup), [restore](#restore)) |
| `factory-reset` | Safety backup, then purge all volumes and data and reset; never use it for an ordinary install problem |
| `workspace add <path> [--read-only]` · `workspace remove <id-or-path>` · `workspace list` | Register, remove or list host folders for the AI CLIs |
| `credentials set <provider>` · `credentials remove <provider>` · `credentials list` | Save a key through masked input, remove it, or list the accepted provider names |
| `user enable` · `user add <user-id> [--memory 2g]` · `user restore <user-id>` · `user remove <user-id>` · `user list` | [Team accounts](#team-accounts); `credentials` and `workspace` take `--user <user-id>` |
| `provider install <provider> [--user <id>]` | Install an optional CLI (codex, gemini, qwen, kimi, grok, claude, deepseek, cursor, copilot) in its persistent volume |
| `owner reset-password` · `owner rotate-setup-token` | [Owner password](#owner-password); replace an expired, unclaimed setup token |
| `uninstall [--purge-data]` | Remove containers and keep data, unless `--purge-data` ([uninstall](#uninstall)) |

| Global option | What it does |
| --- | --- |
| `--plan` | Print the command that would run and exit without changes |
| `--json` | Structured JSON output where supported |
| `--log-file <file>` | Append all execution logs to `<file>` |
| `--local-images` | Use preloaded images only (offline or lab); missing images fail |
| `--non-interactive` | Fail instead of asking for missing input |
| `--answers <json\|path>` | Pre-seed the wizard's answers; automation needs `confirm: true` |
| `--version`, `-v` | Print the launcher version |

## Routine status and logs

```bash
npx --yes run-spaceapp@latest doctor
npx --yes run-spaceapp@latest status
npx --yes run-spaceapp@latest logs
```

`doctor` checks local resources, Docker CLI, Compose, and engine readiness.
`status` reports Compose service state. `logs` returns the current bounded
Compose log tail; inspect it before restarting a failing service.

Stop or start the application without deleting data:

```bash
npx --yes run-spaceapp@latest down
npx --yes run-spaceapp@latest up
```

## Backup

```bash
npx --yes run-spaceapp@latest backup
```

Each backup is stored below the installation's `backups` directory and
contains:

- `database.dump`: PostgreSQL custom-format dump;
- `data.tar.gz`: application data and browser recordings, excluding mutable
  memory and browser profiles;
- `memory.tar.gz`: mutable owner memory;
- `manifest.json`: format metadata, sizes, and SHA-256 checksums;
- `spaceapp-config.json`: the installation settings, including the registered
  workspace list (no secrets);
- `cli-config.tar.gz`: the CLIs' own settings: Claude Code `settings.json` and
  `.claude.json`, Codex `config.toml`, OpenCode `opencode.json` (MCP servers,
  base URLs, models). Login files and API keys are not included.
- `users/<user>-cli-config.tar.gz` and `users/<user>-memory.tar.gz` (team
  accounts only): each user's CLI settings and Space Memory from their own CLI
  container. Their logins and keys are not included.

Backups do **not** contain provider API-key files, OAuth/device login state,
the provider-state Docker volume, registered host workspace contents, browser
profiles, the Google OAuth client (`google-oauth.json`) or the Telegram bot
secrets. A restore keeps the ones already on the host. Store credentials in a password manager and keep independent
backups of the source repositories themselves.

Backup directories and files are owner-restricted. They can still contain
private room/application content and owner memory, so protect them as sensitive
data.

## Restore

```bash
npx --yes run-spaceapp@latest restore [backup-id]
```

The launcher:

1. requires an explicit `RESTORE` confirmation (unattended:
   `--non-interactive --answers '{"confirm":true,"restore":"RESTORE"}'`);
2. restores the backup you name, or without an id the newest one that is not a
   pre-restore backup; the confirmation names it;
3. creates a fresh pre-restore backup, which only `restore <backup-id>` brings
   back (the output names its id);
4. stops the core, CLI, and browser services;
5. validates the selected manifest, checksums, archive paths, and format;
6. replaces application data, memory, and PostgreSQL state (each database is
   restored into an emptied schema, so a backup made by an older SpaceApp also
   restores into a newer installation); browser profiles stay as they are and
   the backup's browser recordings are added to the existing ones;
7. starts the application again;
8. puts the CLI settings of the backup back and lists the backup's workspaces
   that are not registered on this host, with the `workspace add` command for
   each.

If the restore fails before it changed anything, or a database or the file swap fails and every database and file is put
back, the launcher starts SpaceApp again with its data from before the restore and says so. A backup with workflow history
(Temporal) is refused before any change on an installation without Temporal (profile small); install the medium or large
profile first. If putting a database back fails too, SpaceApp stays stopped: the output names each database left at the
backup's state and the command that puts it back, and the pre-restore backup keeps the earlier data.

Restore is destructive to current application data. Make an offline copy of
the installation's `backups` directory before a disaster-recovery exercise.
Provider login state is not restored; reconnect providers when moving to a new
Docker host. On a new host, also enter the Google OAuth client and the Telegram
bot token again. Stored secrets are encrypted with the installation's session
secret, which a new host does not share: database connection passwords report
`CREDENTIAL_UNREADABLE` until you enter them again, and connected accounts ask
you to reconnect.

## Update

The universal install command is also the preferred update command. It resolves
the latest launcher, records the previously installed SpaceApp version, preserves
the existing profile, checks additional space, pulls the matching images, and recreates the
stack without deleting application data, workspaces, credentials, secrets, or
persistent Docker volumes.

Before changing versions, the launcher pauses application writers and verifies
a checkpoint of the database, configuration, and secrets. If startup or
readiness fails after cutover, it stops application writers, retains the current
database and all volumes, and reports `RECOVERY_REQUIRED`. It never automatically
replaces current data with an older checkpoint: the new runtime may already
have accepted owner changes. Run `doctor --fix` to repair the attempted version.
Use an explicit restore only after deciding how to preserve any newer changes.

Before updating:

```bash
npx --yes run-spaceapp@latest backup
npx --yes run-spaceapp@latest doctor
```

Then run the same universal command used for a clean installation:

```bash
npx --yes run-spaceapp@latest install
npx --yes run-spaceapp@latest status
```

An update keeps the installed profile. To change it, pass the profile
explicitly, for example to add the managed browser:

```bash
npx --yes run-spaceapp@latest install --profile large
```

Installing a global launcher with `npm install -g run-spaceapp` remains
optional. The universal examples do not depend on that global installation.

Do not use an important application as the first test of a new release. Run
the update and backup/restore sequence in the dedicated clean-room environment
first.

## Linux access mode

Host-root access is Linux-only and meant for a disposable, trusted
single-owner machine; see the [security model](security-model.md):

```bash
npx --yes run-spaceapp@latest install --access host-root
```

To remove the `/host` mount without deleting SpaceApp state or volumes:

```bash
npx --yes run-spaceapp@latest install --access isolated
```

Installation profiles do not change the access mode.

## Rollback

If the new release fails its health or owner workflow checks:

```bash
npx --yes run-spaceapp@latest rollback
npx --yes run-spaceapp@latest status
```

Rollback returns to the single previously recorded image version, waits for it
to become ready, and exits 1 when it does not. It does not
reverse database or data-format changes by itself. If a release migration is
not backward-compatible, follow that release's notes and restore the
pre-update backup.

## Owner password

```bash
npx --yes run-spaceapp@latest owner reset-password
```

The new password is read from masked input and must be at least 6 characters.
It is sent through standard input to the running core container and is not
placed in the command line.

## Uninstall

Remove containers and the Compose network while keeping configuration, backup
files, secrets, and Docker volumes:

```bash
npx --yes run-spaceapp@latest uninstall
```

The command reports progress and is safe to repeat. It does not remove the
global launcher package. Remove that separately with
`npm uninstall -g run-spaceapp` only after the runtime result is successful.

Remove containers and Docker volumes only after an explicit confirmation:

```bash
npx --yes run-spaceapp@latest uninstall --purge-data
```

`--purge-data` is destructive to application, database, memory, provider
state, and workspace-volume data. It does not delete the host files below
`SPACEAPP_HOME`:

- `secrets/`: provider API keys and generated passwords, in plain text;
- `backups/` and `checkpoints/`: database dumps, and copies of `secrets/` in
  the checkpoints;
- `config.purged.json`, the renamed old `config.json`, and the generated
  Compose files.

A later install of any version in the same folder starts with an empty
database, but uses the saved keys and passwords again.

To erase these files too, delete the folder after the purge. This also deletes
your backups, so copy the ones you need first. For the default folders:

```bash
rm -rf "${XDG_CONFIG_HOME:-$HOME/.config}/spaceapp"          # Linux
rm -rf "$HOME/Library/Application Support/SpaceApp"          # macOS
```

```powershell
Remove-Item -Recurse -Force "$env:APPDATA\SpaceApp-Server"   # Windows
```

On Windows, an installation made by launcher 1.3.1 or older is in `%APPDATA%\SpaceApp`.
The desktop client keeps its data in the same folder, so deleting it also resets the client.

If you set `SPACEAPP_HOME`, delete that folder instead, and first check that it
holds nothing else.

## Team accounts

An owner can give other people their own SpaceApp account. Each user's CLIs run
in a CLI container of their own, with their own keys, logins, Space Memory and
workspaces; the owner's keys and repositories never reach it. Accounts need the
isolated access mode.

```bash
npx --yes run-spaceapp@latest user enable                      # turn accounts on
# invite the person in Settings -> Users; they set a password from the link
npx --yes run-spaceapp@latest user add <user-id> [--memory 2g] # their CLI container
npx --yes run-spaceapp@latest credentials set <provider> --user <user-id>
npx --yes run-spaceapp@latest workspace add <path> --user <user-id>
npx --yes run-spaceapp@latest provider install <provider> --user <user-id>
npx --yes run-spaceapp@latest user list
npx --yes run-spaceapp@latest user remove <user-id>            # volumes are kept
```

`user add` waits until the user's CLI container answers. A user sees only their
own rooms and the rooms shared with them; the owner shares a room from the
Rooms dock (View or Collaborate). A backup keeps each user's CLI settings and
Space Memory. After `restore` on a new installation, run the `user enable`,
`user add` and `workspace add --user` commands it prints, enter the users' keys
again, then `user restore <user-id>` puts each user's settings and memory back.

## Exposure and reverse proxies

The default loopback bind is the supported single-owner posture. If an owner
changes the bind address or adds a reverse proxy, they are responsible for TLS,
access policy, trusted proxy configuration, firewall rules, updates, backup
retention, and log retention. Do not bind an instance directly to an untrusted
network.

## Optional modules

Modules beyond the coding workspace run only when enabled: `games`,
`job-copilot`, `mail-copilot`, `marketing-copilot`, `freelance-copilot`,
`design`, `app-studio`, `video`, `security-copilot`, `monitoring-copilot`,
`engineer-copilot`, `mail-campaigns`, `channels` (Slack and Teams),
`telegram`, `waitlist` and `desktop-updates` (the order of `optionalModuleIds`
in `apps/api/src/config.ts`). Installations created with
1.1.5 or later start with none of them (`"optionalModules": "none"` in the
launcher's `config.json`); an installation upgraded from an earlier version has
no such field and keeps all of them. While the field is `none`, an administrator
turns modules on and off in Settings → Maintenance → Modules; SpaceApp restarts
itself and keeps the choice. To fix the set in the file instead, which locks
those switches, edit the field (`all` or a comma-separated list such as
`job-copilot,games`) and run:

```bash
npx --yes run-spaceapp@latest repair
```

A module that is off registers no routes, starts no background work and is
hidden in the web app.

## Make app

The SpaceApp app in Make calls `/api/make/v1/*` with a key. To turn it on, put
the files in `<home>/secrets/make` (the launcher creates the folder, owner-only)
and restart the core with `npx --yes run-spaceapp@latest repair`:

- `space-make-app.key`: the key Make sends, at least 32 characters. Without it
  every Make route answers 404.
- `space-make-app.ips` (optional): the addresses allowed to use the key, one per
  line, such as Make's published IPs for your zone. Behind a reverse proxy the
  API must see the caller's real address, or every call is refused.
- `space-make-webhook.secret` and `space-make-webhook-{jobs,programs,push}.url`
  (optional): where SpaceApp sends its signed events.

Only the core mounts this folder, read-only; its entrypoint copies the
`space-make-*` files for the API's user on each start. A file you remove goes at
the next restart. The Make routes must be reachable from Make's servers, which a
loopback-only install is not.
