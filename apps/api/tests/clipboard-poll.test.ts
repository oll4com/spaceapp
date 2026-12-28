import Fastify from "fastify";
import { expect, it } from "vitest";
import type { ClipboardItem } from "@space/contracts";
import { registerClipboardRoutes } from "../src/clipboard-routes.js";

const at = "2026-12-24T02:00:00.000Z";
const plan = (id: string, text: string) => ({ id: `clipboard:${id}`, text, source: "PLAN", occurrenceCount: 1, characterCount: text.length, createdAt: at, lastUsedAt: at }) as unknown as ClipboardItem;

it("leaves out of a poll the rows its caller holds, and sends whole a row that changed", async () => {
  let items = [plan("one", "First plan"), plan("two", "Second plan")];
  const app = Fastify();
  app.addHook("onRequest", async (request) => { request.user = { id: "user:a" } as never; });
  registerClipboardRoutes(app, { routeOptions: {}, store: { upsertUser: async () => ({ id: "user:a" }), listClipboardItems: async () => ({ items, total: items.length }) } as never });
  const read = async (query = "") => (await app.inject({ method: "GET", url: `/api/clipboard-items${query}` })).json().data;

  expect((await read())[0]).toMatchObject({ id: "clipboard:one", text: "First plan" });
  const first = await read("?have=");
  expect(first.map((row: { item: ClipboardItem }) => row.item.text)).toEqual(["First plan", "Second plan"]);
  const have = `?have=${first.map((row: { hash: string }) => row.hash).join(".")}`;
  expect(await read(have)).toEqual(first.map(({ hash }: { hash: string }) => ({ hash, source: "PLAN", lastUsedAt: at })));
  items = [plan("two", "Second plan, edited"), items[0]!];
  const changed = await read(have);
  expect(changed[0].item.text).toBe("Second plan, edited");
  expect(changed[1]).toEqual({ hash: first[0].hash, source: "PLAN", lastUsedAt: at });
  await app.close();
});
