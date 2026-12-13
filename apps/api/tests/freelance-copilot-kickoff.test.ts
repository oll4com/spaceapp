import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { needsYouAsk, type FreelanceEvent, type Pane, type PaneCliSession } from "@space/contracts";
import { InMemoryFreelanceCopilotRepository } from "@space/db";
import { InMemorySpaceStore, SpaceEventBus } from "@space/runtime";
import { registerFreelanceCopilot } from "../src/freelance-copilot/wiring.js";
import { createFreelanceCopilotService } from "../src/freelance-copilot/service.js";
import { fixedQuestion, NOT_FIXED } from "./support/needs-you-fixed.js";

async function freelanceApp() {
  const app = Fastify();
  const store = new InMemorySpaceStore();
  const room = store.createRoom({ name: "Freelance", initialPaneCount: 0 });
  const pane = store.createPane({ roomId: room.id, title: "Dana", mode: "FREELANCE_COPILOT", terminalRuntimeId: "cli:claude" }) as Pane;
  const raise = vi.fn(async () => null);
  const service = registerFreelanceCopilot(app, {
    store, eventBus: new SpaceEventBus(), databaseUrl: null, repository: new InMemoryFreelanceCopilotRepository(),
    crypto: { seal: (value: string) => value, open: (value: string) => value }, mailboxes: { open: vi.fn() },
    terminal: {} as never, notifications: { raise, resolve: vi.fn() } as never, roomOwner: async () => "user:operator", scheduler: false,
    routeOptions: {}, log: { warn: vi.fn() }, parseBody: (schema, body) => schema.parse(body), parseQuery: (schema, query) => schema.parse(query),
    authenticatedOwner: async () => "user:operator", assertPaneAccess: async () => undefined, audit: async () => undefined
  });
  await app.ready();
  return { app, service, pane, raise };
}

