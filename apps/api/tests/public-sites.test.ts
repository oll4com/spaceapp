import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import type { NousDecision } from "@space/contracts";
import type { NewNousDecision } from "@space/db";
import { publicPaths } from "../src/api-request-classes.js";
import { isCliBridgeRoutePath } from "../src/cli-bridge-paths.js";
import { cliPublicSitesPath } from "../src/public-sites-routes.js";
import { createPublicSitesService, InMemoryPublicSitesRepository, publicSitesDomain, publicSiteUrl, safeSitePath } from "../src/public-sites-service.js";

const run = promisify(execFile);
const repoRoot = new URL("../../../", import.meta.url);
const cli = new URL("deploy/space-publish-site", repoRoot).pathname;
const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });
const temp = async () => { const dir = await mkdtemp(path.join(tmpdir(), "public-sites-")); dirs.push(dir); return dir; };

async function setup() {
  const root = path.join(await temp(), "public-sites");
  const incoming = await temp();
  const repository = new InMemoryPublicSitesRepository();
  const asked: NewNousDecision[] = [];
  let clock = new Date("2026-12-08T12:00:00Z");
  const service = createPublicSitesService({ repository, root, now: () => clock,
    ask: async (input) => { asked.push(input); return { id: `nous_decision:${asked.length}` } as NousDecision; } });
  const upload = async (relativePath: string, text = "<h1>hi</h1>") => {
    const sourcePath = path.join(incoming, `${Math.random()}`);
    await writeFile(sourcePath, text);
    return { relativePath, sourcePath, byteSize: Buffer.byteLength(text) };
  };
  const stage = async (extra: Partial<Parameters<typeof service.stage>[0]> = {}) => service.stage({ owner: "user:o", roomId: "room:r", paneId: "pane:p", title: "Launch Page!",
    request: "publish my landing page", sourcePath: "/home/x/site", days: 30, uploads: [await upload("index.html"), await upload("assets/app.css", "body{}")], ...extra });
  return { root, repository, service, asked, stage, upload, tick: (ms: number) => { clock = new Date(clock.getTime() + ms); } };
}

describe("public sites service", () => {
  it("takes the sites host from SPACE_PUBLIC_SITES_DOMAIN, else the loopback default", () => {
    expect(publicSitesDomain({ SPACE_PUBLIC_SITES_DOMAIN: " Sites.Example.org. " })).toBe("sites.example.org");
    for (const bad of [undefined, "", "evil.com/x", "a..b", "-x.org", "sites"]) expect(publicSitesDomain({ SPACE_PUBLIC_SITES_DOMAIN: bad })).toBe("sites.localhost");
    expect(readFileSync(new URL("apps/api/src/public-sites-service.ts", repoRoot), "utf8")).not.toMatch(/oll4/);
  });

  it("stages PENDING, asks the operator, and goes LIVE with one rename on the yes", async () => {
    const { root, service, asked, stage } = await setup();
    const site = await stage();
    expect(site).toMatchObject({ status: "PENDING", decisionId: "nous_decision:1", fileCount: 2, expiresAt: "2027-01-07T12:00:00.000Z" });
    expect(site.slug).toMatch(/^launch-page-[0-9a-f]{8}$/);
    expect(site.url).toBe(publicSiteUrl(site.slug));
    expect(asked[0]).toMatchObject({ category: "EXTERNAL", action: { type: "PUBLIC_SITE", siteId: site.id }, refs: { operatorReadsFirst: true } });
    expect(asked[0]!.body).toContain("publish my landing page");
    expect(existsSync(path.join(root, site.slug))).toBe(false);
    expect(await service.approve("user:o", site.id)).toContain(site.url);
    expect(await readFile(path.join(root, site.slug, "assets/app.css"), "utf8")).toBe("body{}");
    expect((await service.list("user:o"))[0]).toMatchObject({ status: "LIVE" });
    await expect(service.approve("user:o", site.id)).rejects.toThrow(/live/);
    await expect(service.approve("user:other", site.id)).rejects.toThrow(/No such/);
  });

  it("expires a LIVE site in the sweep and removes its files; Extend moves the date first", async () => {
    const { root, service, stage, tick } = await setup();
    const site = await stage({ days: 1 });
    await service.approve("user:o", site.id);
    expect((await service.extend("user:o", site.id)).expiresAt).toBe("2027-01-08T12:00:00.000Z");
    tick(10 * 86_400_000);
    expect(await service.sweep()).toEqual({ expired: 0, declined: 0 });
    tick(30 * 86_400_000);
    expect(await service.sweep()).toEqual({ expired: 1, declined: 0 });
    expect(existsSync(path.join(root, site.slug))).toBe(false);
    expect((await service.list("user:o"))[0]).toMatchObject({ status: "EXPIRED" });
    await expect(service.extend("user:o", site.id)).rejects.toThrow(/expired/);
  });

  it("drops the staged files of a declined ask", async () => {
    const { root, repository, service, stage } = await setup();
    const site = await stage();
    repository.decisions.set(site.decisionId!, "OPEN");
    expect(await service.sweep()).toEqual({ expired: 0, declined: 0 });
    repository.decisions.set(site.decisionId!, "DECLINED");
    expect(await service.sweep()).toEqual({ expired: 0, declined: 1 });
    expect(existsSync(path.join(root, ".staging", site.id))).toBe(false);
    await expect(service.approve("user:o", site.id)).rejects.toThrow(/deleted/);
  });

  it("takes a live site down at once (nginx answers 410 for a missing folder)", async () => {
    const { root, service, stage } = await setup();
    const site = await stage();
    await service.approve("user:o", site.id);
    expect((await service.takeDown("user:o", site.id)).status).toBe("DELETED");
    expect(existsSync(path.join(root, site.slug))).toBe(false);
  });

  it("refuses traversal, odd names, other types, a missing request or index", async () => {
    for (const bad of ["../x.html", "/etc/x.html", "a//b.html", ".env", ".hidden/x.html", "a/../b.html", "x.php", "a\\b.html", "index.html/", "x.html\0"]) expect(safeSitePath(bad), bad).toBeNull();
    expect(safeSitePath("assets/img/logo.PNG")).toBe("assets/img/logo.PNG");
    const { service, upload, stage, asked } = await setup();
    await expect(stage({ uploads: [await upload("index.html"), await upload("../../etc/cron.d/x.html")] })).rejects.toThrow(/plain relative path/);
    await expect(stage({ request: "  " })).rejects.toThrow(/user asked/);
    await expect(stage({ uploads: [await upload("about.html")] })).rejects.toThrow(/index.html/);
    await expect(stage({ uploads: [await upload("index.html"), await upload("index.html")] })).rejects.toThrow(/twice/);
    expect(asked).toHaveLength(0);
    expect(await service.list("user:o")).toEqual([]);
  });
});

