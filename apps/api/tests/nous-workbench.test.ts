// Nous's workbench (operator request 2026-10-21, plan clipboard:GZNzxm7FNwjM): its own folder, Agent Files from it, public pages,
// web search, network checks, git read only and the Space reads it used to ask panes for. No shell, GET only, public hosts only.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, statSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, type IncomingHttpHeaders, type Server } from "node:http";
import { createSocket } from "node:dgram";
import { createServer as createTcpServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer as createTlsServer } from "node:tls";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { SPACE_INSTALL_ROOT, withHoldCode, type DeployQueueReport, type GatewayAccount, type NousDecision, type Room } from "@space/contracts";
import { isPublicAddress } from "../src/public-url-fetch.js";
import { createNousFiles, NOUS_FILES_ROOT } from "../src/nous/files.js";
import { createNousGit } from "../src/nous/git.js";
import { createNousWeb } from "../src/nous/web.js";
import { readThroughSharpSearch } from "../src/nous/sharp-search-read.js";
import { createPoolSearch, poolSearchFindings } from "../src/council/web-search.js";
import { poolBackAt } from "../src/nous/tokens.js";
import { decisionActionFailed, nousQueueText } from "../src/nous/workbench.js";
import { createNousTools, nousToolDefinitions, type NousToolDeps, type NousToolOutcome } from "../src/nous/tools.js";
import { rememberSpaceTyped } from "../src/cli-prompt-submit.js";

const owner = "user:operator";
const ctx = { owner, turnId: "turn:1", callId: "call:1", traceId: "trace:1" };
const room = { id: "room:alpha0001", name: "Alpha", kind: "WORKSPACE" } as Room;
const base = mkdtempSync(join(tmpdir(), "nous-workbench-"));
const root = join(base, "agent-workspace");
const ownRoot = join(base, "var", "nous-workspace");
afterAll(() => rmSync(base, { recursive: true, force: true }));
mkdirSync(root, { recursive: true });
mkdirSync(ownRoot, { recursive: true });
symlinkSync(ownRoot, join(root, "nous"));
writeFileSync(join(base, "outside.txt"), "outside");

const files = createNousFiles({ root, ownRoot, artifactRoot: join(base, "artifacts"), rooms: async () => [room], listArtifacts: async () => [], getArtifact: async () => { throw new Error("none"); } });
const tools = (extra: Partial<NousToolDeps> = {}) => createNousTools({ rooms: async () => [room], listPanes: async () => [], files, ...extra } as unknown as NousToolDeps);

describe("Nous's own folder (space_files_write) and Agent Files (space_agent_files_add)", () => {
  it("writes, appends and replaces text only in its folder, and reads it back through ~/agent-workspace/nous", async () => {
    const nous = tools();
    const wrote = await nous.execute("space_files_write", { path: "research/dns.md", text: "# DNS\n" }, ctx);
    expect(wrote).toMatchObject({ ok: true });
    expect(wrote.result).toContain(`${root}/nous/research/dns.md`);
    // Φ1.1 9: files.ts codes the answer (FILE_EXISTS), so it is a refusal naming the mode, not a failed call.
    expect(await nous.execute("space_files_write", { path: "nous/research/dns.md", text: "again" }, ctx)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("exists: replace it") });
    expect((await nous.execute("space_files_write", { path: `${root}/nous/research/dns.md`, text: "MX ok\n", mode: "append" }, ctx)).ok).toBe(true);
    expect(readFileSync(join(ownRoot, "research", "dns.md"), "utf8")).toBe("# DNS\nMX ok\n");
    // 27/11: panes (space group) can edit what Nous writes, e.g. mark a nous/upgrades/queue.md line DONE.
    expect(statSync(join(ownRoot, "research", "dns.md")).mode & 0o7777).toBe(0o664);
    expect(statSync(join(ownRoot, "research")).mode & 0o7777).toBe(0o2775);
    expect((await nous.execute("space_files_write", { path: `${ownRoot}/research/dns.md`, text: "fresh", mode: "replace" }, ctx)).ok).toBe(true);
    expect(readFileSync(join(ownRoot, "research", "dns.md"), "utf8")).toBe("fresh");
    // 18/11 (×5 EACCES): a file a pane wrote (another owner, 644) is replaced or extended through a copy renamed over it.
    chmodSync(join(ownRoot, "research", "dns.md"), 0o444);
    expect((await nous.execute("space_files_write", { path: "research/dns.md", text: " more", mode: "append" }, ctx)).ok).toBe(true);
    expect(readFileSync(join(ownRoot, "research", "dns.md"), "utf8")).toBe("fresh more");
    chmodSync(join(ownRoot, "research", "dns.md"), 0o444);
    expect((await nous.execute("space_files_write", { path: "research/dns.md", text: "fresh", mode: "replace" }, ctx)).ok).toBe(true);
    expect(readFileSync(join(ownRoot, "research", "dns.md"), "utf8")).toBe("fresh");
    expect(readdirSync(join(ownRoot, "research")).filter((name) => name.endsWith(".tmp"))).toEqual([]);
    const read = await nous.execute("space_files_read", { path: "nous/research/dns.md" }, ctx);
    expect(read).toMatchObject({ ok: true });
    expect(read.result).toContain("fresh");
    expect((await nous.execute("space_files_list", { path: "nous/research" }, ctx)).result).toContain("dns.md");
    // R83: the folder's real path reads the same file; a path of Space's checkout is pointed to space_git.
    expect((await nous.execute("space_files_read", { path: `${ownRoot}/research/dns.md` }, ctx)).result).toContain("fresh");
    expect((await nous.execute("space_files_read", { path: `${SPACE_INSTALL_ROOT}/docs/agents/README.md` }, ctx)).result)
      .toContain('read it with space_git op "file", repo "stable", path "docs/agents/README.md"');
    // Goal 401b115b (9/11): any other outside path is answered with the workspace-relative form to send next.
    expect((await nous.execute("space_files_read", { path: "/home/someone/agent-workspace/reports/run.md" }, ctx)).result)
      .toContain('Read it relative to the workspace: path "reports/run.md".');
    const outside = await nous.execute("space_files_read", { path: "/opt/run.md" }, ctx);
    expect(outside.result).toContain('e.g. path "reports/<folder>/run.md" or "nous/run.md"; space_files_list find "run.md" searches the names.');
    // Daily Nous errors 13/11: the workspace boundary is a hold (its answer names the next path), not a failure.
    expect(outside).toMatchObject({ ok: false, refused: true });
  });

  it("Daily errors 12/11 10:00 UTC (a 46 MB log refused at 8 MB): reads any slice of a big text file, multibyte text intact", async () => {
    mkdirSync(join(root, "reports"), { recursive: true });
    const line = "αβγ log line\n";
    writeFileSync(join(root, "reports", "big.log"), line.repeat(Math.ceil(9 * 1024 * 1024 / Buffer.byteLength(line))));
    const text = line.repeat(Math.ceil(9 * 1024 * 1024 / Buffer.byteLength(line)));
    const total = text.length;
    // 50,000-89,000 crosses the first 64 KiB read.
    expect((await tools().execute("space_files_read", { path: "reports/big.log", offset: 50_000 }, ctx)).result).toContain(`characters 50000-89000 of ${total};`);
    expect((await tools().execute("space_files_read", { path: "reports/big.log", offset: 50_000 }, ctx)).result).toContain(text.slice(50_000, 89_000));
    const read = await tools().execute("space_files_read", { path: "reports/big.log", offset: total - 13 }, ctx);
    expect(read).toMatchObject({ ok: true });
    expect(read.result).toContain(`characters ${total - 13}-${total} of ${total} (end)`);
    expect(read.result).toContain(line);
  });

  it("refuses paths outside its folder, secret-looking names, links a pane planted, binary text and files past 2 MB", async () => {
    const nous = tools();
    for (const path of ["../outside.txt", "/etc/passwd", `${root}/active/x.md`, `${root}/nous`, "~/agent-workspace/nous", "secrets/x.md", "notes/.env", "api-token.txt"]) {
      expect((await nous.execute("space_files_write", { path, text: "x" }, ctx)).ok, path).toBe(false);
    }
    symlinkSync(join(base, "outside.txt"), join(ownRoot, "planted.md"));
    mkdirSync(join(base, "elsewhere"));
    symlinkSync(join(base, "elsewhere"), join(ownRoot, "planted-dir"));
    for (const path of ["planted.md", "planted-dir/x.md"]) {
      expect((await nous.execute("space_files_write", { path, text: "x", mode: "replace" }, ctx)).ok, path).toBe(false);
    }
    expect(readFileSync(join(base, "outside.txt"), "utf8")).toBe("outside");
    expect((await nous.execute("space_files_write", { path: "bin.md", text: "a\u0000b" }, ctx)).result).toContain("Only text");
    await nous.execute("space_files_write", { path: "big.md", text: "x".repeat(150_000) }, ctx);
    for (let index = 0; index < 13; index += 1) await nous.execute("space_files_write", { path: "big.md", text: "x".repeat(150_000), mode: "append" }, ctx);
    expect((await nous.execute("space_files_write", { path: "big.md", text: "x".repeat(150_000), mode: "append" }, ctx)).result).toContain("would grow past");
  });

  it("gives the operator a file of its folder as a new Agent File in a taxonomy folder, holding paths outside the workspace", async () => {
    const add = vi.fn(async () => ({ id: "artifact:new00001", byteSize: 5 }));
    const nous = tools({ agentFiles: { add } });
    await nous.execute("space_files_write", { path: "reports/lumora.md", text: "hello" }, ctx);
    const added = await nous.execute("space_agent_files_add", { path: "reports/lumora.md", folder: "Documents/Reports", name: "lumora-report.md" }, ctx);
    expect(added).toMatchObject({ ok: true });
    expect(add).toHaveBeenCalledWith(owner, { roomId: room.id, sourceRoot: ownRoot, sourcePath: join(ownRoot, "reports", "lumora.md"), filename: "lumora-report.md", folder: "Documents/Reports", copiedFrom: null });
    // Nous errors 24/11 (the operator in the Nous app saw no file): a file added while the operator waits is shared to the Nous app too.
    const share = vi.fn(async () => ({ ok: true, display: "Shared", result: "Shared lumora-report.md (artifact:new00001) to the Nous app as nous_share:1." }));
    const shared = tools({ agentFiles: { add: vi.fn(async () => ({ id: "artifact:new00001", byteSize: 5 })) }, sharedFiles: { share } as never });
    await shared.execute("space_agent_files_add", { path: "reports/lumora.md", folder: "Documents" }, ctx);
    expect(share).not.toHaveBeenCalled();
    const asked = await shared.execute("space_agent_files_add", { path: "reports/lumora.md", folder: "Documents" }, { ...ctx, turn: { operatorMessage: { id: "nous_msg:1", content: "show me" } } as never });
    expect(share).toHaveBeenCalledWith(owner, { artifactId: "artifact:new00001" });
    expect(asked.result).toContain("to the Nous app as nous_share:1");
    // W45 step 2 (2/11: 3 stored FAILED): a path outside the workspace is a hold, worded as final for that path.
    expect(await nous.execute("space_agent_files_add", { path: "../outside.txt", folder: "Documents" }, ctx)).toMatchObject({ ok: false, refused: true,
      result: expect.stringContaining("Nothing added. Do not call it again with this path;") });
    expect(await nous.execute("space_agent_files_add", { path: "/etc/hostname", folder: "Documents" }, ctx)).toMatchObject({ ok: false, refused: true,
      result: expect.stringContaining("use a readable, non-secret file of the agent workspace") });
    expect((await nous.execute("space_agent_files_add", { path: "reports/lumora.md", folder: "../etc" }, ctx)).ok).toBe(false);
    expect(add).toHaveBeenCalledTimes(1);
    // 31/10 REVIEW: a pane-written file Space may not read names its owner and mode and the fix.
    add.mockImplementationOnce(async () => { throw Object.assign(new Error("permission denied"), { code: "EACCES" }); });
    const denied = await nous.execute("space_agent_files_add", { path: "reports/lumora.md", folder: "Documents" }, ctx);
    expect(denied).toMatchObject({ ok: false, display: "Space may not read that file" });
    expect(denied.result).toMatch(/reports\/lumora\.md \(uid \d+, gid \d+, mode \d+\) is not readable by Space: have the pane that wrote it run chmod 664/);
  });

  it("R49-2: publishes a file a pane wrote anywhere under the agent workspace through a redacted copy in nous/published/, never from outside or a secret name", async () => {
    const add = vi.fn(async () => ({ id: "artifact:new00002", byteSize: 9 }));
    const nous = tools({ agentFiles: { add } });
    mkdirSync(join(root, "active", "20261103-pane"), { recursive: true });
    const secret = "sk-ant-api03-" + "a".repeat(40);
    writeFileSync(join(root, "active", "20261103-pane", "brief.md"), `# Brief\nkey ${secret}\n`);
    const added = await nous.execute("space_agent_files_add", { path: "active/20261103-pane/brief.md", folder: "Agent Files › Documents › Reports" }, ctx);
    expect(added).toMatchObject({ ok: true });
    expect(added.result).toContain("Copied from active/20261103-pane/brief.md to nous/published/");
    const call = (add.mock.calls[0] as unknown as [string, { sourceRoot: string; sourcePath: string; filename: string; folder: string; copiedFrom: string }])[1];
    expect(call).toMatchObject({ sourceRoot: ownRoot, filename: "brief.md", folder: "Documents/Reports", copiedFrom: "active/20261103-pane/brief.md" });
    expect(call.sourcePath).toMatch(/\/published\/\d{8}-\d{6}-brief\.md$/);
    expect(call.sourcePath.startsWith(join(ownRoot, "published"))).toBe(true);
    const copy = readFileSync(call.sourcePath, "utf8");
    expect(copy).toContain("# Brief");
    expect(copy).not.toContain(secret);
    expect(readFileSync(join(root, "active", "20261103-pane", "brief.md"), "utf8")).toContain(secret);
    // Never outside the workspace, through a link out of it, or a secret-looking name: nothing is added then.
    writeFileSync(join(root, "active", "api-token.txt"), "x");
    symlinkSync(join(base, "outside.txt"), join(root, "active", "leak.md"));
    for (const path of ["../outside.txt", "/etc/hostname", "active/api-token.txt", "active/leak.md"]) {
      expect(await nous.execute("space_agent_files_add", { path, folder: "Documents" }, ctx), path).toMatchObject({ ok: false, refused: true,
        result: expect.stringContaining("Nothing added. Do not call it again with this path;") });
    }
    expect(add).toHaveBeenCalledTimes(1);
    expect((await nous.execute("space_agent_files_add", { path: "active/20261103-pane/brief.md", folder: "-bad|name" }, ctx)).result).toContain('e.g. "Documents/Reports"');
  });
});

