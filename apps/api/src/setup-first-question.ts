import type { Pane } from "@space/contracts";
import { isFanoutPromptPane, promptWhenReady, type FanoutPromptDeps } from "./pane-fanout-prompt.js";

/** Plan coWUp step 8: the Getting Started agent opens with one question with options, on any CLI (OpenCode first stays). */
export const SETUP_FIRST_QUESTION_PROMPT = [
  "Hello! I have just set up Space and this is my first agent session.",
  "Ask me one question before anything else: \"What should we do first?\" with these options:",
  "A) Build a small script and run it, B) Research a topic for me, C) Connect my mail, D) Something else.",
  "Use your structured question tool if you have one, otherwise a numbered list, and wait for my answer.",
  "Then do a small first job for my choice and keep it short: for A write a short script in this folder and run it,",
  "for B ask the topic and give five points with sources, for C tell me where in Space I connect mail, for D ask what I need."
].join(" ");

/**
 * Types the first question into the starter room's agent pane and returns the seconds from `startedAtMs` to the agent's first
 * answer (the pane back at its prompt), or null when there is no agent pane or it never got busy within the wait.
 */
export async function askSetupFirstQuestion(deps: FanoutPromptDeps & { listPanes(roomId: string): Promise<Pane[]> | Pane[] },
  roomId: string, traceId: string, startedAtMs = Date.now(), timeoutMs = 600_000, pollMs = 2_000): Promise<number | null> {
  const pane = (await deps.listPanes(roomId)).find((item) => !item.isClosed && isFanoutPromptPane(item));
  if (!pane) return null;
  await promptWhenReady(deps, pane, SETUP_FIRST_QUESTION_PROMPT, traceId);
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let busy = false;
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline; await sleep(pollMs)) {
    const { state } = await deps.inspect(pane).catch(() => ({ state: "UNKNOWN" }));
    const atPrompt = state === "IDLE" || state === "WAITING_FOR_INPUT";
    if (busy && atPrompt) return Math.round((Date.now() - startedAtMs) / 1000);
    busy ||= !atPrompt && state !== "UNKNOWN";
  }
  return null;
}
