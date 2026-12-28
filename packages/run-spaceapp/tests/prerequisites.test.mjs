import assert from "node:assert/strict";
import { access, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { PassThrough, Readable, Writable } from "node:stream";
import test from "node:test";
import {
  clearWindowsInstallResume,
  DOCKER_REPOSITORY_KEY_FINGERPRINTS,
  dockerDesktopFailureHelp,
  downloadFile,
  enableDockerDesktopAutoStart,
  ensureDockerAvailable,
  openPgpFingerprint,
  openPgpPrimaryFingerprints,
  dockerDnfRepository,
  DOCKER_DNF_KEY_PATH,
  prepareDockerCliPath,
  windowsResumeScript,
  windowsPowerShellArgs
} from "../src/prerequisites.mjs";
import { PromptController } from "../src/prompt-controller.mjs";

// Docker's real public repository keys; a test "download" writes one to the requested path.
const keyDownload = (fixture) => async (_url, destination) =>
  writeFile(destination, await readFile(new URL(`./fixtures/${fixture}`, import.meta.url)));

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

test("Windows PowerShell operations use fixed scripts and reject arbitrary commands", () => {
  const operations = [
    "install-wsl",
    "windows-restart-pending",
    "register-spaceapp-resume",
    "verify-docker-installer",
    "install-docker-desktop",
    "start-docker-desktop",
    "open-spaceapp-browser",
    "unregister-spaceapp-resume",
    "spaceapp-resume-scheduled"
  ];

  for (const operation of operations) {
    const args = windowsPowerShellArgs(operation);
    assert.deepEqual(args.slice(0, 4), [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-Command"
    ]);
    assert.equal(typeof args[4], "string");
  }
  assert.throws(
    () => windowsPowerShellArgs("Write-Output untrusted"),
    /untrusted PowerShell operation/
  );
});

test("Windows browser launch bypasses Edge first-run only for a validated local URL", () => {
  const browserScript = windowsPowerShellArgs("open-spaceapp-browser")[4];

  assert.match(browserScript, /SPACEAPP_OPEN_URL/);
  assert.match(browserScript, /--no-first-run/);
  assert.match(browserScript, /127\.0\.0\.1/);
  assert.match(browserScript, /0\.0\.0\.0/);
  assert.match(browserScript, /explorer\.exe/);
});

test("Windows restart probe is a valid non-admin PowerShell statement", () => {
  const restartScript = windowsPowerShellArgs("windows-restart-pending")[4];

  assert.match(restartScript, /;\s*if \(\$pending\)/);
  assert.doesNotMatch(restartScript, /\)\s+if \(\$pending\)/);
});

test("Windows resume keeps --no-web-relay, so a LAN-only choice survives the restart", () => {
  const options = { executable: "C:\\node.exe", entrypoint: "C:\\spaceapp.mjs" };
  assert.match(windowsResumeScript({ ...options, noWebRelay: true }), / install --profile auto --no-web-relay/);
  assert.doesNotMatch(windowsResumeScript(options), /--no-web-relay/);
});

test("Windows resume keeps --local-images and the approved plan, so RunOnce neither pulls nor asks again (rc3 lab 17/12)", () => {
  const options = { executable: "C:\\node.exe", entrypoint: "C:\\spaceapp.mjs", localImages: true, answersPath: "C:\\SpaceApp\\resume-answers.json" };
  assert.match(windowsResumeScript(options), / install --profile auto --local-images --answers "C:\\SpaceApp\\resume-answers\.json"/);
  assert.match(windowsResumeScript({ ...options, unattended: true }), / --local-images --non-interactive --answers /);
  assert.match(windowsResumeScript(options), /del \/f \/q "C:\\SpaceApp\\resume-answers\.json"/);
  assert.doesNotMatch(windowsResumeScript({ executable: "C:\\node.exe", entrypoint: "C:\\spaceapp.mjs" }), /--local-images|--answers/);
  assert.throws(() => windowsResumeScript({ ...options, answersPath: "C:\\50%\\a.json" }), /answers path/);
});

test("Windows resume uses the same pinned launcher entrypoint and validated install options", () => {
  const script = windowsResumeScript({
    executable: "C:\\Program Files\\nodejs\\node.exe",
    entrypoint: "C:\\Users\\Admin\\AppData\\Local\\npm-cache\\spaceapp.mjs",
    requestedProfile: "light",
    requestedAccessMode: "isolated",
    noOpen: true
  });

  assert.match(
    script,
    /"C:\\Program Files\\nodejs\\node\.exe" "C:\\Users\\Admin\\AppData\\Local\\npm-cache\\spaceapp\.mjs" install --profile light --access isolated --no-open/
  );
  assert.match(script, /SPACEAPP_RESUME_EXIT/);
  assert.match(script, /del \/f \/q "%~f0"/);
  const lines = script.trimEnd().split("\r\n");
  assert.equal(lines.at(-1), '(goto) 2>nul & del /f /q "%~f0"', "the self-delete is the last line and leaves the script first");
  assert.equal(lines.filter((line) => line.includes('"%~f0"')).length, 1);
  assert.doesNotMatch(script, /\bnpx(?:\.cmd)?\b/i);
  assert.throws(
    () => windowsResumeScript({
      executable: "C:\\Program Files\\nodejs\\node.exe",
      entrypoint: "C:\\spaceapp.mjs",
      requestedProfile: "unsafe & whoami",
      noOpen: false
    }),
    /profile/i
  );
  assert.throws(
    () => windowsResumeScript({
      executable: "C:\\Program Files\\nodejs\\node.exe",
      entrypoint: "C:\\spaceapp.mjs",
      requestedAccessMode: "unsafe & whoami"
    }),
    /access/i
  );
});

test("Docker Desktop CLI discovery is prepared on every supported desktop platform", async () => {
  const windowsEnv = {
    LOCALAPPDATA: "C:\\Users\\Admin\\AppData\\Local",
    ProgramFiles: "C:\\Program Files",
    Path: "C:\\Windows\\System32"
  };
  const windowsDirectory = "C:\\Program Files\\Docker\\Docker\\resources\\bin";
  assert.equal(await prepareDockerCliPath({
    platform: "win32",
    env: windowsEnv,
    pathExists: async (path) => path === windowsDirectory
  }), windowsDirectory);
  assert.equal(windowsEnv.Path, `${windowsDirectory};C:\\Windows\\System32`);

  const macEnv = { PATH: "/usr/bin:/bin" };
  const macDirectory = "/Applications/Docker.app/Contents/Resources/bin";
  assert.equal(await prepareDockerCliPath({
    platform: "darwin",
    env: macEnv,
    pathExists: async (path) => path === macDirectory
  }), macDirectory);
  assert.equal(macEnv.PATH, `${macDirectory}:/usr/bin:/bin`);

  const linuxEnv = { PATH: "/usr/bin:/bin" };
  assert.equal(await prepareDockerCliPath({
    platform: "linux",
    env: linuxEnv,
    pathExists: async () => true
  }), null);
  assert.equal(linuxEnv.PATH, "/usr/bin:/bin");
});

