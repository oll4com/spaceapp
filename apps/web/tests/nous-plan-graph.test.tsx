import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NousOverview } from "@space/contracts";
import { NousPlanMap } from "../src/features/nous/NousPlanMap.js";
import { buildPlanGraph } from "../src/features/nous/nous-plan-graph-model.js";

afterEach(cleanup);
vi.mock("../src/features/nous/NousPlanGraph.js", () => ({
  default: ({ plans }: { plans: NousOverview["plans"] }) => <div role="group" aria-label="Plan graph">{plans.length} plans</div>
}));
type Plan = NousOverview["plans"][number];
const plan = (id: string, patch: Partial<Plan> = {}): Plan =>
  ({ id, title: id, progress: 10, status: "PLANNED", room: null, pane: null, nextStep: null, level: 0, dependsOn: [], dueAt: null, overdue: false, hold: null, ...patch });

describe("the draggable plan graph (React Flow, plan clipboard:uY7PO19Wt0Ke)", () => {
  it("places every open plan by dependency level and links each plan to its dependents, skipping unknown plans", () => {
    const { nodes, edges } = buildPlanGraph([
      plan("a", { hold: { kind: "OPERATOR", what: "Sign in", until: null, source: "PANE" } }),
      plan("b", { level: 1, dependsOn: ["a", "gone"], hold: { kind: "PLAN", what: "a", until: null, source: "DEPENDENCY" } }),
      plan("c")
    ]);
    expect(nodes.map((node) => [node.id, node.position])).toEqual([["a", { x: 0, y: 0 }], ["b", { x: 312, y: 0 }], ["c", { x: 0, y: 100 }]]);
    expect(nodes.map((node) => node.data.waitsOn)).toEqual(["Sign in", null, null]);
    expect(edges).toEqual([{ id: "a>b", source: "a", target: "b" }]);
  });

  it("lays plans without links in a grid as wide as the canvas, not in one long column (operator 24/12)", () => {
    const { nodes } = buildPlanGraph(["a", "b", "c", "d", "e", "f", "g", "h"].map((id) => plan(id)));
    expect(new Set(nodes.map((node) => node.position.x)).size).toBe(3);
    expect(new Set(nodes.map((node) => node.position.y)).size).toBe(3);
    expect(new Set(nodes.map((node) => `${node.position.x},${node.position.y}`)).size).toBe(8);
  });

  it("loads the graph lazily from the Graph view and keeps List and Diagram", async () => {
    const overview = { plans: [plan("a"), plan("b")], needsHands: [], trains: "", planMap: null, planHolds: { holds: [], unblockFirst: [], dates: [] } } as NousOverview;
    render(<NousPlanMap onOpen={() => undefined} overview={overview} />);
    expect(screen.getByRole("button", { name: "Diagram" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Graph" }));
    expect((await screen.findByRole("group", { name: "Plan graph" })).textContent).toBe("2 plans");
    fireEvent.click(screen.getByRole("button", { name: "List" }));
    expect(screen.queryByRole("group", { name: "Plan graph" })).toBeNull();
  });
});
