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

  it("never gives a project's answer to another project whose text names it (23/12: 6 answers went to the wrong project)", () => {
    const blocked = { ...waiting("engproj:other"), kind: "BLOCKED", detail: "Its areas are held by engproj:running" };
    const asks = { ...question("engevt:other1", "engproj:other"), title: "Wait for engproj:running to deploy, or go on?" };
    for (const others of [[blocked], [asks], [blocked, asks]]) {
      expect(match(others, "engproj:running")).toEqual({ matches: [], stale: [], nonQuestion: null });
      expect(match(others, "engproj:running to deploy")).toEqual({ matches: [], stale: ["engproj:running"], nonQuestion: null });
    }
    expect(match([asks], "engproj:running as in engproj:other")).toMatchObject({ matches: [], stale: ["engproj:running"] });
  });

  it("lists both questions of a bare project id that has two, and no other project's", () => {
    const two = [question("engevt:one", "engproj:two"), question("engevt:two", "engproj:two"), { ...question("engevt:other1", "engproj:other"), title: "After engproj:two?" }];
    expect(match(two, "engproj:two")).toEqual({ matches: ["engevt:one", "engevt:two"], stale: [], nonQuestion: null });
  });
});
