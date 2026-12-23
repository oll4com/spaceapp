/** The most bytes of a "review" prompt: agent-review passes it as one argv string (MAX_ARG_STRLEN 128 KiB); same bounds in deploy/*-vscode-parity agent_chat_prompt_fits. */
export const REVIEW_PROMPT_MAX_BYTES = 120_000;
