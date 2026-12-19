// The public mock's Nous dock: a short canned conversation and a canned reply to anything typed.
// No model is contacted; the dock reads the same API shapes as on a real instance.
import { nousSettingsSchema, taskRunStatusSchema, type InboxPage, type NousContactsListing, type NousRulesView, type TaskRunListResponse, type NousMessage, type NousOverview, type NousState } from "@space/contracts";
import { DEMO_LOCAL_REPLY } from "../runtime/SpaceRuntime.js";
import { DEMO_FIXED_AT } from "./demo-fixture.js";

const DEMO_USER = "user:demo-user";

export class MockNous {
  private sequence = 0;
  private messages: NousMessage[] = [
    this.message("OPERATOR", "What needs me today?"),
    this.message("ANSWER", "Nothing is blocked. Two CLI panes are working, one is waiting for your review of the launch brief. In a real install I would also check the panes on a schedule and ask you only when a decision is yours. This demo only shows the dock; " + DEMO_LOCAL_REPLY)
  ];

  private message(kind: NousMessage["kind"], content: string): NousMessage {
    this.sequence += 1;
    // Later time per message: the dock sorts by createdAt then id, so new ones stay below the seeded ones.
    const at = new Date(Date.parse(DEMO_FIXED_AT) + this.sequence * 1000).toISOString();
    return { id: `nous_msg:demo-${String(this.sequence).padStart(3, "0")}`, ownerUserId: DEMO_USER, turnId: null, kind, status: "DONE", content, meta: {}, createdAt: at, updatedAt: at };
  }

  invoke(method: string, args: unknown[]): { handled: boolean; value?: unknown } {
    const value = this.answer(method, args);
    return value === undefined ? { handled: false } : { handled: true, value: structuredClone(value) };
  }

  private answer(method: string, args: unknown[]): unknown {
    switch (method) {
      case "nous": return { state: { status: "IDLE", settings: nousSettingsSchema.parse({ enabled: true }), model: "demo", effort: "medium", running: null, turnsThisHour: 0, lastError: null, openDecisions: 0, inbox: 0 } satisfies NousState };
      case "nousMessages": return { messages: this.messages, hasMore: false, clearedAt: null, readUpTo: null, waiting: [], attachments: {} };
      case "nousOperatorIndex": return { messages: this.messages.filter((m) => m.kind === "OPERATOR").map(({ id, createdAt }) => ({ id, createdAt })) };
      case "nousDecisions": return { decisions: [] };
      case "inbox": return { badge: 0, attention: false, threads: [], cursor: null, summary: { operator: 0, unseen: 0, working: 0, held: 0, tabs: { needs: 0, done: 0, updates: 0, requests: 0 } }, answered: [] } satisfies InboxPage;
      case "linkedNousDecisions": return { decisions: [] };
      // Empty answers in the real shapes, so every Nous tab opens in the demo workspace (operator 19/12).
      case "nousSharedFiles": return [];
      case "nousSharedMemory": return { entries: [], policy: { autoApprove: false, dailyUpgrade: false, lastDailyDay: null } };
      case "nousRules": return { rules: [], findings: [], review: { at: null, status: null, error: null, reviewed: 0, running: false }, canReview: false } satisfies NousRulesView;
      case "nousContacts": return { companies: [], sync: { running: false, accounts: [] } } satisfies NousContactsListing;
      case "taskRuns": return { runs: [], hasMore: false, counts: Object.fromEntries(taskRunStatusSchema.options.map((status) => [status, 0])) as TaskRunListResponse["counts"], reasonCounts: {}, tasks: [] } satisfies TaskRunListResponse;
      case "nousTurns": return { day: DEMO_FIXED_AT.slice(0, 10), turns: [] };
      case "nousReadMark": return { readUpTo: String(args[0]) };
      case "nousOverview": return { overview: { plans: [], needsHands: [], trains: "", planMap: null, live: { rooms: 4, agents: { running: 2, waiting: 1, idle: 1, total: 4 } }, panes: [] } satisfies NousOverview };
      case "clearNousMessages": { const cleared = this.messages.length; this.messages = []; return { cleared }; }
      case "sendNousMessage": {
        const sent = this.message("OPERATOR", String(args[0]));
        this.messages.push(sent, this.message("ANSWER", DEMO_LOCAL_REPLY));
        return { message: sent };
      }
      default: return undefined;
    }
  }
}
