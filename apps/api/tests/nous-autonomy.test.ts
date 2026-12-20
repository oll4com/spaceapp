import { describe, expect, it } from "vitest";
import { NOUS_CAPABILITY_APPROVALS } from "../src/nous/capabilities.js";
import { nousAutonomyAllowances, nousAutonomyRefusal } from "../src/nous/autonomy.js";
import { NOUS_CLOUD_BROWSER_TOOLS, NOUS_CLOUD_OPERATOR_TOOLS } from "../src/nous/nous-cloud-operator.js";

// Plan clipboard:lIJvTm_bz0ck step Ε13: the person's autonomy level holds what Nous does by itself, never what they asked for.
describe("Nous autonomy levels", () => {
  it("observe holds every change and ask, propose only changes, small and category nothing; a person's turn runs at every level", () => {
    expect(nousAutonomyRefusal("observe", "INBOX", "space_task_add")).toMatch(/Observe/);
    expect(nousAutonomyRefusal("observe", "GOAL", "space_ask_operator")).toMatch(/Observe/);
    expect(nousAutonomyRefusal("observe", "INBOX", "space_mail_search")).toBeNull();
    expect(nousAutonomyRefusal("propose", "INBOX", "space_mail_modify")).toMatch(/space_ask_operator/);
    expect(nousAutonomyRefusal("propose", "INBOX", "space_mail_compose")).toBeNull();
    expect(nousAutonomyRefusal("propose", "HELPER", "space_note")).toMatch(/Propose/);
    for (const reason of ["OPERATOR", "DECISION"]) expect(nousAutonomyRefusal("observe", reason, "space_task_add")).toBeNull();
    for (const level of [undefined, "small", "category"] as const) expect(nousAutonomyRefusal(level, "INBOX", "space_mail_modify")).toBeNull();
  });
  it("category alone turns on maySend; a patch without a level leaves it", () => {
    expect(nousAutonomyAllowances({ autonomy: "category" })).toEqual({ maySend: true });
    expect(nousAutonomyAllowances({ autonomy: "small" })).toEqual({ maySend: false });
    expect(nousAutonomyAllowances({ enabled: true })).toEqual({});
  });
  it("every box tool that changes something is classified, so Observe and Propose hold it", () => {
    // A new phone tool that writes must join NOUS_CAPABILITY_APPROVALS; one that only reads or answers joins this list.
    const reads = ["space_reply_now", "space_nous_outcome", "space_conversation", "space_world", "space_ubx_status", "space_tool_result", "space_notes", "space_memory_recall", "space_lessons",
      "space_shared_memory_read", "space_notify_operator", "space_open_requests", "space_read_pane", "space_room_status", "space_pane_reports", "space_plans", "space_plan_read",
      "space_goals", "space_tasks", "space_appointments", "space_alarms", "space_youtube_search", "space_files_list", "space_files_read", "space_nous_shared_files",
      "space_mail_search", "space_mail_read", "space_web_read", "space_notifications", "space_look", "space_browser_tabs"];
    const unclassified = [...NOUS_CLOUD_OPERATOR_TOOLS, ...NOUS_CLOUD_BROWSER_TOOLS].filter((tool) => !NOUS_CAPABILITY_APPROVALS[tool] || NOUS_CAPABILITY_APPROVALS[tool] === "none");
    expect(unclassified.filter((tool) => !reads.includes(tool))).toEqual([]);
  });
});
