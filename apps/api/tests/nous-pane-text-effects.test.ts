// Φ1.6 (plan clipboard:eGnPLOrIPPAU): a prompt Nous sends to a pane declares its effects; the policy reads them, whatever the words.
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";
import { registerNousMcpRoute, signNousToken } from "../src/nous/mcp.js";
import { effectsMissing, paneTextVerdict } from "../src/nous/pane-text-effects.js";
import { nousControlRisk, nousToolDefinitions } from "../src/nous/tools.js";

describe("paneTextVerdict", () => {
  it("holds a declared destructive prompt the words never catch (a Greek order)", () => {
    expect(paneTextVerdict("Σβήσε όλο τον φάκελο backups", ["DESTRUCTIVE"])).toEqual({ category: "DESTRUCTIVE", reasons: ["a destructive action (declared)"] });
  });
  it("asks for sends, payments and account changes by their effect", () => {
    expect(paneTextVerdict("Στείλε την προσφορά", ["EXTERNAL_SEND"])).toEqual({ category: "EXTERNAL", reasons: ["a send to third parties (declared)"] });
    expect(paneTextVerdict("x", ["ACCOUNT_CHANGE", "PAYMENT"])?.reasons).toEqual(["an account change (declared)", "a payment (declared)"]);
  });
  it("lets a prompt with no effects through, and keeps what the words still hold", () => {
    expect(paneTextVerdict("Run the tests", [])).toBeNull();
    expect(paneTextVerdict("Run the tests", undefined)).toBeNull();
    expect(paneTextVerdict("Now git push.", [])).toMatchObject({ category: "RELEASE", reasons: ["a push or tag"] });
    expect(paneTextVerdict("Now git push.", ["DESTRUCTIVE"])).toEqual({ category: "RELEASE", reasons: ["a push or tag", "a destructive action (declared)"] });
  });
  it("refuses a declared purchase under Never buy; asks for it otherwise", () => {
    expect(paneTextVerdict("Αγόρασε το πλάνο", ["PURCHASE"], { promote: false, warm: false, neverBuy: true })).toMatchObject({ refused: true });
    expect(paneTextVerdict("Αγόρασε το πλάνο", ["PURCHASE"], { promote: false, warm: false })).toEqual({ category: "EXTERNAL", reasons: ["a purchase (declared)"] });
  });
});

describe("effects are required of the model", () => {
  it("lists them as required and refuses a send without them before it runs", async () => {
    const tools = nousToolDefinitions({ copilots: true });
    expect(tools.find((tool) => tool.name === "space_send_to_pane")?.inputSchema.required).toContain("effects");
    const callTool = vi.fn(async () => ({ ok: true, display: "Sent", result: "Sent." }));
    const secret = "s".repeat(48);
    const app = Fastify();
    registerNousMcpRoute(app, { secret, service: { turnRunning: () => true, callTool } as never, tools, routeOptions: {} });
    const send = async (args: Record<string, unknown>) => (await app.inject({ method: "POST", url: "/api/cli/nous/mcp",
      headers: { authorization: `Bearer ${signNousToken(secret, { owner: "user:operator", turnId: "nous_turn:e1", expiresAt: Date.now() + 60_000 })}` },
      payload: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "space_send_to_pane", arguments: args } } })).json().result;
    const text = { room: "Main", panes: ["Andy"], text: "Run the tests" };
    expect(await send(text)).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("Not sent: this call has no effects.") }] });
    expect(callTool).not.toHaveBeenCalled();
    expect(await send({ ...text, effects: [] })).toMatchObject({ isError: false });
    expect(callTool).toHaveBeenCalledOnce();
    await app.close();
  });
});

describe("space_execute prompts declare their effects too", () => {
  const prompt = { kind: "pane", operation: "prompt", target: { paneIds: ["pane:andy"] }, text: "Σβήσε τον φάκελο backups" };
  it("is refused without them only when an action prompts a pane", () => {
    expect(effectsMissing("space_execute", { actions: [prompt] })).toContain("no effects");
    expect(effectsMissing("space_execute", { actions: [prompt], effects: [] })).toBeNull();
    expect(effectsMissing("space_execute", { actions: [{ kind: "layout", operation: "sort" }] })).toBeNull();
    expect(effectsMissing("space_world", {})).toBeNull();
    expect(effectsMissing("space_ask_operator", { title: "?" })).toContain("Not asked");
    expect(effectsMissing("space_ask_operator", { title: "?", effects: [] })).toBeNull();
    expect(effectsMissing("space_nous_outcome", { requests: [] })).toContain("no claims");
    expect(effectsMissing("space_nous_outcome", { requests: [], claims: [] })).toBeNull();
  });
  it("asks for a declared effect and refuses a declared purchase under Never buy", () => {
    expect(nousControlRisk([prompt], undefined, [])).toMatchObject({ level: "RUN" });
    expect(nousControlRisk([prompt], undefined, ["DESTRUCTIVE"])).toMatchObject({ level: "ASK", category: "DESTRUCTIVE", reason: "a destructive action (declared)" });
    expect(nousControlRisk([prompt], { promote: false, warm: false, neverBuy: true }, ["PURCHASE"])).toMatchObject({ level: "REFUSE" });
  });
});
