import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import test from "node:test";
import { run as launch, readSecret } from "../src/cli.mjs";
import {
  applyConfigRepairs,
  initializeInstallation,
  loadConfig,
  planConfigRepairs,
  SPACEAPP_UPGRADE_POLICY,
  upgradePath
} from "../src/index.mjs";

// The real probe listens on this machine's 4911, so test files running at the same time saw each other as "another program".
const run = (argv, options) => launch(argv, { portFree: async () => true, ...options });

const launcherManifest = JSON.parse(
  await readFile(new URL("../package.json", import.meta.url), "utf8")
);
const CURRENT_VERSION = launcherManifest.version;
const RUNTIME_VERSION = launcherManifest.spaceappRuntimeVersion;

function capture() {
  let value = "";
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      value += chunk.toString();
      callback();
    }
  });
  return { stream, value: () => value };
}

function ttyStdin(...answers) {
  let index = 0;
  return {
    isTTY: true,
    setRawMode() {},
    resume() {},
    pause() {},
    setEncoding() {},
    [Symbol.asyncIterator]() {
      return {
        async next() {
          if (index >= answers.length) {
            return { done: true };
          }
          const answer = answers[index];
          index += 1;
          return { done: false, value: `${answer}\n` };
        },
        async return() {
          return { done: true };
        }
      };
    }
  };
}

const eightGigabyteClassLinuxGuest = Object.freeze({
  cpuCount: 4,
  totalMemoryBytes: 8_325_902_336,
  freeDiskBytes: 15 * 1024 ** 3
});

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" }
  });
}

async function real015Schema3Config(root, overrides = {}) {
  await writeFile(join(root, "config.json"), `${JSON.stringify({
    schemaVersion: 3,
    version: "0.1.15",
    previousVersion: "0.1.14",
    bindHost: "127.0.0.1",
    port: 4911,
    telemetry: false,
    profile: "light",
    accessMode: "isolated",
    workspaces: [],
    ...overrides
  }, null, 2)}\n`);
}

test("schema 3 configs from real 0.1.15 installs migrate to schema 4 with companionsEnabled defaulting to false", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-migration-schema3-"));
  await real015Schema3Config(root);

  const config = await loadConfig(root);
  assert.equal(config.schemaVersion, 4);
  assert.equal(config.companionsEnabled, false);
  assert.equal(config.version, "0.1.15");
  assert.equal(config.accessMode, "isolated");
  assert.equal(config.profile, "light");
  assert.deepEqual(config.workspaces, []);
});

test("planConfigRepairs reports the exact repair for schema 3 companionsEnabled states", async () => {
  const missing = { schemaVersion: 3, version: "0.1.15", previousVersion: null, bindHost: "127.0.0.1", port: 4911, telemetry: false, profile: "light", accessMode: "isolated", workspaces: [] };
  assert.deepEqual(
    planConfigRepairs(missing).actions.map((action) => action.type),
    ["default-companions"]
  );

  const stringTrue = { ...missing, companionsEnabled: "true" };
  const convert = planConfigRepairs(stringTrue);
  assert.equal(convert.actions[0].type, "convert-companions-string");
  assert.equal(convert.actions[0].value, "true");
  const repaired = applyConfigRepairs(stringTrue);
  assert.equal(repaired.companionsEnabled, true);
  assert.equal(repaired.schemaVersion, 4);

  const stringFalse = { ...missing, companionsEnabled: "false" };
  assert.equal(applyConfigRepairs(stringFalse).companionsEnabled, false);

  const corrupt = { ...missing, companionsEnabled: 42 };
  assert.equal(planConfigRepairs(corrupt).actions[0].type, "reject-companions");
  assert.throws(() => applyConfigRepairs(corrupt), /cannot be repaired automatically/i);
});

test("schema 3 string companionsEnabled fails closed on plain load and is repaired only through the approved path", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-migration-string-"));
  await real015Schema3Config(root, { companionsEnabled: "true" });

  await assert.rejects(() => loadConfig(root), /companionsEnabled must be boolean/);
  const raw = JSON.parse(await readFile(join(root, "config.json"), "utf8"));
  const repaired = applyConfigRepairs(raw);
  assert.equal(repaired.companionsEnabled, true);
});

