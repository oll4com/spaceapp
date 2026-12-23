# SpaceApp security model

SpaceApp's security boundary is one trusted owner operating one
self-hosted instance. It does not provide tenant isolation or a SaaS control
plane. The owner may give other people team accounts (off by default, `user
enable`): each user's CLIs run in a CLI container and network of their own, with
their own keys, logins, Space Memory and workspaces; a user sees only their own
rooms and the rooms shared with them (View or Collaborate), and only a pane's
owner types into it, others attach as observers. Users are trusted people the
owner invited, not isolated tenants: the owner administers the host and every
account.

## Trust boundaries

- The owner controls the host, Docker installation, selected workspaces, and
  provider accounts.
- Browser clients are untrusted until the owner setup or session flow
  authenticates them.
- Workspace files and repository content are untrusted input. Adding a
  workspace grants the selected CLI tools access to that path.
- Provider CLIs and their upstream services are independent third parties with
  their own licenses, privacy policies, and credential formats.
- Container images and npm artifacts are software-supply-chain inputs. SpaceApp's
  own images are built, scanned and published by the public release workflow,
  which verifies their SBOM and provenance attestations. From run-spaceapp 1.1.7
  the release then writes each image's digest into the npm package
  (`templates/images.lock.json`, published with npm provenance) and the launcher
  pulls `name:version@sha256:…`, so a moved tag cannot change what an install
  runs; older packages pull by exact version tag. From run-spaceapp 1.1.8 the
  launcher also checks, before it first uses a locked version, that each
  platform image in every pinned index has an SBOM and a provenance statement
  about that exact image from `oll4com/spaceapp`'s release workflow on `main`,
  all read by digest from the pinned index; it records the release run and
  commit in `image-attestations.json` and stops before pulling if a check
  fails (a failed check cannot be bypassed by a proxy setting). It reads
  ghcr.io over HTTPS through `HTTPS_PROXY` / `NO_PROXY` when set, else the
  Docker client's `proxies.default` in `~/.docker/config.json`; when the
  registry cannot be reached it stops and names those settings. On an
  air-gapped or locked-down host, `SPACEAPP_IMAGE_VERIFY=off` skips the check:
  every launcher run then prints a warning, and the version is recorded as
  unverified until a run without it verifies it. Third-party images
  (PostgreSQL, Temporal, codex-lb, headroom) are pinned by digest in the compose
  template. CLIs installed on first use come from per-provider npm lockfiles
  in the CLI image, the Cursor agent from a checksum-pinned archive.
  From run-spaceapp 1.2.0 the release also signs each image's build provenance
  with Sigstore (a GitHub artifact attestation from the release workflow,
  stored beside the image) and verifies it names this repository, the release
  workflow and the release commit. Anyone can check it with
  `gh attestation verify oci://ghcr.io/oll4com/spaceapp-core:<version> --repo oll4com/spaceapp`.
  The launcher still checks the unsigned statements described above.

## Default protections

- The web application binds to `127.0.0.1:4911` unless the owner deliberately
  changes the bind address.
- First launch uses a one-time, hashed, expiring setup token. There is no
  production default password or development login.
- An expired unclaimed setup token can be rotated only through a local,
  fixed-argument container command. The database update is conditional on the
  owner still being unclaimed.
- The launcher configuration contains only non-secret settings.
- OAuth/device credentials remain in per-provider volumes. API keys are read
  from masked standard input and written to restrictive local secret files;
  they are not passed in command arguments, logs, or application database rows.
- Only the CLI service mounts imported provider keys and provider state. The
  application core mounts no provider keys and communicates with CLI runtimes
  through a protected Unix socket. The one exception (1.1.7) is read-only
  access to Codex's session logs, a volume of their own, so the room monitor
  can follow a Codex pane's turns; those logs hold full Codex conversations,
  never the Codex home or its credentials.
- Portable backups intentionally exclude provider API-key files, provider
  login state, registered host workspace contents, and browser profiles.
- Host workspaces are not mounted until the owner runs
  `npx --yes run-spaceapp@latest workspace add`.
- Containers do not receive the Docker socket.
- The CLI container runs with `no-new-privileges`. Where the host allows
  unprivileged user namespaces (Docker Desktop on Windows and macOS, most Linux
  hosts), it also gets Docker's default seccomp profile plus user namespaces
  (`seccomp-cli.json`) and no AppArmor profile, so Codex can sandbox each
  command with bubblewrap; this gives the agent's code more kernel interfaces
  than Docker's defaults. Where the host restricts them (Ubuntu 23.10 and later:
  `kernel.apparmor_restrict_unprivileged_userns=1`) the sandbox could not run,
  so the container keeps Docker's defaults and Codex asks before each command.
- The browser container runs Chromium with its own sandbox. It gets Docker's
  default seccomp profile plus the user-namespace calls Chromium needs (`clone`,
  `setns`, `unshare`; `seccomp-browser.json`) and keeps Docker's own AppArmor
  profile, which allows them even where the host restricts unprivileged user
  namespaces. If the kernel still refuses them, the Browser Host runs Chromium
  with `--no-sandbox` and says so in its health (`browserSandbox` in `/readyz`);
  `doctor` then prints a WARN line. Its memory limit is a quarter of the memory
  Docker's containers share (`docker info`), at most the profile's; the CLI
  container's is half of it. It mounts only its own volumes, browser profiles
  and recordings, never the data volume. On the first start after an upgrade a
  one-shot `browser-data-init` copies an earlier installation's browser
  folders from the data volume into them and marks them copied; the originals
  stay in the data volume. A restore never moves or deletes these volumes: the
  backup's recordings are added, existing ones are kept.
