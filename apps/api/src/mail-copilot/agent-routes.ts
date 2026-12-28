import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  mailAttachmentSchema, mailComposeInputSchema, mailCopilotEventInputSchema, mailCopilotMemoryCreateSchema, mailCopilotMemoryQuerySchema, mailCopilotMemoryUpdateSchema, mailCopilotNextRequestSchema,
  mailCopilotQuestionAskSchema, mailCopilotQuestionWaitSchema, mailCopilotReportRequestSchema, mailCopilotReviewRequestSchema, mailCopilotReviewWaitSchema, mailCopilotRsvpRequestSchema, mailThreadActionSchema,
  mailRuleProposalSchema, mailRuleStatusSchema, mailThreadsQuerySchema, resolveMailCopilotPaneMetadata, type Pane
} from "@space/contracts";
import { SpaceConflictError, type SpaceStore } from "@space/runtime";
import { gmailCallScope } from "./gmail-client.js";
import { statedAsk, withoutBriefLines } from "../notifications/needs-you-gate.js";
import { agentThread, type MailCopilotService } from "./service.js";
import { paneMailOrder } from "./operator-line-order.js";
import { cliBrowserBridgeTokenHeader } from "../cli-browser-bridge.js";
import type { TextClassify } from "../text-classifier.js";
import { isTaskMailReadToken } from "../task-mail-read-token.js";
import { sendApiError } from "../http-errors.js";

// Agent-facing routes of the Mail Copilot pane, reached with the pane-scoped CLI bridge token. The owner is the
// room owner; the agent gets mail as text, memories, work items and decisions, never a token.
export const cliMailCopilotPathPrefix = "/api/cli/mail-copilot/";
const ruleIdSchema = z.string().regex(/^mailrule:[A-Za-z0-9_-]{6,80}$/);
// A draft's local file as standard padded base64. Checked by a linear round trip, not /^[A-Za-z0-9+/]+=*$/: that regex threw
// RangeError "Maximum call stack size exceeded" inside zod on a 3.3 MB attachment (stable req:I6Vm4b7SK-k0, 27/11), a 500 for the draft.
export const mailDraftFileSchema = z.object({ filename: z.string().trim().min(1).max(255).regex(/^[^\r\n/\\]+$/), mimeType: z.string().trim().regex(/^[\w.+-]+\/[\w.+-]+$/),
  data: z.string().min(1).refine((data) => Buffer.from(data, "base64").toString("base64") === data, "Standard base64 without line breaks.") }).strict();

export interface CliBridgeClaims { roomId: string; paneId: string; cliSessionId: string }
export interface MailCopilotAgentRouteDependencies {
  store: Pick<SpaceStore, "getRoom" | "getPane" | "listRooms" | "listPanes">;
  routeOptions: Record<string, unknown>;
  requireBridge(request: FastifyRequest, reply: FastifyReply): Promise<{ claims: CliBridgeClaims } | null>;
  parseBody<TSchema extends z.ZodTypeAny>(schema: TSchema, body: unknown): z.infer<TSchema>;
  parseQuery<TSchema extends z.ZodTypeAny>(schema: TSchema, query: unknown): z.infer<TSchema>;
  audit(request: FastifyRequest, action: string, targetId: string | null, metadata?: Record<string, unknown>): Promise<void>;
  /** What the operator in person typed into this pane lately (operatorLinesSince); a review whose recipients they all named goes out at once. */
  operatorLines?(paneId: string): string[];
  /** Reads what those lines say about the pane's mail (paneMailOrder). */
  classify?: TextClassify | undefined;
  /** The owner a trigger check's read-only mail token (spt_mr., task-mail-read-token.ts) reads for, or null when it no longer holds. */
  taskMailReadOwner?(token: string): Promise<string | null>;
}

const emailSchema = z.string().trim().toLowerCase().email().max(320);
const threadParamsSchema = z.object({ threadId: z.string().min(1).max(200) }).strict();
const memoryParamsSchema = z.object({ id: z.string().regex(/^mailmem:[A-Za-z0-9_-]{6,80}$/) }).strict();
const recallSchema = z.object({
  query: z.string().trim().max(500).optional(), contactEmail: emailSchema.optional(), domain: z.string().trim().toLowerCase().max(200).optional(),
  kinds: z.array(z.enum(["CONTACT", "STYLE", "TEMPLATE", "FACT", "LESSON", "PREFERENCE"])).max(6).optional(), limit: z.number().int().min(1).max(100).optional()
}).strict();

