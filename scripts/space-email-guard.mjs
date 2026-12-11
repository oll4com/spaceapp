#!/usr/bin/env node
// Fails when a file carries a mail address that is not reserved, ours, a public role mailbox or reviewed in
// config/security/email-allowlist.txt (10/12: a third party's address from a real mail thread reached the public repo).
// Usage: node scripts/space-email-guard.mjs            -> the repository's tracked files (merge queue, via its test)
//        node scripts/space-email-guard.mjs <folder>   -> every file under a folder (the public export, spaceapp-setup-sync.sh)
//        node scripts/space-email-guard.mjs --public-allowlist <folder>  -> prints the public tree's allow-list (sync)
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

// The `//user:secret@` lookbehind skips URL credentials; the local part may not follow another address character.
const ADDRESS = /(?<![A-Za-z0-9._%+-])(?<!\/\/[^\s/@"'`]*)([A-Za-z0-9._%+-]+)@((?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})(?![A-Za-z0-9-])/g;
// RFC 2606/6761 names, private names and our own domains (the export rewrites oll4.com and example.invalid to example.invalid).
const SAFE_DOMAIN = /(?:^|\.)(?:example|test|invalid|localhost|local|internal)(?:\.|$)|(?:^|\.)(?:oll4\.com|spaceapp\.dev|nouscloud.example|example.invalid|examplestore.example|users\.noreply\.github\.com)$/i;
// A company's published role mailbox names no person.
const ROLE = /^(?:[a-z0-9.]+[-.])?(?:no-?reply|do-?not-?reply|mailer-daemon|postmaster|notifications?|support|info|hello|team|careers|jobs|talent|recruiting|startups|partners|billing|legal|sales|abuse|security|privacy|press|affiliates?|news|newsletter|feedback|events|programs|invoice|payments|orders|service)(?:[-+.][a-z0-9.+-]*)?$/i;
// Module and unit names that look like addresses (render@index-abc.js, sync@daily.timer).
const NOT_A_DOMAIN = /\.(?:js|mjs|cjs|ts|tsx|jsx|json|css|map|service|timer|socket|sh|py)$/i;

const defaultAllowlist = fileURLToPath(new URL("../config/security/email-allowlist.txt", import.meta.url));
export const readAllowlist = (path = defaultAllowlist) => new Set(readFileSync(path, "utf8").split("\n")
  .map((line) => line.replace(/#.*/, "").trim().toLowerCase()).filter(Boolean));

export function findAddresses(text, allowed) {
  const found = [];
  for (const [line, content] of text.split("\n").entries()) {
    for (const match of content.matchAll(ADDRESS)) {
      const [address, local, domain] = match;
      if (SAFE_DOMAIN.test(domain) || ROLE.test(local) || NOT_A_DOMAIN.test(domain) || allowed.has(address.toLowerCase())) continue;
      found.push({ line: line + 1, address });
    }
  }
  return found;
}

// Reports never repeat an address whole: CI logs are public.
export const masked = (address) => address.replace(/^(.)[^@]*(@.).*?(\.[^.]+)$/, "$1***$2***$3");

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => entry.name === ".git" || entry.name === "node_modules" ? []
  : entry.isDirectory() ? walk(join(dir, entry.name)) : entry.isFile() ? [join(dir, entry.name)] : []);

export function scan(root, files, allowed = readAllowlist()) {
  const findings = [];
  for (const file of files) {
    let buffer;
    try { buffer = readFileSync(join(root, file)); } catch { continue; } // a tracked file deleted in the work tree
    if (buffer.subarray(0, 8192).includes(0)) continue; // binary
    for (const hit of findAddresses(buffer.toString("utf8"), allowed)) findings.push({ file, ...hit });
  }
  return findings;
}

// Public CI's quality job runs in a re-export without .git: its manifest lists the files. Neither: it throws (fail closed).
export function trackedFiles(root) {
  try {
    return execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "ignore"] })
      .split("\0").filter(Boolean);
  } catch {
    return JSON.parse(readFileSync(join(root, "PUBLIC_EXPORT_MANIFEST.json"), "utf8")).files.map((file) => file.path);
  }
}

const PUBLIC_ALLOWLIST = "config/security/email-allowlist.txt";

// The public repo's allow-list: only reviewed entries its tree really carries, never our own mailboxes or private-only contacts.
export function publicAllowlist(folder, allowed = readAllowlist()) {
  const files = walk(folder).map((path) => relative(folder, path)).filter((file) => file !== PUBLIC_ALLOWLIST);
  const used = [...new Set(scan(folder, files, new Set()).map((hit) => hit.address.toLowerCase()))].filter((address) => allowed.has(address)).sort();
  return ["# Exact mail addresses scripts/space-email-guard.mjs accepts outside reserved names, our domains and role mailboxes.",
    "# Written by the private export sync: reviewed synthetic or public addresses this tree carries. New fixtures use someone@example.invalid.",
    ...used, ""].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === "--public-allowlist") {
  process.stdout.write(publicAllowlist(process.argv[3]));
} else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const folder = process.argv[2];
  const root = folder ?? process.cwd();
  const files = folder ? walk(folder).map((path) => relative(folder, path)) : trackedFiles(root);
  const findings = scan(root, files);
  for (const { file, line, address } of findings) console.error(`${file}:${line} ${masked(address)}`);
  if (findings.length) {
    console.error(`${findings.length} mail address(es) outside the allow-list. Fixtures use someone@example.invalid; never copy an address from real mail,`
      + " threads or contacts. Only a reviewed synthetic or public role address goes into config/security/email-allowlist.txt.");
    process.exit(1);
  }
  console.log(`email guard: ${files.length} files, no third-party mail address`);
}
