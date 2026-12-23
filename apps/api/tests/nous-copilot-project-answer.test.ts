import { describe, expect, it } from "vitest";
import { matchCopilotQuestion } from "../src/nous/copilot-questions.js";

const question = (id: string, projectId: string) => ({ copilot: "ENGINEER", kind: "QUESTION", id, paneId: "pane:w", title: "Ship it anyway, or fix and review again?", detail: `project ${projectId}`, projectId });
const waiting = (id: string) => ({ copilot: "ENGINEER", kind: "NEEDS_DECISION", id, paneId: "pane:w", title: "Its title", detail: "Its worker pane waits" });
const match = (items: Array<ReturnType<typeof question> | ReturnType<typeof waiting>>, text: string) => {
  const { matches, stale, nonQuestion } = matchCopilotQuestion(items, "ENGINEER", text);
  return { matches: matches.map((item) => item.id), stale, nonQuestion: nonQuestion?.id ?? null };
};

describe("a copilot answer that names the Engineer project (stable step log 22/12: 12 refusals)", () => {
  const items = [question("engevt:M_iGULa7Q3q1", "engproj:Wxgxv1ArZyZS"), waiting("engproj:Wxgxv1ArZyZS"), question("engevt:mfjkCEBCCZVi", "engproj:A2TCu7GYgwz1")];

  it("answers the project's one open question", () => {
    expect(match(items, "engproj:Wxgxv1ArZyZS ticket q-20261222-113848-3c7f: ship anyway?")).toMatchObject({ matches: ["engevt:M_iGULa7Q3q1"], stale: [] });
    expect(match(items, "engproj:A2TCu7GYgwz1")).toMatchObject({ matches: ["engevt:mfjkCEBCCZVi"], stale: [] });
    expect(match(items, "engevt:M_iGULa7Q3q1 (engproj:A2TCu7GYgwz1)")).toMatchObject({ matches: ["engevt:M_iGULa7Q3q1"] });
  });

  it("still refuses a closed question id, a project with two open questions and a project that asks nothing", () => {
    expect(match(items, "engevt:Gone01 of engproj:Wxgxv1ArZyZS")).toMatchObject({ matches: [], stale: ["engevt:Gone01"] });
    expect(match([...items, question("engevt:second", "engproj:Wxgxv1ArZyZS")], "engproj:Wxgxv1ArZyZS ship?")).toMatchObject({ matches: [], stale: ["engproj:Wxgxv1ArZyZS"] });
    expect(match([...items, waiting("engproj:quiet")], "engproj:quiet as in engproj:A2TCu7GYgwz1")).toMatchObject({ matches: [], stale: ["engproj:quiet"] });
  });

  it("keeps a bare id of a project that waits on its worker's own path", () => {
    expect(match(items, "engproj:Wxgxv1ArZyZS")).toMatchObject({ matches: [], nonQuestion: "engproj:Wxgxv1ArZyZS" });
  });
});
