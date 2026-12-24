import { describe, expect, it } from "vitest";
import { nousContactCategoryGuess, nousContactNameFromDomain } from "../src/nous-contacts.js";

describe("nousContactNameFromDomain", () => {
  it("names a company from its domain", () => {
    expect(nousContactNameFromDomain("mail.anthropic.com")).toBe("Anthropic");
    expect(nousContactNameFromDomain("www.example.co.uk")).toBe("Example");
    expect(nousContactNameFromDomain("hugging-face.co.uk")).toBe("Hugging Face");
    expect(nousContactNameFromDomain("localhost")).toBe("Localhost");
  });
});

describe("nousContactCategoryGuess", () => {
  it("picks a category, with the name lists winning over the source", () => {
    expect(nousContactCategoryGuess("Hugging Face", "MAIL")).toBe("AI_PROVIDER");
    expect(nousContactCategoryGuess("Hetzner", "INVESTORS")).toBe("CLOUD");
    expect(nousContactCategoryGuess("OVHcloud", "MAIL")).toBe("CLOUD");
    expect(nousContactCategoryGuess("Rendering Labs", "MAIL")).toBe("OTHER");
  });

  it("falls back to the source when no name list matches", () => {
    expect(nousContactCategoryGuess("Acme", "INVESTORS")).toBe("INVESTOR");
    expect(nousContactCategoryGuess("Acme", "PROGRAMS")).toBe("PROGRAM");
    expect(nousContactCategoryGuess("Acme", "MANUAL")).toBe("OTHER");
  });
});