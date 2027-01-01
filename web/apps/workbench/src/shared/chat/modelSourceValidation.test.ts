import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_MODEL_SOURCE_API_KEY_BYTES,
  MAX_MODEL_SOURCE_BASE_URL_BYTES,
  MAX_MODEL_SOURCE_NAME_BYTES,
  utf8ByteLength,
  validateModelSourceDraft,
} from "./modelSourceValidation.ts";

describe("validateModelSourceDraft", () => {
  it("accepts a valid API draft and trims surrounding whitespace", () => {
    const result = validateModelSourceDraft(
      {
        name: "  OpenAI Primary  ",
        baseUrl: "  https://api.openai.com/v1  ",
        apiKey: "  sk-test-123  ",
      },
      { canKeepApiKey: false },
    );
    assert.equal(result.valid, true);
    assert.equal(result.nameError, null);
    assert.equal(result.baseUrlError, null);
    assert.equal(result.apiKeyError, null);
    assert.equal(result.nameBytes, utf8ByteLength("OpenAI Primary"));
  });

  it("checks name required, control characters, and UTF-8 byte length up to 256 bytes", () => {
    assert.equal(
      validateModelSourceDraft(
        { name: "   ", baseUrl: "https://api.openai.com/v1", apiKey: "sk-1" },
        { canKeepApiKey: false },
      ).nameError,
      "required",
    );
    assert.equal(
      validateModelSourceDraft(
        { name: "bad\nname", baseUrl: "https://api.openai.com/v1", apiKey: "sk-1" },
        { canKeepApiKey: false },
      ).nameError,
      "invalid_chars",
    );
    // 85 CJK chars = 255 bytes (valid), 86 CJK chars = 258 bytes (too_long).
    assert.equal(
      validateModelSourceDraft(
        { name: "名".repeat(85), baseUrl: "https://api.openai.com/v1", apiKey: "sk-1" },
        { canKeepApiKey: false },
      ).nameError,
      null,
    );
    const over = validateModelSourceDraft(
      { name: "名".repeat(86), baseUrl: "https://api.openai.com/v1", apiKey: "sk-1" },
      { canKeepApiKey: false },
    );
    assert.equal(over.nameError, "too_long");
    assert.equal(over.nameBytes, 258);
    assert.equal(over.valid, false);
    assert.equal(MAX_MODEL_SOURCE_NAME_BYTES, 256);
  });

  it("rejects invalid Base URLs matching backend rules", () => {
    for (const invalidUrl of [
      "abc",
      "api.openai.com/v1",
      "ftp://api.example.com/v1",
      "javascript:alert(1)",
      "https://:8080/v1",
      "https://user:secret@api.example.com/v1",
      "https://:@api.example.com/v1",
      "https://api.example.com/v1#frag",
      "https://api.example.com/v1#",
      "https://api.example.com/v 1",
      "https:example.com/v1",
      "https://example.com/%zz",
      "https://example.com:99999/v1",
    ]) {
      const result = validateModelSourceDraft(
        { name: "Key", baseUrl: invalidUrl, apiKey: "sk-1" },
        { canKeepApiKey: false },
      );
      assert.equal(result.baseUrlError, "invalid", `expected invalid for ${invalidUrl}`);
    }
    assert.equal(
      validateModelSourceDraft(
        {
          name: "Key",
          baseUrl: `https://example.com/${"a".repeat(MAX_MODEL_SOURCE_BASE_URL_BYTES)}`,
          apiKey: "sk-1",
        },
        { canKeepApiKey: false },
      ).baseUrlError,
      "too_long",
    );
  });

  it("enforces API key requirement and length limit", () => {
    assert.equal(
      validateModelSourceDraft(
        { name: "Key", baseUrl: "https://api.openai.com/v1", apiKey: "" },
        { canKeepApiKey: true },
      ).valid,
      true,
    );
    assert.equal(
      validateModelSourceDraft(
        { name: "Key", baseUrl: "https://api.openai.com/v1", apiKey: "  " },
        { canKeepApiKey: false },
      ).apiKeyError,
      "required",
    );
    assert.equal(
      validateModelSourceDraft(
        {
          name: "Key",
          baseUrl: "https://api.openai.com/v1",
          apiKey: "k".repeat(MAX_MODEL_SOURCE_API_KEY_BYTES + 1),
        },
        { canKeepApiKey: false },
      ).apiKeyError,
      "too_long",
    );
  });
});
