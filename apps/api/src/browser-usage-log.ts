import { redactMemoryText } from "@space/runtime";

/** Host name only: the log says which site without keeping paths or queries. */
export const siteOf = (url: unknown): string | null => {
  try { return typeof url === "string" ? new URL(url).hostname : null; } catch { return null; }
};

/**
 * Operator 14/12: every refused or failed CLI browser request is logged (pane.cli.browser_request.failed), so the browser tools
 * can be improved from what really went wrong; read them with scripts/space-browser-usage-report.mjs.
 */
export function browserFailureMetadata(route: string, claims: { roomId: string; paneId: string; cliSessionId: string } | null, body: unknown, error: unknown) {
  const input = (body ?? {}) as { targetPaneId?: unknown; pageId?: unknown; slot?: unknown; isolate?: unknown; newPane?: unknown; targetUrl?: unknown;
    command?: { type?: unknown }; actions?: Array<{ targetPaneId?: unknown; action?: { type?: unknown } }> };
  const failure = error as { message?: unknown; code?: unknown; statusCode?: unknown; details?: { hostCode?: unknown } } | null;
  return {
    route,
    roomId: claims?.roomId ?? null,
    cliPaneId: claims?.paneId ?? null,
    cliSessionId: claims?.cliSessionId ?? null,
    targetPaneId: typeof input.targetPaneId === "string" ? input.targetPaneId : typeof input.actions?.[0]?.targetPaneId === "string" ? input.actions[0].targetPaneId : null,
    pageId: typeof input.pageId === "string" ? input.pageId : null,
    request: route === "session" ? { slot: input.slot === true, isolate: input.isolate === true, newPane: input.newPane === true, site: siteOf(input.targetUrl) }
      : route === "commands" ? { commandType: typeof input.command?.type === "string" ? input.command.type : null }
      : { actionTypes: (input.actions ?? []).map((item) => (typeof item.action?.type === "string" ? item.action.type : null)) },
    reason: redactMemoryText(typeof failure?.message === "string" ? failure.message : String(error)).slice(0, 500),
    code: typeof failure?.code === "string" ? failure.code : null,
    statusCode: typeof failure?.statusCode === "number" ? failure.statusCode : null,
    hostCode: failure?.details?.hostCode ?? null
  };
}
