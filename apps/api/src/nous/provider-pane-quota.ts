export const NO_PANE_QUOTA = "no Google quota for gemini panes";

/** The pane catalog's quota decision wins over cached Gateway percentages; unknown keeps the catalog's permissive behavior. */
export function providerHasPaneQuota(room: { paneQuota?: boolean }): boolean {
  return room.paneQuota !== false;
}
