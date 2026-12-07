import type { NousTurnItem } from "./turn-items.js";

/**
 * Operator 2/12 (nous_msg:bf44f2bdb8b842409c413cd0, STACKIT thread 1a232183470b41f1): a program decline that offered a call with their ISV
 * experts was archived as "a rejection, no answer", written REJECTED with "the operator decides" in nextAction and reported as "call offered",
 * and nobody acted on it for 18 hours. A next step someone offers, or one left to the operator, is work: the mail copilot, the programs
 * registry and pane reports read it with this one test.
 */
// Offered TO someone, not "offers" as goods (a marketing pane's "166 stores with live offers"); "a call with", not "an API call to".
const OFFERED_STEP = new RegExp([
  String.raw`\b(?:offer(?:s|ed|ing)?|propos(?:es|ed|ing)|invit(?:es|ed|ing))\s+(?:you|us|the operator|spaceapp|a|an)\b`,
  String.raw`\b(?:calls?|meetings?|partnerships?|intros?|demos?)\s+(?:(?:was|were|is|are|been)\s+)?offered\b`,
  String.raw`\b(?:a|an|quick|short|brief|intro(?:ductory)?|discovery|follow-up|partnership)\s+(?:call|meeting|chat)\s+with\b`,
  String.raw`\bfeedback\s+(?:call|chat|session|meeting)\b`,
  String.raw`\b(?:schedule|book|set up|arrange|hop on|jump on)\s+(?:a\s+)?(?:quick\s+|short\s+)?(?:time|call|meeting|chat)\b`,
  String.raw`\bpartnership\b|\b(?:an|other) alternatives?\b|\balternative (?:programs?|options?|offers?|plans?|routes?)\b|\bcontact person\b|\breach out to\b`,
  String.raw`\b(?:the )?operator (?:decides|chooses|picks)\b|\bup to the operator\b|\bfor the operator to decide\b`,
  "προσφ[έε]ρ|(?:μας|σας) προτε[ίι]ν|προτε[ίι]νουν|κλ[ήη]σ[ηε] με|ραντεβο[ύυ]|συνεργασ[ίι]|εναλλακτικ|αποφασ[ίι]ζει ο"
].join("|"), "iu");

/** The sentence of `text` that names an offered next step or one left to the operator, or null. */
export function offeredStep(text: string | null | undefined): string | null {
  if (!text) return null;
  return text.split(/(?<=[.!?;])\s+|\n+/).map((sentence) => sentence.trim()).find((sentence) => OFFERED_STEP.test(sentence))?.slice(0, 300) ?? null;
}

/** A pane report naming an offered step: its WAIT item (it holds the turn until Nous takes the offer up or asks the operator), else null. */
export function reportOfferItem(report: { summary: string; needs?: string | null; at: string }, paneId: string, paneName: string): NousTurnItem | null {
  const offer = offeredStep(`${report.summary}\n${report.needs ?? ""}`);
  return offer ? { key: `report-offer:${paneId}:${report.at}`, kind: "WAIT", pane: paneId, paneName, always: true,
    line: `${paneName} reported an offered step: "${offer}". Take it up or ask the operator (space_ask_operator), naming pane ${paneId}.` } : null;
}
