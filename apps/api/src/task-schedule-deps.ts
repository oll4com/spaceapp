import type { AgentLanguage, NousDecision, Pane } from "@space/contracts";
import type { NewNousDecision } from "@space/db";
import type { SpaceStore } from "@space/runtime";
import type { RoomPaneObservation } from "./room-pane-control.js";
import type { NousProviderRoom } from "./nous/tokens.js";
import type { NousTurnItem } from "./nous/turn-items.js";

// What the scheduler and its workflow runner need (own file so task-schedules.ts and task-workflow-runner.ts do not import each other).
/**
 * Scheduled tasks (operator request 2026-10-15): when a task in the Tasks dock falls due, Space types it into its
 * CLI pane (a terminal, or the CLI of a copilot, Design or App Studio pane), only at an empty prompt so a draft is
 * never sent. A busy pane, or one whose CLI is not running, waits up to the task's interval (twelve hours at most),
 * then the occurrence is skipped and Nous hears it. A task without a pane is a reminder: its time only advances.
 * An occurrence is typed, then advanced with a compare-and-set on its due time (one API process runs the job).
 */
export interface TaskScheduleRunnerDeps {
  store: Pick<SpaceStore, "dueTaskSchedules" | "claimTaskSchedule" | "getPane" | "getRoom"> & Partial<Pick<SpaceStore, "settleTaskRuns" | "pruneTaskRuns" | "bindTaskItem" | "listTaskRuns" | "listTaskItems" | "updateTaskItem" | "listPanes" | "listRooms" | "awaitingApprovalTaskRuns" | "updateAwaitingTaskRun"
    | "getTaskItem" | "getClipboardItem" | "activeTaskWorkflowRuns" | "insertTaskStepRun" | "updateTaskRun" | "retryQuotaTaskRuns">>;
  inspect(pane: Pane): Promise<RoomPaneObservation>;
  /** requestId (OBS-006): the id the typing is traced and logged under; a task's own is kept on its run. */
  answer(pane: Pane, input: { expectedSessionId: string; answer: string; submit: boolean; expectedPromptFingerprint: string }, requestId?: string): Promise<unknown>;
  /** Reopens the task's closed CLI pane, or starts the CLI of an open one that has none, as its owner (Space Control: a terminal resumes its conversation, a copilot-style pane starts its CLI). */
  reopen?(pane: Pane, ownerUserId: string): Promise<unknown>;
  /** R44-3: opens a new CLI pane in the owner's room for a recurring agent task that has no pane there (Space Control panes.open). */
  openPane?(roomId: string, ownerUserId: string, type?: string, modelId?: string | null): Promise<Pane>;
  /** Sets a pane's model (Space Control configure); throws when Space Control did not take it. */
  setModel?(pane: Pane, ownerUserId: string, modelId: string): Promise<unknown>;
  /** Marketing and Freelance Copilots take their work as briefs (as Nous's sends to them): a due task reaches them as one. */
  brief?(pane: Pane, ownerUserId: string, text: string): Promise<unknown>;
  /** A Mail Copilot has no brief: its task goes as a Space Control prompt after its current turn (never into a running one). */
  prompt?(pane: Pane, ownerUserId: string, text: string): Promise<unknown>;
  /** The language the owner chose in Settings → Language (null: none chosen); a typed task asks the pane to work in it. */
  language?(ownerUserId: string): Promise<AgentLanguage | null>;
  /** The owner's provider pools and their room now (Nous's provider advice): a pane whose pool has none hands its run over. */
  providerRooms?(ownerUserId: string): Promise<NousProviderRoom[]>;
  /** Whether Space Gateway answers OpenCode on this paid model now (gateway-no-accounts.ts): no run opens or takes a pane on one it does not. */
  openCodeRouteServes?(modelId: string): Promise<boolean>;
  /** C22: why an idle pane still has an unfinished task (its newest work report open), else null: such a pane takes no rerouted run. */
  paneUnfinished?(ownerUserId: string, pane: Pane): Promise<string | null>;
  /** One line to Nous's inbox when an occurrence stays untyped on an idle pane (TASK_RETRY_MS), with the cause. */
  notice?(ownerUserId: string, key: string, line: string, onDone?: () => Promise<void>, items?: NousTurnItem[], alone?: boolean): Promise<void>;
  /** A Nous Cloud box (plan clipboard:lIJvTm_bz0ck step Ε9): a due task with no pane is a routine Nous runs in a turn (notice), not a reminder or a new CLI pane. */
  routines?: boolean;
  /** Ε10: the turn that ran a routine ended; the phone is woken to read its answer (a summary is not read when it is not pushed). */
  routineDone?(ownerUserId: string, title: string, key: string): Promise<void>;
  /** The Claude pane's last request input from its transcript: Claude Code's idle hint shows only after 75 idle minutes (30/11, goal 5acd171d). */
  contextTokens?(pane: Pane): Promise<number | null>;
  /** Plan clipboard:ProxdWUf5jYV step 3: asks the operator (a Nous decision: Needs-you, Telegram, allowances) to approve a run's prepared action. */
  ask?(input: NewNousDecision): Promise<NousDecision>;
  /** The decision as it stands now; null: not found. */
  decision?(ownerUserId: string, id: string): Promise<NousDecision | null>;
  /** A workflow NOTIFY step (plan clipboard:coWUp-NOwDb6 step 6): a Space notification that also goes to the owner's Telegram. */
  notify?(ownerUserId: string, input: { title: string; body: string; key: string }): Promise<void>;
  /** A workflow MAIL step: a review request in the owner's Mail Copilot (space_mail_review_request's path); nothing is sent before the operator approves it. */
  mailReview?(ownerUserId: string, input: { draft: { account: string; to: string[]; subject: string; text: string }; summary: string }): Promise<{ reviewId: string }>;
  /** Owner → the day of their last agent task review, kept on disk so an API restart does not review again (16/12 stable: 6 reviews, 2 Nous turns each). */
  reviewMarks?: { read(): Promise<Record<string, string>>; write(entries: Record<string, string>): Promise<void> };
  now?: () => number;
}
