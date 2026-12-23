import { fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { createRef } from "react";
import { ServerActionsMenu, type ServerActionCommand } from "../src/features/server-actions/ServerActionsMenu.js";
import { ServerCog, Wrench } from "../src/features/ui-theme/app-icons.js";

describe("ServerActionsMenu", () => {
  // 22/12: the restart and reclaim confirmations opened behind Manage, so pressing them looked like nothing happened.
  it("keeps the confirmations Manage opens above Manage itself", () => {
    const manage = readFileSync("src/features/server-actions/manage.css", "utf8");
    const metrics = readFileSync("src/features/toolbar-metrics/toolbar-metrics.css", "utf8");
    const layer = (css: string, selector: string) => Number(css.split(`${selector} {`)[1]?.split("}")[0]?.match(/z-index:\s*(\d+)/)?.[1]);
    const manageLayer = layer(manage, ".manage-backdrop");
    expect(layer(manage, ".attachment-modal.server-restart-modal")).toBeGreaterThan(manageLayer);
    expect(layer(metrics, ".toolbar-metric-dialog-backdrop")).toBeGreaterThan(manageLayer);
    expect(layer(metrics, ".toolbar-metric-action-status")).toBeGreaterThan(manageLayer);
  });

  it("renders section headers and category groups correctly", () => {
    const triggerRef = createRef<HTMLButtonElement>();
    const handleClose = vi.fn();
    const handleSelect1 = vi.fn();
    const handleSelect2 = vi.fn();

    const actions: ServerActionCommand[] = [
      {
        id: "restart-server",
        categoryHeader: "Services & Runtimes",
        label: "Restart server",
        description: "Restart the Space core services",
        icon: ServerCog,
        onSelect: handleSelect1
      },
      {
        id: "space-cli-maintenance",
        categoryHeader: "Maintenance & Speed",
        label: "Space & CLI maintenance",
        description: "Run Space health and doctor",
        icon: Wrench,
        onSelect: handleSelect2
      }
    ];

    render(
      <ServerActionsMenu
        actions={actions}
        mobile={false}
        onClose={handleClose}
        triggerRef={triggerRef}
      />
    );

    for (const name of ["Maintenance", "Connections", "Services", "Administration"]) expect(screen.getByText(name)).toBeTruthy();
    fireEvent.click(screen.getByText("Services"));
    expect(screen.getByText("Restart server")).toBeTruthy();
    expect(screen.queryByText("Space & CLI maintenance")).toBeNull();
    fireEvent.click(screen.getByText("← All sections"));
    fireEvent.click(screen.getByText("Maintenance"));
    expect(screen.getByText("Space & CLI maintenance")).toBeTruthy();
  });

  it("filters actions via search and executes on click", async () => {
    const { fireEvent } = await import("@testing-library/react");
    const triggerRef = createRef<HTMLButtonElement>();
    const handleClose = vi.fn();
    const handleSelect = vi.fn();

    const actions: ServerActionCommand[] = [
      {
        id: "restart-server",
        label: "Restart server",
        description: "Restart the Space core services",
        icon: ServerCog,
        onSelect: handleSelect
      },
      {
        id: "space-cli-maintenance",
        label: "Space & CLI maintenance",
        description: "Run Space health and doctor",
        icon: Wrench,
        onSelect: vi.fn()
      }
    ];

    render(
      <ServerActionsMenu
        actions={actions}
        mobile={false}
        onClose={handleClose}
        triggerRef={triggerRef}
      />
    );

    const searchInput = screen.getByRole("textbox", { name: "Find an action" });
    fireEvent.change(searchInput, { target: { value: "maintenance" } });

    expect(screen.queryByText("Restart server")).toBeNull();
    expect(screen.getByText("Space & CLI maintenance")).toBeTruthy();
    fireEvent.change(searchInput, { target: { value: "restart" } });
    fireEvent.keyDown(searchInput, { key: "Enter" });
    expect(handleSelect).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(searchInput, { key: "Escape" });
    expect((searchInput as HTMLInputElement).value).toBe("");
    expect(handleClose).not.toHaveBeenCalled();

    const closeBtn = screen.getByRole("button", { name: "Close Manage" });
    fireEvent.click(closeBtn);
    expect(handleClose).toHaveBeenCalled();
  });
});
