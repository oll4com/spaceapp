import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  isNousApproval, NEEDS_YOU_GO_NOW, needsYouAnswerKind, needsYouAsk, needsYouBack, needsYouOptionById, needsYouOptionId, NOTIFICATION_SOURCE_LABELS, needsYouTimingNow, notificationAnswerInputSchema, notificationIdSchema, nousCopilotSchema, nousPaneBoardAnswerInputSchema, nousPaneBoardRefreshInputSchema,
  type NotificationAnswerResult, type NotificationStatus, type NousCopilot, type NousDecisionAction, type NousMessage, type NousPaneBoardAnswerResult, type Pane, type Room,
  type NeedsYouBack, type NeedsYouBackKind, type NousClientContext, type SpaceNotification,
  MAIL_FLAG_YES_NO, mailFlagFixNote, needsYouApprovalRate, needsYouApproved, needsYouReviewKind, type NeedsYouApprovalRate, type NotificationListQuery
} from "@space/contracts";
import type { NewNousLedgerRow, RailAnswerBy } from "@space/db";
import { redactMemoryText, SpaceConflictError, SpaceNotFoundError } from "@space/runtime";
import { allowPaneQueueCommand, grantsFromOperatorLine, noteOperatorPromoteLine } from "../queue-operator-grants.js";
import { requestNousClient } from "../request-helpers.js";
import { roomQuestionKeys } from "../room-agent-event-routing.js";
import { PLAN_DO_IT_YOURSELF } from "./plan-needs-you.js";
import { paneLabel } from "./digest.js";
import type { PaneBoardService } from "./pane-board.js";
import { declaredHands } from "./operator-hands.js";
import { cardOptionMatched, MFA_ASK } from "./predictions.js";
import { NEEDS_YOU_BACK_NOBODY, needsYouBackKind, needsYouBackNousLine, needsYouBackNousNote, needsYouBackPaneNote } from "../notifications/needs-you-back.js";
import { handsOnlyAsk, NEVER_BUY_ANSWER, purchaseAsk } from "./allowances.js";
import type { NousToolOutcome } from "./tools.js";
import { CARD_ANSWER, FROM_PHONE, NOT_TYPED, SPACE_ANSWERED } from "../space-lines.js";

export interface PaneBoardRouteDeps {
  routeOptions: Record<string, unknown>;
  owner(request: FastifyRequest): Promise<string>;
  assertPerson(request: FastifyRequest): void;
  parseBody<TSchema extends z.ZodTypeAny>(schema: TSchema, body: unknown): z.infer<TSchema>;
  parseQuery<TSchema extends z.ZodTypeAny>(schema: TSchema, query: unknown): z.infer<TSchema>;
  board: PaneBoardService;
  /** One of the owner's open panes with its room; null when it is not theirs or gone. */
  pane(owner: string, paneId: string): Promise<{ room: Room; pane: Pane } | null>;
  /** Whether a Room Agent monitor event is still open (its pane still waits at that question). Absent: a question card's pick goes to Nous. */
  roomEventOpen?(eventId: string): Promise<boolean>;
  /** Nous's space_answer_pane path: critical prompts come back refused. */
  answerPrompt(owner: string, room: Room, pane: Pane, answer: string, submit?: boolean): Promise<NousToolOutcome>;
  /** The copilot's own answer path (Nous's space_copilot_answer), as the operator. */
  answerCopilot(owner: string, input: { copilot: NousCopilot; questionId: string; paneId: string; answer: string; railBy?: RailAnswerBy }): Promise<string>;
  /** The operator's message to Nous; it starts a Nous turn. */
  send(owner: string, content: string, options: { person: boolean; refs?: { roomId: string; paneId: string }; client?: NousClientContext; mobile?: { device: string; scopes: string[] } }): Promise<NousMessage>;
  /** Needs you as questions (plan clipboard:5AQvaoSR-IZa): the record, and its forward-only status with the answer kept in its payload. */
  notifications: {
    get(owner: string, id: string): Promise<SpaceNotification | null>;
    setStatus(owner: string, id: string, status: Exclude<NotificationStatus, "OPEN">, payload?: Record<string, unknown>): Promise<SpaceNotification | null>;
    /** R13-6: an answer that failed is kept on the waiting record. */
    addPayload?(owner: string, id: string, payload: Record<string, unknown>, closed?: boolean): Promise<SpaceNotification | null>;
    list?(owner: string, query: NotificationListQuery): Promise<SpaceNotification[]>;
  };
  /** R13-6: one line in Nous's inbox (deduplicated by key). */
  inbox?(owner: string, key: string, line: string): Promise<void>;
  /** Whether Nous is on for this owner: a question back nobody else can reply to is then Nous's (stage 4). Absent: on. */
  nousOn?(owner: string): Promise<boolean>;
  /** Clears a plan's wait on the operator (Approve on its Needs you card); false when it did not wait on them. */
  unblockPlan?(owner: string, planId: string): Promise<boolean>;
  /** What the plan a card asks for waits on the operator for (`PlanNeedsYou.waitOf`): kept with the answer, so that wait is not asked again. */
  planWait?(owner: string, record: SpaceNotification): Promise<string | null>;
  /** Nous's space_send_to_pane path: the pane's next prompt (after its turn, held until it is at a prompt; critical text comes back refused). */
  sendToPane(owner: string, room: Room, pane: Pane, text: string): Promise<NousToolOutcome>;
  /** R27-3: types a one-time code into the pane now (`typeCodeNow`); why it did not arrive, or null. */
  typeCode(owner: string, room: Room, pane: Pane, text: string): Promise<string | null>;
  /** A copilot's review, rule or campaign decided as the operator: the server code an approved Nous COPILOT decision runs. */
  /** `by` is who answered the card: "card" the operator, "space" Space by a standing rule (the rail event records it). */
  decideCopilot(owner: string, action: Extract<NousDecisionAction, { type: "COPILOT" }>, by?: RailAnswerBy): Promise<string>;
  /** Stores a kind in the operator's Always-approve list (Settings shows it and "Ask me again" removes it); the kinds stored. */
  rememberAlways(owner: string, kind: { key: string; label: string }): Promise<void>;
  alwaysKinds(owner: string): Promise<string[]>;
  /** Audit §4 item 4: the operator's "Never buy" switch (Settings → Nous). */
  neverBuy?(owner: string): Promise<boolean>;
  /** R16-3: the owner's quiet hours now (hands wait for the morning then). */
  quiet?(owner: string): Promise<boolean>;
  /** Goal 7365014c-e: one decision-ledger row per operator answer. */
  ledger?(owner: string, row: Omit<NewNousLedgerRow, "ownerUserId">): Promise<void>;
  /** Operator 14/12: the ledger's answers of one source and kinds since a time, and the Settings rate at which Space approves a review kind. */
  ledgerAnswers?(owner: string, source: string, kinds: string[], since: string): Promise<string[]>;
  learnedApprovePercent?(owner: string): Promise<number>;
  /** Mail Copilot's Send to AI for one thread; null when Mail Copilot is not here. */
  requestMailFix?(owner: string, pane: Pane, input: { account: string; threadId: string; note: string }): Promise<void>;
  /** R20-9: a brief to a Marketing or Freelance Copilot pane (a redraft of its review with the operator's note). */
  briefCopilot?(owner: string, pane: Pane, text: string): Promise<string>;
}

