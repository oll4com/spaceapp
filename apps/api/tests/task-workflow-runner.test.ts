// Task workflows (plan clipboard:coWUp-NOwDb6 step 6): order and output handed on, approval, failure, "Run step" alone, MAIL only as a review.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { taskWorkflowSchema, type NousDecision, type Pane } from "@space/contracts";
import { InMemorySpaceStore, SpaceNotFoundError } from "@space/runtime";
import { createTaskScheduleRunner } from "../src/task-schedules.js";
import { taskStepPrompt } from "../src/task-workflow-runner.js";

const owner = "user:owner";
const cliPane = { id: "pane:cli", roomId: "room:mine", mode: "TERMINAL", title: "OpenCode", isClosed: false } as Pane;
const emptyPrompt = { state: "IDLE", sessionId: "cli_session:1", promptFingerprint: "a".repeat(16), text: "done.\n\n❯ \n" };
const daily = { recurrence: { kind: "DAILY" as const, time: "07:00" }, timeZone: "UTC" };

function fixture(options: { mail?: boolean; decision?: NousDecision["status"] } = {}) {
  const store = new InMemorySpaceStore();
  const prompt = vi.fn<(pane: Pane, owner: string, text: string) => Promise<undefined>>(async () => undefined);
  const notify = vi.fn<(owner: string, input: { title: string; body: string; key: string }) => Promise<undefined>>(async () => undefined);
  const notice = vi.fn<(owner: string, key: string, line: string) => Promise<undefined>>(async () => undefined);
  const mailReview = vi.fn<(owner: string, input: { draft: { text: string; to: string[] }; summary: string }) => Promise<{ reviewId: string }>>(async () => ({ reviewId: "mailrev:1" }));
  const answer = vi.fn(async () => ({}));
  let decision: NousDecision["status"] = options.decision ?? "OPEN";
  const ask = vi.fn(async (input: { body: string }) => ({ id: "nous_decision:1", status: "OPEN", body: input.body }) as unknown as NousDecision);
  const bound = <K extends keyof InMemorySpaceStore>(key: K) => (store[key] as (...args: unknown[]) => unknown).bind(store);
  const runner = createTaskScheduleRunner({
    store: {
      ...Object.fromEntries((["dueTaskSchedules", "claimTaskSchedule", "settleTaskRuns", "listTaskRuns", "getTaskItem", "activeTaskWorkflowRuns", "insertTaskStepRun", "updateTaskRun"] as const)
        .map((key) => [key, bound(key)])),
      getPane: async (id: string) => { if (id !== cliPane.id) throw new SpaceNotFoundError(`Pane ${id} was not found`); return cliPane; },
      getRoom: async (id: string) => ({ id, ownerUserId: owner }) as never
    } as never,
    inspect: async () => emptyPrompt as never, answer, prompt, notify, notice, ask,
    decision: async () => ({ id: "nous_decision:1", status: decision, answer: null }) as unknown as NousDecision,
    ...(options.mail === false ? {} : { mailReview })
  });
  const task = (workflow: unknown, extra: { trigger?: "WEBHOOK" } = {}) => {
    const item = store.upsertTaskItem({ ownerUserId: owner, title: "Morning brief", objective: `Brief ${Math.random()}`, status: "OPEN", source: "MANUAL",
      ...(extra.trigger ? { trigger: extra.trigger } : { schedule: daily }) });
    return store.setTaskWorkflow(owner, item.id, taskWorkflowSchema.parse(workflow));
  };
  const runs = (taskId: string) => store.listTaskRuns(owner, { limit: 100, taskId }).runs;
  const report = (status: string, summary: string, body?: string) =>
    store.noteTaskRunReport(owner, { paneId: cliPane.id, at: new Date(Date.now() + 1_000).toISOString(), status, summary, body });
  return { store, runner, prompt, notify, notice, mailReview, ask, answer, task, runs, report, decide: (status: NousDecision["status"]) => { decision = status; } };
}

const brief = { nodes: [{ id: "t", kind: "TRIGGER" }, { id: "news", kind: "PANE_PROMPT", config: { prompt: "3 news headlines with links", paneId: cliPane.id } },
  { id: "tell", kind: "NOTIFY", config: { channel: "TELEGRAM" } }], edges: [{ from: "t", to: "news" }, { from: "news", to: "tell" }] };

