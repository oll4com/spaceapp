import type { TextClassify } from "../text-classifier.js";
import { NOUS_RESTART_HOLD_LINE, NOUS_SEND_HOLD_LINE, type NousDecision, type NousTestTarget } from "@space/contracts";
import type { ReleaseTrain } from "../release-trains.js";
import { operatorReadsAccount } from "../mail-copilot/operator-reads.js";
import { titleWords } from "./pane-notices.js";
import { amountsIn } from "./page-triggers.js";
import { readsAs } from "./held-once-reads.js";
export { operatorReadsAccount, OPERATOR_READS_ACCOUNT_HELD, OPERATOR_READS_ACCOUNT_REASON } from "../mail-copilot/operator-reads.js";

/**
 * "May send to third parties" (`nous.maySend`, operator DIRECTION decision 2026-10-28; operator 31/10 16:07 BKK «Βγάλε όλα τα όρια!!
 * Από παντού!!»): with the switch on, an EXTERNAL send Nous asks about (refs.sendKind on a pane instruction, a Space Control batch of pane
 * prompts, or a Mail/Freelance/Job/Marketing review approval or edit) is approved by the server at once. No learning, prediction rate, recipient list, cap, content screen or hold; only
 * the refs.files hashes (R10-18: what goes out is exactly the text the card names) are checked by the caller.
 */
export const MAY_SEND_ANSWER = "Approved by allowance maySend";
/** The first line of an ask the allowance does not cover (files changed, a review a rule memory holds for the operator). */
export const MAY_SEND_NOT_COVERED = 'Not covered by "May send to third parties"';
/** The body line of a send held before 31/10 (the 10-minute hold); the minute tick releases these, and Nous cannot write it itself. */
export const MAY_SEND_HOLD_LINE = NOUS_SEND_HOLD_LINE;

// R24-2 (operator 1/11 11:50 BKK): Marketing reviews too; "edit" approves the edited version, a send like "approve".
// Marketing since 1/11 (operator 11:53 BKK: a Marketing reply review still reached the operator as a card with the switch on).
const SEND_COPILOTS = new Set(["MAIL", "FREELANCE", "JOB", "MARKETING"]);

/**
 * Amounts of money (a currency symbol or ISO code) and percentages a send names: the server writes them on the card (PRICES_LINE) when the allowance is off, so the operator reads
 * exactly those; Nous cannot write that line itself (`neutralizePricesLine`).
 */
export const PRICES_LINE = "Prices in this send:";
export function priceTokens(texts: Array<string | null>): string[] {
  const text = texts.filter(Boolean).join("\n");
  return [...amountsIn(text), ...new Set([...text.matchAll(/\d+(?:[.,]\d+)?\s?%/g)].map(([percent]) => percent.replace(/\s+/g, "")))];
}
export const pricesLine = (tokens: string[]) => tokens.length ? `${PRICES_LINE} ${tokens.join(", ")}` : null;
export const neutralizePricesLine = (text: string) => text.replaceAll(PRICES_LINE, "Prices (Nous's words):");

type Decision = Pick<NousDecision, "category" | "action" | "refs">;

/**
 * A send's kind when the decision is one the allowance covers: EXTERNAL, a pane instruction or a Mail/Freelance/Job/Marketing review approval
 * or edit. R24-3 (operator rule 5e8bc029, 1/11 11:50 BKK: Nous approves OR sends back every Marketing review, never the operator): a review's
 * reject, decline or revise sends nothing and runs the same way, its kind `<copilot>-review-back` when Nous gave none.
 */
