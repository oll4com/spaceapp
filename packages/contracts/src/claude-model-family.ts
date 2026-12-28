export const CLAUDE_MODEL_FAMILIES = ["opus", "sonnet", "haiku", "fable"] as const;
export type ClaudeModelFamily = (typeof CLAUDE_MODEL_FAMILIES)[number];

/** The Claude family a model id or its display name carries as a part of its own: `claude-sonnet-5-5`, `claude:opus`, `Haiku 5.5`. */
export const claudeModelFamily = (model: string | null | undefined): ClaudeModelFamily | null => {
  for (const part of (model ?? "").toLowerCase().split(/[^a-z]+/)) {
    const family = CLAUDE_MODEL_FAMILIES.find((known) => known === part);
    if (family) return family;
  }
  return null;
};
