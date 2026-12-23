import { useCallback, useEffect, useMemo, useState } from "react";
import { addEdge, Background, Controls, Handle, Position, ReactFlow, useEdgesState, useNodesState, type Edge, type Node, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/base.css";
import { CLI_PANE_TYPES, taskWorkflowSchema, type Pane, type Room, type TaskItem, type TaskRun, type TaskWorkflow, type TaskWorkflowNode } from "@space/contracts";
import { api } from "../../api.js";
import { formatUserTime } from "../date-time-settings/date-time-settings.js";
import { DockButton } from "../dock-kit/DockKit.js";
import { TASK_WORKFLOW_TEMPLATES } from "./task-workflow-templates.js";
import { startVisiblePoll } from "../../use-pane-polling.js";
import "./TaskWorkflowGraph.css";

type Kind = TaskWorkflowNode["kind"];
type StepNode = Node<{ step: TaskWorkflowNode; status: string | null }, "step">;

const KIND_LABELS: Record<Kind, string> = { TRIGGER: "Trigger", PANE_PROMPT: "Pane prompt", NOUS_PROMPT: "Nous prompt", APPROVAL: "Approval",
  NOTIFY: "Notify", MAIL: "Mail for review", WAIT: "Wait" };
const NEW_CONFIG: { [K in Kind]: Extract<TaskWorkflowNode, { kind: K }>["config"] } = {
  TRIGGER: {}, PANE_PROMPT: { prompt: "", paneId: null, roomId: null, runtime: null }, NOUS_PROMPT: { prompt: "" }, APPROVAL: { question: "" },
  NOTIFY: { channel: "TELEGRAM", text: "" }, MAIL: { account: "", to: [], subject: "", text: "" }, WAIT: { minutes: 10 }
};
const ACTIVE = new Set(["RUNNING", "WAITING", "AWAITING_APPROVAL"]);
const messageOf = (failure: unknown, fallback: string) => failure instanceof Error ? failure.message : fallback;

function summaryOf(step: TaskWorkflowNode): string {
  switch (step.kind) {
    case "TRIGGER": return "The task's schedule or webhook";
    case "PANE_PROMPT": case "NOUS_PROMPT": return step.config.prompt || "No prompt yet";
    case "APPROVAL": return step.config.question || "No question yet";
    case "NOTIFY": return step.config.channel === "NOUS" ? "Nous inbox" : "Telegram";
    case "MAIL": return step.config.to.join(", ") || "No recipient yet";
    case "WAIT": return `${step.config.minutes} min`;
  }
}

function StepCard({ data }: NodeProps<StepNode>) {
  const { step, status } = data;
  return (
    <div className={`task-flow-node${status ? ` is-${status.toLowerCase().replace("_", "-")}` : ""}`} title={status ? `Last run: ${status}` : undefined}>
      {step.kind !== "TRIGGER" ? <Handle type="target" position={Position.Left} /> : null}
      <span className="task-flow-kind">{KIND_LABELS[step.kind]}{status ? ` · ${status.replace("_", " ").toLowerCase()}` : ""}</span>
      <span className="task-flow-title">{step.label || step.id}</span>
      <span className="task-flow-meta">{summaryOf(step)}</span>
      <Handle type="source" position={Position.Right} />
    </div>
  );
}
const NODE_TYPES = { step: StepCard };

const toNodes = (workflow: TaskWorkflow): StepNode[] => workflow.nodes.map(({ position, ...step }, index) =>
  ({ id: step.id, type: "step", position: position ?? { x: index * 280, y: 0 }, deletable: step.kind !== "TRIGGER", data: { step, status: null } }));
const toEdges = (workflow: TaskWorkflow): Edge[] => workflow.edges.map((edge) => ({ id: `${edge.from}>${edge.to}`, source: edge.from, target: edge.to }));
const EMPTY: TaskWorkflow = { nodes: [{ id: "trigger", kind: "TRIGGER", config: {} }], edges: [] };

/** A task's workflow graph (plan clipboard:coWUp-NOwDb6 step 6): steps, links, per-step settings, Run now / Run step, and its run history; lazy-loaded. */
export default function TaskWorkflowGraph({ item, onSaved, onOpenTrace }: { item: TaskItem; onSaved(item: TaskItem): void; onOpenTrace(): void }) {
  const [nodes, setNodes, onNodesChange] = useNodesState<StepNode>(toNodes(item.workflow ?? EMPTY));
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(toEdges(item.workflow ?? EMPTY));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [runs, setRuns] = useState<TaskRun[] | null>(null);
  const [runsError, setRunsError] = useState<string | null>(null);
  const [openRunId, setOpenRunId] = useState<string | null>(null);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [panes, setPanes] = useState<Pane[]>([]);

  const draft = useMemo(() => ({ nodes: nodes.map((node) => ({ ...node.data.step, position: node.position })),
    edges: edges.map((edge) => ({ from: edge.source, to: edge.target })) }), [nodes, edges]);
  const parsed = taskWorkflowSchema.safeParse(draft);
  const problems = parsed.success ? [] : parsed.error.issues.map((issue) => {
    const step = typeof issue.path[1] === "number" && issue.path[0] === "nodes" ? draft.nodes[issue.path[1]]?.id : null;
    return step ? `${step}: ${issue.message}` : issue.message;
  });
  const selected = nodes.find((node) => node.id === selectedId)?.data.step ?? null;
  const lastStatus = useMemo(() => new Map((runs?.[0]?.steps ?? []).map((step) => [step.stepId, step.status])), [runs]);
  const shown = useMemo(() => nodes.map((node) => ({ ...node, data: { ...node.data, status: lastStatus.get(node.id) ?? null } })), [nodes, lastStatus]);

  const loadRuns = useCallback(async () => {
    try { setRuns((await api.taskRuns({ taskId: item.id })).runs); setRunsError(null); } catch (failure) { setRunsError(messageOf(failure, "The run history could not be loaded.")); }
  }, [item.id]);
  useEffect(() => { void loadRuns(); }, [loadRuns]);
  const running = runs?.some((run) => ACTIVE.has(run.status)) ?? false;
  useEffect(() => {
    if (!running) return;
    return startVisiblePoll(() => void loadRuns(), 10_000);
  }, [running, loadRuns]);
  useEffect(() => { void api.rooms({ all: true }).then((page) => setRooms(page.data.filter((room) => room.kind !== "AGENT_PROOF")), () => undefined); }, []);
  const paneRoom = selected?.kind === "PANE_PROMPT" ? selected.config.roomId : null;
  useEffect(() => {
    if (!paneRoom) { setPanes([]); return; }
    let live = true;
    void api.panes(paneRoom).then((list) => { if (live) setPanes(list.data.filter((pane) => pane.mode === "TERMINAL" && !pane.isClosed)); }, () => undefined);
    return () => { live = false; };
  }, [paneRoom]);

  function update(id: string, change: (step: TaskWorkflowNode) => TaskWorkflowNode) {
    setNodes((current) => current.map((node) => node.id === id ? { ...node, data: { ...node.data, step: change(node.data.step) } } : node));
    setDirty(true);
  }
  const setConfig = (patch: Record<string, unknown>) => selected && update(selected.id, (step) => ({ ...step, config: { ...step.config, ...patch } }) as TaskWorkflowNode);
  function add(kind: Exclude<Kind, "TRIGGER">) {
    const base = kind.toLowerCase().replace("_", "-");
    let index = 1;
    while (nodes.some((node) => node.id === `${base}-${index}`)) index += 1;
    const id = `${base}-${index}`;
    const last = nodes.at(-1)?.position ?? { x: 0, y: 0 };
    setNodes((current) => [...current, { id, type: "step", position: { x: last.x + 280, y: last.y }, data: { step: { id, kind, config: structuredClone(NEW_CONFIG[kind]) } as TaskWorkflowNode, status: null } }]);
    setSelectedId(id);
    setDirty(true);
  }
  async function act(work: () => Promise<string>) {
    setBusy(true);
    try { setMessage(await work()); } catch (failure) { setMessage(messageOf(failure, "That did not work.")); } finally { setBusy(false); }
  }
  const save = () => act(async () => {
    const saved = await api.setTaskWorkflow(item.id, parsed.success ? parsed.data : null);
    setDirty(false);
    onSaved(saved);
    return "Workflow saved.";
  });
  const runNow = () => act(async () => { await api.runTask(item.id); await loadRuns(); return "Started: the next steps begin within a minute."; });
  const runStep = (id: string) => act(async () => { await api.runTaskStep(item.id, id); await loadRuns(); return `Step ${id} started with the last input it had.`; });
  const clear = () => act(async () => { onSaved(await api.setTaskWorkflow(item.id, null)); setNodes(toNodes(EMPTY)); setEdges([]); setDirty(false); return "Workflow removed: the task runs as one step again."; });

  return (
    <div className="task-flow" role="group" aria-label={`Workflow of ${item.title}`}>
      <div className="task-flow-palette" role="toolbar" aria-label="Add a step">
        {nodes.length === 1 ? (
          <select className="dock-kit-select" aria-label="Start from a template" value="" onChange={(event) => {
            const template = TASK_WORKFLOW_TEMPLATES.find((entry) => entry.id === event.currentTarget.value);
            if (!template) return;
            setNodes(toNodes(template.workflow));
            setEdges(toEdges(template.workflow));
            setSelectedId(null);
            setDirty(true);
          }}>
            <option value="">Start from a template</option>
            {TASK_WORKFLOW_TEMPLATES.map((template) => <option key={template.id} value={template.id}>{template.label}</option>)}
          </select>
        ) : null}
        {(Object.keys(KIND_LABELS) as Kind[]).filter((kind): kind is Exclude<Kind, "TRIGGER"> => kind !== "TRIGGER").map((kind) => (
          <DockButton key={kind} onClick={() => add(kind)}>+ {KIND_LABELS[kind]}</DockButton>
        ))}
      </div>
      <div className="task-flow-canvas">
        <ReactFlow nodes={shown} edges={edges} nodeTypes={NODE_TYPES} fitView proOptions={{ hideAttribution: false }}
          onNodesChange={(changes) => { onNodesChange(changes); if (changes.toArray().some((change) => change.type === "position" || change.type === "remove")) setDirty(true); }}
          onEdgesChange={(changes) => { onEdgesChange(changes); if (changes.toArray().some((change) => change.type === "remove")) setDirty(true); }}
          onConnect={(connection) => { setEdges((current) => addEdge({ ...connection, id: `${connection.source}>${connection.target}` }, current)); setDirty(true); }}
          onSelectionChange={({ nodes: picked }) => setSelectedId(picked[0]?.id ?? null)}>
          <Background />
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
      <p className="task-flow-hint">Drag from a step's right edge to the next step to link them; select a step or link and press Delete to remove it.</p>
      {selected ? (
        <div className="task-flow-settings" aria-label={`Settings of step ${selected.id}`}>
          <strong>{KIND_LABELS[selected.kind]} · {selected.id}</strong>
          <input className="dock-kit-field" aria-label="Step name" placeholder="Name (optional)" maxLength={80} value={selected.label ?? ""}
            onChange={(event) => update(selected.id, (step) => ({ ...step, label: event.currentTarget.value || undefined }))} />
          {selected.kind === "PANE_PROMPT" ? <>
            <select className="dock-kit-select" aria-label="Room" value={selected.config.roomId ?? ""} onChange={(event) => setConfig({ roomId: event.currentTarget.value || null, paneId: null })}>
              <option value="">Choose a room</option>
              {rooms.map((room) => <option key={room.id} value={room.id}>{room.name}</option>)}
            </select>
            <select className="dock-kit-select" aria-label="Pane" value={selected.config.paneId ?? ""} onChange={(event) => setConfig({ paneId: event.currentTarget.value || null })}>
              <option value="">A new pane for each run</option>
              {panes.map((pane) => <option key={pane.id} value={pane.id}>{pane.paneName ?? pane.title}</option>)}
              {selected.config.paneId && !panes.some((pane) => pane.id === selected.config.paneId) ? <option value={selected.config.paneId}>{selected.config.paneId}</option> : null}
            </select>
            {selected.config.paneId ? null : (
              <select className="dock-kit-select" aria-label="CLI of the new pane" value={selected.config.runtime ?? "claude"} onChange={(event) => setConfig({ runtime: event.currentTarget.value })}>
                {CLI_PANE_TYPES.map((type) => <option key={type.typeId} value={type.typeId}>{type.shortLabel}</option>)}
              </select>
            )}
            <textarea className="dock-kit-field" aria-label="Prompt" placeholder="What the agent does; the previous step's output comes with it as data" rows={3}
              value={selected.config.prompt} onChange={(event) => setConfig({ prompt: event.currentTarget.value })} />
          </> : null}
          {selected.kind === "NOUS_PROMPT" ? <textarea className="dock-kit-field" aria-label="Prompt" placeholder="What Nous does" rows={3}
            value={selected.config.prompt} onChange={(event) => setConfig({ prompt: event.currentTarget.value })} /> : null}
          {selected.kind === "APPROVAL" ? <input className="dock-kit-field" aria-label="Question" placeholder="What you approve (Nous asks you)" maxLength={200}
            value={selected.config.question} onChange={(event) => setConfig({ question: event.currentTarget.value })} /> : null}
          {selected.kind === "NOTIFY" ? <>
            <select className="dock-kit-select" aria-label="Channel" value={selected.config.channel} onChange={(event) => setConfig({ channel: event.currentTarget.value })}>
              <option value="TELEGRAM">Telegram</option>
              <option value="NOUS">Nous inbox</option>
            </select>
            <textarea className="dock-kit-field" aria-label="Text" placeholder="Text before the previous step's output (optional)" rows={2}
              value={selected.config.text} onChange={(event) => setConfig({ text: event.currentTarget.value })} />
          </> : null}
          {selected.kind === "MAIL" ? <>
            <p className="task-flow-hint">Mail Copilot gets this as a draft to review: nothing is sent before you approve it there.</p>
            <input className="dock-kit-field" type="email" aria-label="From account" placeholder="Your mail account" value={selected.config.account}
              onChange={(event) => setConfig({ account: event.currentTarget.value })} />
            <input className="dock-kit-field" aria-label="To" placeholder="To (commas between addresses)" value={selected.config.to.join(", ")}
              onChange={(event) => setConfig({ to: event.currentTarget.value.split(",").map((part) => part.trim()).filter(Boolean) })} />
            <input className="dock-kit-field" aria-label="Subject" placeholder="Subject" value={selected.config.subject} onChange={(event) => setConfig({ subject: event.currentTarget.value })} />
            <textarea className="dock-kit-field" aria-label="Mail text" placeholder="Text before the previous step's output (optional)" rows={3}
              value={selected.config.text} onChange={(event) => setConfig({ text: event.currentTarget.value })} />
          </> : null}
          {selected.kind === "WAIT" ? <input className="dock-kit-field" type="number" min={1} aria-label="Minutes" value={selected.config.minutes}
            onChange={(event) => setConfig({ minutes: Number(event.currentTarget.value) })} /> : null}
          {selected.kind !== "TRIGGER" ? <DockButton disabled={busy || dirty || !item.workflow}
            title={dirty ? "Save the workflow first" : undefined} onClick={() => void runStep(selected.id)}>Run step</DockButton> : null}
        </div>
      ) : null}
      {problems.length ? <ul className="task-flow-problems" aria-label="Problems">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul> : null}
      <div className="task-flow-actions">
        <DockButton tone="primary" busy={busy} disabled={busy || !dirty || !parsed.success} onClick={() => void save()}>Save workflow</DockButton>
        <DockButton disabled={busy || dirty || !item.workflow || running} title={running ? "A run is still going" : undefined}
          onClick={() => void runNow()}>Run now</DockButton>
        {item.workflow ? <DockButton tone="danger" disabled={busy} onClick={() => void clear()}>Remove workflow</DockButton> : null}
        {message ? <span className="task-flow-message" role="status">{message}</span> : null}
      </div>
      <section className="task-flow-history" aria-label="Run history">
        <div className="task-flow-history-head"><strong>Run history</strong>
          <button type="button" className="task-flow-link" onClick={onOpenTrace}>Turn trace</button></div>
        {runsError ? <p className="task-flow-hint">{runsError}</p> : null}
        {runs && !runs.length ? <p className="task-flow-hint">No runs yet.</p> : null}
        {runs?.map((run) => (
          <div key={run.id} className="task-flow-run">
            <button type="button" className="task-flow-run-head" aria-expanded={openRunId === run.id} onClick={() => setOpenRunId(openRunId === run.id ? null : run.id)}>
              <span className={`task-flow-status is-${run.status.toLowerCase().replace("_", "-")}`}>{run.status.replace("_", " ").toLowerCase()}</span>
              <span>{formatUserTime(run.at)}</span><span className="task-flow-meta">{run.detail}</span>
            </button>
            {openRunId === run.id ? (
              <ol className="task-flow-steps">
                {run.steps.map((step) => (
                  <li key={step.id}>
                    <span className={`task-flow-status is-${step.status.toLowerCase().replace("_", "-")}`}>{step.status.replace("_", " ").toLowerCase()}</span>
                    <strong>{step.stepId}</strong> <span className="task-flow-meta">{step.detail}</span>
                    {step.output ? <pre className="task-flow-output">{step.output}</pre> : null}
                  </li>
                ))}
                {!run.steps.length ? <li className="task-flow-meta">No step ran.</li> : null}
              </ol>
            ) : null}
          </div>
        ))}
      </section>
    </div>
  );
}
