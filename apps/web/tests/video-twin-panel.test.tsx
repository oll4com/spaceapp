import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultVideoPaneMetadata, type Pane } from "@space/contracts";
import { TwinPanel } from "../src/features/video-pane/TwinPanel.js";

const apiMock = vi.hoisted(() => ({ videoTwin: vi.fn(), videoJob: vi.fn() }));
vi.mock("../src/api.js", () => ({ api: apiMock }));

const pane = { id: "pane:video-1" } as Pane;
const t = (text: string, vars?: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (_, key: string) => String(vars?.[key] ?? ""));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("TwinPanel", () => {
  it("waits for the voice and look, estimates the cost, and makes the video from the script", async () => {
    const settings = defaultVideoPaneMetadata().settings;
    const onPatch = vi.fn();
    const { rerender } = render(<TwinPanel pane={pane} settings={settings} busy={false} t={t} onPatch={onPatch} />);
    expect((screen.getByRole("button", { name: "Make video" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("ElevenLabs voice id"), { target: { value: "Abc123Abc123Abc123Ab" } });
    fireEvent.blur(screen.getByLabelText("ElevenLabs voice id"));
    expect(onPatch).toHaveBeenCalledWith({ voice: "Abc123Abc123Abc123Ab", avatarId: null, avatarEngine: "avatar_iv" });

    rerender(<TwinPanel pane={pane} settings={{ ...settings, twin: { voice: "Abc123Abc123Abc123Ab", avatarId: "look-1", avatarEngine: "avatar_iv" } }} busy={false} t={t} onPatch={onPatch} />);
    fireEvent.change(screen.getByLabelText("Script"), { target: { value: "α".repeat(140) } });
    expect(screen.getByText("About 10 s, about $0.82 (HeyGen and ElevenLabs list prices).")).toBeTruthy();
    apiMock.videoTwin.mockResolvedValue({ job: { id: "vjob:1", status: "DONE" } });
    fireEvent.click(screen.getByRole("button", { name: "Make video" }));
    expect(apiMock.videoTwin).not.toHaveBeenCalled(); // spending needs the second click
    expect(screen.getByRole("alertdialog").textContent).toContain("This spends about $0.82");
    fireEvent.click(screen.getByRole("button", { name: "Yes, make it" }));
    await waitFor(() => expect(screen.getByText("Done: the video is in the Library.")).toBeTruthy());
    expect(apiMock.videoTwin).toHaveBeenCalledWith("pane:video-1", { text: "α".repeat(140), aspect: "16:9" });
  });

  const ready = { ...defaultVideoPaneMetadata().settings, twin: { voice: "Abc123Abc123Abc123Ab", avatarId: "look-1", avatarEngine: "avatar_iv" as const } };
  const startConfirm = () => {
    fireEvent.change(screen.getByLabelText("Script"), { target: { value: "Γεια σας" } });
    fireEvent.click(screen.getByRole("button", { name: "Make video" }));
  };

  it("Cancel and any edit drop the confirmation without spending", () => {
    render(<TwinPanel pane={pane} settings={ready} busy={false} t={t} onPatch={vi.fn()} />);
    startConfirm();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    startConfirm();
    fireEvent.change(screen.getByLabelText("Script"), { target: { value: "Άλλο κείμενο" } });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(apiMock.videoTwin).not.toHaveBeenCalled();
  });

  it("shows a failed job and calls onDone when the job finishes", async () => {
    apiMock.videoTwin.mockResolvedValue({ job: { id: "vjob:2", status: "FAILED", error: "TTS_KEY_PERMISSION: no text_to_speech" } });
    const onDone = vi.fn();
    const { unmount } = render(<TwinPanel pane={pane} settings={ready} busy={false} t={t} onPatch={vi.fn()} onDone={onDone} />);
    startConfirm();
    fireEvent.click(screen.getByRole("button", { name: "Yes, make it" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("TTS_KEY_PERMISSION"));
    unmount();
    apiMock.videoTwin.mockResolvedValue({ job: { id: "vjob:3", status: "DONE" } });
    render(<TwinPanel pane={pane} settings={ready} busy={false} t={t} onPatch={vi.fn()} onDone={onDone} />);
    startConfirm();
    fireEvent.click(screen.getByRole("button", { name: "Yes, make it" }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  });
});
