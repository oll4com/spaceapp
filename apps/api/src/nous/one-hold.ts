import type { NousToolOutcome } from "./tool-deps.js";

// Daily Nous errors 30/11 (7 d: 122 asks, 9 cards held by lessons, then held again by a rule on the retry): both holds go back as one.
export const oneHold = (lesson: NousToolOutcome | null, against: NousToolOutcome | null): NousToolOutcome | null => lesson && against
  ? { ...lesson, display: `${lesson.display}; ${against.display}`, result: `${lesson.result}\n\n${against.result}` } : lesson ?? against;
