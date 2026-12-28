import { describe, expect, it, vi } from "vitest";
import { PANE_CATALOG_VERSION, CLI_PANE_TYPES, agentRuntimeRegistrySchema, type RoomCommand } from "@space/contracts";
import { InMemorySpaceStore } from "@space/runtime";
import { createRoomAgentService } from "../src/room-agent.js";
import { createRoomPaneCommands } from "../src/room-pane-commands.js";
import { createRoomQuickActions } from "../src/room-quick-actions.js";
import { createRoomRoutedActions } from "../src/room-routed-actions.js";
const actor = { holderType: "OPERATOR", holderId: "user:operator" } as const;
const modelSelection = async () => ({ providerId: "codex", modelId: "codex/gpt", reasoningEffort: null, providerName: "Codex", modelName: "GPT", tier: "CODEX" as const });
const typed = (requestId: string, action: RoomCommand["action"]) => ({ requestId, catalogVersion: PANE_CATALOG_VERSION, action }) as const;
function fixture() {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Agent Proof direct dispatch", kind: "AGENT_PROOF", initialPaneCount: 0 });
  const navigate = vi.fn(async (_pane: { id: string }) => {});
  const publish = vi.fn(async () => {});
  const now = new Date().toISOString();
  const registry = agentRuntimeRegistrySchema.parse({ checkedAt: now, data: CLI_PANE_TYPES.map(type => ({
    id: type.id, providerId: type.typeId, providerName: type.shortLabel, agentId: type.typeId, agentName: type.shortLabel,
    displayName: type.displayName, capabilities: ["CLI"], adapterStatus: "ENABLED", authMode: "MANAGED", authState: "READY",
    authReason: "Fixture", status: "ENABLED", statusReason: "Fixture", canStartLogin: false, commandName: type.typeId, checkedAt: now
  })) });
  const panes = createRoomPaneCommands({ store, discover: async () => registry, enabledRuntimeIds: async () => CLI_PANE_TYPES.map(type => type.id), harnessAvailable: async () => true });
  const quick = createRoomQuickActions({ store, assertRuntimeEnabled: async () => {}, navigate, publish });
  const executeRoutedCommand = createRoomRoutedActions({ panes, quick, publish });
  const serviceOptions = { store, workflow: { stop: async () => {} }, missionStopper: { stopMission: async () => {} }, modelSelection,
    roomPlanInventoryProvider: { inspect: async () => ({ totalPanes: store.listPanes(room.id).length, plannedPanes: 0,
      pendingPlans: 0, readyPlans: 0, pausedPlans: 0, runningPlans: 0, checkedAt: now, plans: [] }) }, executeRoutedCommand };
  return { store, room, navigate, panes, serviceOptions, service: createRoomAgentService(serviceOptions) };
}
/** The stored outcome of a command. */
function answer(c: ReturnType<typeof fixture>, requestId: string) {
  const request = c.store.getRoomAgentRequest(c.room.id, requestId)!;
  return c.store.listSpaceAgentMessages(request.sessionId).find(message => message.messageId === request.responseMessageId);
}
describe("Room Agent direct dispatch", () => {
  it("opens one batch once and validates the original payload and actor on retry", async () => {
    const c = fixture();
    const open = typed("direct:open", { type: "OPEN_PANES", counts: { codex: 2 } });
    const results = await Promise.all([1, 2].map(() => c.service.executeCommand(c.room.id, open, "trace:open", actor)));
    expect(results.map(result => result.directCommand?.status).sort()).toEqual(["COMPLETED", "REPLAYED"]);
    expect(c.store.listPanes(c.room.id)).toHaveLength(2);
    expect(c.store.getRoomAgentRequest(c.room.id, "direct:open")).toMatchObject({ directAction: { type: "OPEN_PANES", counts: { codex: 2 } }, requestFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/) });
    await expect(c.service.executeCommand(c.room.id, typed("direct:open", { type: "OPEN_PANES", counts: { codex: 1 } }), "trace:changed", actor)).rejects.toThrow("different actor or payload");
    await expect(c.service.executeCommand(c.room.id, open, "trace:changed", { ...actor, holderId: "user:other" })).rejects.toThrow("different actor or payload");
    expect(c.store.listPanes(c.room.id)).toHaveLength(2);
  });
  it("does not block independent playback while a search is still running", async () => {
    const c = fixture();
    let finishSearch!: () => void;
    c.navigate.mockImplementationOnce(() => new Promise<void>(resolve => { finishSearch = resolve; }));
    const search = c.service.executeCommand(c.room.id, typed("direct:search", { type: "SEARCH", query: "books", engine: "GOOGLE" }), "trace:search", actor);
    await vi.waitFor(() => expect(c.navigate).toHaveBeenCalledOnce());
    const pause = typed("direct:pause", { type: "PLAYBACK", action: "PAUSE", target: "AUTO" });
    expect((await c.service.executeCommand(c.room.id, pause, "trace:pause", actor)).directCommand).toMatchObject({ status: "CLIENT_PENDING", music: { action: "PAUSE" } });
    await c.service.acknowledgeCommand(c.room.id, "direct:pause", true);
    expect(answer(c, "direct:pause")).toMatchObject({ status: "COMPLETED", content: "Playback control applied." });
    expect((await c.service.executeCommand(c.room.id, pause, "trace:retry", actor)).directCommand?.music).toBeUndefined();
    finishSearch(); await search;
  });
  it("records a playback the client could not start", async () => {
    const c = fixture();
    await c.service.executeCommand(c.room.id, typed("direct:next", { type: "PLAYBACK", action: "NEXT", target: "YOUTUBE" }), "trace:next", actor);
    await c.service.acknowledgeCommand(c.room.id, "direct:next", false, actor);
    expect(answer(c, "direct:next")?.status).toBe("FAILED");
  });
  it("recovers an accepted batch after a lost transcript write without repeating the panes", async () => {
    const c = fixture();
    const command = { requestId: "direct:recover", catalogVersion: PANE_CATALOG_VERSION, action: { type: "OPEN_PANES", counts: { codex: 2, gemini: 3, browser: 1 } } } as const;
    const first = await c.service.executeCommand(c.room.id, command, "trace:first", actor);
    const request = c.store.getRoomAgentRequest(c.room.id, "direct:recover")!;
    c.store.updateSpaceAgentMessage(request.responseMessageId, { status: "RUNNING", content: "Executing your command…" });
    const recovered = await createRoomAgentService(c.serviceOptions).executeCommand(c.room.id, command, "trace:recover", actor);
    expect(first.directCommand?.status).toBe("COMPLETED");
    expect(recovered.directCommand?.status).toBe("COMPLETED");
    expect(c.store.listPanes(c.room.id)).toHaveLength(6);
  });
});

