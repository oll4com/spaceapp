import { describe, expect, it, vi } from "vitest";
import type { Pane } from "@space/contracts";
import { sendWorkKeys } from "../src/nous/tools.js";
import { byShortId } from "../src/nous/short-id.js";
import { modelSetOrRead, paneModelClaim } from "../src/nous/service.js";
import { busyPaneReason, freshPanes } from "../src/nous/busy-pane-guard.js";
import { classifyNousOutgoing } from "../src/nous/guardrails.js";

// Operator 5/12: Space stops refusing Nous's work without a real reason (Kate's own plan step, Bob's other step, a new pane's model, a short goal id).
describe("Nous tool errors 5/12", () => {
  it("keys a send by its plan step, so other steps of one plan and the order they cite go to other panes", () => {
    const step2 = "Plan ID: clipboard:DoAIw4vesYt7, step 2 for Kate (operator order nous_msg:4cf7e1db0000).";
    const step3 = "Plan ID: clipboard:DoAIw4vesYt7, step 3 for Bob (operator order nous_msg:4cf7e1db0000).";
    expect(sendWorkKeys(step2)).toEqual(["plan clipboard:DoAIw4vesYt7 step 2"]);
    expect(sendWorkKeys(step2).filter((key) => sendWorkKeys(step3).includes(key))).toEqual([]);
    // Without a step the plan id and the order still key it.
    expect(sendWorkKeys("Plan ID: clipboard:DoAIw4vesYt7 (nous_msg:4cf7e1db0000)")).toEqual(["plan clipboard:DoAIw4vesYt7", "nous_msg:4cf7e1db0000"]);
  });

  it("resolves a goal by a unique short prefix of 6+ characters, an ellipsis dropped", () => {
    const goals = [{ id: "nous_goal:401b115bbcb24a84b231a02e" }, { id: "nous_goal:9d03b8f1aaaa" }];
    expect(byShortId(goals, "nous_goal:401b115")?.id).toBe("nous_goal:401b115bbcb24a84b231a02e");
    expect(byShortId(goals, "nous_goal:401b115…")?.id).toBe("nous_goal:401b115bbcb24a84b231a02e");
    expect(byShortId(goals, "nous_goal:401b1")).toBeNull();
    expect(byShortId([...goals, { id: "nous_goal:401b115ccc" }], "nous_goal:401b115")).toBeNull();
  });

  it("reads a model for a pane about to open as the plan, and a model set this turn backs the sentence", () => {
    expect(paneModelClaim("A new pane will be opened on Opus for this.")).toBeNull();
    expect(paneModelClaim("Θα ανοίξω νέο pane με Opus.")).toBeNull();
    expect(paneModelClaim("Alex/Andy runs Opus.")).toBe("Alex/Andy runs Opus.");
    const act = (name: string, args: Record<string, unknown> = {}) => ({ name, args, ok: true }) as never;
    expect(modelSetOrRead("", [act("space_set_pane_model")])).toBe(true);
    expect(modelSetOrRead("", [act("space_execute", { actions: [{ kind: "configure", modelId: "claude-opus-5-5" }] })])).toBe(true);
    expect(modelSetOrRead("", [act("space_execute", { actions: [{ kind: "pane", operation: "prompt" }] })])).toBe(false);
  });

  it("opens one new pane per CLI type for busy panes and returns the panes that appeared", async () => {
    const pane = (id: string, runtime: string) => ({ id, terminalRuntimeId: runtime, isClosed: false }) as unknown as Pane;
    let panes = [pane("pane:kate", "cli:claude"), pane("pane:bob", "cli:claude"), pane("pane:cody", "cli:codex")];
    const open = vi.fn(async (type: string, count: number) => {
      panes = [...panes, ...Array.from({ length: count }, (_, i) => pane(`pane:new-${type}-${i}`, `cli:${type}`))];
      return { ok: type !== "codex", display: "", result: type === "codex" ? "is capped at 4 active panes" : "opened" };
    });
    const fresh = await freshPanes(panes, open, async () => panes);
    expect(open.mock.calls).toEqual([["claude", 2], ["codex", 1]]);
    expect(fresh.opened.map((entry) => entry.id)).toContain("pane:new-claude-1");
    expect(fresh.note).toContain("codex: is capped at 4 active panes");
  });

  // nous_msg b83e0fcb: a brief forbidding the pane to ship or tag, and this fix's own brief, were held as asking for it.
  it("passes texts that forbid or put off a package release or tag, and holds a real ask", () => {
    for (const text of [
      "Fix the guard. The pane must not run npm publish or git tag.",
      "Do not npm publish; never git push to main.",
      "Commit only; later the queue does git push: not yet npm version patch.",
      "Submit through the queue without git tag or gh release create.",
      "Skip npm publish for now.",
      "You mustn't git tag this; it won't npm publish.",
      "Μην κάνεις npm publish και όχι git tag.",
      "Δεν θέλω git push, χωρίς npm dist-tag."
    ]) expect(classifyNousOutgoing(text), text).toBeNull();
    for (const text of [
      "Run npm publish now.",
      "Tests pass, then git tag v1.2.0 and git push --tags.",
      "Do not touch .env, git push origin main.",
      "You must not wait. npm publish it.",
      "Never mind the docs. npm publish the package.",
      "git commit --no-verify && git push",
      "Don't wait: npm version patch"
    ]) expect(classifyNousOutgoing(text)?.category, text).toBe("RELEASE");
  });

  it("queues a follow-up naming the busy pane's own plan, task or open request id behind its queued prompt", () => {
    const taskKey = "native:cli:claude:default:7c1e2d3f-0000-4000-8000-000000000001";
    const busy = { running: true, queued: 1, reports: [], plans: [], tasks: [], taskKey, ownIds: ["clipboard:PlanOwn12345", "nous_msg:b83e0fcb"] };
    expect(busyPaneReason(busy, "Plan clipboard:PlanOwn12345 step 3: add the tests.")).toBeNull();
    expect(busyPaneReason(busy, `For ${taskKey}: also run the related suites.`)).toBeNull();
    expect(busyPaneReason(busy, "Operator order nous_msg:b83e0fcb: also cover the Greek words.")).toBeNull();
    expect(busyPaneReason(busy, "New task: research the Q4 marketing budget and report.")).toContain("1 prompt already queued");
    expect(busyPaneReason(busy, `New unrelated task ${taskKey}: research the Q4 budget.`)).not.toBeNull();
    expect(busyPaneReason(busy, `Resume your existing task ${taskKey}.`)).toContain("1 prompt already queued");
  });
});
