import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import multipart from "@fastify/multipart";
import Fastify from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { InMemoryNousAttachmentRepository } from "@space/db";
import { registerNousAttachments } from "../src/nous/attachment-routes.js";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAACXBIWXMAAAABAAAAAQBPJcTWAAAAEElEQVR4nGP4w8AARww4OQDyTwvRz8ovMQAAAABJRU5ErkJggg==", "base64");

function form(name: string, type: string, data: Buffer | string) {
  const boundary = "mediaboundary";
  const payload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: ${type}\r\n\r\n`),
    Buffer.isBuffer(data) ? data : Buffer.from(data), Buffer.from(`\r\n--${boundary}--\r\n`)]);
  return { headers: { "content-type": `multipart/form-data; boundary=${boundary}` }, payload };
}

describe("Nous Media library (plan clipboard:JES79C3K6kk7)", () => {
  it("lists sent, agent-made and editor photos with their lineage, copies one to send again, keeps agent and editor photos, deletes", async () => {
    const root = await mkdtemp(join(tmpdir(), "nous-media-"));
    roots.push(root);
    const app = Fastify();
    await app.register(multipart);
    app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, _request, reply) => {
      void reply.code(error.statusCode ?? (error.name === "SpaceNotFoundError" ? 404 : 500)).send({ error: { code: error.code ?? error.name, message: error.message } });
    });
    const repository = new InMemoryNousAttachmentRepository();
    const attachments = registerNousAttachments(app, { config: { browserEvidenceArtifactRoot: root }, routeOptions: {},
      owner: (request) => Promise.resolve(String(request.headers["x-owner"] ?? "user:operator")), parseQuery: (schema, query) => schema.parse(query), repository });

    // The operator sends a photo; an unsent upload is not in Media.
    const [sent] = (await app.inject({ method: "POST", url: "/api/nous/attachments", ...form("me.png", "image/png", png) })).json().attachments;
    expect((await app.inject({ method: "GET", url: "/api/nous/media" })).json()).toEqual({ items: [], next: null });
    await attachments.link("user:operator", "nous_msg:m1aaaaaa", [sent.id]);

    // "Send to agent" copies it; the agent's edit of the copy is a version of the original.
    const copy = (await app.inject({ method: "POST", url: `/api/nous/media/${sent.id}/copy` })).json().attachment;
    expect(copy).toMatchObject({ kind: "IMAGE", messageId: null, width: 4, height: 3 });
    expect(copy.id).not.toBe(sent.id);
    const agent = (await attachments.storeImage("user:operator", { filename: "edited-1.png", mimeType: "image/png", bytes: png, parentId: copy.id })).attachment;

    // The app's editor saves a version of the agent's photo; it must be one image.
    const edited = await app.inject({ method: "POST", url: `/api/nous/media?parentId=${encodeURIComponent(agent.id)}`, ...form("text.png", "image/png", png) });
    expect(edited.statusCode).toBe(201);
    expect(edited.json()).toMatchObject({ item: { origin: "EDITED", parentId: agent.id }, parent: { id: agent.id, origin: "AGENT", parentId: sent.id } });
    expect((await app.inject({ method: "POST", url: `/api/nous/media?parentId=${encodeURIComponent(agent.id)}`, ...form("a.txt", "text/plain", "hi") })).statusCode).toBe(422);

    const list = (await app.inject({ method: "GET", url: "/api/nous/media" })).json();
    expect(list.items.map((item: { origin: string; parentId: string | null }) => [item.origin, item.parentId]))
      .toEqual([["EDITED", agent.id], ["AGENT", sent.id], ["SENT", null]]);
    expect(list.items[0]).not.toHaveProperty("meta");
    expect(list.items[0]).not.toHaveProperty("messageKind");
    expect((await app.inject({ method: "GET", url: "/api/nous/media?origin=AGENT" })).json().items.map((item: { id: string }) => item.id)).toEqual([agent.id]);
    expect((await app.inject({ method: "GET", url: `/api/nous/media?parentId=${encodeURIComponent(sent.id)}` })).json().items.map((item: { id: string }) => item.id)).toEqual([agent.id]);
    expect((await app.inject({ method: "GET", url: `/api/nous/media?before=${encodeURIComponent(list.items[0].id)}` })).json().items).toHaveLength(2);

    // Another user sees nothing of it.
    expect((await app.inject({ method: "GET", url: "/api/nous/media", headers: { "x-owner": "user:other" } })).json().items).toEqual([]);
    expect((await app.inject({ method: "GET", url: `/api/nous/media/${sent.id}`, headers: { "x-owner": "user:other" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "DELETE", url: `/api/nous/media/${sent.id}`, headers: { "x-owner": "user:other" } })).statusCode).toBe(404);

    // The sweep removes the unsent copy only: agent and editor photos stay in Media without a message.
    const removed = await repository.removeUnsent(new Date(Date.now() + 86_400_000).toISOString());
    expect(removed.map((row) => row.id)).toEqual([copy.id]);

    const sentPath = (await repository.get("user:operator", sent.id))!.storagePath;
    expect((await app.inject({ method: "DELETE", url: `/api/nous/media/${sent.id}` })).json()).toEqual({ removed: true });
    await expect(stat(sentPath)).rejects.toThrow();
    expect((await app.inject({ method: "GET", url: "/api/nous/media" })).json().items).toHaveLength(2);
    await app.close();
  });
});
