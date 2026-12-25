import { describe, expect, it } from "vitest";
import {
  isForeignReasoningError,
  withoutEncryptedReasoning,
} from "../src/providers/foreign-reasoning.js";

describe("withoutEncryptedReasoning", () => {
  it("returns null when input is not an array", () => {
    expect(withoutEncryptedReasoning({ model: "gpt-5" })).toBeNull();
    expect(withoutEncryptedReasoning({ input: "plain text" })).toBeNull();
    expect(withoutEncryptedReasoning({ input: null })).toBeNull();
  });

  it("returns null when there is nothing encrypted to drop", () => {
    const body = {
      model: "gpt-5",
      input: [
        { type: "message", role: "user", content: [{ type: "input_text", text: "hi" }] },
        { type: "reasoning", summary: ["thinking"] },
      ],
    };

    expect(withoutEncryptedReasoning(body)).toBeNull();
  });

  it("drops a reasoning item with encrypted_content and keeps one without it", () => {
    const body = {
      model: "gpt-5",
      input: [
        { type: "reasoning", encrypted_content: "opaque-blob" },
        { type: "reasoning", summary: ["plain reasoning"] },
        { type: "message", role: "user", content: "hello" },
      ],
    };

    expect(withoutEncryptedReasoning(body)).toEqual({
      model: "gpt-5",
      input: [
        { type: "reasoning", summary: ["plain reasoning"] },
        { type: "message", role: "user", content: "hello" },
      ],
    });
  });

  it("removes only encrypted_content parts from an item content array", () => {
    const body = {
      input: [
        {
          type: "agent_message",
          role: "assistant",
          content: [
            { type: "encrypted_content", data: "secret" },
            { type: "output_text", text: "visible" },
          ],
        },
      ],
    };

    expect(withoutEncryptedReasoning(body)).toEqual({
      input: [
        {
          type: "agent_message",
          role: "assistant",
          content: [{ type: "output_text", text: "visible" }],
        },
      ],
    });
  });

  it("drops an item whose content contains only encrypted_content parts", () => {
    const body = {
      input: [
        {
          type: "agent_message",
          role: "assistant",
          content: [{ type: "encrypted_content", data: "secret" }],
        },
        { type: "message", role: "user", content: "keep me" },
      ],
    };

    expect(withoutEncryptedReasoning(body)).toEqual({
      input: [{ type: "message", role: "user", content: "keep me" }],
    });
  });

  it("keeps non-object items and extra body fields without mutating input", () => {
    const originalItem = {
      type: "agent_message",
      content: [
        { type: "encrypted_content", data: "secret" },
        "raw-part",
      ],
    };
    const originalInput = [
      "raw-string",
      null,
      { type: "reasoning", encrypted_content: "drop-me" },
      originalItem,
    ];
    const body = {
      model: "gpt-5",
      temperature: 0.2,
      input: originalInput,
    };
    const snapshot = structuredClone(body);

    const result = withoutEncryptedReasoning(body);

    expect(result).toEqual({
      model: "gpt-5",
      temperature: 0.2,
      input: [
        "raw-string",
        null,
        {
          type: "agent_message",
          content: ["raw-part"],
        },
      ],
    });
    expect(body).toEqual(snapshot);
    expect(body.input).toHaveLength(4);
    expect(originalItem.content).toHaveLength(2);
    expect(result).not.toBe(body);
    expect(result?.input).not.toBe(originalInput);
  });
});

describe("isForeignReasoningError", () => {
  it("returns true for invalid_encrypted_content", () => {
    expect(isForeignReasoningError("invalid_encrypted_content")).toBe(true);
  });

  it("returns false for other codes and undefined", () => {
    expect(isForeignReasoningError("rate_limit_exceeded")).toBe(false);
    expect(isForeignReasoningError(undefined)).toBe(false);
  });
});
