import { nousAnswerIntent, withHoldCode, type ClipboardItem, type NousDecision, type NousDecisionAction, type NousMessage, type SpaceNotification } from "@space/contracts";
import { SpaceConflictError } from "@space/runtime";
import { cardStems, foldText, titleWords } from "./pane-notices.js";
export { resetAskHold } from "./failed-signin-reset-ask.js";

/** c596bec3: an affirmative option approves the pane instruction even when the option omits its deletion step. */
export function predictedPaneText(answer: string, action: NousDecision["action"] | undefined): string | undefined {
  return action?.type === "PANE_TEXT" && nousAnswerIntent(answer) === "APPROVE" ? action.text : undefined;
}

// Daily Nous errors 29/11 (nous_msg:35d48a26 «Η έκδοση 0.1.13 δεν έχει όλες τις διορθώσεις που ζήτησα!!!»): decision 18b02cd5 asked to publish
// Nous Cloud 0.1.13 (alarm fix only) while plan clipboard:_7WsIxNDC_c2 (the a–h fixes) was open, and the card never said they were not in it.
const PUBLISH = /\b(?:publish\w*|releas\w*|ship(?:ping)?|roll(?:ing)? ?out)\b|(?<!\p{L})(?:δημοσιευ|δημοσιοποι|κυκλοφορ)/u;
const VERSION = /(?<![\w.])v?\d+\.\d+\.\d+(?![\w.])/;
const LEAVES_OUT = /\b(?:not (?:yet )?(?:in|included|part of)|leaves? out|left out|next (?:version|release|build)|still open|comes? (?:in|with))\b|(?<!\p{L})(?:δεν (?:περιλαμβαν|περιεχ|εχει|μπαιν|ειναι μεσα)|μενουν|επομεν\p{L}* εκδοσ|ερχ\p{L}* (?:στην|με την))/u;

/** A card asking to publish a version while an open plan on the same product has open steps, and the card names neither the plan nor what it leaves out. */
export async function releaseLeavesOutHold(card: { title: string; text: string }, loadOpenPlans: () => Promise<ClipboardItem[]>): Promise<[string, string] | null> {
  const text = foldText(`${card.title}\n${card.text}`);
  if (!PUBLISH.test(text) || !VERSION.test(text) || LEAVES_OUT.test(text)) return null;
  // A plan read that fails never blocks the ask.
  const openPlans = await Promise.resolve().then(loadOpenPlans).catch(() => [] as ClipboardItem[]);
  const subject = [...titleWords(foldText(card.title))].filter((word) => !/\d/.test(word));
  const open = openPlans.flatMap((plan) => {
    if (plan.isCompleted || text.includes(plan.id.toLowerCase())) return [];
    const words = titleWords(foldText(plan.title ?? plan.text.slice(0, 120)));
    const steps = plan.steps.filter((step) => step.status !== "COMPLETED");
    return subject.filter((word) => words.has(word)).length >= 2 && steps.length ? [{ plan, steps }] : [];
  });
  if (!open.length) return null;
  const lines = open.map(({ plan, steps }) => `[${plan.id}] "${plan.title ?? plan.text.slice(0, 80)}": ${steps.length} open (${steps.map((step) => step.title).join("; ").slice(0, 400)})`);
  return ["Held once: say what this version leaves out", `This asks to publish a version while ${lines.join(" · ")}. The operator reads a publish as the version with `
    + "what they asked for. Say in the body which of these this version has and which it leaves out and where they come (the plan id or «δεν περιλαμβάνει …»), "
    + "or finish them first. Then ask again (in this turn it passes). Nothing asked."];
}

// Daily Nous errors 29/11 (decision 6257f407, predicted yes 85 %, answered «θελω να βρεις τροπο να μεταφερεις τους λογαριασμους που κανω login στο apk»;
// nous_msg:7b24263b «… που θα συνδέονται αυτόματα με το email pane»): the operator asked for automatic, the pick had them type an address and password.
const AUTOMATIC = /\bauto(?:matic(?:ally)?|-?(?:linked|connected|connect))\b|(?<!\p{L})αυτοματ/u;
const TYPED_LOGIN = /\b(?:imap|smtp|app[- ]passwords?|passwords?|enter (?:the |your )?(?:address|credentials)|by hand|manually)\b|(?<!\p{L})(?:κωδικ|πληκτρολογ|χειροκινητ)/u;

/** A pick that has the operator type a login or password for something they asked to happen automatically. */
export function manualForAutomaticHold(card: { pick: string; context: string }): [string, string] | null {
  const pick = foldText(card.pick), all = `${pick}\n${foldText(card.context)}`;
  if (!AUTOMATIC.test(all) || !TYPED_LOGIN.test(pick) || /\bno (?:password|login)\b|(?<!\p{L})χωρις κωδικ/u.test(pick)) return null;
  return ["Held once: the operator asked for it to be automatic", "The ask says automatic, and this recommendation has the operator type an address, "
    + "password or IMAP login. Recommend the route that reuses what they already signed in to (the app's own Google sign-in, an existing connector), "
    + "or say in the body why no automatic route exists. Then ask again (in this turn it passes). Nothing asked."];
}

