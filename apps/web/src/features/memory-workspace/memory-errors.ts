import { SpaceApiError } from "../../runtime/SpaceRuntime.js";

// Memory browsing can be turned off (SPACE_MEMORY_GRAPH_ENABLED=false): say so in plain words, never the server code (plan RSGA3 step 5).
export const MEMORY_BROWSING_OFF = "Memory browsing is not turned on for this SpaceApp yet. Nous still saves and recalls what it learns; this view stays empty until browsing is on.";

export function memoryErrorText(caught: unknown, fallback: string): string {
  if (caught instanceof SpaceApiError && caught.code === "MEMORY_GRAPH_DISABLED") return MEMORY_BROWSING_OFF;
  return caught instanceof Error ? caught.message : fallback;
}
