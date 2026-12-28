import assert from "node:assert/strict";
import { chmod, mkdtemp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir, totalmem } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import {
  addWorkspace,
  commitInstallation,
  createDefaultConfig,
  initializeInstallation,
  inspectSystemResources,
  loadConfig,
  prepareInstallation,
  writeRuntimeFiles,
  renderHostAccessCompose,
  resolveInstallAccessMode,
  resolveInstallProfile,
  resolveSpaceAppHome,
  renderRuntimeEnv,
  dockerMemoryBytes,
  saveConfig,
  withTrustedProxies
} from "../src/index.mjs";

test("resolves an explicit home before platform defaults", () => {
  const explicitHome = resolve(tmpdir(), "test-spaceapp");
  assert.equal(
    resolveSpaceAppHome({
      env: { SPACEAPP_HOME: explicitHome },
      platform: process.platform,
      home: resolve(tmpdir(), "ignored-home")
    }),
    explicitHome
  );
});

test("a new Windows installation stays out of the desktop client's folder; an existing one keeps its path", async () => {
  const appData = await mkdtemp(join(tmpdir(), "spaceapp-appdata-"));
  const home = () => resolveSpaceAppHome({ env: { APPDATA: appData }, platform: "win32" });
  await mkdir(join(appData, "SpaceApp", "Cache"), { recursive: true });
  assert.equal(home(), join(appData, "SpaceApp-Server"));
  await mkdir(join(appData, "SpaceApp", "secrets"));
  assert.equal(home(), join(appData, "SpaceApp"));
});

test("default config is versioned, loopback-only, and contains no secret fields", () => {
  const config = createDefaultConfig({ version: "0.1.0" });
  assert.deepEqual(config, {
    schemaVersion: 4,
    version: "0.1.0",
    previousVersion: null,
    bindHost: "127.0.0.1",
    port: 4911,
    telemetry: false,
    profile: "light",
    accessMode: "isolated",
    companionsEnabled: false,
    optionalModules: "none",
    workspaces: []
  });
  assert.doesNotMatch(JSON.stringify(config), /password|secret|token|api.?key/i);
});

test("install access defaults to isolated and host-root remains explicit", () => {
  assert.equal(resolveInstallAccessMode(undefined), "isolated");
  assert.equal(resolveInstallAccessMode(undefined, "host-root"), "host-root");
  assert.equal(resolveInstallAccessMode("isolated", "host-root"), "isolated");
  assert.equal(resolveInstallAccessMode("host-root", "isolated"), "host-root");
  assert.throws(() => resolveInstallAccessMode("root", "isolated"), /isolated or host-root/i);
});

test("automatic profile selection uses CPU, memory and disk while legacy choices stay valid", () => {
  const GiB = 1024 ** 3;
  const resources = {cpuCount:8, totalMemoryBytes:16*GiB, freeDiskBytes:20*GiB};
  assert.equal(resolveInstallProfile("auto", resources), "large");
  assert.equal(resolveInstallProfile("auto", {...resources,cpuCount:4}), "medium");
  assert.equal(resolveInstallProfile("auto", {...resources,totalMemoryBytes:8*GiB}), "small");
  assert.equal(resolveInstallProfile("auto", {...resources,freeDiskBytes:7*GiB}), "small");
  assert.equal(resolveInstallProfile("auto", {...resources,freeDiskBytes:8*GiB}), "medium");
  assert.equal(resolveInstallProfile("auto", 64*GiB), "small");
  // light is the 2 GB class: a 2 GB VM reports about 1.9 GiB (light browser step 6); below it nothing fits and light names what is missing.
  assert.equal(resolveInstallProfile("auto", {...resources,totalMemoryBytes:1966*1024**2}), "light");
  assert.equal(resolveInstallProfile("auto", {...resources,totalMemoryBytes:1.5*GiB}), "light");
  assert.equal(resolveInstallProfile("light", resources), "light");
  assert.equal(resolveInstallProfile("standard", resources), "standard");
  assert.throws(() => resolveInstallProfile("full", resources), /auto, small, medium, large, light, or standard/i);
});

