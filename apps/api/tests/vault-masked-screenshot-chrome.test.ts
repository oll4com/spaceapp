import { createServer } from "node:https";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CdpClient, captureMaskedScreenshot } from "../src/browser-sessions.js";
import { pngPixels } from "../src/vault/png-pixels.js";

// 17/12: Stripe Checkout's CSP (style-src without 'unsafe-inline') dropped the mask's <style>, and a masked screenshot showed a card.
// Here a merchant page with that kind of CSP, a card field and a cross-site payment frame (js.stripe.com, an OOPIF) in a real Chrome.
// Synthetic test numbers only.
const CHROME = "/usr/bin/google-chrome";
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const CSS = "body{margin:0;background:#fff}input{display:block;font:32px monospace;width:600px;height:60px;margin:10px;border:0;background:#00f;color:#ff0}"
  + "iframe{display:block;width:500px;height:200px;border:0;margin:10px}.pay{background:#f00}.widget{background:#0f0}";
const PAGES: Record<string, string> = {
  "merchant.test/pay": `<link rel=stylesheet href=/style.css><input id=holder autocomplete=cc-name value="Test Holder">
    <input id=note value="plain-note-text"><iframe id=frame src="https://js.stripe.com/card"></iframe>`,
  "merchant.test/widget": `<link rel=stylesheet href=/style.css><input id=note value="plain-note-text"><iframe id=frame src="https://widget.test/frame"></iframe>`,
  "js.stripe.com/card": `<link rel=stylesheet href=/style.css><body class=pay><input autocomplete=cc-number value="4242 4242 4242 4242"></body>`,
  "widget.test/frame": `<link rel=stylesheet href=/style.css><body class=widget><input value="widget-text"></body>`
};

describe.skipIf(!existsSync(CHROME))("masked screenshot in a real Chrome (payment frames, strict CSP)", () => {
  let dir = "", chrome: ChildProcess | undefined, cdp: CdpClient, server: ReturnType<typeof createServer>;
  beforeAll(async () => {
    // Chrome's singleton socket must fit sockaddr_un's 108 bytes: a short base, not $TMPDIR.
    dir = await mkdtemp("/tmp/mask-");
    execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", `${dir}/key`, "-out", `${dir}/cert`, "-days", "1", "-subj", "/CN=merchant.test"], { stdio: "ignore" });
    server = createServer({ key: await readFile(`${dir}/key`), cert: await readFile(`${dir}/cert`) }, (req, res) => {
      const path = (req.url ?? "/").split("?")[0];
      if (path === "/style.css") { res.writeHead(200, { "content-type": "text/css" }); res.end(CSS); return; }
      res.writeHead(200, { "content-type": "text/html",
        "content-security-policy": "default-src 'self' https://js.stripe.com https://widget.test; style-src 'self'" });
      res.end(`<!doctype html>${PAGES[`${req.headers.host?.split(":")[0]}${path}`] ?? ""}`);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as { port: number }).port;
    chrome = spawn(CHROME, ["--headless=new", "--no-sandbox", "--no-first-run", "--no-default-browser-check", "--no-proxy-server", "--disable-background-networking",
      "--site-per-process", "--ignore-certificate-errors", "--window-size=1000,900", "--force-device-scale-factor=1",
      `--host-resolver-rules=MAP merchant.test 127.0.0.1:${port}, MAP js.stripe.com 127.0.0.1:${port}, MAP widget.test 127.0.0.1:${port}`,
      "--remote-debugging-port=0", `--user-data-dir=${dir}/profile`, "about:blank"], { stdio: "ignore", env: { ...process.env, TMPDIR: dir } });
    let active = "";
    for (const deadline = Date.now() + 15_000; !active && Date.now() < deadline;) { active = await readFile(`${dir}/profile/DevToolsActivePort`, "utf8").catch(() => ""); if (!active) await sleep(100); }
    const [number, path] = active.trim().split("\n");
    cdp = await CdpClient.connect(`ws://127.0.0.1:${number}${path}`, 3_000);
  }, 25_000);
  afterAll(async () => {
    cdp?.close();
    if (chrome && chrome.exitCode === null && chrome.signalCode === null) {
      const exited = new Promise((resolve) => chrome!.once("exit", resolve));
      chrome.kill("SIGKILL");
      await Promise.race([exited, sleep(3000)]);
    }
    server?.closeAllConnections();
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
    if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  async function shot(url: string, withPage: boolean) {
    const { targetId } = await cdp.send<{ targetId: string }>("Target.createTarget", { url });
    const { sessionId } = await cdp.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
    try {
      await sleep(1500);
      const send = <T,>(method: string, params: Record<string, unknown> = {}) => cdp.send<T>(method, params, sessionId);
      const rects = (await send<{ result: { value: Record<string, [number, number, number, number] | null> } }>("Runtime.evaluate", { returnByValue: true,
        expression: `Object.fromEntries(["holder", "note", "frame"].map((id) => { const r = document.getElementById(id)?.getBoundingClientRect();
          return [id, r ? [r.left, r.top, r.width, r.height] : null]; }))` })).result.value;
      const png = Buffer.from(await captureMaskedScreenshot(send, withPage ? { cdp, sessionId } : undefined), "base64");
      const pixels = pngPixels(png)!;
      // The share of a box's pixels (1 px inside its edge) that are this colour.
      const share = (box: [number, number, number, number] | null | undefined, rgb: [number, number, number]) => {
        let hits = 0, all = 0;
        for (let y = Math.ceil(box![1]) + 1; y < box![1] + box![3] - 1; y++) for (let x = Math.ceil(box![0]) + 1; x < box![0] + box![2] - 1; x++) {
          const i = (y * pixels.width + x) * 4;
          all += 1;
          if (pixels.data[i] === rgb[0] && pixels.data[i + 1] === rgb[1] && pixels.data[i + 2] === rgb[2]) hits += 1;
        }
        return hits / all;
      };
      return { rects, share };
    } finally { await cdp.send("Target.closeTarget", { targetId }); }
  }

  it("blacks out the card field and the whole cross-site payment frame, and masks the other fields despite the CSP", async () => {
    const { rects, share } = await shot("https://merchant.test/pay", true);
    expect(share(rects.frame, [0, 0, 0])).toBe(1);
    expect(share(rects.holder, [0, 0, 0])).toBe(1);
    // An ordinary field stays in view as dots: its blue box is there (the mask's own check refuses the shot when the dots are missing).
    expect(share(rects.note, [0, 0, 255])).toBeGreaterThan(0.5);
  }, 20_000);

  it("leaves a reached, masked cross-site frame without payment in view, and blacks it out when frames are out of reach", async () => {
    const reached = await shot("https://merchant.test/widget", true);
    expect(reached.share(reached.rects.frame, [0, 255, 0])).toBeGreaterThan(0.5);
    const unreached = await shot("https://merchant.test/widget", false);
    expect(unreached.share(unreached.rects.frame, [0, 0, 0])).toBe(1);
  }, 20_000);
});
