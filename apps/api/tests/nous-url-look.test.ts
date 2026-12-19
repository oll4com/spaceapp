import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { SpaceConflictError } from "@space/runtime";
import { createUrlLook, lookAtUrl, maskedShotRetried, startFenceProxy } from "../src/nous/url-look.js";
import { uiProofMissing, UI_PROOF_HINT } from "../src/nous/request-done.js";
import { historicalToolHold } from "../src/nous/tool-holds.js";

const viaProxy = (port: number, options: { method?: string; path: string }) => new Promise<number>((resolve, reject) => {
  const req = request({ host: "127.0.0.1", port, method: options.method ?? "GET", path: options.path });
  req.on("connect", (res, socket) => { socket.destroy(); resolve(res.statusCode ?? 0); });
  req.on("response", (res) => { res.resume(); resolve(res.statusCode ?? 0); });
  req.on("error", reject);
  req.end();
});

describe("space_look {url} (Response time 28/11: a UI Done refused 11 times for want of a page screenshot)", () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => { for (const close of closers.splice(0)) await close(); });

  it("fences the page's every request to public hosts on web ports, loopback included", async () => {
    const secret: Server = createServer((_req, res) => res.end("secret"));
    await new Promise<void>((done) => secret.listen(0, "127.0.0.1", done));
    closers.push(() => new Promise((done) => secret.close(() => done())));
    const proxy = await startFenceProxy(async () => [{ address: "127.0.0.1", family: 4 }]);
    closers.push(proxy.close);
    const local = (secret.address() as AddressInfo).port;
    expect(await viaProxy(proxy.port, { path: `http://127.0.0.1:${local}/` })).toBe(403);
    expect(await viaProxy(proxy.port, { path: "http://localhost/" })).toBe(403);
    // A public name that resolves to this server (DNS rebinding) is refused on its address.
    expect(await viaProxy(proxy.port, { path: "http://rebind.example/" })).toBe(403);
    expect(await viaProxy(proxy.port, { method: "CONNECT", path: "169.254.169.254:443" })).toBe(403);
    expect(proxy.refused).toHaveLength(4);
    // Even an allowed address is reached only on 80/443.
    const open = await startFenceProxy(async () => [{ address: "127.0.0.1", family: 4 }], () => true);
    closers.push(open.close);
    expect(await viaProxy(open.port, { path: `http://127.0.0.1:${local}/` })).toBe(403);
  });

  it("takes one fresh masked shot when a frame detached mid-mask, and still refuses a second failure (space_look 19/12 11:51Z)", async () => {
    let calls = 0;
    await expect(maskedShotRetried(async () => { if (calls++ === 0) throw new SpaceConflictError("No frame for given id found"); return "png"; }, 0)).resolves.toBe("png");
    expect(calls).toBe(2);
    await expect(maskedShotRetried(async () => { throw new SpaceConflictError("mask"); }, 0)).rejects.toBeInstanceOf(SpaceConflictError);
    await expect(maskedShotRetried(async () => { calls++; throw new Error("other"); }, 0)).rejects.toThrow("other");
    expect(calls).toBe(3);
  });

  it("refuses a private URL before any Chrome starts", async () => {
    const look = createUrlLook({ chromePath: "/nonexistent/chrome" });
    await expect(look("http://127.0.0.1:4911/")).rejects.toThrow(/Private and local addresses/);
    const answer = await lookAtUrl(look, "http://10.0.0.1/", 1_000_000);
    expect(answer).toMatchObject({ ok: false, refused: true });
  });

  it("names the next call when a helper looks at Space's own host (Daily Nous errors 16-17/12, space_look http://127.0.0.1:4911/ ×15)", async () => {
    const look = createUrlLook({ chromePath: "/nonexistent/chrome", resolve: async () => [{ address: "10.0.0.5", family: 4 }] });
    // The host stays a plain string: the public export rewrites it as it rewrites the source's own-host list.
    const own = "spaceapp.example";
    const answer = await lookAtUrl(look, `https://${own}/`, 1_000_000);
    expect(answer).toMatchObject({ ok: false, refused: true });
    expect(answer.result).toContain("space_authenticated_ui_proof");
    expect(answer.result).toContain("space_self_check");
    expect((await lookAtUrl(look, `https://${own}:4911/api/artifacts/artifact:abc123`, 1_000_000)).result).toContain('space_files_read ({"artifactId":"artifact:abc123"})');
  });

  it("refuses a file:// URL or a local path as no web page, before any Chrome starts (Daily Nous errors 11/12 'getaddrinfo ENOTFOUND file')", async () => {
    let looked = 0;
    const look = async () => { looked += 1; return { png: Buffer.from("png"), url: "https://example.com/" }; };
    for (const url of ["file:///var/lib/spaceapp-user/agent-workspace/nous/shot.png", "/var/lib/spaceapp-user/agent-workspace/nous/shot.png", "~/shot.png"]) {
      const answer = await lookAtUrl(look, url, 1_000_000);
      expect(answer).toMatchObject({ ok: false, refused: true, display: "Not a web page" });
      expect(answer.result).toContain("space_look {artifactId}");
    }
    expect(looked).toBe(0);
    expect((await lookAtUrl(look, "example.com/page", 1_000_000)).ok).toBe(true);
    expect((await lookAtUrl(look, "//example.com/page", 1_000_000)).ok).toBe(true);
    expect(historicalToolHold("space_look", "getaddrinfo ENOTFOUND file Nothing was captured.")).toBe(true);
    expect(historicalToolHold("space_look", "getaddrinfo ENOTFOUND example.invalid Nothing was captured.")).toBe(false);
  });

  it("answers with the image and a citation that meets the Done screenshot check", async () => {
    const answer = await lookAtUrl(async () => ({ png: Buffer.from("png"), url: "https://oll4.com/c/5TFZkUtN?lang=el" }), "oll4.com/c/5TFZkUtN?lang=el", 1_000_000);
    expect(answer.ok).toBe(true);
    expect(answer.images).toEqual([{ data: Buffer.from("png").toString("base64"), mimeType: "image/png" }]);
    const cited = /space_look https:\/\/\S+: <what the page shows>/.exec(answer.result)![0].replace("<what the page shows>", "step 2 names the button");
    expect(uiProofMissing("the invite page step", cited)).toBe(false);
    expect(UI_PROOF_HINT).toContain("space_look {url}");
    expect((await lookAtUrl(undefined, "https://example.com", 1)).ok).toBe(false);
  });

  it("a box with no Chrome sends Nous to the pane or its screenshot, from the look and from the Done gate (fast.16 lab 3/12)", async () => {
    const missing = Object.assign(new Error("spawn /usr/bin/google-chrome ENOENT"), { code: "ENOENT" });
    const answer = await lookAtUrl(async () => { throw missing; }, "https://example.invalid", 1_000_000);
    expect(answer).toMatchObject({ ok: false, display: "No page looks here" });
    expect(answer.result).toContain("artifactId");
    expect(answer.result).toContain("space_send_to_pane an agent pane to open https://example.invalid");
    expect(UI_PROOF_HINT).toMatch(/browser pane that did the work, or the screenshot it took \(artifactId\)/);
  });
});
