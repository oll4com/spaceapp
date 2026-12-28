import type { Pane, Room } from "@space/contracts";
import { SpaceNotFoundError } from "@space/runtime";
import { atEmptyPrompt } from "./room-agent-autopilot.js";
import { noteModelState } from "./model-unavailable.js";
import type { RoomPaneObservation } from "./room-pane-control.js";

const TICK_MS = 60_000;
const REKICK_MS = 10 * 60_000;
/**
 * Plan clipboard:nsWKwUFhUFWA slice 5: a re-kick whose turn started yet left the same run and backlog woke the agent for nothing, so
 * the next one for that work waits twice as long (10, 20, 40 minutes), at most this long. New work or progress (a new key) kicks at once.
 */
const NO_PROGRESS_REKICK_MAX_MS = 40 * 60_000;
/** A run started for a target (runView `start`) that found nothing to take is started again at most hourly. */
const RESTART_MS = 60 * 60_000;
/** A kickoff that started no turn is typed again at the next tick at most this many times in a row for the same work. */
const UNSTARTED_RETRIES = 3;
/** cA9, 7-12/11: a run waited 5 days behind a busy CLI and nobody heard. A kick or start that waits this long is reported once. */
export const COPILOT_KICK_WAIT_NOTICE_MS = 30 * 60_000;
/**
 * Report audit 9/12 (operator order nous_msg:66a235d1): a run shown RUNNING must have an agent working on it. A run whose pane was
 * closed is ended at the next tick; a run with nothing left to take is ended once its CLI has sat at an empty prompt this long (the
 * agent's own loop ends such a run with "Run finished"; one that lost its loop never did, and the pane read RUNNING for days).
 */
export const COPILOT_RUN_END_DELAY_MS = 10 * 60_000;
/** Why a wanted kick or start was not typed into the pane. */
export type CopilotKickWait = "NO_CLI" | "MODEL_UNAVAILABLE" | "WAITS_ON_OPERATOR" | "CLI_BUSY" | "PROMPT_NOT_READY";

export type CopilotRunEnd = "PANE_CLOSED" | "NOTHING_LEFT";

export const copilotRunEndReason = (reason: CopilotRunEnd): string => ({
  PANE_CLOSED: "its pane was closed",
  NOTHING_LEFT: "nothing was left to take and its agent had stopped"
})[reason];

export const copilotKickWaitReason = (reason: CopilotKickWait): string => ({
  NO_CLI: "its terminal has no running CLI",
  MODEL_UNAVAILABLE: "its model is unavailable or at a usage limit",
  WAITS_ON_OPERATOR: "it waits on you for a side task",
  CLI_BUSY: "its CLI is busy with other work",
  PROMPT_NOT_READY: "its CLI is idle but its prompt is not empty or not readable"
})[reason];

/**
 * A copilot run stays RUNNING when its agent ends its turn without finishing the loop, and the 5-minute scheduler starts runs
 * only when none is active (27/10: two Freelance briefs stayed PENDING for hours while the CLI idled). Every minute, an
 * unpaused pane of `mode` whose run is RUNNING with work waiting (a brief first of all) and whose CLI sits at an empty prompt
 * (no draft, no usage limit) gets the run's kickoff typed again: at once for new work, else after 10 minutes, doubling up to 40 while
 * kicks for the same work start turns that change nothing, or at the next tick (3 times in a row at most) when the last one started no
 * turn in the CLI (`started`).
 * A pane runView asks to `start` (Job Copilot behind its daily target, operator 13/11) gets a new run the same way, again at most hourly.
 * A pane with an open ask to the operator (`holds`) is never typed into; a wait of 30 minutes is logged and reported (`waited`) once.
 * A RUNNING run that no agent works on is ended through `finish` (`ended` in the result): on a closed pane at once, on an open pane with
 * nothing to take once its CLI has been at an empty prompt for COPILOT_RUN_END_DELAY_MS. Later work starts a new run as before.
 */
