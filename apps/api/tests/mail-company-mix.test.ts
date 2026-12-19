import { describe, expect, it } from "vitest";
import type { NousProgram } from "@space/contracts";
import { companiesNamed } from "../src/mail-copilot/company-mix.js";

const program = (company: string, notes: string) => ({ id: company, program: "Cloud quota", company, notes, account: "someone@example.invalid" }) as unknown as NousProgram;
const programs = [program("EXAMPLECO", "subscription 20512143-7376-4c0f-a846-b3fce99855ad"), program("INTRATRADE", "subscription 719f6f55-fa15-4677-8ed0-de0985706e3d"),
  program("TOP IMPORTS", "shared tenant 192f250e-79c9-47b2-92ca-be3767a2efd2"), program("EXAMPLECO", "tenant 192f250e-79c9-47b2-92ca-be3767a2efd2"), program("UNBOXEXPERT (OLL4.COM)", "")];

describe("companiesNamed (operator 18/12: one company per mail)", () => {
  it("names a company by a subscription id found only in its programs (the 18/12 csgate mail)", () => {
    expect(companiesNamed("quota for subscriptions 719f6f55-fa15-4677-8ed0-de0985706e3d and 20512143-7376-4c0f-a846-b3fce99855ad", programs).sort())
      .toEqual(["INTRATRADE", "EXAMPLECO"].sort()); // sorted: the public export renames EXAMPLECO
  });
  it("names companies by name, without the parenthetical, and skips ids shared by two companies", () => {
    expect(companiesNamed("Top Imports and Unboxexpert, tenant 192f250e-79c9-47b2-92ca-be3767a2efd2", programs, ["INTRATRADE"]).sort()).toEqual(["TOP IMPORTS", "UNBOXEXPERT"]);
    expect(companiesNamed("EXAMPLECO-X ordered, subscription 20512143-7376-4c0f-a846-b3fce99855ad", programs, ["INTRATRADE", "EXAMPLECO"])).toEqual(["EXAMPLECO"]);
    expect(companiesNamed("hello", [], ["INTRATRADE", "EXAMPLECO"])).toEqual([]);
  });
});
