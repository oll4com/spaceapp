import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBrowserHostServer, type BrowserHostRequestHandler } from "@space/browser-host";
import type { Pane } from "@space/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { messageKeepingBrowserHostClient } from "../src/browser-input-client.js";
import { getApiConfig } from "../src/config.js";
import { nativeDatabaseReady, wakeNativeService } from "../src/native-demand.js";
import { createWorkerReadinessChecker, isWorkerIdle } from "../src/worker-readiness.js";

const closers: Array<() => Promise<unknown> | void> = [];
afterEach(async () => { vi.unstubAllEnvs(); for (const close of closers.splice(0)) await close(); });

/** The supervisor's side: reads the name, starts the service, then closes the connection. */
async function supervisor(start: (name: string) => Promise<void> = async () => undefined): Promise<string[]> {
  const asked: string[] = [];
  const server: Server = createServer((socket) => {
    socket.on("error", () => undefined).once("data", (line) => { asked.push(String(line)); void start(String(line)).then(() => socket.destroy()); });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  closers.push(() => new Promise((done) => server.close(done)));
  vi.stubEnv("SPACE_NATIVE_DEMAND_PORT", String((server.address() as AddressInfo).port));
  return asked;
}

describe("desktop services on demand", () => {
  it("waits until the supervisor has started the service, and never throws when it is gone", async () => {
    let up = false;
    const asked = await supervisor(async () => { await new Promise((done) => setTimeout(done, 100)); up = true; });
    await wakeNativeService("temporal");
    expect([asked, up]).toEqual([["temporal\n"], true]);
    vi.stubEnv("SPACE_NATIVE_DEMAND_PORT", "1");
    await wakeNativeService("temporal");
  });

  it("waits for the desktop's database, and not at all on the server", async () => {
    await nativeDatabaseReady();
    const root = await mkdtemp(join(tmpdir(), "space-demand-"));
    closers.push(() => rm(root, { recursive: true, force: true }));
    vi.stubEnv("SPACE_NATIVE_DATABASE_READY", join(root, "ready"));
    let ready = false;
    const waiting = nativeDatabaseReady().then(() => { ready = true; });
    await new Promise((done) => setTimeout(done, 100));
    expect(ready).toBe(false);
    await writeFile(join(root, "ready"), "");
    await waiting;
  });

  it("reads a stopped Temporal as idle without starting it, and as an error on the server", async () => {
    const config = getApiConfig({ SPACE_TEMPORAL_ADDRESS: "127.0.0.1:1" });
    const asked = await supervisor();
    const idle = createWorkerReadinessChecker(config);
    expect(isWorkerIdle(await idle())).toBe(true);
    expect(asked).toEqual([]);
    vi.stubEnv("SPACE_NATIVE_DEMAND_PORT", "");
    const server = await idle();
    expect([server.status, isWorkerIdle(server)]).toEqual(["ERROR", false]);
    await idle.dispose?.();
  }, 20_000);

  it("starts the browser host with the first call but not with a health check", async () => {
    const root = await mkdtemp(join(tmpdir().length > 40 ? "/tmp" : tmpdir(), "space-demand-"));
    closers.push(() => rm(root, { recursive: true, force: true }));
    const socketPath = join(root, "host.sock");
    const handler = { async request() { return null; } } as unknown as BrowserHostRequestHandler;
    const asked = await supervisor(async () => { const host = await createBrowserHostServer({ socketPath, handler }); closers.unshift(() => host.close()); });
    const client = messageKeepingBrowserHostClient(getApiConfig({ SPACE_BROWSER_HOST_TRANSPORT: "unix", SPACE_BROWSER_HOST_SOCKET: socketPath }));
    closers.unshift(() => client.close());
    await expect(client.health()).rejects.toThrow();
    expect(asked).toEqual([]);
    expect(await client.getActive({ id: "pane:a" } as Pane)).toBeNull();
    await client.getActive({ id: "pane:a" } as Pane);
    expect(asked).toEqual(["browser-host\n"]);
  });
});
