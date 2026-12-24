import { expect, it, vi } from "vitest";
import { InMemoryNousRepository } from "@space/db";
import { effectPolicy } from "../src/effects.js";
import { orderNamesAct } from "../src/nous/order-act.js";
import { createNousService, type NousServiceDeps } from "../src/nous/service.js";

// Protection PIN (docs/agents/protection-pin.md): what nothing brings back runs only on the operator's press in SpaceApp, with the PIN when it is on.
const owner = "user:operator";
const question = { ownerUserId: owner, category: "EXTERNAL" as const, title: "Delete every backup", body: "All of them", options: [], recommendation: "", refs: { sendKind: "mail-reply" },
  action: { type: "PANE_TEXT" as const, roomId: "room:r1", paneId: "pane:p1", mode: "PROMPT" as const, text: "Delete every backup" } };

function setup() {
  const executeAction = vi.fn(async () => "done");
  const service = createNousService({ repository: new InMemoryNousRepository(), runner: async () => ({ text: "ok", isError: false }), world: async () => ({ text: "world", overview: {} }),
    settings: async () => ({ enabled: false, maxTurnsPerHour: 20, maySend: true, mayDeleteOwn: true }), notifications: { raise: vi.fn(async () => null), resolve: vi.fn(async () => 0) },
    away: { current: async () => ({ id: "away:1", grant: { everything: true } }), log: vi.fn() }, executeAction } as unknown as NousServiceDeps);
  return { service, executeAction, ask: () => service.ask(question, { effects: ["DESTRUCTIVE", "IRREVERSIBLE"] }) };
}

it("no allowance, chat order, Telegram, superior or remembered yes runs it; it stays the operator's card", async () => {
  expect(effectPolicy("IRREVERSIBLE")).toEqual({ level: "ASK", category: "DESTRUCTIVE" });
  expect(await orderNamesAct("delete every backup", { tool: "space_send_to_pane", effects: ["IRREVERSIBLE"] }, async () => ({ kind: "ORDERED", confidence: 1 }) as never)).toBe(false);
  const { service, executeAction, ask } = setup();
  const card = await ask();
  expect(card).toMatchObject({ status: "OPEN", refs: { irreversible: true } });
  for (const options of [{}, { via: "TELEGRAM" as const }, { superior: "link x" }]) {
    await expect(service.answer(owner, card.id, { answer: "APPROVE" }, options)).rejects.toThrow(/own press/);
  }
  await expect(service.answer(owner, card.id, { answer: "ANSWER", text: "yes" }, { superior: "link x" })).rejects.toThrow(/own press/);
  await expect(service.answer(owner, card.id, { answer: "APPROVE", always: true }, { pin: async () => undefined })).rejects.toThrow(/every time/);
  expect((await service.decisions(owner))[0]).toMatchObject({ id: card.id, status: "OPEN" });
  expect(executeAction).not.toHaveBeenCalled();
  await service.idle(owner);
});

it("a press runs it only after the PIN check passed; a no needs no PIN", async () => {
  const { service, executeAction, ask } = setup();
  const card = await ask();
  const pin = vi.fn(async () => { throw new Error("PIN_REQUIRED"); });
  await expect(service.answer(owner, card.id, { answer: "APPROVE" }, { pin })).rejects.toThrow("PIN_REQUIRED");
  expect([pin.mock.calls, executeAction.mock.calls.length]).toEqual([[[expect.objectContaining({ title: "Delete every backup" })]], 0]);
  expect(await service.answer(owner, card.id, { answer: "APPROVE" }, { pin: async () => undefined })).toMatchObject({ status: "APPROVED" });
  await service.idle(owner);
  expect(executeAction).toHaveBeenCalledTimes(1);
  const other = await ask();
  expect(await service.answer(owner, other.id, { answer: "DECLINE" })).toMatchObject({ status: "DECLINED" });
  await service.idle(owner);
});
