// Settings → Transfer (plan clipboard:HO2VBvn_aaPI step 4): the service runs scripts/space-transfer.mjs, pairs only on the target's code
// and refuses what the host has not set up.
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { expect, it } from "vitest";
import { registerTransferRoutes } from "../src/transfer-routes.js";
import { createTransferService, runNousTransfer, transferPairingCode } from "../src/transfer-service.js";

const db = "postgres://space:unused@127.0.0.1:1/space";

it("pairs only a card that shows the code the target printed, and stores no other field of it", async () => {
  const root = await mkdtemp(join(tmpdir(), "space-transfer-pair-"));
  const service = createTransferService({ installRoot: root, databaseUrl: db });
  const card = { format: "space-transfer-card", encryptPublicKey: "enc", signPublicKey: "sign" };
  const code = transferPairingCode(card);
  await expect(service.pair({ card: JSON.stringify({ ...card, signPublicKey: "other" }), code })).rejects.toThrow(/does not match/);
  expect((await service.status()).target).toBeNull();
  expect(await service.pair({ card: JSON.stringify({ ...card, applyCommand: "id" }), code })).toEqual({ pairingCode: code });
  expect(JSON.parse(await readFile(join(service.dir, "target-card.json"), "utf8"))).toEqual({ ...card, version: 1, pairedAt: expect.any(String) });
});

it("a failed job carries the script's last line, one job at a time, and Nous reads it", async () => {
  const root = await mkdtemp(join(tmpdir(), "space-transfer-api-"));
  const fake = join(root, "fake.mjs");
  await writeFile(fake, "setTimeout(() => { console.error('psql noise\\nspace-transfer: boom'); process.exit(1); }, 200);\n");
  const service = createTransferService({ installRoot: root, databaseUrl: db, script: fake });
  const started = await service.start({ action: "manifest" });
  await expect(service.start({ action: "manifest" })).rejects.toThrow(/job runs/);
  expect((await started.done).error).toBe("boom");
  expect((await runNousTransfer(service, { action: "manifest" })).result).toBe("boom");
  await expect(createTransferService({ installRoot: root, databaseUrl: null, script: fake }).start({ action: "manifest" })).rejects.toThrow(/no database URL/);
});

it("a real rollback is audited after it ends (the source is read-only until then); other actions at once", async () => {
  const root = await mkdtemp(join(tmpdir(), "space-transfer-route-"));
  await mkdir(join(root, "scripts"));
  await mkdir(join(root, "var", "transfer"), { recursive: true });
  await writeFile(join(root, "scripts", "space-transfer.mjs"), "setTimeout(() => console.log('{}'), 300);\n");
  await writeFile(join(root, "var", "transfer", "commands.json"), JSON.stringify({ switchCommand: "true" }));
  const audits: { action: string; at: number }[] = [];
  const store = { upsertUser: async (user: object) => user, recordAuditEvent: async (event: { action: string }) => { audits.push({ action: event.action, at: Date.now() }); } };
  const app = Fastify();
  app.addHook("onRequest", async (request) => { request.user = { id: "user:admin", role: "ADMIN" } as typeof request.user; });
  registerTransferRoutes(app, { store: store as never, config: { installRoot: root, databaseUrl: db }, routeOptions: {} });
  const run = async (body: object) => {
    const answer = await app.inject({ method: "POST", url: "/api/transfer/run", payload: body });
    expect(answer.statusCode).toBe(200);
    while (!(await app.inject({ url: "/api/transfer" })).json().job.endedAt) await new Promise((resolve) => setTimeout(resolve, 50));
    return Date.parse((await app.inject({ url: "/api/transfer" })).json().job.endedAt as string);
  };
  const dryEnded = await run({ action: "rollback", dryRun: true });
  const realEnded = await run({ action: "rollback" });
  await app.close();
  expect(audits.map((entry) => entry.action)).toEqual(["transfer.rollback", "transfer.rollback"]);
  expect(audits[0]!.at).toBeLessThan(dryEnded);
  expect(audits[1]!.at).toBeGreaterThanOrEqual(realEnded);
});
