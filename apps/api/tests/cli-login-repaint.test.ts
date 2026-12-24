import { expect, it } from "vitest";
import { agentRuntimeRegistrySchema } from "@space/contracts";
import { InMemorySpaceStore } from "@space/runtime";
import { CliTerminalManager } from "../src/cli-terminal.js";

// After a reload the size of a running session is unknown until the page's first (forced) resize.
async function sizesAfterReload(purpose: "LOGIN" | "NORMAL", clientMode: "INTERACTIVE" | "OBSERVER", protocolVersion: 1 | 2 = 1) {
  const sizes: string[] = [];
  const store = new InMemorySpaceStore();
  store.updatePaneCliTerminalGeometry = (() => undefined) as never;
  const manager = new CliTerminalManager({
    store: store as never,
    config: {} as never,
    discoverRuntimes: async () => agentRuntimeRegistrySchema.parse({ data: [] }),
    hostClient: { resize: async (_identity: unknown, _attachment: unknown, cols: number, rows: number) => { sizes.push(`${cols}x${rows}`); } } as never
  });
  const socket = { readyState: 1, send: () => undefined };
  const managed = {
    identity: {}, attachmentId: "a", sessionId: "s", runtimeId: "cli:qwen", purpose, legacyControllerSocket: socket, sockets: new Set([socket]),
    socketClients: new Map(), socketReplayBuffers: new Map(), roomScreenCols: 100, roomScreenRows: 30, roomScreenGeometryKnown: false,
    roomScreenGeometryQueue: Promise.resolve()
  };
  await (manager as unknown as { handleClientMessage(...input: unknown[]): Promise<void> }).handleClientMessage(
    managed, socket, { protocolVersion, clientMode, detached: false }, Buffer.from(JSON.stringify({ type: "resize", cols: 140, rows: 40, force: true })));
  return sizes;
}

it("redraws a running login's screen after a reload, ending at the page's size", async () => {
  expect(await sizesAfterReload("LOGIN", "INTERACTIVE")).toEqual(["139x40", "140x40"]);
});

it("resizes a normal session once, as before", async () => {
  expect(await sizesAfterReload("NORMAL", "INTERACTIVE")).toEqual(["140x40"]);
});

it("resizes nothing for an observer or a page without the lease", async () => {
  expect(await sizesAfterReload("LOGIN", "OBSERVER")).toEqual([]);
  expect(await sizesAfterReload("LOGIN", "INTERACTIVE", 2)).toEqual([]);
});
