import { describe, expect, it } from "vitest";
import type { NousProgram } from "@space/contracts";
import { fitsCompanies, mailCompanies } from "../src/mail-copilot/company-sender.js";
import { resolveSender, type SenderEvidence } from "../src/mail-copilot/sender-resolution.js";

// No real addresses (docs/agents/mail-addresses-in-fixtures.md); join keeps the public export from rewriting them apart from COMPANY_DOMAINS.
const at = (domain: string, user = "someone") => [user, domain].join("@");
const program = (company: string | null, threadId: string) => ({ id: "p", program: "Accelerator", company, mails: [{ threadId }], account: null }) as unknown as NousProgram;

describe("company sender (operator 19/12, BytePlus mailrev:y_l72zfyJa8p)", () => {
  // A Nous thread was written to an address on nouscloud.example; our older SpaceApp follow-up to the same person outranked it.
  const evidence: SenderEvidence[] = [
    { address: at("spaceapp.dev"), kind: "CORRESPONDENCE", source: "SpaceApp follow-up", at: "2026-12-04T10:00:00Z", to: ["someone@example.invalid"] },
    { address: at("nouscloud.example"), kind: "INBOUND", source: "their confirmation", at: "2026-12-13T02:00:00Z" },
  ];
  it("answers a EXAMPLECO (Nous) mail from nouscloud.example, never CONTOSO's spaceapp.dev", () => {
    expect(resolveSender(evidence, ["someone@example.invalid"]).from).toBe(at("spaceapp.dev")); // the 19/12 mistake without the rule
    const companies = mailCompanies([], "t1", "about the Nous app", evidence);
    expect(companies).toEqual(["EXAMPLECO"]);
    expect(resolveSender(evidence.filter((row) => fitsCompanies(row.address, companies)), ["someone@example.invalid"]).from).toBe(at("nouscloud.example"));
    expect(fitsCompanies(at("spaceapp.dev"), companies)).toBe(false);
  });
  it("speaks for EXAMPLE IMPORTS from nouscloud.example only where its program or mail names it, and sends nothing from Exampleco.gr", () => {
    expect(mailCompanies([program("EXAMPLE IMPORTS", "t1")], "t1", "hello", evidence)).toEqual(["EXAMPLE IMPORTS"]);
    expect(mailCompanies([], "t1", "by EXAMPLE IMPORTS SINGLE MEMBER LTD", evidence)).toEqual(["EXAMPLE IMPORTS"]);
    expect(fitsCompanies(at("nouscloud.example"), ["EXAMPLE IMPORTS"])).toBe(true);
    expect(fitsCompanies(at("spaceapp.dev"), ["EXAMPLE IMPORTS"])).toBe(false);
    expect(fitsCompanies(at("Exampleco.gr"), [])).toBe(false);
  });
  it("takes the company from the thread's program first, then our companies it names, then the thread's address", () => {
    expect(mailCompanies([program("CONTOSO", "t1")], "t1", "EXAMPLE IMPORTS", evidence)).toEqual(["CONTOSO"]);
    expect(mailCompanies([program(null, "t1"), program("EXAMPLESTORE (OLL4.COM)", "t2")], "t1", "ExampleStore", evidence)).toEqual(["EXAMPLECO"]);
    expect(mailCompanies([], undefined, "hello", [])).toEqual([]);
    // Verify 19/12: the SpaceApp BytePlus thread (program company unset, only our follow-ups in it) passed nouscloud.example.
    const ours: SenderEvidence[] = [{ address: at("spaceapp.dev"), kind: "CORRESPONDENCE", source: "follow-up", at: "2026-12-04T10:00:00Z", inThread: true }];
    expect(mailCompanies([program(null, "t2")], "t2", "follow-up", ours)).toEqual(["CONTOSO"]);
    expect(mailCompanies([], "t1", "hello", [...ours, ...evidence])).toEqual(["EXAMPLECO"]);
  });
  it("lets addresses on domains no company owns, and mail for no known company, pass", () => {
    expect(fitsCompanies("someone@example.invalid", ["CONTOSO"])).toBe(true);
    expect(fitsCompanies(at("spaceapp.dev"), [])).toBe(true);
    expect(fitsCompanies(at("nouscloud.example", "dev"), ["EXAMPLECO"])).toBe(true);
  });
});
