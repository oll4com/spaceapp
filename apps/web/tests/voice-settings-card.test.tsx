import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LIVE_AUDIO_PROVIDERS } from "@space/contracts";
import { VoiceSettingsCard } from "../src/features/voice-input/VoiceSettingsCard.js";
import { defaultVoiceComposerSettings, writeVoiceComposerSettings } from "../src/voice-settings.js";
import { useVoiceInput } from "../src/features/voice-input/VoiceInputProvider.js";

vi.mock("../src/features/voice-input/VoiceInputProvider.js", () => ({ useVoiceInput: vi.fn() }));
vi.mock("../src/voice-settings.js", async (original) => ({
  ...await original<typeof import("../src/voice-settings.js")>(),
  writeVoiceComposerSettings: vi.fn()
}));

describe("Voice settings card", () => {
  const refresh = vi.fn();
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useVoiceInput).mockReturnValue({
      settings: { ...defaultVoiceComposerSettings, engine: "relay", opening: "Remember this", terminalTurnControl: false },
      serverSettings: { enabled: true, statusReason: "Ready", providerOptions: ["google", "openai"], languageOptions: ["auto", "el", "en"] },
      settingsLoading: false,
      settingsError: null,
      refreshServerSettings: refresh
    } as unknown as ReturnType<typeof useVoiceInput>);
  });

  it("renders provider choices without writing preferences during hydration", () => {
    render(<VoiceSettingsCard />);
    expect(screen.getByText("READY")).toBeTruthy();
    expect(within(screen.getByRole("combobox", { name: /Voice provider/ })).getAllByRole("option").map(option => option.getAttribute("value"))).toEqual(["google", "openai"]);
    expect(writeVoiceComposerSettings).not.toHaveBeenCalled();
  });

  it("selects the new provider's model and voice while retaining unrelated preferences", () => {
    render(<VoiceSettingsCard />);
    fireEvent.change(screen.getByRole("combobox", { name: /Voice provider/ }), { target: { value: "openai" } });
    expect(writeVoiceComposerSettings).toHaveBeenCalledExactlyOnceWith({
      ...defaultVoiceComposerSettings,
      engine: "relay",
      provider: "openai",
      model: LIVE_AUDIO_PROVIDERS.openai.defaultModel,
      voice: LIVE_AUDIO_PROVIDERS.openai.defaultVoice,
      opening: "Remember this",
      terminalTurnControl: false
    });
  });

  it("marks SenseVoice offline and recommends Gemini or Whisper when the language is Greek", () => {
    const sense = { ...defaultVoiceComposerSettings, engine: "relay" as const, provider: "local" as const, model: "local-sensevoice-small" as const };
    vi.mocked(useVoiceInput).mockReturnValue({ ...useVoiceInput(), settings: { ...sense, language: "el" } });
    const { unmount } = render(<VoiceSettingsCard />);
    expect(within(screen.getByRole("combobox", { name: /Voice model/ })).getByRole("option", { name: "local-sensevoice-small · Offline" })).toBeTruthy();
    expect(screen.getByRole("note").textContent).toMatch(/does not know Greek\. For Greek, choose Gemini or Whisper\./);
    unmount();
    vi.mocked(useVoiceInput).mockReturnValue({ ...useVoiceInput(), settings: { ...sense, language: "en" } });
    render(<VoiceSettingsCard />);
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("changes insertion mode without losing provider or terminal preferences", () => {
    render(<VoiceSettingsCard />);
    fireEvent.change(screen.getByRole("combobox", { name: /Insert mode/ }), { target: { value: "replace" } });
    expect(writeVoiceComposerSettings).toHaveBeenCalledExactlyOnceWith({
      ...defaultVoiceComposerSettings, engine: "relay", insertMode: "replace", opening: "Remember this", terminalTurnControl: false
    });
  });

  it("defaults to the free browser engine and shows the paid provider rows only for the relay", () => {
    vi.mocked(useVoiceInput).mockReturnValue({ ...useVoiceInput(), settings: { ...defaultVoiceComposerSettings } });
    vi.stubGlobal("webkitSpeechRecognition", class {});
    render(<VoiceSettingsCard />);
    expect(screen.queryByText("READY")).toBeNull();
    expect(screen.getByText(/this browser's speech recognition/)).toBeTruthy();
    expect(screen.queryByRole("combobox", { name: /Voice provider/ })).toBeNull();
    expect(screen.getByRole("combobox", { name: /Language/ })).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: /Engine/ }), { target: { value: "relay" } });
    expect(writeVoiceComposerSettings).toHaveBeenCalledExactlyOnceWith({ ...defaultVoiceComposerSettings, engine: "relay" });
    vi.unstubAllGlobals();
  });

  it("leaves the CLI pane buttons and shortcuts to their own section", () => {
    render(<VoiceSettingsCard />);
    expect(screen.queryByRole("group", { name: "Visible shortcuts" })).toBeNull();
    expect(screen.queryByRole("switch", { name: "Plans" })).toBeNull();
  });

  it("shows unavailable settings and retries only from the explicit refresh action", () => {
    vi.mocked(useVoiceInput).mockReturnValue({
      ...useVoiceInput(), serverSettings: null, settingsError: "Voice provider unavailable"
    });
    render(<VoiceSettingsCard />);
    expect(screen.getByRole("alert").textContent).toContain("Voice provider unavailable");
    expect(refresh).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Voice input actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Refresh voice status" }));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(writeVoiceComposerSettings).not.toHaveBeenCalled();
  });
});