test("upgradePath classifies fresh, same, update, downgrade, unsupported, and unknown versions", () => {
  assert.equal(upgradePath(null, "0.1.25"), "fresh");
  assert.equal(upgradePath("0.1.25", "0.1.25"), "same");
  assert.equal(upgradePath("0.1.15", "0.1.25"), "update");
  assert.equal(upgradePath("0.1.25", "0.1.6"), "downgrade");
  assert.equal(upgradePath("0.1.9", "0.1.25"), "unsupported");
  assert.equal(upgradePath("not-a-version", "0.1.25"), "unknown");
  assert.equal(
    SPACEAPP_UPGRADE_POLICY.minSupportedSourceVersion,
    "0.1.10"
  );
});

test("fresh install cancelled at final confirmation creates no installation state", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-wizard-cancel-"));
  const stdout = capture();
  const stderr = capture();
  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin("", "", "", "", "", "n"),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => ({ code: 0, reexecuted: false }),
    prepareDockerPath: async () => null,
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  }), 0);
  assert.match(stdout.value(), /Cancelled\. No changes were made/);
  await assert.rejects(() => readFile(join(root, "config.json"), "utf8"));
});

test("install and update refuse changes without a TTY unless an approved Windows continuation exists", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-wizard-no-tty-"));
  const stderr = capture();
  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: capture().stream,
    stderr: stderr.stream,
    stdin: Readable.from([]),
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  }), 1);
  assert.match(stderr.value(), /interactive terminal \(TTY\)/i);
  await assert.rejects(() => readFile(join(root, "config.json"), "utf8"));

  await initializeInstallation(root, { version: "0.1.14", profile: "light" });
  const updateStderr = capture();
  assert.equal(await run(["update"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: capture().stream,
    stderr: updateStderr.stream,
    stdin: Readable.from([]),
    prepareDockerPath: async () => null,
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  }), 1);
  assert.match(updateStderr.value(), /interactive terminal \(TTY\)/i);
});

test("an approved Windows RunOnce continuation runs the install unattended and is consumed once", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-wizard-runonce-"));
  const username = process.env.USER || userInfo().username;
  const createdAt = Date.now();
  await mkdir(join(root, "var"), { recursive: true });
  await writeFile(join(root, "var", "runonce-continuation.json"), `${JSON.stringify({
    user: username,
    installRoot: root,
    targetVersion: RUNTIME_VERSION,
    nonce: "n".repeat(40),
    createdAt,
    expiresAt: createdAt + 24 * 60 * 60 * 1_000,
    actions: { profile: "auto", accessMode: "isolated", companionsEnabled: false, telemetry: false, noOpen: true }
  }, null, 2)}\n`, { mode: 0o600 });

  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root, SPACEAPP_FROM_RESUME: "1" },
    platform: "win32",
    stdout: capture().stream,
    stderr: capture().stream,
    stdin: Readable.from([]),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => ({ code: 0, reexecuted: false }),
    prepareDockerPath: async () => null,
    request: async (url) => url.endsWith("/readyz")
      ? jsonResponse({ ok: true })
      : jsonResponse({ setupRequired: false, expiresAt: null }),
    sleep: async () => {},
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  }), 0);

  assert.equal(
    (JSON.parse(await readFile(join(root, "config.json"), "utf8"))).version,
    RUNTIME_VERSION
  );
  await assert.rejects(() => readFile(join(root, "var", "runonce-continuation.json"), "utf8"));
});