test("Windows with ready WSL2 installs signed Docker Desktop and continues in one command", async () => {
  const stdout = capture();
  const stderr = capture();
  const calls = [];
  const downloads = [];
  const launches = [];
  let installed = false;
  let launched = false;
  let wslChecks = 0;
  let autoStartCalls = 0;

  const result = await ensureDockerAvailable({
    platform: "win32",
    arch: "x64",
    env: {
      LOCALAPPDATA: "C:\\Users\\Admin\\AppData\\Local",
      Path: "C:\\Windows\\System32"
    },
    stdin: Readable.from(["y\n"]),
    stdout: stdout.stream,
    stderr: stderr.stream,
    execute: async (spec) => {
      calls.push(spec);
      if (spec.command === "docker") {
        return installed && launched ? 0 : 127;
      }
      if (spec.command === "wsl.exe") {
        wslChecks += 1;
        return 0;
      }
      if (spec.command === "winget.exe") {
        return 127;
      }
      if (spec.command === "powershell.exe") {
        if (spec.operation === "windows-wsl-ready") {
          return 0;
        }
        if (
          spec.operation === "verify-docker-installer" &&
          spec.env?.SPACEAPP_DOCKER_INSTALLER_PATH?.endsWith("Docker Desktop Installer.exe")
        ) {
          return 0;
        }
        if (
          spec.operation === "install-docker-desktop" &&
          spec.env?.SPACEAPP_DOCKER_INSTALLER_PATH?.endsWith("Docker Desktop Installer.exe")
        ) {
          installed = true;
          return 0;
        }
        return 1;
      }
      return 0;
    },
    download: async (url, target) => {
      downloads.push({ url, target });
    },
    launch: async (spec) => {
      launches.push(spec);
      launched = true;
      return 0;
    },
    pathExists: async (path) => installed && path.endsWith("Docker Desktop.exe"),
    sleep: async () => {},
    enableAutoStart: async () => { autoStartCalls += 1; return true; }
  });

  assert.deepEqual(result, { code: 0, reexecuted: false });
  // A Docker that SpaceApp installed starts at sign-in, so SpaceApp is back after a restart (rc5 re-test 19/12, N7).
  assert.equal(autoStartCalls, 1);
  assert.match(stdout.value(), /Docker Desktop will start when you sign in/);
  assert.equal(wslChecks, 1);
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].url, /^https:\/\/desktop\.docker\.com\/win\/main\/amd64\//);
  assert.ok(calls.some((spec) =>
    spec.command === "powershell.exe" &&
    spec.operation === "verify-docker-installer" &&
    spec.args === undefined
  ));
  assert.equal(
    calls.some((spec) =>
      spec.command === "powershell.exe" &&
      spec.operation === "install-wsl"
    ),
    false
  );
  assert.ok(calls.some((spec) =>
    spec.command === "powershell.exe" &&
    spec.operation === "install-docker-desktop" &&
    spec.args === undefined &&
    spec.env?.SPACEAPP_DOCKER_INSTALLER_PATH.endsWith("Docker Desktop Installer.exe")
  ));
  assert.deepEqual(launches, [{
    operation: "start-docker-desktop",
    env: {
      SPACEAPP_DOCKER_DESKTOP_PATH: "C:\\Users\\Admin\\AppData\\Local\\Programs\\DockerDesktop\\Docker Desktop.exe"
    }
  }]);
  assert.match(stdout.value(), /Docker Desktop is required/i);
  assert.match(stdout.value(), /Docker Desktop is ready/i);
  assert.equal(stderr.value(), "");
});

test("Windows schedules the same install to resume after the WSL2 restart", async () => {
  const stdout = capture();
  const stderr = capture();
  const calls = [];
  const scheduled = [];
  let wslChecks = 0;
  let downloaded = false;

  const result = await ensureDockerAvailable({
    platform: "win32",
    arch: "x64",
    env: {
      LOCALAPPDATA: "C:\\Users\\Admin\\AppData\\Local",
      ProgramFiles: "C:\\Program Files",
      Path: "C:\\Windows\\System32"
    },
    stdin: Readable.from(["y\n"]),
    stdout: stdout.stream,
    stderr: stderr.stream,
    execute: async (spec) => {
      calls.push(spec);
      if (spec.command === "docker") return 127;
      if (spec.command === "wsl.exe") {
        wslChecks += 1;
        return wslChecks === 1 ? 1 : 0;
      }
      if (spec.command === "powershell.exe" && spec.operation === "install-wsl") {
        return 0;
      }
      if (spec.command === "powershell.exe" && spec.operation === "windows-restart-pending") {
        return 0;
      }
      if (spec.command === "shutdown.exe") return 0;
      return 127;
    },
    download: async () => {
      downloaded = true;
    },
    launch: async () => 0,
    pathExists: async () => false,
    sleep: async () => {},
    installArgs: {
      root: "C:\\Users\\Admin\\AppData\\Roaming\\SpaceApp",
      requestedProfile: "light",
      requestedAccessMode: "isolated",
      noOpen: true
    },
    scheduleResume: async (options) => {
      scheduled.push(options);
      return 0;
    },
    confirmRestart: async () => true
  });

  assert.deepEqual(result, { code: 3010, reexecuted: true });
  assert.equal(downloaded, false);
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].root, "C:\\Users\\Admin\\AppData\\Roaming\\SpaceApp");
  assert.equal(scheduled[0].requestedProfile, "light");
  assert.equal(scheduled[0].requestedAccessMode, "isolated");
  assert.equal(scheduled[0].noOpen, true);
  assert.ok(calls.some((spec) =>
    spec.command === "powershell.exe" &&
    spec.operation === "windows-restart-pending"
  ));
  assert.ok(calls.some((spec) =>
    spec.command === "shutdown.exe" &&
    spec.args.join(" ") ===
      '/r /t 15 /c SpaceApp will continue automatically after you sign in.'
  ));
  assert.match(stdout.value(), /resume automatically after you sign in/i);
  assert.equal(stderr.value(), "");
});

test("a declined or timed-out WSL2 UAC prompt says so and asks to rerun, not for an Administrator Command Prompt (rc6f #2)", async () => {
  assert.match(windowsPowerShellArgs("install-wsl")[4], /NativeErrorCode -eq 1223\) \{ exit 1223 \}/);
  assert.doesNotMatch(windowsPowerShellArgs("install-wsl")[4], /Start-Process/); // Windows PowerShell 5.1 drops the 1223 there
  const stderr = capture();
  const result = await ensureDockerAvailable({
    platform: "win32", arch: "x64", env: { LOCALAPPDATA: "C:\\Users\\Admin\\AppData\\Local" },
    stdin: Readable.from([]), stdout: capture().stream, stderr: stderr.stream,
    execute: async (spec) => {
      if (spec.command === "docker" || spec.command === "wsl.exe") return 1;
      return spec.operation === "install-wsl" ? 1223 : 0;
    },
    launch: async () => 0, pathExists: async () => false, sleep: async () => {},
    installArgs: { autoConfirm: true }
  });
  assert.deepEqual(result, { code: 1223, reexecuted: false });
  assert.match(stderr.value(), /declined or timed out/);
  assert.doesNotMatch(stderr.value(), /Administrator Command Prompt/);
});

