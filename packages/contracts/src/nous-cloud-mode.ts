export type NousCloudMode = "simple" | "advanced";

/** Nous Cloud starts in Simple (operator 29/11 12:25 BKK): new boxes and boxes without a saved choice; only a saved "advanced" opens Advanced. */
export const nousCloudMode = (settings: { cloudMode?: string | null } | null | undefined): NousCloudMode =>
  settings?.cloudMode === "advanced" ? "advanced" : "simple";
