import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { uploadFilesWithUppy } from "../src/features/files-pane/uppy-upload.js";

const bodies: Array<{ headers: IncomingMessage["headers"]; body: string }> = [];
const server = createServer((request, response) => {
  const origin = request.headers.origin ?? "*";
  response.setHeader("Access-Control-Allow-Origin", origin);
  response.setHeader("Access-Control-Allow-Credentials", "true");
  response.setHeader("Access-Control-Allow-Headers", "x-csrf-token, content-type");
  if (request.method === "OPTIONS") { response.writeHead(204); response.end(); return; }
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    const body = Buffer.concat(chunks).toString("utf8");
    bodies.push({ headers: request.headers, body });
    const bad = body.includes("bad.txt");
    response.writeHead(bad ? 403 : 200, { "Content-Type": "application/json" });
    response.end(JSON.stringify(bad ? { ok: false, error: { code: "FORBIDDEN", message: "File upload strictly requires Admin Mode." } } : { ok: true, uploadedCount: 1 }));
  });
});
let endpoint = "";
beforeAll(async () => { await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve)); endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/files/upload`; });
afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

describe("Files pane uploads through Uppy (plan clipboard:uY7PO19Wt0Ke)", () => {
  it("sends each file with targetDir and mode before it and the CSRF header, reports progress, and names the files the server refused", async () => {
    const progress: number[] = [];
    const result = await uploadFilesWithUppy({
      files: [new File(["hello"], "good.txt", { type: "text/plain" }), new File(["no"], "bad.txt", { type: "text/plain" })],
      targetDir: "/srv/work", mode: "admin", headers: { "x-csrf-token": "token-1" }, endpoint, onProgress: (percent) => progress.push(percent)
    });
    expect(result.saved).toBe(1);
    expect(result.failed).toEqual([{ name: "bad.txt", message: "File upload strictly requires Admin Mode." }]);
    expect(bodies).toHaveLength(2);
    for (const { headers, body } of bodies) {
      expect(headers["x-csrf-token"]).toBe("token-1");
      expect(body.indexOf('name="targetDir"')).toBeLessThan(body.indexOf('name="files"'));
      expect(body.indexOf('name="mode"')).toBeLessThan(body.indexOf('name="files"'));
      expect(body).toContain("/srv/work");
    }
    expect(progress.length).toBeGreaterThan(0);
    const reported = progress.length;
    await new Promise((resolve) => setTimeout(resolve, 600)); // Uppy throttles progress by 500 ms
    expect(progress).toHaveLength(reported);
  });
});
