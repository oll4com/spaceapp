import type { TextClassify } from "../text-classifier.js";

// Φ3 (16), plan 3.2: what the newest inbound mail of a thread asks is the classifier's typed kind, never its words (until 22/12 the
// schedule, action, assessment and invite regexes of job-apply/mail-triage.ts). The operator cases they carried are in job-apply-mail-triage.test.ts.
export const THREAD_ASK_KINDS = ["JOB_INVITE", "ASKS", "NOTHING"] as const;
export type ThreadAskKind = (typeof THREAD_ASK_KINDS)[number];
const THREAD_ASK_QUESTION = "What does this mail ask of its reader? "
  + "JOB_INVITE: it invites them to a job test, assessment, challenge, take-home or interview, or to book a time for one. "
  + "ASKS: it asks them to schedule or confirm a call or meeting or give their availability (a rejection that offers a call counts), to send, write, reply or confirm "
  + "something, or to take, finish or retake a test or act on an expired or closed test link. "
  + "NOTHING: it asks nothing (receipts, rejections, a finished test, a promise to write later, an offer of help, surveys, newsletters).";

/** The ask of a mail's own words; unsure is NOTHING. Null with no classifier answer: the caller counts it as no ask, so the memory rules still guard the reply. */
export async function threadAskKind(text: string, classify?: TextClassify): Promise<ThreadAskKind | null> {
  const verdict = await classify?.({ question: THREAD_ASK_QUESTION, kinds: THREAD_ASK_KINDS, text: text.slice(0, 6000) });
  return verdict ? verdict.confidence >= 0.8 ? verdict.kind : "NOTHING" : null;
}
