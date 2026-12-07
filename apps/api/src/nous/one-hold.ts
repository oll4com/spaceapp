import type { NousToolOutcome } from "./tool-deps.js";

// Daily Nous errors 30/11 (7 d: 122 asks, 9 cards held by lessons, then held again by a rule on the retry): every hold-once goes back as one.
export const oneHold = (...holds: Array<NousToolOutcome | null>): NousToolOutcome | null => {
  const found = holds.filter((held): held is NousToolOutcome => held !== null);
  return found.length ? { ...found[0]!, display: found.map((held) => held.display).join("; "), result: found.map((held) => held.result).join("\n\n") } : null;
};
