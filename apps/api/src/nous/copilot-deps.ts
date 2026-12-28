import type { NousProviderRoom } from "./tokens.js";
import { ENGINEER_CLOSED_STATUSES, engineerProjectIdSchema, type NousCopilot, type Pane, withHoldCode } from "@space/contracts";
import { mailFixOnPane } from "./copilot-questions.js";
import { pendingNousBriefOf, type CopilotBriefEvent, type NousCopilotDeps, type NousCopilotItem } from "./tools.js";
import { createCopilotControl } from "./copilot-control.js";
import type { NousWiringOptions } from "./wiring-options.js";

/** A page of each list in space_copilot_state (paging, not a cap: `offset` reads the older rows). */
const COPILOT_STATE_PAGE = 50;
/** R13-14: "Held 42 min; target already met: … ." before a held change's line in space_copilot_items. */
const heldText = (state: { minutes: number; met: string | null } | null | undefined) => !state ? "" : `Held ${state.minutes} min${state.met
  ? `; target already met: ${state.met} (the copilot supersedes it on its next pass; do not bring it to the operator)` : ""}. `;
export const oneLine = (text: string, max = Infinity) => { const flat = text.replace(/\s+/g, " ").trim(); return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat; };
type EngineerService = NonNullable<NousWiringOptions["copilots"]["engineer"]>;
/** Engineer questions with no ANSWER event yet, on projects still open, and BLOCKED or NEEDS_DECISION projects. */
async function engineerItems(engineer: EngineerService, owner: string): Promise<NousCopilotItem[]> {
  const [waiting, open, events] = await Promise.all([engineer.projects(owner, ["BLOCKED", "NEEDS_DECISION"]),
    engineer.projects(owner, ["QUEUED", "READY", "LEASED", "RUNNING", "WAITING_QUEUE", "BLOCKED", "NEEDS_DECISION"]), engineer.events(owner, { types: ["QUESTION", "ANSWER"] })]);
  const answers = new Map(events.filter((event) => event.type === "ANSWER").reverse().map((event) => [String(event.payload.questionId ?? event.projectId), event.createdAt]));
  const answered = new Set(answers.keys());
  const live = new Set(open.map((project) => project.id));
  const newestQuestion = new Map<string, { id: string; createdAt: string }>();
  for (const event of events) if (event.type === "QUESTION" && event.projectId && !(Date.parse(newestQuestion.get(event.projectId)?.createdAt ?? "") >= Date.parse(event.createdAt))) newestQuestion.set(event.projectId, event);
  // 10/12 Cleo/Finn: a worker's NEEDS_DECISION whose newest question was answered after it stopped waits on no one, so it holds no pane open.
  const settled = (project: { id: string; paneId: string | null; status: string; updatedAt: string }) => {
    return project.paneId !== null && [newestQuestion.get(project.id)?.id, project.id].some((key) => Date.parse(answers.get(key ?? "") ?? "") >= Date.parse(project.updatedAt));
  };
  return [
    ...events.filter((event) => event.type === "QUESTION" && !answered.has(event.id) && event.projectId && live.has(event.projectId)).map((event) => ({
      copilot: "ENGINEER" as const, kind: "QUESTION", id: event.id, paneId: event.paneId, title: oneLine(event.message), detail: `project ${event.projectId}`, projectId: event.projectId!, createdAt: event.createdAt })),
    ...waiting.filter((project) => !settled(project)).map((project) => ({ copilot: "ENGINEER" as const, kind: project.status, id: project.id, paneId: project.paneId, title: oneLine(project.title),
      detail: oneLine(project.status === "NEEDS_DECISION" ? `${project.blockedReason ?? ""} ${project.paneId ? "Its CLI tab waits: space_copilot_answer with this id reaches it (the operator's own decisions still go through space_ask_operator)." : "The operator releases it, or Nous via space_copilot_answer when the warm allowance is on."}` : project.blockedReason ?? ""), createdAt: project.updatedAt }))
  ];
}
/** What the copilots wait on, and Nous's answers to their questions (never their reviews: those reach third parties). */
export function copilotDeps(options: Pick<NousWiringOptions, "copilots" | "invoke" | "store" | "railCli">, ownerPanes: (owner: string, mode: Pane["mode"]) => Promise<Pane[]>,
  providerRooms?: (owner: string) => Promise<NousProviderRoom[]>): NousCopilotDeps | undefined {
  const { mail, marketing, freelance, job, design, appStudio, video, security, monitoring, engineer } = options.copilots;
  if (!mail && !marketing && !freelance && !job && !design && !appStudio && !video && !security && !monitoring && !engineer) return undefined;
  const brief = (payload: Record<string, unknown>) => oneLine(String(payload.question ?? payload.summary ?? payload.reasoning ?? ""));
  return {
    ...(options.invoke ? { control: createCopilotControl({ invoke: options.invoke, store: options.store, ...options.railCli, providerRooms }) } : {}), ...(mail ? { mailFix: mailFixOnPane(mail, ownerPanes) } : {}),
    async items(owner) {
      // Every copilot's read at once, kept in this order (stable 4/11: one after another they took 1-1.8 s of each pane board call).
      const parts: Array<Promise<NousCopilotItem[]>> = [];
      type Listed = Array<{ kind: string; id: string; message: string; payload: Record<string, unknown>; createdAt?: string }>;
      const add = (copilot: NousCopilot, list: Promise<Listed>) => parts.push(list.then((listed) => listed.map((item) => ({ copilot, kind: item.kind, id: item.id, paneId: null,
        title: oneLine(item.message), detail: brief(item.payload), ...(item.createdAt ? { createdAt: item.createdAt } : {}) }))));
      const perPane = (mode: Pane["mode"], read: (pane: Pane) => Promise<NousCopilotItem[]>) =>
        parts.push(ownerPanes(owner, mode).then((panes) => Promise.all(panes.map(read))).then((lists) => lists.flat()));
      if (mail) {
        // Operator 17/12 (Temu mailrev:ce0KerYWNOWI): a deleted pane's review shows in no rail, so the operator cannot decide it; Nous asked about it for days.
        add("MAIL", Promise.all([mail.pendingItems(owner, null), ownerPanes(owner, "MAIL_COPILOT")])
          .then(([items, panes]) => items.filter((item) => !item.paneId || panes.some((pane) => pane.id === item.paneId))));
        add("MAIL", mail.listRules(owner, { status: ["PROPOSED"] }).then((rules) => rules.map((rule) => ({ kind: "RULE", id: rule.id, message: `Rule proposed: ${rule.name}`, payload: {} }))));
      }
      // Mail campaigns waiting for the operator: only they approve, after reading the mails in Mail Copilot → Campaigns; Nous may decline.
      if (options.copilots.mailCampaigns) add("MAIL", options.copilots.mailCampaigns.campaigns(owner, ["IN_REVIEW", "PAUSED"]).then((campaigns) => campaigns.map((campaign) => ({
        kind: campaign.status === "IN_REVIEW" ? "CAMPAIGN" : "CAMPAIGN_PAUSED", id: campaign.id, createdAt: campaign.updatedAt, message: `Mail campaign ${campaign.name} (${campaign.status === "IN_REVIEW" ? "waits for the operator's approval" : `paused: ${campaign.pauseReason ?? ""}`})`,
        payload: { summary: campaign.status === "IN_REVIEW" ? "The operator reads every mail and approves in Mail Copilot → Campaigns; you may only decline (COPILOT MAIL CAMPAIGN cancel)." : "Read its pause reason; while \"May send to third parties\" is on resume it yourself (space_mail_campaign_resume) once its cause is gone, else only the operator resumes it; a resume the same bounces or complaints would re-pause is refused: leave it or stop it." } }))));
      if (marketing) add("MARKETING", marketing.pendingItems(owner, null));
      if (freelance) add("FREELANCE", freelance.pendingItems(owner, null));
      if (job) add("JOB", job.pendingItems(owner, null).then((list) => list.map((item) => ({ ...item, payload: { ...item.payload, applicationId: item.applicationId } }))));
      // Design requests waiting on the operator: a question Nous may answer, or a delivery only the operator approves.
      if (design) add("DESIGN", design.listRequests(owner, { status: ["IN_PROGRESS", "NEEDS_APPROVAL"] }).then((requests) => requests
        .filter((request) => request.status === "NEEDS_APPROVAL" || (request.question && !request.answer))
        .map((request) => ({ kind: request.status === "NEEDS_APPROVAL" ? "APPROVAL" : "QUESTION", id: request.id, message: `${request.requester.label}: ${request.brief}`,
          payload: request.status === "NEEDS_APPROVAL" ? { summary: "The operator approves this delivery in the Design pane." } : { question: request.question } }))));
      // Video requests waiting on the operator, like Design's.
      if (video) add("VIDEO", video.listRequests(owner, { status: ["IN_PROGRESS", "NEEDS_APPROVAL"] }).then((requests) => requests
        .filter((request) => request.status === "NEEDS_APPROVAL" || (request.question && !request.answer))
        .map((request) => ({ kind: request.status === "NEEDS_APPROVAL" ? "APPROVAL" : "QUESTION", id: request.id, message: `${request.requester.label}: ${request.brief}`,
          payload: request.status === "NEEDS_APPROVAL" ? { summary: "The operator approves this delivery in the Video pane." } : { question: request.question } }))));
      // App Studio: its questions (Nous may answer) and the briefs its agent has not finished, per pane.
      if (appStudio) perPane("APP_STUDIO", async (pane) => {
        const open = await appStudio.items(owner, pane);
        return [...open.questions, ...open.briefs].map((event) => ({ copilot: "APP_STUDIO" as const, kind: event.type === "QUESTION" ? "QUESTION" : `BRIEF_${event.status}`,
          id: event.id, paneId: pane.id, title: oneLine(event.message), detail: event.type === "QUESTION" ? oneLine(((event.payload.options as string[] | undefined) ?? []).join(" / ")) : "" }));
      });
      // Security Copilot: questions (Nous may answer), held changes (a person decides: raise them with space_ask_operator), briefs.
      if (security) perPane("SECURITY_COPILOT", async (pane) => {
        const open = await security.items(owner, pane);
        // R13-14: each held change's age, and that its target is already met when the copilot can tell.
        const held = new Map(await Promise.all(open.reviews.map(async (review) => [review.id, await security.heldState(owner, review).catch(() => null)] as const)));
        return [...open.reviews, ...open.questions, ...open.briefs].map((event) => ({ copilot: "SECURITY" as const,
          kind: event.type === "BRIEF" ? `BRIEF_${event.status}` : event.type, id: event.id, paneId: pane.id, title: oneLine(event.message),
          detail: event.type === "REVIEW" ? oneLine(`${heldText(held.get(event.id))}Only a person decides: space_ask_operator with action {type: COPILOT, copilot: SECURITY, item: REVIEW, itemId: ${event.id}, paneId: ${pane.id}, decision: approve|decline}. ${String(event.payload.reason ?? "")}`)
            : event.type === "QUESTION" ? oneLine(((event.payload.options as string[] | undefined) ?? []).join(" / ")) : "" }));
      });
      // Monitoring Copilot: questions (Nous may answer), held self-healing changes (a person decides: raise them with space_ask_operator), briefs.
      if (monitoring) perPane("MONITORING_COPILOT", async (pane) => {
        const open = await monitoring.items(owner, pane);
        // R13-14: each held change's age, and that its target is already met when the copilot can tell.
        const held = new Map(await Promise.all(open.reviews.map(async (review) => [review.id, await monitoring.heldState(owner, review).catch(() => null)] as const)));
        return [...open.reviews, ...open.questions, ...open.briefs].map((event) => ({ copilot: "MONITORING" as const,
          kind: event.type === "BRIEF" ? `BRIEF_${event.status}` : event.type, id: event.id, paneId: pane.id, title: oneLine(event.message),
          detail: event.type === "REVIEW" ? oneLine(`${heldText(held.get(event.id))}Only a person decides: space_ask_operator with action {type: COPILOT, copilot: MONITORING, item: REVIEW, itemId: ${event.id}, paneId: ${pane.id}, decision: approve|decline}. ${String(event.payload.reason ?? "")}`)
            : event.type === "QUESTION" ? oneLine(((event.payload.options as string[] | undefined) ?? []).join(" / ")) : "" }));
      });
      // Engineer Copilot (plan clipboard:Gi_zzOto4H1X S7): its workers' unanswered questions (Nous or the lead answers) and the projects that wait on a decision.
      if (engineer) parts.push(engineerItems(engineer, owner));
      return (await Promise.all(parts)).flat();
    },
    async answerQuestion(owner, input) {
      const answer = { questionId: input.questionId, answer: input.answer };
      // The pane board's reply box answers as the operator (plan clipboard:Y9cgKVHFaHrr); Nous's tool as Nous.
      const by = input.by ?? "NOUS";
      if (input.copilot === "MAIL") {
        const panes = await ownerPanes(owner, "MAIL_COPILOT");
        let pane = panes.find((each) => each.id === input.paneId) ?? panes[0]; // the asking pane (Mail Copilot 2 too)
        if (mail && !pane) {
          // Review 11/12 (2 of 67 failed): with no Mail pane open the answer goes on the asking pane, kept closed; it reads it on reopening.
          const asked = (await mail.listEvents(owner, { types: ["QUESTION"] })).find((event) => event.payload.questionId === input.questionId);
          if (!asked) throw withHoldCode(new Error("The question was not found."), "QUESTION_GONE");
          pane = asked.paneId ? await Promise.resolve().then(() => options.store.getPane(asked.paneId!)).catch(() => undefined) : undefined;
        }
        if (!mail || !pane) throw new Error("No Mail Copilot pane is open and the asking pane is gone: open a Mail pane, then answer again.");
        await mail.answerQuestion(owner, pane, answer, by, input.railBy);
      } else if (input.copilot === "MARKETING") {
        if (!marketing) throw new Error("Marketing Copilot is not available.");
        await marketing.answerQuestion(owner, null, answer, by, input.railBy);
      } else if (input.copilot === "FREELANCE") {
        if (!freelance) throw new Error("Freelance Copilot is not available.");
        await freelance.answerQuestion(owner, null, answer, by, input.railBy);
      } else if (input.copilot === "DESIGN") {
        if (!design) throw new Error("The Design pane is not available.");
        await design.answer(owner, input.questionId, input.answer);
      } else if (input.copilot === "VIDEO") {
        if (!video) throw new Error("The Video pane is not available.");
        await video.answer(owner, input.questionId, input.answer);
      } else if (input.copilot === "SECURITY") {
        // Questions only: a held change (REVIEW) is decided by a person through the operator's decision card.
        let pane: Pane | undefined;
        for (const candidate of await ownerPanes(owner, "SECURITY_COPILOT")) if (security && (await security.items(owner, candidate)).questions.some((question) => question.id === input.questionId)) { pane = candidate; break; }
        if (!security || !pane) throw withHoldCode(new Error("That Security Copilot question is not waiting any more (a held change is the operator's: use space_ask_operator)."), "NOT_WAITING");
        await security.answer(owner, pane, input.questionId, input.answer, by === "USER" ? "OPERATOR" : "NOUS", input.railBy);
      } else if (input.copilot === "MONITORING") {
        let pane: Pane | undefined;
        for (const candidate of await ownerPanes(owner, "MONITORING_COPILOT")) if (monitoring && (await monitoring.items(owner, candidate)).questions.some((question) => question.id === input.questionId)) { pane = candidate; break; }
        if (!monitoring || !pane) throw withHoldCode(new Error("That Monitoring Copilot question is not waiting any more (a held change is the operator's: use space_ask_operator)."), "NOT_WAITING");
        await monitoring.answer(owner, pane, input.questionId, input.answer, by === "USER" ? "OPERATOR" : "NOUS");
      } else if (input.copilot === "ENGINEER") {
        if (!engineer) throw new Error("The Engineer Copilot is not available.");
        const projectId = engineerProjectIdSchema.safeParse(input.questionId);
        if (projectId.success) {
          if (!await engineer.answerProject(owner, projectId.data, input.answer)) throw withHoldCode(new Error(`${projectId.data} takes no answer now: it has ended, or it waits for the operator (User-Protected Code).`), "NOT_WAITING");
        } else await engineer.answer(owner, input.questionId, input.answer, { role: by === "USER" ? "OPERATOR" : "NOUS", paneId: null });
      } else if (input.copilot === "APP_STUDIO") {
        // `pane` may be an id (from space_copilot_items) or a label: an id narrows the search, anything else searches every App Studio pane.
        const all = await ownerPanes(owner, "APP_STUDIO");
        const panes = all.some((pane) => pane.id === input.paneId) ? all.filter((pane) => pane.id === input.paneId) : all;
        let pane: Pane | undefined;
        for (const candidate of panes) if (appStudio && (await appStudio.items(owner, candidate)).questions.some((question) => question.id === input.questionId)) { pane = candidate; break; }
        if (!appStudio || !pane) throw withHoldCode(new Error("That App Studio question is not waiting any more."), "NOT_WAITING");
        await appStudio.answer(owner, pane, input.questionId, input.answer, by === "USER" ? "OPERATOR" : "NOUS");
      } else {
        const item = job ? (await job.pendingItems(owner, null)).find((entry) => entry.kind === "QUESTION" && entry.id === input.questionId) : null;
        if (!job || !item?.applicationId) throw withHoldCode(new Error("That Job Copilot question is not waiting any more."), "NOT_WAITING");
        await job.answerQuestion(owner, item.applicationId, answer, {}, by, input.railBy);
      }
      return "Answered; the copilot continues with it.";
    },
    async state(owner, pane, offset = 0) {
      // A page of each list, newest first (until 31/10 the newest 10-20 only); the answer names the next offset while older rows remain.
      const take = offset + COPILOT_STATE_PAGE + 1;
      let more = false;
      const page = <T>(rows: T[]): T[] => { if (rows.length > offset + COPILOT_STATE_PAGE) more = true; return rows.slice(offset, offset + COPILOT_STATE_PAGE); };
      const answer = (value: Record<string, unknown>) => JSON.stringify(more
        ? { ...value, next: `Older rows: space_copilot_state with offset ${offset + COPILOT_STATE_PAGE}.` } : value);
      if (pane.mode === "DESIGN" && design) {
        const [requests, events] = await Promise.all([design.listRequests(owner, { designPaneId: pane.id, limit: take }), design.events(owner, { paneId: pane.id, limit: take })]);
        return answer({ settings: design.settingsOf(pane), requests: page(requests), events: page(events) });
      }
      if (pane.mode === "VIDEO" && video) {
        const [requests, events] = await Promise.all([video.listRequests(owner, { videoPaneId: pane.id, limit: take }), video.events(owner, { paneId: pane.id, limit: take })]);
        return answer({ settings: video.settingsOf(pane), requests: page(requests), events: page(events) });
      }
      if (pane.mode === "APP_STUDIO" && appStudio) {
        const [run, previews, events] = await Promise.all([appStudio.runView(owner, pane), appStudio.previews(owner, pane), appStudio.events(owner, pane, take)]);
        return answer({ settings: appStudio.settingsOf(pane), run, previews, events: page(events) });
      }
      if (pane.mode === "SECURITY_COPILOT" && security) {
        const [run, summary, open, events] = await Promise.all([security.runView(owner, pane), security.summary(owner), security.items(owner, pane), security.events(owner, pane, take)]);
        return answer({ settings: security.settingsOf(pane), run, summary, reviews: open.reviews, questions: open.questions, events: page(events) });
      }
      if (pane.mode === "MONITORING_COPILOT" && monitoring) {
        const [run, summary, open, events] = await Promise.all([monitoring.runView(owner, pane), monitoring.summary(owner), monitoring.items(owner, pane), monitoring.events(owner, pane, take)]);
        return answer({ settings: monitoring.settingsOf(pane), run, summary, reviews: open.reviews, questions: open.questions, briefs: open.briefs, events: page(events) });
      }
      if (pane.mode === "ENGINEER_COPILOT" && engineer) {
        const [projects, events] = await Promise.all([engineer.projects(owner), engineer.events(owner, { limit: take })]);
        return answer({ settings: engineer.metadata(pane).settings, projects: page(projects), events: page(events) });
      }
      // Job and Mail Copilot views (gap audit, plan clipboard:ajcJqa3IW6Eh): run and queue, events, applications; actions and habits.
      if (pane.mode === "JOB_APPLY" && job) {
        const [run, events, applications] = await Promise.all([job.runView(owner, pane.id), job.listEvents(owner, { paneId: pane.id, limit: take }), job.listApplications(owner, { limit: take })]);
        return answer({ run, events: page(events), applications: page(applications) });
      }
      if (pane.mode === "MAIL_COPILOT" && mail) {
        const [run, events, actions, habits] = await Promise.all([mail.runView(owner, pane.id), mail.listEvents(owner, { paneId: pane.id, limit: take }),
          mail.actionLog(owner, pane, { limit: take }), mail.habitList(owner, pane)]);
        return answer({ run, events: page(events), actions: page(actions), habits: page(habits) });
      }
      const service = pane.mode === "FREELANCE_COPILOT" ? freelance : pane.mode === "MARKETING_COPILOT" ? marketing : undefined;
      if (!service) throw withHoldCode(new Error("Only copilot panes (Job, Mail, Freelance, Marketing, App Studio) have a run to read here, and Design and Video panes their requests."), "SCHEMA");
      const [run, events] = await Promise.all([service.runView(owner, pane), service.listEvents(owner, { paneId: pane.id, limit: take })]);
      return answer({ run, events: page<unknown>(events) });
    },
    async pendingNousBrief(owner, pane) {
      // Every BRIEF event of the pane (until 31/10 among its newest 40 events, where a busy pane's brief got lost).
      const events = (pane.mode === "FREELANCE_COPILOT" && freelance ? await freelance.listEvents(owner, { paneId: pane.id, types: ["BRIEF"] })
        : pane.mode === "MARKETING_COPILOT" && marketing ? await marketing.listEvents(owner, { paneId: pane.id, types: ["BRIEF"] })
          : pane.mode === "APP_STUDIO" && appStudio ? await appStudio.briefs(owner, pane)
            : pane.mode === "SECURITY_COPILOT" && security ? await security.briefs(owner, pane)
              : pane.mode === "MONITORING_COPILOT" && monitoring ? await monitoring.briefs(owner, pane) : []) as CopilotBriefEvent[];
      return pendingNousBriefOf(events, Date.now());
    },
    async brief(owner, pane, text, project) {
      if (pane.mode === "ENGINEER_COPILOT" && engineer) {
        const { sourceRef, ...fields } = project ?? {};
        // 22/12: messages about a running project were filed as new projects, each with its own worker.
        const about = sourceRef ? undefined : (await engineer.projects(owner)).find((each) => !ENGINEER_CLOSED_STATUSES.includes(each.status) && text.includes(each.id));
        if (about) throw withHoldCode(new Error(`${about.id} is already an open Engineer project (${about.status}), so this brief started nothing. A message for it: space_copilot_answer with its id. Separate new work: send the brief again with project.sourceRef "${about.id}".`), "SCHEMA");
        const submitted = await engineer.submit(owner, { kind: "IMPROVEMENT", title: oneLine(text.split("\n")[0] ?? text, 200), ...fields, brief: text, source: "NOUS",
          sourceRef: sourceRef ?? null, dedupeKey: sourceRef ?? null }, null);
        return submitted.duplicateOf ? `Already an open Engineer project: ${submitted.duplicateOf} (${submitted.project.status}); your brief joins it as a duplicate, nothing new started.`
          : `The Engineer Copilot has project ${submitted.project.id} (${submitted.project.status}); follow it with space_copilot_items.`;
      }
      if (pane.mode === "MARKETING_COPILOT" && marketing) { await marketing.createBrief(owner, pane, { text, from: "NOUS" }); return "The Marketing Copilot has the brief; it works on it in its next run."; }
      if (pane.mode === "FREELANCE_COPILOT" && freelance) { await freelance.createBrief(owner, pane, { text, from: "NOUS" }); return "The Freelance Copilot has the brief; it works on it in its next run."; }
      if (pane.mode === "DESIGN" && design) {
        const created = await design.createRequest(owner, { kind: "NOUS", roomId: pane.roomId, label: "Nous" }, { brief: text, formatIds: [], referenceArtifactIds: [], designPaneId: pane.id });
        return `The Design pane has the request ${created.request.id} (${created.request.formatIds.join(", ")}); the designer delivers it as Media artifacts.`;
      }
      if (pane.mode === "VIDEO" && video) {
        const created = await video.createRequest(owner, { kind: "NOUS", roomId: pane.roomId, label: "Nous" }, { brief: text, videoPaneId: pane.id });
        return `The Video pane has the request ${created.request.id} (${created.request.formatIds.join(", ")}); the editor delivers it as Media artifacts.`;
      }
      if (pane.mode === "APP_STUDIO" && appStudio) {
        const created = await appStudio.addBrief(owner, pane, text, "NOUS");
        return `App Studio has the brief ${created.brief.id}; ${created.kickoffSent ? "its agent got the kickoff" : "its agent takes it when it is at an empty prompt (start it with space_copilot_control start_agent, then run_start)"}.`;
      }
      if (pane.mode === "SECURITY_COPILOT" && security) {
        const created = await security.addBrief(owner, pane, text, "NOUS");
        return `The Security Copilot has the brief ${created.brief.id}; ${created.kickoffSent ? "its agent got the kickoff" : "its agent takes it when it is at an empty prompt (start it with space_copilot_control start_agent, then run_start)"}.`;
      }
      if (pane.mode === "MONITORING_COPILOT" && monitoring) {
        const created = await monitoring.addBrief(owner, pane, text, "NOUS");
        return `The Monitoring Copilot has the brief ${created.brief.id}; ${created.kickoffSent ? "its agent got the kickoff" : "its agent takes it when it is at an empty prompt (start it with space_copilot_control start_agent, then run_start)"}.`;
      }
      throw new Error("Only Marketing, Freelance Copilot, App Studio, Security Copilot, Monitoring Copilot, Design and Video panes take briefs; Mail and Job Copilots take answers to their questions.");
    },
    ...(engineer ? { answerProject: async (owner: string, projectId: string, answer: string) => { const project = await engineer.answerProject(owner, projectId, answer); return project && `Your answer is on ${project.id} (${project.status}); its CLI tab in the Engineer Copilot reads it next.`; }, engineerProjects: (owner: string) => engineer.projects(owner), async releaseProject(owner: string, projectId: string, reason: string) {
      const project = await engineer.setStatus(owner, projectId, "READY", { role: "LEAD", paneId: null, warmAllowance: true }, reason);
      return `Released ${project.id} to READY (Nous, warm approved): ${oneLine(project.title, 120)}`;
    } } : {})
  };
}
