import { describe, expect, it } from "vitest";
import {
  byteLength,
  isAsciiDigit,
  isWhiteSpace,
  leadingDigits,
  splitWhiteSpace,
  startsIndented,
  trim,
  trimStart
} from "../src/compression/log-compressor/rust-text.js";

describe("rust-text helpers", () => {
  describe("isWhiteSpace", () => {
    it("matches every ASCII white-space character", () => {
      for (const char of ["\t", "\n", "\v", "\f", "\r", " "]) expect(isWhiteSpace(char)).toBe(true);
    });

    it("counts U+0085, which JavaScript's \\s omits", () => expect(isWhiteSpace("\u0085")).toBe(true));

    it("does not count U+FEFF, which JavaScript's \\s includes", () => expect(isWhiteSpace("\uFEFF")).toBe(false));

    it("counts the Unicode White_Space characters between U+00A0 and U+3000", () => {
      for (const char of ["\u00a0", "\u1680", "\u2000", "\u200a", "\u2028", "\u2029", "\u202f", "\u205f", "\u3000"]) {
        expect(isWhiteSpace(char)).toBe(true);
      }
    });

    it("does not count an ordinary character", () => expect(isWhiteSpace("x")).toBe(false));
  });

  describe("trimStart", () => {
    it("removes a leading White_Space run", () => expect(trimStart("\t\u0085 hi")).toBe("hi"));

    it("removes U+3000 from the front only", () => expect(trimStart("\u3000\u3000x\u3000")).toBe("x\u3000"));

    it("keeps text without leading white space", () => expect(trimStart("hi")).toBe("hi"));
  });

  describe("trim", () => {
    it("removes U+3000 on both sides", () => expect(trim("\u3000x\u3000")).toBe("x"));

    it("removes a mixed run of White_Space characters", () => expect(trim("\n \u2028  x \t\u205f")).toBe("x"));

    it("keeps inner white space", () => expect(trim("  a b  ")).toBe("a b"));

    it("returns an all-white-space string unchanged in length", () => expect(trim("\u00a0\u00a0")).toBe(""));
  });

  describe("splitWhiteSpace", () => {
    it("splits on a mixed run and returns no empty pieces", () => {
      expect(splitWhiteSpace("  a\t\u2003b  ")).toEqual(["a", "b"]);
    });

    it("treats U+0085 as a separator", () => expect(splitWhiteSpace("a\u0085\u0085b")).toEqual(["a", "b"]));

    it("returns one piece for text without white space", () => expect(splitWhiteSpace("abc")).toEqual(["abc"]));

    it("returns no pieces for white-space-only text", () => expect(splitWhiteSpace(" \t\u3000 ")).toEqual([]));
  });

  describe("isAsciiDigit", () => {
    it("accepts every ASCII digit", () => {
      for (const digit of ["0", "1", "5", "9"]) expect(isAsciiDigit(digit)).toBe(true);
    });

    it("rejects letters, other characters and undefined", () => {
      expect(isAsciiDigit("a")).toBe(false);
      expect(isAsciiDigit("\u0662")).toBe(false);
      expect(isAsciiDigit(undefined)).toBe(false);
    });
  });

  describe("leadingDigits", () => {
    it("counts a run of digits", () => expect(leadingDigits("123abc")).toBe(3));

    it("returns 0 for text without a leading digit", () => {
      expect(leadingDigits("abc")).toBe(0);
      expect(leadingDigits("")).toBe(0);
    });

    it("counts every character of an all-digit text", () => expect(leadingDigits("42")).toBe(2));
  });

  describe("startsIndented", () => {
    it("accepts a leading space and a leading tab", () => {
      expect(startsIndented(" x")).toBe(true);
      expect(startsIndented("\tx")).toBe(true);
    });

    it("does not treat U+00A0 as indentation", () => expect(startsIndented("\u00a0x")).toBe(false));

    it("rejects unindented text", () => expect(startsIndented("x")).toBe(false));
  });

  describe("byteLength", () => {
    it("counts one byte per ASCII character", () => expect(byteLength("abc")).toBe(3));

    it("counts two bytes for é", () => expect(byteLength("é")).toBe(2));

    it("counts three bytes for a CJK character", () => expect(byteLength("序")).toBe(3));

    it("returns 0 for the empty string", () => expect(byteLength("")).toBe(0));
  });
});
