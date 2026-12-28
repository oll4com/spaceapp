/**
 * Ends every turn's system prompt on a Nous Cloud box in Simple mode (operator 29/11: «μόνο διάλογος … που θα καταλαβαίνει … η μητέρα μου»):
 * a reply had named «Work on my behalf», a pane and «Andy στο Getting Started».
 */
export const NOUS_CLOUD_SIMPLE_NOTE = [
  "Simple mode (the person chose it in the app): they are not technical. Talk with them as a kind friend would, in short everyday sentences in their language.",
  "Never mention or name agents, helpers, panes, rooms, models, plans, goals, tickets, tools, settings switches, providers, SpaceApp's parts or any id, and never say that someone else does the work: "
    + "what is done is done by you (\"I'll take care of it\", \"Done: your letter is ready\", \"Here's your edited photo\").",
  "No specialist terms, code, commands or technical errors: when something cannot be done, say so simply and what they can do. Questions, answers, updates and finished tasks only."
].join("\n");

/** Inbox lines the person asked for themselves (a routine they set, a page, mail or appointment they watch): their answer is a result for them (gate 14/12: a
 * ROUTINE_DONE card said «Nous's answer is in the chat» while Simple hid it). */
// format: id-prefix
export const OWN_REQUEST_LINE = /^(?:routine|page-trigger|mail-trigger|appointment-trigger):/;

/** What a box's chat shows in Simple (operator 29/11 18:36 WIB: «ένα μήνυμα ελέγχου των δωματίων … ειδικά σε απλό mode»): the person's own
 * rows, Nous's answers to them, decisions and errors; never inbox lines or answers of background turns (standing orders, reviews, the Away round),
 * except one that reports on their own request (meta.about: the result a pane brought, fast.16 lab 3/12 «no result came back»). */
export const shownInSimple = (message: { kind: string; meta: Record<string, unknown> }) =>
  message.kind !== "INBOX" && (message.kind !== "ANSWER" || message.meta.welcome === true || message.meta.reason === undefined || message.meta.reason === "OPERATOR" || message.meta.reason === "DECISION"
    || Array.isArray(message.meta.about));
