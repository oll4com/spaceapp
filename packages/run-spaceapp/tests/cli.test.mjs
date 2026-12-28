import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createServer } from "node:net";
import { Readable, Writable } from "node:stream";
import test, { mock } from "node:test";
import { executeCommand, RESTORE_UNCHANGED_EXIT, run as launch } from "../src/cli.mjs";
import { ensureDockerAvailable } from "../src/prerequisites.mjs";
import {
  addWorkspace,
  commitInstallation,
  composeProjectName,
  initializeInstallation,
  loadConfig,
  portAvailable,
  saveConfig,
  writeCredential,
  writeRuntimeFiles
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
  let eventMode = false;
  const dataHandlers = [];
  const endHandlers = [];
  const keypressHandlers = [];
  const stream = {
    isTTY: true,
    setRawMode() {},
    resume() {},
    pause() {},
    setEncoding() {},
    on(event, handler) {
      if (event === "data") {
        dataHandlers.push(handler);
        if (!eventMode) {
          eventMode = true;
          queueMicrotask(() => deliverEvents());
        }
      } else if (event === "end") {
        endHandlers.push(handler);
      } else if (event === "keypress") {
        keypressHandlers.push(handler);
        if (!eventMode) {
          eventMode = true;
          queueMicrotask(() => deliverEvents());
        }
      }
      return stream;
    },
    once(event, handler) {
      if (event === "data" || event === "end" || event === "keypress") {
        stream.on(event, handler);
      }
      return stream;
    },
    removeListener() {
      return stream;
    },
    off() {
      return stream;
    },
    listenerCount(event) {
      if (event === "data") {
        return dataHandlers.length;
      }
      if (event === "end") {
        return endHandlers.length;
      }
      if (event === "keypress") {
        return keypressHandlers.length;
      }
      return 0;
    },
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
  function deliverEvents() {
    while (index < answers.length) {
      const answer = answers[index];
      index += 1;
      if (keypressHandlers.length > 0) {
        for (const character of answer) {
          for (const handler of [...keypressHandlers]) {
            handler({ sequence: character, name: undefined, ctrl: false, meta: false, shift: false });
          }
        }
        for (const handler of [...keypressHandlers]) {
          handler({ sequence: "\r", name: "return", ctrl: false, meta: false, shift: false });
        }
      } else {
        for (const handler of [...dataHandlers]) {
          handler(`${answer}\n`);
        }
      }
    }
    for (const handler of [...endHandlers]) {
      handler();
    }
  }
  return stream;
}

const FRESH_APPROVALS = ["", "", "", "", "", "y"];
// Windows and macOS have no access-mode question; Windows adds the RunOnce question after the plan.
const FRESH_APPROVALS_WINDOWS = ["", "", "", "", "y", ""];
const FRESH_APPROVALS_MAC = ["", "", "", "", "y"];
// Stops a test from reaching the live install-ping endpoint (2026-12-01 leaks), whatever its telemetry answer.
const offlineRequest = async (url) => { throw new Error(`offline test: no request to ${url}`); };

const eightGigabyteClassLinuxGuest = Object.freeze({
  cpuCount: 4,
  totalMemoryBytes: 8_325_902_336,
  freeDiskBytes: 15 * 1024 ** 3
});

const cachyOsEightGigabyteClassLaptop = Object.freeze({
  cpuCount: 8,
  totalMemoryBytes: 7_950_000_000,
  freeDiskBytes: 218 * 1024 ** 3
});

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" }
  });
}

function readyUnclaimedRequest(url) {
  return Promise.resolve(url.endsWith("/readyz")
    ? jsonResponse({ ok: true })
    : jsonResponse({ setupRequired: true, expiresAt: "2099-07-23T12:15:00.000Z" }));
}

test("the process launcher rejects executables outside the fixed command allowlist", async () => {
  await assert.rejects(
    executeCommand({
      command: "/tmp/untrusted-spaceapp-executable",
      args: []
    }),
    /SpaceApp refused to execute an untrusted command/
  );
  await assert.rejects(
    executeCommand({
      command: "docker",
      args: ["info", 123]
    }),
    /SpaceApp command arguments must be strings/
  );
  await assert.rejects(
    executeCommand({
      command: "docker",
      args: ["info"],
      env: { PATH: "/tmp/untrusted" }
    }),
    /SpaceApp refused untrusted command environment values/
  );
  await assert.rejects(
    executeCommand({
      command: "powershell.exe",
      operation: "run-arbitrary-script"
    }),
    /SpaceApp refused an untrusted PowerShell operation/
  );
});

test("the process launcher dispatches only hard-coded executable literals", async () => {
  const source = await readFile(new URL("../src/cli.mjs", import.meta.url), "utf8");

  assert.doesNotMatch(source, /spawn\(\s*spec\.command/u);
  assert.doesNotMatch(source, /spawn\("powershell\.exe", args/u);
  assert.doesNotMatch(source, /command: "cmd"/u);
  assert.match(
    source,
    /spawn\("powershell\.exe", windowsPowerShellArgs\(spec\.operation\), options\)/u
  );
  for (const command of [
    "codesign",
    "docker",
    "hdiutil",
    "open",
    "sg",
    "spctl",
    "sudo",
    "winget.exe",
    "wsl.exe",
    "xdg-open"
  ]) {
    assert.match(source, new RegExp(`spawn\\("${command.replace(".", "\\.")}", args, options\\)`));
  }
});

test("init emits a one-time setup token without placing it in config", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-init-"));
  const stdout = capture();
  const stderr = capture();

  assert.equal(await run(["init"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin("y"),
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  }), 0);

  assert.match(stdout.value(), /One-time setup token: [A-Za-z0-9_-]{40,}/);
  assert.equal(stderr.value(), "");
  assert.doesNotMatch(
    await readFile(join(root, "config.json"), "utf8"),
    /password|secret|token|api.?key/i
  );

  const second = capture();
  await run(["init"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: second.stream,
    stderr: stderr.stream,
    stdin: ttyStdin("y"),
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  });
  assert.doesNotMatch(second.value(), /One-time setup token:/);
});

test("help works without preparing Docker or modifying its environment", async () => {
  let calls = 0;
  assert.equal(await run(["help"], {
    env: { PATH: "/usr/bin" },
    platform: "darwin",
    stdout: capture().stream,
    stderr: capture().stream,
    prepareDockerPath: async () => {
      calls += 1;
      return "/Applications/Docker.app/Contents/Resources/bin";
    }
  }), 0);
  assert.equal(calls, 0);
});

test("install waits for readiness, rotates an unclaimed token, and prints exact paste instructions last", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-install-setup-token-"));
  const initialOutput = capture();
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: initialOutput.stream,
    stderr: capture().stream,
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; },
    prepareDockerPath: async () => null
  };
  await initializeInstallation(root, { version: "0.1.23", profile: "light" });
  const initialToken = (await readFile(join(root, "secrets", "setup-token"), "utf8")).trim();

  const stdout = capture();
  const stderr = capture();
  const events = [];
  let readinessChecks = 0;
  let rotationCall = null;
  assert.equal(await run(["install", "--no-open"], {
    ...options,
    stdin: ttyStdin("y"),
    stdout: stdout.stream,
    stderr: stderr.stream,
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => ({ code: 0, reexecuted: false }),
    request: async (url) => {
      events.push(`request:${url}`);
      if (url.endsWith("/readyz")) {
        readinessChecks += 1;
        return jsonResponse({ ok: readinessChecks >= 2 }, readinessChecks >= 2 ? 200 : 503);
      }
      if (url.endsWith("/api/setup/status")) {
        return jsonResponse({ setupRequired: true, expiresAt: "2000-01-01T00:00:00.000Z" });
      }
      throw new Error(`Unexpected URL ${url}`);
    },
    sleep: async () => {},
    execute: async (spec, io) => {
      if (spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n");
      if (spec.args?.[0] === "volume") io.stdout.write("spaceapp_postgres\n");
      const action = spec.args.at(-1) === "pull"
        ? "pull"
        : spec.args.includes("--remove-orphans")
          ? "up"
          : spec.args.some((argument) => argument.endsWith("rotate-owner-setup-token.mjs"))
            ? "rotate"
            : "other";
      events.push(`execute:${action}`);
      if (action === "rotate") {
        rotationCall = { spec, io };
        assert.match(io.input, /^[A-Za-z0-9_-]{40,}\n$/);
      }
      return 0;
    }
  }), 0);

  const installedToken = (await readFile(join(root, "secrets", "setup-token"), "utf8")).trim();
  assert.notEqual(installedToken, initialToken);
  assert.equal(rotationCall.io.input, `${installedToken}\n`);
  assert.doesNotMatch(JSON.stringify(rotationCall.spec), new RegExp(installedToken));
  assert.equal(readinessChecks, 2);
  assert.ok(events.indexOf("execute:up") < events.indexOf("request:http://127.0.0.1:4911/readyz"));
  assert.ok(events.indexOf("request:http://127.0.0.1:4911/api/setup/status") < events.indexOf("execute:rotate"));
  assert.match(
    stdout.value(),
    new RegExp(`One-time setup token: ${installedToken}\\nThe page that opens fills it in; if it does not, paste it into the "One-time setup token" field`)
  );
  assert.match(
    stdout.value(),
    /If it expires, run: npx(?:\.cmd)? --yes run-spaceapp@latest owner rotate-setup-token/
  );
  assert.ok(stdout.value().lastIndexOf(installedToken) > stdout.value().lastIndexOf("SpaceApp is ready"));
  assert.equal(stderr.value(), "");
});

test("install recovers when an initial readiness HTTP request times out", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-readiness-timeout-"));
  await initializeInstallation(root, { version: "0.1.23", profile: "light" });
  const stdout = capture();
  const stderr = capture();
  let readinessAttempts = 0;

  assert.equal(await run(["install", "--no-open"], {
    home: root,
    installRoot: root,
    platform: "linux",
    arch: "x64",
    env: { SPACEAPP_HOME: root, SPACEAPP_READY_ATTEMPT_TIMEOUT_MS: "25" },
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin("y"),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => ({ code: 0, reexecuted: false }),
    prepareDockerPath: async () => null,
    sleep: async () => {},
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; },
    request: async (url, options = {}) => {
      if (url.endsWith("/readyz")) {
        readinessAttempts += 1;
        if (readinessAttempts === 1) {
          return new Promise((_resolve, reject) => {
            if (options.signal) {
              options.signal.addEventListener("abort", () => {
                const err = new Error("The operation was aborted");
                err.name = "AbortError";
                reject(err);
              }, { once: true });
            }
          });
        }
        return jsonResponse({ ok: true });
      }
      if (url.endsWith("/api/setup/status")) {
        return jsonResponse({ setupRequired: false, expiresAt: null });
      }
      throw new Error(`Unexpected URL ${url}`);
    }
  }), 0);

  assert.equal(readinessAttempts, 2);
  assert.match(stdout.value(), /SpaceApp is ready at http:\/\/127\.0\.0\.1:4911/);
  assert.match(stdout.value(), /Existing SpaceApp database detected/);
  assert.match(stdout.value(), /owner reset-password/);
  assert.match(stdout.value(), /factory-reset/);
});

