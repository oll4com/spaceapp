import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { expect, it } from "vitest";
import { PostgresSpaceStore } from "@space/db";
import { registerLiveRoutes } from "../src/live-routes.js";

// Sentry SPACEAPP-API-31: dev wrote the voice audit under stable's read-only root and answered 500.
it("writes the voice audit under the instance's own install root", async () => {
  const installRoot = await mkdtemp(join(tmpdir(), "live-audit-"));
  const app = Fastify();
  try {
    app.addHook("onRequest", async request => { request.user = { id: "owner:a" } as never; });
    registerLiveRoutes(app, { config: { installRoot }, auth: {}, store: Object.create(PostgresSpaceStore.prototype), routeOptions: {}, assertRoomAccess: async () => ({}) } as never);
    const answer = await app.inject({ method: "POST", url: "/api/voice/realtime/logs", payload: { roomId: "room:a", event: "connected" } });
    expect(answer.statusCode, answer.body).toBe(200);
    const directory = join(installRoot, "var/live-voice-logs/owners"), files = await readdir(directory);
    expect(files).toHaveLength(1);
    expect(JSON.parse(await readFile(join(directory, files[0]!), "utf8"))).toMatchObject({ ownerId: "owner:a", roomId: "room:a", event: "connected" });
  } finally {
    await app.close();
    await rm(installRoot, { recursive: true, force: true });
  }
});