export function maySendKind(decision: Decision): string | null {
  const action = decision.action;
  if (!action) return null;
  // Operator 2/11 15:08 BKK («να μην φτανει σε εμενα το aprove»): a review (or a Mail campaign's decline) is covered whatever category or
  // kind Nous named, so no wording of the ask puts it on the operator's card; a pane instruction still needs EXTERNAL and its sendKind.
  // Audit §4 item 1 (plan USQ6ktIIN_1D): a Marketing campaign (approve, complete, cancel) is covered like a Mail campaign.
  const review = action.type === "COPILOT" && SEND_COPILOTS.has(action.copilot) && (action.item === "REVIEW" || (action.item === "CAMPAIGN" && (action.copilot === "MAIL" || action.copilot === "MARKETING")));
  if (review && REVIEW_BACK.has(action.decision.toLowerCase())) return decision.refs.sendKind ?? `${action.copilot.toLowerCase()}-review-back`;
  if (review && REVIEW_SENDS.has(action.decision.toLowerCase())) return decision.refs.sendKind ?? `${action.copilot.toLowerCase()}-review`;
  // Operator 18/12 («Όλοι από τον Nous»): a Mail Copilot rule proposal is Nous's to approve or reject, at once.
  if (action.type === "COPILOT" && action.copilot === "MAIL" && action.item === "RULE") return decision.refs.sendKind ?? "mail-rule";
  if (decision.category !== "EXTERNAL" || !decision.refs.sendKind) return null;
  if (action.type === "PANE_TEXT" && action.mode === "PROMPT") return decision.refs.sendKind;
  // Goal 7365014c step 2 (6/11): a send Nous runs as a Space Control batch of pane prompts (credits applications) is the same pane instruction.
  return action.type === "SPACE_CONTROL" && action.actions.every(panePrompt) ? decision.refs.sendKind : null;
}

const panePrompt = (step: Record<string, unknown>) => step.kind === "pane" && step.operation === "prompt";

/**
 * 18/12 lessons-pilot-outreach-allowance-hold (nous_decision:436f286a): maySend approved 22 pilot mails at once while their plan step
 * "[Pilots] Outreach …" was BLOCKED on an operator answer. The BLOCKED step the send's title shares 2+ subject words with keeps it the operator's.
 */
export function blockedStepOf(title: string, steps: Array<{ order: number; title: string }>): { order: number; title: string } | null {
  const words = titleWords(title);
  return steps.find((step) => [...titleWords(step.title)].filter((word) => words.has(word)).length >= 2) ?? null;
}

/**
 * Operator rule mailmem:SLvZ9IZgCRc4 (12/11, funding mail is read before it is sent) and 16/11 22:48 BKK «θελω να δω τα παντα πριν!!»
 * (b2c1d147 OUTSCALE and 06fc6ecd Codex for OSS auto-approved under maySend 16/11): a funding, credits or program send stays the operator's card.
 */