test("install retains the host token and prints no secret when database rotation fails", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-install-token-rejected-"));
  await initializeInstallation(root, { version: "0.1.23", profile: "light" });
  const initialToken = (await readFile(join(root, "secrets", "setup-token"), "utf8")).trim();
  const stdout = capture();
  const stderr = capture();

  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin("y"),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => ({ code: 0, reexecuted: false }),
    prepareDockerPath: async () => null,
    request: readyUnclaimedRequest,
    sleep: async () => {},
    execute: async (spec, io) => {
      if (spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n");
      return spec.args.some((argument) => argument.endsWith("rotate-owner-setup-token.mjs")) ? 41 : 0;
    }
  }), 41);

  assert.equal(
    (await readFile(join(root, "secrets", "setup-token"), "utf8")).trim(),
    initialToken
  );
  assert.doesNotMatch(stdout.value(), /One-time setup token:/);
  assert.match(stderr.value(), /fresh owner setup token could not be created/i);
});

test("install explains recovery when the database accepts a token that cannot be saved locally", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-install-token-write-failed-"));
  await initializeInstallation(root, { version: "0.1.23", profile: "light" });
  const initialToken = (await readFile(join(root, "secrets", "setup-token"), "utf8")).trim();
  const stdout = capture();
  const stderr = capture();

  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin("y"),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => ({ code: 0, reexecuted: false }),
    prepareDockerPath: async () => null,
    request: readyUnclaimedRequest,
    sleep: async () => {},
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; },
    persistSetupToken: async () => {
      throw new Error("read-only filesystem");
    }
  }), 1);

  assert.equal(
    (await readFile(join(root, "secrets", "setup-token"), "utf8")).trim(),
    initialToken
  );
  assert.doesNotMatch(stdout.value(), /One-time setup token:/);
  assert.match(stderr.value(), /accepted a new setup token.*could not be saved locally/is);
  assert.match(
    stderr.value(),
    /npx(?:\.cmd)? --yes run-spaceapp@latest owner rotate-setup-token/i
  );
});

test("install does not rotate or print a setup token after the owner is already claimed", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-install-claimed-"));
  const stdout = capture();
  const calls = [];
  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: capture().stream,
    stdin: ttyStdin(...FRESH_APPROVALS),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => ({ code: 0, reexecuted: false }),
    prepareDockerPath: async () => null,
    request: async (url) => url.endsWith("/readyz")
      ? jsonResponse({ ok: true })
      : jsonResponse({ setupRequired: false, expiresAt: null }),
    sleep: async () => {},
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      calls.push(spec);
      return 0;
    }
  }), 0);

  assert.equal(calls.some((spec) => spec.args.includes("rotate-owner-setup-token.mjs")), false);
  assert.doesNotMatch(stdout.value(), /One-time setup token:/);
});

test("install fails visibly when application readiness never arrives", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-install-not-ready-"));
  const stdout = capture();
  const stderr = capture();
  const composeActions = [];
  let readinessChecks = 0;
  let sleepCalls = 0;
  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin(...FRESH_APPROVALS),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => ({ code: 0, reexecuted: false }),
    prepareDockerPath: async () => null,
    request: async (url) => {
      assert.match(url, /\/readyz$/);
      readinessChecks += 1;
      return jsonResponse({ ok: false }, 503);
    },
    sleep: async () => {
      sleepCalls += 1;
    },
    execute: async (spec, io) => {
      if (spec.args.at(-1) === "ps") {
        composeActions.push("status");
        io.stdout?.write("spaceapp-core running\n");
      }
      if (spec.args.includes("logs")) {
        composeActions.push("logs");
        io.stderr?.write("spaceapp-core | startup failed visibly\n");
      }
      if (spec.args.at(-1) === "down") {
        composeActions.push("down");
      }
      return 0;
    }
  }), 1);

  assert.equal(readinessChecks, 301);
  assert.equal(sleepCalls, 300);
  assert.match(stdout.value(), /Still waiting for SpaceApp services \(30 seconds elapsed; up to 10 minutes\)/i);
  assert.match(stdout.value(), /Showing recent startup logs after 120 seconds/i);
  assert.match(stdout.value(), /spaceapp-core running/i);
  assert.match(stderr.value(), /did not become ready within 10 minutes/i);
  assert.match(stderr.value(), /Collecting SpaceApp service status and recent logs before rollback/i);
  assert.match(stderr.value(), /spaceapp-core \| startup failed visibly/i);
  assert.ok(composeActions.indexOf("status") < composeActions.indexOf("logs"));
  assert.ok(composeActions.indexOf("logs") < composeActions.indexOf("down"));
  assert.doesNotMatch(stdout.value(), /SpaceApp is ready/);
});

test("readiness progress diagnostics cannot abort an otherwise successful install", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-readiness-diagnostics-"));
  const stdout = capture();
  const stderr = capture();
  let readinessChecks = 0;
  let statusCalls = 0;
  let logCalls = 0;

  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin(...FRESH_APPROVALS),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => ({ code: 0, reexecuted: false }),
    prepareDockerPath: async () => null,
    request: async (url) => {
      if (!url.endsWith("/readyz")) {
        return jsonResponse({ setupRequired: false, expiresAt: null });
      }
      readinessChecks += 1;
      return readinessChecks >= 61
        ? jsonResponse({ ok: true })
        : jsonResponse({ ok: false }, 503);
    },
    sleep: async () => {},
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      if (spec.args.at(-1) === "ps") {
        statusCalls += 1;
        if (statusCalls === 1) throw new Error("status transport closed");
      }
      if (spec.args.includes("logs")) {
        logCalls += 1;
        if (logCalls === 1) throw new Error("logs transport closed");
      }
      return 0;
    }
  }), 0);

  assert.equal(readinessChecks, 61);
  assert.equal(statusCalls, 4);
  assert.equal(logCalls, 1);
  assert.match(stderr.value(), /could not collect status diagnostics.*status transport closed/i);
  assert.match(stderr.value(), /could not collect logs diagnostics.*logs transport closed/i);
  assert.match(stdout.value(), /SpaceApp is ready/i);
});

test("install accepts 7.4 GiB usable memory on an 8 GB-class CachyOS laptop and reaches Docker startup", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-install-cachyos-memory-"));
  const stdout = capture();
  const stderr = capture();
  let dockerStartupReached = false;

  assert.equal(await run(["install", "--profile", "small", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin(...FRESH_APPROVALS),
    inspectResources: async () => cachyOsEightGigabyteClassLaptop,
    ensureDocker: async () => {
      dockerStartupReached = true;
      return { code: 0, reexecuted: false };
    },
    prepareDockerPath: async () => null,
    request: readyUnclaimedRequest,
    sleep: async () => {},
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  }), 0);

  assert.match(stdout.value(), /Selected profile: small \(7\.4 GiB system memory detected\)/i);
  assert.match(stdout.value(), /PASS Memory: 7\.4 GiB available; 7 GiB usable \(8 GB-class system\) required/i);
  assert.equal(dockerStartupReached, true);
  assert.equal(stderr.value(), "");
});

test("install accepts the usable memory reported by an 8 GB-class Linux guest", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-install-light-"));
  const stdout = capture();
  const stderr = capture();
  const calls = [];
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin(...FRESH_APPROVALS),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    request: readyUnclaimedRequest,
    sleep: async () => {},
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      calls.push(spec);
      return 0;
    }
  };

  assert.equal(await run(["install", "--profile", "auto", "--no-open"], options), 0);
  assert.equal((JSON.parse(await readFile(join(root, "config.json"), "utf8"))).profile, "small");
  assert.match(stdout.value(), /Selected profile: small.*7\.7 GiB/i);
  assert.match(stdout.value(), /SpaceApp is ready at http:\/\/127\.0\.0\.1:4911/);
  assert.deepEqual(calls.filter(call => !call.timeoutMs).map((call) => [
    call.command,
    ...call.args.slice(-2).map((argument) =>
      argument.endsWith("compose.host-access.yml") ? "compose.host-access.yml" : argument
    )
  ]), [
    ["docker", "compose.host-access.yml", "pull"],
    ["docker", "-d", "--remove-orphans"],
    ["docker", "scripts/rotate-owner-setup-token.mjs", "--stdin"],
    ["docker", "--force", "spaceapp-browser"],
    ["docker", "--force", "temporal"]
  ]);
  assert.doesNotMatch(calls.filter(call => !call.timeoutMs).map((call) => `${call.command} ${call.args.join(" ")}`).join("\n"), /xdg-open/);
  assert.equal(calls.find((call) => call.args.includes("pull")).args.includes("--profile"), false);

  const second = capture();
  assert.equal(await run(["install", "--profile", "auto", "--no-open"], {
    ...options,
    stdin: ttyStdin("2", "y"),
    stdout: second.stream
  }), 0);
  assert.match(second.value(), /runtime repaired/i);
  assert.equal((JSON.parse(await readFile(join(root, "config.json"), "utf8"))).profile, "small");
});

test("enabling workflows reinitializes a retained Temporal container before starting the worker", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-enable-workflows-"));
  await initializeInstallation(root, {version: RUNTIME_VERSION, profile: "small"});
  const secret = await readFile(join(root, "secrets", "session-secret"));
  let temporalReinitialized = false;
  let workerStartObserved = false;
  assert.equal(await run(["install", "--profile", "medium", "--no-open"], {
    env: {SPACEAPP_HOME: root}, platform: "linux", stdin: ttyStdin("y"),
    stdout: capture().stream, stderr: capture().stream,
    inspectResources: async () => ({cpuCount: 8, totalMemoryBytes: 16 * 1024**3, freeDiskBytes: 20 * 1024**3}),
    ensureDocker: async () => ({code: 0, reexecuted: false}),
    request: readyUnclaimedRequest, sleep: async () => {},
    execute: async spec => {
      if (spec.args?.slice(-4).join(" ") === "up -d --force-recreate temporal") temporalReinitialized = true;
      if (spec.args?.slice(-3).join(" ") === "up -d --remove-orphans") {
        assert.equal(temporalReinitialized, true, "namespace initialization must run before the worker starts");
        workerStartObserved = true;
      }
      return 0;
    }
  }), 0);
  assert.equal(workerStartObserved, true);
  assert.equal(JSON.parse(await readFile(join(root, "config.json"), "utf8")).profile, "medium");
  assert.deepEqual(await readFile(join(root, "secrets", "session-secret")), secret);
});

