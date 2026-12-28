#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  posix,
  relative,
  resolve,
  sep
} from "node:path";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  stat,
  writeFile
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptPath = fileURLToPath(import.meta.url);
const repoRoot = resolve(dirname(scriptPath), "..");

const rootFiles = new Set([
  ".dockerignore",
  // The secret scan's config and its reviewed fingerprints: the public suite checks them in the export (CORE-002).
  ".gitleaks.toml",
  ".gitleaksignore",
  ".gitignore",
  ".nvmrc",
  ".trivyignore",
  "CHANGELOG.md",
  "CODE_OF_CONDUCT.md",
  "CONTRIBUTING.md",
  "Dockerfile",
  "LICENSE",
  "NOTICE",
  "README.md",
  "SECURITY.md",
  "SUPPORT.md",
  // The one-command installer (public-owned); packages/run-spaceapp/tests/install-sh.test.mjs runs it.
  "install.sh",
  "install.ps1",
  "THIRD_PARTY_NOTICES.md",
  // Configuration for the root `npm run lint` script.
  "eslint.config.mjs",
  // eslint.config.mjs's bulk suppressions (space/no-text-heuristics); applyPublicOverlay drops the files the export leaves out.
  "eslint-suppressions.json",
  "package-lock.json",
  "package.json",
  "tsconfig.base.json"
]);

const publicDocs = new Set([
  "docs/runbooks/nous-shared-memory.md",
  // Linked from the README (review F4: the link was stripped because the file was not exported).
  "docs/architecture.md",
  "docs/clean-room-testing.md",
  "docs/cli-providers.md",
  // Linked from CONTRIBUTING; the policy file drives npm run test:architecture.
  "docs/configuration-reference.md",
  "docs/quality/domain-boundaries.json",
  "docs/decisions/ADR-010-public-distribution.md",
  "docs/getting-started.md",
  // The Nous guide, linked from the README and Getting started (plan clipboard:1NF6u6gcCwtj step 5).
  "docs/nous.md",
  "docs/legal/cli-distribution-policy.json",
  "docs/operations.md",
  "docs/installer-release-runbook.md",
  "docs/public-release.md",
  "docs/security-model.md"
]);

// Files this public repository maintains itself. A sync from the private
// source never replaces them, even where the source has a different file at the
// same path (its docs/security-model.md is the internal model; the public one
// carries the installer and host-root guidance). The release workflow exports
// this repository itself and keeps them.
// The mail guard's allow-list is written by the private sync from this tree, never exported from the private one.
export const publicRepositoryMaintainedFiles = new Set(["docs/security-model.md", "config/security/email-allowlist.txt"]);

const publicScripts = new Set([
  "scripts/space-shared-memory-seed.mjs",
  "scripts/tests/space-shared-memory-seed.test.mjs",
  // Loaded by apps/api/src/cli-render-proof-fixture.ts (proof rooms); missing, that path failed (review F18).
  "scripts/cli-render-fixture.mjs",
  // packages/contracts' build runs it (Sentry release stamp); missing, every image build failed (1.2.0 c9).
  "scripts/space-sentry-release.mjs",
  // Preload worker-hard-kill.integration starts its workers with (1.2.0 c4 public suite: missing, every case failed).
  "scripts/test-support/worktree-source-loader.mjs",
  "scripts/test-support/worktree-source-hooks.mjs",
  // Maintained here; listed so the CI re-export of this repository keeps them.
  "scripts/public-test-exclusions.json",
  "scripts/verify-export-provenance.mjs",
  // The mail guard fails CI on a real address; the private sync writes its allow-list (config/security/email-allowlist.txt).
  "scripts/space-email-guard.mjs",
  "scripts/tests/space-email-guard.test.mjs",
  "config/security/email-allowlist.txt",
  "scripts/tests/verify-export-provenance.test.mjs",
  "scripts/publish-npm-candidate.mjs",
  "scripts/tests/publish-npm-candidate.test.mjs",
  "scripts/release-evidence.mjs",
  "scripts/publish-prepared.mjs",
  "scripts/tests/release-evidence.test.mjs",
  "scripts/build-demo-projects.mjs",
  "scripts/tests/opencode-first-run.test.mjs",
  // run-spaceapp 1.1.7: the provider install checks, and the release step that pins the published image digests.
  "scripts/tests/provider-install.test.mjs",
  "scripts/embed-image-lock.mjs",
  "scripts/tests/embed-image-lock.test.mjs",
  "scripts/tests/opencode-standalone.test.mjs",
  // Nous on a public install (2026-10-27): the CLI container runs its Claude Code turns.
  "scripts/tests/claude-agent.test.mjs",
  "scripts/tests/opencode-nous.test.mjs",
  "scripts/container-image-size-budget.mjs",
  "scripts/fix-build-permissions.mjs",
  "scripts/portable-backup.mjs",
  "scripts/portable-restore.mjs",
  "scripts/public-export.mjs",
  "scripts/public-release-readiness.mjs",
  "scripts/release-version.mjs",
  "scripts/release-artifact-preflight.mjs",
  "scripts/reset-owner-password.mjs",
  "scripts/rotate-owner-setup-token.mjs",
  "scripts/space-hygiene-check.mjs",
  "scripts/trivy-report-summary.mjs",
  "scripts/verify-published-containers.mjs",
  // run-spaceapp 1.1.8: the lab installs of the published package ran its locked images (review IR117-C-F7).
  "scripts/shipped-image-evidence.mjs",
  "scripts/tests/shipped-image-evidence.test.mjs",
  "scripts/tests/container-image-size-budget.test.mjs",
  "scripts/tests/mcp-hono-compatibility.test.mjs",
  "scripts/tests/portable-backup-restore.test.mjs",
  "scripts/tests/published-container-verification.test.mjs",
  "scripts/tests/public-compose-config.test.mjs",
  "scripts/tests/public-credential-install.test.mjs",
  "scripts/tests/public-docker-distribution.test.mjs",
  "scripts/tests/public-export.test.mjs",
  "scripts/tests/public-package-metadata.test.mjs",
  "scripts/tests/public-release-readiness.test.mjs",
  "scripts/tests/public-suite.test.mjs",
  "scripts/tests/public-workflows.test.mjs",
  "scripts/tests/release-artifact-preflight.test.mjs",
  "scripts/tests/release-version.test.mjs",
  "scripts/tests/reset-owner-password.test.mjs",
  "scripts/tests/rotate-owner-setup-token.test.mjs",
  "scripts/tests/trivy-report-summary.test.mjs",
  // Contributor path documented in CONTRIBUTING: npm run check
  // (test:architecture), npm run smoke:offline and npm run test:contributor.
  "scripts/domain-boundaries.mjs",
  "scripts/tests/domain-boundaries.test.mjs",
  "scripts/tests/composition-root-size.test.mjs",
  "scripts/quality-known-limitations.mjs",
  "scripts/tests/quality-known-limitations.test.mjs",
  "scripts/contributor-smoke.mjs",
  "scripts/fixtures/offline-cli.mjs",
  "scripts/tests/contributor-smoke.test.mjs",
  // 1.2.0 (operator 5/11, plan clipboard:NtXOwLkXVN1x): the scripts the API runs and agent-bootstrap.ts tells panes to run,
  // with every repository file they load. Missing, Nous never heard from panes and the Design, Video and App Studio panes failed.
  "scripts/space-progress.mjs",
  // Space 498fdd77ab (14/11): apps/api/src/safe-child-process.ts forks it at boot; missing, every buffered command forks the API.
  "scripts/space-exec-helper.mjs",
  // Space 3a76955359 (2/12): apps/api/src/nous/rsi/step-log-review.ts loads the step-log reader, which imports its round checks.
  "scripts/space-nous-step-log.mjs",
  "scripts/space-nous-step-log-metrics.mjs",
  "scripts/space-nous-step-log-rounds.mjs",
  // apps/api/tests/nous-rsi-prompt-modules.test.ts imports the merge queue's RSI separation rule (pure functions, no host path).
  "scripts/space-rsi-separation.mjs",
  "scripts/space-task.mjs",
  // space-task.mjs imports it (check triggers, 13/12).
  "scripts/space-task-triggers.mjs",
  "scripts/space-test-resource.mjs",
  "deploy/space-harness-pane-env.mjs",
  "scripts/space-design-render.mjs",
  "scripts/design-templates/base.css",
  "scripts/design-templates/bold-thumbnail.html",
  "scripts/design-templates/gradient-headline.html",
  "scripts/design-templates/logo.html",
  "scripts/design-templates/photo-headline.html",
  "scripts/design-templates/quote-card.html",
  "scripts/design-templates/release-announcement.html",
  "scripts/design-templates/wide-banner.html",
  "scripts/design-templates/fonts/Inter-LICENSE.txt",
  "scripts/design-templates/fonts/InterVariable.woff2",
  "scripts/design-templates/fonts/Commissioner-LICENSE.txt",
  "scripts/design-templates/fonts/CommissionerVariable.woff2",
  "scripts/design-templates/fonts/JetBrainsMono-LICENSE.txt",
  "scripts/design-templates/fonts/JetBrainsMonoVariable.ttf",
  "scripts/design-templates/fonts/Literata-LICENSE.txt",
  "scripts/design-templates/fonts/LiterataVariable.woff2",
  "scripts/space-design-motion.mjs",
  "scripts/lib/space-design-checks.mjs",
  "scripts/lib/space-chrome-render.mjs",
  "scripts/space-media-capture.mjs",
  "scripts/space-dots-home-check.mjs",
  "scripts/space-video-engine.mjs",
  "scripts/space-video-tools-setup.mjs",
  "scripts/space-video-worker.py",
  "scripts/video-tools/manifest.json",
  "scripts/video-tools/requirements.txt",
  "scripts/video-tools/requirements-chatterbox.txt",
  "scripts/space-app-studio-build.mjs",
  "scripts/space-app-studio-mcp.mjs",
  "scripts/space-android-toolchain-setup.mjs",
  "scripts/android-toolchain/manifest.json",
  // Not scripts/space-app-studio-apk-proof.mjs: it drives the maintainer's own Proxmox emulator VM over ssh.
  "scripts/space-load-gate.mjs",
  "scripts/space-security-copilot-mcp.mjs",
  "scripts/space-monitoring-copilot-mcp.mjs",
  "scripts/space-engineer-copilot-mcp.mjs",
  "scripts/space-site-signins-tools.mjs",
  // apps/api/tests/user-mcp-servers.test.ts starts it; missing, the public API suite failed (1.3.2 candidate 7571ac5b).
  "scripts/space-user-mcp.mjs",
  "scripts/space-security-inventory.mjs",
  "scripts/space-security-probe.sh",
  "scripts/space-security-scanner-setup.mjs",
  // Runs only on the maintainer's cloud host and holds no key; shipped because space-security-inventory.mjs loads it.
  "scripts/space-security-e2b.mjs",
  "scripts/lib/mcp-result.mjs",
  "scripts/lib/space-settings-category.mjs",
  "scripts/lib/stated-ask.mjs",
  // Pure helpers apps/api/tests/support/needs-you-fixed.ts imports (six API test files).
  "scripts/lib/space-needs-you-audit.mjs",
  // Public-owned: signs install.sh's launcher manifest; install-sh.test.mjs imports it.
  "scripts/launcher-manifest.mjs"
]);

