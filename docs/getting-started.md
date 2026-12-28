# Getting started

SpaceApp packages its application services and redistributable AI coding CLIs
in Docker. The host needs Node.js only for the small `spaceapp` launcher,
and enough resources for the stack. The launcher installs and starts Docker
automatically when it is missing.

## Requirements

Minimum (the `small` profile):

- 4 CPU cores;
- 8 GB-class system RAM (the launcher requires at least 7 GiB reported by the
  operating system);
- 6.5 GiB free disk for a fresh installation;
- Node.js 20.11 or newer.

The `large` profile, which adds managed browser sessions, requires:

- 8 CPU cores;
- 15 GiB RAM;
- 11 GiB free disk.

## Linux

Install Node.js 20.11 or newer, then run as a normal non-root user:

```bash
npx --yes run-spaceapp@latest install
```

Linux runs the containers directly through the host Docker Engine; SpaceApp
does not create a second guest VM. The launcher runs as the current non-root
user so the installation remains in that user's config directory. If Docker is
missing on Ubuntu, Debian, Fedora, RHEL, or CentOS, the launcher adds Docker's
official repository. On Arch-family systems, including CachyOS, it installs
the native `docker` and `docker-compose` packages through `pacman`. It then
starts the service. Before adding the current user to the `docker` group, it
explains that the group grants root-level privileges, adds the user
automatically, and continues in the same command.

## macOS

Install Node.js 20.11 or newer, then run in Terminal:

```bash
npx --yes run-spaceapp@latest install
```

If Docker is missing, the launcher asks you to review and accept Docker
Desktop's terms, downloads the official architecture-specific DMG, verifies
its code signature, installs it, starts it, and waits until it is ready. Docker
Desktop uses its managed lightweight Linux environment. Apple Silicon uses the
native `linux/arm64` images and Intel Macs use `linux/amd64`.

## Windows 11 — Command Prompt

Enable hardware virtualization and install Node.js 20.11 or newer. Open
**Command Prompt**, or select the **Command Prompt** profile in Windows
Terminal, and run:

```bat
npx --yes run-spaceapp@latest install
```

Do not run the universal command from a PowerShell profile whose execution
policy is `Restricted`: Windows can block npm's `npx.ps1` before SpaceApp gets
a chance to run. Command Prompt invokes npm's `npx.cmd` shim with the same
universal command and needs no execution-policy change.

If Docker is missing, the launcher asks you to review and accept Docker
Desktop's terms, requests a Windows UAC approval when WSL2 or the package
installation requires it, and prefers the official Docker Desktop package
through Windows Package Manager. Windows Package Manager verifies the
installer against its hash-pinned `Docker.DockerDesktop` manifest. If Windows
Package Manager is unavailable or fails, the launcher downloads Docker Desktop
from Docker's official distribution service and verifies its Authenticode
signature before running it. The launcher then starts Docker Desktop and waits
until it is ready. On the first launch, Docker Desktop may show a
**Welcome to Docker** screen before starting the Engine. Select **Skip** in the
top-right (or sign in), accept any remaining Docker prompt, and leave the
terminal open. SpaceApp waits for up to ten minutes and continues automatically
when Docker becomes ready. Windows may request a UAC approval or one restart.
When WSL2 needs the restart, SpaceApp registers a one-time resume and asks
before scheduling it. Save your work, approve the restart, and sign back in;
the installer resumes automatically in Command Prompt without entering the
command again. SpaceApp reuses Docker Desktop's WSL2 Linux environment and does
not install a second full virtual machine.

## Installation profiles

The universal install command defaults to `--profile auto`:

| Profile | Services | CPU | Usable RAM | Fresh free disk |
| --- | --- | --- | --- | --- |
| `small` | core, OpenCode, PostgreSQL | 4 | 7 GiB | 6.5 GiB |
| `medium` | small + Temporal/background integration workers | 4 | 11 GiB | 8 GiB |
| `large` | medium + managed Chromium, larger resource limits | 8 | 15 GiB | 11 GiB |
| `light` | medium + one managed Chromium; limits from Docker's memory (2 GB machines) | 4 | 1.7 GiB | 8 GiB |

Auto chooses the largest of `large`, `medium` and `small` that fits all three
resources, then `light`; when nothing fits it falls back to `light` and reports
the failed checks. It then checks Docker's allocation. Existing installations
preserve their profile during an upgrade; `standard` keeps compatibility
settings for older installs.
Additional providers and companions install only when requested.