test("small repair removes disabled workflow services while preserving secrets and workspaces", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-small-repair-"));
  const initialized = await initializeInstallation(root, {version: RUNTIME_VERSION, profile: "small"});
  const workspace = await mkdtemp(join(tmpdir(), "spaceapp-retained-work-"));
  await saveConfig(root, await addWorkspace(initialized.config, workspace));
  const before = await readFile(join(root, "secrets", "session-secret"));
  const workspaces = JSON.parse(await readFile(join(root, "config.json"), "utf8")).workspaces;
  const calls = [];
  assert.equal(await run(["repair"], {
    env: {SPACEAPP_HOME: root}, platform: "linux", stdin: ttyStdin("y"),
    stdout: capture().stream, stderr: capture().stream,
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => ({code: 0, reexecuted: false}),
    request: readyUnclaimedRequest, sleep: async () => {},
    execute: async spec => {calls.push(spec);return 0;}
  }), 0);
  assert.ok(calls.some(spec => spec.args?.slice(-4).join(" ") === "rm --stop --force temporal"));
  assert.ok(calls.some(spec => spec.args?.slice(-4).join(" ") === "rm --stop --force spaceapp-browser"));
  assert.ok(calls.every(spec => !spec.args?.includes("--volumes")));
  assert.deepEqual(await readFile(join(root, "secrets", "session-secret")), before);
  assert.deepEqual(JSON.parse(await readFile(join(root, "config.json"), "utf8")).workspaces, workspaces);
});

test("host-root install is rejected on non-Linux hosts before Docker or installation state", async () => {
  for (const platform of ["darwin", "win32"]) {
    const root = await mkdtemp(join(tmpdir(), `spaceapp-cli-host-root-${platform}-`));
    const calls = {
      prepareDockerPath: 0,
      inspectResources: 0,
      ensureDocker: 0,
      execute: 0
    };

    await assert.rejects(
      () => run(["install", "--access", "host-root", "--no-open"], {
        env: { SPACEAPP_HOME: root },
        platform,
        stdout: capture().stream,
        stderr: capture().stream,
        stdin: ttyStdin(...(platform === "win32" ? FRESH_APPROVALS_WINDOWS : FRESH_APPROVALS_MAC)),
        prepareDockerPath: async () => {
          calls.prepareDockerPath += 1;
        },
        inspectResources: async () => {
          calls.inspectResources += 1;
          return eightGigabyteClassLinuxGuest;
        },
        ensureDocker: async () => {
          calls.ensureDocker += 1;
          return { code: 0, reexecuted: false };
        },
        execute: async () => {
          calls.execute += 1;
          return 0;
        }
      }),
      /host-root access is supported only on Linux/i
    );

    assert.deepEqual(calls, {
      prepareDockerPath: 0,
      inspectResources: 1,
      ensureDocker: 0,
      execute: platform === "win32" ? 1 : 0
    });
    await assert.rejects(() => readFile(join(root, "config.json"), "utf8"));
  }
});

test("container secrets are world-readable so non-root container users can mount them", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-secret-modes-"));
  await initializeInstallation(root, {
    version: "0.1.0",
    profile: "light"
  });
  for (const name of ["postgres-password", "database-url", "session-secret", "setup-token"]) {
    const metadata = await stat(join(root, "secrets", name));
    assert.equal(metadata.isFile(), true);
    if (process.platform !== "win32") {
      assert.equal(metadata.mode & 0o777, 0o644);
    }
  }
  await chmod(join(root, "secrets", "postgres-password"), 0o600);
  await initializeInstallation(root, {
    version: "0.1.0",
    profile: "light"
  });
  const repaired = await stat(join(root, "secrets", "postgres-password"));
  if (process.platform !== "win32") {
    assert.equal(repaired.mode & 0o777, 0o644);
  }
});

test("the pane bridge secret is random per install, 0600, kept across runs and rotated only by deleting it (1.2.0)", async () => {
  const roots = [await mkdtemp(join(tmpdir(), "spaceapp-agent-secret-a-")), await mkdtemp(join(tmpdir(), "spaceapp-agent-secret-b-"))];
  for (const root of roots) await initializeInstallation(root, {version: "0.1.0", profile: "light"});
  const path = root => join(root, "secrets", "agent-token-secret");
  const first = await readFile(path(roots[0]), "utf8");
  assert.match(first, /^[A-Za-z0-9_-]{64}$/);
  assert.notEqual(await readFile(path(roots[1]), "utf8"), first);
  if (process.platform !== "win32") assert.equal((await stat(path(roots[0]))).mode & 0o777, 0o600);
  await chmod(path(roots[0]), 0o644);
  await initializeInstallation(roots[0], {version: "0.1.0", profile: "light"});
  assert.equal(await readFile(path(roots[0]), "utf8"), first);
  if (process.platform !== "win32") assert.equal((await stat(path(roots[0]))).mode & 0o777, 0o600);
  await rm(path(roots[0]));
  await initializeInstallation(roots[0], {version: "0.1.0", profile: "light"});
  assert.notEqual(await readFile(path(roots[0]), "utf8"), first);
});

test("update and repair make the pane bridge secret a 1.1.x install lacks, and keep an existing one (1.2.0)", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-agent-secret-update-"));
  await initializeInstallation(root, {version: "0.1.0", profile: "light"});
  const path = join(root, "secrets", "agent-token-secret");
  const config = await loadConfig(root);
  await rm(path);
  await commitInstallation(root, config); // update (performUpdate)
  const made = await readFile(path, "utf8");
  assert.match(made, /^[A-Za-z0-9_-]{64}$/);
  if (process.platform !== "win32") assert.equal((await stat(path)).mode & 0o777, 0o600);
  await writeRuntimeFiles(root, config); // repair (repairRuntime)
  assert.equal(await readFile(path, "utf8"), made);
  await rm(path);
  await writeRuntimeFiles(root, config); // rotation: delete, then repair
  assert.notEqual(await readFile(path, "utf8"), made);
});

test("an existing host-root installation is rejected on non-Linux hosts before Docker preparation", async () => {
  for (const platform of ["darwin", "win32"]) {
    const root = await mkdtemp(join(tmpdir(), `spaceapp-cli-existing-host-root-${platform}-`));
    await initializeInstallation(root, {
      version: "0.1.17",
      profile: "light",
      accessMode: "host-root"
    });
    const configBefore = await readFile(join(root, "config.json"), "utf8");
    const calls = {
      prepareDockerPath: 0,
      inspectResources: 0,
      ensureDocker: 0,
      execute: 0
    };

    await assert.rejects(
      () => run(["install", "--no-open"], {
        env: { SPACEAPP_HOME: root },
        platform,
        stdout: capture().stream,
        stderr: capture().stream,
        stdin: ttyStdin("y"),
        prepareDockerPath: async () => {
          calls.prepareDockerPath += 1;
        },
        inspectResources: async () => {
          calls.inspectResources += 1;
          return eightGigabyteClassLinuxGuest;
        },
        ensureDocker: async () => {
          calls.ensureDocker += 1;
          return { code: 0, reexecuted: false };
        },
        execute: async () => {
          calls.execute += 1;
          return 0;
        }
      }),
      /host-root access is supported only on Linux/i
    );

    assert.deepEqual(calls, {
      prepareDockerPath: 0,
      inspectResources: 1,
      ensureDocker: 0,
      execute: 0
    });
    assert.equal(await readFile(join(root, "config.json"), "utf8"), configBefore);
  }
});

test("the matching x64 candidate enables Linux host-root through the normal install path", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-matching-host-root-"));
  const calls = {
    prepareDockerPath: 0,
    inspectResources: 0,
    ensureDocker: 0,
    execute: 0
  };

  assert.equal(await run(["install", "--access", "host-root", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: capture().stream,
    stderr: capture().stream,
    stdin: ttyStdin(...FRESH_APPROVALS),
    hostRootRuntimeCompatible: true,
    prepareDockerPath: async () => {
      calls.prepareDockerPath += 1;
    },
    inspectResources: async () => {
      calls.inspectResources += 1;
      return eightGigabyteClassLinuxGuest;
    },
    ensureDocker: async () => {
      calls.ensureDocker += 1;
      return { code: 0, reexecuted: false };
    },
    request: async (url) => url.endsWith("/readyz")
      ? jsonResponse({ ok: true })
      : jsonResponse({ setupRequired: false, expiresAt: null }),
    sleep: async () => {},
    execute: async () => {
      calls.execute += 1;
      return 0;
    }
  }), 0);

  assert.deepEqual(calls, {
    prepareDockerPath: 1,
    inspectResources: 3,
    ensureDocker: 1,
    execute: 12
  });
  assert.equal(
    JSON.parse(await readFile(join(root, "config.json"), "utf8")).accessMode,
    "host-root"
  );
});

test("install enables, preserves, and removes Linux host-root access without deleting secrets", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-host-root-transition-"));
  await initializeInstallation(root, {
    version: "0.1.14",
    profile: "light"
  });
  const secretBefore = await readFile(join(root, "secrets", "session-secret"), "utf8");
  const installArgs = [];
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    hostRootRuntimeCompatible: true,
    stdout: capture().stream,
    stderr: capture().stream,
    stdin: ttyStdin("y"),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async (input) => {
      installArgs.push(input.installArgs);
      return { code: 0, reexecuted: false };
    },
    prepareDockerPath: async () => null,
    request: async (url) => url.endsWith("/readyz")
      ? jsonResponse({ ok: true })
      : jsonResponse({ setupRequired: false, expiresAt: null }),
    sleep: async () => {},
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  };

  const enableOutput = capture();
  const enableWarning = capture();
  assert.equal(await run(["install", "--access", "host-root", "--no-open"], {
    ...options,
    stdin: ttyStdin("y"),
    stdout: enableOutput.stream,
    stderr: enableWarning.stream
  }), 0);
  assert.equal(
    (JSON.parse(await readFile(join(root, "config.json"), "utf8"))).accessMode,
    "host-root"
  );
  assert.match(await readFile(join(root, "compose.host-access.yml"), "utf8"), /target: "\/host"/);
  assert.match(enableOutput.value(), /Access: isolated -> host-root/);
  assert.match(enableWarning.value(), /WARNING.*host-root.*entire Linux host/i);
  assert.equal(installArgs[0].requestedAccessMode, "host-root");

  const refreshOutput = capture();
  const refreshWarning = capture();
  assert.equal(await run(["install", "--no-open"], {
    ...options,
    stdin: ttyStdin("2", "y"),
    stdout: refreshOutput.stream,
    stderr: refreshWarning.stream
  }), 0);
  assert.equal(
    (JSON.parse(await readFile(join(root, "config.json"), "utf8"))).accessMode,
    "host-root"
  );
  assert.match(refreshOutput.value(), /runtime repaired/i);

  const isolateOutput = capture();
  assert.equal(await run(["install", "--access=isolated", "--no-open"], {
    ...options,
    stdin: ttyStdin("y"),
    stdout: isolateOutput.stream
  }), 0);
  assert.equal(
    (JSON.parse(await readFile(join(root, "config.json"), "utf8"))).accessMode,
    "isolated"
  );
  assert.equal(await readFile(join(root, "compose.host-access.yml"), "utf8"), "services: {}\n");
  assert.match(isolateOutput.value(), /Access: host-root -> isolated/);
  assert.equal(installArgs.at(-1).requestedAccessMode, "isolated");
  assert.equal(await readFile(join(root, "secrets", "session-secret"), "utf8"), secretBefore);
});