test("loads legacy full and core profiles through the stable schema migration", async () => {
  for (const [legacyProfile, stableProfile] of [["full", "standard"], ["core", "light"]]) {
    const root = await mkdtemp(join(tmpdir(), `spaceapp-config-migration-${legacyProfile}-`));
    await writeFile(join(root, "config.json"), `${JSON.stringify({
      schemaVersion: 1,
      version: "0.1.0",
      previousVersion: null,
      bindHost: "127.0.0.1",
      port: 4911,
      telemetry: false,
      profile: legacyProfile,
      workspaces: []
    })}\n`);

    assert.deepEqual(await loadConfig(root), {
      schemaVersion: 4,
      version: "0.1.0",
      previousVersion: null,
      bindHost: "127.0.0.1",
      port: 4911,
      telemetry: false,
      profile: stableProfile,
      accessMode: "isolated",
      companionsEnabled: false,
      workspaces: []
    });
  }
});

test("loads schema 2 installations as isolated without changing durable settings", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-config-schema-2-"));
  await writeFile(join(root, "config.json"), `${JSON.stringify({
    schemaVersion: 2,
    version: "0.1.14",
    previousVersion: "0.1.10",
    bindHost: "127.0.0.1",
    port: 4911,
    telemetry: false,
    profile: "light",
    workspaces: []
  })}\n`);

  assert.deepEqual(await loadConfig(root), {
    schemaVersion: 4,
    version: "0.1.14",
    previousVersion: "0.1.10",
    bindHost: "127.0.0.1",
    port: 4911,
    telemetry: false,
    profile: "light",
    accessMode: "isolated",
    companionsEnabled: false,
    workspaces: []
  });
});

test("host-root Compose access is explicit, bounded, and reversible", () => {
  const isolated = createDefaultConfig({ version: "0.1.17" });
  assert.equal(renderHostAccessCompose(isolated), "services: {}\n");

  const hostRoot = {
    ...isolated,
    accessMode: "host-root"
  };
  const compose = renderHostAccessCompose(hostRoot);

  assert.match(compose, /spaceapp-core:[\s\S]*source: "\/"[\s\S]*target: "\/host"[\s\S]*read_only: true/);
  assert.match(compose, /spaceapp-cli:[\s\S]*source: "\/"[\s\S]*target: "\/host"[\s\S]*read_only: false/);
  assert.match(compose, /SPACEAPP_CLI_HOST_ROOT_ACCESS: "true"/);
  assert.match(compose, /SPACE_CLI_WORKSPACE_ROOT: "\/host"/);
  assert.match(compose, /propagation: rslave/);
  assert.doesNotMatch(compose, /docker\.sock|privileged:|network_mode:|pid:|ipc:|devices:/);
});

test("config persists atomically with owner-only POSIX permissions", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-config-"));
  const config = createDefaultConfig({ version: "0.1.0" });

  await saveConfig(root, config);

  assert.deepEqual(await loadConfig(root), config);
  await assertOwnerOnlyFile(join(root, "config.json"));
});

test("an install that opted in before install ids existed gets one beside its opt-in; one that never opted in gets none (item 47)", async () => {
  // The collector links every event but the old "install" ping by its install id: without one, the daily active pings never count.
  const root = await mkdtemp(join(tmpdir(), "spaceapp-telemetry-id-"));
  await saveConfig(root, { ...createDefaultConfig({ version: "1.1.5" }), telemetry: true });
  const { config } = await prepareInstallation(root, { version: "1.1.9" });
  assert.match(config.installId, /^[A-Za-z0-9_-]{8,64}$/);
  await commitInstallation(root, config);
  assert.equal((await loadConfig(root)).installId, config.installId);
  // Core gets it as SPACE_INSTALL_ID through the runtime env, so its next ping carries it; the next run keeps the same id.
  assert.match(renderRuntimeEnv(config), new RegExp(`^SPACEAPP_INSTALL_ID=${config.installId}$`, "m"));
  assert.equal((await prepareInstallation(root, { version: "1.1.9" })).config.installId, config.installId);

  const optedOut = await mkdtemp(join(tmpdir(), "spaceapp-telemetry-off-"));
  await saveConfig(optedOut, createDefaultConfig({ version: "1.1.5" }));
  const off = (await prepareInstallation(optedOut, { version: "1.1.9" })).config;
  assert.equal(off.telemetry, false);
  assert.equal(off.installId, undefined);
  assert.match(renderRuntimeEnv(off), /^SPACEAPP_INSTALL_ID=$/m);
});

