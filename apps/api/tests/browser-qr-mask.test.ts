import { readFileSync } from "node:fs";
import jsqr from "jsqr";
import { describe, expect, it } from "vitest";
import { encodePng, maskQrCodes } from "../src/browser-qr-mask.js";
import { captureMaskedScreenshot, capturePairingMasked } from "../src/browser-sessions.js";
import { pngPixels } from "../src/vault/png-pixels.js";

// engproj:Mgh5DD6kElb7: a masked screenshot showed a Stripe two-step setup QR (its seed). The synthetic otpauth QR fixture stands in.
const qrPng = readFileSync(new URL("./fixtures/vault-otp-qr-rgb.png", import.meta.url));

/** A white 1280×720 screen with the (350 px) QR fixture twice, side by side, at x 100 and 450, y 100. */
const LEFTS = [100, 450], TOP = 100, SIDE = 350;
function pageWithTwoQrs(): string {
  const qr = pngPixels(qrPng)!;
  const width = 1280, height = 720;
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (const left of LEFTS) for (let y = 0; y < qr.height; y++) {
    data.set(qr.data.subarray(y * qr.width * 4, (y + 1) * qr.width * 4), ((y + TOP) * width + left) * 4);
  }
  return encodePng(data, width, height).toString("base64");
}
/** What jsQR reads in each QR's square of the page (two at once hide each other from a whole-page read). */
const decodes = (base64: string) => {
  const pixels = pngPixels(Buffer.from(base64, "base64"))!, crop = new Uint8ClampedArray(SIDE * SIDE * 4);
  return LEFTS.map((left) => {
    for (let y = 0; y < SIDE; y++) crop.set(pixels.data.subarray(((y + TOP) * pixels.width + left) * 4, ((y + TOP) * pixels.width + left + SIDE) * 4), y * SIDE * 4);
    return jsqr.default(crop, SIDE, SIDE)?.data ?? null;
  });
};
// A CDP page whose captureScreenshot gives `shot`; every mask script reports applied.
const pageSending = (shot: string) => async <T,>(method: string, params?: { expression?: string }): Promise<T> => {
  if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "main" } } } as T;
  if (method === "Page.createIsolatedWorld") return { executionContextId: 1 } as T;
  // The card-field finder reports no field left to black out.
  if (method === "Runtime.evaluate") return { result: { value: params?.expression?.includes("boxes") ? { boxes: [], width: 0, height: 0, scrollX: 0, scrollY: 0 } : true } } as T;
  if (method === "Page.captureScreenshot") return { data: shot } as T;
  return {} as T;
};

describe("QR codes blacked out in browser evidence", () => {
  it("blacks out every QR code of a masked screenshot and of a capture job or recording frame", async () => {
    const shot = pageWithTwoQrs();
    expect(decodes(shot).every((link) => link?.startsWith("otpauth:"))).toBe(true);
    for (const masked of [await captureMaskedScreenshot(pageSending(shot)), await capturePairingMasked(pageSending(shot), { format: "png" })]) {
      expect(masked).not.toBe(shot);
      expect(decodes(masked)).toEqual([null, null]);
      const pixels = pngPixels(Buffer.from(masked, "base64"))!;
      // Both QRs' centres are black; the page margin stays white.
      for (const left of LEFTS) {
        const at = ((TOP + SIDE / 2) * pixels.width + left + SIDE / 2) * 4;
        expect(Array.from(pixels.data.subarray(at, at + 3))).toEqual([0, 0, 0]);
      }
      expect(pixels.data[0]).toBe(255);
    }
  });

  it("leaves a screenshot without a QR code as it is and refuses a PNG it cannot read", () => {
    const blank = encodePng(new Uint8ClampedArray(8 * 8 * 4).fill(255), 8, 8).toString("base64");
    expect(maskQrCodes(blank)).toBe(blank);
    const broken = Buffer.concat([qrPng.subarray(0, 33), Buffer.from("not a deflate stream")]).toString("base64");
    expect(() => maskQrCodes(broken)).toThrow(/could not be checked for QR codes/);
  });
});