describe("public sites host and routes", () => {
  const confUrl = new URL("deploy/nginx/space-sites.conf", repoRoot);
  // The public export ships no private nginx config or deploy CLI; the service and route tests still run there.
  it.skipIf(!existsSync(confUrl))("serves static files only, with the strict headers and 410 when gone", () => {
    const conf = readFileSync(confUrl, "utf8").replace(/#.*$/gm, "");
    expect(conf).not.toMatch(/^\s*(?:proxy_pass|fastcgi_pass|uwsgi_pass|scgi_pass|grpc_pass)\b/m);
    expect(conf).not.toMatch(/\/api\b|spaceapp.example|Set-Cookie|add_header\s+Access-Control/i);
    expect(conf).toMatch(/root \/opt\/spaceapp\/var\/public-sites\/\$site_slug;/);
    expect(conf).toMatch(/disable_symlinks on;/);
    expect(conf).toMatch(/Content-Security-Policy "sandbox allow-scripts[^"]*connect-src 'none'/);
    for (const header of ['X-Content-Type-Options "nosniff"', "Referrer-Policy", 'X-Robots-Tag "noindex', "Cache-Control \"public, max-age=300\""]) expect(conf).toContain(header);
    expect(conf).toMatch(/if \(!-d \/opt\/spaceapp\/var\/public-sites\/\$site_slug\) \{\s+return 410;/);
    expect(conf).not.toMatch(/server_name[^;]*\*\.sites/); // a wildcard name would win over the slug regex
    expect(conf).toMatch(/server_name "~\^\(\?<site_slug>[^"]*\{0,62\}[^"]*";/); // unquoted, nginx -t fails on the {
    // The public route forwards only a site's own name, reads only and without cookies.
    const route = readFileSync(new URL("space-sites-public.conf", confUrl), "utf8").replace(/#.*$/gm, "");
    expect(route.match(/^\s*server_name .*$/gm)).toEqual([expect.stringContaining("(?<site_slug>[a-z0-9][a-z0-9-]{0,62})\\.example.invalid$")]);
    expect(route).not.toMatch(/default_server|\$(?:http_)?host\b|spaceapp.example/);
    for (const line of ["proxy_set_header Host $site_example.invalid;", 'proxy_set_header Cookie "";', "proxy_ssl_name $site_example.invalid;", "proxy_ssl_verify on;", "set_real_ip_from 127.0.0.1;", "limit_req_status 429;", "limit_conn_status 429;"]) expect(route).toContain(line);
    expect(route).toMatch(/if \(\$request_method !~ "\^\(GET\|HEAD\)\$"\) \{\s+return 405;/);
  });
  it("keeps the routes off the public list; the CLI route checks its pane token", () => {
    for (const route of [...publicPaths]) expect(String(route)).not.toMatch(/public-sites/);
    expect(isCliBridgeRoutePath(cliPublicSitesPath)).toBe(true);
    expect(isCliBridgeRoutePath("/api/public-sites")).toBe(false);
  });
});

describe.skipIf(!existsSync(cli))("space-publish-site", () => {
  const env = { PATH: process.env.PATH ?? "", SPACE_AGENT_FILES_ENDPOINT: "http://127.0.0.1:9/api/cli/agent-files", SPACE_AGENT_FILES_TOKEN: "t" };
  const runCli = (args: string[]) => run(process.execPath, [cli, ...args], { env }).then(() => ({ code: 0, stderr: "" }), (error: { code: number; stderr: string }) => error);
  it("fails clearly without the user's explicit request", async () => {
    const dir = await temp();
    await writeFile(path.join(dir, "index.html"), "<h1>x</h1>");
    const result = await runCli([dir, "--title", "x"]);
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/only when the user explicitly asked/);
  });
  it("refuses a symlink anywhere in the folder and files of other types", async () => {
    const dir = await temp();
    await writeFile(path.join(dir, "index.html"), "<h1>x</h1>");
    await mkdir(path.join(dir, "a"));
    await symlink("/etc/hostname", path.join(dir, "a", "leak.txt"));
    expect((await runCli([dir, "--title", "x", "--request", "publish it"])).stderr).toMatch(/a\/leak\.txt is a symlink/);
    await rm(path.join(dir, "a"), { recursive: true });
    await writeFile(path.join(dir, "run.php"), "<?php");
    expect((await runCli([dir, "--title", "x", "--request", "publish it"])).stderr).toMatch(/run\.php: only html/);
  });
});

describe("POST /api/cli/public-sites", () => {
  it("stages the folder under the pane's room owner with each URI-encoded path, and refuses without a pane token", async () => {
    const Fastify = (await import("fastify")).default;
    const multipart = (await import("@fastify/multipart")).default;
    const { registerPublicSitesRoutes } = await import("../src/public-sites-routes.js");
    const { root, service, asked } = await setup();
    const app = Fastify();
    await app.register(multipart, { limits: { fields: 4, files: 9 } });
    registerPublicSitesRoutes(app, { service, root, routeOptions: {}, audit: async () => undefined,
      store: { getPaneOwner: async () => null, getRoom: async () => ({ ownerUserId: "user:o" }), upsertUser: async () => ({ id: "user:o" }) } as never,
      requireBridge: async (request, reply) => request.headers["x-token"] === "ok" ? { claims: { roomId: "room:r", paneId: "pane:p" } } : (void reply.status(401).send({}), null) });
    const part = (name: string, body: string, filename?: string) => `--b\r\nContent-Disposition: form-data; name="${name}"${filename ? `; filename="${filename}"` : ""}\r\n\r\n${body}\r\n`;
    const payload = part("title", "Docs") + part("request", "please publish the docs") + part("source", "/w/docs") + part("expiresDays", "7")
      + part("file", "<h1>a</h1>", "index.html") + part("file", "p{}", encodeURIComponent("css/site.css")) + "--b--\r\n";
    const headers = { "content-type": "multipart/form-data; boundary=b" };
    expect((await app.inject({ method: "POST", url: cliPublicSitesPath, headers, payload })).statusCode).toBe(401);
    const response = await app.inject({ method: "POST", url: cliPublicSitesPath, headers: { ...headers, "x-token": "ok" }, payload });
    expect(response.statusCode).toBe(200);
    const site = response.json().site;
    expect(site).toMatchObject({ ownerId: "user:o", title: "Docs", status: "PENDING", fileCount: 2, sourcePath: "/w/docs" });
    expect(await readFile(path.join(root, ".staging", site.id, "css/site.css"), "utf8")).toBe("p{}");
    expect(asked[0]!.body).toContain("please publish the docs");
    const bad = part("title", "x") + part("request", "r") + part("file", "<h1>a</h1>", "index.html") + part("file", "x", encodeURIComponent("../up.html")) + "--b--\r\n";
    expect((await app.inject({ method: "POST", url: cliPublicSitesPath, headers: { ...headers, "x-token": "ok" }, payload: bad })).json().error.code).toBe("PUBLIC_SITE_FILE_REFUSED");
    await app.close();
  });
});
