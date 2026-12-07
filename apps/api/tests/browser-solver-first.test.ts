// nous_msg:2b5890bf (5/12 SaaSHub): a CAPTCHA reaches the operator only after its own solver ran on that page in the last 10 minutes.
import { describe, expect, it } from "vitest";
import { solverFirst } from "../src/browser-solver-first.js";

const now = Date.parse("2026-12-05T13:24:54.986Z");
const run = (solver: string, at = "2026-12-05T13:23:59.698Z", pageId: string | null = "F4BD") => ({ solver, status: "CLEARED", pageId, url: "https://www.saashub.com/register", at });

describe("solver first", () => {
  it("asks for the check's own solver on this page, not any solver", () => {
    const hcaptcha = { widgets: ["hcaptcha"], text: "SaaSHub: image puzzle", pageId: "F4BD", now };
    expect(solverFirst({ ...hcaptcha, attempts: [run("Cloudflare")] })).toBe("space_browser_hcaptcha");
    expect(solverFirst({ ...hcaptcha, attempts: [run("hCaptcha")] })).toBeNull();
    expect(solverFirst({ ...hcaptcha, attempts: [run("hCaptcha", "2026-12-05T13:10:00.000Z")] })).toBe("space_browser_hcaptcha");
    expect(solverFirst({ ...hcaptcha, attempts: [run("hCaptcha", undefined, "OTHER")] })).toBe("space_browser_hcaptcha");
  });

  it("reads the kind from the ask's words too, and passes a check no solver knows", () => {
    expect(solverFirst({ widgets: [], text: "Solve the reCAPTCHA", pageId: null, attempts: [], now })).toBe("space_browser_recaptcha");
    expect(solverFirst({ widgets: [], text: "Cloudflare: Just a moment…", pageId: null, attempts: [], now })).toBe("space_browser_cloudflare");
    expect(solverFirst({ widgets: ["yidun"], text: "Huawei ID", pageId: null, attempts: [], now })).toBe("space_browser_audio_captcha");
    expect(solverFirst({ widgets: [], text: "Human check before Sign up", pageId: null, attempts: [], now })).toBeNull();
  });
});
