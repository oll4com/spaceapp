import Fastify from "fastify";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { MOBILE_ROUTE_SCOPES, type BrowserRuntimeInput, type Pane } from "@space/contracts";
import { createBrowserTeach, registerBrowserTeachRoutes, renderTeachSteps, teachTargetScript, type TeachTarget } from "../src/browser-teach.js";

// Plan clipboard:lIJvTm_bz0ck step Δ8: the operator teaches a task once in a teleported browser; each tap becomes a skill step.
const pane = { id: "pane:browser1" } as Pane;
const touch = (eventType: "touchStart" | "touchEnd", x = 10, y = 20) => ({ type: "TOUCH", leaseId: "lease:1", eventType, touchPoints: eventType === "touchEnd" ? [] : [{ x, y }] }) as BrowserRuntimeInput;
const page = { host: "shop.example", path: "/cart", title: "Cart" };

describe("teach a task from the phone's browser (Δ8)", () => {
  it("reads the control under the finger by its label, and a field's value never", () => {
    const dom = new JSDOM(`<title>Book a table</title><label for="d">Date</label><input id="d" value="2026-12-24">
      <input id="p" type="password" name="pass" value="hunter22"><button id="b"><span id="s">Reserve now</span></button><p id="t">Just text</p>`,
      { url: "https://table.example/book", runScripts: "outside-only" });
    const at = (id: string) => { (dom.window.document as { elementFromPoint?: unknown }).elementFromPoint = () => dom.window.document.getElementById(id); return dom.window.eval(teachTargetScript(1, 2)); };
    expect(at("s")).toEqual({ host: "table.example", path: "/book", title: "Book a table", label: "Reserve now", field: false, secret: false });
    expect(at("d")).toMatchObject({ label: "Date", field: true, secret: false });
    expect(JSON.stringify(at("d"))).not.toContain("2026-12-24");
    expect(at("p")).toMatchObject({ label: "pass", field: true, secret: true });
    expect(JSON.stringify(at("p"))).not.toContain("hunter22");
    expect(at("t")).toEqual({ none: true });
  });

  it("records a step per tap while teaching, and stopping returns them as skill lines", async () => {
    const hits: Array<TeachTarget | { none: true }> = [{ ...page, label: "Checkout", field: false, secret: false }, { none: true },
      { ...page, label: "Checkout", field: false, secret: false }, { ...page, path: "/pay", label: "Card number", field: true, secret: true }];
    const teach = createBrowserTeach(async () => hits.shift()!);
    await teach.before(pane, touch("touchStart"));
    expect(hits).toHaveLength(4);
    teach.start(pane.id);
    for (const input of [touch("touchStart"), touch("touchEnd"), touch("touchStart"), touch("touchStart"), touch("touchStart")]) await teach.before(pane, input);
    expect(renderTeachSteps(teach.stop(pane.id)!)).toEqual([
      'On Cart (shop.example/cart): tap "Checkout"',
      'On Cart (shop.example/pay): fill in "Card number" (a secret: sign in with space_vault, never ask for it in the chat)']);
    expect(teach.stop(pane.id)).toBeNull();
  });

  it("starts only on a teleported browser, on the phone's person scope", async () => {
    const app = Fastify();
    const teach = createBrowserTeach(async () => ({ ...page, label: "Checkout", field: false, secret: false }));
    let teleported = false;
    registerBrowserTeachRoutes(app, teach, { routeOptions: {}, teleported: () => teleported });
    const post = (on: boolean) => app.inject({ method: "POST", url: "/api/panes/pane:browser1/browser/teach", payload: { on } });
    expect((await post(true)).statusCode).toBe(409);
    teleported = true;
    expect((await post(true)).json()).toEqual({ on: true });
    await teach.before(pane, touch("touchStart"));
    expect((await post(false)).json()).toEqual({ on: false, steps: ['On Cart (shop.example/cart): tap "Checkout"'] });
    expect((await post(false)).json()).toEqual({ on: false, steps: [] });
    expect(MOBILE_ROUTE_SCOPES["POST /api/panes/:id/browser/teach"]).toEqual(MOBILE_ROUTE_SCOPES["POST /api/panes/:id/browser/teleport/input"]);
    await app.close();
  });
});
