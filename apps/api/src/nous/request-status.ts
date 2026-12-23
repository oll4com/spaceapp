import { SpaceConflictError } from "@space/runtime";

/** Φ1.4 (operator 19/12, plan clipboard:eGnPLOrIPPAU): an open request's status is one field, changed only along REQUEST_TRANSITIONS, each change kept with its code. */
export const REQUEST_STATUSES = ["OPEN", "CLOSED", "DONE", "REOPENED"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
/** Why a status changed: the code path, never words. */
export const REQUEST_STATUS_CODES = ["OPENED", "OUTCOME_REPORTED", "NOT_OPERATOR", "ALREADY_DONE", "ALREADY_ANSWERED", "RECORDED_IN_DONE", "DONE_NO_ALERT", "CLOSED_BY_NOUS", "DONE_HELD", "REOPENED_BY_NOUS"] as const;
export type RequestStatusCode = (typeof REQUEST_STATUS_CODES)[number];
/** Φ1.4 (5): Done is this one status of the request, set by the codes that record it in Done; the Requests tab reads it (requests.ts). */
export const DONE_CODES: ReadonlySet<RequestStatusCode> = new Set(["RECORDED_IN_DONE", "ALREADY_DONE", "DONE_NO_ALERT"]);
/** A new note starts OPEN, or CLOSED/DONE (space_open_requests records a close with no open note); a close becomes DONE once its Done is recorded; a held Done puts a close back;
 * REOPENED is final, a fresh OPEN note carries the request on. */
export const REQUEST_TRANSITIONS = { NEW: ["OPEN", "CLOSED", "DONE"], OPEN: ["CLOSED", "DONE"], CLOSED: ["OPEN", "DONE", "REOPENED"], DONE: ["REOPENED"], REOPENED: [] } as const satisfies Record<RequestStatus | "NEW", readonly RequestStatus[]>;
export interface RequestTransition { from: RequestStatus | null; to: RequestStatus; at: string; code: RequestStatusCode }

type Fields = { closedAt?: string; reopenedAt?: string; status?: RequestStatus; transitions?: RequestTransition[] };
const fromFields = (entry: Fields): RequestStatus => entry.reopenedAt ? "REOPENED" : entry.closedAt ? "CLOSED" : "OPEN";
/** The stored status; a note written before 21/12 has none, and its fields give it as requestsOf read them (never DONE: those read Done the older way). */
export const requestStatusOf = (entry: Fields): RequestStatus => entry.status ?? fromFields(entry);

/** The note to store: its status follows its fields, and a change from the stored note (`prior`, null for a new one) must be in the table and is appended with its code. */
export function withRequestStatus<T extends Fields>(prior: Fields | null, next: T, code: RequestStatusCode, at: string): T & { status: RequestStatus } {
  const from = prior ? requestStatusOf(prior) : null;
  const closedAs = DONE_CODES.has(code) || from === "DONE" ? "DONE" : "CLOSED";
  const to = fromFields(next) === "CLOSED" ? closedAs : fromFields(next);
  const transitions = prior?.transitions ?? [];
  if (from === to) return { ...next, status: to, ...(transitions.length ? { transitions } : {}) };
  if (!(REQUEST_TRANSITIONS[from ?? "NEW"] as readonly RequestStatus[]).includes(to)) throw new SpaceConflictError(`An open request cannot go from ${from ?? "new"} to ${to} (${code}).`);
  return { ...next, status: to, transitions: [...transitions, { from, to, at, code }] };
}
