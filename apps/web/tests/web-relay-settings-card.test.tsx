import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebRelaySettingsCard } from "../src/features/settings/WebRelaySettingsCard.js";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const serve = (body: unknown, ok = true) => vi.stubGlobal("fetch", vi.fn(async () => ({ ok, status: ok ? 200 : 404, json: async () => body })));

// Settings › Web relay (plan clipboard:coWUp-NOwDb6 step 7γ): the web server's /web-relay/status, never a guess.
describe("WebRelaySettingsCard", () => {
  it("says off when the relay is not set", async () => {
    serve({ state: "off", host: null, certificateExpires: null });
    render(<WebRelaySettingsCard />);
    expect(await screen.findByText("Off: reachable on your network only.")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows the https address and certificate once online", async () => {
    serve({ state: "online", host: "abc.on.spaceapp.dev", certificateExpires: "2027-03-01T00:00:00.000Z" });
    render(<WebRelaySettingsCard />);
    expect(await screen.findByText("Online.")).toBeTruthy();
    expect(screen.getByRole("link").getAttribute("href")).toBe("https://abc.on.spaceapp.dev");
    expect(screen.getByText(/Certificate valid until:/)).toBeTruthy();
  });

  it("says unknown when an older web server has no status", async () => {
    serve({}, false);
    render(<WebRelaySettingsCard />);
    expect(await screen.findByText("Unknown: this web server does not report it.")).toBeTruthy();
  });
});
