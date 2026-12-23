// Optional modules the server has on (review F14): a public install starts without them unless
// SPACE_OPTIONAL_MODULES enables them. A payload without the list (older server) means all are on.
export const SERVER_MODULES_EVENT = "space:server-modules-changed";
let enabled: ReadonlySet<string> | null = null;
// Space's own deploy workflow and business tabs mean nothing on a public install; an older server says nothing and shows them.
let isPublicInstall = false;

export function noteServerModules<T>(payload: T): T {
  const { optionalModules: list, publicInstall: isPublic } = (payload ?? {}) as { optionalModules?: unknown; publicInstall?: unknown };
  if (typeof isPublic === "boolean") isPublicInstall = isPublic;
  if (Array.isArray(list)) {
    enabled = new Set(list.filter((id): id is string => typeof id === "string"));
    if (typeof window !== "undefined") window.dispatchEvent(new Event(SERVER_MODULES_EVENT));
  }
  return payload;
}

export function serverModuleOn(id: string): boolean {
  return enabled === null || enabled.has(id);
}

export function publicInstall(): boolean {
  return isPublicInstall;
}

// The Space operator's own business and Space Gateway's costs, in the Nous dock and its settings.
const OWN_SERVER_NOUS_TABS: ReadonlySet<string> = new Set(["investors", "affiliate", "examplestore", "credits", "tokens"]);
export const nousTabOnThisInstall = (id: string): boolean => !(isPublicInstall && OWN_SERVER_NOUS_TABS.has(id));

// Pane agents off (public default, SPACE_AGENT_PANE_ENABLED unset): Create offers no chat pane that could only say so.
let chatPaneReady = true;

export function noteChatPaneReady<T>(payload: T): T {
  const ready = (payload as { isChatPaneReady?: unknown } | null)?.isChatPaneReady;
  if (typeof ready === "boolean" && ready !== chatPaneReady) {
    chatPaneReady = ready;
    if (typeof window !== "undefined") window.dispatchEvent(new Event(SERVER_MODULES_EVENT));
  }
  return payload;
}

export function chatPaneOn(): boolean {
  return chatPaneReady;
}
