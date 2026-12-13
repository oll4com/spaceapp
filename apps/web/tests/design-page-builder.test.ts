import { describe, expect, it } from "vitest";
import { tabsForLayout } from "../src/features/design-pane/DesignPane.js";
import { PAGE_BLOCKS, PANEL_ICONS, pageBuilderKey, pageDocument } from "../src/features/design-pane/page-builder-page.js";
import { DesignDocumentSync, PAGE_REQUEST_NOTE, readLocalPage } from "../src/features/design-pane/whiteboard-store.js";
import { fakeSpace } from "./fixtures/design-document-space.js";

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
  it("draws each of GrapesJS's eight default panel buttons with an inline icon (its own are a font Space never loads)", () => {
    expect(Object.keys(PANEL_ICONS.options!)).toEqual(["sw-visibility", "preview", "fullscreen", "export-template"]);
    expect(Object.keys(PANEL_ICONS.views!)).toEqual(["open-sm", "open-tm", "open-layers", "open-blocks"]);
    for (const icons of Object.values(PANEL_ICONS)) for (const icon of Object.values(icons)) expect(icon).toMatch(/^<svg /);
  });
});

describe("the page kept in Space (plan clipboard:eomyn4R-tqpn stage 9)", () => {
  const project = (title: string) => ({ pages: [{ id: "home", frames: [{ component: { type: "wrapper", components: [{ tagName: "h1", content: title }] } }] }], styles: [], assets: [] });

  it("reads GrapesJS's own browser copy and sends it up to an empty Space without removing it", async () => {
    window.localStorage.setItem(pageBuilderKey("pane:a"), JSON.stringify(project("Local")));
    window.localStorage.setItem(pageBuilderKey("pane:b"), "{}");
    expect(readLocalPage("pane:a")).toEqual(project("Local"));
    expect(readLocalPage("pane:b")).toBeNull();
    const { space, client } = fakeSpace();
    const sync = new DesignDocumentSync("pane:a", "page", () => undefined, client, 0);
    expect(await sync.open(readLocalPage("pane:a"))).toEqual(project("Local"));
    expect(space.stored?.data).toEqual(project("Local"));
    expect(readLocalPage("pane:a")).toEqual(project("Local"));
    window.localStorage.clear();
  });

  it("opens Space's page first, and a stale window gets a conflict instead of overwriting it", async () => {
    const { space, client } = fakeSpace({ data: project("Space"), updatedAt: "2026-12-12T09:00:00.000Z" });
    const one = new DesignDocumentSync("pane:a", "page", () => undefined, client, 0);
    const two = new DesignDocumentSync("pane:a", "page", () => undefined, client, 0);
    expect(await one.open(project("Local"))).toEqual(project("Space"));
    await two.open(null);
    one.schedule({ ...project("One"), html: "<h1>One</h1>" });
    await one.flush();
    two.schedule(project("Two"));
    await two.flush();
    expect(two.status).toBe("conflict");
    expect(space.stored?.data).toEqual({ ...project("One"), html: "<h1>One</h1>" });
  });

  it("tells the designer where the page is, within the brief's bound", () => {
    expect(PAGE_REQUEST_NOTE).toContain("space_design_document");
    expect(PAGE_REQUEST_NOTE.length).toBeLessThan(200);
  });
});