test("Windows prefers hash-verified winget Docker Desktop installation over the direct downloader", async () => {
  const stdout = capture();
  const stderr = capture();
  const calls = [];
  let downloaded = false;
  let installed = false;
  let launched = false;

  const result = await ensureDockerAvailable({
    platform: "win32",
    arch: "x64",
    env: {
      LOCALAPPDATA: "C:\\Users\\Admin\\AppData\\Local",
      ProgramFiles: "C:\\Program Files",
      Path: "C:\\Windows\\System32"
    },
    stdin: Readable.from(["y\n"]),
    stdout: stdout.stream,
    stderr: stderr.stream,
    execute: async (spec) => {
      calls.push(spec);
      if (spec.command === "docker") {
        return installed && launched ? 0 : 127;
      }
      if (spec.command === "wsl.exe") {
        return 0;
      }
      if (spec.command === "powershell.exe" && spec.operation === "windows-wsl-ready") {
        return 0;
      }
      if (spec.command === "winget.exe" && spec.args[0] === "--version") {
        return 0;
      }
      if (spec.command === "winget.exe" && spec.args[0] === "install") {
        installed = true;
        return 0;
      }
      return 1;
    },
    download: async () => {
      downloaded = true;
    },
    launch: async () => {
      launched = true;
      return 0;
    },
    pathExists: async (path) => installed && path.endsWith("Docker Desktop.exe"),
    sleep: async () => {}
  });

  assert.deepEqual(result, { code: 0, reexecuted: false });
  assert.equal(downloaded, false);
  assert.ok(calls.some((spec) =>
    spec.command === "winget.exe" &&
    spec.args.join(" ") === [
      "install",
      "--id", "Docker.DockerDesktop",
      "--exact",
      "--source", "winget",
      "--silent",
      "--accept-package-agreements",
      "--accept-source-agreements",
      "--disable-interactivity"
    ].join(" ")
  ));
  assert.equal(
    calls.some((spec) =>
      spec.command === "powershell.exe" &&
      spec.operation === "verify-docker-installer"
    ),
    false
  );
  assert.match(stdout.value(), /Windows Package Manager/i);
  assert.equal(stderr.value(), "");
});

test("Windows explains first-run Docker onboarding and continues when the user finishes it", async () => {
  const stdout = capture();
  const stderr = capture();
  const calls = [];
  let dockerInfoChecks = 0;
  let sleepCalls = 0;

  const result = await ensureDockerAvailable({
    platform: "win32",
    arch: "x64",
    env: {
      LOCALAPPDATA: "C:\\Users\\Admin\\AppData\\Local",
      Path: "C:\\Windows\\System32"
    },
    stdin: Readable.from([]),
    stdout: stdout.stream,
    stderr: stderr.stream,
    execute: async (spec) => {
      calls.push(spec);
      if (spec.command === "docker" && spec.args[0] === "info") {
        dockerInfoChecks += 1;
        return dockerInfoChecks >= 302 ? 0 : 127;
      }
      if (spec.command === "docker") return 0;
      if (spec.command === "wsl.exe") return 0;
      if (spec.command === "powershell.exe" && spec.operation === "windows-restart-pending") {
        return 1;
      }
      return 0;
    },
    launch: async () => 0,
    pathExists: async (path) =>
      path.endsWith("Docker Desktop.exe") ||
      path.endsWith("resources\\bin"),
    sleep: async () => {
      sleepCalls += 1;
    }
  });

  assert.deepEqual(result, { code: 0, reexecuted: false });
  assert.equal(sleepCalls, 300);
  assert.ok(calls.some((spec) =>
    spec.command === "docker" &&
    spec.args.join(" ") === "desktop start --detach"
  ));
  assert.match(stdout.value(), /Welcome to Docker/i);
  assert.match(stdout.value(), /Skip/i);
  assert.match(stdout.value(), /continue automatically/i);
  assert.match(stdout.value(), /Docker Desktop is ready/i);
  assert.equal(stderr.value(), "");
});

test("Windows shares the printed ten minutes between Desktop start, slow probes and sleeps", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  const timeouts = [];
  const stderr = capture();
  const result = await ensureDockerAvailable({
    platform: "win32", arch: "x64", env: { ProgramFiles: "C:\\Program Files" },
    stdout: capture().stream, stderr: stderr.stream,
    pathExists: async () => true,
    launch: async () => 0,
    sleep: async (ms) => t.mock.timers.tick(ms),
    execute: async (spec) => {
      if (spec.command !== "docker") return spec.operation === "windows-restart-pending" ? 1 : 0;
      if (spec.args[0] === "desktop") assert.equal(spec.timeoutMs, 15_000);
      else if (!timeouts.length) return spec.args[0] === "info" ? 1 : 0;
      assert.ok(spec.timeoutMs > 0 && spec.timeoutMs <= 15_000);
      timeouts.push(spec.timeoutMs);
      t.mock.timers.tick(spec.timeoutMs);
      return spec.args[0] === "info" || spec.args[0] === "desktop" ? 124 : 0;
    }
  });
  assert.equal(result.code, 1);
  assert.match(stderr.value(), /did not become ready after 10 minutes/);
  assert.equal(Date.now(), 600_000);
  assert.ok(timeouts.at(-1) < 15_000);
});

test("Windows bounds the first-run Docker onboarding wait at ten minutes", async () => {
  const stderr = capture();
  let sleepCalls = 0;

  const result = await ensureDockerAvailable({
    platform: "win32",
    arch: "x64",
    env: {
      LOCALAPPDATA: "C:\\Users\\Admin\\AppData\\Local",
      Path: "C:\\Windows\\System32"
    },
    stdin: Readable.from([]),
    stdout: capture().stream,
    stderr: stderr.stream,
    execute: async (spec) => {
      if (spec.command === "wsl.exe") return 0;
      if (spec.command === "powershell.exe" && spec.operation === "windows-restart-pending") {
        return 1;
      }
      return 127;
    },
    launch: async () => 0,
    pathExists: async (path) =>
      path.endsWith("Docker Desktop.exe") ||
      path.endsWith("resources\\bin"),
    sleep: async () => {
      sleepCalls += 1;
    }
  });

  assert.deepEqual(result, { code: 1, reexecuted: false });
  assert.equal(sleepCalls, 300);
  assert.match(stderr.value(), /first-run setup/i);
});

test("Windows does not install Docker Desktop when its license is declined", async () => {
  let downloaded = false;
  const result = await ensureDockerAvailable({
    platform: "win32",
    arch: "x64",
    env: { LOCALAPPDATA: "C:\\Users\\Admin\\AppData\\Local" },
    stdin: Readable.from(["n\n"]),
    stdout: capture().stream,
    stderr: capture().stream,
    execute: async (spec) => spec.command === "docker" ? 127 : 0,
    download: async () => {
      downloaded = true;
    },
    launch: async () => 0,
    pathExists: async () => false,
    sleep: async () => {}
  });

  assert.deepEqual(result, { code: 1, reexecuted: false });
  assert.equal(downloaded, false);
});

test("Windows with installed WSL and a pending restart schedules resume before Docker", async () => {
  const calls = [];
  const stdout = capture();
  const stderr = capture();
  const scheduled = [];
  let downloaded = false;
  let wslChecks = 0;

  const result = await ensureDockerAvailable({
    platform: "win32",
    arch: "x64",
    env: { LOCALAPPDATA: "C:\\Users\\Admin\\AppData\\Local" },
    stdin: Readable.from(["y\n"]),
    stdout: stdout.stream,
    stderr: stderr.stream,
    execute: async (spec) => {
      calls.push(spec);
      if (spec.command === "docker") return 127;
      if (spec.command === "wsl.exe") {
        wslChecks += 1;
        return 0;
      }
      if (spec.command === "powershell.exe" && spec.operation === "windows-restart-pending") {
        return 0;
      }
      return 0;
    },
    download: async () => {
      downloaded = true;
    },
    launch: async () => 0,
    pathExists: async () => false,
    sleep: async () => {},
    installArgs: {
      root: "C:\\Users\\Admin\\AppData\\Roaming\\SpaceApp",
      requestedProfile: "light",
      noOpen: false
    },
    scheduleResume: async (options) => {
      scheduled.push(options);
      return 0;
    },
    confirmRestart: async () => false
  });

  assert.deepEqual(result, { code: 3010, reexecuted: true });
  assert.match(stdout.value(), /another restart is pending/);
  assert.doesNotMatch(stdout.value(), /enabling WSL2/);
  assert.equal(wslChecks, 1);
  assert.equal(downloaded, false);
  assert.equal(scheduled.length, 1);
  assert.equal(
    calls.some((spec) =>
      spec.command === "powershell.exe" &&
      spec.operation === "install-wsl"
    ),
    false
  );
  assert.match(stdout.value(), /Restart Windows when ready/i);
  assert.equal(stderr.value(), "");
});

