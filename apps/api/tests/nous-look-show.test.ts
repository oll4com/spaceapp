import { describe, expect, it, vi } from "vitest";
import { showLook } from "../src/nous/look-show.js";

// Operator 2/12 nous_msg:b3d458f1: «δείξε μου το» needs the looked-at picture on the answer.
describe("space_look show", () => {
  const looked = { ok: true, display: "Looked at Browser", result: "page", images: [{ data: Buffer.from("png").toString("base64"), mimeType: "image/png" }] };
  it("stores the picture as a chat image and links it to the answer", async () => {
    const show = vi.fn(async () => "nous_file:abc123");
    const outcome = await showLook(looked, "user:owner", show);
    expect(show).toHaveBeenCalledWith("user:owner", { filename: "look.png", mimeType: "image/png", bytes: Buffer.from("png") });
    expect(outcome.attachmentIds).toEqual(["nous_file:abc123"]);
    expect(outcome.result).toContain("attached to your answer");
  });
  it("leaves a failed look and a non-photo alone", async () => {
    const show = vi.fn(async () => "nous_file:x");
    const failed = { ok: false, display: "No", result: "no browser" };
    expect(await showLook(failed, "u", show)).toBe(failed);
    const gif = await showLook({ ...looked, images: [{ data: "", mimeType: "image/gif" }] }, "u", show);
    expect(show).not.toHaveBeenCalled();
    expect(gif.attachmentIds).toBeUndefined();
  });
});
