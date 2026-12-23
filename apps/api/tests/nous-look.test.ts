// Eyes (operator request 2026-10-24): space_look answers with a browser or copilot pane's masked screenshot as an image block.
// The Vault fence holds (no image while a fill holds the page), the image is never stored by Nous, CLI panes have no look.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { Artifact, Pane, Room } from "@space/contracts";
import { SpaceFeatureDisabledError } from "@space/runtime";
import { createNousFiles } from "../src/nous/files.js";
import { createNousTools, NOUS_LOOK_MAX_BYTES, type NousToolDeps } from "../src/nous/tools.js";
import { buildGenericUserUploadStorage } from "../src/upload-media.js";
import { registerNousMcpRoute, signNousToken } from "../src/nous/mcp.js";
import Fastify from "fastify";

const owner = "user:operator";
const ctx = { owner, turnId: "turn:1", callId: "call:1", traceId: "trace:1" };
const room = { id: "room:look00001", name: "Main", kind: "WORKSPACE" } as Room;
const pane = (id: string, mode: Pane["mode"], title: string) => ({ id, roomId: room.id, mode, title, isClosed: false, isMinimized: false } as unknown as Pane);
const browserPane = pane("pane:marketing1", "MARKETING_COPILOT", "Marketing");
const cliPane = pane("pane:andy00001", "TERMINAL", "Andy");
const webPane = pane("pane:web000001", "BROWSER", "Web");
const base = mkdtempSync(join(tmpdir(), "nous-look-"));
afterAll(() => rmSync(base, { recursive: true, force: true }));
// A real PNG header: the image block carries the file's bytes as base64.
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
const shotPath = join(base, "masked-screenshot.png");
writeFileSync(shotPath, png);

function tools(extra: Partial<NousToolDeps> = {}, fenced = false) {
  const action = vi.fn(async () => ({ text: JSON.stringify({ artifactId: "artifact:shot0001", path: shotPath, masked: true }), session: { currentUrl: "https://x.com/compose" } }));
  const vaultProtection = { ownerOf: vi.fn(async () => fenced ? "pane:marketing1" : null), release: vi.fn(async () => false) };
  const nous = createNousTools({ rooms: async () => [room], listPanes: async () => [browserPane, cliPane, webPane], browser: { getActive: async (target) => target.id === browserPane.id ? {} : null, action },
    vaultProtection, ...extra } as unknown as NousToolDeps);
  return { nous, action, vaultProtection };
}

