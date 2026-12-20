import { z } from "zod";

/** Φ1.2: every Space id kind with its prefix and the shape of its bare id, so one function writes a bare id in its full form. */
export const SPACE_REF_KINDS = {
  task: { prefix: "task:", bare: /^[A-Za-z0-9_-]{12}$/ }, // format: id-prefix
  pane: { prefix: "pane:", bare: /^[A-Za-z0-9_-]{12}$/ }, // format: id-prefix
  artifact: { prefix: "artifact:", bare: /^[A-Za-z0-9_-]{6,80}$/ }, // format: id-prefix
  plan: { prefix: "clipboard:", bare: /^[A-Za-z0-9_-]{6,64}$/ }, // format: id-prefix
  decision: { prefix: "nous_decision:", bare: /^[A-Za-z0-9_-]{6,80}$/ }, // format: id-prefix
  followup: { prefix: "nous_followup:", bare: /^[A-Za-z0-9_-]{6,80}$/ }, // format: id-prefix
  mailReview: { prefix: "mailrev:", bare: /^[A-Za-z0-9_-]{6,80}$/ }, // format: id-prefix
} as const;

export type SpaceRefKind = keyof typeof SPACE_REF_KINDS;

/** A bare id of this kind gets its prefix; anything else (a full id, a name, null, a list) comes back unchanged. */
export function spaceRef(kind: SpaceRefKind, value: unknown): unknown {
  if (typeof value !== "string") return value;
  const { prefix, bare } = SPACE_REF_KINDS[kind];
  const trimmed = value.trim();
  return bare.test(trimmed) ? `${prefix}${trimmed}` : value;
}

/** The argument field for an id of this kind: a bare id gets its prefix, then only the full form passes. */
export const spaceRefSchema = (kind: SpaceRefKind) => {
  const { prefix, bare } = SPACE_REF_KINDS[kind];
  return z.preprocess((value) => spaceRef(kind, value), z.string().trim().regex(new RegExp(`^${prefix}${bare.source.slice(1)}`)));
};

/** spaceRef for a value already known to be a string. */
export const spaceRefText = (kind: SpaceRefKind, value: string): string => spaceRef(kind, value) as string;
