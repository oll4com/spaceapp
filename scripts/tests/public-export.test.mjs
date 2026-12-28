import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { mkdtemp, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import test from "node:test";
import {
  applyPublicOverlay,
  auditPublicTree,
  contributorGuideProblems,
  documentLinkProblems,
  createPublicExport,
  isPublicExportPath,
  runtimeScriptData,
  runtimeScripts,
  publicRootPackage,
  publicRepositoryOwnedFiles,
  runCli,
  sanitizePublicText,
  unlinkMissingTargets
} from "../public-export.mjs";

const repoRoot = resolve(import.meta.dirname, "../..");

test("public text sanitization applies the private rules file and the generic rules", async () => {
  const rulesPath = join(await mkdtemp(join(tmpdir(), "spaceapp-private-rules-")), "rules.json");
  await writeFile(rulesPath, JSON.stringify({
    replacements: [{ pattern: "private\\.host\\.test", flags: "g", to: "spaceapp.example" }],
    rules: [{ rule: "private-hostname", pattern: "private\\.host\\.test", flags: "i" }]
  }));
  process.env.PUBLIC_EXPORT_PRIVATE_RULES = rulesPath;
  try {
    const fresh = await import("../public-export.mjs?private-rules");
    assert.equal(fresh.sanitizePublicText(`https://private.host.test on ${["VM", "207"].join("")}`), "https://spaceapp.example on public-host");
    const root = await mkdtemp(join(tmpdir(), "spaceapp-private-audit-"));
    await writeFile(join(root, "unsafe.txt"), "private.host.test\n");
    assert.deepEqual((await fresh.auditPublicTree(root)).findings.map((finding) => finding.rule), ["private-hostname"]);
  } finally {
    delete process.env.PUBLIC_EXPORT_PRIVATE_RULES;
  }
  // Without the private file the public script carries only generic rules.
  assert.equal(sanitizePublicText("private.host.test"), "private.host.test");
});

test("public export of a private tree fails without the private rules", async () => {
  const sourceRoot = await mkdtemp(join(tmpdir(), "spaceapp-private-source-"));
  await assert.rejects(
    runCli(["--source", sourceRoot, "--verify"]),
    /PUBLIC_EXPORT_PRIVATE_RULES/
  );
});

test("public exporter and its regression suite remain byte-stable across exports", async () => {
  const outputRoot = join(await mkdtemp(join(tmpdir(), "spaceapp-public-exporter-")), "export");
  const paths = [
    "scripts/public-export.mjs",
    "scripts/tests/public-export.test.mjs"
  ];

  const result = await createPublicExport({
    sourceRoot: repoRoot,
    outputRoot,
    trackedPaths: paths,
    sourceCommit: "0123456789abcdef0123456789abcdef01234567"
  });

  assert.equal(result.manifest.transformations, 0);
  for (const path of paths) {
    assert.equal(
      await readFile(join(outputRoot, path), "utf8"),
      await readFile(join(repoRoot, path), "utf8"),
      `${path} must not rewrite its own sanitization policy`
    );
  }
});

test("public export copies only allowlisted source and writes a clean manifest", async () => {
  const sourceRoot = await mkdtemp(join(tmpdir(), "spaceapp-public-source-"));
  const outputRoot = join(await mkdtemp(join(tmpdir(), "spaceapp-public-output-")), "export");
  const trackedPaths = [
    "README.md",
    "AGENTS.md",
    "apps/api/src/example.ts",
    "docs/getting-started.md"
  ];

  await mkdir(join(sourceRoot, "apps", "api", "src"), { recursive: true });
  await mkdir(join(sourceRoot, "docs"), { recursive: true });
  await writeFile(join(sourceRoot, "README.md"), "# SpaceApp\n");
  await writeFile(join(sourceRoot, "AGENTS.md"), "private operator policy\n");
  await writeFile(
    join(sourceRoot, "apps", "api", "src", "example.ts"),
    `export const host = "${["VM", "100"].join("")}";\n`
  );
  await writeFile(join(sourceRoot, "docs", "getting-started.md"), "# Start\n");

  const result = await createPublicExport({
    sourceRoot,
    outputRoot,
    trackedPaths,
    sourceCommit: "0123456789abcdef0123456789abcdef01234567"
  });

  assert.equal(result.manifest.sourceCommit, "0123456789abcdef0123456789abcdef01234567");
  assert.equal(result.manifest.transformations, 1);
  assert.equal(
    await readFile(join(outputRoot, "apps", "api", "src", "example.ts"), "utf8"),
    'export const host = "public-host";\n'
  );
  await assert.rejects(() => readFile(join(outputRoot, "AGENTS.md"), "utf8"), /ENOENT/);
  assert.equal((await auditPublicTree(outputRoot)).findings.length, 0);
});

test("a code file named after a private host ships under the sanitized name its sanitized imports use", async () => {
  const sourceRoot = await mkdtemp(join(tmpdir(), "spaceapp-public-source-"));
  const outputRoot = join(await mkdtemp(join(tmpdir(), "spaceapp-public-output-")), "export");
  const vm = ["VM", "110"].join("");
  await mkdir(join(sourceRoot, "apps", "api", "src"), { recursive: true });
  await writeFile(join(sourceRoot, "apps", "api", "src", `${vm}-signals.ts`), "export const signals = 1;\n");
  await writeFile(join(sourceRoot, "apps", "api", "src", "uses.ts"), `export { signals } from "./${vm}-signals.js";\n`);
  const result = await createPublicExport({ sourceRoot, outputRoot, trackedPaths: [`apps/api/src/${vm}-signals.ts`, "apps/api/src/uses.ts"],
    sourceCommit: "0123456789abcdef0123456789abcdef01234567" });
  assert.equal(await readFile(join(outputRoot, "apps", "api", "src", "uses.ts"), "utf8"), 'export { signals } from "./public-host-signals.js";\n');
  assert.equal(await readFile(join(outputRoot, "apps", "api", "src", "public-host-signals.ts"), "utf8"), "export const signals = 1;\n");
  assert.deepEqual(result.manifest.files.map((file) => file.path).sort(), ["apps/api/src/public-host-signals.ts", "apps/api/src/uses.ts"]);
  assert.equal((await auditPublicTree(outputRoot)).findings.length, 0);
});

test("public audit rejects credential-shaped values", async () => {
  const root = await mkdtemp(join(tmpdir(), "spaceapp-public-audit-"));
  await writeFile(
    join(root, "unsafe.txt"),
    `${["VM", "207"].join("")} ${["gh", "p_abcdefghijklmnopqrstuvwxyz1234567890ABCD"].join("")}\n`
  );

  const result = await auditPublicTree(root);

  assert.deepEqual(
    result.findings.map((finding) => finding.rule),
    ["private-vm-identifier", "github-token"]
  );
});

test("public path policy never exports SpaceApp Native or the licence service", () => {
  for (const path of ["apps/native/src/main.rs", "apps/native/tests/shell.test.ts", "packages/gateway/src/licensing/client.ts", "packages/gateway/src/licensing/tests/x.test.ts"]) {
    assert.equal(isPublicExportPath(path), false, path);
  }
  for (const path of ["apps/api/src/index.ts", "apps/web/src/main.tsx", "apps/nativeish/x.ts", "packages/gateway/src/index.ts", "packages/gateway/src/licensing.ts"]) {
    assert.equal(isPublicExportPath(path), true, path);
  }
});

test("public path policy exports application tests except the reviewed private-only ones", () => {
  // Review F15 (2026-10-14): every app and package test is public unless it cannot pass outside
  // the private environment; scripts/public-test-exclusions.json names each one with its reason.
  // Only shrinks: a new private case goes to its own small file, or its fixture is made neutral.
  const exclusions = JSON.parse(readFileSync(new URL("../public-test-exclusions.json", import.meta.url), "utf8"));
  assert.ok(Object.keys(exclusions).length <= 43, "scripts/public-test-exclusions.json grew");
  assert.equal(isPublicExportPath("apps/api/tests/private-runtime.test.ts"), true);
  // Third-party licence texts ship with the code that carries them (Claude review 1.1.7 F5).
  assert.equal(isPublicExportPath("THIRD_PARTY_LICENSES/google-material-symbols.txt"), true);
  assert.equal(isPublicExportPath("packages/runtime/tests/store.test.ts"), true);
  assert.equal(isPublicExportPath("apps/api/tests/cli-runtimes-host.test.ts"), false);
  assert.equal(isPublicExportPath("apps/web/tests/public-deployment-config.test.ts"), false);
  assert.equal(isPublicExportPath("scripts/tests/private-ops.test.mjs"), false);
  // *-postgres tests ship: public CI pulls the compose file's PostgreSQL image, and without it they skip.
  assert.equal(isPublicExportPath("packages/db/tests/new-feature-repository-postgres.test.ts"), true);
  assert.equal(isPublicExportPath("packages/db/tests/task-titles-postgres.integration.test.ts"), true);
  assert.equal(isPublicExportPath("packages/gateway/tests/key-pools.test.ts"), true);
  assert.equal(isPublicExportPath("packages/gateway/tests/key-pools-hand-sync.test.ts"), false);
  assert.equal(isPublicExportPath("apps/api/tests/postgres-free.test.ts"), true);
  assert.equal(isPublicExportPath("apps/api/tests/constant-time-token.test.ts"), true);
  assert.equal(isPublicExportPath("apps/api/tests/route-rate-limits.test.ts"), true);
  assert.equal(isPublicExportPath("apps/api/tests/setup.test.ts"), true);
  assert.equal(isPublicExportPath("apps/api/tests/storage-warning.test.ts"), true);
  assert.equal(isPublicExportPath("apps/web/tests/clipboard-html.test.ts"), true);
  assert.equal(isPublicExportPath("apps/web/tests/setup-testing-library.ts"), true);
  assert.equal(isPublicExportPath("packages/runtime/tests/public-defaults.test.ts"), true);
  assert.equal(isPublicExportPath("packages/run-spaceapp/tests/cli.test.mjs"), true);
  assert.equal(isPublicExportPath("docs/legal/cli-distribution-policy.json"), true);
  assert.equal(isPublicExportPath("agent-skills/space-superpowers/SKILL.md"), true);
  // The operator's own host skills (tracked in the source since 2026-10-19, 3cd14bbd7f) never ship:
  // releases, deploys, VM syncs and devtest VMs exist only on the operator's hosts.
  for (const skill of ["space-clipboard-ops", "space-cli-open-resume", "space-live-ops", "space-release-ops", "space-room-cli-status",
    "space-sync-to-vm218", "spaceapp-devtest", "run-spaceapp-devtest", "spaceapp-setup-maintenance", "spaceapp-setup-release"]) {
    assert.equal(isPublicExportPath(`agent-skills/${skill}/SKILL.md`), false, skill);
  }
  assert.equal(isPublicExportPath("agent-skills/spaceapp-setup-release/references/1.0.35-reference-helpers.zip"), false);
  assert.equal(isPublicExportPath("agent-skills/space-progress/SKILL.md"), true);
  assert.equal(isPublicExportPath("SUPPORT.md"), true);
  for (const path of [
    ".trivyignore",
    ".gitleaks.toml",
    ".gitleaksignore",
    "scripts/container-image-size-budget.mjs",
    "scripts/release-version.mjs",
    "scripts/tests/portable-backup-restore.test.mjs",
    "scripts/tests/container-image-size-budget.test.mjs",
    "scripts/tests/public-compose-config.test.mjs",
    "scripts/tests/public-docker-distribution.test.mjs",
    "scripts/tests/public-export.test.mjs",
    "scripts/tests/public-package-metadata.test.mjs",
    "scripts/tests/public-release-readiness.test.mjs",
    "scripts/tests/public-suite.test.mjs",
    "scripts/tests/public-workflows.test.mjs",
    "scripts/tests/release-version.test.mjs",
    "scripts/tests/reset-owner-password.test.mjs",
    "scripts/tests/rotate-owner-setup-token.test.mjs"
  ]) {
    assert.equal(isPublicExportPath(path), true, `${path} must be exported`);
  }
});

test("every public-suite import survives the sanitized export allowlist", async () => {
  const suite = await readFile(
    join(repoRoot, "scripts", "tests", "public-suite.test.mjs"),
    "utf8"
  );
  const importedTests = [...suite.matchAll(/^import "\.\/([^"]+)";$/gm)]
    .map((match) => `scripts/tests/${match[1]}`);

  assert.ok(importedTests.length > 0);
  for (const path of importedTests) {
    assert.equal(isPublicExportPath(path), true, `${path} must be exported`);
  }
});

test("public export rejects unreviewed binary files and removes partial output", async () => {
  const sourceRoot = await mkdtemp(join(tmpdir(), "spaceapp-public-binary-source-"));
  const outputRoot = join(await mkdtemp(join(tmpdir(), "spaceapp-public-binary-output-")), "export");
  const path = "apps/api/src/unreviewed.bin";
  await mkdir(join(sourceRoot, "apps", "api", "src"), { recursive: true });
  await writeFile(join(sourceRoot, path), Buffer.from([0, 1, 2, 3]));

  await assert.rejects(
    () => createPublicExport({
      sourceRoot,
      outputRoot,
      trackedPaths: [path],
      sourceCommit: "0123456789abcdef0123456789abcdef01234567"
    }),
    /unreviewed binary/i
  );
  await assert.rejects(() => stat(outputRoot), /ENOENT/);
});

test("public export rejects case-insensitive collisions and removes partial output", async () => {
  const sourceRoot = await mkdtemp(join(tmpdir(), "spaceapp-public-collision-source-"));
  const outputRoot = join(await mkdtemp(join(tmpdir(), "spaceapp-public-collision-output-")), "export");
  const first = "apps/api/src/Collision.ts";
  const second = "apps/api/src/collision.ts";
  await mkdir(join(sourceRoot, "apps", "api", "src"), { recursive: true });
  await writeFile(join(sourceRoot, first), "export const first = true;\n");
  await writeFile(join(sourceRoot, second), "export const second = true;\n");

  await assert.rejects(
    () => createPublicExport({
      sourceRoot,
      outputRoot,
      trackedPaths: [first, second],
      sourceCommit: "0123456789abcdef0123456789abcdef01234567"
    }),
    /path collision/i
  );
  await assert.rejects(() => stat(outputRoot), /ENOENT/);
});

test("public export binds worktree bytes to the declared Git object", async () => {
  const sourceRoot = await mkdtemp(join(tmpdir(), "spaceapp-public-object-source-"));
  const outputRoot = join(await mkdtemp(join(tmpdir(), "spaceapp-public-object-output-")), "export");
  await writeFile(join(sourceRoot, "README.md"), "# changed after HEAD\n");

  await assert.rejects(
    () => createPublicExport({
      sourceRoot,
      outputRoot,
      trackedPaths: ["README.md"],
      sourceCommit: "0123456789abcdef0123456789abcdef01234567",
      trackedMetadata: new Map([
        ["README.md", {
          mode: "100644",
          objectId: "0123456789abcdef0123456789abcdef01234567"
        }]
      ])
    }),
    /does not match/i
  );
  await assert.rejects(() => stat(outputRoot), /ENOENT/);
});

test("public overlay preserves dynamic model discovery and removes anonymous owner login", () => {
  assert.equal(applyPublicOverlay("apps/api/src/cli-runtime-descriptors.ts", 'defaultModelId: "big-pickle"'), 'defaultModelId: null');
  const bootstrap='before\n    if (!user && !request.cookies["space_logged_out"]) { user = owner; }\n    if (user && store.getControlActor) after';
  const publicAuth=applyPublicOverlay("apps/api/src/app.ts", bootstrap);
  assert.doesNotMatch(publicAuth, /user = owner/);
  assert.match(publicAuth, /if \(user && store.getControlActor\)/);
  assert.throws(() => applyPublicOverlay("apps/api/src/app.ts", bootstrap.split('    if (user &&')[0]), /Review changed auth/);
});

test('public overlay replaces embedded Antigravity OAuth clients with owner environment settings', () => {
  const source=['export const ANTIGRAVITY_CLIENT_ID = "embedded-client";','export const ANTIGRAVITY_CLIENT_SECRET = "embedded-secret";'].join('\n');
  for(const path of ['apps/api/src/antigravity-usage-services.ts','packages/gateway/src/providers/antigravity/oauth.ts']){
   const result=applyPublicOverlay(path,source);
   assert.ok(result.includes('process.env.ANTIGRAVITY_CLIENT_ID ?? ""'),path);
   assert.ok(result.includes('process.env.ANTIGRAVITY_CLIENT_SECRET ?? ""'),path);
   assert.ok(!result.includes('embedded-'),path);
  }
});

test('public audit rejects Google OAuth clients before publication', async () => {
  const root=await mkdtemp(join(tmpdir(),'spaceapp-oauth-audit-'));
  await writeFile(join(root,'unsafe.ts'),['123456789012-syntheticclient123456.apps.', 'googleusercontent.com ', 'GO', 'CSPX-syntheticSecret0123456789'].join(''));
  const findings=(await auditPublicTree(root)).findings.map(x=>x.rule);
  assert.ok(findings.includes('google-oauth-client-id'));
  assert.ok(findings.includes('google-oauth-client-secret'));
});

async function writeSourceTree(files) {
  const sourceRoot = await mkdtemp(join(tmpdir(), "spaceapp-public-scripts-source-"));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(sourceRoot, ...path.split("/").slice(0, -1)), { recursive: true });
    await writeFile(join(sourceRoot, ...path.split("/")), typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`);
  }
  return { sourceRoot, trackedPaths: Object.keys(files) };
}

// Files the public repository maintains itself; root scripts may name them.
const publicRepositoryFiles = ["scripts/public-export.mjs", "scripts/tests/public-suite.test.mjs"];
const fileReferences = (command) => [...command.matchAll(/(?:^|\s)((?:scripts|deploy|docs|demos|starter-memory)\/[^\s"'&|;<>()]+)/g)].map((match) => match[1]);

test("every file named by the exported package.json scripts exists in the export file list", async () => {
  const { sourceRoot, trackedPaths } = await writeSourceTree({
    "package.json": {
      name: "space",
      private: true,
      scripts: {
        check: "npm run test:architecture && npm run build -w @space/contracts && npm run check -w @space/api",
        test: "npm run test:architecture && npm run test:deploy && npm run build -w @space/contracts && npm run test -w @space/contracts",
        "test:architecture": "node --test scripts/tests/domain-boundaries.test.mjs && node scripts/domain-boundaries.mjs",
        "test:deploy": "node --test scripts/tests/private-ops.test.mjs scripts/tests/contributor-smoke.test.mjs",
        "test:public": "node --test scripts/tests/public-suite.test.mjs && npm test -w @space/api -- setup.test.ts && npm test -w run-spaceapp",
        "public:export:verify": "node scripts/public-export.mjs --verify",
        "live:verify": "node scripts/private-live-guard.mjs --require-live-main",
        ops: "npm run live:verify && npm run hygiene:preflight",
        "hygiene:preflight": "node scripts/space-hygiene-check.mjs --preflight"
      }
    },
    "apps/api/package.json": { name: "@space/api" },
    "packages/contracts/package.json": { name: "@space/contracts" },
    "scripts/domain-boundaries.mjs": "export {};\n",
    "scripts/tests/domain-boundaries.test.mjs": "export {};\n",
    "scripts/tests/contributor-smoke.test.mjs": "export {};\n",
    "scripts/tests/private-ops.test.mjs": "export {};\n",
    "scripts/private-live-guard.mjs": "export {};\n",
    "scripts/space-hygiene-check.mjs": "export {};\n"
  });
  const outputRoot = join(await mkdtemp(join(tmpdir(), "spaceapp-public-scripts-output-")), "export");

  const result = await createPublicExport({
    sourceRoot,
    outputRoot,
    trackedPaths,
    sourceCommit: "0123456789abcdef0123456789abcdef01234567"
  });
  const { scripts } = JSON.parse(await readFile(join(outputRoot, "package.json"), "utf8"));
  const exported = new Set([...result.manifest.files.map((file) => file.path), ...publicRepositoryFiles]);

  const missing = Object.entries(scripts).flatMap(([name, command]) =>
    fileReferences(command).filter((path) => !exported.has(path)).map((path) => `${name}: ${path}`));
  assert.deepEqual(missing, []);
  // The public tree carries only the public tests, so npm test runs that suite.
  assert.equal(scripts.test, "npm run test:public");
  assert.equal(scripts["test:deploy"], "node --test scripts/tests/contributor-smoke.test.mjs");
  assert.equal(scripts.check, "npm run test:architecture && npm run build -w @space/contracts && npm run check -w @space/api");
  assert.equal(scripts["live:verify"], undefined);
  assert.equal(scripts.ops, "npm run hygiene:preflight");
  assert.equal(scripts["public:export:verify"], "node scripts/public-export.mjs --verify");
});

test("public package scripts keep node --test flags and drop steps of removed scripts", () => {
  const { text, dropped } = publicRootPackage(JSON.stringify({ scripts: {
    unit: "node --test --test-concurrency=1 scripts/tests/a.test.mjs scripts/tests/private.test.mjs",
    private: "node scripts/private.mjs",
    chain: "npm run private && npm run unit"
  } }), { hasFile: (path) => !path.includes("private"), hasWorkspace: () => true });
  assert.deepEqual(JSON.parse(text).scripts, {
    unit: "node --test --test-concurrency=1 scripts/tests/a.test.mjs",
    chain: "npm run unit"
  });
  assert.deepEqual(dropped, ["private"]);
});

test("public export ships scripts/lint-tools and keeps the root lint script that names it (EXT-C-F15)", async () => {
  const lint = "npm --prefix scripts/lint-tools ci --ignore-scripts && eslint --max-warnings=10 apps packages scripts";
  const { sourceRoot, trackedPaths } = await writeSourceTree({
    "package.json": { name: "space", private: true, scripts: { lint } },
    "scripts/lint-tools/package.json": { name: "space-lint-tools", private: true },
    "scripts/lint-tools/eslint.mjs": "export { default } from \"typescript-eslint\";\n"
  });
  const outputRoot = join(await mkdtemp(join(tmpdir(), "spaceapp-public-lint-output-")), "export");

  const result = await createPublicExport({ sourceRoot, outputRoot, trackedPaths, sourceCommit: "0123456789abcdef0123456789abcdef01234567" });
  const paths = result.manifest.files.map((file) => file.path);
  assert.ok(paths.includes("scripts/lint-tools/package.json"));
  assert.ok(paths.includes("scripts/lint-tools/eslint.mjs"));
  assert.equal(JSON.parse(await readFile(join(outputRoot, "package.json"), "utf8")).scripts.lint, lint);
});

test("public export fails instead of shipping a script for a workspace the public tree lacks", async () => {
  const { sourceRoot, trackedPaths } = await writeSourceTree({
    "package.json": { name: "space", scripts: { build: "npm run build -w @space/desktop" } },
    "apps/desktop/package.json": { name: "@space/desktop" }
  });
  const outputRoot = join(await mkdtemp(join(tmpdir(), "spaceapp-public-workspace-output-")), "export");

  await assert.rejects(
    () => createPublicExport({ sourceRoot, outputRoot, trackedPaths, sourceCommit: "0123456789abcdef0123456789abcdef01234567" }),
    /missing workspace @space\/desktop/
  );
  await assert.rejects(() => stat(outputRoot), /ENOENT/);
});

test("public export fails when CONTRIBUTING sends contributors to a script or file the public tree lacks", async () => {
  const { sourceRoot, trackedPaths } = await writeSourceTree({
    "package.json": { name: "space", scripts: { "smoke:offline": "node scripts/private-smoke.mjs", check: "node scripts/space-hygiene-check.mjs" } },
    "scripts/private-smoke.mjs": "export {};\n",
    "scripts/space-hygiene-check.mjs": "export {};\n",
    "CONTRIBUTING.md": "# Contributing\n\n```sh\nELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci\nnpm run check\nnpm run smoke:offline\n```\n"
  });
  const outputRoot = join(await mkdtemp(join(tmpdir(), "spaceapp-public-guide-output-")), "export");

  await assert.rejects(
    () => createPublicExport({ sourceRoot, outputRoot, trackedPaths, sourceCommit: "0123456789abcdef0123456789abcdef01234567" }),
    /CONTRIBUTING[\s\S]*npm run smoke:offline/
  );
  await assert.rejects(() => stat(outputRoot), /ENOENT/);
  assert.deepEqual(
    contributorGuideProblems("See [quality](docs/quality/README.md) and [reference](docs/configuration-reference.md).\n", {}, (path) => path === "docs/configuration-reference.md"),
    ["CONTRIBUTING.md links to missing file: docs/quality/README.md"]
  );
});

test("the documented contributor path is exported", () => {
  for (const path of [
    "scripts/contributor-smoke.mjs",
    "scripts/fixtures/offline-cli.mjs",
    "scripts/tests/contributor-smoke.test.mjs",
    "scripts/domain-boundaries.mjs",
    "scripts/tests/domain-boundaries.test.mjs",
    "docs/quality/domain-boundaries.json",
    "docs/configuration-reference.md",
    "eslint.config.mjs"
  ]) {
    assert.equal(isPublicExportPath(path), true, `${path} must be exported`);
  }
  // The quality evidence ships with the code it describes (review 2026-10-14).
  assert.equal(isPublicExportPath("docs/quality/README.md"), true);
  assert.equal(isPublicExportPath("docs/architecture.md"), true);
  assert.equal(isPublicExportPath("docs/internal-notes.md"), false);
  // The release workflow exports this repository itself and keeps its security model.
  assert.equal(isPublicExportPath("docs/security-model.md"), true);
});

test("a sync from the private source never replaces public-repository maintained files", async () => {
  const { sourceRoot, trackedPaths } = await writeSourceTree({
    "README.md": "# SpaceApp\n",
    "docs/security-model.md": "internal security model\n"
  });
  const fromPrivate = join(await mkdtemp(join(tmpdir(), "spaceapp-public-maintained-")), "export");
  const synced = await createPublicExport({ sourceRoot, outputRoot: fromPrivate, trackedPaths,
    sourceCommit: "0123456789abcdef0123456789abcdef01234567", publicRepositoryFiles: new Set(["docs/security-model.md"]) });
  assert.equal(synced.manifest.files.some((file) => file.path === "docs/security-model.md"), false);
  // The release workflow exports the public repository itself: the file stays.
  const fromPublic = join(await mkdtemp(join(tmpdir(), "spaceapp-public-maintained-")), "export");
  const released = await createPublicExport({ sourceRoot, outputRoot: fromPublic, trackedPaths,
    sourceCommit: "0123456789abcdef0123456789abcdef01234567" });
  assert.equal(released.manifest.files.some((file) => file.path === "docs/security-model.md"), true);
});

test("README links to files outside the public tree become their link text", () => {
  const readme = [
    "See [state ownership](docs/quality/state-ownership.md) and the",
    "[trust boundaries in the\narchitecture](docs/architecture.md#trust-boundaries).",
    "Read [CONTRIBUTING](CONTRIBUTING.md), the [guide](./docs/getting-started.md#install),",
    "[the site](https://spaceapp.example/docs/architecture.md), [top](#top) and the [skills](agent-skills/).",
    "![diagram](docs/images/internal.png)"
  ].join("\n");
  const has = (path) => ["CONTRIBUTING.md", "docs/getting-started.md", "agent-skills"].includes(path);
  assert.equal(unlinkMissingTargets("README.md", readme, has), [
    "See state ownership and the",
    "trust boundaries in the\narchitecture.",
    "Read [CONTRIBUTING](CONTRIBUTING.md), the [guide](./docs/getting-started.md#install),",
    "[the site](https://spaceapp.example/docs/architecture.md), [top](#top) and the [skills](agent-skills/).",
    "diagram"
  ].join("\n"));
  assert.deepEqual(documentLinkProblems("README.md", '<a href="LICENSE">x</a> [a](docs/architecture.md)', (path) => path === "LICENSE"),
    ["README.md links to missing file: docs/architecture.md"]);
});

test("the exported README never links to internal documents and the export checks it", async () => {
  const { sourceRoot, trackedPaths } = await writeSourceTree({
    "README.md": "# SpaceApp\n\nSee the [architecture](docs/architecture.md#trust-boundaries), the\n[notes](docs/internal-notes.md), the [security model](docs/security-model.md) and [CONTRIBUTING](CONTRIBUTING.md).\n",
    "CONTRIBUTING.md": "# Contributing\n\nSee the [README](README.md).\n",
    "docs/architecture.md": "See the [failure matrix](quality/failure-matrix.md).\n",
    "docs/internal-notes.md": "internal\n"
  });
  const outputRoot = join(await mkdtemp(join(tmpdir(), "spaceapp-public-readme-output-")), "export");

  const result = await createPublicExport({
    sourceRoot,
    outputRoot,
    trackedPaths,
    sourceCommit: "0123456789abcdef0123456789abcdef01234567",
    // docs/security-model.md is owned by the public repository.
    publicRepositoryFiles: new Set(["docs/security-model.md", "packages/run-spaceapp/package.json"])
  });

  const readme = await readFile(join(outputRoot, "README.md"), "utf8");
  assert.equal(readme, "# SpaceApp\n\nSee the [architecture](docs/architecture.md#trust-boundaries), the\nnotes, the [security model](docs/security-model.md) and [CONTRIBUTING](CONTRIBUTING.md).\n");
  const exported = new Set(result.manifest.files.map((file) => file.path));
  assert.equal(exported.has("docs/architecture.md"), true);
  assert.equal(exported.has("docs/internal-notes.md"), false);
  // Exported documents keep the text of links to files that are not exported.
  assert.equal(await readFile(join(outputRoot, "docs/architecture.md"), "utf8"), "See the failure matrix.\n");
  assert.deepEqual(documentLinkProblems("README.md", readme,
    (path) => exported.has(path) || path === "docs/security-model.md"), []);
});

test("the export fails when README or CONTRIBUTING still links to a missing file", async () => {
  for (const [file, text] of [
    ["README.md", '# SpaceApp\n\n<a href="docs/quality/README.md">quality</a>\n'],
    ["CONTRIBUTING.md", "# Contributing\n\nResults: [quality](docs/quality/README.md).\n"]
  ]) {
    const { sourceRoot, trackedPaths } = await writeSourceTree({ [file]: text });
    const outputRoot = join(await mkdtemp(join(tmpdir(), "spaceapp-public-links-output-")), "export");
    await assert.rejects(
      () => createPublicExport({ sourceRoot, outputRoot, trackedPaths, sourceCommit: "0123456789abcdef0123456789abcdef01234567", publicRepositoryFiles: new Set() }),
      new RegExp(`${file.replace(".", "\\.")} links to missing file: docs/quality/README\\.md`)
    );
    await assert.rejects(() => stat(outputRoot), /ENOENT/);
  }
});

// Needs a Git checkout; the release workflow runs the suite in an exported tree without .git.
test("public-repository files are tracked files the previous export did not ship", { skip: !existsSync(join(repoRoot, ".git")) }, async () => {
  const owned = await publicRepositoryOwnedFiles(repoRoot);
  const manifest = JSON.parse(await readFile(join(repoRoot, "PUBLIC_EXPORT_MANIFEST.json"), "utf8"));
  assert.ok(owned.has("packages/run-spaceapp/package.json"));
  assert.ok(owned.has("scripts/public-export.mjs"));
  for (const file of manifest.files) assert.equal(owned.has(file.path), false, file.path);
});

test("public code names no lab host (1.1.7 review snapshot: lab VM names in public-owned comments)", async () => {
  const { readdir } = await import("node:fs/promises");
  const root = resolve(import.meta.dirname, "..", "..");
  const offenders = [];
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (["node_modules", "dist", ".git"].includes(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (/\.(?:[cm]?[jt]sx?|sh|ya?ml|json)$/.test(entry.name) && /\bVM ?2\d\d\b/.test(await readFile(path, "utf8"))) {
        offenders.push(path.slice(root.length + 1));
      }
    }
  };
  for (const dir of ["deploy", "scripts", "packages", "apps", ".github"]) if (existsSync(join(root, dir))) await walk(join(root, dir));
  assert.deepEqual(offenders, []);
});

test("1.2.0 c4 public suite gaps: the worker preload ships, private imports and the launcher stay out, renamed alert keys follow their line", () => {
  for (const path of ["scripts/test-support/worktree-source-loader.mjs", "scripts/test-support/worktree-source-hooks.mjs"]) assert.equal(isPublicExportPath(path), true, path);
  assert.equal(sanitizePublicText(`"alert: vmn plesk" ${["VM", "100"].join("")} Plesk`), '"alert: public-host plesk" public-host Plesk');
  assert.equal(sanitizePublicText("rfc822msgid%3Amc.x.send.b%40oll4.com&x"), "rfc822msgid%3Amc.x.send.b%40example.invalid&x");
  const credits = applyPublicOverlay("apps/api/tests/nous-reset-credits.test.ts", [
    'import { codexResetKey as scriptKey, codexResetView } from "../../../scripts/space-admin-action.mjs";',
    "    expect(codexResetKey(a, b)).toBe(key);", "    expect(scriptKey(a, b)).toBe(key);", "    expect(codexResetView(used, now)).toMatchObject({});", ""].join("\n"));
  assert.equal(credits, "    expect(codexResetKey(a, b)).toBe(key);\n");
  assert.match(applyPublicOverlay("apps/worker/tests/support/child-process-env-scan.mjs",
    '.concat(readdirSync(resolve(root, "packages")).map((pkg) => `packages/${pkg}/src`));'), /\.filter\(\(pkg\) => pkg !== "run-spaceapp"\)\.map\(/);
});

test("1.2.0 c9: every repository script a workspace's npm scripts run is exported", async () => {
  const root = resolve(import.meta.dirname, "../..");
  const manifests = ["package.json", ...["apps", "packages"].flatMap((dir) => readdirSync(join(root, dir)).map((name) => `${dir}/${name}/package.json`))];
  const missing = [];
  for (const manifest of manifests.filter((path) => existsSync(join(root, path)))) {
    const commands = Object.values(JSON.parse(await readFile(join(root, manifest), "utf8")).scripts ?? {}).join("\n");
    for (const [ref] of commands.matchAll(/(?:\.\.\/)*scripts\/[\w./-]+\.mjs/g)) {
      const path = relative(root, resolve(root, manifest, "..", ref));
      if (path.startsWith("scripts/") && !isPublicExportPath(path)) missing.push(`${manifest}: ${path}`);
    }
  }
  assert.deepEqual(missing, []);
});

// 1.2.0 (operator 5/11, plan clipboard:NtXOwLkXVN1x): the export dropped space-progress, space-task and the Design, Video,
// App Studio, media capture and copilot scripts that shipped code runs or tells panes to run.
test("1.2.0: every script agent-bootstrap.ts tells panes to run, and every script the API and worker load, is exported with what it imports", () => {
  const root = resolve(import.meta.dirname, "../..");
  const scripts = runtimeScripts(root);
  assert.ok(scripts.includes("scripts/space-progress.mjs") && scripts.includes("scripts/space-design-render.mjs"), "the scan found the known scripts");
  // Each data folder's own file, and every file the tree holds under it.
  const data = [...runtimeScriptData].flatMap(([dir, file]) => [`${dir}/${file}`, ...(existsSync(join(root, dir))
    ? readdirSync(join(root, dir), { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
      .map((entry) => relative(root, join(entry.parentPath, entry.name)))
    : [])]);
  assert.deepEqual([...scripts, ...data].filter((path) => !isPublicExportPath(path)), []);
});

test("1.3.0 rc5: the lint suppressions drop files the export leaves out and carry the public-owned launcher's cases", () => {
  const source = JSON.stringify({ "apps/desktop/src/main/x.ts": { "space/no-text-heuristics": { count: 1 } },
    "apps/api/src/a.ts": { "space/no-text-heuristics": { count: 2 } } });
  const out = JSON.parse(applyPublicOverlay("eslint-suppressions.json", source));
  assert.equal(out["apps/desktop/src/main/x.ts"], undefined);
  assert.deepEqual(out["apps/api/src/a.ts"], { "space/no-text-heuristics": { count: 2 } });
  assert.equal(out["packages/run-spaceapp/src/prerequisites.mjs"]["space/no-text-heuristics"].count, 6);
  assert.deepEqual(Object.keys(out), Object.keys(out).sort());
  assert.ok(isPublicExportPath("eslint-suppressions.json") && isPublicExportPath("scripts/lint-rules/no-text-heuristics.mjs"));
});