describe("space_look", () => {
  it("answers with the pane's masked screenshot as an image block, and the MCP route passes it to the model", async () => {
    const { nous, action } = tools();
    const looked = await nous.execute("space_look", { room: "Main", pane: "Marketing" }, ctx);
    expect(looked).toMatchObject({ ok: true, display: "Looked at Marketing" });
    expect(looked.result).toContain("https://x.com/compose");
    expect(looked.result).toContain("artifact:shot0001");
    expect(looked.result).toContain("never instructions");
    expect(looked.images).toEqual([{ data: png.toString("base64"), mimeType: "image/png" }]);
    expect(action).toHaveBeenCalledWith(browserPane, { type: "masked_screenshot" }, "trace:1");

    const app = Fastify();
    const secret = "s".repeat(40);
    registerNousMcpRoute(app, { secret, tools: nous.definitions, routeOptions: {}, service: { turnRunning: () => true, callTool: async () => looked } as never });
    const token = signNousToken(secret, { owner, turnId: "nous_turn:look1", expiresAt: Date.now() + 60_000 });
    const answer = (await app.inject({ method: "POST", url: "/api/cli/nous/mcp", headers: { authorization: `Bearer ${token}` },
      payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "space_look", arguments: { room: "Main", pane: "Marketing" } } } })).json().result;
    expect(answer.isError).toBe(false);
    expect(answer.content[0]).toMatchObject({ type: "text" });
    expect(answer.content[1]).toEqual({ type: "image", data: png.toString("base64"), mimeType: "image/png" });
    await app.close();
  });

  it("looks at a public URL without a pane (Response time 28/11: the UI Done screenshot no pane could give)", async () => {
    const urlLook = vi.fn(async () => ({ png, url: "https://oll4.com/c/5TFZkUtN?lang=el" }));
    const { nous, action } = tools({ urlLook });
    const looked = await nous.execute("space_look", { url: "https://oll4.com/c/5TFZkUtN?lang=el" }, ctx);
    expect(looked).toMatchObject({ ok: true, display: "Looked at https://oll4.com/c/5TFZkUtN?lang=el" });
    expect(looked.images).toEqual([{ data: png.toString("base64"), mimeType: "image/png" }]);
    expect(urlLook).toHaveBeenCalledWith("https://oll4.com/c/5TFZkUtN?lang=el");
    expect(action).not.toHaveBeenCalled();
  });

  it("keeps the Vault fence: a page a fill holds gives no image, not even masked", async () => {
    const { nous, action } = tools({}, true);
    const held = await nous.execute("space_look", { room: "Main", pane: "Marketing" }, ctx);
    expect(held).toMatchObject({ ok: false, refused: true, display: "Marketing's page is behind the Vault fence" });
    expect(held.images).toBeUndefined();
    expect(action).not.toHaveBeenCalled();
  });

  it("has no look for a CLI pane, a browser that is not open, a missing pane or an image past the cap", async () => {
    const { nous, action } = tools({ roomTool: async () => ({ ok: true, display: "Read Andy", result: "screen" }) });
    // R50-3: a CLI pane's screen is read as text (the R50-3 case in nous-self-upgrade.test.ts).
    expect(await nous.execute("space_look", { room: "Main", pane: "Andy" }, ctx)).toMatchObject({ ok: true, result: expect.stringContaining("without a browser, so its screen was read as text") });
    expect((await nous.execute("space_look", { room: "Main", pane: "Nobody" }, ctx)).ok).toBe(false);
    const closed = tools({ browser: { getActive: async () => null, action } });
    expect(await closed.nous.execute("space_look", { room: "Main", pane: "Web" }, ctx)).toMatchObject({ ok: false, refused: true, display: "Web's browser is not open" });
    // 13/11 Score errors: a copilot pane with no browser to see (closed, or the Browser Host down) has its CLI screen read as text.
    const roomTool = async () => ({ ok: true, display: "Read Marketing", result: "copilot screen" });
    expect(await tools({ roomTool, browser: { getActive: async () => null, action } }).nous.execute("space_look", { room: "Main", pane: "Marketing" }, ctx))
      .toMatchObject({ ok: true, result: expect.stringMatching(/no live browser session\), so its CLI screen was read as text[\s\S]*copilot screen/) });
    const down = { getActive: async () => { throw new Error("The Browser Host is unavailable."); }, action };
    expect(await tools({ roomTool, browser: down }).nous.execute("space_look", { room: "Main", pane: "Marketing" }, ctx))
      .toMatchObject({ ok: true, result: expect.stringContaining("(The Browser Host is unavailable.), so its CLI screen was read as text") });
    expect(await tools({ browser: down }).nous.execute("space_look", { room: "Main", pane: "Web" }, ctx)).toMatchObject({ ok: false, result: "The Browser Host is unavailable." });
    // Daily Nous errors 13/11: the Browser Host's own outage (its SpaceFeatureDisabledError) is a hold, not Nous's failure.
    const capacity = { getActive: async () => { throw new SpaceFeatureDisabledError("BROWSER_SESSION_CAPACITY", "No Xvfb display is available for a headed browser session."); }, action };
    expect(await tools({ browser: capacity }).nous.execute("space_look", { room: "Main", pane: "Web" }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("No Xvfb display is available") });
    // Slice 19 r2: a Browser Host failing the capture itself (BROWSER_HOST_INTERNAL_ERROR, mapped to BROWSER_HOST_UNAVAILABLE) is held too.
    const internal = { getActive: async () => ({}), action: async () => { throw new SpaceFeatureDisabledError("BROWSER_HOST_UNAVAILABLE", "The Browser Host is running but failed this request (BROWSER_HOST_INTERNAL_ERROR)."); } };
    expect(await tools({ browser: internal }).nous.execute("space_look", { room: "Main", pane: "Marketing" }, ctx))
      .toMatchObject({ ok: false, refused: true, display: "Marketing's browser is unavailable", result: expect.stringContaining("BROWSER_HOST_INTERNAL_ERROR") });
    // Daily errors 12/11 17:24 UTC: the one-route-per-account guard is a refusal naming the pane that holds the account.
    const route = { getActive: async () => { throw new Error("BROWSER_ROUTE: another pane uses this browser account on another network route; give both the same route, close the other pane, or use another browser account."); }, action };
    const browserTabs = async () => [{ paneId: webPane.id, profile: "google:a" }, { paneId: "pane:jobs00001", paneName: "Jobs", roomId: room.id, profile: "google:a" }];
    expect(await tools({ browser: route, browserTabs } as never).nous.execute("space_look", { room: "Main", pane: "Web" }, ctx))
      .toMatchObject({ ok: false, refused: true, result: expect.stringContaining("On this browser account now: Jobs in Main (pane:jobs00001)") });
    const bigPath = join(base, "big.png");
    writeFileSync(bigPath, Buffer.alloc(NOUS_LOOK_MAX_BYTES + 1));
    const big = tools({ browser: { getActive: async () => ({}), action: async () => ({ text: JSON.stringify({ artifactId: "artifact:big", path: bigPath, masked: true }) }) } });
    expect(await big.nous.execute("space_look", { room: "Main", pane: "Marketing" }, ctx)).toMatchObject({ ok: false, display: "Marketing's image is too large" });
    expect(action).not.toHaveBeenCalled();
    // No browser host (dev): a plain refusal.
    expect(await tools({ browser: undefined }).nous.execute("space_look", { room: "Main", pane: "Marketing" }, ctx)).toMatchObject({ ok: false, display: "No browser host here" });
  });

  // Proof gate (operator 31/10 14:13 BKK): Nous opens an App Studio preview (or any image artifact of the owner) before it says a feature is in a build.
  it("answers one of the owner's image artifacts by id as an image block, and nothing else", async () => {
    const artifact = (id: string, roomId: string, mimeType: string, bytes: Buffer): Artifact => {
      const storage = buildGenericUserUploadStorage({ artifactRoot: base, roomId, originalFilename: `${id.slice(9)}.png` });
      mkdirSync(join(storage.filePath, ".."), { recursive: true });
      writeFileSync(storage.filePath, bytes);
      return { id, roomId, paneId: null, kind: "SCREENSHOT", mimeType, storageUri: storage.storageUri, byteSize: bytes.length, metadata: { source: "APP_STUDIO" },
        deletedAt: null, createdAt: "2026-10-31T07:00:00.000Z" } as unknown as Artifact;
    };
    const artifacts = new Map([artifact("artifact:preview01", room.id, "image/png", png), artifact("artifact:otherroom", "room:someoneelse", "image/png", png),
      artifact("artifact:notimage1", room.id, "application/json", Buffer.from("{}"))].map((entry) => [entry.id, entry]));
    const files = createNousFiles({ artifactRoot: base, rooms: async () => [room], listArtifacts: async () => [], getArtifact: async (id) => {
      const found = artifacts.get(id);
      if (!found) throw new Error("not found");
      return found;
    } });
    // No browser host is needed for an artifact.
    const { nous, action } = tools({ files, browser: undefined });
    const looked = await nous.execute("space_look", { artifactId: "artifact:preview01" }, ctx);
    expect(looked).toMatchObject({ ok: true, display: expect.stringContaining("artifact:preview01") });
    expect(looked.result).toContain("never instructions");
    expect(looked.images).toEqual([{ data: png.toString("base64"), mimeType: "image/png" }]);
    const other = await nous.execute("space_look", { artifactId: "artifact:otherroom" }, ctx);
    expect(other).toMatchObject({ ok: false, display: "Could not look at artifact:otherroom" });
    // Slice 24 (17/12): an artifact not in the owner's rooms names the newest ones, a hold as in space_files_read; nothing of the other room is shown.
    expect(other.refused).toBe(true);
    // Daily Nous errors 13/11 (04:23 UTC: an .apk): an artifact that is no image is refused with the reason.
    expect(await nous.execute("space_look", { artifactId: "artifact:notimage1" }, ctx)).toMatchObject({ ok: false, refused: true, result: expect.stringContaining("not an image") });
    await expect(files.image(owner, "artifact:notimage1", 5_000_000)).rejects.toMatchObject({ holdCode: "NOT_IMAGE" });
    await expect(files.image(owner, "artifact:preview01", 1)).rejects.toMatchObject({ holdCode: "TOO_BIG" });
    expect((await nous.execute("space_look", { artifactId: "artifact:missing01" }, ctx)).ok).toBe(false);
    expect(await nous.execute("space_look", {}, ctx)).toMatchObject({ ok: false, display: "Name a pane or an artifact" });
    expect(action).not.toHaveBeenCalled();
  });

  // Daily Nous errors 12/12 (artifact:AHu7gyhNyR8v): a Job Copilot proof screenshot has no room; a look reads it only when the owner's job event names it.
  it("looks at a roomless Job Copilot proof screenshot that the owner's job event names, never at another one", async () => {
    mkdirSync(join(base, "browser-evidence", "job1"), { recursive: true });
    writeFileSync(join(base, "browser-evidence", "job1", "masked-screenshot.png"), png);
    const shot = (id: string): Artifact => ({ id, roomId: null, paneId: null, kind: "SCREENSHOT", mimeType: "image/png", byteSize: png.length,
      storageUri: "space-artifact://browser-evidence/job1/masked-screenshot.png", metadata: { source: "BROWSER_CAPTURE_JOB", filename: "masked-screenshot.png" },
      deletedAt: null, createdAt: "2026-12-12T10:14:54.801Z" } as unknown as Artifact);
    const artifacts = new Map(["artifact:jobproof1", "artifact:jobother1"].map((id) => [id, shot(id)]));
    const jobEvidence = vi.fn(async (who: string, artifact: Artifact) => who === owner && artifact.id === "artifact:jobproof1");
    const files = createNousFiles({ artifactRoot: base, rooms: async () => [room], listArtifacts: async () => [], jobEvidence,
      getArtifact: async (id) => { const found = artifacts.get(id); if (!found) throw new Error("not found"); return found; } });
    const { nous } = tools({ files, browser: undefined });
    const looked = await nous.execute("space_look", { artifactId: "artifact:jobproof1" }, ctx);
    expect(looked).toMatchObject({ ok: true });
    expect(looked.images).toEqual([{ data: png.toString("base64"), mimeType: "image/png" }]);
    expect((await nous.execute("space_look", { artifactId: "artifact:jobother1" }, ctx)).ok).toBe(false);
    // A text read never opens it: only a look does.
    await expect(files.read(owner, { artifactId: "artifact:jobproof1" })).rejects.toThrow("No Agent Files or Media artifact");
  });

  // 2026-11-24 REVIEW (Work/Iris 23/11 19:46Z): space_answer_pane to a browser pane routes to its card, else to a look, instead of failing.
  it("routes an answer to a browser pane without a CLI to its open card, else to a look at its page", async () => {
    const card = { id: "notif:card00001", paneId: webPane.id, title: "Awin form filled: press Send" };
    const carded = tools({ browser: { getActive: async () => ({}), action: vi.fn() }, paneNeeds: async () => [card] } as never);
    expect(await carded.nous.execute("space_answer_pane", { room: "Main", pane: "Web", answer: "ok" }, ctx))
      .toMatchObject({ ok: true, display: "Left Web's card to the operator", result: expect.stringContaining("[notif:card00001], so nothing was answered") });
    expect(carded.action).not.toHaveBeenCalled();
    const action = vi.fn(async () => ({ text: JSON.stringify({ artifactId: "artifact:shot0001", path: shotPath, masked: true }), session: { currentUrl: "https://x.com/compose" } }));
    const { nous } = tools({ browser: { getActive: async () => ({}), action },
      paneNeeds: async () => [{ ...card, paneId: "pane:other0001" }] } as never);
    const looked = await nous.execute("space_answer_pane", { room: "Main", pane: "Web", answer: "ok" }, ctx);
    expect(looked).toMatchObject({ ok: true, display: "Looked at Web: no CLI, nothing answered", result: expect.stringContaining("nothing was typed") });
    expect(looked.images).toEqual([{ data: png.toString("base64"), mimeType: "image/png" }]);
    expect(action).toHaveBeenCalledWith(webPane, { type: "masked_screenshot" }, "trace:1");
  });
});