// Operator 17/12 (Temu/Lee Example: declined 16/12, «μην κανεις τιποτα και μην μου ξναβγαλεις αυτην την εκκρεμοτητα!!», asked again 33 min later): a written answer that forbids is a no, as Decline.
const FORBIDS = /(?<!\p{L})(?:μην?|ποτε|σταματα|never|don'?t|do not|stop)(?!\p{L})/u;
/** How long the operator's no holds its subject after their answer: a written «μην …» with no end, a bare Decline a day (a newer version or draft may follow), else 0. */
export function refusalHoldMs(decision: Pick<NousDecision, "status" | "answer">): number {
  if (decision.status !== "ANSWERED" && decision.status !== "DECLINED") return 0;
  if (FORBIDS.test(foldText(decision.answer ?? ""))) return Number.POSITIVE_INFINITY;
  // A Decline with words ("No: not before 18:00") is answered by acting on them, as before.
  return decision.status === "DECLINED" && !decision.answer?.trim() ? 24 * 3_600_000 : 0;
}

export const REFUSED_SUBJECT = "That is their no to this subject, whatever the action or wording: no card about it again unless the operator raises it themselves. Nothing asked.";
/** Whether the operator's no still holds an ask on its subject; their own turn (they raised it) asks again. */
export const refusedBy = (turn: { reason?: string; operatorMessage?: { person?: boolean } | null } | undefined, now: number) => (decision: Pick<NousDecision, "status" | "answer" | "answeredAt" | "createdAt">): boolean =>
  !(turn?.reason === "OPERATOR" && turn.operatorMessage?.person === true) && now - Date.parse(decision.answeredAt ?? decision.createdAt) < refusalHoldMs(decision);

/** Operator 17/12 (Temu mailrev:ce0KerYWNOWI stayed open after two declines and «μην …», so Nous asked again): the Mail review a refused decision names is rejected. */
export function declinedMailReview(decision: Pick<NousDecision, "action" | "refs">): Extract<NousDecisionAction, { type: "COPILOT" }> | null {
  const action = decision.action?.type === "COPILOT" && decision.action.copilot === "MAIL" && decision.action.item === "REVIEW" ? decision.action : null;
  const itemId = action?.itemId ?? (decision.refs.copilotItem?.startsWith("mailrev:") ? decision.refs.copilotItem : null);
  return itemId && action?.decision !== "reject" ? { type: "COPILOT", copilot: "MAIL", item: "REVIEW", itemId, paneId: action?.paneId ?? null, decision: "reject" } : null;
}

// Card answers and Space's own lines are written as OPERATOR rows but quote Nous's question, so their words are not the operator's.
export const NOT_THEIR_WORDS = /^\[[^\]]*\]\s*(?:My answer to|Space answered)/;
// Scope of the check, not a read limit: older words were acted on already (7 days to 30/11: 6 h held 25 of 69 asks, both misses among them; no window held 58).
const SAID_WITHIN_MS = 6 * 3_600_000;

/**
 * 30/11 REVIEW (29/11: the Claude-on-boxes budget and the Nous Cloud IMAP asks went against what the operator had written 21 and 42 min before):
 * an ask on a subject the operator wrote about in the last hours shows Nous their words first, unless its body already names that message.
 */
// Nous turn 1/12 04:10 BKK: "όπως" and "Nous" (from Space's own attachment footer) plus "cloud" tied a Nous Cloud tabs ask to a message about
// the e2d template and servers/cloud. Function words and Space's own names say no subject; the footer is Space's text, not the operator's.
export const NO_SUBJECT = new Set(["space", "nous", "οπως", "επιση", "αλλα", "μονο", "θελω"]);

