// engproj:TvBbc-oXP5Pg: a needs-you card's answer to a copilot question keeps its typed actor on the ANSWERED event, which the rail counts and the ledger read.
import { describe, expect, it } from "vitest";
import { InMemoryFreelanceCopilotRepository, InMemoryMailCopilotRepository, InMemoryMarketingCopilotRepository, InMemorySecurityCopilotRepository } from "@space/db";
import type { NousCopilot, Pane } from "@space/contracts";
import { InMemorySpaceStore } from "@space/runtime";
import { createFreelanceCopilotService } from "../src/freelance-copilot/service.js";
import { InMemoryJobApplyRepository } from "../src/job-apply/memory-repository.js";
import { createJobApplyService } from "../src/job-apply/service.js";
import { createMailCopilotService } from "../src/mail-copilot/service.js";
import { createMarketingCopilotService } from "../src/marketing-copilot/service.js";
import { copilotDeps } from "../src/nous/wiring.js";
import { createSecurityCopilotService } from "../src/security-copilot/service.js";

const owner = "user:operator";
const question = "Buy 20 Connects?";

function fixture() {
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Copilots", initialPaneCount: 0 }, "trace:room", owner);
  const pane = (mode: Pane["mode"]) => store.createPane({ roomId: room.id, title: mode, mode, terminalRuntimeId: "cli:claude" });
  const panes = { MAIL_COPILOT: pane("MAIL_COPILOT"), MARKETING_COPILOT: pane("MARKETING_COPILOT"), FREELANCE_COPILOT: pane("FREELANCE_COPILOT"), SECURITY_COPILOT: pane("SECURITY_COPILOT") };
  const mail = createMailCopilotService({ google: () => null, repository: new InMemoryMailCopilotRepository() } as never);
  const marketing = createMarketingCopilotService({ repository: new InMemoryMarketingCopilotRepository() });
  const freelance = createFreelanceCopilotService({ repository: new InMemoryFreelanceCopilotRepository(), crypto: {} as never, mailboxes: {} as never });
  const job = createJobApplyService({ repository: new InMemoryJobApplyRepository(), store, artifactRoot: "/nonexistent", jobApplyRoot: "/nonexistent/job-apply" } as never);
  const security = createSecurityCopilotService({ repository: new InMemorySecurityCopilotRepository(), store: { updateSecurityCopilotMetadata: (id, metadata) => store.updateSecurityCopilotMetadata(id, metadata) } } as never);
  const deps = copilotDeps({ copilots: { mail, marketing, freelance, job, security }, store } as never, async (_owner, mode) => [panes[mode as keyof typeof panes]].filter(Boolean))!;
  const rails: Partial<Record<NousCopilot, { ask(): Promise<string>; events(): Promise<Array<{ type: string; payload: Record<string, unknown> }>> }>> = {
    MAIL: { ask: async () => (await mail.askQuestion(owner, panes.MAIL_COPILOT, { question, afterMemory: true })).questionId!, events: () => mail.listEvents(owner, {}) },
    MARKETING: { ask: async () => (await marketing.askQuestion(owner, panes.MARKETING_COPILOT, { question, afterMemory: true })).questionId!, events: () => marketing.listEvents(owner, {}) },
    FREELANCE: { ask: async () => (await freelance.askQuestion(owner, panes.FREELANCE_COPILOT, { question, afterMemory: true })).questionId!, events: () => freelance.listEvents(owner, {}) },
    JOB: { ask: async () => {
      const { application } = await job.createApplication(owner, { url: "https://boards.greenhouse.io/acme/jobs/1", company: "Acme", role: "Dev", ats: "greenhouse", status: "QUEUED" });
      return (await job.askQuestion(owner, application.id, { question, afterMemory: true })).questionId!;
    }, events: () => job.listEvents(owner, {}) },
    SECURITY: { ask: async () => (await security.ask(owner, panes.SECURITY_COPILOT, { question })).id, events: () => security.events(owner, panes.SECURITY_COPILOT) }
  };
  return { deps, rails };
}

describe("a needs-you card's answer to a copilot question", () => {
  it.each((["MAIL", "MARKETING", "FREELANCE", "JOB", "SECURITY"] as const).flatMap((copilot) =>
    ([["USER", "space", "space"], ["USER", "card", "card"], ["USER", undefined, undefined], ["NOUS", undefined, copilot === "SECURITY" ? "nous" : undefined]] as const).map((actor) => [copilot, ...actor] as const)))(
    "%s answered by %s, railBy %s, records by %s", async (copilot, by, railBy, recorded) => {
      const { deps, rails } = fixture();
      const questionId = await rails[copilot]!.ask();
      await deps.answerQuestion(owner, { copilot, questionId, paneId: null, answer: "No purchase", by, ...(railBy ? { railBy } : {}) });
      const answered = (await rails[copilot]!.events()).find((event) => event.type === "ANSWERED")!;
      expect(answered.payload.by).toBe(recorded);
      expect(answered.payload.answeredBy).toBe(by === "NOUS" ? "NOUS" : copilot === "SECURITY" ? "OPERATOR" : "USER");
    });
});
