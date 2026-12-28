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
  it("picks a category, with the domain lists winning over the source", () => {
    expect(nousContactCategoryGuess(["huggingface.co"], "MAIL")).toBe("AI_PROVIDER");
    expect(nousContactCategoryGuess(["hetzner.com"], "INVESTORS")).toBe("CLOUD");
    expect(nousContactCategoryGuess(["ovhcloud.com"], "MAIL")).toBe("CLOUD");
    expect(nousContactCategoryGuess(["renderinglabs.example"], "MAIL")).toBe("OTHER");
  });

  it("falls back to the source when no domain list matches", () => {
    expect(nousContactCategoryGuess(["acme.example"], "INVESTORS")).toBe("INVESTOR");
    expect(nousContactCategoryGuess(["acme.example"], "PROGRAMS")).toBe("PROGRAM");
    expect(nousContactCategoryGuess(["acme.example"], "MANUAL")).toBe("OTHER");
  });
});