test("Windows starts an installed Docker Desktop despite a restart pending for another reason, no false WSL2 restart (rc8 W1)", async () => {
  const stdout = capture();
  const scheduled = [];
  let dockerInfoChecks = 0;
  const result = await ensureDockerAvailable({
    platform: "win32", arch: "x64", env: { LOCALAPPDATA: "C:\\Users\\Admin\\AppData\\Local" },
    stdin: Readable.from([]), stdout: stdout.stream, stderr: capture().stream,
    execute: async (spec) => {
      if (spec.command === "docker" && spec.args[0] === "info") return ++dockerInfoChecks >= 3 ? 0 : 1;
      return 0; // wsl.exe ready, windows-restart-pending says a restart is pending
    },
    launch: async () => 0,
    pathExists: async (path) => path.endsWith("Docker Desktop.exe") || path.endsWith("resources\\bin"),
    sleep: async () => {},
    scheduleResume: async (options) => { scheduled.push(options); return 0; },
    confirmRestart: async () => { throw new Error("must not ask to restart"); }
  });
  assert.deepEqual(result, { code: 0, reexecuted: false });
  assert.equal(scheduled.length, 0);
  assert.doesNotMatch(stdout.value(), /must restart/i);
  assert.match(stdout.value(), /Docker Desktop is ready/i);
});

test("--non-interactive declines the Windows restart question instead of waiting on the console (rc3 lab 17/12)", async () => {
  const stdout = capture();
  const stdin = new PassThrough(); // never answers: the old readline path would hang here
  stdin._spaceappPromptController = new PromptController({ stdin, stdout: stdout.stream, nonInteractive: true });
  const calls = [];
  const result = await ensureDockerAvailable({
    platform: "win32",
    arch: "x64",
    env: { LOCALAPPDATA: "C:\\Users\\Admin\\AppData\\Local" },
    stdin,
    stdout: stdout.stream,
    stderr: capture().stream,
    execute: async (spec) => {
      calls.push(spec);
      return spec.command === "docker" ? 127 : 0;
    },
    download: async () => {},
    launch: async () => 0,
    pathExists: async () => false,
    sleep: async () => {},
    installArgs: { root: "C:\\SpaceApp", requestedProfile: "light", noOpen: false, autoConfirm: true },
    scheduleResume: async () => 0
  });

  assert.deepEqual(result, { code: 3010, reexecuted: true });
  assert.match(stdout.value(), /\[y\/N\] n \(non-interactive default\)/);
  assert.match(stdout.value(), /Restart Windows when ready/i);
  assert.equal(calls.some((spec) => spec.command === "shutdown.exe"), false);
});

test("an interactive restart answer goes through the run's prompt controller, so Windows restarts (rc5 re-test 19/12, N1)", async () => {
  const stdin = new PassThrough(); // the controller paused it: a new readline here let node exit before the answer
  const questions = [];
  stdin._spaceappPromptController = { nonInteractive: false, readLine: async (question) => { questions.push(question); return "y"; } };
  const calls = [];
  const result = await ensureDockerAvailable({
    platform: "win32",
    arch: "x64",
    env: { LOCALAPPDATA: "C:\\Users\\Admin\\AppData\\Local" },
    stdin,
    stdout: capture().stream,
    stderr: capture().stream,
    execute: async (spec) => {
      calls.push(spec);
      return spec.command === "docker" ? 127 : 0;
    },
    download: async () => {},
    launch: async () => 0,
    pathExists: async () => false,
    sleep: async () => {},
    installArgs: { root: "C:\\SpaceApp", requestedProfile: "light", noOpen: false, autoConfirm: true },
    scheduleResume: async () => 0
  });

  assert.equal(result.reexecuted, true);
  assert.match(questions.join(""), /Restart Windows in 15 seconds/);
  assert.equal(calls.some((spec) => spec.command === "shutdown.exe"), true);
});

test("Docker Desktop AutoStart is only written on Windows", async () => {
  assert.equal(await enableDockerDesktopAutoStart({ APPDATA: "C:\\Users\\Admin\\AppData\\Roaming" }, "linux"), false);
  assert.equal(await enableDockerDesktopAutoStart({}, "win32"), false);
});

test("macOS Intel and Apple Silicon verify Docker Desktop quietly and use a clear administrator prompt", async () => {
  for (const [arch, downloadArch] of [["x64", "amd64"], ["arm64", "arm64"]]) {
    const calls = [];
    const downloads = [];
    const stdout = capture();
    const stderr = capture();
    let installed = false;
    let launched = false;

    const result = await ensureDockerAvailable({
      platform: "darwin",
      arch,
      env: { USER: "space-user", PATH: "/usr/bin:/bin" },
      stdin: Readable.from(["yes\n"]),
      stdout: stdout.stream,
      stderr: stderr.stream,
      execute: async (spec, io) => {
        calls.push({ spec, io });
        if (spec.command === "docker") return installed && launched ? 0 : 127;
        if (
          spec.command === "sudo" &&
          spec.args.some((argument) => argument.endsWith("/Contents/MacOS/install"))
        ) {
          installed = true;
        }
        return 0;
      },
      download: async (url, target) => {
        downloads.push({ url, target });
      },
      launch: async (spec) => {
        calls.push({ spec, io: null });
        launched = true;
        return 0;
      },
      pathExists: async (path) => installed && path === "/Applications/Docker.app",
      sleep: async () => {}
    });

    assert.deepEqual(result, { code: 0, reexecuted: false });
    assert.match(downloads[0].url, new RegExp(`/mac/main/${downloadArch}/`));

    const codesign = calls.find(({ spec }) => spec.command === "codesign");
    assert.deepEqual(
      codesign.spec.args,
      ["--verify", "--deep", "--strict", "/Volumes/Docker/Docker.app"]
    );
    assert.equal(codesign.io.stdout, null);
    assert.equal(codesign.io.stderr, null);

    const gatekeeper = calls.find(({ spec }) => spec.command === "spctl");
    assert.deepEqual(
      gatekeeper.spec.args,
      ["--assess", "--type", "execute", "--verbose=4", "/Volumes/Docker/Docker.app"]
    );
    assert.equal(gatekeeper.io.stdout, null);
    assert.equal(gatekeeper.io.stderr, null);

    const sudo = calls.find(({ spec }) => spec.command === "sudo").spec;
    assert.equal(sudo.args[0], "-p");
    assert.match(sudo.args[1], /^SpaceApp.*Mac administrator password.*input hidden/i);
    assert.ok(sudo.args[2].endsWith("/Contents/MacOS/install"));
    assert.ok(sudo.args.includes("--accept-license"));
    assert.ok(sudo.args.includes("--user=space-user"));
    assert.ok(calls.some(({ spec }) => spec.operation === "open-docker-desktop"));

    assert.match(stdout.value(), /password for your Mac administrator account/i);
    assert.match(stdout.value(), /not a Docker or SpaceApp password/i);
    assert.match(stdout.value(), /characters.*not.*displayed/i);
    assert.match(stdout.value(), /does not read, store, or log/i);
    assert.match(stdout.value(), /signature and macOS trust verification passed/i);
    assert.equal(stderr.value(), "");
  }
});

