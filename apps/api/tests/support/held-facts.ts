import { expect } from "vitest";
import type { NousTurnFacts } from "@space/contracts";
import { nousScoreErrors } from "../../src/nous/score.js";

/**
 * Φ2 (4): a hold is a stored count, never a reading of the sample's words. Migration 0489 wrote the old samples tools.ts now holds as
 * `refused` + `heldErrors`; a call that runs today is stored the same way (service.ts, outcome.refused). The Score counts the held calls
 * as refused and names a cause only from the counted samples. `unsampled`: failed calls stored with no text (before slice 15), still charged.
 */
export function expectStoredHolds(tool: string, held: readonly string[], counted: readonly string[] = [], unsampled = 0) {
  const at = "2026-12-01T10:00:00.000Z";
  const fact = { turnId: "nous_turn:held", ownerUserId: "user:operator", reason: "OPERATOR", status: "DONE", startedAt: at, endedAt: at, planPoints: 0, outcomes: [],
    tools: { [tool]: { calls: held.length + counted.length + unsampled, failed: held.length + counted.length + unsampled, refused: held.length, errors: [...counted], heldErrors: [...held] } } } as unknown as NousTurnFacts;
  const [day] = nousScoreErrors({ now: Date.parse(at) + 3_600_000, timeZone: "UTC", facts: [fact], decisions: [], lessons: [] });
  expect({ failed: day?.failed, refused: day?.refused, cause: day?.causes?.[tool] }).toEqual({ failed: counted.length + unsampled, refused: held.length,
    cause: counted.length ? counted.at(-1)!.split("\n")[0]!.slice(0, 120) : undefined });
}
