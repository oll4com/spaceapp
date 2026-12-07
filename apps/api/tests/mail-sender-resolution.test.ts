import { describe, expect, it } from "vitest";
import type { NousProgram } from "@space/contracts";
import type { GmailClient } from "../src/mail-copilot/gmail-client.js";
import { catalogEvidence, counterparts, historyEvidence, programEvidence, resolveSender, type SenderEvidence } from "../src/mail-copilot/sender-resolution.js";

const row = (address: string, kind: SenderEvidence["kind"], at: string): SenderEvidence => ({ address, kind, source: `${kind} source`, at });

describe("From-address resolution (operator 3/12, nous_msg:b8dd0b77)", () => {
  it("keeps the address we applied with over later correspondence, takes a newer registration as the change, and never guesses a tie", () => {
    expect(resolveSender([row("space_owner@spaceapp.example", "CORRESPONDENCE", "2026-12-01T00:00:00Z"), row("partners@examplestore.example", "APPLICATION", "2026-11-14T00:43:00Z")]))
      .toMatchObject({ from: "partners@examplestore.example", reason: expect.stringContaining("application: APPLICATION source (2026-11-14)") });
    expect(resolveSender([row("old@a.dev", "APPLICATION", "2026-01-01"), row("new@a.dev", "REGISTRATION", "2026-06-01")]))
      .toMatchObject({ from: "new@a.dev", candidates: ["new@a.dev", "old@a.dev"], reason: expect.stringContaining("older: old@a.dev") });
    expect(resolveSender([row("x@a.dev", "APPLICATION", "2026-01-01"), row("y@a.dev", "APPLICATION", "2026-01-01")])).toMatchObject({ from: null, candidates: ["x@a.dev", "y@a.dev"] });
    expect(resolveSender([])).toMatchObject({ from: null, candidates: [] });
  });

  // 3/12: the Pharos program's account named the Gmail mailbox, which outranked our corporate correspondence and sent from Gmail.
  it("never resolves to a free-mail address, whatever its kind", () => {
    expect(resolveSender([row("space_mailbox_2@gmail.com", "APPLICATION", "2026-10-29T17:17:01Z"), row("space_owner@spaceapp.example", "CORRESPONDENCE", "2026-11-23T03:56:33Z")]))
      .toMatchObject({ from: "space_owner@spaceapp.example" });
    expect(resolveSender([row("space_mailbox_1@gmail.com", "REGISTRATION", "2026-11-01")])).toMatchObject({ from: null, candidates: [] });
  });

  it("matches a counterpart by registrable domain, or the whole address at a free-mail provider", () => {
    expect(counterparts(["Jo <jo@mail.joybuy.com>", "x@gmail.com", "JO@joybuy.com"])).toEqual(["joybuy.com", "x@gmail.com"]);
  });

  it("reads the applied address from a program's free-text account when its contacts, page or thread match", () => {
    const program = (id: string, fields: Partial<NousProgram>) => ({ id, program: id, account: null, appliedAt: null, createdAt: "2026-10-01T00:00:00Z", contacts: [], mails: [], url: null, ...fields }) as unknown as NousProgram;
    const programs = [program("impact-joybuy", { account: "partners@examplestore.example (account 8208473)", appliedAt: "2026-11-14T00:43:00Z", contacts: ["Affiliates <affiliates@joybuy.com>"] }),
      program("by-thread", { account: "crew@spaceapp.dev", mails: [{ threadId: "t-9" }] as NousProgram["mails"] }),
      program("by-page", { account: "lab@example.invalid", url: "https://www.other.example/startups" }), program("no-account", { contacts: ["a@joybuy.com"] })];
    expect(programEvidence(programs, ["joybuy.com"]).map((entry) => [entry.address, entry.at])).toEqual([["partners@examplestore.example", "2026-11-14T00:43:00Z"]]);
    expect(programEvidence(programs, ["nobody.example"], "t-9").map((entry) => entry.address)).toEqual(["crew@spaceapp.dev"]);
    expect(programEvidence(programs, ["other.example"]).map((entry) => entry.address)).toEqual(["lab@example.invalid"]);
  });

  it("counts our corporate sends and their registration mail to us, the thread's own mail as inbound, and never a past free-mail send", async () => {
    const message = (from: string, to: string, subject: string, internalDate: string) => ({ internalDate, payload: { headers: [{ name: "From", value: from }, { name: "To", value: to }, { name: "Subject", value: subject }] } });
    const threads: Record<string, unknown[]> = {
      sent: [message("space_owner <space_owner@spaceapp.example>", "ops@vendor.example", "Hello", "1000"), message("me <space_mailbox_2@gmail.com>", "ops@vendor.example", "Hi", "2000"),
        message("space_owner@spaceapp.example", "someone@elsewhere.example", "Unrelated", "3000")],
      reg: [message("noreply@vendor.example", "crew@spaceapp.dev", "Please verify your email", "4000"), message("noreply@vendor.example", "crew@spaceapp.dev", "Weekly digest", "5000")],
      current: [message("ops@vendor.example", "Lab <lab@example.invalid>, stranger@x.example", "Question", "6000")]
    };
    const queries: string[] = [];
    const client = { async listThreads({ q }: { q: string }) { queries.push(q); return { ids: q.startsWith("{to:") ? ["sent"] : ["reg"], nextPageToken: null }; },
      async thread(id: string) { return { messages: threads[id] }; } } as unknown as GmailClient;
    const ours = new Set(["space_owner@spaceapp.example", "space_mailbox_2@gmail.com", "crew@spaceapp.dev", "lab@example.invalid"]);
    const evidence = await historyEvidence(client, "space_mailbox_2@gmail.com", ours, ["vendor.example"], "current");
    expect(evidence.map((entry) => [entry.kind, entry.address])).toEqual([["INBOUND", "lab@example.invalid"], ["CORRESPONDENCE", "space_owner@spaceapp.example"], ["REGISTRATION", "crew@spaceapp.dev"]]);
    expect(queries).toEqual(["{to:vendor.example cc:vendor.example bcc:vendor.example}",
      "{from:vendor.example} subject:(application OR applying OR verify OR confirm OR registration OR created OR activated)"]);
    expect(resolveSender(evidence).from).toBe("crew@spaceapp.dev");
  });

  // Operator 3/12 (nous_msg:b8dd0b77): the recorded history feeds the resolver; registry/sign-in rows are read live, mailboxes and free-mail sends never count.
  it("takes our recorded history with a counterpart from sender-identities.json, matched by its domain or its own address", () => {
    const catalog = { counterparts: [
      { id: "joybuy", name: "Joybuy", domains: ["joybuy.com"], evidence: [
        { kind: "CORRESP", address: "crew@spaceapp.dev", date: "2026-11-20", ref: "exim:1", subject: "Hello" },
        { kind: "REG_MAIL", address: "Partners@examplestore.example", date: "2026-11-14", ref: "thread:2", subject: "Application received" },
        { kind: "REG_MAIL", address: "promo@spaceapp.example", date: "2026-11-25", ref: "thread:4", subject: "Welcome! Your promo code is inside" },
        { kind: "REGISTRY", address: "stale@spaceapp.example", date: "2026-11-01" }, { kind: "SIGNIN_MAILBOX", address: "space_owner@spaceapp.example" },
        { kind: "FREE_SENT", address: "space_mailbox_1@gmail.com", date: "2026-11-30" }] },
      { id: "vc", name: "Solo VC", domains: [], counterpartAddresses: ["Ann@gmail.com"], inboundEvidence: { sample: [{ date: "2026-11-02", ref: "thread:3", to: "lab@example.invalid" }] } },
      { id: "other", domains: ["notjoybuy.com"], evidence: [{ kind: "CORRESP", address: "x@example.invalid", date: "2026-12-01" }] }] };
    const joybuy = catalogEvidence(catalog, counterparts(["jo@mail.joybuy.com"]));
    expect(joybuy.map((row) => [row.address, row.kind])).toEqual([["crew@spaceapp.dev", "CORRESPONDENCE"], ["partners@examplestore.example", "APPLICATION"], ["promo@spaceapp.example", "INBOUND"]]);
    expect(resolveSender(joybuy)).toMatchObject({ from: "partners@examplestore.example", reason: expect.stringContaining("history Joybuy REG_MAIL thread:2") });
    expect(resolveSender(catalogEvidence(catalog, counterparts(["ann@gmail.com"])))).toMatchObject({ from: "lab@example.invalid" });
    expect(catalogEvidence(catalog, counterparts(["bob@gmail.com"]))).toEqual([]);
    expect(catalogEvidence(null, ["joybuy.com"])).toEqual([]);
  });
});
