import type { DecisionBinaryFile } from "./files.js";
import { createHash } from "node:crypto";
import { rootGuardHost } from "../root-guard.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { registerUserSkillRoutes } from "./user-skills.js";
import type { NousNote } from "@space/db";
import { z } from "zod";
import { nousDecisionActionSchema, nousRootActionSchema, NOUS_ROOT_DELETES, nousRootCommandText, type NousDecisionAction, type NousDecisionAnswerInput, nousAwayInputSchema, nousDecisionAnswerInputSchema, nousMessageIdSchema, nousDecisionFeedbackInputSchema, nousDecisionIdSchema, nousGoalCreateInputSchema, nousGoalEditInputSchema, nousGoalHistoryQuerySchema, nousGoalIdSchema, nousGoalsReorderInputSchema, nousRequestStatusSchema, nousReactionInputSchema, nousSendInputSchema, nousSettingsInputSchema, type NousProviderOption, type NousStandingApproval, type NousMessage, type NousDecision } from "@space/contracts";
import type { NousAwayControl } from "./away.js";
import type { NousAttachments } from "./attachments.js";
import type { NousScorecard } from "./progress.js";
import type { NousRequests } from "./requests.js";
import type { NousGoalHistory } from "./goal-history.js";
import type { NousService } from "./service.js";
import { createNousTurnTrace } from "./turn-trace.js"; import { laneStats } from "./lane-stats.js";
import { requestNousClient } from "../request-helpers.js";
import { registerNousSelftest, type NousSelftestDeps } from "./selftest.js";
import { acceptLanguages, LINK_APP, NOUS_LINK_DECISION_CATEGORIES, nousLinkAnswerRequestSchema, nousLinkSettingsInputSchema, SPACE_INSTALL_ROOT, isoDateTimeSchema, NOUS_LANE_IDS } from "@space/contracts";

export interface NousRouteDependencies {
  routeOptions: Record<string, unknown>;
  /** `run-spaceapp selftest`: a token-signed Nous answer that writes nothing to the conversation. */
  selftest?: NousSelftestDeps;
  providers?(): Promise<NousProviderOption[]>;
  validateModels?(owner: string, patch: z.infer<typeof nousSettingsInputSchema>): Promise<void>;
  /** The signed-in ADMIN or OPERATOR's user id. */
  owner(request: FastifyRequest): Promise<string>;
  /** Operator 2/11 15:08 BKK: Nous is on with "May send", so the approvals it covers are Nous's (wiring.ts `coversApproval`). */
  coversApproval?(owner: string): Promise<boolean>;
  /** The room's open CLI ROOT pane (root-session.ts). */
  rootPane(roomId: string | undefined): Promise<string>;
  /** A person at the dock, never a proof or automation session: only they answer Nous's critical decisions. */
  assertPerson(request: FastifyRequest): void;
  /** A signed-in person's answer (irreversible-yes.ts). */
  answerDecision(request: FastifyRequest, owner: string, id: string, input: NousDecisionAnswerInput): Promise<NousDecision>;
  /** Δ6: the phone deletes a skill note. */
  setNote(owner: string, key: string, text: null): Promise<void>;
  /** Η1: the phone lists what Nous keeps about the user. */
  listNotes(owner: string): Promise<NousNote[]>;
  parseBody<TSchema extends z.ZodTypeAny>(schema: TSchema, body: unknown): z.infer<TSchema>;
  parseQuery<TSchema extends z.ZodTypeAny>(schema: TSchema, query: unknown): z.infer<TSchema>;
  /** Nous's scorecard against its 2026-10-17 baseline (read only). */
  progress(owner: string): Promise<NousScorecard>;
  /** Files the operator sends with a message (plan clipboard:hQg9iKGYDqx7); without it messages carry text only. */
  attachments?: NousAttachments;
  /** Away mode's Settings switch (plan clipboard:B7eTUHTJYg3X). */
  away?: Pick<NousAwayControl, "fromSettings">;
  /** "Show everything" (operator request 2026-10-21): the texts a decision sends, read whole from the files it names. */
  decisionFiles(owner: string, id: string): Promise<Array<{ ref: string; text: string | null; total: number | null; truncated: boolean; error?: string; file?: DecisionBinaryFile }>>;
  /** Where Nous works on its own, only a person turns an allowance (May promote, May approve Warm) on. */
  assertAllowanceChange(request: FastifyRequest, owner: string, input: z.infer<typeof nousSettingsInputSchema>): Promise<void>;
  /** Goal 7365014c-c: the stored Always-approve kinds, each with how often it ran by itself in the last 14 days. */
  alwaysApproveCounts(owner: string): Promise<Array<NousStandingApproval & { count: number }>>;
  /** The installed Vault broker's commit, hash and the diff stat of its sources to stable's HEAD (vault/broker-report.ts). */
  vaultBrokerReport?(): Promise<string>;
  /** The Requests tab: every operator message with how it ended (requests.ts). */
  requests?: NousRequests;
  /** A goal's work history (plan clipboard:jNDx8l-vMEl9). */
  goalHistory?: NousGoalHistory;
  /** The page's tool steps with their translation into the operator's agent language, where one is ready (step-translations.ts). */
  stepTranslations?(owner: string, messages: NousMessage[], traceId?: string): Promise<NousMessage[]>;
  /** Preview cards whose browser closed since: the room's live browser, or a closed card (preview-binding.ts). */
  previewCards?(owner: string, messages: NousMessage[]): Promise<NousMessage[]>;
  /** The marked-outcome path (space_settle_decision's, wiring.ts): an APPROVED decision done with proof or void; any other comes back as it is. */
  settleDecision?(owner: string, id: string, settlement: { state: "DONE" | "VOID"; proof: string | null; reason: string }): Promise<NousDecision | null>;
  /** The Turn trace (plan clipboard:coWUp-NOwDb6 step 4): turns by day and one turn's steps from the step log (turn-trace.ts). */
  turnTrace?: Parameters<typeof createNousTurnTrace>[0];
}

