import { needsYouBriefGaps, type SpaceNotification } from "@space/contracts";
import { browserPhrase, groupCards, startNowQuestion } from "../../../../scripts/lib/space-needs-you-audit.mjs";

/** Plan clipboard:wPbwNNNHg2q7 stage 5: whether the stage-1 audit or the brief would count a raised card's question as one Space writes itself. */
export function fixedQuestion(card: unknown) {
  const raised = card as Pick<SpaceNotification, "source" | "kind" | "title" | "body" | "payload">;
  const [audited] = groupCards([{ at: "2026-12-12T00:00:00.000Z", event: "CARD_RAISED", record: { id: "notification:fixed", status: "OPEN", ...raised } }]);
  return { startNow: startNowQuestion(audited), phrase: browserPhrase(audited), gap: needsYouBriefGaps(raised).includes("FIXED_QUESTION") };
}
export const NOT_FIXED = { startNow: false, phrase: null, gap: false };
