import { header } from "./gmail-mime.js";

/** The headers automatedMail reads; Gmail metadata reads must ask for them. */
export const AUTOMATED_MAIL_HEADERS = ["Auto-Submitted", "Content-Type", "List-Id", "List-Unsubscribe", "Precedence", "Return-Path", "X-Failed-Recipients"] as const;
const BULK_PRECEDENCE = new Set(["bulk", "list", "junk"]);

/** Φ3.1: mail no person wrote, from its headers: RFC 3834 Auto-Submitted, RFC 2919/2369 list headers, Precedence, RFC 5321 null sender, RFC 6522 report. */
export function automatedMail(message: { payload?: unknown }): boolean {
  const payload = message.payload as { mimeType?: unknown; headers?: unknown } | undefined;
  const headers = payload?.headers;
  const autoSubmitted = header(headers, "Auto-Submitted").split(";")[0]!.trim().toLowerCase();
  return (autoSubmitted !== "" && autoSubmitted !== "no")
    || header(headers, "List-Id") !== "" || header(headers, "List-Unsubscribe") !== ""
    || BULK_PRECEDENCE.has(header(headers, "Precedence").trim().toLowerCase())
    || header(headers, "Return-Path").trim() === "<>"
    || String(payload?.mimeType ?? "").toLowerCase() === "multipart/report";
}

/** A MIME header's parameters (RFC 2045), names lower-cased, values unquoted. */
export const mimeParams = (value: string) => new Map(value.split(";").slice(1).map((part) => {
  const at = part.indexOf("=");
  return [part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim().replace(/^"|"$/g, "")] as const;
}));

/** Φ3: a delivery failure report from its structure: RFC 6522 multipart/report with report-type delivery-status (RFC 3464), or a null sender (RFC 5321) naming X-Failed-Recipients; `failed` lists those recipients. */
export function deliveryReport(message: { payload?: unknown }): { failed: string[] } | null {
  const payload = message.payload as { mimeType?: unknown; headers?: unknown } | undefined;
  const headers = payload?.headers;
  const failed = header(headers, "X-Failed-Recipients").split(",").map((address) => address.trim().toLowerCase()).filter(Boolean);
  const report = String(payload?.mimeType ?? "").toLowerCase() === "multipart/report"
    && mimeParams(header(headers, "Content-Type")).get("report-type")?.toLowerCase() === "delivery-status";
  return report || (header(headers, "Return-Path").trim() === "<>" && failed.length) ? { failed } : null;
}