const decisionParams = z.object({ id: nousDecisionIdSchema }).strict();
const goalParams = z.object({ id: nousGoalIdSchema }).strict();
// No question is ever lost (operator 31/10): the dock pages back past the newest 200 rows, Clear conversation included.
const messagesQuery = z.object({ before: nousMessageIdSchema.optional(), limit: z.coerce.number().int().min(1).max(500).default(200),
  cleared: z.enum(["1", "true"]).optional(), since: z.string().datetime({ offset: true }).optional() }).strict();
// shortcut: a row written while a read runs can carry an updated_at just before that read's cursor (commit lag, clock skew); 10 s covers it, widen if a row goes missing.
const SINCE_OVERLAP_MS = 10_000;
const requestsQuery = z.object({ before: nousMessageIdSchema.optional(), limit: z.coerce.number().int().min(1).max(200).default(50), status: nousRequestStatusSchema.optional(),
  since: z.string().datetime({ offset: true }).optional(), q: z.string().max(200).optional() }).strict();
// Audit 6/11: done needs its proof (a URL, a message id, a booking), void its reason, as space_settle_decision.
const settleSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("DONE"), proof: z.string().trim().min(1), reason: z.string().trim().min(1) }).strict(),
  z.object({ state: z.literal("VOID"), proof: z.string().trim().optional(), reason: z.string().trim().min(1) }).strict()]);
const rootCommandSchema = z.object({ action: nousRootActionSchema, args: z.array(z.string()).default([]), reason: z.string().trim().min(1).max(500),
  host: z.string().optional(), roomId: z.string().max(200).optional(), paneId: z.string().max(200).optional() }).strict()
  .refine(({ action, host }) => host ? action !== "host.root-session" : !(NOUS_ROOT_DELETES as readonly string[]).includes(action), "A delete names its host; a root session is only on this server.");
const vaultBrokerReinstallSchema = z.object({ reason: z.string().trim().min(1).max(1_000) }).strict();

