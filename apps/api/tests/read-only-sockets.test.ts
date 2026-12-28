import { once } from "node:events";
import { request } from "node:http";
import { createServer } from "node:net";
import type { AddressInfo } from "node:net";
import { InMemorySpaceStore } from "@space/runtime";
import { afterEach, expect, it } from "vitest";
import { WebSocket } from "ws";
import { createApp } from "../src/app.js";
import { signSessionWithTtl } from "../src/auth.js";

// A WebSocket opens with a GET, so the hook that stops a read-only session's writes lets it through (external review 1.2.1).
const secret = "test-secret-with-enough-length";
const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => { for (const close of cleanup.splice(0).reverse()) await close(); });

const cookie = (proofScope?: "READ_ONLY") =>
  `space_session=${signSessionWithTtl({ id: "user:operator", email: "space@space.local", role: "ADMIN", ...(proofScope ? { proofScope } : {}) }, secret, 60)}`;

async function fixture() {
  const store = new InMemorySpaceStore();
  const app = await createApp({ store, auth: { sessionSecret: secret, devLogin: true, secureCookies: false } });
  cleanup.push(() => app.close());
  return { app, store };
}

it("opens a VNC stream for the owner and never for a read-only session", async () => {
  const { app, store } = await fixture();
  let connections = 0;
  const vnc = createServer((socket) => { connections += 1; socket.on("error", () => {}); socket.end(); });
  vnc.listen(0, "127.0.0.1");
  await once(vnc, "listening");
  cleanup.push(() => new Promise((resolve) => vnc.close(resolve)));
  const room = store.createRoom({ name: "VNC", initialPaneCount: 0 });
  const pane = store.createPane({ roomId: room.id, title: "VNC", mode: "VNC" });
  const origin = await app.listen({ host: "127.0.0.1", port: 0 });
  const open = async (header: string) => {
    const socket = new WebSocket(`${origin.replace("http", "ws")}/api/panes/${encodeURIComponent(pane.id)}/vnc/stream?host=127.0.0.1&port=${(vnc.address() as AddressInfo).port}`,
      { headers: { cookie: header } });
    await once(socket, "close");
  };
  await open(cookie("READ_ONLY"));
  expect(connections).toBe(0);
  await open(cookie());
  expect(connections).toBe(1);
});

it("opens a Harness socket for the owner and never for a read-only session", async () => {
  const { app } = await fixture();
  const origin = new URL(await app.listen({ host: "127.0.0.1", port: 0 }));
  const status = (header: string) => new Promise<number | undefined>((resolve) => {
    const upgrade = request({ host: origin.hostname, port: origin.port, path: "/api/harness/ws", headers: { cookie: header, connection: "Upgrade", upgrade: "websocket",
      "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" } }, (response) => { response.resume(); resolve(response.statusCode); });
    // Past the session check, a disabled Harness just drops the connection.
    upgrade.on("error", () => resolve(undefined)).end();
  });
  expect(await status(cookie("READ_ONLY"))).toBe(401);
  expect(await status(cookie())).not.toBe(401);
});
