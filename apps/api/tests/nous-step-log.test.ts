import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { InMemoryNousRepository } from "@space/db";
import { createNousService } from "../src/nous/service.js";
import { NOUS_STEP_LOG_TEXT_CHARS, createNousStepLog } from "../src/nous/step-log.js";
import type { NousTurnItem } from "../src/nous/turn-items.js";
import { render } from "../../../scripts/space-nous-step-log.mjs";

// Operator 30/11 («θέλω ένα πλήρη log ώστε να δούμε τι κάνει ο Nous σε κάθε βήμα και αν κάνει ό,τι πρέπει»).
const owner = "user:operator";
type Step = { step: string } & Record<string, unknown>;

describe("Nous's step log", () => {
  it("records what came in, the turn, each call whole and what the turn left", async () => {
    const stepLogRoot = await mkdtemp(join(tmpdir(), "nous-step-log-"));
    const read = async (): Promise<Step[]> => {
      const folder = join(stepLogRoot, encodeURIComponent(owner));
      const [file] = await readdir(folder).catch(() => []);
      return file ? (await readFile(join(folder, file), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Step) : [];
    };
    const item: NousTurnItem = { key: "plan:clipboard:abc", kind: "PLAN", line: "Plan clipboard:abc is stalled: move its next step.", plan: "clipboard:abc" };
    const late: { service?: ReturnType<typeof createNousService> } = {};
    let turns = 0;
    const service = late.service = createNousService({
      repository: new InMemoryNousRepository(),
      runner: async (input) => {
        if (turns++ === 0) await late.service!.callTool(owner, input.turnId, "space_read_pane", { pane: "Alex/Andy" }, "toolu_read");
        return { text: "NOTHING_NEW", isError: false };
      },
      tools: { execute: vi.fn(async () => ({ ok: false, display: "Could not read Alex/Andy", result: "Could not find the pane Alex/Andy." })) },
      world: async () => ({ text: "# The world now", overview: { plans: [], needsHands: [], trains: "", planMap: null } }),
      settings: async () => ({ enabled: true, maxTurnsPerHour: 20 }),
      saveSettings: async (_owner: string, value: unknown) => value,
      notifications: { raise: vi.fn(async () => ({})), resolve: vi.fn(async () => 0) },
      executeAction: vi.fn(async () => "ok"),
      stepLogRoot,
      limits: { inboxDebounceMs: 10 }
    } as never);
    await service.notice(owner, "stalled-plan:abc", item.line, undefined, { soonMs: 10, items: [item] });
    await vi.waitFor(async () => expect((await read()).some((entry) => entry.step === "turn.end")).toBe(true), { timeout: 15_000 });
    await service.idle(owner);
    service.stepLog(owner, "tick", { paneLines: 0, stalledPlans: 0, turn: null });
    // The held plan brings further turns of its own meanwhile, so the tick is looked up, not expected last.
    await vi.waitFor(async () => expect((await read()).find((entry) => entry.step === "tick")).toMatchObject({ paneLines: 0, stalledPlans: 0, turn: null }));
    // The plan no turn moves is held for two more turns, then given up: the log says both.
    await vi.waitFor(async () => expect((await read()).some((entry) => entry.step === "items.left")).toBe(true), { timeout: 15_000 });
    await service.idle(owner);
    const steps = await read();
    expect(steps.filter((entry) => entry.step === "items.held")).toHaveLength(2);
    expect(steps.find((entry) => entry.step === "items.left")).toMatchObject({ must: [{ key: item.key, kind: "PLAN" }] });
    expect(steps.filter((entry) => entry.step === "turn.end")).toHaveLength(3);

    expect(steps.find((entry) => entry.step === "line")).toMatchObject({ key: "stalled-plan:abc", must: [{ key: item.key, kind: "PLAN" }] });
    expect(steps.find((entry) => entry.step === "message")).toMatchObject({ kind: "INBOX", content: item.line });
    const start = steps.find((entry) => entry.step === "turn.start")!;
    expect(start).toMatchObject({ reason: "INBOX", lines: ["stalled-plan:abc"], must: [{ key: item.key }] });
    expect(steps.find((entry) => entry.step === "turn.prompt")).toMatchObject({ turnId: start.turnId });
    expect(steps.find((entry) => entry.step === "tool")).toMatchObject({ turnId: start.turnId, name: "space_read_pane", args: { pane: "Alex/Andy" }, status: "FAILED",
      result: "Could not find the pane Alex/Andy." });
    // The turn read a pane and answered NOTHING_NEW: the plan it had to move is named as left.
    expect(steps.find((entry) => entry.step === "turn.end")).toMatchObject({ turnId: start.turnId, status: "DONE", must: 1, left: [{ key: item.key, kind: "PLAN" }], answer: "NOTHING_NEW",
      tools: { space_read_pane: { calls: 1, failed: 1 } } });
    // Every step of a turn names it, in the order it happened.
    const order = steps.filter((entry) => entry.turnId === start.turnId).map((entry) => entry.step);
    expect(order).toEqual(["turn.start", "turn.prompt", "tool", "items.held", "turn.end"]);
    // The reader (scripts/space-nous-step-log.mjs) says the same from the file's own lines.
    expect(render(steps)).toMatch(/TURN END nous_turn:\w+ DONE \d+ s · 1 calls, 1 failed, 0 held · moved 0 of 1 · LEFT: PLAN plan:clipboard:abc · answer: NOTHING_NEW/);
  }, 30_000);

  it("writes one line a step into the owner's file of the day, without secrets, and removes files past their days", async () => {
    const root = await mkdtemp(join(tmpdir(), "nous-step-log-"));
    const folder = join(root, encodeURIComponent(owner));
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, "2026-10-01.jsonl"), "{}\n");
    await writeFile(join(folder, "2026-11-20.jsonl"), "{}\n");
    const log = createNousStepLog({ root, now: () => Date.parse("2026-11-30T03:00:00.000Z") });
    log(owner, "tool", { name: "space_send_to_pane", args: { text: `use token=abcd1234efgh ${"x".repeat(NOUS_STEP_LOG_TEXT_CHARS)}`, password: "hunter2hunter2" } }); // a fake token the test proves is redacted; gitleaks:allow
    log(owner, "tool", { name: "space_vault_key_save", args: { label: "SMTP", value: "plain-key-value-123" }, status: "DONE" });
    log(owner, "turn.end", { status: "DONE", tokens: { input: 12 } });
    const file = join(folder, "2026-11-30.jsonl");
    await vi.waitFor(async () => expect((await readFile(file, "utf8")).split("\n").filter(Boolean)).toHaveLength(3));
    const text = await readFile(file, "utf8");
    const [tool, vault, end] = text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Step & { args?: { text: string; password: string } });
    // A field named like a credential and a Vault call's arguments never reach the file; counts under a "tokens" key stay.
    expect(tool!.args!.password).toBe("[REDACTED]");
    expect(vault).toMatchObject({ name: "space_vault_key_save", status: "DONE", args: "[Vault call: its arguments are never logged]" });
    expect(text).not.toMatch(/hunter2|plain-key-value/);
    expect(end).toMatchObject({ tokens: { input: 12 } });
    expect(tool).toMatchObject({ at: "2026-11-30T03:00:00.000Z", step: "tool", name: "space_send_to_pane" });
    expect(tool!.args!.text).toContain("token=[REDACTED]");
    expect(tool!.args!.text).not.toContain("abcd1234efgh");
    expect(tool!.args!.text).toMatch(/…\[\+\d+ chars\]$/);
    expect(end).toMatchObject({ step: "turn.end", status: "DONE" });
    expect((await readdir(folder)).sort()).toEqual(["2026-11-20.jsonl", "2026-11-30.jsonl"]);
  });

  it("never cuts a text inside an emoji, so jq can read the day file", async () => {
    const root = await mkdtemp(join(tmpdir(), "nous-step-log-"));
    const log = createNousStepLog({ root, now: () => Date.parse("2026-12-12T15:00:00.000Z") });
    log(owner, "tool", { name: "space_net_check", result: `${"x".repeat(NOUS_STEP_LOG_TEXT_CHARS - 1)}🇹🇭 Indonesia` });
    const file = join(root, encodeURIComponent(owner), "2026-12-12.jsonl");
    await vi.waitFor(async () => expect(await readFile(file, "utf8").catch(() => "")).not.toBe(""));
    expect(await readFile(file, "utf8")).not.toMatch(/\\ud[89ab][0-9a-f]{2}(?!\\ud[c-f])/i);
  });
});