test("Windows launcher .2 upgrades a 0.1.10 standard install to runtime .2 light without changing persistent state", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-stale-upgrade-"));
  const workspace = await mkdtemp(join(tmpdir(), "spaceapp-cli-stale-workspace-"));
  const initialized = await initializeInstallation(root, {
    version: "0.1.10",
    profile: "standard"
  });
  const staleConfig = await addWorkspace(initialized.config, workspace);
  await saveConfig(root, staleConfig);
  await writeCredential(root, "gemini", "fixture-provider-credential");

  const preservedPaths = [
    "secrets/postgres-password",
    "secrets/database-url",
    "secrets/session-secret",
    "secrets/setup-token",
    "secrets/providers/gemini.key"
  ];
  const preservedFiles = new Map(await Promise.all(
    preservedPaths.map(async (path) => [path, await readFile(join(root, path), "utf8")])
  ));
  const composeBefore = await readFile(join(root, "compose.yml"), "utf8");
  const projectBefore = composeProjectName(root);
  const calls = [];
  const powershellOperations = [];
  const stagedStateRoots = new Set();
  const stdout = capture();
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "win32",
    stdout: stdout.stream,
    stderr: capture().stream,
    stdin: ttyStdin("y", ""),
    inspectResources: async () => ({
      ...eightGigabyteClassLinuxGuest,
      totalMemoryBytes: 64 * 1024 ** 3
    }),
    ensureDocker: async () => ({ code: 0, reexecuted: false }),
    prepareDockerPath: async () => null,
    request: async (url) => url.endsWith("/readyz")
      ? jsonResponse({ ok: true })
      : jsonResponse({ setupRequired: false, expiresAt: null }),
    sleep: async () => {},
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      if (spec.operation) { powershellOperations.push(spec.operation); return 1; }
      calls.push(spec);
      const envFileIndex = spec.args.indexOf("--env-file");
      if (envFileIndex !== -1) {
        const stagedStateRoot = dirname(spec.args[envFileIndex + 1]);
        assert.equal(
          spec.args[spec.args.indexOf("--project-directory") + 1],
          root
        );
        if (stagedStateRoot !== root) {
          stagedStateRoots.add(stagedStateRoot);
          assert.match(
            await readFile(join(stagedStateRoot, "runtime.env"), "utf8"),
            new RegExp(`^SPACEAPP_IMAGE_TAG=${RUNTIME_VERSION}$`, "m")
          );
        }
      }
      return 0;
    }
  };

  assert.equal(await run(["install", "--profile", "light", "--no-open"], options), 0);
  // A successful Windows install clears a RunOnce resume an earlier run left (rc5 Windows 19/12).
  assert.deepEqual(powershellOperations, ["unregister-spaceapp-resume"]);
  // The plan's approval stored a RunOnce continuation; the finished install consumed it, so a later rerun asks again.
  await assert.rejects(() => readFile(join(root, "var", "runonce-continuation.json"), "utf8"));

  const upgradedConfig = JSON.parse(await readFile(join(root, "config.json"), "utf8"));
  assert.equal(upgradedConfig.version, RUNTIME_VERSION);
  assert.equal(upgradedConfig.previousVersion, "0.1.10");
  assert.equal(upgradedConfig.profile, "light");
  assert.deepEqual(upgradedConfig.workspaces, staleConfig.workspaces);
  for (const [path, content] of preservedFiles) {
    assert.equal(await readFile(join(root, path), "utf8"), content);
  }
  assert.equal(await readFile(join(root, "compose.yml"), "utf8"), composeBefore);
  assert.equal(composeProjectName(root), projectBefore);
  assert.equal(calls.some((spec) => spec.args.includes("down")), false);
  assert.equal(calls.some((spec) => spec.args.includes("--volumes")), false);
  const browserCleanup = calls.find((spec) =>
    spec.args.slice(-4).join(" ") === "rm --stop --force spaceapp-browser"
  );
  assert.equal(browserCleanup, undefined, "light keeps the standard profile's browser (light browser step 6)");
  for (const spec of calls.filter(spec => spec.args.includes("compose"))) {
    assert.equal(spec.args[spec.args.indexOf("--project-name") + 1], projectBefore);
  }
  assert.match(stdout.value(), new RegExp(`Launcher version: ${CURRENT_VERSION}`));
  assert.match(stdout.value(), new RegExp(`Runtime image version: 0\\.1\\.10 -> ${RUNTIME_VERSION}`));
  assert.match(stdout.value(), /Profile: standard -> light/);
  assert.match(stdout.value(), /data.*workspaces.*credentials.*secrets.*persistent Docker volumes/i);

  const refreshOutput = capture();
  const refreshCallStart = calls.length;
  assert.equal(await run(["install", "--profile", "light", "--no-open"], {
    ...options,
    stdin: ttyStdin("2", "y"),
    stdout: refreshOutput.stream
  }), 0);
  const refreshedConfig = JSON.parse(await readFile(join(root, "config.json"), "utf8"));
  assert.equal(refreshedConfig.version, RUNTIME_VERSION);
  assert.equal(refreshedConfig.previousVersion, "0.1.10");
  assert.equal(refreshedConfig.profile, "light");
  assert.deepEqual(refreshedConfig.workspaces, staleConfig.workspaces);
  for (const [path, content] of preservedFiles) {
    assert.equal(await readFile(join(root, path), "utf8"), content);
  }
  assert.equal(await readFile(join(root, "compose.yml"), "utf8"), composeBefore);
  assert.equal(composeProjectName(root), projectBefore);
  const refreshCalls = calls.slice(refreshCallStart);
  assert.equal(refreshCalls.some((spec) => spec.args.includes("down")), false);
  assert.equal(refreshCalls.some((spec) => spec.args.includes("--volumes")), false);
  assert.equal(
    refreshCalls.some((spec) =>
      spec.args.includes("pull") || spec.args.includes("--force-recreate")
    ),
    true,
    "idempotent refreshes must repair the runtime through pull and forced recreation"
  );
  assert.equal(stagedStateRoots.size, 1);
  for (const stagedStateRoot of stagedStateRoots) {
    await assert.rejects(() => readFile(join(stagedStateRoot, "runtime.env"), "utf8"));
  }
  assert.match(refreshOutput.value(), /runtime repaired/i);
});

test("a failed upgrade preserves the committed installation state", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-failed-upgrade-"));
  await initializeInstallation(root, {
    version: "0.1.10",
    profile: "standard"
  });
  const statePaths = [
    "config.json",
    "runtime.env",
    "compose.yml",
    "compose.workspaces.yml",
    "compose.host-access.yml"
  ];
  const committedState = new Map(await Promise.all(
    statePaths.map(async (path) => [path, await readFile(join(root, path), "utf8")])
  ));

  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: capture().stream,
    stderr: capture().stream,
    stdin: ttyStdin("y"),
    inspectResources: async () => ({
      ...eightGigabyteClassLinuxGuest,
      cpuCount: 1
    }),
    prepareDockerPath: async () => null,
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  }), 1);

  for (const [path, content] of committedState) {
    assert.equal(await readFile(join(root, path), "utf8"), content);
  }
});

test("failures before cutover preserve configuration; failures after cutover retain current data for repair", async () => {
  for (const failure of ["pull", "up", "readiness", "browser-cleanup"]) {
    const root = await mkdtemp(join(tmpdir(), `spaceapp-cli-${failure}-failure-`));
    await initializeInstallation(root, {
      version: "0.1.10",
      profile: "standard"
    });
    const statePaths = [
      "config.json",
      "runtime.env",
      "compose.yml",
      "compose.workspaces.yml",
      "compose.host-access.yml",
      "secrets/setup-token"
    ];
    const committedState = new Map(await Promise.all(
      statePaths.map(async (path) => [path, await readFile(join(root, path), "utf8")])
    ));
    const stagedStateRoots = new Set();

    // small drops the standard profile's browser (light keeps it since light browser step 6).
    const code = await run(["install", "--profile", "small", "--no-open"], {
      env: { SPACEAPP_HOME: root },
      platform: "linux",
      stdout: capture().stream,
      stderr: capture().stream,
      stdin: ttyStdin("y"),
      inspectResources: async () => eightGigabyteClassLinuxGuest,
      ensureDocker: async () => ({ code: 0, reexecuted: false }),
      prepareDockerPath: async () => null,
      request: async (url) => url.endsWith("/readyz")
        ? jsonResponse({ ok: failure !== "readiness" }, failure === "readiness" ? 503 : 200)
        : jsonResponse({
          setupRequired: failure === "browser-cleanup",
          expiresAt: failure === "browser-cleanup" ? "2099-07-23T12:15:00.000Z" : null
        }),
      sleep: async () => {},
      execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
        const envFileIndex = spec.args.indexOf("--env-file");
        if (envFileIndex !== -1) {
          if (!spec.timeoutMs) stagedStateRoots.add(dirname(spec.args[envFileIndex + 1]));
        }
        if (failure === "pull" && spec.args.at(-1) === "pull") return 41;
        if (failure === "up" && spec.args.includes("--remove-orphans")) return 42;
        if (
          failure === "browser-cleanup" &&
          spec.args.slice(-4).join(" ") === "rm --stop --force spaceapp-browser"
        ) return 43;
        return 0;
      }
    });

    assert.equal(
      code,
      failure === "pull" ? 41 : failure === "up" ? 42 : failure === "browser-cleanup" ? 43 : 1
    );
    for (const [path, content] of committedState) {
      // After the rotate the file holds the token the database took (step 6b), so a cleanup failure leaves them matching.
      if(path==='secrets/setup-token'&&failure==='browser-cleanup')assert.notEqual(await readFile(join(root, path), "utf8"), content);
      else if(failure==='pull'||path==='secrets/setup-token')assert.equal(await readFile(join(root, path), "utf8"), content);
    }
    const actual=JSON.parse(await readFile(join(root,'config.json'),'utf8'));
    assert.equal(actual.version,failure==='pull'?'0.1.10':RUNTIME_VERSION);
    assert.equal(stagedStateRoots.has(root), failure !== "pull");
    const temporaryStateRoots = [...stagedStateRoots].filter(
      (stateRoot) => stateRoot !== root
    );
    assert.equal(temporaryStateRoots.length, 1);
    for (const stagedStateRoot of temporaryStateRoots) {
      await assert.rejects(() => readFile(join(stagedStateRoot, "runtime.env"), "utf8"));
    }
  }
});

