import type { FastifyInstance, RouteShorthandOptions } from "fastify";
import { z } from "zod";
import type { BrowserRuntimeInput, Pane } from "@space/contracts";
import { maskReadoutPath, maskReadoutText } from "./browser-page-readout.js";
import { sendApiError } from "./http-errors.js";
import { idParamSchema, parseBody, parseQuery } from "./route-parsing.js";

/**
 * Teach a task (plan clipboard:lIJvTm_bz0ck step Δ8): the operator does it once in a teleported pane browser and each tap becomes a step
 * (the page and the label of what was tapped). Keys and field values are never read: a field is "fill in <label>". Stopping returns the
 * steps; the phone puts them in the chat, where Nous saves them as a skill (space_skill_save) and, if asked, a routine (space_task_add).
 */

/** What a tap hit, read before the tap is played (a link's tap leaves the page). */
export interface TeachTarget { host: string; path: string; title: string; label: string; field: boolean; secret: boolean }

/** The control at a viewport point (CSS px), in the page's isolated world; null when no control is there (a tap on text, a scroll). */
export const teachTargetScript = (x: number, y: number) => `(() => {
  const clean = (text) => String(text || '').replace(/\\s+/g, ' ').trim();
  const hit = document.elementFromPoint(${Number(x)}, ${Number(y)});
  const el = hit && hit.closest('a,button,input,select,textarea,summary,label,[contenteditable]:not([contenteditable=false]),[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=radio],[role=option],[role=switch],[role=combobox],[onclick]');
  if (!el) return { none: true };
  const byIds = (ids) => clean((ids || '').split(/\\s+/).map((id) => document.getElementById(id)?.innerText || document.getElementById(id)?.textContent || '').join(' '));
  const field = (el.tagName === 'INPUT' && !['button', 'submit', 'reset', 'checkbox', 'radio', 'image'].includes(el.type)) || el.tagName === 'TEXTAREA' || el.isContentEditable || el.getAttribute('role') === 'combobox';
  const label = clean([...(el.labels || [])].map((l) => l.innerText || l.textContent).join(' ')) || el.getAttribute('aria-label') || byIds(el.getAttribute('aria-labelledby'))
    || el.placeholder || el.title || el.getAttribute('name') || (field ? '' : clean(el.innerText || el.textContent || el.value || el.alt));
  const secret = /password|passcode|one-time-code|\\botp\\b|token|secret|\\bpin\\b|cvv|cvc|\\bcc-|card|\\bssn\\b|security code|verification code/i
    .test([el.type, el.autocomplete, el.getAttribute('name'), label].join(' '));
  return { host: location.host, path: location.pathname, title: clean(document.title), label: clean(label).slice(0, 120), field, secret };
})()`;

const where = (step: TeachTarget) => `On ${maskReadoutText(step.title) || step.host} (${step.host}${maskReadoutPath(step.path)})`;
/** The steps as skill lines; a tap repeated on the same control (a double tap) is one step. */
export function renderTeachSteps(steps: TeachTarget[]): string[] {
  const lines = steps.map((step) => step.field
    ? `${where(step)}: fill in "${maskReadoutText(step.label) || "the field"}"${step.secret ? " (a secret: sign in with space_vault, never ask for it in the chat)" : " (with the task's value)"}`
    : `${where(step)}: tap "${maskReadoutText(step.label) || "the control"}"`);
  return lines.filter((line, index) => line !== lines[index - 1]);
}

export function createBrowserTeach(read: (pane: Pane, x: number, y: number) => Promise<TeachTarget | { none: true }>) {
  // shortcut: kept in this API process until the phone stops; a restart mid-teach loses the steps. Upgrade if teaching outlives restarts.
  const teaching = new Map<string, TeachTarget[]>();
  return {
    start: (paneId: string) => { teaching.set(paneId, []); },
    stop: (paneId: string) => { const steps = teaching.get(paneId); teaching.delete(paneId); return steps ?? null; },
    /** Before a touch is played: a touch start on a pane being taught records what it hits; a failed read loses only that step. */
    async before(pane: Pane, input: BrowserRuntimeInput): Promise<void> {
      const steps = teaching.get(pane.id);
      const point = input.type === "TOUCH" && input.eventType === "touchStart" ? input.touchPoints[0] : undefined;
      if (!steps || !point) return;
      const target = await read(pane, point.x, point.y).catch(() => null);
      // shortcut: a scroll that starts on a link records it as a tap; the operator reads the steps before they are sent to Nous.
      if (target && !("none" in target)) steps.push(target);
    }
  };
}

export function registerBrowserTeachRoutes(app: FastifyInstance, teach: ReturnType<typeof createBrowserTeach>, options: {
  routeOptions: Pick<RouteShorthandOptions, "config">; teleported(paneId: string): boolean;
}) {
  app.post("/api/panes/:id/browser/teach", options.routeOptions, async (request, reply) => {
    const { id } = parseQuery(idParamSchema, request.params);
    const { on } = parseBody(z.object({ on: z.boolean() }).strict(), request.body ?? {});
    if (!on) { const steps = teach.stop(id); return { on: false, steps: steps ? renderTeachSteps(steps) : [] }; }
    if (!options.teleported(id)) return sendApiError(reply, 409, "TELEPORT_OFF", "Open this browser on the phone first, then teach.");
    teach.start(id);
    return { on: true };
  });
}