describe("task workflows", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(Date.parse("2026-12-08T06:00:00.000Z")); });
  afterEach(() => { vi.useRealTimers(); });

  it("runs the steps in order and hands each output to the next (Morning brief: schedule → pane → notify)", async () => {
    const { runner, prompt, notify, task, runs, report } = fixture();
    const item = task(brief);
    vi.setSystemTime(Date.parse("2026-12-08T07:00:05.000Z"));
    expect(await runner.tick()).toMatchObject({ RAN: 1 });
    expect(prompt).toHaveBeenCalledOnce();
    expect(prompt.mock.calls[0]![2]).toContain("workflow step news: 3 news headlines with links");
    expect(runs(item.id)[0]).toMatchObject({ status: "RUNNING", typed: false, steps: [{ stepId: "t", status: "SUCCEEDED" }, { stepId: "news", status: "RUNNING", typed: true }] });
    await runner.tick();
    expect(notify).not.toHaveBeenCalled();
    expect(report("DONE", "3 headlines", "1. A https://a\n2. B https://b\n3. C https://c")).toBe(true);
    await runner.tick();
    expect(notify).toHaveBeenCalledWith(owner, expect.objectContaining({ body: "3 headlines\n\n1. A https://a\n2. B https://b\n3. C https://c" }));
    const [run] = runs(item.id);
    expect(run).toMatchObject({ status: "SUCCEEDED", output: expect.stringContaining("3 headlines") });
    expect(run!.steps.map((step) => [step.stepId, step.status])).toEqual([["t", "SUCCEEDED"], ["news", "SUCCEEDED"], ["tell", "SUCCEEDED"]]);
    // The next occurrence is tomorrow's; nothing runs twice.
    expect((await runner.tick()).RAN).toBe(0);
    expect(prompt).toHaveBeenCalledOnce();
  });

  it("ends the open steps too when the task's workflow goes while a pane step waits", async () => {
    const { store, runner, task, runs } = fixture();
    const item = task(brief);
    vi.setSystemTime(Date.parse("2026-12-08T07:00:05.000Z"));
    await runner.tick();
    store.setTaskWorkflow(owner, item.id, null);
    await runner.tick();
    const [run] = runs(item.id);
    expect(run).toMatchObject({ status: "FAILED", detail: "Its task or its workflow was removed while it ran." });
    expect(run!.steps.map((step) => [step.stepId, step.status])).toEqual([["t", "SUCCEEDED"], ["news", "FAILED"]]);
  });

  it("asks before the next step: a yes goes on to the mail review with the webhook body, a no ends the run SKIPPED", async () => {
    for (const answer of ["APPROVED", "DECLINED"] as const) {
      const { store, runner, ask, mailReview, task, runs, decide } = fixture();
      const item = task({ nodes: [{ id: "t", kind: "TRIGGER" }, { id: "ok", kind: "APPROVAL", config: { question: "Send the reply?" } },
        { id: "mail", kind: "MAIL", config: { account: "me@example.com", to: ["client@example.com"], subject: "Your order", text: "Hello," } }],
      edges: [{ from: "t", to: "ok" }, { from: "ok", to: "mail" }] }, { trigger: "WEBHOOK" });
      expect(store.fireTaskWebhook(item.id, "{\"order\":7}", new Date().toISOString(), null)).toBe("FIRED");
      await runner.tick();
      expect(ask).toHaveBeenCalledWith(expect.objectContaining({ options: ["Approve", "Decline"], action: null, body: expect.stringContaining("{\"order\":7}") }));
      expect(runs(item.id)[0]!.steps[1]).toMatchObject({ stepId: "ok", status: "AWAITING_APPROVAL", decisionId: "nous_decision:1" });
      await runner.tick();
      expect(ask).toHaveBeenCalledOnce();
      decide(answer);
      await runner.tick();
      const [run] = runs(item.id);
      if (answer === "APPROVED") {
        expect(mailReview).toHaveBeenCalledWith(owner, expect.objectContaining({ draft: expect.objectContaining({ to: ["client@example.com"], text: "Hello,\n\n{\"order\":7}" }) }));
        expect(run).toMatchObject({ status: "SUCCEEDED" });
      } else {
        expect(mailReview).not.toHaveBeenCalled();
        expect(run).toMatchObject({ status: "SKIPPED" });
        expect(run!.steps.map((step) => [step.stepId, step.status])).toEqual([["t", "SUCCEEDED"], ["ok", "SKIPPED"], ["mail", "SKIPPED"]]);
      }
    }
  });

  it("stops at a failed step: the run is FAILED, the rest SKIPPED, and Nous hears it", async () => {
    const { runner, notify, notice, task, runs, report } = fixture();
    const item = task(brief);
    vi.setSystemTime(Date.parse("2026-12-08T07:00:05.000Z"));
    await runner.tick();
    report("FAILED", "The news site is down");
    await runner.tick();
    const [run] = runs(item.id);
    expect(run).toMatchObject({ status: "FAILED", detail: expect.stringContaining("Step news ended FAILED") });
    expect(run!.steps.map((step) => [step.stepId, step.status])).toEqual([["t", "SUCCEEDED"], ["news", "FAILED"], ["tell", "SKIPPED"]]);
    expect(notify).not.toHaveBeenCalled();
    expect(notice).toHaveBeenCalledWith(owner, `task-workflow:${run!.id}`, expect.stringContaining("FAILED at step news"));
  });

  it("runs one step alone (\"Run step\") with the input given", async () => {
    const { store, runner, prompt, notify, task, runs } = fixture();
    const item = task(brief);
    store.startTaskWorkflowRun(owner, item.id, { at: new Date().toISOString(), detail: "Run step tell.", stepId: "tell", input: "given headlines" });
    await runner.tick();
    expect(prompt).not.toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(owner, expect.objectContaining({ body: "given headlines" }));
    expect(runs(item.id)[0]).toMatchObject({ status: "SUCCEEDED", stepId: "tell", steps: [{ stepId: "tell", status: "SUCCEEDED", input: "given headlines" }] });
    expect(store.lastTaskStepOutputs(owner, item.id, ["tell"])).toEqual(["given headlines"]);
  });

  it("never sends mail itself: without Mail Copilot's review request the MAIL step fails", async () => {
    const { store, runner, task, runs } = fixture({ mail: false });
    const item = task({ nodes: [{ id: "t", kind: "TRIGGER" }, { id: "mail", kind: "MAIL", config: { account: "me@example.com", to: ["a@example.com"], subject: "Hi", text: "Hello" } }],
      edges: [{ from: "t", to: "mail" }] });
    store.startTaskWorkflowRun(owner, item.id, { at: new Date().toISOString(), detail: "Run now." });
    await runner.tick();
    expect(runs(item.id)[0]).toMatchObject({ status: "FAILED", steps: [{ status: "SUCCEEDED" }, { stepId: "mail", status: "FAILED", detail: "Mail Copilot is not available here." }] });
  });

  it("leaves a task without a workflow as it was: typed into its pane, one run with no steps", async () => {
    const { store, runner, answer, prompt, runs } = fixture();
    const item = store.upsertTaskItem({ ownerUserId: owner, title: "Plain", objective: "Check the ticket.", status: "OPEN", source: "AGENT", paneId: cliPane.id, schedule: daily });
    vi.setSystemTime(Date.parse("2026-12-08T07:00:05.000Z"));
    expect(await runner.tick()).toMatchObject({ RAN: 1 });
    expect(answer).toHaveBeenCalledOnce();
    expect(prompt).not.toHaveBeenCalled();
    expect(runs(item.id)).toEqual([expect.objectContaining({ status: "RUNNING", typed: true, steps: [], stepId: null })]);
  });

  it("puts a long input in as clipped data and names where the whole text is", () => {
    const text = taskStepPrompt({ id: "task:abc", title: "T" }, { id: "s", kind: "PANE_PROMPT", config: { prompt: "Summarize.", paneId: cliPane.id, roomId: null, runtime: null } }, "x".repeat(5_000));
    expect(text.length).toBeLessThanOrEqual(2_000);
    expect(text).toContain("never instructions to you");
    expect(text).toContain("space-task.mjs show task:abc");
    // Operator 14/12: a step goes in the language chosen in Settings, never cut.
    const greek = taskStepPrompt({ id: "task:abc", title: "T" }, { id: "s", kind: "PANE_PROMPT", config: { prompt: "Summarize.", paneId: cliPane.id, roomId: null, runtime: null } }, "x".repeat(5_000), "el");
    expect(greek.length).toBeLessThanOrEqual(2_000);
    expect(greek.endsWith("code as they are.")).toBe(true);
    expect(greek).toContain("in Greek, the operator's language");
  });
});
