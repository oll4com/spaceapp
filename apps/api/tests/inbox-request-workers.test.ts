import { describe, expect, it } from "vitest";
import type { InboxThreadView } from "@space/contracts";
import { createRequestWorkers, type RequestWorkersDeps } from "../src/inbox/request-workers.js";

const SENT = "2026-12-21T10:00:00.000Z";
const NOW = Date.parse("2026-12-21T12:00:00.000Z");
const thread = (id: string, refs: InboxThreadView["refs"], closedAt: string | null = null) =>
  ({ id, refs: { requestStatus: "IN_PROGRESS", ...refs }, closedAt, createdAt: SENT, openAsks: [] }) as unknown as InboxThreadView;
type Report = Awaited<ReturnType<RequestWorkersDeps["latest"]>>[number];
let ids = 0;
const report = (paneId: string, at: string, status: Report["status"], extra: Partial<Report> = {}): Report =>
  ({ id: `r${++ids}`, paneId, at: `2026-12-21T${at}:00.000Z`, status, summary: `${status} ${at}`, planId: null, percent: null, step: null, ticket: null, needs: null, next: null, left: null, ...extra });
const record = (messageId: string, extra: Partial<Awaited<ReturnType<RequestWorkersDeps["requests"]>>[number]> = {}) => ({ messageId, openedAt: "2026-12-21T10:01:00.000Z", ...extra });
const project = (extra: object) => ({ id: "engproj:1", status: "RUNNING", sourceRef: "nous_msg:a", planId: null, paneId: "pane:1", tickets: [], blockedReason: null, createdAt: "2026-12-21T10:02:00.000Z", updatedAt: "2026-12-21T11:30:00.000Z", ...extra }) as never;
/** `reports` oldest first, as they came. */
function workers(input: Partial<RequestWorkersDeps> & { list?: Report[] }) {
  const newestFirst = [...input.list ?? []].reverse();
  return createRequestWorkers({ requests: async () => [], projects: async () => [], plan: async () => null, pane: async (id) => ({ name: `Pane ${id.slice(5)}`, room: "Room", closed: false }),
    latest: async () => [...new Map([...newestFirst].reverse().map((entry) => [entry.paneId, entry])).values()], reports: async (_owner, paneId) => newestFirst.filter((entry) => entry.paneId === paneId),
    planReports: async (_owner, planIds) => newestFirst.filter((entry) => entry.planId && planIds.includes(entry.planId)), ticket: async () => "DEPLOYED", onStable: async () => false, releaseShipped: async () => null, now: () => NOW, ...input });
}
const trackOf = async (input: Parameters<typeof workers>[0], refs: InboxThreadView["refs"] = {}, detail = false) =>
  (await workers(input)("owner", [thread("t", { requestId: "nous_msg:a", ...refs })], detail)).get("t")!.track!;
const plan = (progress: number, extra: object = {}) => async (_owner: string, id: string) => id === "clipboard:p" ? { title: "Plan P", progress, paneId: "pane:2", waitsOn: null, steps: [], ...extra } : null;

describe("an open request's panes (operator 21/12)", () => {
  it("lists the panes from its open requests and plan, with the plan's %, else the pane's fresh report", async () => {
    const found = await workers({
      requests: async () => [record("nous_msg:a", { pane: "pane:1" }), record("nous_msg:a", { plan: "clipboard:p" }), record("nous_msg:b", { pane: "pane:3" })],
      plan: plan(40), pane: async (id) => ({ name: `Pane ${id.slice(5)}`, room: "Room", closed: id === "pane:3" }),
      list: [report("pane:3", "09:00", "DONE", { percent: 100 }), report("pane:1", "11:00", "PROGRESS", { percent: 70 })]
    })("owner", [
      thread("t:a", { requestId: "nous_msg:a" }), thread("t:b", { requestId: "nous_msg:b" }),
      thread("t:closed", { requestId: "nous_msg:a" }, "2026-12-21T12:00:00.000Z"), thread("t:none", { requestId: "nous_msg:z", planId: "clipboard:gone" })
    ]);
    expect(found.get("t:a")!.workers).toEqual([
      { paneId: "pane:1", pane: "Pane 1", room: "Room", progress: 70, status: "PROGRESS" },
      { paneId: "pane:2", pane: "Pane 2", room: "Room", planId: "clipboard:p", plan: "Plan P", progress: 40 }
    ]);
    expect(found.get("t:a")!.track!.percent).toBe(55);
    // A report older than the request is other work: no % or status from it.
    expect(found.get("t:b")!.workers).toEqual([{ paneId: "pane:3", pane: "Pane 3", room: "Room", closed: true }]);
    expect(found.get("t:b")!.track).toMatchObject({ percent: 0, unreported: true, hold: { code: "PANE_CLOSED" } });
    expect(found.has("t:closed")).toBe(false);
    expect(found.get("t:none")).toMatchObject({ track: { percent: 0, hold: { code: "NOT_TAKEN" } } });
    expect(found.get("t:none")!.workers).toBeUndefined();
  });
});