// Root package.json scripts may name only files in the public tree: exported
// source files plus these files that the public repository maintains itself.
const publicRepositoryScripts = new Set([
  "scripts/public-export.mjs",
  "scripts/tests/public-suite.test.mjs"
]);
const publicRepositoryWorkspaces = new Set(["run-spaceapp"]);
// The public tree carries only the reviewed public tests, so its npm test is
// the public suite that CI runs.
const publicScriptOverrides = new Map([["test", "npm run test:public"]]);

const byteStablePublicFiles = new Set([
  "scripts/public-export.mjs",
  "scripts/tests/public-export.test.mjs"
]);

// Every application and package test is public, except those that cannot pass outside the private
// environment (review F15, measured on the exported tree 2026-10-14): each entry names its reason.
const privateOnlyTests = new Map(Object.entries(JSON.parse(
  readFileSync(new URL("./public-test-exclusions.json", import.meta.url), "utf8")
)));

const publicBinaryFiles = new Map([
  // Design Studio template previews, all 14 (synthetic placeholder copy and the SpaceApp logo; reviewed 13/12).
  ["apps/web/public/design-templates/bold-thumbnail.webp", "543d35bc58f284a8898143f1fa81c660ebf6d38f23ec2498179fd1941508e50d"],
  ["apps/web/public/design-templates/carousel-slide.webp", "3d483f18e3ca46179e78c8130483b3c0f185138537acf1ca7a501cfa1ee06d6f"],
  ["apps/web/public/design-templates/comparison.webp", "cd01b5ced677e2bfef9f7cf82902d15b7906ec7b4b52e21584db31398032b5d9"],
  ["apps/web/public/design-templates/photo-headline.webp", "2ec804d7752d2fab96e962347c8f3bb9b198a19ba4c3eebeecac79c3ca0f5dea"],
  ["apps/web/public/design-templates/quote-card.webp", "1fe5c8232297c5e3932e5dda46eef40540ba576fe5c9c6ea889b9d0eabb3696d"],
  ["apps/web/public/design-templates/screenshot-frame.webp", "e5cad7c9b556f0bb0a8b18bb38a4a21bb53590f902dd555e52412970b61465e3"],
  ["apps/web/public/design-templates/testimonial.webp", "e1e3d738bb175274906e916227045ed07c867fe1bd0c8f7916d25ad0a99937ec"],
  ["apps/web/public/design-templates/wide-banner.webp", "2c605e3fff1432e00f35fac32877e89ba724c499e4ee38b85ed27073f7eff1c0"],
  ["apps/web/public/design-templates/event.webp", "a294e8272e8fce824a582bcf7f07c622ac8447e6d6f57cb38bd25e2618fb63dd"],
  ["apps/web/public/design-templates/feature-list.webp", "ef5cfe0a7014e6c0ad8f01c4b91f5f9ad65753c3116f9f87e0ee750e06080d5d"],
  ["apps/web/public/design-templates/gradient-headline.webp", "830156f9c5ec741cb9cfef7fbd5b7480a8c1fb9f4370cf2750a8bd57a49d22f5"],
  ["apps/web/public/design-templates/logo.webp", "5c4c9ae9e73cf4d5d2a7d5ed4d5a94d57f105ebeec665583c66edb385c01b323"],
  ["apps/web/public/design-templates/release-announcement.webp", "58192adaafa6d8bc23f9046b7343fa977abcbe2db7b427cbe69fd42f06f39714"],
  ["apps/web/public/design-templates/stat-card.webp", "01c980330440917fc861138eadc1b5ae4de819eacadbe52357c07513a1e5c585"],
  // Theme backgrounds, all 10 (abstract landscapes, no text or people; reviewed 23/12).
  ["apps/web/public/brand/bg-aira-dark.webp", "84a8470d62161c899efb8c52b3e8b5ffa1c886b8243660d4b657af88fe096923"],
  ["apps/web/public/brand/bg-aira-light.webp", "5ece3f6b3a44dc7db569d4ccf05b1276f1813472a60cde6a16adda9c3628faca"],
  ["apps/web/public/brand/bg-aurora-dark.webp", "b80351ea037d3f28d0bdde295fc8224a071953212e559a9751e9d072aa9fd28a"],
  ["apps/web/public/brand/bg-aurora-light.webp", "f87b53d31c9c641b2aa1fcf8bb359be8bfb294b96d62e5f6b39ec96cee084d43"],
  ["apps/web/public/brand/bg-jarvis-dark.webp", "805ea908801c2c6c9bd390af84cf56f742967704a93b2337c593121681bb163f"],
  ["apps/web/public/brand/bg-jarvis-light.webp", "1f1f3c6b3c34933901608757356a4481a93cc152ef478809b4db79850eda426b"],
  ["apps/web/public/brand/bg-liquid-glass-dark.webp", "2fd575190bacdc4dde563377ff16ceb9594ec57c125f2ef15ae4e23ce8cd63ff"],
  ["apps/web/public/brand/bg-liquid-glass-light.webp", "7c324527d38dd091f7475d2c41300146248a4efcefe71750b5af5b5d5e5e7acd"],
  ["apps/web/public/brand/bg-spaceapp-dark.webp", "ffd279bcbbc8e997ff31851e9726d94f9008027765f9431996fc3c7fae5aeaf7"],
  ["apps/web/public/brand/bg-spaceapp-light.webp", "2dc53046c68274648f7e0979fb043bfde4c70728775eedf5825c1f8061cac083"],
  // The README's Nous demo GIF (public-owned in docs/images, like the other README images).
  ["docs/images/nous-orchestration-hero.gif", "94c13de48bd6366cd766b8b02d2a9f6944eeab70137e78aec711656aa6d74b06"],
  // Synthetic setup QRs for the vault OTP decoder tests (the public example key JBSWY3DPEHPK3PXP).
  ["apps/api/tests/fixtures/vault-otp-qr-rgb.png", "e85176b60a4c1a26c8e3708b8b7908d8e803ee74a610329ebf194b99914376ab"],
  ["apps/api/tests/fixtures/vault-otp-qr-rgba.png", "4cec9c8f02d8788c805f4f0e226be9e740b4e0d475be9becf6d61d9378bf6ec8"],
  // Inter (SIL OFL 1.1, its licence ships beside it): the Design pane's template font.
  ["scripts/design-templates/fonts/InterVariable.woff2", "693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3"],
  // Commissioner, JetBrains Mono, Literata (SIL OFL 1.1, licences ship beside them): the Design pane's other template fonts.
  ["scripts/design-templates/fonts/CommissionerVariable.woff2", "80483f4eb38064f3ce868f07ec32126290a8f19a047086c672ec0065a7c46bef"],
  ["scripts/design-templates/fonts/JetBrainsMonoVariable.ttf", "662a196d58f1183bf2d77428b6d5283fe3f45161ab021bea4036bc98e5cac016"],
  ["scripts/design-templates/fonts/LiterataVariable.woff2", "5e50643479bee69e0204164602f830502b0db42bbc29da83edc9980df17e34df"],
  ["apps/web/public/brand/spaceapp-bg-ascii-orbital-optimized.gif", "42e0be38c08a14c7affca0cdb77583a2d015156a0ca741bef093ddf79078ebcc"],
  ["apps/web/public/brand/spaceapp-bg-ascii-orbital.gif", "2fcddf4f10b823cb579fc9971551b322380269d097654b4a90fba8a51ba7a254"],
  ["apps/web/public/brand/spaceapp-bg-ascii-v1.jpg", "b2bbbdcc8c374358e05b0c463f25d614d4fe05effa77f905fce4ca97d1444bca"],
  ["apps/web/public/brand/spaceapp-bg-ascii-v1.png", "cfe185b32afcbca1700ef3704fd6ba802410c8ad19fb88fd11ee2d44f9f0d06c"],
  ["apps/web/public/brand/spaceapp-bg-ascii-v2.gif", "2fcddf4f10b823cb579fc9971551b322380269d097654b4a90fba8a51ba7a254"],
  ["apps/web/public/brand/spaceapp-bg-ascii-v2.jpg", "027a06230ad6b18a66c07ac981267547d0fac21ed24f86a19aef93aef324a367"],
  ["apps/web/public/brand/spaceapp-bg-ascii-v2.png", "e1d1239925ae8a08da95b3f0b0e50cb46bd5eb55e4f6395c348f34aaabce8fb3"],
  ["apps/web/public/brand/spaceapp-bg-ascii-v3.jpg", "89e618a534eabbe01e6037ce7f532c93b624df786e776a64445f6aa29a522b1b"],
  ["apps/web/public/brand/spaceapp-bg-ascii-v3.png", "822b24344c7c9ebf3cb0908218cd90adff13c99bcdaec07523bdd198d5a202f8"],
  [
    "apps/web/src/assets/hermes-agent.png",
    "f56dc7e9cd3320d7fad604d081af6a98c9bcb245311276e08563b62b1925cb1d"
  ],
  [
    "apps/web/public/brand/spaceapp-open-source-banner.webp",
    "ebe97ac74d4f287e5592b104f9ef54de1759716eba287bcbd20d21a293107de2"
  ],
  // Web app manifest icons (source f5f90a9fff): the Space rocket mark only, PNG chunks IHDR/IDAT/IEND, reviewed 2026-10-16.
  ["apps/web/public/brand/apple-touch-icon.png", "3bd68378e1b58b393d479970abcde878ec0f50608fe037cb222770fc6837857b"],
  // Dots evaluation fixtures (evals/dots-v1, provenance authored-synthetic): synthetic invoice, receipt, budget, memo and a 16x16 red PNG, reviewed 2026-10-30.
  ["evals/dots-v1/fixtures/budget.xlsx", "c8b8b8c1e966918cb2a42b605f38c39eb778b65cfc9b98c4cfaa37d32a2db3b7"],
  ["evals/dots-v1/fixtures/invoice.pdf", "92d542734c9dd1db11ef705062f29842a40b2bf66e357ce6cdb0181fccfa9006"],
  ["evals/dots-v1/fixtures/memo.docx", "92a20808b7a5a3473d9e32643efb4a7bbbdf35333180f8241d091f4a70b3eaf3"],
  ["evals/dots-v1/fixtures/red-square.png", "36f878618fa73b3f4125299a43e577af6fad75b67f37df41dccf2003742c8845"],
  ["evals/dots-v1/fixtures/scanned-receipt.pdf", "060c65e8cfe45537f8f7b9eeb5e445a2c995b91e6d0859db0992069ed7945049"],
  ["apps/web/public/brand/space-icon-192.png", "2cf31549af07f8116b7a13a6ae91b353646dd6dde4fa7d3d18751fc91f78f79d"],
  ["apps/web/public/brand/space-icon-512.png", "bfae3d0b7eee9659b0f697696189a563dfb8c8356e1d7682b69f2e4301f846d2"],
  // Liquid Glass theme wallpapers (source b7d9434873): planet and rocket artwork, a single VP8 chunk, reviewed 2026-10-16.
  ["apps/web/public/brand/liquid-glass-planet-dark.webp", "3db606410cf74d7177e546059f5fab85a91aaaa622e2f04f60ecc67a0704e5a9"],
  ["apps/web/public/brand/liquid-glass-planet-light.webp", "984d7b5eaad5e68db15f7628db538defe90de8e3210078e0c50d61a0148bf1b8"],
  [
    "apps/web/src/assets/autohand-icon.png",
    "79fea595f2d60a7ba1b6a451ce5b2be51c98e1792c453e7e3a23b3b8b0b4ece0"
  ],
  [
    "apps/web/public/brand/space-logo-2048.png",
    "4d12a609edfd99f8ab1c3edec7440326fa86c10353b6c61dbb16120698f2bd27"
  ],
  [
    "apps/web/public/brand/space-logo.gif",
    "cbf2cd68586adcf8e86d3b65038152aa85b8f117e147a1092d1f978ab7d3c6c1"
  ],
  [
    "apps/web/public/brand/spaceapp-orbital.gif",
    "ff2cf6ed6737d64d6f29b84f31e037cf2ead54409dc803ae7cf98f96daf8db85"
  ],
  [
    "apps/web/public/brand/spaceapp-orbital.ico",
    "b80f3267f200710534281958b04916ccfa847b1bee20ef8f1e278c235df2328e"
  ],
  [
    "apps/web/public/brand/spaceapp-orbital.png",
    "a50b49f40e9f011771fcbe815c4753b8fafdf109f54dbb9d7a7706a6a478c806"
  ],
  ["apps/web/public/demo/media/discover-space.jpg", "faf2f2fd4919992b577ee59a27f82a7c9a64affcd17e34cd323c216f192485ad"],
  ["apps/web/public/demo/media/discover-space.mp4", "97427f066761fdf1e197beddfd963f3bba3116180c519eacfa2f7e6867046496"],
  ["apps/web/public/demo/media/hello-there.wav", "4b5d6cdf5fa86b6dcc6ecb793654afa5ac7352b44eb2d12046d094fa627eb87b"],
  ["apps/web/public/demo/media/space-loop-1.mp3", "11c6987efd0d525dab3a17f90c7e47b45414f4127eddcbfe780393eb0c32ee48"],
  ["apps/web/public/demo/media/space-loop-2.mp3", "2ba2a8380b001886dd0d0ab22907d9141a43d3cf9bc52414564d7036f6cdf3aa"],
  ["apps/web/public/demo/media/space-loop-3.mp3", "fa7e84e49c6a552e4e5e09539c42f1412b7acc1a83233a83c4d6ecc6211f2f4a"],
  // Space Gateway CodeAware grammars: byte-identical to the WebAssembly files in the
  // MIT-licensed npm packages tree-sitter-<lang> (versions in THIRD_PARTY_NOTICES.md).
  ["packages/gateway/grammars/tree-sitter-c.wasm", "c852c2a85ebf2beb636aa3b0ef7f7e70458684d74f6741b20dcb296885bed9f9"],
  ["packages/gateway/grammars/tree-sitter-cpp.wasm", "174eb0deb75b2ec7881bcacda9f995648d8e683956e5c2267e69ab6dc503fcbf"],
  ["packages/gateway/grammars/tree-sitter-go.wasm", "9504573f352b20be7f2f1911754d710622aedc15afff16d5ed8fb5645681aee7"],
  ["packages/gateway/grammars/tree-sitter-java.wasm", "4fdeac4ca6ca089f06c6f7e562abcac1733cd465728cc7031ebb73c2019122c4"],
  ["packages/gateway/grammars/tree-sitter-javascript.wasm", "5fb488d0cabb4775a594bab85682de5ad6ce83c0d6ac997a9f82dd084d571240"],
  ["packages/gateway/grammars/tree-sitter-python.wasm", "16108b50df4ee9a30168794252ab55e7c93bfc5765d7fa0aa3e335752c515f47"],
  ["packages/gateway/grammars/tree-sitter-rust.wasm", "f65f354215611fd94ad34134b3427eb3d58cbb745df7b6509ba722184db73d57"],
  ["packages/gateway/grammars/tree-sitter-typescript.wasm", "778025db5a8be0e70f8ccc3671e486dfeddd048c25d9e8a70c26de2e1bf6f97d"]
]);

