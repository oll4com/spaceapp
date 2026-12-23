import { describe, expect, it } from "vitest";
import type { NousProgram } from "@space/contracts";
import type { GmailClient } from "../src/mail-copilot/gmail-client.js";
import type { TextClassify } from "../src/text-classifier.js";
import { catalogEvidence, counterparts, historyEvidence, programEvidence, registrationKind, resolveSender, type SenderEvidence } from "../src/mail-copilot/sender-resolution.js";

// Φ3 (23): a subject's registration kind is the classifier's answer; these stand in for it.
const SUBJECT_KINDS: Record<string, string> = { "Application received": "APPLICATION", "Thank you for applying for AWS Activate Credits": "APPLICATION",
  "Please verify your email": "REGISTRATION", "Action required: Verify your email for Azure Monitor action group": "SYSTEM_NOTICE", "Your seat is reserved": "REGISTRATION" };
const classify: TextClassify = async ({ text }) => ({ kind: SUBJECT_KINDS[text] ?? "OTHER", confidence: 0.95 });
const recorded = (catalog: Parameters<typeof catalogEvidence>[0], targets: string[]) => catalogEvidence(catalog, targets, undefined, classify);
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

  // 8/12: Temu seller mail to someone@example.invalid was refused for partners@examplestore.example, the account of the Temu affiliate programs whose page is on temu.com.
  it("lets our corporate mail to the very recipient outrank a program matched only by its page's domain, never one matched by contact", () => {
    const program = (id: string, fields: Partial<NousProgram>) => ({ id, program: id, account: "partners@examplestore.example", appliedAt: "2026-11-15T12:55:00Z", createdAt: "2026-11-15T00:00:00Z", contacts: [], mails: [], url: null, ...fields }) as unknown as NousProgram;
    const byPage = programEvidence([program("temu-affiliate", { url: "https://www.temu.com/affiliate.html" })], ["temu.com"]);
    const sent: SenderEvidence = { address: "info@example.invalid", kind: "CORRESPONDENCE", source: "info@example.invalid mail", at: "2026-11-23T00:08:58Z", to: ["someone@example.invalid"] };
    expect(byPage).toMatchObject([{ address: "partners@examplestore.example", byPage: true }]);
    expect(resolveSender([...byPage, sent], ["Someone <Someone@example.invalid>"]).from).toBe("info@example.invalid");
    expect(resolveSender([...byPage, sent], ["affiliate@example.invalid"]).from).toBe("partners@examplestore.example");
    const byContact = programEvidence([program("temu-contact", { contacts: ["someone@example.invalid"] })], ["example.invalid"]);
    expect(resolveSender([...byContact, sent], ["someone@example.invalid"]).from).toBe("partners@examplestore.example");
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
    const evidence = await historyEvidence(client, "space_mailbox_2@gmail.com", ours, ["vendor.example"], "current", classify);
    expect(evidence.map((entry) => [entry.kind, entry.address])).toEqual([["INBOUND", "lab@example.invalid"], ["CORRESPONDENCE", "space_owner@spaceapp.example"], ["REGISTRATION", "crew@spaceapp.dev"]]);
    expect(queries).toEqual(["{to:vendor.example cc:vendor.example bcc:vendor.example}",
      "{from:vendor.example} subject:(application OR applying OR verify OR confirm OR registration OR created OR activated)"]);
    expect(resolveSender(evidence).from).toBe("crew@spaceapp.dev");
  });

  // Operator 3/12 (nous_msg:b8dd0b77): the recorded history feeds the resolver; registry/sign-in rows are read live, mailboxes and free-mail sends never count.
  it("takes our recorded history with a counterpart from sender-identities.json, matched by its domain or its own address", async () => {
    const catalog = { counterparts: [
      { id: "joybuy", name: "Joybuy", domains: ["joybuy.com"], evidence: [
        { kind: "CORRESP", address: "crew@spaceapp.dev", date: "2026-11-20", ref: "exim:1", subject: "Hello" },
        { kind: "REG_MAIL", address: "Partners@examplestore.example", date: "2026-11-14", ref: "thread:2", subject: "Application received" },
        { kind: "REG_MAIL", address: "promo@spaceapp.example", date: "2026-11-25", ref: "thread:4", subject: "Welcome! Your promo code is inside" },
        { kind: "REGISTRY", address: "stale@spaceapp.example", date: "2026-11-01" }, { kind: "SIGNIN_MAILBOX", address: "space_owner@spaceapp.example" },
        { kind: "FREE_SENT", address: "space_mailbox_1@gmail.com", date: "2026-11-30" }] },
      { id: "vc", name: "Solo VC", domains: [], counterpartAddresses: ["Ann@gmail.com"], inboundEvidence: { sample: [{ date: "2026-11-02", ref: "thread:3", to: "lab@example.invalid" }] } },
      { id: "other", domains: ["notjoybuy.com"], evidence: [{ kind: "CORRESP", address: "x@example.invalid", date: "2026-12-01" }] }] };
    const joybuy = await recorded(catalog, counterparts(["jo@mail.joybuy.com"]));
    expect(joybuy.map((row) => [row.address, row.kind])).toEqual([["crew@spaceapp.dev", "CORRESPONDENCE"], ["partners@examplestore.example", "APPLICATION"], ["promo@spaceapp.example", "INBOUND"]]);
    expect(resolveSender(joybuy)).toMatchObject({ from: "partners@examplestore.example", reason: expect.stringContaining("history Joybuy REG_MAIL thread:2") });
    expect(resolveSender(await recorded(catalog, counterparts(["ann@gmail.com"])))).toMatchObject({ from: "lab@example.invalid" });
    expect(await recorded(catalog, counterparts(["bob@gmail.com"]))).toEqual([]);
    expect(await recorded(null, ["joybuy.com"])).toEqual([]);
  });

  // nous_msg:c54df151 (11/12): an Azure Monitor "Verify your email" mail to info@example.invalid beat our Microsoft for Startups thread, answered from founders@nouscloud.example.
  it("lets the From of our earlier mail in this thread win, and never counts a system notice as a registration", async () => {
    const message = (from: string, to: string, subject: string, internalDate: string, labelIds: string[] = []) => ({ internalDate, labelIds, payload: { headers: [{ name: "From", value: from }, { name: "To", value: to }, { name: "Subject", value: subject }] } });
    const threads: Record<string, unknown[]> = {
      azure: [message("azure-noreply@vendor.example", "info@example.invalid", "Action required: Verify your email for Azure Monitor action group", "9000")],
      support: [message("Support <support@vendor.example>", "founders@nouscloud.example", "Your case", "1000"),
        message("Founders <founders@nouscloud.example>", "support@vendor.example", "Re: Your case", "2000", ["SENT"]), message("support@vendor.example", "founders@nouscloud.example", "Re: Your case", "3000")]
    };
    const client = { async listThreads({ q }: { q: string }) { return { ids: q.startsWith("{to:") ? [] : ["azure"], nextPageToken: null }; },
      async thread(id: string) { return { messages: threads[id] }; } } as unknown as GmailClient;
    // founders@nouscloud.example is no connected mailbox here: the SENT label alone marks the mail as ours.
    const evidence = await historyEvidence(client, "me@example.invalid", new Set(["info@example.invalid"]), ["vendor.example"], "support", classify);
    expect(evidence.map((entry) => [entry.kind, entry.address, entry.inThread ?? false])).toEqual([["CORRESPONDENCE", "founders@nouscloud.example", true]]);
    expect(resolveSender([...evidence, row("partners@examplestore.example", "APPLICATION", "2026-12-10")])).toMatchObject({ from: "founders@nouscloud.example", reason: expect.stringContaining("earlier mail in this thread") });
    expect(await registrationKind("Action required: Verify your email for Azure Monitor action group", classify)).toBeNull();
    expect(await registrationKind("Please verify your email", classify)).toBe("REGISTRATION");
  });

  it("reads a registration mail from the classifier's typed kind, never its subject's words (Φ3 (23), plan 3.2)", async () => {
    expect(await registrationKind("Your seat is reserved", classify)).toBe("REGISTRATION");
    expect(await registrationKind("Confirm your account: registration complete", async () => ({ kind: "OTHER", confidence: 0.95 }))).toBeNull();
    expect(await registrationKind("Application received, thanks for applying")).toBeNull();
  });

  it("reads a catalog row whose to/address is a list or not a string (nous_decision:58acad75)", async () => {
    const catalog = { counterparts: [{ id: "nv", name: "NVIDIA", domains: ["nvidia.com"],
      evidence: [{ kind: "CORRESP", address: "ops@sender.example", date: "2026-12-01", to: ["A@NVIDIA.com", 7, "b@nvidia.com"] },
        { kind: "CORRESP", address: 42, date: "2026-12-02", to: { x: 1 } }],
      inboundEvidence: { sample: [{ date: "2026-11-02", to: ["lab@example.invalid", "ops@example.invalid"] }] } }] };
    const rows = await recorded(catalog, counterparts(["jo@nvidia.com"]));
    expect(rows.map((row) => [row.address, row.kind, row.to])).toEqual([["ops@sender.example", "CORRESPONDENCE", ["a@nvidia.com", "b@nvidia.com"]],
      ["lab@example.invalid", "INBOUND", undefined], ["ops@example.invalid", "INBOUND", undefined]]);
  });

  it("skips non-string domains and counterpart addresses in a catalog entry", async () => {
    const catalog = { counterparts: [{ id: "nv", domains: [null, "nvidia.com"], counterpartAddresses: [3, "jo@nvidia.com"], evidence: [{ kind: "CORRESP", address: "ops@sender.example", to: ["jo@nvidia.com"] }] },
      { id: "x", domains: "nvidia.com", counterpartAddresses: { a: 1 }, evidence: [{ kind: "CORRESP", address: "x@sender.example" }] }] };
    expect((await recorded(catalog, counterparts(["jo@nvidia.com"]))).map((row) => row.address)).toEqual(["ops@sender.example", "x@sender.example"]);
  });

  // 18/12 (engproj:vwgzOzhpv_D2): AWS mail in nvidia's entry decided a Microsoft From via the Microsoft support addresses it lists.
  it("matches an entry by a counterpart address only on a domain no other entry owns", async () => {
    const catalog = { counterparts: [
      { id: "vendor", domains: ["vendor.example"], evidence: [{ kind: "CORRESP", address: "ops@company.example", date: "2026-12-01" }] },
      { id: "nvidia", domains: ["nvidia.com"], counterpartAddresses: ["support@help.vendor.example", "jim@joinef.example"],
        evidence: [{ kind: "REG_MAIL", address: "apply@company.example", date: "2026-11-13", subject: "Thank you for applying for AWS Activate Credits" }] }] };
    expect((await recorded(catalog, counterparts(["quota@vendor.example"]))).map((row) => row.address)).toEqual(["ops@company.example"]);
    expect((await recorded(catalog, counterparts(["jim@joinef.example"]))).map((row) => row.address)).toEqual(["apply@company.example"]);
  });

  it("sends from a free-mail account only when the registry records the operator's order for it and we compose from it", () => {
    const program = (account: string, accountOrder: string | null = null) => ({ id: "azure-quota", program: "Azure quota", account, accountOrder, appliedAt: "2026-12-18T00:00:00Z", createdAt: "2026-12-18T00:00:00Z",
      contacts: ["gate@vendor.example"], mails: [], url: null }) as unknown as NousProgram;
    const corporate = row("ops@company.example", "CORRESPONDENCE", "2026-12-10");
    const ordered = programEvidence([program("someone@gmail.example", "nous_msg:abcdef12")], ["vendor.example"]);
    expect(resolveSender([...ordered, corporate], ["quota@vendor.example"], "Someone@gmail.example")).toMatchObject({ from: "someone@gmail.example", reason: expect.stringContaining("operator order") });
    expect(resolveSender([...ordered, corporate], ["quota@vendor.example"], "other@gmail.example")).toMatchObject({ from: "ops@company.example" });
    // Φ3 (24): only the typed accountOrder counts; the account's words order nothing.
    for (const account of ["someone@gmail.example", "someone@gmail.example (operator order nous_msg:abcdef12)"]) {
      expect(resolveSender([...programEvidence([program(account)], ["vendor.example"]), corporate], ["quota@vendor.example"], "someone@gmail.example")).toMatchObject({ from: "ops@company.example" });
    }
  });

  it("reads a CORRESP `to` the history builder joined into one string", async () => {
    const catalog = { counterparts: [{ id: "nv", domains: ["nvidia.com"], evidence: [{ kind: "CORRESP", address: "ops@sender.example", to: "A@NVIDIA.com, b@nvidia.com" }] }] };
    expect((await recorded(catalog, ["nvidia.com"]))[0]?.to).toEqual(["a@nvidia.com", "b@nvidia.com"]);
  });
});
