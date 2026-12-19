import { describe, expect, it } from "vitest";
import type { NousProgram } from "@space/contracts";
import { companiesNamed } from "../src/mail-copilot/company-mix.js";

const program = (company: string, notes: string) => ({ id: company, program: "Cloud quota", company, notes, account: "someone@example.invalid" }) as unknown as NousProgram;
const programs = [program("EXAMPLECO", "subscription 00000000-0000-4000-8000-000000000000"), program("CONTOSO", "subscription 33333333-3333-4333-8333-333333333333"),
  program("EXAMPLE IMPORTS", "shared tenant 99999999-9999-4999-8999-999999999999"), program("EXAMPLECO", "tenant 99999999-9999-4999-8999-999999999999"), program("EXAMPLESTORE (OLL4.COM)", "")];

describe("companiesNamed (operator 18/12: one company per mail)", () => {
  it("names a company by a subscription id found only in its programs (the 18/12 csgate mail)", () => {
    expect(companiesNamed("quota for subscriptions 33333333-3333-4333-8333-333333333333 and 00000000-0000-4000-8000-000000000000", programs).sort())
      .toEqual(["CONTOSO", "EXAMPLECO"].sort()); // sorted: the public export renames EXAMPLECO
  });
  it("names companies by name, without the parenthetical, and skips ids shared by two companies", () => {
    expect(companiesNamed("Example Imports and Examplestore, tenant 99999999-9999-4999-8999-999999999999", programs, ["CONTOSO"]).sort()).toEqual(["EXAMPLE IMPORTS", "EXAMPLESTORE"]);
    expect(companiesNamed("EXAMPLECO-X ordered, subscription 00000000-0000-4000-8000-000000000000", programs, ["CONTOSO", "EXAMPLECO"])).toEqual(["EXAMPLECO"]);
    expect(companiesNamed("hello", [], ["CONTOSO", "EXAMPLECO"])).toEqual([]);
  });
});