export function registerMailCopilotAgentRoutes(app: FastifyInstance, service: MailCopilotService, deps: MailCopilotAgentRouteDependencies): void {
  const { routeOptions, parseBody, parseQuery } = deps;
  const route = (path: string) => `${cliMailCopilotPathPrefix}${path}`;
  // Names the route in the slow Gmail call log (the agent's and the pane's Mail Copilot routes; app is the root instance).
  app.addHook("onRequest", (request, _reply, done) => request.url.includes("/mail-copilot/") ? gmailCallScope.run({ route: `${request.method} ${request.routeOptions.url ?? ""}`, accounts: new Set() }, done) : done());

  /**
   * nous_msg:5321471cb6334fd6ab52a30f (13/11: a plain CLI pane sent 3 mails through Gmail web in its browser): `shared` routes (read, draft,
   * review) also serve any other CLI pane of the owner, through the owner's open Mail Copilot pane (its own room first). The draft waits there
   * as a review and goes out only when approved; delete too (4/12); send, organize, the run loop and memory stay the Mail Copilot's own.
   */
  async function context(request: FastifyRequest, reply: FastifyReply, shared: boolean | "read" = false): Promise<{ owner: string; pane: Pane; asker?: Pane } | null> {
    const header = request.headers[cliBrowserBridgeTokenHeader];
    if (typeof header === "string" && isTaskMailReadToken(header)) {
      // A trigger check (space-task-triggers.mjs): accounts, search and thread read only; draft, send, delete, review and organize refuse it.
      const owner = shared === "read" ? await deps.taskMailReadOwner?.(header) ?? null : null;
      if (!owner) { await sendApiError(reply, 401, "TASK_MAIL_TOKEN_INVALID", "This trigger mail token only reads mail (accounts, search, thread), and only while its task is open on that trigger."); return null; }
      return { owner, pane: await ownerMailPane(owner, []) };
    }
    const bridge = await deps.requireBridge(request, reply);
    if (!bridge) return null;
    const room = await deps.store.getRoom(bridge.claims.roomId);
    if (!room.ownerUserId) throw new SpaceConflictError("This room has no owner; open the Mail Copilot pane from a signed-in operator account.");
    const pane = await deps.store.getPane(bridge.claims.paneId);
    if (pane.mode === "MAIL_COPILOT") return { owner: room.ownerUserId, pane };
    if (!shared) throw new SpaceConflictError("Mail Copilot tools belong to the CLI session of a Mail Copilot pane; other panes may read mail (space_mail_accounts, space_mail_search, space_mail_thread_read), delete a mail or draft (space_mail_delete) and hand a mail over with space_mail_review_request.");
    return { owner: room.ownerUserId, pane: await ownerMailPane(room.ownerUserId, [room]), asker: pane };
  }
  /** The owner's open Mail Copilot pane, the given rooms first. */
  async function ownerMailPane(owner: string, first: Array<{ id: string }>): Promise<Pane> {
    const rooms = [...first, ...(await deps.store.listRooms(owner)).filter((other) => !first.some((room) => room.id === other.id) && other.kind !== "AGENT_PROOF")];
    for (const candidate of rooms) {
      const mail = (await deps.store.listPanes(candidate.id)).find((other) => other.mode === "MAIL_COPILOT" && !other.isClosed);
      if (mail) return mail;
    }
    throw new SpaceConflictError("No Mail Copilot pane is open: open one (a Mail pane) and hand the mail to it; never use Gmail web in a browser pane.");
  }

  app.get(route("state"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const metadata = resolveMailCopilotPaneMetadata(bridge.pane.mailCopilotMetadata);
    return { paneId: bridge.pane.id, settings: metadata.settings, view: metadata.view ?? null, accounts: await service.accounts(bridge.owner, bridge.pane), run: await service.runView(bridge.owner, bridge.pane.id) };
  });
  // What the operator looks at right now, with that conversation as text, so "reply to this email" needs one call.
  app.get(route("view"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const view = resolveMailCopilotPaneMetadata(bridge.pane.mailCopilotMetadata).view ?? null;
    const thread = view?.threadId && view.account !== "all" ? await service.thread(bridge.owner, bridge.pane, view.account, view.threadId).catch(() => null) : null;
    return { view, thread: thread ? agentThread(thread) : null };
  });

  app.get(route("accounts"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply, "read");
    if (!bridge) return reply;
    // inbox: Gmail's own INBOX thread count per account (no paging), so no agent counts pages by hand (5/12 nous_msg:ef603fae).
    const [accounts, inbox] = await Promise.all([service.accounts(bridge.owner, bridge.pane), service.inboxCounts(bridge.owner, bridge.pane)]);
    return { accounts, inbox };
  });
  app.get(route("labels"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const query = parseQuery(z.object({ account: z.union([z.literal("all"), emailSchema]).default("all") }).strict(), request.query ?? {});
    return { labels: await service.labels(bridge.owner, bridge.pane, query.account) };
  });
  app.post(route("threads"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply, "read");
    if (!bridge) return reply;
    return service.threads(bridge.owner, bridge.pane, parseBody(mailThreadsQuerySchema, request.body ?? {}));
  });
  app.get(route("threads/:threadId"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply, "read");
    if (!bridge) return reply;
    const params = parseQuery(threadParamsSchema, request.params);
    const query = parseQuery(z.object({ account: emailSchema }).strict(), request.query ?? {});
    const thread = await service.thread(bridge.owner, bridge.pane, query.account, params.threadId);
    // Text only: the agent never receives HTML.
    return { thread: agentThread(thread) };
  });
  // Read-only, shared with every CLI pane (29/11, Room 614 exhibits): one attachment of a named message as base64; the MCP writes it into the pane's workspace.
  app.get(route("messages/:messageId/attachments/:attachmentId"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply, true);
    if (!bridge) return reply;
    const params = parseQuery(z.object({ messageId: z.string().min(1).max(200), attachmentId: mailAttachmentSchema.shape.attachmentId }).strict(), request.params);
    const query = parseQuery(z.object({ account: emailSchema, filename: z.string().max(255).optional() }).strict(), request.query ?? {});
    const file = await service.attachment(bridge.owner, bridge.pane, query.account, params.messageId, params.attachmentId, query.filename);
    await deps.audit(request, "mail_copilot.agent.attachment_read", params.messageId, { account: query.account, filename: file.filename, bytes: file.data.length, paneId: bridge.asker?.id ?? bridge.pane.id });
    return { filename: file.filename, mimeType: file.mimeType, bytes: file.data.length, data: file.data.toString("base64") };
  });
  app.post(route("threads/:threadId/modify"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const params = parseQuery(threadParamsSchema, request.params);
    const { ruleId, ...input } = parseBody(mailThreadActionSchema.extend({ ruleId: ruleIdSchema.optional() }), request.body ?? {});
    await service.modify(bridge.owner, bridge.pane, params.threadId, input, "agent", ruleId);
    const type = input.action === "archive" ? "ARCHIVED" : input.action === "trash" ? "TRASHED" : input.action === "label" || input.action === "unlabel" || input.action === "move" ? "LABELED" : input.action === "star" ? "STARRED" : null;
    const verb = input.action === "label" ? "labeled" : input.action === "unlabel" ? "unlabeled" : input.action === "move" ? "moved" : input.action === "trash" ? "trashed" : input.action === "star" ? "starred" : `${input.action}d`;
    if (type) await service.record(bridge.owner, { paneId: bridge.pane.id, type, accountEmail: input.account, threadId: params.threadId, message: `The copilot ${verb} a conversation`, payload: { action: input.action, labelIds: input.labelIds ?? [] } });
    await deps.audit(request, "mail_copilot.agent.modify", params.threadId, { account: input.account, action: input.action });
    return { ok: true };
  });
  // How the operator handled mail from a sender (and of a subject's shape) on one account; space_mail_next carries it per item.
  app.post(route("habits"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const input = parseBody(z.object({ account: emailSchema, from: z.string().trim().min(3).max(320), subject: z.string().max(1000).optional() }).strict(), request.body ?? {});
    return service.habits(bridge.owner, bridge.pane, input);
  });
  // 23/11 (Moonstone letter): a tracked send takes files only from a Gmail draft (attachmentsFrom), so a draft carries the agent's local files,
  // read by the MCP tool from ~/agent-workspace and sent here as base64. Bound: Gmail's 25 MB message limit, as base64 inside JSON.
  app.post(route("draft"), { ...routeOptions, bodyLimit: 36 * 1024 * 1024 }, async (request, reply) => {
    const bridge = await context(request, reply, true);
    if (!bridge) return reply;
    const { files = [], ...input } = parseBody(mailComposeInputSchema.extend({ files: z.array(mailDraftFileSchema).optional() }), request.body ?? {});
    const attachments = files.map((entry) => ({ filename: entry.filename, mimeType: entry.mimeType, data: Buffer.from(entry.data, "base64") }));
    const draft = await service.draft(bridge.owner, bridge.pane, input, attachments, "agent");
    // A new conversation's draft carries Gmail's thread id, so watchDrafts can follow it (2/12: 3 of 5 had none).
    const summary = `${input.subject || "(no subject)"} → ${input.to.join(", ")}${files.length ? ` [attachments: ${files.map((entry) => entry.filename).join(", ")}]` : ""}`;
    await service.record(bridge.owner, { paneId: bridge.pane.id, type: "DRAFTED", accountEmail: input.account, threadId: input.threadId ?? draft.threadId, message: `The copilot drafted: ${summary}`,
      payload: { draftId: draft.draftId, draftMessageId: draft.messageId, summary, ...(files.length ? { attachments: files.map((entry) => entry.filename) } : {}) } });
    return draft;
  });
  app.post(route("draft/delete"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const input = parseBody(z.object({ account: emailSchema, draftId: z.string().regex(/^[A-Za-z0-9_-]{1,200}$/) }).strict(), request.body ?? {});
    await service.deleteDraft(bridge.owner, bridge.pane, input.account, input.draftId);
    await deps.audit(request, "mail_copilot.agent.draft_delete", input.draftId, { account: input.account });
    return { ok: true };
  });
  // Any mail or draft, at every autonomy (operator decision 2026-10-26): a message to the Trash, a draft discarded.
  // Shared (4/12: a plain CLI pane could not discard the operator's two Pharos drafts and had no other way to reach the Mail pane).
  app.post(route("delete"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply, true);
    if (!bridge) return reply;
    const gmailId = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/);
    const input = parseBody(z.object({ account: emailSchema, messageId: gmailId.optional(), draftId: gmailId.optional() }).strict()
      .refine((value) => Boolean(value.messageId) !== Boolean(value.draftId), "Give exactly one of messageId or draftId."), request.body ?? {});
    await service.deleteMail(bridge.owner, bridge.pane, input);
    await deps.audit(request, "mail_copilot.agent.delete", input.messageId ?? input.draftId ?? null, { account: input.account, kind: input.draftId ? "draft" : "message", paneId: bridge.asker?.id ?? bridge.pane.id });
    return { ok: true, ...(input.messageId ? { trashed: input.messageId } : { discarded: input.draftId }) };
  });
  app.post(route("send"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const { ruleId, ...input } = parseBody(mailComposeInputSchema.extend({ ruleId: ruleIdSchema.optional() }), request.body ?? {});
    const sent = await service.send(bridge.owner, bridge.pane, input, "agent", ruleId);
    await deps.audit(request, "mail_copilot.agent.send", sent.messageId, { account: input.account, recipients: input.to.length + input.cc.length + input.bcc.length });
    return sent;
  });

  app.post(route("next"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    return service.nextItem(bridge.owner, bridge.pane, parseBody(mailCopilotNextRequestSchema, request.body ?? {}));
  });
  app.post(route("report"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const input = parseBody(mailCopilotReportRequestSchema, request.body ?? {});
    // Operator 12/12 (stage 6): the ask that becomes a card says what it is about and why it needs the operator.
    return { event: await service.reportItem(bridge.owner, bridge.pane, statedAsk("MAIL_COPILOT", input, input.outcome === "needs_user" ? input.ask : undefined, input.summary)) };
  });
  app.post(route("events"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    return { event: await service.record(bridge.owner, { paneId: bridge.pane.id, ...parseBody(mailCopilotEventInputSchema, request.body ?? {}) }) };
  });

  // Rules: the agent reads the approved ones (to name a ruleId) and proposes new ones for the operator to decide.
  app.get(route("rules"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const query = parseQuery(z.object({ status: z.string().optional() }).strict(), request.query ?? {});
    const status = query.status ? query.status.split(",").map((entry) => mailRuleStatusSchema.parse(entry.trim())) : undefined;
    return { rules: await service.listRules(bridge.owner, { status }) };
  });
  app.post(route("rules/propose"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const rule = await service.proposeRule(bridge.owner, bridge.pane, parseBody(mailRuleProposalSchema, request.body ?? {}));
    await deps.audit(request, "mail_copilot.agent.rule_propose", rule.id, { name: rule.name });
    return { rule };
  });
  app.post(route("question"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const input = parseBody(mailCopilotQuestionAskSchema, request.body ?? {});
    return service.askQuestion(bridge.owner, bridge.pane, { ...statedAsk("MAIL_COPILOT", input, input.question, input.question), question: withoutBriefLines(input.question) });
  });
  app.post(route("question/wait"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    return service.waitForAnswer(bridge.owner, parseBody(mailCopilotQuestionWaitSchema, request.body ?? {}));
  });
  app.post(route("review"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply, true);
    if (!bridge) return reply;
    const input = parseBody(mailCopilotReviewRequestSchema, request.body ?? {});
    // The operator reads which pane asked on the review card; askerPaneId (Φ1.4) lets that pane's close hand the review's outcome to Nous (pane-closed.ts).
    const review = await service.requestReview(bridge.owner, bridge.pane, bridge.asker ? { ...input, summary: `[${bridge.asker.title}] ${input.summary}`, askerPaneId: bridge.asker.id } : input);
    const { to, cc = [], bcc = [] } = input.draft;
    if (!bridge.asker) return review;
    const lines = deps.operatorLines?.(bridge.asker.id) ?? [];
    // Operator 17/12: no second approval by default; a fresh hold line, or mail the operator reads first (example.invalid, payments, a memory rule) unless their line named it, stays a review.
    const order = await paneMailOrder(lines, [...to, ...cc, ...bcc], deps.classify), ordered = order === "ORDERED";
    if (order === "HOLD" || (review.operatorReads && !ordered)) return review;
    // Every gate requestReview ran (memories, commitments, sender) still held.
    const decided = await service.decideReview(bridge.owner, bridge.pane, { reviewId: review.reviewId, decision: "approve", note: ordered ? `Your order in ${bridge.asker.title}` : `Sent from ${bridge.asker.title} (no approval needed)` }, ordered ? undefined : "space");
    return { ...review, sent: decided.sent, approvedBy: ordered ? "operator-line" : "auto" };
  });
  app.post(route("calendar/respond"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    return service.requestRsvp(bridge.owner, bridge.pane, parseBody(mailCopilotRsvpRequestSchema, request.body ?? {}));
  });
  app.post(route("review/wait"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply, true);
    if (!bridge) return reply;
    return service.waitForReview(bridge.owner, parseBody(mailCopilotReviewWaitSchema, request.body ?? {}));
  });

  app.post(route("memory/recall"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    return { memories: await service.recallMemory(bridge.owner, parseBody(recallSchema, request.body ?? {})) };
  });
  app.get(route("memory"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const raw = (request.query ?? {}) as Record<string, string | undefined>;
    const query = parseQuery(mailCopilotMemoryQuerySchema, { ...raw, ...(raw.kinds ? { kinds: raw.kinds.split(",") } : {}), ...(raw.limit ? { limit: Number(raw.limit) } : {}), ...(raw.pinnedOnly ? { pinnedOnly: raw.pinnedOnly === "true" } : {}) });
    return { memories: await service.listMemory(bridge.owner, query) };
  });
  app.post(route("memory"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    return { memory: await service.rememberMemory(bridge.owner, parseBody(mailCopilotMemoryCreateSchema, request.body ?? {})) };
  });
  app.patch(route("memory/:id"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const params = parseQuery(memoryParamsSchema, request.params);
    const memory = await service.updateMemory(bridge.owner, params.id, parseBody(mailCopilotMemoryUpdateSchema, request.body ?? {}));
    if (!memory) throw new SpaceConflictError(`Memory ${params.id} was not found.`);
    return { memory };
  });
  app.delete(route("memory/:id"), routeOptions, async (request, reply) => {
    const bridge = await context(request, reply);
    if (!bridge) return reply;
    const params = parseQuery(memoryParamsSchema, request.params);
    return { forgotten: await service.forgetMemory(bridge.owner, params.id) };
  });
}
