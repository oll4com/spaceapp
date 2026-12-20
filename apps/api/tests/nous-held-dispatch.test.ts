import { describe, expect, it, vi } from "vitest";
import { InMemoryControlRepository } from "@space/db";
import { calmPromptActionSchema, createHeldDispatch, heldModelRunning, holdCalmPrompts, holdUnlessAllowed, mayDeliver, type HeldDelivery, type NousLoadLevel } from "../src/nous/held-dispatch.js";

const owner = "user:operator";
const andy = { roomId: "room:dino0001", roomName: "Dino", paneId: "pane:andy0001", paneName: "Andy" };
const bob = { roomId: "room:dino0001", roomName: "Dino", paneId: "pane:bob00001", paneName: "Bob" };

function fixture(level: NousLoadLevel = "BUSY", repository = new InMemoryControlRepository()) {
  const state = { level, now: "2026-10-17T10:31:00.000Z" };
  const sent: HeldDelivery[] = [];
  const notices: Array<{ key: string; line: string }> = [];
  const deliver = vi.fn(async (item: HeldDelivery) => { sent.push(item); return { ok: true, result: "sent" }; });
  const held = createHeldDispatch({ repository, level: async () => state.level, deliver,
    notice: async (_owner, key, line) => { notices.push({ key, line }); }, now: () => state.now });
  return { held, state, sent, notices, deliver, repository };
}

