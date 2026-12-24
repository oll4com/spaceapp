import { browserActionTextMaxChars, spaceAgentBrowserActionObservationSchema } from "@space/contracts";
import { describe, expect, it } from "vitest";
import { safeBrowserActionRequestForResponse, safeBrowserObservationText, safeBrowserObservationUrl, safeBrowserPagesForResponse } from "../src/browser-observation.js";

describe("browser URLs echoed to agents", () => {
  it("a navigate result drops the fragment and token-like query values (15/11 transcript leak)", () => {
    const request = { targetPaneId: "pane:browser", action: { type: "navigate", url: "https://x/cb?code=one&page=2#access_token=abc" } } as never;
    const echoed = JSON.stringify([safeBrowserActionRequestForResponse(request), safeBrowserObservationUrl("https://x/cb#access_token=abc"),
      safeBrowserPagesForResponse({ pages: [{ pageId: "p1", url: "https://x/cb#access_token=abc" }] })]);
    expect(echoed).not.toMatch(/abc|one|#/);
    expect(echoed).toContain("https://x/cb?code=%5BREDACTED%5D&page=2");
  });
});

describe("page text answered to agents", () => {
  it("arrives whole up to the Browser Host's own cut, so its line about missing characters is not lost (23/12)", () => {
    const end = "\n[Space: text cut here, 10002 more characters not shown]";
    // Redaction may make a text longer than the Browser Host's limit; that must not refuse the answer.
    const page = `Bearer a ${"a".repeat(browserActionTextMaxChars - end.length - 9)}${end}`;
    const text = safeBrowserObservationText(page)!;
    expect(text.startsWith("Bearer [REDACTED]")).toBe(true);
    expect(text.length).toBeGreaterThan(browserActionTextMaxChars);
    expect(text.endsWith(end)).toBe(true);
    expect(spaceAgentBrowserActionObservationSchema.shape.text.parse(text)).toBe(text);
  });
});