test("a manual install ignores and removes a valid continuation a failed install left (W5)", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-wizard-runonce-manual-"));
  const username = process.env.USER || userInfo().username;
  const createdAt = Date.now();
  await mkdir(join(root, "var"), { recursive: true });
  await writeFile(join(root, "var", "runonce-continuation.json"), `${JSON.stringify({
    user: username, installRoot: root, targetVersion: RUNTIME_VERSION, nonce: "n".repeat(40), createdAt,
    expiresAt: createdAt + 24 * 60 * 60 * 1_000,
    actions: { profile: "medium", accessMode: "isolated", companionsEnabled: false, telemetry: false, noOpen: true }
  }, null, 2)}\n`, { mode: 0o600 });

  const stderr = capture();
  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "win32",
    stdout: capture().stream,
    stderr: stderr.stream,
    stdin: Readable.from([]),
    execute: async () => 0
  }), 1);
  assert.match(stderr.value(), /interactive terminal \(TTY\)/i);
  await assert.rejects(() => readFile(join(root, "var", "runonce-continuation.json"), "utf8"));
});

test("an expired or foreign RunOnce continuation is discarded and the TTY gate applies", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-wizard-runonce-expired-"));
  const username = process.env.USER || userInfo().username;
  const createdAt = Date.now() - 48 * 60 * 60 * 1_000;
  await mkdir(join(root, "var"), { recursive: true });
  await writeFile(join(root, "var", "runonce-continuation.json"), `${JSON.stringify({
    user: username,
    installRoot: root,
    targetVersion: RUNTIME_VERSION,
    nonce: "n".repeat(40),
    createdAt,
    expiresAt: createdAt + 24 * 60 * 60 * 1_000,
    actions: [{ profile: "auto" }]
  }, null, 2)}\n`, { mode: 0o600 });

  const stderr = capture();
  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "win32",
    stdout: capture().stream,
    stderr: stderr.stream,
    stdin: Readable.from([]),
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  }), 1);
  assert.match(stderr.value(), /interactive terminal \(TTY\)/i);
  await assert.rejects(() => readFile(join(root, "var", "runonce-continuation.json"), "utf8"));
});

test("same-version install offers doctor, repair, and cancel without changing state on cancel", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-wizard-same-"));
  await initializeInstallation(root, { version: RUNTIME_VERSION, profile: "light" });
  const before = await readFile(join(root, "config.json"), "utf8");
  const stdout = capture();
  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: capture().stream,
    stdin: ttyStdin("3"),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    prepareDockerPath: async () => null,
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  }), 0);
  assert.match(stdout.value(), /already installed/i);
  assert.match(stdout.value(), /Cancelled\. No changes were made/);
  assert.equal(await readFile(join(root, "config.json"), "utf8"), before);
});

test("a downgrade update requires the typed DOWNGRADE confirmation", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-wizard-downgrade-"));
  await initializeInstallation(root, { version: RUNTIME_VERSION, profile: "light" });
  const before = await readFile(join(root, "config.json"), "utf8");
  const stdout = capture();
  const stderr = capture();
  assert.equal(await run(["update", "0.1.6"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin("CANCEL"),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    prepareDockerPath: async () => null,
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  }), 0);
  assert.match(stderr.value(), /OLDER than the installed/i);
  assert.match(stdout.value(), /Cancelled\. No changes were made/);
  assert.equal(await readFile(join(root, "config.json"), "utf8"), before);
});

test("update retains a verified checkpoint and current database when runtime start partially fails", async () => {
  const failingRoot = await mkdtemp(join(tmpdir(), "spaceapp-checkpoint-failure-"));
  await initializeInstallation(failingRoot, { version: "0.1.14", profile: "light" });
  const before = await readFile(join(failingRoot, "config.json"), "utf8");
  const stdout = capture();
  const stderr = capture();
  const calls = [];
  assert.equal(await run(["update"], {
    env: { SPACEAPP_HOME: failingRoot },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin("y"),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    prepareDockerPath: async () => null,
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      calls.push(spec.args.at(-1));
      if (spec.args.includes("--remove-orphans")) return 42;
      return 0;
    }
  }), 1);
  assert.match(stderr.value(), /Runtime start failed with Docker exit 42/);
  assert.match(stderr.value(), /RECOVERY_REQUIRED/);
  assert.notEqual(await readFile(join(failingRoot, "config.json"), "utf8"), before);
  assert.ok(!calls.includes("spaceapp")); // No psql checkpoint restore.
  const checkpoints = (await readdir(join(failingRoot, "checkpoints"))).filter((name) => name.includes("spaceapp-checkpoint-"));
  assert.equal(checkpoints.length, 1);
  const recovery=JSON.parse(await readFile(join(failingRoot,"checkpoints",checkpoints[0],"recovery.json"),"utf8"));
  assert.equal(recovery.databasePreserved,true);
  await assert.rejects(() => readFile(join(failingRoot, "checkpoints", checkpoints[0], "verified.json"), "utf8"));
});

