import type { NousProgram } from "@space/contracts";
import { replyOverdue } from "./programs.js";
import type { NousTurnItem } from "./turn-items.js";

type Due = Pick<NousProgram, "id" | "parent" | "program" | "status" | "expectedReplyBy" | "reapply">;
const day = (value: string | null | undefined) => value ? value.slice(0, 10) : null;
export const reapplyDue = (program: Due, today: string) => Boolean(program.reapply?.needed && program.reapply.when && program.reapply.when.slice(0, 10) <= today);

/** The programs whose next step is due today: a reply date passed with no decision (14/11), or a re-apply date reached (30/11: 11 past, never pushed). */
export function programDueLine(programs: readonly Due[], now: number): { ids: string[]; line: string } | null {
  const today = new Date(now).toISOString().slice(0, 10);
  const overdue = programs.filter((program) => replyOverdue(program, now)), reapply = programs.filter((program) => reapplyDue(program, today));
  if (!overdue.length && !reapply.length) return null;
  const parts = [
    ...(overdue.length ? [`${overdue.length} program${overdue.length === 1 ? " is" : "s are"} past the date ${overdue.length === 1 ? "it was" : "they were"} to answer by, with no decision: `
      + `${overdue.map((program) => `${program.id} (${program.parent} › ${program.program}, by ${day(program.expectedReplyBy)})`).join(", ")}. Read each one's mail; `
      + "with no answer, send the follow-up its page or notes call for and write the new expectedReplyBy with space_programs upsert; with an answer, write its decision "
      + "and the mail as its source. A decision only with the mail or page that says it."] : []),
    ...(reapply.length ? [`${reapply.length} program${reapply.length === 1 ? " is" : "s are"} due to apply again: `
      + `${reapply.map((program) => `${program.id} (${program.parent} › ${program.program}, from ${day(program.reapply!.when)})`).join(", ")}. Apply again (a pane with the page), `
      + "or write a later reapply.when with its reason with space_programs upsert."] : [])
  ];
  return { ids: [...overdue, ...reapply].map((program) => program.id), line: parts.join(" ") };
}

/** Plan clipboard:ctLH0WLP19Wf B8: each import tick, a program step that fell due is pushed once that day (not every tick); a new due id pushes the whole line again. */
export function createProgramRound(deps: { notice: (owner: string, key: string, line: string, items: NousTurnItem[]) => Promise<void>; now?: () => number }) {
  const pushed = new Map<string, string>();
  return async (owner: string, programs: readonly Due[]) => {
    const now = deps.now?.() ?? Date.now(), today = new Date(now).toISOString().slice(0, 10);
    const due = programDueLine(programs, now);
    if (!due || due.ids.every((id) => pushed.get(`${owner}/${id}`) === today)) return;
    for (const id of due.ids) pushed.set(`${owner}/${id}`, today);
    // Stable 30/11 23:39-23:50Z: two turns moved none of 14 items and the one that answered was not held; `always`: words alone pass none.
    await deps.notice(owner, `program-due:${today}`, due.line, due.ids.map((id) => ({ key: `program:${id}`, kind: "PLAN", refs: [id], always: true,
      line: `Program ${id} is due: move it (space_programs upsert or add_mail naming it, or its step sent to a pane naming it).` })));
  };
}