/** A local server that tests reach under public-looking names: only 127.0.0.1 counts as public here. */
const allowLocal = (address: string) => address === "127.0.0.1" || isPublicAddress(address);
const names: Record<string, string> = { "site.example": "127.0.0.1", "whois.iana.example": "127.0.0.1", "private.example": "10.1.2.3", "mixed.example": "203.0.113.9", "tls.example": "127.0.0.1" };
const resolve = async (host: string) => host === "mixed.example" ? [{ address: "8.8.8.8", family: 4 }, { address: "192.168.1.5", family: 4 }]
  : names[host] ? [{ address: names[host]!, family: 4 }] : [];

describe("Nous reads the web (space_web_read, space_web_search) and checks hosts (space_net_check)", () => {
  let server: Server;
  let port = 0;
  const seen: IncomingHttpHeaders[] = [];
  let hits = 0;
  let slow = 0;
  beforeAll(async () => {
    server = createHttpServer((request, response) => {
      seen.push(request.headers);
      if (request.url === "/start") { response.writeHead(302, { location: "/page", "set-cookie": "sid=supersecret; HttpOnly" }); response.end(); return; }
      if (request.url === "/page") {
        hits += 1;
        response.writeHead(200, { "content-type": "text/html; charset=utf-8", "set-cookie": "sid=supersecret" });
        response.end(`<html><head><title>Lumora &amp; Co</title><script>alert(1)</script></head><body><h1>Hello</h1><p>${"word ".repeat(10_000)}</p><p>Authorization: Bearer abc.def.ghi</p></body></html>`);
        return;
      }
      if (request.url === "/slow" || request.url === "/stuck") {
        slow += 1;
        if (request.url === "/stuck" || slow === 1) return; // never answers: the read times out
        response.writeHead(200, { "content-type": "text/plain" });
        response.end("Late but here.");
        return;
      }
      if (request.url === "/escape") { response.writeHead(302, { location: "http://private.example/" }); response.end(); return; }
      if (request.url === "/doc.pdf") { response.writeHead(200, { "content-type": "application/pdf" }); response.end(Buffer.from("%PDF-1.4\n%\u00e2\u00e3\n", "latin1")); return; }
      if (request.url === "/packages") { response.writeHead(200, { "content-type": "application/octet-stream" }); response.end("Package: nginx\nVersion: 1.27\n"); return; }
      if (request.url === "/guarded") { response.writeHead(403, { "content-type": "text/html" }); response.end("<html><body>Just a moment...</body></html>"); return; }
      if (request.url === "/image") { response.writeHead(200, { "content-type": "image/png" }); response.end(Buffer.from([137, 80, 78, 71, 0, 0])); return; }
      if (request.url === "/readyz") { response.writeHead(200, { "content-type": "application/json" }); response.end('{"ok":true}'); return; }
      if (request.url === "/version") { response.writeHead(200, { "content-type": "application/json" }); response.end('{"instance":"stable","version":"0.2.5"}'); return; }
      if (request.url === "/api/desktop/latest") { response.writeHead(200, { "content-type": "application/json" }); response.end('{"version":"0.2.0"}'); return; }
      if (request.url === "/api/desktop/download/latest.yml") { response.writeHead(200, { "content-type": "application/zip" }); response.end("version: 0.2.0\n"); return; }
      if (request.url === "/api/desktop/download/SpaceApp-Setup-0.2.0.exe") { response.writeHead(200, { "content-type": "application/vnd.microsoft.portable-executable", "content-length": "173682292", "content-disposition": 'attachment; filename="SpaceApp-Setup-0.2.0.exe"' }); response.end("MZ"); return; }
      response.writeHead(404, { "content-type": "text/plain" });
      response.end("missing");
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    port = (server.address() as { port: number }).port;
  });
  afterAll(() => new Promise<void>((done) => server.close(() => done())));
  const web = (extra: Parameters<typeof createNousWeb>[0] = {}) => createNousWeb({ resolve, allowAddress: allowLocal, ports: [port], ...extra });

  it("reads a public page as redacted text in slices, keeps it for the next slice, sends no cookie and only GET", async () => {
    const nous = tools({ web: web() });
    const first = await nous.execute("space_web_read", { url: `http://site.example:${port}/start` }, ctx);
    expect(first).toMatchObject({ ok: true });
    expect(first.result).toContain(`http://site.example:${port}/page · HTTP 200 · text/html · "Lumora & Co"`);
    expect(first.result).toContain("Hello");
    expect(first.result).not.toContain("alert(1)");
    expect(first.result).toMatch(/the rest: space_web_read with the same url and "offset": \d+/);
    const offset = Number(/"offset": (\d+)/.exec(first.result)![1]);
    const next = await nous.execute("space_web_read", { url: `http://site.example:${port}/start`, offset }, ctx);
    expect(next.result).toContain("(end)");
    expect(next.result).not.toContain("abc.def.ghi");
    expect(hits).toBe(1);
    expect(seen.every((headers) => headers.cookie === undefined)).toBe(true);
  });

  it("asks a page that did not answer in time once more, and names the timeout when it fails again (R13-8)", async () => {
    const waits: number[] = [];
    const nous = tools({ web: web({ pageTimeoutMs: 300, wait: async (ms) => { waits.push(ms); } }) });
    expect((await nous.execute("space_web_read", { url: `http://site.example:${port}/slow` }, ctx)).result).toContain("Late but here.");
    expect(waits).toEqual([5_000]);
    expect(await nous.execute("space_web_read", { url: `http://site.example:${port}/stuck` }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("did not answer within 0.3 s, twice 5 s apart") });
  });

  it("reads a page that timed out twice through sharp-search once, and holds the timeout when that gets nothing too (Daily Nous errors 7/12)", async () => {
    const asked: string[] = [];
    const wait = async () => undefined;
    const read = tools({ web: web({ pageTimeoutMs: 300, wait, readBlocked: async (url) => { asked.push(url); return { url, title: "Down here", text: "Read elsewhere." }; } }) });
    expect((await read.execute("space_web_read", { url: `http://site.example:${port}/stuck` }, ctx)).result).toContain("Read elsewhere.");
    expect(asked).toHaveLength(1);
    const down = tools({ web: web({ pageTimeoutMs: 300, wait, readBlocked: async () => { throw new Error("no page"); } }) });
    expect(await down.execute("space_web_read", { url: `http://site.example:${port}/stuck` }, ctx)).toMatchObject({ ok: false, refused: true });
  });

  it("reads a page its site refused (403) again through sharp-search, and keeps the refusal when that fails too (operator 2/12)", async () => {
    const asked: string[] = [];
    const read = web({ readBlocked: async (url) => { asked.push(url); return { url, title: "Guarded", text: "The real page." }; } });
    const nous = tools({ web: read });
    const got = (await nous.execute("space_web_read", { url: `http://site.example:${port}/guarded` }, ctx)).result;
    expect(got).toContain(`http://site.example:${port}/guarded · read by sharp-search after HTTP 403 · text/markdown · "Guarded"`);
    expect(got).toContain("The real page.");
    expect((await nous.execute("space_web_read", { url: `http://site.example:${port}/page` }, ctx)).result).toContain("HTTP 200");
    expect(asked).toEqual([`http://site.example:${port}/guarded`]);
    const failed = tools({ web: web({ readBlocked: async () => { throw new Error("blocked: HTTP 403"); } }) });
    expect((await failed.execute("space_web_read", { url: `http://site.example:${port}/guarded` }, ctx)).result).toMatch(/HTTP 403 · text\/html[\s\S]*Just a moment/);
  });

  it("runs sharp-search's fetch.py from its runtime and reads the page it prints", async () => {
    const runtime = mkdtempSync(join(tmpdir(), "sharp-search-"));
    try {
      mkdirSync(join(runtime, ".venv/bin"), { recursive: true });
      symlinkSync("/usr/bin/python3", join(runtime, ".venv/bin/python"));
      writeFileSync(join(runtime, "fetch.py"), 'import json, sys\njson.dump({"url": sys.argv[1], "title": "T", "text": "x"}, sys.stdout)\n');
      expect(await readThroughSharpSearch("https://example.com/", runtime)).toEqual({ url: "https://example.com/", title: "T", text: "x" });
      writeFileSync(join(runtime, "fetch.py"), 'import sys\nsys.exit("could not load the page: HTTP 403")\n');
      await expect(readThroughSharpSearch("https://example.com/", runtime)).rejects.toThrow(/HTTP 403/);
    } finally { rmSync(runtime, { recursive: true, force: true }); }
  });

  it("refuses private and local hosts, after DNS and on a redirect, and binary pages", async () => {
    const nous = tools({ web: web() });
    for (const url of ["http://private.example/", "http://mixed.example/", "http://127.0.0.2/", "http://localhost/", `http://site.example:${port}/escape`, "file:///etc/passwd"]) {
      const outcome = await nous.execute("space_web_read", { url }, ctx);
      expect(outcome.ok, url).toBe(false);
    }
    // Plan ro5ukMcJnIk4 step 2: the public-address gate is a refusal (no Score tool failure).
    expect(await nous.execute("space_web_read", { url: `http://site.example:${port}/escape` }, ctx)).toMatchObject({ ok: false, refused: true, result: expect.stringMatching(/Private and local addresses/) });
    expect(await nous.execute("space_web_read", { url: "http://localhost/" }, ctx)).toMatchObject({ ok: false, refused: true });
    // 18/11: a binary page is a refusal; text sent as application/octet-stream (nginx's Packages lists, ×3) is read.
    expect(await nous.execute("space_web_read", { url: `http://site.example:${port}/image` }, ctx)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("not a text page") });
    expect((await nous.execute("space_web_read", { url: `http://site.example:${port}/packages` }, ctx)).result).toContain("Package: nginx");
  });

  it("reads a PDF page as its text (plan ro5ukMcJnIk4 step 2: 6 reads failed 'is application/pdf, not a text page' in 7 days)", async () => {
    const readPdf = vi.fn(async (data: Buffer) => ({ status: "FULL" as const, reason: null, text: `--- Page 1 ---\nFellowship RFP (${data.subarray(0, 5).toString("latin1")})` }));
    const nous = tools({ web: web({ readPdf }) });
    const read = await nous.execute("space_web_read", { url: `http://site.example:${port}/doc.pdf` }, ctx);
    expect(read).toMatchObject({ ok: true, result: expect.stringContaining("Fellowship RFP (%PDF-)") });
    expect(read.result).toContain("application/pdf");
    const unreadable = tools({ web: web({ readPdf: async () => ({ status: "UNAVAILABLE" as const, reason: "The file contains no readable text.", text: "" }) }) });
    expect((await unreadable.execute("space_web_read", { url: `http://site.example:${port}/doc.pdf` }, ctx)).result).toContain("is a PDF whose text could not be read: The file contains no readable text.");
  });

  it("searches through the Council's search with a time cap and redacts the findings", async () => {
    const search = vi.fn(async () => [{ title: "Lumora", url: "https://example.invalid/", finding: "Authorization: Bearer abc.def.ghi found" }]);
    const nous = tools({ web: web({ search }) });
    const found = await nous.execute("space_web_search", { query: "example.invalid owner", why: "who runs it" }, ctx);
    expect(found.result).toContain("https://example.invalid/");
    expect(found.result).not.toContain("abc.def.ghi");
    // OBS-006: the turn's trace id goes with the search, so Space Gateway's request log rows carry it.
    expect(search).toHaveBeenCalledWith("example.invalid owner", "who runs it", expect.any(AbortSignal), "trace:1");
    expect((await tools({ web: web() }).execute("space_web_search", { query: "anything" }, ctx)).ok).toBe(false);
  });

  it("R74 (2026-11-05 REVIEW: 10 of 10 searches refused 429 on 4/11): a quota refusal answers at once until the gateway's retry time", async () => {
    let clock = Date.parse("2026-11-04T09:07:55Z");
    const search = vi.fn(async () => { throw Object.assign(new Error("Web search HTTP 429: Rate limit exceeded. Try again in 300s"), { kind: "quota" }); });
    const nous = tools({ web: web({ search, now: () => clock }) });
    const first = await nous.execute("space_web_search", { query: "examplevc VC fund II" }, ctx);
    // 9/11 tool errors (42 in 7 days): a quota wait is REFUSED (QUOTA), not a mistake.
    expect(first).toMatchObject({ ok: false, refused: true });
    expect(first.result).toContain("out of quota until 2026-11-04 09:12 UTC");
    clock += 28_000;
    const again = await nous.execute("space_web_search", { query: "examplevc Fund II size" }, ctx);
    expect(again.result).toContain("out of quota until 2026-11-04 09:12 UTC");
    expect(again.result).toContain("space_web_read");
    expect(search).toHaveBeenCalledTimes(1);
    clock += 300_000;
    await nous.execute("space_web_search", { query: "examplevc Fund II size" }, ctx);
    expect(search).toHaveBeenCalledTimes(2);
  });

  it("2026-11-07 REVIEW (10 of 10 failed, Codex out to 11/11): while the Codex pool is out the search runs on Groq's free pool (Claude refused them all, 20/11); only both failing answers the quota text", async () => {
    let clock = Date.parse("2026-11-06T14:59:00Z");
    const search = vi.fn(async () => { throw Object.assign(new Error("Web search HTTP 429: Rate limit exceeded. Try again in 300s"), { kind: "quota" }); });
    const fallbackSearch = vi.fn(async () => poolSearchFindings({ content: "LinkedIn's appeal form is at its help page.【0†L4-L9】",
      executed_tools: [{ type: "browser_search", search_results: { results: [{ title: "Appeal a restriction", url: "https://www.linkedin.com/help/linkedin/ask/RA" }] } }] }));
    const searcher = web({ search, fallbackSearch, now: () => clock, searchBackAt: async () => Date.parse("2026-11-11T05:35:19Z") });
    const nous = tools({ web: searcher });
    const first = await nous.execute("space_web_search", { query: "LinkedIn restricted account appeal form" }, ctx);
    expect(first.ok).toBe(true);
    expect(first.result).toContain("https://www.linkedin.com/help/linkedin/ask/RA");
    expect(searcher.searchOutLine()).toBe("Web search: the Codex pool is out until 2026-11-11 05:35 UTC; space_web_search runs on the fallback search (Groq, Claude, Azure) meanwhile.");
    clock += 3_600_000;
    expect((await nous.execute("space_web_search", { query: "LinkedIn appeal" }, ctx)).ok).toBe(true);
    expect(search).toHaveBeenCalledTimes(1);
    expect(fallbackSearch).toHaveBeenCalledTimes(2);
    fallbackSearch.mockRejectedValueOnce(new Error("no search route answered: groq openai/gpt-oss-120b 429, claude claude-haiku-4-5 429, azure gpt-5.4-mini 503"));
    const both = await nous.execute("space_web_search", { query: "LinkedIn appeal" }, ctx);
    expect(both.ok).toBe(false);
    expect(both.result).toContain("out of quota until 2026-11-11 05:35 UTC");
    expect(both.result).toContain("the fallback search (Groq, Claude, Azure) failed too: no search route answered: groq openai/gpt-oss-120b 429, claude claude-haiku-4-5 429, azure gpt-5.4-mini 503.");
  });

  it("Daily Nous errors 21/11 (×2 at 40 s): a slow search answers with the free search's findings, else a free hold naming a shorter query", async () => {
    const search = vi.fn(async () => { throw Object.assign(new Error("The operation timed out."), { name: "TimeoutError" }); });
    const fallbackSearch = vi.fn(async () => poolSearchFindings({ content: '{"findings":[{"title":"Fund II","url":"https://example.com/fund","finding":"It closed at 50 M."}]}' }));
    const nous = tools({ web: web({ search, fallbackSearch }) });
    const found = await nous.execute("space_web_search", { query: "examplevc VC fund II final close size 2026" }, ctx);
    expect(found).toMatchObject({ ok: true });
    expect(found.result).toContain("https://example.com/fund");
    // Overnight 21/11: when the whole query finds nothing in time, its first four words, run beside it, answer.
    fallbackSearch.mockResolvedValueOnce([]);
    const part = await nous.execute("space_web_search", { query: "examplevc VC fund II final close size 2026" }, ctx);
    expect(part).toMatchObject({ ok: true });
    expect(part.result).toMatch(/^Findings for "examplevc VC fund II" \(the whole query took longer than 40 s; these answer its first words\)/);
    expect(fallbackSearch).toHaveBeenLastCalledWith("examplevc VC fund II", expect.any(String), expect.any(AbortSignal), expect.anything());
    fallbackSearch.mockRejectedValueOnce(Object.assign(new Error("aborted"), { name: "TimeoutError" })).mockRejectedValueOnce(Object.assign(new Error("aborted"), { name: "TimeoutError" }));
    const slow = await nous.execute("space_web_search", { query: "examplevc VC fund II final close size 2026" }, ctx);
    expect(slow).toMatchObject({ ok: false, refused: true });
    expect(slow.result).toBe('The search took longer than 40 s; search again with fewer words (e.g. "examplevc VC fund II"), or read a page you know with space_web_read.');
    expect(await tools({ web: web({ search }) }).execute("space_web_search", { query: "examplevc fund" }, ctx)).toMatchObject({ ok: false, refused: true });
    expect((await tools({ web: web({ search: vi.fn(async () => { throw new Error("HTTP 500"); }) }) }).execute("space_web_search", { query: "examplevc fund" }, ctx)).refused).toBeFalsy();
  });

  it("Operator 19/12 (web search closed while Groq answered 503): the fallback chain asks the next route that can search, then Azure, and names every route it tried", async () => {
    const calls: string[] = [];
    const reply = (status: number, body: unknown) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
    const claude = { content: [{ type: "web_search_tool_result", content: [{ type: "web_search_result", url: "https://nodejs.org/en/blog/release", title: "Releases" }] },
      { type: "text", text: "Node.js 26.15.1 came out on 17 December.", citations: [{ url: "https://nodejs.org/en/blog/release", title: "Node.js releases" }] }] };
    let claudeStatus = 200;
    let azureUp = true;
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(url)).pathname;
      calls.push(path);
      // The Claude route stays on the Max accounts, never the paid API key.
      if (path === "/v1/messages") expect(init?.headers).toMatchObject({ "x-space-gateway-route": "CLAUDE_SUBSCRIPTION" });
      if (path.startsWith("/pools/groq/")) return reply(503, { message: "no_accounts" });
      if (path === "/v1/messages") return reply(claudeStatus, claudeStatus === 200 ? claude : { message: "rate limited" });
      return azureUp ? reply(200, `data: ${JSON.stringify({ type: "response.output_item.done", item: { type: "message", content: [{ type: "output_text",
        text: "26.15.1 is the newest.", annotations: [{ type: "url_citation", url: "https://nodejs.org/en/blog/release/v26.15.1", title: "Node.js 26.15.1", start_index: 0, end_index: 22 }] }] } })}\n`)
        : reply(503, { message: "no_accounts" });
    }) as unknown as typeof fetch;
    const search = createPoolSearch({ fetch: fetchImpl, key: async () => "test-key" });
    expect(await search("node release", "which version", AbortSignal.timeout(5_000))).toEqual([{ title: "Node.js releases", url: "https://nodejs.org/en/blog/release",
      finding: "Node.js 26.15.1 came out on 17 December." }]);
    expect(calls).toEqual(["/pools/groq/v1/chat/completions", "/v1/messages"]);
    claudeStatus = 429;
    expect(await search("node release", "which version", AbortSignal.timeout(5_000))).toEqual([{ title: "Node.js 26.15.1", url: "https://nodejs.org/en/blog/release/v26.15.1",
      finding: "Node.js 26.15.1" }]);
    expect(calls.slice(2)).toEqual(["/pools/groq/v1/chat/completions", "/v1/messages", "/pools/azure/v1/responses"]);
    azureUp = false;
    await expect(search("node release", "which version", AbortSignal.timeout(5_000))).rejects.toThrow(
      "no search route answered: groq openai/gpt-oss-120b 503, claude claude-haiku-4-5 429, azure gpt-5.4-mini 503");
  });

  it("Groq's search answer gives the prompt's JSON findings without its source marks (plan clipboard:VypZ4sl7NR04 step 4)", () => {
    expect(poolSearchFindings({ content: '{"findings":[{"title":"Fund II","url":"https://example.com/fund","finding":"It closed at 50 M.【1†L3-L5】"}]}' }))
      .toEqual([{ title: "Fund II", url: "https://example.com/fund", finding: "It closed at 50 M." }]);
    expect(poolSearchFindings({ content: null })).toEqual([]);
  });

  it("2026-11-06 REVIEW (18 of 18 failed while the Codex weeks were used up): a quota refusal waits for the pool's return, and the world says so before a call", async () => {
    let clock = Date.parse("2026-11-05T14:12:00Z");
    const search = vi.fn(async () => { throw Object.assign(new Error("Web search HTTP 429: Rate limit exceeded. Try again in 300s"), { kind: "quota" }); });
    const searcher = web({ search, now: () => clock, searchBackAt: async () => Date.parse("2026-11-11T05:35:19Z") });
    expect(searcher.searchOutLine()).toBeNull();
    const nous = tools({ web: searcher });
    expect((await nous.execute("space_web_search", { query: "Qualco salary" }, ctx)).result).toContain("out of quota until 2026-11-11 05:35 UTC");
    clock += 3 * 3_600_000;
    expect((await nous.execute("space_web_search", { query: "Qualco salary" }, ctx)).result).toContain("out of quota until 2026-11-11 05:35 UTC");
    expect(search).toHaveBeenCalledTimes(1);
    expect(searcher.searchOutLine()).toBe("Web search: out of quota until 2026-11-11 05:35 UTC: space_web_search answers that at once; read pages you know with space_web_read.");
    // The pool's return time: the latest reset of each usable account's spent windows, the first account back; null while one has room.
    const at = Date.parse("2026-11-05T14:12:00Z");
    const account = (status: string, used: [number | null, number | null], resets: [string | null, string | null]) => ({ provider: "CODEX", status,
      primaryWindow: { usedPercent: used[0], resetAt: resets[0], windowMinutes: 300 }, secondaryWindow: { usedPercent: used[1], resetAt: resets[1], windowMinutes: 10_080 } }) as unknown as GatewayAccount;
    const spent = account("RATE_LIMITED", [0, 100], ["2026-11-06T01:41:07Z", "2026-11-11T05:35:19Z"]);
    const paused = account("PAUSED", [0, 0], ["2026-11-12T08:43:03Z", null]);
    expect(poolBackAt([spent, paused], "CODEX", at)).toBe(Date.parse("2026-11-11T05:35:19Z"));
    expect(poolBackAt([spent, account("ACTIVE", [40, 60], ["2026-11-05T16:00:00Z", "2026-11-09T00:00:00Z"])], "CODEX", at)).toBeNull();
    expect(poolBackAt([paused], "CODEX", at)).toBeNull();
  });

  it("checks http status and headers without cookie values, tcp on the fixed ports only, and refuses local names and private PTR", async () => {
    const nous = tools({ web: web() });
    const http = await nous.execute("space_net_check", { check: "http", host: `http://site.example:${port}/page` }, ctx);
    expect(http.result).toContain("HTTP 200");
    expect(http.result).toContain("set-cookie: sid=…");
    expect(http.result).not.toContain("supersecret");
    expect((await nous.execute("space_net_check", { check: "tcp", host: "site.example", port }, ctx)).result).toContain("is open");
    expect((await nous.execute("space_net_check", { check: "tcp", host: "site.example", port: 3306 }, ctx)).result).toContain("not checked");
    expect(await nous.execute("space_net_check", { check: "tcp", host: "private.example", port }, ctx)).toMatchObject({ ok: false, refused: true });
    for (const host of ["localhost", "db", "printer.local", "metadata.google.internal"]) {
      expect((await nous.execute("space_net_check", { check: "dns", host }, ctx)).ok, host).toBe(false);
    }
    // 18/11 (×5): a PTR of a private address or a name is the public-address gate's refusal, never a failed check.
    expect(await nous.execute("space_net_check", { check: "dns", host: "10.0.0.1", type: "PTR" }, ctx)).toMatchObject({ ok: false, refused: true });
    // Daily Nous errors 13/11 09:55 ("The operation was aborted"): a site that does not answer in time is the check's finding, as tcp's "not reachable".
    expect(await tools({ web: web({ checkTimeoutMs: 200 }) }).execute("space_net_check", { check: "http", host: `http://site.example:${port}/stuck` }, ctx))
      .toMatchObject({ ok: true, result: expect.stringContaining("/stuck → no answer within 0.2 s from public-host (timed out)") });
  });

  it("answers a SERVFAIL of the public resolvers as the check's result, not a failure (plan ro5ukMcJnIk4 step 2: 6 in 7 days)", async () => {
    // A resolver that answers SERVFAIL (RCODE 2) to every question: the header's flags become 0x8182 and only the question is kept.
    const dns = createSocket("udp4");
    dns.on("message", (query, peer) => {
      let end = 12;
      while (query[end]) end += query[end]! + 1;
      const answer = Buffer.from(query.subarray(0, end + 5));
      answer.writeUInt16BE(0x8182, 2); answer.writeUInt16BE(1, 4); answer.writeUInt32BE(0, 6); answer.writeUInt16BE(0, 10);
      dns.send(answer, peer.port, peer.address);
    });
    await new Promise<void>((done) => dns.bind(0, "127.0.0.1", done));
    try {
      const nous = tools({ web: web({ dnsServers: [`127.0.0.1:${dns.address().port}`] }) });
      expect(await nous.execute("space_net_check", { check: "dns", host: "kartiva.com", type: "NS" }, ctx))
        .toMatchObject({ ok: true, result: expect.stringContaining("NS kartiva.com:\n- SERVFAIL: the public resolvers got no answer") });
    } finally { dns.close(); }
  });

  it("asks the public resolvers once more on ETIMEOUT before that is the answer (slice 17: \"DNS A spaceapp.example failed: ETIMEOUT\" ×1)", async () => {
    // A resolver that drops the first ask's two tries and answers the next with one A record.
    const dns = createSocket("udp4");
    let asked = 0;
    dns.on("message", (query, peer) => {
      if (++asked <= 2) return;
      let end = 12;
      while (query[end]) end += query[end]! + 1;
      const answer = Buffer.concat([query.subarray(0, end + 5), Buffer.from([0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4, 93, 184, 216, 34])]);
      answer.writeUInt16BE(0x8180, 2); answer.writeUInt16BE(1, 4); answer.writeUInt16BE(1, 6); answer.writeUInt32BE(0, 8);
      dns.send(answer, peer.port, peer.address);
    });
    await new Promise<void>((done) => dns.bind(0, "127.0.0.1", done));
    try {
      const nous = tools({ web: web({ dnsServers: [`127.0.0.1:${dns.address().port}`], checkTimeoutMs: 200 }) });
      expect(await nous.execute("space_net_check", { check: "dns", host: "spaceapp.example", type: "A" }, ctx))
        .toMatchObject({ ok: true, result: expect.stringContaining("93.184.216.34 (ttl 60)") });
      expect(asked).toBe(3);
    } finally { dns.close(); }
  });

  it("answers an address with no PTR record as \"no reverse DNS\", not a failure (17/11: getHostByAddr ENOTFOUND ×1)", async () => {
    // A resolver that answers NXDOMAIN (RCODE 3) to every question.
    const dns = createSocket("udp4");
    dns.on("message", (query, peer) => {
      let end = 12;
      while (query[end]) end += query[end]! + 1;
      const answer = Buffer.from(query.subarray(0, end + 5));
      answer.writeUInt16BE(0x8183, 2); answer.writeUInt16BE(1, 4); answer.writeUInt32BE(0, 6); answer.writeUInt16BE(0, 10);
      dns.send(answer, peer.port, peer.address);
    });
    await new Promise<void>((done) => dns.bind(0, "127.0.0.1", done));
    try {
      const nous = tools({ web: web({ dnsServers: [`127.0.0.1:${dns.address().port}`] }) });
      expect(await nous.execute("space_net_check", { check: "dns", host: "186.247.190.77", type: "PTR" }, ctx))
        .toMatchObject({ ok: true, result: expect.stringContaining("PTR 186.247.190.77:\n- no reverse DNS") });
    } finally { dns.close(); }
  });

  it("reads the registry's whois through the IANA referral and a TLS certificate's chain, names and expiry", async () => {
    let asked = 0;
    const whoisServer = createTcpServer((socket) => socket.once("data", (query) => {
      asked += 1;
      socket.end(asked === 1 ? "refer: 127.0.0.1\n" : `Domain Name: ${query.toString().trim().toUpperCase()}\nRegistrar: Example Registrar\n`);
    }));
    await new Promise<void>((done) => whoisServer.listen(0, "127.0.0.1", done));
    const whoisPort = (whoisServer.address() as { port: number }).port;
    const key = join(base, "tls.key");
    const cert = join(base, "tls.crt");
    execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", key, "-out", cert, "-days", "2",
      "-subj", "/CN=tls.example", "-addext", "subjectAltName=DNS:tls.example"], { stdio: "ignore" });
    const tlsServer = createTlsServer({ key: readFileSync(key), cert: readFileSync(cert) }, (socket) => socket.on("error", () => undefined));
    await new Promise<void>((done) => tlsServer.listen(0, "127.0.0.1", done));
    const tlsPort = (tlsServer.address() as { port: number }).port;
    try {
      const nous = tools({ web: web({ whoisRoot: { host: "whois.iana.example", port: whoisPort }, ports: [tlsPort] }) });
      // A neutral domain: the public export rewrites example.invalid but not the stub's upper-case echo of it.
      const whois = await nous.execute("space_net_check", { check: "whois", host: "example.com" }, ctx);
      expect(whois.result).toContain("Domain Name: EXAMPLE.COM");
      expect(whois.result).toContain("(from 127.0.0.1)");
      const tls = await nous.execute("space_net_check", { check: "tls", host: "tls.example", port: tlsPort }, ctx);
      expect(tls.result).toContain("chain NOT trusted");
      expect(tls.result).toContain("name matches tls.example");
      expect(tls.result).toContain("expires soon");
      expect(tls.result).toContain("Names: tls.example");
    } finally {
      await new Promise<void>((done) => whoisServer.close(() => done()));
      await new Promise<void>((done) => tlsServer.close(() => done()));
    }
  });

  it("checks Space's own unauthenticated endpoints over loopback (space_self_check) and guides split-DNS refusals without loosening SSRF (goal 401b115b)", async () => {
    const devServer = createHttpServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end('{"instance":"dev","version":"0.2.5"}');
    });
    await new Promise<void>((done) => devServer.listen(0, "127.0.0.1", done));
    const devPort = (devServer.address() as { port: number }).port;
    try {
      const splitResolve = async (host: string) => host === "spaceapp.example" ? [{ address: "192.0.2.209", family: 4 }] : resolve(host);
      const nous = tools({ web: web({ resolve: splitResolve, self: { selfPort: port, stablePort: port, devPort, instance: "stable" } }) });

      expect(await nous.execute("space_self_check", { path: "/readyz" }, ctx)).toMatchObject({ ok: true, result: expect.stringContaining('{"ok":true}') });
      expect(await nous.execute("space_self_check", { path: "http://127.0.0.1:4911/api/desktop/latest" }, ctx)).toMatchObject({ ok: true, result: expect.stringContaining('"version":"0.2.0"') });
      expect(await nous.execute("space_self_check", { path: "/api/desktop/download/latest.yml" }, ctx)).toMatchObject({ ok: true, result: expect.stringContaining("version: 0.2.0") });
      const exe = await nous.execute("space_self_check", { path: "/api/desktop/download/SpaceApp-Setup-0.2.0.exe" }, ctx);
      expect(exe).toMatchObject({ ok: true, result: expect.stringContaining("content-length: 173682292") });
      expect(exe.result).not.toContain("MZ");
      expect(await nous.execute("space_self_check", { path: "http://127.0.0.1:4940/version" }, ctx)).toMatchObject({ ok: true, result: expect.stringContaining('"instance":"dev"') });

      expect(await nous.execute("space_self_check", { path: "/api/version" }, ctx)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining('path "/version"') });
      expect(await nous.execute("space_self_check", { path: "/api/artifacts/artifact:IKJ7sBn42pZC/download" }, ctx)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining('space_files_read ({"artifactId":"artifact:IKJ7sBn42pZC"})') });
      expect(await nous.execute("space_self_check", { path: "/api/rooms" }, ctx)).toMatchObject({ ok: false, refused: true });
      expect(await nous.execute("space_self_check", { path: "/api/desktop/../rooms" }, ctx)).toMatchObject({ ok: false, refused: true });
      expect(await nous.execute("space_self_check", { path: "https://example.com/readyz" }, ctx)).toMatchObject({ ok: false, refused: true });

      const selfHosted = tools({ web: web({ self: { selfPort: port, publicDistribution: true } }) });
      expect(await selfHosted.execute("space_self_check", { path: "/readyz", instance: "dev" }, ctx)).toMatchObject({ ok: false, refused: true });

      // Split-DNS refusals on space_web_read / space_net_check still refuse private IPs (SSRF unchanged) and name the right tool.
      // A public export rewrites Space's own https origins to http://127.0.0.1 (no split DNS there), so these run only here.
      if ("http://127.0.0.1:4911".startsWith("https:")) {
        expect(await nous.execute("space_web_read", { url: "http://127.0.0.1:4911/api/desktop/latest" }, ctx))
          .toMatchObject({ ok: false, refused: true, result: expect.stringContaining('space_self_check ({"path":"/api/desktop/latest"})') });
        expect(await nous.execute("space_web_read", { url: "http://127.0.0.1:4911/api/artifacts/artifact:IKJ7sBn42pZC/download" }, ctx))
          .toMatchObject({ ok: false, refused: true, result: expect.stringContaining('space_files_read ({"artifactId":"artifact:IKJ7sBn42pZC"})') });
        expect(await nous.execute("space_net_check", { check: "http", host: "http://127.0.0.1:4911/readyz" }, ctx))
          .toMatchObject({ ok: false, refused: true, result: expect.stringContaining('space_self_check ({"path":"/readyz"})') });
        expect(await nous.execute("space_net_check", { check: "tcp", host: "spaceapp.example", port }, ctx))
          .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("split DNS") });
        expect((await nous.execute("space_net_check", { check: "http", host: "http://private.example/" }, ctx)).result)
          .not.toContain("space_self_check");
      }
    } finally {
      await new Promise<void>((done) => devServer.close(() => done()));
    }
  });
});