/** The line space_ask_operator appends for ruleDiffers; service.ts holds such a send from maySend. */
export const RULE_DIFFERS_LINE = "Differs from your rule:";
export const OPERATOR_READS_FIRST = "operator reads first (rule SLvZ9IZgCRc4)";
const READ_FIRST_KINDS = new Set(["program-application", "startup-program-application", "cloud-credit-followup", "program-followup"]);
const SEND_SUBJECT_QUESTION = `The text describes one mail, form or post a company is about to send: its kind, the plan it belongs to, its title and sometimes its words, in English or Greek. What is the send itself about? Its plan is only background: a plan that names credits, programs or investors does not decide. FUNDING: it applies for, asks for, follows up on or answers about startup or cloud credits, a grant, a sponsorship, a subsidy, a startup or partner program, or an accelerator; also when it goes to an investor, and also when only part of it asks for that. INVESTOR: it pitches to, introduces the company to, thanks or follows up with investors or venture funds, or asks for an investment round, and itself asks for no credits, grant, program or accelerator; sending pitches to a list of funds or filling a fund's own form is INVESTOR. OTHER: anything else, also a public post that announces or thanks for a program the company joined, a text that only says it is not about funding, and "credit" as a refund, a payment or an account balance.`;
// Operator 3/12 (nous_msg:70ea607d, d5589ed1, 674f3489; add29f12 held): investor outreach runs under maySend, credits and programs inside it do not.
// 2026-12-03 REVIEW: 7 asks on 3/12 07:41Z were sendKind "investor-pitch"; Nous names its kinds freely, so any investor-* kind is investor outreach.
const INVESTOR_KINDS = new Set(["investor", "investors"]);
const REVIEW_BACK = new Set(["reject", "decline", "revise", "cancel", "complete"]);
export const REVIEW_SENDS = new Set(["approve", "edit"]);
// 2026-12-15 REVIEW: a "linkedin-reply" to third parties from the operator's personal account ran under maySend unread; any LinkedIn kind is read first.
/** `reviewSenders`: the mailbox and From the review's record names (never Nous's wording); undefined when it is no Mail review. */
export async function operatorReadsFirst(decision: Decision & { title?: string; body?: string }, classify?: TextClassify, planTitle?: string | null, reviewSenders?: string[]): Promise<boolean> {
  if (decision.refs.operatorReadsFirst === true) return true;
  // A send kind is a slug (contracts nous.ts): its words are its hyphen parts.
  const kindWords = (decision.refs.sendKind ?? "").toLowerCase().split("-");
  const back = decision.action?.type === "COPILOT" && REVIEW_BACK.has(decision.action.decision.toLowerCase());
  if (kindWords.includes("linkedin") && !back) return true;
  const mailReview = decision.action?.type === "COPILOT" && decision.action.copilot === "MAIL";
  if (decision.category !== "EXTERNAL" && !mailReview) return false;
  if (decision.action?.type === "COPILOT" && (decision.action.item === "REVIEW" || decision.action.item === "CAMPAIGN") && REVIEW_BACK.has(decision.action.decision.toLowerCase())) return false;
  if ((mailReview && operatorReadsAccount(reviewSenders ?? [])) || READ_FIRST_KINDS.has(decision.refs.sendKind ?? "")) return true;
  const text = [`Kind: ${decision.refs.sendKind ?? "none"}`, planTitle && `Plan: ${planTitle}`, `Title: ${decision.title ?? ""}`, ...(mailReview ? [decision.body, sendActionText(decision.action)] : [])];
  const read = await classify?.({ question: SEND_SUBJECT_QUESTION, kinds: ["FUNDING", "INVESTOR", "OTHER"], text: text.filter(Boolean).join("\n") }).catch(() => null);
  // Unread, the operator reads it first; investor outreach only when it reads as funding. OTHER counts from 0.5: affiliate mails read 0.55-0.7, and no funding send of 30 days read OTHER.
  return INVESTOR_KINDS.has(kindWords[0]!) ? !read || read.kind === "FUNDING" : read?.kind !== "OTHER" || read.confidence < 0.5;
}

/** The action's own words: the pane instruction, a Space Control batch's prompts, or a review's edited text and note. */
export function sendActionText(action: NousDecision["action"]): string {
  if (action?.type === "PANE_TEXT") return action.text;
  if (action?.type === "SPACE_CONTROL") return action.actions.map((step) => typeof step.text === "string" ? step.text : "").filter(Boolean).join("\n");
  if (action?.type === "COPILOT") return [action.text, action.note].filter(Boolean).join("\n");
  return "";
}

/**
 * "May delete what Nous created" (`nous.mayDeleteOwn`, brief B; Nous 28/10: only what Nous itself created): a DESTRUCTIVE Space Control
 * batch whose every action deletes an Agent File or Media file by id, each one Nous published itself (space_agent_files_add:
 * `metadata.runtimeId` "nous", written only by the server). No count, age, room or daily cap (operator 31/10 16:07 BKK); the caller keeps
 * a copy of each first. Targets without such a record (operator files, pane output, clipboard records, rooms, tasks) stay the operator's.
 */
export const MAY_DELETE_OWN_ANSWER = "Approved by allowance mayDeleteOwn";
const OWN_DELETES = new Set(["files.delete", "media.delete"]);
export interface OwnArtifact { id: string; roomId: string | null; createdAt: string; deletedAt: string | null; metadata: Record<string, unknown> }

/** The artifact ids such a batch deletes (each once), or null when any action is something else. */
export function deleteOwnTargets(decision: Decision): string[] | null {
  const action = decision.action;
  if (decision.category !== "DESTRUCTIVE" || action?.type !== "SPACE_CONTROL") return null;
  const ids = action.actions.map((entry) => {
    const input = entry.input && typeof entry.input === "object" ? entry.input as Record<string, unknown> : {};
    const id = typeof entry.id === "string" ? entry.id : typeof input.id === "string" ? input.id : null;
    return entry.kind === "resource" && OWN_DELETES.has(String(entry.operation)) ? id : null;
  });
  return ids.every((id): id is string => Boolean(id)) ? [...new Set(ids)] : null;
}

