import { AsyncLocalStorage } from "node:async_hooks";
import { z } from "zod";
import { controlTargetSchema } from "@space/contracts";
import type { ControlRepository } from "@space/db";
import { makeSpaceId } from "@space/runtime";
import { PAID_OPEN_MODEL } from "./glm-helper.js";

/**
 * Held dispatch (plan clipboard:VZEewZRaodZR step R2): text Nous sends with when "calm" waits here until the server's
 * load allows it (normal: CALM; light: CALM or BUSY; urgent is never held), first in, first out per pane. Each pane's queue
 * is one Space Control record (kind nous_held, actor = owner, key = pane), so a restart or deploy drops nothing; a text
 * that cannot be delivered goes back to Nous's inbox, never away silently.
 */

export type NousLoadLevel = "CALM" | "BUSY" | "OVERLOADED";
export type HeldPriority = "normal" | "light";
/** R22-2: a model change held for a CLI still starting, applied at its first empty prompt instead of a typed text. */
export interface HeldModel { modelId: string; reasoningEffort?: string }
/** R84 12/11: a space_execute configure (account, effort, mode) held for a CLI still starting, run again once its session exists. */
export type HeldConfigure = Record<string, unknown>;
/** behindModel: a text held while a model change or configure waited ahead of it; it goes back with that change if the change fails. */
/** approved: the Nous decision whose approved pane text this is (nous_msg:1d430271); it goes only at an empty prompt and its outcome is written when it arrives or goes back. */
export interface HeldText { id: string; text: string; priority: HeldPriority; heldAt: string; attempts: number; model?: HeldModel; configure?: HeldConfigure; behindModel?: true; waitNoticed?: true; approved?: string; paid?: PaidPrompt }
export interface HeldQueue { status: "HELD" | "EMPTY"; roomId: string; roomName: string; paneId: string; paneName: string; items: HeldText[] }
export interface HeldDelivery { owner: string; roomId: string; paneId: string; paneName: string; text: string; model?: HeldModel; configure?: HeldConfigure; approved?: string; paid?: PaidPrompt }

export interface PaidPrompt {
  settingId: string;
  model: HeldModel;
  /** A send refused before all of Nous's checks must go through space_send_to_pane again. */
  retrySend?: { work?: string };
}

function paidPrompt(items: HeldText[]): PaidPrompt | undefined {
  const change = items.findLast(item => item.model);
  return change?.model && PAID_OPEN_MODEL.test(change.model.modelId) ? { settingId: change.id, model: change.model } : undefined;
}

/** Safety: a pane that is never ready gets 3 tries, then the text goes back to Nous with a line (R18-6), never lost. */
export const HELD_MAX_ATTEMPTS = 3;
/** The CLI's own answer that its model menu does not list the model: final for that pane, never a try to repeat (R74). */
export const MODEL_MENU_LACKS = /not available in (?:this Claude account's|the CLI's current) model menu|model menu does not show this model|is no Claude model|The CLI rejected the model selection|model[^.]* (?:is|are) not advertised by/i;
// RSI 11/12 (9/12 13:30 Cody: "The model is not advertised by this CLI." counted as a failure, not a final refusal): the catalogue's own answer is final too.
// A model/configure that waits this long on a pane that never comes ready is named to Nous once; it keeps waiting.
export const HELD_WAIT_NOTICE_MS = 15 * 60_000;

/** The pane's last native turn when it already runs the held model (and effort, when one is asked), else null: such an item is dropped. */
export function heldModelRunning(model: HeldModel, seen: { tasks?: Array<{ modelsUsed: Array<{ modelId: string; reasoningEffort: string | null }> }> } | null) {
  const last = seen?.tasks?.at(-1)?.modelsUsed.at(-1);
  if (!last || last.modelId.replace(/\[[^\]]*\]$/, "") !== model.modelId) return null;
  return !model.reasoningEffort || last.reasoningEffort === model.reasoningEffort ? last : null;
}