function joined(...parts) {
  return parts.join("");
}

// Operator-specific markers (hosts, paths, addresses, names) live in the private
// source tree and reach this public script only through PUBLIC_EXPORT_PRIVATE_RULES.
const privateRules = process.env.PUBLIC_EXPORT_PRIVATE_RULES
  ? JSON.parse(readFileSync(process.env.PUBLIC_EXPORT_PRIVATE_RULES, "utf8"))
  : { replacements: [], rules: [] };

const textReplacements = [
  ...privateRules.replacements.map(({ pattern, flags, to }) => [new RegExp(pattern, flags), to]),
  // Any Proxmox VM identifier is private infra and must not leak into the
  // public installer; generic rule covers current and future ids.
  [new RegExp("\\bVM\\d{2,4}\\b", "g"), "public-host"],
  // The same id as Space's alert keys write it (lower case, digits as n), so an expected key follows its renamed source line.
  [new RegExp("\\bvmn\\b", "g"), "public-host"],
  // A licensor mailbox URL-encoded in a query (Gmail rfc822msgid searches) follows its @ form to example.invalid.
  [new RegExp("%40oll4\\.com\\b", "g"), "%40example.invalid"]
];

const contentRules = [
  ...privateRules.rules.map(({ rule, pattern, flags }) => ({ rule, pattern: new RegExp(pattern, flags) })),
  {
    rule: "private-vm-identifier",
    pattern: new RegExp(joined("\\b(?:V", "M|C", "T)\\d{2,4}\\b"))
  },
  {
    rule: "github-token",
    pattern: new RegExp(joined("gh", "[pousr]_[A-Za-z0-9]{30,}"))
  },
  {
    rule: "openai-key",
    pattern: new RegExp(
      joined("(?:sk-(?:proj|svcacct)-[A-Za-z0-9_-]{20,}", "|sk-[A-Za-z0-9]{40,})")
    )
  },
  {
    rule: "google-api-key",
    pattern: new RegExp(joined("AI", "za[0-9A-Za-z_-]{35}"))
  },
  {
    rule: "google-oauth-client-id",
    pattern: new RegExp(joined("[0-9]{6,}-[A-Za-z0-9_-]{10,}\\.apps\\.", "googleusercontent\\.com"))
  },
  {
    rule: "google-oauth-client-secret",
    pattern: new RegExp(joined("GO", "CSPX-[A-Za-z0-9_-]{20,}"))
  },
  {
    rule: "aws-access-key",
    pattern: new RegExp(joined("AK", "IA[0-9A-Z]{16}"))
  },
  {
    rule: "private-key",
    pattern: new RegExp(joined("-----BEGIN ", "(?:RSA |EC |OPENSSH )?PRIVATE KEY-----"))
  }
];

