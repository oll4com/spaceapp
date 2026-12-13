# Contributing to SpaceApp

Advanced API settings are documented in the [configuration reference](docs/configuration-reference.md).

Use a checkout you own. Do not run development tests against an installed
operator instance or reuse its credentials, browser profiles, sockets or data.

## Development prerequisites

The monorepo requires Node **>=26.13 <27**, as declared in the root
`package.json`, and npm. Linux is the reference development environment;
Windows contributors can use WSL. Building `node-pty` may require Python 3,
Make and a C++ compiler if a compatible prebuilt binary is unavailable.

The `run-spaceapp` installer is a separate package with its own host Node
requirement. Installing the application and developing this monorepo have
different prerequisites; consult the selected installer's `engines` field.

From the repository root, install the locked dependencies:

```sh
ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci
```

Skipping the Electron download is suitable for core development. Desktop
packaging requires its normal toolchain and separate platform acceptance.
Dependency installation may use the network; the smoke command below does not
need a provider account, API key, Docker, PostgreSQL or Temporal.

## First executed task, without a provider

```sh
npm run smoke:offline
```

This builds the CLI host and runs an explicitly **simulated runtime** through
the real Unix socket protocol and a real PTY child. It submits two arithmetic
tasks, checks their results, reconnects without replacing the process, and
resubmits an input key to verify duplicate suppression within that host's
retained session. The child receives an allowlisted environment. Its process,
socket and temporary directory are removed before success is reported.

Success is a JSON record with `mode: "SIMULATED_RUNTIME"`, `passed: true` and
`cleaned: true`. A wrong answer or early child exit fails the command. This is
a contributor transport/acceptance check, not evidence of AI quality, provider
authentication, native task resume, browser behavior or crash durability.

Unix socket paths are short. If your inherited `TMPDIR` is deeply nested,
select a short temporary directory you own and set `TMPDIR` for the command.
On Windows run this particular smoke check inside WSL or a Linux development
container. It does not certify the Windows/macOS installer.

## Run it locally

This is a development setup, not an install (use `run-spaceapp` for that).
Start each part in its own terminal from the repository root:

```sh
npm run dev:api   # API on http://127.0.0.1:4910 (SPACE_API_PORT), dev login on
npm run dev:web   # web app on http://localhost:4911 (SPACE_WEB_PORT), proxies /api to 4910
npm run dev:worker  # optional: background worker, needs Temporal
```

The API keeps its data in an in-memory store by default
(`SPACE_RUNTIME_STORE=memory`), so it is lost on restart. To use PostgreSQL,
set `SPACE_RUNTIME_STORE=postgres` and `SPACE_DATABASE_URL` (the migration
script also accepts `DATABASE_URL`), then apply the migrations once before
starting the API:

```sh
SPACE_DATABASE_URL=postgres://user:pass@127.0.0.1:5432/space npm run db:migrate
```

## Make and verify a small change

Work on a branch, not on `main`, so the change can become a pull request:

```sh
git switch -c my-change
```

For example, change the synthetic task's result handling in
`scripts/fixtures/offline-cli.mjs`, then run:

```sh
npm run test:contributor
npm run check
```

The contributor regression tests reject incorrect task output and early process
exit, and check cleanup after both. Restore the intended behavior before
submitting a change. Use the tests for the affected workspace as well; the
offline smoke is not a substitute for them.

## Tests for new functionality

Major new functionality must come with automated tests in the affected
workspace's test suite (for example `apps/api/tests`, `apps/web/tests` or the
package's own tests), added in the same pull request. A change that alters
behaviour updates the tests that cover it. Pull requests without them are not
merged until the tests are added.

## Checks before a commit

After `npm ci`, these commands work in this order, also on a fresh clone:

```sh
npm run lint
npm run check
npm test
npm run build
npm run hygiene:preflight
```

Pull request CI runs `npm run lint`, `npm run test:public` (the public suite
of `npm test`), `npm run check` and `npm run build`.

`npm run check` runs the dependency boundary check, builds the internal
`@space/*` packages in dependency order and then type-checks the apps, so it
does not need an earlier `npm run build`. `npm test` builds the internal
packages and runs the test suites in this checkout. `npm run build` also builds
the API, worker and web app. Run `npm run hygiene:preflight` before every
commit: it fails on untracked files and on staged runtime, secret, dependency,
generated or report paths. Commit from your branch; older releases of this
check also refuse to run on `main`.

### Test prerequisites

- Node from `.nvmrc` (`nvm use`).
- `ripgrep` (`rg`) and `ffmpeg` on `PATH`: the file search tests run the real
  `rg` and the Nous attachment tests make media with `ffmpeg`.
- Optional: Docker with the pinned `pgvector/pgvector` image from
  `packages/run-spaceapp/templates/compose.yml` pulled locally. The
  `*-postgres` tests start it with `--pull=never` and skip without it.

Opt-in database and authenticated provider proofs require separate isolated
fixtures; skipped proofs are not passing evidence.

In the maintainers' source repository, `npm run check:claims` compares the
version, licence, Node requirement, runtime list and key constants stated in
the README and `docs/` with the code, and rejects unqualified latency or
isolation claims; maintainers run it when a change touches any of them. Current
results and known failures are indexed there in `docs/quality/README.md`, and
its `AGENTS.md` describes the guidance to read before changing session
attachment, room retention, control, readiness, polling or deployment.

Keep changes reviewable and include the exact commands and limitations of your
verification. Never include credentials, private transcripts or local runtime
state in a contribution.

## License of contributions

SpaceApp is licensed under the [MIT License](LICENSE). Contributions are
accepted under the same license (inbound = outbound): by submitting a
contribution you license it to everyone under the MIT License. You keep the
copyright of your contribution.

Every commit must carry a `Signed-off-by:` line with your real name and email,
which certifies the [Developer Certificate of Origin 1.1](https://developercertificate.org/):
that you wrote the contribution or have the right to submit it under the MIT
License. `git commit -s` adds the line. There is no separate contributor
license agreement.

## Reviews

Pull requests are reviewed and merged by the maintainers of the public repository, members of the
[oll4com](https://github.com/oll4com) GitHub organization. A merged pull request stays in every later release with its author.

Contributions are voluntary and unpaid; the bounty programme has ended.