const notificationParams = z.object({ id: notificationIdSchema }).strict();
/** The acceptance rate's window, the base rate's (R16-9). */
const LEARN_WINDOW_MS = 30 * 86_400_000;

const paneParams = z.object({ paneId: z.string().min(1).max(200) }).strict();
/** The Mail Copilot flag's "the operator did it" option (mail-copilot/notify.ts). */
const MAIL_HANDLED = "I handled it";

/**
 * The pane board (plan clipboard:Y9cgKVHFaHrr): the board, its Refresh, and one reply per pane. A reply answers a waiting CLI
 * prompt through Nous's own path (a critical prompt goes to Nous instead), a copilot question through the copilot's answer, and
 * anything else reaches Nous as the operator's message about that pane.
 */
export function registerNousPaneBoardRoutes(app: FastifyInstance, deps: PaneBoardRouteDeps) {
  const { routeOptions, parseBody, parseQuery } = deps;

  app.get("/api/nous/pane-board", routeOptions, async (request) => ({ board: await deps.board.board(await deps.owner(request)) }));

  app.post("/api/nous/pane-board/refresh", routeOptions, async (request, reply) => {
    const owner = await deps.owner(request);
    // A refresh spends a model call: a person at the dock only, never an agent's session.
    deps.assertPerson(request);
    const input = parseBody(nousPaneBoardRefreshInputSchema, request.body ?? {});
    if (input.paneId && !(await deps.pane(owner, input.paneId))) throw new SpaceNotFoundError("That pane is not open in one of your rooms.");
    // The run takes up to a few minutes; new lines reach the board through NOUS_PANE_BOARD_UPDATED.
    void deps.board.tick(owner, { force: input.paneId ? new Set([input.paneId]) : "ALL" }).catch((error: unknown) => request.log.warn({ err: error }, "Pane board refresh failed."));
    return reply.code(202).send({ started: true });
  });

  app.post("/api/nous/pane-board/:paneId/answer", routeOptions, async (request): Promise<NousPaneBoardAnswerResult> => {
    const owner = await deps.owner(request);
    const { paneId } = parseQuery(paneParams, request.params);
    const input = parseBody(nousPaneBoardAnswerInputSchema, request.body);
    const found = await deps.pane(owner, paneId);
    if (!found) throw new SpaceNotFoundError("That pane is not open in one of your rooms.");
    const { room, pane } = found;
    const refs = { roomId: room.id, paneId: pane.id };
    const label = `[${room.name} · ${paneLabel(pane)}]`;
    let person = true;
    try { deps.assertPerson(request); } catch { person = false; }
    // The operator's own reply asking this pane to promote holds its promote grant, however the reply is routed (2026-10-21).
    if (person && grantsFromOperatorLine(request)) noteOperatorPromoteLine(pane.id, input.text, "pane-board");
    // From a phone Space types into no pane and answers no copilot (security review P1-1): Nous takes the operator's answer.
    const mobile = request.mobileDevice ? { device: request.mobileDevice.id, scopes: request.mobileDevice.scopes } : undefined;
    if (mobile && (input.target.kind === "PROMPT" || input.target.kind === "COPILOT_QUESTION")) {
      await deps.send(owner, `${label} My answer from my phone to this pane's ${input.target.kind === "PROMPT" ? "prompt" : "copilot question"}: ${input.text}`,
        { person, refs, client: requestNousClient(request), mobile });
      return { routed: "NOUS", display: `Sent to Nous: from a phone, Space types nothing into ${paneLabel(pane)}.` };
    }
    if (input.target.kind === "PROMPT") {
      deps.assertPerson(request);
      const outcome = await deps.answerPrompt(owner, room, pane, input.text);
      if (outcome.ok) return { routed: "PROMPT", display: outcome.display };
      if (!outcome.refused) throw new SpaceConflictError(outcome.display);
      // A critical prompt (a release, a delete, a send to third parties) is never typed from here: Nous takes the operator's answer.
      await deps.send(owner, `${label} ${CARD_ANSWER} to this pane's prompt: ${input.text}\n(${NOT_TYPED}: ${outcome.result})`, { person: true, refs, client: requestNousClient(request) });
      return { routed: "NOUS", display: `Sent to Nous: ${paneLabel(pane)}'s prompt needs its check first.` };
    }
    if (input.target.kind === "COPILOT_QUESTION") {
      deps.assertPerson(request);
      const copilot = nousCopilotSchema.parse(input.target.copilot);
      return { routed: "COPILOT_QUESTION", display: await deps.answerCopilot(owner, { copilot, questionId: input.target.questionId, paneId: pane.id, answer: input.text }) };
    }
    await deps.send(owner, `${label} ${input.text}`, { person, refs, ...(person ? { client: requestNousClient(request) } : {}), ...(mobile ? { mobile } : {}) });
    return { routed: "NOUS", display: `Sent to Nous about ${paneLabel(pane)}.` };
  });

  /**
   * Needs you as questions (operator request 2026-10-27, plan clipboard:5AQvaoSR-IZa): the operator answers a needs-you record from its card,
   * like a Nous decision, without visiting the pane. The record's ask names where the answer goes; a person's session only.
   */
  app.post("/api/notifications/:id/answer", routeOptions, async (request): Promise<NotificationAnswerResult> =>
    operatorAnswer(request, parseQuery(notificationParams, request.params).id, parseBody(notificationAnswerInputSchema, request.body)));

  /** The operator's answer to a needs-you record, from its card or the unified inbox (plan clipboard:aE7U1J_gU9OV): one path. */
  async function operatorAnswer(request: FastifyRequest, id: string, picked: z.infer<typeof notificationAnswerInputSchema>): Promise<NotificationAnswerResult> {
    const owner = await deps.owner(request);
    deps.assertPerson(request);
    const record = await deps.notifications.get(owner, id);
    if (!record) throw new SpaceNotFoundError("That notification does not exist.");
    // Φ1.3: the card's option by its id; an id the ask does not list, or a label that disagrees with it, is refused.
    const { optionId, ...input } = picked;
    if (optionId) {
      const option = needsYouOptionById(needsYouAsk(record), optionId);
      if (!option || (input.option && input.option !== option)) throw new SpaceConflictError("That is not one of this question's answers.");
      input.option = option;
    }
    const kind = input.always ? needsYouAnswerKind(record) : null;
    // Operator 21/12: Approve in person on an agent's queue-approval card (pane-reports `queueOp`) holds that one grant for the asking pane.
    const queueOp = record.source === "AGENT" && typeof record.payload.queueOp === "string" ? record.payload.queueOp : null;
    if (queueOp && record.paneId && input.option === "Approve" && !input.always && !request.mobileDevice && grantsFromOperatorLine(request)) {
      allowPaneQueueCommand(record.paneId, `space-queue ${queueOp.replace(":", " ")}`, `needs-you:${record.id}`);
    }
    if (input.always && (!kind || input.option !== needsYouAsk(record).recommended || input.text)) throw new SpaceConflictError("Only the recommended option, with no note, can be your answer every time.");
    const result = await answerNeedsYou(owner, record, input, undefined, requestNousClient(request),
      request.mobileDevice ? { device: request.mobileDevice.id, scopes: request.mobileDevice.scopes } : undefined);
    if (kind) await deps.rememberAlways(owner, kind);
    // Operator 14/12: the answer moves its review kind's rate on every card of it still waiting, and at the threshold approves them; the click does not wait.
    if (!input.back) relearn(owner, record).catch((error: unknown) => app.log.warn({ err: error, notificationId: record.id }, "Needs-you acceptance rate refresh failed."));
    return result;
  }

  /** Operator 14/12: the operator's own answers to this review kind (30 days): approved / (answers + 1), so one yes is 50 % and each further yes lifts it. */
  async function approvalRate(owner: string, record: Pick<SpaceNotification, "source" | "kind" | "title" | "body" | "payload">): Promise<NeedsYouApprovalRate | null> {
    const kind = needsYouReviewKind(record);
    if (!kind || record.payload.personOnly || !deps.ledgerAnswers || !deps.learnedApprovePercent) return null;
    // Answers from before 14/12 were kept under the card's plain kind or its "Always answer" kind; a rule-held kind starts afresh.
    const legacy = record.payload.operatorReads ? [] : [`${record.source}:${record.kind}`, `needs-you:${record.source}:REVIEW:Approve`, `needs-you:${record.source}:REVIEW:Decline`];
    const answers = await deps.ledgerAnswers(owner, `NEEDS_YOU:${record.source}`, [kind, ...legacy], new Date(Date.now() - LEARN_WINDOW_MS).toISOString());
    const approved = answers.filter(needsYouApproved).length;
    return { approved, answers: answers.length, percent: Math.floor((100 * approved) / (answers.length + 1)), threshold: await deps.learnedApprovePercent(owner) };
  }
  const learned = async (owner: string, rate: NeedsYouApprovalRate | null) => Boolean(rate && rate.percent >= rate.threshold) && (await deps.nousOn?.(owner).catch(() => false) ?? true);

  /** The new rate on every waiting card of the answered card's review kind; at the threshold Space approves them ("LEARNED"). */
  async function relearn(owner: string, answered: SpaceNotification): Promise<void> {
    const kind = needsYouReviewKind(answered);
    const rate = kind && deps.notifications.list ? await approvalRate(owner, answered) : null;
    if (!rate) return;
    const approve = await learned(owner, rate);
    for (let before: string | undefined; ;) {
      // Technical: the list's page is 200; every page is read.
      const page = await deps.notifications.list!(owner, { status: "WAITING", source: answered.source, kind: answered.kind, limit: 200, ...(before ? { before } : {}) });
      for (const card of page.filter((item) => item.id !== answered.id && !item.payload.personOnly && needsYouReviewKind(item) === kind)) {
        // A failed approval keeps its card waiting with the reason (attempt), and the next card is still tried.
        if (approve) await answerNeedsYou(owner, card, { option: "Approve" }, "LEARNED").catch(() => null);
        else await deps.notifications.addPayload?.(owner, card.id, { approvalRate: rate });
      }
      if (page.length < 200) return;
      before = page.at(-1)!.createdAt;
    }
  }

  /**
   * The answer's route: an operator's answer (person), or Space's on their "Always answer like this" (`by` ALWAYS) or their standing
   * hands-timing rule (`by` TIMING, R16-3); Space's answers are never a message as the person.
   */
  async function answerNeedsYou(owner: string, record: SpaceNotification, input: { option?: string; text?: string; back?: NeedsYouBackKind }, by?: "ALWAYS" | "TIMING" | "HANDLED" | "NEVER_BUY" | "LEARNED", client?: NousClientContext,
    mobile?: { device: string; scopes: string[] }, recorded = false): Promise<NotificationAnswerResult> {
    const ask = needsYouAsk(record);
    // Operator 23/11 08:56 BKK: words typed into a card that closed meanwhile still reach Nous, never lost; a code or a pick does not.
    const closed = record.status === "ACKED" || record.status === "RESOLVED";
    // R27-3 (AWS MFA card 270d9406, 29/11: asked for a code without code: true, kept the typed code in its record, the ledger and Nous's chat): a bare code there is a code.
    const typedCode = !ask.code && /^\d{4,8}$/u.test((input.text ?? "").replace(/[\s-]/gu, "")) && MFA_ASK.test(`${ask.question}\n${record.body}`);
    if (closed && (!input.text?.trim() || ask.code || typedCode || by)) throw new SpaceConflictError("This no longer waits for an answer.");
    if (input.option && !(ask.options ?? []).includes(input.option)) throw new SpaceConflictError("That is not one of this question's answers.");
    const answer = [input.option, input.text].filter(Boolean).join(": ");
    // Φ1.3: the pick is kept and scored by its option id; words alone are not scored.
    const optionId = input.option ? needsYouOptionId(ask, input.option) : null;
    const found = record.paneId ? await deps.pane(owner, record.paneId) : null;
    const refs = found ? { roomId: found.room.id, paneId: found.pane.id } : undefined;
    let staysOpen = ""; // set below for a question back or a problem report (stage 4)
    const toNous = async (why = "") => {
      // Nous recorded these words itself (space_record_operator_answer): they are no new message for it.
      if (recorded) return "Recorded; Nous has the operator's words.";
      // A plan's card with no pane (plan-needs-you.ts) names its plan, like the web's plan reply.
      const where = found ? `[${found.room.name} · ${paneLabel(found.pane)}] ` : typeof record.payload.planId === "string" ? `[Plan ${record.title} · ${record.payload.planId}] ` : "";
      await deps.send(owner, `${where}${by === "TIMING" ? `${SPACE_ANSWERED} by the operator's standing rule (hands now, one by one)` : by === "NEVER_BUY" ? `${SPACE_ANSWERED} by the operator's "Never buy" rule`
        : by === "LEARNED" ? "Space approved it by the operator's acceptance rate" : by ? `${SPACE_ANSWERED} by the operator's "Always answer like this"` : CARD_ANSWER} to "${ask.question}": ${answer}${why}${staysOpen}`,
        { person: !by, ...(refs ? { refs } : {}), ...(client && !by ? { client } : {}), ...(mobile ? { mobile } : {}) });
      return `Sent to Nous${found ? ` about ${paneLabel(found.pane)}` : ""}.`;
    };
    // R13-6 (11:22 BKK: Approve answered INTERNAL_ERROR and the card looked answered): a failed route keeps the card waiting with the
    // reason, tells Nous once, and answers 409 with the copilot's own words (redacted).
    const attempt = async <T>(run: () => Promise<T>): Promise<T> => {
      try {
        return await run();
      } catch (error) {
        const text = redactMemoryText(error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim();
        // The 409 below keeps only the message; the stack is what finds the cause (27/11: "Maximum call stack size exceeded" had none).
        app.log.warn({ err: error, notificationId: record.id }, "Needs-you answer failed.");
        await deps.notifications.addPayload?.(owner, record.id, { answerError: { at: new Date().toISOString(), text } }).catch(() => null);
        await deps.inbox?.(owner, `needs-you-answer-failed:${record.id}`, `The operator's answer "${answer}" to "${ask.question}"${found ? ` (${found.room.name} · ${paneLabel(found.pane)})` : ""}`
          + ` did not go through: ${text}. The card stays open in Needs you; fix the cause or answer it in the pane.`).catch(() => undefined);
        throw new SpaceConflictError(`Not done: ${text} The card stays open: try again, or answer in the pane.`);
      }
    };
    if (closed) return { routed: "NOUS", display: await toNous(" (the card had already closed)"), notification: record };
    // R27-3: a one-time code goes into the pane's prompt and nowhere else: not the record, the ledger, Nous's conversation or an inbox line.
    if (ask.code || typedCode) {
      // 12/12 stage 4: words that are no code are never typed into the pane's prompt as one.
      if (input.back) throw new SpaceConflictError("This card takes only the code itself; write to the agent in its pane.");
      const code = input.text?.trim();
      if (!code || (input.option && !typedCode)) throw new SpaceConflictError("Type the code itself: it goes into the pane's prompt.");
      if (mobile) throw new SpaceConflictError("Type the code at a computer: from a phone Space types into no pane, and a code goes nowhere else.");
      // A browser handoff's code goes to the CLI that asked for it (`codePane`), not the browser pane the card is about.
      const at = typeof record.payload.codePane === "string" ? await deps.pane(owner, record.payload.codePane) : found;
      if (!at) throw new SpaceConflictError(record.paneId || record.payload.codePane ? "That pane is closed: there is nobody to type the code for."
        : "A one-time code is never kept, and this card has no pane to type it into: type it in the page itself.");
      const failed = await deps.typeCode(owner, at.room, at.pane, `Operator's one-time code for your needs-you (${ask.question}): ${code}`)
        .catch((error: unknown) => error instanceof Error ? error.message : String(error));
      if (failed !== null) {
        const why = redactMemoryText(failed.split(code).join("[the code]")).replace(/\s+/g, " ").trim();
        const say = `Your code did not arrive (${why}): type a fresh one.`;
        await deps.notifications.addPayload?.(owner, record.id, { answerError: { at: new Date().toISOString(), text: say } }).catch(() => null);
        await deps.inbox?.(owner, `needs-you-answer-failed:${record.id}`, `Urgent: the operator's one-time code for "${ask.question}" (${at.room.name} · ${paneLabel(at.pane)}) did not `
          + `reach the pane: ${why}. The code is not kept; the card stays open for a fresh one. A pane waiting for a code must end its turn, not poll.`).catch(() => undefined);
        throw new SpaceConflictError(`${say} The code is not kept; the card stays open.`);
      }
      const notification = await deps.notifications.setStatus(owner, record.id, "ACKED", { answer: { text: "(a one-time code, typed into the pane; not kept)", at: new Date().toISOString(), routed: "PANE" } });
      return { routed: "PANE", display: `Typed into ${paneLabel(at.pane)}; the code is kept nowhere.`, notification };
    }
    // Goal 7365014c: raise()'s fallback recommendedDefault is no producer or base-rate prediction, so the ledger never scores it as a hit or miss.
    const predicted = record.payload.recommendedDefault === true ? null : ask.recommended ?? null;
    const ledger = (stored: string, match: boolean | null) => deps.ledger?.(owner, { source: `NEEDS_YOU:${record.source}`,
      kind: needsYouReviewKind(record) ?? (record.payload.baseRate || record.payload.recommendedDefault ? null : needsYouAnswerKind(record)?.key) ?? `${record.source}:${record.kind}`, title: ask.question,
      predicted, answer: stored, match, ref: record.id }).catch(() => undefined);
    // R27-2: "Go now" on a Nous hands card takes the operator to the pane: the card stays (READ) for the visit, scored once, no turn for Nous.
    // R37-2: an agent's card too (answer PANE): nothing is typed into the pane, which waits for the operator there.
    if (input.option === NEEDS_YOU_GO_NOW && !input.text && !by && !mobile && (ask.answer.kind === "NOUS" || ask.answer.kind === "PANE")) {
      const again = (record.payload.answer as { text?: unknown } | undefined)?.text === NEEDS_YOU_GO_NOW;
      const went = { answer: { text: NEEDS_YOU_GO_NOW, optionId, at: new Date().toISOString(), routed: ask.answer.kind, visit: true } };
      // A READ record keeps its status (the store moves only forward): the answer joins its payload.
      const notification = record.status === "OPEN" ? await deps.notifications.setStatus(owner, record.id, "READ", went)
        : await deps.notifications.addPayload?.(owner, record.id, went) ?? record;
      if (!again) await ledger(NEEDS_YOU_GO_NOW, predicted ? predicted === NEEDS_YOU_GO_NOW : null);
      return { routed: ask.answer.kind, display: `Going to ${found ? paneLabel(found.pane) : "the pane"}: the card stays until its work is done.`, notification };
    }
    // Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 4): a question back or a problem report is no answer. His words go where they always
    // went; the card stays open with them (`payload.back`) for the reply. A code, Go now and Space's own answers (`by`) are never one.
    const back = by ? null : needsYouBackKind(record, input);
    if (back) staysOpen = needsYouBackNousNote(back, record.id);
    const planCard = !found && record.payload.derived === true && Boolean(record.dedupeKey?.startsWith("nous:plan:"));
    // Operator 14/11 00:41 BKK (nous_msg:f8a4d2df): every answer closes the card; the wait it answered is kept so Space does not ask it again.
    const wait = await deps.planWait?.(owner, record).catch(() => null) ?? null;
    let cleared = false;
    // Operator 17/12 (Jack, card b7670189): a pane's menu pick sent only to Nous waited for an act Nous promised and never made; Space types its key itself.
    // Operator 19/12: the card's monitor event still open is the typed sign the pane waits at this question (the monitor resolves it when the pane moves on).
    const roomLive = record.source === "ROOM_AGENT" && record.kind === "QUESTION" && found && !by && !mobile && !back && deps.roomEventOpen && Boolean(input.option) !== Boolean(input.text?.trim())
      && typeof record.payload.eventId === "string" && await deps.roomEventOpen(record.payload.eventId).catch(() => false);
    // Operator 17/12 (Iris, card 4ce7c0bc): their own words went only to Nous too; Space picks the menu's "Type something" entry and types them there.
    const { key: roomKey, other: roomOther } = roomLive ? roomQuestionKeys(record.payload, ask, input.option) : { key: null, other: null };
    const target = ask.answer;
    let routed = target.kind;
    let display: string;
    if (mobile && (target.kind === "PANE" || target.kind === "COPILOT_QUESTION")) {
      // From a phone Space types into no pane and answers no copilot (security review P1-1): Nous takes the operator's answer.
      routed = "NOUS";
      display = await attempt(() => toNous(`\n(${FROM_PHONE}: Space typed nothing into the pane.)`));
    } else if (target.kind === "PANE" && (found || !back)) { // a question back to a closed pane goes to Nous below, never refused
      if (!found) throw new SpaceConflictError("That pane is closed: there is nobody to answer there.");
      const outcome = await attempt(async () => {
        const sent = await deps.sendToPane(owner, found.room, found.pane, by === "TIMING"
          ? `Operator's standing answer to your needs-you (${ask.question}): now, one by one; request the handoff.`
          : `Operator's answer to your needs-you (${ask.question}): ${answer}${back ? needsYouBackPaneNote(record, back) : ""}`);
        if (!sent.ok && !sent.refused) throw new Error(sent.display);
        return sent;
      });
      if (outcome.ok) display = `Sent to ${paneLabel(found.pane)}: it gets your answer as its next prompt.`;
      else { routed = "NOUS"; display = await attempt(() => toNous(`\n(${NOT_TYPED}: ${outcome.result})`)); }
    } else if (target.kind === "COPILOT_QUESTION") {
      if (!target.copilot || !target.questionId) throw new SpaceConflictError("This question does not say which copilot asked it.");
      const copilot = nousCopilotSchema.parse(target.copilot);
      display = await attempt(() => deps.answerCopilot(owner, { copilot, questionId: target.questionId!, paneId: record.paneId ?? "", answer, railBy: by ? "space" : "card" }));
    } else if (target.kind === "COPILOT_DECISION" && !back) { // a question back decides nothing: Nous gets it below
      if (!target.copilot || !target.item || !target.itemId) throw new SpaceConflictError("This request does not say what to decide.");
      if (input.option !== "Approve" && input.option !== "Decline") throw new SpaceConflictError("Pick Approve or Decline (a note may go with it).");
      const copilot = nousCopilotSchema.parse(target.copilot);
      // Each copilot's own word for no: campaigns are cancelled, held Security and Monitoring changes declined, the rest rejected.
      const no = target.item === "CAMPAIGN" ? "cancel" : copilot === "SECURITY" || copilot === "MONITORING" ? "decline" : "reject";
      const item = target.item, itemId = target.itemId;
      // R20-9 (operator P1 30/10 21:15 BKK: "Approve: <another reply>" on Mail review mailrev:exampleRev19 sent the old draft unchanged): an
      // Approve whose note runs past a few words on a Mail, Marketing or Freelance review is a redraft: nothing is sent, the review is rejected
      // with the note, and the note goes back to the copilot (Mail: Send to AI on its thread; Marketing, Freelance: a brief), which drafts anew.
      const redraft = input.option === "Approve" && item === "REVIEW" && ["MAIL", "MARKETING", "FREELANCE"].includes(copilot)
        && (input.text?.trim().split(/\s+/).length ?? 0) > 3;
      if (redraft) {
        const thread = /^thread:([^:]+):(.+)$/.exec(record.link?.target ?? "");
        if (!found || (copilot === "MAIL" ? !deps.requestMailFix || !thread : !deps.briefCopilot)) throw new SpaceConflictError("A note longer than a few words asks for a new draft, and this copilot cannot take one here: open its pane.");
        const note = `The operator did not approve review ${itemId} as it is; draft it again following their note (the old draft was not sent): ${input.text!.trim()}`;
        display = await attempt(async () => {
          await deps.decideCopilot(owner, { type: "COPILOT", copilot, item, itemId, paneId: record.paneId, decision: "reject", note: `Redraft requested: ${input.text!.trim()}` }, by ? "space" : "card");
          if (copilot === "MAIL") await deps.requestMailFix!(owner, found.pane, { account: thread![1]!, threadId: thread![2]!, note });
          else await deps.briefCopilot!(owner, found.pane, note);
          return "Not sent: your note went back to the copilot, which drafts a new version for you to review.";
        });
      } else {
        display = await attempt(() => deps.decideCopilot(owner, { type: "COPILOT", copilot, item, itemId, paneId: record.paneId,
          decision: input.option === "Approve" ? "approve" : no, ...(input.text ? { note: input.text } : {}) }, by ? "space" : "card"));
      }
    } else if (target.kind === "MAIL_FIX" && ((input.text && !input.option) || MAIL_FLAG_YES_NO.some((option) => option === input.option))) {
      if (!deps.requestMailFix || !found || !target.account || !target.threadId) throw new SpaceConflictError("Mail Copilot cannot take this mail here: open its pane.");
      const fix = { account: target.account, threadId: target.threadId, note: input.option ? mailFlagFixNote(ask.question, input.option, input.text) : input.text! };
      await attempt(() => deps.requestMailFix!(owner, found.pane, fix));
      display = "Sent to Mail Copilot: it works on this mail with your note.";
    } else if (by === "HANDLED" && deps.inbox) {
      // Goal ee5a573e (γ), 5/11: the operator's past "I handled it" were about those mails; a new flag is Nous's to act on, never closed unread.
      routed = "NOUS";
      await deps.inbox(owner, `mail-handled:${record.id}`, `Mail Copilot flagged a mail${found ? ` (${found.room.name} · ${paneLabel(found.pane)}, pane ${found.pane.id})` : ""}`
        + ` on ${target.account ?? "an unknown account"}, thread ${target.threadId ?? "unknown"}: ${record.body.split("\n\nRecommended \"")[0]!.replace(/\s+/g, " ").trim()}. No card went to the operator`
        + ` (his "I handled it" answers were about earlier mails). Act on it yourself (tell the Mail Copilot pane what to do with the thread, a pane, a reply,`
        + ` a program update); bring it to the operator only if it needs his hands, money or taste.`);
      display = "Sent to Nous: it acts on this mail.";
    } else if ((target.kind === "MAIL_FIX" || target.kind === "ACK") && !back) { // a problem on a card nobody reads goes to Nous below
      routed = "ACK";
      display = `Noted: ${answer}.`;
    } else if (planCard && input.option === PLAN_DO_IT_YOURSELF) {
      // 30/11 (plan clipboard:_PGpeausc0_y, lessons-1101-hands-card-recommend): his usual answer to a hands card was "do it yourself".
      display = await attempt(() => toNous("\n(He wants an agent to do it: give it to a pane now and change the plan's wait; ask him again only for what no agent can do: a code, money or his ID.)"));
    } else if (planCard && input.option === "Not now") {
      routed = "ACK";
      display = "Not now: it leaves Needs you and comes back only when the plan's wait changes.";
    } else if ((input.option === "Approve" || (planCard && input.option === "Done")) && !found && record.dedupeKey?.startsWith("nous:plan:") && typeof record.payload.planId === "string" && deps.unblockPlan) {
      // Operator 13/11 14:41 BKK: Approve on a plan's card (Done on Space's own) unblocks the plan; Nous gets the answer and runs what it was for.
      const planId = record.payload.planId;
      display = await attempt(async () => {
        cleared = await deps.unblockPlan!(owner, planId);
        await toNous(cleared ? "\n(Space cleared the plan's wait on the operator.)" : "");
        const said = input.option === "Done" ? "Done" : "Approved";
        return cleared ? `${said}: the plan no longer waits on you, and Nous carries on.` : `${said}: sent to Nous.`;
      });
    } else if (found && (roomKey || roomOther)) {
      const outcome = await attempt(async () => {
        // The entry's key alone (no Enter) opens its text field; the words then go in with Enter (checked on Claude Code 2.1.351, 17/12).
        const opened = roomOther ? await deps.answerPrompt(owner, found.room, found.pane, roomOther, false) : null;
        if (opened && !opened.ok) { if (!opened.refused) throw new Error(opened.display); return opened; }
        const typed = await deps.answerPrompt(owner, found.room, found.pane, roomKey ?? input.text!.replace(/\s+/g, " ").trim());
        if (!typed.ok && !typed.refused) throw new Error(typed.display);
        return typed;
      });
      if (outcome.ok) {
        routed = "PANE";
        await toNous(roomKey ? `\n(Space typed ${roomKey} into the pane's menu: it is answered, do not answer it again.)`
          : "\n(Space typed these words into the pane's question: it is answered, do not answer it again.)").catch(() => undefined);
        display = roomKey ? `Picked in ${paneLabel(found.pane)}: it goes on with your answer.` : `Typed into ${paneLabel(found.pane)}'s question: it goes on with your answer.`;
      } else display = await attempt(() => toNous(`\n(${NOT_TYPED}: ${outcome.result})`));
    } else {
      if (back) routed = "NOUS";
      display = await attempt(() => toNous());
    }
    if (back) {
      const at = new Date().toISOString();
      // Who owes the reply: the asker that got the words; else Nous; with Nous off nobody, and Space says so on the card itself.
      const asker = routed === "PANE" || routed === "COPILOT_QUESTION" || routed === "MAIL_FIX";
      const nous = deps.nousOn ? await deps.nousOn(owner).catch(() => false) : true;
      const to = asker ? { kind: "AGENT" as const, name: found ? paneLabel(found.pane) : NOTIFICATION_SOURCE_LABELS[record.source] } : { kind: nous ? "NOUS" as const : "SPACE" as const, name: nous ? "Nous" : "Space" };
      const entry: NeedsYouBack = { kind: back, text: answer, at, ...(client?.form ? { form: client.form } : {}), to, ...(to.kind === "SPACE" ? { repliedAt: at, added: NEEDS_YOU_BACK_NOBODY } : {}) };
      const kept = { back: [...needsYouBack(record), entry] };
      // Like Go now: a READ record keeps its status (the store moves only forward), so the question back joins its payload.
      const notification = record.status === "OPEN" ? await deps.notifications.setStatus(owner, record.id, "READ", kept) : await deps.notifications.addPayload?.(owner, record.id, kept) ?? record;
      await deps.inbox?.(owner, `card-back:${record.id}`, needsYouBackNousLine(record, entry, found ? `${found.room.name} · ${paneLabel(found.pane)}` : "", ask.question)).catch(() => undefined);
      // A question back is no answer to score (ASKS_BACK, counted per source); a problem report is scored as the answer it always was.
      if (back === "UNCLEAR") await deps.ledger?.(owner, { source: `ASKS_BACK:${record.source}`, kind: `${record.source}:${record.kind}`, title: ask.question, predicted, answer, match: null, ref: record.id }).catch(() => undefined);
      else await ledger(answer, predicted ? cardOptionMatched(ask, optionId) : null);
      return { routed, notification, display: to.kind === "SPACE" ? `Kept on the card, which stays in Needs you: ${NEEDS_YOU_BACK_NOBODY}`
        : `${display} The card stays open: ${to.name}'s reply comes back on it.` };
    }
    // A cleared wait was done, not answered: if it is set again, it is asked again.
    // 2026-11-15 REVIEW 5(a): the answering device (PHONE, TABLET, DESKTOP), so a slider "Failed" on a phone waits for a computer (failedRepeatHold).
    const answered = { answer: { text: answer, ...(optionId ? { optionId } : {}), at: new Date().toISOString(), routed, ...(by ? { by } : {}), ...(client?.form && !by ? { form: client.form } : {}) }, ...(deps.planWait ? { answeredWait: cleared ? null : wait } : {}) };
    const acked = await deps.notifications.setStatus(owner, record.id, "ACKED", answered);
    // 20/12 (notification:8697019f, e402556c): the copilot closed the card 0.04 s and 1.6 s before its answer landed; the answer joins it, status kept.
    const notification = acked && acked.status !== "ACKED" && !acked.payload.answer ? await deps.notifications.addPayload?.(owner, record.id, answered, true) ?? acked : acked;
    // Goal 7365014c-e: the operator's own answers go to the decision ledger (an "Always answer like this" is not one).
    // R16-9: a base-rate recommendation keeps the card's kind as its plain source and kind, so the next base rate counts this answer too.
    if (!by) await ledger(answer, predicted ? cardOptionMatched(ask, optionId) : null);
    return { routed, display, notification };
  }

  return {
    operatorAnswer,
    /** Φ1.3 (3c): the operator's option given in words, recorded by Nous: the button's path, scored as theirs; a promote grant needs their own click. */
    async recordedAnswer(owner: string, record: SpaceNotification, option: string): Promise<NotificationAnswerResult> {
      const result = await answerNeedsYou(owner, record, { option }, undefined, undefined, undefined, true);
      relearn(owner, record).catch((error: unknown) => app.log.warn({ err: error, notificationId: record.id }, "Needs-you acceptance rate refresh failed."));
      return result;
    },
    approvalRate: (record: Pick<SpaceNotification, "ownerUserId" | "source" | "kind" | "title" | "body" | "payload">) => approvalRate(record.ownerUserId, record),
    /** A new needs-you card of a kind the operator chose "Always answer like this" for: answered with its recommended option, or null. */
    async autoAnswer(record: SpaceNotification): Promise<NotificationAnswerResult | null> {
      if (record.payload.personOnly) return null; // operator 22/12: a server reboot (Security, Monitoring)
      // R16-3: by day an ask about WHEN to hand over is answered «now»; in quiet hours the morning batch holds it.
      const now = needsYouTimingNow(record);
      if (now && !record.payload.heldUntil && !(deps.quiet ? await deps.quiet(record.ownerUserId).catch(() => true) : false)) {
        return answerNeedsYou(record.ownerUserId, record, { option: now }, "TIMING");
      }
      // Audit §4 item 4 "Never buy": a question whether to buy something paid is answered "no purchase" (never a review, approval or code).
      const ask = needsYouAsk(record);
      // Φ1.6: declared hands other than PAYMENT (a sign-in, a CAPTCHA) are no purchase, whatever the question's words.
      const hands = declaredHands(record.payload);
      if (!ask.code && ask.answer.kind !== "COPILOT_DECISION" && !isNousApproval(record) && (!hands.length || hands.includes("PAYMENT")) && purchaseAsk(ask.question) && !handsOnlyAsk(ask.question)
        && await deps.neverBuy?.(record.ownerUserId).catch(() => false)) {
        return answerNeedsYou(record.ownerUserId, record, { text: NEVER_BUY_ANSWER }, "NEVER_BUY");
      }
      // 2/11 rule 4: a Mail Copilot flag whose base rate (the operator's own answers, 2 or more) is "I handled it" raises no card; Nous gets it to act on (5/11).
      const baseRate = record.payload.baseRate as { option?: unknown; answers?: unknown } | undefined;
      if (record.source === "MAIL_COPILOT" && record.kind === "NEEDS_USER" && baseRate?.option === MAIL_HANDLED && Number(baseRate.answers) >= 2
        && needsYouAsk(record).recommended === MAIL_HANDLED) {
        return answerNeedsYou(record.ownerUserId, record, { option: MAIL_HANDLED }, "HANDLED");
      }
      // Operator 14/12: a review kind the operator approves at the Settings rate or more (stamped at raise) is approved for them.
      if (await learned(record.ownerUserId, needsYouApprovalRate(record))) return answerNeedsYou(record.ownerUserId, record, { option: "Approve" }, "LEARNED");
      const kind = needsYouAnswerKind(record);
      if (!kind || !(await deps.alwaysKinds(record.ownerUserId)).includes(kind.key)) return null;
      return answerNeedsYou(record.ownerUserId, record, { option: needsYouAsk(record).recommended! }, "ALWAYS");
    }
  };
}
