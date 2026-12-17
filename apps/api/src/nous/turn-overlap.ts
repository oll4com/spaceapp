import type { NousTurnAct } from "./turn-items.js";

/**
 * Operator 17/12 (02:51Z: an operator turn and an inbox turn beside it gave Kate opposite answers on one OVH draft, 10 s apart): Nous's turns
 * still run side by side (operator 21/10, 27/10), but a background or goal turn never acts on a pane or plan another live turn of the owner
 * already acted on. The operator's turn is never held (1/11: a hold on his promote ended the old one-turn-per-subject rule).
 */
export interface OverlapTurn { turnId: string; reason: string; acts: NousTurnAct[] }

const excerpt = (act: NousTurnAct) => {
  const text = [act.args.text, act.args.answer, act.args.summary].find((value): value is string => typeof value === "string" && value.trim().length > 0);
  if (!text) return "";
  const line = text.replace(/\s+/g, " ").trim();
  return ` («${line.length > 160 ? `${line.slice(0, 159)}…` : line}»)`;
};

/** The refusal for this call, or null: its subjects meet a done act of another live turn and this turn is not the operator's. */
export function otherTurnAct(self: OverlapTurn, live: OverlapTurn[], subjects: string[]): string | null {
  if (self.reason === "OPERATOR" || !subjects.length) return null;
  for (const other of live) {
    if (other.turnId === self.turnId) continue;
    const act = [...other.acts].reverse().find((entry) => entry.ok && entry.subjects.some((subject) => subjects.includes(subject)));
    if (!act) continue;
    const subject = act.subjects.find((entry) => subjects.includes(entry))!;
    return `Not done: your ${other.reason.toLowerCase()} turn ${other.turnId}, still running beside this one, already acted on ${subject} with ${act.name}${excerpt(act)}. `
      + "Leave it to that turn: do not repeat, answer again or contradict it here. If something is still needed once it ends, a later turn does it with what it did in view.";
  }
  return null;
}