describe("Nous's held dispatch", () => {
  it("delivers normal work only when calm and light work also when busy, never when overloaded", () => {
    expect(mayDeliver("CALM", "normal")).toBe(true);
    expect(mayDeliver("BUSY", "normal")).toBe(false);
    expect(mayDeliver("BUSY", "light")).toBe(true);
    expect(mayDeliver("OVERLOADED", "light")).toBe(false);
  });

  it("holds texts per pane, first in first out, one per pane per tick once the server is calm, and tells Nous", async () => {
    const f = fixture("BUSY");
    expect(await f.held.hold(owner, andy, "Step 2 of the plan.")).toMatchObject({ waiting: 1 });
    expect(await f.held.hold(owner, andy, "Then step 3.")).toMatchObject({ waiting: 2 });
    await f.held.hold(owner, bob, "Run the scoped tests.");
    expect(await f.held.summary(owner)).toBe("Held for a calm server: 3 texts (Dino/Andy 2 since 10:31 UTC, Dino/Bob 1 since 10:31 UTC).");
    expect(await f.held.tick()).toEqual({ delivered: 0, failed: 0 });
    expect(f.sent).toEqual([]);

    f.state.level = "CALM";
    expect(await f.held.tick()).toEqual({ delivered: 2, failed: 0 });
    expect(f.sent.map((item) => `${item.paneName}: ${item.text}`).sort()).toEqual(["Andy: Step 2 of the plan.", "Bob: Run the scoped tests."]);
    expect(f.notices).toEqual([{ key: "held-delivered", line: expect.stringMatching(/^The server is CALM: delivered 2 held texts to Dino\/(Andy|Bob), Dino\/(Andy|Bob)\.$/) }]);
    await f.held.tick();
    expect(f.sent.at(-1)).toMatchObject({ paneName: "Andy", text: "Then step 3.", owner });
    expect(await f.held.summary(owner)).toBeNull();
    expect(await f.held.summary("user:someone")).toBeNull();
  });

  it("lets light work pass at BUSY ahead of a calm server, in its pane's order", async () => {
    const f = fixture("BUSY");
    await f.held.hold(owner, andy, "Read the failing test.", "light");
    await f.held.hold(owner, andy, "Then build it all.");
    await f.held.tick();
    await f.held.tick();
    expect(f.sent.map((item) => item.text)).toEqual(["Read the failing test."]);
  });

  it("drops a held brief that a prompt sent straight to the pane carries again (30/11 Andy: the older copy ran on a new pane)", async () => {
    const f = fixture("OVERLOADED");
    await f.held.hold(owner, andy, "Verify nous_msg:e2466f64 and nous_msg:1117b6c0 on stable.");
    await f.held.hold(owner, andy, "Then check nous_msg:7ac79d0f.");
    await f.held.hold(owner, andy, "Save to memory.");
    expect(await f.held.holdPromptBehindModel(owner, andy, "Verify on STABLE: nous_msg:e2466f6412434b86 and nous_msg:1117b6c0976e, plus nous_msg:2c74116f.")).toBeNull();
    expect(await f.held.summary(owner)).toBe("Held for a calm server: 2 texts (Dino/Andy 2 since 10:31 UTC).");
    f.state.level = "CALM";
    await f.held.tick(); await f.held.tick();
    expect(f.sent.map((item) => item.text)).toEqual(["Then check nous_msg:7ac79d0f.", "Save to memory."]);
  });

  it("keepRelease checks a released text and leaves the release to the send that types it (30/11 Cleo/Oscar; A → prompt → B)", async () => {
    const f = fixture("CALM");
    const checks: unknown[] = [];
    f.deliver.mockImplementation(async (item: HeldDelivery) => {
      if (!item.model) checks.push(await f.held.holdPromptBehindModel(owner, andy, item.text, true), await f.held.holdPromptBehindModel(owner, andy, item.text));
      return { ok: true, result: "sent" };
    });
    await f.held.hold(owner, andy, "Select A", "light", { modelId: "model-a" });
    expect(await f.held.holdPromptBehindModel(owner, andy, "Brief")).not.toBeNull();
    await f.held.hold(owner, andy, "Select B", "light", { modelId: "model-b" });
    await f.held.tick(); await f.held.tick();
    expect(checks).toEqual([null, null]);
  });

  it("keeps held texts across a restart (the queue is a stored record)", async () => {
    const repository = new InMemoryControlRepository();
    await fixture("OVERLOADED", repository).held.hold(owner, andy, "After the restart.");
    const restarted = fixture("CALM", repository);
    await restarted.held.tick();
    expect(restarted.sent.map((item) => item.text)).toEqual(["After the restart."]);
  });

  it("R65-1: keeps a model through readiness failures until its empty prompt, but still reports permanent failures", async () => {
    const f = fixture("CALM");
    await f.held.hold(owner, andy, "Set the model", "light", { modelId: "gpt-6-astra", reasoningEffort: "high" });
    for (const [result, holdCode] of [["Pane has no active session.", "NO_SESSION"], ["Native state is unknown.", "PANE_NOT_READY"], ["Send or clear the current CLI draft before changing model settings.", "DRAFT_PENDING"],
      ["Wait for the OpenCode turn to finish.", "PANE_BUSY"], ["Wait for this CLI turn to finish before changing models.", "PANE_BUSY"],
      ["Claude is working; change its model after the current turn.", "PANE_BUSY"]] as const) {
      f.deliver.mockResolvedValueOnce({ ok: false, result, holdCode });
      expect(await f.held.tick()).toEqual({ delivered: 0, failed: 0 });
    }
    expect(f.notices).toEqual([]);
    expect(await f.held.tick()).toEqual({ delivered: 1, failed: 0 });
    expect(f.sent.at(-1)?.model).toEqual({ modelId: "gpt-6-astra", reasoningEffort: "high" });
    expect(await f.held.summary(owner)).toBeNull();
    await f.held.hold(owner, andy, "Set the model", "light", { modelId: "gpt-6-astra" });
    // 5/11 Bruno/Bob: a menu that did not confirm is a failed try, not a wait (it was retried each minute, each try an Esc "Kept model").
    f.deliver.mockResolvedValue({ ok: false, result: "Claude Code has not confirmed the model change.", holdCode: "MODEL_UNCONFIRMED" } as never);
    await f.held.tick(); await f.held.tick();
    expect(await f.held.tick()).toEqual({ delivered: 0, failed: 1 });
    expect(f.notices.at(-1)).toMatchObject({ key: expect.stringMatching(/^held-failed:/), line: expect.stringContaining("has not confirmed the model change") });
  });

  it("ends a held model on its first try when the started CLI's menu does not list it, with the texts behind it (30/11 09:45 Nous Upgrades/Cody: 3 tries)", async () => {
    const f = fixture("CALM");
    await f.held.hold(owner, andy, "Set the model gemini-4-neon", "light", { modelId: "gemini-4-neon" });
    await f.held.holdPromptBehindModel(owner, andy, "Hygiene sweep of apps/api/src/gateway");
    f.deliver.mockResolvedValueOnce({ ok: false, result: "\"gemini-4-neon\" is not available in the CLI's current model menu: this CLI offers gemini-4-hydrogen (low/medium/high/xhigh).", holdCode: "MODEL_NOT_IN_MENU" } as never);
    expect(await f.held.tick()).toEqual({ delivered: 0, failed: 1 });
    expect(f.deliver).toHaveBeenCalledTimes(1);
    expect(await f.held.summary(owner)).toBeNull();
    expect(f.notices).toEqual([{ key: expect.stringMatching(/^held-failed:/), line: expect.stringMatching(/\(its CLI: .*do not set it again here.*"Hygiene sweep of apps\/api\/src\/gateway"/) }]);
    expect(f.notices[0]!.line).not.toContain("Set it again or drop it");
  });

  it("reads the catalogue's \"not advertised\" answers as a menu that lacks the model (RSI 11/12: 9/12 Cody counted as a failure)", async () => {
    // The code the throw site sets decides (Φ1.1 4), never the words.
    for (const [result, holdCode, firstTry] of [["The model is not advertised by this CLI.", "MODEL_NOT_LISTED", true], ["The model/reasoning combination is not advertised by this CLI.", "MODEL_NOT_LISTED", true],
      ["The requested mode is not advertised by this CLI.", undefined, false], ["Pane has no active session.", "NO_SESSION", false]] as const) {
      const f = fixture("CALM");
      await f.held.hold(owner, andy, "Set the model gemini-4-neon", "light", { modelId: "gemini-4-neon" });
      f.deliver.mockResolvedValueOnce({ ok: false, result, ...(holdCode ? { holdCode } : {}) } as never);
      expect(await f.held.tick(), result).toEqual({ delivered: 0, failed: firstTry ? 1 : 0 });
    }
  });

  it("names a model change still waiting on an unknown pane once after 15 minutes and keeps it (30/11 Dino/Finn: 83 silent tries)", async () => {
    const f = fixture("CALM");
    await f.held.hold(owner, andy, "Set the model", "light", { modelId: "claude-opus-5-5" });
    await f.held.hold(owner, andy, "The brief.", "light");
    f.deliver.mockResolvedValue({ ok: false, result: "Native state is unknown.", holdCode: "PANE_NOT_READY" } as never);
    f.state.now = "2026-10-17T10:45:00.000Z";
    await f.held.tick();
    expect(f.notices).toEqual([]);
    f.state.now = "2026-10-17T10:46:00.000Z";
    await f.held.tick(); await f.held.tick();
    expect(f.notices).toEqual([{ key: expect.stringMatching(/^held-waiting:nous_held:/), line: expect.stringContaining("Dino/Andy since 10:31 UTC still waits (Native state is unknown.) with 1 text behind it") }]);
    f.deliver.mockResolvedValue({ ok: true, result: "sent" });
    expect(await f.held.tick()).toEqual({ delivered: 1, failed: 0 });
    expect(await f.held.tick()).toEqual({ delivered: 1, failed: 0 });
    expect(f.deliver.mock.calls.at(-1)?.[0].text).toBe("The brief.");
  });

  it("R84 12/11: keeps a configure while its CLI has no session, then runs it once (13 configures in 7 d failed after the 30 s wait)", async () => {
    const f = fixture("CALM");
    const configure = { kind: "configure", accountProfileId: "space-gateway", when: "AFTER_TURN" };
    await f.held.hold(owner, andy, "Configure", "light", undefined, configure);
    f.deliver.mockResolvedValueOnce({ ok: false, result: '{"results":[{"status":"FAILED","detail":"Pane has no active session."}]}', holdCode: "NO_SESSION" } as never);
    expect(await f.held.tick()).toEqual({ delivered: 0, failed: 0 });
    expect(await f.held.tick()).toEqual({ delivered: 1, failed: 0 });
    expect(f.sent.at(-1)).toMatchObject({ paneId: "pane:andy0001", configure });
    expect(await f.held.summary(owner)).toBeNull();
  });

  it("drops nothing silently: after three failed tries the text goes back to Nous's inbox", async () => {
    const f = fixture("CALM");
    f.deliver.mockImplementation(async () => ({ ok: false, result: "The pane is closed." }));
    await f.held.hold(owner, andy, "Never arrives.");
    await f.held.tick();
    await f.held.tick();
    expect(f.notices).toEqual([]);
    expect(await f.held.tick()).toEqual({ delivered: 0, failed: 1 });
    expect(f.notices).toEqual([{ key: expect.stringMatching(/^held-failed:nous_held:/), line: expect.stringContaining("could not be delivered (3 tries: The pane is closed.). Its text: \"Never arrives.\"") }]);
    expect(await f.held.summary(owner)).toBeNull();
  });

  it("names a pane not ready for input on 2 tries once, before the last try (2026-10-30 REVIEW: Alex/Dana read UNKNOWN)", async () => {
    const f = fixture("CALM");
    f.deliver.mockImplementation(async () => ({ ok: false, result: "Andy: not confirmed ready for input (state UNKNOWN).", holdCode: "INPUT_NOT_READY" as const }));
    await f.held.hold(owner, andy, "Next step.");
    await f.held.tick();
    expect(f.notices).toEqual([]);
    await f.held.tick();
    expect(f.notices).toEqual([{ key: expect.stringMatching(/^held-stuck:nous_held:/), line: expect.stringContaining("was not ready for input on 2 tries of a text held since") }]);
    expect(f.notices[0]!.line).toContain("restart it (space_restart_pane) and the text goes after. One try is left.");
    await f.held.tick();
    expect(f.notices.map((notice) => notice.key.split(":")[0])).toEqual(["held-stuck", "held-failed"]);
  });

  it("never types a text again that stayed an unsent draft: it leaves the queue and Space's own draft line is the only one (31/10 Alex/Max)", async () => {
    const f = fixture("CALM");
    f.deliver.mockImplementation(async () => ({ ok: false, result: "Max: The CLI kept the text as an unsent draft after Enter; it was not submitted.", holdCode: "DRAFT_LEFT" as const }));
    await f.held.hold(owner, andy, "Next step.");
    expect(await f.held.tick()).toEqual({ delivered: 0, failed: 1 });
    await f.held.tick();
    expect(f.deliver).toHaveBeenCalledOnce();
    expect(f.notices).toEqual([]);
    expect(await f.held.summary(owner)).toBeNull();
  });

  it("holds a calm send only while the load does not allow it; urgent never waits", async () => {
    const f = fixture("BUSY");
    const nous = { level: async () => f.state.level, hold: f.held.hold };
    expect(await holdUnlessAllowed(nous, owner, [andy, bob], "Next step.")).toBe("The server is BUSY: held for Andy (1 waiting), Bob (1 waiting). "
      + "It goes when the server allows and you hear back in the inbox; priority \"urgent\" sends at once.");
    expect(await holdUnlessAllowed(nous, owner, [andy], "Look at the log.", "light")).toBeNull();
    expect(await holdUnlessAllowed(nous, owner, [andy], "Now.", "urgent")).toBeNull();
    f.state.level = "CALM";
    expect(await holdUnlessAllowed(nous, owner, [andy], "Calm now.")).toBeNull();
    expect(await f.held.summary(owner)).toContain("2 texts");
  });

  it("splits space_execute's calm prompts from the rest of the batch", async () => {
    const f = fixture("OVERLOADED");
    const nous = { level: async () => f.state.level, hold: f.held.hold };
    const room = { id: andy.roomId, name: "Dino" };
    const panes = [{ id: andy.paneId, paneName: "Andy", title: "x" }];
    const layout = { kind: "layout", operation: "apply" };
    const calm = { kind: "pane", operation: "prompt", target: { paneIds: [andy.paneId] }, text: "Step 3.", when: "calm", priority: "light" };
    const now = { kind: "pane", operation: "prompt", target: { paneIds: [andy.paneId] }, text: "Stop.", when: "NOW" };
    const held = await holdCalmPrompts(nous, owner, room, panes, [layout, calm, now]);
    expect(held.actions).toEqual([layout, now]);
    expect(held.held).toEqual([expect.stringContaining("The server is OVERLOADED: held for Andy (1 waiting)")]);
    f.state.level = "BUSY";
    expect((await holdCalmPrompts(nous, owner, room, panes, [calm])).actions)
      .toEqual([{ kind: "pane", operation: "prompt", target: { paneIds: [andy.paneId] }, text: "Step 3.", when: "AFTER_TURN" }]);
    // Daily Nous errors F (7-8/11 ×3): a calm prompt naming its pane parses; a name no open pane has goes on after the turn for Space Control to name.
    const named = { kind: "pane", operation: "prompt", target: { paneNames: ["Zed"] }, text: "Step 4.", when: "calm", priority: "normal" };
    expect(calmPromptActionSchema.safeParse(named).success).toBe(true);
    expect((await holdCalmPrompts(nous, owner, room, panes, [named])).actions)
      .toEqual([{ kind: "pane", operation: "prompt", target: { paneNames: ["Zed"] }, text: "Step 4.", when: "AFTER_TURN" }]);
  });
});

it("finds a held model change already in force from the pane's last native turn (13/11 Felix/Iris ran xhigh while it waited)", () => {
  const seen = (modelId: string, reasoningEffort: string | null) => ({ tasks: [{ modelsUsed: [{ modelId: "claude-sonnet-5-5", reasoningEffort: "low" }] }, { modelsUsed: [{ modelId, reasoningEffort }] }] });
  expect(heldModelRunning({ modelId: "claude-opus-5-5", reasoningEffort: "xhigh" }, seen("claude-opus-5-5", "xhigh"))?.reasoningEffort).toBe("xhigh");
  expect(heldModelRunning({ modelId: "claude-opus-5-5", reasoningEffort: "xhigh" }, seen("claude-opus-5-5[1m]", "xhigh"))).not.toBeNull();
  expect(heldModelRunning({ modelId: "claude-opus-5-5" }, seen("claude-opus-5-5", null))).not.toBeNull();
  expect(heldModelRunning({ modelId: "claude-opus-5-5", reasoningEffort: "xhigh" }, seen("claude-opus-5-5", "medium"))).toBeNull();
  expect(heldModelRunning({ modelId: "claude-opus-5-5", reasoningEffort: "xhigh" }, seen("claude-sonnet-5-5", "xhigh"))).toBeNull();
  expect(heldModelRunning({ modelId: "claude-opus-5-5" }, { tasks: [] })).toBeNull();
  expect(heldModelRunning({ modelId: "claude-opus-5-5" }, null)).toBeNull();
});
