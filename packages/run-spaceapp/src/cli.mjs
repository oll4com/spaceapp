import { spawn } from "node:child_process";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { PromptController } from "./prompt-controller.mjs";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
import { tmpdir, userInfo } from "node:os";
import { join, win32 } from "node:path";
import process from "node:process";
import {
  addUser,
  addWorkspace,
  applyConfigRepairs,
  commitInstallation,
  composeCommand,
  composeProjectName,
  credentialProviders,
  initializeInstallation,
  inspectSystemResources,
  portAvailable,
  installResourceChecks,
  PROFILE_REQUIREMENTS,
  profileRuntimeSettings,
  loadConfig,
  planConfigRepairs,
  prepareInstallation,
  removeCredential,
  removeUser,
  removeWorkspace,
  resolveInstallAccessMode,
  resolveInstallProfile,
  resolveSpaceAppHome,
  saveConfig,
  withTelemetryInstallId,
  readRecordedDigests,
  selectLatestBackupId,
  SPACEAPP_UPGRADE_POLICY,
  upgradePath,
  userSlug,
  BACKUP_ID_PATTERN,
  PRE_RESTORE_MARKER,
  writeCredential,
  writeRuntimeFiles,
  writeSetupToken,
  withTrustedProxies
} from "./index.mjs";
import { captureProbe, inspectStoragePlan, storageChecks } from "./storage.mjs";
import {
  clearWindowsInstallResume,
  DOCKER_PROBE_TIMEOUT_MS,
  dockerDesktopFailureHelp,
  ensureDockerAvailable,
  prepareDockerCliPath,
  UUID_PATTERN,
  windowsPowerShellArgs
} from "./prerequisites.mjs";

/** The install id a Linux docker-group re-entry inherits from its parent run, so both halves report one install. */
function reentryInstallId(env) {
  const id = env?.SPACEAPP_PREREQUISITES_BOOTSTRAPPED === "1" ? String(env.SPACEAPP_REENTRY_INSTALL_ID ?? "") : "";
  return UUID_PATTERN.test(id) ? id : undefined;
}
import {
  HOST_ROOT_RUNTIME_COMPATIBLE,
  PACKAGE_VERSION,
  RUNTIME_VERSION,
  UNIVERSAL_COMMAND
} from "./package-info.mjs";
import {
  createInstallFunnel,
  normalizeInstallRef,
  installFunnelFacts,
  isInstallPingAllowed
} from "./telemetry.mjs";
import { PACKAGE_IMAGE_LOCK } from "./image-lock.mjs";
import { activeImages, downloadSize, downloadSummary } from "./image-sizes.mjs";
import { IMAGE_VERIFY_OFF_WARNING, imageVerificationOff } from "./image-attestations.mjs";
// scripts/portable-restore.mjs (in the core image) exits with this code when a restore changed nothing or put everything back.
export const RESTORE_UNCHANGED_EXIT = 3;

const APPLICATION_READY_WAIT_MINUTES = 10;
const APPLICATION_READY_WAIT_MS = APPLICATION_READY_WAIT_MINUTES * 60 * 1_000;
const APPLICATION_READY_POLL_MS = 2_000;
const APPLICATION_READY_ATTEMPT_TIMEOUT_MS = 5_000;
const APPLICATION_READY_MAX_ATTEMPTS = APPLICATION_READY_WAIT_MS / APPLICATION_READY_POLL_MS;
const APPLICATION_READY_PROGRESS_ATTEMPTS = 30_000 / APPLICATION_READY_POLL_MS;
const APPLICATION_READY_LOG_INTERVAL_SECONDS = 120;
const SETUP_STATUS_TIMEOUT_MS = 10_000;
const COMMAND_TIMED_OUT = 124;
const trustedCommands = new Set([
  "codesign",
  "docker",
  "hdiutil",
  "open",
  "powershell.exe",
  "sg",
  "shutdown.exe",
  "spctl",
  "sudo",
  "winget.exe",
  "wsl.exe",
  "xdg-open"
]);
const trustedEnvironmentNames = new Set([
  "SPACEAPP_DOCKER_INSTALLER_PATH",
  "SPACEAPP_OPEN_URL",
  "SPACEAPP_RESUME_SCRIPT_PATH"
]);

export function writeWindowsCredentialHint(platform, stderr) {
  if (platform !== "win32") {
    return;
  }
  stderr.write(
    "If the failure above mentions Docker credentials (\"A specified logon session does not exist\"), " +
    "Docker Desktop's credential helper requires an interactive Windows session. " +
    `Run "${UNIVERSAL_COMMAND} install" from your desktop terminal (not SSH/CI), or open Docker Desktop and sign in once, then retry.\n`
  );
}

// A per-user Docker Desktop keeps the compose plugin only in the user's .docker\cli-plugins and its own resources folder, so an
// empty --config hid it ("unknown flag: --project-name" on every registry pull, win121 lab 2026-11-13): name those folders.
export function headlessDockerConfig(env = process.env) {
  const dirs = [
    env.DOCKER_CONFIG ? win32.join(env.DOCKER_CONFIG, "cli-plugins") : env.USERPROFILE && win32.join(env.USERPROFILE, ".docker", "cli-plugins"),
    env.LOCALAPPDATA && win32.join(env.LOCALAPPDATA, "Programs", "DockerDesktop", "resources", "cli-plugins"),
    (env.ProgramFiles || env.PROGRAMFILES) && win32.join(env.ProgramFiles || env.PROGRAMFILES, "Docker", "Docker", "resources", "cli-plugins")
  ].filter(Boolean);
  return { auths: {}, cliPluginsExtraDirs: dirs };
}

export async function withHeadlessDockerConfig(platform, spec, run, env = process.env) {
  if (platform !== "win32") {
    return run(spec);
  }
  const configDir = await mkdtemp(join(tmpdir(), "spaceapp-docker-config-"));
  await writeFile(
    join(configDir, "config.json"),
    JSON.stringify(headlessDockerConfig(env)),
    { mode: 0o600 }
  );
  try {
    return await run({
      ...spec,
      args: ["--config", configDir, ...spec.args]
    });
  } finally {
    await rm(configDir, { recursive: true, force: true });
  }
}

function approvedAutomation(stdin) {
  const controller = stdin?._spaceappPromptController;
  return controller?.nonInteractive === true && controller.answers.confirm === true;
}

function interactiveAvailable(stdin) {
  return Boolean(stdin?.isTTY && typeof stdin?.setRawMode === "function");
}

async function promptYesNo(stdin, stdout, question, { defaultYes = false, answerKey = null } = {}) {
  for (;;) {
    const answer = (await readSecret(stdin, stdout, `${question} [${defaultYes ? "Y/n" : "y/N"}] `, { mask: false, answerKey, defaultValue: defaultYes ? "y" : "n" })).trim().toLowerCase();
    if (answer === "") {
      return defaultYes;
    }
    if (answer === "y" || answer === "yes" || answer === "true") {
      return true;
    }
    if (answer === "n" || answer === "no" || answer === "false") {
      return false;
    }
    stdout.write("Please answer y or n.\n");
  }
}

async function promptChoice(stdin, stdout, question, options, { defaultIndex = 0, answerKey = null } = {}) {
  stdout.write(`${question}\n`);
  options.forEach((option, index) => {
    stdout.write(`  [${index + 1}] ${option.label}\n`);
  });
  for (;;) {
    const answer = (await readSecret(stdin, stdout, `Select 1-${options.length} [${defaultIndex + 1}]: `, { mask: false, answerKey, defaultValue: String(defaultIndex + 1) })).trim();
    if (answer === "") {
      return options[defaultIndex].value;
    }
    const byValue = options.find((option) => option.value === answer);
    if (byValue) return byValue.value;
    const index = /^\d+$/.test(answer) ? Number(answer) : NaN;
    if (Number.isInteger(index) && index >= 1 && index <= options.length) {
      return options[index - 1].value;
    }
    stdout.write(`Invalid choice. Enter a number between 1 and ${options.length}.\n`);
  }
}

async function finalConfirmation(stdin, stdout, lines, { defaultYes = false } = {}) {
  stdout.write("SpaceApp setup plan:\n");
  for (const line of lines) {
    stdout.write(`  - ${line}\n`);
  }
  // --non-interactive never takes a Yes default: applying needs an explicit confirm answer.
  const approved = await promptYesNo(stdin, stdout, "Apply this plan?", { defaultYes: defaultYes && stdin?._spaceappPromptController?.nonInteractive !== true, answerKey: "confirm" });
  if (!approved) {
    stdout.write("Cancelled. No changes were made.\n");
  }
  return approved;
}