export function mayDeleteOwnCovers(input: { decision: Decision; artifacts: Array<OwnArtifact | null> }): { covered: true; ids: string[] } | { covered: false; reason: string } {
  const ids = deleteOwnTargets(input.decision);
  if (!ids) return { covered: false, reason: "not a delete of Agent Files or Media by id (the only deletes it covers)" };
  for (const id of ids) {
    const artifact = input.artifacts.find((entry) => entry?.id === id);
    if (!artifact || artifact.deletedAt) return { covered: false, reason: `${id} has no record` };
    if (artifact.metadata.runtimeId !== "nous" || artifact.metadata.source !== "AGENT_OUTPUT") return { covered: false, reason: `${id} was not made by Nous` };
  }
  return { covered: true, ids };
}

/**
 * R27-1 (operator yes 2/2 on 1/11: decisions f913 pve snapshots, 8494 test VM 905): the same allowance covers test VMs/CTs and their
 * snapshots an agent pane created and recorded when it made them (scripts/space-test-resource.mjs: audit `test_resource.created`, stamped
 * with that pane by the server; Nous cannot write one). A DESTRUCTIVE PANE_TEXT prompt names every target in refs.testDeletes; each needs
 * such a record (a whole VM's record covers its snapshots), and the text removes nothing else. Anything else stays the operator's card.
 */
export const TEST_RESOURCE_CREATED = "test_resource.created";
export interface TestResourceRecord { id: string; host: string; vmid: number; snapshot: string | null; paneId: string | null }

export function testDeleteTargets(decision: Decision): NousTestTarget[] | null {
  const action = decision.action;
  return decision.category === "DESTRUCTIVE" && action?.type === "PANE_TEXT" && action.mode === "PROMPT" && decision.refs.testDeletes?.length
    ? decision.refs.testDeletes : null;
}

export const testTargetLabel = (target: NousTestTarget) => `${target.host} ${target.vmid}${target.snapshot ? `@${target.snapshot}` : ""}`;
/** What the text removes beyond its targets: other VM/CT ids, other snapshots, whole datasets, files, pools, volumes. */
// format: source-code
const BROAD_DELETE = /\brm\s+-\w*[rf]|\bzpool\s+(?:destroy|remove)|\blvremove\b|\bvgremove\b|\bwipefs\b|\bmkfs\b|\bpvesm\s+free\b|\bqm\s+disk\s+unlink\b/;

