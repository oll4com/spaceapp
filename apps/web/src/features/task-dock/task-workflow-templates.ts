import type { TaskWorkflow } from "@space/contracts";

const at = (index: number) => ({ x: index * 280, y: 0 });
const chain = (nodes: TaskWorkflow["nodes"]): TaskWorkflow =>
  ({ nodes: nodes.map((node, index) => ({ ...node, position: at(index) })), edges: nodes.slice(1).map((node, index) => ({ from: nodes[index]!.id, to: node.id })) });

/** Starting graphs (plan clipboard:coWUp-NOwDb6 step 6); the pane step's room and the mail's addresses are left for the operator to fill in. */
export const TASK_WORKFLOW_TEMPLATES: Array<{ id: string; label: string; workflow: TaskWorkflow }> = [
  { id: "morning-brief", label: "Morning brief", workflow: chain([
    { id: "trigger", kind: "TRIGGER", config: {} },
    { id: "news", kind: "PANE_PROMPT", label: "Headlines", config: { prompt: "Find 3 news headlines from today, each with a link to its source.", paneId: null, roomId: null, runtime: "opencode" } },
    { id: "tell", kind: "NOTIFY", label: "Send to me", config: { channel: "TELEGRAM", text: "Morning brief" } }]) },
  { id: "webhook-mail", label: "Webhook → agent → mail for review", workflow: chain([
    { id: "trigger", kind: "TRIGGER", config: {} },
    { id: "draft", kind: "PANE_PROMPT", label: "Draft a reply", config: { prompt: "Read the webhook body and draft a short, polite reply to its sender. Answer with the reply text only.", paneId: null, roomId: null, runtime: null } },
    { id: "mail", kind: "MAIL", label: "Mail for review", config: { account: "", to: [], subject: "Re: your message", text: "" } }]) },
  { id: "check-approve-notify", label: "Daily check → approve → notify", workflow: chain([
    { id: "trigger", kind: "TRIGGER", config: {} },
    { id: "check", kind: "PANE_PROMPT", label: "Daily check", config: { prompt: "Run the daily check and say in one line what needs doing, if anything.", paneId: null, roomId: null, runtime: null } },
    { id: "approve", kind: "APPROVAL", label: "Approve", config: { question: "Go ahead with what the daily check found?" } },
    { id: "tell", kind: "NOTIFY", label: "Tell Nous", config: { channel: "NOUS", text: "Approved daily check" } }]) }
];