async function readRawConfig(root) {
  let raw;
  try {
    raw = JSON.parse(await readFile(join(root, "config.json"), "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") {
      return null;
    }
    raw = null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  return raw;
}

const RUNONCE_CONTINUATION_LIFETIME_MS = 24 * 60 * 60 * 1_000;

function currentOsUsername({ platform, env }) {
  if (platform === "win32") {
    return env.USERNAME || env.USER || userInfo().username;
  }
  return env.USER || userInfo().username;
}

function runOnceContinuationPath(root) {
  return join(root, "var", "runonce-continuation.json");
}

async function readRunOnceContinuation(root, { platform, runtimeVersion, env = process.env }) {
  if (platform !== "win32") {
    return null;
  }
  // Only the resume after sign-in continues the plan; a manual run after a failed install takes its own options (W5, rc11 lab 21/12: --profile large ran the saved medium).
  if (env.SPACEAPP_FROM_RESUME !== "1") {
    await consumeRunOnceContinuation(root);
    return null;
  }
  let payload;
  try {
    payload = JSON.parse(await readFile(runOnceContinuationPath(root), "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") {
      return null;
    }
    return null;
  }
  if (
    !payload ||
    typeof payload !== "object" ||
    payload.targetVersion !== runtimeVersion ||
    typeof payload.nonce !== "string" ||
    payload.nonce.length < 32 ||
    !payload.actions ||
    typeof payload.actions !== "object" ||
    Array.isArray(payload.actions) ||
    payload.installRoot !== root ||
    payload.user !== currentOsUsername({ platform, env: process.env }) ||
    !Number.isFinite(payload.createdAt) ||
    !Number.isFinite(payload.expiresAt) ||
    payload.expiresAt - payload.createdAt > RUNONCE_CONTINUATION_LIFETIME_MS ||
    Date.now() > payload.expiresAt
  ) {
    await rm(runOnceContinuationPath(root), { force: true }).catch(() => {});
    return null;
  }
  return payload;
}

async function consumeRunOnceContinuation(root) {
  await rm(runOnceContinuationPath(root), { force: true }).catch(() => {});
}

async function writeRunOnceContinuation(root, { runtimeVersion, actions }) {
  await mkdir(join(root, "var"), { recursive: true, mode: 0o700 });
  const createdAt = Date.now();
  const payload = {
    user: currentOsUsername({ platform: "win32", env: process.env }),
    installRoot: root,
    targetVersion: runtimeVersion,
    nonce: randomBytes(32).toString("base64url"),
    createdAt,
    expiresAt: createdAt + RUNONCE_CONTINUATION_LIFETIME_MS,
    actions
  };
  await writeFile(runOnceContinuationPath(root), `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
}

export async function run(argv, {
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  stdout = process.stdout,
  stderr = process.stderr,
  stdin = process.stdin,
  execute = executeCommand,
  inspectResources = inspectSystemResources,
  ensureDocker = ensureDockerAvailable,
  portFree = portAvailable,
  prepareDockerPath = prepareDockerCliPath,
  request = globalThis.fetch,
  sleep = wait,
  persistSetupToken = writeSetupToken,
  launcherVersion = PACKAGE_VERSION,
  runtimeVersion = RUNTIME_VERSION,
  hostRootRuntimeCompatible = HOST_ROOT_RUNTIME_COMPATIBLE
} = {}) {
  const globalFlags = {
    localImages: false,
    json: false,
    plan: false,
    nonInteractive: false,
    logFile: null,
    answersFile: null
  };
  const filteredArgv = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--local-images") {
      globalFlags.localImages = true;
    } else if (arg === "--json") {
      globalFlags.json = true;
    } else if (arg === "--plan") {
      globalFlags.plan = true;
    } else if (arg === "--non-interactive") {
      globalFlags.nonInteractive = true;
    } else if (arg === "--log-file") {
      if (i + 1 >= argv.length) throw new Error("--log-file needs a file path");
      globalFlags.logFile = argv[++i];
    } else if (arg.startsWith("--log-file=")) {
      globalFlags.logFile = arg.slice("--log-file=".length);
    } else if (arg === "--answers") {
      if (i + 1 >= argv.length) throw new Error("--answers needs a file path");
      globalFlags.answersFile = argv[++i];
    } else if (arg.startsWith("--answers=")) {
      globalFlags.answersFile = arg.slice("--answers=".length);
    } else {
      filteredArgv.push(arg);
    }
  }

  const promptController = new PromptController({
    stdin,
    stdout,
    stderr,
    logFile: globalFlags.logFile,
    nonInteractive: globalFlags.nonInteractive,
    answersFile: globalFlags.answersFile,
    planMode: globalFlags.plan,
    jsonMode: globalFlags.json
  });
  if (stdin) {
    stdin._spaceappPromptController = promptController;
  }

  const [command = "help", ...args] = filteredArgv;
  const root = resolveSpaceAppHome({ env, platform });
  if (imageVerificationOff(env)) stderr.write(IMAGE_VERIFY_OFF_WARNING);

  if (["help", "--help", "-h"].includes(command) || args.includes("--help") || args.includes("-h")) {
    stdout.write(helpText());
    return 0;
  }
  if (globalFlags.localImages) {
    const originalExecute = execute;
    execute = async (spec, io) => {
      if (spec.command === "docker" && spec.args?.includes("compose")) {
        if (spec.args.at(-1) === "pull") {
          stdout.write("Local images only: skipping registry downloads.\n");
          // Compose's own image list, so a missing image stops here with a clear step, not as a raw "No such image" at startup (rc4 Windows 18/12 j).
          const listed = await captureProbe(originalExecute, { ...spec, args: [...spec.args.slice(0, -1), "config", "--images"] });
          const missing = [];
          for (const image of new Set((listed ?? "").split(/\s+/).filter(Boolean))) {
            if (await captureProbe(originalExecute, { command: "docker", args: ["image", "inspect", "--format", "{{.Id}}", image] }) === null) missing.push(image);
          }
          if (missing.length) {
            stderr.write(`--local-images: Docker has no local copy of ${missing.join(", ")}. Load each one (docker load -i <file>) or build and tag it with that name, then run the install again.\n`);
            return 1;
          }
          return 0;
        }
        const index = spec.args.indexOf("up");
        if (index !== -1) spec = {...spec, args: [...spec.args.slice(0,index+1), "--pull", "never", ...spec.args.slice(index+1)]};
      }
      return originalExecute(spec, io);
    };
  }
  if (command !== "install") {
    await prepareDockerPath({ platform, env });
  }
  if (command === "help" || command === "--help" || command === "-h") {
    stdout.write(helpText());
    return 0;
  }
  if (command === "--version" || command === "-v") {
    stdout.write(`${launcherVersion}\n`);
    return 0;
  }
  if (globalFlags.plan) {
    stdout.write(`[PLAN] Preview execution for "${command}" at ${root} (no changes applied).\n`);
    return 0;
  }
  if (command === "install") {
    return installCommand(args, {
      root,
      launcherVersion,
      runtimeVersion,
      hostRootRuntimeCompatible,
      platform,
      arch,
      env,
      stdin,
      stdout,
      stderr,
      execute,
      inspectResources,
      ensureDocker,
      portFree,
      prepareDockerPath,
      request,
      sleep,
      persistSetupToken,
      globalFlags
    });
  }
  if (command === "init") {
    assertNoArgs(args, "init");
    const approved = await requireChangeApproval(stdin, stdout, [
      `Create a new SpaceApp installation at ${root}`,
      "This writes configuration, secrets, and runtime files."
    ]);
    if (!approved) {
      return 0;
    }
    const result = await initializeInstallation(root, { version: runtimeVersion });
    stdout.write(`SpaceApp initialized at ${root}\n`);
    if (result.setupToken) {
      stdout.write(`One-time setup token: ${result.setupToken}\n`);
      stdout.write("Store it temporarily; it expires after first owner setup.\n");
    }
    stdout.write(
      `Next: ${UNIVERSAL_COMMAND} doctor && ${UNIVERSAL_COMMAND} up && ${UNIVERSAL_COMMAND} open\n`
    );
    return 0;
  }

  if (command === "doctor" && !args.includes("--fix")) {
    assertNoArgs(args, "doctor");
    return doctor({ root, platform, stdout, stderr, execute, stdin, inspectResources, request });
  }
  if (command === "repair" || command === "doctor" && args.includes("--fix")) {
    if (args.some((arg) => !["--dry-run", "--fix"].includes(arg))) throw new Error(`Usage: ${UNIVERSAL_COMMAND} repair [--dry-run] or doctor --fix`);
    return repairRuntime({ root, config: null, platform, stdin, stdout, stderr, execute, request, sleep, ensureDocker, env, arch, inspectResources, dryRun: args.includes("--dry-run"), localImages: globalFlags.localImages });
  }
  // A first install that failed and rolled back leaves volumes and a container but no config.json (1.2.1 Windows lab): purge still clears them.
  const purge = command === "uninstall" && args[0] === "--purge-data";
  let config = await loadConfig(root).catch((error) => {
    // A command that needs config.json ran before install: name the missing
    // step instead of surfacing the raw ENOENT (doctor already explains this case).
    if (error.code === "ENOENT" && !purge) {
      throw new Error(`SpaceApp is not installed at ${root}. Run "${UNIVERSAL_COMMAND} install" first.`);
    }
    if (purge && error.code === "ENOENT") return null;
    throw error;
  });
  const proxied = config && withTrustedProxies(config, env);
  if (proxied && proxied !== config) await saveConfig(root, config = proxied);
  if (config && commandNeedsRuntimeFiles(command, args)) {
    const withId = withTelemetryInstallId(config);
    if (withId !== config) await saveConfig(root, config = withId);
    await writeRuntimeFiles(root, config);
  }
  const runtimeExecute = (spec, io) => executeWithDockerDiagnostics(
    execute,
    spec,
    io,
    { platform, stderr }
  );

  if (["up", "down", "status", "logs"].includes(command)) {
    assertNoArgs(args, command);
    return runtimeExecute(composeCommand(command, root, { profile: config.profile, companionsEnabled: config.companionsEnabled }), { stdin, stdout, stderr });
  }
  if (command === "open") {
    assertNoArgs(args, "open");
    const url = `http://${config.bindHost}:${config.port}`;
    const openCode = await openBrowser(url, platform, execute, { stdin, stdout, stderr });
    if (openCode !== 0) {
      stderr.write(openManuallyText(url));
    }
    return 0;
  }
  if (command === "doctor") {
    assertNoArgs(args, "doctor");
    return doctor({ root, platform, stdout, stderr, execute, stdin, inspectResources, request });
  }
  if (command === "selftest") {
    if (args.length) throw new Error("Usage: selftest [--json]");
    return selftestCommand({ root, config, stdout, request, json: globalFlags.json });
  }
  if (command === "support-bundle") {
    const validOut = args.length === 2 && args[0] === "--out" && args[1] !== "" && !args[1].startsWith("--");
    if (args.length > 0 && !validOut) throw new Error(`Usage: ${UNIVERSAL_COMMAND} support-bundle [--out <file>]`);
    const outPath = validOut ? args[1] : null;
    return supportBundleCommand({ root, config, platform, arch, stdout, stderr, execute: runtimeExecute, request, outPath });
  }
  if (command === "repair") {
    const dryRun = args.includes("--dry-run");
    return repairRuntime({ root, config, platform, stdin, stdout, stderr, execute: runtimeExecute, request, sleep, dryRun, localImages: globalFlags.localImages });
  }
  if (command === "reinstall") {
    assertNoArgs(args, "reinstall");
    return reinstallCommand({ root, config, platform, stdin, stdout, stderr, execute: runtimeExecute, request, sleep });
  }
  if (command === "factory-reset") {
    assertNoArgs(args, "factory-reset");
    return factoryResetCommand({ root, config, platform, stdin, stdout, stderr, execute: runtimeExecute, runtimeVersion, persistSetupToken });
  }
  if (command === "workspace") {
    return workspaceCommand(args, { root, config, platform, stdin, stdout, stderr, execute: runtimeExecute });
  }
  if (command === "credentials") {
    return credentialsCommand(args, { root, config, stdin, stdout, stderr, execute: runtimeExecute });
  }
  if (command === "user") {
    return userCommand(args, { root, config, stdin, stdout, stderr, execute: runtimeExecute, request, sleep });
  }
  if (command === "provider") {
    return providerCommand(args, { root, config, stdin, stdout, stderr, execute: runtimeExecute });
  }
  if (command === "owner") {
    return ownerCommand(args, { root, config, stdin, stdout, stderr, execute: runtimeExecute });
  }
  if (command === "update") {
    return updateCommand(args, {
      root,
      config,
      version: runtimeVersion,
      platform,
      stdin,
      stdout,
      stderr,
      execute: runtimeExecute,
      request,
      sleep,
      inspectResources, ensureDocker, env, arch, localImages: globalFlags.localImages
    });
  }
  if (command === "rollback") {
    assertNoArgs(args, "rollback");
    if (!config.previousVersion) {
      throw new Error("No previous SpaceApp version is recorded.");
    }
    // A failed update leaves config.json at the version it tried (retainFailedUpgrade): any other version here and rollback would not land on the one that ran before.
    const failed = await pendingRecovery(root);
    if (failed && failed.recovery.attemptedVersion !== config.version) {
      stderr.write(`The last update (to ${failed.recovery.attemptedVersion}) failed and needs recovery, but SpaceApp is configured as ${config.version}: a rollback to ${config.previousVersion} would not return to the version that ran before it. Run "${UNIVERSAL_COMMAND} doctor --fix". No changes were made.\n`);
      return 1;
    }
    // Pinned when this installation recorded the previous version's digests; otherwise said before the owner agrees.
    const pinned = PACKAGE_IMAGE_LOCK?.runtimeVersion === config.previousVersion || Boolean((await readRecordedDigests(root))[config.previousVersion]);
    const approved = await requireChangeApproval(stdin, stdout, [
      `Runtime image version: ${config.version} -> ${config.previousVersion}`,
      "Rollback restores the previously recorded runtime images and configuration.",
      pinned
        ? `The ${config.previousVersion} images are pulled by the digests recorded when it was installed.`
        : `No digests were recorded for ${config.previousVersion} (installed before digest pinning): its images are pulled by version tag.`
    ]);
    if (!approved) {
      return 0;
    }
    const rollback = {
      ...config,
      version: config.previousVersion,
      previousVersion: config.version
    };
    await writeRuntimeFiles(root, rollback);
    const pullCode = await withHeadlessDockerConfig(
      platform,
      composeCommand("pull", root, { profile: rollback.profile, companionsEnabled: rollback.companionsEnabled }),
      (pullSpec) => runtimeExecute(pullSpec, { stdin, stdout, stderr })
    );
    if (pullCode !== 0) {
      await writeRuntimeFiles(root, config);
      return pullCode;
    }
    const upCode = await runtimeExecute(composeCommand("up", root, { profile: rollback.profile, companionsEnabled: rollback.companionsEnabled }), { stdin, stdout, stderr });
    if (upCode !== 0) {
      await writeRuntimeFiles(root, config);
      return upCode;
    }
    await saveConfig(root, rollback);
    const ready = await waitForReadiness({
      url: `http://${rollback.bindHost}:${rollback.port}`,
      request,
      sleep: sleep || wait,
      onProgress: async ({ elapsedSeconds }) => {
        stdout.write(`Waiting for SpaceApp readiness after rollback (${elapsedSeconds}s)...\n`);
      }
    });
    if (!ready) {
      stderr.write(`SpaceApp ${rollback.version} was started, but readiness check timed out. Run "${UNIVERSAL_COMMAND} doctor --fix".\n`);
      return 1;
    }
    if (failed) await writeFile(failed.path, `${JSON.stringify({ ...failed.recovery, status: "ROLLED_BACK", rolledBackAt: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
    stdout.write(`Rolled back to SpaceApp ${rollback.version}.\n`);
    return 0;
  }
  if (command === "backup") {
    assertNoArgs(args, command);
    // A paused, consistent backup first (external review 2026-10-16 #3), then the workspace list and CLI settings (pilot F8).
    const backupCode = await backupWithWritersPaused(runtimeExecute, root, config, { stdin, stdout, stderr });
    if (backupCode !== 0) return backupCode;
    await addBackupExtras({ root, config, stdin, stdout, stderr, execute: runtimeExecute })
      .catch((error) => stderr.write(`The backup was created; its workspace list and CLI settings were not added: ${error.message}\n`));
    return 0;
  }
  if (command === "restore") {
    if (args.length > 1 || (args[0] && !BACKUP_ID_PATTERN.test(args[0]))) throw new Error(`Usage: ${UNIVERSAL_COMMAND} restore [backup-id]`);
    // Without an id a second restore must not take the backup the first one made of the data it replaced.
    const backupId = args[0] ?? await selectLatestBackupId(root, { skipPreRestore: true });
    if (!await stat(join(root, "backups", backupId)).then((entry) => entry.isDirectory(), () => false)) {
      throw new Error(`No backup ${backupId} in ${join(root, "backups")}.`);
    }
    // Automation types it only through --non-interactive --answers '{"confirm":true,"restore":"RESTORE"}', never by default.
    const confirmation = await readSecret(
      stdin,
      stdout,
      `Type RESTORE to replace current SpaceApp data with the backup ${backupId}: `,
      { mask: false, answerKey: approvedAutomation(stdin) ? "restore" : null }
    );
    if (confirmation !== "RESTORE") {
      throw new Error("Restore cancelled.");
    }
    const backupCode = await backupWithWritersPaused(runtimeExecute, root, config, { stdin, stdout, stderr });
    if (backupCode !== 0) return backupCode;
    // The backup just made holds the data from before the restore.
    const safetyBackupId = await selectLatestBackupId(root);
    if (safetyBackupId !== backupId) await writeFile(join(root, "backups", safetyBackupId, PRE_RESTORE_MARKER), "", { mode: 0o600 });
    const stopCode = await runtimeExecute(composeCommand("stopForPortableRestore", root, { profile: config.profile, companionsEnabled: config.companionsEnabled }), { stdin, stdout, stderr });
    if (stopCode !== 0) return stopCode;
    const restoreCode = await runtimeExecute(
      composeCommand("restore", root, { backupId, profile: config.profile }),
      { stdin, stdout, stderr }
    );
    if (restoreCode !== 0) {
      // Exit 3: the restore changed nothing or put every database and file back, so SpaceApp starts again as it was (1.1.8).
      if (restoreCode === RESTORE_UNCHANGED_EXIT) {
        const againCode = await runtimeExecute(composeCommand("up", root, { profile: config.profile, companionsEnabled: config.companionsEnabled }), { stdin, stdout, stderr });
        stderr.write(againCode === 0
          ? `The restore of ${backupId} did not happen; SpaceApp runs again with its data from before the restore (also kept in the backup ${safetyBackupId}).\n`
          : `The restore of ${backupId} did not happen and SpaceApp could not be started again; run "${UNIVERSAL_COMMAND} up". Its data from before the restore is kept in the backup ${safetyBackupId}.\n`);
        return restoreCode;
      }
      stderr.write(`The restore of ${backupId} failed and SpaceApp stays stopped: the messages above say what is left at the backup's state. To start SpaceApp anyway, run "${UNIVERSAL_COMMAND} up"; to try again, run "${UNIVERSAL_COMMAND} restore ${backupId}". The data from before the restore is kept in the backup ${safetyBackupId}.\n`);
      return restoreCode;
    }
    const upCode = await runtimeExecute(composeCommand("up", root, { profile: config.profile, companionsEnabled: config.companionsEnabled }), { stdin, stdout, stderr });
    if (upCode !== 0) return upCode;
    await restoreBackupExtras({ root, config, backupId, stdin, stdout, stderr, execute: runtimeExecute })
      .catch((error) => stderr.write(`The data was restored; the CLI settings of the backup were not: ${error.message}\n`));
    stdout.write(`Restored ${backupId}. To go back to the data from before it, run "${UNIVERSAL_COMMAND} restore ${safetyBackupId}".\n`);
    return 0;
  }
  if (command === "uninstall") {
    if (args.length === 0) {
      const approved = await requireChangeApproval(stdin, stdout, [
        "Stop and remove SpaceApp containers and network.",
        "Data, configuration, secrets, and backups remain at the installation root.",
        "Docker volumes are retained; a global SpaceApp CLI, if installed, is not removed."
      ]);
      if (!approved) {
        return 0;
      }
      stdout.write("Stopping and removing SpaceApp containers and network...\n");
      const code = await runtimeExecute(
        composeCommand("down", root, { profile: config.profile, companionsEnabled: config.companionsEnabled }),
        { stdin, stdout, stderr }
      );
      if (code === 0) {
        stdout.write("SpaceApp runtime removed successfully. It is safe to run this command again.\n");
        stdout.write(`Data, configuration, secrets, and backups remain at ${root}.\n`);
        stdout.write("Docker volumes are retained. A global SpaceApp CLI, if installed, is not removed.\n");
        stdout.write("To remove only the global CLI, run: npm uninstall -g run-spaceapp\n");
      } else {
        stderr.write(`Uninstall could not remove the runtime (Docker exit ${code}).\n`);
        stdout.write(`Data, configuration, secrets, and backups remain at ${root}.\n`);
        stdout.write("A global SpaceApp CLI, if installed, is not removed.\n");
      }
      return code;
    }
    if (args.length === 1 && args[0] === "--purge-data") {
      const confirmation = await readSecret(stdin, stdout, "Type DELETE to remove Docker volumes: ", { mask: false, answerKey: "purgeConfirm" });
      if (confirmation !== "DELETE") {
        throw new Error("Purge cancelled.");
      }
      stdout.write("Removing SpaceApp containers, network, and Docker volumes...\n");
      const purgeSpec = config
        ? composeCommand("purge", root, { profile: config.profile, companionsEnabled: config.companionsEnabled })
        // No compose files to read: Compose finds the project's containers, network and volumes by its project label.
        : { command: "docker", args: ["compose", "--project-name", composeProjectName(root), "--project-directory", root, "down", "--volumes", "--remove-orphans"] };
      // A failed first `compose up` returns while Docker still creates a container (~10 s, 1.2.1 lab); `down` then skips the volumes it
      // holds and still exits 0. Purge again until nothing of the project is left, for at most 12 x 5 s, then name what stays.
      let code, left = [];
      for (let attempt = 1; ; attempt += 1) {
        code = await runtimeExecute(purgeSpec, { stdin, stdout, stderr });
        left = code === 0 ? await projectLeftovers(execute, root) : [];
        if (code !== 0 || left.length === 0 || attempt === 12) break;
        await sleep(5000);
      }
      if (code === 0 && left.length > 0) {
        stderr.write(`SpaceApp Docker volume purge left: ${left.join(", ")}. Run "${UNIVERSAL_COMMAND} uninstall --purge-data" again.\n`);
        stdout.write(`Host files remain at ${root}; a global SpaceApp CLI, if installed, is not removed.\n`);
        return 1;
      }
      if (code === 0) {
        // W3 (Windows rc8): a kept config.json made a later install of an older version stop at DOWNGRADE with no runtime left.
        if (config) await rename(join(root, "config.json"), join(root, "config.purged.json")).catch((error) => { if (error?.code !== "ENOENT") throw error; });
        stdout.write("SpaceApp runtime and Docker volumes removed successfully.\n");
        stdout.write(`Still on disk at ${root}: secrets (provider API keys and generated passwords), backups, update checkpoints and the old configuration (config.purged.json).\n`);
        stdout.write("A new install in that folder starts with an empty database but uses the saved keys and passwords again.\n");
        stdout.write("To erase them too, delete that folder yourself; its backups cannot be recovered afterwards.\n");
        stdout.write("A global SpaceApp CLI, if installed, is not removed.\n");
        stdout.write("To remove only the global CLI, run: npm uninstall -g run-spaceapp\n");
      } else {
        stderr.write(`SpaceApp Docker volume purge failed (Docker exit ${code}).\n`);
        stdout.write(`Host files remain at ${root}; a global SpaceApp CLI, if installed, is not removed.\n`);
      }
      return code;
    }
    throw new Error(`Usage: ${UNIVERSAL_COMMAND} uninstall [--purge-data]`);
  }

  throw new Error(`Unknown command "${command}". Run "${UNIVERSAL_COMMAND} help".`);
}

async function installCommand(args, options) {
  const funnel = { report: null, stage: "resources", ended: false };
  // Ctrl+C or a kill during the install still reports the stage it stopped at, then exits as the signal would.
  const onSignal = (signal) => {
    const report = funnel.ended ? null : funnel.report;
    funnel.ended = true;
    void Promise.resolve(report?.("install_failed", { stage: funnel.stage }))
      .finally(() => process.exit(signal === "SIGINT" ? 130 : 143));
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  try {
    return await installSteps(args, options, funnel);
  } catch (error) {
    // A throw outside the steps' own handling (Docker path, resources, storage plan, doctor) still ends a started install.
    if (!funnel.ended) await funnel.report?.("install_failed", { stage: funnel.stage });
    throw error;
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
  }
}

async function installSteps(args, {
  root,
  launcherVersion,
  runtimeVersion,
  hostRootRuntimeCompatible,
  platform,
  arch,
  env,
  stdin,
  stdout,
  stderr,
  execute,
  inspectResources,
  ensureDocker,
  portFree,
  prepareDockerPath,
  request,
  sleep,
  persistSetupToken,
  globalFlags = {}
}, funnel) {
  const noWebRelay = args.includes("--no-web-relay");
  const wizard = await planInteractiveSetup({
    args: args.filter((arg) => arg !== "--no-web-relay"),
    root,
    runtimeVersion,
    platform,
    stdin,
    stdout,
    stderr,
    execute,
    inspectResources, request, sleep, ensureDocker, env, arch, localImages: globalFlags.localImages
  });
  if (wizard.exit !== undefined) {
    return wizard.exit;
  }
  const {
    requestedProfile,
    requestedAccessMode,
    noOpen,
    companionsEnabled,
    telemetryEnabled,
    installId,
    ref
  } = wizard;
  const existingConfig = await loadExistingInstallation(root);
  const accessMode = resolveInstallAccessMode(
    requestedAccessMode,
    existingConfig?.accessMode ?? "isolated"
  );
  if (accessMode === "host-root" && platform !== "linux") {
    throw new Error("Host-root access is supported only on Linux.");
  }
  if (accessMode === "host-root" && !hostRootRuntimeCompatible) {
    throw new Error(
      "Host-root access is disabled for this launcher-only candidate because its runtime images were not rebuilt. Use --access isolated."
    );
  }
  await prepareDockerPath({ platform, env });
  const resources = await inspectResources(root);
  let profile = requestedProfile === "auto" && existingConfig
    ? existingConfig.profile : resolveInstallProfile(requestedProfile, resources);
  if (accessMode === "host-root") {
    stderr.write(
      "WARNING: host-root access lets SpaceApp CLI sessions read and modify the entire Linux host through /host, including credentials and system files.\n"
    );
  }
  const result = await prepareInstallation(root, {
    version: runtimeVersion,
    profile,
    accessMode,
    ...(companionsEnabled ? { companionsEnabled } : {})
  });
  // The stored choice also drives the app's first_answer event after later updates, so an explicit
  // SPACEAPP_TELEMETRY at install time is stored like the answer it overrides (as for the install ping).
  // A fresh install gets the relay unless --no-web-relay; an update keeps its choice (older installs stay LAN-only).
  if (!existingConfig || noWebRelay) result.config = { ...result.config, webRelay: !noWebRelay };
  result.config = withTrustedProxies(result.config, env);
  if (!existingConfig && isInstallPingAllowed({ consent: telemetryEnabled, env })) {
    result.config = { ...result.config, telemetry: true, installId: installId ?? reentryInstallId(env) ?? randomUUID() };
  }
  // The funnel reports the step a fresh install with telemetry on stopped at; an install that never
  // reports completed or failed (interrupted, or an error outside these steps) stays "started".
  const reportFunnel = existingConfig || !result.config.installId ? null : createInstallFunnel({
    installId: result.config.installId, platform, arch, launcherVersion, runtimeVersion, request,
    facts: installFunnelFacts({ platform, resources, profile, accessMode, ref })
  });
  funnel.report = reportFunnel;
  // Awaited so install_started always reaches spaceapp.dev before a failure or completion of the same install.
  // A Docker-group re-entry continues the parent's install, which already sent install_started.
  if (result.config.installId !== reentryInstallId(env)) await reportFunnel?.("install_started");
  const failInstall = async (code) => {
    if (code !== 0 && !funnel.ended) {
      funnel.ended = true;
      await reportFunnel?.("install_failed", { stage: funnel.stage });
    }
    return code;
  };

  stdout.write(`Launcher version: ${launcherVersion}\n`);
  stdout.write(
    `Runtime image version: ${existingConfig?.version ?? "not installed"} -> ${result.config.version}\n`
  );
  stdout.write(
    `Profile: ${existingConfig?.profile ?? "not configured"} -> ${result.config.profile}\n`
  );
  stdout.write(
    `Access: ${existingConfig?.accessMode ?? "not configured"} -> ${result.config.accessMode}\n`
  );
  stdout.write(existingConfig
    ? "Preserved existing data, workspaces, credentials, secrets, and persistent Docker volumes.\n"
    : "Future refreshes preserve data, workspaces, credentials, secrets, and persistent Docker volumes.\n");
  stdout.write(
    `Selected profile: ${profile} (${formatGibibytes(resources.totalMemoryBytes)} GiB system memory detected).\n`
  );
  stdout.write(`SpaceApp installation root: ${root}\n`);
  const operation = existingConfig ? (existingConfig.version === runtimeVersion ? "repair" : "upgrade") : "fresh";
  if (installResourceChecks(resources, profile, { operation }).some((check) => !check.ok)) {
    const doctorCode = await doctor({
      root,
      platform,
      stdout,
      stderr,
      execute,
      stdin,
      inspectResources,
      resources,
      profile, operation
    });
    stderr.write(
      `Installation stopped before downloading images. Fix the failed checks and run "${UNIVERSAL_COMMAND} install" again.\n`
    );
    return failInstall(doctorCode);
  }

  // Only a fresh install: on update or repair our own container holds this port.
  if (!existingConfig && !await portFree(result.config.port, result.config.bindHost)) {
    stderr.write(
      `Port ${result.config.port} on ${result.config.bindHost} is already in use by another program. ` +
      `Stop that program or move it to another port, then run "${UNIVERSAL_COMMAND} install" again. Installation stopped before downloading images.\n`
    );
    return failInstall(1);
  }

  funnel.stage = "docker";
  const prerequisiteResult = await ensureDocker({
    platform,
    arch,
    env,
    stdin,
    stdout,
    stderr,
    execute,
    sleep,
    installArgs: {
      root, requestedProfile, requestedAccessMode, noOpen, autoConfirm: true, companionsEnabled, ref, noWebRelay,
      localImages: globalFlags.localImages, logFile: globalFlags.logFile, json: globalFlags.json,
      installId: reportFunnel ? result.config.installId : null,
      presetAnswers: existingConfig ? null : {
        profile: requestedProfile, access: accessMode, companions: Boolean(companionsEnabled),
        telemetry: Boolean(telemetryEnabled), open: !noOpen, confirm: true
      }
    }
  });
  if (prerequisiteResult.reexecuted) {
    return prerequisiteResult.code;
  }
  if (prerequisiteResult.code !== 0) {
    stderr.write(
      `Installation stopped before downloading images. Fix the failed checks and run "${UNIVERSAL_COMMAND} install" again.\n`
    );
    return failInstall(prerequisiteResult.code);
  }

  funnel.stage = "doctor";

  let storagePlan = await inspectStoragePlan({ root, config: result.config, existingConfig, resources, execute, operation });
  if (requestedProfile === "auto" && !existingConfig) {
    const engineProfile = resolveInstallProfile("auto", storagePlan.resources);
    if (engineProfile !== profile) {
      profile = engineProfile;
      result.config = { ...result.config, profile };
      stdout.write(`Docker resources select profile: ${profile}.\n`);
      storagePlan = await inspectStoragePlan({ root, config: result.config, resources: storagePlan.resources, execute, operation });
    }
  }
  const doctorCode = await doctor({
    root,
    platform,
    stdout,
    stderr,
    execute,
    stdin,
    inspectResources,
    resources,
    profile,
    dockerReady: true, operation, storagePlan
  });
  if (doctorCode !== 0) {
    stderr.write(
      `Installation stopped before downloading images. Fix the failed checks and run "${UNIVERSAL_COMMAND} install" again.\n`
    );
    return failInstall(doctorCode);
  }
  const stagedStateRoot = await mkdtemp(join(tmpdir(), "run-spaceapp-install-"));
  let runtimeMutationAttempted = false;
  let upgradeCheckpoint = null;
  const failAfterRuntimeMutation = async (code) => {
    await failInstall(code);
    if (runtimeMutationAttempted) {
      await reportInstallDiagnostics({
        root,
        stateRoot: stagedStateRoot,
        profile,
        platform,
        stdin,
        stdout,
        stderr,
        execute
      });
      if (upgradeCheckpoint) {
        await retainFailedUpgrade(root, upgradeCheckpoint,
          {...result.config,accessMode:existingConfig.accessMode}, {stdin,stdout,stderr,execute});
      } else await restoreRuntimeAfterFailedInstall({
        root,
        stagedStateRoot,
        existingConfig,
        attemptedProfile: profile,
        companionsEnabled,
        platform,
        stdin,
        stdout,
        stderr,
        execute
      });
      runtimeMutationAttempted = false;
    }
    return code;
  };
  try {
    funnel.stage = "pull";
    await commitInstallation(stagedStateRoot, result.config, { projectRoot: root });
    const stagedComposeCommand = (action, options = {}) =>
      composeCommand(action, root, {
        profile,
        stateRoot: stagedStateRoot,
        companionsEnabled,
        ...options
      });
    if (!globalFlags.localImages && typeof request === "function") {
      const settings = profileRuntimeSettings(profile);
      const refs = activeImages(
        await readFile(join(stagedStateRoot, "compose.yml"), "utf8").catch(() => ""),
        await readFile(join(stagedStateRoot, "runtime.env"), "utf8").catch(() => ""),
        [...(settings.browserEnabled ? ["standard"] : []), ...(settings.temporalEnabled ? ["workflows"] : []), ...(companionsEnabled ? ["companions"] : [])]
      );
      const size = refs.length ? await downloadSize(refs, request, arch) : null;
      if (size) stdout.write(downloadSummary(size));
    }
    const pullCode = await withHeadlessDockerConfig(
      platform,
      stagedComposeCommand("pull"),
      (pullSpec) => executeWithDockerDiagnostics(
        execute,
        pullSpec,
        { stdin, stdout, stderr },
        { platform, stderr }
      )
    );
    if (pullCode !== 0) return failInstall(pullCode);
    funnel.stage = "storage";
    if (await verifyStorage({ root, config: result.config, existingConfig, operation,
      inspectResources, execute, stdout, stderr }) !== 0) return failInstall(1);
    funnel.stage = "start";
    if(existingConfig && existingConfig.version !== result.config.version) {
      upgradeCheckpoint = await createQuiescedCheckpoint(root, existingConfig, {stdin,stdout,stderr,execute,platform});
    }
    runtimeMutationAttempted = true;
    if (existingConfig && !profileRuntimeSettings(existingConfig.profile).temporalEnabled &&
        profileRuntimeSettings(profile).temporalEnabled) {
      const temporalCode = await executeWithDockerDiagnostics(execute,
        stagedComposeCommand("enableTemporal"), { stdin, stdout, stderr }, { platform, stderr });
      if (temporalCode !== 0) return await failAfterRuntimeMutation(temporalCode);
    }
    const upCode = await executeWithDockerDiagnostics(
      execute,
      stagedComposeCommand("up"),
      { stdin, stdout, stderr },
      { platform, stderr }
    );
    if (upCode !== 0) return await failAfterRuntimeMutation(upCode);

    const url = `http://${result.config.bindHost}:${result.config.port}`;
    funnel.stage = "ready";
    stdout.write(
      `Waiting up to ${APPLICATION_READY_WAIT_MINUTES} minutes for SpaceApp services to become ready...\n`
    );
    const ready = await waitForApplicationReady({
      url,
      request,
      sleep,
      attemptTimeoutMs: Number(env.SPACEAPP_READY_ATTEMPT_TIMEOUT_MS) || APPLICATION_READY_ATTEMPT_TIMEOUT_MS,
      onProgress: async ({ elapsedSeconds }) => {
        stdout.write(
          `Still waiting for SpaceApp services (${elapsedSeconds} seconds elapsed; ` +
          `up to ${APPLICATION_READY_WAIT_MINUTES} minutes)...\n`
        );
        try {
          const statusCode = await executeWithDockerDiagnostics(
            execute,
            stagedComposeCommand("status"),
            { stdin, stdout, stderr },
            { platform, stderr }
          );
          if (statusCode !== 0) {
            stderr.write(`SpaceApp service status check failed with Docker exit ${statusCode}.\n`);
          }
        } catch (error) {
          stderr.write(
            `SpaceApp could not collect status diagnostics: ${error?.message || String(error)}.\n`
          );
        }
        if (
          elapsedSeconds % APPLICATION_READY_LOG_INTERVAL_SECONDS === 0 &&
          elapsedSeconds < APPLICATION_READY_WAIT_MINUTES * 60
        ) {
          stdout.write(`Showing recent startup logs after ${elapsedSeconds} seconds...\n`);
          try {
            const logsCode = await executeWithDockerDiagnostics(
              execute,
              stagedComposeCommand("logs", { lines: 50 }),
              { stdin, stdout, stderr },
              { platform, stderr }
            );
            if (logsCode !== 0) {
              stderr.write(`SpaceApp startup log check failed with Docker exit ${logsCode}.\n`);
            }
          } catch (error) {
            stderr.write(
              `SpaceApp could not collect logs diagnostics: ${error?.message || String(error)}.\n`
            );
          }
        }
      }
    });
    if (!ready) {
      stderr.write(
        `SpaceApp containers started, but the application did not become ready within ` +
        `${APPLICATION_READY_WAIT_MINUTES} minutes.\n`
      );
      return await failAfterRuntimeMutation(1);
    }

    funnel.stage = "owner_setup";
    let setupStatus;
    try {
      setupStatus = await requestSetupStatus({ url, request });
    } catch (error) {
      stderr.write(
        `SpaceApp is ready, but owner setup status could not be verified: ${error?.message || String(error)}\n` +
        `Run "${UNIVERSAL_COMMAND} status" and "${UNIVERSAL_COMMAND} logs", then run "${UNIVERSAL_COMMAND} install" again.\n`
      );
      return await failAfterRuntimeMutation(1);
    }

    let setupToken = null;
    if (setupStatus.setupRequired) {
      setupToken = randomBytes(32).toString("base64url");
      const rotateCode = await executeWithDockerDiagnostics(
        execute,
        stagedComposeCommand("rotateOwnerSetupToken"),
        {
          stdin,
          stdout,
          stderr,
          input: `${setupToken}\n`
        },
        { platform, stderr }
      );
      if (rotateCode !== 0) {
        stderr.write(
          `SpaceApp is ready, but a fresh owner setup token could not be created. Run "${UNIVERSAL_COMMAND} owner rotate-setup-token".\n`
        );
        return await failAfterRuntimeMutation(rotateCode);
      }
    }

    // Saved right after the rotate: a core that restarts takes this file again (initializeOwnerSetup, step 6b).
    if (setupToken) {
      try {
        await persistSetupToken(root, setupToken);
      } catch {
        stderr.write(
          "SpaceApp accepted a new setup token, but it could not be saved locally.\n" +
          `Run "${UNIVERSAL_COMMAND} owner rotate-setup-token" to obtain a usable token.\n`
        );
        return await failAfterRuntimeMutation(1);
      }
    }

    funnel.stage = "cleanup";
    const cleanupCode = await removeInactiveProfileServices({root, config: result.config,
      stateRoot: stagedStateRoot, execute, stdin, stdout, stderr});
    if (cleanupCode !== 0) return await failAfterRuntimeMutation(cleanupCode);

    await commitInstallation(root, result.config);
    if(upgradeCheckpoint) await markCheckpointVerified(upgradeCheckpoint);
    if (platform === "win32") {
      await consumeRunOnceContinuation(root);
      await clearWindowsInstallResume({ root, execute, env });
    }
    runtimeMutationAttempted = false;
    funnel.ended = true;
    await reportFunnel?.("install_completed", { profile });
    stdout.write(`SpaceApp is ready at ${url}\n`);
    if (setupToken) {
      stdout.write(`One-time setup token: ${setupToken}\n`);
      stdout.write('The page that opens fills it in; if it does not, paste it into the "One-time setup token" field.\n');
      stdout.write("It expires in 15 minutes and stops working after the first owner is created.\n");
      stdout.write(`If it expires, run: ${UNIVERSAL_COMMAND} owner rotate-setup-token\n`);
    } else {
      stdout.write(
        "\nNotice: Existing SpaceApp database detected with an already registered operator account.\n" +
        "Sign in using your existing email and password.\n" +
        `- Forgot password? Run: "${UNIVERSAL_COMMAND} owner reset-password"\n` +
        `- Clean install from scratch: "${UNIVERSAL_COMMAND} factory-reset"\n\n`
      );
    }
    stdout.write(
      "Next: open the Getting Started room and use OpenCode. A working free model is selected on first launch.\n" +
      "Or ask Nous in its dock: it answers on the same free model, with no account or key.\n" +
      `Optional providers: "${UNIVERSAL_COMMAND} credentials set <provider>".\n`
    );
    if (noOpen) return 0;
    // The token rides in the URL fragment: the browser never sends it to a server, and the setup page fills the field.
    const openCode = await openBrowser(setupToken ? `${url}/#setup-token=${setupToken}` : url, platform, execute, { stdin, stdout, stderr });
    if (openCode !== 0) {
      stderr.write(openManuallyText(url));
    }
    return 0;
  } catch (error) {
    await failAfterRuntimeMutation(1);
    throw error;
  } finally {
    await rm(stagedStateRoot, { recursive: true, force: true });
  }
}

async function removeInactiveProfileServices({root, config, stateRoot = root, execute, stdin, stdout, stderr}) {
  const settings = profileRuntimeSettings(config.profile);
  for (const [enabled, action, profile] of [
    [settings.browserEnabled, "removeBrowser", "standard"],
    [settings.temporalEnabled, "removeTemporal", "medium"]
  ]) {
    if (enabled) continue;
    const code = await execute(composeCommand(action, root, {profile, stateRoot}), {stdin, stdout, stderr});
    if (code !== 0) {
      stderr.write("Inactive service cleanup failed. Data volumes were preserved. Run doctor --fix.\n");
      return code;
    }
  }
  return 0;
}

async function planInteractiveSetup({
  args,
  root,
  runtimeVersion,
  platform,
  stdin,
  stdout,
  stderr,
  execute,
  inspectResources,
  request, sleep, ensureDocker, env, arch, localImages = false
}) {
  const parsed = parseInstallArgs(args);
  const rawExisting = await readRawConfig(root);
  const repairs = planConfigRepairs(rawExisting);
  const path = upgradePath(rawExisting?.version ?? null, runtimeVersion);
  const interactive = interactiveAvailable(stdin);
  const continuation = await readRunOnceContinuation(root, { platform, runtimeVersion, env });

  if (!interactive && !continuation && !approvedAutomation(stdin)) {
    stderr.write(
      "SpaceApp setup changes require an interactive terminal (TTY). " +
      "Re-run from a terminal, or continue an approved Windows RunOnce plan.\n"
    );
    return { exit: 1 };
  }

  const resources = await inspectResources(root);
  const resolveProfileChoice = (choice) => {
    // An installed SpaceApp already has its disk space, so only CPU and memory decide what fits.
    const fitting = resolveInstallProfile(choice, rawExisting ? { ...resources, freeDiskBytes: Number.MAX_SAFE_INTEGER } : resources);
    if (choice !== "auto") return { resolved: fitting, display: fitting };
    const resolved = rawExisting?.profile ?? fitting;
    return { resolved, display: resolved === fitting ? `auto (${resolved})`
      : `auto (keeps ${resolved} from the existing configuration; this computer fits ${fitting}, add --profile ${fitting} to change)` };
  };

  if (continuation) {
    await consumeRunOnceContinuation(root);
    stdout.write("Continuing the approved unattended SpaceApp setup plan.\n");
    await applyApprovedConfigRepairs(root, rawExisting);
    const actions = continuation.actions ?? {};
    return {
      requestedProfile: actions.profile ?? "auto",
      requestedAccessMode: actions.accessMode,
      noOpen: actions.noOpen !== false,
      companionsEnabled: actions.companionsEnabled ?? false,
      telemetryEnabled: actions.telemetry ?? false,
      installId: actions.installId,
      ref: normalizeInstallRef(actions.ref)
    };
  }

  if (path === "fresh") {
    // Before any question: every profile needs this many CPUs, and preflight would refuse only after the wizard (clean install 12/12).
    const minCpus = Math.min(...Object.values(PROFILE_REQUIREMENTS).map((requirement) => requirement.cpuCount));
    if (resources.cpuCount < minCpus) {
      stderr.write(`SpaceApp needs ${minCpus} CPUs; this machine has ${resources.cpuCount}. Run it on a machine (or VM) with at least ${minCpus} CPUs.\n`);
      return { exit: 1 };
    }
    const profileChoice = await promptChoice(stdin, stdout, "Which installation profile?", [
      { label: `auto (${resolveProfileChoice("auto").resolved}; ${resources.cpuCount} CPUs, ${formatGibibytes(resources.totalMemoryBytes)} GiB RAM, ${formatGibibytes(resources.freeDiskBytes)} GiB free)`, value: "auto" },
      { label: "small (SpaceApp + OpenCode; no background workflows or managed browser)", value: "small" },
      { label: "medium (background workflows and integration workers)", value: "medium" },
      { label: "large (workflows + managed browser; larger resource limits)", value: "large" },
      { label: "light (2 GB class: workflows + one managed browser)", value: "light" },
      { label: "standard (legacy compatibility)", value: "standard" }
    ], { defaultIndex: Math.max(0, ["auto", "small", "medium", "large", "light", "standard"].indexOf(parsed.requestedProfile)), answerKey: "profile" });
    // host-root exists only on Linux, so Windows and macOS have no access question (an explicit --access host-root still fails later).
    const accessChoice = platform !== "linux" ? parsed.requestedAccessMode ?? "isolated" : await promptChoice(stdin, stdout, "Which access mode?", [
      { label: "isolated (recommended; no host access)", value: "isolated" },
      { label: "host-root (Linux only; CLI sessions can read and modify the whole host)", value: "host-root" }
    ], { defaultIndex: parsed.requestedAccessMode === "host-root" ? 1 : 0, answerKey: "access" });
    stdout.write("Companions are two optional helper containers: codex-lb (pools Codex/ChatGPT accounts) and Headroom (compresses context sent to OpenAI-compatible APIs); most setups leave them off.\n");
    const companionsChoice = await promptYesNo(stdin, stdout, "Enable companion services (codex-lb, Headroom)?", { defaultYes: parsed.companionsEnabled, answerKey: "companions" });
    stdout.write(
      "Anonymous telemetry sends spaceapp.dev a random install ID with the OS and its version, CPUs, RAM, profile,\n" +
      "install progress, screen size, browser, language and country (no IP is stored), whether the owner, a CLI and\n" +
      "a first answer were set up, one 'active' event a day, and the --ref channel code if the command has one.\n" +
      "Never files, prompts, answers, accounts or credentials.\n"
    );
    const telemetryChoice = await promptYesNo(stdin, stdout, "Enable anonymous usage telemetry?", { defaultYes: false, answerKey: "telemetry" });
    // Created at consent so a Windows continuation after the Docker install keeps the same install id.
    const installId = telemetryChoice ? reentryInstallId(env) ?? randomUUID() : undefined;
    let dockerChoice = true;
    if (platform === "win32") {
      // A shell opened before Docker was installed lacks it on PATH (Windows rc5 re-test 19/12, N6).
      await prepareDockerCliPath({ platform, env });
      const dockerProbe = await detectDockerAvailable({ execute });
      if (dockerProbe !== 0) {
        dockerChoice = await promptYesNo(stdin, stdout, "Docker Engine was not detected. Include automatic Docker installation?", { defaultYes: true });
      }
    }
    const openBrowserChoice = await promptYesNo(stdin, stdout, "Open the web application when installation completes?", { defaultYes: !parsed.noOpen, answerKey: "open" });

    const { resolved } = resolveProfileChoice(profileChoice);
    const approved = await finalConfirmation(stdin, stdout, [
      `Installation root: ${root}`,
      `Runtime image version: not installed -> ${runtimeVersion}`,
      `Profile: ${profileChoice === "auto" ? `auto (${resolved})` : profileChoice}`,
      `Access mode: ${accessChoice}`,
      `Companions: ${companionsChoice ? "enabled" : "disabled"}`,
      `Telemetry: ${telemetryChoice ? "enabled" : "disabled"}`,
      `Docker installation: ${dockerChoice ? "automatic if missing" : "not included"}`,
      `Open browser afterwards: ${openBrowserChoice ? "yes" : "no"}`,
      "Future refreshes preserve data, workspaces, credentials, secrets, and persistent Docker volumes."
    ], { defaultYes: true });
    if (!approved) {
      return { exit: 0 };
    }
    if (platform === "win32") {
      await storeUnattendedContinuation(root, runtimeVersion, stdout, {
        profile: profileChoice,
        accessMode: accessChoice,
        companionsEnabled: companionsChoice,
        telemetry: telemetryChoice,
        installId,
        ref: parsed.ref,
        noOpen: !openBrowserChoice
      });
    }
    return {
      requestedProfile: profileChoice,
      requestedAccessMode: accessChoice,
      noOpen: !openBrowserChoice,
      companionsEnabled: companionsChoice,
      telemetryEnabled: telemetryChoice,
      installId,
      ref: parsed.ref
    };
  }

  if (path === "same" && !hasRequestedConfigChange(rawExisting, parsed)) {
    const choice = await promptChoice(stdin, stdout, `SpaceApp ${rawExisting.version} is already installed. What would you like to do?`, [
      { label: "Run doctor diagnostics (read-only)", value: "doctor" },
      { label: "Repair the runtime (recreate containers from the current configuration)", value: "repair" },
      { label: "Cancel", value: "cancel" }
    ], {defaultIndex:1, answerKey:"action"});
    if (choice === "cancel") {
      stdout.write("Cancelled. No changes were made.\n");
      return { exit: 0 };
    }
    if (choice === "doctor") {
      return { exit: await doctor({ root, platform, stdout, stderr, execute, stdin, inspectResources, resources }) };
    }
    await applyApprovedConfigRepairs(root, rawExisting);
    const config = await loadExistingInstallation(root);
    const code = await repairRuntime({ root, config, platform, stdin, stdout, stderr, execute, request, sleep, ensureDocker, env, arch, inspectResources, localImages });
    if(code === 0 && !parsed.noOpen) await openBrowser(`http://${config.bindHost}:${config.port}`, platform, execute, {stdin,stdout,stderr});
    return {exit:code};
  }

  if (path === "downgrade") {
    stderr.write(
      `WARNING: target ${runtimeVersion} is OLDER than the installed ${rawExisting.version}.\n` +
      "A downgrade can lose data created by the newer version.\n"
    );
    const typed = await readSecret(stdin, stdout, "Type DOWNGRADE to proceed with the controlled rollback: ", { mask: false });
    if (typed !== "DOWNGRADE") {
      stdout.write("Cancelled. No changes were made.\n");
      return { exit: 0 };
    }
  } else if (path === "unsupported") {
    stderr.write(
      `Installed version ${rawExisting.version} is older than the minimum supported upgrade source ` +
      `${SPACEAPP_UPGRADE_POLICY.minSupportedSourceVersion}. Make a backup, then reinstall from scratch.\n`
    );
    return { exit: 1 };
  } else if (path === "unknown") {
    stderr.write(
      `Installed version ${rawExisting.version} cannot be compared with target ${runtimeVersion}. Installation cancelled.\n`
    );
    return { exit: 1 };
  }

  const repairLines = repairs.actions.map((action) => `Config repair: ${action.detail}`);
  const approved = await finalConfirmation(stdin, stdout, [
    `Installation root: ${root}`,
    `Runtime image version: ${rawExisting?.version ?? "not installed"} -> ${runtimeVersion}`,
    `Profile: ${rawExisting?.profile ?? "not configured"} -> ${resolveProfileChoice(parsed.requestedProfile).display}`,
    `Access mode: ${rawExisting?.accessMode ?? "not configured"} -> ${resolveInstallAccessMode(parsed.requestedAccessMode, rawExisting?.accessMode ?? "isolated")}`,
    ...repairLines,
    path === "preserve-recreate"
      ? "Runtime: preserve/recreate (containers are recreated without touching data volumes)."
      : "Runtime: staged upgrade with a verified checkpoint; a failure after cutover preserves current data for recovery with doctor --fix.",
    "Preserved: data, workspaces, credentials, secrets, and persistent Docker volumes."
  ], { defaultYes: true });
  if (!approved) {
    return { exit: 0 };
  }
  await applyApprovedConfigRepairs(root, rawExisting);
  if (platform === "win32") {
    await storeUnattendedContinuation(root, runtimeVersion, stdout, {
      profile: parsed.requestedProfile,
      accessMode: parsed.requestedAccessMode,
      companionsEnabled: parsed.companionsEnabled,
      noOpen: parsed.noOpen
    });
  }
  return {
    requestedProfile: parsed.requestedProfile,
    requestedAccessMode: parsed.requestedAccessMode,
    noOpen: parsed.noOpen,
    companionsEnabled: parsed.companionsEnabled,
    telemetryEnabled: false
  };
}

function hasRequestedConfigChange(rawExisting, parsed) {
  if (!rawExisting) {
    return false;
  }
  if (
    parsed.requestedAccessMode !== undefined &&
    rawExisting.accessMode !== parsed.requestedAccessMode
  ) {
    return true;
  }
  if (parsed.companionsEnabled && rawExisting.companionsEnabled !== true) {
    return true;
  }
  if (parsed.requestedProfile !== "auto" && rawExisting.profile !== parsed.requestedProfile) {
    return true;
  }
  return false;
}

async function applyApprovedConfigRepairs(root, rawExisting) {
  if (!rawExisting) {
    return null;
  }
  const { actions } = planConfigRepairs(rawExisting);
  if (actions.length === 0) {
    return null;
  }
  const repaired = applyConfigRepairs(rawExisting);
  await saveConfig(root, repaired);
  return repaired;
}

async function detectDockerAvailable({ execute }) {
  try {
    return await execute({ command: "docker", args: ["--version"], timeoutMs: DOCKER_PROBE_TIMEOUT_MS }, { stdin: null, stdout: null, stderr: null });
  } catch {
    return 127;
  }
}

// The approved plan covers its own continuation; a separate [y/N] was a 7th question on Windows (rc5 19/12). A successful install consumes it.
async function storeUnattendedContinuation(root, runtimeVersion, stdout, actions) {
  await writeRunOnceContinuation(root, { runtimeVersion, actions });
  stdout.write("If Windows must restart for Docker, SpaceApp finishes this same setup by itself after you sign in again (within 24 hours).\n");
}

async function repairRuntime({ root, config, platform, stdin, stdout, stderr, execute, request, sleep, dryRun = false, ensureDocker = ensureDockerAvailable, env = process.env, arch = process.arch, inspectResources = inspectSystemResources, localImages = false }) {
  const raw = await readRawConfig(root);
  const plan = planConfigRepairs(raw);
  if (dryRun) {
    stdout.write(`Config repairs planned: ${JSON.stringify(plan)}\n`);
    return 0;
  }
  if (!raw) throw new Error(`No installation found. Run "${UNIVERSAL_COMMAND} install" first.`);
  const repaired = applyConfigRepairs(raw);
  if (!await requireChangeApproval(stdin, stdout, [
    "Repair configuration and recreate the current runtime without deleting data.",
    ...plan.actions.map((action) => action.detail)
  ])) return 1;
  const prerequisites = await ensureDocker({platform, arch, env, stdin, stdout, stderr, execute, sleep: sleep || wait,
    // W2 (Windows rc8): the resume a repair schedules keeps --local-images, else it pulls the images the run loaded.
    installArgs: {root,requestedProfile:repaired.profile,requestedAccessMode:repaired.accessMode,noOpen:true,autoConfirm:true,localImages}});
  if(prerequisites.reexecuted || prerequisites.code !== 0) return prerequisites.code;
  await warnMissingVolumes({ root, execute, stderr });
  config = withTelemetryInstallId(repaired);
  if (await verifyStorage({ root, config, existingConfig: config, operation: "repair", inspectResources, execute, stdout, stderr }) !== 0) return 1;
  await saveConfig(root, config);
  await writeRuntimeFiles(root, config);
  const pullCode = await withHeadlessDockerConfig(
    platform,
    composeCommand("pull", root, { profile: config.profile, companionsEnabled: config.companionsEnabled }),
    (pullSpec) => execute(pullSpec, { stdin, stdout, stderr })
  );
  if (pullCode !== 0) {
    writeWindowsCredentialHint(platform, stderr);
    return pullCode;
  }
  if (await verifyStorage({ root, config, existingConfig: config, operation: "repair", inspectResources, execute, stdout, stderr }) !== 0) return 1;
  const upCode = await execute(
    composeCommand("repair", root, { profile: config.profile, companionsEnabled: config.companionsEnabled }),
    { stdin, stdout, stderr }
  );
  if (upCode !== 0) {
    return upCode;
  }
  if (typeof request === "function") {
    const url = `http://${config.bindHost}:${config.port}`;
    const ready = await waitForReadiness({
      url,
      request,
      sleep: sleep || wait,
      onProgress: async ({ elapsedSeconds }) => {
        stdout.write(`Waiting for SpaceApp readiness after repair (${elapsedSeconds}s)...\n`);
      }
    });
    if (!ready) {
      stderr.write("SpaceApp runtime repair completed, but readiness check timed out.\n");
      return 1;
    }
  }
  const cleanupCode = await removeInactiveProfileServices({root, config, execute, stdin, stdout, stderr});
  if (cleanupCode !== 0) return cleanupCode;
  stdout.write(`SpaceApp ${config.version} runtime repaired.\n`);
  return 0;
}

async function performUpdate({
  root,
  config,
  targetVersion,
  platform,
  stdin,
  stdout,
  stderr,
  execute,
  preserveRecreate,
  request,
  sleep,
  inspectResources = inspectSystemResources
}) {
  const updated = withTelemetryInstallId(targetVersion === config.version
    ? config
    : {
      ...config,
      version: targetVersion,
      previousVersion: config.version
    });
  const stagedRoot = await mkdtemp(join(tmpdir(), "spaceapp-update-"));
  let checkpoint = null;
  try {
    await commitInstallation(stagedRoot, updated, { projectRoot: root });
    const stagedCommand = (action) => composeCommand(action, root, {...updated, stateRoot: stagedRoot});
    const pullCode = await withHeadlessDockerConfig(
      platform, stagedCommand("pull"),
      (pullSpec) => execute(pullSpec, { stdin, stdout, stderr })
    );
    if (pullCode !== 0) {
      writeWindowsCredentialHint(platform, stderr);
      throw new Error(`Image pull failed with Docker exit ${pullCode}.`);
    }
    if (await verifyStorage({ root, config: updated, existingConfig: config, operation: "upgrade", inspectResources, execute, stdout, stderr }) !== 0) return 1;
    checkpoint = await createQuiescedCheckpoint(root, config, {stdin, stdout, stderr, execute, platform});
    await commitInstallation(root, updated, { persistConfig: false });
    const upCode = await execute(
      composeCommand("up", root, { profile: updated.profile, companionsEnabled: updated.companionsEnabled }),
      { stdin, stdout, stderr }
    );
    if (upCode !== 0) {
      throw new Error(`Runtime start failed with Docker exit ${upCode}.`);
    }
    if (typeof request === "function") {
      const url = `http://${updated.bindHost}:${updated.port}`;
      const ready = await waitForReadiness({
        url,
        request,
        sleep: sleep || wait,
        onProgress: async ({ elapsedSeconds }) => {
          stdout.write(`Waiting for SpaceApp readiness after update (${elapsedSeconds}s)...\n`);
        }
      });
      if (!ready) {
        throw new Error("Updated runtime started, but readiness check timed out.");
      }
    }
    await saveConfig(root, updated);
    await markCheckpointVerified(checkpoint);
    stdout.write(`Updated to SpaceApp ${targetVersion}.\n`);
    return 0;
  } catch (error) {
    stderr.write(`SpaceApp update failed: ${error?.message || String(error)}\n`);
    if(checkpoint) await retainFailedUpgrade(root, checkpoint, updated, {stdin,stdout,stderr,execute});
    return 1;
  } finally {
    await rm(stagedRoot, {recursive: true, force: true});
  }
}

const CHECKPOINT_ID_PATTERN = /^spaceapp-checkpoint-\d{8}T\d{6}Z(?:-[a-f0-9]{8})?$/;
const CHECKPOINT_KEEP_COUNT = 2;

function checkpointId() {
  return `spaceapp-checkpoint-${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}-${randomBytes(4).toString("hex")}`;
}

async function manifestEntry(path, logicalPath) {
  // Streamed: readFile refuses a database dump over 2 GiB, so such an install could never update (review 2026-12-24).
  const digest = createHash("sha256");
  let bytes = 0;
  for await (const chunk of createReadStream(path)) {
    digest.update(chunk);
    bytes += chunk.length;
  }
  return { path: logicalPath, bytes, sha256: digest.digest("hex") };
}

async function cpDirectory(source, destination) {
  await mkdir(destination, { recursive: true, mode: 0o700 });
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const entrySource = join(source, entry.name);
    const entryDestination = join(destination, entry.name);
    if (entry.isDirectory()) {
      await cpDirectory(entrySource, entryDestination);
    } else {
      await copyFile(entrySource, entryDestination);
    }
  }
}

async function collectFiles(directory, logicalDirectory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory()) {
      files.push(...await collectFiles(join(directory, entry.name), `${logicalDirectory}/${entry.name}`));
    } else {
      files.push(await manifestEntry(join(directory, entry.name), `${logicalDirectory}/${entry.name}`));
    }
  }
  return files;
}

// Writers (core, CLI, browser, Temporal) are frozen, not stopped, while the backup runs in a one-off container:
// the database, files, memory and Temporal histories are one moment and CLI sessions survive (external review
// 2026-10-16). Compose skips services that are not running.
async function backupWithWritersPaused(execute, root, config, io) {
  const options = { profile: config.profile, companionsEnabled: config.companionsEnabled };
  io.stdout.write("Pausing SpaceApp writers for the backup; the app and CLI sessions resume afterwards...\n");
  let backupCode = 1;
  let resumeCode = 1;
  // Ctrl+C reaches docker as well, which ends the step; this process must live on to resume the writers (review 2026-12-24).
  const stayAlive = () => {};
  process.on("SIGINT", stayAlive);
  process.on("SIGTERM", stayAlive);
  try {
    backupCode = await execute(composeCommand("pauseWriters", root, options), io);
    if (backupCode === 0) backupCode = await execute(composeCommand("backup", root, options), io);
  } finally {
    resumeCode = await execute(composeCommand("unpauseWriters", root, options), io).catch(() => 1);
    if (resumeCode !== 0) io.stderr.write(`SpaceApp writers could not be resumed (exit ${resumeCode}). Run "${UNIVERSAL_COMMAND} doctor --fix".\n`);
    process.off("SIGINT", stayAlive);
    process.off("SIGTERM", stayAlive);
  }
  return backupCode !== 0 ? backupCode : resumeCode;
}

async function createQuiescedCheckpoint(root, config, io) {
  io.stdout.write("Pausing SpaceApp writers before the database checkpoint...\n");
  try {
    io.stdout.write("Ensuring the existing PostgreSQL database is ready for the checkpoint...\n");
    const databaseCode = await io.execute(composeCommand("ensureCheckpointDatabase", root, config), io);
    if (databaseCode !== 0) throw new Error(`The existing PostgreSQL database did not become ready (exit ${databaseCode}). The upgrade was not applied.`);
    const code = await io.execute(composeCommand("stopForRestore", root, config), io);
    if (code !== 0) throw new Error(`Could not pause SpaceApp writers (exit ${code}).`);
    return await createCheckpoint(root, config, io);
  } catch (error) {
    const resumed = await io.execute(composeCommand("up", root, config), io).catch(() => 1);
    if (resumed !== 0) io.stderr.write("RECOVERY_REQUIRED: could not resume the unchanged runtime. Run doctor --fix.\n");
    throw error;
  }
}

async function createCheckpoint(root, config, { stdin, stdout, stderr, execute, platform }) {
  const id = checkpointId();
  const path = join(root, "checkpoints", id);
  await mkdir(path, { recursive: true, mode: 0o700 });
  const manifest = {
    id,
    createdAt: new Date().toISOString(),
    version: config.version,
    files: []
  };
  const fileNames = [
    "config.json",
    "runtime.env",
    "compose.yml",
    "compose.workspaces.yml",
    "compose.host-access.yml"
  ];
  for (const fileName of fileNames) {
    await copyFile(join(root, fileName), join(path, fileName));
    manifest.files.push(await manifestEntry(join(path, fileName), fileName));
  }
  await cpDirectory(join(root, "secrets"), join(path, "secrets"));
  for (const file of await collectFiles(join(path, "secrets"), "secrets")) {
    manifest.files.push(file);
  }
  stdout.write("Creating checkpoint (configuration, secrets, and database dump)...\n");
  const dumpPath = join(path, "postgres.dump");
  const dumpStream=createWriteStream(dumpPath,{mode:0o600});
  await once(dumpStream,"open");
  let dumpCode;
  try {
    dumpCode = await execute(
      composeCommand("checkpointDump", root, { profile: config.profile, companionsEnabled: config.companionsEnabled }),
      { stdin: null, stdout: dumpStream, stderr }
    );
  } finally {
    dumpStream.end();
    await once(dumpStream,"close");
  }
  const dumpSize=(await stat(dumpPath)).size;
  if (dumpCode !== 0 || dumpSize === 0) {
    await rm(path, { recursive: true, force: true });
    throw new Error(`Checkpoint database dump failed or was empty (exit ${dumpCode}). The upgrade was not applied.`);
  }
  manifest.files.push(await manifestEntry(dumpPath, "postgres.dump"));
  await writeFile(join(path, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  const verified = await verifyCheckpoint({ path, manifest });
  if (!verified) {
    throw new Error(`Checkpoint verification failed. The checkpoint remains at ${path}. No changes were made.`);
  }
  return { id, path, manifest };
}

async function verifyCheckpoint(checkpoint) {
  for (const file of checkpoint.manifest.files ?? []) {
    const actual = await manifestEntry(join(checkpoint.path, file.path), file.path).catch(() => null);
    if (!actual || actual.bytes !== file.bytes || actual.sha256 !== file.sha256) {
      return false;
    }
  }
  return true;
}

async function retainFailedUpgrade(root, checkpoint, attemptedConfig, io) {
  // A partially started runtime may already have accepted owner writes. Never
  // replace its database automatically with an older snapshot.
  const stopCode = await io.execute(composeCommand("stopForRestore", root, attemptedConfig),
    {stdin:null,stdout:io.stdout,stderr:io.stderr}).catch(()=>1);
  await commitInstallation(root, attemptedConfig);
  const recovery = {status:"RECOVERY_REQUIRED",failedAt:new Date().toISOString(),
    previousVersion:checkpoint.manifest.version,attemptedVersion:attemptedConfig.version,
    checkpointPath:checkpoint.path,databasePreserved:true,writersStopped:stopCode===0};
  await writeFile(join(checkpoint.path,"recovery.json"),`${JSON.stringify(recovery,null,2)}\n`,{mode:0o600});
  io.stderr.write(`RECOVERY_REQUIRED: the current database and volumes were retained. Checkpoint: ${checkpoint.path}\n`);
  if(stopCode!==0)io.stderr.write("Could not stop all application writers. No database restore was attempted.\n");
  io.stderr.write(`Run "${UNIVERSAL_COMMAND} doctor --fix" to repair the attempted version. Restoring older data requires an explicit recovery decision.\n`);
}

/** The newest checkpoint's recovery.json while its failed update is unresolved, else null. */
async function pendingRecovery(root) {
  const directory = join(root, "checkpoints");
  const newest = (await readdir(directory).catch(() => [])).filter((name) => CHECKPOINT_ID_PATTERN.test(name)).sort().at(-1);
  if (!newest) return null;
  const path = join(directory, newest, "recovery.json");
  const recovery = await readFile(path, "utf8").then(JSON.parse, () => null);
  return recovery?.status === "RECOVERY_REQUIRED" ? { path, recovery } : null;
}

async function markCheckpointVerified(checkpoint) {
  await writeFile(
    join(checkpoint.path, "verified.json"),
    `${JSON.stringify({ verifiedAt: new Date().toISOString() }, null, 2)}\n`,
    { mode: 0o600 }
  );
  await pruneCheckpoints(checkpoint.path);
}

async function pruneCheckpoints(currentPath) {
  const parent = join(currentPath, "..");
  const entries = (await readdir(parent, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && CHECKPOINT_ID_PATTERN.test(entry.name))
    .map((entry) => join(parent, entry.name))
    .sort();
  const verified = [];
  for (const entry of entries) {
    if (await stat(join(entry, "verified.json")).catch(() => null)) verified.push(entry);
  }
  while (verified.length > CHECKPOINT_KEEP_COUNT) {
    await rm(verified.shift(), { recursive: true, force: true });
  }
}

async function requireChangeApproval(stdin, stdout, lines) {
  // Thrown, so every command exits 1: a script must not read a refused change as done.
  if (!interactiveAvailable(stdin) && !approvedAutomation(stdin)) {
    throw new Error("This change requires an interactive terminal (TTY). No changes were made.");
  }
  return finalConfirmation(stdin, stdout, lines);
}

async function reportInstallDiagnostics({
  root,
  stateRoot,
  profile,
  platform,
  stdin,
  stdout,
  stderr,
  execute
}) {
  stderr.write("Collecting SpaceApp service status and recent logs before rollback...\n");
  for (const action of ["status", "logs"]) {
    try {
      const code = await executeWithDockerDiagnostics(
        execute,
        composeCommand(action, root, {
          profile,
          stateRoot,
          lines: 200
        }),
        { stdin, stdout, stderr },
        { platform, stderr }
      );
      if (code !== 0) {
        stderr.write(
          `SpaceApp could not collect ${action} diagnostics (Docker exit ${code}).\n`
        );
      }
    } catch (error) {
      stderr.write(
        `SpaceApp could not collect ${action} diagnostics: ${error?.message || String(error)}.\n`
      );
    }
  }
}

async function restoreRuntimeAfterFailedInstall({
  root,
  stagedStateRoot,
  existingConfig,
  attemptedProfile,
  companionsEnabled,
  platform,
  stdin,
  stdout,
  stderr,
  execute
}) {
  const runtimeExecute = (spec) => executeWithDockerDiagnostics(
    execute,
    spec,
    { stdin, stdout, stderr },
    { platform, stderr }
  );
  try {
    if (existingConfig) {
      await commitInstallation(root, existingConfig);
      const restoreCode = await runtimeExecute(
        composeCommand("up", root, {
          profile: existingConfig.profile,
          companionsEnabled: existingConfig.companionsEnabled
        })
      );
      if (restoreCode === 0) {
        const cleanupCode = await removeInactiveProfileServices({root, config: existingConfig,
          execute: runtimeExecute, stdin, stdout, stderr});
        if (cleanupCode !== 0) stderr.write("The previous runtime was restored, but inactive service cleanup failed. Run doctor --fix.\n");
        stderr.write("The previous SpaceApp runtime and access mode were restored.\n");
        return;
      }
      stderr.write(
        "The previous SpaceApp runtime could not be restored; stopping the partially updated runtime.\n"
      );
    }

    const stopCode = await runtimeExecute(
      composeCommand("down", root, {
        profile: existingConfig?.profile ?? attemptedProfile,
        stateRoot: existingConfig ? root : stagedStateRoot,
        companionsEnabled: existingConfig?.companionsEnabled ?? companionsEnabled
      })
    );
    if (stopCode !== 0) {
      stderr.write(
        "The partially updated SpaceApp runtime could not be stopped automatically. Run the install command again immediately.\n"
      );
    }
  } catch (error) {
    stderr.write(
      `SpaceApp could not restore or stop the partially updated runtime: ${error?.message || String(error)}\n`
    );
  }
}

function parseInstallArgs(args) {
  let requestedProfile = "auto";
  let requestedAccessMode;
  let noOpen = false;
  let companionsEnabled = false;
  let ref;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    // A channel code is only marketing data: a malformed one is dropped, never an install failure.
    if (argument === "--ref" && index + 1 < args.length) {
      ref = normalizeInstallRef(args[index + 1]);
      index += 1;
      continue;
    }
    if (argument.startsWith("--ref=")) {
      ref = normalizeInstallRef(argument.slice("--ref=".length));
      continue;
    }
    if (argument === "--no-open" && !noOpen) {
      noOpen = true;
      continue;
    }
    if (argument === "--with-companions" && !companionsEnabled) {
      companionsEnabled = true;
      continue;
    }
    if (argument === "--profile" && index + 1 < args.length) {
      requestedProfile = args[index + 1];
      index += 1;
      continue;
    }
    if (argument.startsWith("--profile=")) {
      requestedProfile = argument.slice("--profile=".length);
      continue;
    }
    if (argument === "--access" && index + 1 < args.length) {
      requestedAccessMode = args[index + 1];
      index += 1;
      continue;
    }
    if (argument.startsWith("--access=")) {
      requestedAccessMode = argument.slice("--access=".length);
      continue;
    }
    throw new Error(
      `Unexpected or repeated argument "${argument}". Usage: ${UNIVERSAL_COMMAND} install [--profile auto|small|medium|large|light|standard] [--access isolated|host-root] [--with-companions] [--no-open] [--no-web-relay] [--ref <channel>]`
    );
  }
  const PROFILES = ["auto", "small", "medium", "large", "light", "standard"];
  const ACCESS_MODES = ["isolated", "host-root"];
  if (!PROFILES.includes(requestedProfile)) {
    throw new Error(`Unknown profile "${requestedProfile}". Use one of: ${PROFILES.join(", ")}.`);
  }
  if (requestedAccessMode !== undefined && !ACCESS_MODES.includes(requestedAccessMode)) {
    throw new Error(`Unknown access mode "${requestedAccessMode}". Use ${ACCESS_MODES.join(" or ")}.`);
  }
  return { requestedProfile, requestedAccessMode, noOpen, companionsEnabled, ref };
}

async function loadExistingInstallation(root) {
  try {
    return await loadConfig(root);
  } catch (error) {
    if (error?.code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

/** Takes "--user <user-id>" out of the arguments (multi-user: the command acts on that user's container). */
function takeUserOption(args) {
  const index = args.indexOf("--user");
  if (index === -1) return { userId: undefined, args };
  const userId = args[index + 1];
  if (!userId) throw new Error("--user needs a SpaceApp user id, for example user:Ab12cd34Ef56.");
  return { userId, args: [...args.slice(0, index), ...args.slice(index + 2)] };
}

function assertRegisteredUser(config, userId) {
  if (!(config.users ?? []).some((user) => user.id === userId)) {
    throw new Error(`User "${userId}" has no CLI container: run "${UNIVERSAL_COMMAND} user add ${userId}" first.`);
  }
}

async function workspaceCommand(rawArgs, { root, config, platform, stdin, stdout, stderr, execute }) {
  const { userId, args } = takeUserOption(rawArgs);
  if (userId) assertRegisteredUser(config, userId);
  const [action, identity, ...rest] = args;
  const applyWorkspaces = async (updated) => {
    // A user's mounts belong to their own container; "up" recreates only the services whose mounts changed.
    const code = await execute(composeCommand(userId ? "up" : "syncWorkspaces", root, { profile: updated.profile, companionsEnabled: updated.companionsEnabled }), { stdin, stdout, stderr });
    if (code !== 0) stderr.write(`The change is saved, but the running services could not pick it up. Run "${UNIVERSAL_COMMAND} up".\n`);
    return code;
  };
  if (action === "add") {
    if (!identity || rest.some((arg) => arg !== "--read-only")) {
      throw new Error(
        `Usage: ${UNIVERSAL_COMMAND} workspace add <absolute-path> [--read-only]`
      );
    }
    const readOnly = rest.includes("--read-only");
    const updated = await addWorkspace(config, identity, { readOnly, userId });
    await saveConfig(root, updated);
    await writeRuntimeFiles(root, updated);
    stdout.write(`Workspace registered: ${identity}\n`);
    if (platform === "linux" && !readOnly) await writeAccessHint(identity, stdout);
    return applyWorkspaces(updated);
  }
  if (action === "remove") {
    if (!identity || rest.length > 0) {
      throw new Error(
        `Usage: ${UNIVERSAL_COMMAND} workspace remove <id-or-absolute-path>`
      );
    }
    const updated = removeWorkspace(config, identity, { userId });
    await saveConfig(root, updated);
    await writeRuntimeFiles(root, updated);
    stdout.write(`Workspace removed: ${identity}\n`);
    return applyWorkspaces(updated);
  }
  if (action === "list" && args.length === 1) {
    const workspaces = userId ? config.users.find((user) => user.id === userId).workspaces : config.workspaces;
    stdout.write(`${JSON.stringify(workspaces, null, 2)}\n`);
    return 0;
  }
  throw new Error(`Usage: ${UNIVERSAL_COMMAND} workspace <add|remove|list> [--user <user-id>]`);
}

// The CLIs run as uid 10001 in Docker; on Linux a bind-mounted folder keeps its host owner, so they cannot write to it.
const CLI_UID = 10001;
async function writeAccessHint(hostPath, stdout) {
  const info = await stat(hostPath);
  if (info.uid === CLI_UID || (info.mode & 0o002) !== 0) return;
  const owner = process.getuid?.() ?? info.uid;
  stdout.write(
    `The AI CLIs run as uid ${CLI_UID} and cannot write to this folder yet. Give them access without changing its owner:\n` +
    `  sudo setfacl -R -m u:${CLI_UID}:rwX -m u:${owner}:rwX -m d:u:${CLI_UID}:rwX -m d:u:${owner}:rwX ${JSON.stringify(hostPath)}\n` +
    "(install the acl package first if setfacl is missing; add --read-only instead if they should only read)\n"
  );
}

/** Streams one compose export into a 0600 archive; a failed export leaves no file. */
async function exportArchive(archive, action, { root, config, service, stdin, stderr, execute }) {
  const out = createWriteStream(archive, { mode: 0o600 });
  await once(out, "open");
  const code = await execute(
    composeCommand(action, root, { profile: config.profile, companionsEnabled: config.companionsEnabled, service }),
    { stdin, stdout: out, stderr }
  ).catch(() => 1);
  out.end();
  await once(out, "close");
  if (code !== 0) await rm(archive, { force: true });
  return code === 0;
}

const userArchive = (directory, userId, kind) => join(directory, "users", `${userSlug(userId)}-${kind}.tar.gz`);

/** Adds the workspace list and the CLIs' own settings to the backup just created; a failure here keeps the backup. */
async function addBackupExtras({ root, config, stdin, stdout, stderr, execute }) {
  const directory = join(root, "backups", await selectLatestBackupId(root));
  await copyFile(join(root, "config.json"), join(directory, "spaceapp-config.json"));
  const io = { root, config, stdin, stderr, execute };
  const saved = await exportArchive(join(directory, "cli-config.tar.gz"), "exportCliSettings", io);
  if (!saved) stderr.write("The backup has no CLI settings (MCP servers, base URLs): the CLI service did not answer or has none.\n");
  // Each user's CLI settings and Space Memory, from their own container; their logins and keys never (MU-004).
  const users = config.users ?? [];
  if (users.length > 0) await mkdir(join(directory, "users"), { recursive: true, mode: 0o700 });
  let complete = 0;
  for (const user of users) {
    const service = `spaceapp-cli-${userSlug(user.id)}`;
    const settings = await exportArchive(userArchive(directory, user.id, "cli-config"), "exportCliSettings", { ...io, service });
    const memory = await exportArchive(userArchive(directory, user.id, "memory"), "exportMemory", { ...io, service });
    if (settings && memory) complete++;
    else stderr.write(`The backup misses the ${settings ? "Space Memory" : memory ? "CLI settings" : "CLI settings and Space Memory"} of ${user.id}: their container did not answer.\n`);
  }
  stdout.write(`Backup includes the workspace list${saved ? " and the CLI settings" : ""}${users.length > 0 ? `, and the CLI settings and Space Memory of ${complete} of ${users.length} user(s)` : ""}.\n`);
}

/** Puts a user's CLI settings and Space Memory from a backup into their own container. */
async function restoreUserState({ root, config, directory, userId, stdin, stdout, stderr, execute }) {
  const service = `spaceapp-cli-${userSlug(userId)}`;
  const restored = [];
  for (const [kind, action, label] of [["cli-config", "importCliSettings", "CLI settings"], ["memory", "importMemory", "Space Memory"]]) {
    const input = await readFile(userArchive(directory, userId, kind)).catch(() => null);
    if (!input) continue;
    const code = await execute(
      composeCommand(action, root, { profile: config.profile, companionsEnabled: config.companionsEnabled, service }),
      { stdin, stdout, stderr, input }
    ).catch(() => 1);
    if (code === 0) restored.push(label);
    else stderr.write(`The ${label} of ${userId} could not be restored.\n`);
  }
  if (restored.length > 0) stdout.write(`${restored.join(" and ")} of ${userId} restored.\n`);
  return restored.length;
}

/** Puts the CLIs' settings back and names what a restore does not bring back. */
async function restoreBackupExtras({ root, config, backupId, stdin, stdout, stderr, execute }) {
  const directory = join(root, "backups", backupId);
  const archive = await readFile(join(directory, "cli-config.tar.gz")).catch(() => null);
  if (archive) {
    const code = await execute(
      composeCommand("importCliSettings", root, { profile: config.profile, companionsEnabled: config.companionsEnabled }),
      { stdin, stdout, stderr, input: archive }
    ).catch(() => 1);
    stdout.write(code === 0 ? "CLI settings (MCP servers, base URLs) restored.\n" : "The CLI settings in this backup could not be restored.\n");
  }
  const saved = await readFile(join(directory, "spaceapp-config.json"), "utf8").then(JSON.parse).catch(() => null);
  const missing = (saved?.workspaces ?? []).filter((workspace) => !config.workspaces.some((current) => current.hostPath === workspace.hostPath));
  for (const workspace of missing) {
    stdout.write(`Workspace of the backup to add again: ${UNIVERSAL_COMMAND} workspace add "${workspace.hostPath}"${workspace.readOnly ? " --read-only" : ""}\n`);
  }
  // Multi-user: the accounts come back with the database; each user's CLI container and workspaces are added again.
  if (saved?.users !== undefined && config.users === undefined) stdout.write(`SpaceApp accounts were on: ${UNIVERSAL_COMMAND} user enable\n`);
  for (const user of saved?.users ?? []) {
    if ((config.users ?? []).some((current) => current.id === user.id)) {
      await restoreUserState({ root, config, directory, userId: user.id, stdin, stdout, stderr, execute });
    } else {
      stdout.write(`User of the backup to add again: ${UNIVERSAL_COMMAND} user add ${user.id}${user.memoryLimit ? ` --memory ${user.memoryLimit}` : ""}\n`);
      if (await stat(userArchive(directory, user.id, "memory")).then(() => true, () => false)) {
        stdout.write(`Then their CLI settings and Space Memory: ${UNIVERSAL_COMMAND} user restore ${user.id}\n`);
      }
    }
    for (const workspace of user.workspaces ?? []) {
      stdout.write(`Their workspace to add again: ${UNIVERSAL_COMMAND} workspace add "${workspace.hostPath}"${workspace.readOnly ? " --read-only" : ""} --user ${user.id}\n`);
    }
  }
  stdout.write(`API keys and CLI logins are never in backups: enter them again with "${UNIVERSAL_COMMAND} credentials set <provider>".\n`);
}

async function credentialsCommand(rawArgs, { root, config, stdin, stdout, stderr, execute }) {
  const { userId, args } = takeUserOption(rawArgs);
  if (userId) assertRegisteredUser(config, userId);
  // A user's keys reach only their own container.
  const service = userId ? `spaceapp-cli-${userSlug(userId)}` : undefined;
  const [action, provider, ...rest] = args;
  if (action === "list" && args.length === 1) {
    stdout.write(`${JSON.stringify(credentialProviders(), null, 2)}\n`);
    return 0;
  }
  if (action === "set") {
    if (!provider || rest.length > 0) {
      throw new Error(
        `Usage: ${UNIVERSAL_COMMAND} credentials set <provider> (the value is read from stdin)`
      );
    }
    const value = await readSecret(stdin, stdout, `Enter ${provider} credential: `);
    await writeCredential(root, provider, value, { userId });
    const syncCode = await execute(
      composeCommand("syncCredentials", root, { profile: config.profile, companionsEnabled: config.companionsEnabled, service }),
      { stdin, stdout, stderr }
    );
    if (syncCode !== 0) {
      stderr.write(`Credential stored for ${provider}, but the CLI service could not be refreshed.\n`);
      return syncCode;
    }
    stdout.write(`Credential stored and applied for ${provider}.\n`);
    return syncCode;
  }
  if (action === "remove") {
    if (!provider || rest.length > 0) {
      throw new Error(`Usage: ${UNIVERSAL_COMMAND} credentials remove <provider>`);
    }
    const removed = await removeCredential(root, provider, { userId });
    const syncCode = await execute(
      composeCommand("syncCredentials", root, { profile: config.profile, companionsEnabled: config.companionsEnabled, service }),
      { stdin, stdout, stderr }
    );
    if (syncCode !== 0) {
      stderr.write(`Credential file state changed for ${provider}, but the CLI service could not be refreshed.\n`);
      return syncCode;
    }
    stdout.write(removed ? `Credential removed and applied for ${provider}.\n` : `No credential stored for ${provider}.\n`);
    return syncCode;
  }
  throw new Error(`Usage: ${UNIVERSAL_COMMAND} credentials <set|remove|list> [--user <user-id>]`);
}

// Multi-user: "user enable" turns SpaceApp accounts on (invites); each invited user gets their own CLI container with
// "user add <user-id>" (the id is in Settings -> Users). Until then that user's CLIs do not start.
const USER_CLI_READY_ATTEMPTS = 30;

/** After "user add": the core is ready again with the new host map, and the user's own CLI host answers. */
async function waitForUserCli({ root, config, userId, stdin, stdout, stderr, execute, request, sleep }) {
  if (!await waitForApplicationReady({ url: `http://${config.bindHost}:${config.port}`, request, sleep })) {
    stderr.write(`SpaceApp did not become ready after adding ${userId}. Run "${UNIVERSAL_COMMAND} status".\n`);
    return 1;
  }
  const service = `spaceapp-cli-${userSlug(userId)}`;
  for (let attempt = 0; attempt < USER_CLI_READY_ATTEMPTS; attempt++) {
    const code = await execute(
      composeCommand("cliHostReady", root, { profile: config.profile, companionsEnabled: config.companionsEnabled, service }),
      { stdin, stdout: null, stderr: null }
    ).catch(() => 1);
    if (code === 0) {
      stdout.write(`The CLI container of ${userId} is ready.\n`);
      return 0;
    }
    await sleep(2_000);
  }
  stderr.write(`The CLI container of ${userId} does not answer yet. Run "${UNIVERSAL_COMMAND} logs" and look at ${service}.\n`);
  return 1;
}

async function userCommand(args, { root, config, stdin, stdout, stderr, execute, request, sleep }) {
  const [action, userId, ...rest] = args;
  const apply = async (updated, message) => {
    await saveConfig(root, updated);
    await writeRuntimeFiles(root, updated);
    stdout.write(message);
    const code = await execute(composeCommand("up", root, { profile: updated.profile, companionsEnabled: updated.companionsEnabled }), { stdin, stdout, stderr });
    if (code !== 0) stderr.write(`The change is saved, but the running services could not pick it up. Run "${UNIVERSAL_COMMAND} up".\n`);
    return code;
  };
  if (action === "list" && args.length === 1) {
    stdout.write(`${JSON.stringify({ enabled: config.users !== undefined, users: (config.users ?? []).map((user) => ({ ...user, container: `spaceapp-cli-${userSlug(user.id)}` })) }, null, 2)}\n`);
    return 0;
  }
  if (action === "enable" && args.length === 1) {
    if (config.accessMode !== "isolated") throw new Error("SpaceApp accounts need isolated access: host-root lets every agent read the whole host.");
    if (config.users !== undefined) {
      stdout.write("SpaceApp accounts are already on.\n");
      return 0;
    }
    return apply({ ...structuredClone(config), users: [] }, "SpaceApp accounts are on: invite people in Settings -> Users, then add each one here.\n");
  }
  if (action === "add" && userId && (rest.length === 0 || (rest.length === 2 && rest[0] === "--memory"))) {
    if (config.users === undefined) throw new Error(`SpaceApp accounts are off: run "${UNIVERSAL_COMMAND} user enable" first.`);
    const updated = addUser(config, userId, { memoryLimit: rest[1] });
    const code = await apply(updated, `User ${userId} gets the CLI container spaceapp-cli-${userSlug(userId)}. Add their keys with "${UNIVERSAL_COMMAND} credentials set <provider> --user ${userId}".\n`);
    return code === 0 ? waitForUserCli({ root, config: updated, userId, stdin, stdout, stderr, execute, request, sleep }) : code;
  }
  if (action === "restore" && userId && rest.length === 0) {
    assertRegisteredUser(config, userId);
    // "restore" first saves a backup of the install it replaces, so the newest backup with this user's state is the
    // one to use, not simply the newest backup (lab recheck 2026-10-18).
    const backups = (await readdir(join(root, "backups")).catch(() => [])).filter((id) => BACKUP_ID_PATTERN.test(id)).sort().reverse();
    for (const id of backups) {
      const directory = join(root, "backups", id);
      if (!await stat(userArchive(directory, userId, "memory")).then(() => true, () => false)) continue;
      if (await restoreUserState({ root, config, directory, userId, stdin, stdout, stderr, execute }) === 0) break;
      return 0;
    }
    throw new Error(`No backup has the CLI settings or Space Memory of ${userId}.`);
  }
  if (action === "remove" && userId && rest.length === 0) {
    // The container goes; its volumes (the user's CLI logins, memory and files) stay until uninstall --purge-data.
    return apply(removeUser(config, userId), `User ${userId} no longer has a CLI container. Their volumes are kept.\n`);
  }
  throw new Error(`Usage: ${UNIVERSAL_COMMAND} user <enable|add <user-id> [--memory <2g>]|restore <user-id>|remove <user-id>|list>`);
}

async function providerCommand(rawArgs, { root, config, stdin, stdout, stderr, execute }) {
  const { userId, args } = takeUserOption(rawArgs);
  if (args.length !== 2 || args[0] !== "install") {
    throw new Error(`Usage: ${UNIVERSAL_COMMAND} provider install <provider> [--user <user-id>]`);
  }
  if (userId) assertRegisteredUser(config, userId);
  const provider=args[1];
  // A user's CLIs run in their own container, so an optional CLI goes into that container's volume.
  const service = userId ? `spaceapp-cli-${userSlug(userId)}` : undefined;
  stdout.write(`Installing optional provider ${provider} into ${userId ? `the private provider volume of ${userId}` : "this installation's private provider volume"}.\n`);
  // Keep the existing Claude path compatible with older runtime images.
  const action=provider === "claude" ? "installClaude" : "installProvider";
  return execute(composeCommand(action, root, { profile: config.profile, companionsEnabled: config.companionsEnabled, provider, service }), { stdin, stdout, stderr });
}

// After an update, one real Nous answer on the owner's model route; the server writes nothing to the conversation (plan clipboard:wlUxcV7ZoUHe step 8).
// The token is the one /api/nous/selftest checks: <expiresAt>.<HMAC-SHA256(session secret, "nous-selftest:<expiresAt>") base64url>.
async function selftestCommand({ root, config, stdout, request, json }) {
  // The core reads the secret with $(cat), which drops trailing newlines.
  const secret = (await readFile(join(root, "secrets", "session-secret"), "utf8")).replace(/\n+$/, "");
  const expiresAt = Date.now() + 2 * 60_000;
  const token = `${expiresAt}.${createHmac("sha256", secret).update(`nous-selftest:${expiresAt}`).digest("base64url")}`;
  let result;
  try {
    const res = await request(`http://${config.bindHost}:${config.port}/api/nous/selftest`, { method: "POST", headers: { "x-space-selftest-token": token }, signal: AbortSignal.timeout(200_000) });
    result = { status: res.status, ...await res.json().catch(() => ({ ok: false, error: "no JSON answer" })) };
    result.ok = res.ok && result.ok === true;
  } catch (error) {
    result = { ok: false, error: error.message };
  }
  stdout.write(json ? `${JSON.stringify(result)}\n` : result.ok ? `Nous selftest passed in ${result.ms} ms (${result.model ?? "model unknown"}).\n` : `Nous selftest failed: ${result.error ?? result.answer ?? `HTTP ${result.status}`}\n`);
  return result.ok ? 0 : 1;
}

async function ownerCommand(args, { root, config, stdin, stdout, stderr, execute }) {
  if (args.length === 1 && args[0] === "rotate-setup-token") {
    const token = randomBytes(32).toString("base64url");
    const code = await execute(composeCommand("rotateOwnerSetupToken", root, { profile: config.profile, companionsEnabled: config.companionsEnabled }), {
      stdin,
      stdout,
      stderr,
      input: `${token}\n`
    });
    if (code !== 0) return code;
    await writeSetupToken(root, token);
    stdout.write(`New one-time setup token: ${token}\n`);
    stdout.write("It expires in 15 minutes and only works before the first owner is claimed.\n");
    return 0;
  }
  if (args.length !== 1 || args[0] !== "reset-password") {
    throw new Error(
      `Usage: ${UNIVERSAL_COMMAND} owner <reset-password|rotate-setup-token>`
    );
  }
  const password = await readSecret(stdin, stdout, "New owner password: ");
  if (password.length < 6) {
    throw new Error("Owner password must be at least 6 characters.");
  }
  return execute(composeCommand("resetOwnerPassword", root, { profile: config.profile, companionsEnabled: config.companionsEnabled }), {
    stdin,
    stdout,
    stderr,
    input: `${password}\n`
  });
}

async function reinstallCommand({
  root,
  config,
  platform,
  stdin,
  stdout,
  stderr,
  execute,
  request,
  sleep
}) {
  const approved = await requireChangeApproval(stdin, stdout, [
    `Clean setup SpaceApp at ${root}`,
    "This recreates managed files, templates, and runtime containers.",
    "Your database, persistent data, and credentials will be preserved."
  ]);
  if (!approved) {
    return 0;
  }
  const downCode = await execute(
    composeCommand("down", root, { profile: config.profile, companionsEnabled: config.companionsEnabled }),
    { stdin, stdout, stderr }
  );
  if (downCode !== 0) {
    stderr.write(`Clean setup warning: container stop returned exit ${downCode}.\n`);
  }
  await writeRuntimeFiles(root, config);
  const upCode = await execute(
    composeCommand("up", root, { profile: config.profile, companionsEnabled: config.companionsEnabled }),
    { stdin, stdout, stderr }
  );
  if (upCode !== 0) {
    stderr.write(`Clean setup failed during container startup (exit ${upCode}).\n`);
    return upCode;
  }
  if (typeof request === "function") {
    const url = `http://${config.bindHost}:${config.port}`;
    const ready = await waitForReadiness({
      url,
      request,
      sleep: sleep || wait,
      onProgress: async ({ elapsedSeconds }) => {
        stdout.write(`Waiting for SpaceApp readiness after clean setup (${elapsedSeconds}s)...\n`);
      }
    });
    if (!ready) {
      stderr.write("Clean setup completed container start, but readiness check timed out.\n");
      return 1;
    }
  }
  stdout.write("SpaceApp clean setup completed successfully. All data and settings preserved.\n");
  return 0;
}

async function supportBundleCommand({
  root,
  config,
  platform,
  arch,
  stdout,
  stderr,
  execute,
  request,
  outPath
}) {
  const bundle = {
    schemaVersion: "1.0.0",
    collectedAt: new Date().toISOString(),
    system: {
      platform,
      arch,
      nodeVersion: process.version,
      release: typeof process.release === "object" ? process.release.name : "unknown"
    },
    launcher: {
      version: PACKAGE_VERSION,
      runtimeVersion: RUNTIME_VERSION
    },
    installation: {
      root,
      config: config
        ? {
            version: config.version,
            profile: config.profile,
            accessMode: config.accessMode,
            companionsEnabled: config.companionsEnabled,
            bindHost: config.bindHost,
            port: config.port,
            previousVersion: config.previousVersion ?? null
          }
        : null
    },
    services: {},
    health: {}
  };

  if (config) {
    const url = `http://${config.bindHost}:${config.port}`;
    if (typeof request === "function") {
      try {
        const res = await request(`${url}/readyz`, { method: "GET", signal: AbortSignal.timeout(3000) });
        bundle.health.readyz = { status: res.status, ok: res.ok };
      } catch (e) {
        bundle.health.readyz = { error: e.message };
      }
    }
  }

  const destination = outPath || join(
    root,
    `support-bundle-${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}.json`
  );
  await writeFile(destination, JSON.stringify(bundle, null, 2), { mode: 0o600 });
  stdout.write(`SpaceApp support bundle generated: ${destination}\n`);
  return 0;
}

async function factoryResetCommand({
  root,
  config,
  platform,
  stdin,
  stdout,
  stderr,
  execute,
  runtimeVersion,
  persistSetupToken
}) {
  stdout.write("\nWARNING: Factory reset will PERMANENTLY ERASE all local database records, persistent volumes, and configuration.\n");
  stdout.write("External workspaces outside the installation root are preserved.\n\n");

  let backupCode;
  try {
    stdout.write("Creating safety backup before factory reset...\n");
    backupCode = await backupWithWritersPaused(execute, root, config, { stdin, stdout, stderr });
  } catch (err) {
    stdout.write(`Safety backup error: ${err.message}.\n`);
    backupCode = 1;
  }
  // Without a backup, erasing the data needs its own confirmation.
  const phrase = backupCode === 0 ? "FACTORY-RESET" : "FACTORY-RESET-WITHOUT-BACKUP";
  if (backupCode !== 0) {
    stdout.write(
      `The safety backup FAILED (exit ${backupCode}), so no backup of your data exists. ` +
      `The backup needs SpaceApp running: cancel, run "${UNIVERSAL_COMMAND} up", and try again.\n`
    );
  }

  const confirm = await readSecret(
    stdin,
    stdout,
    `Type ${phrase} to remove all data and reset SpaceApp: `,
    { mask: false }
  );
  if (confirm.trim() !== phrase) {
    stdout.write("Factory reset cancelled. No data was erased.\n");
    return 0;
  }

  const purgeCode = await execute(
    composeCommand("purge", root, { profile: config.profile, companionsEnabled: config.companionsEnabled }),
    { stdin, stdout, stderr }
  );
  if (purgeCode !== 0) {
    stderr.write(`Factory reset stopped: removing the data failed (exit ${purgeCode}). The configuration was kept; run "${UNIVERSAL_COMMAND} doctor".\n`);
    return purgeCode;
  }

  try {
    await rm(join(root, "config.json"), { force: true });
    await rm(join(root, "runtime.env"), { force: true });
    await rm(join(root, "compose.yml"), { force: true });
  } catch {}

  const result = await initializeInstallation(root, { version: runtimeVersion });
  stdout.write(`SpaceApp factory reset complete. Clean installation initialized at ${root}\n`);
  if (result.setupToken) {
    stdout.write(`One-time setup token: ${result.setupToken}\n`);
    stdout.write("Store it temporarily; it expires after first owner setup.\n");
  }
  return 0;
}

async function updateCommand(args, { root, config, version, platform, stdin, stdout, stderr, execute, request, sleep, inspectResources = inspectSystemResources, ensureDocker = ensureDockerAvailable, env = process.env, arch = process.arch, localImages = false }) {
  if (args.length > 1) {
    throw new Error(`Usage: ${UNIVERSAL_COMMAND} update [version]`);
  }
  const targetVersion = args[0] || version;
  const path = upgradePath(config.version, targetVersion);
  const interactive = interactiveAvailable(stdin);
  const continuation = await readRunOnceContinuation(root, { platform, runtimeVersion: targetVersion, env });
  if (!interactive && !continuation && !approvedAutomation(stdin)) {
    stderr.write(
      "SpaceApp update changes require an interactive terminal (TTY). " +
      "Re-run from a terminal, or continue an approved Windows RunOnce plan.\n"
    );
    return 1;
  }
  if (continuation) {
    await consumeRunOnceContinuation(root);
    stdout.write("Continuing the approved unattended SpaceApp update plan.\n");
  }
  if (path === "same") {
    if (!continuation) {
      const choice = await promptChoice(stdin, stdout, `SpaceApp ${config.version} is already installed. What would you like to do?`, [
        { label: "Run doctor diagnostics (read-only)", value: "doctor" },
        { label: "Repair the runtime (recreate containers from the current configuration)", value: "repair" },
        { label: "Cancel", value: "cancel" }
      ]);
      if (choice === "cancel") {
        stdout.write("Cancelled. No changes were made.\n");
        return 0;
      }
      if (choice === "doctor") {
        return doctor({ root, platform, stdout, stderr, execute, stdin, inspectResources: inspectSystemResources });
      }
    }
    return repairRuntime({ root, config, platform, stdin, stdout, stderr, execute, request, sleep, inspectResources, ensureDocker, env, arch, localImages });
  }
  if (path === "downgrade") {
    if (!continuation) {
      stderr.write(
        `WARNING: target ${targetVersion} is OLDER than the installed ${config.version}.\n` +
        "A downgrade can lose data created by the newer version.\n"
      );
      const typed = await readSecret(stdin, stdout, "Type DOWNGRADE to proceed with the controlled rollback: ", { mask: false });
      if (typed !== "DOWNGRADE") {
        stdout.write("Cancelled. No changes were made.\n");
        return 0;
      }
    }
  } else if (path === "unsupported") {
    stderr.write(
      `Installed version ${config.version} is older than the minimum supported upgrade source ` +
      `${SPACEAPP_UPGRADE_POLICY.minSupportedSourceVersion}. Make a backup, then reinstall from scratch.\n`
    );
    return 1;
  } else if (path === "unknown") {
    stderr.write(
      `Installed version ${config.version} cannot be compared with target ${targetVersion}. Update cancelled.\n`
    );
    return 1;
  }
  if (!continuation) {
    const approved = await finalConfirmation(stdin, stdout, [
      `Runtime image version: ${config.version} -> ${targetVersion}`,
      "Checkpoint: configuration, secrets, and a verified database dump are saved before the change; current data is preserved if cutover fails.",
      "Downtime: containers restart during the cutover.",
      SPACEAPP_UPGRADE_POLICY.rollbackCapable
        ? "Recovery: use doctor --fix after a failed cutover; the previous version and verified checkpoint remain available for explicit rollback."
        : "Rollback: not supported for this target version."
    ], { defaultYes: true });
    if (!approved) {
      return 0;
    }
  }
  const prerequisites = await ensureDocker({ platform, arch, env, stdin, stdout, stderr, execute, sleep,
    installArgs: { root, requestedProfile: config.profile, noOpen: true, autoConfirm: true, localImages } });
  if (prerequisites.reexecuted || prerequisites.code !== 0) return prerequisites.code;
  const resources = await inspectResources(root);
  const storagePlan = await inspectStoragePlan({ root, config: { ...config, version: targetVersion }, existingConfig: config, resources, execute, operation: "upgrade" });
  if (await doctor({ root, platform, stdout, stderr, execute, stdin, inspectResources, resources,
    profile: config.profile, dockerReady: true, operation: "upgrade", storagePlan }) !== 0) return 1;
  return performUpdate({
    root,
    config,
    targetVersion,
    platform,
    stdin,
    stdout,
    stderr,
    execute,
    request,
    sleep,
    inspectResources,
    preserveRecreate: path === "preserve-recreate"
  });
}

async function verifyStorage({ root, config, existingConfig, operation, inspectResources, execute, stdout, stderr }) {
  const resources = await inspectResources(root);
  const plan = await inspectStoragePlan({ root, config, existingConfig, operation, resources, execute });
  const checks = storageChecks(plan, resources);
  for (const check of checks) (check.ok ? stdout : stderr).write(`${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}\n`);
  if (checks.some((check) => !check.ok)) {
    stderr.write("Insufficient additional storage. Existing data and runtime have not been replaced; free space and retry.\n");
    return 1;
  }
  return 0;
}

async function doctor({
  root,
  platform,
  stdout,
  stderr,
  execute,
  stdin,
  inspectResources,
  resources,
  profile,
  operation,
  storagePlan,
  dockerReady = false,
  request
}) {
  const configuration = profile ? { ok: true, detail: "Prepared installation configuration" } : await loadConfig(root).then(() => ({ ok: true, detail: root })).catch((error) => ({ ok: false, detail: `${error.message}. Run install for a new setup, or doctor --fix for an existing setup.` }));
  const detectedResources = resources ?? await inspectResources(root);
  let resolvedProfile = profile;
  if (!resolvedProfile) {
    const existingConfig = await loadConfig(root).catch(() => null);
    if (existingConfig?.profile) {
      resolvedProfile = existingConfig.profile;
    } else if (detectedResources?.totalMemoryBytes) {
      resolvedProfile = resolveInstallProfile("auto", detectedResources);
    } else {
      resolvedProfile = "light";
    }
  }
  operation ??= await loadConfig(root).then(() => "maintenance").catch(() => "fresh");
  const resourceChecks = installResourceChecks(storagePlan?.resources ?? detectedResources, resolvedProfile, {
    operation, ...(storagePlan ? { requiredDiskBytes: storagePlan.requiredDiskBytes } : {})
  });
  const checks = [
    { name: "Node.js", ok: Number(process.versions.node.split(".")[0]) >= 20, detail: process.version },
    { name: "Configuration", ...configuration },
    ...resourceChecks.filter((check) => !storagePlan || check.name !== "Free disk"),
    ...(storagePlan ? storageChecks(storagePlan, detectedResources) : [])
  ];
  // Each result prints as soon as it is known, so a slow Docker probe never leaves the terminal silent.
  const report = (check) => (check.ok ? stdout : stderr).write(`${check.ok ? "PASS" : "FAIL"} ${check.name}: ${check.detail}\n`);
  checks.forEach(report);
  const dockerCheck = async (name, args, failureDetail) => {
    const code = dockerReady
      ? 0
      : await execute({ name, command: "docker", args, timeoutMs: DOCKER_PROBE_TIMEOUT_MS }, { stdin, stdout: null, stderr: null });
    const check = {
      name,
      ok: code === 0,
      detail: code === 0 ? "available" : code === COMMAND_TIMED_OUT ? `did not answer within ${DOCKER_PROBE_TIMEOUT_MS / 1_000} s` : failureDetail(code)
    };
    checks.push(check);
    report(check);
    return { code };
  };
  const dockerCli = await dockerCheck("Docker CLI", ["--version"],
    (code) => code === 127 ? "not found on PATH" : `unavailable (exit ${code})`);
  const dockerCompose = await dockerCheck("Docker Compose", ["compose", "version"],
    (code) => dockerCli.code !== 0 ? "not available because Docker CLI is missing" : `plugin unavailable (exit ${code})`);
  const dockerEngine = await dockerCheck("Docker Engine", ["info"],
    () => dockerCli.code === 0 ? "installed but not running or inaccessible" : "not reachable because Docker CLI is missing");
  if (dockerCli.code !== 0 || dockerCompose.code !== 0) {
    stderr.write(`${dockerInstallHelp(platform)}\n`);
  } else if (dockerEngine.code !== 0) {
    stderr.write(`${dockerEngineHelp(platform)}\n`);
    if (platform === "win32" || platform === "darwin") stderr.write(await dockerDesktopFailureHelp({ platform }));
  }
  if (dockerReady && operation !== "fresh") await warnMissingVolumes({ root, execute, stderr });
  if (platform === "win32" && request) {
    const windowsSays = (name) => execute({ command: "powershell.exe", operation: name, timeoutMs: DOCKER_PROBE_TIMEOUT_MS }, { stdin: null, stdout: null, stderr: null })
      .then((code) => code === 0, () => false);
    if (await windowsSays("windows-restart-pending")) stderr.write("WARN Windows: a restart is pending (for example from Windows Update)\n");
    if (await windowsSays("spaceapp-resume-scheduled")) stderr.write("WARN Setup: SpaceApp setup is scheduled to continue at the next Windows sign-in\n");
  }
  // INT5-C-F3: where the sandbox ladder ends at --no-sandbox, the running app's health says so; information only, no exit code.
  const running = request && dockerEngine.code === 0 ? await loadConfig(root).catch(() => null) : null;
  if (running) {
    const sandbox = await request(`http://${running.bindHost}:${running.port}/readyz`, { method: "GET", signal: AbortSignal.timeout(3000) })
      .then((res) => res.json()).then((body) => body?.dependencies?.browserSandbox).catch(() => null);
    if (sandbox === "SANDBOXED") stdout.write("PASS Browser sandbox: Chromium runs in its own sandbox\n");
    if (sandbox === "NO_SANDBOX") stderr.write("WARN Browser sandbox: Chromium's sandbox is unavailable on this host; browsers run with --no-sandbox (docs/security-model.md)\n");
  }
  return checks.every((check) => check.ok) ? 0 : 1;
}

async function waitForApplicationReady({
  url,
  request,
  sleep,
  onProgress,
  maxAttempts = APPLICATION_READY_MAX_ATTEMPTS,
  attemptTimeoutMs = APPLICATION_READY_ATTEMPT_TIMEOUT_MS
}) {
  if (typeof request !== "function") {
    throw new Error("SpaceApp readiness requires a Fetch-compatible request function.");
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), APPLICATION_READY_WAIT_MS);
  try {
    for (let attempt = 0; attempt <= maxAttempts; attempt += 1) {
      const attemptController = new AbortController();
      const attemptTimeout = setTimeout(
        () => attemptController.abort(),
        attemptTimeoutMs
      );
      const onOverallAbort = () => attemptController.abort();
      controller.signal.addEventListener("abort", onOverallAbort, { once: true });
      try {
        const response = await request(`${url}/readyz`, {
          method: "GET",
          headers: { accept: "application/json" },
          redirect: "error",
          signal: attemptController.signal
        });
        if (response?.ok) {
          const payload = await response.json();
          if (payload?.ok === true) {
            return true;
          }
        }
      } catch {
        if (controller.signal.aborted) {
          return false;
        }
      } finally {
        clearTimeout(attemptTimeout);
        controller.signal.removeEventListener("abort", onOverallAbort);
      }
      if (attempt < maxAttempts && !controller.signal.aborted) {
        await sleep(APPLICATION_READY_POLL_MS);
        const completedAttempts = attempt + 1;
        if (
          typeof onProgress === "function" &&
          completedAttempts % APPLICATION_READY_PROGRESS_ATTEMPTS === 0
        ) {
          await onProgress({
            elapsedSeconds: completedAttempts * APPLICATION_READY_POLL_MS / 1_000
          });
        }
      }
    }
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

const waitForReadiness = waitForApplicationReady;

async function requestSetupStatus({ url, request }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), SETUP_STATUS_TIMEOUT_MS);
  try {
    const response = await request(`${url}/api/setup/status`, {
      method: "GET",
      headers: { accept: "application/json" },
      redirect: "error",
      signal: controller.signal
    });
    if (!response?.ok) {
      throw new Error(`HTTP ${response?.status ?? "error"}`);
    }
    const payload = await response.json();
    if (
      !payload ||
      typeof payload !== "object" ||
      typeof payload.setupRequired !== "boolean" ||
      (payload.expiresAt !== null && typeof payload.expiresAt !== "string")
    ) {
      throw new Error("invalid setup status response");
    }
    return payload;
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error("setup status request timed out", { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

/** An existing configuration whose Docker volumes are gone (or in another Docker engine) starts empty: say so before anything runs. */
async function warnMissingVolumes({ root, execute, stderr }) {
  const volumes = await captureProbe(execute, { command: "docker", args: ["volume", "ls", "-q", "--filter", `label=com.docker.compose.project=${composeProjectName(root)}`] });
  if (volumes === "") {
    stderr.write("WARN Data: Docker has no volumes of this installation, so SpaceApp starts with an empty database. If you expect your data, press Ctrl+C and check that Docker runs the same engine as before.\n");
  }
}

/** The project's containers and volumes still in Docker; a list Docker refused counts as left, so purge never claims success unseen. */
async function projectLeftovers(execute, root) {
  const filter = `label=com.docker.compose.project=${composeProjectName(root)}`;
  const [containers, volumes] = await Promise.all([
    captureProbe(execute, { command: "docker", args: ["ps", "-a", "--filter", filter, "--format", "{{.Names}}"] }),
    captureProbe(execute, { command: "docker", args: ["volume", "ls", "-q", "--filter", filter] })
  ]);
  return [
    ...(containers === null ? ["(containers could not be listed)"] : containers.split("\n").filter(Boolean).map((name) => `container ${name}`)),
    ...(volumes === null ? ["(volumes could not be listed)"] : volumes.split("\n").filter(Boolean).map((name) => `volume ${name}`))
  ];
}

async function executeWithDockerDiagnostics(execute, spec, io, { platform, stderr }) {
  const code = await execute(spec, io);
  if (spec.command === "docker" && code === 127) {
    stderr.write(
      `SpaceApp could not find the Docker CLI. ${dockerInstallHelp(platform)}\n`
    );
  }
  return code;
}

export async function readSecret(stdin, stdout, prompt, { mask = true, answerKey = null, defaultValue = "" } = {}) {
  const controller = stdin?._spaceappPromptController || new PromptController({ stdin, stdout });
  return await controller.readLine(prompt, { mask, answerKey, defaultValue });
}

export function executeCommand(spec, { stdin, stdout, stderr, input } = {}) {
  return new Promise((resolve, reject) => {
    if (!spec || typeof spec !== "object" || !trustedCommands.has(spec.command)) {
      reject(new Error("SpaceApp refused to execute an untrusted command."));
      return;
    }
    if (spec.command === "powershell.exe" && (
      spec.args !== undefined ||
      typeof spec.operation !== "string"
    )) {
      reject(new Error("SpaceApp PowerShell commands must use a trusted operation."));
      return;
    }
    if (spec.command !== "powershell.exe" && (
      !Array.isArray(spec.args) ||
      spec.args.some((argument) => typeof argument !== "string")
    )) {
      reject(new Error("SpaceApp command arguments must be strings."));
      return;
    }
    const commandEnv = spec.env === undefined
      ? process.env
      : validateCommandEnvironment(spec.env);
    const background = spec.command === 'xdg-open' && spec.background === true;
    let launchTimer, commandTimer;
    const child = spawnTrustedCommand(spec, {
      env: commandEnv,
      shell: false,
      detached: background,
      stdio: background ? ['ignore','ignore','ignore'] : [input === undefined ? (stdin || "inherit") : "pipe", stdout && typeof stdout.fd !== "number" ? "pipe" : stdout || "ignore", stderr && typeof stderr.fd !== "number" ? "pipe" : stderr || "ignore"]
    });
    if (!background && child.stdout && stdout) child.stdout.pipe(stdout, { end: false });
    if (!background && child.stderr && stderr) child.stderr.pipe(stderr, { end: false });
    let timedOut = false;
    if (Number.isFinite(spec.timeoutMs) && spec.timeoutMs > 0) commandTimer = setTimeout(() => { timedOut = true; child.kill(); }, spec.timeoutMs);
    child.once("error", (error) => {
      clearTimeout(launchTimer);
      clearTimeout(commandTimer);
      if (error?.code === "ENOENT") {
        resolve(127);
      } else {
        reject(error);
      }
    });
    child.once("close", (code, signal) => {
      clearTimeout(launchTimer);
      clearTimeout(commandTimer);
      // 124 = timed out, as with GNU timeout(1).
      resolve(timedOut ? COMMAND_TIMED_OUT : code ?? (signal ? 1 : 0));
    });
    if(background)launchTimer=setTimeout(()=>{child.unref();resolve(0);},750);
    if (input !== undefined && !background) {
      child.stdin.end(input);
    }
  });
}

function spawnTrustedCommand(spec, options) {
  const args = spec.args;
  switch (spec.command) {
    case "codesign": return spawn("codesign", args, options);
    case "docker": return spawn("docker", args, options);
    case "hdiutil": return spawn("hdiutil", args, options);
    case "open": return spawn("open", args, options);
    case "powershell.exe":
      return spawn("powershell.exe", windowsPowerShellArgs(spec.operation), options);
    case "sg": return spawn("sg", args, options);
    case "shutdown.exe": return spawn("shutdown.exe", args, options);
    case "spctl": return spawn("spctl", args, options);
    // Root runs the step itself: a root shell often has no sudo, and sudo would run the same command as root (lab 13/12).
    case "sudo": return process.getuid?.() === 0 ? spawn(args[0], args.slice(1), options) : spawn("sudo", args, options);
    case "winget.exe": return spawn("winget.exe", args, options);
    case "wsl.exe": return spawn("wsl.exe", args, options);
    case "xdg-open": return spawn("xdg-open", args, options);
    default: throw new Error("SpaceApp refused to execute an untrusted command.");
  }
}

function validateCommandEnvironment(commandEnvironment) {
  if (
    !commandEnvironment ||
    typeof commandEnvironment !== "object" ||
    Array.isArray(commandEnvironment) ||
    Object.entries(commandEnvironment).some(
      ([name, value]) => !trustedEnvironmentNames.has(name) || typeof value !== "string"
    )
  ) {
    throw new Error("SpaceApp refused untrusted command environment values.");
  }
  return { ...process.env, ...commandEnvironment };
}

// Clean install 12/12: headless VPS installs got no hint how to reach the page from the user's own computer.
function openManuallyText(url) {
  const port = new URL(url).port || "80";
  return `Could not open SpaceApp automatically. Open ${url} manually.\n` +
    `On a remote server, first run on your computer: ssh -L ${port}:127.0.0.1:${port} <user>@<server>\n`;
}

function openBrowser(url, platform, execute, io) {
  if (platform === "darwin") {
    return execute({ command: "open", args: [url] }, io);
  }
  if (platform === "win32") {
    return execute({
      command: "powershell.exe",
      operation: "open-spaceapp-browser",
      env: { SPACEAPP_OPEN_URL: url }
    }, io);
  }
  return execute({ command: "xdg-open", args: [url], background: true }, io);
}

function assertNoArgs(args, command) {
  if (args.length > 0) {
    throw new Error(`Usage: ${UNIVERSAL_COMMAND} ${command}`);
  }
}

function commandNeedsRuntimeFiles(command, args) {
  if ([
    "up",
    "down",
    "status",
    "logs",
    "backup",
    "restore",
    "uninstall"
  ].includes(command)) {
    return true;
  }
  if (command === "credentials") {
    return args[0] === "set" || args[0] === "remove";
  }
  if (command === "provider") {
    return args[0] === "install";
  }
  if (command === "owner") {
    return args[0] === "reset-password" || args[0] === "rotate-setup-token";
  }
  return false;
}

function dockerInstallHelp(platform) {
  if (platform === "win32") {
    return `Run "${UNIVERSAL_COMMAND} install" to install and start signed Docker Desktop with WSL2 automatically.`;
  }
  if (platform === "darwin") {
    return `Run "${UNIVERSAL_COMMAND} install" to install and start signed Docker Desktop automatically.`;
  }
  return `Run "${UNIVERSAL_COMMAND} install" to install and start Docker Engine and Compose automatically on supported Linux distributions.`;
}

function dockerEngineHelp(platform) {
  if (platform === "win32" || platform === "darwin") {
    return `Open Docker Desktop, complete any first-run prompt, then run "${UNIVERSAL_COMMAND} doctor" again.`;
  }
  return `Start Docker Engine, verify the current user can access it, then run "${UNIVERSAL_COMMAND} doctor" again.`;
}

function formatGibibytes(bytes) {
  return Math.floor((bytes / 1024 ** 3) * 10) / 10;
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function helpText() {
  return `SpaceApp self-hosted launcher

Usage: ${UNIVERSAL_COMMAND} <command>
       spaceapp <command>             Optional global launcher

  init                              Create a local SpaceApp installation
  install [--profile auto|small|medium|large|light|standard] [--access isolated|host-root] [--with-companions] [--no-open] [--no-web-relay] [--ref <channel>]
                                    Install prerequisites, initialize, and start
  reinstall
                                    Clean reinstallation preserving data and credentials
  repair [--dry-run]                Verify and repair configuration and runtime files
  up | down | status | logs         Manage the Docker application
  open                              Open the local web application
  doctor [--fix]                    Diagnose; --fix repairs existing config and runtime
  support-bundle [--out <file>]     Generate a diagnostic bundle JSON for support
  selftest [--json]                 One Nous test answer; writes nothing to the chat
  update [version] | rollback       Update or roll back images
  backup | restore [backup-id]      Back up or restore persistent state
  factory-reset                     Safety backup, purge all volumes/data, and reset
  workspace add <path> [--read-only]
  workspace remove <id-or-path>
  workspace list
  credentials set <provider>        Read a credential from masked stdin
  credentials remove <provider>
  credentials list
                                    credentials and workspace take --user <user-id>
  user enable                       Turn SpaceApp accounts on (invites in Settings -> Users)
  user add <user-id> [--memory 2g]  Give an invited user their own CLI container
  user restore <user-id>            Put a user's CLI settings and Space Memory back from the latest backup
  user remove <user-id> | user list
  provider install <provider> [--user <id>]  Install an optional CLI in its persistent volume (or a user's)
                                    codex, gemini, qwen, kimi, grok, claude, deepseek,
                                    cursor, copilot (also installed on first use)
  owner reset-password              Read the new password from masked stdin
  owner rotate-setup-token          Replace an expired unclaimed setup token
  uninstall [--purge-data]          Remove containers; keep data by default

Options:
  --plan                            Print the command that would run and exit without changes
  --json                            Output structured JSON where supported
  --log-file <file>                 Append all execution logs to specified file
  --local-images                    Use preloaded images only (offline/lab; missing images fail)
  --non-interactive                 Run non-interactively, failing on missing input
  --answers <json|path>             Pre-seed answers; automation requires confirm:true
  --version, -v                     Print the launcher version and exit

Profiles (auto uses CPU, RAM and free disk, then checks Docker resources):
  small:  4 CPUs, 7 GiB usable RAM, 6.5 GiB fresh space; SpaceApp + OpenCode.
          Background integration workers and managed browser are disabled.
  medium: 4 CPUs, 11 GiB usable RAM, 8 GiB fresh space; adds background workers.
  large:  8 CPUs, 15 GiB usable RAM, 11 GiB fresh space; adds managed browser.
  light:  4 CPUs, 1.7 GiB usable RAM (2 GB class), 8 GiB fresh space; workflows and
          one managed browser, limits from Docker's memory.
  standard: compatibility settings for existing installations.
Upgrades keep the installed profile unless you explicitly choose another one.
Upgrade space: missing layers + database checkpoint + 0.5 GiB reserve.
Cached target images need no extra image space; existing data stays in place.
Unknown layer sizes use a conservative estimate; space is rechecked after pull.
No automatic deletion of images, volumes, workspaces, or backups to free space.

Quick start: install (automatic profile, OpenCode first, browser opens on completion).
Windows PowerShell: use npx.cmd if script execution policy blocks npx.ps1.
The npx command requires Node.js 20.11+ installed; Docker is installed if missing.
Data lives in SPACEAPP_HOME (config/secrets) and persistent Docker volumes.
Use backup before major changes; uninstall preserves data unless --purge-data.
Never use factory-reset to solve an ordinary installation problem.

Automation: --non-interactive --answers '{"confirm":true,"profile":"auto","access":"isolated","companions":false,"telemetry":false,"open":false}'
Unattended restore also needs "restore":"RESTORE" in the answers.
For shells with different quoting, save that JSON to a file and pass --answers file.json.
Use help or <command> --help from any directory, including before installation.

Interactive setup wizard: install, reinstall, update, init, rollback, repair,
factory-reset, and uninstall ask questions and require a final confirmation
before any change. Command flags pre-select answers; unattended changes require explicit confirm:true.
`;
}