test("macOS authorization failure stops before SpaceApp image downloads and names the required account", async () => {
  const calls = [];
  const stdout = capture();
  const stderr = capture();

  const result = await ensureDockerAvailable({
    platform: "darwin",
    arch: "x64",
    env: { USER: "space-user", PATH: "/usr/bin:/bin" },
    stdin: Readable.from(["yes\n"]),
    stdout: stdout.stream,
    stderr: stderr.stream,
    execute: async (spec, io) => {
      calls.push({ spec, io });
      if (spec.command === "docker") return 127;
      if (spec.command === "sudo") return 1;
      return 0;
    },
    download: async () => {},
    launch: async () => {
      throw new Error("Docker Desktop must not launch after authorization failure.");
    },
    pathExists: async () => false,
    sleep: async () => {}
  });

  assert.deepEqual(result, { code: 1, reexecuted: false });
  assert.ok(calls.some(({ spec }) => spec.command === "sudo"));
  assert.equal(
    calls.some(({ spec }) => spec.command === "docker" && spec.args.includes("pull")),
    false
  );
  assert.match(stdout.value(), /password for your Mac administrator account/i);
  assert.match(stderr.value(), /macOS authorization failed/i);
  assert.match(stderr.value(), /Mac administrator account/i);
  assert.match(stderr.value(), /not a Docker or SpaceApp password/i);
  assert.match(stderr.value(), /No SpaceApp images were downloaded/i);
});

test("Ubuntu installs Docker Engine from Docker's official repository and re-enters the docker group", async () => {
  const calls = [];
  let serviceStarted = false;

  const result = await ensureDockerAvailable({
    platform: "linux",
    arch: "x64",
    env: { USER: "spaceuser", PATH: "/usr/bin:/bin" },
    stdin: Readable.from([]),
    stdout: capture().stream,
    stderr: capture().stream,
    execute: async (spec) => {
      calls.push(spec);
      if (spec.command === "docker") return serviceStarted ? 1 : 127;
      if (spec.command === "sudo" && spec.args.includes("systemctl")) {
        serviceStarted = true;
      }
      if (spec.command === "sg") return 0;
      return 0;
    },
    download: keyDownload("docker-apt-key.asc"),
    launch: async () => 0,
    pathExists: async () => true,
    sleep: async () => {},
    osRelease: {
      ID: "ubuntu",
      VERSION_CODENAME: "noble"
    },
    installArgs: {
      requestedProfile: "auto",
      requestedAccessMode: "host-root",
      noOpen: false
    }
  });

  assert.deepEqual(result, { code: 0, reexecuted: true });
  assert.ok(calls.some((spec) =>
    spec.command === "sudo" &&
    spec.args.join(" ") === "apt-get -o DPkg::Lock::Timeout=600 install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin"
  ));
  assert.ok(calls.some((spec) =>
    spec.command === "sudo" &&
    spec.args.join(" ") === "usermod -aG docker spaceuser"
  ));
  assert.ok(calls.some((spec) =>
    spec.command === "sg" &&
    spec.args[0] === "docker" &&
    spec.args[1] === "-c" &&
    spec.args[2].includes("SPACEAPP_PREREQUISITES_BOOTSTRAPPED=1") &&
    spec.args[2].includes("'install' '--profile' 'auto' '--access' 'host-root'")
  ));
});

test("Linux Docker group re-entry keeps an approved unattended install unattended (hz lab 1.2.0, 13/11)", async () => {
  const reentry = async (controller, flags = {}) => {
    const calls = [];
    const stdin = Readable.from([]);
    if (controller) stdin._spaceappPromptController = controller;
    const result = await ensureDockerAvailable({
      platform: "linux",
      arch: "x64",
      env: { USER: "spaceuser", PATH: "/usr/bin:/bin" },
      stdin,
      stdout: capture().stream,
      stderr: capture().stream,
      execute: async (spec) => {
        calls.push(spec);
        return spec.command === "docker" && spec.args.includes("info") ? 1 : 0;
      },
      sleep: async () => {},
      installArgs: { requestedProfile: "small", requestedAccessMode: "isolated", noOpen: true, ...flags }
    });
    assert.deepEqual(result, { code: 0, reexecuted: true });
    return calls.find((spec) => spec.command === "sg").args[2];
  };
  const answers = { confirm: true, profile: "small", access: "isolated", telemetry: false, open: false };
  assert.ok((await reentry({ nonInteractive: true, answers })).endsWith(
    `'--no-open' '--non-interactive' '--answers' '${JSON.stringify(answers)}'`
  ));
  assert.doesNotMatch(await reentry({ nonInteractive: true, answers: { confirm: false } }), /--non-interactive/);
  assert.doesNotMatch(await reentry(null), /--non-interactive|--answers/);
  // The run's other flags survive too: a --local-images lab install pulled from the registry after re-entry (hz lab 1.2.1).
  assert.ok((await reentry({ nonInteractive: true, answers },
    { companionsEnabled: true, ref: "hn", localImages: true, logFile: "/tmp/it's.log", json: true })).endsWith(
    `'--no-open' '--with-companions' '--ref' 'hn' '--local-images' '--log-file' '/tmp/it'\\''s.log' '--json' '--non-interactive' '--answers' '${JSON.stringify(answers)}'`
  ));
  assert.doesNotMatch(await reentry(null), /--local-images|--log-file|--ref|--json|--with-companions/);
  // An interactive run forwards its approved plan and install id; an unattended run's own answers win.
  const installId = "0b7f6c1e-3d4a-4b5c-8d9e-0f1a2b3c4d5e";
  const preset = { profile: "small", access: "isolated", companions: false, telemetry: true, open: false, confirm: true };
  const interactive = await reentry(null, { presetAnswers: preset, installId });
  assert.match(interactive, new RegExp(`'SPACEAPP_REENTRY_INSTALL_ID=${installId}'`));
  assert.ok(interactive.endsWith(`'--no-open' '--answers' '${JSON.stringify(preset)}'`));
  assert.ok((await reentry({ nonInteractive: true, answers }, { presetAnswers: preset })).endsWith(
    `'--non-interactive' '--answers' '${JSON.stringify(answers)}'`));
  await assert.rejects(reentry(null, { installId: "x; rm -rf ~" }), /Invalid install id/);
});