export function createCopilotRunKick<R extends { id: string; status: string }>(deps: {
  mode: Pane["mode"];
  store: { listRooms(): Promise<Room[]> | Room[]; listPanes(roomId: string, includeClosed?: boolean): Promise<Pane[]> | Pane[] };
  paused(pane: Pane): boolean;
  runView(owner: string, pane: Pane): Promise<{ run: R | null; backlog: number; start?: boolean }>;
  inspect(pane: Pane): Promise<RoomPaneObservation>;
  kickoff(pane: Pane, run: R): Promise<void>;
  /** Whether the pane's CLI started a turn at or after `sinceMs` (true when it cannot tell, e.g. not Claude Code). */
  started?(pane: Pane, sinceMs: number): Promise<boolean>;
  /** Starts a run on a pane runView asked to start and types its kickoff. */
  start?(owner: string, pane: Pane): Promise<void>;
  /** The pane waits on the operator (an open needs-you of a side task): nothing is typed into it. */
  holds?(owner: string, pane: Pane): Promise<boolean>;
  /** A kick or start has waited COPILOT_KICK_WAIT_NOTICE_MS, once per wait. */
  waited?(owner: string, pane: Pane, reason: CopilotKickWait): Promise<void>;
  /** Ends a run nobody works on (see COPILOT_RUN_END_DELAY_MS); the run's own "stopped" line is recorded here. */
  finish?(owner: string, pane: Pane, run: R, reason: CopilotRunEnd): Promise<void>;
  /** Runs at the end of every tick (Job Copilot: an owner behind the target with no open pane). */
  afterTick?(): Promise<void>;
  log: { warn(details: unknown, message: string): void };
  now?: () => number;
}) {
  const now = deps.now ?? Date.now;
  // `idle`: kicks in a row for the same work whose turn started and changed nothing (the no-progress backoff).
  const last = new Map<string, { key: string; at: number; misses: number; idle: number; started?: boolean }>();
  // A pane's current wait: between applications the CLI is busy for a minute or two, so only a long wait is logged and reported.
  const waits = new Map<string, { reason: CopilotKickWait; since: number; told: boolean }>();
  // A RUNNING run with nothing to take whose CLI sits at an empty prompt: since when, per run.
  const left = new Map<string, { runId: string; at: number }>();
  async function wait(owner: string, pane: Pane, reason: CopilotKickWait) {
    const entry = waits.get(pane.id) ?? { reason, since: now(), told: false };
    entry.reason = reason;
    waits.set(pane.id, entry);
    if (entry.told || now() - entry.since < COPILOT_KICK_WAIT_NOTICE_MS) return;
    entry.told = true;
    deps.log.warn({ paneId: pane.id, reason, since: new Date(entry.since).toISOString() }, "Copilot run kick has waited 30 minutes");
    await deps.waited?.(owner, pane, reason);
  }
  let timer: NodeJS.Timeout | null = null;
  let running = false;
  async function tick(): Promise<number> {
    if (running) return 0;
    running = true;
    let kicked = 0;
    let ended = 0;
    try {
      for (const room of await deps.store.listRooms()) {
        if (!room.ownerUserId) continue;
        let panes: Pane[];
        // Closed panes too: nobody works on their run, and without an end it reads RUNNING for good.
        try { panes = await deps.store.listPanes(room.id, true); }
        // A temporary room may be deleted between the two reads.
        catch (error) { if (error instanceof SpaceNotFoundError) continue; throw error; }
        for (const pane of panes.filter((candidate) => candidate.mode === deps.mode)) {
          try {
            if (pane.isClosed) {
              const { run } = await deps.runView(room.ownerUserId, pane);
              waits.delete(pane.id);
              last.delete(pane.id);
              left.delete(pane.id);
              if (run?.status !== "RUNNING" || !deps.finish) continue;
              await deps.finish(room.ownerUserId, pane, run, "PANE_CLOSED");
              ended += 1;
              continue;
            }
            if (deps.paused(pane)) continue;
            const { run, backlog, start } = await deps.runView(room.ownerUserId, pane);
            const starting = Boolean(start && deps.start) && run?.status !== "RUNNING";
            if (!starting && (run?.status !== "RUNNING" || !backlog)) {
              waits.delete(pane.id);
              // Nothing to take and the CLI is not working: the agent left its loop without ending the run.
              if (run?.status === "RUNNING" && deps.finish) {
                const observed = await deps.inspect(pane);
                if (atEmptyPrompt(observed)) {
                  const seen = left.get(pane.id);
                  if (seen?.runId === run.id && now() - seen.at >= COPILOT_RUN_END_DELAY_MS) {
                    left.delete(pane.id);
                    await deps.finish(room.ownerUserId, pane, run, "NOTHING_LEFT");
                    ended += 1;
                  } else if (!seen) left.set(pane.id, { runId: run.id, at: now() });
                }
              }
              continue;
            }
            const key = starting ? "start" : `${run!.id}:${backlog}`;
            const before = last.get(pane.id);
            const spacing = before?.key !== key ? TICK_MS : starting ? RESTART_MS : Math.min(REKICK_MS * 2 ** before.idle, NO_PROGRESS_REKICK_MAX_MS);
            let misses = 0;
            if (before && now() - before.at < spacing) {
              // 14/11 Dino/Emma (nous_msg:cbc40ebc): three kickoffs typed after the pool's 429 reset started no Claude turn and two briefs
              // waited 40 minutes; a kickoff whose turn never started is typed again at the next tick, not 10 minutes later.
              if (before.key !== key || starting || !deps.started) continue;
              before.started ||= await deps.started(pane, before.at).catch(() => true);
              if (before.started || before.misses >= UNSTARTED_RETRIES) continue;
              misses = before.misses + 1;
            } else if (before?.key === key && before.started === false) misses = before.misses;
            if (await deps.holds?.(room.ownerUserId, pane)) { await wait(room.ownerUserId, pane, "WAITS_ON_OPERATOR"); continue; }
            const observed = await deps.inspect(pane);
            // R11-5: an unavailable model holds the kick, and Nous hears it once per outage.
            const unavailable = noteModelState(room.ownerUserId, pane, observed.screenText ?? observed.text) || observed.usageLimited;
            if (unavailable || !atEmptyPrompt(observed)) {
              // Report audit 20/12 (flrun:5867U6Qst9jr): an IDLE CLI whose prompt held text or could not be read was reported "busy" for 5 hours.
              await wait(room.ownerUserId, pane, unavailable ? "MODEL_UNAVAILABLE" : !observed.sessionId || observed.state === "EXITED" || observed.state === "ERROR" ? "NO_CLI"
                : observed.state === "IDLE" ? "PROMPT_NOT_READY" : "CLI_BUSY");
              continue;
            }
            // Report audit 10/12 (jobrun:P4WdU6I3-Yx4 read RUNNING 14:30-17:12Z, no reason): every kick's turn met Space Gateway's 'no_accounts'.
            // A turn the pool refused keeps the wait (and its 30-minute notice) running; the kickoff still goes out as the probe that sees the pool back.
            if (before && observed.gatewayStopAt && Date.parse(observed.gatewayStopAt) >= before.at) await wait(room.ownerUserId, pane, "MODEL_UNAVAILABLE");
            else waits.delete(pane.id);
            if (before?.started === false) deps.log.warn({ paneId: pane.id, typedAt: new Date(before.at).toISOString(), misses }, "Copilot run kickoff started no turn; typing it again");
            // The last kick for this same work started a turn (or cannot tell) and the work is unchanged: it made no progress.
            const idle = before?.key === key && !starting
              ? before.idle + ((before.started ?? await deps.started?.(pane, before.at).catch(() => true) ?? true) ? 1 : 0) : 0;
            last.set(pane.id, { key, at: now(), misses, idle });
            if (starting) await deps.start!(room.ownerUserId, pane); else await deps.kickoff(pane, run!);
            kicked += 1;
          } catch (error) {
            deps.log.warn({ err: error, paneId: pane.id }, "Copilot run kick failed");
          }
        }
      }
      await deps.afterTick?.().catch((error: unknown) => deps.log.warn({ err: error }, "Copilot run kick after-tick failed"));
    } finally {
      running = false;
    }
    return kicked + ended;
  }
  return {
    tick,
    start() {
      timer = setInterval(() => void tick().catch((error) => deps.log.warn({ err: error }, "Copilot run kick tick failed")), TICK_MS);
      timer.unref();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    }
  };
}
