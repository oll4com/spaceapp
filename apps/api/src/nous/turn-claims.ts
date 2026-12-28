import { cliVpnProfileIds } from "@space/contracts";
import { z } from "zod";
import { NOUS_SAVE_REQUEST } from "./save-request.js";
import type { NousTurnAct } from "./turn-items.js";

/**
 * What an answer to the operator may say only after an act of the same turn proves it (C 2/11 mail, lessons 6-12/11 panes and cards).
 * Nous declares each such statement on its reply (`claims`), Space never reads its sentences for one (plan clipboard:eGnPLOrIPPAU A2).
 */
export interface TurnClaim { kind: string; what: string; count?: number | undefined; of?: number | undefined; left?: string[] | undefined }
interface TurnClaimRule {
  key: string; proof: ReadonlySet<string>; turns?: ReadonlySet<string>; says: string; missing: string; rule: string; check: string;
  /** Which of the proof tools' acts count; all of them when unset. */
  proves?: (act: NousTurnAct) => boolean;
  /** What the acts must show beyond one proof; `asked` is the operator's message the turn answers. */
  enough?: (claim: TurnClaim, proofs: NousTurnAct[], asked?: string) => boolean;
}

/** The tools whose answer shows Nous the mail itself (the thread's SENT message and any bounce). */
const MAIL_PROOF_TOOLS: ReadonlySet<string> = new Set(["space_mail_read", "space_mail_search"]);
export const SENT_RULE = "Sent means seen (operator 2/11): say a mail was sent, replied or delivered (στάλθηκε, απαντήσαμε, έφυγε, sent, replied) only after reading its "
  + "thread in that turn with space_mail_read: our message under SENT with its message id, and no mailer-daemon bounce after it. A copilot's report, a draft, "
  + "an approval or an SMTP 250 OK is no proof: say \"not yet verified\" or \"DRAFT, not sent\" instead.";
/** Whether this turn's ok closes cover the count the claim names; a close by state names no panes, so it covers any count. */
const closesCover = ({ count = 1 }: TurnClaim, acts: NousTurnAct[]) => acts.flatMap((act) => act.name === "space_close_pane" ? [(act.args.panes as unknown[] | undefined)?.length ?? 0]
  : ((act.args.actions as Array<Record<string, unknown>> | undefined) ?? []).filter((action) => action.kind === "pane" && action.operation === "close")
    .map((action) => (action.target as { paneIds?: unknown[] } | undefined)?.paneIds?.length ?? Infinity)).reduce((sum, closed) => sum + closed, 0) >= count;