/** The Nous dock: state, conversation, settings, decisions and the overview. */
export function registerNousRoutes(app: FastifyInstance, service: NousService, deps: NousRouteDependencies): void {
  const { routeOptions, parseBody, parseQuery } = deps;
  if (deps.selftest) registerNousSelftest(app, { routeOptions, ...deps.selftest });
  registerUserSkillRoutes(app, { routeOptions, owner: deps.owner, setNote: deps.setNote, listNotes: deps.listNotes });

  // `?draft=1`: only the text being written, which the dock reads twice a second (the whole state is ~28 KB).
  app.get("/api/nous", routeOptions, async (request) => {
    const owner = await deps.owner(request);
    const { draft } = parseQuery(z.object({ draft: z.literal("1").optional() }), request.query);
    return draft ? { draft: service.draft(owner) } : { state: await service.state(owner) };
  });
  // The copilot panes' one read of the predicate: reviews and campaigns it covers show as "Nous reviewing", with no badge or Approve.
  app.get("/api/nous/approvals", routeOptions, async (request) => ({ nousReviewing: Boolean(await deps.coversApproval?.(await deps.owner(request)).catch(() => false)) }));

  app.get("/api/nous/providers", routeOptions, async (request) => {
    await deps.owner(request);
    return { providers: await deps.providers?.() ?? [] };
  });

  // Read only: what Nous's turns ran on and cost (space-admin-action nous-turn-costs; the model study, 2026-10-21).
  app.get("/api/nous/turn-costs", routeOptions, async (request) => {
    const { days } = parseQuery(z.object({ days: z.coerce.number().int().min(1).default(7) }).strict(), request.query);
    return { costs: await service.turnCosts(await deps.owner(request), days) };
  });

  // Turn trace (plan clipboard:coWUp-NOwDb6 step 4): ADMIN only, since the steps carry tool arguments and results.
  const turnTrace = deps.turnTrace ? createNousTurnTrace(deps.turnTrace) : null;
  const traceAdminOnly = { error: { code: "ADMIN_REQUIRED", message: "Only an ADMIN reads Nous's turn traces." } };
  app.get("/api/nous/turns", routeOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return reply.code(403).send(traceAdminOnly);
    const { day } = parseQuery(z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict(), request.query);
    const shown = day ?? new Date().toISOString().slice(0, 10);
    return { day: shown, turns: turnTrace ? await turnTrace.day(await deps.owner(request), shown) : [] };
  });
  app.get("/api/nous/turns/:turnId/trace", routeOptions, async (request, reply) => {
    if (request.user?.role !== "ADMIN") return reply.code(403).send(traceAdminOnly);
    const { turnId } = parseQuery(z.object({ turnId: z.string().min(1).max(120) }).strict(), request.params);
    const trace = turnTrace ? await turnTrace.trace(await deps.owner(request), turnId) : null;
    return trace ?? reply.code(404).send({ error: { code: "NOUS_TURN_NOT_FOUND", message: "No step log or facts for this turn." } });
  });

  app.get("/api/nous/messages", routeOptions, async (request) => {
    const owner = await deps.owner(request);
    const { before, limit, cleared, since } = parseQuery(messagesQuery, request.query);
    const latest = before === undefined && cleared === undefined;
    const cursor = new Date().toISOString();
    // The latest page starts at the last Clear conversation; `cleared` and `before` read past it (the rows are never deleted).
    const { messages, hasMore, waiting, clearedAt, readUpTo } = await service.messagePage(owner, limit, before ? { before } : { sinceClear: latest }, acceptLanguages(request.headers["accept-language"]), Boolean(since && latest));
    const bound = deps.previewCards ? await deps.previewCards(owner, messages) : messages;
    const page = deps.stepTranslations ? await deps.stepTranslations(owner, bound, request.requestIdForSpace) : bound;
    // `since` (latest page, the dock's last `cursor`): only the rows written or translated since then; the dock holds the rest (2 MB a poll before, 10/11).
    const cut = latest && since ? Date.parse(since) - SINCE_OVERLAP_MS : null;
    const sent = cut === null ? page : page.filter((message) => Date.parse(message.updatedAt) >= cut
      || Date.parse(String((message.meta.translation as { at?: unknown } | undefined)?.at)) >= cut
      || Date.parse(String((message.meta.previewBound as { at?: unknown } | undefined)?.at)) >= cut);
    const attachableIds = sent.filter((message) => message.kind === "OPERATOR" || message.kind === "ANSWER").map((message) => message.id);
    // `waiting`: the operator's messages still in Nous's queue (no answer yet); the dock marks them queued or being answered. Only the latest page knows.
    // `clearedAt` (latest page only): the dock leaves the decisions asked before the last Clear out of the conversation (operator 2/11).
    // `readUpTo` (latest page only): the last-read mark every client's Conversation shows (nous_msg:443bb5d5).
    return { messages: sent, hasMore, ...(latest ? { clearedAt: clearedAt ?? null, readUpTo: readUpTo ?? null, cursor } : {}),
      waiting: latest ? waiting : [],
      attachments: deps.attachments ? await deps.attachments.forMessages(owner, attachableIds) : {} };
  });

  // Every operator message, oldest first: "Go to my last message" walks them past the loaded page (31/10).
  app.get("/api/nous/messages/operator-index", routeOptions, async (request) => ({ messages: await service.operatorMessageRefs(await deps.owner(request)) }));

  // The Requests tab (operator 31/10 09:55 BKK, plan clipboard:2NOOFNJDUIMO): every operator message, newest first, with how it ended. Clear hides none.
  app.get("/api/nous/requests", routeOptions, async (request) => {
    const owner = await deps.owner(request);
    const { before, limit, status, since, q } = parseQuery(requestsQuery, request.query);
    return deps.requests ? deps.requests.page(owner, { ...(before ? { before } : {}), limit, ...(status ? { status } : {}), ...(since ? { since } : {}), ...(q?.trim() ? { q } : {}) })
      : { requests: [], hasMore: false, counts: {} };
  });

  // An outbox id seen before (stored, or still being stored by an earlier try) answers that message: the app's retry never sends twice.
  const sending = new Map<string, Promise<unknown>>();
  app.post("/api/nous/messages", routeOptions, async (request, reply) => {
    const owner = await deps.owner(request);
    const input = parseBody(nousSendInputSchema, request.body);
    if (input.attachmentIds?.length && !deps.attachments) return reply.code(422).send({ error: { code: "ATTACHMENTS_UNAVAILABLE", message: "Files cannot be sent to Nous here." } });
    if (!input.clientId) return reply.code(202).send(await sendMessage(request, owner, input));
    const key = `${owner} ${input.clientId}`;
    const earlier = sending.get(key);
    // Registered before any await, so a concurrent try with the same id always waits for this one.
    const work = (async () => {
      await earlier?.catch(() => undefined);
      const known = await service.operatorMessageByClientId(owner, input.clientId!);
      if (!known) return sendMessage(request, owner, input);
      return answered(owner, known);
    })();
    sending.set(key, work);
    try { return reply.code(202).send(await work); } finally { if (sending.get(key) === work) sending.delete(key); }
  });
  const answered = async (owner: string, message: NousMessage) =>
    ({ message, attachments: deps.attachments ? (await deps.attachments.forMessages(owner, [message.id]))[message.id] ?? [] : [] });
  async function sendMessage(request: FastifyRequest, owner: string, input: z.infer<typeof nousSendInputSchema>) {
    const ids = input.attachmentIds ?? [];
    // The files' block rides on the operator's message, so every turn that sees the message sees its files.
    const prepared = ids.length ? await deps.attachments!.prepare(owner, ids) : null;
    // Only a person at the dock (never a proof or automation session) can start Away from the chat.
    let person = true;
    try { deps.assertPerson(request); } catch { person = false; }
    const content = [input.content, prepared?.block].filter(Boolean).join("\n\n");
    // Score 13/11: the app sending one message again under a new outbox id answers the first; the copy's files stay unsent.
    const repeat = await service.repeatOf(owner, content);
    if (repeat) return answered(owner, repeat);
    const message = await service.send(owner, content, { person, client: requestNousClient(request),
      ...(request.mobileDevice ? { mobile: { device: request.mobileDevice.id, scopes: request.mobileDevice.scopes } } : {}), ...(input.clientId ? { clientId: input.clientId } : {}),
      ...(input.quoteId ? { quoteId: input.quoteId } : {}) });
    if (prepared) await deps.attachments!.link(owner, message.id, prepared.attachments.map((attachment) => attachment.id));
    return { message, attachments: prepared?.attachments ?? [] };
  }

  // Space Link v2 step 9b (ADR-014 v2): the superior Nous's commands, an operator message here that keeps the phone rule (no Vault, no
  // promote/approve, asks never auto-approved), and the reports on them. The gate lets only the link whose Nous is superior here in.
  const linkCommand = z.object({ text: z.string().trim().min(1), clientId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/) }).strict();
  const linkReportsQuery = z.object({ since: z.string().datetime({ offset: true }).optional() }).strict();
  app.post("/api/nous/link/commands", routeOptions, async (request, reply) => {
    const device = request.mobileDevice;
    if (request.appSession !== LINK_APP || !device) return reply.code(403).send({ error: { code: "NOUS_SUPERIOR_LINK_ONLY", message: "Only a superior Nous over Space Link sends commands here." } });
    const owner = await deps.owner(request);
    const input = parseBody(linkCommand, request.body);
    const clientId = `superior-${device.id}-${input.clientId}`;
    const key = `${owner} ${clientId}`;
    const earlier = sending.get(key);
    const work = (async () => {
      await earlier?.catch(() => undefined);
      return { message: await service.operatorMessageByClientId(owner, clientId)
        ?? await service.send(owner, input.text, { person: false, mobile: { device: device.id, scopes: device.scopes }, superior: { device: device.id }, clientId }) };
    })();
    sending.set(key, work);
    try { return reply.code(202).send(await work); } finally { if (sending.get(key) === work) sending.delete(key); }
  });
  app.get("/api/nous/link/reports", routeOptions, async (request, reply) => {
    const device = request.mobileDevice;
    if (request.appSession !== LINK_APP || !device) return reply.code(403).send({ error: { code: "NOUS_SUPERIOR_LINK_ONLY", message: "Only a superior Nous over Space Link reads its reports here." } });
    const owner = await deps.owner(request);
    const { since } = parseQuery(linkReportsQuery, request.query);
    const ids = (await service.operatorMessageRefs(owner)).filter((ref) => ref.superior === device.id && (!since || ref.createdAt >= since)).map((ref) => ref.id);
    const requests = ids.length && deps.requests ? await deps.requests.ofMessages(owner, ids) : [];
    return { reports: requests.map(({ messageId, createdAt, text, status, doneSummary, planId, planPercent, doneAt, answeredAt }) =>
      ({ messageId, createdAt, text, status, doneSummary, planId, planPercent, doneAt, answeredAt })) };
  });

  // Step 9c (ADR-014 v2): the superior's person answers this SpaceApp's RELEASE, DESTRUCTIVE, EXTERNAL and DIRECTION decisions; the gate checked
  // the superior's signature over the decision as it stands. This SpaceApp's person still answers here too: the first answer wins.
  const linkDecisionCategories: readonly string[] = NOUS_LINK_DECISION_CATEGORIES;
  app.get("/api/nous/link/decisions", routeOptions, async (request, reply) => {
    if (request.appSession !== LINK_APP || !request.mobileDevice) return reply.code(403).send({ error: { code: "NOUS_SUPERIOR_LINK_ONLY", message: "Only a superior Nous over Space Link reads decisions here." } });
    const decisions = (await service.decisions(await deps.owner(request))).filter((decision) => decision.status === "OPEN" && linkDecisionCategories.includes(decision.category));
    // Only what the card shows and the content hash covers; room, pane and file refs stay here.
    return { decisions: decisions.map(({ id, category, title, body, options, recommendation, action, refs, status, createdAt }) =>
      ({ id, category, title, body, options, recommendation, action, refs: { fileHashes: refs.fileHashes }, status, createdAt })) };
  });
  app.post("/api/nous/link/decisions/:id/answer", routeOptions, async (request, reply) => {
    const device = request.mobileDevice;
    if (request.appSession !== LINK_APP || !device) return reply.code(403).send({ error: { code: "NOUS_SUPERIOR_LINK_ONLY", message: "Only a superior Nous over Space Link answers decisions here." } });
    const owner = await deps.owner(request);
    const { id } = parseQuery(decisionParams, request.params);
    const { statement } = parseBody(nousLinkAnswerRequestSchema, request.body);
    return { decision: await service.answer(owner, id, { answer: statement.answer, ...(statement.text ? { text: statement.text } : {}) }, { superior: `link ${device.id}` }) };
  });

  // Step 9d (ADR-014 v2): the superior Nous sets this Nous's goals, start and stop, turns an hour, goal loop and spend mode; the body takes those
  // keys only, never a grant or allowance. The gate let only the superior link in; the channel audits each call.
  const notLink = (request: FastifyRequest) => request.appSession !== LINK_APP || !request.mobileDevice;
  const linkOnly = { error: { code: "NOUS_SUPERIOR_LINK_ONLY", message: "Only a superior Nous over Space Link sets this here." } };
  app.patch("/api/nous/link/settings", routeOptions, async (request, reply) => {
    if (notLink(request)) return reply.code(403).send(linkOnly);
    const { enabled, maxTurnsPerHour, lowSpend, goals } = await service.saveSettings(await deps.owner(request), parseBody(nousLinkSettingsInputSchema, request.body));
    return { settings: { enabled, maxTurnsPerHour, lowSpend: { mode: lowSpend.mode }, goals } };
  });
  app.post("/api/nous/link/goals", routeOptions, async (request, reply) => {
    if (notLink(request)) return reply.code(403).send(linkOnly);
    return reply.code(201).send({ goal: await service.createGoal(await deps.owner(request), parseBody(nousGoalCreateInputSchema, request.body).text) });
  });
  app.post("/api/nous/link/goals/reorder", routeOptions, async (request, reply) => {
    if (notLink(request)) return reply.code(403).send(linkOnly);
    return { goals: await service.reorderGoals(await deps.owner(request), parseBody(nousGoalsReorderInputSchema, request.body).ids) };
  });
  app.patch("/api/nous/link/goals/:id", routeOptions, async (request, reply) => {
    if (notLink(request)) return reply.code(403).send(linkOnly);
    const { id } = parseQuery(goalParams, request.params);
    return { goal: await service.editGoal(await deps.owner(request), id, parseBody(nousGoalEditInputSchema, request.body)) };
  });

  // Operator 31/10: clears what the dock shows, never the database: a mark the latest page starts after; rows and files stay.
  app.delete("/api/nous/messages", routeOptions, async (request) => ({ cleared: await service.clear(await deps.owner(request)) }));

  // The last-read mark (nous_msg:443bb5d5): reading on one client moves it on the others; it never moves back.
  app.put("/api/nous/read-mark", routeOptions, async (request) => {
    const { at } = parseBody(z.object({ at: z.string().datetime({ offset: true }) }).strict(), request.body);
    return { readUpTo: await service.markRead(await deps.owner(request), at) };
  });

  // Messenger-style reaction (nous_msg:b1e70172): `emoji` null removes it; it reaches Nous's next turn and starts none.
  app.put("/api/nous/messages/:id/reaction", routeOptions, async (request, reply) => {
    const { id } = parseQuery(z.object({ id: nousMessageIdSchema }).strict(), request.params);
    const { emoji } = parseBody(nousReactionInputSchema, request.body);
    const message = await service.react(await deps.owner(request), id, emoji);
    return message ? { message } : reply.code(404).send({ error: { code: "NOT_FOUND", message: "Only a finished Nous answer takes a reaction." } });
  });

  app.post("/api/nous/stop", routeOptions, async (request) => ({ stopped: service.stop(await deps.owner(request)) }));

  app.patch("/api/nous/settings", routeOptions, async (request) => {
    const owner = await deps.owner(request);
    const input = parseBody(nousSettingsInputSchema, request.body);
    // Turbo outranks every spend rule (turbo.ts): only the operator turns it either way, on every instance.
    if (input.turboMode !== undefined || input.lanes) deps.assertPerson(request); // Lanes: only the operator turns one on or off (plan clipboard:CHtRG1NBudx_ 8).
    await deps.assertAllowanceChange(request, owner, input);
    await deps.validateModels?.(owner, input);
    return { settings: await service.saveSettings(owner, input) };
  });

  app.post("/api/nous/away", routeOptions, async (request, reply) => {
    const owner = await deps.owner(request);
    deps.assertPerson(request);
    if (!deps.away) return reply.code(422).send({ error: { code: "NOUS_AWAY_UNAVAILABLE", message: "Away mode is not available here." } });
    return { away: await deps.away.fromSettings(owner, parseBody(nousAwayInputSchema, request.body)) };
  });

  app.get("/api/nous/overview", routeOptions, async (request) => ({ overview: await service.overview(await deps.owner(request)) }));

  app.get("/api/nous/progress", routeOptions, async (request) => ({ progress: await deps.progress(await deps.owner(request)) }));

  // Read only (goal 7365014c-c): Settings shows what each "Always approve" spares the operator.
  app.get("/api/nous/always-approve", routeOptions, async (request) => ({ rules: await deps.alwaysApproveCounts(await deps.owner(request)) }));

  app.get("/api/nous/decisions", routeOptions, async (request) => {
    const { before } = parseQuery(z.object({ before: z.string().datetime({ offset: true }).optional() }), request.query ?? {});
    const owner = await deps.owner(request);
    return before ? await service.earlierDecisions(owner, before) : { decisions: await service.decisions(owner) };
  });

  // An agent asks for the Vault broker's reinstall (space-admin-action vault-broker-reinstall); only the operator's yes runs it.
  app.post("/api/nous/decisions/vault-broker-reinstall", routeOptions, async (request) => {
    const { reason } = parseBody(vaultBrokerReinstallSchema, request.body);
    // The operator approves a build of stable's code nobody reviewed as a broker diff: the card shows what the reinstall would change.
    const report = deps.vaultBrokerReport ? await deps.vaultBrokerReport().catch((error: Error) => `**Installed broker:** could not be read (${error.message}).`) : null;
    return { decision: await service.ask({ ownerUserId: await deps.owner(request), category: "RELEASE", title: "Reinstall the Vault broker from stable's code",
      body: `Space builds the broker from stable's committed code (refused if ${SPACE_INSTALL_ROOT} has local changes), installs it as root, keeps the old one `
        + "as broker.mjs.previous and restarts space-vault-broker.service; if it does not come back, the old one is restored. Agents keep filling under the current delegation; no unlock is needed."
        + (report ? `\n\n${report}` : ""),
      // Audit §4 item 5 (plan USQ6ktIIN_1D): the ledger scores every reinstall; the operator approved each one asked so far.
      options: ["Yes", "No"], recommendation: reason, refs: { prediction: { optionId: "approve", confidence: 95 } }, action: { type: "VAULT_BROKER_REINSTALL" } }) };
  });

  // An agent asks for one root command (space-admin-action root-command, docs/agents/protection-pin.md); only a signed-in ADMIN's press runs it.
  app.post("/api/nous/decisions/root-command", routeOptions, async (request) => {
    const { reason, action: name, host, roomId, paneId, ...body } = parseBody(rootCommandSchema, request.body);
    const args = name === "host.root-session" ? [await deps.rootPane(roomId)] : body.args;
    const action = parseBody(nousDecisionActionSchema, { type: "ROOT_COMMAND", action: name, args, ...(host ? { host } : {}) }) as Extract<NousDecisionAction, { type: "ROOT_COMMAND" }>;
    const command = nousRootCommandText(action);
    // Longer than any run of backticks in the command, so it cannot close its own block.
    const fence = "`".repeat(Math.max(2, ...[...command.matchAll(/`+/g)].map(([run]) => run.length)) + 1);
    const id = createHash("sha256").update(JSON.stringify(action)).digest("hex").slice(0, 8);
    return { decision: await service.ask({ ownerUserId: await deps.owner(request), category: "DESTRUCTIVE", title: `Root command ${id}${host ? ` on ${host}` : ""}: ${command.split("\n")[0]!.slice(0, 120)}`,
      body: name === "host.root-session" ? `An agent types in the CLI ROOT pane ${args[0]} for 15 minutes, as root and without asking again. You see everything there; closing or restarting that pane stops it.`
        : `Runs once as root on ${await rootGuardHost(host)}:\n\n${fence}\n${command}\n${fence}`, options: ["Yes", "No"], recommendation: reason,
      refs: { ...(roomId && paneId ? { roomId, paneId } : {}) }, action }) };
  });

  app.get("/api/nous/decisions/:id/files", routeOptions, async (request) => {
    const owner = await deps.owner(request);
    const { id } = parseQuery(decisionParams, request.params);
    return { files: await deps.decisionFiles(owner, id) };
  });

  app.post("/api/nous/decisions/:id/answer", routeOptions, async (request) => {
    const owner = await deps.owner(request);
    deps.assertPerson(request);
    const { id } = parseQuery(decisionParams, request.params);
    return { decision: await deps.answerDecision(request, owner, id, parseBody(nousDecisionAnswerInputSchema, request.body)) };
  });

  app.post("/api/nous/decisions/:id/feedback", routeOptions, async (request) => {
    const owner = await deps.owner(request);
    deps.assertPerson(request);
    const { id } = parseQuery(decisionParams, request.params);
    return { decision: await service.feedback(owner, id, parseBody(nousDecisionFeedbackInputSchema, request.body).couldHaveDecided) };
  });

  // The admin action nous-decision-settle (audit 6/11): marks the decisions the audit found done, so the Score drops them now.
  app.post("/api/nous/decisions/:id/settle", routeOptions, async (request, reply) => {
    const owner = await deps.owner(request);
    const { id } = parseQuery(decisionParams, request.params);
    if (!deps.settleDecision) return reply.code(501).send({ error: "Settling is not wired on this install." });
    const body = parseBody(settleSchema, request.body);
    const before = await deps.settleDecision(owner, id, { state: body.state, proof: body.proof ?? null, reason: body.reason });
    if (!before) return reply.code(404).send({ error: `No decision ${id}.` });
    if (before.status !== "APPROVED") return reply.code(409).send({ error: `${id} is ${before.status}; only an approved decision is settled.` });
    return { id, state: body.state, previousOutcome: before.outcome };
  });

  // Goals (operator request 2026-10-27, plan clipboard:DR51jZJEB0j1): the list for the dock; every write from a person only.
  app.get("/api/nous/lanes/stats", routeOptions, async (request) => {
    const { since, bucket } = parseQuery(z.object({ since: isoDateTimeSchema, bucket: z.enum(["hour", "day"]) }).strict(), request.query);
    const owner = await deps.owner(request);
    return { stats: laneStats(deps.turnTrace ? await deps.turnTrace.facts(owner, since) : [], since, bucket, Date.now()) };
  });
  app.get("/api/nous/lanes/log", routeOptions, async (request) => {
    const query = parseQuery(z.object({ since: isoDateTimeSchema, before: isoDateTimeSchema.optional(), lane: z.enum(NOUS_LANE_IDS).optional(), problems: z.enum(["true"]).optional() }).strict(), request.query);
    return service.laneLog(await deps.owner(request), { since: query.since, ...(query.before ? { before: query.before } : {}), ...(query.lane ? { lane: query.lane } : {}), problems: query.problems === "true" });
  });
  app.get("/api/nous/lanes", routeOptions, async (request) => ({ lanes: await service.lanesView(await deps.owner(request)) }));
  app.get("/api/nous/goals", routeOptions, async (request) => ({ view: await service.goalsView(await deps.owner(request)) }));
  app.post("/api/nous/goals", routeOptions, async (request, reply) => {
    const owner = await deps.owner(request);
    deps.assertPerson(request);
    return reply.code(201).send({ goal: await service.createGoal(owner, parseBody(nousGoalCreateInputSchema, request.body).text) });
  });
  app.get("/api/nous/goals/:id/events", routeOptions, async (request) => {
    const { id } = parseQuery(goalParams, request.params);
    const { before } = parseQuery(z.object({ before: z.string().regex(/^\d{1,19}$/) }).strict(), request.query);
    return service.goalEvents(await deps.owner(request), id, before);
  });
  // A goal's work history (plan clipboard:jNDx8l-vMEl9), newest first, paged by the oldest `at` held; the Nous app reads it too.
  app.get("/api/nous/goals/:id/history", routeOptions, async (request, reply) => {
    const owner = await deps.owner(request);
    const { id } = parseQuery(goalParams, request.params);
    const page = await deps.goalHistory?.page(owner, id, parseQuery(nousGoalHistoryQuerySchema, request.query));
    return page ?? reply.code(404).send({ error: { code: "NOT_FOUND", message: "This goal does not exist." } });
  });
  app.post("/api/nous/goals/reorder", routeOptions, async (request) => {
    const owner = await deps.owner(request);
    deps.assertPerson(request);
    return { goals: await service.reorderGoals(owner, parseBody(nousGoalsReorderInputSchema, request.body).ids) };
  });
  app.patch("/api/nous/goals/:id", routeOptions, async (request) => {
    const owner = await deps.owner(request);
    deps.assertPerson(request);
    const { id } = parseQuery(goalParams, request.params);
    return { goal: await service.editGoal(owner, id, parseBody(nousGoalEditInputSchema, request.body)) };
  });
  app.delete("/api/nous/goals/:id", routeOptions, async (request, reply) => {
    const owner = await deps.owner(request);
    deps.assertPerson(request);
    const { id } = parseQuery(goalParams, request.params);
    if (!(await service.removeGoal(owner, id))) return reply.code(404).send({ error: { code: "NOT_FOUND", message: "This goal does not exist." } });
    return { removed: true };
  });
}
