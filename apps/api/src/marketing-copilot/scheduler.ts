import type { MarketingPost, Pane, Room } from "@space/contracts";
import { createCopilotPaneReopen, type CopilotReopenDeps } from "../copilot-pane-reopen.js";
import type { MarketingCopilotService } from "./service.js";

export interface MarketingCopilotSchedulerDeps {
  service: Pick<MarketingCopilotService, "duePosts" | "settingsOf" | "proposeReleaseCampaign" | "pendingBriefs" | "postsToMeasure">;
  /** The running SpaceApp version: a version nobody announced yet proposes its release campaign. */
  version?: string;
  store: { listRooms(): Promise<Room[]> | Room[]; listPanes(roomId: string, includeClosed?: boolean): Promise<Pane[]> | Pane[] };
  /** Whether the pane's CLI agent is running (a run's kickoff is typed into it). */
  hasAgent(pane: Pane): Promise<boolean>;
  /** Whether the pane's CLI sits at an empty prompt (no draft, no usage limit); without it a running agent counts as ready. */
  ready?(pane: Pane): Promise<boolean>;
  /** Whether a run is active (RUNNING or PAUSED) in the pane. */
  hasActiveRun(pane: Pane): Promise<boolean>;
  /** Starts a run and types its kickoff into the pane's CLI. */
  startRun(owner: string, pane: Pane): Promise<void>;
  /** Tells the operator that posts are due but nothing can publish them (no CLI agent running in the pane). */
  notifyDue(owner: string, room: Room, pane: Pane, due: MarketingPost[]): Promise<void>;
  /** Reopens the owner's closed pane when posts are due and none is open (queue item 44); without it a closed pane is left closed. */
  reopen?: CopilotReopenDeps;
  log: { warn(obj: Record<string, unknown>, message: string): void };
  intervalMs?: number;
  firstDelayMs?: number;
}

// Once a minute, like the Mail Copilot: 27/10 four Reddit replies approved in the rail at 11:53 UTC (no schedule) waited 3 hours.
const DEFAULT_INTERVAL_MS = 60_000;
/** Readings due at different hours share one run started for them alone; any other run reads them too. In memory: an API restart allows one more. */
const MEASURE_GAP_MS = 12 * 3_600_000;

/**
 * Approved posts whose time has come (an approved post without a schedule at once) get published without the operator pressing
 * Start: for every open Marketing Copilot pane that is not paused and has no active run, due posts start a run once the pane's CLI
 * is at an empty prompt (its kickoff goes there; a busy CLI waits for a later tick). Published posts due their 1-day or 7-day reading
 * start one run per owner when none is going (13/11: 7 posts stayed unmeasured; any run's space_marketing_next hands out every
 * owner's reading, so a second run would read the same post). A RUNNING run whose agent left its loop is
 * kicked by copilot-run-kick, which counts the same due posts. A pane without a running CLI agent raises one notification instead.
 * Single-flight: a slow tick is never overlapped.
 */
