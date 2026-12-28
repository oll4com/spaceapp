import { sendApprovedMail } from "./mail-tools.js";
import type { NousActionResult } from "./decision-outcome.js";
import { marketingStaleHeld } from "./copilot-actions.js";
import type { createApprovedPaneDelivery } from "./approved-pane-delivery.js";
import { freelanceLeadDecisionSchema, freelanceMessageReviewDecisionSchema, jobApplyReviewDecideSchema, mailCopilotReviewDecideSchema, mailRuleDecisionSchema, marketingPostReviewDecisionSchema, SPACE_INSTALL_ROOT, type NousDecision, type Pane } from "@space/contracts";
import type { RailAnswerBy } from "@space/db";
import { autoAnswered } from "./predictions.js";
import type { ReleaseTrainInput } from "../release-trains.js";
import { paneLabel } from "./digest.js";
import type { createHeldDispatch } from "./held-dispatch.js";
import { OPERATOR_READS_ACCOUNT_HELD, operatorReadsAccount } from "./allowances.js";
import { confirmedControlBatch, failedFirst } from "./tools.js";
import { allowPaneQueueCommand } from "../queue-operator-grants.js";
import { reinstallVaultBroker } from "../service-restarts.js";
import { runRootGuard } from "../root-guard.js";
import { openRootSession } from "../root-session.js";
import type { OperatorPress } from "./irreversible-yes.js";
import { ownerOf } from "../pane-reports.js";
import type { NousWiringOptions } from "./wiring-options.js";

export interface ExecuteActionDeps {
  options: NousWiringOptions;
  held: ReturnType<typeof createHeldDispatch> | null;
  approvedPane: Pick<ReturnType<typeof createApprovedPaneDelivery>, "answer">;
  ownerPanes: (owner: string, mode: Pane["mode"]) => Promise<Pane[]>;
}

