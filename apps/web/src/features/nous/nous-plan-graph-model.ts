import type { NousOverview } from "@space/contracts";

type PlanRow = NousOverview["plans"][number];

export interface PlanGraphNode { id: string; position: { x: number; y: number }; data: { title: string; progress: number; overdue: boolean; waitsOn: string | null } }
export interface PlanGraphEdge { id: string; source: string; target: string }

export const GRAPH_NODE_W = 240; const GRAPH_NODE_H = 84; const GRAPH_GAP_X = 72; const GRAPH_GAP_Y = 16;

/** Every open plan as a node: linked plans in one column per dependency level, the rest in a grid under them, an edge from each plan to the plans that depend on it. */
export function buildPlanGraph(plans: PlanRow[]): { nodes: PlanGraphNode[]; edges: PlanGraphEdge[] } {
  const ids = new Set(plans.map((plan) => plan.id));
  const edges = plans.flatMap((plan) => (plan.dependsOn ?? []).filter((dep) => ids.has(dep)).map((dep) => ({ id: `${dep}>${plan.id}`, source: dep, target: plan.id })));
  const linked = new Set(edges.flatMap((edge) => [edge.source, edge.target]));
  const rows: number[] = [];
  for (const plan of plans) if (linked.has(plan.id)) rows[plan.level ?? 0] = (rows[plan.level ?? 0] ?? 0) + 1;
  const looseTop = Math.max(0, ...rows.map((count) => count ?? 0));
  const looseCount = plans.length - linked.size;
  // Twice as wide as tall, like the canvas: one long column was shrunk until no title could be read.
  let looseCols = 1;
  while (looseCols * (GRAPH_NODE_W + GRAPH_GAP_X) < 2 * (looseTop + Math.ceil(looseCount / looseCols)) * (GRAPH_NODE_H + GRAPH_GAP_Y)) looseCols += 1;
  const next: number[] = [];
  let loose = 0;
  const nodes = plans.map((plan) => {
    const isLinked = linked.has(plan.id);
    const col = isLinked ? plan.level ?? 0 : loose % looseCols;
    const row = isLinked ? next[col] ?? 0 : looseTop + Math.floor(loose / looseCols);
    if (isLinked) next[col] = row + 1; else loose += 1;
    return {
      id: plan.id,
      position: { x: col * (GRAPH_NODE_W + GRAPH_GAP_X), y: row * (GRAPH_NODE_H + GRAPH_GAP_Y) },
      data: { title: plan.title, progress: plan.progress, overdue: plan.overdue === true, waitsOn: plan.hold && plan.hold.kind !== "PLAN" ? plan.hold.what : null }
    };
  });
  return { nodes, edges };
}
