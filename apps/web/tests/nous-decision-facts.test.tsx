// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { withoutAccountFacts } from "@space/contracts";
import { ChatMarkdown } from "../src/features/agent-pane/ChatMarkdown.js";

afterEach(cleanup);

// Stable 1/11 (nous_msg:40900116, Kate's proof): a decision card in Needs you showed the lines Space writes above its body in English, run
// together as one paragraph. New ones are "- " items, in the operator's language (nous-gates.test.ts).
const stored = [
  "Vault: 2 logins for partner.example: Partner (a@example.com), Partner 2",
  "Sign-ins for partner.example: OTHER (0 successful)",
  "Sign-ins for shop.example: GOOGLE with a@example.com (3 successful); PASSWORD as admin (1 successful)",
  "Sign-ins for new.example: Space never signed in there (do not call it an existing account)",
  "Connected Google accounts: a@example.com, b@example.com",
  "",
  "- Mail from partner.example in 30 days: a@example.com: 2 threads, newest 2026-10-28 \"Re: Partner\"",
  "- Mail with c@gmail.com in 30 days: none",
  "- Mail from quiet.example in 30 days: unknown (the mail read failed)",
  "",
  "Send the three partner applications."
].join("\n");

describe("Space's lines on a Nous decision (nous_msg:40900116)", () => {
  it("drops the account facts (Nous's, never the operator's: 2/11 09:49 BKK) and shows one line per mail fact, as the server wrote it", () => {
    const { container } = render(<ChatMarkdown content={withoutAccountFacts(stored)} />);
    expect(container.textContent).not.toContain("@example.com");
    expect([...container.querySelectorAll("li")].map((item) => item.textContent?.trim())).toEqual([
      "Mail from partner.example in 30 days: 2 threads in a connected mailbox, newest 2026-10-28 \"Re: Partner\"",
      "Mail with c@gmail.com in 30 days: none",
      "Mail from quiet.example in 30 days: unknown (the mail read failed)"
    ]);
    // Nous's own text stays as written, outside the list.
    expect([...container.querySelectorAll("p")].at(-1)?.textContent).toBe("Send the three partner applications.");
  });

  it("keeps the operator's language as the server wrote it, one line per fact", () => {
    const facts = ["Αλληλογραφία από partner.example τις τελευταίες 30 ημέρες: 2 νήματα", "Αλληλογραφία από quiet.example τις τελευταίες 30 ημέρες: καμία"];
    const { container } = render(<ChatMarkdown content={withoutAccountFacts(`${facts.map((fact) => `- ${fact}`).join("\n")}\n\nΣτείλε τις αιτήσεις.`)} />);
    expect([...container.querySelectorAll("li")].map((item) => item.textContent?.trim())).toEqual(facts);
    expect([...container.querySelectorAll("p")].at(-1)?.textContent).toBe("Στείλε τις αιτήσεις.");
  });

  it("drops the account facts of Nous's cards too (• items under their heading)", () => {
    const { container } = render(<ChatMarkdown content={withoutAccountFacts(
      "Space's account facts:\n• Vault: 1 login for upwork.com: Upwork\n• Connected Google accounts: a@example.com\n\nOpen the page.")} />);
    expect(container.textContent?.trim()).toBe("Open the page.");
  });
});
