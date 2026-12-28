import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { UiThemeSettingsCard } from "../src/features/ui-theme/UiThemeSettingsCard.js";

describe("UiThemeSettingsCard", () => {
  it.each(["classic", "codex", "motion"] as const)("changes icon packs while preserving the %s theme", (theme) => {
    const onChange = vi.fn();
    const { container } = render(<UiThemeSettingsCard currentAppearance="dark" currentIconPack="lucide" currentTheme={theme} onChange={onChange} />);
    fireEvent.click(container.querySelector("[data-icon-pack-preview=material-rounded]")!);
    expect(onChange).toHaveBeenCalledWith({ theme, appearance: "dark", background: "spaceapp", iconPack: "material-rounded" });
    expect(screen.getByRole("button", { name: "Graphite" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Motion", hidden: true })).toBeTruthy();
  });

  it("previews every icon pack, Space Duotone included, and marks the current one", () => {
    const { container } = render(<UiThemeSettingsCard currentAppearance="dark" currentIconPack="space" currentTheme="modern" onChange={vi.fn()} />);
    const rows = [...container.querySelectorAll<HTMLElement>("[data-icon-pack-preview]")];
    expect(rows.map((row) => row.dataset.iconPackPreview)).toEqual(["space", "lucide", "material-rounded", "motion", "aurora"]);
    expect(rows.map((row) => row.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false", "false"]);
    expect(rows[0]!.textContent).toBe("Space Duotone (default)");
  });

  it("enables icon packs in Classic while keeping its fixed dark appearance", () => {
    render(
      <UiThemeSettingsCard
        currentAppearance="system"
        currentIconPack="lucide"
        currentTheme="classic"
        onChange={vi.fn()}
      />
    );

    expect(screen.getByRole("button", { name: "Classic" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByRole("combobox", { name: "Modern color mode" })).toBeNull();
    expect(within(screen.getByRole("group", { name: "Icon pack" })).getAllByRole("button")).toHaveLength(5);
    expect(screen.queryByRole("button", { name: "Apply and reload" })).toBeNull();
  });

  it("requests an immediate reload whenever the interface theme changes", () => {
    const onChange = vi.fn();
    render(
      <UiThemeSettingsCard
        currentAppearance="system"
        currentIconPack="lucide"
        currentTheme="classic"
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Modern" }));

    expect(onChange).toHaveBeenCalledWith({
      appearance: "system",
      background: "spaceapp",
      iconPack: "lucide",
      theme: "modern"
    });
  });

  it("applies Modern color and icon changes independently without a footer action", () => {
    const onChange = vi.fn();
    render(
      <UiThemeSettingsCard
        currentAppearance="dark"
        currentIconPack="lucide"
        currentTheme="modern"
        onChange={onChange}
      />
    );

    fireEvent.change(screen.getByRole("combobox", { name: "Modern color mode" }), {
      target: { value: "light" }
    });
    fireEvent.click(within(screen.getByRole("group", { name: "Icon pack" })).getAllByRole("button")[2]!);

    expect(onChange).toHaveBeenNthCalledWith(1, {
      appearance: "light",
      background: "spaceapp",
      iconPack: "lucide",
      theme: "modern"
    });
    expect(onChange).toHaveBeenNthCalledWith(2, {
      appearance: "dark",
      background: "spaceapp",
      iconPack: "material-rounded",
      theme: "modern"
    });
  });

  it("allows switching background between SpaceApp and theme default", () => {
    const onChange = vi.fn();
    render(
      <UiThemeSettingsCard
        currentAppearance="dark"
        currentBackground="spaceapp"
        currentIconPack="lucide"
        currentTheme="modern"
        onChange={onChange}
      />
    );

    expect(screen.getByRole("button", { name: "SpaceApp" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "None" }));
    expect(onChange).toHaveBeenCalledWith({
      appearance: "dark",
      background: "none",
      iconPack: "lucide",
      theme: "modern"
    });
  });

  it("brings the Aurora background and icon pack along with the Aurora theme", () => {
    const onChange = vi.fn();
    render(<UiThemeSettingsCard currentAppearance="dark" currentBackground="none" currentIconPack="lucide" currentTheme="modern" onChange={onChange} />);
    fireEvent.click(within(screen.getByRole("group", { name: "More themes", hidden: true })).getByRole("button", { name: "Aurora", hidden: true }));
    expect(onChange).toHaveBeenCalledWith({ appearance: "dark", background: "aurora", iconPack: "aurora", theme: "aurora" });
  });

  it("brings the Jarvis and Aira backgrounds with their themes, keeps the icon pack and stays dark", () => {
    const onChange = vi.fn();
    const { rerender } = render(<UiThemeSettingsCard currentAppearance="system" currentBackground="spaceapp" currentIconPack="space" currentTheme="modern" onChange={onChange} />);
    fireEvent.click(within(screen.getByRole("group", { name: "More themes", hidden: true })).getByRole("button", { name: "Jarvis", hidden: true }));
    expect(onChange).toHaveBeenLastCalledWith({ appearance: "system", background: "jarvis", iconPack: "space", theme: "jarvis" });
    fireEvent.click(within(screen.getByRole("group", { name: "More themes", hidden: true })).getByRole("button", { name: "Aira", hidden: true }));
    expect(onChange).toHaveBeenLastCalledWith({ appearance: "system", background: "aira", iconPack: "space", theme: "aira" });
    rerender(<UiThemeSettingsCard currentAppearance="system" currentBackground="aira" currentIconPack="space" currentTheme="aira" onChange={onChange} />);
    expect(screen.queryByRole("combobox", { name: "Modern color mode" })).toBeNull();
  });

  it("brings the Liquid Glass wallpaper with its theme, keeps the icon pack and allows light and dark", () => {
    const onChange = vi.fn();
    const { rerender } = render(<UiThemeSettingsCard currentAppearance="system" currentBackground="spaceapp" currentIconPack="lucide" currentTheme="modern" onChange={onChange} />);
    fireEvent.click(within(screen.getByRole("group", { name: "Theme previews" })).getByRole("button", { name: "Liquid Glass" }));
    expect(onChange).toHaveBeenCalledWith({ appearance: "system", background: "liquid-glass", iconPack: "lucide", theme: "liquid-glass" });
    rerender(<UiThemeSettingsCard currentAppearance="system" currentBackground="liquid-glass" currentIconPack="lucide" currentTheme="liquid-glass" onChange={onChange} />);
    expect((screen.getByRole("combobox", { name: "Modern color mode" }) as HTMLSelectElement).disabled).toBe(false);
  });

  it("shows the tint slider only for Liquid Glass and reports each change", () => {
    const onGlassTintChange = vi.fn();
    const { rerender } = render(<UiThemeSettingsCard currentAppearance="dark" currentIconPack="space" currentTheme="modern" currentGlassTint={50} onGlassTintChange={onGlassTintChange} onChange={vi.fn()} />);
    expect(screen.queryByRole("slider", { name: "Liquid Glass tint" })).toBeNull();
    rerender(<UiThemeSettingsCard currentAppearance="dark" currentIconPack="space" currentTheme="liquid-glass" currentGlassTint={50} onGlassTintChange={onGlassTintChange} onChange={vi.fn()} />);
    const slider = screen.getByRole("slider", { name: "Liquid Glass tint" }) as HTMLInputElement;
    expect([slider.value, slider.getAttribute("aria-valuetext")]).toEqual(["50", "50% tinted"]);
    fireEvent.change(slider, { target: { value: "15" } });
    expect(onGlassTintChange).toHaveBeenCalledWith(15);
  });

  it("previews every theme and background and applies a tile like its select", () => {
    const onChange = vi.fn();
    const { container } = render(<UiThemeSettingsCard currentAppearance="dark" currentBackground="spaceapp" currentIconPack="lucide" currentTheme="modern" onChange={onChange} />);
    const themes = within(screen.getByRole("group", { name: "Theme previews" })).getAllByRole("button");
    expect(themes.map((tile) => [tile.textContent, tile.getAttribute("aria-pressed")])).toEqual([
      ["Modern", "true"], ["Graphite", "false"], ["Liquid Glass", "false"]
    ]);
    const more = [...container.querySelectorAll<HTMLElement>(".ui-theme-more .ui-theme-preview")];
    expect(more.map((tile) => tile.textContent)).toEqual(["Classic", "Motion", "Aurora", "Jarvis", "Aira"]);
    fireEvent.click(themes[0]!);
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(themes[2]!);
    expect(onChange).toHaveBeenLastCalledWith({ appearance: "dark", background: "liquid-glass", iconPack: "lucide", theme: "liquid-glass" });
    const backgrounds = within(screen.getByRole("group", { name: "Background previews" })).getAllByRole("button");
    expect(backgrounds.map((tile) => tile.textContent)).toEqual(["SpaceApp", "Aurora", "Liquid Glass", "Jarvis", "Aira", "None"]);
    fireEvent.click(backgrounds[2]!);
    expect(onChange).toHaveBeenLastCalledWith({ appearance: "dark", background: "liquid-glass", iconPack: "lucide", theme: "modern" });
  });

  it("keeps a saved theme from More themes in sight (operator 22/12)", () => {
    render(<UiThemeSettingsCard currentAppearance="dark" currentIconPack="lucide" currentTheme="jarvis" onChange={vi.fn()} />);
    expect(within(screen.getByRole("group", { name: "Theme previews" })).getByRole("button", { name: "Jarvis" }).getAttribute("aria-pressed")).toBe("true");
  });
});
