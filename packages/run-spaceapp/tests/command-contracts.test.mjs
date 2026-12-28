import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createHmac } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable, Writable } from "node:stream";
import test from "node:test";
import { run as launch } from "../src/cli.mjs";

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

async function installation({ platform = "linux", execute = async () => 0 } = {}) {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-command-contract-"));
  const stdout = capture();
  const stderr = capture();
  const options = {
    env: { SPACEAPP_HOME: root },
    platform,
    stdin: ttyStdin("y"),
    stdout: stdout.stream,
    stderr: stderr.stream,
    inspectResources: async () => ({ cpuCount: 4, totalMemoryBytes: 8 * 1024 ** 3, freeDiskBytes: 15 * 1024 ** 3 }),
    prepareDockerPath: async () => null,
    request: async () => ({ ok: true, json: async () => ({ ok: true }) }),
    sleep: async () => {},
    execute
  };
  await run(["init"], options);
  return { root, stdout, stderr, options };
}

test("the package exposes stable global and universal npx command names", async () => {
  const packageManifest = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8")
  );

  assert.deepEqual(packageManifest.bin, {
    spaceapp: "bin/spaceapp.mjs",
    "run-spaceapp": "bin/spaceapp.mjs"
  });
});

test("init and the default update target the pinned runtime image version", async () => {
  const calls = [];
  const { root, options } = await installation({
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      calls.push(spec);
      return 0;
    }
  });

  let config = JSON.parse(await readFile(join(root, "config.json"), "utf8"));
  assert.equal(config.version, RUNTIME_VERSION);
  assert.match(
    await readFile(join(root, "runtime.env"), "utf8"),
    new RegExp(`^SPACEAPP_IMAGE_TAG=${RUNTIME_VERSION}$`, "m")
  );

  const readinessRequests = [];
  assert.equal(await run(["update"], {
    ...options,
    stdin: ttyStdin("2", "y"),
    request: async (url) => {
      readinessRequests.push(url);
      assert.equal(url, "http://127.0.0.1:4911/readyz");
      return { ok: true, json: async () => ({ ok: true }) };
    },
    sleep: async () => {}
  }), 0);
  assert.deepEqual(readinessRequests, ["http://127.0.0.1:4911/readyz"]);
  config = JSON.parse(await readFile(join(root, "config.json"), "utf8"));
  assert.equal(config.version, RUNTIME_VERSION);
  assert.equal(config.previousVersion, null);
  assert.match(
    await readFile(join(root, "runtime.env"), "utf8"),
    new RegExp(`^SPACEAPP_IMAGE_TAG=${RUNTIME_VERSION}$`, "m")
  );
  assert.deepEqual(calls.filter(spec => !spec.timeoutMs).map((spec) => spec.args.at(-1)), [
    "pull",
    "--force-recreate"
  ]);
});

