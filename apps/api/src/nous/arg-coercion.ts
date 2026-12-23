import type { z } from "zod";

// Findings 9/12 (272 of 970 refusals): a number or boolean written as text is that value, a blank text is no value; any other mismatch is still refused.
type Issue = z.core.$ZodIssue;

const scalarFromText = (value: unknown, expected: string): unknown => {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if ((expected === "number" || expected === "int") && /^-?\d+(?:\.\d+)?$/.test(text)) return Number(text);
  if (expected === "boolean" && ["true", "false"].includes(text.toLowerCase())) return text.toLowerCase() === "true";
  return undefined;
};

// Review 10/12: an object or array sent as JSON text ({"step": "{\"step\":3}"}) is that value.
const jsonFromText = (value: unknown): unknown => {
  if (typeof value !== "string" || !/^\s*[[{]/.test(value)) return undefined;
  try { const parsed: unknown = JSON.parse(value); return parsed && typeof parsed === "object" ? parsed : undefined; } catch { return undefined; }
};

// 16/12 (minimax space_subagents tasks, space_close_pane panes): a list sent as an object is its items ({"0": a, "1": b}), the one list or item under one key, or that one object.
const listFromObject = (value: unknown): unknown[] | undefined => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length && entries.every(([key], index) => key === String(index))) return entries.map(([, item]) => item);
  if (entries.length === 1) return Array.isArray(entries[0]![1]) ? entries[0]![1] as unknown[] : [entries[0]![1]];
  return [value];
};

const valueAt = (root: unknown, path: PropertyKey[]): unknown =>
  path.reduce<unknown>((node, key) => node && typeof node === "object" ? (node as Record<PropertyKey, unknown>)[key] : undefined, root);

const setAt = (root: unknown, path: PropertyKey[], value: unknown): unknown => {
  if (!path.length) return value;
  const [key, ...rest] = path as [PropertyKey, ...PropertyKey[]];
  if (Array.isArray(root)) return root.map((item, index) => index === Number(key) ? setAt(item, rest, value) : item);
  if (!root || typeof root !== "object") return root;
  return { ...root, [key]: setAt((root as Record<PropertyKey, unknown>)[key], rest, value) };
};

const fixes = (raw: unknown, issues: readonly Issue[], base: PropertyKey[] = []): Array<[PropertyKey[], unknown]> => issues.flatMap((issue) => {
  const path = [...base, ...issue.path];
  // Step log 5-13/12 (6 refusals: answerKind, waitsOn.ask, refs.mailThread, project.planId): null where the schema takes no null is no value; a required field is then named as missing.
  if (path.length && valueAt(raw, path) === null) return [[path, undefined] as [PropertyKey[], unknown]];
  // A string at or above the refused path (a preprocess such as waitsOn's may have read it as other words) that is JSON text of an object or array.
  for (let end = 1; end <= path.length; end += 1) {
    if (end === path.length && !(issue.code === "invalid_type" && (issue.expected === "object" || issue.expected === "array"))) break;
    const value = jsonFromText(valueAt(raw, path.slice(0, end)));
    if (value !== undefined) return [[path.slice(0, end), value] as [PropertyKey[], unknown]];
  }
  if (issue.code === "invalid_type") {
    if (issue.expected === "array") { const list = listFromObject(valueAt(raw, path)); if (list) return [[path, list] as [PropertyKey[], unknown]]; }
    const value = scalarFromText(valueAt(raw, path), issue.expected);
    return value === undefined ? [] : [[path, value] as [PropertyKey[], unknown]];
  }
  // 10/12 (space_ask_operator refs.planId ""): a blank text where the schema needs one character is no value; a required field is then named as missing.
  if (issue.code === "too_small" && issue.origin === "string") {
    const value = valueAt(raw, path);
    return typeof value === "string" && !value.trim() ? [[path, undefined] as [PropertyKey[], unknown]] : [];
  }
  // A union (e.g. number | null) names its type errors per branch: the first branch that takes the text as a scalar wins.
  if (issue.code === "invalid_union") return issue.errors.map((branch) => fixes(raw, branch, path)).find((found) => found.length) ?? [];
  return [];
});

/** The arguments with every text number, boolean or JSON object/array the schema refused turned into that value, or null when there is none. */
export function coercedScalarArgs(raw: Record<string, unknown>, issues: readonly Issue[]): Record<string, unknown> | null {
  const found = fixes(raw, issues);
  return found.length ? found.reduce<unknown>((args, [path, value]) => setAt(args, path, value), raw) as Record<string, unknown> : null;
}

/** A plan step whose id came nested ({step: {step: 3, status}}) is that step: the inner fields fill the outer object. */
export function flatPlanStep(raw: Record<string, unknown>): Record<string, unknown> {
  const step = raw.step as Record<string, unknown> | undefined;
  const inner = step && typeof step === "object" && !Array.isArray(step) ? step.step : undefined;
  if (!inner || typeof inner !== "object" || Array.isArray(inner)) return raw;
  const { step: id, id: alt, ...rest } = inner as Record<string, unknown>;
  return { ...raw, step: { ...rest, ...step, step: id ?? alt } };
}

// Review 12/12: a value with the model's own tool-call markup leaked in ("<parameter name=\"step\">2") is the value inside it; a whole number is that number.
export function withoutToolMarkup(value: unknown): unknown {
  // format: html
  if (typeof value !== "string" || !/<\/?parameter\b/i.test(value)) return value;
  // format: html
  const text = value.replace(/<\/?parameter\b[^>]*>/gi, "").trim();
  return /^\d+$/.test(text) ? Number(text) : text;
}