```bash
npx --yes run-spaceapp@latest install --profile small
npx --yes run-spaceapp@latest install --profile medium
npx --yes run-spaceapp@latest install --profile large
```

Small limits core and CLI to 2 GiB each and PostgreSQL to 768 MiB. Medium adds
background workflow/integration workers; large adds managed browser automation.
Small disables those background services, including automatic Telegram delivery
and streaming bot workers. Room/pane budgets and UI behavior are unchanged.
Limits are upper bounds, not memory reserved at startup.

## Linux host access

Installation profiles do not control filesystem permissions. Every profile
uses isolated access by default, where only registered workspaces are mounted.

Host-root access is meant for a disposable, trusted single-owner Linux
machine:

```bash
npx --yes run-spaceapp@latest install --access host-root
```

That mode remains one Docker-based SpaceApp build across Linux distributions.
It mounts the host `/` at `/host`, read-only in the core service and read/write
in the CLI service. The CLI service runs its sessions as container root only
in this mode. On a normal rootful Docker Engine, this is equivalent to
host-root file access: an agent can read credentials, change boot or package
files, or destroy the operating system.

The mode does not mount the Docker socket and does not enable `privileged`,
host PID, host network, host IPC, or host device access. Those omissions reduce
the attack surface but do not make a writable host root safe from a malicious
or mistaken CLI command.

Omitting `--access` preserves the current mode. New and migrated installations
default to `isolated`. To remove the host root mount while preserving SpaceApp
data, credentials, workspaces, secrets, and persistent volumes, run:

```bash
npx --yes run-spaceapp@latest install --access isolated
```

Host-root is supported only on Linux; the launcher refuses it on macOS and
Windows.

The `npx` command is the universal one-command installer. To retain a global
launcher for later operations, optionally run `npm install -g run-spaceapp`;
this is not required for the first install.

## Disk usage

Fresh installations use profile-specific free-space checks (6.5/8/11 GiB).
The installer does not preallocate this space.
Upgrades require only missing image layers, a database checkpoint and 0.5 GiB
headroom. Target images already cached need no extra image space. Registry layer
metadata excludes shared layers when available; offline/unknown metadata uses a
conservative estimate. The launcher checks space again after pull and before
cutover. Existing workspaces and volumes are retained in place, never duplicated
or deleted for space. Docker's separate disk capacity is checked when measurable;
an unavailable measurement is reported. Data size and optional companions can
increase the requirement.

On Windows and macOS, the number shown as Docker Desktop's disk limit is a
maximum, not an immediate allocation: the managed sparse virtual disk grows as
data is written. Removing images or volumes releases space inside Docker, but
the host-side sparse file may require Docker Desktop's reclaim/compact action
before its visible file size shrinks.

## What the command does

The universal install command performs
`initialize → prerequisites → doctor → pull → up → readiness → setup status → open`. It creates
non-secret configuration, fresh database/session secrets, and a one-time setup
token; installs Docker from official sources when required; checks CPU, RAM,
free disk, Docker CLI, Compose, and engine readiness; downloads the selected
images; starts the services; waits up to ten minutes for `/readyz`; verifies
first-owner status; and opens `http://127.0.0.1:4911`.

The command is idempotent. Running it again preserves the installation's
long-lived secrets, data, and provider state. While the owner remains
unclaimed, each successful install replaces only the setup token with a fresh
15-minute value after the database accepts it, then prints that value at the
end. Use `--no-open` on headless machines.

The default installation roots are:

| Platform | Default path |
| --- | --- |
| Linux | `$XDG_CONFIG_HOME/spaceapp` or `$HOME/.config/spaceapp` |
| macOS | `$HOME/Library/Application Support/SpaceApp` |
| Windows | `%APPDATA%\SpaceApp-Server` (an installation that is already in `%APPDATA%\SpaceApp` stays there) |

To isolate an installation or clean-room test, set `SPACEAPP_HOME` to an
absolute path before every launcher command.

Before it first uses a SpaceApp version, the launcher checks its images' provenance on ghcr.io. Behind a proxy it
uses `HTTPS_PROXY` and `NO_PROXY`, or else the proxy in `~/.docker/config.json`. On an air-gapped host,
`SPACEAPP_IMAGE_VERIFY=off` skips that check; every launcher command then prints a warning.