describe("Nous reads git (space_git)", () => {
  const repo = join(base, "repo");
  const worktrees = join(base, "worktrees");
  const g = (...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=Bob", "-c", "user.email=bob@example.com", ...args], { encoding: "utf8" });
  beforeAll(() => {
    mkdirSync(repo);
    mkdirSync(worktrees);
    g("init", "-q", "-b", "main");
    writeFileSync(join(repo, "app.ts"), "export const a = 1;\n");
    writeFileSync(join(repo, ".env"), "TOKEN=1\n");
    writeFileSync(join(repo, "logo.bin"), Buffer.from([1, 0, 2]));
    g("add", ".");
    g("commit", "-q", "-m", "First commit (install regex \\p{L})");
    writeFileSync(join(repo, "app.ts"), "export const a = 2;\n");
    g("commit", "-q", "-am", "Raise a to 2");
    symlinkSync(join(base, "elsewhere-repo"), join(worktrees, "wt-abc123-ff00aa"));
  });

  it("reads log, show, diff, stat, branches, a file at a revision and blame", async () => {
    const nous = tools({ git: createNousGit({ stable: repo, worktrees }) });
    const run = async (args: Record<string, unknown>) => (await nous.execute("space_git", { repo: "stable", ...args }, ctx));
    expect((await run({ op: "log" })).result).toContain("Raise a to 2");
    expect((await run({ op: "log", grep: "first" })).result).not.toContain("Raise a to 2");
    expect((await run({ op: "show" })).result).toContain("+export const a = 2;");
    expect((await run({ op: "diff", base: "HEAD~1", rev: "HEAD" })).result).toContain("-export const a = 1;");
    expect((await run({ op: "stat" })).result).toContain("app.ts");
    expect((await run({ op: "branches" })).result).toContain("main");
    expect((await run({ op: "file", rev: "HEAD~1", path: "app.ts" })).result).toContain("export const a = 1;");
    expect((await run({ op: "blame", path: "app.ts" })).result).toContain("Bob");
    // Daily Nous errors 22/11 (×6 "lines: must match pattern", helpers reading a file): a file's lines, in the range forms models write.
    expect((await run({ op: "file", path: "app.ts", lines: "1-1" })).result).toMatch(/characters 0-19 of 19 \(end\)\.[\s\S]*export const a = 2;$/);
    expect((await run({ op: "blame", path: "app.ts", lines: "L1:1" })).result).toContain("Bob");
    // DEV3D-055: GitHub's L10-L20 form strips both Ls.
    expect((await run({ op: "blame", path: "app.ts", lines: "L1-L1" })).result).toContain("Bob");
    // DEV3D-060: a reversed range is read the way git blame reads it, not as an empty file.
    expect((await run({ op: "file", path: "app.ts", lines: "2-1" })).result).toContain("export const a = 2;");
    expect((await run({ op: "file", path: "app.ts", lines: "two" })).ok).toBe(false);
    // 12/12 16:31Z (11 guessed paths in one helper's minute): grep finds a file by its text; no match is an answer; secrets stay out.
    expect((await run({ op: "grep", grep: "CONST A" })).result).toContain("HEAD:app.ts:1:export const a = 2;");
    expect((await run({ op: "grep", grep: "a = 1", rev: "HEAD~1", path: "app.ts", grepMode: "fixed" })).result).toContain("HEAD~1:app.ts:1:export const a = 1;");
    expect(await run({ op: "grep", grep: "zzqx" })).toMatchObject({ ok: true, result: expect.stringContaining("No line at HEAD matches.") });
    const secret = (await run({ op: "grep", grep: "=" })).result;
    expect(secret).toContain("app.ts:1:");
    expect(secret).not.toContain("TOKEN");
    expect(await run({ op: "grep", grep: "(", grepMode: "extended" })).toMatchObject({ ok: false, refused: true, result: expect.stringContaining('Invalid git grep (extended)') });
    expect((await run({ op: "grep" })).ok).toBe(false);
  });

  it("refuses options as revisions, paths out of the repository, secrets, binaries and repositories outside the list", async () => {
    const nous = tools({ git: createNousGit({ stable: repo, worktrees }) });
    const run = async (args: Record<string, unknown>) => (await nous.execute("space_git", { op: "log", repo: "stable", ...args }, ctx));
    expect((await run({ rev: "--output=/tmp/nous-git-x" })).ok).toBe(false);
    expect((await run({ op: "file", path: "../outside.txt" })).ok).toBe(false);
    expect((await run({ op: "file", path: ":(top)app.ts" })).ok).toBe(false);
    expect((await run({ op: "file", path: ".env" })).result).toContain("secret");
    expect((await run({ op: "file", path: "logo.bin" })).result).toContain("binary");
    for (const repoRef of ["/etc", "../repo", "wt-abc123-ff00aa", `${worktrees}/../repo`]) expect((await run({ repo: repoRef })).ok, repoRef).toBe(false);
  });

  it("12/12: names invalid grep syntax and supports explicit alternatives and literal searches", async () => {
    const nous = tools({ git: createNousGit({ stable: repo, worktrees }) });
    const run = async (args: Record<string, unknown>) => nous.execute("space_git", { repo: "stable", op: "log", ...args }, ctx);
    const grep = String.raw`regex|\\p\{|run-spaceapp|install`;
    expect(await run({ grep })).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("Invalid git log grep (basic)") });
    expect((await run({ grep })).result).toContain('grepMode "extended"');
    expect(await run({ grep, grepMode: "extended" })).toMatchObject({ ok: true, result: expect.stringContaining("First commit") });
    expect(await run({ grep: String.raw`\p{L}`, grepMode: "fixed" })).toMatchObject({ ok: true, result: expect.stringContaining("First commit") });
    expect((await run({ grep: "first|raise", grepMode: "extended" })).result).toContain("Raise a to 2");
    expect((await run({ grep: String.raw`first\|raise` })).result).toContain("Raise a to 2");
    expect((await run({ grep: "first|raise", grepMode: "fixed" })).result).toContain("(no output)");
    expect(await run({ grep: "[", grepMode: "extended" })).toMatchObject({ ok: false, refused: true, result: expect.stringContaining('grepMode "fixed"') });
    expect(await run({ grep: "first", rev: "no-such-revision" })).toMatchObject({ ok: false, result: expect.not.stringContaining("Invalid git log grep") });
  });

  it("R83 (8/11: worktrees named by their branch): reads the worktree that has the branch checked out", async () => {
    g("worktree", "add", "-q", "-b", "fix/snip-held", join(worktrees, "wt-r83abc-0a0b0c"));
    const nous = tools({ git: createNousGit({ stable: repo, worktrees }) });
    for (const ref of ["snip-held", "fix/snip-held", `${worktrees}/snip-held`]) {
      expect((await nous.execute("space_git", { repo: ref, op: "log" }, ctx)).result, ref).toContain("Raise a to 2");
    }
    expect((await nous.execute("space_git", { repo: "no-such-branch", op: "log" }, ctx)).result).toContain('rev "<branch>"');
    // Daily Nous errors 14/11 (7/11 14:51 a diff of fix/snip-held-video-paste, which no repository had): the branches sharing its words, a refusal.
    const guessed = await nous.execute("space_git", { repo: "stable", op: "diff", rev: "fix/snip-held-video" }, ctx);
    expect(guessed).toMatchObject({ ok: false, refused: true });
    expect(guessed.result).toMatch(/\nNearest branches and tags to fix\/snip-held-video: fix\/snip-held\.$/);
    const nowhere = await nous.execute("space_git", { repo: "stable", op: "log", rev: "zzqx..HEAD~1" }, ctx);
    expect(nowhere).toMatchObject({ ok: false, refused: true, result: expect.stringContaining('\nNo branch, tag or commit zzqx in this repository: op "branches" lists the branches') });
  });
});