describe("typed room commands", () => {
  it("claims SEARCH before navigation across independent services and rejects changed actions and actors", async () => {
    const c = fixture();
    const other = createRoomAgentService(c.serviceOptions);
    let finish!: () => void;
    c.navigate.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
    const command = { requestId: "typed:search", catalogVersion: PANE_CATALOG_VERSION,
      action: { type: "SEARCH", query: "books", engine: "GOOGLE" } } as const;
    const first = c.service.executeCommand(c.room.id, command, "trace:search", actor);
    await vi.waitFor(() => expect(c.navigate).toHaveBeenCalledOnce());
    const replay = await other.executeCommand(c.room.id, command, "trace:retry", actor);
    expect(replay.directCommand?.status).toBe("REPLAYED");
    expect(c.navigate).toHaveBeenCalledOnce();
    await expect(other.executeCommand(c.room.id, { ...command, action: { type: "PLAYBACK", action: "NEXT", target: "AUTO" } }, "trace:changed", actor)).rejects.toThrow("different actor or payload");
    await expect(other.executeCommand(c.room.id, command, "trace:actor", { ...actor, holderId: "other" })).rejects.toThrow("different actor or payload");
    finish(); await first;
  });
  it("delivers NEXT once, accepts only its actor's ack, and preserves terminal acknowledgment", async () => {
    const c = fixture();
    const command = { requestId: "typed:next", catalogVersion: PANE_CATALOG_VERSION,
      action: { type: "PLAYBACK", action: "NEXT", target: "AUTO" } } as const;
    const results = await Promise.all([c.service, createRoomAgentService(c.serviceOptions)].map(service =>
      service.executeCommand(c.room.id, command, "trace:next", actor)));
    expect(results.filter(result => result.directCommand?.music)).toHaveLength(1);
    await expect(c.service.acknowledgeCommand(c.room.id, command.requestId, true, { ...actor, holderId: "other" })).rejects.toThrow("command actor");
    await c.service.acknowledgeCommand(c.room.id, command.requestId, true, actor);
    await c.service.acknowledgeCommand(c.room.id, command.requestId, false, actor);
    expect(answer(c, command.requestId)?.status).toBe("COMPLETED");
    expect((await createRoomAgentService(c.serviceOptions).executeCommand(c.room.id, command, "trace:retry", actor)).directCommand?.music).toBeUndefined();
  });
  it("retains failed SEARCH without navigating on retry and canonicalizes reordered pane counts", async () => {
    const c = fixture();
    c.navigate.mockRejectedValueOnce(new Error("Navigation unavailable"));
    const command = { requestId: "typed:failed", catalogVersion: PANE_CATALOG_VERSION,
      action: { type: "SEARCH", query: "books", engine: "GOOGLE" } } as const;
    await expect(c.service.executeCommand(c.room.id, command, "trace:first", actor)).rejects.toThrow("Navigation unavailable");
    await expect(createRoomAgentService(c.serviceOptions).executeCommand(c.room.id, command, "trace:retry", actor)).rejects.toThrow("Navigation unavailable");
    expect(c.navigate).toHaveBeenCalledOnce();
    const open = { ...command, requestId: "typed:open", action: { type: "OPEN_PANES", counts: { codex: 1, browser: 1 } } } as const;
    await c.service.executeCommand(c.room.id, open, "trace:open", actor);
    await c.service.executeCommand(c.room.id, { ...open, action: { type: "OPEN_PANES", counts: { browser: 1, codex: 1 } } }, "trace:retry", actor);
    expect(c.store.listPanes(c.room.id)).toHaveLength(3);
  });
});