test("readSecret does not destroy a real TTY stream between sequential wizard prompts", async () => {
  // Regression for the VM acceptance finding: the old for-await early return
  // called the Readable async iterator's return(), which destroyed the stream
  // and aborted every wizard after the second prompt ("The operation was
  // aborted"). The stream must stay intact for the next prompt.
  const stdout = capture();
  const stream = new Readable({
    read() {
      const answer = queue.shift();
      if (answer === undefined) {
        stream.push(null);
      } else {
        stream.push(`${answer}\n`);
      }
    }
  });
  const queue = ["yes", "no", ""];
  stream.isTTY = true;
  stream.setRawMode = () => {};

  const first = await readSecret(stream, stdout.stream, "Q1? ", { mask: false });
  assert.equal(first, "yes");
  assert.equal(stream.destroyed, false);

  const second = await readSecret(stream, stdout.stream, "Q2? ", { mask: false });
  assert.equal(second, "no");
  assert.equal(stream.destroyed, false);

  const third = await readSecret(stream, stdout.stream, "Q3? ", { mask: false });
  assert.equal(third, "");
  assert.equal(stream.destroyed, false);
});

test("update: Enter applies the plan ([Y/n]), as install does", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-update-enter-"));
  await initializeInstallation(root, { version: "0.1.14", profile: "light" });
  const stdout = capture();
  assert.equal(await run(["update"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: capture().stream,
    stdin: ttyStdin(""),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    prepareDockerPath: async () => null,
    request: async () => jsonResponse({ ok: true }),
    sleep: async () => {},
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  }), 0);
  assert.match(stdout.value(), /Apply this plan\? \[Y\/n\]/);
  assert.equal(JSON.parse(await readFile(join(root, "config.json"), "utf8")).version, RUNTIME_VERSION);
});

test("install over an old configuration says why auto keeps its profile and that its Docker volumes are missing", async () => {
  for (const [volumes, missing] of [["", true], ["spaceapp_postgres\n", false]]) {
    const root = await mkdtemp(join(tmpdir(), "spaceapp-install-old-config-"));
    await initializeInstallation(root, { version: "0.1.14", profile: "light" });
    const stdout = capture();
    const stderr = capture();
    assert.equal(await run(["install", "--no-open"], {
      env: { SPACEAPP_HOME: root },
      platform: "linux",
      stdout: stdout.stream,
      stderr: stderr.stream,
      stdin: ttyStdin(""),
      inspectResources: async () => ({ cpuCount: 16, totalMemoryBytes: 24 * 1024 ** 3, freeDiskBytes: 12 * 1024 ** 3 }),
      ensureDocker: async () => ({ code: 0, reexecuted: false }),
      prepareDockerPath: async () => null,
      request: async (url) => jsonResponse(url.endsWith("/readyz") ? { ok: true } : { setupRequired: false, expiresAt: null }),
      sleep: async () => {},
      execute: async (spec, io) => {
        if (spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n");
        if (spec.args?.[0] === "volume") io.stdout.write(volumes);
        return 0;
      }
    }), 0, stderr.value());
    assert.match(stdout.value(), /auto \(keeps light from the existing configuration; this computer fits large, add --profile large to change\)/);
    assert.equal(/WARN Data: Docker has no volumes/.test(stderr.value()), missing);
  }
});

test("a successful update marks the checkpoint verified and prunes older checkpoints", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-checkpoint-success-"));
  await initializeInstallation(root, { version: "0.1.14", profile: "light" });
  assert.equal(await run(["update"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: capture().stream,
    stderr: capture().stream,
    stdin: ttyStdin("y"),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    prepareDockerPath: async () => null,
    request: async () => jsonResponse({ ok: true }),
    sleep: async () => {},
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  }), 0);
  assert.equal(
    (JSON.parse(await readFile(join(root, "config.json"), "utf8"))).version,
    RUNTIME_VERSION
  );
  const checkpoints = (await readdir(join(root, "checkpoints"))).filter((name) => name.includes("spaceapp-checkpoint-"));
  assert.equal(checkpoints.length, 1);
  const verified = JSON.parse(await readFile(join(root, "checkpoints", checkpoints[0], "verified.json"), "utf8"));
  assert.match(verified.verifiedAt, /^\d{4}-\d{2}-\d{2}T/);
  const manifest = JSON.parse(await readFile(join(root, "checkpoints", checkpoints[0], "manifest.json"), "utf8"));
  assert.ok(manifest.files.some((file) => file.path === "postgres.dump"));
  assert.ok(manifest.files.some((file) => file.path === "config.json"));
  assert.ok(manifest.files.some((file) => file.path.startsWith("secrets/")));
});