test("help and version aliases expose the complete stable command surface", async () => {
  for (const args of [[], ["help"], ["--help"], ["-h"]]) {
    const stdout = capture();
    assert.equal(await run(args, {
      env: {},
      platform: "linux",
      stdout: stdout.stream,
      stderr: capture().stream,
      prepareDockerPath: async () => null
    }), 0);
    for (const command of [
      "init",
      "install",
      "reinstall",
      "repair",
      "up | down | status | logs",
      "open",
      "doctor",
      "support-bundle",
      "selftest [--json]",
      "update [version] | rollback",
      "backup | restore",
      "factory-reset",
      "workspace add",
      "workspace remove",
      "workspace list",
      "credentials set",
      "credentials remove",
      "credentials list",
      "provider install <provider>",
      "owner reset-password",
      "owner rotate-setup-token",
      "uninstall [--purge-data]"
    ]) {
      assert.match(stdout.value(), new RegExp(command.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
    }
    assert.match(stdout.value(), /Usage: npx(?:\.cmd)? --yes run-spaceapp@latest <command>/);
    assert.match(stdout.value(), /--version, -v\s+Print the launcher version and exit/);
    assert.match(stdout.value(), /\[--access isolated\|host-root\]/);
    assert.match(stdout.value(), /\[--with-companions\]/);
    assert.match(stdout.value(), /spaceapp <command>\s+Optional global launcher/);
    // Autohand was removed by operator order 2026-12-05.
    assert.doesNotMatch(stdout.value(), /autohand/i);
  }

  for (const alias of ["--version", "-v"]) {
    const stdout = capture();
    assert.equal(await run([alias], {
      env: {},
      platform: "linux",
      stdout: stdout.stream,
      stderr: capture().stream,
      prepareDockerPath: async () => null
    }), 0);
    assert.match(stdout.value(), /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\n$/);
  }
});

test("backup resumes the paused writers even when the backup fails", async () => {
  const calls = [];
  const { options } = await installation({
    execute: async (spec) => {
      calls.push(spec.args);
      return spec.args.includes("scripts/portable-backup.mjs") ? 23 : 0;
    }
  });
  assert.equal(await run(["backup"], options), 23);
  assert.deepEqual(calls.map((args) => args.find((arg) => ["pause", "run", "unpause"].includes(arg))), ["pause", "run", "unpause"]);
});

test("up, down, status, logs, backup, and open delegate to their fixed native contracts", async () => {
  const calls = [];
  const { root, options } = await installation({
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      calls.push(spec);
      return 0;
    }
  });

  for (const command of ["up", "down", "status", "logs", "backup"]) {
    assert.equal(await run([command], options), 0);
  }
  assert.deepEqual(calls.slice(0, 4).map((spec) => spec.args.slice(-3)), [
    ["up", "-d", "--remove-orphans"],
    ["--profile", "workflows", "down"],
    ["--profile", "workflows", "ps"],
    ["logs", "--tail", "200"]
  ]);
  // backup: writers paused, a one-off container dumps, writers resumed.
  assert.deepEqual(calls.slice(4).map((spec) => spec.args.slice(-5)), [
    ["pause", "spaceapp-core", "spaceapp-cli", "spaceapp-browser", "temporal"],
    ["SPACE_DATABASE_URL_FILE=/run/secrets/database-url", "--entrypoint", "node", "spaceapp-core", "scripts/portable-backup.mjs"],
    ["unpause", "spaceapp-core", "spaceapp-cli", "spaceapp-browser", "temporal"]
  ]);

  for (const [platform, expectedSpec] of [
    ["linux", {
      command: "xdg-open",
      args: ["http://127.0.0.1:4911"],
      background: true
    }],
    ["darwin", {
      command: "open",
      args: ["http://127.0.0.1:4911"]
    }],
    ["win32", {
      command: "powershell.exe",
      operation: "open-spaceapp-browser",
      env: { SPACEAPP_OPEN_URL: "http://127.0.0.1:4911" }
    }]
  ]) {
    const opened = [];
    const fixture = await installation({
      platform,
      execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
        opened.push(spec);
        return 0;
      }
    });
    assert.equal(await run(["open"], fixture.options), 0);
    assert.deepEqual(opened, [expectedSpec]);
  }
});

test("open succeeds with an exact manual URL when the native opener is unavailable", async () => {
  const fixture = await installation({
    platform: "linux",
    execute: async (spec) => spec.command === "xdg-open" ? 127 : 0
  });

  assert.equal(await run(["open"], fixture.options), 0);
  assert.match(
    fixture.stderr.value(),
    /Could not open SpaceApp automatically\. Open http:\/\/127\.0\.0\.1:4911 manually\./
  );
});

test("workspace and credential list contracts persist only the requested local state", async () => {
  const { root, options } = await installation();
  const workspace = await mkdtemp(join(tmpdir(), "spaceapp-command-workspace-"));
  const output = capture();

  assert.equal(await run(["workspace", "add", workspace, "--read-only"], {
    ...options,
    stdout: output.stream
  }), 0);
  const added = JSON.parse(await readFile(join(root, "config.json"), "utf8")).workspaces;
  assert.equal(added.length, 1);
  assert.equal(added[0].hostPath, workspace);
  assert.equal(added[0].readOnly, true);

  assert.equal(await run(["workspace", "list"], {
    ...options,
    stdout: output.stream
  }), 0);
  assert.match(output.value(), new RegExp(added[0].id));

  assert.equal(await run(["workspace", "remove", workspace], options), 0);
  assert.deepEqual(JSON.parse(await readFile(join(root, "config.json"), "utf8")).workspaces, []);

  const credentials = capture();
  assert.equal(await run(["credentials", "list"], {
    ...options,
    stdout: credentials.stream
  }), 0);
  for (const provider of ["codex", "gemini", "opencode", "qwen", "kimi", "grok", "claude", "deepseek", "cursor", "copilot"]) {
    assert.match(credentials.value(), new RegExp(`"${provider}"`));
  }
  assert.doesNotMatch(credentials.value(), /autohand/i);
});

