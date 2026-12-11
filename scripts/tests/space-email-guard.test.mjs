import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { findAddresses, masked, publicAllowlist } from "../space-email-guard.mjs";

const root = new URL("../..", import.meta.url).pathname;
const guard = join(root, "scripts/space-email-guard.mjs");
// Built from parts so this file never carries a flagged address itself.
const at = (local, domain) => `${local}@${domain}`;
const person = at("jane.doe", "acme-industries.com");

test("the repository's tracked files carry no third-party mail address (merge-queue verify)", () => {
  const run = spawnSync(process.execPath, [guard], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
});

test("a person's address at a third party is flagged; reserved, own, role and non-address forms pass", () => {
  const allowed = new Set([at("me", "gmail.com")]);
  const flagged = (text) => findAddresses(text, allowed).map((hit) => hit.address);
  assert.deepEqual(flagged(`to: ["Jane <${person}>"]`), [person]);
  assert.deepEqual(flagged(`from ${at("someone", "gmail.com")} and ${at("x", "mail.temu.com")}`), [at("someone", "gmail.com"), at("x", "mail.temu.com")]);
  for (const ok of [at("someone", "example.invalid"), at("a", "shop.example"), at("b", "example.com"), at("c", "x.test"), at("ops", "oll4.com"),
    at("crew", "spaceapp.dev"), at("info", "example.invalid"), at("noreply", "github.com"), at("jobs-noreply", "linkedin.com"), at("support", "civo.com"),
    at("ME", "gmail.com"), `https://user:${at("pw", "api.github.com")}`, at("render", "index-abc.js"), at("sync", "daily.timer")]) {
    assert.deepEqual(flagged(`x ${ok} y`), [], ok);
  }
  assert.deepEqual(findAddresses(`a\nb ${person}`, allowed).map((hit) => hit.line), [2]);
  assert.ok(!masked(person).includes("jane.doe") && !masked(person).includes("acme-industries"), masked(person));
});

// The sync script stays private: the public copy of this test skips it.
test("the public export sync audits the exported tree before it touches the overlay", { skip: !existsSync(join(root, "scripts/spaceapp-setup-sync.sh")) }, () => {
  const sync = readFileSync(join(root, "scripts/spaceapp-setup-sync.sh"), "utf8");
  const audit = sync.indexOf(`"$NODE_BIN" "$(dirname "$0")/space-email-guard.mjs" "$EXPORT_OUT"`);
  assert.ok(audit > sync.indexOf('step "Run public-export.mjs --output"'), "guard runs after the export");
  assert.ok(audit < sync.indexOf('step "Copy exported tree over overlay worktree"'), "guard runs before the overlay changes");
});

test("folder mode (the public export) fails on a flagged file and names it without the address", () => {
  const dir = mkdtempSync(join(tmpdir(), "email-guard-"));
  try {
    mkdirSync(join(dir, "apps/api/tests"), { recursive: true });
    writeFileSync(join(dir, "apps/api/tests/a.test.ts"), `const to = "${at("someone", "example.invalid")}";\n`);
    assert.equal(spawnSync(process.execPath, [guard, dir], { encoding: "utf8" }).status, 0);
    writeFileSync(join(dir, "apps/api/tests/b.test.ts"), `\nconst to = "${person}";\n`);
    const run = spawnSync(process.execPath, [guard, dir], { encoding: "utf8" });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /apps\/api\/tests\/b\.test\.ts:2 /);
    assert.ok(!run.stderr.includes(person), run.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the public allow-list keeps only reviewed entries the public tree carries (nous_msg:0057fe85)", () => {
  const dir = mkdtempSync(join(tmpdir(), "email-guard-"));
  try {
    mkdirSync(join(dir, "config/security"), { recursive: true });
    writeFileSync(join(dir, "a.test.ts"), `${at("Kept", "acme.com")} ${at("someone", "example.invalid")} ${person}\n`);
    // Last sync's list is no evidence: an entry only it names is dropped.
    writeFileSync(join(dir, "config/security/email-allowlist.txt"), `${at("stale", "acme.com")}\n`);
    const list = publicAllowlist(dir, new Set([at("kept", "acme.com"), at("stale", "acme.com"), at("private", "acme.com")]));
    assert.deepEqual(list.split("\n").filter((line) => line && !line.startsWith("#")), [at("kept", "acme.com")]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("outside a git checkout (public CI's re-export) the guard reads the export manifest's file list, fail closed without one", () => {
  const dir = mkdtempSync(join(tmpdir(), "email-guard-"));
  try {
    writeFileSync(join(dir, "a.test.ts"), `const to = "${person}";\n`);
    writeFileSync(join(dir, "untracked.txt"), `${person}\n`);
    const run = () => spawnSync(process.execPath, [guard], { cwd: dir, encoding: "utf8" });
    assert.notEqual(run().status, 0, "no git, no manifest");
    writeFileSync(join(dir, "PUBLIC_EXPORT_MANIFEST.json"), JSON.stringify({ files: [{ path: "a.test.ts" }] }));
    assert.match(run().stderr, /^a\.test\.ts:1 /m);
    writeFileSync(join(dir, "a.test.ts"), `const to = "${at("someone", "example.invalid")}";\n`);
    assert.equal(run().status, 0, run().stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