export function mayDeliver(level: NousLoadLevel, priority: HeldPriority): boolean {
  return level === "CALM" || (level === "BUSY" && priority === "light");
}

export interface HeldDispatchDeps {
  repository: Pick<ControlRepository, "get" | "list" | "write" | "listActive">;
  level(): Promise<NousLoadLevel>;
  /** Sends the text to the pane as its next prompt (after its current turn), or sets its model; throws or returns ok false when it cannot. `dropped`: an approved item removed unsent (no longer wanted, or with ok false failed for good). */
  deliver(item: HeldDelivery): Promise<{ ok: boolean; result: string; dropped?: boolean }>;
  notice(owner: string, key: string, line: string): Promise<void>;
  /** Writes an approved item's decision outcome once it arrived or went back. */
  settled?(owner: string, decisionId: string, outcome: string): Promise<void>;
  now?(): string;
}

export function createHeldDispatch(deps: HeldDispatchDeps) {
  const now = deps.now ?? (() => new Date().toISOString());
  const kind = "nous_held" as const;

  /** Changes one pane's queue with the record's version check, retried on a concurrent change. */
  async function change(owner: string, target: Omit<HeldQueue, "status" | "items">, edit: (items: HeldText[]) => HeldText[] | null): Promise<HeldQueue> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const record = await deps.repository.get(kind, owner, target.paneId);
      const current = record?.value as HeldQueue | undefined;
      const items = edit([...(current?.items ?? [])]);
      if (!items) return current ?? { ...target, status: "EMPTY", items: [] };
      const next: HeldQueue = { ...target, ...(current ? { roomName: current.roomName, paneName: current.paneName } : {}), status: items.length ? "HELD" : "EMPTY", items };
      const version = record?.version ?? 0;
      if (await deps.repository.write({ kind, actorId: owner, key: target.paneId, roomId: target.roomId, version: version + 1, value: next }, version)) return next;
    }
    throw new Error("The held queue kept changing; try again.");
  }

  async function queues(owner: string | null): Promise<Array<{ owner: string; queue: HeldQueue }>> {
    const records = deps.repository.listActive ? await deps.repository.listActive(kind, ["HELD"]) : await deps.repository.list(kind, owner);
    return records.filter((record) => owner === null || record.actorId === owner)
      .map((record) => ({ owner: record.actorId, queue: record.value as HeldQueue })).filter(({ queue }) => queue.status === "HELD" && queue.items.length > 0);
  }

  const setting = (item: HeldText) => Boolean(item.model || item.configure);
  // 30/11 Nous Upgrades/Andy: a brief held while the CLI started, then the same brief sent straight, ran twice (the older copy went to a new pane, Cody).
  const superseded = (text: string) => (item: HeldText) => { const ids = setting(item) ? [] : item.text.match(/nous_msg:[0-9a-f]{8}/g) ?? []; return ids.length > 0 && ids.every((id) => text.includes(id)); };
  /**
   * 15/11 Andy (memory 420f552b): texts tick released, by pane. Their own controlSend found the next change still held and held them
   * again behind it, so model A → prompt → model B ran the prompt on B. Each is used once by the send it released.
   */
  // shortcut: in memory, so an after-turn send still scheduled across an API restart waits behind the later change again; persist it if that shows up.
  // Paid sends run NOW in this call; operatorWordsBrief can expand their text before Space Control sees it.
  const paidRelease = new AsyncLocalStorage<{ owner: string; paneId: string }>();
  const released = new Map<string, string[]>();
  const release = (paneId: string, text: string, on: boolean) => {
    const texts = released.get(paneId) ?? [];
    const at = texts.indexOf(text.trim());
    if (on) texts.push(text.trim()); else if (at >= 0) texts.splice(at, 1);
    if (texts.length) released.set(paneId, texts); else released.delete(paneId);
    return at >= 0;
  };

  async function hold(owner: string, target: Omit<HeldQueue, "status" | "items">, text: string, priority: HeldPriority = "normal", model?: HeldModel, configure?: HeldConfigure,
    approved?: string): Promise<{ id: string; waiting: number }> {
    const id = makeSpaceId("nous_held");
    const queue = await change(owner, target, (items) => [...items, { id, text, priority, heldAt: now(), attempts: 0, ...(model ? { model } : {}), ...(configure ? { configure } : {}), ...(approved ? { approved } : {}),
      ...(!model && !configure && items.some(setting) ? { behindModel: true as const, paid: paidPrompt(items) } : {}) }]);
    return { id, waiting: queue.items.length };
  }

  // The switch can fail during this write. Recompute its dependents inside the same version check in both directions.
  async function behind(owner: string, target: HeldTarget, text: string, priority: HeldPriority, retrySend?: PaidPrompt["retrySend"]) {
    const id = makeSpaceId("nous_held");
    let matchId = id, binding: string | undefined;
    const queue = await change(owner, target, items => {
      const selected = paidPrompt(items);
      if (binding && binding !== selected?.settingId) throw new Error("The pending model changed while holding this prompt. Nothing was sent.");
      binding = selected?.settingId;
      const duplicate = items.find(item => item.paid && item.text === text && (!selected || item.paid.settingId === selected.settingId));
      if (duplicate) { matchId = duplicate.id; return null; }
      if (retrySend && !selected) return null;
      if (!items.some(setting)) return items.some(superseded(text)) ? items.filter(item => !superseded(text)(item)) : null;
      return [...items, { id, text, priority, heldAt: now(), attempts: 0, behindModel: true, ...(selected ? { paid: { ...selected, retrySend } } : {}) }];
    });
    const held = queue.items.find(item => item.id === matchId);
    return held ? { id: held.id, waiting: queue.items.length, ...(held.paid ? { model: held.paid.model.modelId } : {}) } : null;
  }

  const dispatch = {
    /** Holds a text for the pane; returns how many wait for it now. */
    hold,

    /**
     * 15/11 Cleo/Finn: a prompt sent straight to a pane whose model change (or configure) is still held ran on the old model, first. Such a
     * prompt waits behind the change in the same queue; null when nothing is held for the pane, so the prompt goes now.
     */
    async holdPromptBehindModel(owner: string, target: Omit<HeldQueue, "status" | "items">, text: string, keepRelease = false): Promise<{ id: string; waiting: number } | null> {
      const paid = paidRelease.getStore();
      if (paid?.owner === owner && paid.paneId === target.paneId) return null;
      // keepRelease: Space Control's check before it schedules; the send that types the text later still uses the release.
      if (keepRelease ? released.get(target.paneId)?.includes(text.trim()) : release(target.paneId, text, false)) return null;
      return behind(owner, target, text, "light");
    },

    async holdPaidBrief(owner: string, target: HeldTarget, text: string, priority: HeldPriority, work?: string) {
      return (await behind(owner, target, text, priority, { work }))?.model ?? null;
    },

    /** Whether this approved decision's text still waits in the pane's held queue (a re-run never queues it twice). */
    async queued(owner: string, paneId: string, decisionId: string): Promise<boolean> {
      const queue = (await deps.repository.get(kind, owner, paneId))?.value as HeldQueue | undefined;
      return Boolean(queue?.items?.some((item) => item.approved === decisionId));
    },

    /** One line for Nous's world, or null when nothing is held. */
    async summary(owner: string): Promise<string | null> {
      const held = await queues(owner);
      if (!held.length) return null;
      const total = held.reduce((sum, { queue }) => sum + queue.items.length, 0);
      return `Held for a calm server: ${total} text${total === 1 ? "" : "s"} (${held.map(({ queue }) =>
        `${queue.roomName}/${queue.paneName} ${queue.items.length} since ${queue.items[0]!.heldAt.slice(11, 16)} UTC`).join(", ")}).`;
    },

    /** Delivers the oldest held text of each pane the load allows, one per pane per tick. */
    async tick(): Promise<{ delivered: number; failed: number }> {
      const held = await queues(null);
      if (!held.length) return { delivered: 0, failed: 0 };
      const level = await deps.level();
      const delivered = new Map<string, string[]>();
      let failed = 0;
      for (const { owner, queue } of held) {
        const item = queue.items[0]!;
        if (!mayDeliver(level, item.priority)) continue;
        const target = { roomId: queue.roomId, roomName: queue.roomName, paneId: queue.paneId, paneName: queue.paneName };
        let error: string | null = null;
        let dropped = false;
        if (!setting(item) && !item.paid) release(queue.paneId, item.text, true);
        try {
          const deliver = () => deps.deliver({ owner, roomId: queue.roomId, paneId: queue.paneId, paneName: queue.paneName, text: item.text, ...(item.model ? { model: item.model } : {}), ...(item.configure ? { configure: item.configure } : {}),
            ...(item.approved ? { approved: item.approved } : {}), ...(item.paid ? { paid: item.paid } : {}) });
          const outcome = await (item.paid ? paidRelease.run({ owner, paneId: queue.paneId }, deliver) : deliver());
          if (!outcome.ok) error = outcome.result;
          dropped = outcome.dropped === true;
        } catch (cause) {
          error = cause instanceof Error ? cause.message : String(cause);
        }
        if ((error !== null || dropped) && !setting(item) && !item.paid) release(queue.paneId, item.text, false);
        if (dropped) {
          await change(owner, target, (items) => items.filter((entry) => entry.id !== item.id));
          if (error !== null) await deps.notice(owner, `held-failed:${item.id}`, `${queue.roomName}/${queue.paneName}: ${error}`);
          continue;
        }
        if (error === null) {
          await change(owner, target, (items) => items.filter((entry) => entry.id !== item.id));
          if (item.approved) await deps.settled?.(owner, item.approved, `Delivered to ${queue.roomName}/${queue.paneName} at its next empty prompt (held since ${item.heldAt.slice(11, 16)} UTC).`).catch(() => undefined);
          delivered.set(owner, [...(delivered.get(owner) ?? []), `${queue.roomName}/${queue.paneName}`]);
          continue;
        }
        // R65-1: waiting for a model's empty prompt is not a failed delivery. Keep it across long turns/drafts and startup.
        // A menu that did not confirm is a failed try (5/11 Bruno/Bob: kept forever, each minute's try ended in an Esc "Kept model").
        if (((item.model || item.configure) && /Native state is unknown|Pane has no active session|Send or clear the current CLI draft|not confirmed ready for input|Wait for (?:the OpenCode|this CLI) turn to finish|is working; change its model after the current turn|Live (?:Codex|OpenCode) model control is unavailable/i.test(error)) || ((item.approved || item.paid) && /^Waits for an empty prompt/.test(error))) {
          // 30/11 Dino/Finn: 83 silent minutes of "Native state is unknown" while a handover brief waited behind the model change.
          if (!item.waitNoticed && /Waits for an empty prompt|Native state is unknown|Pane has no active session/i.test(error) && Date.parse(now()) - Date.parse(item.heldAt) >= HELD_WAIT_NOTICE_MS) {
            await change(owner, target, (items) => items.map((entry) => entry.id === item.id ? { ...entry, waitNoticed: true } : entry));
            const what = item.model ? "model change" : item.configure ? "configure" : item.paid ? "prompt" : "approved text";
            await deps.notice(owner, `held-waiting:${item.id}`, `A ${what} held for ${queue.roomName}/${queue.paneName} since ${item.heldAt.slice(11, 16)} UTC still waits (${error})`
              + `${queue.items.length > 1 ? ` with ${queue.items.length - 1} text${queue.items.length === 2 ? "" : "s"} behind it` : ""}: read the pane (space_read_pane); if its CLI is stuck or never started, restart it (space_restart_pane) and the ${what} goes after. It keeps waiting.`);
          }
          continue;
        }
        // 31/10 Alex/Max: a text left as an unsent draft is in the composer and Nous already has its line; typing it again would double it.
        const drafted = /unsent draft/.test(error);
        // 30/11 09:45 Nous Upgrades/Cody, Andy, Dana, Emma: gemini-4-neon held on starting Antigravity panes was tried 3 times against a menu that never lists it.
        const unlisted = Boolean(item.model) && MODEL_MENU_LACKS.test(error);
        const attempts = drafted || unlisted ? HELD_MAX_ATTEMPTS : item.attempts + 1;
        // A failed model change takes the texts held behind it back too: they must not run on the model they waited to leave.
        let behind: HeldText[] = [];
        await change(owner, target, items => {
          if (attempts < HELD_MAX_ATTEMPTS) return items.map(entry => entry.id === item.id ? { ...entry, attempts } : entry);
          behind = setting(item) ? items.filter(entry => entry.behindModel && (!entry.paid || entry.paid.settingId === item.id || Boolean(item.configure))) : [];
          return items.filter(entry => entry.id !== item.id && !behind.includes(entry));
        });
        // 2026-10-30 REVIEW (Alex/Dana: held texts failed 3 tries twice while its Codex read UNKNOWN): a pane not ready on 2 tries is named once, before the last try.
        const what = item.model ? "model change" : item.configure ? "configure" : "text";
        if (attempts === HELD_MAX_ATTEMPTS - 1 && /not confirmed ready for input|UNKNOWN/i.test(error)) {
          await deps.notice(owner, `held-stuck:${item.id}`, `${queue.roomName}/${queue.paneName} was not ready for input on ${attempts} tries of a ${what} held since ${item.heldAt.slice(11, 16)} UTC `
            + `(${error}): read it (space_read_pane); if its CLI is stuck, restart it (space_restart_pane) and the ${what} goes after. One try is left.`);
        }
        if (attempts >= HELD_MAX_ATTEMPTS) failed++;
        if (attempts >= HELD_MAX_ATTEMPTS && item.approved) {
          // A text left in the composer arrived as a draft: Failed would let a re-run type it a second time.
          await deps.settled?.(owner, item.approved, drafted ? `Left as an unsent draft in ${queue.roomName}/${queue.paneName}'s composer (held since ${item.heldAt.slice(11, 16)} UTC): ${error.slice(0, 600)}`
            : `Failed: held for ${queue.roomName}/${queue.paneName} since ${item.heldAt.slice(11, 16)} UTC and not delivered (${HELD_MAX_ATTEMPTS} tries: ${error.slice(0, 600)}).`).catch(() => undefined);
        }
        if (attempts >= HELD_MAX_ATTEMPTS && !drafted) {
          await deps.notice(owner, `held-failed:${item.id}`, `A ${what} held for ${queue.roomName}/${queue.paneName} since ${item.heldAt.slice(11, 16)} UTC could not be delivered `
            + `(${unlisted ? "its CLI" : `${HELD_MAX_ATTEMPTS} tries`}: ${error}). ${unlisted ? `It was: ${item.text}. This pane's model menu does not list it: do not set it again here; give the step to a pane whose CLI lists it.`
              : item.model || item.configure ? `It was: ${item.text}. Set it again or drop it.` : `Its text: "${item.text}". Send it again or drop it.`}`
            + `${behind.length ? ` The ${behind.length === 1 ? "text" : `${behind.length} texts`} held behind it went back unsent: ${behind.map((text) => `"${text.text}"`).join(", ")}; send ${behind.length === 1 ? "it" : "them"} again once the model is set.` : ""}`);
        }
      }
      for (const [owner, panes] of delivered) {
        await deps.notice(owner, "held-delivered", `The server is ${level}: delivered ${panes.length} held text${panes.length === 1 ? "" : "s"} to ${panes.join(", ")}.`);
      }
      return { delivered: [...delivered.values()].reduce((sum, panes) => sum + panes.length, 0), failed };
    }
  };
  // A slow control call can outlive the minute tick; never release its head twice.
  let draining: ReturnType<typeof dispatch.tick> | undefined;
  return { ...dispatch, tick: () => draining ??= dispatch.tick().finally(() => { draining = undefined; }) };
}

export type HeldDispatch = ReturnType<typeof createHeldDispatch>;

/** A space_execute pane prompt held until the server's load allows it (Space Control's own actions know only NOW and AFTER_TURN). */
export const calmPromptActionSchema = z.object({
  // Daily Nous errors F (7-8/11: 3 calls refused "when: expected NOW|AFTER_TURN; Unrecognized key: priority"): a calm prompt names its
  // panes like any prompt (names, state); the handler turns names into ids before the hold.
  kind: z.literal("pane"), operation: z.literal("prompt"), target: controlTargetSchema.extend({ state: controlTargetSchema.shape.state.unwrap().optional() }),
  text: z.string().trim().min(1).max(20_000), when: z.literal("calm"), priority: z.enum(["normal", "light", "urgent"]).optional()
}).strict().describe("A pane prompt sent once the server's load allows it: normal waits for CALM, light also goes when BUSY, urgent at once.");

/** What Nous's tools need: the load level now and the hold. */
export interface NousHeld { level(): Promise<NousLoadLevel>; hold: HeldDispatch["hold"]; holdPaidBrief?: HeldDispatch["holdPaidBrief"] }
export type HeldTarget = Omit<HeldQueue, "status" | "items">;
export type HeldPriorityArg = HeldPriority | "urgent";

/** space_send_to_pane with when "calm": holds the text for each pane when the load does not allow it now; null when it may go now. */
export async function holdUnlessAllowed(held: NousHeld, owner: string, targets: HeldTarget[], text: string, priority: HeldPriorityArg = "normal"): Promise<string | null> {
  if (priority === "urgent") return null;
  const level = await held.level();
  if (mayDeliver(level, priority)) return null;
  const waiting = await Promise.all(targets.map((target) => held.hold(owner, target, text, priority)));
  return `The server is ${level}: held for ${targets.map((target, index) => `${target.paneName} (${waiting[index]!.waiting} waiting)`).join(", ")}. `
    + "It goes when the server allows and you hear back in the inbox; priority \"urgent\" sends at once.";
}

/**
 * space_execute: pane prompt actions with when "calm" (and an optional priority) are held like space_send_to_pane's;
 * when the load allows they run now after the pane's turn. The rest of the batch is returned as it came.
 */
export async function holdCalmPrompts(held: NousHeld, owner: string, room: { id: string; name: string }, panes: Array<{ id: string; paneName?: string | null; title: string }>,
  actions: Array<Record<string, unknown>>): Promise<{ actions: Array<Record<string, unknown>>; held: string[] }> {
  const run: Array<Record<string, unknown>> = [];
  const notes: string[] = [];
  for (const action of actions) {
    const paneIds = (action.target as { paneIds?: unknown } | undefined)?.paneIds;
    if (action.kind !== "pane" || action.operation !== "prompt" || action.when !== "calm" || typeof action.text !== "string") { run.push(action); continue; }
    // A name the room has no open pane for goes on after the turn, so Space Control names it.
    const rest = Object.fromEntries(Object.entries(action).filter(([key]) => key !== "priority"));
    if (!Array.isArray(paneIds) || !paneIds.length || (action.target as { paneNames?: unknown[] }).paneNames?.length) { run.push({ ...rest, when: "AFTER_TURN" }); continue; }
    const targets = paneIds.map((paneId) => { const pane = panes.find((entry) => entry.id === paneId);
      return { roomId: room.id, roomName: room.name, paneId: String(paneId), paneName: pane ? pane.paneName ?? pane.title : String(paneId) }; });
    const priority = action.priority === "light" || action.priority === "urgent" ? action.priority : "normal";
    const note = await holdUnlessAllowed(held, owner, targets, action.text, priority);
    if (note) notes.push(note);
    else run.push({ kind: "pane", operation: "prompt", target: { paneIds }, text: action.text, when: "AFTER_TURN" });
  }
  return { actions: run, held: notes };
}
