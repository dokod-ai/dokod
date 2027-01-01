import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DATAFINDER_RESERVED_KEYS,
  isAllowedTelemetryPropertyKey,
  normalizeDurationMs,
  normalizeOpaqueId,
  normalizeTelemetryCode,
} from "@dokod/telemetry";

describe("telemetry field guardrails", () => {

  it("normalizes error codes and opaque correlation IDs while rejecting raw messages", () => {
    assert.equal(normalizeTelemetryCode("  UNAUTHENTICATED "), "unauthenticated");
    assert.equal(normalizeTelemetryCode("http_503.timeout"), "http_503.timeout");
    assert.equal(normalizeTelemetryCode("raw error message with spaces"), undefined);
    assert.equal(normalizeTelemetryCode(""), undefined);

    assert.equal(normalizeOpaqueId("  boot-abc_123.45  "), "boot-abc_123.45");
    assert.equal(normalizeOpaqueId("id with spaces"), undefined);
    assert.equal(normalizeOpaqueId("x".repeat(129)), undefined);
    assert.equal(normalizeOpaqueId(123), undefined);
  });
});