test("update and rollback persist version state only after both Docker operations succeed", async () => {
  const calls = [];
  const { root, stdout, options } = await installation({
    execute: async (spec, io) => {
      calls.push(spec);
      if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n");
      return 0;
    }
  });

  assert.equal(await run(["update", "0.1.6"], { ...options, stdin: ttyStdin("DOWNGRADE", "y") }), 0);
  assert.deepEqual(
    (({ version, previousVersion }) => ({ version, previousVersion }))(
      JSON.parse(await readFile(join(root, "config.json"), "utf8"))
    ),
    { version: "0.1.6", previousVersion: RUNTIME_VERSION }
  );
  assert.equal(await run(["rollback"], { ...options, stdin: ttyStdin("y") }), 0);
  assert.deepEqual(
    (({ version, previousVersion }) => ({ version, previousVersion }))(
      JSON.parse(await readFile(join(root, "config.json"), "utf8"))
    ),
    { version: RUNTIME_VERSION, previousVersion: "0.1.6" }
  );
  assert.deepEqual(calls.filter(spec => !spec.timeoutMs).map((spec) => spec.args.at(-1)), [
    "pull",
    "postgres",
    "spaceapp-browser",
    "spaceapp",
    "--remove-orphans",
    "pull",
    "--remove-orphans"
  ]);
  assert.match(stdout.value(), /Updated to SpaceApp 0\.1\.6/);
  assert.match(stdout.value(), new RegExp(`Rolled back to SpaceApp ${RUNTIME_VERSION}`));
  // A source checkout has no image lock, so nothing was recorded: the plan says the rollback pulls by tag (1.1.8).
  assert.match(stdout.value(), new RegExp(`No digests were recorded for ${RUNTIME_VERSION.replaceAll(".", "\\.")} \\(installed before digest pinning\\): its images are pulled by version tag`));
});

test("doctor is read-only for installation configuration and generated runtime files", async () => {
  const { root, options } = await installation();
  const paths = [
    "config.json",
    "runtime.env",
    "compose.yml",
    "compose.workspaces.yml",
    "compose.host-access.yml"
  ];
  const before = new Map(await Promise.all(paths.map(async (path) => {
    const target = join(root, path);
    return [path, {
      content: await readFile(target, "utf8"),
      inode: (await stat(target)).ino
    }];
  })));

  assert.equal(await run(["doctor"], {
    ...options,
    inspectResources: async () => ({
      cpuCount: 4,
      totalMemoryBytes: 8_325_902_336,
      freeDiskBytes: 15 * 1024 ** 3
    })
  }), 0);

  for (const path of paths) {
    const target = join(root, path);
    assert.equal(await readFile(target, "utf8"), before.get(path).content);
    assert.equal((await stat(target)).ino, before.get(path).inode);
  }
});

test("install names the invalid profile or access value instead of printing usage", async () => {
  const { options } = await installation();
  await assert.rejects(
    () => run(["install", "--profile", "huge"], options),
    /Unknown profile "huge"\. Use one of: auto, small, medium, large, light, standard\./
  );
  await assert.rejects(
    () => run(["install", "--access", "root"], options),
    /Unknown access mode "root"\. Use isolated or host-root\./
  );
  await assert.rejects(
    () => run(["install", "--profile=medium", "--access=root"], options),
    /Unknown access mode "root"\. Use isolated or host-root\./
  );
  // An unknown flag still gets the usage error, not a value message.
  await assert.rejects(
    () => run(["install", "npx", "--yes"], options),
    /Unexpected or repeated argument "npx"\. Usage: npx(?:\.cmd)? --yes run-spaceapp@latest install/
  );
});