test("a failed host-root upgrade retains current data and repairs using the previous isolated access mode", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-host-root-rollback-"));
  await initializeInstallation(root, {
    version: "0.1.14",
    profile: "light",
    accessMode: "isolated"
  });
  const stderr = capture();
  const upAccessModes = [];
  const upStateRoots = [];

  const code = await run(["install", "--access", "host-root", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    hostRootRuntimeCompatible: true,
    stdout: capture().stream,
    stderr: stderr.stream,
    stdin: ttyStdin("y"),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => ({ code: 0, reexecuted: false }),
    prepareDockerPath: async () => null,
    sleep: async () => {},
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      if (spec.args.includes("--remove-orphans")) {
        const envFileIndex = spec.args.indexOf("--env-file");
        const stateRoot = dirname(spec.args[envFileIndex + 1]);
        upStateRoots.push(stateRoot);
        const hostAccess = await readFile(join(stateRoot, "compose.host-access.yml"), "utf8");
        upAccessModes.push(hostAccess.includes('target: "/host"') ? "host-root" : "isolated");
        return upAccessModes.length === 1 ? 42 : 0;
      }
      return 0;
    }
  });

  assert.equal(code, 42);
  assert.deepEqual(upAccessModes, ["host-root"]);
  assert.notEqual(upStateRoots[0], root);
  assert.equal(
    (JSON.parse(await readFile(join(root, "config.json"), "utf8"))).accessMode,
    "isolated"
  );
  assert.match(stderr.value(), /RECOVERY_REQUIRED/i);
});

test("a failed clean host-root install stops the partially started runtime", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-host-root-clean-failure-"));
  const composeActions = [];

  const code = await run(["install", "--access", "host-root", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    hostRootRuntimeCompatible: true,
    stdout: capture().stream,
    stderr: capture().stream,
    stdin: ttyStdin(...FRESH_APPROVALS),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => ({ code: 0, reexecuted: false }),
    prepareDockerPath: async () => null,
    request: async (url) => url.endsWith("/readyz")
      ? jsonResponse({ ok: false }, 503)
      : jsonResponse({ setupRequired: false, expiresAt: null }),
    sleep: async () => {},
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      if (spec.args.includes("--remove-orphans")) composeActions.push("up");
      if (spec.args.at(-1) === "down") composeActions.push("down");
      return 0;
    }
  });

  assert.equal(code, 1);
  assert.deepEqual(composeActions, ["up", "down"]);
  await assert.rejects(() => readFile(join(root, "config.json"), "utf8"));
});

test("a fresh install turns the web relay on and --no-web-relay keeps it LAN-only", async () => {
  const relayEnv = async (...flags) => {
    const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-web-relay-"));
    let runtimeEnvText = "";
    await run(["install", "--no-open", ...flags], {
      env: { SPACEAPP_HOME: root },
      platform: "linux",
      stdout: capture().stream,
      stderr: capture().stream,
      stdin: ttyStdin(...FRESH_APPROVALS),
      inspectResources: async () => eightGigabyteClassLinuxGuest,
      ensureDocker: async () => ({ code: 0, reexecuted: false }),
      prepareDockerPath: async () => null,
      request: async () => jsonResponse({ ok: false }, 503),
      sleep: async () => {},
      execute: async (spec, io) => {
        if (spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
        if (spec.args?.includes("--remove-orphans")) {
          runtimeEnvText = await readFile(join(dirname(spec.args[spec.args.indexOf("--env-file") + 1]), "runtime.env"), "utf8");
        }
        return 0;
      }
    });
    return /^SPACEAPP_WEB_RELAY_URL=(.*)$/m.exec(runtimeEnvText)?.[1];
  };
  assert.equal(await relayEnv(), "wss://web-relay.oll4.com");
  assert.equal(await relayEnv("--no-web-relay"), "");
});

test("install --with-companions activates the companions compose profile and runtime toggle", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-with-companions-"));
  const composeArgs = [];
  let runtimeEnvText = null;

  const code = await run(["install", "--with-companions", "--access", "host-root", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    hostRootRuntimeCompatible: true,
    stdout: capture().stream,
    stderr: capture().stream,
    stdin: ttyStdin(...FRESH_APPROVALS),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => ({ code: 0, reexecuted: false }),
    prepareDockerPath: async () => null,
    request: async () => jsonResponse({ ok: false }, 503),
    sleep: async () => {},
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      if (spec.args.includes("--remove-orphans")) {
        composeArgs.push(spec.args);
        runtimeEnvText = await readFile(
          join(dirname(spec.args[spec.args.indexOf("--env-file") + 1]), "runtime.env"),
          "utf8"
        );
      }
      return 0;
    }
  });

  assert.equal(code, 1);
  assert.equal(composeArgs.length, 1);
  assert.deepEqual(
    composeArgs[0].slice(composeArgs[0].indexOf("--profile"), composeArgs[0].indexOf("up")),
    ["--profile", "companions"]
  );
  assert.match(runtimeEnvText, /^SPACEAPP_COMPANIONS_ENABLED=true$/m);
});

test("diagnostic command errors never prevent failed-install rollback", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-diagnostic-rollback-"));
  const stderr = capture();
  const composeActions = [];
  let statusCalls = 0;
  let logCalls = 0;

  assert.equal(await run(["install", "--access", "host-root", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    hostRootRuntimeCompatible: true,
    stdout: capture().stream,
    stderr: stderr.stream,
    stdin: ttyStdin(...FRESH_APPROVALS),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => ({ code: 0, reexecuted: false }),
    prepareDockerPath: async () => null,
    request: async () => jsonResponse({ ok: false }, 503),
    sleep: async () => {},
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      if (spec.args.includes("--remove-orphans")) {
        composeActions.push("up");
      }
      if (spec.args.at(-1) === "ps") {
        statusCalls += 1;
        if (statusCalls >= 21) throw new Error("diagnostic status transport closed");
      }
      if (spec.args.includes("logs")) {
        logCalls += 1;
        if (logCalls >= 5) throw new Error("diagnostic logs transport closed");
      }
      if (spec.args.at(-1) === "down") {
        composeActions.push("down");
      }
      return 0;
    }
  }), 1);

  assert.deepEqual(composeActions, ["up", "down"]);
  assert.match(stderr.value(), /could not collect status diagnostics.*transport closed/i);
  assert.match(stderr.value(), /could not collect logs diagnostics.*transport closed/i);
});

test("install states the download size of only the images its profile pulls, before the pull", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-install-size-"));
  const out = capture();
  const manifests = [];
  let pulled = false;
  const request = async (url, options) => {
    if (url.includes("/v2/")) {
      manifests.push(url);
      assert.equal(pulled, false);
      return { status: 200, ok: true, headers: new Headers(), json: async () => ({ config: { digest: `c${manifests.length}`, size: 1e8 }, layers: [] }) };
    }
    return readyUnclaimedRequest(url, options);
  };
  assert.equal(await run(["install", "--profile", "small"], {
    env: { SPACEAPP_HOME: root }, platform: "darwin", stdout: out.stream, stderr: capture().stream,
    stdin: ttyStdin(...FRESH_APPROVALS_MAC), inspectResources: async () => eightGigabyteClassLinuxGuest,
    request, sleep: async () => {},
    execute: async (spec) => { if (spec.args?.at(-1) === "pull") pulled = true; return 0; }
  }), 0);
  assert.match(out.value(), /Downloading 3 images, about 0\.3 GB/);
  assert.ok(!manifests.some((url) => url.includes("spaceapp-browser") || url.includes("temporal")));
});

test("install honors an explicit standard profile and uses the native browser opener", async () => {
  for (const [platform, opener] of [
    ["linux", ["xdg-open", "http://127.0.0.1:4911"]],
    ["darwin", ["open", "http://127.0.0.1:4911"]],
    ["win32", ["powershell.exe", "open-spaceapp-browser", "http://127.0.0.1:4911"]]
  ]) {
    const root = await mkdtemp(join(tmpdir(), `spaceapp-cli-install-${platform}-`));
    const calls = [];
    const options = {
      env: { SPACEAPP_HOME: root },
      platform,
      stdout: capture().stream,
      stderr: capture().stream,
      stdin: ttyStdin(...(platform === "win32" ? FRESH_APPROVALS_WINDOWS : FRESH_APPROVALS_MAC)),
      inspectResources: async () => eightGigabyteClassLinuxGuest,
      request: readyUnclaimedRequest,
      sleep: async () => {},
      execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
        calls.push(spec.operation
          ? [spec.command, spec.operation, spec.env?.SPACEAPP_OPEN_URL]
          : [spec.command, ...spec.args]);
        return 0;
      }
    };

    assert.equal(await run(["install", "--profile", "standard"], options), 0);
    assert.equal((JSON.parse(await readFile(join(root, "config.json"), "utf8"))).profile, "standard");
    const pullCall = calls.find((call) => call.includes("pull"));
    const profileIndex = pullCall.indexOf("--profile");
    assert.equal(pullCall[profileIndex + 1], "standard");
    // The browser opens the setup page with the token in the fragment, so nothing is copied from the terminal.
    const token = (await readFile(join(root, "secrets", "setup-token"), "utf8")).trim();
    assert.deepEqual(calls.at(-1), [...opener.slice(0, -1), `${opener.at(-1)}/#setup-token=${token}`]);
  }
});

test("install succeeds when the native browser opener is unavailable", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-install-headless-"));
  const stdout = capture();
  const stderr = capture();

  assert.equal(await run(["install"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin(...FRESH_APPROVALS),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    request: readyUnclaimedRequest,
    sleep: async () => {},
    execute: async (spec) => spec.command === "xdg-open" ? 127 : 0
  }), 0);

  assert.match(stdout.value(), /SpaceApp is ready at http:\/\/127\.0\.0\.1:4911/);
  assert.match(
    stderr.value(),
    /Could not open SpaceApp automatically\. Open http:\/\/127\.0\.0\.1:4911 manually\.\nOn a remote server, first run on your computer: ssh -L 4911:127\.0\.0\.1:4911 <user>@<server>\n/
  );
  assert.match(stdout.value(), /Or ask Nous in its dock: it answers on the same free model, with no account or key\./);
});

