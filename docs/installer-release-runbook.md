# Installer release: one candidate, measured results

This runbook is for an agent maintaining the public launcher. Do not improvise a
publish sequence or replace a failed test with `--plan`, `--help`, SSH status or
an already-running old app. Never reset a checkout to discard uncommitted work.
All commits go directly to main. The live host and public installer are separate.

## Prepare

1. Confirm source and public checkout are on main and preserve unrelated changes.
2. Run the configured setup-sync engine without publication. It exports a pinned
   source commit, sanitizes private identifiers, preserves launcher/container
   overlays and updates the launcher/runtime version together. Native client
   binaries and download archives do not belong in the server Docker build.
3. Stop on an unreviewed binary or private identifier. Review the actual content
   and update the exporter policy explicitly; never bypass the sanitizer.
4. Run launcher tests, export tests, distribution contracts and the full build.
   Include required build scripts/demo sources. Preserve the source license;
   a sync is not permission to relicense new code.
5. Review the complete candidate and commit it on main. Generate a new version
   whenever creating a different build for review. Do not retag an old image.

## Test the exact candidate

From run-spaceapp 1.2.0, refresh the shared Nous memory seed for **every** version before candidate acceptance. Export only screened ACTIVE generic entries from the release host, review the entire diff, stamp the exact runtime version and run `node --experimental-strip-types scripts/space-shared-memory-seed.mjs verify --version <version>`. Follow [Shared Nous memory](runbooks/nous-shared-memory.md). The release-readiness CLI rejects a missing, private or stale seed.

Sync the matching core implementation into this public Nous branch before testing: its startup imports the contracts seed and merges new keys while preserving admin edits, retirements and deletions. Prove a fresh install and an upgrade with all three admin choices in the lab. The core image already copies the complete contracts package, including the versioned JSON. Never put the release host's personal memory into setup.

Build and load the candidate images into each runner before publication. Pass
`--local-images` to the launcher to require those images without downloading
registry versions; a missing image must fail. For the lab driver, set
`SPACEAPP_DEVTEST_LOCAL_IMAGES=1`.

Use the configured dedicated lab runners. Never run reset tests on a real user's
machine. Record source digest, package SHA256, image digests, actual exit codes,
start/end times and retained evidence. Keep secrets out of reports.

- Fresh install: no previous SpaceApp config; real installer execution; readiness,
  correct images; owner setup and automatic browser opening observed.
- Upgrade: create an owned database marker, workspace record and persistent file;
  compare before/after including secret hashes; verify the target image versions.
- Repair and doctor: diagnose failure, repair without deleting volumes, wait for
  readiness. Confirm help works before config/Docker exists.
- Stopped Docker: stop the dedicated lab engine, prove `docker info` fails, run
  install, then prove engine/app readiness and preserved data. Windows requires a
  real graphical sign-in: SSH process lifetime is not desktop acceptance.
- First agent: native OpenCode catalog with explicit zero prices, submitted task,
  native task/session id and completed response. A pane opening is insufficient.
- Linux, Windows and macOS must each have real evidence. Missing runners are
  UNTESTED, never PASS. ARM64 image build validation is separate from host UX.
- Profiles: execute small, medium and large transitions on each dedicated runner;
  verify readiness, expected services/resource limits, and preserved secrets,
  database marker and workspace. Exercise auto selection with bounded resource
  tests. Low-disk upgrade checks must distinguish cached and missing images,
  checkpoint size, and space lost after pull; unit simulations are labeled as such.

Create `release/acceptance.json` (schema 1) with `candidateDigest` from
`candidateDigest()` in `scripts/release-evidence.mjs`, launcher/runtime versions,
UTC `createdAt`, and `checks` per platform/scenario. Each check carries `pass`,
`executed`, `exitCode`, `ready`, and a retained `artifactSha256`. Upgrade/repair/
stopped-Docker also require `dataPreserved`; stopped-Docker requires
`dockerInitiallyStopped`; first-agent requires `nativeTaskId`, `responseObserved`,
`uiOpened` and `freeModel`; Windows also requires `interactiveDesktop`.
The profiles scenario also requires `profilesObserved` containing all three
sizes and `dataPreserved`. A new installer profile cannot ship using old evidence.

The digest excludes only acceptance.json, so committing evidence does not change
the candidate identity. A code, dependency, workflow, Dockerfile or version change
invalidates previous evidence. Evidence older than seven days is rejected.

## Publish

Run `node scripts/publish-prepared.mjs` for the final gate. After it succeeds,
`node scripts/publish-prepared.mjs --publish` pushes main and dispatches the
existing release workflow. It never changes source or versions after testing.
The workflow repeats the evidence gate before source/container publication.
Keep the existing environment review, signing/provenance and vulnerability gates.
Only a fully accepted published `next` package may be promoted to `latest` using
the maintainer's npm session. Before that, install the published `next` package on
each lab platform (it pulls the shipped image bytes and verifies their provenance)
and, with SpaceApp running there, save `docker inspect $(docker ps -q)` as that
platform's running-image evidence. Then run `node scripts/shipped-image-evidence.mjs
--lock <its templates/images.lock.json> linux=<install>/image-attestations.json
windows=... macos=... --running linux=<inspect.json> --running windows=... --running
macos=...`; promote only when it passes. The attestation record is written before the
images are pulled, so it alone proves no install; every platform needs both. Do not bypass npm 2FA or protected environment review.

`install.sh` and `install.ps1` (served at https://spaceapp.dev/install.sh and /install.ps1) install only the launcher the signed launcher manifest names
(on Windows a missing Node.js comes from winget, on macOS from nodejs.org). The
release workflow's `publish-npm` job signs it for the published tarball with the `LAUNCHER_MANIFEST_KEY` secret of the
`npm` environment (public half: `PUBKEY` in `install.sh` and `$PubKey` in `install.ps1`; private half also in the operator's Vault) and uploads the
`launcher-manifest-<version>` artifact. After `latest` moves, attach its `launcher-manifest.txt` and `.sig` to the GitHub
Latest Release; until then both keep installing the previous launcher. Once it is attached, raise `MIN_LAUNCHER_VERSION` in
`install.sh` and `$MinLauncherVersion` in `install.ps1` (and their site copies) to the new version, so a replayed older signed manifest cannot install a vulnerable launcher. By hand:
`node scripts/launcher-manifest.mjs --key <release-key.pem> --out <dir> launcher run-spaceapp <version> <npm tarball>
node linux-x64 <node version> <node-v...-linux-x64.tar.gz> node linux-arm64 <node version> <node-v...-linux-arm64.tar.gz>`
(the Node.js tarballs checked against nodejs.org's signed SHASUMS256). Both fail closed on a missing or bad
signature or any hash mismatch.

Publish the final redacted report to the user's Agent Files dock and retain exact
artifact IDs. Mark the existing task PLAN complete only after all required work
is complete. If a runner or external gate is missing, record what is proven and
what remains blocked; never claim all-platform completion.

For 1.2.0 and later, release readiness also requires the exported shared-memory importer, repository, migration and Nous wiring. Packaging the seed without exporting the approved core cannot pass acceptance.
