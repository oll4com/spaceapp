import { withHoldCode } from "@space/contracts";
import { request as httpRequest, type IncomingHttpHeaders } from "node:http";
import { z } from "zod";
import { redactMemoryText } from "@space/runtime";
import { PublicUrlRefusedError } from "../public-url-fetch.js";

/**
 * Narrow read-only check of Space's own unauthenticated endpoints over loopback (goal 401b115b, 2026-12-14).
 * Split DNS resolves spaceapp.example to 192.0.2.209 inside public-host, so publicTarget refuses it; this pins
 * only allowlisted paths to 127.0.0.1 without loosening the SSRF guard or sending cookies/credentials.
 */
const SELF_CHECK_TIMEOUT_MS = 5_000;
const SELF_CHECK_MAX_BYTES = 64 * 1024;
const SELF_CHECK_SLICE = 11_500;
const USER_AGENT = "SpaceApp-Nous-SelfCheck/1.0";
const DEFAULT_OWN_HOSTS = ["spaceapp.example"] as const;
// format: file-path
const BINARY_EXT = /\.(?:exe|7z|zip|tgz|tar\.gz|appimage|deb|dmg|pkg|msi|apk)$/i;
// format: file-path
const TEXT_EXT = /\.(?:yml|yaml|json|txt|sh|ps1|bat|md|xml)$/i;
// format: mime
const TEXT_CONTENT = /^(?:text\/|application\/(?:json|xml|javascript|x-javascript|x-yaml|yaml|x-sh|x-shellscript))/i;

export const nousSelfCheckArgsSchema = z.object({
  path: z.string().trim().min(1).max(500).describe("Space endpoint path (/readyz, /version, /api/desktop/latest, /api/desktop/download/<file>, /api/desktop/install.sh, /api/desktop/update.ps1, /api/desktop/update.bat, /api/desktop/sentry, /run-spaceapp.tgz) or a Space URL (http://127.0.0.1:4911/...)."),
  instance: z.enum(["current", "stable", "dev"]).optional().describe("Which local instance to check over loopback (default current; stable and dev on public-host).")
});

export type NousSelfCheckArgs = z.infer<typeof nousSelfCheckArgsSchema>;

export interface NousSelfCheckOptions {
  ownHosts?: readonly string[];
  selfPort?: number;
  stablePort?: number;
  devPort?: number;
  instance?: string;
  publicDistribution?: boolean;
  timeoutMs?: number;
}

const normalizeHost = (host: string) => host.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");

function parseInputHost(raw: string): { host: string; port: string; pathAndQuery: string; isUrl: boolean } | null {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      if (url.username || url.password) return null;
      return { host: normalizeHost(url.hostname), port: url.port, pathAndQuery: `${url.pathname}${url.search}`, isUrl: true };
    } catch {
      return null;
    }
  }
  const bare = /^([a-z0-9.-]+)(?::(\d+))?(\/.*)?$/i.exec(trimmed);
  if (bare && bare[1]!.includes(".") && !trimmed.startsWith("/")) {
    return { host: normalizeHost(bare[1]!), port: bare[2] ?? "", pathAndQuery: bare[3] ?? "/", isUrl: false };
  }
  return null;
}

export function isOwnSpaceHost(raw: string, ownHosts: readonly string[] = DEFAULT_OWN_HOSTS): boolean {
  const parsed = parseInputHost(raw);
  if (!parsed) return false;
  const known = new Set(ownHosts.map(normalizeHost));
  return known.has(parsed.host);
}

