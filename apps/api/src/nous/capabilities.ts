import type { FastifyInstance } from "fastify";
import type { NousCapability, NousCapabilityApproval, NousCard, NousCardKind } from "@space/contracts";
import { NOUS_CLOUD_BROWSER_TOOLS, NOUS_CLOUD_OPERATOR_TOOLS } from "./nous-cloud-operator.js";
import type { NousToolOutcome } from "./tool-deps.js";
import type { NousToolDefinition } from "./tools.js";

// The card each phone tool's answer shows (plan clipboard:lIJvTm_bz0ck step Β1); a tool not named here shows a result card.
export const NOUS_CAPABILITY_CARDS: Readonly<Record<string, NousCardKind>> = {
  space_plans: "list", space_goals: "list", space_tasks: "list", space_appointments: "list", space_alarms: "list", space_notes: "list",
  space_youtube_search: "list", space_mail_search: "list", space_files_list: "list", space_nous_shared_files: "list", space_notifications: "list",
  space_open_requests: "list", space_browser_tabs: "list",
  space_plan_read: "progress", space_room_status: "progress", space_read_pane: "progress", space_pane_reports: "progress", space_open_panes: "progress",
  space_ask_operator: "decision", space_mail_compose: "decision",
  space_focus_pane: "live", space_look: "live"
};

// Reads need nothing; the box still checks every call (nousControlRisk, decide signatures), this only tells the phone what to expect.
export const NOUS_CAPABILITY_APPROVALS: Readonly<Record<string, NousCapabilityApproval>> = {
  space_ask_operator: "decide", space_mail_compose: "decide",
  space_note: "act", space_memory_save: "act", space_nous_followup: "act", space_request_done: "act", space_open_panes: "act", space_send_to_pane: "act",
  space_answer_pane: "act", space_stop_pane: "act", space_close_pane: "act", space_plan_create: "act", space_plan_update: "act", space_goal_update: "act",
  space_task_add: "act", space_task_update: "act", space_appointment_add: "act", space_alarm_add: "act", space_alarm_update: "act", space_media_play: "act",
  space_files_write: "act", space_nous_share_file: "act", space_agent_files_add: "act", space_mail_modify: "act", space_mail_save_attachment: "act",
  space_nous_image_edit: "act", space_focus_pane: "act", space_browser_close_tab: "act", space_skill_save: "act"
};

/** The phone's tools as the box lists them to a Nous Cloud turn: the operator set, plus the browser set when this box runs a browser host. */
export function nousCapabilities(tools: NousToolDefinition[], browser: boolean): NousCapability[] {
  return tools
    .filter((tool) => NOUS_CLOUD_OPERATOR_TOOLS.has(tool.name) || (browser && NOUS_CLOUD_BROWSER_TOOLS.has(tool.name)))
    .map((tool) => ({ tool: tool.name, description: tool.description, card: NOUS_CAPABILITY_CARDS[tool.name] ?? "result", approval: NOUS_CAPABILITY_APPROVALS[tool.name] ?? "none" }));
}

/** A done phone tool that changed something or waits for a decision gets a card on the turn's ANSWER; reads stay in the answer text. */
export function nousTurnCard(name: string, args: Record<string, unknown>, outcome: NousToolOutcome): NousCard | null {
  // Live box 4/12 (nous_msg:26ca27e6): «άνοιξέ μου το example.invalid… να το δω» got only a screenshot; a look at a live page offers its live preview.
  if (name === "space_look" && outcome.ok && typeof outcome.meta?.paneId === "string") return { kind: "live", tool: name, title: outcome.display, paneId: outcome.meta.paneId, preview: true };
  const approval = NOUS_CAPABILITY_APPROVALS[name];
  if (!outcome.ok || !approval || approval === "none") return null;
  const kind = NOUS_CAPABILITY_CARDS[name] ?? "result";
  return { kind, tool: name, title: outcome.display, ...(kind === "live" && typeof args.pane === "string" ? { paneId: args.pane } : {}),
    ...(name === "space_skill_save" && typeof args.name === "string" ? { skill: args.name } : {}) };
}

/** Registered with the MCP route, which owns the same "what a Nous Cloud turn sees" list. */
export function registerNousCapabilitiesRoute(app: FastifyInstance, deps: { tools: () => Promise<NousToolDefinition[]>; browser: boolean; routeOptions: Record<string, unknown> }): void {
  app.get("/api/nous/capabilities", deps.routeOptions, async () => ({ capabilities: nousCapabilities(await deps.tools(), deps.browser) }));
}