test("the browser gets at most a quarter and the CLI and core half of Docker's memory, never more than their profile", async () => {
  const config = { ...createDefaultConfig({ version: "1.2.1", profile: "large" }), workspaces: [] };
  const limit = (name, gib) => new RegExp(`^SPACEAPP_${name}_MEMORY_LIMIT=(.+)$`, "m").exec(renderRuntimeEnv(config, null, {}, gib * 1024 ** 3))[1];
  assert.deepEqual([2, 4, 7.4, 64].map((gib) => limit("BROWSER", gib)), ["512m", "1024m", "1894m", "2g"]);
  assert.deepEqual([2, 4, 7.4, 64].map((gib) => limit("CLI", gib)), ["1024m", "2048m", "3788m", "4g"]);
  assert.deepEqual([2, 4, 7.4, 64].map((gib) => limit("CORE", gib)), ["1024m", "2048m", "3788m", "4g"]);
  assert.equal(await dockerMemoryBytes(async () => "4100000000\n"), 4100000000);
  assert.equal(await dockerMemoryBytes(async () => { throw new Error("Cannot connect to the Docker daemon"); }), totalmem());
  assert.match(renderRuntimeEnv({ ...config, profile: "light" }, null, {}, 1966 * 1024 ** 2), /^SPACEAPP_BROWSER_ENABLED=true$/m);
});

test("workspace registration accepts only existing absolute directories and avoids duplicates", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-workspace-"));
  const workspace = join(root, "project");
  await mkdir(workspace);
  const config = createDefaultConfig({ version: "0.1.0" });

  const once = await addWorkspace(config, workspace);
  const twice = await addWorkspace(once, workspace);

  assert.equal(once.workspaces.length, 1);
  assert.equal(once.workspaces[0].hostPath, workspace);
  assert.equal(once.workspaces[0].containerPath, "/workspaces/project");
  assert.deepEqual(twice, once);
  await assert.rejects(() => addWorkspace(config, "relative/project"), /absolute/i);
});

test("workspaces with the same folder name get distinct container paths, and dot names are not used", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-workspace-"));
  await mkdir(join(root, "a", "project"), { recursive: true });
  await mkdir(join(root, "b", "project"), { recursive: true });
  await mkdir(join(root, "-..-"));
  const config = await addWorkspace(await addWorkspace(createDefaultConfig({ version: "0.1.0" }), join(root, "a", "project")), join(root, "b", "project"));
  const [first, second] = config.workspaces;
  assert.equal(first.containerPath, "/workspaces/project");
  assert.equal(second.containerPath, `/workspaces/${second.id}`);
  const dots = await addWorkspace(createDefaultConfig({ version: "0.1.0" }), join(root, "-..-"));
  assert.equal(dots.workspaces[0].containerPath, "/workspaces/workspace");
});

test("saved config rejects secret-shaped fields", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-secret-config-"));
  const config = {
    ...createDefaultConfig({ version: "0.1.0" }),
    apiKey: "must-not-be-written"
  };

  await assert.rejects(() => saveConfig(root, config), /secret/i);
  await assert.rejects(() => readFile(join(root, "config.json"), "utf8"));
});

