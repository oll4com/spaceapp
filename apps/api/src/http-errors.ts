import type {} from "./request-context.js";
import type { FastifyReply } from "fastify";
import { holdCodeOf, holdFactsOf, withHoldCode } from "@space/contracts";

/** A coded refusal keeps its hold code and facts across Space Control's in-process HTTP calls (controlInvoke). */
export const SPACE_HOLD_HEADER = "x-space-hold";
export const holdHeaderOf = (error: unknown): string | null => { const code = holdCodeOf(error); return code ? JSON.stringify({ holdCode: code, ...holdFactsOf(error) }) : null; };
/** The refusal error with the code a response's hold header carries (none when absent or malformed). */
export function withHeaderHold<E extends Error>(error: E, header: unknown): E {
  let parsed: unknown;
  try { parsed = typeof header === "string" ? JSON.parse(header) : null; } catch { parsed = null; }
  const code = holdCodeOf(parsed);
  return code ? withHoldCode(error, code, holdFactsOf(parsed)) : error;
}

export function sendApiError(reply: FastifyReply, statusCode: number, code: string, message: string, details?: unknown) {
  return reply.status(statusCode).send({
    error: {
      code,
      message,
      details,
      requestId: reply.request.requestIdForSpace
    }
  });
}

// Daily Nous errors G (8/11 12:00: tasks.update ×2 answered "Invalid request data." and nothing else): an error answer read back by
// Space Control names the fields its validation refused.
export function apiErrorText(body: { error?: { message?: string; details?: unknown } }, statusCode: number) {
  const issues = body.error?.details as { formErrors?: string[]; fieldErrors?: Record<string, string[]> } | undefined;
  const fields = [...(issues?.formErrors ?? []), ...Object.entries(issues?.fieldErrors ?? {}).map(([key, messages]) => `${key}: ${messages.join(", ")}`)].join("; ");
  return `${body.error?.message ?? `Protected control failed (HTTP ${statusCode}).`}${fields ? ` ${fields}` : ""}`;
}
