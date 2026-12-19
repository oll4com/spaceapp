import { describe, expect, it, vi } from "vitest";
import type { Pane } from "@space/contracts";
import { createSaveSecondCheck, parseSaveCheck, type SaveCheckResult } from "../src/nous/save-second-check.js";

const pane = { id: "pane:cody0001", roomId: "room:bruno001", title: "Cody", mode: "TERMINAL" } as unknown as Pane;
const CODY = "Διόρθωσα τα δύο false positives.\nΔεν κοίταξα τα 8 ευρήματα του Semgrep. Το tsc βγάζει ένα σφάλμα στο routes.ts, αρχείο που δεν άγγιξα.";

function setup(answer: string | null, run: ((input: { model: string; prompt: string }) => Promise<string>) | null) {
  const records: SaveCheckResult[] = [];
  const runner = run ? vi.fn(run) : null;
  const check = createSaveSecondCheck({ runner: () => runner, lastAnswer: async () => answer === null ? null : { at: "2026-12-18T03:03:00.000Z", body: answer },
    record: async (_owner, _pane, result) => { records.push(result); } });
  return { check: (panes = [pane]) => check("user:operator", panes), records, runner };
}

describe("operator 18/12: a second reading of the pane's last answer before every save", () => {
  it("refuses the save when the answer leaves work, names it, logs the verdict, and asks the model once per answer", async () => {
    const f = setup(CODY, async ({ prompt }) => { expect(prompt).toContain("8 ευρήματα του Semgrep"); return '{"left":"8 Semgrep findings and a tsc error in routes.ts are not fixed."}'; });
    const held = await f.check();
    expect(held).toMatchObject({ ok: false, refused: true });
    expect(held!.result).toContain("8 Semgrep findings");
    expect(held!.result).toContain("space_send_to_pane");
    await f.check();
    expect(f.runner).toHaveBeenCalledTimes(1);
    expect(f.records.map((record) => record.verdict)).toEqual(["LEFT_WORK", "LEFT_WORK"]);
  });

  it("lets the save through when nothing is left", async () => {
    const f = setup("Deployed on dev, tests green.", async () => '{"left":null}');
    expect(await f.check()).toBeNull();
    expect(f.records).toMatchObject([{ verdict: "PASS", left: null }]);
  });

  it("fails closed when the check errs or answers unclearly, and tries again next time", async () => {
    const broken = setup(CODY, async () => { throw new Error("worker down"); });
    expect((await broken.check())!.result).toContain("could not run (worker down)");
    const vague = setup(CODY, async () => "I think it is fine");
    expect(await vague.check()).not.toBeNull();
    await vague.check();
    expect(vague.runner).toHaveBeenCalledTimes(2);
    expect(vague.records.map((record) => record.verdict)).toEqual(["CHECK_FAILED", "CHECK_FAILED"]);
  });

  it("logs and passes where no runner exists or the pane has no answer to read", async () => {
    const dev = setup(CODY, null);
    expect(await dev.check()).toBeNull();
    expect(dev.records).toMatchObject([{ verdict: "NO_CHECK" }]);
    const empty = setup(null, async () => '{"left":"x"}');
    expect(await empty.check()).toBeNull();
    expect(empty.records).toMatchObject([{ verdict: "NO_ANSWER" }]);
  });

  it("passes a save whose left work is only the operator's or a third party's, logged as WAITS_ON_OTHERS; work with no who is the pane's", async () => {
    const promote = setup("Deployed on dev q-1. Promote to stable is the operator's.", async ({ prompt }) => { expect(prompt).toContain('"who"'); return '{"left":"Promote to stable.","who":"OPERATOR"}'; });
    expect(await promote.check()).toBeNull();
    expect(promote.records).toMatchObject([{ verdict: "WAITS_ON_OTHERS", left: "Promote to stable." }]);
    const vendor = setup("Mailed HeyGen; waiting for their reply.", async () => '{"left":"HeyGen\'s reply.","who":"OTHER"}');
    expect(await vendor.check()).toBeNull();
    const unnamed = setup(CODY, async () => '{"left":"Fix the tsc error."}');
    expect(await unnamed.check()).not.toBeNull();
    expect(unnamed.records).toMatchObject([{ verdict: "LEFT_WORK" }]);
  });

  it("reads only strict JSON", () => {
    expect(parseSaveCheck('```json\n{"left":null}\n```')).toEqual({ left: null });
    expect(parseSaveCheck('{"left":"fix the tsc error","who":"PANE"}')).toEqual({ left: "fix the tsc error", who: "PANE" });
    expect(parseSaveCheck('{"left":"x","who":"SOMEONE"}')).toBeUndefined();
    expect(parseSaveCheck('{"left":""}')).toBeUndefined();
    expect(parseSaveCheck("nothing")).toBeUndefined();
  });
});