function artifactHint(path: string): string {
  const match = /^\/api\/artifacts\/([^/?#]+)/i.exec(path);
  const id = match ? decodeURIComponent(match[1]!) : "";
  return /^artifact:[A-Za-z0-9:_-]+$/.test(id)
    ? `Read Space artifacts with space_files_read ({"artifactId":"${id}"}) instead.`
    : "Read Space artifacts with space_files_read (artifactId) instead.";
}

function suggestSelfPath(path: string): string {
  if (/^\/(?:api\/)?version\/?$/i.test(path)) return "/version";
  if (/^\/readyz(?:\?strict=1)?$/i.test(path) || /^\/api\/desktop\//i.test(path) || path === "/run-spaceapp.tgz") return path;
  return "/readyz";
}

/** Helpful held refusal when space_web_read or space_net_check hits Space's own split-DNS host. */
export function ownSpaceHostRefusal(raw: string, ownHosts: readonly string[] = DEFAULT_OWN_HOSTS): string | null {
  const parsed = parseInputHost(raw);
  if (!parsed || !isOwnSpaceHost(raw, ownHosts)) return null;
  const base = `Private and local addresses are not fetched (${parsed.host} resolves to a private address inside this host via split DNS).`;
  if (/^\/api\/artifacts\//i.test(parsed.pathAndQuery)) return `${base} ${artifactHint(parsed.pathAndQuery)}`;
  const instance = parsed.port === "4940" ? ', "instance":"dev"' : "";
  // format: url
  if (/^\/(?:readyz|version|api\/version|api\/app\/version|api\/desktop\/|run-spaceapp\.tgz)/i.test(parsed.pathAndQuery)) {
    return `${base} Check Space's own endpoints over loopback with space_self_check ({"path":"${suggestSelfPath(parsed.pathAndQuery)}"${instance}}) instead.`;
  }
  return `${base} Use space_self_check for /readyz, /version and /api/desktop/*, space_files_read for artifacts, or space_queue_status for merge queues.`;
}

function validateAllowedPath(rawPath: string): string {
  const path = rawPath.startsWith("/") ? rawPath : `/${rawPath}`;
  if (/[\r\n\0\\#]/.test(path) || /(?:^|\/)\.\.(?:\/|$)|%2e/i.test(path)) {
    throw new PublicUrlRefusedError("Invalid Space path.");
  }
  if (/^\/readyz(?:\?strict=1)?$/.test(path) || path === "/version" || path === "/run-spaceapp.tgz") return path;
  if (/^\/api\/desktop\/(?:[a-zA-Z0-9_.-]+|download\/[a-zA-Z0-9_.-]+)$/.test(path)) return path;
  if (/^\/api\/(?:app\/)?version\/?$/.test(path)) {
    throw new PublicUrlRefusedError(`${path} requires authentication; call space_self_check with path "/version" for Space's unauthenticated version, instance and git commit.`);
  }
  if (/^\/api\/artifacts\//i.test(path)) {
    throw withHoldCode(new PublicUrlRefusedError(`Private and local addresses are not fetched; ${artifactHint(path)}`), "PRIVATE_ADDRESS");
  }
  throw new PublicUrlRefusedError("space_self_check only checks Space's unauthenticated endpoints (/readyz, /version, /api/desktop/*, /run-spaceapp.tgz).");
}

function formatHeaders(headers: IncomingHttpHeaders): string[] {
  return ["content-type", "content-length", "content-disposition", "x-space-signature"]
    .map((key) => {
      const value = headers[key];
      return value === undefined ? "" : `${key}: ${Array.isArray(value) ? value.join(", ") : String(value)}`;
    })
    .filter(Boolean);
}

export function createNousSelfCheck(options: NousSelfCheckOptions = {}) {
  const ownHosts = options.ownHosts ?? DEFAULT_OWN_HOSTS;
  const timeoutMs = options.timeoutMs ?? SELF_CHECK_TIMEOUT_MS;
  const currentPort = options.selfPort ?? (options.instance === "dev" ? options.devPort ?? 4940 : options.stablePort ?? 4910);
  const stablePort = options.stablePort ?? (options.instance === "stable" && options.selfPort ? options.selfPort : 4910);
  const devPort = options.devPort ?? (options.instance === "dev" && options.selfPort ? options.selfPort : 4940);

  return async function selfCheck(args: NousSelfCheckArgs): Promise<string> {
    let targetInstance = args.instance ?? "current";
    let rawPath = args.path.trim();
    const parsed = parseInputHost(rawPath);
    if (parsed) {
      const allowed = new Set([...ownHosts.map(normalizeHost), "127.0.0.1", "localhost"]);
      if (!allowed.has(parsed.host)) {
        throw new PublicUrlRefusedError(`space_self_check only checks Space's own endpoints, not ${parsed.host}; use space_web_read or space_net_check instead.`);
      }
      if (!args.instance) {
        if (parsed.port === "4940") targetInstance = "dev";
        else if (parsed.port === "4910" || parsed.port === "4911") targetInstance = "stable";
      }
      rawPath = parsed.pathAndQuery;
    }

    if (options.publicDistribution && targetInstance !== "current") {
      throw new PublicUrlRefusedError(`Only the current instance exists on a self-hosted install (got instance "${targetInstance}").`);
    }
    const path = validateAllowedPath(rawPath);
    const port = targetInstance === "dev" ? devPort : targetInstance === "stable" ? stablePort : currentPort;
    const signal = AbortSignal.timeout(timeoutMs);

    const response = await new Promise<{ status: number; headers: IncomingHttpHeaders; text: string | null }>((resolve, reject) => {
      const req = httpRequest({ host: "127.0.0.1", port, path, method: "GET", family: 4, signal, headers: { "User-Agent": USER_AGENT } }, (incoming) => {
        const status = incoming.statusCode ?? 0;
        const type = String(incoming.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase();
        const pathNoQuery = path.split("?")[0]!;
        const binary = BINARY_EXT.test(pathNoQuery) || (!TEXT_EXT.test(pathNoQuery) && type !== "" && !TEXT_CONTENT.test(type));
        if (binary) {
          incoming.destroy();
          return resolve({ status, headers: incoming.headers, text: null });
        }
        const chunks: Buffer[] = [];
        let size = 0;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          const body = Buffer.concat(chunks);
          const hasNul = body.subarray(0, 8_192).includes(0);
          resolve({ status, headers: incoming.headers, text: hasNul ? null : body.toString("utf8") });
        };
        incoming.on("data", (chunk: Buffer) => {
          if (size + chunk.length >= SELF_CHECK_MAX_BYTES) {
            chunks.push(chunk.subarray(0, SELF_CHECK_MAX_BYTES - size));
            size = SELF_CHECK_MAX_BYTES;
            incoming.destroy();
            finish();
            return;
          }
          chunks.push(chunk);
          size += chunk.length;
        });
        incoming.on("end", finish);
        incoming.on("error", (err) => { if (!done) reject(err); });
      });
      req.on("error", reject);
      req.end();
    });

    const headerLines = formatHeaders(response.headers);
    const label = targetInstance === "current" ? (options.instance ?? "current") : targetInstance;
    const head = [`GET http://127.0.0.1:${port}${path} (${label}) → HTTP ${response.status}`, ...headerLines].join("\n");
    if (response.text === null || !response.text.trim()) return head;
    const cleaned = redactMemoryText(response.text.trim());
    return `${head}\n\n${cleaned.slice(0, SELF_CHECK_SLICE)}${cleaned.length > SELF_CHECK_SLICE ? "\n…(cut)" : ""}`;
  };
}
