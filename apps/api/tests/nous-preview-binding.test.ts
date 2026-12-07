import { describe, expect, it, vi } from "vitest";
import type { Pane, Room } from "@space/contracts";
import { createBrowserControlActivity } from "../src/browser-control-activity.js";
import { PREVIEW_FOLLOWUP_MS, watchedBrowser } from "../src/nous/preview-binding.js";
import { createNousTools, type NousToolDeps } from "../src/nous/tools.js";

const room = { id: "room:gs", name: "Getting Started", ownerUserId: "user:op", createdAt: "2026-12-01T00:00:00Z", updatedAt: "2026-12-01T00:00:00Z" } as Room;
const at = "2026-12-04T00:00:00Z";
const bob = { id: "pane:bob", roomId: room.id, title: "Bob", mode: "BROWSER", isClosed: false, createdAt: at, updatedAt: at } as Pane;
const andy = { id: "pane:andy", roomId: room.id, title: "Andy", mode: "TERMINAL", terminalRuntimeId: "cli:claude", isClosed: false, createdAt: at, updatedAt: at } as Pane;
const context = { owner: "user:op", turnId: "turn:1", traceId: "trace:1", action: "space_send_to_pane", toolCalls: 0 };

// nous_msg:1de46ceb C (ih1th2 4/12 17:22Z): a follow-up about the page in the app's live preview reopened the site instead of using that tab.
describe("Nous follow-ups on the live preview's page", () => {
  it("finds the browser the app watches now or within PREVIEW_FOLLOWUP_MS, and only a Teleport view counts", () => {
    let clock = 1_000_000;
    const activity = createBrowserControlActivity(() => clock);
    const desk = activity.view(bob.id);
    expect(watchedBrowser([bob, andy], activity, clock)).toBeUndefined();
    desk();
    const phone = activity.view(bob.id, true);
    expect(watchedBrowser([bob, andy], activity, clock)).toBe(bob);
    phone();
    clock += PREVIEW_FOLLOWUP_MS;
    expect(watchedBrowser([bob], activity, clock)).toBe(bob);
    expect(watchedBrowser([bob], activity, clock + 1)).toBeUndefined();
  });

  const send = async (agents: NonNullable<NousToolDeps["browserAgents"]>, panes: string[]) => {
    const roomTool = vi.fn(async () => ({ ok: true, result: "sent" }));
    const tools = createNousTools({ rooms: async () => [room], listPanes: async () => [bob, andy], allowances: async () => ({ promote: false, warm: false }),
      inspectPane: async () => ({ state: "IDLE", sessionId: "sess:1" } as never), roomTool: roomTool as never, browserAgents: agents });
    const res = await tools.execute("space_send_to_pane", { room: room.id, panes, text: "βρες μου τώρα το φθηνότερο προϊόν" }, context as never);
    return { res, sent: JSON.stringify(roomTool.mock.calls) };
  };

  it("sends work for the watched browser to the CLI pane driving it, told to use that same tab", async () => {
    const { res, sent } = await send({ teleportedAt: () => Date.now(), agentFor: () => ({ paneId: andy.id, at: Date.now(), active: true }) }, ["Bob"]);
    expect(res.result).toContain("Andy drives it");
    expect(sent).toContain(andy.id);
    expect(sent).toContain("targetPaneId pane:bob in the tab open there now");
  });

  it("leaves a send alone when no live preview is recent", async () => {
    const { sent } = await send({ teleportedAt: () => null, agentFor: () => null }, ["Andy"]);
    expect(sent).not.toContain("targetPaneId");
  });
});