test("install bootstraps missing Docker before running doctor and pulling images", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-install-bootstrap-"));
  const stdout = capture();
  const stderr = capture();
  const calls = [];
  let ensureCalls = 0;

  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "win32",
    arch: "x64",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin(...FRESH_APPROVALS_WINDOWS),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    request: readyUnclaimedRequest,
    sleep: async () => {},
    ensureDocker: async () => {
      ensureCalls += 1;
      return { code: 0, reexecuted: false };
    },
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      calls.push(spec);
      return 0;
    }
  }), 0);

  assert.equal(ensureCalls, 1);
  assert.ok(calls.some((spec) => spec.command === "docker" && spec.args.includes("pull")));
  assert.match(stdout.value(), /SpaceApp is ready at http:\/\/127\.0\.0\.1:4911/);
  assert.equal(stderr.value(), "");
});

test("macOS authorization failure stops the install before SpaceApp image pulls", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-macos-authorization-"));
  const stdout = capture();
  const stderr = capture();
  const calls = [];

  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root, USER: "space-user", PATH: "/usr/bin:/bin" },
    platform: "darwin",
    arch: "x64",
    stdout: stdout.stream,
    stderr: stderr.stream,
    request: offlineRequest,
    stdin: ttyStdin("", "", "", "", "", "y", "yes"),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    prepareDockerPath: async () => null,
    ensureDocker: async (options) => ensureDockerAvailable({
      ...options,
      stdin: Readable.from(["yes\n"]),
      download: async () => {},
      launch: async () => {
        throw new Error("Docker Desktop must not launch after authorization failure.");
      },
      pathExists: async () => false,
      sleep: async () => {}
    }),
    execute: async (spec, io) => {
      calls.push({ spec, io });
      if (spec.command === "docker") return 127;
      if (spec.command === "sudo") return 1;
      return 0;
    }
  }), 1);

  assert.ok(calls.some(({ spec }) => spec.command === "sudo"));
  assert.equal(
    calls.some(({ spec }) =>
      spec.command === "docker" &&
      (spec.args.includes("pull") || spec.args.includes("up"))
    ),
    false
  );
  assert.match(stdout.value(), /password for your Mac administrator account/i);
  assert.match(stderr.value(), /macOS authorization failed/i);
  assert.match(stderr.value(), /No SpaceApp images were downloaded/i);
  assert.match(stderr.value(), /stopped before downloading images/i);
});

test("install does not misreport a failed Docker group re-entry as a pre-download failure", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-install-reentry-failure-"));
  const stderr = capture();

  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: capture().stream,
    stderr: stderr.stream,
    request: offlineRequest,
    stdin: ttyStdin(...FRESH_APPROVALS),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    ensureDocker: async () => {
      stderr.stream.write("The re-entered installer displayed the real runtime failure.\n");
      return { code: 1, reexecuted: true };
    },
    prepareDockerPath: async () => null,
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  }), 1);

  assert.match(stderr.value(), /real runtime failure/i);
  assert.doesNotMatch(stderr.value(), /stopped before downloading images/i);
});

test("Linux Docker group re-entry ends the parent's started install under the same id, once, without asking the wizard again", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-install-reentry-telemetry-"));
  const pings = [];
  const request = async (url, init) => {
    if (url.includes("install-ping")) { pings.push(JSON.parse(init.body)); return jsonResponse({}); }
    return readyUnclaimedRequest(url);
  };
  const execute = async (spec, io) => {
    if (spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n");
    return 0;
  };
  let reentry = null;
  // The parent: telemetry "y", Docker reachable only after the docker group is granted.
  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root, USER: "spaceuser", PATH: "/usr/bin:/bin" },
    platform: "linux",
    stdout: capture().stream,
    stderr: capture().stream,
    stdin: ttyStdin("", "", "", "y", "", "y"),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    prepareDockerPath: async () => null,
    ensureDocker: (options) => ensureDockerAvailable({ ...options, sleep: async () => {} }),
    request,
    sleep: async () => {},
    execute: async (spec, io) => {
      if (spec.command === "sg") { reentry = spec.args[2]; return 0; }
      if (spec.command === "docker" && spec.args.includes("info")) return 1;
      return execute(spec, io);
    }
  }), 0);
  const tokens = [...reentry.matchAll(/'((?:[^']|'\\'')*)'/g)].map((match) => match[1].replaceAll("'\\''", "'"));
  const childEnv = Object.fromEntries(tokens.filter((token) => /^[A-Z_]+=/.test(token)).map((token) => token.split("=")));
  const installId = pings[0].install_id;
  assert.equal(childEnv.SPACEAPP_REENTRY_INSTALL_ID, installId);
  // The child: no typed answers at all, so any wizard prompt would fail the install.
  assert.equal(await run(tokens.slice(tokens.indexOf("install")), {
    env: { SPACEAPP_HOME: root, ...childEnv },
    platform: "linux",
    stdout: capture().stream,
    stderr: capture().stream,
    stdin: ttyStdin(),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    prepareDockerPath: async () => null,
    ensureDocker: async () => ({ code: 0, reexecuted: false }),
    request,
    sleep: async () => {},
    execute
  }), 0);
  assert.deepEqual(pings.map((ping) => [ping.event, ping.install_id]),
    [["install_started", installId], ["install_completed", installId]]);
});

test("Ctrl+C during the image pull reports install_failed at that stage before exiting 130", { timeout: 5_000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-install-sigint-"));
  const pings = [];
  let exitCode;
  const exited = new Promise((resolve) => {
    mock.method(process, "exit", (code) => { exitCode = code; resolve(); });
  });
  try {
    void run(["install", "--no-open"], {
      env: { SPACEAPP_HOME: root },
      platform: "linux",
      stdout: capture().stream,
      stderr: capture().stream,
      stdin: ttyStdin("", "", "", "y", "", "y"),
      inspectResources: async () => eightGigabyteClassLinuxGuest,
      prepareDockerPath: async () => null,
      ensureDocker: async () => ({ code: 0, reexecuted: false }),
      request: async (url, init) => { pings.push(JSON.parse(init.body)); return jsonResponse({}); },
      execute: async (spec) => {
        if (spec.args?.includes("pull")) { process.emit("SIGINT", "SIGINT"); return new Promise(() => {}); }
        return 0;
      }
    });
    await exited;
  } finally {
    mock.restoreAll();
  }
  assert.equal(exitCode, 130);
  assert.deepEqual(pings.map((ping) => [ping.event, ping.stage]), [["install_started", undefined], ["install_failed", "pull"]]);
});

test("install stops before image pulls below the 2 GB class", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-install-small-"));
  const stdout = capture();
  const stderr = capture();
  const calls = [];

  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    request: offlineRequest,
    stdin: ttyStdin(...FRESH_APPROVALS),
    inspectResources: async () => ({
      cpuCount: 4,
      totalMemoryBytes: 1.5 * 1024 ** 3,
      freeDiskBytes: 20 * 1024 ** 3
    }),
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      calls.push(spec);
      return 0;
    }
  }), 1);

  assert.match(
    stderr.value(),
    /FAIL Memory: 1\.5 GiB available; 1\.7 GiB usable \(2 GB-class system\) required/i
  );
  assert.equal(calls.some((call) => call.args.includes("pull")), false);
  assert.equal(calls.some((call) => call.args.includes("up")), false);
});

test("portAvailable sees a port another program listens on, and the same port once it is freed", async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  assert.equal(await portAvailable(port, "127.0.0.1"), false);
  await new Promise((resolve) => server.close(resolve));
  assert.equal(await portAvailable(port, "127.0.0.1"), true);
});

test("a fresh install whose port is taken stops before image pulls and names the port", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-install-port-"));
  const stderr = capture();
  const calls = [];
  const asked = [];
  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: capture().stream,
    stderr: stderr.stream,
    request: offlineRequest,
    stdin: ttyStdin(...FRESH_APPROVALS),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    portFree: async (port, host) => { asked.push([port, host]); return false; },
    execute: async (spec) => { calls.push(spec); return 0; }
  }), 1);
  assert.deepEqual(asked, [[4911, "127.0.0.1"]]);
  assert.match(stderr.value(), /Port 4911 on 127\.0\.0\.1 is already in use by another program/);
  assert.equal(calls.some((call) => call.args?.includes("pull")), false);
});

test("credentials reject argv values and accept only stdin", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-credential-"));
  const stdout = capture();
  const stderr = capture();
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  };
  await run(["init"], { ...options, stdin: ttyStdin("y") });

  await assert.rejects(
    () => run(["credentials", "set", "gemini", "must-not-be-an-argument"], {
      ...options,
      stdin: Readable.from([])
    }),
    /read from stdin/i
  );
  assert.equal(await run(["credentials", "set", "gemini"], {
    ...options,
    stdin: Readable.from(["provider-value\n"])
  }), 0);
  assert.equal(
    await readFile(join(root, "secrets", "providers", "gemini.key"), "utf8"),
    "provider-value"
  );
});

test("credential changes recreate only the isolated CLI service", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-credential-sync-"));
  const stdout = capture();
  const stderr = capture();
  const calls = [];
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      calls.push(spec.args);
      return 0;
    }
  };
  await run(["init"], { ...options, stdin: ttyStdin("y") });

  assert.equal(await run(["credentials", "set", "gemini"], {
    ...options,
    stdin: Readable.from(["provider-value\n"])
  }), 0);
  assert.equal(await run(["credentials", "remove", "gemini"], {
    ...options,
    stdin: Readable.from([])
  }), 0);

  assert.equal(calls.length, 2);
  for (const args of calls) {
    assert.deepEqual(args.slice(-5), [
      "up", "-d", "--no-deps", "--force-recreate", "spaceapp-cli"
    ]);
  }
});

