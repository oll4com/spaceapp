import type { z } from "zod";

// Findings 9/12 (272 of 970 refusals): a number or boolean written as text is that value; any other mismatch is still refused.
type Issue = z.core.$ZodIssue;

const scalarFromText = (value: unknown, expected: string): unknown => {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if ((expected === "number" || expected === "int") && /^-?\d+(?:\.\d+)?$/.test(text)) return Number(text);
  if (expected === "boolean" && /^(?:true|false)$/i.test(text)) return text.toLowerCase() === "true";
  return undefined;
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
  if (issue.code === "invalid_type") {
    const value = scalarFromText(valueAt(raw, path), issue.expected);
    return value === undefined ? [] : [[path, value] as [PropertyKey[], unknown]];
  }
  // A union (e.g. number | null) names its type errors per branch: the first branch that takes the text as a scalar wins.
  if (issue.code === "invalid_union") return issue.errors.map((branch) => fixes(raw, branch, path)).find((found) => found.length) ?? [];
  return [];
});

/** The arguments with every text number or boolean the schema refused turned into that value, or null when there is none. */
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