/** The acts that prove a risk or held-step line was acted on or raised. */
const ACTED_ON: ReadonlySet<string> = new Set(["space_send_to_pane", "space_answer_pane", "space_copilot_brief", "space_execute", "space_plan_create", "space_ask_operator", "space_notify_operator"]);
// shortcut: any ok act of a claim's proof tools proves it, not only one about its subject; match `what` when a wrong-subject claim is corrected.
export const TURN_CLAIMS: readonly TurnClaimRule[] = [
  { key: "sent-claim", proof: MAIL_PROOF_TOOLS, says: "a mail went out", missing: "read no mail", rule: SENT_RULE,
    check: "Read the thread now (space_mail_search, space_mail_read). If it holds, answer NOTHING_NEW; if not, tell the operator plainly it was NOT sent (or not verified) and get it sent." },
  // Correction 1/12 08:36Z («Αφού κρατάμε στατιστικά για όλες τις αποστολές»): a campaign's sends are Space's own per-recipient records, so reading the campaign proves a sentence about it.
  { key: "campaign-claim", proof: new Set([...MAIL_PROOF_TOOLS, "space_mail_campaigns"]), says: "a campaign's mails went out", missing: "read no campaign", rule: SENT_RULE,
    check: "Read the campaign now (space_mail_campaigns {campaign}). If it holds, answer NOTHING_NEW; if not, tell the operator plainly what was sent." },
  { key: "pane-claim", proof: new Set(["space_send_to_pane", "space_answer_pane", "space_copilot_brief", "space_copilot_answer", "space_open_panes", "space_execute", "space_set_pane_model"]),
    says: "a pane was told or sent its work", missing: "sent nothing to any pane",
    rule: "Told means sent (lessons 6-12/11): say a pane was told, briefed or given its work only after this turn's space_send_to_pane, space_answer_pane, space_copilot_brief or space_execute answered ok.",
    check: "Send it now and check the pane took it (space_read_pane); if an earlier turn already sent it, answer NOTHING_NEW; otherwise tell the operator plainly it had not been sent." },
  { key: "card-promise", proof: new Set(["space_ask_operator", "space_notify_operator", "space_focus_pane"]), says: "a decision, card or focus is coming",
    missing: "raised no decision, card or focus",
    rule: "Promised means raised (lessons 6-12/11, 13/11): raise the decision, card or focus (space_ask_operator, space_notify_operator, space_focus_pane) in the same turn and see it answer ok, "
      + "before you tell the operator about it; a held call raised nothing.",
    check: "Raise it now with space_ask_operator, space_notify_operator or space_focus_pane; if it is already open, answer NOTHING_NEW; if none is needed or Space holds it, tell the operator plainly that none is coming and why." },
  { key: "reissue-claim", proof: new Set(["space_withdraw_decision", "space_ask_operator"]),
    proves: (act: NousTurnAct) => act.name !== "space_ask_operator" || Boolean(act.args.replaces),
    says: "a decision or card is raised again", missing: "left the old card open (no space_withdraw_decision, no space_ask_operator with replaces)",
    rule: "Changed means replaced (prediction miss 21/11 nous_decision:36fb14b0: «ξαναβγάζω την απόφαση» left the old Moonstone card open, the operator answered it «Οχι σου ζήτησα μια επιπλέον προσθήκη»): "
      + "when the operator changes what an open card asks, close it in the same turn, space_ask_operator with replaces: <its id> or space_withdraw_decision, before you say a new one comes.",
    check: "Close the old card now (space_ask_operator with replaces: <its id>, or space_withdraw_decision); if none was open, answer NOTHING_NEW." },
  // Correction 180 (04:10-04:22 UTC «γύρω στις 13:00, μετά τις συνεντεύξεις, θα σου δώσει focus»): no act proves a time for focus.
  { key: "timed-focus", proof: new Set<string>(), says: "focus comes at a time of day", missing: "may not set one: focus comes when and if a step needs them",
    rule: "Focus when needed (operator rule 13/11 nous_msg:83c0acb8, «μου δινει focus οταν και αν χρειαζεται»): focus is never set for a time of day or after an event; "
      + "it comes when the step only the operator can do is ready.",
    check: "Tell the operator plainly that no time is set and focus comes only when a step needs them; correct any pane you told to wait for that time." },
  // Correction 87b8e25d (13/11 04:21 UTC «κάνε promote σε ό,τι είναι έτοιμο!! μην καθυστερείς το promote χωρίς λόγο»): 03:43-04:15 Nous set it "γύρω στις 12:30/12:50, μετά τις συνεντεύξεις σου".
  { key: "timed-promote", proof: new Set<string>(), says: "a promote waits for a time of day", missing: "may not set one: what is verified on dev is promoted now, or 6 hours after the last promote",
    rule: "At most one promote every 6 hours (operator 22/12, superseding one an hour of 14/11): with \"May promote dev to stable ON\", what is verified on dev goes to stable in one promote, never at a time of day or after an event; "
      + "only a promote in flight, a paused queue or the 6-hour limit (since the last stable promote was DEPLOYED) holds it; sooner only for an urgent fix or the operator's own ask.",
    check: "Send the promote now if nothing holds it (a pane, exactly \"space-queue promote\"); tell the operator plainly it runs now, or what holds it (the promote in flight, a paused queue, 6 hours after the last promote), with no other time of day." },
  { key: "risk-line", proof: ACTED_ON,
    says: "there is a risk", missing: "neither acted on it nor asked the operator",
    rule: "Act, don't warn (operator 13/11 nous_msg:3d2c5057, «τρεξε clean τι μου το λες αυτο;;;»): a risk you or a pane can remove is removed, not reported. Tell the operator a risk only "
      + "after this turn sent it to the pane that removes it (space_send_to_pane, space_copilot_brief, space_execute, space_plan_create), or raised it with space_ask_operator when only they can act.",
    check: "Send it now to the pane that removes it (or run it with space_execute); if only the operator can act, raise it with space_ask_operator; if a pane already works on it, answer NOTHING_NEW." },
  { key: "held-step", proof: ACTED_ON, says: "a step was held back or left aside, with its reason", missing: "neither sent it to a pane that clears the reason nor asked the operator",
    rule: "Clear it, don't report it (corrections 11-14/11 «δεν το εφάρμοσα, γιατί…», «έμεινε στην άκρη», «μένει γιατί ο δίσκος είναι γεμάτος», each answered with the order to do it): "
      + "a reason a pane can clear (a blocked IP or a refusal: another VPN route or another way; a full disk: clean it; no access: a pane that has it) is cleared in the same turn "
      + "(space_send_to_pane, space_copilot_brief, space_execute, space_plan_create), or raised with space_ask_operator when only the operator can clear it.",
    check: "Send it now to the pane that clears the reason (or run it with space_execute); if only the operator can, raise it with space_ask_operator; "
      + "if the reason is the operator's own order or rule, or a pane already works on it, answer NOTHING_NEW." },
  // 22/11 02:30Z the only send was "save to memory" (no work); a merge-queue command is none either.
  { key: "no-new-work", proof: new Set(["space_send_to_pane", "space_copilot_brief", "space_open_panes", "space_execute", "space_subagents"]),
    proves: (act: NousTurnAct) => act.name === "space_send_to_pane" ? !NOUS_SAVE_REQUEST.test(String(act.args.text ?? "")) && !/^\s*space-queue\s/i.test(String(act.args.text ?? "")) : act.name !== "space_subagents" || !act.args.runId,
    says: "no new work went to the free panes", missing: "handed none out",
    rule: "Fill, don't report (operator 21/11 85691c61 «Σου ζήτησα να τρέξεις load 90% γιατι δεν το κάνεις;;», 22/11 37276cdc «Δεν έχεις πουσαρει καθόλου όλο το βράδυ στο 90% γιατι;;»): "
      + "while load is under its target, a free pane gets its next piece of work in the same turn (space_send_to_pane, space_copilot_brief, space_open_panes); never tell the operator you gave none.",
    check: "Hand each free pane its next piece now (plans, requests, queue fixes, goals, registry findings); never a hygiene sweep or cleanup to a pane with its own task (operator 24/11: Space opens its own sweep panes for them); if every pane works, waits on the operator or closes, answer NOTHING_NEW." },
  { key: "file-claim", proof: new Set(["space_files_read", "space_files_write", "space_nous_attachment_read", "space_nous_attachment_view", "space_mail_read", "space_look", "space_remote_file", "space_git"]),
    says: "what a file contains", missing: "opened no file",
    rule: "Read means opened (correction 18/11 95bea3bc: «το PDF … αφορά αποκλειστικά το SpaceApp» was the Nous app PDF): say what a file, PDF, attachment or document contains "
      + "or is about only in a turn that opened it (space_files_read, space_nous_attachment_read, space_mail_read, space_look); a pane's report, a note or its name is not its content.",
    check: "Open the file now: if it says what you told the operator, answer NOTHING_NEW; if not, tell them plainly what it really contains and get it fixed." },
  { key: "down-claim",
    proof: new Set(["space_net_check", "space_self_check", "space_execute", "space_remote", "space_read_pane", "space_look", "space_browser_tabs", "space_db_query", "space_ops_gateway", "space_ops_nous_cloud", "space_ops_usage", "space_token_usage", "space_link_parity"]),
    says: "a host, route or account is unreachable or held", missing: "ran no live check",
    rule: "Down means checked (corrections 19/11 82e4ccfb «the gateway is unreachable from Indonesia», the operator's WireGuard peer reaches it; 21/11 5ef0bb8b «accounts HELD», "
      + "3 of 5 were ACTIVE): say a host, service or route cannot be reached, or accounts are held, paused or blocked, only in a turn whose live check showed it "
      + "(space_net_check, space_execute, space_remote, space_ops_gateway, space_ops_usage, space_read_pane); the world, a label, a note or a pane's old report is not a check, "
      + "and the operator's VPN, WireGuard peers and Space Link routes count as routes.",
    check: "Run the check now: if it shows what you told the operator, answer NOTHING_NEW; if not, tell them plainly it is reachable or active and act on it." },
  { key: "blocked-claim", proof: new Set(["space_browser_set_route"]),
    proves: (act: NousTurnAct) => (cliVpnProfileIds as readonly string[]).includes(String(act.args.route)),
    says: "a site blocks this server or the step needs the operator's own device", missing: "tried no other route",
    rule: "Blocked means retry on another route (corrections 16/11 e2389602 «βάλε vpn και δοκίμασε ξανά», 14/11 d82d83c0 «άλλαξε IP, έχουμε το vpn»): before saying a site "
      + "blocks or refuses this server, its IP or Space's browser, or that a step needs the operator's own device, move the pane's browser to another route "
      + "(space_browser_set_route: any route but direct, such as greece, nord or azure) in the same turn, then the pane retries; only after every route failed is it the operator's hands.",
    check: "Retry it now on a route not yet tried (space_browser_set_route, then the pane retries); if every route already failed this hour, answer NOTHING_NEW; if one works, tell the operator plainly no hands are needed." },
  { key: "fixed-claim",
    proof: new Set(["space_read_pane", "space_look", "space_execute", "space_remote", "space_remote_file", "space_db_query", "space_net_check", "space_self_check", "space_browser_tabs", "space_ops_gateway",
      "space_git", "space_files_read", "space_mail_read", "space_mail_search", "space_queue_status"]),
    says: "something is fixed, done or complete", missing: "ran no live check",
    rule: "Fixed means checked (corrections 17/11 efe9585f «μου είπες ότι το έφτιαξες», restarts still needed; 20/11 e3d9b230 Braintrust swap «υποτίθεται πως είχε ολοκληρωθεί»; "
      + "21/11 bcd69f4e the owner-signature mail was the old text): say something is fixed, done or complete only in a turn whose live check showed it (space_read_pane, space_look, "
      + "space_execute, space_db_query, space_mail_read, space_queue_status); a pane's report, a DONE status or a ticket is what was claimed, not what holds.",
    check: "Check it live now: if it holds, answer NOTHING_NEW; if not, tell the operator plainly it is not fixed yet and give it to the pane that fixes it." },
  { key: "known-fault", proof: new Set(["space_send_to_pane", "space_answer_pane", "space_copilot_brief", "space_execute", "space_plan_create"]),
    says: "a fault is known or worked around", missing: "gave its fix to no pane",
    rule: "Known means fixed now (operator 13/11 nous_msg:6734ba76, «το ότι είναι γνωστό πρόβλημα δεν σημαίνει ότι δεν πρέπει να το φτιάξεις άμεσα»): a fault you know of, "
      + "or work around, gets its root fix sent to a pane (space_send_to_pane, space_copilot_brief, space_plan_create) in the same turn you name it.",
    check: "Send the root fix to a pane now and tell the operator who fixes it; if a pane already works on the fix, answer NOTHING_NEW." },
  // Operator and decision turns only: 7 days of answers held 244 refusal lines in inbox turns (status relays), each check an INBOX turn; the corrections came on asks.
  { key: "space-refusal", turns: new Set(["OPERATOR", "DECISION"]), proof: new Set(["space_send_to_pane", "space_answer_pane", "space_execute", "space_plan_create"]),
    says: "Space refused an act", missing: "gave the guard's fix to no pane",
    rule: "A refusal is a guard to fix (corrections 22/11 0d086294 «αν υπάρχει πρόβλημα στον κώδικα διόρθωσέ το!!», 27/11 766ca4f6, 28/11 57f3908d «διόρθωσε τον κώδικά σου!!»): "
      + "when Space refuses an act the operator wants done, find the guard in the code and send its root fix to a pane (space_send_to_pane naming the fix, space_plan_create) "
      + "in the same turn you tell them; the refusal itself is not news for them.",
    check: "Find the guard that refused (apps/api/src) and send its root fix to a pane now, then tell the operator who fixes it; "
      + "if the guard enforces the operator's own rule or order as meant, or a pane already works on its fix, answer NOTHING_NEW." },
  { key: "report-promise", proof: new Set(["space_nous_followup"]), proves: (act: NousTurnAct) => act.args.op === "add",
    says: "you will tell them later", missing: "set no follow-up to bring it back",
    rule: "Promised later means a follow-up (corrections 11-12/11 e1daf3df, 7aae8ab8, bfd19d07): when you tell the operator you will report, bring or tell them something later, "
      + "set space_nous_followup op add in the same turn, its note saying what you promised and its trigger (at or inMinutes, the pane's room and pane, or the ticket).",
    check: "Set it now (space_nous_followup op add, note = what you promised); if one already carries it, answer NOTHING_NEW." },
  { key: "asked-unquoted", proof: new Set<string>(), enough: (claim, _acts, asked) => asked === undefined || asked.includes(claim.what), says: "what the operator asked or wants", missing: "quotes no words of their message",
    rule: "Their words, not your reading (15/11 REVIEW corrections: Greek file names read as menu tabs): when you say what the operator asked or wants, quote their own words "
      + "(«…») from their message; your reading adds and drops nothing.",
    check: "Reread the operator's message: if your reading matches their words, answer NOTHING_NEW; if not, tell them plainly what you misread and do what they asked." },
  { key: "close-claim", proof: new Set(["space_close_pane", "space_execute"]), enough: closesCover,
    says: "panes were closed", missing: "closed fewer panes than that (refused or held closes close nothing)",
    rule: "Closed means closed (correction 26/11 02:19Z: «έκλεισα 19 αδρανή panes» after 6 of 11 closes were refused): say how many panes you closed only from the closes that answered ok "
      + "this turn; a refused or held close closed nothing, and a pane waiting on its provider's quota reset or on the operator stays open.",
    check: "Count this turn's ok closes: if they match what you told the operator, answer NOTHING_NEW; if not, tell them plainly how many closed and which stayed open, and why." },
  { key: "model-claim", proof: new Set(["space_read_pane", "space_set_pane_model", "space_execute"]), proves: (act: NousTurnAct) => act.name !== "space_execute" || ((act.args.actions as Array<Record<string, unknown>> | undefined) ?? []).some((action) => action.kind === "configure"), says: "which model a pane runs", missing: "read no pane's screen",
    rule: "Seen means runs (lesson pane-model-claim 14/11: Alex/Andy and Alex/Bob, told to run claude-opus-5-5, ran a free OpenCode model): name the model a pane runs "
      + "only after this turn's space_read_pane shows it or this turn set it (space_set_pane_model, a configure action); a pane about to be opened may be named with the model it will get (operator 5/12).",
    check: "Read the pane now (space_read_pane): if it runs that model, answer NOTHING_NEW; if not, tell the operator plainly which model it runs and set the right one or open the right CLI." },
  { key: "listing-claim", proof: new Set(["space_web_read", "space_look"]), says: "a listing's spec (gearbox, engine, power, km)", missing: "read no live listing",
    rule: "Listed means re-read (correction 25/11 Golf Plus: a pane guessed «DSG, αυτόματο», every listing copied it, the car is manual): state a listing's gearbox, engine, power or km "
      + "only after this turn read the live listing (space_web_read its URL, or space_look at its page); a plan, a note, a draft or a pane's report is what was written, not what the car is.",
    check: "Read the live listing now (space_web_read): if it says what you told the operator, answer NOTHING_NEW; if not, tell them plainly what it says and give the fix to the pane that owns the listing." },
  { key: "device-claim", proof: new Set(["space_ops_nous_cloud"]), says: "an APK, app version or box fix is ready for them", missing: "read no Nous Cloud install",
    rule: "Ready means on their device (corrections 28/11 6ccf8a58 box on 1.2.4, 29/11 b5244d88 «δεν μου βγάζει αυτόματο update», d0f2137f): say an APK, Nous app version or box fix is ready, out or reached "
      + "the operator only after this turn's space_ops_nous_cloud shows their install's app or box version carrying it; merged, promoted or in Agent Files is what was shipped, not what they run.",
    check: "Read the installs now (space_ops_nous_cloud): if their device runs the version that carries it, answer NOTHING_NEW; if not, tell them plainly it is not on their device yet and give the update path to the pane that owns it." },
  { key: "release-scope", proof: new Set<string>(), enough: (claim) => claim.left !== undefined, says: "a version is out or ready", missing: "names none of the asked items it leaves out",
    rule: "A release says its scope (W49 audit, corrections 25, 40, 46: 0.1.13 carried only the alarm fix, unsaid): when you say a version is out, published or ready, "
      + "name the asked items it does not carry and where they go (the next version, a pane), or say it carries everything asked.",
    check: "Compare the version with what the operator asked for it: if it carries everything, answer NOTHING_NEW; if not, tell them plainly which asked items are not in it and when they come." },
  { key: "batch-scope", proof: new Set<string>(), enough: ({ count, of, left }) => count !== undefined && of !== undefined && (count >= of || Boolean(left?.length)),
    says: "a batch of work is done", missing: "names no \"n of m done\" or what is left",
    rule: "A batch says its count (W50 audit: badges text-only, APK not shipped, 0 of 9 listings): when a Done, outcome or answer says several things are done, "
      + "say \"n of m done\" and name what is left and with whom (a pane, the operator, a date); all of them: \"m of m done\".",
    check: "Count what is really done against what was asked: if it is all done, answer NOTHING_NEW; if not, tell the operator plainly \"n of m done\" and what is left and with whom." },
];
// A box has no space_ops_nous_cloud (NOUS_PUBLIC_HIDDEN) and its own phone is the operator's device, so it never checks device claims.
export const BOX_CLAIMS = TURN_CLAIMS.filter((claim) => claim.key !== "device-claim");
// Not in TURN_CLAIMS: space_reply_now says what you will do before doing it (persona), so that reply is never noted for it; the outcome and the turn's end are.
export const WORK_CLAIM: TurnClaimRule = { key: "work-claim",
  proof: new Set(["space_send_to_pane", "space_answer_pane", "space_copilot_brief", "space_copilot_answer", "space_open_panes", "space_execute", "space_set_pane_model", "space_plan_create", "space_subagents", "space_lane_assign"]),
  proves: (act: NousTurnAct) => act.name !== "space_subagents" || !act.args.runId,
  says: "you do or started the work now", missing: "dispatched it to no pane, plan or helper",
  rule: "Doing means dispatched (lesson promise-without-dispatch, 14/11 nous_msg:8ed13dbf: \"I am restoring them now\", nothing did it, it read DONE): say you do or started something only in a turn "
    + "whose space_send_to_pane, space_open_panes, space_execute, space_copilot_brief, space_plan_create, space_lane_assign or space_subagents gives it to whoever does it.",
  check: "Dispatch it now and check the pane took it (space_read_pane); if your own tools did it or an earlier turn dispatched it, answer NOTHING_NEW; otherwise tell the operator plainly it had not started." };
