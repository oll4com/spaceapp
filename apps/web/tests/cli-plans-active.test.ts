import type { ClipboardItem } from "@space/contracts";
import { expect, it } from "vitest";
import { resolveActivePlan } from "../src/features/terminal-pane/CliPlansMenu.js";
import { isGenericTaskTitle } from "../src/features/task-titles/TaskTitleDetails.js";

it("guesses a plan from a task title, never from a title that only names the CLI", () => {
  const plan = { id: "clipboard:plan0001", title: "Codex limits dashboard", steps: [] } as unknown as ClipboardItem;
  expect(resolveActivePlan([plan], { id: "pane:a", title: "Codex limits dashboard" } as never)?.basis).toBe("guess");
  for (const title of ["Codex", "Codex CLI", "CLI 2", "Terminal"]) expect(resolveActivePlan([plan], { id: "pane:a", title } as never)).toBeNull();
});

it("reads a title as generic only when it is a pane or session name, with or without its number", () => {
  for (const title of ["", "Chat", "mail copilot 3", "Engineer Copilot 2", "CLI 12", "New session"]) expect(isGenericTaskTitle(title)).toBe(true);
  for (const title of ["Chat history export", "Review 2 invoices", "Video codec bug"]) expect(isGenericTaskTitle(title)).toBe(false);
});