test("Linux starts an installed inactive Docker Engine, grants group access, and continues in one command", async () => {
  const calls = [];
  const stdout = capture();
  const stderr = capture();

  const result = await ensureDockerAvailable({
    platform: "linux",
    arch: "x64",
    env: { USER: "spaceuser", PATH: "/usr/bin:/bin" },
    stdin: Readable.from([]),
    stdout: stdout.stream,
    stderr: stderr.stream,
    execute: async (spec) => {
      calls.push(spec);
      if (spec.command === "docker") {
        return spec.args.includes("info") ? 1 : 0;
      }
      return 0;
    },
    download: async () => {
      throw new Error("An installed Docker Engine must not trigger a package download.");
    },
    sleep: async () => {},
    installArgs: {
      requestedProfile: "light",
      requestedAccessMode: "isolated",
      noOpen: true
    }
  });

  assert.deepEqual(result, { code: 0, reexecuted: true });
  const serviceIndex = calls.findIndex((spec) =>
    spec.command === "sudo" &&
    spec.args.join(" ") === "systemctl enable --now docker"
  );
  const groupIndex = calls.findIndex((spec) =>
    spec.command === "sudo" &&
    spec.args.join(" ") === "usermod -aG docker spaceuser"
  );
  const reentryIndex = calls.findIndex((spec) => spec.command === "sg");
  assert.ok(serviceIndex >= 0);
  assert.ok(groupIndex > serviceIndex);
  assert.ok(reentryIndex > groupIndex);
  assert.equal(
    calls.some((spec) =>
      spec.command === "sudo" &&
      ["apt-get", "dnf", "pacman"].includes(spec.args[0])
    ),
    false
  );
  assert.match(stdout.value(), /Membership grants root-level privileges/i);
  assert.match(stdout.value(), /Continuing SpaceApp installation with the new group membership/i);
  assert.equal(stderr.value(), "");
});

test("CachyOS and Arch-family derivatives install Docker through fixed pacman arguments", async () => {
  for (const release of [
    { ID: "cachyos", ID_LIKE: "arch" },
    { ID: "custom-desktop", ID_LIKE: "arch linux" }
  ]) {
    const calls = [];
    let serviceStarted = false;

    const result = await ensureDockerAvailable({
      platform: "linux",
      arch: "x64",
      env: { USER: "spaceuser" },
      stdin: Readable.from([]),
      stdout: capture().stream,
      stderr: capture().stream,
      execute: async (spec) => {
        calls.push(spec);
        if (spec.command === "docker") return serviceStarted ? 0 : 127;
        if (spec.command === "sudo" && spec.args.includes("systemctl")) {
          serviceStarted = true;
        }
        return 0;
      },
      download: async () => {
        throw new Error("Arch-family installation must not download repository bootstrap files.");
      },
      sleep: async () => {},
      osRelease: release,
      installArgs: { requestedProfile: "auto", requestedAccessMode: "host-root" }
    });

    assert.deepEqual(result, { code: 0, reexecuted: false });
    assert.ok(calls.some((spec) =>
      spec.command === "sudo" &&
      spec.args.join(" ") ===
        "pacman -S --needed --noconfirm docker docker-compose"
    ));
    assert.ok(calls.some((spec) =>
      spec.command === "sudo" &&
      spec.args.join(" ") === "systemctl enable --now docker"
    ));
    assert.equal(calls.some((spec) => spec.command === "sg"), false);
  }
});

async function dnfInstall(osRelease) {
  const calls = [];
  let serviceStarted = false;
  const written = {};
  const result = await ensureDockerAvailable({
    platform: "linux",
    arch: "x64",
    env: { USER: "spaceuser" },
    stdin: Readable.from([]),
    stdout: capture().stream,
    stderr: capture().stream,
    execute: async (spec) => {
      calls.push(spec);
      // The repository file is written to a temporary folder that is removed afterwards: keep what sudo installs.
      if (spec.command === "sudo" && spec.args[0] === "install") written[spec.args.at(-1)] = await readFile(spec.args.at(-2), "utf8");
      if (spec.command === "docker") return serviceStarted ? 0 : 127;
      if (spec.command === "sudo" && spec.args.includes("systemctl")) serviceStarted = true;
      return 0;
    },
    download: keyDownload("docker-rpm-key.asc"),
    launch: async () => 0,
    pathExists: async () => true,
    sleep: async () => {},
    osRelease,
    installArgs: { requestedProfile: "auto", noOpen: true }
  });
  return { result, calls, written, lines: calls.filter((spec) => spec.command === "sudo").map((spec) => spec.args.join(" ")) };
}

test("Fedora installs Docker from a locally written repository that trusts only the checked key (1.1.7 review)", async () => {
  const { result, calls, written, lines } = await dnfInstall({ ID: "fedora", VERSION_ID: "42" });
  assert.deepEqual(result, { code: 0, reexecuted: false });
  // Docker's own .repo file is never downloaded: its gpgkey= URLs would let dnf -y import another key.
  assert.equal(lines.some((line) => line.includes("config-manager") || line.includes("docker-ce.repo") && line.startsWith("dnf")), false);
  assert.equal(written[DOCKER_DNF_KEY_PATH], await readFile(new URL("./fixtures/docker-rpm-key.asc", import.meta.url), "utf8"));
  assert.equal(written["/etc/yum.repos.d/docker-ce.repo"], dockerDnfRepository("fedora"));
  assert.match(dockerDnfRepository("fedora"), /^baseurl=https:\/\/download\.docker\.com\/linux\/fedora\/\$releasever\/\$basearch\/stable$/m);
  assert.match(dockerDnfRepository("fedora"), /^gpgcheck=1$/m);
  assert.deepEqual(dockerDnfRepository("fedora").match(/^gpgkey=.*$/gm), [`gpgkey=file://${DOCKER_DNF_KEY_PATH}`]);
  const importIndex = lines.indexOf(`rpm --import ${DOCKER_DNF_KEY_PATH}`);
  const repositoryIndex = lines.findIndex((line) => line.endsWith(" /etc/yum.repos.d/docker-ce.repo"));
  const installIndex = lines.indexOf("dnf -y install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin");
  assert.ok(importIndex !== -1 && repositoryIndex > importIndex && installIndex > repositoryIndex, lines.join("\n"));
  assert.ok(calls.some((spec) => spec.command === "sudo" && spec.args.includes("systemctl")));
});

test("RHEL and CentOS use the same local repository with their own path", async () => {
  for (const id of ["rhel", "centos"]) {
    const { result, written } = await dnfInstall({ ID: id, VERSION_ID: "9" });
    assert.deepEqual(result, { code: 0, reexecuted: false }, id);
    assert.equal(written["/etc/yum.repos.d/docker-ce.repo"], dockerDnfRepository(id));
    assert.match(written["/etc/yum.repos.d/docker-ce.repo"], new RegExp(`linux/${id}/\\$releasever/`));
  }
});

