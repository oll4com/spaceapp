import { describe, expect, it } from "vitest";
import type { Pane } from "@space/contracts";
import Fastify from "fastify";
import { browserTabTurns, tabTurnRelease } from "../src/browser-tab-turn.js";
import { vaultFlowStep } from "../src/vault/protection.js";

const actor = { holderType: "AGENT" as const, holderId: "cli:cli_session:test" };
const pause = () => new Promise((resolve) => setTimeout(resolve, Math.random() * 5));

describe("browserTabTurns (operator 14/12: subagents drive their own tabs)", () => {
  it("runs 36 agents on 6 panes x 6 tabs, each action in its own tab, never interleaved on a pane", async () => {
    const active = new Map<string, string>();
    const tabs = (paneId: string) => Array.from({ length: 6 }, (_, index) => `${paneId}#${index}`);
    let activations = 0;
    const takeTab = browserTabTurns({
      listPages: async (pane: Pane) => { await pause(); return { sessionId: "s", activePageId: active.get(pane.id) ?? null, pages: tabs(pane.id).map((pageId) => ({ pageId })) } as never; },
      activatePage: async (pane: Pane, pageId: string) => { await pause(); active.set(pane.id, pageId); activations += 1; return {} as never; }
    });
    const wrong: string[] = [];
    await Promise.all(Array.from({ length: 36 }, async (_, agent) => {
      const pane = { id: `pane:${Math.floor(agent / 6)}` } as Pane;
      const pageId = `${pane.id}#${agent % 6}`;
      for (let step = 0; step < 5; step += 1) {
        const release = await takeTab(pane, pageId, actor, "t");
        try {
          await pause();
          if (active.get(pane.id) !== pageId) wrong.push(`${agent}:${step}`);
        } finally { release(); }
      }
    }));
    expect(wrong).toEqual([]);
    expect(activations).toBeGreaterThan(0);
  });

  it("refuses a tab the pane does not hold and frees the pane for the next agent", async () => {
    const takeTab = browserTabTurns({
      listPages: async () => ({ sessionId: "s", activePageId: "a", pages: [{ pageId: "a" }] }) as never,
      activatePage: async () => ({}) as never
    });
    const pane = { id: "pane:x" } as Pane;
    await expect(takeTab(pane, "gone", actor, "t")).rejects.toThrow(/gone was not found/);
    const release = await takeTab(pane, "a", actor, "t");
    release();
    expect(typeof (await takeTab(pane, undefined, actor, "t"))).toBe("function");
  });

  it("a Vault flow drags only calls with no tab back to its tab; a subagent naming its own tab stays there; another agent is refused", async () => {
    const activated: string[] = [];
    let hold = { holder: "cli:one", tab: "tab-a", at: Date.now() };
    const protection = { flowHold: () => hold, holdFlow: (_pane: string, holder: string, tab: string) => { hold = { holder, tab, at: Date.now() }; return true; },
      endFlow: () => undefined, tabReadsRunning: () => false };
    const browser = { listPages: async () => ({ activePageId: "tab-b", pages: [{ pageId: "tab-a" }, { pageId: "tab-b" }] }),
      activatePage: async (_pane: Pane, pageId: string) => { activated.push(pageId); } };
    const pane = { id: "pane:b" } as Pane;
    await vaultFlowStep(protection as never, browser, pane, "cli:one", "t", "tab-b");
    expect(activated).toEqual([]);
    expect(hold.tab).toBe("tab-a");
    await vaultFlowStep(protection as never, browser, pane, "cli:one", "t");
    expect(activated).toEqual(["tab-a"]);
    await expect(vaultFlowStep(protection as never, browser, pane, "cli:two", "t", "tab-b")).rejects.toThrow();
    // The flow's own tab named while the caller's read gate is held: no activation here (the tab turn does it), so no self-refusal.
    activated.length = 0;
    protection.tabReadsRunning = () => true;
    await vaultFlowStep(protection as never, browser, pane, "cli:one", "t", "tab-a");
    expect(activated).toEqual([]);
  });

  it("holds a request's tab turn until its answer is sent, so the Vault fence's onSend check still sees that tab in front", async () => {
    const app = Fastify();
    const turn = tabTurnRelease();
    const events: string[] = [];
    app.addHook("onSend", async (_request, _reply, payload) => { events.push("onSend"); return payload; });
    app.post("/ok", turn.releasing(async (request) => { turn.hold(request, () => events.push("released")); return { ok: true }; }));
    app.post("/fails", turn.releasing(async (request) => { turn.hold(request, () => events.push("released")); throw new Error("refused"); }));
    expect((await app.inject({ method: "POST", url: "/ok" })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/fails" })).statusCode).toBe(500);
    expect(events.filter((event, index) => event !== events[index - 1] || event === "onSend")).toEqual(["onSend", "released", "onSend", "released"]);
    await app.close();
  });
});