export function mayDeleteTestCovers(input: { decision: Decision; records: TestResourceRecord[] }): { covered: true; ids: string[]; keptIn: string } | { covered: false; reason: string } {
  const targets = testDeleteTargets(input.decision);
  const text = input.decision.action?.type === "PANE_TEXT" ? input.decision.action.text : "";
  if (!targets) return { covered: false, reason: "not a DESTRUCTIVE pane prompt naming refs.testDeletes" };
  const used = new Set<string>();
  for (const target of targets) {
    const record = input.records.find((entry) => entry.host === target.host && entry.vmid === target.vmid && (entry.snapshot === (target.snapshot ?? null) || (target.snapshot && entry.snapshot === null)));
    if (!record) return { covered: false, reason: `${testTargetLabel(target)} has no creation record of an agent pane (space-test-resource)` };
    if (!new RegExp(`\\b${target.vmid}\\b`).test(text) || (target.snapshot && !text.includes(target.snapshot))) return { covered: false, reason: `the text does not name ${testTargetLabel(target)}` };
    used.add(record.id);
  }
  const whole = new Set(targets.filter((target) => !target.snapshot).map((target) => target.vmid));
  const ids = new Set(targets.map((target) => target.vmid));
  const snapshots = new Set(targets.flatMap((target) => target.snapshot ? [target.snapshot] : []));
  const broad = BROAD_DELETE.exec(text);
  if (broad) return { covered: false, reason: `the text also runs "${broad[0]}"` };
  // format: source-code
  for (const match of text.matchAll(/\b(?:qm|pct)\s+destroy\s+(\d+)/g)) if (!whole.has(Number(match[1]))) return { covered: false, reason: `the text destroys ${match[1]}, not a whole VM/CT in refs.testDeletes` };
  // format: source-code
  for (const match of text.matchAll(/\b(?:qm|pct)\s+delsnapshot\s+(\d+)\s+([\w.:-]+)/g)) {
    if (!targets.some((target) => target.vmid === Number(match[1]) && (target.snapshot === match[2] || whole.has(target.vmid)))) return { covered: false, reason: `the text deletes snapshot ${match[2]} of ${match[1]}, not in refs.testDeletes` };
  }
  // ZFS: a snapshot (dataset@name) must be one of the targets'; a dataset of a VM disk must be one of their ids; a dataset without @ is never destroyed.
  for (const match of text.matchAll(/\/[\w.{},/-]*@([A-Za-z0-9_](?:[\w:-]|\.(?=[\w:-]))*)/g)) if (!snapshots.has(match[1]!)) return { covered: false, reason: `the text names snapshot @${match[1]}, not in refs.testDeletes` };
  // format: id-prefix
  for (const match of text.matchAll(/\b(?:vm|base|subvol)-(\d+)-disk/g)) if (!ids.has(Number(match[1]))) return { covered: false, reason: `the text names a disk of ${match[1]}, not in refs.testDeletes` };
  // format: source-code
  for (const match of text.matchAll(/\bzfs\s+destroy\s+(?:-\w+\s+)*([^\s`'";,]+)/g)) if (match[1]!.includes("/") && !match[1]!.includes("@")) return { covered: false, reason: `the text destroys the whole ZFS dataset ${match[1]}` };
  return { covered: true, ids: targets.map(testTargetLabel), keptIn: `records ${[...used].join(", ")}` };
}

/**
 * Audit §4 item 3 (plan clipboard:USQ6ktIIN_1D, 15/11: host cleanups were DESTRUCTIVE pane prompts the operator approved, e.g. 3ca0aa75):
 * "May clean regenerable system files" (`nous.mayCleanSystem`, default off). A DESTRUCTIVE PANE_TEXT prompt whose refs.cleanup names only
 * regenerable targets runs at once: our temp trees /tmp/space-* and /tmp/tmp.*, dangling docker images, the docker build cache. The text
 * must name each target and may delete nothing else (no other rm/find -delete path, no volume, container, snapshot, dataset, VM, git or SQL
 * delete, no prune --all). Worktrees, snapshots, images by name and anything else stay the operator's card.
 */
export const MAY_CLEAN_SYSTEM_ANSWER = "Approved by allowance mayCleanSystem";
const CLEAN_TMP = /^\/tmp\/(?:space-|tmp\.)[\w.*-]*(?:\/[\w.*-]+)*\/?$/;
const CLEAN_DOCKER = new Set(["docker image prune", "docker builder prune"]);
// format: source-code
const CLEAN_NEVER = /\b(?:zfs|zpool)\s+destroy|\b(?:qm|pct)\s+(?:destroy|delsnapshot)|\bdocker\s+(?:volume\s+(?:rm|prune)|system\s+prune|container\s+(?:rm|prune)|rm|rmi|image\s+rm)\b|--volumes|\bprune(?:\s+-[-\w=]+)*?\s+(?:-[a-zA-Z]*a[a-zA-Z]*|--all)\b|\bgit\s+(?:clean|reset|branch\s+-D|worktree\s+remove)|\bspace-worktree\s+(?:clean|remove)|\b(?:drop|truncate)\s+(?:table|database|schema)\b|\bdelete\s+from\b|\blvremove\b|\bvgremove\b|\bwipefs\b|\bmkfs\b|\bshred\b|\bunlink\b|\brmdir\b/i;

export function cleanupTargets(decision: Pick<Decision, "category" | "action" | "refs">): string[] | null {
  const action = decision.action;
  return decision.category === "DESTRUCTIVE" && action?.type === "PANE_TEXT" && action.mode === "PROMPT" && decision.refs.cleanup?.length ? decision.refs.cleanup : null;
}

export function mayCleanSystemCovers(decision: Pick<Decision, "category" | "action" | "refs">): { covered: true; targets: string[] } | { covered: false; reason: string } {
  const targets = cleanupTargets(decision);
  const text = decision.action?.type === "PANE_TEXT" ? decision.action.text : "";
  if (!targets) return { covered: false, reason: "not a DESTRUCTIVE pane prompt naming refs.cleanup" };
  // A target's * matches within one path segment; anything under a matched target is inside it.
  const glob = (target: string) => new RegExp(`^${target.replace(/\/$/, "").replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*")}(?:/.*)?$`);
  const tmpWords = [...text.matchAll(/\/tmp\/[^\s;&|,`'"]+/g)].map((match) => match[0].replace(/\.$/, ""));
  for (const target of targets) {
    if (target.includes("..") || !(CLEAN_TMP.test(target) || CLEAN_DOCKER.has(target))) return { covered: false, reason: `${target} is not a regenerable target (/tmp/space-*, /tmp/tmp.*, docker image prune, docker builder prune)` };
    if (!text.includes(target) && !(target.startsWith("/") && tmpWords.some((word) => glob(target).test(word)))) return { covered: false, reason: `the text does not name ${target}` };
  }
  const never = CLEAN_NEVER.exec(text);
  if (never) return { covered: false, reason: `the text also runs "${never[0]}"` };
  const paths = targets.filter((target) => target.startsWith("/"));
  const inside = (path: string) => !path.includes("..") && paths.some((target) => glob(target).test(path.replace(/\/$/, "")));
  // Every path an rm or a find … -delete touches must be one of the /tmp targets or under one.
  // Its words run to the end of the command or the sentence; path-like words only, since the prompt is prose for an agent.
  // DEV3D-033: quoted paths count, find -exec rm is a find -delete, and xargs rm or a cd (relative paths) are the operator's card.
  // DEV3D-041: -exec /bin/rm, -exec sudo rm and -ok rm are -exec rm; a bare cd goes home, so it is a cd away too.
  // format: source-code
  const away = /\bxargs\b[^\n;&|]*?\brm\b/.exec(text) ?? [...text.matchAll(/(?<![\w/-])cd(?:\s+['"]?([^\s;&|`'"]+)|\s*(?=$|[;&|\n]))/g)].find((match) => !match[1] || !inside(match[1]));
  if (away) return { covered: false, reason: `the text also runs "${away[0]}"` };
  // DEV3D-048: a lookahead, so a second rm later on the same line (next sentence) is checked too, and every start path of a find.
  for (const match of text.matchAll(/\brm\s+(?=([^\n;&|,`]*))/g)) {
    for (const arg of match[1]!.split(/\.(?:['"]?\s|['"]?$)/)[0]!.trim().split(/\s+/).map((word) => word.replace(/['"]/g, ""))) if (/^[/~$.*]|\//.test(arg) && !inside(arg)) return { covered: false, reason: `the text removes ${arg}, not in refs.cleanup` };
  }
  // format: source-code
  for (const match of text.matchAll(/\bfind\s+([^\n;&|`]*?)(?:\s+(?=-)[^\n;&|]*?)?-(?:delete\b|(?:exec|ok)(?:dir)?\s+(?:sudo\s+)?(?:\S*\/)?rm\b)/g)) {
    for (const start of match[1]!.trim().split(/\s+/).map((word) => word.replace(/['"]/g, ""))) if (!inside(start)) return { covered: false, reason: `the text deletes under ${start}, not in refs.cleanup` };
  }
  return { covered: true, targets };
}

/**
 * "May publish after a green lab proof" (`nous.mayPublish`, brief C): the operator's RELEASE_APPROVE of a train's candidate is given by
 * the server when the captain's lab proof names exactly that candidate and is green (every case PASS, a fresh install, CI green,
 * space-version verify, a rollback to the previous version that keeps the data written on the candidate (plan clipboard:wlUxcV7ZoUHe
 * §3.6), no unapproved Warm change). Nothing else (operator 31/10 16:07 BKK: no security-scan, joined-commit or 24-hour
 * rule). Hotfixes, promotes and every other RELEASE decision stay the operator's.
 */
export const MAY_PUBLISH_ANSWER = "Approved by allowance mayPublish";
export interface PublishFacts {
  train: Pick<ReleaseTrain, "product" | "status" | "sourceSha" | "approvedSha" | "lab"> & { version?: string } | null;
}

export function mayPublishProduct(decision: Pick<NousDecision, "category" | "action">): string | null {
  return decision.category === "RELEASE" && decision.action?.type === "RELEASE_APPROVE" ? decision.action.product : null;
}

export function mayPublishCovers(input: { decision: Pick<NousDecision, "category" | "action">; facts: PublishFacts }): { covered: true; product: string; sourceSha: string } | { covered: false; reason: string } {
  const product = mayPublishProduct(input.decision);
  if (!product) return { covered: false, reason: "not a release train approval (RELEASE_APPROVE), the only release it covers" };
  const { train } = input.facts;
  if (!train || train.status !== "OPEN" || !train.sourceSha) return { covered: false, reason: `${product} has no open train with a candidate` };
  if (train.approvedSha === train.sourceSha) return { covered: false, reason: "this candidate is already approved" };
  const lab = train.lab;
  if (!lab || lab.sourceSha !== train.sourceSha) return { covered: false, reason: `no lab proof recorded for candidate ${train.sourceSha.slice(0, 10)}` };
  const red = [!lab.allCasesPass && "not every case PASS", !lab.freshInstall && "no fresh install", !lab.ciGreen && "CI not green",
    !lab.versionVerified && "space-version verify not passed", !lab.rollbackKeepsData && "rollback to the previous version not proven to keep data", lab.warm === "UNAPPROVED" && "an unapproved Warm change"].filter(Boolean);
  if (red.length) return { covered: false, reason: `the lab proof is not green: ${red.join(", ")}` };
  return { covered: true, product, sourceSha: train.sourceSha };
}

/**
 * "May run guarded host restarts" (R16-1, nous.mayRestartHosts): a RELEASE ask whose PANE_TEXT gives the guarded command
 * `server-ops restart browser-host|pane-hosts` for exactly one of the two hosts runs with no card. No time window, per-commit or stable-HEAD rule (operator 31/10 16:07 BKK). The technical
 * preconditions (the stable queue idle, no browser held, no CLI pane in a turn for the pane host) only make it wait: Space holds it
 * with no card and the minute tick (recheckRestarts) runs it once they clear. Unknown facts wait too.
 */
export const MAY_RESTART_HOSTS_ANSWER = "Approved by allowance mayRestartHosts";
/** The body line of a restart the allowance holds for its preconditions; the minute tick runs it, and Nous cannot write it itself. */
export const MAY_RESTART_HOLD_LINE = NOUS_RESTART_HOLD_LINE;
export type RestartHost = "BROWSER_HOST" | "PANE_HOST";
export interface RestartFacts {
  /** The stable merge queue holds no ticket in flight; null when it could not be read. */
  stableQueueIdle: boolean | null;
  /** Live pane browsers with an open handoff, a control lease or a Vault fence; null when the census failed. */
  browsersHeld: number | null;
  /** CLI panes in the middle of a turn (the pane host restart only); null when a pane could not be read. */
  panesMidTurn: number | null;
}

/**
 * Operator 31/10 17:00 BKK: only the stable queue deploys onto stable's hosts; the dev queue (busy almost all the time) never touches
 * stable's Browser Host or pane host (dev runs no Browser Host), so it never holds a restart.
 */
export function stableQueueIdle(queues: Array<{ name: string; report: { available: boolean; active: unknown[]; current: unknown } | null }> | null): boolean | null {
  const stable = queues?.find((queue) => queue.name === "stable")?.report;
  return stable?.available ? !stable.active.length && !stable.current : null;
}

const RESTART_SERVICE: Record<string, RestartHost> = { "browser-host": "BROWSER_HOST", "pane-hosts": "PANE_HOST" };
/** The one host the text restarts, read from Space's own guarded command (space-admin-action.mjs), never from the prose around it. */
export function restartHostOf(decision: Pick<NousDecision, "category" | "action">): RestartHost | null {
  if (decision.category !== "RELEASE" || decision.action?.type !== "PANE_TEXT") return null;
  // format: source-code
  const services = new Set([...decision.action.text.matchAll(/\bserver-ops\s+restart\s+(browser-host|pane-hosts)(?![\w-])/g)].map((match) => match[1]!));
  return services.size === 1 ? RESTART_SERVICE[[...services][0]!]! : null;
}

/** The commit the restart names, for the record only (null: none named). */
export const restartCommit = (text: string) => /\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/i.exec(text)?.[0]?.toLowerCase() ?? null;

export function mayRestartHostsCovers(input: { decision: Pick<NousDecision, "category" | "action">; facts: RestartFacts }):
  { covered: true; host: RestartHost; commit: string | null } | { covered: false; waits: boolean; reason: string } {
  const host = restartHostOf(input.decision);
  if (!host || input.decision.action?.type !== "PANE_TEXT") return { covered: false, waits: false, reason: "not a guarded restart of the Browser Host or the pane host" };
  const { stableQueueIdle: stableIdle, browsersHeld, panesMidTurn } = input.facts;
  const wait = (reason: string) => ({ covered: false as const, waits: true, reason });
  if (stableIdle !== true) return wait(stableIdle === null ? "the stable merge queue could not be read" : "the stable merge queue has a ticket in flight");
  if (browsersHeld === null) return wait("the browser census could not be read");
  if (browsersHeld > 0) return wait(`${browsersHeld} pane browser${browsersHeld === 1 ? " holds" : "s hold"} a handoff, a lease or a Vault fence`);
  if (host === "PANE_HOST" && panesMidTurn !== 0) return wait(panesMidTurn === null ? "the CLI panes could not be read" : `${panesMidTurn} CLI pane${panesMidTurn === 1 ? " is" : "s are"} in a turn`);
  return { covered: true, host, commit: restartCommit(input.decision.action.text) };
}

/**
 * "Never buy" (`nous.neverBuy`, audit §4 item 4, plan USQ6ktIIN_1D; operator rule «Ποτέ αγορά, πάντα δωρεάν διαδρομή», Space Memory 53425f72,
 * his «Καμία αγορά» to the Connects question 787e0034 of 14/11): a question whether to buy, top up, subscribe to or renew something paid
 * is not raised; it is answered "no purchase" at once and the task takes the free route. A Nous ask says so itself (`effects`: PURCHASE);
 * a pane's or copilot's card is read by the model (`purchaseCard`).
 */
export const NEVER_BUY_ANSWER = 'No purchase (your "Never buy" rule): take the free route.';
// 23/12, stable: of the 27 cards the old buy words declined, about half were a customer's dispute, a filled sale listing, a bill or a failed charge.
const PURCHASE_QUESTION = `The text is one question or request a software agent puts to its operator. What does a yes to it do? PURCHASE: it only spends the operator's money on something new: buys, tops up, subscribes to or renews something paid, pays a sign-up or listing-promotion fee, or picks which paid option to take. OTHER: anything else, also when it names money or a price: paying a bill or debt already owed, a mail about a failed, blocked or disputed payment and what to do with it, a refund, a customer who pays or an order, the operator's own sale, offer or listing, a form that is filled in, free credits, a grant or a free application, a question about what the operator already has, a sign-in, CAPTCHA or identity check even with a payment beside it, or a status report.`;
/** Whether a card only asks to buy. Unread or unsure, it is no purchase: the card reaches the operator. */
export async function purchaseCard(question: string, classify?: TextClassify): Promise<boolean> {
  return readsAs("PURCHASE", PURCHASE_QUESTION, question, classify);
}
// Operator 29/11: what "May send to third parties" lets Nous lift (a HARD_BOUNCE our setup caused) lives with the other allowances.
export { mailSuppressionLiftHandler } from "./mail-suppression-lift.js";