## Register a workspace

SpaceApp mounts no host project by default. Register only directories the CLI
tools are allowed to read or modify:

```bash
# Linux
npx --yes run-spaceapp@latest workspace add /home/alice/code/example

# macOS
npx --yes run-spaceapp@latest workspace add /Users/alice/code/example

# Windows PowerShell
npx --yes run-spaceapp@latest workspace add "C:\Users\Alice\code\example"
```

Use `--read-only` when the tools should not modify the directory:

```bash
npx --yes run-spaceapp@latest workspace add /absolute/path/to/reference --read-only
npx --yes run-spaceapp@latest workspace list
npx --yes run-spaceapp@latest workspace remove /absolute/path/to/reference
```

Adding a workspace grants the application CLIs access to that host directory.
Repository files are untrusted input, so review the project and its agent
instructions before allowing tools to operate on it.

`workspace add` and `workspace remove` apply the change to the running
services. Run `npx --yes run-spaceapp@latest up` only if the command says the
services could not pick it up.

On Linux the CLIs run as uid 10001 inside Docker, and a mounted folder keeps its
host owner. When they cannot write to it, `workspace add` prints the command that
gives them access without changing the owner (install the `acl` package if
`setfacl` is missing):

```bash
sudo setfacl -R -m u:10001:rwX -m u:$(id -u):rwX -m d:u:10001:rwX -m d:u:$(id -u):rwX /home/alice/code/example
```

## First browser setup

The install command starts the stack and opens the first-run page. If the
browser was closed or `--no-open` was used, run
`npx --yes run-spaceapp@latest open`. The application binds to
`http://127.0.0.1:4911` by default.

On the first page:

1. copy the one-time setup token printed at the end of the install command and
   paste it into the field with the same name;
2. create the owner email and a password of at least 12 characters;
3. sign in as that owner;
4. connect one CLI provider at a time, **starting with OpenCode** — its
   starter model is the free Big Pickle (`opencode/big-pickle`). On first
   launch SpaceApp checks it with a real tool call and falls back to another
   free model if it fails (see [CLI providers](cli-providers.md)), so no paid
   account or API key is required to get a working agent;
5. create a test room and verify the selected workspace;
6. run `npx --yes run-spaceapp@latest backup` before the first update.

There is no default owner password or production development-login fallback.
The setup claim is single-use.

If the 15-minute token expires before the first owner is claimed, rotate it
locally and use the newly printed value:

```bash
npx --yes run-spaceapp@latest owner rotate-setup-token
```

Rotation is refused after an owner exists.

## Connect providers

Open the CLI provider setup inside SpaceApp and use the provider's official
OAuth, device-code, or login flow. **Connect OpenCode first**: the bundled
OpenCode runtime starts on the free Big Pickle model, or on another free model
that passes the first-launch check, which gives a working agent without a paid
plan or API key. Then continue with the other providers as needed. For
providers that support direct API keys, the launcher also accepts a value from
masked standard input:

```bash
npx --yes run-spaceapp@latest credentials list
npx --yes run-spaceapp@latest provider install claude
npx --yes run-spaceapp@latest credentials set claude
npx --yes run-spaceapp@latest credentials set gemini
```

`credentials set claude` and `credentials set codex` store an Anthropic and an
OpenAI API key; OpenCode uses the same two keys for its Anthropic and OpenAI
models (choose them with `/models`). `credentials set opencode` takes an
OpenCode Zen key only.

Credentials are never accepted as command-line arguments. See
[CLI providers](cli-providers.md) for bundled versus owner-installed versions,
authentication methods, storage boundaries, and the experimental DeepSeek
warning.

## Nous (optional)

From 1.2.0, Nous starts with generic working knowledge, including its name from the Greek Νους (mind). Shared memory belongs to your installation team; personal memory stays personal. Your administrator reviews proposals in Settings → Assistants & AI → Nous → Shared memory, and can edit or retire entries. Daily curation proposes reusable lessons; auto-approval is off by default. New releases refresh the generic seed while preserving your administrator's changes. See [Shared Nous memory](runbooks/nous-shared-memory.md).

