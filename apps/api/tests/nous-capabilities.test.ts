import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { nousCardSchema, nousCapabilitiesResponseSchema } from "@space/contracts";
import { NOUS_CAPABILITY_APPROVALS, NOUS_CAPABILITY_CARDS, nousCapabilities, nousTurnCard, registerNousCapabilitiesRoute } from "../src/nous/capabilities.js";
import { NOUS_CLOUD_BROWSER_TOOLS, NOUS_CLOUD_OPERATOR_TOOLS } from "../src/nous/nous-cloud-operator.js";
import { nousToolDefinitions } from "../src/nous/tool-definitions.js";
import { bindPreviewCards } from "../src/nous/preview-binding.js";

// Plan clipboard:lIJvTm_bz0ck step Β1: the Nous app's capability list.
const tools = nousToolDefinitions({ copilots: true });
const phoneTools = new Set([...NOUS_CLOUD_OPERATOR_TOOLS, ...NOUS_CLOUD_BROWSER_TOOLS]);

describe("Nous capabilities", () => {
  it("names only phone tools that exist", () => {
    const names = new Set(tools.map((tool) => tool.name));
    expect([...phoneTools].filter((name) => !names.has(name))).toEqual([]);
    expect([...Object.keys(NOUS_CAPABILITY_CARDS), ...Object.keys(NOUS_CAPABILITY_APPROVALS)].filter((name) => !phoneTools.has(name))).toEqual([]);
  });

  it("lists the browser tools only on a box with a browser host", () => {
    const without = nousCapabilities(tools, false).map((item) => item.tool);
    const withBrowser = nousCapabilities(tools, true).map((item) => item.tool);
    expect(without).not.toContain("space_look");
    expect(withBrowser).toContain("space_look");
    expect(new Set(without)).toEqual(NOUS_CLOUD_OPERATOR_TOOLS);
  });

  it("serves the list in the contract's shape", async () => {
    const app = Fastify();
    registerNousCapabilitiesRoute(app, { tools: async () => tools, browser: true, routeOptions: {} });
    const response = await app.inject({ method: "GET", url: "/api/nous/capabilities" });
    const body = nousCapabilitiesResponseSchema.parse(response.json());
    expect(body.capabilities.find((item) => item.tool === "space_mail_compose")).toMatchObject({ card: "decision", approval: "decide" });
    expect(body.capabilities.find((item) => item.tool === "space_mail_read")).toMatchObject({ card: "result", approval: "none" });
    await app.close();
  });

  it("cards what a phone tool changed, not what it read or failed", () => {
    const done = { ok: true, display: "Alarm set for 07:00", result: "ok" };
    expect(nousTurnCard("space_alarm_add", {}, done)).toEqual({ kind: "result", tool: "space_alarm_add", title: "Alarm set for 07:00" });
    expect(nousTurnCard("space_mail_compose", {}, done)).toMatchObject({ kind: "decision" });
    expect(nousTurnCard("space_mail_read", {}, done)).toBeNull();
    expect(nousTurnCard("space_focus_pane", { pane: "pane:abc" }, done)).toMatchObject({ kind: "live", paneId: "pane:abc" });
    expect(nousTurnCard("space_alarm_add", {}, { ...done, ok: false })).toBeNull();
  });

  it("offers the live preview of a page a look saw (live box 4/12, nous_msg:26ca27e6)", () => {
    const look = { ok: true, display: "Looked at Bob", result: "Bob's page as an image", meta: { paneId: "pane:Axfu1mxVSI6F" } };
    expect(nousTurnCard("space_look", { room: "Getting Started", pane: "Bob" }, look)).toEqual({ kind: "live", tool: "space_look", title: "Looked at Bob", paneId: "pane:Axfu1mxVSI6F", preview: true });
    expect(nousCardSchema.parse(nousTurnCard("space_look", {}, look))).toMatchObject({ preview: true });
    // An image artifact, a public URL or a pane's last stored image carries no live pane: no preview ask.
    expect(nousTurnCard("space_look", { artifactId: "artifact:x" }, { ...look, meta: undefined })).toBeNull();
    expect(nousTurnCard("space_look", {}, { ...look, ok: false })).toBeNull();
  });

  it("rebinds a preview card whose browser closed since (nous_msg:eee1d730)", async () => {
    const pane = (id: string, isClosed: boolean, createdAt: string, roomId = "room:a", mode = "BROWSER") => ({ id, roomId, mode, isClosed, createdAt, updatedAt: "2026-12-18T04:23:25.676Z" }) as never;
    const card = { kind: "live", tool: "space_look", title: "Looked at Cody", paneId: "pane:old", preview: true };
    const message = (id: string, cards: unknown[]) => ({ id, meta: { cards } }) as never;
    const panes = (live: unknown[]) => ({ pane: async (id: string) => id === "pane:old" ? pane("pane:old", true, "2026-12-18T04:02:55Z") : id === "pane:open" ? pane("pane:open", false, "2026-12-18T04:00:00Z") : null,
      roomPanes: async () => live as never[], report: async () => "Opened the networks page" });
    const sent = { kind: "result", tool: "space_send_to_pane", title: "Sent to Nik" };
    // A live browser of the same room (the newest) takes its place; a CLI pane does not.
    const [moved] = await bindPreviewCards([message("m1", [card, sent])], panes([pane("pane:cli", false, "2026-12-18T05:00:00Z", "room:a", "CLI"), pane("pane:b1", false, "2026-12-18T04:10:00Z"), pane("pane:b2", false, "2026-12-18T04:30:00Z")]));
    expect(moved!.meta.cards).toEqual([{ ...card, paneId: "pane:b2" }, sent]);
    expect(moved!.meta.previewBound).toEqual({ at: "2026-12-18T04:23:25.676Z" });
    // None: the card says the pane closed, with its last report, and carries no pane to preview or take control of.
    const [closed] = await bindPreviewCards([message("m2", [card])], panes([pane("pane:cli", false, "2026-12-18T05:00:00Z", "room:a", "CLI")]));
    expect(closed!.meta.cards).toEqual([{ kind: "live", tool: "space_look", title: "Looked at Cody", closed: true, report: "Opened the networks page" }]);
    // A live pane's card and a message without preview cards stay as they were.
    const untouched = [message("m3", [{ ...card, paneId: "pane:open" }]), message("m4", [sent])];
    expect(await bindPreviewCards(untouched, panes([]))).toEqual(untouched);
  });
});