test("commands that need config.json explain how to install when it is missing", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-command-contract-empty-"));
  const stdout = capture();
  const stderr = capture();
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdin: ttyStdin("DELETE"),
    stdout: stdout.stream,
    stderr: stderr.stream,
    inspectResources: async () => ({ cpuCount: 4, totalMemoryBytes: 8 * 1024 ** 3, freeDiskBytes: 15 * 1024 ** 3 }),
    prepareDockerPath: async () => null,
    request: async () => ({ ok: true, json: async () => ({ ok: true }) }),
    sleep: async () => {},
    execute: async () => 0
  };
  for (const [command, ...rest] of [["up"], ["status"], ["open"], ["workspace", "list"]]) {
    await assert.rejects(
      () => run([command, ...rest], options),
      /SpaceApp is not installed at .+\. Run "npx(?:\.cmd)? --yes run-spaceapp@latest install" first\./
    );
  }
  // Purge still works without config.json.
  assert.equal(await run(["uninstall", "--purge-data"], options), 0);
});

test("invalid and cancelled command paths fail closed with actionable usage", async () => {
  const { options } = await installation();
  const invalid = [
    [["unknown"], /Unknown command/],
    [["up", "extra"], /Usage: npx(?:\.cmd)? --yes run-spaceapp@latest up/],
    [["workspace"], /workspace <add\|remove\|list>/],
    [["workspace", "add"], /workspace add/],
    [["credentials"], /credentials <set\|remove\|list>/],
    [["credentials", "set", "gemini", "argv-secret"], /read from stdin/],
    [["provider", "install", "unknown"], /provider/i],
    [["owner", "unknown"], /owner <reset-password\|rotate-setup-token>/],
    [["reinstall", "--profile", "large"], /Usage: npx(?:\.cmd)? --yes run-spaceapp@latest reinstall/],
    [["update", "0.1.6", "extra"], /Usage: npx(?:\.cmd)? --yes run-spaceapp@latest update/],
    [["uninstall", "--unknown"], /Usage: npx(?:\.cmd)? --yes run-spaceapp@latest uninstall/]
  ];
  for (const [args, pattern] of invalid) {
    await assert.rejects(() => run(args, options), pattern);
  }

  const rollbackFixture = await installation();
  await assert.rejects(
    () => run(["rollback"], rollbackFixture.options),
    /No previous SpaceApp version/
  );
  // The question names the backup, so one must exist.
  await mkdir(join(options.env.SPACEAPP_HOME, "backups", "spaceapp-backup-20261128T120000000Z"), { recursive: true });
  await assert.rejects(
    () => run(["restore"], {
      ...options,
      stdin: Readable.from(["CANCEL\n"])
    }),
    /Restore cancelled/
  );
  await assert.rejects(
    () => run(["uninstall", "--purge-data"], {
      ...options,
      stdin: Readable.from(["CANCEL\n"])
    }),
    /Purge cancelled/
  );
});

test("support-bundle command generates a diagnostic bundle", async () => {
  const { root, options, stdout } = await installation();
  const exitCode = await run(["support-bundle"], options);
  assert.equal(exitCode, 0);
  assert.match(stdout.value(), /SpaceApp support bundle generated:/);
});

test("support-bundle --out writes the bundle to the given file", async () => {
  const { root, options, stdout } = await installation();
  const out = join(root, "my-bundle.json");
  assert.equal(await run(["support-bundle", "--out", out], options), 0);
  assert.ok(stdout.value().includes(`generated: ${out}`));
  assert.equal(typeof JSON.parse(await readFile(out, "utf8")), "object");
});

test("support-bundle rejects a bare --out and unknown arguments with its usage", async () => {
  for (const args of [["--out"], ["--out", "--force"], ["--force"], ["--out", "a.json", "extra"], ["a.json"]]) {
    const { options } = await installation();
    await assert.rejects(() => run(["support-bundle", ...args], options), /Usage: .* support-bundle \[--out <file>\]/);
  }
});