Nous is SpaceApp's own agent: you talk to it in the Nous dock, and it works
across your rooms, panes, plans and goals on your behalf. Type
`/goal <what you want>` in its composer to give it a standing goal; it breaks
the goal into plans and panes and keeps working on it until it is done. It
asks you before anything that releases, deletes, spends money or contacts
someone outside SpaceApp.

Nous is **off** until you turn it on:

1. optional but recommended: connect Claude Code under the CLI providers (your
   Claude subscription login, or an Anthropic API key with
   `credentials set claude`); without it, Nous's turns run on the free
   OpenCode Zen model picked above;
2. open the Nous dock and switch on **Work on my behalf**. If Nous cannot run
   yet, the dock says what is missing.

Each Nous turn is a headless Claude Code run in the `spaceapp-cli` container,
on your own Claude account, with only Nous's tools. It runs in any profile,
`small` included, and needs no extra service. Nothing goes to SpaceApp's
servers. Its turns count against your Claude plan like any Claude Code
session, so the defaults are deliberately lean:

- Claude Sonnet 5.5 for every turn (medium effort when you write to it, low
  for its own background turns);
- background turns follow new events with no hourly cap; Low-spend mode "Always on"
  keeps them to at most 6 an hour;
- an active goal gets at most one turn every 15 minutes;
- one helper at a time; no shell, no finished-pane sweeps, no daily review
  and no pane board summaries (a stalled plan still gets one reminder per
  stalled window).

Every one of these is a setting in Settings → Assistants & AI → Nous. Stop ends the current turn
at once, and switching Nous off stops all of its work. Tools that need a
service a self-hosted install does not run (the source repository, the merge
queue, Space Gateway with its web search, the Research Council, the credential
Vault broker) are not offered to it. Without accounts, its file tools read the panes' workspace
volume, and the files it writes for panes are in its `nous` folder there.

See the [Nous guide](nous.md) for goals, the decisions Nous leaves to you,
its allowances and its tools.

## First 5 minutes → Day 2

Three steps that leave you with real work waiting the next morning:

1. **One task on the free model.** In the Getting Started room, give OpenCode
   a small task on its free starter model, for example
   `Explain how this project is laid out`. No paid account or API key needed.
2. **One real repository.** Register a repository you work on (see
   [Register a workspace](#register-a-workspace)), then open a Claude Code,
   Codex or OpenCode pane on it:

   ```bash
   npx --yes run-spaceapp@latest workspace add /path/to/your/repo
   ```

3. **One reason to come back tomorrow.** Switch on **Work on my behalf** in the
   Nous dock and give it an overnight goal, for example
   `/goal Make the test suite of my-repo pass, then push the fix to a new branch`.
   Nous works on it in turns of its own and asks you before the push; in the
   morning the Goals tab shows what it did and what waits for you. For this to
   run while your laptop is closed, install on an always-on server or VPS (see
   [Requirements](#requirements)) and reach it with
   `ssh -N -L 4911:127.0.0.1:4911 you@your-server`.

## Verify the installation

```bash
npx --yes run-spaceapp@latest doctor
npx --yes run-spaceapp@latest status
npx --yes run-spaceapp@latest logs
```

`doctor` checks Node.js, Docker CLI, Docker Compose, Docker Engine, CPU,
memory, and free disk exactly once each. It distinguishes a missing CLI or
Compose plugin from an installed engine that is stopped or inaccessible.
The `small` profile should show core, CLI, and PostgreSQL running; `medium`
adds Temporal, and `large` also adds the browser service. If startup is still
in progress, wait for the health checks and inspect bounded logs.

## Source-checkout test path

A clean-room operator can also build the three images from a verified source
commit with the exact tag expected by the launcher. Replace `<version>` with
`spaceappRuntimeVersion` from `packages/run-spaceapp/package.json`:

```bash
npm ci
docker build --target core --tag ghcr.io/oll4com/spaceapp-core:<version> .
docker build --target browser --tag ghcr.io/oll4com/spaceapp-browser:<version> .
docker build --target cli --tag ghcr.io/oll4com/spaceapp-cli:<version> .
npm install -g ./packages/run-spaceapp
```

Then set a new `SPACEAPP_HOME` and follow `init → doctor → workspace add → up
→ open` so the launcher uses the already-built local tags without a registry
pull. This proves a source build; it does **not** prove the public npm tarball
or GHCR manifests. Follow [Clean-room testing](clean-room-testing.md) for the
complete acceptance checklist.
