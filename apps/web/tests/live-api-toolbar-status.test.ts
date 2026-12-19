import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.resetModules(); });

// PROBLEMS Π3 18/12: the toolbar read sends the tags of the parts it holds; parts left out come from the held copy.
describe("live API toolbar status", () => {
  it("sends the held tags and fills in the parts the API left out", async () => {
    vi.useFakeTimers();
    const urls: string[] = [];
    const answers = [
      { sessions: { summary: { running: 1 } }, models: { range: "10m" }, health: null, tags: { sessions: "W/\"s1\"", models: "W/\"m1\"" } },
      { models: { range: "10m", fresh: true }, tags: { sessions: "W/\"s1\"", models: "W/\"m2\"" } }
    ];
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (input) => {
      urls.push(String(input));
      return Response.json(answers[urls.length - 1]);
    }));
    const { api } = await import("../src/live-api.js");
    expect(await api.toolbarStatus()).toEqual({ sessions: { summary: { running: 1 } }, models: { range: "10m" }, health: null });
    vi.advanceTimersByTime(26_000);
    expect(await api.toolbarStatus()).toEqual({ sessions: { summary: { running: 1 } }, models: { range: "10m", fresh: true }, health: null });
    expect(urls).toEqual(["/api/toolbar/status", `/api/toolbar/status?${new URLSearchParams({ sessions: "W/\"s1\"", models: "W/\"m1\"" })}`]);
  });
});
