import { paneCountsSchema } from "@space/contracts";
import type { NousToolOutcome } from "./tool-deps.js";

/** A refused CLI type must not cancel another type's open; each goes through the whole tool path once. */
export async function openPaneTypes<T extends { panes: Array<{ type: string; count: number }> }>(
  args: T, run: (args: T) => Promise<NousToolOutcome>
): Promise<NousToolOutcome | null> {
  const counts: Record<string, number> = {};
  for (const { type, count } of args.panes) counts[type] = (counts[type] ?? 0) + count;
  const entries = Object.entries(counts);
  // Preserve Space Control's whole-request count validation before any side effect.
  if (entries.length < 2 || !paneCountsSchema.safeParse(counts).success) return null;
  const results: Array<{ type: string; count: number; outcome: NousToolOutcome }> = [];
  for (const [type, count] of entries) results.push({ type, count, outcome: await run({ ...args, panes: [{ type, count }] }) });
  const ok = results.every(({ outcome }) => outcome.ok);
  const someOpened = results.some(({ outcome }) => outcome.ok);
  const localGemini = results.some(({ type, outcome }) => type === "gemini" && !outcome.ok && /No Google account with available quota\/tokens/.test(outcome.result));
  return {
    ok,
    ...(!someOpened && results.every(({ outcome }) => outcome.refused) ? { refused: true } : {}),
    display: ok ? "Pane types opened" : someOpened ? "Pane batch partly completed" : "Pane batch not completed",
    result: results.map(({ type, count, outcome }) => `${type} ×${count}: ${outcome.ok ? "succeeded" : "not completed"} — ${outcome.result}`).join("\n")
      + (localGemini ? "\nGateway pool advice does not establish local Gemini CLI account availability. Its account/quota check still applies; no route or account was changed." : "")
      + (!ok ? "\nDo not repeat successful opens. Read the room before retrying only the types that did not complete." : "")
  };
}
