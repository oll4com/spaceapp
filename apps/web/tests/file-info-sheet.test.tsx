import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../src/api.js", () => ({ api: { artifactMetadata: vi.fn(() => new Promise(() => undefined)) } }));
import { FileInfoDialog } from "../src/features/file-info/FileInfoDialog.js";

const setPhone = (matches: boolean) => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({ matches, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() })) as unknown as typeof window.matchMedia;
};
beforeEach(() => setPhone(false));
afterEach(() => { cleanup(); delete (window as { matchMedia?: unknown }).matchMedia; });

describe("file Details on a phone (Vaul bottom sheet, plan clipboard:uY7PO19Wt0Ke)", () => {
  it("keeps the centred dialog on a desktop", () => {
    render(<FileInfoDialog artifactId="artifact:1" filename="logo.png" onClose={() => undefined} />);
    expect(document.querySelector(".file-info-modal")).toBeTruthy();
    expect(document.querySelector(".file-info-sheet")).toBeNull();
  });

  it("opens a bottom sheet with the same facts on a phone, and closes it with Escape", async () => {
    setPhone(true);
    const onClose = vi.fn();
    render(<FileInfoDialog artifactId="artifact:1" filename="logo.png" onClose={onClose} />);
    const sheet = await screen.findByRole("dialog", { name: "Details of logo.png" }, { timeout: 4000 });
    expect(sheet.classList.contains("file-info-sheet")).toBe(true);
    expect(screen.getByText("Made by")).toBeTruthy();
    expect(document.querySelector(".file-info-modal")).toBeNull();
    fireEvent.keyDown(sheet, { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });
});