/** Checked against the open cards and decisions (service.ts), not against the turn's acts. */
export const WAITS_CLAIM = "waits-claim";
export const REFUSAL_CLAIM = "operator-refusal";
export const TURN_CLAIM_KINDS = [...TURN_CLAIMS.map((claim) => claim.key), WORK_CLAIM.key, WAITS_CLAIM, REFUSAL_CLAIM];
/** The kinds that say the work is finished: they meet the lessons about such claims. */
const DONE_KINDS: ReadonlySet<string> = new Set(["fixed-claim", "device-claim", "release-scope", "batch-scope"]);
export const claimsDone = (claims: readonly TurnClaim[] = []) => claims.some((claim) => DONE_KINDS.has(claim.kind));

export const turnClaimsSchema = z.array(z.object({
  kind: z.enum(TURN_CLAIM_KINDS as [string, ...string[]]).describe([...TURN_CLAIMS, WORK_CLAIM].map((claim) => `${claim.key}: ${claim.says}`)
    .concat(`${WAITS_CLAIM}: something waits for the operator or is in their Needs you`, `${REFUSAL_CLAIM}: an order of theirs is refused or narrowed`).join("; ")),
  what: z.string().trim().min(1).describe("What it is about, in a few words. asked-unquoted: their exact words, copied from their message. waits-claim: the id of the open card or decision (notification:…, nous_decision:…), or \"none\"."),
  count: z.number().int().min(0).optional().describe("close-claim: how many panes closed; batch-scope: how many are done"),
  of: z.number().int().min(1).optional().describe("batch-scope: out of how many"),
  left: z.array(z.string().trim().min(1)).optional().describe("batch-scope: what is left and with whom; release-scope: the asked items the version leaves out ([] when it carries them all)")
}));

/** What this turn's replies and outcome reports declared to the operator. */
export const declaredClaims = (acts: readonly NousTurnAct[]): TurnClaim[] => acts.flatMap((act) => act.ok && (act.name === "space_reply_now" || act.name === "space_nous_outcome") ? claimsOf(act.args) : []);
export const claimsOf = (args: Record<string, unknown>): TurnClaim[] => turnClaimsSchema.safeParse(args.claims).data ?? [];
/** The first declared claim the turn's acts do not prove, with its rule; null when each is proven. */
export const unprovenClaim = (declared: readonly TurnClaim[], acts: NousTurnAct[], rules = TURN_CLAIMS, reason?: string, asked?: string) => {
  for (const claim of declared) {
    const rule = rules.find((item) => item.key === claim.kind);
    if (!rule || (rule.turns && !rule.turns.has(reason ?? ""))) continue;
    const proofs = acts.filter((act) => act.ok && rule.proof.has(act.name) && (rule.proves?.(act) ?? true));
    if (rule.enough ? !rule.enough(claim, proofs, asked) : !proofs.length) return { ...rule, what: claim.what };
  }
  return null;
};