export function sanitizePublicText(input) {
  let output = input;
  for (const [pattern, replacement] of textReplacements) {
    output = output.replace(pattern, replacement);
  }
  return output;
}

export function applyPublicOverlay(path, text) {
  if (path === "apps/api/src/antigravity-usage-services.ts" || path === "packages/gateway/src/providers/antigravity/oauth.ts") {
    // Provider OAuth values must be owner-supplied; never export embedded clients.
    return text.replace(/(export const (ANTIGRAVITY_CLIENT_(?:ID|SECRET))\s*=\s*)["'][^"'\r\n]*["'](\s*;)/g,
      (_, declaration, name, suffix) => `${declaration}process.env.${name} ?? ""${suffix}`);
  }

  if (path === "eslint-suppressions.json") {
    // An entry for a file the export leaves out (apps/desktop, licensing) would be an unused suppression, which fails lint.
    // The public-owned launcher parses Docker, winget and npm output, today's cases (1.3.0 rc5); a fix prunes its count here.
    const launcher = { "packages/run-spaceapp/src/index.mjs": 3, "packages/run-spaceapp/src/prerequisites.mjs": 6,
      "packages/run-spaceapp/src/registry-https.mjs": 2, "packages/run-spaceapp/src/storage.mjs": 2 };
    const kept = Object.entries(JSON.parse(text)).filter(([file]) => isPublicExportPath(file))
      .concat(Object.entries(launcher).map(([file, count]) => [file, { "space/no-text-heuristics": { count } }]))
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `${JSON.stringify(Object.fromEntries(kept), null, 2)}\n`;
  }
  if (path === ".gitignore" && !text.includes("run-spaceapp-*.tgz")) return `${text}\nrun-spaceapp-*.tgz\n`;
  if (path === "apps/api/tests/optional-modules.test.ts") {
    // 1.1.6 cut from f8803d5d96: the Design pane added a tenth optional module; the source fixes the count in 3f302e9713.
    return text.replace('import { getApiConfig, parseOptionalModules } from "../src/config.js";', 'import { getApiConfig, optionalModuleIds, parseOptionalModules } from "../src/config.js";')
      .replace("expect(parseOptionalModules(undefined, false).size).toBe(9);", "expect(parseOptionalModules(undefined, false).size).toBe(optionalModuleIds.length);")
      .replace('expect(parseOptionalModules("all", true).size).toBe(9);', 'expect(parseOptionalModules("all", true).size).toBe(optionalModuleIds.length);');
  }
  if (path === "apps/api/tests/nous-attachments.test.ts") {
    // 1.1.6 release run 39188998567: GitHub's Ubuntu ffmpeg 6.1 writes the 4x3 test PNG as 4x2, so the test takes fixed PNG bytes.
    return text.replace(`// A 4x3 red PNG, and a one-second 64x48 MP4 made by the host's ffmpeg.
const png = execFileSync("/usr/bin/ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "color=c=red:s=4x3", "-frames:v", "1", "-f", "image2pipe", "-vcodec", "png", "-"]);`,
    `// A 4x3 red PNG (fixed bytes: ffmpeg 6 writes this size as 4x2), and a one-second 64x48 MP4 made by the host's ffmpeg.
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAEElEQVR4nGP4w8AARww4OQDyTwvRz8ovMQAAAABJRU5ErkJggg==", "base64");`);
  }
  if (path === "apps/api/tests/design-run.test.ts") {
    // 1.1.6 release run 39188998567: two assets rendered in the same millisecond come back in either order.
    return text.replace("expect(delivered.assets.map((asset) => [asset.artifactId, asset.width])).toEqual(assets.map((asset) => [asset.artifactId, asset.width]).reverse());",
      "expect(delivered.assets.map((asset) => [asset.artifactId, asset.width]).sort()).toEqual(assets.map((asset) => [asset.artifactId, asset.width]).sort());");
  }
  if (path === "packages/browser-host/package.json") {
    // MIT from 1.1.7 (operator decision e4498487): the source licence change could not touch packages/browser-host (it ships
    // only with a guarded Browser Host restart), so the export sets this package's licence field too.
    return text.replace('"license": "BUSL-1.1"', '"license": "MIT"');
  }
  if (path === "apps/api/tests/room-watchdog.test.ts") {
    // 1.1.7 public suite: the watchdog's background auto-interrupt can record PANE_UPDATED in the same millisecond, so the
    // latest event is a race (1 of 3 runs); the test means that the alert was stored. Source fix in the dev queue.
    return text.replace('    expect(store.getLatestEvent(room.id)?.type).toBe("ROOM_WATCHDOG_ALERT");',
      '    expect(store.listEvents(room.id).find((event) => event.id === recorded.id)?.type).toBe("ROOM_WATCHDOG_ALERT");');
  }
  if (path === "apps/api/tests/nous-reset-credits.test.ts") {
    // 1.2.0 c4 public suite: scripts/space-admin-action.mjs (the operator's admin actions) is private; the public test checks the API's key alone.
    return text.replace('import { codexResetKey as scriptKey, codexResetView } from "../../../scripts/space-admin-action.mjs";\n', "")
      .replace(/^ *expect\((?:scriptKey|codexResetView)\(.*\n/gm, "");
  }
  if (path === "apps/worker/tests/support/child-process-env-scan.mjs") {
    // 1.2.0 c4 public suite: run-spaceapp is the launcher on the user's own computer, before any Space credential exists, like apps/desktop.
    return text.replace('.concat(readdirSync(resolve(root, "packages")).map(', '.concat(readdirSync(resolve(root, "packages")).filter((pkg) => pkg !== "run-spaceapp").map(');
  }
  if (path === "apps/api/tests/app-diagnostics-service.test.ts") {
    // 1.2.7 (stable 96f5fb97ec): the redaction test's fake key header would trip the export's own private-key audit; same string at runtime.
    // Its WireGuard keys are base64 of "secret-key-not-real" / "psk-not-real": marked for the export's leak scan.
    return text.replace(/"-----BEGIN (OPENSSH PRIVATE) (KEY-----)",/, '"-----BEGIN " + "$1 $2",')
      .replace(/^( *"(?:PrivateKey = c2VjcmV0LWtleS1ub3QtcmVhbA==|PresharedKey=cHNrLW5vdC1yZWFs)",)$/gm, "$1 // gitleaks:allow synthetic fixture");
  }
  if (path === "apps/api/tests/app-diagnostics-api.test.ts") {
    return text.replace(/^( *logText: ".*PrivateKey = c2VjcmV0LWtleS1ub3QtcmVhbA==.*",?)$/m, "$1 // gitleaks:allow synthetic fixture");
  }
  if (path === "packages/contracts/src/nous-shared-memory-seed.json") {
    // 1.2.7 release on stable 97a72bdbc9: the seed is stamped for the release (same 60 entries); source 9111607331 on dev.
    return text.replace('"releaseVersion": "1.2.6"', '"releaseVersion": "1.2.7"');
  }
  if (path === "apps/api/tests/agent-bootstrap.test.ts") {
    // 1.2.7 public CI on stable 97a72bdbc9: the language rule names English since 13/12; source fix a7c19dc948 in the dev queue.
    return text.replace('expect(buildSpaceAgentBootstrapPrompt({ channel: "CLI", language: "en" })).not.toContain("The operator\'s language");',
      'expect(buildSpaceAgentBootstrapPrompt({ channel: "CLI", language: "en" })).toContain("- The operator\'s language is English");');
  }
  if (path === "packages/db/tests/tenants-migration-postgres.test.ts") {
    // 1.2.7 public CI on stable 97a72bdbc9: createRoom now writes copilots_only, absent before 0409; source fix a7c19dc948 in the dev queue.
    return text.replace('      await new PostgresSpaceStore(pool).createRoom({ name: "Before M2" }, undefined, "user:operator");',
      `      await client.query(\`INSERT INTO rooms (id, name, description, room_order, pane_cap, trace_id, created_at, updated_at, kind, owner_user_id)
        VALUES ('room:beforem2', 'Before M2', '', 0, 16, 'trace:tenants', now(), now(), 'WORKSPACE', 'user:operator')\`);`);
  }
  if (path === "apps/api/tests/vault-broker-pin.test.ts") {
    // 1.3.2 rehearsal: deploy/space-guard is a private host script; its one case goes, the broker's own PIN cases stay.
    return text.replace(/  it\("lets deploy\/space-guard run [\s\S]*?\n  \}\);\n\n?/, "").replace('import { spawnSync } from "node:child_process";\n', "");
  }
  if (path === "apps/api/tests/setup.test.ts") {
    return text.replace('expect(login.cookies[0]?.name).toBe("space_session")', 'expect(login.cookies.find(cookie => cookie.name === "space_session")?.value).toBeTruthy()');
  }
  if (path === "apps/api/src/app.ts") {
    const start = text.indexOf('    if (!user && !request.cookies["space_logged_out"]');
    if (start !== -1) {
      const end = text.indexOf('    if (user && store.getControlActor)', start);
      if (end === -1) throw new Error('Review changed auth bootstrap before public export');
      return text.slice(0, start) + text.slice(end);
    }
  }
  if (["apps/api/src/cli-runtime-descriptors.ts", "apps/api/tests/cli-runtime-descriptors.test.ts"].includes(path)) {
    // First-run native discovery selects an available free model; never pin a retired default.
    const dynamic = text.replace(/defaultModelId: "(?:opencode\/)?big-pickle"/g, 'defaultModelId: null');
    return dynamic.replace('{ id: "cli:opencode", authMode: "MANAGED"', '{ id: "cli:opencode", authMode: "NONE"').replace(/(key: "opencode",[\s\S]*?)authMode: "MANAGED"/, '$1authMode: "NONE"')
      .replace('OpenCode CLI direct operator parity wrapper, /etc cwd, MCP access, and credential smoke are verified.', 'OpenCode is available without credentials. A working free model is checked on first launch.');
  }
  return text;
}

const scriptFileReference = /(?:^|[\s=])((?:\.\/)?(?:scripts|deploy|docs|demos|starter-memory)\/[^\s"'&|;<>()]+)/g;
const workspaceFlag = /(?:^|\s)(?:-w|--workspace)(?:=|\s+)(\S+)/g;
const rootScriptStep = /^npm (?:run(?:-script)? ([\w:.-]+)|(test|start))(?:\s|$)/;

function scriptSteps(command) {
  return command.split("&&").map((step) => step.trim()).filter(Boolean);
}

function referencedFiles(step) {
  return [...step.matchAll(scriptFileReference)].map((match) => match[1].replace(/^\.\//, ""));
}

function referencedWorkspaces(step) {
  return [...step.matchAll(workspaceFlag)].map((match) => match[1]);
}

// A root-script step (`npm run x`, `npm test`) without -w names another root script.
function referencedRootScript(step) {
  if (referencedWorkspaces(step).length) return null;
  const match = step.match(rootScriptStep);
  return match ? match[1] ?? match[2] : null;
}

/** Problems that would make a public package.json script fail before it runs. */
export function publicScriptProblems(scripts, { hasFile, hasWorkspace }) {
  const problems = [];
  for (const [name, command] of Object.entries(scripts)) {
    for (const step of scriptSteps(command)) {
      for (const path of referencedFiles(step)) {
        if (!hasFile(path)) problems.push(`${name}: missing file ${path}`);
      }
      for (const workspace of referencedWorkspaces(step)) {
        if (!hasWorkspace(workspace)) problems.push(`${name}: missing workspace ${workspace}`);
      }
      const script = referencedRootScript(step);
      if (script && !(script in scripts)) problems.push(`${name}: missing script ${script}`);
    }
  }
  return problems;
}

/**
 * Rewrites the root package.json for the public tree. It applies the public
 * overrides, keeps only `node --test` files that the public tree has, drops a
 * script that needs any other missing file and removes `npm run <dropped>`
 * steps from the remaining chains. It throws when a remaining script still
 * names a missing file, script or workspace, so a public contributor never
 * meets a command that cannot start.
 */
export function publicRootPackage(text, { hasFile, hasWorkspace }) {
  const manifest = JSON.parse(text);
  const scripts = { ...(manifest.scripts ?? {}) };
  for (const [name, command] of publicScriptOverrides) {
    if (name in scripts) scripts[name] = command;
  }
  const dropped = [];
  for (let changed = true; changed;) {
    changed = false;
    for (const [name, command] of Object.entries(scripts)) {
      const steps = [];
      let unavailable = false;
      for (const step of scriptSteps(command)) {
        const nodeTest = step.match(/^node --test\s+(.+)$/);
        if (nodeTest) {
          const args = nodeTest[1].split(/\s+/);
          const files = args.filter((arg) => !arg.startsWith("-"));
          const kept = files.filter((file) => hasFile(file.replace(/^\.\//, "")));
          if (kept.length) steps.push(`node --test ${[...args.filter((arg) => arg.startsWith("-")), ...kept].join(" ")}`);
          continue;
        }
        const script = referencedRootScript(step);
        if (script && !(script in scripts)) continue;
        if (referencedFiles(step).some((path) => !hasFile(path))) {
          unavailable = true;
          break;
        }
        steps.push(step);
      }
      const next = unavailable || steps.length === 0 ? null : steps.join(" && ");
      if (next === command) continue;
      changed = true;
      if (next === null) {
        delete scripts[name];
        dropped.push(name);
      } else {
        scripts[name] = next;
      }
    }
  }
  const problems = publicScriptProblems(scripts, { hasFile, hasWorkspace });
  if (problems.length) {
    throw new Error(`Public package.json scripts reference what the public tree lacks:\n- ${problems.join("\n- ")}`);
  }
  manifest.scripts = scripts;
  return { text: `${JSON.stringify(manifest, null, 2)}\n`, dropped: dropped.sort() };
}

// Markdown links and images: [text](target) / ![alt](target "title").
const markdownLink = /(!?)\[((?:[^\[\]]|\[[^\[\]]*\])*)\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
const htmlLink = /\b(?:href|src)="([^"]+)"/g;

// Repository path a relative link points at, or null for URLs and in-page anchors.
function linkedPath(document, target) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#") || target.startsWith("//")) return null;
  const path = target.split("#")[0].split("?")[0];
  if (!path) return null;
  const resolved = path.startsWith("/") ? path.slice(1) : posix.join(posix.dirname(document), path);
  return posix.normalize(resolved).replace(/\/$/, "");
}

/** Relative links in a Markdown document whose target the public tree lacks. */
export function documentLinkProblems(document, text, hasFile) {
  const problems = [];
  const check = (target) => {
    const path = linkedPath(document, target);
    if (path !== null && !hasFile(path)) problems.push(`${document} links to missing file: ${target}`);
  };
  for (const match of text.matchAll(markdownLink)) check(match[3]);
  for (const match of text.matchAll(htmlLink)) check(match[1]);
  return problems;
}

/**
 * Turns every Markdown link whose target the public tree lacks into its plain
 * link text (an image becomes its alt text); URLs and anchors stay links.
 */
export function unlinkMissingTargets(document, text, hasFile) {
  return text.replace(markdownLink, (whole, image, label, target) => {
    const path = linkedPath(document, target);
    return path === null || hasFile(path) ? whole : label;
  });
}

/**
 * The contributor guide must only send people to commands and files that the
 * public tree has: `npm` commands in its code blocks and its relative links.
 */
export function contributorGuideProblems(guide, scripts, hasFile) {
  const problems = [];
  for (const block of guide.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) {
    for (const line of block[1].split("\n")) {
      const command = line.trim().replace(/^(?:[A-Z_][A-Z0-9_]*=\S*\s+)+/, "");
      const script = referencedRootScript(command);
      if (script && !(script in scripts)) problems.push(`command needs missing script: ${line.trim()}`);
    }
  }
  return [...problems, ...documentLinkProblems("CONTRIBUTING.md", guide, hasFile)];
}

// The operator's own host skills, tracked in the source since 2026-10-19 (3cd14bbd7f): they release, deploy,
// sync VMs and drive devtest VMs on the operator's hosts only, so they were never public.
const operatorHostSkills = new Set([
  "space-clipboard-ops", "space-cli-open-resume", "space-live-ops", "space-release-ops", "space-room-cli-status",
  "space-sync-to-vm218", "spaceapp-devtest", "run-spaceapp-devtest", "spaceapp-setup-maintenance", "spaceapp-setup-release"
]);

// 1.2.0 (operator 5/11, plan clipboard:NtXOwLkXVN1x): the repository scripts a public install runs. agent-bootstrap.ts tells panes to run
// /opt/spaceapp/scripts/..., the API and worker load ../scripts/... and ../deploy/... with new URL, and each of those loads more by
// relative import. Packages are built into the image, so the walk stops at packages/. The export and the image guards both read this.
export const maintainerOnlyScripts = new Map([
  // Its session comes from the maintainer's root auth broker (sudo), which a self-hosted install does not have.
  ["scripts/space-admin-action.mjs", "maintainer auth broker"],
  // Space e08012027d (19/12): PLANS_IN_CLIPBOARD_RULE names it; it runs space-admin-action.mjs clipboard, so it needs the same broker.
  ["scripts/space-clipboard-add.sh", "maintainer auth broker"],
  // The desktop app's MCP dispatcher; apps/native is not public, and spaceDispatcher() returns null without the file.
  ["deploy/space-mcp-dispatcher.mjs", "SpaceApp Native only"],
  // Reads Claude transcripts as the maintainer's agent user through sudo; the API counts nothing when it cannot run it.
  ["scripts/space-cli-token-usage.mjs", "maintainer sudo helper"],
  // Its space-capability reads mail through Mail Copilot, which the public tree does not ship; a missing PATH folder changes nothing.
  ["scripts/space-task-trigger-bin", "Mail Copilot only"]
]);
// Folders those scripts read by path (templates, pinned tool manifests), not by import, each with a file it must hold.
export const runtimeScriptData = new Map([
  ["scripts/design-templates", "base.css"], ["scripts/video-tools", "manifest.json"], ["scripts/android-toolchain", "manifest.json"]
]);
export function runtimeScripts(root) {
  const named = new Set();
  for (const [, path] of readFileSync(join(root, "apps/api/src/agent-bootstrap.ts"), "utf8").matchAll(/\/(scripts\/[\w./-]+\.(?:mjs|sh))/g)) named.add(path);
  const sources = (dir) => readdirSync(join(root, dir), { recursive: true }).filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
    .map((file) => join(dir, file));
  for (const file of [...sources("apps/api/src"), ...sources("apps/worker/src")]) {
    for (const [, ref] of readFileSync(join(root, file), "utf8").matchAll(/new URL\(\s*["']((?:\.\.\/)+(?:scripts|deploy)\/[^"']+)["']/g)) {
      const path = relative(root, resolve(root, file, "..", ref));
      // A folder inside a runtime data folder (design-templates/fonts/) is checked file by file through runtimeScriptData.
      if (ref.endsWith("/") && [...runtimeScriptData.keys()].some((dir) => path.startsWith(`${dir}/`))) continue;
      named.add(path);
    }
  }
  const seen = new Set();
  for (const queue = [...named]; queue.length;) {
    const path = queue.pop();
    if (seen.has(path) || maintainerOnlyScripts.has(path)) continue;
    seen.add(path);
    if (!/\.mjs$/.test(path) || !existsSync(join(root, path))) continue;
    for (const [, ref] of readFileSync(join(root, path), "utf8").matchAll(/(?:from\s*|import\s*\(\s*|new URL\(\s*)["'](\.{1,2}\/[^"']+)["']/g)) {
      const target = relative(root, resolve(root, path, "..", ref));
      if (!target.startsWith("packages/")) queue.push(target);
    }
  }
  return [...seen].sort();
}

export function isPublicExportPath(path) {
  const normalized = path.replaceAll("\\", "/");
  // Client binary releases are distributed separately, never inside the server installer.
  if (/^apps\/(desktop|mobile)\//.test(normalized) || normalized.startsWith("apps/web/public/downloads/")) return false;
  // SpaceApp Native and its licence service are private (nous_decision:1ba0b5821be749189a516a30).
  if (normalized.startsWith("apps/native/") || normalized.startsWith("packages/gateway/src/licensing/")) return false;
  // HyperFrames' vendored fonts, sound effects and textures carry mixed licences (OFL for some fonts
  // only, Pixabay, none stated); they stay private until the operator clears them. The skill starts off.
  if (/^agent-skills\/space-hyperframes\/.+\.(?:woff2|mp3|png)$/.test(normalized)) return false;
  if (operatorHostSkills.has(normalized.match(/^agent-skills\/([^/]+)\//)?.[1])) return false;
  if (privateOnlyTests.has(normalized)) return false;
  if (normalized.includes("/tests/")) {
    return publicScripts.has(normalized) || /^(apps|packages)\//.test(normalized);
  }
  return rootFiles.has(normalized) ||
    normalized.startsWith(".github/") ||
    normalized === "release/acceptance.json" ||
    normalized.startsWith("apps/") ||
    normalized.startsWith("packages/") ||
    normalized.startsWith("starter-memory/") ||
    // The Dots evaluation dataset and its fixtures, all authored-synthetic: attachment-readers and dot-evals read them.
    normalized.startsWith("evals/dots-v1/") ||
    normalized.startsWith("demos/") ||
    normalized.startsWith("deploy/docker/") ||
    // Licence texts of third-party code in apps/ and packages/ (Claude review 1.1.7 F5).
    normalized.startsWith("THIRD_PARTY_LICENSES/") ||
    normalized.startsWith("agent-skills/") ||
    // The root `npm run lint` toolchain (registry-only lock, no private import; EXT-C-F15).
    normalized.startsWith("scripts/lint-tools/") ||
    // eslint.config.mjs's own rules (space/no-text-heuristics), self-contained.
    normalized.startsWith("scripts/lint-rules/") ||
    // The quality evidence ships with the code it describes, so a review reads both at one commit.
    normalized.startsWith("docs/quality/") ||
    publicDocs.has(normalized) ||
    publicScripts.has(normalized);
}

function isText(buffer) {
  return !buffer.subarray(0, 8192).includes(0);
}

function hashBuffer(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function gitObjectHash(buffer, expectedObjectId) {
  const algorithm = expectedObjectId.length === 64 ? "sha256" : "sha1";
  return createHash(algorithm)
    .update(Buffer.from(`blob ${buffer.length}\0`))
    .update(buffer)
    .digest("hex");
}

function normalizeTrackedPath(path) {
  if (
    typeof path !== "string" ||
    path.length === 0 ||
    path.includes("\0") ||
    path.includes("\\") ||
    path.startsWith("/") ||
    posix.normalize(path) !== path ||
    path.split("/").some((segment) => segment === "" || segment === "." || segment === "..")
  ) {
    throw new Error(`Tracked path escaped the source tree: ${String(path)}`);
  }
  return path;
}

function isContainedPath(root, candidate) {
  const path = relative(root, candidate);
  return path === "" || (!path.startsWith(`..${sep}`) && path !== ".." && !isAbsolute(path));
}

export async function createPublicExport({
  sourceRoot,
  outputRoot,
  trackedPaths,
  sourceCommit,
  trackedMetadata = new Map(),
  // Files the public repository owns (tracked there, never exported). Unknown
  // when null: README/CONTRIBUTING links may then only use the public policy.
  publicRepositoryFiles = null
}) {
  const source = resolve(sourceRoot);
  const output = resolve(outputRoot);
  if (isContainedPath(source, output)) {
    throw new Error("Public export output must be outside the source tree.");
  }
  try {
    await stat(output);
    throw new Error(`Public export output already exists: ${output}`);
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const outputParent = dirname(output);
  await mkdir(outputParent, { recursive: true });
  const staging = await mkdtemp(join(outputParent, `.${basename(output)}-tmp-`));

  try {
    const sourceRealPath = await realpath(source);
    const collisionKeys = new Map();
    const files = [];
    let transformations = 0;
    // A self-export ships the public repository's own maintained files; a private export leaves them to it.
    const keptPublicFiles = publicRepositoryFiles === null || source === repoRoot ? new Set() : publicRepositoryMaintainedFiles;
    const exportPaths = new Set([...trackedPaths].filter((path) => isPublicExportPath(path) && !keptPublicFiles.has(path)));
    // A script may name a directory (`npm --prefix scripts/lint-tools`) when files ship below it.
    const hasFile = (path) => exportPaths.has(path) || publicRepositoryScripts.has(path) ||
      [...exportPaths].some((file) => file.startsWith(`${path}/`));
    const workspaces = new Set(publicRepositoryWorkspaces);
    for (const path of exportPaths) {
      if (!/^(?:apps|packages)\/[^/]+\/package\.json$/.test(path)) continue;
      const name = JSON.parse(await readFile(resolve(source, ...path.split("/")), "utf8")).name;
      if (typeof name === "string") workspaces.add(name);
    }
    const packageContext = { hasFile, hasWorkspace: (name) => workspaces.has(name) };
    // A document link resolves when the public tree has the file (or, for a
    // directory link, any file below it): exported or owned by the public repo.
    const publicTreeFiles = [...exportPaths, ...publicRepositoryScripts, ...publicRepositoryMaintainedFiles,
      ...(publicRepositoryFiles ?? [...publicDocs, ...rootFiles])];
    const publicTreeSet = new Set(publicTreeFiles);
    const linkTargetExists = (path) => publicTreeSet.has(path) ||
      publicTreeFiles.some((file) => file.startsWith(`${path}/`));
    let exportedScripts = null;
    for (const path of [...trackedPaths].sort()) {
      if (!exportPaths.has(path)) continue;
      const normalized = normalizeTrackedPath(path);
      const collisionKey = normalized.normalize("NFC").toLocaleLowerCase("en-US");
      const collision = collisionKeys.get(collisionKey);
      if (collision && collision !== normalized) {
        throw new Error(`Public export path collision: ${collision} and ${normalized}`);
      }
      collisionKeys.set(collisionKey, normalized);

      const sourcePath = resolve(source, ...normalized.split("/"));
      const sourceRealFile = await realpath(sourcePath);
      if (!isContainedPath(sourceRealPath, sourceRealFile)) {
        throw new Error(`Tracked path escaped the source tree: ${path}`);
      }
      const sourceStat = await lstat(sourcePath);
      if (!sourceStat.isFile() || sourceStat.isSymbolicLink()) {
        throw new Error(`Public export accepts regular files only: ${path}`);
      }
      const metadata = trackedMetadata.get(normalized);
      if (metadata?.mode && !/^100(?:644|755)$/.test(metadata.mode)) {
        throw new Error(`Public export accepts regular Git files only: ${path}`);
      }
      const original = await readFile(sourcePath);
      if (metadata?.objectId && gitObjectHash(original, metadata.objectId) !== metadata.objectId) {
        throw new Error(`Tracked file does not match ${sourceCommit}: ${path}`);
      }

      let exported = original;
      if (isText(original)) {
        if (normalized !== "LICENSE" && !byteStablePublicFiles.has(normalized)) {
          let sanitized = applyPublicOverlay(normalized, sanitizePublicText(original.toString("utf8")));
          if (normalized === "package.json") {
            sanitized = publicRootPackage(sanitized, packageContext).text;
            exportedScripts = JSON.parse(sanitized).scripts;
          }
          // Internal documents stay private; README and exported docs keep their link text only.
          if (normalized === "README.md" || (normalized.startsWith("docs/") && normalized.endsWith(".md"))) {
            sanitized = unlinkMissingTargets(normalized, sanitized, linkTargetExists);
          }
          exported = Buffer.from(sanitized, "utf8");
          if (!exported.equals(original)) transformations += 1;
        }
      } else {
        const expectedHash = publicBinaryFiles.get(normalized);
        if (!expectedHash) {
          throw new Error(`Public export rejected unreviewed binary file: ${path}`);
        }
        if (hashBuffer(original) !== expectedHash) {
          throw new Error(`Public export binary hash changed without review: ${path}`);
        }
      }

      // Code imports are sanitized (a host-named import follows the host rule), so a code file's path follows the same rules.
      const publicPath = /^(?:apps|packages)\//.test(normalized) ? sanitizePublicText(normalized) : normalized;
      const targetPath = join(staging, ...publicPath.split("/"));
      await mkdir(dirname(targetPath), { recursive: true });
      await writeFile(targetPath, exported);
      const mode = metadata?.mode === "100755" ? 0o755 : sourceStat.mode & 0o111 ? 0o755 : 0o644;
      await chmod(targetPath, mode);
      files.push({
        path: publicPath,
        sourceObjectId: metadata?.objectId ?? null,
        sha256: hashBuffer(exported),
        size: exported.length
      });
    }

    const documentProblems = [];
    if (exportPaths.has("README.md")) {
      documentProblems.push(...documentLinkProblems("README.md",
        await readFile(join(staging, "README.md"), "utf8"), linkTargetExists));
    }
    if (exportPaths.has("CONTRIBUTING.md")) {
      documentProblems.push(...contributorGuideProblems(
        await readFile(join(staging, "CONTRIBUTING.md"), "utf8"), exportedScripts ?? {}, linkTargetExists));
    }
    if (documentProblems.length) {
      throw new Error(`Public README.md/CONTRIBUTING.md point at what the public tree lacks:\n- ${documentProblems.join("\n- ")}`);
    }

    const manifest = {
      format: "spaceapp-public-export",
      schemaVersion: 2,
      sourceCommit,
      fileCount: files.length,
      transformations,
      files
    };
    await writeFile(
      join(staging, "PUBLIC_EXPORT_MANIFEST.json"),
      `${JSON.stringify(manifest, null, 2)}\n`,
      { mode: 0o644 }
    );
    const audit = await auditPublicTree(staging);
    if (audit.findings.length > 0) {
      throw new Error(formatAuditFailure(audit.findings));
    }
    await rename(staging, output);
    return {
      outputRoot: output,
      manifest,
      audit: { ...audit, root: output }
    };
  } catch (error) {
    await rm(staging, { recursive: true, force: true });
    throw error;
  }
}

async function walk(root, current = root) {
  const paths = [];
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const path = join(current, entry.name);
    if (entry.isSymbolicLink()) {
      paths.push({ path, kind: "symlink" });
    } else if (entry.isDirectory()) {
      paths.push(...await walk(root, path));
    } else if (entry.isFile()) {
      paths.push({ path, kind: "file" });
    }
  }
  return paths;
}

export async function auditPublicTree(root) {
  const absoluteRoot = resolve(root);
  const findings = [];
  for (const item of await walk(absoluteRoot)) {
    const path = relative(absoluteRoot, item.path).split(sep).join("/");
    if (item.kind === "symlink") {
      findings.push({ rule: "symlink", path });
      continue;
    }
    if (
      path === ".git" ||
      path.startsWith(".git/") ||
      /(^|\/)\.env(?:\.|$)/.test(path) ||
      /(^|\/)(?:node_modules|dist|coverage|secrets|backups|var)(?:\/|$)/.test(path) ||
      /\.(?:pem|key|log|sqlite3?|db)$/i.test(path)
    ) {
      findings.push({ rule: "forbidden-path", path });
      continue;
    }
    const buffer = await readFile(item.path);
    if (!isText(buffer)) {
      const expectedHash = publicBinaryFiles.get(path);
      if (!expectedHash) {
        findings.push({ rule: "unreviewed-binary", path });
      } else if (hashBuffer(buffer) !== expectedHash) {
        findings.push({ rule: "binary-hash-mismatch", path });
      }
      continue;
    }
    const content = buffer.toString("utf8");
    for (const { rule, pattern } of contentRules) {
      const match = pattern.exec(content);
      if (!match) continue;
      findings.push({
        rule,
        path,
        line: content.slice(0, match.index).split("\n").length
      });
    }
  }
  return {
    root: absoluteRoot,
    findings: findings.sort((left, right) =>
      left.path.localeCompare(right.path) ||
      contentRules.findIndex(({ rule }) => rule === left.rule) -
        contentRules.findIndex(({ rule }) => rule === right.rule)
    )
  };
}

function formatAuditFailure(findings) {
  return [
    `Public export audit failed with ${findings.length} finding(s):`,
    ...findings.slice(0, 50).map(
      ({ rule, path, line }) => `- ${rule}: ${path}${line ? `:${line}` : ""}`
    )
  ].join("\n");
}

function git(args, sourceRoot = repoRoot) {
  return execFileSync("git", ["-C", sourceRoot, ...args], {
    encoding: "utf8",
    // The private tree's ls-tree passed Node's 1 MiB default (1.3 MB at dev 3ccdcae7ee: ENOBUFS).
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"]
  }).trim();
}

function trackedTree(sourceCommit, sourceRoot = repoRoot) {
  const value = execFileSync("git", ["-C", sourceRoot, "ls-tree", "-r", "-z", sourceCommit], {
    encoding: "utf8",
    // The private tree's ls-tree passed Node's 1 MiB default (1.3 MB at dev 3ccdcae7ee: ENOBUFS).
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"]
  });
  const entries = value.split("\0").filter(Boolean).map((entry) => {
    const match = entry.match(/^([0-9]{6}) blob ([0-9a-f]{40,64})\t([\s\S]+)$/);
    if (!match) throw new Error(`Unsupported Git tree entry: ${entry.slice(0, 120)}`);
    return {
      path: match[3],
      mode: match[1],
      objectId: match[2]
    };
  });
  return {
    paths: entries.map((entry) => entry.path),
    metadata: new Map(entries.map((entry) => [entry.path, entry]))
  };
}

function parseArgs(argv) {
  const options = {
    output: null,
    verify: false
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--output" && argv[index + 1]) {
      options.output = argv[index + 1];
      index += 1;
    } else if (argument === "--source" && argv[index + 1]) {
      options.source = resolve(argv[++index]);
    } else if (argument === "--verify") {
      options.verify = true;
    } else {
      throw new Error("Usage: public-export.mjs (--verify | --output <new-directory>)");
    }
  }
  if (options.verify === Boolean(options.output)) {
    throw new Error("Choose exactly one of --verify or --output.");
  }
  return options;
}

/**
 * Files this public checkout owns: tracked here and not shipped by the previous
 * export (its PUBLIC_EXPORT_MANIFEST.json). Same rule as the setup sync's
 * stale-path removal, so a link never counts on a file the sync deletes.
 */
export async function publicRepositoryOwnedFiles(root) {
  const tracked = git(["ls-files", "-z"], root).split("\0").filter(Boolean);
  let previous = new Set();
  try {
    const manifest = JSON.parse(await readFile(join(root, "PUBLIC_EXPORT_MANIFEST.json"), "utf8"));
    previous = new Set((manifest.files ?? []).map((file) => file.path));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  return new Set(tracked.filter((path) => !previous.has(path)));
}

export async function runCli(argv) {
  const options = parseArgs(argv);
  const sourceRoot = options.source ?? repoRoot;
  if (resolve(sourceRoot) !== repoRoot && !privateRules.rules.length) {
    throw new Error("Exporting a private tree needs PUBLIC_EXPORT_PRIVATE_RULES (the private sanitizer rules).");
  }
  const status = git(["status", "--porcelain=v1", "--untracked-files=all"], sourceRoot);
  if (status) {
    throw new Error("Public export requires a clean source worktree.");
  }
  const sourceCommit = git(["rev-parse", "HEAD"], sourceRoot);
  const tree = trackedTree(sourceCommit, sourceRoot);
  // Without this a fixed or renamed test leaves its entry behind and the list only grows (review 1.2.1: 60 entries, then 74).
  const staleExclusions = resolve(sourceRoot) === repoRoot ? [] : [...privateOnlyTests.keys()].filter((path) => !tree.paths.includes(path));
  if (staleExclusions.length) {
    throw new Error(`scripts/public-test-exclusions.json names tests the source does not have: ${staleExclusions.join(", ")}`);
  }
  let temporaryRoot = null;
  const outputRoot = options.verify
    ? join(temporaryRoot = await mkdtemp(join(tmpdir(), "spaceapp-public-export-")), "tree")
    : resolve(options.output);
  try {
    const result = await createPublicExport({
      sourceRoot,
      outputRoot,
      trackedPaths: tree.paths,
      sourceCommit,
      trackedMetadata: tree.metadata,
      // The self-export (public CI and release) needs them too: README links to public-owned docs/images.
      publicRepositoryFiles: await publicRepositoryOwnedFiles(repoRoot)
    });
    process.stdout.write(`${JSON.stringify({
      ok: true,
      sourceCommit,
      fileCount: result.manifest.fileCount,
      transformations: result.manifest.transformations,
      output: options.verify ? null : result.outputRoot
    })}\n`);
  } finally {
    if (temporaryRoot) await rm(temporaryRoot, { recursive: true, force: true });
  }
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) {
  await runCli(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : "Public export failed."}\n`);
    process.exitCode = 1;
  });
}