test("readSecret on non-TTY stdin stops at the first newline and keeps the stream alive", async () => {
  // Regression for the Windows acceptance finding: on Windows the launcher
  // often sees a non-TTY stdin (npx.cmd pipes it). The old non-TTY branch
  // drained the stream to EOF, so an interactive "y" + Enter looked frozen
  // and a second keystroke produced "y\ny" -> "Please answer y or n." loops.
  const stdout = capture();
  const queue = ["yes\r\n", "no\n", ""];
  const stream = new Readable({
    read() {
      const answer = queue.shift();
      if (answer === undefined) {
        stream.push(null);
      } else {
        stream.push(answer);
      }
    }
  });
  // Non-TTY stream: no isTTY flag.

  const first = await readSecret(stream, stdout.stream, "Q1? ", { mask: false });
  assert.equal(first, "yes");
  assert.equal(stream.destroyed, false);

  const second = await readSecret(stream, stdout.stream, "Q2? ", { mask: false });
  assert.equal(second, "no");
  assert.equal(stream.destroyed, false);

  const third = await readSecret(stream, stdout.stream, "Q3? ", { mask: false });
  assert.equal(third, "");
});

test("readSecret on non-TTY stdin returns piped input without a trailing newline", async () => {
  // Fully piped input without a newline (e.g. PowerShell: "y" | npx ...).
  const stdout = capture();
  const stream = new Readable({
    read() {
      stream.push("y");
      stream.push(null);
    }
  });
  const answer = await readSecret(stream, stdout.stream, "Q? ", { mask: false });
  assert.equal(answer, "y");
});


test("update waits for application readiness before reporting success and verifying its checkpoint", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-update-ready-"));
  await initializeInstallation(root, { version: "0.1.14", profile: "light" });
  const stdout = capture();
  let started = false;
  let checks = 0;
  let sleeps = 0;
  assert.equal(await run(["update"], {
    env: { SPACEAPP_HOME: root }, platform: "linux",
    stdin: ttyStdin("y"), stdout: stdout.stream, stderr: capture().stream,
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    prepareDockerPath: async () => null,
    execute: async (spec, io) => {
      if (spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n");
      if (spec.args.includes("--remove-orphans")) started = true;
      return 0;
    },
    request: async (url) => {
      assert.equal(started, true);
      assert.equal(url, "http://127.0.0.1:4911/readyz");
      assert.doesNotMatch(stdout.value(), /Updated to SpaceApp/);
      checks += 1;
      const id = (await readdir(join(root, "checkpoints")))[0];
      await assert.rejects(readFile(join(root, "checkpoints", id, "verified.json")));
      return jsonResponse({ ok: checks > 1 }, checks > 1 ? 200 : 503);
    },
    sleep: async () => { sleeps += 1; }
  }), 0);
  assert.equal(checks, 2);
  assert.equal(sleeps, 1);
  assert.match(stdout.value(), /Updated to SpaceApp/);
  const id = (await readdir(join(root, "checkpoints")))[0];
  assert.ok(JSON.parse(await readFile(join(root, "checkpoints", id, "verified.json"))).verifiedAt);
});

