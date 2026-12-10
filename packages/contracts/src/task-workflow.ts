import { z } from "zod";

/**
 * Task workflows (plan clipboard:coWUp-NOwDb6 step 6): a task may carry a graph that starts at its one TRIGGER (the task's own schedule or
 * webhook) and goes through pane or Nous prompts, approvals, notices, mail handed to Mail Copilot for review, and waits. A step runs once
 * all the steps before it succeeded and gets their output as data. A task with no workflow is a one-step task as before.
 */
export const TASK_WORKFLOW_NODE_KINDS = ["TRIGGER", "PANE_PROMPT", "NOUS_PROMPT", "APPROVAL", "NOTIFY", "MAIL", "WAIT"] as const;
export type TaskWorkflowNodeKind = (typeof TASK_WORKFLOW_NODE_KINDS)[number];

const ref = z.string().min(8).max(128).regex(/^[a-zA-Z0-9._:-]+$/); // idSchema's shape (schemas.ts imports this file)
const nodeId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
// As a task objective (taskObjectiveMaxCharacters).
const text = (min: number) => z.string().trim().min(min).max(10_000);
const email = z.string().trim().toLowerCase().email().max(320);
const position = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
const node = <K extends TaskWorkflowNodeKind, C extends z.ZodTypeAny>(kind: K, config: C) =>
  z.object({ id: nodeId, kind: z.literal(kind), label: z.string().trim().max(80).optional(), config, position: position.optional() }).strict();

export const taskWorkflowNodeSchema = z.discriminatedUnion("kind", [
  node("TRIGGER", z.object({}).strict().default({})),
  // A pane of the owner's rooms, or a new pane of `runtime` (a Space Control pane type, "claude" when unset) opened in `roomId` for each run.
  node("PANE_PROMPT", z.object({ prompt: text(1), paneId: ref.nullable().default(null), roomId: ref.nullable().default(null),
    runtime: z.string().regex(/^[a-z][a-z0-9_-]{1,40}$/).nullable().default(null) }).strict()
    .refine((config) => config.paneId !== null || config.roomId !== null, "A pane step needs a pane, or a room to open a new pane in.")),
  node("NOUS_PROMPT", z.object({ prompt: text(1) }).strict()),
  node("APPROVAL", z.object({ question: z.string().trim().min(1).max(200) }).strict()),
  // NOUS: a line in Nous's inbox; TELEGRAM: a Space notification that also goes to the owner's Telegram.
  node("NOTIFY", z.object({ channel: z.enum(["NOUS", "TELEGRAM"]).default("TELEGRAM"), text: text(0).default("") }).strict()),
  // Only ever a review request in Mail Copilot (space_mail_review_request's path): nothing is sent before the operator approves it there.
  node("MAIL", z.object({ account: email, to: z.array(email).min(1), subject: z.string().trim().min(1).max(300), text: text(0).default("") }).strict()),
  node("WAIT", z.object({ minutes: z.number().int().min(1) }).strict())
]);
export const taskWorkflowEdgeSchema = z.object({ from: nodeId, to: nodeId }).strict();

/** Why a graph is not a workflow: one TRIGGER, no cycle, every step reachable from the TRIGGER, edges between known steps. */
export function taskWorkflowProblems(workflow: { nodes: Array<{ id: string; kind: string }>; edges: Array<{ from: string; to: string }> }): string[] {
  const problems: string[] = [];
  const ids = new Set<string>();
  for (const { id } of workflow.nodes) if (ids.has(id)) problems.push(`Step id ${id} is used twice.`); else ids.add(id);
  const triggers = workflow.nodes.filter((item) => item.kind === "TRIGGER");
  if (triggers.length !== 1) problems.push(`A workflow has exactly one trigger (this one has ${triggers.length}).`);
  for (const edge of workflow.edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) problems.push(`The link ${edge.from} → ${edge.to} names a step that does not exist.`);
    else if (edge.from === edge.to) problems.push(`Step ${edge.from} links to itself.`);
    else if (triggers.some((item) => item.id === edge.to)) problems.push(`Nothing links into the trigger (${edge.from} → ${edge.to}).`);
  }
  if (problems.length) return problems;
  if (taskWorkflowOrder(workflow).length < workflow.nodes.length) return ["The workflow has a cycle: a step leads back to itself."];
  const reached = new Set([triggers[0]!.id]);
  for (const id of taskWorkflowOrder(workflow)) if (reached.has(id)) for (const edge of workflow.edges) if (edge.from === id) reached.add(edge.to);
  const orphans = workflow.nodes.filter((item) => !reached.has(item.id)).map((item) => item.id);
  return orphans.length ? [`Not reached from the trigger: ${orphans.join(", ")}.`] : [];
}

/** Step ids in run order (Kahn's order, ties in node order); a step on a cycle is left out. */
export function taskWorkflowOrder(workflow: { nodes: Array<{ id: string }>; edges: Array<{ from: string; to: string }> }): string[] {
  const waiting = new Map(workflow.nodes.map((item) => [item.id, workflow.edges.filter((edge) => edge.to === item.id).length]));
  const order: string[] = [];
  for (let ready = workflow.nodes.filter((item) => waiting.get(item.id) === 0).map((item) => item.id); ready.length;) {
    const id = ready.shift()!;
    order.push(id);
    for (const edge of workflow.edges) if (edge.from === id && waiting.set(edge.to, waiting.get(edge.to)! - 1).get(edge.to) === 0) ready.push(edge.to);
  }
  return order;
}

/** The steps whose output a step gets. */
export const taskWorkflowInputs = (workflow: { edges: Array<{ from: string; to: string }> }, id: string) =>
  workflow.edges.filter((edge) => edge.to === id).map((edge) => edge.from);

export const taskWorkflowSchema = z.object({ nodes: z.array(taskWorkflowNodeSchema).min(1), edges: z.array(taskWorkflowEdgeSchema) }).strict()
  .superRefine((workflow, context) => { for (const message of taskWorkflowProblems(workflow)) context.addIssue({ code: z.ZodIssueCode.custom, message }); });
export type TaskWorkflow = z.infer<typeof taskWorkflowSchema>;
export type TaskWorkflowNode = z.infer<typeof taskWorkflowNodeSchema>;
