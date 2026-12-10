import type { z } from "zod";

type ZodIssue = z.ZodError["issues"][number];

/**
 * Daily audit 10/12 (goal 53bf54b0): 1,548 of 2,221 refused Nous calls in 24 h were a number or flag written as text ("20", "true").
 * Such a value at a path the schema wants as a number or boolean is read as one; any other mismatch stays refused.
 */
export function literalArgs(raw: Record<string, unknown>, issues: readonly ZodIssue[]): Record<string, unknown> | null {
  let copy: Record<string, unknown> | null = null;
  for (const issue of issues) {
    if (issue.code !== "invalid_type" || !issue.path.length || !["number", "int", "boolean"].includes(String(issue.expected))) continue;
    const parent = issue.path.slice(0, -1).reduce<unknown>((at, key) => (at as Record<PropertyKey, unknown> | undefined)?.[key], copy ?? raw);
    const key = issue.path.at(-1)!;
    const value = parent && typeof parent === "object" ? (parent as Record<PropertyKey, unknown>)[key] : undefined;
    if (typeof value !== "string") continue;
    const text = value.trim();
    const read = issue.expected === "boolean" ? ({ true: true, false: false } as Record<string, boolean>)[text.toLowerCase()]
      : /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : undefined;
    if (read === undefined) continue;
    copy ??= structuredClone(raw);
    (issue.path.slice(0, -1).reduce<unknown>((at, k) => (at as Record<PropertyKey, unknown>)[k], copy) as Record<PropertyKey, unknown>)[key] = read;
  }
  return copy;
}