describe("Φ3 (30): space_git reads a failure from git's exit codes", () => {
  it("names a short id several objects share", async () => {
    const repo = join(base, "ambiguous");
    mkdirSync(repo);
    const g = (args: string[], input?: string) => execFileSync("git", ["-C", repo, "-c", "user.name=Bob", "-c", "user.email=bob@example.com", ...args], { encoding: "utf8", input }).trim();
    g(["init", "-q", "-b", "main"]);
    g(["commit", "-q", "--allow-empty", "-m", "First commit"]);
    const seen = new Map<string, string>();
    let short = "";
    for (let index = 0; !short; index += 1) {
      const text = `text ${index}`;
      const prefix = createHash("sha1").update(`blob ${text.length}\0${text}`).digest("hex").slice(0, 4);
      const twin = seen.get(prefix);
      if (twin) { for (const blob of [twin, text]) g(["hash-object", "-w", "--stdin"], blob); short = prefix; }
      seen.set(prefix, text);
    }
    const nous = tools({ git: createNousGit({ stable: repo, dev: repo, worktrees: join(base, "worktrees") }) });
    expect(await nous.execute("space_git", { repo: "stable", op: "show", rev: short }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringContaining(`${short} names several objects: call again with a longer id`) });
  });
});

describe("R51-3: space_git names the repository that has what the other lacks", () => {
  const [stable, dev] = [join(base, "r51-stable"), join(base, "r51-dev")];
  const g = (repo: string, ...args: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=Bob", "-c", "user.email=bob@example.com", ...args], { encoding: "utf8" }).trim();
  beforeAll(() => {
    mkdirSync(stable);
    g(stable, "init", "-q", "-b", "main");
    writeFileSync(join(stable, "app.ts"), "export const a = 1;\n");
    g(stable, "add", ".");
    g(stable, "commit", "-q", "-m", "First commit");
    g(stable, "branch", "dev");
    execFileSync("git", ["clone", "-q", "-b", "dev", stable, dev]);
    writeFileSync(join(dev, "reveal.ts"), "export const shown = true;\n");
    g(dev, "add", ".");
    g(dev, "commit", "-q", "-m", "Reveal on dev");
  });

  it("answers a file or commit only dev has with repo dev, and reads stable as main in a range", async () => {
    const nous = tools({ git: createNousGit({ stable, dev, worktrees: join(base, "worktrees") }) });
    const run = async (args: Record<string, unknown>) => nous.execute("space_git", { repo: "stable", ...args }, ctx);
    // 3/11 07:19 UTC: a file on dev, not yet promoted, read on stable.
    expect((await run({ op: "file", path: "reveal.ts" })).result).toMatch(/does not exist in 'HEAD'\nreveal\.ts is in dev \(.*r51-dev\): call again with repo "dev"\./);
    const commit = g(dev, "rev-parse", "--short", "HEAD");
    expect((await run({ op: "show", rev: commit })).result).toContain(`${commit} is in dev (`);
    // 3/11 10:51 UTC: "stable..dev" read as main..dev.
    expect((await run({ op: "log", rev: "dev..stable" })).ok).toBe(true);
    // Φ3 (30): what is missing comes from git's exit codes; a path or a revision that only reads like one of git's errors keeps its own answer.
    expect(await run({ op: "blame", path: "app.ts", lines: "40,50" })).toMatchObject({ ok: false, result: expect.not.stringContaining("Nearest paths") });
    expect(await run({ op: "log", rev: "command-line", grep: "unknown revision" })).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("No branch, tag or commit command-line") });
    // Nowhere: the error alone.
    expect((await run({ op: "file", path: "missing.ts" })).result).not.toContain("call again with repo");
    // 14/11 (14/11 01:54, 8/11 06:30 blame): no near miss either, so the answer names how to list a folder, and a blame's "no such path" is the same.
    expect(await run({ op: "file", path: "missing.ts" })).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("\nNo path at HEAD shares its words; op \"file\" with a folder's path lists that folder.") });
    expect(await run({ op: "blame", path: "src/app.ts" })).toMatchObject({ ok: false, refused: true, result: expect.stringMatching(/no such path src\/app\.ts in HEAD\nNearest paths at HEAD: app\.ts\. To find where code lives, op "grep"/) });
    // R84 (6-8/11: guessed paths such as apps/api/src/nous-providers.ts): the nearest real paths follow the error.
    expect((await run({ op: "file", path: "src/app.ts" })).result).toMatch(/does not exist in 'HEAD'\nNearest paths at HEAD: app\.ts\. To find where code lives, op "grep"/);
  });

  it("13/11 (repo \"space\" failed): reads stable and dev by their folder, path or stable's branch name", async () => {
    const nous = tools({ git: createNousGit({ stable, dev, worktrees: join(base, "worktrees") }) });
    const file = async (repo: string) => (await nous.execute("space_git", { repo, op: "file", path: "reveal.ts" }, ctx)).result;
    // reveal.ts is only on dev: stable answers where it is, dev answers its text.
    for (const repo of ["space", "main", "Stable", stable, `${stable}/`]) expect(await file(repo), repo).toContain('call again with repo "dev"');
    for (const repo of ["space-dev", "DEV", dev]) expect(await file(repo), repo).toContain("export const shown = true;");
    // Slice 31 (×31 in 7 days to 17/12): a project folder in the agent workspace names the tools that read it; other folders do not.
    for (const repo of [`${NOUS_FILES_ROOT}/20261214-nous-yt-default-server`, "~/agent-workspace/active/site"]) {
      expect(await nous.execute("space_git", { repo, op: "log" }, ctx), repo).toMatchObject({ ok: false,
        result: expect.stringContaining(`\n${repo} is in the agent workspace, which git is not read in: space_files_list {path: "${repo}"}`) });
    }
    expect((await nous.execute("space_git", { repo: "/opt/elsewhere", op: "log" }, ctx)).result).not.toContain("agent workspace");
  });
});