test("selftest signs a short-lived token with the session secret and exits by the core's answer", async () => {
  const { root, options, stdout } = await installation();
  const calls = [];
  const answers = [{ status: 200, ok: true, body: { ok: true, ms: 1200, model: "space:auto", answer: "SELFTEST-OK" } }, { status: 502, ok: false, body: { ok: false, ms: 5, error: "quota" } }];
  options.request = async (url, init) => { calls.push({ url, init }); const a = answers.shift(); return { status: a.status, ok: a.ok, json: async () => a.body }; };
  assert.equal(await run(["selftest", "--json"], options), 0);
  assert.deepEqual(JSON.parse(stdout.value().trim().split("\n").at(-1)), { status: 200, ok: true, ms: 1200, model: "space:auto", answer: "SELFTEST-OK" });
  const config = JSON.parse(await readFile(join(root, "config.json"), "utf8"));
  assert.equal(calls[0].url, `http://${config.bindHost}:${config.port}/api/nous/selftest`);
  assert.equal(calls[0].init.method, "POST");
  const [expiresAt, mac] = calls[0].init.headers["x-space-selftest-token"].split(".");
  assert.ok(Number(expiresAt) > Date.now() && Number(expiresAt) <= Date.now() + 5 * 60_000);
  const secret = (await readFile(join(root, "secrets", "session-secret"), "utf8")).replace(/\n+$/, "");
  assert.equal(mac, createHmac("sha256", secret).update(`nous-selftest:${expiresAt}`).digest("base64url"));
  assert.equal(await run(["selftest"], options), 1);
  assert.match(stdout.value(), /Nous selftest failed: quota/);
  await assert.rejects(() => run(["selftest", "--verbose"], options), /Usage: selftest \[--json\]/);
});

test("repair command verifies and reports runtime health", async () => {
  const { root, options, stdout } = await installation();
  const exitCode = await run(["repair", "--dry-run"], options);
  assert.equal(exitCode, 0);
  assert.match(stdout.value(), /Config repairs planned/);
});

test("repair command rejects unexpected flags before config load", async () => {
  const { options } = await installation();
  await assert.rejects(() => run(["repair", "--bogus"], options), /Usage: .* repair \[--dry-run\] or doctor --fix/);
});

test("factory-reset command cancels when confirmation differs from FACTORY-RESET", async () => {
  const { root, options, stdout } = await installation();
  const exitCode = await run(["factory-reset"], {
    ...options,
    stdin: ttyStdin("CANCEL")
  });
  assert.equal(exitCode, 0);
  assert.match(stdout.value(), /Factory reset cancelled/);
});

test("factory-reset command reinitializes installation on valid confirmation", async () => {
  const calls = [];
  const { root, options, stdout } = await installation({
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      calls.push(spec);
      return 0;
    }
  });
  const exitCode = await run(["factory-reset"], {
    ...options,
    stdin: ttyStdin("FACTORY-RESET")
  });
  assert.equal(exitCode, 0);
  assert.match(stdout.value(), /SpaceApp factory reset complete/);
  assert.ok(calls.some((spec) => spec.args?.includes("down") || spec.args?.includes("-v")));
});

