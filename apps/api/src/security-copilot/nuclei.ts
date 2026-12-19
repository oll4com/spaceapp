// Nuclei scans of Space's own public origins for the Security Copilot (operator decision nous_decision:ccbed756, item 5): a daily,
// conservative, rate-limited pass. Targets come only from the instance URLs in defaultReleasesOptions; nothing a person or agent sends adds one.
import { execFile } from "../safe-child-process.js";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SPACE_INSTALL_ROOT, type SecuritySeverity } from "@space/contracts";
import { defaultReleasesOptions } from "../instance-releases.js";
import { SPACE_SECURITY_SCAN_AGENT } from "../request-log-policy.js";

/** Pinned by scripts/space-security-scanner-setup.mjs (`--install nuclei` and `--install nuclei-templates`); a test keeps them equal. */
export const NUCLEI_VERSION = "3.11.1";
export const NUCLEI_TEMPLATES_VERSION = "10.5.3";
export const NUCLEI_BINARY = `${SPACE_INSTALL_ROOT}/var/toolchains/nuclei/${NUCLEI_VERSION}/nuclei`;
export const NUCLEI_TEMPLATES_DIR = `${SPACE_INSTALL_ROOT}/var/toolchains/nuclei-templates/${NUCLEI_TEMPLATES_VERSION}`;
export const NUCLEI_SCAN_EVERY_MS = 24 * 3_600_000;
/** When the last daily scan started; kept on disk so an API restart does not scan again (stable 17/12: 27 restarts, 27 scans). */
export const NUCLEI_LAST_SCAN_FILE = `${SPACE_INSTALL_ROOT}/var/security-copilot-nuclei-last-scan.json`;
export const nucleiLastScan = (file = NUCLEI_LAST_SCAN_FILE) => ({
  read: async () => { const at = Number((JSON.parse(await readFile(file, "utf8")) as { at?: unknown }).at); return Number.isFinite(at) ? at : 0; },
  write: async (at: number) => { await mkdir(dirname(file), { recursive: true }); await writeFile(file, JSON.stringify({ at })); }
});
// Technical bound: a real scan of the dev origin took 18.5 minutes at 5 requests a second (28/11); a hung scan is stopped and retried the next day.
const SCAN_TIMEOUT_MS = 2 * 3_600_000;
// 29/11: a killed vitest worker left 3 real scans of stable running under init for 48 min; with PR_SET_PDEATHSIG the kernel kills the scan with its parent.
const SETPRIV = "/usr/bin/setpriv";
/** DoS, intrusive, fuzzing, credential, out-of-band and active-exploit payload templates never run against our own services. */
export const NUCLEI_EXCLUDED_TAGS = ["dos", "intrusive", "fuzz", "fuzzing", "bruteforce", "brute-force", "default-login", "headless", "osint",
  "token-spray", "rce", "sqli", "xss", "lfi", "ssrf", "oast"] as const;

const OWN_HOST = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.oll4\.com$/;
/** An https origin on our own domain with no path, query or credentials; anything else is refused. */
export function ownOrigin(value: string): string | null {
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || (url.pathname !== "/" && url.pathname !== "")) return null;
  return OWN_HOST.test(url.hostname) ? url.origin : null;
}
/** The hard allowlist: the stable and dev instance URLs of our own config. */
export const NUCLEI_TARGETS: readonly string[] = [...new Set([defaultReleasesOptions.stableUrl, defaultReleasesOptions.devUrl]
  .map(ownOrigin).filter((origin): origin is string => origin !== null))];

export function nucleiArgs(target: string, templatesDir = NUCLEI_TEMPLATES_DIR): string[] {
  if (!NUCLEI_TARGETS.includes(target)) throw new Error(`${target} is not one of Space's own origins.`);
  return ["-u", target, "-t", join(templatesDir, "http"), "-t", join(templatesDir, "ssl"), "-pt", "http,ssl",
    "-severity", "low,medium,high,critical", "-etags", NUCLEI_EXCLUDED_TAGS.join(","),
    // No interactsh (no third-party callbacks), no update checks, signed templates only, no redirects off the origin.
    "-ni", "-duc", "-dut", "-dr", "-rl", "5", "-c", "5", "-bs", "5", "-timeout", "10", "-retries", "1",
    // Our own User-Agent, so logs and error counts can tell the scan from real traffic (request-log-policy.ts).
    "-H", `User-Agent: ${SPACE_SECURITY_SCAN_AGENT}/${NUCLEI_VERSION}`,
    "-jsonl", "-or", "-ot", "-silent", "-nc"];
}

