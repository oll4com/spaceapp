import type { DotActionRisk, DotNousTool } from "@space/contracts";
import { nousToolLabel, type NousToolDefinition, type NousToolName } from "./tool-definitions.js";

/**
 * Nous's tools for an administrator's Dot (operator 22/12: the Dot can do what Nous can). The calls go through Nous's own `execute`, so every
 * guard of a tool holds here too. A tool in none of these lists waits for the owner's approval, so a new one is never run unseen.
 */
const set = (...names: NousToolName[]): ReadonlySet<string> => new Set(names);

/** Never the Dot's. */
const NOT_FOR_DOTS = set(
  // Nous's own turn, cards, helpers and working notes.
  "space_nous_outcome", "space_reply_now", "space_lane_report", "space_lane_assign", "space_subagents", "space_ask_operator", "space_withdraw_decision",
  "space_settle_decision", "space_record_operator_answer", "space_request_done", "space_open_requests", "space_notify_operator", "space_operator_update",
  "space_pane_checked", "space_nous_followup", "space_nous_away", "space_nous_mute_room", "space_nous_unmute_room", "space_nous_progress", "space_note",
  "space_skill_save", "space_lessons", "space_shared_memory_propose", "space_goal_update",
  // Their answer is an image or a player on a Nous message, which a Dot's text result cannot carry.
  "space_look", "space_nous_image_edit", "space_media_play",
  // The Dot has its own, with its own approval: space.inspect, space.execute, design.request, video.request.
  "space_inspect", "space_execute", "space_design_request", "space_video_request",
  // Releases are never available to Native agents.
  "space_release",
  // The secret is in the arguments, and an approval keeps the arguments.
  "space_vault_save", "space_vault_key_save"
);

/** Free reads. Vault and sign-in records, raw SQL and requests to a linked SpaceApp are in neither list: a mail or page the Dot reads could steer them. */
const READS = set(
  "space_world", "space_read_pane", "space_room_status", "space_pane_board", "space_pane_reports", "space_browser_tabs", "space_tool_result", "space_conversation",
  "space_notes", "space_shared_memory_read", "space_memory_recall", "space_live_history", "space_plans", "space_plan_read", "space_goals", "space_clipboard",
  "space_clipboard_read", "space_tasks", "space_appointments", "space_alarms", "space_notifications",
  "space_copilot_items", "space_copilot_state", "space_council_models", "space_council_runs", "space_council_run", "space_files_list",
  "space_files_read", "space_nous_shared_files", "space_mail_search", "space_mail_read", "space_mail_campaigns", "space_contacts", "space_marketing_stats",
  "space_social_read", "space_ubx_status", "space_design_request_status", "space_video_request_status", "space_youtube_search", "space_web_read",
  "space_web_search", "space_net_check", "space_self_check", "space_git", "space_queue_status", "space_nous_decisions",
  "space_nous_turn_costs", "space_token_state", "space_token_usage", "space_codex_reset_credits", "space_instances", "space_ops_services", "space_ops_usage",
  "space_ops_gateway", "space_ops_nous_cloud"
);

/** These run without the owner's tap (not the task tools: a due task is typed into a pane, nor a Council plan: it runs a paid model): none deletes, sends or changes an account (guard, with its three harmless exceptions: dot-tools-gateway.test.ts). */
const WRITES = set(
  "space_focus_pane", "space_create_room", "space_rename_room", "space_open_panes", "space_plan_create",
  "space_plan_update", "space_clipboard_note", "space_appointment_add", "space_alarm_add",
  "space_resolve_notification", "space_nous_share_file", "space_mail_compose", "space_mail_campaign_draft",
  "space_mail_campaign_lab"
);

/** One tool, several effects: the risk of each value of one argument; another value waits for the owner. */
type ArgumentRisks = { key: string; risks: Record<string, DotActionRisk> };
const BY_ARGUMENT: Partial<Record<string, ArgumentRisks>> = {
  space_programs: { key: "action", risks: { list: "READ", read: "READ", runway: "READ", upsert: "WRITE", add_mail: "WRITE" } },
  // label and move ask: Gmail takes TRASH and SPAM as labels.
  space_mail_modify: { key: "action", risks: { archive: "WRITE", unarchive: "WRITE", star: "WRITE", unstar: "WRITE", read: "WRITE", unread: "WRITE",
    unlabel: "WRITE", not_spam: "WRITE", untrash: "WRITE" } },
  space_files_write: { key: "mode", risks: { write: "WRITE", append: "WRITE" } },
  space_pace_cap_emergency: { key: "action", risks: { status: "READ" } }
} satisfies Partial<Record<NousToolName, ArgumentRisks>>;

export function dotNousToolRisk(tool: string, args: Record<string, unknown>): DotActionRisk {
  if (READS.has(tool)) return "READ";
  if (WRITES.has(tool)) return "WRITE";
  const split = BY_ARGUMENT[tool];
  const value = split ? args[split.key] : undefined;
  return split && typeof value === "string" && Object.hasOwn(split.risks, value) ? split.risks[value]! : "SENSITIVE";
}

/** The catalog has one risk per tool, so the description says which values always ask. */
function asksUnless(tool: string): string {
  const split = BY_ARGUMENT[tool];
  return split ? ` In a Dot any ${split.key} other than ${Object.keys(split.risks).join(" or ")} always waits for the user's approval.` : "";
}

export const dotNousTools = (definitions: readonly NousToolDefinition[]): DotNousTool[] => definitions.filter(({ name }) => !NOT_FOR_DOTS.has(name))
  .map(({ name, description, inputSchema }) => ({ name, inputSchema, description: description + asksUnless(name), risk: READS.has(name) ? "READ" : WRITES.has(name) || BY_ARGUMENT[name] ? "WRITE" : "DESTRUCTIVE" }));

/** What the owner reads before they approve: what it does, then every argument. */
export function describeDotNousCall(tool: string, args: Record<string, unknown>): string {
  return [nousToolLabel(tool, args), ...Object.entries(args).map(([key, value]) => `${key}: ${typeof value === "string" ? value : JSON.stringify(value)}`)].join("\n");
}