test("Claude installation is explicit, owner-initiated, and fixed to the reviewed package", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-provider-install-"));
  const stdout = capture();
  const stderr = capture();
  const calls = [];
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin("y"),
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      calls.push(spec.args);
      return 0;
    }
  };
  await run(["init"], options);

  assert.equal(await run(["provider", "install", "claude"], options), 0);
  assert.deepEqual(calls[0].slice(-12, -2), [
    "run", "--rm", "--no-deps", "--user", "10001:10001",
    "--entrypoint", "sh", "spaceapp-cli", "-c", calls[0].at(-3)
  ]);
  assert.deepEqual(calls[0].slice(-2), ["sh", "@anthropic-ai/claude-code@2.1.301"]);
  // npm 11 warns about (and will block) install scripts not approved in package.json allowScripts; Claude Code's
  // postinstall puts its native binary in place, so the vendor project approves exactly the pinned version first.
  const script = calls[0].at(-3);
  assert.match(script, /^\[ ! -f \/app\/deploy\/docker\/provider-locks\/claude\.json \] \|\| exec node \/app\/deploy\/docker\/provider-install\.mjs claude --reinstall; /);
  assert.match(script, /manifest\.allowScripts=\{\.\.\.manifest\.allowScripts,\[process\.argv\[1\]\]:true\}/);
  assert.match(script, /" && exec npm install --prefix \/var\/lib\/spaceapp-cli\/vendor\/claude --no-audit --no-fund "\$1"$/);
  assert.doesNotMatch(script, /--allow-scripts|--ignore-scripts/);
  assert.match(stdout.value(), /Installing optional provider claude/);
  assert.equal(await run(["provider", "install", "gemini"], options), 0);
  await assert.rejects(() => run(["provider", "install", "../escape"], options), /provider/i);
});

test("runtime management delegates only fixed Docker argument arrays", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-runtime-"));
  const stdout = capture();
  const stderr = capture();
  const calls = [];
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin("y"),
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      calls.push(spec);
      return 0;
    }
  };
  await run(["init"], options);
  await run(["up"], options);

  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, "docker");
  assert.deepEqual(calls[0].args.slice(-3), ["up", "-d", "--remove-orphans"]);
});

test("Docker-backed commands explain exit 127 instead of failing silently", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-runtime-missing-docker-"));
  const stderr = capture();
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "win32",
    stdout: capture().stream,
    stderr: stderr.stream,
    stdin: ttyStdin("y"),
    prepareDockerPath: async () => null,
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  };
  await run(["init"], options);

  assert.equal(await run(["status"], {
    ...options,
    execute: async () => 127
  }), 127);
  assert.match(stderr.value(), /could not find the Docker CLI/i);
  assert.match(stderr.value(), /npx(?:\.cmd)? --yes run-spaceapp@latest install/);
});

test("doctor probes Docker CLI, Compose, and Engine once and distinguishes a stopped engine", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-doctor-engine-"));
  const stdout = capture();
  const stderr = capture();
  const calls = [];
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "win32",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin("y"),
    inspectResources: async () => eightGigabyteClassLinuxGuest,
    prepareDockerPath: async () => null,
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      calls.push(spec);
      return spec.args?.[0] === "info" ? 1 : 0;
    }
  };
  await run(["init"], { ...options, execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; } });

  assert.equal(await run(["doctor"], options), 1);
  assert.deepEqual(calls.filter((spec) => spec.command === "docker").map((spec) => spec.args), [
    ["--version"],
    ["compose", "version"],
    ["info"]
  ]);
  assert.match(stdout.value(), /PASS Docker CLI: available/);
  assert.match(stdout.value(), /PASS Docker Compose: available/);
  assert.match(stderr.value(), /FAIL Docker Engine: installed but not running or inaccessible/);
  assert.doesNotMatch(stderr.value(), /Docker Engine: missing/);
  assert.match(stderr.value(), /WARN Windows: a restart is pending/);
  assert.match(stderr.value(), /WARN Setup: SpaceApp setup is scheduled to continue/);
});

test("uninstall reports progress, retained state, global CLI removal, and idempotent success", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-uninstall-"));
  const stdout = capture();
  const stderr = capture();
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin("y"),
    prepareDockerPath: async () => null,
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  };
  await run(["init"], options);

  assert.equal(await run(["uninstall"], { ...options, stdin: ttyStdin("y") }), 0);
  assert.equal(await run(["uninstall"], { ...options, stdin: ttyStdin("y") }), 0);
  await assert.rejects(run(["uninstall"], { ...options, stdin: Readable.from([]) }), /No changes were made/, "without a terminal it is an error, never exit 0");
  assert.match(stdout.value(), /Stopping and removing SpaceApp containers and network/);
  assert.match(stdout.value(), /Data, configuration, secrets, and backups remain/);
  assert.match(stdout.value(), /npm uninstall -g run-spaceapp/);
  assert.equal(stderr.value(), "");
});

test("uninstall reports Docker failures and confirms what was not removed", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-uninstall-failure-"));
  const stdout = capture();
  const stderr = capture();
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "darwin",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin("y"),
    prepareDockerPath: async () => null,
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  };
  await run(["init"], options);

  assert.equal(await run(["uninstall"], {
    ...options,
    stdin: ttyStdin("y"),
    execute: async () => 127
  }), 127);
  assert.match(stderr.value(), /Uninstall could not remove the runtime/);
  assert.match(stderr.value(), /could not find the Docker CLI/);
  assert.match(stdout.value(), /global SpaceApp CLI, if installed, is not removed/);
});

test("confirmed purge reports removed volumes and retained host files", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-uninstall-purge-"));
  const stdout = capture();
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: capture().stream,
    stdin: ttyStdin("y"),
    prepareDockerPath: async () => null,
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  };
  await run(["init"], options);

  assert.equal(await run(["uninstall", "--purge-data"], {
    ...options,
    stdin: Readable.from(["DELETE\n"])
  }), 0);
  assert.match(stdout.value(), /Docker volumes removed/);
  assert.ok(stdout.value().includes(`Still on disk at ${root}: secrets (provider API keys`));
  assert.match(stdout.value(), /old configuration \(config\.purged\.json\)/);
  assert.match(stdout.value(), /delete that folder yourself/);
  assert.ok((await stat(join(root, "secrets", "session-secret"))).isFile(), "the purge keeps the secrets it names");
  assert.match(stdout.value(), /npm uninstall -g run-spaceapp/);
  // W3 (Windows rc8): no config.json stays behind to make a later older install ask for DOWNGRADE.
  await assert.rejects(stat(join(root, "config.json")), { code: "ENOENT" });
  assert.ok((await stat(join(root, "config.purged.json"))).isFile());
  assert.equal(await run(["uninstall", "--purge-data"], { ...options, stdin: Readable.from(["DELETE\n"]) }), 0, "a second purge without config.json still succeeds");
});

test("purge after a rolled-back first install without config.json removes the project's containers and volumes", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-uninstall-purge-noconfig-"));
  const stdout = capture();
  const calls = [];
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: capture().stream,
    prepareDockerPath: async () => null,
    execute: async (spec) => { calls.push(spec.args ?? []); return 0; }
  };
  await run(["init"], { ...options, stdin: ttyStdin("y") });
  await rm(join(root, "config.json"));

  assert.equal(await run(["uninstall", "--purge-data"], { ...options, stdin: Readable.from(["DELETE\n"]) }), 0);
  const purge = calls.find((args) => args.includes("--volumes"));
  assert.deepEqual(purge.slice(-3), ["down", "--volumes", "--remove-orphans"]);
  assert.match(purge[purge.indexOf("--project-name") + 1], /^spaceapp-[0-9a-f]{12}$/);
  assert.ok(!purge.includes("-f"), "no compose files exist to pass");
  assert.match(stdout.value(), /Docker volumes removed/);
});

// Lab 2026-11-12 (run1-race): purge right after a failed first install; the init container appears after the first `down`, holding 2 volumes.
async function purgeRace({ settlesAfterDowns }) {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-uninstall-purge-race-"));
  const stdout = capture();
  const stderr = capture();
  let downs = 0;
  const sleeps = [];
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    prepareDockerPath: async () => null,
    sleep: async (ms) => { sleeps.push(ms); },
    execute: async (spec, io) => {
      const args = spec.args ?? [];
      if (args.includes("--volumes")) downs += 1;
      const settled = downs >= settlesAfterDowns;
      if (args[0] === "ps" && !settled) io.stdout.write("spaceapp-x-codex-sessions-init-1\n");
      if (args[0] === "volume" && !settled) io.stdout.write("spaceapp-x_spaceapp-codex-sessions\nspaceapp-x_spaceapp-cli-state\n");
      return 0;
    }
  };
  await run(["init"], { ...options, stdin: ttyStdin("y") });
  await rm(join(root, "config.json"));
  const code = await run(["uninstall", "--purge-data"], { ...options, stdin: Readable.from(["DELETE\n"]) });
  return { code, downs, sleeps, stdout: stdout.value(), stderr: stderr.value() };
}

test("purge right after a failed first install purges again until the late init container and its volumes are gone", async () => {
  const result = await purgeRace({ settlesAfterDowns: 2 });
  assert.equal(result.code, 0);
  assert.equal(result.downs, 2);
  assert.deepEqual(result.sleeps, [5000]);
  assert.match(result.stdout, /Docker volumes removed successfully/);
});

test("purge exits non-zero and names what stays when the project's containers or volumes never go", async () => {
  const result = await purgeRace({ settlesAfterDowns: Infinity });
  assert.equal(result.code, 1);
  assert.equal(result.downs, 12);
  assert.doesNotMatch(result.stdout, /removed successfully/);
  assert.match(result.stderr, /purge left: container spaceapp-x-codex-sessions-init-1, volume spaceapp-x_spaceapp-codex-sessions, volume spaceapp-x_spaceapp-cli-state/);
});

test("owner password reset passes the password only over container stdin", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-owner-reset-"));
  const stdout = capture();
  const stderr = capture();
  const calls = [];
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    execute: async (spec, io) => {
      calls.push({ spec, io });
      return 0;
    }
  };
  await run(["init"], { ...options, stdin: ttyStdin("y") });
  await run(["owner", "reset-password"], {
    ...options,
    stdin: Readable.from(["abc123\n"])
  });

  assert.deepEqual(
    calls[0].spec.args.slice(-8),
    ["exec", "-T", "--user", "10001:10001", "spaceapp-core", "node", "scripts/reset-owner-password.mjs", "--stdin"]
  );
  assert.equal(calls[0].io.input, "abc123\n");
  assert.doesNotMatch(JSON.stringify(calls[0].spec), /abc123/);
});

test("owner setup token rotation updates the host secret only after the database accepts it", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-owner-setup-rotate-"));
  const stdout = capture();
  const stderr = capture();
  const calls = [];
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin("y"),
    execute: async (spec, io) => {
      calls.push({ spec, io });
      return 0;
    }
  };
  await run(["init"], options);

  assert.equal(await run(["owner", "rotate-setup-token"], options), 0);
  const rotatedToken = (await readFile(join(root, "secrets", "setup-token"), "utf8")).trim();
  assert.match(rotatedToken, /^[A-Za-z0-9_-]{40,}$/);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].io.input, `${rotatedToken}\n`);
  assert.doesNotMatch(JSON.stringify(calls[0].spec), new RegExp(rotatedToken));
  assert.match(stdout.value(), new RegExp(`New one-time setup token: ${rotatedToken}`));
});

