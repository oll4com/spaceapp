import { describe, expect, it, vi } from "vitest";
import { createDesignRenderer } from "../src/design/render.js";

const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
const answer = (request: Record<string, unknown>) => ({ templateId: request.templateId, width: request.width, height: request.height, format: request.format,
  mimeType: `image/${String(request.format)}`, bytes: png.length, sha256: "a".repeat(64), base64: png.toString("base64") });

describe("Design template renderer adapter", () => {
  it("sends the validated fields only and returns the image at the requested size", async () => {
    const requests: Array<Record<string, unknown>> = [];
    const render = createDesignRenderer({ run: async (raw) => { const request = JSON.parse(raw); requests.push(request); return JSON.stringify(answer(request)); } });
    const result = await render("user:operator", {
      templateId: "wide-banner", formatId: "linkedin-banner", width: 1584, height: 396, params: { headline: "SpaceApp" }, imagePaths: { logo: "/opt/spaceapp/apps/web/public/brand/space-logo.svg" },
      brandKit: { name: "SpaceApp", colors: { background: "#0A0E24", surface: "#121A3A", text: "#FFFFFF", primary: "#67D9F5", accent: "#93E9FA" },
        fonts: { heading: "Inter", body: "Inter" }, id: "dbrand:spaceapp", voice: "calm" } as never,
      safeArea: { top: 40, right: 60, bottom: 40, left: 420 }
    });
    expect(result).toMatchObject({ mimeType: "image/png", format: "png", width: 1584, height: 396, sha256: "a".repeat(64),
      checks: { fit: 1, overflow: false, texts: [], pass: true, reasons: [] } });
    expect(result.bytes).toEqual(png);
    expect(requests[0]).toEqual({ templateId: "wide-banner", width: 1584, height: 396, format: "png", params: { headline: "SpaceApp" },
      imagePaths: { logo: "/opt/spaceapp/apps/web/public/brand/space-logo.svg" },
      brandKit: { name: "SpaceApp", colors: { background: "#0A0E24", surface: "#121A3A", text: "#FFFFFF", primary: "#67D9F5", accent: "#93E9FA" },
        fonts: { heading: "Inter", body: "Inter" } }, safeArea: { top: 40, right: 60, bottom: 40, left: 420 }, minTextPx: 17.9 });  // 9 px as seen × 1584 / 800
  });

  it("refuses an answer of another size, and renders one design at a time per owner", async () => {
    const wrong = createDesignRenderer({ run: async (raw) => JSON.stringify({ ...answer(JSON.parse(raw)), width: 10 }) });
    await expect(wrong("user:a", { templateId: "quote-card", formatId: "square", width: 1080, height: 1080 })).rejects.toThrow(/requested size/);

    const releases: Array<() => void> = [];
    const run = vi.fn((raw: string) => new Promise<string>((resolve) => { releases.push(() => resolve(JSON.stringify(answer(JSON.parse(raw))))); }));
    const render = createDesignRenderer({ run });
    const first = render("user:a", { templateId: "quote-card", formatId: "square", width: 1080, height: 1080 });
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(1));
    await expect(render("user:a", { templateId: "quote-card", formatId: "square", width: 1080, height: 1080 })).rejects.toThrow(/Another design is being rendered/);
    // Another owner is not held up.
    const other = render("user:b", { templateId: "quote-card", formatId: "square", width: 1080, height: 1080 });
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(2));
    releases.forEach((release) => release());
    await Promise.all([first, other]);
    // The owner's slot is free again.
    const again = render("user:a", { templateId: "quote-card", formatId: "square", width: 1080, height: 1080 });
    await vi.waitFor(() => expect(run).toHaveBeenCalledTimes(3));
    releases[2]!();
    await expect(again).resolves.toMatchObject({ width: 1080 });
  });

  it("judges the renderer's measures for the format: contrast, size as seen, overflow and safe area (quality gate, 12/12)", async () => {
    const text = (role: string, px: number, contrast: number | null, extra: Record<string, unknown> = {}) => ({ role, px, bold: false, contrast, insideSafeArea: true, letterPixels: 900, ...extra });
    const measured = (texts: unknown[], extra: Record<string, unknown> = {}) => createDesignRenderer({ run: async (raw) => JSON.stringify({ ...answer(JSON.parse(raw)), fit: 0.88, overflow: false, texts, ...extra }) });
    const square = { templateId: "photo-headline", formatId: "square", width: 1080, height: 1080 } as const;
    const good = await measured([text("headline", 97, 19.07), text("subline", 43, 4.6)])("user:a", square);
    expect(good.checks).toMatchObject({ fit: 0.88, pass: true, reasons: [], minContrast: 4.6, minViewedPx: 14.9, insideSafeArea: true });
    // Grey on grey; a 3.2:1 headline passes only because it is large as seen (97 px × 375 / 1080 = 33.7 px).
    const grey = await measured([text("headline", 97, 3.2), text("subline", 43, 1.3)])("user:a", square);
    expect(grey.checks.pass).toBe(false);
    expect(grey.checks.reasons).toEqual(["Low contrast: subline 1.3:1 (needs 4.5:1)."]);
    expect(grey.checks.texts.map((entry) => [entry.large, entry.requiredContrast])).toEqual([[true, 3], [false, 4.5]]);
    // 12 px on a 1080 px post is 4.2 px on a phone; a cover is judged at its desktop width (18 px × 820 / 1640 = 9 px).
    expect((await measured([text("badge", 12, 9)])("user:a", square)).checks.reasons).toEqual(["Text too small: badge is 4.2 px as seen (needs 9 px)."]);
    expect((await measured([text("badge", 18, 9)])("user:a", { templateId: "wide-banner", formatId: "fb-cover", width: 1640, height: 624 })).checks.pass).toBe(true);
    const cut = await measured([text("headline", 60, 12, { insideSafeArea: false })], { overflow: true })("user:a", square);
    expect(cut.checks).toMatchObject({ overflow: true, insideSafeArea: false, pass: false });
    expect(cut.checks.reasons).toEqual(["Text cut: it does not fit its box even at the smallest size.", "Outside safe area: headline reaches where the network's own UI covers it."]);
    // The renderer's answer is checked like any other input.
    await expect(measured([{ role: "script", px: 1 }])("user:a", square)).rejects.toThrow();
  });
});
