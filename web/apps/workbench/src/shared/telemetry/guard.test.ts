import "../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  createTelemetryGuard,
  extractTopFrame,
  fnv1aHex,
  normalizeEndpointTemplate,
  readRuntimeTelemetryConfig,
  sanitizeAssetPath,
  sanitizeCspBlockedOrigin,
  sanitizeCspDirective,
  stripAssetHash,
} from "./guard.ts";

describe("telemetryGuard", () => {
  it("produces deterministic 8-hex FNV-1a fingerprints", () => {
    const a = fnv1aHex("app_boundary|runtime|typeerror|index.js:1:20");
    const b = fnv1aHex("app_boundary|runtime|typeerror|index.js:1:20");
    const c = fnv1aHex("app_boundary|runtime|referenceerror|index.js:1:20");
    assert.match(a, /^[0-9a-f]{8}$/);
    assert.equal(a, b);
    assert.notEqual(a, c);
  });

  it("enforces time-window and session-scoped deduplication with repeat counts", () => {
    let clock = 1_000;
    const guard = createTelemetryGuard({ now: () => clock });

    assert.deepEqual(guard.checkDedup("err", "fp1", 60_000), { allowed: true, repeatCount: 1 });
    clock = 10_000;
    assert.deepEqual(guard.checkDedup("err", "fp1", 60_000), { allowed: false, repeatCount: 2 });
    clock = 20_000;
    assert.deepEqual(guard.checkDedup("err", "fp1", 60_000), { allowed: false, repeatCount: 3 });
    clock = 61_000;
    assert.deepEqual(guard.checkDedup("err", "fp1", 60_000), { allowed: true, repeatCount: 3 });

    // Session-scoped dedup (Infinity) allows only once.
    assert.deepEqual(guard.checkDedup("csp", "k", Infinity), { allowed: true, repeatCount: 1 });
    clock = 999_999_999;
    assert.deepEqual(guard.checkDedup("csp", "k", Infinity), { allowed: false, repeatCount: 2 });
  });

  it("enforces per-bucket, parent-bucket, and global total budgets", () => {
    const guard = createTelemetryGuard({
      maxTotal: 6,
      budgets: { asset_error: 4, asset_error_img: 2, error: 5 },
    });

    assert.equal(guard.consumeBudget("asset_error_img", "asset_error"), true);
    assert.equal(guard.consumeBudget("asset_error_img", "asset_error"), true);
    // img sub-budget exhausted (2/2)
    assert.equal(guard.consumeBudget("asset_error_img", "asset_error"), false);
    // parent asset_error still has 2 remaining (2/4)
    assert.equal(guard.consumeBudget("asset_error"), true);
    assert.equal(guard.consumeBudget("asset_error"), true);
    assert.equal(guard.consumeBudget("asset_error"), false);
    // global budget has 2 remaining (4/6)
    assert.equal(guard.consumeBudget("error"), true);
    assert.equal(guard.consumeBudget("error"), true);
    assert.equal(guard.consumeBudget("error"), false);
  });

  it("sanitizes asset paths, stack frames, CSP URIs, and endpoints without leaking PII or query params", () => {
    assert.equal(stripAssetHash("/assets/vendor-editor-Ab12_cd34.js"), "/assets/vendor-editor.js");
    assert.equal(stripAssetHash("/assets/vendor-editor.js"), "/assets/vendor-editor.js");
    assert.equal(stripAssetHash("/assets/app.a1b2c3d4.css"), "/assets/app.css");

    assert.deepEqual(
      sanitizeAssetPath("https://app.dokod.ai/assets/DrivePage-x8F9a2Bc.js?token=secret_jwt&email=a@b.com", "https://app.dokod.ai"),
      { assetPath: "/assets/DrivePage.js", sameOrigin: true },
    );
    assert.deepEqual(
      sanitizeAssetPath("https://avatars.githubusercontent.com/u/12345?s=64&token=xyz", "https://app.dokod.ai"),
      { assetPath: "avatars.githubusercontent.com", sameOrigin: false },
    );

    const err = new TypeError("Cannot read user@secret.com token=Bearer123");
    err.stack = [
      "TypeError: Cannot read user@secret.com token=Bearer123",
      "    at render (https://app.dokod.ai/assets/vendor-editor-Ab12cd34.js?v=1:1:48291)",
      "    at external (https://cdn.example.com/lib.js:2:10)",
    ].join("\n");
    const frame = extractTopFrame(err, "https://app.dokod.ai");
    assert.equal(frame, "vendor-editor.js:1:48291");
    assert.doesNotMatch(frame ?? "", /secret|Bearer|token|v=1/);

    // Message line containing a URL must never be mistaken for a stack frame.
    const msgUrlErr = new Error("Failed at https://app.dokod.ai/assets/fake-leak.js:9:9");
    msgUrlErr.stack = "Error: Failed at https://app.dokod.ai/assets/fake-leak.js:9:9\n    at eval (https://app.dokod.ai/workbench/tasks/thr_secret_123:12:4)";
    assert.equal(extractTopFrame(msgUrlErr, "https://app.dokod.ai"), "inline:12:4");

    // Same-origin API/v1 paths must fold to prefix without leaking resource IDs.
    assert.deepEqual(
      sanitizeAssetPath("https://app.dokod.ai/v1/drives/drv_secret/items/item_123/content", "https://app.dokod.ai"),
      { assetPath: "/v1/*", sameOrigin: true },
    );
    assert.deepEqual(
      sanitizeAssetPath("https://app.dokod.ai/api/account/avatar/usr_secret", "https://app.dokod.ai"),
      { assetPath: "/api/*", sameOrigin: true },
    );

    assert.equal(sanitizeCspBlockedOrigin("chrome-extension://abcdef/inject.js", "https://app.dokod.ai"), null);
    assert.equal(sanitizeCspBlockedOrigin("moz-extension://1234/script.js", "https://app.dokod.ai"), null);
    assert.equal(sanitizeCspBlockedOrigin("about:blank", "https://app.dokod.ai"), null);
    assert.equal(sanitizeCspBlockedOrigin("inline", "https://app.dokod.ai"), "inline");
    assert.equal(sanitizeCspBlockedOrigin("https://evil.example.com/path/to/a.js?k=secret", "https://app.dokod.ai"), "https://evil.example.com");
    assert.equal(sanitizeCspBlockedOrigin("https://app.dokod.ai/inline.js?secret=1", "https://app.dokod.ai"), "self");

    assert.equal(sanitizeCspDirective("script-src-elem"), "script-src-elem");
    assert.equal(sanitizeCspDirective("unknown-directive"), "other");

    assert.equal(normalizeEndpointTemplate("/v1/threads/{id}/messages?cursor=secret"), "/v1/threads/{id}/messages");
    assert.equal(normalizeEndpointTemplate("not-a-path"), "/unknown");
  });

  it("parses optional runtime telemetry config safely", () => {
    assert.deepEqual(readRuntimeTelemetryConfig(null), {
      runtimeEnabled: true,
      apiTimingSampleRate: 0.05,
      slowApiThresholdMs: 3_000,
    });
    assert.deepEqual(
      readRuntimeTelemetryConfig({
        telemetry: { runtimeEnabled: false, apiTimingSampleRate: 0.25, slowApiThresholdMs: 1500 },
      }),
      { runtimeEnabled: false, apiTimingSampleRate: 0.25, slowApiThresholdMs: 1500 },
    );
    // Out-of-bounds values fall back to safe defaults.
    assert.deepEqual(
      readRuntimeTelemetryConfig({
        telemetry: { apiTimingSampleRate: 5, slowApiThresholdMs: 10 },
      }),
      { runtimeEnabled: true, apiTimingSampleRate: 0.05, slowApiThresholdMs: 3_000 },
    );
  });
});
