// Nous › Models (operator 20/12): every SpaceApp model with scores by category, filtered by text, voice or multimodal.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { NousModelsView } from "@space/contracts";
import { kindsOf, NousModels } from "../src/features/nous/NousModels.js";
import { liveRuntime } from "../src/live/live-runtime.js";
import { installSpaceRuntime } from "../src/runtime/SpaceRuntime.js";

const view: NousModelsView = { checkedAt: "2026-12-20T15:25:24.658Z", artificialAnalysis: "used", models: [
  { id: "zai:glm", name: "glm-4.5-flash", provider: "space-gateway-zai", source: "gateway", inputs: ["text"], available: true, check: 4, ms: 11500, aa: { intelligence: 30, coding: 20 } },
  { id: "nvidia:kimi", name: "kimi-k3.1-pro", provider: "space-gateway-nvidia", source: "gateway", inputs: ["text"], available: true, check: 4, ms: 2000, aa: { intelligence: 43, coding: 12 } },
  { id: "gemini:live", name: "Gemini Live", provider: "Gemini", source: "voice", inputs: ["audio", "image"], available: false, check: null, ms: null, aa: {} },
  { id: "transcription:whisper-1", name: "whisper-1", provider: "Voice input", source: "voice", inputs: ["audio"], available: true, check: null, ms: null, aa: {} }] };

beforeEach(() => { installSpaceRuntime(liveRuntime); localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const names = () => within(screen.getByRole("list", { name: /^Models by/ })).getAllByRole("listitem").map((item) => item.querySelector(".nous-models-name")?.firstChild?.textContent);

describe("Nous Models tab", () => {
  it("sorts by the chosen category and filters by kind", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(view), { status: 200, headers: { "content-type": "application/json" } })));
    render(<NousModels active />);
    await screen.findByRole("list", { name: "Models by Nous check" });
    fireEvent.click(screen.getByRole("button", { name: /^Coding \d/ }));
    expect(names().slice(0, 2)).toEqual(["glm-4.5-flash", "kimi-k3.1-pro"]);
    fireEvent.click(screen.getByRole("button", { name: /^Intelligence \d/ }));
    expect(names().slice(0, 2)).toEqual(["kimi-k3.1-pro", "glm-4.5-flash"]);
    fireEvent.click(screen.getByRole("button", { name: /^Voice \d/ }));
    expect(names()).toEqual(["whisper-1", "Gemini Live"]);
    fireEvent.click(screen.getByRole("button", { name: /^Multimodal \d/ }));
    expect(names()).toEqual(["Gemini Live"]);
    fireEvent.click(screen.getByRole("button", { name: "Available only" }));
    expect(screen.getByText("No model matches these filters")).toBeTruthy();
  });

  it("offers only categories with scores, searches and clears the filters", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(view), { status: 200, headers: { "content-type": "application/json" } })));
    render(<NousModels active />);
    await screen.findByRole("list", { name: "Models by Nous check" });
    expect(screen.getByRole("button", { name: "Coding 2" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Agentic/ })).toBeNull();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search models" }), { target: { value: "KIMI" } });
    expect(names()).toEqual(["kimi-k3.1-pro"]);
    fireEvent.change(screen.getByRole("searchbox", { name: "Search models" }), { target: { value: "nothing" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(names()).toHaveLength(4);
    fireEvent.change(screen.getByRole("combobox", { name: "Provider" }), { target: { value: "Gemini" } });
    expect(names()).toEqual(["Gemini Live"]);
  });

  it("reads a live model that sees as both voice and multimodal", () => {
    expect(kindsOf(view.models[2]!)).toEqual(["voice", "multimodal"]);
    expect(kindsOf(view.models[0]!)).toEqual(["text"]);
  });
});
