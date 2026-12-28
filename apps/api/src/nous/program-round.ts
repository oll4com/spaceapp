import type { NousProgram } from "@space/contracts";
import type { NousRepository } from "@space/db";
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
      + "and the mail as its source. A decision only with the mail or page that says it."
      // Step log 16-18/12: 4, 7, then 14 due programs rode with other lines, got NOTHING_NEW three times and were given up each day.
      + (overdue.length > 1 ? " Too many to read here: send them all to one pane in one call that names each id." : "")] : []),
    ...(reapply.length ? [`${reapply.length} program${reapply.length === 1 ? " is" : "s are"} due to apply again: `
      + `${reapply.map((program) => `${program.id} (${program.parent} › ${program.program}, from ${day(program.reapply!.when)})`).join(", ")}. Apply again (a pane with the page), `
      + "or write a later reapply.when with its reason with space_programs upsert."] : [])
  ];
  return { ids: [...overdue, ...reapply].map((program) => program.id), line: parts.join(" ") };
}

/** Internal (the world leaves it out, wiring.ts): the ids pushed today, so an API restart does not push them again (stable 14/12: 22 restarts, 22 identical lines). */
export const PROGRAM_DUE_NOTE = "program-round:pushed";
type Notes = Pick<NousRepository, "listNotes" | "setNote" | "getNote">;
const readPushed = async (notes: Notes | undefined, owner: string): Promise<Record<string, string>> => {
  if (!notes) return {};
  try {
    const note = notes.getNote ? await notes.getNote(owner, PROGRAM_DUE_NOTE) : (await notes.listNotes(owner)).find((entry) => entry.key === PROGRAM_DUE_NOTE);
    const stored: unknown = JSON.parse(note?.text ?? "{}");
    return stored && typeof stored === "object" && !Array.isArray(stored) ? Object.fromEntries(Object.entries(stored).filter(([, day]) => typeof day === "string")) : {};
  } catch { return {}; }
};

/** Plan clipboard:ctLH0WLP19Wf B8: each import tick, a program step that fell due is pushed once that day (not every tick); a new due id pushes the whole line again. */
export function createProgramRound(deps: { notice: (owner: string, key: string, line: string, items: NousTurnItem[], alone: boolean) => Promise<void>; notes?: Notes; now?: () => number }) {
  const pushed = new Map<string, Promise<Record<string, string>>>();
  return async (owner: string, programs: readonly Due[]) => {
    const now = deps.now?.() ?? Date.now(), today = new Date(now).toISOString().slice(0, 10);
    const due = programDueLine(programs, now);
    if (!due) return;
    if (!pushed.has(owner)) pushed.set(owner, readPushed(deps.notes, owner));
    const told = await pushed.get(owner)!;
    if (due.ids.every((id) => told[id] === today)) return;
    for (const id of Object.keys(told)) if (told[id] !== today) delete told[id];
    for (const id of due.ids) told[id] = today;
    // Stable 30/11 23:39-23:50Z: two turns moved none of 14 items and the one that answered was not held; `always`: words alone pass none.
    await deps.notice(owner, `program-due:${today}`, due.line, due.ids.map((id) => ({ key: `program:${id}`, kind: "PLAN", refs: [id], always: true,
      line: `Program ${id} is due: move it (space_programs upsert or add_mail naming it, or its step sent to a pane naming it).` })),
      // Its own turn (the daily task review's `alone`, service.ts): mixed with other lines it was answered NOTHING_NEW (step log 18/12 00:10-00:14Z).
      true);
    await deps.notes?.setNote(owner, PROGRAM_DUE_NOTE, JSON.stringify(told));
  };
}
