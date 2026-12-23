import { ListTodo, UserCheck } from "../ui-theme/app-icons.js";
import type { Pane } from "@space/contracts";
import { sideSurfaceMeta } from "../docks/side-surface-meta.js";
import { modeIcons } from "./pane-mode-icons.js";

/**
 * Operator 19/12: the header shows who opened the pane, as its color does: Nous blue, a copilot red, the operator yellow, a Task or an agent purple.
 * shortcut: read from the color, so a pane the operator recolors shows the new color's opener; store the opener on the pane if that misleads.
 */
export function paneOpener(pane: Pick<Pane, "categoryColor" | "engineerCopilotMetadata">) {
  switch (pane.categoryColor) {
    case "blue": return { by: "nous", Icon: sideSurfaceMeta.nous.icon, label: "Opened by Nous" };
    case "red": return pane.engineerCopilotMetadata?.role === "WORKER" ? { by: "copilot", Icon: modeIcons.ENGINEER_COPILOT, label: "Opened by the Engineer Copilot" } : null;
    case "yellow": return { by: "operator", Icon: UserCheck, label: "Opened by you" };
    case "purple": return { by: "task", Icon: ListTodo, label: "Opened by a Task or an agent" };
    default: return null;
  }
}

export function PaneOpenerIcon({ pane }: { pane: Pane }) {
  const opener = paneOpener(pane);
  if (!opener) return null;
  return (
    <opener.Icon className="pane-opener-icon" data-category-color={pane.categoryColor ?? undefined} size={14} role="img" aria-hidden={false} aria-label={opener.label}>
      <title>{opener.label}</title>
    </opener.Icon>
  );
}
