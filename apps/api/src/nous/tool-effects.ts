import type { Effect } from "../effects.js";
import type { NousToolName } from "./tool-definitions.js";

const D: readonly Effect[] = ["DESTRUCTIVE"];
const SEND: readonly Effect[] = ["EXTERNAL_SEND"];
const ACCOUNT: readonly Effect[] = ["ACCOUNT_CHANGE"];

/**
 * Plan clipboard:eGnPLOrIPPAU Φ1.6: every Nous tool's effects, declared once by its type (a tool missing here fails to compile). space_execute's
 * own actions are classed by Space Control's registry (controlEffects); this is what the tool may do at most.
 */
export const NOUS_TOOL_EFFECTS = {
  space_shared_memory_read: [], space_shared_memory_propose: [], space_ubx_status: [], space_world: [], space_tool_result: [], space_conversation: [],
  space_notes: [], space_token_state: [], space_pace_cap_emergency: [], space_token_usage: [], space_read_pane: [], space_look: [], space_browser_tabs: [],
  space_browser_close_tab: D, space_browser_set_route: [], space_send_to_pane: [], space_clear_pane_draft: D, space_answer_pane: [], space_open_panes: [],
  space_stop_pane: D, space_restart_pane: D, space_close_pane: D, space_create_room: [], space_rename_room: [], space_room_status: [], space_inspect: [],
  space_execute: ["DESTRUCTIVE", "EXTERNAL_SEND", "ACCOUNT_CHANGE"], space_set_pane_model: [], space_plans: [], space_plans_reopen_all: [], space_goals: [],
  space_goal_update: [], space_plan_read: [], space_plan_update: [], space_plan_create: [], space_clipboard: [], space_clipboard_read: [], space_clipboard_note: [],
  space_tasks: [], space_task_add: [], space_task_update: [], space_appointments: [], space_appointment_add: [], space_alarms: [], space_alarm_add: [],
  space_alarm_update: D, space_youtube_search: [], space_skill_save: [], space_media_play: [], space_site_signin_get: [], space_site_signin_record: ACCOUNT,
  space_memory_recall: [], space_memory_save: [], space_withdraw_decision: [], space_record_operator_answer: [], space_settle_decision: [], space_notifications: [],
  space_resolve_notification: [], space_release: D, space_note: [], space_lessons: [], space_copilot_items: [], space_copilot_state: [], space_copilot_control: [],
  space_focus_pane: [], space_copilot_brief: [], space_copilot_answer: [], space_ask_operator: [], space_nous_outcome: [], space_open_requests: [],
  space_lane_report: [], space_lane_assign: [], space_reply_now: [], space_nous_progress: [], space_subagents: [], space_nous_mute_room: [],
  space_nous_unmute_room: [], space_nous_followup: [], space_notify_operator: [], space_request_done: [], space_nous_share_file: SEND, space_cli_update: [],
  space_transfer: ["EXTERNAL_SEND", "DESTRUCTIVE"], space_codex_reset_credits: ACCOUNT, space_instances: [], space_link_parity: [], space_link_lend: ACCOUNT,
  space_remote: SEND, space_remote_file: SEND, space_nous_shared_files: [], space_programs: [], space_social_read: [], space_contacts: [], space_marketing_stats: [],
  space_operator_update: [], space_pane_checked: [], space_pane_reports: [], space_pane_board: [], space_council_models: [], space_council_start: [],
  space_council_runs: [], space_council_run: [], space_council_answer: [], space_council_approve: [], space_council_clipboard_plan: [], space_files_list: [],
  space_files_read: [], space_files_write: D, space_agent_files_add: [], space_web_read: [], space_web_search: [], space_net_check: [], space_self_check: [],
  space_git: [], space_db_query: [], space_queue_status: [], space_nous_decisions: [], space_nous_turn_costs: [], space_design_request: [],
  space_design_request_status: [], space_mail_campaigns: [], space_mail_campaign_draft: [], space_mail_campaign_lab: [], space_mail_campaign_submit: SEND,
  space_mail_sender: ACCOUNT, space_mail_campaign_resume: SEND, space_mail_suppression_lift: ACCOUNT, space_video_request: [], space_video_request_status: [],
  space_live_history: [], space_mail_search: [], space_mail_read: [], space_mail_compose: SEND, space_mail_modify: D, space_mail_save_attachment: [],
  space_ops_services: [], space_ops_usage: [], space_ops_gateway: [], space_ops_nous_cloud: [], space_nous_away: [], space_vault_fill: ["PAYMENT", "PURCHASE"],
  space_vault_list: [], space_vault_save: ACCOUNT, space_vault_key_list: [], space_vault_key_save: ACCOUNT, space_nous_image_edit: []
} as const satisfies Record<NousToolName, readonly Effect[]>;
