// nous_msg:2b5890bf (5/12 SaaSHub): a CAPTCHA reaches the operator only after its own solver ran on that page in the last 10 minutes.
import { describe, expect, it } from "vitest";
import { solversFirst } from "../src/browser-solver-first.js";

const now = Date.parse("2026-12-05T13:24:54.986Z");
const run = (solver: string, at = "2026-12-05T13:23:59.698Z", pageId: string | null = "F4BD") => ({ solver, status: "CLEARED", pageId, url: "https://www.saashub.com/register", at });

describe("solver first", () => {
  it("asks for the check's own solver on this page, not any solver", () => {
    const hcaptcha = { widgets: ["hcaptcha"], pageId: "F4BD", now };
    expect(solversFirst({ ...hcaptcha, attempts: [run("Cloudflare")] })).toEqual(["space_browser_hcaptcha"]);
    expect(solversFirst({ ...hcaptcha, attempts: [run("hCaptcha")] })).toEqual([]);
    expect(solversFirst({ ...hcaptcha, attempts: [run("hCaptcha", "2026-12-05T13:10:00.000Z")] })).toEqual(["space_browser_hcaptcha"]);
    expect(solversFirst({ ...hcaptcha, attempts: [run("hCaptcha", undefined, "OTHER")] })).toEqual(["space_browser_hcaptcha"]);
  });

  it("asks for some solver's run on a CAPTCHA whose kind the page does not show, then passes it, and leaves any other ask alone (Φ6 (41))", () => {
    const unknown = { widgets: [], unknownCheck: true, pageId: "F4BD", now };
    expect(solversFirst({ ...unknown, attempts: [] })).toEqual(["space_browser_hcaptcha", "space_browser_recaptcha", "space_browser_cloudflare", "space_browser_audio_captcha"]);
    expect(solversFirst({ ...unknown, attempts: [run("Cloudflare", undefined, "OTHER")] })).toHaveLength(4);
    expect(solversFirst({ ...unknown, attempts: [run("Slider CAPTCHA")] })).toEqual([]);
    expect(solversFirst({ widgets: ["yidun"], pageId: null, attempts: [], now })).toEqual(["space_browser_audio_captcha"]);
    expect(solversFirst({ widgets: [], pageId: null, attempts: [], now })).toEqual([]);
  });
});