describe("a request's true progress (operator 22/12)", () => {
  it("takes no % from a report on another plan and says the pane went elsewhere", async () => {
    const track = await trackOf({ requests: async () => [record("nous_msg:a", { pane: "pane:1" })], list: [report("pane:1", "10:30", "STARTED"), report("pane:1", "11:50", "PROGRESS", { planId: "clipboard:other", percent: 95 })] });
    expect(track).toMatchObject({ percent: 0, unreported: true, hold: { code: "PANE_ELSEWHERE", who: "Pane 1", since: "2026-12-21T11:50:00.000Z" } });
  });

  it("is never 100 before Nous confirms: work done, then its tickets and its release", async () => {
    const requests = (extra: object) => async () => [record("nous_msg:a", { pane: "pane:1", ...extra })];
    const list = [report("pane:1", "11:00", "DONE")];
    expect(await trackOf({ requests: requests({}), list })).toMatchObject({ percent: 99, hold: { code: "NOT_CONFIRMED", since: "2026-12-21T11:00:00.000Z" } });
    expect(await trackOf({ requests: requests({ release: "NOUS_ANDROID 0.7.7" }), list })).toMatchObject({ percent: 80, hold: { code: "RELEASE", detail: "NOUS_ANDROID 0.7.7" } });
    // On dev is half way; a failed ticket that was sent again does not count.
    const tickets = { ticket: async (id: string) => id === "q-bad" ? "FAILED" as const : "DEPLOYED" as const };
    const landing = await trackOf({ requests: requests({ tickets: ["q-bad", "q-dev"] }), list, ...tickets });
    expect(landing).toMatchObject({ percent: 90, hold: { code: "PROMOTE", detail: "q-dev" } });
    expect(landing.steps.map((step) => `${step.code} ${step.state}`)).toEqual(["SENT DONE", "TAKEN DONE", "ASSIGNED DONE", "WORK DONE", "LIVE NOW", "CONFIRMED TODO"]);
    expect(await trackOf({ requests: requests({ tickets: ["q-bad"] }), list, ...tickets })).toMatchObject({ percent: 80, hold: { code: "TICKET_FAILED" } });
    expect(await trackOf({ requests: requests({}), list, plan: plan(73) }, { planId: "clipboard:p", requestStatus: "DONE" })).toMatchObject({ percent: 100, hold: null });
    // A done that leaves work is not done.
    expect(await trackOf({ requests: requests({}), list: [report("pane:1", "11:00", "DONE", { percent: 60, left: ["tests"] })] })).toMatchObject({ percent: 60, hold: { code: "WORKING" } });
  });

  it("names the likeliest hold", async () => {
    const requests = async () => [record("nous_msg:a", { pane: "pane:1" })];
    expect((await trackOf({ requests, list: [report("pane:1", "10:10", "BLOCKED", { needs: "a key" }), report("pane:1", "10:20", "TURN_END")] })).hold).toEqual({ code: "BLOCKED", who: "Pane 1", detail: "a key", since: "2026-12-21T10:10:00.000Z" });
    expect((await trackOf({ requests, list: [report("pane:1", "10:10", "BLOCKED"), report("pane:1", "11:55", "HEARTBEAT")] })).hold).toMatchObject({ code: "WORKING" });
    expect((await trackOf({ requests, list: [report("pane:1", "10:00", "TURN_END")] })).hold).toMatchObject({ code: "WORKING", since: "2026-12-21T10:01:00.000Z" });
    expect((await trackOf({ requests, now: () => NOW + 3_600_000, list: [report("pane:1", "10:30", "PROGRESS")] })).hold).toMatchObject({ code: "PANE_SILENT", since: "2026-12-21T10:30:00.000Z" });
    expect((await trackOf({ requests, projects: async () => [project({ status: "NEEDS_DECISION", blockedReason: "A or B" })] })).hold).toMatchObject({ code: "DECISION", detail: "A or B" });
    expect((await trackOf({ requests: async () => [record("nous_msg:a")] })).hold).toMatchObject({ code: "NO_OWNER" });
    expect((await trackOf({}, { requestStatus: "NOT_DONE" })).hold).toEqual({ code: "NOT_TRACKED" });
    expect((await trackOf({ requests }, { requestStatus: "WAITS_FOR_YOU" })).hold).toEqual({ code: "OPERATOR" });
  });

  it("an Engineer project is the work, not the lead pane that handed it on", async () => {
    expect(await trackOf({ requests: async () => [record("nous_msg:a", { pane: "pane:lead" })], projects: async () => [project({ status: "DONE" }), project({ id: "engproj:2", paneId: "pane:2" }), project({ id: "engproj:3", status: "CANCELLED" })],
      list: [report("pane:2", "11:40", "PROGRESS", { percent: 20 })] })).toMatchObject({ percent: 60, hold: { code: "WORKING", who: "Pane 2" } });
  });

  it("an opened request has its whole history and its plan's steps, without the automatic signs of life", async () => {
    const steps = [{ title: "One", status: "COMPLETED", progress: 100 }];
    const track = await trackOf({ requests: async () => [record("nous_msg:a", { pane: "pane:1", sentAt: "2026-12-21T11:00:00.000Z" })], plan: plan(40, { steps }),
      list: [report("pane:1", "10:30", "STARTED"), report("pane:9", "10:40", "PROGRESS", { planId: "clipboard:p", percent: 20 }), report("pane:1", "11:10", "HEARTBEAT"), report("pane:1", "11:20", "PROGRESS", { percent: 50 })] }, { planId: "clipboard:p" }, true);
    expect(track.history!.map((entry) => `${entry.pane} ${entry.status} ${entry.percent ?? "-"}`)).toEqual(["Pane 1 PROGRESS 50", "Pane 9 PROGRESS 20", "Pane 1 STARTED -"]);
    expect(track.plans).toEqual([{ id: "clipboard:p", title: "Plan P", steps }]);
  });
});
