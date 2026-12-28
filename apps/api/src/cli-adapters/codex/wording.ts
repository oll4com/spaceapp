/** The prompt Codex types itself when its plan is accepted. */
export function isImplementationRequest(text: string): boolean {
  return /\bimplement\s+the\s+plan\b/i.test(text);
}

export const codexInterruptShown = (screen: string): boolean => /Conversation interrupted/i.test(screen);

export const CODEX_GOAL_CONTEXT_OPENING = '<codex_internal_context source="goal">';
/** The text Codex writes in place of an image it could not process. */
export const CODEX_IMAGE_OMITTED = "image content omitted because it could not be processed";

/** Text naming the context Codex itself opens a thread with. */
export const codexBootstrapText = (text: string): boolean => /# AGENTS\.md instructions for\s|<environment_context(?:>|\s)/iu.test(text);

/** The summary Codex opens a compacted thread with, written as a user message. */
export const codexCompactionSummary = (text: string): boolean => /^\s*Another language model started to solve this problem and produced a summary\b/i.test(text);

/** A user record that is only that context. */
export const codexBootstrapEnvelope = (value: string): boolean =>
  value.startsWith("# AGENTS.md instructions for ") && value.includes("<environment_context>") && value.endsWith("</environment_context>");

/** The exit code a command's output names, in either of Codex's two wordings. */
export function codexExitCode(output: string): number | undefined {
  const code = /(?:Exit code:?|exited with code)\s*(-?\d+)/i.exec(output)?.[1];
  return code === undefined ? undefined : Number(code);
}
