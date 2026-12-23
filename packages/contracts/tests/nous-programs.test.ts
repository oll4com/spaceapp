// The programs registry's pages (Affiliate: operator 14/11 00:07 BKK, nous_msg:de448bc711204fdb832cf926): the old oll4-funding page still
// reads as startup, affiliate is its own page, and an affiliate approval's sign-in is only ever a Vault handle.
import { expect, it } from "vitest";
import { nousProgramCompanyName, nousProgramInputSchema, nousProgramPageSchema } from "../src/nous-programs.js";

it("reads the pages and keeps an affiliate approval's facts, its sign-in a Vault handle only", () => {
  expect(nousProgramPageSchema.parse(" Affiliate ")).toBe("affiliate");
  expect(nousProgramPageSchema.parse("oll4-funding")).toBe("startup");
  expect(nousProgramPageSchema.safeParse("coupons").success).toBe(false);
  const entry = { id: "admitad", page: "affiliate", affiliate: { network: "Admitad", publisherId: "2606420", cookieDays: 30, signIn: "vault_item:cLQ_AnzHIAbLTfAAMqlsxw" } };
  expect(nousProgramInputSchema.parse(entry).affiliate).toEqual({ network: "Admitad", publisherId: "2606420", commission: null, cookieDays: 30, trackingLink: null,
    couponFeed: null, payout: null, signIn: "vault_item:cLQ_AnzHIAbLTfAAMqlsxw" });
  for (const signIn of ["hunter2", "user@example.com:pass", "vault_item:"]) {
    expect(nousProgramInputSchema.safeParse({ ...entry, affiliate: { signIn } }).success).toBe(false);
  }
  expect(nousProgramInputSchema.parse({ ...entry, affiliate: null }).affiliate).toBeNull();
});

it("reduces a company to its plain name, in linear time on long runs of spaces (CodeQL js/polynomial-redos 1313, 1314)", () => {
  const cases = [["TOP IMPORTS", "TOP IMPORTS"], ["Intratrade Single Member P.C.", "INTRATRADE"], ["Intratrade Single-Member P. C.", "INTRATRADE"], ["Exampleco μονοπρόσωπη Ι.Κ.Ε.", "EXAMPLECO"],
    ["Acme, Inc.", "ACME"], ["Beta I. K. E.", "BETA"], ["UnboxExpert (Oll4.com)", "UNBOXEXPERT (OLL4.COM)"], ["LLC", "LLC"], ["Zinc", "ZINC"]];
  for (const [value, company] of cases) expect(nousProgramCompanyName(value!)).toBe(company);
  const tabs = "\t".repeat(50_000);
  const started = performance.now();
  expect(nousProgramCompanyName(`a${tabs}x`)).toBe(`A${tabs}X`);
  expect(performance.now() - started).toBeLessThan(500); // the old regexes took 2-11 s here
});

// Investor tags (operator 3/12, nous_msg:afe845ab): ticket it starts at, stages it backs, replied or met.
it("reads an investor's starting ticket from its check size", async () => {
  const { nousInvestorTicket, nousInvestorTicketFrom } = await import("../src/nous-programs.js");
  expect(nousInvestorTicketFrom("$1-5M")).toBe(1_000_000);
  expect(nousInvestorTicketFrom("€0.5m-€5m seed rounds")).toBe(500_000);
  expect(nousInvestorTicketFrom("Typically $250-500K checks")).toBe(250_000);
  expect(nousInvestorTicketFrom("EUR 200k for 6.66% (Fund I)")).toBe(200_000);
  expect(nousInvestorTicketFrom("AUD 120,000 for 8%")).toBe(120_000);
  expect(nousInvestorTicket("Typical investment 0-€100k")).toBe("under-100k");
  expect(nousInvestorTicket("$10M-$40M initial")).toBe("5m-plus");
  expect(nousInvestorTicket("Not published")).toBe("unpublished");
  expect(nousInvestorTicket("No investment")).toBe("unpublished");
  // A fund's own number is no amount: the first real amount after it is.
  expect(nousInvestorTicketFrom("Fund 3: $500k-$2M")).toBe(500_000);
  expect(nousInvestorTicket(null)).toBe("unpublished");
});

it("maps an investor's stages to canonical tags and its replies to a contact state", async () => {
  const { nousInvestorStages, nousInvestorContact } = await import("../src/nous-programs.js");
  expect(nousInvestorStages({ kind: "VC", stages: ["pre-seed", "Seed", "series A", "pre-series A", "series B+", "growth"] }))
    .toEqual(["pre-seed", "seed", "series-a", "series-b-plus", "growth"]);
  expect(nousInvestorStages({ kind: "ANGEL_NETWORK", stages: ["early stage", "idea"] })).toEqual(["idea", "angel", "seed"]);
  expect(nousInvestorStages({ kind: "VC", stages: ["late-seed", "pre-incubation", "growth (bootstrapped SaaS)", "ipo", "unheard of"] })).toEqual(["idea", "seed", "series-b-plus", "growth"]);
  const mail = (direction: "SENT" | "RECEIVED", subject: string, meeting?: boolean) => ({ ...(meeting ? { meeting } : {}), date: "2026-11-10T10:00:00.000Z", direction, from: null, to: [], subject, gmailAccount: null, threadId: null });
  expect(nousInvestorContact({ status: "IN_PROGRESS", mails: [mail("RECEIVED", "Invitation: MVC <> OLL4 @ Wed Nov 11, 2026 12pm", true)] })).toBe("meeting");
  // Only the declared meeting counts, never the subject's words.
  expect(nousInvestorContact({ status: "APPLIED", mails: [mail("RECEIVED", "No meeting this quarter")] })).toBe("replied");
  expect(nousInvestorContact({ status: "APPLIED", mails: [mail("RECEIVED", "An update on your application")] })).toBe("replied");
  expect(nousInvestorContact({ status: "REJECTED", mails: [] })).toBe("replied");
  expect(nousInvestorContact({ status: "APPLIED", mails: [] })).toBe("no-reply");
  expect(nousInvestorContact({ status: "NOT_APPLIED", mails: [] })).toBe("not-contacted");
});
