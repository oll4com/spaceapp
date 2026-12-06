import { useMemo } from "react";
import { Background, Controls, Handle, Position, ReactFlow, useNodesState, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import type { NousOverview } from "@space/contracts";
import { buildPlanGraph, type PlanGraphNode } from "./nous-plan-graph-model.js";

type PlanNode = Node<PlanGraphNode["data"], "plan">;

function PlanGraphCard({ data }: NodeProps<PlanNode>) {
  return (
    <div className={`nous-graph-node${data.overdue ? " is-overdue" : ""}`} title={data.title}>
      <Handle type="target" position={Position.Left} />
      <span className="nous-diagram-text">{data.title}</span>
      <span className="nous-diagram-meta">{data.progress}%{data.waitsOn ? ` · ${data.waitsOn}` : ""}</span>
      <span className="nous-progress" aria-hidden="true"><span style={{ width: `${data.progress}%` }} /></span>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

const NODE_TYPES = { plan: PlanGraphCard };

/** The draggable plan graph (React Flow, plan clipboard:uY7PO19Wt0Ke); lazy-loaded so its bundle stays off the room switch path. */
export default function NousPlanGraph({ plans, onOpen }: { plans: NousOverview["plans"]; onOpen(id: string): void }) {
  const graph = useMemo(() => buildPlanGraph(plans), [plans]);
  const [nodes, , onNodesChange] = useNodesState<PlanNode>(graph.nodes.map((node) => ({ ...node, type: "plan" as const })));
  return (
    <div className="nous-plan-graph" role="group" aria-label="Plan graph">
      <ReactFlow nodes={nodes} edges={graph.edges} nodeTypes={NODE_TYPES} onNodesChange={onNodesChange} nodesConnectable={false}
        onNodeDoubleClick={(_, node) => onOpen(node.id)} fitView proOptions={{ hideAttribution: false }}>
        <Background />
        <Controls showInteractive={false} />
      </ReactFlow>
      <p className="nous-muted">Drag a plan to move it; double-click a plan to open it.</p>
    </div>
  );
}
