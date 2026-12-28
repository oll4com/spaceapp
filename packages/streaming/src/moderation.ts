export type ModerationDecision = "ALLOW" | "REVIEW" | "WARN" | "TIMEOUT_5M" | "TIMEOUT_30M";
export type ModerationVerdict = "ABUSE" | "SEVERE" | "AMBIGUOUS" | "SAFE";

export interface ModerationInput {
  previousStrikes: number;
  /** What the classifier read in the message; null when none could answer, and then nothing is judged. */
  verdict: ModerationVerdict | null;
}

export interface ModerationResult {
  decision: ModerationDecision;
  reason: "SEVERE_ABUSE" | "REPEATED_ABUSE" | "ABUSE" | "AMBIGUOUS" | "NONE";
  strike: boolean;
  durationSeconds: number | null;
}

/** The verdict is advisory; final action and duration are always server policy. */
export function decideStreamingModeration(input: ModerationInput): ModerationResult {
  if (input.verdict === "SEVERE") return { decision: "TIMEOUT_30M", reason: "SEVERE_ABUSE", strike: true, durationSeconds: 1800 };
  if (input.verdict === "AMBIGUOUS") return { decision: "REVIEW", reason: "AMBIGUOUS", strike: false, durationSeconds: null };
  if (input.verdict === "ABUSE") {
    if (input.previousStrikes >= 2) return { decision: "TIMEOUT_30M", reason: "REPEATED_ABUSE", strike: true, durationSeconds: 1800 };
    if (input.previousStrikes >= 1) return { decision: "TIMEOUT_5M", reason: "REPEATED_ABUSE", strike: true, durationSeconds: 300 };
    return { decision: "WARN", reason: "ABUSE", strike: true, durationSeconds: null };
  }
  return { decision: "ALLOW", reason: "NONE", strike: false, durationSeconds: null };
}