// engproj:_lnP2HmS1zIr (decision 98a2aa42, 14/12): the STACKIT mail the operator ordered in nous_msg:050c4d50 was held twice in the turn answering it; that turn's words are its brief.
export function operatorSaidHold(messages: readonly NousMessage[], title: string, body: string, now = Date.now(), pick = "", answering: readonly string[] = []): [string, string] | null {
  const asked = new Set([...cardStems(title)].filter((stem) => !NO_SUBJECT.has(stem)));
  const shared = (row: NousMessage) => [...cardStems(row.content.split("[[Attachments")[0]!)].filter((stem) => asked.has(stem)).length;
  const said = messages.filter((row) => row.kind === "OPERATOR" && now - Date.parse(row.createdAt) <= SAID_WITHIN_MS && !NOT_THEIR_WORDS.test(row.content))
    .map((row) => ({ row, shared: shared(row) })).filter((hit) => hit.shared >= 2 && hit.shared >= asked.size / 4)
    .sort((left, right) => right.shared - left.shared || right.row.createdAt.localeCompare(left.row.createdAt))[0]?.row;
  if (!said || body.includes(said.id) || answering.includes(said.id)) return null;
  return ["The operator wrote about this", `The operator wrote about this at ${said.createdAt.slice(11, 16)} UTC (${said.id}): "${said.content.slice(0, 300)}". ${pick ? `Your pick: «${pick.slice(0, 200)}». ` : ""}`
    + "An ask whose options go against their newest word on it is answered no (29/11: the Gateway budget and IMAP asks). Build the options from what they said; "
    + `if it still needs asking, name ${said.id} in the body and say how the ask follows it. Nothing asked.`];
}

const TICKETS = /\bq-\d{8}-\d{6}-[0-9a-f]{4}\b/g;

/**
 * Daily Nous errors 30/11 11:52Z (card 91f547c7 «Run the approve for ticket q-20261130-111732-9467 yourself», answered «Failed»): the hands card
 * stayed open after decision 8015840f, asked 37 s later, had the pane run that ticket's approve. A new ask naming the ticket replaces Nous's open card on it.
 */
export async function closeTicketCardsAskedAgain(notifications: { list(owner: string): Promise<SpaceNotification[]>; resolve(owner: string, id: string, reason?: string): Promise<boolean> } | undefined,
  owner: string, decision: { id: string; status: string }, text: string): Promise<string> {
  const tickets = new Set(text.match(TICKETS) ?? []);
  if (!notifications || !tickets.size || decision.status === "DECLINED") return "";
  const cards = (await notifications.list(owner).catch(() => [] as SpaceNotification[])).filter((card) => card.source === "NOUS" && card.kind === "NEEDS_HANDS"
    && (card.status === "OPEN" || card.status === "READ") && !card.payload.answer
    && (`${card.title}\n${card.body}\n${JSON.stringify(card.payload.ask ?? "")}`.match(TICKETS) ?? []).some((ticket) => tickets.has(ticket)));
  const closed: string[] = [];
  for (const card of cards) if (await notifications.resolve(owner, card.id, `replaced by ${decision.id}, which asks the same ticket`).catch(() => false)) closed.push(card.id);
  return closed.length ? ` ${closed.join(", ")} asked the operator about the same ticket: closed as replaced by it.` : "";
}

type LiveTrain = { product: string; version: string; status: string; sourceSha: string | null };
/**
 * Daily Nous errors 01/12 (decision 31193c8e failed on its yes): a RELEASE_APPROVE names the train's product ("nous-cloud"); "nous-cloud 0.1.22"
 * found no train, so neither mayPublish nor the approve could. A product with the live version is mapped to the product; no live train, another
 * version or no candidate yet is refused at ask time, since the approve would refuse it on the yes.
 */
export function releaseApproveTarget(asked: string, trains: readonly LiveTrain[]): { product: string } | { problem: string } {
  const [, name = asked, version] = /^(\S+?)(?:[\s@]+v?(\d\S*))?$/.exec(asked.trim()) ?? [];
  const train = trains.find((entry) => entry.product === name);
  const open = trains.map((entry) => `${entry.product} ${entry.version} (${entry.status})`).join(", ") || "none";
  if (!train) return { problem: `No ${name} release train is live (live trains: ${open}); approving it would fail on the operator's yes. Nothing asked.` };
  if (version && version !== train.version) return { problem: `${name} ${train.version} is the live release, not ${version}: ask for ${train.version}, or open the new version first; approving it would fail on the operator's yes. Nothing asked.` };
  if (train.status !== "OPEN" || !train.sourceSha) return { problem: `${name} ${train.version} has no candidate to approve (${train.status}): the captain ${train.status === "OPEN" ? "records it with op candidate" : "has moved it on"} first; approving it would fail on the operator's yes. Nothing asked.` };
  return { product: train.product };
}
/** The ask's action, a RELEASE_APPROVE on the live train's product; throws what the approve would refuse. Unreadable trains leave it as given. */
export async function releaseApproveChecked<T extends { type: string; product?: string }>(given: T | null, liveTrains?: () => Promise<LiveTrain[]>): Promise<T | null> {
  const trains = given?.type === "RELEASE_APPROVE" && liveTrains ? await liveTrains().catch(() => null) : null;
  if (!given || !trains) return given;
  const target = releaseApproveTarget(given.product ?? "", trains);
  if ("problem" in target) throw withHoldCode(new SpaceConflictError(target.problem), "SCHEMA");
  return { ...given, product: target.product };
}