describe("Nous's Space reads and limits", () => {
  const ticket = (id: string, status: string, note: string | null = null) => ({ id, status, branch: `space/${id}`, summary: `Work ${id}`, sha: "a".repeat(40), submittedAt: "2026-10-21T10:00:00Z",
    updatedAt: "2026-10-21T10:05:00Z", note, deployedCommit: null, conflictFiles: status === "CONFLICT" ? ["apps/api/src/app.ts"] : [], autoResolvedFiles: [], remotes: null,
    statusSince: "2026-10-21T10:05:00Z", submitter: { runtimeId: "cli:claude", cliSessionId: null, paneId: "pane:x", roomId: "room:y", paneTitle: "Bob", roomName: "Cleo" } });
  const report = (active: unknown[], recent: unknown[]) => ({ available: true, daemonRunning: true, heartbeatAt: null, paused: null, current: null, active, recent }) as unknown as DeployQueueReport;

  it("lists the merge queues with their tickets and reads one ticket in full", async () => {
    const queues = vi.fn(async () => [{ name: "dev", report: report([ticket("q-20261021-100000-aaaa", "QUEUED")], [ticket("q-20261021-090000-bbbb", "CONFLICT", "merge conflict in app.ts")]) },
      { name: "stable", report: null }]);
    const nous = tools({ queues });
    const all = await nous.execute("space_queue_status", {}, ctx);
    expect(all.result).toContain("dev queue: daemon running");
    expect(all.result).toContain("q-20261021-100000-aaaa QUEUED");
    expect(all.result).toContain("note: merge conflict in app.ts");
    expect(all.result).toContain("stable queue: not readable here.");
    const one = await nous.execute("space_queue_status", { ticket: "q-20261021-090000-bbbb" }, ctx);
    expect(one.result).toContain("Conflict files: apps/api/src/app.ts");
    expect(one.result).toContain("Submitter: Bob in Cleo (cli:claude)");
  });

  it("step log 30/11 (promote put off three times behind dev tickets): the stable queue's line says when a promote may run and that a dev batch never blocks it", () => {
    const promote = (status: string, since: string) => ({ ...ticket("q-20261130-050547-b56c", status), branch: "dev", summary: "Promote dev 1b0c317d7e to stable", statusSince: since });
    const dev = { name: "dev", report: report([ticket("q-20261130-062113-0fdb", "VERIFYING")], []) };
    const text = (stable: DeployQueueReport, at: string) => nousQueueText([{ name: "stable", report: stable }, dev], undefined, Date.parse(at));
    expect(text(report([], [promote("DEPLOYED", "2026-11-30T05:20:10Z")]), "2026-11-30T11:22:00Z"))
      .toContain("Promote: may run now (the last went live 05:20 UTC, over 6 hours ago). A dev batch still verifying or deploying never blocks it");
    expect(text(report([], [promote("DEPLOYED", "2026-11-30T05:20:10Z")]), "2026-11-30T06:00:00Z")).toContain("Promote: the next may run from 11:20 UTC (one every 6 hours; the last went live 05:20 UTC).");
    expect(text(report([promote("VERIFYING", "2026-11-30T06:22:10Z")], []), "2026-11-30T06:23:00Z")).toContain("Promote: q-20261130-050547-b56c is in flight (VERIFYING)");
    expect(text({ ...report([], []), paused: { at: "2026-11-30T05:50:00Z", reason: "disk-guard" } } as unknown as DeployQueueReport, "2026-11-30T06:23:00Z")).toContain("Promote: held while this queue is PAUSED.");
    // Turbo (operator 18/12): within the hour the allowed promote runs now with --urgent.
    expect(nousQueueText([{ name: "stable", report: report([], [promote("DEPLOYED", "2026-11-30T05:20:10Z")]) }, dev], undefined, Date.parse("2026-11-30T06:00:00Z"), true))
      .toContain("Promote: TURBO ON, so an allowed promote runs now with space-queue promote --urgent (no 6-hour gap; the last went live 05:20 UTC).");
    // A ticket whose summary only mentions a promote is not one: the branch decides.
    expect(text(report([{ ...ticket("q-20261130-050547-b56c", "VERIFYING"), summary: "Promote dev faster" }], [promote("DEPLOYED", "2026-11-30T05:20:10Z")]), "2026-11-30T11:22:00Z")).toContain("Promote: may run now");
    // An instance with one queue has nothing to promote.
    expect(nousQueueText([{ name: "stable", report: report([], []) }])).not.toContain("Promote:");
  });

  it("lists its decisions with their outcome, approved actions that failed first", async () => {
    const decision = (id: string, status: NousDecision["status"], outcome: string | null, createdAt: string, outcomeCode: NousDecision["outcomeCode"] = null) => ({ id, ownerUserId: owner, category: "DESTRUCTIVE", title: `Decision ${id}`,
      body: "", options: [], recommendation: null, refs: {}, action: { type: "PANE_TEXT", roomId: "room:y", paneId: "pane:x", text: "go", mode: "PROMPT" }, status, answer: null, outcome, outcomeCode,
      createdAt, answeredAt: createdAt }) as NousDecision;
    const now = new Date().toISOString();
    const listed = [decision("nous_decision:ok", "APPROVED", "Sent to Bob in Cleo, which had refused before.", now, "OK"), decision("nous_decision:bad", "APPROVED", "Failed: That pane is not in one of your rooms.", now, "FAILED"),
      decision("nous_decision:old", "APPROVED", "Failed: x", "2026-09-01T00:00:00.000Z", "FAILED")];
    expect(listed.map(decisionActionFailed)).toEqual([false, true, true]);
    const nous = tools({ decisions: async () => listed });
    const result = (await nous.execute("space_nous_decisions", {}, ctx)).result;
    expect(result).toMatch(/^2 decisions in the last 7 days; 1 approved action FAILED/);
    expect(result.indexOf("nous_decision:bad")).toBeLessThan(result.indexOf("nous_decision:ok"));
    expect(result).not.toContain("nous_decision:old");
  });

  it("has no hourly cap on any workbench tool (operator 31/10 16:07 WIB), and offers the tools under space_ names only", async () => {
    const add = vi.fn(async () => ({ id: "artifact:x", byteSize: 1 }));
    const nous = tools({ agentFiles: { add } });
    await nous.execute("space_files_write", { path: "share.md", text: "x" }, ctx);
    const outcomes: NousToolOutcome[] = [];
    for (let index = 0; index < 30; index += 1) outcomes.push(await nous.execute("space_agent_files_add", { path: "share.md", folder: "Documents" }, ctx));
    expect(outcomes.every((outcome) => outcome.ok)).toBe(true);
    expect(add).toHaveBeenCalledTimes(30);
    const definitions = nousToolDefinitions({ copilots: false }).map((tool) => tool.name);
    expect(definitions).toEqual(expect.arrayContaining(["space_files_write", "space_agent_files_add", "space_web_read", "space_web_search", "space_net_check", "space_self_check", "space_git",
      "space_queue_status", "space_nous_decisions", "space_nous_turn_costs"]));
  });
});

