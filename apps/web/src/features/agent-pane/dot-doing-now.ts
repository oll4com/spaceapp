import type { CodexThreadItem } from "@space/contracts";

/** Tool-id prefix → what the user reads while it runs; the first match wins. Labels are keys of the Greek dictionary. */
const byToolId: ReadonlyArray<readonly [string, string]> = [
  ["mail.", "Working on your mail"], ["nous.space_mail_", "Working on your mail"],
  ["calendar.", "Looking at your calendar"], ["nous.space_appointment", "Looking at your calendar"],
  ["browser.", "Using the browser"], ["computer.browser", "Using the browser"], ["nous.space_browser_", "Using the browser"],
  ["nous.space_web_", "Searching the web"], ["nous.space_youtube_", "Searching the web"],
  ["dot_memory.", "Checking what I remember"], ["nous.space_memory_", "Checking what I remember"],
  ["tasks.", "Looking at tasks and plans"], ["schedule.", "Looking at tasks and plans"], ["goal.", "Looking at tasks and plans"],
  ["nous.space_task", "Looking at tasks and plans"], ["nous.space_plan", "Looking at tasks and plans"],
  ["design.", "Creating a design"], ["video.", "Creating a video"],
  ["", "Using SpaceApp"]
];
const byToolName: Readonly<Record<string, string>> = {
  exec_command: "Running a command", write_stdin: "Running a command", apply_patch: "Editing files",
  space_search_tools: "Finding the right tool", space_describe_tool: "Finding the right tool"
};

/** What the Dot does now, from the last tool it called this turn; null before the first one. */
export function dotDoingNow(steps: readonly CodexThreadItem[]): string | null {
  const call = steps.findLast((step) => step.kind === "tool_call");
  if (!call?.toolName) return null;
  if (call.toolName !== "space_call_tool") return byToolName[call.toolName] ?? null;
  let toolId: unknown;
  try { toolId = (JSON.parse(call.content) as { toolId?: unknown } | null)?.toolId; } catch { /* the call is still being written */ }
  return typeof toolId === "string" ? byToolId.find(([prefix]) => toolId.startsWith(prefix))![1] : "Using SpaceApp";
}
