/** A toast/native push can open Nous before its lazy dock mounts. Keep the requested view until that mount consumes it. */
export const NOUS_DONE_OPEN_EVENT = "space:nous-done-open";
let pending = false;
export function requestDoneView(): void {
  pending = true;
  window.dispatchEvent(new Event(NOUS_DONE_OPEN_EVENT));
}
export function consumeDoneView(): boolean {
  const requested = pending;
  pending = false;
  return requested;
}
/** The same for Nous › Updates (R73): a click on an update's toast or pop-up opens that view. */
let updatesPending = false;
export function requestUpdatesView(): void {
  updatesPending = true;
  window.dispatchEvent(new Event(NOUS_DONE_OPEN_EVENT));
}
export function consumeUpdatesView(): boolean {
  const requested = updatesPending;
  updatesPending = false;
  return requested;
}
/** The same for one plan's view: Go on a needs-you card about a plan with no open pane opens that plan (operator 13/11 15:37 BKK: a dead Go to pane). */
let planPending: string | null = null;
export function requestPlanView(planId: string): void {
  planPending = planId;
  window.dispatchEvent(new Event(NOUS_DONE_OPEN_EVENT));
}
export function consumePlanView(): string | null {
  const requested = planPending;
  planPending = null;
  return requested;
}
/** The bell (plan clipboard:aE7U1J_gU9OV): it opens Nous's «Εισερχόμενα», the one place every notice is read and answered. */
let inboxPending = false;
export function requestInboxView(): void {
  inboxPending = true;
  window.dispatchEvent(new Event(NOUS_DONE_OPEN_EVENT));
}
export function consumeInboxView(): boolean {
  const requested = inboxPending;
  inboxPending = false;
  return requested;
}
/** Writes text into Nous's message field without sending it: an appointment's Send to Nous (operator 14/12) leaves the rest for the operator. */
export const NOUS_COMPOSE_EVENT = "space:nous-compose";
export function requestNousCompose(text: string): void {
  window.dispatchEvent(new CustomEvent<string>(NOUS_COMPOSE_EVENT, { detail: text }));
}