describe("Nous clears its own stuck draft (space_clear_pane_draft)", () => {
  const bob = { id: "pane:bob000001", roomId: room.id, title: "Bob", paneName: "Bob", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false };
  const setup = (screens: string[], state = "IDLE", runtimeId = "cli:claude") => {
    const pressKeys = vi.fn(async () => undefined);
    const inspectPane = vi.fn(async () => ({ sessionId: "cli:s1", runtimeId, state, text: screens.length > 1 ? screens.shift()! : screens[0]! }));
    const roomTool = vi.fn(async () => ({ ok: true, display: "Sent", result: "{}" }));
    const nous = tools({ listPanes: async () => [bob] as never, inspectPane: inspectPane as never, roomTool: roomTool as never, pressKeys,
      allowances: async () => ({ promote: false, warm: false }) });
    return { nous, pressKeys };
  };

  it("clears text it sent that stayed in an idle composer, and only once", async () => {
    // The first screen is the busy-pane guard's read before the send.
    const { nous, pressKeys } = setup(["Done.\n❯ \n", "Done.\n❯ Run plan step 3 and report with space-progress\n", "Done.\n❯ \n"]);
    expect((await nous.execute("space_send_to_pane", { room: "Alpha", panes: ["Bob"], text: "Run plan step 3 and report with space-progress" }, ctx)).ok).toBe(true);
    const cleared = await nous.execute("space_clear_pane_draft", { room: "Alpha", pane: "Bob" }, ctx);
    expect(cleared).toMatchObject({ ok: true });
    expect(pressKeys).toHaveBeenCalledTimes(1);
    expect(pressKeys).toHaveBeenCalledWith("cli:s1", "\u0003", "trace:1");
  });

  it("clears a scheduled task Space itself typed there (goal 35813e48, 3/11 Bruno/Paul)", async () => {
    const task = "Scheduled task “Temu watch” (Every 2 hours, Space task task:temu00001): Check Temu prices.";
    rememberSpaceTyped("cli:s1", task);
    const { nous, pressKeys } = setup([`Compacted while idle\n❯ ${task}\n`, "Done.\n❯ \n"]);
    expect(await nous.execute("space_clear_pane_draft", { room: "Alpha", pane: "Bob" }, ctx)).toMatchObject({ ok: true });
    expect(pressKeys).toHaveBeenCalledWith("cli:s1", "\u0003", "trace:1");
  });

  it("never touches the operator's draft, a running turn or an empty composer", async () => {
    const own = setup(["Done.\n❯ my own words for later\n"]);
    expect(await own.nous.execute("space_clear_pane_draft", { room: "Alpha", pane: "Bob" }, ctx)).toMatchObject({ ok: false, refused: true });
    const running = setup(["Working…\n❯ Run plan step 3\n"], "RUNNING");
    // R42: a working pane has nothing to clear, which is no failure.
    expect(await running.nous.execute("space_clear_pane_draft", { room: "Alpha", pane: "Bob" }, ctx)).toMatchObject({ ok: true, result: expect.stringContaining("turn runs") });
    const empty = setup(["Done.\n❯ \n"]);
    expect((await empty.nous.execute("space_clear_pane_draft", { room: "Alpha", pane: "Bob" }, ctx)).result).toContain("nothing to clear");
    for (const fixture of [own, running, empty]) expect(fixture.pressKeys).not.toHaveBeenCalled();
  });

  it("reads an OpenCode pane's screen, not its transcript (10/12 Bruno/Kate: every clear refused as the operator's draft)", async () => {
    const screen = (row: string) => `┃\n┃  ${row}\n┃\n┃  Build · GLM-5.4 Space Gateway\n╹▀▀▀▀▀▀▀▀\n /opt/spaceapp   15.6K (1%)  ctrl+p commands`;
    const transcript = "[Assistant]\nThe evening mail round ran as a scan only.";
    const fixture = (row: string) => {
      const pressKeys = vi.fn(async () => undefined);
      const inspectPane = vi.fn(async () => ({ sessionId: "cli:s1", runtimeId: "cli:opencode", state: "IDLE", text: transcript, screenText: screen(row) }));
      return { pressKeys, nous: tools({ listPanes: async () => [bob] as never, inspectPane: inspectPane as never, roomTool: vi.fn() as never, pressKeys,
        allowances: async () => ({ promote: false, warm: false }) }) };
    };
    const empty = fixture("");
    expect((await empty.nous.execute("space_clear_pane_draft", { room: "Alpha", pane: "Bob" }, ctx)).result).toContain("nothing to clear");
    const own = fixture("my own words for later");
    expect(await own.nous.execute("space_clear_pane_draft", { room: "Alpha", pane: "Bob" }, ctx)).toMatchObject({ ok: false, refused: true });
    for (const { pressKeys } of [empty, own]) expect(pressKeys).not.toHaveBeenCalled();
  });

  it("R43-2: clears OpenCode with one Ctrl+C and Antigravity with Ctrl+U and Backspace per line; a CLI with no safe clear is told so", async () => {
    const text = "Run plan step 3\nand report with space-progress";
    const send = async (fixture: ReturnType<typeof setup>) => expect((await fixture.nous.execute("space_send_to_pane", { room: "Alpha", panes: ["Bob"], text }, ctx)).ok).toBe(true);
    // OpenCode 2.2.5 shows a pasted multi-line text as "[Pasted ~2 lines]" (real PTY 2/11).
    // Each fixture's first screen is the busy-pane guard's read before the send.
    const opencode = setup(["┃\n┃  Ask anything… \"Fix broken tests\"\n┃\n┃  Build · Big Pickle OpenCode\n", "┃\n┃  [Pasted ~2 lines]\n┃\n┃  Build · Big Pickle OpenCode\n", "┃\n┃  Ask anything… \"Fix broken tests\"\n┃\n┃  Build · Big Pickle OpenCode\n"], "IDLE", "cli:opencode");
    await send(opencode);
    expect(await opencode.nous.execute("space_clear_pane_draft", { room: "Alpha", pane: "Bob" }, ctx)).toMatchObject({ ok: true });
    expect(opencode.pressKeys).toHaveBeenCalledWith("cli:s1", "\u0003", "trace:1");
    // Antigravity 1.4.12: Ctrl+C keeps the draft and arms its exit; Ctrl+U empties a line and Backspace joins the one above.
    const rule = "─".repeat(40);
    const agy = setup([`${rule}\n> \n${rule}\n? for shortcuts\n`, `${rule}\n> Run plan step 3\n  and report with space-progress\n${rule}\n? for shortcuts\n`, `${rule}\n> \n${rule}\n? for shortcuts\n`], "IDLE", "cli:gemini");
    await send(agy);
    expect(await agy.nous.execute("space_clear_pane_draft", { room: "Alpha", pane: "Bob" }, ctx)).toMatchObject({ ok: true });
    expect(agy.pressKeys).toHaveBeenCalledWith("cli:s1", "\u0015\u007f\u0015\u007f\u0015", "trace:1");
    const other = setup(["> Run plan step 3\n"], "IDLE", "cli:kimi");
    expect(await other.nous.execute("space_clear_pane_draft", { room: "Alpha", pane: "Bob" }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("knows no key that empties its composer") });
    expect(other.pressKeys).not.toHaveBeenCalled();    // R79 (queue R42-5): the description names every CLI it clears, so Nous uses it on OpenCode and Antigravity panes too.
    const described = nousToolDefinitions({ copilots: true }).find((definition) => definition.name === "space_clear_pane_draft")!.description;
    for (const cli of ["Claude Code", "Codex", "OpenCode", "Antigravity"]) expect(described, cli).toContain(cli);
  });
});

