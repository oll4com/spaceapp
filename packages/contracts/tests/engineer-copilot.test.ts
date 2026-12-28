// Engineer Copilot contracts (plan clipboard:Gi_zzOto4H1X S2): pane metadata defaults (parallel limit 10, no cap above: operator 5/12
// nous_msg:b777c810), lead/worker roles, the submit shape and dedupe key, area overlap and the lease pick that skips held areas.
import { describe, expect, it } from "vitest";
import {
  createPaneInputSchema, ENGINEER_STATUS_MOVES, engineerAreasOverlap, engineerCheckSchema, engineerCopilotPaneMetadataSchema, engineerDedupeKey, engineerPickNext, engineerProjectSubmitSchema, engineerSameOrder, isEngineerTab,
  engineerReviewOutcome, engineerReviewVerdictSchema, paneModeSchema, resolveEngineerCopilotPaneMetadata, type EngineerReviewEntry
} from "../src/index.js";

describe("Engineer Copilot contracts", () => {
  it("defaults a lead to ten parallel projects and accepts any higher limit", () => {
    expect(paneModeSchema.parse("ENGINEER_COPILOT")).toBe("ENGINEER_COPILOT");
    expect(resolveEngineerCopilotPaneMetadata(null)).toEqual({ version: 1, role: "LEAD", projectId: null, settings: { paused: false, parallelLimit: 10 } });
    expect(engineerCopilotPaneMetadataSchema.parse({ version: 1, settings: { parallelLimit: 40 } }).settings.parallelLimit).toBe(40);
    expect(() => engineerCopilotPaneMetadataSchema.parse({ version: 1, settings: { parallelLimit: 0 } })).toThrow();
  });

  it("ties a worker to exactly one project and a lead to none", () => {
    expect(engineerCopilotPaneMetadataSchema.parse({ version: 1, role: "WORKER", projectId: "engproj:abcdef12" })).toMatchObject({ role: "WORKER" });
    expect(() => engineerCopilotPaneMetadataSchema.parse({ version: 1, role: "WORKER" })).toThrow();
    expect(() => engineerCopilotPaneMetadataSchema.parse({ version: 1, role: "LEAD", projectId: "engproj:abcdef12" })).toThrow();
  });

  it("23/12: a worker is a tab, and no request can create a hidden one", () => {
    const mark = engineerCopilotPaneMetadataSchema.parse({ version: 1, role: "WORKER", projectId: "engproj:abcdef12" });
    expect([isEngineerTab({ engineerCopilotMetadata: mark }), isEngineerTab({ engineerCopilotMetadata: null })]).toEqual([true, false]);
    const asked = createPaneInputSchema.safeParse({ roomId: "room:abcdef12", title: "Hidden", mode: "TERMINAL", engineerCopilotMetadata: mark });
    expect(asked.data ?? {}).not.toHaveProperty("engineerCopilotMetadata");
  });

  it("23/12: a triage check names its proof, and one key, source or plan makes two projects the same order", () => {
    expect(engineerCheckSchema.parse({ outcome: "NEW", evidence: "Not on dev." })).toEqual({ outcome: "NEW", evidence: "Not on dev.", compared: [] });
    expect(() => engineerCheckSchema.parse({ outcome: "NEW", evidence: "" })).toThrow();
    expect(() => engineerCheckSchema.parse({ outcome: "DUPLICATE_OF", evidence: "Same." })).toThrow();
    const one = { id: "engproj:one00001", dedupeKey: "a", sourceRef: null, planId: null };
    expect(engineerSameOrder(one, { ...one, id: "engproj:two00001", dedupeKey: "b" })).toBe(false);
    expect(engineerSameOrder({ ...one, planId: "clipboard:p" }, { ...one, id: "engproj:two00001", dedupeKey: "b", planId: "clipboard:p" })).toBe(true);
    expect(engineerSameOrder(one, one)).toBe(false);
  });

  it("validates a submit and derives the dedupe key", () => {
    const base = engineerProjectSubmitSchema.parse({ kind: "FIX", title: "  Queue   Timeout ", brief: "b", source: "QUEUE" });
    expect(base).toMatchObject({ priority: 2, areas: [], sourceRef: null, dedupeKey: null, planId: null });
    expect(engineerDedupeKey(base)).toBe("title:queue timeout");
    expect(engineerDedupeKey({ ...base, sourceRef: "q-20261205-1" })).toBe("queue:q-20261205-1");
    expect(engineerDedupeKey({ ...base, sourceRef: "q-1", dedupeKey: "goal:e803a663:2026-12-05" })).toBe("goal:e803a663:2026-12-05");
    expect(() => engineerProjectSubmitSchema.parse({ ...base, areas: ["/opt/spaceapp/apps"] })).toThrow();
    expect(() => engineerProjectSubmitSchema.parse({ ...base, areas: ["apps/../secrets/**"] })).toThrow();
    expect(() => engineerProjectSubmitSchema.parse({ ...base, priority: 4 })).toThrow();
  });

  it("decides area overlap conservatively", () => {
    expect(engineerAreasOverlap("apps/api/src/nous/**", "apps/api/src/nous/tools.ts")).toBe(true);
    expect(engineerAreasOverlap("apps/api/src/**", "apps/api/src/nous/**")).toBe(true);
    expect(engineerAreasOverlap("apps/api/src", "apps/api/src/nous/**")).toBe(true);
    expect(engineerAreasOverlap("apps/api/src/a.ts", "apps/api/src/a.ts")).toBe(true);
    expect(engineerAreasOverlap("apps/api", "apps/api/src/a.ts")).toBe(true);
    expect(engineerAreasOverlap("*.md", "docs/plans/x.md")).toBe(true);
    expect(engineerAreasOverlap("apps/api/src/a.ts", "apps/api/src/ab.ts")).toBe(false);
    expect(engineerAreasOverlap("apps/web/**", "apps/api/**")).toBe(false);
    expect(engineerAreasOverlap("apps/api/src/area-1/**", "apps/api/src/area-10/**")).toBe(false);
  });

  it("picks the next READY project by priority and age, skipping held areas", () => {
    const at = (minute: number) => `2026-12-05T10:${String(minute).padStart(2, "0")}:00.000Z`;
    const projects = [
      { id: "engproj:running01", status: "RUNNING" as const, priority: 2, areas: ["apps/web/**"], createdAt: at(0), model: null },
      { id: "engproj:blocked01", status: "READY" as const, priority: 0, areas: ["apps/web/src/App.tsx"], createdAt: at(1), model: null },
      { id: "engproj:older0001", status: "READY" as const, priority: 2, areas: ["packages/db/**"], createdAt: at(2), model: null },
      { id: "engproj:newer0001", status: "READY" as const, priority: 2, areas: [], createdAt: at(3), model: null }
    ];
    expect(engineerPickNext(projects)?.id).toBe("engproj:older0001");
    expect(engineerPickNext(projects.filter((project) => project.id !== "engproj:running01"))?.id).toBe("engproj:blocked01");
    expect(engineerPickNext([projects[0]!])).toBeNull();
    const astra = { ...projects[2]!, id: "engproj:astra0001", priority: 0, model: "gpt-6-astra" };
    expect(engineerPickNext([...projects, astra], "claude:opus")?.id).toBe("engproj:older0001");
    expect(engineerPickNext([...projects, astra], "gpt-6-astra")?.id).toBe("engproj:astra0001");
    expect(engineerPickNext([{ ...astra, model: "claude-opus-5-5" }], "gpt-6-astra")?.id).toBe("engproj:astra0001");
  });

  it("never moves out of a closed status", () => {
    expect(ENGINEER_STATUS_MOVES.DONE).toEqual([]);
    expect(ENGINEER_STATUS_MOVES.CANCELLED).toEqual([]);
    expect(ENGINEER_STATUS_MOVES.QUEUED).not.toContain("RUNNING");
  });

  it("ships only on a unanimous low-risk panel of all three families and never substitutes a missing one", () => {
    const low = { win: "MEDIUM", shippingRisk: "LOW", complexityWorthIt: true, findings: [] } as const;
    const entry = (family: EngineerReviewEntry["family"], verdict: EngineerReviewEntry["verdict"]): EngineerReviewEntry => ({ family, model: family.toLowerCase(), verdict, failure: verdict ? null : "error" });
    expect(engineerReviewOutcome([entry("CLAUDE", low), entry("CODEX", low), entry("GEMINI", low)])).toBe("SHIP");
    expect(engineerReviewOutcome([entry("CLAUDE", low), entry("CODEX", { ...low, shippingRisk: "MEDIUM" }), entry("GEMINI", low)])).toBe("HOLD");
    expect(engineerReviewOutcome([entry("CLAUDE", low), entry("CODEX", { ...low, complexityWorthIt: false }), entry("GEMINI", low)])).toBe("HOLD");
    // A family out of tokens never blocks: the families that answered decide, and none answering is MISSING.
    expect(engineerReviewOutcome([entry("CLAUDE", low), entry("CODEX", low), entry("GEMINI", null)])).toBe("SHIP");
    expect(engineerReviewOutcome([entry("CLAUDE", null), entry("CODEX", { ...low, shippingRisk: "HIGH" }), entry("GEMINI", null)])).toBe("HOLD");
    expect(engineerReviewOutcome([entry("CLAUDE", null), entry("CODEX", null), entry("GEMINI", null)])).toBe("MISSING");
    expect(engineerReviewOutcome([])).toBe("MISSING");
    expect(engineerReviewVerdictSchema.safeParse({ ...low, shippingRisk: "NONE" }).success).toBe(false);
  });
});
