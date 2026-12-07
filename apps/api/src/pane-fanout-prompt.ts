import type { Pane } from "@space/contracts";

export interface FanoutPromptDeps {
  hasSession(pane: Pane): Promise<boolean>;
  start(pane: Pane, traceId: string): Promise<unknown>;
  inspect(pane: Pane): Promise<{ state: string }>;
  send(pane: Pane, text: string, traceId: string): Promise<unknown>;
  sleep?(ms: number): Promise<void>;
}

/** Agent CLI panes only: a root shell would run the prompt as commands. */
export const isFanoutPromptPane = (pane: Pane) => pane.mode === "TERMINAL" && !!pane.terminalRuntimeId && pane.terminalRuntimeId !== "cli:root";

/**
 * Best-of-N fan-out (compare gap #2): the same prompt goes once into each new agent pane when its CLI is at its prompt.
 * shortcut: a CLI that is not ready within timeoutMs gets nothing and the API log says so; upgrade to a held Space Control schedule if that bites.
 */
export async function promptWhenReady(deps: FanoutPromptDeps, pane: Pane, text: string, traceId: string, timeoutMs = 180_000, pollMs = 2_000) {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  // Space Control's prompt starts a pane without a session the same way.
  if (!await deps.hasSession(pane)) await deps.start(pane, traceId).catch(() => undefined);
  for (const deadline = Date.now() + timeoutMs; Date.now() < deadline; await sleep(pollMs)) {
    const { state } = await deps.inspect(pane).catch(() => ({ state: "UNKNOWN" }));
    if (state === "IDLE" || state === "WAITING_FOR_INPUT") return deps.send(pane, text, traceId);
  }
  throw new Error(`${pane.id} was not at its prompt within ${Math.round(timeoutMs / 1000)} s; the fan-out prompt was not sent.`);
}
