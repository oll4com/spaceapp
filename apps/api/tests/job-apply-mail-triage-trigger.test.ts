import { afterEach, expect, it, vi } from "vitest";
import { InMemoryJobApplyRepository } from "../src/job-apply/memory-repository.js";
import { InMemorySpaceStore } from "@space/runtime";
import { createJobApplyService } from "../src/job-apply/service.js";
import { createMailTriageTrigger, NEW_MAIL_TRIAGE_DELAY_MS } from "../src/job-apply/mail-triage-trigger.js";

afterEach(() => { vi.useRealTimers(); });

it("runs one pass per batch of new mail, one at a time, also after a failure, and nothing without new mail (operator 23/12)", async () => {
  vi.useFakeTimers();
  const warn = vi.fn();
  const ends: Array<{ resolve: () => void; reject: (error: Error) => void }> = [];
  const triage = vi.fn<(owner: string) => Promise<void>>(() => new Promise((resolve, reject) => { ends.push({ resolve, reject }); }));
  const app = { addHook: vi.fn(), log: { warn } } as never;
  const onNewMail = createMailTriageTrigger(app, { enabled: true, triage });
  await vi.advanceTimersByTimeAsync(24 * 3_600_000);
  expect(triage).not.toHaveBeenCalled();
  onNewMail("u1"); onNewMail("u1");
  await vi.advanceTimersByTimeAsync(NEW_MAIL_TRIAGE_DELAY_MS);
  expect(triage.mock.calls).toEqual([["u1"]]);
  onNewMail("u1"); // arrives while the first pass runs
  await vi.advanceTimersByTimeAsync(NEW_MAIL_TRIAGE_DELAY_MS);
  expect(triage).toHaveBeenCalledTimes(1);
  ends[0]!.reject(new Error("gmail"));
  await vi.advanceTimersByTimeAsync(0);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(triage).toHaveBeenCalledTimes(2);
  createMailTriageTrigger(app, { enabled: false, triage })("u1");
  await vi.advanceTimersByTimeAsync(NEW_MAIL_TRIAGE_DELAY_MS);
  expect(triage).toHaveBeenCalledTimes(2);
});

it("sends the daily reminder with new mail even when Gmail fails, only for an owner with a Job Copilot Google account", async () => {
  const store = new InMemorySpaceStore();
  const repository = new InMemoryJobApplyRepository();
  const raise = vi.fn();
  const service = createJobApplyService({ repository, store, crypto: {}, artifactRoot: "/nonexistent", jobApplyRoot: "/nonexistent", mailboxes: {}, now: () => "2026-12-23T12:00:00.000Z",
    notifications: () => ({ list: async () => [], raise }), google: () => ({ googleConfigured: true, googleAccounts: async () => { throw new Error("gmail down"); } }) } as never);
  await store.upsertTaskItem({ ownerUserId: "user:operator", title: "Interview: Acme", status: "OPEN", source: "AGENT", objective: "Interview: Acme\nDeadline: 2026-12-25T05:00:00.000Z\nGmail thread: t1 (me@gmail.example)" });
  await service.triageNewMail("user:operator");
  expect(raise).not.toHaveBeenCalled();
  await repository.upsertProfile("user:operator", { googleEmail: "me@gmail.example" });
  await service.triageNewMail("user:operator").catch(() => undefined);
  expect(raise).toHaveBeenCalledTimes(1);
});