describe("freelance copilot kickoff", () => {
  it("starts the pane's CLI when it is not running and types the kickoff once the composer is ready", async () => {
    const app = Fastify();
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Freelance", initialPaneCount: 0 });
    const pane = store.createPane({ roomId: room.id, title: "Freelance Copilot", mode: "FREELANCE_COPILOT", terminalRuntimeId: "cli:claude" });
    const started = { sessionId: "cli_session:started1", status: "RUNNING" } as PaneCliSession;
    const terminal = {
      ensurePaneControlReady: vi.fn(async () => started),
      runSerializedTerminalMutation: vi.fn(async (_id: string, task: () => Promise<unknown>) => task()),
      sendInput: vi.fn(async () => ({ turnMarker: null, markerAtMs: 0 })),
      observeRoomScreenUndimmed: vi.fn(async () => "❯ ")
    };
    const service = registerFreelanceCopilot(app, {
      store, eventBus: new SpaceEventBus(), databaseUrl: null, repository: new InMemoryFreelanceCopilotRepository(),
      crypto: { seal: (value: string) => value, open: (value: string) => value }, mailboxes: { open: vi.fn() },
      terminal: terminal as never, notifications: { raise: vi.fn(), resolve: vi.fn() } as never, roomOwner: async () => "user:operator", scheduler: false,
      routeOptions: {}, log: { warn: vi.fn() }, parseBody: (schema, body) => schema.parse(body), parseQuery: (schema, query) => schema.parse(query),
      authenticatedOwner: async () => "user:operator", assertPaneAccess: async () => undefined, audit: async () => undefined
    });
    await app.ready();
    try {
      await service.createBrief("user:operator", pane as Pane, { text: "Register on Contra" });
      const response = await app.inject({ method: "POST", url: `/api/panes/${encodeURIComponent(pane.id)}/freelance-copilot/run/start` });
      expect(response.json()).toMatchObject({ status: "RUNNING", kickoffSent: true });
      expect(terminal.ensurePaneControlReady).toHaveBeenCalledWith(expect.objectContaining({ id: pane.id }), expect.stringMatching(/^freelance-copilot:flrun:/));
      const [kickoff] = terminal.sendInput.mock.calls;
      expect(kickoff?.[0]).toBe("cli_session:started1");
      expect(String(kickoff?.[1])).toContain("space_freelance_next");
      // A bracketed paste, then Enter on its own: text and Enter in one chunk stayed a draft in Bruno/Cody (2026-10-20).
      expect(String(kickoff?.[1])).toMatch(/^\u001b\[200~[\s\S]*\u001b\[201~$/);
      expect(kickoff?.[5]).toBe(true);
      // createCopilotRunKick's re-kick of the same run must type again: each kickoff has its own host input key.
      expect(String(kickoff?.[4])).toMatch(/^freelance-copilot:flrun:[^:]+:kickoff:[A-Za-z0-9_-]+:prompt$/);
      expect(terminal.sendInput.mock.calls.map((call) => call[1])).toEqual([kickoff?.[1], "\r"]);
    } finally {
      await app.close();
    }
  });

  it("heads a needsUser note's card with its ask, not the report above it (nous_msg:dee27dc5, stable card aaa8621a)", async () => {
    const app = Fastify();
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Freelance", initialPaneCount: 0 });
    const pane = store.createPane({ roomId: room.id, title: "Dana", mode: "FREELANCE_COPILOT", terminalRuntimeId: "cli:claude" });
    const raise = vi.fn(async () => null);
    const service = registerFreelanceCopilot(app, {
      store, eventBus: new SpaceEventBus(), databaseUrl: null, repository: new InMemoryFreelanceCopilotRepository(),
      crypto: { seal: (value: string) => value, open: (value: string) => value }, mailboxes: { open: vi.fn() },
      terminal: {} as never, notifications: { raise, resolve: vi.fn() } as never, roomOwner: async () => "user:operator", scheduler: false,
      routeOptions: {}, log: { warn: vi.fn() }, parseBody: (schema, body) => schema.parse(body), parseQuery: (schema, query) => schema.parse(query),
      authenticatedOwner: async () => "user:operator", assertPaneAccess: async () => undefined, audit: async () => undefined
    });
    await app.ready();
    try {
      const ask = "Pass the Fiverr ID check by 5/12: the account stops taking orders then.";
      await service.note("user:operator", pane as Pane, { message: "Weekly Fiverr stats: 3 gigs, 41 impressions, 0 orders.\nFiverr asks for an ID check.", needsUser: true, ask });
      await vi.waitFor(() => expect(raise).toHaveBeenCalledOnce());
      type Card = { kind: string; severity: string; title: string; body: string; payload: Record<string, unknown> };
      const cards = () => raise.mock.calls.map(([card]) => card as unknown as Card);
      // Operator 30/11 (nous_msg:0e4208da): the ID check is the question, titled by it. Operator 12/12 (plan clipboard:wPbwNNNHg2q7 stage 5): the
      // stats are that card's body, and no INFO report repeats them.
      const question = cards().find((card) => card.kind === "NEEDS_USER")!;
      expect(cards().filter((card) => card.kind === "REPORT")).toEqual([]);
      expect(question).toMatchObject({ severity: "ATTENTION", title: ask });
      expect(needsYouAsk(question).question).toBe(ask);
      expect(question.body).toContain("Weekly Fiverr stats: 3 gigs, 41 impressions, 0 orders.\nFiverr asks for an ID check.");
      expect(fixedQuestion(question)).toEqual(NOT_FIXED);
      // Stable 30/11 card c3e253b4: a needs_user report carries its ask to the card too.
      const brief = await service.createBrief("user:operator", pane as Pane, { text: "Job hunt" });
      const vpn = "Check the browser's thailand VPN route: Upwork and Contra do not load, so no hunt can run.";
      await service.reportItem("user:operator", pane as Pane, { eventId: brief.id, outcome: "needs_user", summary: "Hunt not run: 0 applied, 0 leads.", ask: vpn });
      await vi.waitFor(() => expect(raise).toHaveBeenCalledTimes(2));
      expect(needsYouAsk(cards().filter((card) => card.kind === "NEEDS_USER")[1]!).question).toBe(vpn);
    } finally {
      await app.close();
    }
  });

  it("asks a needsUser ask with options as a one-tap question; a needsUser line with no ask is an INFO report, never a question (nous_msg:0e4208da)", async () => {
    const { app, service, pane, raise } = await freelanceApp();
    try {
      await service.note("user:operator", pane, { message: "Fiverr asks for an ID check by 5/12.", needsUser: true, ask: "Fiverr: verify your identity by 5 Dec?",
        options: ["I'll do it today", "Remind me on 3 Dec"], recommended: "I'll do it today" });
      await vi.waitFor(() => expect(raise).toHaveBeenCalledOnce());
      const question = raise.mock.calls.map(([card]) => card as unknown as { kind: string; title: string; body: string; payload: Record<string, unknown> }).find((card) => card.kind === "NEEDS_USER")!;
      expect(question.title).toBe("Fiverr: verify your identity by 5 Dec?");
      expect(needsYouAsk(question)).toMatchObject({ question: "Fiverr: verify your identity by 5 Dec?", options: ["I'll do it today", "Remind me on 3 Dec"], recommended: "I'll do it today" });
      raise.mockClear();
      // A record made without an ask (the routes refuse one; older agents' lines): the report alone, no answer box.
      await service.note("user:operator", pane, { message: "Hunt: 0 sent, the Indonesia route is down.", needsUser: true });
      await vi.waitFor(() => expect(raise).toHaveBeenCalled());
      expect(raise).toHaveBeenCalledOnce();
      const [report] = raise.mock.calls[0] as unknown as [{ kind: string; severity: string; body: string; payload: Record<string, unknown> }];
      expect(report).toMatchObject({ kind: "REPORT", severity: "INFO" });
      expect(report.payload.ask).toBeUndefined();
      expect(report.body).toMatch(/What you need to do: nothing$/);
    } finally {
      await app.close();
    }
  });

  it("the six-week stop rule asks a real question with options", async () => {
    const repository = new InMemoryFreelanceCopilotRepository();
    const events: FreelanceEvent[] = [];
    const clock = { now: Date.parse("2026-11-30T00:00:00.000Z") };
    const service = createFreelanceCopilotService({ repository, crypto: { seal: (value: string) => value, open: (value: string) => value }, mailboxes: { open: vi.fn() } as never,
      now: () => new Date(clock.now).toISOString(), onEvent: (event) => { events.push(event); } });
    const lead = await repository.createLead({ ownerUserId: "user:operator", paneId: "pane:freelance1", channel: "UPWORK", url: "https://www.upwork.com/jobs/~01", externalId: "~01", title: "MCP server",
      client: "Acme", description: "Build it", budget: "$500", score: 80, status: "PROPOSED", nextActionAt: null, contractValue: null, notes: null, payload: {} });
    await repository.createMessage({ ownerUserId: "user:operator", paneId: "pane:freelance1", leadId: lead.id, channel: "UPWORK", direction: "OUT", kind: "PROPOSAL", body: "Hello",
      bid: null, connects: 16, status: "SENT", reviewNote: null, ruleId: null, sentUrl: null, sentAt: "2026-10-01T00:00:00.000Z", evidence: {} });
    await service.weeklyDigest("user:operator", { id: "pane:freelance1" } as Pane);
    expect(events.find((event) => event.type === "DIGEST")).toBeDefined();
    expect(events.find((event) => event.type === "NEEDS_USER")?.payload).toMatchObject({ stopRule: true, ask: "Six weeks without a freelance contract: change the niche or the channel?",
      options: ["Change the niche", "Change the channel", "Keep both for now"] });
  });

  it("puts \"Checked first\" on a NEEDS_USER card, naming the account page (goal ee5a573e)", async () => {
    const app = Fastify();
    const store = new InMemorySpaceStore();
    const room = store.createRoom({ name: "Freelance", initialPaneCount: 0 });
    const pane = store.createPane({ roomId: room.id, title: "Fiona", mode: "FREELANCE_COPILOT", terminalRuntimeId: "cli:claude" });
    const raise = vi.fn(async () => null);
    const service = registerFreelanceCopilot(app, {
      store, eventBus: new SpaceEventBus(), databaseUrl: null, repository: new InMemoryFreelanceCopilotRepository(),
      crypto: { seal: (value: string) => value, open: (value: string) => value }, mailboxes: { open: vi.fn() },
      terminal: {} as never, notifications: { raise, resolve: vi.fn() } as never, roomOwner: async () => "user:operator", scheduler: false,
      routeOptions: {}, log: { warn: vi.fn() }, parseBody: (schema, body) => schema.parse(body), parseQuery: (schema, query) => schema.parse(query),
      authenticatedOwner: async () => "user:operator", assertPaneAccess: async () => undefined, audit: async () => undefined
    });
    await app.ready();
    try {
      await service.updateAccount("user:operator", pane as Pane, { channel: "CONTRA", status: "NEEDS_OPERATOR" }, "AGENT");
      await vi.waitFor(() => expect(raise).toHaveBeenCalled());
      // The account's line is its ask, so no separate report goes with it.
      expect(raise).toHaveBeenCalledOnce();
      const [card] = raise.mock.calls[0] as unknown as [{ kind: string; body: string; title: string }];
      expect(card.kind).toBe("NEEDS_USER");
      expect(card.title).toBe("Contra account: needs operator");
      expect(card.body).toContain("\n\nChecked first:\n• Account page: Contra (NEEDS_OPERATOR), opened by Fiona\n• Rules and settings: ");
    } finally {
      await app.close();
    }
  });
});
