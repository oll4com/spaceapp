import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SpaceToggle } from "../src/features/ui-controls/SpaceToggle.js";
import { announceUiLanguage, ensureUiLanguagePack } from "../src/features/ui-language/ui-language.js";

function ToggleHarness() {
  const [enabled, setEnabled] = useState(false);
  return (
    <SpaceToggle
      label="Shared control"
      detail="Shared switch detail"
      checked={enabled}
      onChange={setEnabled}
    />
  );
}

describe("SpaceToggle", () => {
  afterEach(() => cleanup());

  it("uses native keyboard semantics with the shared Enabled and Disabled presentation", () => {
    render(<ToggleHarness />);

    const toggle = screen.getByRole("switch", { name: "Shared control" }) as HTMLInputElement;
    expect(toggle.tagName).toBe("INPUT");
    expect(toggle.type).toBe("checkbox");
    expect(toggle.checked).toBe(false);
    expect(screen.getByText("Disabled")).toBeTruthy();

    fireEvent.click(toggle);

    expect(toggle.checked).toBe(true);
    expect(screen.getByText("Enabled")).toBeTruthy();
    expect(document.querySelector(".space-toggle-track .space-toggle-thumb")).toBeTruthy();
  });

  it("keeps disabled switches immutable and visibly disabled", () => {
    const onChange = vi.fn();
    render(<SpaceToggle label="Locked control" checked={false} disabled onChange={onChange} />);

    const toggle = screen.getByRole("switch", { name: "Locked control" }) as HTMLInputElement;
    fireEvent.click(toggle);

    expect(toggle.disabled).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
    expect(toggle.closest(".space-toggle")?.getAttribute("data-disabled")).toBe("true");
  });

  it("shows a Settings switch in Greek, and keeps an explicit accessible name", async () => {
    await ensureUiLanguagePack("el");
    act(() => announceUiLanguage("el"));
    try {
      render(<>
        <SpaceToggle label="Sound" help="A chime for notifications that need you (follows the Space volume)." checked onChange={() => {}} />
        <SpaceToggle label="Shell" ariaLabel="Nous may use a shell" help="x" checked={false} onChange={() => {}} />
      </>);
      expect(screen.getByRole("switch", { name: "Ήχος" })).toBeTruthy();
      expect(screen.getByText("Ενεργό")).toBeTruthy();
      expect(screen.getByRole("switch", { name: "Nous may use a shell" })).toBeTruthy();
      expect(screen.getByText("Ανενεργό")).toBeTruthy();
    } finally { act(() => announceUiLanguage("en")); }
  });
});