export interface NucleiHit { templateId: string; severity: SecuritySeverity; cves: string[]; target: string }
export type NucleiScan = { ok: true; target: string; at: number; hits: NucleiHit[] } | { ok: false; target: string; at: number; warning: string };

const SEVERITY: Record<string, SecuritySeverity> = { critical: "CRITICAL", high: "HIGH", medium: "MEDIUM", low: "LOW" };
/** Strict fields only: the template id, severity and CVE ids; names, descriptions, matched text and responses are dropped. */
export function parseNucleiJsonl(text: string, target: string): NucleiHit[] {
  const hits = new Map<string, NucleiHit>();
  for (const line of text.split("\n")) {
    let row: { "template-id"?: unknown; info?: { severity?: unknown; classification?: { "cve-id"?: unknown } } };
    try { row = JSON.parse(line); } catch { continue; }
    const templateId = typeof row?.["template-id"] === "string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{1,99}$/.test(row["template-id"]) ? row["template-id"] : null;
    const severity = SEVERITY[String(row?.info?.severity ?? "").toLowerCase()];
    if (!templateId || !severity) continue;
    const raw = row.info?.classification?.["cve-id"];
    const cves = (Array.isArray(raw) ? raw : [raw]).map((id) => String(id ?? "").toUpperCase()).filter((id) => /^CVE-\d{4}-\d{4,8}$/.test(id));
    hits.set(templateId, { templateId, severity, cves: [...new Set(cves)], target });
  }
  return [...hits.values()];
}

/** One scan; a missing binary or template tree, a failure or a timeout comes back as a warning, never a throw. */
export async function runNucleiScan(target: string, deps: { binary?: string; templatesDir?: string; now?: () => number; signal?: AbortSignal } = {}): Promise<NucleiScan> {
  const binary = deps.binary ?? NUCLEI_BINARY, templatesDir = deps.templatesDir ?? NUCLEI_TEMPLATES_DIR, at = (deps.now ?? Date.now)();
  // A test run never scans our real origins with the real scanner (29/11 stable outage); tests pass a fake binary.
  if (binary === NUCLEI_BINARY && (process.env.VITEST || process.env.NODE_ENV === "test")) return { ok: false, target, at, warning: "Real Nuclei scans never run under tests." };
  const install = `node ${SPACE_INSTALL_ROOT}/scripts/space-security-scanner-setup.mjs --install`;
  if (!existsSync(binary)) return { ok: false, target, at, warning: `Nuclei is not installed (${install} nuclei).` };
  if (!existsSync(join(templatesDir, ".space-pinned"))) return { ok: false, target, at, warning: `The pinned Nuclei templates are not installed (${install} nuclei-templates).` };
  let args: string[];
  try { args = nucleiArgs(target, templatesDir); } catch (error) { return { ok: false, target, at, warning: (error as Error).message }; }
  // Nuclei writes its config under HOME: a throwaway one per scan.
  const home = await mkdtemp(join(tmpdir(), "space-nuclei-"));
  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      const [command, argv] = existsSync(SETPRIV) ? [SETPRIV, ["--pdeathsig", "KILL", "--", binary, ...args]] : [binary, args];
      execFile(command, argv, { env: { PATH: "/usr/bin:/bin", HOME: home }, timeout: SCAN_TIMEOUT_MS, killSignal: "SIGKILL", maxBuffer: 64 * 1024 * 1024, signal: deps.signal },
        (error, out) => error ? reject(error) : resolve(out));
    });
    return { ok: true, target, at, hits: parseNucleiJsonl(stdout, target) };
  } catch (error) {
    const killed = (error as { killed?: boolean }).killed;
    if (deps.signal?.aborted) return { ok: false, target, at, warning: `The Nuclei scan of ${target} was stopped: Space is shutting down.` };
    return { ok: false, target, at, warning: killed ? `The Nuclei scan of ${target} ran past ${SCAN_TIMEOUT_MS / 60_000} minutes and was stopped.` : `The Nuclei scan of ${target} failed (exit ${(error as { code?: unknown }).code ?? "?"}).` };
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}