test("restore creates a safety backup, stops app writers, restores offline, and restarts", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-restore-"));
  const stdout = capture();
  const stderr = capture();
  const calls = [];
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      calls.push(spec.args);
      return 0;
    }
  };
  await run(["init"], { ...options, stdin: ttyStdin("y") });
  await mkdir(join(root, "backups", "spaceapp-backup-20260723T120000000Z"));
  await mkdir(join(root, "backups", "spaceapp-backup-20260723T130000000Z"));
  assert.equal(await run(["restore"], {
    ...options,
    stdin: Readable.from(["RESTORE\n"])
  }), 0);

  assert.equal(calls.length, 6);
  assert.deepEqual(calls[0].slice(-5), ["pause", "spaceapp-core", "spaceapp-cli", "spaceapp-browser", "temporal"]);
  assert.deepEqual(calls[1].slice(-4), ["--entrypoint", "node", "spaceapp-core", "scripts/portable-backup.mjs"]);
  assert.deepEqual(calls[2].slice(-5), ["unpause", "spaceapp-core", "spaceapp-cli", "spaceapp-browser", "temporal"]);
  assert.deepEqual(calls[3].slice(-5), [
    "stop", "spaceapp-core", "spaceapp-cli", "spaceapp-browser", "temporal"
  ]);
  assert.deepEqual(calls[4].slice(-17), [
    "run", "--rm", "--no-deps", "--user", "0:0",
    "--env", "SPACE_DATABASE_URL_FILE=/run/secrets/database-url",
    "--entrypoint", "node", "spaceapp-core", "scripts/portable-restore.mjs",
    "--input", "/backups",
    "--backup-id", "spaceapp-backup-20260723T130000000Z",
    "--confirm", "RESTORE"
  ]);
  assert.deepEqual(calls[5].slice(-3), ["up", "-d", "--remove-orphans"]);
});

test("a second restore takes the same backup, never the pre-restore one, which comes back by its id", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-restore-twice-"));
  const stdout = capture();
  const id = (n) => `spaceapp-backup-20260723T1${n}0000000Z`;
  const restored = [];
  let made = 0;
  let restoreCode = 0;
  const stderr = capture();
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    execute: async (spec, io) => {
      if (spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      if (spec.args?.includes("scripts/portable-backup.mjs")) await mkdir(join(root, "backups", id(++made)));
      if (!spec.args?.includes("scripts/portable-restore.mjs")) return 0;
      restored.push(spec.args[spec.args.indexOf("--backup-id") + 1]);
      return restoreCode;
    }
  };
  const restore = (...args) => run(["restore", ...args], { ...options, stdin: Readable.from(["RESTORE\n"]) });
  await run(["init"], { ...options, stdin: ttyStdin("y") });
  await mkdir(join(root, "backups", id(0)));
  restoreCode = 47;
  assert.equal(await restore(), 47);
  assert.match(stderr.value(), new RegExp(`to try again, run "[^"]+ restore ${id(0)}"`));
  restoreCode = 0;
  assert.equal(await restore(), 0);
  assert.match(stdout.value(), new RegExp(`with the backup ${id(0)}: `));
  assert.match(stdout.value(), new RegExp(`Restored ${id(0)}\\. .* restore ${id(2)}"`));
  assert.equal(await restore(id(2)), 0);
  assert.deepEqual(restored, [id(0), id(0), id(2)]);
  await assert.rejects(restore(id(9)), /No backup spaceapp-backup-/);
  await assert.rejects(restore("../secrets"), /Usage: .* restore \[backup-id\]/);
  assert.equal(made, 3);
});

test("restore leaves app writers stopped when the data restore fails", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-restore-failure-"));
  const stdout = capture();
  const stderr = capture();
  const calls = [];
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      calls.push(spec.args);
      return calls.length === 5 ? 47 : 0;
    }
  };
  await run(["init"], { ...options, stdin: ttyStdin("y") });
  await mkdir(join(root, "backups", "spaceapp-backup-20260723T140000000Z"));

  assert.equal(await run(["restore"], {
    ...options,
    stdin: Readable.from(["RESTORE\n"])
  }), 47);
  assert.equal(calls.length, 5);
  assert.deepEqual(calls[4].slice(-7), [
    "scripts/portable-restore.mjs",
    "--input", "/backups",
    "--backup-id", "spaceapp-backup-20260723T140000000Z",
    "--confirm", "RESTORE"
  ]);
  // A restore that may be partial keeps SpaceApp stopped and says how to go on (1.1.8, 1.1.7 known issue restore-left-stopped).
  assert.match(stderr.value(), /failed and SpaceApp stays stopped/);
  assert.match(stderr.value(), /run "npx(?:\.cmd)? --yes run-spaceapp@[a-z]+ up"/);
  assert.match(stderr.value(), /kept in the backup spaceapp-backup-/);
});

test("restore starts SpaceApp again when the restore changed nothing or put everything back (1.1.8)", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-restore-unchanged-"));
  const stdout = capture();
  const stderr = capture();
  const calls = [];
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "linux",
    stdout: stdout.stream,
    stderr: stderr.stream,
    execute: async (spec, io) => {
      if(spec.args?.includes("pg_dump")) { io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
      calls.push(spec.args);
      return calls.length === 5 ? RESTORE_UNCHANGED_EXIT : 0;
    }
  };
  await run(["init"], { ...options, stdin: ttyStdin("y") });
  await mkdir(join(root, "backups", "spaceapp-backup-20260723T150000000Z"));

  assert.equal(await run(["restore"], { ...options, stdin: Readable.from(["RESTORE\n"]) }), RESTORE_UNCHANGED_EXIT);
  assert.equal(calls.length, 6);
  assert.deepEqual(calls[5].slice(-3), ["up", "-d", "--remove-orphans"]);
  assert.match(stderr.value(), /did not happen; SpaceApp runs again with its data from before the restore/);
});

test("install succeeds on 8 GiB disk for light profile and automatically starts inactive Docker", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-8gib-install-"));
  const stdout = capture();
  const stderr = capture();
  let ensureDockerCalled = false;
  let autoConfirmPassed = false;
  const eightGiBResources = {
    cpuCount: 16,
    totalMemoryBytes: 24 * 1024 ** 3,
    freeDiskBytes: 8 * 1024 ** 3
  };

  assert.equal(await run(["install", "--no-open"], {
    env: { SPACEAPP_HOME: root },
    platform: "win32",
    arch: "x64",
    stdout: stdout.stream,
    stderr: stderr.stream,
    stdin: ttyStdin(...FRESH_APPROVALS_WINDOWS),
    inspectResources: async () => eightGiBResources,
    request: readyUnclaimedRequest,
    sleep: async () => {},
    ensureDocker: async (options) => {
      ensureDockerCalled = true;
      autoConfirmPassed = Boolean(options.installArgs?.autoConfirm);
      return { code: 0, reexecuted: false };
    },
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  }), 0);

  assert.ok(ensureDockerCalled);
  assert.ok(autoConfirmPassed);
  assert.match(stdout.value(), /PASS Free disk: 8\.00 GiB available; 7\.[0-9]+ GiB required/);
  assert.match(stdout.value(), /SpaceApp is ready at http:\/\/127\.0\.0\.1:4911/);
});

test("doctor reports PASS for 8 GiB disk when light profile is selected", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-8gib-doctor-"));
  const stdout = capture();
  const stderr = capture();
  const eightGiBResources = {
    cpuCount: 16,
    totalMemoryBytes: 24 * 1024 ** 3,
    freeDiskBytes: 8 * 1024 ** 3
  };
  const options = {
    env: { SPACEAPP_HOME: root },
    platform: "win32",
    stdout: stdout.stream,
    stderr: stderr.stream,
    inspectResources: async () => eightGiBResources,
    execute: async (spec, io) => { if(spec.args?.includes("pg_dump")) io.stdout.write("-- PostgreSQL database dump\nSELECT 1;\n"); return 0; }
  };
  await run(["init"], { ...options, stdin: ttyStdin("y") });

  assert.equal(await run(["doctor"], options), 0);

  assert.match(stdout.value(), /PASS Free disk: 8 GiB available; 0\.5 GiB required additionally for maintenance/);
});

test("doctor names the browser's --no-sandbox from the running app's health without changing its result (INT5-C-F3)", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-doctor-sandbox-"));
  const resources = { cpuCount: 16, totalMemoryBytes: 24 * 1024 ** 3, freeDiskBytes: 64 * 1024 ** 3 };
  const options = (browserSandbox, stdout, stderr) => ({
    env: { SPACEAPP_HOME: root }, platform: "win32", stdout: stdout.stream, stderr: stderr.stream,
    inspectResources: async () => resources,
    execute: async () => 0,
    request: async (url) => {
      assert.match(url, /^http:\/\/127\.0\.0\.1:4911\/readyz$/);
      return { json: async () => ({ dependencies: { browserSandbox } }) };
    }
  });
  const init = { stdout: capture(), stderr: capture() };
  await run(["init"], { ...options(null, init.stdout, init.stderr), stdin: ttyStdin("y") });
  for (const [state, line] of [["NO_SANDBOX", /^WARN Browser sandbox: .*--no-sandbox/m], ["SANDBOXED", /^PASS Browser sandbox: Chromium runs in its own sandbox$/m]]) {
    const stdout = capture();
    const stderr = capture();
    assert.equal(await run(["doctor"], options(state, stdout, stderr)), 0);
    assert.match(state === "NO_SANDBOX" ? stderr.value() : stdout.value(), line);
  }
});

test("a repair keeps --local-images in the Windows resume it may schedule (W2, Windows rc8)", async () => {
  for (const localImages of [true, false]) {
    const root = await mkdtemp(join(tmpdir(), "spaceapp-cli-repair-local-images-"));
    const options = { env: { SPACEAPP_HOME: root }, platform: "linux", stdout: capture().stream, stderr: capture().stream, stdin: ttyStdin("y"),
      prepareDockerPath: async () => null, execute: async () => 0 };
    await run(["init"], options);
    let installArgs = null;
    // ensureDocker stops the repair right after it got the resume's arguments.
    const code = await run([...localImages ? ["--local-images"] : [], "repair"], { ...options, platform: "win32", arch: "x64", stdin: ttyStdin("y"),
      ensureDocker: async (input) => { installArgs = input.installArgs; return { code: 1, reexecuted: false }; } });
    assert.equal(code, 1);
    assert.equal(installArgs?.localImages, localImages);
  }
});
