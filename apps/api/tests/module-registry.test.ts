import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import type { SpaceStore } from "@space/runtime";
import { optionalModuleIds, type OptionalModuleId } from "../src/config.js";
import { MODULES, modulesChangeable, nextModules, registerModuleRoutes, storedModules } from "../src/module-registry.js";

const root = new URL("../../..", import.meta.url).pathname;
const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
});

// SpaceApp Native Phase 6.6: every route group and web surface belongs to exactly one module or to the core.
describe("module ownership guard", () => {
  const source = files(join(root, "apps/api/src")).map((path) => readFileSync(path, "utf8")).join("\n");
  it("each module's routes are the register calls its SPACE_OPTIONAL_MODULES check gates, and nothing else calls them", () => {
    const gated = new Map<string, Set<string>>(optionalModuleIds.map((id) => [id, new Set()]));
    for (const line of source.split("\n")) {
      for (const [, id, rest] of line.matchAll(/optionalModules\.has\("([a-z-]+)"\)(.*?)(?=optionalModules\.has\(|$)/g)) {
        const first = /\b(register[A-Z]\w*)\(/.exec(rest!)?.[1];
        if (first) gated.get(id!)!.add(first);
      }
    }
    for (const id of optionalModuleIds) expect([...gated.get(id)!].sort(), id).toEqual([...MODULES[id].routes].sort());
    const owners = optionalModuleIds.flatMap((id) => MODULES[id].routes);
    expect(new Set(owners).size).toBe(owners.length);
    for (const fn of owners) expect(source.match(new RegExp(`(?<!function )\\b${fn}\\(app\\b`, "g"))?.length ?? 0, `${fn} called once, behind its module`).toBe(1);
  });
  it("each module's web folders exist, belong to it alone, and the web hides them by its id", () => {
    const web = optionalModuleIds.flatMap((id) => MODULES[id].web);
    expect(new Set(web).size).toBe(web.length);
    const features = readdirSync(join(root, "apps/web/src/features"));
    for (const dir of web) expect(features, dir).toContain(dir);
    const webSource = files(join(root, "apps/web/src")).map((path) => readFileSync(path, "utf8")).join("\n");
    for (const id of optionalModuleIds.filter((one) => MODULES[one].web.length)) {
      expect(webSource.includes(`serverModuleOn("${id}")`) || new RegExp(`(module: |: )"${id}"`).test(readFileSync(join(root, "apps/web/src/features/pane-visibility/pane-module.tsx"), "utf8")
        + readFileSync(join(root, "apps/web/src/features/pane-visibility/use-panes-visibility.ts"), "utf8")), id).toBe(true);
    }
  });
  it("a dependency is a known module, and no module depends on a server-only one", () => {
    for (const id of optionalModuleIds) for (const dep of MODULES[id].dependsOn) expect(MODULES[dep].serverOnly && !MODULES[id].serverOnly).toBe(false);
  });
});

describe("module changes", () => {
  it("turning one on adds what it needs; turning off one another needs is refused", () => {
    const saved = (MODULES.video.dependsOn as OptionalModuleId[]);
    MODULES.video.dependsOn = ["design"];
    try {
      expect(nextModules(new Set(), "video", true)).toEqual({ modules: new Set(["video", "design"]) });
      expect(nextModules(new Set(["video", "design"]), "design", false)).toEqual({ neededBy: ["video"] });
      expect(nextModules(new Set(["video", "design"]), "video", false)).toEqual({ modules: new Set(["design"]) });
    } finally { MODULES.video.dependsOn = saved; }
  });

  async function app(env: NodeJS.ProcessEnv, modules: OptionalModuleId[] = []) {
    const settings: Record<string, unknown> = {};
    const store = {
      getOwnerCredentials: async () => ({ user: { id: "user:owner", email: "someone@example.invalid", role: "ADMIN" } }),
      getUserSettings: async () => settings,
      updateUserSettings: async (_id: string, patch: Record<string, unknown>) => Object.assign(settings, patch),
      upsertUser: async (user: unknown) => user,
      recordAuditEvent: async () => undefined
    } as unknown as SpaceStore;
    const restart = vi.fn();
    const server = Fastify();
    server.addHook("onRequest", async (request) => { (request as { user?: unknown }).user = { id: "user:owner", role: request.headers["x-role"] ?? "ADMIN" }; });
    registerModuleRoutes(server, { store, config: { optionalModules: new Set(modules) }, routeOptions: {}, env, restart });
    return { server, store, settings, restart };
  }

  it("the desktop saves the choice in the owner's settings and restarts; a server only lists", async () => {
    const desktop = await app({ SPACE_LOCAL_AUTH_SECRET: "s".repeat(40) });
    expect(await storedModules(desktop.store)).toBeNull();
    const list = (await desktop.server.inject({ url: "/api/admin/modules" })).json();
    expect(list.changeable).toBe(true);
    expect(list.modules.find((one: { id: string }) => one.id === "waitlist").available).toBe(false);
    const on = await desktop.server.inject({ method: "PUT", url: "/api/admin/modules/design", payload: { enabled: true } });
    expect(on.json()).toEqual({ restarting: true, modules: ["design"] });
    await vi.waitFor(() => expect(desktop.restart).toHaveBeenCalledOnce());
    expect([...await storedModules(desktop.store) ?? []]).toEqual(["design"]);
    expect((await desktop.server.inject({ method: "PUT", url: "/api/admin/modules/waitlist", payload: { enabled: true } })).statusCode).toBe(409);
    expect((await desktop.server.inject({ method: "PUT", url: "/api/admin/modules/nope", payload: { enabled: true } })).statusCode).toBeGreaterThanOrEqual(400); // the app's error handler makes it 400
    expect((await desktop.server.inject({ url: "/api/admin/modules", headers: { "x-role": "USER" } })).statusCode).toBe(403);

    const server = await app({}, ["games"]);
    expect((await server.server.inject({ url: "/api/admin/modules" })).json().changeable).toBe(false);
    expect((await server.server.inject({ method: "PUT", url: "/api/admin/modules/design", payload: { enabled: true } })).statusCode).toBe(409);
    expect(server.settings).toEqual({});
    expect(server.restart).not.toHaveBeenCalled();
  });

  it("a public install changes modules from Settings unless it names them itself; a Nous Cloud box and other servers never do", async () => {
    const install = { SPACE_PUBLIC_DISTRIBUTION: "true", SPACE_OPTIONAL_MODULES: "none" };
    const changed = await app(install);
    expect((await changed.server.inject({ method: "PUT", url: "/api/admin/modules/design", payload: { enabled: true } })).json()).toEqual({ restarting: true, modules: ["design"] });
    expect([...await storedModules(changed.store) ?? []]).toEqual(["design"]);
    expect((await changed.server.inject({ method: "PUT", url: "/api/admin/modules/design", payload: { enabled: true }, headers: { "x-role": "USER" } })).statusCode).toBe(403);
    expect(modulesChangeable({ SPACE_PUBLIC_DISTRIBUTION: "true" })).toBe(true);
    for (const named of ["all", "job-copilot,games"]) expect(modulesChangeable({ ...install, SPACE_OPTIONAL_MODULES: named }), named).toBe(false);
    expect(modulesChangeable({ ...install, SPACE_NOUS_CLOUD_GATEWAY_URL: "https://box.example", SPACE_NOUS_CLOUD_GATEWAY_KEY_FILE: "/run/key" })).toBe(false);
    expect(modulesChangeable({ SPACE_OPTIONAL_MODULES: "none" })).toBe(false);
  });

  it("a saved id this version no longer knows is dropped", async () => {
    const { store, settings } = await app({ SPACE_LOCAL_AUTH_SECRET: "s".repeat(40) });
    settings.optionalModules = ["games", "retired-module"];
    // Saved before the browser was split out: it stays on; "!browser" is how the owner turns it off.
    expect([...await storedModules(store) ?? []]).toEqual(["games", "browser"]);
    settings.optionalModules = ["games", "!browser"];
    expect([...await storedModules(store) ?? []]).toEqual(["games"]);
  });

  it("turning a module on downloads its checked binaries first; their removal waits until it is off", async () => {
    const body = Buffer.from("module binary");
    const files = createServer((_request, response) => response.end(body));
    await new Promise<void>((resolve) => files.listen(0, "127.0.0.1", resolve));
    const url = `http://127.0.0.1:${(files.address() as { port: number }).port}/tool.bin`;
    const platform = process.platform as "linux";
    const saved = MODULES.video.binaries;
    const dataRoot = mkdtempSync(join(tmpdir(), "space-data-"));
    const env = { SPACE_LOCAL_AUTH_SECRET: "s".repeat(40), SPACE_HOST_INSTALL_ROOT: dataRoot };
    try {
      MODULES.video.binaries = { [platform]: [{ name: "tool.bin", url, size: body.length, sha256: "0".repeat(64) }] };
      const bad = await app(env);
      expect((await bad.server.inject({ method: "PUT", url: "/api/admin/modules/video", payload: { enabled: true } })).json().error.code).toBe("CHECKSUM_MISMATCH");
      expect(bad.settings).toEqual({});

      MODULES.video.binaries = { [platform]: [{ name: "tool.bin", url, size: body.length, sha256: createHash("sha256").update(body).digest("hex") }] };
      const desktop = await app(env);
      expect((await desktop.server.inject({ method: "PUT", url: "/api/admin/modules/video", payload: { enabled: true } })).json().modules).toEqual(["video"]);
      expect(readFileSync(join(dataRoot, "modules", "video", "tool.bin"))).toEqual(body);
      const enabled = await app(env, ["video"]);
      expect((await enabled.server.inject({ url: "/api/admin/modules" })).json().modules.find((one: { id: string }) => one.id === "video").downloadedBytes).toBe(body.length);
      expect((await enabled.server.inject({ method: "DELETE", url: "/api/admin/modules/video/files" })).statusCode).toBe(409);
      expect((await desktop.server.inject({ method: "DELETE", url: "/api/admin/modules/video/files" })).json()).toEqual({ removedBytes: body.length });
      expect(readdirSync(join(dataRoot, "modules"))).toEqual([]);
    } finally {
      MODULES.video.binaries = saved;
      files.close();
    }
  });
});