export function createMarketingCopilotScheduler(deps: MarketingCopilotSchedulerDeps) {
  const reopener = createCopilotPaneReopen(deps.reopen);
  let timer: NodeJS.Timeout | null = null;
  let first: NodeJS.Timeout | null = null;
  let running = false;
  const measuredAt = new Map<string, number>();
  async function tick(): Promise<{ started: number; notified: number }> {
    if (running) return { started: 0, notified: 0 };
    running = true;
    let started = 0;
    let notified = 0;
    try {
      const panes = reopener.collect();
      const listed: Array<{ room: Room; owner: string; open: Pane[] }> = [];
      for (const room of await deps.store.listRooms()) {
        if (!room.ownerUserId) continue;
        // Closed panes too: the store lists open ones by default, and item 44 reopens a closed one (28/10: Cleo/Bob was never seen).
        const marketing = (await deps.store.listPanes(room.id, true)).filter((candidate) => candidate.mode === "MARKETING_COPILOT");
        for (const pane of marketing) panes.add(room.ownerUserId, room, pane);
        listed.push({ room, owner: room.ownerUserId, open: marketing.filter((candidate) => !candidate.isClosed) });
      }
      const measuring = new Set<string>();
      // Posts are owner-wide: one a running pane serves (or a pane started this tick) starts no second run (14 days: 26 of 86 runs took nothing).
      const claimed = new Set<string>();
      const idle: Array<{ room: Room; owner: string; pane: Pane; due: MarketingPost[]; agent: boolean }> = [];
      for (const { room, owner, open } of listed) for (const pane of open) {
        try {
          const active = await deps.hasActiveRun(pane);
          if (active) measuring.add(owner);
          if (deps.version) await deps.service.proposeReleaseCampaign(owner, pane, deps.version);
          if (deps.service.settingsOf(pane).paused) continue;
          await reopener.briefsWait(owner, "Marketing Copilot", room, pane, await deps.service.pendingBriefs(owner, pane));
          const due = await deps.service.duePosts(owner, pane), agent = await deps.hasAgent(pane);
          if (!active) idle.push({ room, owner, pane, due, agent });
          else if (agent) for (const post of due) claimed.add(post.id);
        } catch (error) {
          deps.log.warn({ err: error, paneId: pane.id }, "Marketing Copilot scheduler could not handle a pane");
        }
      }
      // A pane with an agent before one that can only notify, and the pane that drafted a due post (its browser holds the account) before the others.
      const rank = (entry: (typeof idle)[number]) => (entry.agent ? 0 : 2) + (entry.due.some((post) => post.paneId === entry.pane.id) ? 0 : 1);
      for (const { room, owner, pane, due: all, agent } of idle.sort((left, right) => rank(left) - rank(right))) {
        try {
          const due = all.filter((post) => !claimed.has(post.id));
          const measure = !due.length && !measuring.has(owner) && Date.now() - (measuredAt.get(owner) ?? 0) >= MEASURE_GAP_MS && (await deps.service.postsToMeasure(owner)).length > 0;
          // 31/10 (operator: idle panes with waiting briefs): a brief waiting after the agent ended its run starts one too, not only due posts.
          const briefs = await deps.service.pendingBriefs(owner, pane);
          if (!due.length && !measure && !briefs) continue;
          if (!agent) {
            if (!due.length) continue;
            await deps.notifyDue(owner, room, pane, due);
            notified += 1;
          } else if (!deps.ready || await deps.ready(pane)) {
            await deps.startRun(owner, pane);
            for (const post of due) claimed.add(post.id);
            measuring.add(owner);
            if (measure && !briefs) measuredAt.set(owner, Date.now());
            started += 1;
          }
        } catch (error) {
          deps.log.warn({ err: error, paneId: pane.id }, "Marketing Copilot scheduler could not handle a pane");
        }
      }
      // Queue item 44: due posts or waiting briefs and no open Marketing pane: the owner's newest closed one reopens (its run starts on a later tick).
      // Review 10/12: a brief waited 10 days on Bruno's closed pane, as only due posts reopened it.
      for (const { owner, room, pane } of panes.candidates()) {
        try {
          if (deps.service.settingsOf(pane).paused) continue;
          const due = await deps.service.duePosts(owner, pane);
          const briefs = await deps.service.pendingBriefs(owner, pane);
          await reopener.briefsWait(owner, "Marketing Copilot", room, pane, briefs);
          if (!deps.reopen || (!due.length && !briefs)) continue;
          const what = [due.length ? `${due.length} approved post${due.length === 1 ? " is" : "s are"} due` : "", briefs ? `${briefs} brief${briefs === 1 ? " waits" : "s wait"}` : ""].filter(Boolean).join(", ");
          const reopened = await reopener.reopen(owner, room, pane, what);
          if (reopened === "FAILED" && due.length) { await deps.notifyDue(owner, room, pane, due); notified += 1; }
        } catch (error) {
          deps.log.warn({ err: error, paneId: pane.id }, "Marketing Copilot scheduler could not reopen a pane");
        }
      }
    } finally {
      running = false;
    }
    return { started, notified };
  }
  return {
    tick,
    start() {
      first = setTimeout(() => void tick().catch((error) => deps.log.warn({ err: error }, "Marketing Copilot scheduler tick failed")), deps.firstDelayMs ?? 60_000);
      first.unref();
      timer = setInterval(() => void tick().catch((error) => deps.log.warn({ err: error }, "Marketing Copilot scheduler tick failed")), deps.intervalMs ?? DEFAULT_INTERVAL_MS);
      timer.unref();
    },
    stop() {
      if (first) clearTimeout(first);
      if (timer) clearInterval(timer);
      first = null;
      timer = null;
    }
  };
}
