import "../../../../scripts/transformTestTypes.mjs";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { describe, it } from "node:test";

const I18N_STUB_URL =
  "data:text/javascript,export function t(key){return key;} export function formatLocaleDateTime(){return '';}";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith("/i18n") || specifier === "../../../i18n" || specifier === "../../i18n") {
      return { url: I18N_STUB_URL, shortCircuit: true };
    }
    if (specifier.startsWith(".") && !/\.[a-z]+$/i.test(specifier) && context.parentURL) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(fileURLToPath(candidate))) {
        return { url: candidate.href, shortCircuit: true };
      }
    }
    return nextResolve(specifier, context);
  },
});

const {
  extractThreadPreviewCatalog,
} = await import("./previewCatalog.ts");

function makeAssistantMessage(id: string, text: string, createdAt: string) {
  return {
    id,
    role: "assistant",
    kind: "text",
    status: "completed",
    version: "1",
    createdAtUnixMs: String(Date.parse(createdAt)),
    textBody: { text },
  } as any;
}

describe("previewCatalog", () => {
  it("breaks the legacy 5-item cap and retains messageId + createdAtMs across structured previewable items", () => {
    const messages = [
      makeAssistantMessage(
        "m1",
        [
          "![shot1](https://cdn.example.com/1.png)",
          "![shot2](https://cdn.example.com/2.png)",
          "![shot3](https://cdn.example.com/3.png)",
          "[Doc A](mention://artifact/art-a?scopeId=dokod&mimeType=application/pdf)",
          "[Doc B](mention://drive-item/drv-b)",
          "[Release Preview](mention://web-preview/docs.example.com?scopeId=dokod&url=https%3A%2F%2Fdocs.example.com%2Frelease)",
          "[Metrics Preview](mention://web-preview/metrics.example.com?scopeId=dokod&url=https%3A%2F%2Fmetrics.example.com%2Fdashboard)",
          "[Plain Reference Link](https://github.com/acme/repo/issues/1)",
        ].join("\n"),
        "2026-12-12T10:00:00Z",
      ),
    ];

    const catalog = extractThreadPreviewCatalog(messages, [], "https://app.dokod.local");
    assert.equal(catalog.length, 7);
    assert.ok(catalog.every((item) => item.messageId === "m1"));
    assert.ok(catalog.every((item) => item.createdAtMs === Date.parse("2026-12-12T10:00:00Z")));
    assert.ok(!catalog.some((item) => item.kind === "website" && item.url.includes("github.com")));
  });

  it("extracts structured channel reply items while ignoring plain https prose links", () => {
    const catalog = extractThreadPreviewCatalog(
      [],
      [
        {
          id: "rep-9",
          runId: "run-9",
          createdAt: "2026-12-12T11:30:00Z",
          text: "See [Report](https://example.com/report) and [Live Demo](mention://web-preview/demo.example.com?scopeId=dokod&url=https%3A%2F%2Fdemo.example.com%2Fapp)",
          content: [
            {
              type: "image",
              attachmentId: "att-img-9",
              name: "preview.png",
              mimeType: "image/png",
            },
          ],
        },
      ],
      "https://app.dokod.local",
    );
    assert.equal(catalog.length, 2);
    assert.ok(catalog.every((item) => item.messageId === "channel-reply:rep-9"));
    assert.ok(!catalog.some((item) => item.kind === "website" && item.url === "https://example.com/report"));
  });
});