test("update preserves recovery data and fails when the new application never becomes ready", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-update-unready-"));
  await initializeInstallation(root, { version: "0.1.14", profile: "light" });
  const stderr = capture();
  let checks = 0;
  const calls = [];
  assert.equal(await run(["update"], {
    env: { SPACEAPP_HOME: root }, platform: "linux", stdin: ttyStdin("y"),
    stdout: capture().stream, stderr: stderr.stream,
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    prepareDockerPath: async () => null,
    execute: async (spec, io) => {
      calls.push(spec.args);
      if (spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n");
      return 0;
    },
    request: async () => { checks += 1; return jsonResponse({ ok: false }, 503); },
    sleep: async () => {}
  }), 1);
  assert.equal(checks, 301);
  assert.match(stderr.value(), /readiness check timed out/);
  assert.match(stderr.value(), /RECOVERY_REQUIRED/);
  assert.equal(calls.some(args => args.includes("ON_ERROR_STOP=1")), false);
  const id = (await readdir(join(root, "checkpoints")))[0];
  const recovery = JSON.parse(await readFile(join(root, "checkpoints", id, "recovery.json")));
  assert.equal(recovery.databasePreserved, true);
  await assert.rejects(readFile(join(root, "checkpoints", id, "verified.json")));
});

for (const operation of ["update", "install"]) {
  test(`${operation} starts a stopped database before checkpointing and supplies every staged Compose file`, async () => {
    const root = await mkdtemp(join(tmpdir(), "spaceapp-stopped-db-checkpoint-"));
    await initializeInstallation(root, { version: "0.1.30", profile: "light" });
    const currentCompose = await readFile(join(root, "compose.yml"), "utf8");
    const legacyCompose = currentCompose.replace(/  spaceapp-core:(\r?\n)/, (_match, newline) =>
      `  spaceapp-core:${newline}    entrypoint: ["/bin/sh", "-ec", "legacy-config-rewrite"]${newline}`);
    assert.notEqual(legacyCompose, currentCompose);
    await writeFile(join(root, "compose.yml"), legacyCompose);
    const calls = [];
    let databaseReady = false;
    let writersPaused = false;
    const execute = async (spec, io) => {
      calls.push(spec);
      const args = spec.args ?? [];
      for (let i = 0; i < args.length; i++) {
        if (args[i] === "-f") assert.ok((await readFile(args[i + 1], "utf8")).length, `Missing Compose file ${args[i + 1]}`);
      }
      if (args.includes("--wait") && args.at(-1) === "postgres") {
        assert.ok(args.includes("--no-deps"));
        assert.equal(writersPaused, false);
        databaseReady = true;
      }
      if (args.includes("up") && !args.includes("--wait")) {
        const composeIndex = args.indexOf("-f") + 1;
        assert.equal(await readFile(args[composeIndex], "utf8"), currentCompose,
          "the upgraded runtime must start with the candidate Compose template");
      }
      if (args.includes("stop") && args.includes("spaceapp-core")) writersPaused = true;
      if (args.includes("pg_dump")) {
        assert.equal(databaseReady, true, "checkpoint requires the existing database to be running");
        assert.equal(writersPaused, true, "checkpoint must pause application writers");
        io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n");
      }
      return 0;
    };
    const args = operation === "install" ? ["install", "--profile", "light", "--no-open"] : ["update"];
    const stderr = capture();
    const code = await run(args, {
      env: { SPACEAPP_HOME: root }, platform: "linux", stdin: ttyStdin("y"),
      stdout: capture().stream, stderr: stderr.stream, execute,
      inspectResources: async () => eightGigabyteClassLinuxGuest,
      ensureDocker: async () => ({ code: 0, reexecuted: false }),
      prepareDockerPath: async () => null,
      request: async (url) => jsonResponse(url.endsWith("/readyz") ? { ok: true } : { setupRequired: false, expiresAt: null }),
      sleep: async () => {}
    });
    assert.equal(code, 0, stderr.value());
    assert.ok(calls.some(c => c.args.includes("pg_dump")));
    assert.ok(calls.some(c => c.args.includes("pull")));
    assert.equal((await loadConfig(root)).version, RUNTIME_VERSION);
    assert.equal(await readFile(join(root, "compose.yml"), "utf8"), currentCompose);
    const checkpoint = (await readdir(join(root, "checkpoints"))).find(name => name.startsWith("spaceapp-checkpoint-"));
    assert.equal(await readFile(join(root, "checkpoints", checkpoint, "compose.yml"), "utf8"), legacyCompose);
    assert.equal(calls.some(c => c.args.includes("--volumes")), false);
  });
}

