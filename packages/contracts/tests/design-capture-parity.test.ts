import { describe, expect, it } from "vitest";
import { resolveDesignFormat } from "../src/index.js";
// @ts-expect-error: plain ESM script without type declarations
import { FRAMES, VIEWPORTS } from "../../../scripts/space-media-capture.mjs";

// Moved from design.test.ts, whose other cases run in the public suite: the Media Studio engine is not in the public tree.
describe("Design pane contracts", () => {
  it("keeps the sizes it shares with Media Studio equal to the capture engine's", () => {
    const pixels = (name: string): [number, number] => {
      const frame = (FRAMES as Record<string, [number, number]>)[name];
      if (frame) return frame;
      const [width, height, scale] = (VIEWPORTS as Record<string, [number, number, number]>)[name]!;
      return [Math.round(width * scale), Math.round(height * scale)];
    };
    for (const id of ["og", "square", "portrait", "story", "x", "linkedin", "ph-gallery", "yt-thumb"]) {
      const format = resolveDesignFormat(id)!;
      expect([format.width, format.height], id).toEqual(pixels(id));
      if ((VIEWPORTS as Record<string, unknown>)[id]) {
        const [width, height, scale] = (VIEWPORTS as Record<string, [number, number, number]>)[id]!;
        expect([Math.round(width * scale), Math.round(height * scale)], `${id} viewport`).toEqual([format.width, format.height]);
      }
    }
  });
});
