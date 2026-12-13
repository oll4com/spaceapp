import { z } from "zod";

/** Operator 13/12: a live pane browser unused this many minutes is closed by the reaper (browser-reaper.ts); unset reads as 15. */
export const BROWSER_IDLE_MINUTES = [5, 10, 15, 30, 60, 120] as const;
export type BrowserIdleMinutes = typeof BROWSER_IDLE_MINUTES[number];
export const BROWSER_IDLE_DEFAULT_MINUTES: BrowserIdleMinutes = 15;
export const browserIdleSettingsSchema = z.object({ minutes: z.literal(BROWSER_IDLE_MINUTES).default(BROWSER_IDLE_DEFAULT_MINUTES) }).strict();

/** The owner's idle minutes before an unused pane browser closes (15 when unset or unreadable). */
export function browserIdleMinutes(settings: { browserIdle?: unknown } | null | undefined): BrowserIdleMinutes {
  return browserIdleSettingsSchema.safeParse(settings?.browserIdle ?? {}).data?.minutes ?? BROWSER_IDLE_DEFAULT_MINUTES;
}