/** The action of a decision the operator approved; the server runs exactly this, as the operator. `retry`: re-run on that approval (approved-pane-delivery.ts). */
export async function executeNousAction({ options, held, approvedPane, ownerPanes }: ExecuteActionDeps, decision: NousDecision, retry = false, railBy?: RailAnswerBy, press?: OperatorPress): Promise<NousActionResult> {
  const { store } = options;
  const action = decision.action!;
  const owner = decision.ownerUserId;
  // An approved send answering a mail thread holds itself when a reply went out there after it was asked; a Needs you card's copilot decision (decideCopilot) carries no refs (queue item 27).
  const thread = decision.refs?.mailThread;
  if (decision.category === "EXTERNAL" && thread && options.copilots.mail) {
    const [reply] = await options.copilots.mail.threadReplies(owner, thread.account, thread.threadId, decision.createdAt).catch(() => []);
    if (reply) return { outcomeCode: "NOT_SENT", outcome: `Held, nothing sent: a ${reply.action.toLowerCase()} went out in that ${thread.account} thread at ${reply.occurredAt.slice(0, 16).replace("T", " ")} UTC `
      + `(${reply.actor === "OPERATOR" ? "by the operator" : reply.actor === "AGENT" ? "by an agent" : "by Space"}) after this was asked. Read the thread before asking again.` };
  }
  if (action.type === "PANE_TEXT") {
    const pane = await store.getPane(action.paneId);
    const room = await store.getRoom(pane.roomId);
    if (ownerOf(room) !== owner) throw new Error("That pane is not in one of your rooms."); // 5/12 (0ee08543): a pane moved to another of the owner's rooms after the ask keeps its id
    if (action.mode === "PROMPT") {
      // A promote or hotfix approval the operator approved: the pane gets that one operator grant (queue-operator-grants.ts).
      if (decision.category === "RELEASE") allowPaneQueueCommand(pane.id, action.text, `nous-decision:${decision.id}`);
      const ctx = { roomId: room.id, agentPaneId: "", actorId: owner, requestId: `nous:${decision.id}`, traceId: `nous:${decision.id}`, confirmed: true };
      // R10-16: a pane closed since the ask (or asked closed) reopens first, its CLI started, and gets the text at its prompt.
      let reopened = "";
      if (pane.isClosed) {
        const actions = [{ kind: "pane", operation: pane.mode === "TERMINAL" ? "reopen" : "start", target: { paneIds: [pane.id], state: "ALL" }, when: "NOW" }];
        const opened = await options.roomTools.execute("space_control", { tool: "space_execute", arguments: { actions } }, ctx);
        // Slice 19: the failed action's reason, not the Space Control receipt JSON.
        if (!opened.ok) throw new Error(`${paneLabel(pane)} is closed and did not reopen: ${opened.refused ?? (failedFirst(opened, actions).result.split("\n")[0] || opened.display)}`);
        reopened = `Reopened ${paneLabel(pane)}; `;
      }
      const outcome = await options.roomTools.execute("send_to_pane", { panes: [pane.id], text: action.text }, ctx);
      // R11-2: a pane mid-turn or just reopened gets the approved text at its next empty prompt through the held queue, never a failed decision; the queue writes its outcome.
      const busy = reopened !== "" || (["PANE_BUSY", "INPUT_NOT_READY", "TURN_UNKNOWN"] as unknown[]).includes(outcome.holdCode);
      if (!outcome.ok && busy && held) {
        await held.hold(owner, { roomId: room.id, roomName: room.name, paneId: pane.id, paneName: paneLabel(pane) }, action.text, "normal", undefined, undefined, decision.id);
        return { outcome: `${reopened}Held for ${paneLabel(pane)}'s prompt: typed after its turn (3 tries), the decision stays approved.`, outcomeCode: "HELD" };
      }
      if (!outcome.ok) throw new Error(outcome.result || outcome.display);
      return `${reopened}Sent to ${paneLabel(pane)} in ${room.name}.`;
    }
    // Operator nous_msg:1d430271: an approved answer reaches its pane, as its prompt when the question is gone; only an ended or other CLI fails it, loudly.
    return approvedPane.answer(decision, room, pane, retry);
  }
  if (action.type === "SPACE_CONTROL") {
    const room = await store.getRoom(action.roomId);
    if (ownerOf(room) !== owner) throw new Error("That room is not one of your rooms.");
    // On the operator's yes the batch runs confirmed; a deploy stays refused by the Room Agent's own check.
    const outcome = await options.roomTools.execute("space_control", { tool: "space_execute", arguments: { actions: confirmedControlBatch(action.actions, decision.id) } }, {
      roomId: room.id, agentPaneId: "", actorId: owner, requestId: `nous:${decision.id}`, traceId: `nous:${decision.id}`, confirmed: true });
    if (!outcome.ok) throw new Error(outcome.refused ?? (outcome.result || outcome.display));
    return `${outcome.display} in ${room.name}.`;
  }
  if (action.type === "VAULT_BROKER_REINSTALL") return (options.vaultBrokerReinstall ?? reinstallVaultBroker)(); if (action.type === "PUBLIC_SITE") return options.publicSites ? options.publicSites.approve(owner, action.siteId) : Promise.reject(new Error("Public sites are not available."));
  if (action.type === "ROOT_COMMAND") {
    if (!press) throw new Error("A root command runs only on the operator's own press.");
    const ran = await runRootGuard(action.action, action.args, press.grant, action.host);
    const { code } = ran;
    const session = code === 0 && action.action === "host.root-session" ? await openRootSession(store, action.args[0]!) : null;
    const text = session ? "The CLI ROOT pane is open to the agent that asked for 15 minutes; closing or restarting that pane ends it." : ran.text;
    const { paneId, roomId } = decision.refs;
    // The agent that asked gets its result as a prompt, through the same path as an approved pane text.
    const told = paneId && roomId ? await executeNousAction({ options, held, approvedPane, ownerPanes },
      { ...decision, category: "DIRECTION", action: { type: "PANE_TEXT", roomId, paneId, mode: "PROMPT", text: `The operator approved your root command (${decision.id}).\n${text}`
        + (session ? `\nType there and read its screen: node ${SPACE_INSTALL_ROOT}/scripts/space-admin-action.mjs root-input ${session} '<text>' (without a text it only reads).` : "") } })
      .then(() => "", (error: Error) => `\nThe pane that asked was not told: ${error.message.slice(0, 200)}`) : "";
    if (code !== 0) throw new Error(text + told);
    return text + told;
  }
  if (action.type === "MAIL_SEND") return sendApprovedMail(options.copilots.mail, owner, action, decision.id);
  if (action.type === "RELEASE_APPROVE") {
    await options.releaseTrain({ op: "approve" as ReleaseTrainInput["op"], product: action.product }, { roomId: "", pane: null, paneSelf: false, operatorApproved: true });
    return `Approved the ${action.product} release train at its candidate commit.`;
  }
  const { mail, marketing, freelance, job, security, monitoring } = options.copilots;
  const pane = action.paneId ? await Promise.resolve().then(() => store.getPane(action.paneId!)).catch(() => null) : null;
  if (pane && ownerOf(await store.getRoom(pane.roomId)) !== owner) throw new Error("That pane is not in one of your rooms.");
  const note = action.note ? { note: action.note } : {};
  // A Needs you click is the operator's answer, already its own NEEDS_YOU ledger row; a Nous decision (approved or by allowance) is in the ledger as Nous's.
  const by: RailAnswerBy = railBy ?? (decision.id.startsWith("needs-you:") ? "card" : "nous");
  switch (`${action.copilot}:${action.item}`) {
    case "MAIL:REVIEW": {
      const mailPane = pane ?? (await ownerPanes(owner, "MAIL_COPILOT"))[0];
      if (!mail || !mailPane) throw new Error("No Mail Copilot pane is open.");
      if (autoAnswered(decision) && (action.decision === "approve" || action.decision === "edit") && operatorReadsAccount(await mail.reviewSenders(owner, action.itemId, action.decision === "edit" ? action.text : undefined))) throw new Error(OPERATOR_READS_ACCOUNT_HELD);
      await mail.decideReview(owner, mailPane, mailCopilotReviewDecideSchema.parse({ reviewId: action.itemId, decision: action.decision, ...(action.text ? { text: action.text } : {}), ...note }), by);
      break;
    }
    case "MAIL:CAMPAIGN": {
      // Only on the operator's yes: a Needs you click (decideCopilot, id needs-you:) or an approved Nous decision.
      if (!options.copilots.mailCampaigns || (action.decision !== "approve" && action.decision !== "cancel")) throw new Error("Unknown mail campaign decision.");
      const byNeedsYou = decision.id.startsWith("needs-you:");
      return options.copilots.mailCampaigns.decide(owner, action.itemId, action.decision, { who: owner, via: byNeedsYou ? "RAIL" : "NOUS", decisionId: byNeedsYou ? null : decision.id,
        ...(action.note ? { note: action.note } : {}) });
    }
    case "MAIL:RULE":
      if (!mail) throw new Error("Mail Copilot is not available.");
      await mail.decideRule(owner, pane, action.itemId, mailRuleDecisionSchema.parse({ decision: action.decision }), by);
      break;
    case "MARKETING:REVIEW":
      if (!marketing) throw new Error("Marketing Copilot is not available.");
      try {
        await marketing.decideReview(owner, pane, action.itemId, marketingPostReviewDecisionSchema.parse({ decision: action.decision, ...(action.text ? { body: action.text } : {}), ...(action.scheduledAt ? { scheduledAt: action.scheduledAt } : {}), ...note }), by);
      } catch (error) {
        // A Needs you click keeps its 409 with the reason; a Nous decision answered after the post went stale is held (marketingStaleHeld).
        const held = by === "nous" ? marketingStaleHeld(error) : null;
        if (held) return { outcome: held, outcomeCode: "ITEM_STALE" };
        throw error;
      }
      break;
    case "MARKETING:CAMPAIGN":
      if (!marketing || !["approve", "complete", "cancel"].includes(action.decision)) throw new Error("Unknown campaign decision.");
      await marketing.decideCampaign(owner, pane, action.itemId, action.decision as "approve" | "complete" | "cancel", by);
      break;
    case "MARKETING:RULE":
    case "FREELANCE:RULE": {
      const service = action.copilot === "MARKETING" ? marketing : freelance;
      if (!service || !["approve", "reject", "retire"].includes(action.decision)) throw new Error("Unknown rule decision.");
      await service.decideRule(owner, pane, action.itemId, action.decision as "approve" | "reject" | "retire", by);
      break;
    }
    case "FREELANCE:REVIEW":
      if (!freelance) throw new Error("Freelance Copilot is not available.");
      await freelance.decideReview(owner, pane, action.itemId, freelanceMessageReviewDecisionSchema.parse({ decision: action.decision, ...(action.text ? { body: action.text } : {}), ...note }), by);
      break;
    case "FREELANCE:LEAD":
      if (!freelance) throw new Error("Freelance Copilot is not available.");
      await freelance.decideLead(owner, pane, action.itemId, freelanceLeadDecisionSchema.parse({ decision: action.decision, ...note }), by);
      break;
    case "SECURITY:REVIEW": {
      // Runs only after a person's yes (the decision route): the held change starts when the copilot's agent takes it.
      let reviewPane = pane;
      if (!reviewPane) for (const candidate of await ownerPanes(owner, "SECURITY_COPILOT")) if (security && (await security.items(owner, candidate)).reviews.some((review) => review.id === action.itemId)) { reviewPane = candidate; break; }
      if (!security || !reviewPane || !["approve", "decline"].includes(action.decision)) throw new Error("That Security Copilot change is not waiting any more, or the decision is not approve or decline.");
      await security.decideReview(owner, reviewPane, action.itemId, { approve: action.decision === "approve", ...(action.note ? { note: action.note } : {}) }, by);
      break;
    }
    case "MONITORING:REVIEW": {
      // Runs only after a person's yes (the decision route): the held change starts when the copilot's agent takes it.
      let reviewPane = pane;
      if (!reviewPane) for (const candidate of await ownerPanes(owner, "MONITORING_COPILOT")) if (monitoring && (await monitoring.items(owner, candidate)).reviews.some((review) => review.id === action.itemId)) { reviewPane = candidate; break; }
      if (!monitoring || !reviewPane || !["approve", "decline"].includes(action.decision)) throw new Error("That Monitoring Copilot change is not waiting any more, or the decision is not approve or decline.");
      await monitoring.decideReview(owner, reviewPane, action.itemId, { approve: action.decision === "approve", ...(action.note ? { note: action.note } : {}) });
      break;
    }
    case "JOB:REVIEW": {
      const item = job ? (await job.pendingItems(owner, null)).find((entry) => entry.kind === "REVIEW" && entry.id === action.itemId) : null;
      if (!job || !item?.applicationId) throw new Error("That Job Copilot review is not waiting any more.");
      await job.decideReview(owner, item.applicationId, jobApplyReviewDecideSchema.parse({ reviewId: action.itemId, decision: action.decision, ...note }), {}, by);
      break;
    }
    default:
      throw new Error(`Nous cannot decide a ${action.copilot.toLowerCase()} ${action.item.toLowerCase()}.`);
  }
  return `The ${action.copilot.toLowerCase()} copilot's ${action.item.toLowerCase()} was ${action.decision === "approve" ? "approved" : action.decision}.`;
}