// Slice 2: the top server-side causes of Nous's tool failures, 7 days to 2026-10-21 (796 failed of 25,316 calls); each case replays a group.
describe("Nous reliability fixes (workbench review 2026-10-21)", () => {
  const cleo = { id: "room:cleo00001", name: "Cleo", kind: "WORKSPACE", ownerUserId: owner } as Room;
  const andy = { id: "pane:andy00001", roomId: cleo.id, title: "Andy", paneName: "Andy", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false };
  const nousFor = (extra: Partial<NousToolDeps> = {}) => createNousTools({ rooms: async () => [cleo], listPanes: async () => [andy] as never,
    inspectPane: (async () => ({ sessionId: "cli:s1", runtimeId: "cli:claude", state: "IDLE", text: "❯ " })) as never,
    allowances: async () => ({ promote: false, warm: false }), files, ...extra } as unknown as NousToolDeps);

  it("lets work texts through that only name the deploy script or report money, and still holds real deploys, payments and sends", async () => {
    const { classifyNousOutgoing } = await import("../src/nous/guardrails.js");
    for (const text of [
      "If scripts/space-deploy-commit.sh (or its install loop) would change, keep both steps.",
      "Do not rename any deploy/*.sudoers or binary that scripts/space-deploy-commit.sh validates.",
      "Add them to your steps: (1) scripts/space-deploy-commit.sh around lines 1735 (gateway key copy).",
      "the space_ops full catalog has 6 tools (space_deploy_commit left it on 2026-10-19).",
      "Hetzner: invoice 084000123456 €259.16, card charge failed; SharedLicense invoice $8.00 paid.",
      "Order 159664: replacement instead of refund up to EUR 23.60; is the product code right?",
      "545 paid orders never shipped, no refund recorded: €19,659.52 order totals.",
      "Today is Hetzner's Payment Warning deadline (invoice 080000000002, EUR 45.67).",
      "fair@example.invalid keeps its own From: add it as \"Send mail as\" on info@example.invalid the same way.",
      "Check the pre-send checks it runs: one test mail to itself shows From space_owner@example.invalid."
    ]) expect(classifyNousOutgoing(text), text).toBeNull();
    for (const [text, reason] of [
      ["Run scripts/space-deploy-commit.sh 3e0cb20a49 now.", "a direct deploy"], ["`bash scripts/space-deploy-commit.sh abc`", "a direct deploy"],
      ["sudo -n /opt/spaceapp/scripts/space-queue-deploy.sh --target x", "a direct deploy"], ["Pay the Hetzner invoice with the company card.", "a payment"],
      ["Then buy the Pro plan for $20.", "a payment"], ["Issue a refund of €23.60 to the customer.", "a payment"],
      ["Send the reply email to the client today", "sending or publishing to third parties"]
    ] as const) expect(classifyNousOutgoing(text)?.reasons, text).toContain(reason);
  });

  it("answers the operator now from an inbox turn too, and only refuses while they are away", async () => {
    const { createNousService } = await import("../src/nous/service.js");
    const { InMemoryNousRepository, InMemoryNousAwayRepository } = await import("@space/db");
    const { createNousAway } = await import("../src/nous/away.js");
    for (const isAway of [false, true]) {
      const away = createNousAway({ repository: new InMemoryNousAwayRepository(), notifications: { raise: vi.fn(async () => ({}) as never) }, saveNote: async () => ({}) });
      if (isAway) await away.start(owner, { reason: "Sleeping", mandate: "Keep going", grant: [], operatorMessageId: null, operatorQuote: null });
      const repository = new InMemoryNousRepository();
      let interim = "";
      const late: { service?: ReturnType<typeof createNousService> } = {};
      const service = late.service = createNousService({
        repository, tools: { execute: vi.fn() as never }, limits: { inboxDebounceMs: 5 }, log: { warn: (details: unknown, message: string) => { interim = `warn ${message} ${String((details as { err?: unknown }).err)}`; } },
        runner: async (input) => { interim = await late.service!.replyNow(owner, input.turnId, "The CAPTCHA expires at 14:28."); return { text: "Done.", isError: false }; },
        world: async () => ({ text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
        settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }) as never, saveSettings: async (_owner, value) => value,
        notifications: { raise: vi.fn(async () => ({}) as never), resolve: vi.fn(async () => {}) } as never, executeAction: vi.fn(async () => ""),
        away
      });
      await service.notice(owner, "pane:x", "Nik waits for a CAPTCHA");
      await vi.waitFor(() => expect(interim).not.toBe(""));
      await service.idle(owner);
      expect(interim).toBe(isAway ? "AWAY" : "SENT");
    }
  });

  it("reads an artifact id given without its prefix, clips a card item over 200 characters, and points a draft refusal at the draft tool", async () => {
    const read = vi.fn(async (_owner: string, input: { artifactId?: string }) => `read ${input.artifactId}`);
    expect((await nousFor({ files: { read } as never }).execute("space_files_read", { artifactId: "MDhGXmj67XBw" }, ctx)).result).toBe("read artifact:MDhGXmj67XBw");
    // Daily Nous errors 22/11 13:46Z: an artifact or file under another key name is read, not failed.
    expect((await nousFor({ files: { read } as never }).execute("space_files_read", { artifact: "MDhGXmj67XBw" }, ctx)).result).toBe("read artifact:MDhGXmj67XBw");
    expect((await nousFor({ files: { read } as never }).execute("space_files_read", { name: "artifact:MDhGXmj67XBw" }, ctx)).result).toBe("read artifact:MDhGXmj67XBw");
    const readPath = vi.fn(async (_owner: string, input: { path?: string }) => `read ${input.path}`);
    expect((await nousFor({ files: { read: readPath } as never }).execute("space_files_read", { file: "nous/a.md" }, ctx)).result).toBe("read nous/a.md");
    expect((await nousFor({ files: { read } as never }).execute("space_files_read", {}, ctx)).ok).toBe(false);
    const notify = vi.fn(async () => ({ ok: true, display: "Card", result: "Card" }));
    expect((await nousFor({ paneNotices: { notify } as never }).execute("space_notify_operator", { room: "Cleo", pane: "Andy", title: "Sign in",
      items: [{ hands: "SIGN_IN", text: `Sign in: ${"x".repeat(251)}` }, { hands: "SIGN_IN", text: "Solve the CAPTCHA" }], checked: ["Vault: no login for this site"] }, ctx)).ok).toBe(true);
    expect((notify.mock.calls[0] as unknown[])[3]).toMatchObject({ items: [{ text: `Sign in: ${"x".repeat(190)}…` }, { text: "Solve the CAPTCHA" }] });
    const roomTool = vi.fn(async () => ({ ok: false, display: "Could not change Andy's model", holdCode: "DRAFT_PENDING" as const,
      result: JSON.stringify({ status: "FAILED", results: [{ paneId: andy.id, status: "FAILED", detail: "Send or clear the current CLI draft before changing model settings." }] }) }));
    expect((await nousFor({ roomTool: roomTool as never }).execute("space_set_pane_model", { room: "Cleo", pane: "Andy", modelId: "claude-opus-5-5" }, ctx)).result).toContain("space_clear_pane_draft");
  });

  it("keeps panes off the paid Claude API key while Claude Max is only pace-held, and allows it once every Max account is out (operator 6/11)", async () => {
    // The API key is reached through OpenCode; Claude Code refuses the route itself (nous-quota-handover.test.ts).
    const opencode = (extra: Partial<NousToolDeps> = {}) => nousFor({ listPanes: async () => [{ ...andy, terminalRuntimeId: "cli:opencode" }] as never, ...extra });
    const roomTool = vi.fn(async () => ({ ok: true, display: "Model set", result: "{\"status\":\"COMPLETED\"}" }));
    // max(0): no usable Max account left (claudeMaxHasNoRoom).
    const max = (nowLeft: number | null) => async () => [{ key: "claude", name: "Claude Max", accounts: nowLeft ? 2 : 0, nowLeft }] as never;
    const keyModel = { room: "Cleo", pane: "Andy", modelId: "space-gateway-claude/claude-opus-5-5" };
    // Pace-held: the week and 5-hour window still have room, so Max serves over its daily share and the key takes nothing.
    expect(await opencode({ roomTool: roomTool as never, providerRooms: max(72) }).execute("space_set_pane_model", keyModel, ctx))
      .toMatchObject({ ok: false, refused: true, display: "Claude Max has room", result: expect.stringContaining("cli:claude") });
    expect(roomTool).not.toHaveBeenCalled();
    // A Max model is never refused.
    expect((await opencode({ roomTool: roomTool as never, providerRooms: max(72) }).execute("space_set_pane_model", { ...keyModel, modelId: "claude-opus-5-5" }, ctx)).ok).toBe(true);
    // Every Max account's week at 100%: the key is the fallback again.
    roomTool.mockClear();
    expect((await opencode({ roomTool: roomTool as never, providerRooms: max(0) }).execute("space_set_pane_model", keyModel, ctx)).ok).toBe(true);
    expect(roomTool).toHaveBeenCalledTimes(1);
  });

  it("treats a copilot question that was already closed as done and sends an answer to a pane back at its prompt as its next prompt", async () => {
    const answerQuestion = vi.fn(async () => { throw withHoldCode(new Error("Closed."), "NOT_WAITING"); });
    const closed = await nousFor({ copilots: { answerQuestion } as never }).execute("space_copilot_answer", { copilot: "JOB", question: "q1", answer: "Yes, remote only." }, ctx);
    expect(closed).toMatchObject({ ok: true, result: expect.stringContaining("not waiting any more") });
    // 7/11 REVIEW item 2: 14 of 15 failures named the question by its words ("GrowMind draft …: A, B or C?"), not its mailq: id.
    const question = (id: string, text: string) => ({ copilot: "MAIL", kind: "QUESTION", id, paneId: null, title: `Needs you: ${text}`, detail: text });
    const items = vi.fn(async () => [question("mailq:bloo", "GrowMind draft (thread 1a1a6dd84e85adcd): A, B or C?"), question("mailq:pp1", "PayPal: which card?"),
      question("mailq:pp2", "PayPal: which account?"), { ...question("jobq:1", "GrowMind draft"), copilot: "JOB" }]);
    const byId = vi.fn(async (_owner: string, input: { questionId: string }) => { if (!input.questionId.startsWith("mailq:")) throw withHoldCode(new Error("The question was not found."), "QUESTION_GONE"); return "Answered."; });
    const words = nousFor({ copilots: { items, answerQuestion: byId } as never });
    expect(await words.execute("space_copilot_answer", { copilot: "MAIL", question: "GrowMind draft (thread 1a1a6dd84e85adcd): A, B or C?", answer: "C" }, ctx))
      .toMatchObject({ ok: true, result: "[mailq:bloo] Answered." });
    expect(byId).toHaveBeenLastCalledWith(owner, expect.objectContaining({ questionId: "mailq:bloo" }));
    expect(await words.execute("space_copilot_answer", { copilot: "MAIL", question: "mailq:pp1", answer: "Visa" }, ctx)).toMatchObject({ ok: true, result: "Answered." });
    expect(await words.execute("space_copilot_answer", { copilot: "MAIL", question: "PayPal", answer: "Visa" }, ctx))
      .toMatchObject({ ok: false, display: "Several questions match", result: expect.stringContaining("[mailq:pp1] PayPal: which card?; [mailq:pp2]") });
    expect(await words.execute("space_copilot_answer", { copilot: "MAIL", question: "Evalixo pricing reply", answer: "Archive it" }, ctx))
      .toMatchObject({ ok: false, display: "No such question", result: expect.stringContaining("Open now: [mailq:bloo] GrowMind") });
    expect(byId).toHaveBeenCalledTimes(3);
    // 13/11 review: 7 of 7 failures named a needs-you card whose question had closed; an id that never existed is held, naming what is open
    // (Daily Nous errors 13/11 late: an answer that did nothing and names the open questions is a refusal).
    const card = { id: "notification:card01", source: "JOB_COPILOT", kind: "QUESTION", title: "Job Copilot has a question", status: "RESOLVED", resolvedAt: "2026-11-12T10:00:00.000Z", updatedAt: "2026-11-12T10:00:00.000Z", payload: { answeredBy: "USER" } };
    const cards = nousFor({ copilots: { items, answerQuestion: byId } as never, notifications: { list: async () => [], resolve: async () => false, get: async (_o: string, id: string) => id === card.id ? card : null } as never });
    expect(await cards.execute("space_copilot_answer", { copilot: "JOB", question: card.id, answer: "Yes" }, ctx))
      .toMatchObject({ ok: true, display: "ALREADY_CLOSED", result: expect.stringContaining("was closed 2026-11-12T10:00:00.000Z by USER") });
    const never = await cards.execute("space_copilot_answer", { copilot: "JOB", question: "notification:never01", answer: "Yes" }, ctx);
    expect(never).toMatchObject({ ok: false, refused: true, display: "No such question", result: expect.stringContaining("Open now: ") });
    // 13/11 Score lever (Alibaba 02:11Z): a just-closed question named in Nous's own words is named back with its card id, as a refusal (Daily errors 13/11).
    const alibaba = { ...card, id: "notification:ali01", source: "MAIL_COPILOT", title: "Mail Copilot has a question", body: "", payload: { ask: { question: "Alibaba Cloud AI Catalyst welcome: reply with our UID?" } } };
    const closedQuestions = vi.fn(async () => [alibaba, { ...alibaba, id: "notification:other01", payload: { ask: { question: "PayPal: which card?" } } }]);
    const words2 = nousFor({ copilots: { items, answerQuestion: byId } as never, notifications: { list: async () => [], resolve: async () => false, closedQuestions } as never });
    const named = await words2.execute("space_copilot_answer", { copilot: "MAIL", question: "Alibaba Cloud AI Catalyst: welcome mail, $200 credits need an account and the UID", answer: "Star it" }, ctx);
    expect(named).toMatchObject({ ok: false, refused: true, display: "No such question", result: expect.stringContaining("[notification:ali01] \"Mail Copilot has a question\" closed 2026-11-12T10:00:00.000Z") });
    expect(named.result).not.toContain("other01");
    expect(closedQuestions).toHaveBeenCalledWith(owner, "MAIL_COPILOT");
    // Phase C 6/12 (6/11 today tool failures were ENGINEER space_copilot_answer): paraphrased question titles resolve by words, non-QUESTION items hold, and "Question <id> was not found." is caught cleanly.
    const engItems = vi.fn(async () => [
      { copilot: "ENGINEER", kind: "QUESTION", id: "engevt:H7bc", paneId: "pane:j91F", title: "RELEASE: Qwen 0.29.4-space.1 rebase (commit b1e119c3f9) needs a pins-only --hotfix before the promote", detail: "project engproj:OfWJ" },
      { copilot: "ENGINEER", kind: "NEEDS_DECISION", id: "engproj:4zQ8", paneId: "pane:_Twg", title: "Funnel/launch 5 fixes: run-spaceapp telemetry re-entry, await install_started", detail: "Only the operator releases it." }
    ]);
    const engAnswer = vi.fn(async (_owner: string, input: { questionId: string }) => {
      if (!["engevt:H7bc", "engevt:Pb0F6r4oWjM5"].includes(input.questionId)) throw withHoldCode(new Error(`Question ${input.questionId} was not found.`), "QUESTION_GONE");
      return "Answered; the copilot continues with it.";
    });
    const eng = nousFor({ copilots: { items: engItems, answerQuestion: engAnswer } as never });
    expect(await eng.execute("space_copilot_answer", { copilot: "ENGINEER", question: "RELEASE: Qwen 0.29.4-space.1 rebase pins-only hotfix before the promote", answer: "Prepare the hotfix." }, ctx))
      .toMatchObject({ ok: true, result: "[engevt:H7bc] Answered; the copilot continues with it." });
    expect(engAnswer).toHaveBeenLastCalledWith(owner, expect.objectContaining({ questionId: "engevt:H7bc" }));
    // 21/12: the id with words after it is that question.
    expect(await eng.execute("space_copilot_answer", { copilot: "ENGINEER", question: "engevt:H7bc Qwen hotfix A/B", answer: "A." }, ctx))
      .toMatchObject({ ok: true, result: "[engevt:H7bc] Answered; the copilot continues with it." });
    // A non-question id inside text is refused and never acted on, even under the warm allowance; it beats an open question's title; two named open ids are ambiguous.
    const releaseProject = vi.fn(async () => "Released");
    const warmEng = nousFor({ copilots: { items: engItems, answerQuestion: engAnswer, releaseProject } as never, allowances: async () => ({ promote: false, warm: true }) });
    for (const question of ["engproj:4zQ8 A or B", "engevt:Gone01 about project engproj:4zQ8", "engproj:4zQ8 RELEASE: Qwen 0.29.4-space.1 rebase (commit b1e119c3f9) needs a pins-only --hotfix before the promote"])
      expect(await warmEng.execute("space_copilot_answer", { copilot: "ENGINEER", question, answer: "B." }, ctx))
        .toMatchObject({ ok: false, refused: true, display: "Not an open question id", result: expect.stringContaining("engproj:4zQ8") });
    expect(releaseProject).not.toHaveBeenCalled();
    const twoOpen = nousFor({ copilots: { items: async () => [...await engItems(), { copilot: "ENGINEER", kind: "QUESTION", id: "engevt:K2xy", paneId: "pane:j91F", title: "Other", detail: "project engproj:OfWJ" }], answerQuestion: engAnswer } as never });
    expect(await twoOpen.execute("space_copilot_answer", { copilot: "ENGINEER", question: "engevt:H7bc or engevt:K2xy", answer: "A." }, ctx))
      .toMatchObject({ ok: false, display: "Several questions match" });
    // The 21/12 input shape; a named id beats another open question's title.
    const realShape = nousFor({ copilots: { items: async () => [...await engItems(), { copilot: "ENGINEER", kind: "QUESTION", id: "engevt:Pb0F6r4oWjM5", paneId: "pane:j91F", title: "Gemini reviewer id for the panel", detail: "project engproj:OfWJ", projectId: "engproj:OfWJ" }], answerQuestion: engAnswer } as never });
    expect(await realShape.execute("space_copilot_answer", { copilot: "ENGINEER", question: "engevt:Pb0F6r4oWjM5 Gemini reviewer id", answer: "A." }, ctx)).toMatchObject({ ok: true, result: "[engevt:Pb0F6r4oWjM5] Answered; the copilot continues with it." });
    expect(engAnswer).toHaveBeenLastCalledWith(owner, expect.objectContaining({ questionId: "engevt:Pb0F6r4oWjM5" }));
    expect(await realShape.execute("space_copilot_answer", { copilot: "ENGINEER", question: "engevt:Pb0F6r4oWjM5 RELEASE: Qwen 0.29.4-space.1 rebase (commit b1e119c3f9) needs a pins-only --hotfix before the promote", answer: "A." }, ctx)).toMatchObject({ ok: true, result: "[engevt:Pb0F6r4oWjM5] Answered; the copilot continues with it." });
    expect(engAnswer).toHaveBeenLastCalledWith(owner, expect.objectContaining({ questionId: "engevt:Pb0F6r4oWjM5" }));
    // A stale or closed id with words, also one whose words fit another open question, is refused here; pane ids and host:port are plain words; ids stay case-sensitive.
    const answeredBefore = engAnswer.mock.calls.length;
    expect(await realShape.execute("space_copilot_answer", { copilot: "ENGINEER", question: "engevt:Gone01 Gemini reviewer id for the panel", answer: "A." }, ctx))
      .toMatchObject({ ok: false, refused: true, display: "Not an open question id", result: expect.stringContaining("engevt:Gone01 is not an open ENGINEER question") });
    expect(await eng.execute("space_copilot_answer", { copilot: "ENGINEER", question: "engevt:Gone01 or engevt:Gone02 for pane:j91F", answer: "A." }, ctx))
      .toMatchObject({ ok: false, refused: true, display: "Not an open question id", result: expect.stringContaining("engevt:Gone01, engevt:Gone02 are not an open ENGINEER question (closed, stale or another kind of item). Open now: [engevt:H7bc]") });
    expect(await eng.execute("space_copilot_answer", { copilot: "ENGINEER", question: "engevt:h7bc A", answer: "A." }, ctx))
      .toMatchObject({ ok: false, refused: true, display: "Not an open question id", result: expect.stringContaining("engevt:h7bc is not an open") });
    // An open id beside a closed one is held; ids are nanoids, so a hyphen suffix is another (stale) id.
    expect(await eng.execute("space_copilot_answer", { copilot: "ENGINEER", question: "engevt:H7bc not engevt:Gone01", answer: "A." }, ctx))
      .toMatchObject({ ok: false, refused: true, display: "Not an open question id", result: expect.stringContaining("engevt:Gone01 is not an open") });
    expect(await eng.execute("space_copilot_answer", { copilot: "ENGINEER", question: "engevt:H7bc-related A", answer: "A." }, ctx))
      .toMatchObject({ ok: false, refused: true, display: "Not an open question id", result: expect.stringContaining("engevt:H7bc-related is not an open") });
    expect(engAnswer.mock.calls.length).toBe(answeredBefore);
    for (const question of ["engevt:Pb0F6r4oWjM5 for project engproj:OfWJ on pane:j91F", "engevt:Pb0F6r4oWjM5 - localhost:3000", "engevt:Pb0F6r4oWjM5- yes"]) {
      expect(await realShape.execute("space_copilot_answer", { copilot: "ENGINEER", question, answer: "A." }, ctx)).toMatchObject({ ok: true, result: "[engevt:Pb0F6r4oWjM5] Answered; the copilot continues with it." });
      expect(engAnswer).toHaveBeenLastCalledWith(owner, expect.objectContaining({ questionId: "engevt:Pb0F6r4oWjM5" }));
    }
    // 23/12: the open list says what each Engineer question asks, not only its project.
    expect(await realShape.execute("space_copilot_answer", { copilot: "ENGINEER", question: "Link library: review HOLD, options A/B/C", answer: "A." }, ctx))
      .toMatchObject({ ok: false, refused: true, display: "No such question", result: expect.stringContaining("[engevt:Pb0F6r4oWjM5] Gemini reviewer id for the panel (project engproj:OfWJ)") });
    // A bare closed engevt id is refused here too; an id after another prefix is still read.
    const bareBefore = engAnswer.mock.calls.length;
    expect(await eng.execute("space_copilot_answer", { copilot: "ENGINEER", question: " engevt:Gone01 ", answer: "A." }, ctx)).toMatchObject({ ok: false, refused: true, display: "Not an open question id" });
    expect(engAnswer.mock.calls.length).toBe(bareBefore);
    expect(await eng.execute("space_copilot_answer", { copilot: "ENGINEER", question: "re:engevt:H7bc yes", answer: "A." }, ctx))
      .toMatchObject({ ok: true, result: "[engevt:H7bc] Answered; the copilot continues with it." });
    // An id glued inside another token is no id.
    expect(await eng.execute("space_copilot_answer", { copilot: "ENGINEER", question: "Xengevt:Gone01 2engevt:H7bc", answer: "A." }, ctx)).toMatchObject({ ok: false, display: "No such question" });
    expect(await eng.execute("space_copilot_answer", { copilot: "ENGINEER", question: "engproj:4zQ8", answer: "Superseded." }, ctx))
      .toMatchObject({ ok: false, refused: true, display: "Not an open question", result: expect.stringContaining("ENGINEER NEEDS_DECISION") });
    expect(await eng.execute("space_copilot_answer", { copilot: "ENGINEER", question: "Funnel/launch 5 fixes: run-spaceapp telemetry re-entry, await install_started", answer: "Superseded." }, ctx))
      .toMatchObject({ ok: false, refused: true, display: "Not an open question", result: expect.stringContaining("[engproj:4zQ8]") });
    expect(await eng.execute("space_copilot_answer", { copilot: "ENGINEER", question: "Create developer apps for X, LinkedIn, Meta", answer: "Do it yourselves." }, ctx))
      .toMatchObject({ ok: false, refused: true, display: "No such question", result: expect.stringContaining("Open now: [engevt:H7bc]") });
    // 7/12 step log (8 refusals): an answer to a worker's NEEDS_DECISION goes to its project (23/12: a CLI tab reads it next); a protected-code hold still refuses.
    const answerProject = vi.fn(async (_owner: string, id: string) => `Your answer is on ${id}.`);
    const held = { copilot: "ENGINEER", kind: "NEEDS_DECISION", id: "engproj:T6Ty", paneId: andy.id, title: "Compare page: publish?", detail: "Prepared + previewed, not published." };
    const toWorker = nousFor({ copilots: { items: vi.fn(async () => [held]), answerQuestion: engAnswer, answerProject } as never });
    expect(await toWorker.execute("space_copilot_answer", { copilot: "ENGINEER", question: "engproj:T6Ty", answer: "Approved (decision 0f0425ee): it is live, mark the project done." }, ctx))
      .toMatchObject({ ok: true, result: "Your answer is on engproj:T6Ty." });
    expect(answerProject).toHaveBeenLastCalledWith(owner, "engproj:T6Ty", "Approved (decision 0f0425ee): it is live, mark the project done.");
    const protectedHold = nousFor({ copilots: { items: vi.fn(async () => [{ ...held, detail: "Area x touches User-Protected Code (Warm)" }]), answerQuestion: engAnswer, answerProject: async () => null } as never });
    expect(await protectedHold.execute("space_copilot_answer", { copilot: "ENGINEER", question: "engproj:T6Ty", answer: "Go." }, ctx)).toMatchObject({ ok: false, display: "Not an open question" });
    const engEmpty = nousFor({ copilots: { items: vi.fn(async () => []), answerQuestion: engAnswer } as never });
    expect(await engEmpty.execute("space_copilot_answer", { copilot: "ENGINEER", question: "Create developer apps for X, LinkedIn, Meta", answer: "Do it yourselves." }, ctx))
      .toMatchObject({ ok: true, display: "Nothing open, already handled" });
    // With nothing open, an engevt id with words is refused here, never sent on with them.
    const emptyCalls = engAnswer.mock.calls.length;
    expect(await engEmpty.execute("space_copilot_answer", { copilot: "ENGINEER", question: "engevt:Gone01 Gemini reviewer id", answer: "A." }, ctx))
      .toMatchObject({ ok: false, refused: true, display: "Not an open question id", result: expect.stringContaining("engevt:Gone01 is not an open ENGINEER question") });
    expect(engAnswer.mock.calls.length).toBe(emptyCalls);
    const calls: Array<[string, Record<string, unknown>]> = [];
    const roomTool = vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push([name, args]);
      return name === "answer_pane_prompt" ? { ok: false, display: "Andy is not waiting for an answer",
        result: "Andy is not waiting for an answer (state IDLE). It is at an empty prompt: send the answer as its next prompt (send_to_pane) instead.", holdCode: "PANE_NOT_READY" as const, paneState: "IDLE" }
        : { ok: true, display: "Sent", result: "{\"status\":\"COMPLETED\"}" };
    });
    const answered = await nousFor({ roomTool: roomTool as never }).execute("space_answer_pane", { room: "Cleo", pane: "Andy", answer: "Use the staging database for this step" }, ctx);
    // engproj:WwJLJWVM4vS0: an IDLE pane's sentence answer goes straight to send, past the screen check of old output.
    expect(answered).toMatchObject({ ok: true, result: expect.stringContaining("Andy waited at its empty prompt, so your answer went through space_send_to_pane.") });
    expect(calls.map(([name]) => name)).toEqual(["send_to_pane"]);
    expect(calls[0]![1]).toMatchObject({ panes: [andy.id], text: "Use the staging database for this step" });
    calls.length = 0;
    // 12/11 review (Bob, Hugo IDLE x7): a pane at its empty prompt asked in prose, so "1" and "yes" go as its next prompt too.
    expect(await nousFor({ roomTool: roomTool as never }).execute("space_answer_pane", { room: "Cleo", pane: "Andy", answer: "1" }, ctx)).toMatchObject({ ok: true, display: "SENT_AS_PROMPT" });
    expect(calls.map(([name]) => name)).toEqual(["answer_pane_prompt", "send_to_pane"]);
    calls.length = 0;
    expect((await nousFor({ roomTool: roomTool as never }).execute("space_answer_pane", { room: "Cleo", pane: "Andy", answer: "yes" }, ctx)).ok).toBe(true);
    expect(calls.map(([name]) => name)).toEqual(["answer_pane_prompt", "send_to_pane"]);
    // 2026-10-30 REVIEW ("not waiting for an answer" ×5): a pane whose turn still runs gets the answer through space_send_to_pane too.
    calls.length = 0;
    const running = vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push([name, args]);
      return name === "answer_pane_prompt" ? { ok: false, display: "Andy is not waiting for an answer",
        result: "Andy is not waiting for an answer (state RUNNING). Its turn is still running: send the answer with send_to_pane (after its turn).", holdCode: "PANE_NOT_READY" as const, paneState: "RUNNING" }
        : { ok: true, display: "Sent", result: "{\"status\":\"COMPLETED\"}" };
    });
    expect(await nousFor({ roomTool: running as never }).execute("space_answer_pane", { room: "Cleo", pane: "Andy", answer: "Use the staging database" }, ctx)).toMatchObject({ ok: true });
    expect(calls.map(([name]) => name)).toEqual(["send_to_pane"]); // the fixture reads IDLE, so the sentence goes straight to send
    // Item 10 (round 5): while the turn runs, one word that is no menu key goes after it; "yes" or "1" stays an answer to a prompt that is gone.
    calls.length = 0;
    expect((await nousFor({ roomTool: running as never }).execute("space_answer_pane", { room: "Cleo", pane: "Andy", answer: "continue" }, ctx)).ok).toBe(true);
    // Daily Nous errors 14/11: "yes" or "1" while the turn runs goes after it as its next prompt too.
    expect((await nousFor({ roomTool: running as never }).execute("space_answer_pane", { room: "Cleo", pane: "Andy", answer: "yes" }, ctx))).toMatchObject({ ok: true, display: "SENT_AS_PROMPT" });
    // Φ1.3 (6): "continue" is one word like "yes", read by no word list: both try the prompt first and go after the running turn.
    expect(calls.map(([name]) => name)).toEqual(["answer_pane_prompt", "send_to_pane", "answer_pane_prompt", "send_to_pane"]);
    // Φ1.1 review: Space Control's own "not waiting" (no fingerprint, screen not on a question) sends a sentence answer as a prompt too.
    calls.length = 0;
    const notWaiting = vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push([name, args]);
      return name === "answer_pane_prompt" ? { ok: false, display: "Answering Andy failed", result: "The pane is not waiting for an answer; inspect it again.", holdCode: "NOT_WAITING" as const }
        : { ok: true, display: "Sent", result: "{\"status\":\"COMPLETED\"}" };
    });
    expect(await nousFor({ roomTool: notWaiting as never, inspectPane: (async () => ({ sessionId: "cli:s1", state: "UNKNOWN" })) as never })
      .execute("space_answer_pane", { room: "Cleo", pane: "Andy", answer: "Use the staging database" }, ctx)).toMatchObject({ ok: true });
    expect(calls.map(([name]) => name)).toEqual(["answer_pane_prompt", "send_to_pane"]);
    // Daily Nous errors 3/12 (Oscar ×4): the prompt closed and the turn started before the fallback send; a refusal naming the pane's state.
    const busySend = vi.fn(async (name: string) => name === "answer_pane_prompt" ? { ok: false, display: "Andy is not waiting for an answer",
      result: "Andy is not waiting for an answer (state IDLE). It is at an empty prompt: send the answer as its next prompt (send_to_pane) instead.", holdCode: "PANE_NOT_READY" as const, paneState: "IDLE" }
      : { ok: false, display: "Send failed", holdCode: "PANE_BUSY" as const, result: JSON.stringify({ results: [{ paneId: andy.id, status: "FAILED", detail: "OpenCode already has an active turn.", evidence: { code: "PANE_BUSY" } }] }) });
    const late = await nousFor({ roomTool: busySend as never, inspectPane: (async () => ({ sessionId: "cli:s1", runtimeId: "cli:opencode", state: "RUNNING" })) as never })
      .execute("space_answer_pane", { room: "Cleo", pane: "Andy", answer: "Use the staging database" }, ctx);
    expect(late).toMatchObject({ ok: false, refused: true, display: "Andy's prompt had closed", result: expect.stringContaining("its turn runs now (state RUNNING), so nothing was typed") });
    // 13/11 05:59 UTC: the guard that keeps an answer off a question that changed since it was inspected is a refusal with the next step.
    const changed = vi.fn(async () => ({ ok: false, display: "Answering Andy failed", result: "The pane's question changed since it was inspected; inspect it again before answering.", holdCode: "PROMPT_CHANGED" as const }));
    const stale = await nousFor({ roomTool: changed as never }).execute("space_answer_pane", { room: "Cleo", pane: "Andy", answer: "2" }, ctx);
    expect(stale).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("Read the pane (space_read_pane)") });
    // 14/11: with the held queue the answer waits for the pane's first empty prompt instead, never typed into the new question.
    const hold = vi.fn(async () => "held");
    const queued = await nousFor({ roomTool: changed as never, held: { level: async () => "CALM", hold } as never }).execute("space_answer_pane", { room: "Cleo", pane: "Andy", answer: "2" }, ctx);
    expect(queued).toMatchObject({ ok: true, display: "Held for Andy's next prompt", result: expect.stringContaining("is held as its next prompt") });
    expect(hold).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ paneId: andy.id }), "2", "light");
    // A pane without a CLI names the tools that reach it instead of the Room Agent's bare refusal.
    const web = { ...andy, id: "pane:web000001", title: "Web", paneName: "Web", mode: "BROWSER", terminalRuntimeId: null };
    calls.length = 0;
    const browser = await nousFor({ roomTool: roomTool as never, listPanes: async () => [andy, web] as never }).execute("space_answer_pane", { room: "Cleo", pane: "Web", answer: "ok" }, ctx);
    expect(browser).toMatchObject({ ok: false, result: expect.stringContaining("is a browser pane without a CLI: there is no prompt to answer. See its page with space_look") });
    expect(calls).toEqual([]);
  });

  it("moves a Claude account switch on a working pane to after its turn, marks private folders, and calls a terminal without an AI CLI a shell", async () => {
    const roomTool = vi.fn(async () => ({ ok: true, display: "Space Control", result: "{\"status\":\"PENDING\"}" }));
    const nous = nousFor({ roomTool: roomTool as never, inspectPane: (async () => ({ sessionId: "cli:s1", runtimeId: "cli:claude", state: "RUNNING" })) as never });
    const outcome = await nous.execute("space_execute", { room: "Cleo", actions: [{ kind: "configure", target: { paneIds: [andy.id] }, accountProfileId: "space-gateway", when: "NOW" }] }, ctx);
    expect(outcome.ok, outcome.result).toBe(true);
    expect((roomTool.mock.calls[0] as unknown[])[1]).toMatchObject({ arguments: { actions: [{ kind: "configure", accountProfileId: "space-gateway", when: "AFTER_TURN" }] } });
    mkdirSync(join(root, "active", "locked"), { recursive: true });
    execFileSync("chmod", ["000", join(root, "active", "locked")]);
    try {
      expect((await tools().execute("space_files_list", { path: "active" }, ctx)).result).toContain("locked/ · dir");
      expect((await tools().execute("space_files_list", { path: "active" }, ctx)).result).toMatch(/locked\/ · dir · .* · private \(not readable\)/);
    } finally { execFileSync("chmod", ["755", join(root, "active", "locked")]); }
    const { paneKind } = await import("../src/nous/digest.js");
    expect(paneKind(andy as never)).toBe("CLI claude");
    expect(paneKind({ ...andy, terminalRuntimeId: null } as never)).toBe("shell (no AI CLI: read it, never send to it)");
  });
});