test("factory-reset asks a separate confirmation when the safety backup fails, and stops when the purge fails", async () => {
  const backupFails = async (spec) => spec.args?.includes("scripts/portable-backup.mjs") ? 1 : 0;
  const plain = await installation({ execute: backupFails });
  assert.equal(await run(["factory-reset"], { ...plain.options, stdin: ttyStdin("FACTORY-RESET") }), 0);
  assert.match(plain.stdout.value(), /safety backup FAILED/);
  assert.match(plain.stdout.value(), /Factory reset cancelled/);

  const explicit = await installation({ execute: backupFails });
  assert.equal(await run(["factory-reset"], { ...explicit.options, stdin: ttyStdin("FACTORY-RESET-WITHOUT-BACKUP") }), 0);
  assert.match(explicit.stdout.value(), /SpaceApp factory reset complete/);

  const purgeFails = await installation({
    execute: async (spec, io) => {
      if (spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      return spec.args?.includes("down") ? 3 : 0;
    }
  });
  assert.equal(await run(["factory-reset"], { ...purgeFails.options, stdin: ttyStdin("FACTORY-RESET") }), 3);
  assert.doesNotMatch(purgeFails.stdout.value(), /factory reset complete/);
  await stat(join(purgeFails.root, "config.json"));
});

// A stopped Docker Desktop engine makes `docker info` hang forever; every probe must carry a timeout (17 min in silence on win-12).
const hangingDockerInfo = (calls = []) => async (spec, io) => {
  calls.push(spec);
  if (spec.command === "docker" && spec.args.length === 1 && spec.args[0] === "info") {
    return Number.isFinite(spec.timeoutMs) ? 124 : new Promise(() => {});
  }
  if (spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n");
  return 0;
};

test("install stops with an error when docker info hangs", { timeout: 10_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-hanging-install-"));
  const stderr = capture();
  const calls = [];
  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root, SPACEAPP_PREREQUISITES_BOOTSTRAPPED: "1" },
    platform: "linux",
    stdin: ttyStdin("", "", "", "", "", ""),
    stdout: capture().stream,
    stderr: stderr.stream,
    inspectResources: async () => ({ cpuCount: 4, totalMemoryBytes: 8 * 1024 ** 3, freeDiskBytes: 15 * 1024 ** 3 }),
    prepareDockerPath: async () => null,
    request: async () => { throw new Error("offline"); },
    sleep: async () => {},
    execute: hangingDockerInfo(calls)
  }), 1);
  assert.ok(calls.some((spec) => spec.args[0] === "info" && spec.timeoutMs === 15_000));
  assert.equal(calls.some((spec) => spec.args.includes("pull")), false);
});

test("update stops with an error when docker info hangs", { timeout: 10_000 }, async () => {
  const calls = [];
  const { options } = await installation({ execute: hangingDockerInfo(calls) });
  const stderr = capture();
  assert.equal(await run(["update", "0.1.6"], {
    ...options,
    env: { ...options.env, SPACEAPP_PREREQUISITES_BOOTSTRAPPED: "1" },
    stdin: ttyStdin("DOWNGRADE", "y"),
    stderr: stderr.stream
  }), 1);
  assert.ok(calls.some((spec) => spec.args[0] === "info" && spec.timeoutMs === 15_000));
  assert.equal(calls.some((spec) => spec.args.includes("pull")), false);
});