- Telemetry is disabled by default.
- Mutable owner memory is separate from the immutable generic starter memory.

## Explicit Linux host-root mode

`npx --yes run-spaceapp@latest install --access host-root` enables this
mode. It mounts the host `/` at `/host`, read-only in `spaceapp-core` and
read/write in `spaceapp-cli`, and runs CLI sessions as container root. With a
normal rootful Docker Engine, this is equivalent to host-root file access.

This mode can disclose every host credential, overwrite boot and package
configuration, delete user data, or destroy the operating system. Repository
instructions, model output, and provider CLI output remain untrusted even when
the one SpaceApp owner is trusted. There is no per-command approval or
filesystem policy inside this mode.

Host-root is Linux-only, disabled by default, and never selected by a resource
profile. New and migrated installations use `isolated`; omitting `--access`
preserves the existing choice. Run
`npx --yes run-spaceapp@latest install --access isolated` to remove the host
root mount without deleting application data or persistent volumes.

The host-root override does not mount the Docker socket and does not enable
`privileged`, host PID, host network, host IPC, devices, or passwordless
`sudo`. These controls limit additional container authority but do not reduce
the read/write `/host` mount to a sandbox.

## Network exposure

Loopback binding protects only against direct network access. Owners who expose
SpaceApp through a reverse proxy are responsible for TLS, proxy access policy,
firewall rules, updates, backups, and log retention. Self-hosted installations
should not be placed directly on the public Internet.

## Out of scope

- malicious or compromised host administrators;
- isolation between multiple mutually untrusted users;
- arbitrary untrusted plugin execution;
- protection from a provider CLI that is itself compromised;
- credential portability or provider-account recovery;
- availability guarantees or managed disaster recovery.

Report suspected vulnerabilities using the private process in
[`SECURITY.md`](../SECURITY.md).

## The Nous app

This section describes the security design of the Nous Android app's connection to
a self-hosted SpaceApp 1.3. The server side is in this repository
(`apps/api/src/mobile/`, `packages/contracts/src/mobile-noise.ts` and
`mobile-channel.ts`). The app itself is not open source.

The design has had internal reviews only. No outside firm has tested it yet.

### What it protects against

| Risk | Control |
|---|---|
| A proxy or CDN in front of your server reads or changes traffic | A Noise channel inside TLS, with your server's key pinned from the QR code |
| Someone else pairs a phone | A fresh sign-in check, a single-use code, and a hold until you allow the phone |
| A lost phone | Revoke it under Devices; its open connections close and its sessions stop working |
| A phone does more than you meant | Scopes per phone, checked against an explicit list of routes |
| An approval changes after you read it | A signature over the exact content shown, checked by the server |

It does not protect you from an attacker who already controls your server, or
from someone who holds your unlocked phone before you revoke it.

### Pairing

1. You press **Pair a phone** on a computer and confirm it is you again. Agents,
   automation and phones with the Nous app cannot start a pairing. An
   administrator signed in to the SpaceApp Android app can, after the same check.
2. SpaceApp shows a QR code with its public keys and a 128-bit code. The code
   lives for 120 seconds, only in the server's memory, and works once. After
   five failed tries within 15 minutes SpaceApp makes no new code; one already
   shown works until it is used or expires.
3. App and server run `Noise_XXpsk3_25519_ChaChaPoly_BLAKE2s`, keyed with that
   code. The app stops if the server's key is not the one in the QR code.
4. The new phone can only read until you allow it in SpaceApp. If you do not
   allow it within 10 minutes, it is revoked. Reading already covers what the
   app shows, such as your Nous chat and your mail in Mail Copilot, so revoke a
   phone you do not recognise at once. SpaceApp raises a notification for each
   pairing and mails you when a Gmail account is connected. Neither is
   guaranteed to arrive, so check Devices too.

### Every connection after that

The app uses `Noise_IK_25519_ChaChaPoly_BLAKE2s` with the pinned key. A replayed
or stale first message is refused, and any message that fails to decrypt closes
the channel. Keys are renewed every 10,000 messages or every hour, and a
connection lasts at most 24 hours.

A phone you have not used for 90 days expires. You can have 10 paired phones.

### What a phone may do

The server checks each request against `MOBILE_ROUTE_SCOPES`
(`packages/contracts/src/mobile-channel.ts`). A route that is not on the list is
refused.

- `read`: see what the app shows.
- `act`: write to Nous, send a mail you wrote, control a browser pane, set
  alarms and similar actions. Some delete things, such as a media item or an
  alarm. These need no signature, with two exceptions that need `decide` and a
  signature: raising Nous's autonomy and answering a risky request.
- `decide`: answer risky decisions and run the few server actions in the app.

The Vault, pairing and the management of devices are not on the list. A phone
cannot type into a terminal, but `read` includes the screen text of a CLI pane.

### Risky approvals

When Nous asks you to approve a release, a destructive action or something sent
to a third party, the answer needs `decide` and a signature from a P-256 key in
the phone's secure hardware (TEE or StrongBox). The server accepts such a key only with an Android Key Attestation
that shows our app, a locked bootloader and a verified boot, and it checks
Google's list of revoked attestation certificates. A phone without that can
still pair, but it cannot get `decide`.

The signature covers the content you saw and your answer. If the content has
changed, the server refuses it. The app does not ask for a fingerprint for each
approval, so your phone's screen lock matters.

### Your server's keys

**Rotate keys** moves paired phones to new keys when they next connect. The old
keys answer for 30 days; a phone that connects later must pair again.
**Keys exposed** drops the old keys at once and revokes every paired phone.