test("Docker's repository keys are trusted only with their published fingerprints (review INT5-C-F14)", async () => {
  const fixture = async (name) => readFile(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
  assert.equal(openPgpFingerprint(await fixture("docker-apt-key.asc")), DOCKER_REPOSITORY_KEY_FINGERPRINTS.apt);
  assert.equal(openPgpFingerprint(await fixture("docker-rpm-key.asc")), DOCKER_REPOSITORY_KEY_FINGERPRINTS.rpm);
  assert.equal(openPgpFingerprint("not a key"), null);
  for (const [osRelease, wrongKey, trusted] of [
    [{ ID: "ubuntu", VERSION_CODENAME: "noble" }, "docker-rpm-key.asc", "/etc/apt/keyrings/docker.asc"],
    [{ ID: "fedora", VERSION_ID: "42" }, "docker-apt-key.asc", "--import"]
  ]) {
    const calls = [];
    const stderr = capture();
    const result = await ensureDockerAvailable({
      platform: "linux",
      arch: "x64",
      env: { USER: "spaceuser" },
      stdin: Readable.from([]),
      stdout: capture().stream,
      stderr: stderr.stream,
      execute: async (spec) => { calls.push(spec); return spec.command === "docker" ? 127 : 0; },
      download: keyDownload(wrongKey),
      launch: async () => 0,
      pathExists: async () => true,
      sleep: async () => {},
      osRelease,
      installArgs: { requestedProfile: "auto", noOpen: true }
    });
    assert.equal(result.code, 1, osRelease.ID);
    assert.match(stderr.value(), /does not have its published fingerprint/);
    assert.equal(calls.some((spec) => spec.args?.includes(trusted)), false, osRelease.ID);
    assert.equal(calls.some((spec) => spec.args?.includes("docker-ce")), false, osRelease.ID);
  }
});

test("a Docker key file is trusted only when every primary key in it is the published one (1.1.7 review)", async () => {
  const fixture = async (name) => readFile(new URL(`./fixtures/${name}`, import.meta.url), "utf8");
  const dearmor = (armored) => {
    const lines = armored.split(/\r?\n/);
    let index = lines.findIndex((line) => line.startsWith("-----BEGIN")) + 1;
    while (lines[index].trim() !== "") index += 1;
    const body = [];
    for (index += 1; !lines[index].startsWith("=") && !lines[index].startsWith("-----END"); index += 1) body.push(lines[index].trim());
    return Buffer.from(body.join(""), "base64");
  };
  const armor = (bytes) => ["-----BEGIN PGP PUBLIC KEY BLOCK-----", "", ...bytes.toString("base64").match(/.{1,64}/g), "-----END PGP PUBLIC KEY BLOCK-----", ""].join("\n");
  const apt = await fixture("docker-apt-key.asc"), rpm = await fixture("docker-rpm-key.asc");
  assert.deepEqual(openPgpPrimaryFingerprints(apt), [DOCKER_REPOSITORY_KEY_FINGERPRINTS.apt]);
  assert.deepEqual(openPgpPrimaryFingerprints(rpm), [DOCKER_REPOSITORY_KEY_FINGERPRINTS.rpm]);
  // The published certificate with another primary key appended in the same block, or in a second block: gpg imports both.
  const sameBlock = armor(Buffer.concat([dearmor(apt), dearmor(rpm)]));
  assert.deepEqual(openPgpPrimaryFingerprints(sameBlock), [DOCKER_REPOSITORY_KEY_FINGERPRINTS.apt, DOCKER_REPOSITORY_KEY_FINGERPRINTS.rpm]);
  assert.equal(openPgpPrimaryFingerprints(`${apt}\n${rpm}`), null);
  assert.equal(openPgpPrimaryFingerprints(armor(dearmor(apt).subarray(0, 40))), null);
  assert.equal(openPgpPrimaryFingerprints("not a key"), null);
  for (const [extra, message] of [[sameBlock, /must hold only Docker's published key/], [`${apt}\n${rpm}`, /does not have its published fingerprint/]]) {
    const calls = [];
    const stderr = capture();
    const result = await ensureDockerAvailable({
      platform: "linux",
      arch: "x64",
      env: { USER: "spaceuser" },
      stdin: Readable.from([]),
      stdout: capture().stream,
      stderr: stderr.stream,
      execute: async (spec) => { calls.push(spec); return spec.command === "docker" ? 127 : 0; },
      download: async (_url, destination) => writeFile(destination, extra),
      launch: async () => 0,
      pathExists: async () => true,
      sleep: async () => {},
      osRelease: { ID: "ubuntu", VERSION_CODENAME: "noble" },
      installArgs: { requestedProfile: "auto", noOpen: true }
    });
    assert.equal(result.code, 1);
    assert.match(stderr.value(), message);
    assert.equal(calls.some((spec) => spec.args?.includes("/etc/apt/keyrings/docker.asc")), false);
    assert.equal(calls.some((spec) => spec.args?.includes("docker-ce")), false);
  }
});

test("Linux rejects an unsafe username before granting docker-group access", async () => {
  const calls = [];
  const stderr = capture();

  const result = await ensureDockerAvailable({
    platform: "linux",
    arch: "x64",
    env: { USER: "user;touch-pwned" },
    stdin: Readable.from([]),
    stdout: capture().stream,
    stderr: stderr.stream,
    execute: async (spec) => {
      calls.push(spec);
      if (spec.command === "docker" && spec.args.includes("info")) return 1;
      return 0;
    },
    download: async () => {},
    launch: async () => 0,
    pathExists: async () => true,
    sleep: async () => {},
    installArgs: { requestedProfile: "auto", noOpen: true }
  });

  assert.deepEqual(result, { code: 1, reexecuted: false });
  assert.equal(calls.some((spec) => spec.args?.includes("user;touch-pwned")), false);
  assert.equal(calls.some((spec) => spec.command === "sg"), false);
  assert.match(stderr.value(), /valid non-root Linux username/i);
});

test("Docker downloads abort after a bounded timeout", async (context) => {
  const originalFetch = globalThis.fetch;
  context.after(() => {
    globalThis.fetch = originalFetch;
  });
  globalThis.fetch = (_url, { signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => {
      reject(signal.reason);
    }, { once: true });
  });

  await assert.rejects(
    downloadFile("https://desktop.docker.com/example", "/tmp/unused-spaceapp-download", {
      timeoutMs: 5
    }),
    /timed out/i
  );
});

test('Linux waits for a stopped engine to become ready without unnecessarily changing groups', async()=>{
  let probes=0;let started=false;let sleeps=0;const calls=[];
  const result=await ensureDockerAvailable({platform:'linux',env:{USER:'tester'},stdout:capture().stream,stderr:capture().stream,
    sleep:async()=>{sleeps++;},
    execute:async(spec)=>{calls.push(spec);if(spec.command==='sudo'){started=true;return 0;}if(spec.args[0]==='info')return started&&++probes>=3?0:1;return 0;}
  });
  assert.equal(result.code,0);assert.ok(sleeps>=2);
  assert.ok(calls.some(s=>s.args.includes('systemctl')));
  assert.ok(!calls.some(s=>s.args.includes('usermod')));
});

test("Linux as root installs Docker without sudo; a failed step names its command and exit code (clean install 12/12)", async () => {
  const calls = [];
  let serviceStarted = false;
  const stderr = capture();
  const run = (systemctlCode) => ensureDockerAvailable({
    platform: "linux",
    arch: "x64",
    env: { USER: "root", PATH: "/usr/bin:/bin" },
    stdin: Readable.from([]),
    stdout: capture().stream,
    stderr: stderr.stream,
    isRoot: true,
    // As root executeCommand runs a sudo step's command itself, so the mock does the same.
    execute: async (spec) => {
      calls.push(spec);
      const [command] = spec.command === "sudo" ? spec.args : [spec.command];
      if (command === "docker") return serviceStarted ? 0 : 127;
      if (command === "systemctl") {
        serviceStarted = systemctlCode === 0;
        return systemctlCode;
      }
      return 0;
    },
    download: keyDownload("docker-apt-key.asc"),
    sleep: async () => {},
    osRelease: { ID: "ubuntu", VERSION_CODENAME: "noble" },
    installArgs: { requestedProfile: "auto", requestedAccessMode: "host-root", noOpen: false }
  });

  assert.deepEqual(await run(0), { code: 0, reexecuted: false });
  assert.ok(calls.some((spec) => spec.command === "sudo" && spec.args[0] === "apt-get" && spec.args.includes("install") && spec.args.includes("DPkg::Lock::Timeout=600")));

  serviceStarted = false;
  assert.equal((await run(127)).code, 127);
  assert.match(stderr.value(), /step failed \(exit 127\): systemctl enable --now docker/);
  assert.match(stderr.value(), /systemctl not found/);
  assert.match(stderr.value(), /Without systemd/);
});

test("Linux without root and without sudo says so instead of failing silently", async () => {
  const stderr = capture();
  const result = await ensureDockerAvailable({
    platform: "linux",
    arch: "x64",
    env: { USER: "spaceuser", PATH: "/usr/bin:/bin" },
    stdin: Readable.from([]),
    stdout: capture().stream,
    stderr: stderr.stream,
    isRoot: false,
    execute: async (spec) => 127,
    download: keyDownload("docker-apt-key.asc"),
    sleep: async () => {},
    osRelease: { ID: "ubuntu", VERSION_CODENAME: "noble" },
    installArgs: { requestedProfile: "auto", requestedAccessMode: "host-root", noOpen: false }
  });
  assert.equal(result.code, 127);
  assert.match(stderr.value(), /step failed \(exit 127\): sudo install -m 0755 -d \/etc\/apt\/keyrings/);
  assert.match(stderr.value(), /sudo not found: run as root or install sudo/);
});

test("a Docker Desktop engine that never starts names Docker's most recent cause, the next step and the docs page", async () => {
  const { mkdtemp, mkdir, rm, utimes } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const local = await mkdtemp(join(tmpdir(), "spaceapp-docker-logs-"));
  const host = join(local, "Docker", "log", "host");
  await mkdir(host, { recursive: true });
  await writeFile(join(host, "old.log"), "error: WSL 2 is not installed\n");
  await utimes(join(host, "old.log"), new Date(1_000), new Date(1_000));
  await writeFile(join(host, "com.docker.backend.exe.log"), "starting\nWindows hypervisor is disabled at startup\n");

  const help = await dockerDesktopFailureHelp({ platform: "win32", env: { LOCALAPPDATA: local } });
  assert.match(help, /Windows hypervisor is turned off/);
  assert.match(help, /bcdedit \/set hypervisorlaunchtype auto/);
  assert.match(help, /nested virtualization/);
  assert.match(help, /https:\/\/spaceapp\.dev\/docs\/docker-cannot-start\//);

  // Lines copied from Docker Desktop 4.101 host logs (a Windows 11 lab VM without nested virtualization).
  await writeFile(join(host, "com.docker.backend.exe.log"),
    "[2026-12-01T07:17:32.580Z][wslexec][E] wsl.exe --version failed (stderr: \"The Windows Subsystem for Linux is not installed.\")\n");
  assert.match(await dockerDesktopFailureHelp({ platform: "win32", env: { LOCALAPPDATA: local } }), /WSL2 is missing/);
  await writeFile(join(host, "com.docker.backend.exe.log"),
    "[2026-12-15T03:51:25Z][wsl] hypervisor diagnosis evidence: map[hypervisorLaunchType:off hypervisorPresent:false virtualMachineHost:true virtualizationFirmwareEnabled:true wslError:HCS_E_HYPERV_NOT_INSTALLED]\n" +
    "WSL2 is unable to start since virtualization is not enabled on this machine.\n[W] no virtualization found: starting engine\nwsl: Failed to detect nested virtualization support, error: ERROR_INVALID_HANDLE\n");
  assert.match(await dockerDesktopFailureHelp({ platform: "win32", env: { LOCALAPPDATA: local } }), /hypervisor is turned off/);
  await writeFile(join(host, "com.docker.backend.exe.log"), "evidence: map[hypervisorLaunchType:off hypervisorPresent:false virtualizationFirmwareEnabled:false]\n");
  assert.match(await dockerDesktopFailureHelp({ platform: "win32", env: { LOCALAPPDATA: local } }), /hardware virtualization is not available/);
  await rm(join(host, "old.log"));
  await writeFile(join(host, "com.docker.backend.exe.log"), "evidence: map[hypervisorLaunchType:auto hypervisorPresent:true]\n");
  assert.match(await dockerDesktopFailureHelp({ platform: "win32", env: { LOCALAPPDATA: local } }), /did not say why/);

  const unknown = await dockerDesktopFailureHelp({ platform: "win32", env: { LOCALAPPDATA: join(local, "missing") } });
  assert.match(unknown, /did not say why/);
  assert.match(unknown, /docker-cannot-start/);
});

test("a successful install clears a RunOnce resume left by an earlier run, never the one it was started by (rc5 Windows 19/12, W4)", async () => {
  assert.match(windowsPowerShellArgs("unregister-spaceapp-resume")[4], /Remove-ItemProperty .*'SpaceAppResumeInstall'/);
  assert.match(windowsResumeScript({ executable: "C:\\node\\node.exe", entrypoint: "C:\\pkg\\bin\\spaceapp.mjs" }), /setlocal\r\nset "SPACEAPP_FROM_RESUME=1"\r\n/);
  const fromResume = { SPACEAPP_FROM_RESUME: "1" };
  // [unregister result, env, cleared]: a manual rerun (no resume env) removes a failed resume's files even when Windows already dropped the value.
  for (const [result, env, cleared] of [[0, fromResume, true], [1, fromResume, false], [new Error("powershell missing"), fromResume, false], [1, {}, true], [new Error("powershell missing"), {}, true]]) {
    const root = await mkdtemp(join(tmpdir(), "spaceapp-resume-clear-"));
    await writeFile(join(root, "resume-install.cmd"), "@echo off\r\n");
    await writeFile(join(root, "resume-answers.json"), "{}");
    const ops = [];
    const execute = async (spec) => { ops.push(spec.operation); if (result instanceof Error) throw result; return result; };
    assert.equal(await clearWindowsInstallResume({ root, execute, env }), cleared);
    assert.deepEqual(ops, ["unregister-spaceapp-resume"]);
    for (const name of ["resume-install.cmd", "resume-answers.json"]) {
      const left = await readFile(join(root, name), "utf8").then(() => true, () => false);
      assert.equal(left, !cleared, `${name} after exit ${result}`);
    }
  }
});

test("the Windows resume runs a copy of the launcher in the installation root, not npm's cache", async () => {
  // win32 paths are plain file names on Linux, so the files land in the current directory.
  const cwd = process.cwd();
  process.chdir(await mkdtemp(join(tmpdir(), "spaceapp-resume-copy-")));
  try {
    const root = process.platform === "win32" ? process.cwd() : "C:\\SpaceApp";
    const result = await ensureDockerAvailable({
      platform: "win32", arch: "x64", env: { LOCALAPPDATA: "C:\\Users\\Admin\\AppData\\Local" },
      stdin: Readable.from([]), stdout: capture().stream, stderr: capture().stream,
      execute: async (spec) => spec.command === "docker" ? 127 : 0,
      download: async () => {}, launch: async () => 0, pathExists: async () => false, sleep: async () => {},
      installArgs: { root, autoConfirm: true }, confirmRestart: async () => false
    });
    assert.equal(result.code, 3010);
    const launcher = win32.join(root, "launcher");
    const script = await readFile(win32.join(root, "resume-install.cmd"), "utf8");
    assert.ok(script.includes(`"${win32.join(launcher, "bin", "spaceapp.mjs")}" install`), script);
    for (const file of ["package.json", "bin/spaceapp.mjs", "templates/seccomp-cli.json"]) await access(join(launcher, file));
  } finally {
    process.chdir(cwd);
  }
});