test("doctor reports a hanging docker info as a timeout with the next step", { timeout: 10_000 }, async () => {
  const { options } = await installation({ platform: "win32", execute: hangingDockerInfo() });
  const stdout = capture();
  const stderr = capture();
  assert.equal(await run(["doctor"], { ...options, stdout: stdout.stream, stderr: stderr.stream }), 1);
  assert.match(stdout.value(), /PASS Docker CLI: available/);
  assert.match(stderr.value(), /FAIL Docker Engine: did not answer within 15 s/);
  assert.match(stderr.value(), /Open Docker Desktop/);
  assert.match(stderr.value(), /https:\/\/spaceapp\.dev\/docs\/docker-cannot-start\//);
});

// Nous Cloud upgrades without the user (plan clipboard:wlUxcV7ZoUHe step 8): the provisioner runs these with no terminal.
const AUTOMATION = ["--non-interactive", "--answers", '{"confirm":true}'];
const noTerminal = () => Readable.from([]);
const versions = async (root) => (({ version, previousVersion }) => ({ version, previousVersion }))(JSON.parse(await readFile(join(root, "config.json"), "utf8")));

const withDump = async (spec, io) => {
  if (spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n");
  return 0;
};

async function failedUpdate() {
  const fixture = await installation({ execute: withDump });
  const notReady = async () => ({ ok: false, json: async () => ({ ok: false }) });
  assert.equal(await run(["update", "9.9.9", ...AUTOMATION], { ...fixture.options, stdin: noTerminal(), request: notReady }), 1);
  const [checkpoint] = await readdir(join(fixture.root, "checkpoints"));
  return { ...fixture, recoveryPath: join(fixture.root, "checkpoints", checkpoint, "recovery.json") };
}

test("rollback waits for readiness and fails when the previous version does not become ready", async () => {
  const { root, stderr, options } = await installation({ execute: withDump });
  assert.equal(await run(["update", "9.9.9", ...AUTOMATION], { ...options, stdin: noTerminal() }), 0);
  let checks = 0;
  assert.equal(await run(["rollback", ...AUTOMATION], { ...options, stdin: noTerminal(),
    request: async () => { checks += 1; return { ok: false, json: async () => ({ ok: false }) }; } }), 1);
  assert.ok(checks > 1);
  assert.match(stderr.value(), new RegExp(`SpaceApp ${RUNTIME_VERSION.replaceAll(".", "\\.")} was started, but readiness check timed out`));
  // The containers run the rolled-back images, so the configuration names them for doctor --fix.
  assert.deepEqual(await versions(root), { version: RUNTIME_VERSION, previousVersion: "9.9.9" });
});

test("after a failed update the configuration names the attempted version, so rollback returns to the one before", async () => {
  const { root, stdout, options, recoveryPath } = await failedUpdate();
  assert.deepEqual(await versions(root), { version: "9.9.9", previousVersion: RUNTIME_VERSION });
  assert.equal(JSON.parse(await readFile(recoveryPath, "utf8")).status, "RECOVERY_REQUIRED");
  assert.equal(await run(["rollback", ...AUTOMATION], { ...options, stdin: noTerminal() }), 0);
  assert.deepEqual(await versions(root), { version: RUNTIME_VERSION, previousVersion: "9.9.9" });
  assert.match(stdout.value(), new RegExp(`Rolled back to SpaceApp ${RUNTIME_VERSION.replaceAll(".", "\\.")}`));
  const recovery = JSON.parse(await readFile(recoveryPath, "utf8"));
  assert.equal(recovery.status, "ROLLED_BACK");
  assert.equal(recovery.attemptedVersion, "9.9.9");
});

test("rollback refuses when an unresolved failed update does not match the configured version", async () => {
  const { root, stderr, options, recoveryPath } = await failedUpdate();
  const config = JSON.parse(await readFile(join(root, "config.json"), "utf8"));
  await writeFile(join(root, "config.json"), JSON.stringify({ ...config, version: RUNTIME_VERSION, previousVersion: "1.2.4" }));
  const calls = [];
  assert.equal(await run(["rollback", ...AUTOMATION], { ...options, stdin: noTerminal(), execute: async (spec) => { calls.push(spec); return 0; } }), 1);
  assert.match(stderr.value(), /The last update \(to 9\.9\.9\) failed and needs recovery.*doctor --fix.*No changes were made/);
  assert.ok(!calls.some((spec) => spec.args?.includes("pull") || spec.args?.includes("--remove-orphans")));
  assert.equal(JSON.parse(await readFile(recoveryPath, "utf8")).status, "RECOVERY_REQUIRED");
});

test("restore runs unattended only with confirm:true and the typed RESTORE in the answers", async () => {
  const calls = [];
  const { root, options } = await installation({ execute: async (spec) => { calls.push(spec); return 0; } });
  await mkdir(join(root, "backups", "spaceapp-backup-20261128T120000000Z"), { recursive: true });
  await assert.rejects(() => run(["restore", ...AUTOMATION], { ...options, stdin: noTerminal() }), /Non-interactive execution refused prompt/);
  await assert.rejects(() => run(["restore", "--answers", '{"confirm":true,"restore":"RESTORE"}'], { ...options, stdin: Readable.from(["no\n"]) }), /Restore cancelled/);
  await assert.rejects(() => run(["restore", "--non-interactive", "--answers", '{"restore":"RESTORE"}'], { ...options, stdin: noTerminal() }), /Non-interactive execution refused prompt/);
  assert.ok(!calls.some((spec) => spec.args?.includes("RESTORE")));
  assert.equal(await run(["restore", "--non-interactive", "--answers", '{"confirm":true,"restore":"RESTORE"}'], { ...options, stdin: noTerminal() }), 0);
  const restore = calls.find((spec) => spec.args?.includes("scripts/portable-restore.mjs"));
  assert.ok(restore.args.includes("spaceapp-backup-20261128T120000000Z"));
});
