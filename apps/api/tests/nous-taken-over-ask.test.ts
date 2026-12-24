import { describe, expect, it } from "vitest";
import type { NousDecision } from "@space/contracts";
import { TAKEN_OVER_SCOPE_MS, takenOverAsk as readTakenOver } from "../src/nous/taken-over-ask.js";
import { kindRead } from "./support/text-read-fake.js";

const TAKEN = ["το αναλαμβάνω", "Αγνόησέ το", "I'll handle it", "leave it to me", "οχι το αφηνει όπως εχει"];
const read = kindRead("TAKEN", "Answer: Θα το χειριστώ εγώ", ...TAKEN.map((answer) => `Answer: ${answer}`));
const takenOverAsk = (ask: { title: string; body: string }, decisions: NousDecision[], at: number) => readTakenOver(ask, decisions, at, read);

// Daily Nous errors 7/12: 4accc4e5 answered «Θα το χειριστώ εγώ» 5/12, re-asked as bd1a3132 6/12 08:22 naming it and the thread.
const now = Date.parse("2026-12-06T08:22:00.000Z");
const customer = { id: "nous_decision:4accc4e5561e400fa5b3c8fa", status: "ANSWERED", title: "example.invalid: στέλνουμε την πληρωμένη παραγγελία του Γ. Παπαδόπουλου;",
  answer: "Θα το χειριστώ εγώ", createdAt: "2026-12-04T11:03:00.000Z", answeredAt: "2026-12-05T05:59:00.000Z",
  refs: { mailThread: { account: "info@example.invalid", threadId: "0f1e2d3c4b5a6978" } } } as unknown as NousDecision;
const reask = { title: "Παπαδόπουλος (#100001): απάντηση ότι η παραγγελία προωθείται για αποστολή;",
  body: "στις 4/12 είχες σημειώσει «Θα το χειριστώ εγώ», nous_decision:4accc4e5561e400fa5b3c8fa.\n• your example.invalid mailbox thread 0f1e2d3c4b5a6978" };

describe("an ask the operator took over is not raised again", () => {
  it("holds an ask naming the taken-over decision or its mail thread", async () => {
    expect((await takenOverAsk(reask, [customer], now))?.id).toBe(customer.id);
    expect((await takenOverAsk({ ...reask, body: "thread 0F1E2D3C4B5A6978 again" }, [customer], now))?.id).toBe(customer.id);
    for (const answer of TAKEN) expect((await takenOverAsk(reask, [{ ...customer, answer }], now))?.id).toBe(customer.id);
  });

  it("lets through other answers, an unnamed ask, an older takeover or an open decision", async () => {
    for (const answer of ["Αποστολή τώρα", "Κάνε εσύ τη διαδικασία"]) expect(await takenOverAsk(reask, [{ ...customer, answer }], now)).toBeNull();
    expect(await takenOverAsk({ title: "Νέα παραγγελία #100002", body: "Άλλος πελάτης." }, [customer], now)).toBeNull();
    expect(await takenOverAsk(reask, [customer], Date.parse(customer.answeredAt!) + TAKEN_OVER_SCOPE_MS + 1)).toBeNull();
    expect(await readTakenOver(reask, [customer], now)).toBeNull(); // no model answer
    expect(await takenOverAsk(reask, [{ ...customer, status: "OPEN" } as NousDecision], now)).toBeNull();
  });
});
