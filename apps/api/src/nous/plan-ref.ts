// Daily Nous errors 8/12 (engproj:tlGIKxlGtRw_): how a plan id Nous wrote finds its plan, and what an id that is no plan is.
import type { ClipboardItem } from "@space/contracts";
import { editDistance } from "./tool-guards.js";
import { clipText } from "./tool-definitions.js";
import { closestId } from "./closest-id.js";

/** A unique start of a plan id (6+ characters, as goal ids), else an id up to two characters off (8+), is the one open plan it fits. */
export async function planByRef(id: string, openPlans: () => Promise<ClipboardItem[]>): Promise<ClipboardItem | null> {
  const bare = id.replace(/^clipboard:/i, "");
  const open = bare.length < 6 ? [] : await openPlans();
  const starts = open.filter((plan) => plan.id.replace(/^clipboard:/, "").startsWith(bare));
  const near = starts.length ? starts : bare.length < 8 ? [] : open.filter((plan) => editDistance(plan.id.replace(/^clipboard:/, ""), bare) <= 2);
  return near.length === 1 ? near[0]! : null;
}

/** "No plan clipboard:1c084e1f" was a Needs-you card's id: an id that is no plan says what it is and which tool reads it. */
// 14/12 07:26Z: "No plan clipboard:9Spu7v5ChOXV" was the Engineer project engproj:9Spu7v5ChOXV, so it names those too.
// Slice 25 (17/12 09:22Z ×3): space_plan_read holds an id this names (the answer names the tool that reads it); an id it does not name still fails.
export function idKindNote(id: string, cards: Array<{ id: string; title: string }>, tasks: Array<{ id: string; title: string }>,
  projects: Array<{ id: string; title: string; status: string; planId?: string | null }> = []): string {
  // format: id-prefix
  const bare = id.replace(/^(?:clipboard|engproj):/i, "");
  if (bare.length < 6) return "";
  const card = cards.find((item) => item.id.replace(/^notification:/, "").startsWith(bare));
  const task = card ? null : tasks.find((item) => item.id.replace(/^task:/, "").startsWith(bare));
  const project = card || task ? null : projects.find((item) => item.id.replace(/^engproj:/, "").startsWith(bare));
  return card ? `It is the notification ${card.id} ("${clipText(card.title, 80)}"): read it with space_notifications; its plan, if any, is in its target. `
    : task ? `It is the task ${task.id} ("${clipText(task.title, 80)}"): read it with space_tasks, change it with space_task_update. `
      : project ? `It is the Engineer Copilot project ${project.id} ("${clipText(project.title, 80)}", ${project.status}): follow it with space_copilot_items${project.planId ? `; its plan is ${project.planId}` : ", it has no plan"}. ` : "";
}

/** A closed plan one slip off is named in the error, not read: planByRef fits only open plans, since writes go through it too. */
export async function nearPlan(id: string, allPlans: () => Promise<ClipboardItem[]>): Promise<ClipboardItem | null> {
  const plans = await allPlans().catch(() => [] as ClipboardItem[]);
  const near = closestId(id, plans.map((plan) => plan.id));
  return plans.find((plan) => plan.id === near) ?? null;
}

export const noPlanNote = (id: string, kind: string, near?: ClipboardItem | null) => `No plan ${id}. ${near ? `Did you mean ${near.id} ("${clipText(near.title ?? "", 80)}", ${near.executionStatus})? ` : ""}${kind}Find a plan with space_plans or space_clipboard (q: words of its title) and use the id it lists.`;

/** Step log 3-6/12: {plan, note} was refused "Nothing to update" 5 times; a note without a step goes on the step under way (IN_PROGRESS, else the first open one). */
export function planNoteStep(steps: Array<{ order: number; status: string }>, notes: string): { step: number; notes: string } | undefined {
  const open = [...steps].sort((left, right) => left.order - right.order).filter((step) => step.status !== "COMPLETED" && step.status !== "FAILED");
  const at = open.find((step) => step.status === "IN_PROGRESS") ?? open[0];
  return at ? { step: at.order, notes } : undefined;
}
