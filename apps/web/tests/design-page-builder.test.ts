import { describe, expect, it } from "vitest";
import { tabsForLayout } from "../src/features/design-pane/DesignPane.js";
import { PAGE_BLOCKS, pageBuilderKey, pageDocument } from "../src/features/design-pane/page-builder-page.js";

describe("the Design pane page builder (GrapesJS, plan clipboard:uY7PO19Wt0Ke)", () => {
  it("is a rail tab in both layouts, right before Setup, and keeps each pane's page apart", () => {
    for (const layout of ["split", "stacked"] as const) {
      const tabs = tabsForLayout(layout);
      expect(tabs.indexOf("page-builder")).toBe(tabs.indexOf("setup") - 1);
    }
    expect(pageBuilderKey("pane:a")).not.toBe(pageBuilderKey("pane:b"));
  });

  it("exports one standalone document that loads the canvas kits, wrapping bare HTML in a body", () => {
    const fromBody = pageDocument('<body id="x"><h1>Hi</h1></body>', "h1{color:red}");
    expect(fromBody).toMatch(/^<!doctype html>/);
    expect(fromBody.match(/<body/g)).toHaveLength(1);
    expect(fromBody).toContain("<style>h1{color:red}</style>");
    for (const kit of ["daisyui@5/daisyui.css", "@unocss/runtime@66/uno.global.js", "swiper@14/swiper-element-bundle.min.js"]) expect(fromBody).toContain(kit);
    expect(pageDocument("<h1>Hi</h1>", "")).toContain("<body><h1>Hi</h1></body>");
  });

  it("offers daisyUI, UnoCSS, Phosphor and Swiper blocks, with the Phosphor icons inlined", () => {
    expect(new Set(PAGE_BLOCKS.map((block) => block.category))).toEqual(new Set(["daisyUI", "UnoCSS", "Phosphor", "Swiper"]));
    const features = PAGE_BLOCKS.find((block) => block.id === "features")!.content;
    expect(features.match(/<svg width="32"/g)).toHaveLength(3);
  });
});
