import type { NousOverview } from "@space/contracts";

type PlanRow = NousOverview["plans"][number];

export interface PlanGraphNode { id: string; position: { x: number; y: number }; data: { title: string; progress: number; overdue: boolean; waitsOn: string | null } }
export interface PlanGraphEdge { id: string; source: string; target: string }

export const GRAPH_NODE_W = 240; const GRAPH_NODE_H = 84; const GRAPH_GAP_X = 72; const GRAPH_GAP_Y = 16;

/** Every open plan as a node, one column per dependency level, an edge from each plan to the plans that depend on it. */
export function buildPlanGraph(plans: PlanRow[]): { nodes: PlanGraphNode[]; edges: PlanGraphEdge[] } {
  const ids = new Set(plans.map((plan) => plan.id));
  const rows: number[] = [];
  const nodes = plans.map((plan) => {
    const col = plan.level ?? 0;
    const row = rows[col] ?? 0;
    rows[col] = row + 1;
    return {
      id: plan.id,
      position: { x: col * (GRAPH_NODE_W + GRAPH_GAP_X), y: row * (GRAPH_NODE_H + GRAPH_GAP_Y) },
      data: { title: plan.title, progress: plan.progress, overdue: plan.overdue === true, waitsOn: plan.hold && plan.hold.kind !== "PLAN" ? plan.hold.what : null }
    };
  });
  const edges = plans.flatMap((plan) => (plan.dependsOn ?? []).filter((dep) => ids.has(dep)).map((dep) => ({ id: `${dep}>${plan.id}`, source: dep, target: plan.id })));
  return { nodes, edges };
}