test("initialization creates idempotent secrets with container-readable POSIX permissions", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-init-"));
  const templateDir = join(root, "templates");
  await mkdir(templateDir);
  await writeFile(join(templateDir, "compose.yml"), "services: {}\n");

  const first = await initializeInstallation(root, {
    version: "0.1.0",
    templateDir
  });
  const passwordBefore = await readFile(join(root, "secrets", "postgres-password"), "utf8");
  const second = await initializeInstallation(root, {
    version: "0.1.0",
    templateDir
  });

  assert.equal(first.setupToken?.length > 30, true);
  assert.equal(second.setupToken, null);
  assert.match(await readFile(join(root, "seccomp-cli.json"), "utf8"), /"unshare"/);
  assert.match(await readFile(join(root, "seccomp-browser.json"), "utf8"), /Chromium sandbox/);
  assert.equal(
    await readFile(join(root, "secrets", "postgres-password"), "utf8"),
    passwordBefore
  );
  assert.match(
    await readFile(join(root, "secrets", "database-url"), "utf8"),
    /^postgresql:\/\/spaceapp:[^@]+@postgres:5432\/spaceapp$/
  );
  for (const file of ["setup-token", "session-secret", "postgres-password", "database-url"]) {
    await assertContainerSecretFile(join(root, "secrets", file));
  }
  assert.doesNotMatch(
    await readFile(join(root, "config.json"), "utf8"),
    /password|secret|token|api.?key/i
  );
});

test("initialization resolves the auto profile on a clean install", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-init-auto-profile-"));
  const templateDir = join(root, "templates");
  await mkdir(templateDir);
  await writeFile(join(templateDir, "compose.yml"), "services: {}\n");

  const result = await initializeInstallation(root, {
    version: "0.1.11",
    templateDir,
    profile: "auto",
    accessMode: "host-root"
  });

  assert.equal(result.config.profile, resolveInstallProfile("auto", await inspectSystemResources(root)));
  assert.equal(result.config.accessMode, "host-root");
  assert.equal((await loadConfig(root)).profile, result.config.profile);
  assert.match(
    await readFile(join(root, "compose.host-access.yml"), "utf8"),
    /SPACEAPP_CLI_HOST_ROOT_ACCESS: "true"/
  );
});

test("initialization synchronizes an existing install to the launcher version and preserves rollback and secrets", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-init-version-sync-"));
  const templateDir = join(root, "templates");
  await mkdir(templateDir);
  await writeFile(join(templateDir, "compose.yml"), "services: {}\n");

  await initializeInstallation(root, {
    version: "0.1.10",
    templateDir,
    profile: "standard"
  });
  const passwordBefore = await readFile(join(root, "secrets", "postgres-password"), "utf8");

  const result = await initializeInstallation(root, {
    version: "0.1.11",
    templateDir,
    profile: "light",
    accessMode: "host-root"
  });

  assert.equal(result.config.version, "0.1.11");
  assert.equal(result.config.previousVersion, "0.1.10");
  assert.equal(result.config.profile, "light");
  assert.equal(result.config.accessMode, "host-root");
  assert.equal(
    await readFile(join(root, "secrets", "postgres-password"), "utf8"),
    passwordBefore
  );
  assert.deepEqual(await loadConfig(root), result.config);
});

test("installation preparation makes a secrets folder that already existed owner-only (review INT5-C-F21)", {
  skip: process.platform === "win32" ? "Windows has no POSIX modes" : false
}, async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-prepare-secrets-mode-"));
  await mkdir(join(root, "secrets"));
  await chmod(join(root, "secrets"), 0o755);
  const prepared = await prepareInstallation(root, { version: "1.1.7", profile: "light" });
  assert.equal((await stat(join(root, "secrets"))).mode & 0o777, 0o700);
  assert.equal((await stat(join(root, "secrets", "providers"))).mode & 0o777, 0o700);
  await assertContainerSecretFile(join(root, "secrets", "postgres-password"));
  // An existing installation is fixed by the next command that writes its runtime files (update, up, repair).
  await chmod(join(root, "secrets"), 0o755);
  await writeRuntimeFiles(root, prepared.config);
  assert.equal((await stat(join(root, "secrets"))).mode & 0o777, 0o700);
  // The Make app's folder exists before compose mounts it, so Docker never creates it as root.
  assert.equal((await stat(join(root, "secrets", "make"))).mode & 0o777, 0o700);
});