it("searches the named room browser, and refuses a foreign or an ambiguous one", async () => {
  const c = fixture();
  const browsers = c.store.createPanes([1, 2].map(() => ({ roomId: c.room.id, title: "Browser", mode: "BROWSER" })));
  const search = (requestId: string, paneId?: string) => c.service.executeCommand(c.room.id,
    typed(requestId, { type: "SEARCH", query: "books", engine: "GOOGLE", ...(paneId ? { paneId } : {}) }), `trace:${requestId}`, actor);
  await search("selected:browser", browsers[1]!.id);
  expect(c.navigate.mock.calls[0]?.[0].id).toBe(browsers[1]!.id);
  await expect(search("selected:browser", browsers[0]!.id)).rejects.toThrow("different actor or payload");
  await expect(search("selected:missing", "pane:other-room")).rejects.toThrow("not an open browser in this room");
  await expect(search("selected:ambiguous")).rejects.toThrow();
  expect(c.navigate).toHaveBeenCalledOnce();
});
it("reads a runtime cached as signed out fresh once before refusing a pane open (4/11 lab: sign-in outside Space's login flow)", async () => {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Stale login", kind: "AGENT_PROOF", initialPaneCount: 0 });
  const now = new Date().toISOString();
  const registry = (authState: "READY" | "LOGIN_REQUIRED") => agentRuntimeRegistrySchema.parse({ checkedAt: now, data: CLI_PANE_TYPES.map(type => ({
    id: type.id, providerId: type.typeId, providerName: type.shortLabel, agentId: type.typeId, agentName: type.shortLabel,
    displayName: type.displayName, capabilities: ["CLI"], adapterStatus: "ENABLED", authMode: "MANAGED", authState,
    authReason: "Fixture", status: "ENABLED", statusReason: authState === "READY" ? "Fixture" : "Claude Code login is required.", canStartLogin: false, commandName: type.typeId, checkedAt: now
  })) });
  const base = { store, enabledRuntimeIds: async () => CLI_PANE_TYPES.map(type => type.id), harnessAvailable: async () => true };
  const claude = [{ mode: "TERMINAL", terminalRuntimeId: "cli:claude" }] as Parameters<ReturnType<typeof createRoomPaneCommands>["resolve"]>[1];
  const stale = vi.fn(async (fresh?: boolean) => registry(fresh ? "READY" : "LOGIN_REQUIRED"));
  await expect(createRoomPaneCommands({ ...base, discover: stale }).resolve(room.id, claude)).resolves.toMatchObject([{ mode: "TERMINAL", terminalRuntimeId: "cli:claude" }]);
  expect(stale.mock.calls.map(([fresh]) => fresh === true)).toEqual([false, true]);
  await expect(createRoomPaneCommands({ ...base, discover: async () => registry("LOGIN_REQUIRED") }).resolve(room.id, claude)).rejects.toThrow("login is required");
  const ready = vi.fn(async () => registry("READY"));
  await createRoomPaneCommands({ ...base, discover: ready }).resolve(room.id, claude);
  expect(ready).toHaveBeenCalledOnce();
  await expect(createRoomPaneCommands({ ...base, discover: ready, checkGeminiQuota: async () => ({ allowed: false, reason: "Spent." }) })
    .resolve(room.id, [{ mode: "TERMINAL", terminalRuntimeId: "cli:gemini" }])).rejects.toMatchObject({ message: "Gemini: Spent.", holdCode: "GEMINI_NO_QUOTA" });
});