test("a database readiness failure cancels the upgrade before pausing writers or dumping data", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-db-start-failure-"));
  await initializeInstallation(root, { version: "0.1.30", profile: "light" });
  const before = await readFile(join(root, "config.json"), "utf8");
  const calls = [];
  const stderr = capture();
  const code = await run(["update"], {
    env: { SPACEAPP_HOME: root }, platform: "linux", stdin: ttyStdin("y"),
    stdout: capture().stream, stderr: stderr.stream,
    execute: async (spec) => { calls.push(spec); return spec.args?.includes("--wait") ? 23 : 0; },
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => ({ code: 0, reexecuted: false }),
    prepareDockerPath: async () => null
  });
  assert.equal(code, 1);
  assert.match(stderr.value(), /database did not become ready.*exit 23/);
  assert.equal(calls.some(c => c.args.includes("pg_dump") || c.args.includes("stop")), false);
  assert.equal(await readFile(join(root, "config.json"), "utf8"), before);
});

test("install prompts: Apply defaults to Yes after the questions, explain companions and RunOnce, no host-root off Linux", async () => {
  for (const platform of ["darwin", "win32"]) {
    const root = await mkdtemp(join(tmpdir(), `spaceapp-wizard-prompts-${platform}-`));
    const stdout = capture();
    let ensureCalls = 0;
    const probes = [];
    assert.equal(await run(["install", "--no-open"], {
      env: { SPACEAPP_HOME: root },
      platform,
      stdout: stdout.stream,
      stderr: capture().stream,
      stdin: ttyStdin("", "", "", "", "", ""),
      inspectResources: async () => eightGigabyteClassLinuxGuest,
      ensureDocker: async () => { ensureCalls += 1; return { code: 1, reexecuted: false }; },
      prepareDockerPath: async () => null,
      execute: async (spec) => { probes.push(spec); return 0; }
    }), 1);
    if (platform === "win32") assert.equal(probes.find(spec => spec.args[0] === "--version")?.timeoutMs, 15_000);
    assert.equal(ensureCalls, 1, `${platform}: Enter applies the plan`);
    assert.match(stdout.value(), /Apply this plan\? \[Y\/n\]/);
    assert.doesNotMatch(stdout.value(), /Which access mode\?|host-root/);
    assert.match(stdout.value(), /Access mode: isolated/);
    assert.match(stdout.value(), /Companions are two optional helper containers/);
    if (platform === "win32") {
      // The approved plan stores its RunOnce continuation without a 7th question (rc5 Windows 19/12).
      assert.match(stdout.value(), /finishes this same setup by itself after you sign in again/);
      assert.doesNotMatch(stdout.value(), /unattended continuation/i);
      assert.ok(await readFile(join(root, "var", "runonce-continuation.json"), "utf8"));
    }
  }
});

test("--non-interactive never applies a plan without an explicit confirm answer", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-wizard-noninteractive-"));
  const stdout = capture();
  assert.equal(await run(["install", "--no-open", "--non-interactive"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: capture().stream,
    stdin: ttyStdin(),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => { throw new Error("must not run"); },
    prepareDockerPath: async () => null,
    execute: async () => 0
  }), 0);
  assert.match(stdout.value(), /Apply this plan\? \[y\/N\] n \(non-interactive default\)/);
  assert.match(stdout.value(), /Cancelled\. No changes were made/);
});