test("installation preparation defers committed version and runtime changes", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-prepare-version-sync-"));
  const templateDir = join(root, "templates");
  await mkdir(templateDir);
  await writeFile(join(templateDir, "compose.yml"), "services: {}\n");
  await initializeInstallation(root, {
    version: "0.1.10",
    templateDir,
    profile: "standard"
  });
  const committedConfig = await readFile(join(root, "config.json"), "utf8");
  const committedRuntime = await readFile(join(root, "runtime.env"), "utf8");

  const prepared = await prepareInstallation(root, {
    version: "0.1.13",
    profile: "light",
    accessMode: "host-root"
  });

  assert.equal(prepared.config.version, "0.1.13");
  assert.equal(prepared.config.previousVersion, "0.1.10");
  assert.equal(prepared.config.profile, "light");
  assert.equal(prepared.config.accessMode, "host-root");
  assert.equal(await readFile(join(root, "config.json"), "utf8"), committedConfig);
  assert.equal(await readFile(join(root, "runtime.env"), "utf8"), committedRuntime);

  await commitInstallation(root, prepared.config, { templateDir });
  assert.deepEqual(await loadConfig(root), prepared.config);
  assert.match(await readFile(join(root, "runtime.env"), "utf8"), /^SPACEAPP_IMAGE_TAG=0\.1\.13$/m);
});

async function assertOwnerOnlyFile(path) {
  const metadata = await stat(path);
  assert.equal(metadata.isFile(), true);
  if (process.platform !== "win32") {
    assert.equal(metadata.mode & 0o777, 0o600);
  }
}

async function assertContainerSecretFile(path) {
  const metadata = await stat(path);
  assert.equal(metadata.isFile(), true);
  if (process.platform !== "win32") {
    assert.equal(metadata.mode & 0o777, 0o644);
  }
}

test("the web relay URL reaches the runtime env only when the install turned it on", () => {
  const config = { ...createDefaultConfig({ version: "1.2.7", profile: "small" }), workspaces: [] };
  assert.match(renderRuntimeEnv(config), /^SPACEAPP_WEB_RELAY_URL=$/m);
  assert.match(renderRuntimeEnv({ ...config, webRelay: true }), /^SPACEAPP_WEB_RELAY_URL=wss:\/\/web-relay\.oll4\.com$/m);
  assert.throws(() => renderRuntimeEnv({ ...config, webRelay: "yes" }), /webRelay must be boolean/);
});

test("SPACE_TRUSTED_PROXIES is kept in config, reaches runtime.env, accepts only IPs or CIDRs, and empty clears it", () => {
  const config = createDefaultConfig({ version: "0.1.0", profile: "light" });
  assert.equal(withTrustedProxies(config, {}), config);
  const proxied = withTrustedProxies(config, { SPACE_TRUSTED_PROXIES: " 172.17.0.1, 10.0.0.0/8,fd00::/64\n" });
  assert.equal(proxied.trustedProxies, "172.17.0.1,10.0.0.0/8,fd00::/64");
  assert.match(renderRuntimeEnv(proxied), /^SPACEAPP_TRUSTED_PROXIES=172\.17\.0\.1,10\.0\.0\.0\/8,fd00::\/64$/m);
  assert.equal(withTrustedProxies(proxied, {}), proxied);
  assert.equal(withTrustedProxies(proxied, { SPACE_TRUSTED_PROXIES: "" }).trustedProxies, "");
  for (const bad of ["proxy.example.test", "10.0.0.1/33", "10.0.0.1\nSPACEAPP_PORT=80", "10.0.0.1/8/1"]) {
    assert.throws(() => withTrustedProxies(config, { SPACE_TRUSTED_PROXIES: bad }), /IP addresses or CIDR ranges/);
  }
});
