import { describe, expect, it } from "vitest";
import { copilotPaneKept, copilotPanesWithWork } from "../src/nous/copilot-queue.js";

const panes = [{ id: "pane:job00001", mode: "JOB_APPLY" as const }, { id: "pane:mkt00001", mode: "MARKETING_COPILOT" as const }, { id: "pane:cli00001", mode: "TERMINAL" as const }];
const marketing = (paneIds: Array<string | null>) => ({ scheduledPosts: async () => paneIds.map((paneId) => ({ paneId })) });
const kept = async (copilots: Parameters<typeof copilotPanesWithWork>[2]) => [...(await copilotPanesWithWork("user:operator", panes, copilots))!];
const job = (queued: number) => ({ listApplications: async () => Array.from({ length: queued }, () => ({})) });

describe("Copilot panes with work queued (29/11: Job Copilot 68 closed as finished with 89 applications queued)", () => {
  it("keeps every Job Copilot pane while applications are queued, and every Marketing pane while a post is scheduled", async () => {
    expect(await kept({ marketing: marketing(["pane:mkt00001", null]), job: job(1) })).toEqual(["pane:job00001", "pane:mkt00001"]);
    expect(await kept({ marketing: marketing([]), job: job(0) })).toEqual([]);
    expect(await kept({ job: job(3) })).toEqual(["pane:job00001"]);
  });
  // 29/11 16:41 UTC: Marketing Copilot 93 closed as finished with 2 posts scheduled under the pane of a deleted room; any open Marketing pane publishes them.
  it("keeps the open Marketing pane for a post scheduled under a pane that is gone", async () => {
    expect(await kept({ marketing: marketing(["pane:gone0001"]) })).toEqual(["pane:mkt00001"]);
  });
  it("is null when a read failed (no copilot pane closes) and undefined with no copilot service", async () => {
    expect(await copilotPanesWithWork("user:operator", panes, { job: { listApplications: async () => { throw new Error("db down"); } } })).toBeNull();
    expect(await copilotPanesWithWork("user:operator", panes, {})).toBeUndefined();
  });

  it("4/12 Finn (kept open for scheduled posts, charged 7 h in Idle open panes): one reading of a kept copilot pane for Standing orders and the Score", () => {
    const [jobPane, mktPane, cliPane] = panes;
    expect([jobPane, mktPane, cliPane].map((pane) => copilotPaneKept(pane!, new Set(["pane:mkt00001", "pane:cli00001"])))).toEqual([false, true, false]);
    expect(panes.map((pane) => copilotPaneKept(pane, null))).toEqual([true, true, false]);
    expect(panes.map((pane) => copilotPaneKept(pane, undefined))).toEqual([false, false, false]);
  });
});
