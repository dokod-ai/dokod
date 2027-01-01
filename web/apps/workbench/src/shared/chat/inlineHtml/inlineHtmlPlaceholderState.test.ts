import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, it } from "node:test";
import { registerHooks } from "node:module";
import {
  resolveInlineHtmlMentionPlaceholderStatus,
  resolveInlineHtmlPlaceholderPresentation,
  resolvePendingArtifactStatusPresentation,
} from "./inlineHtmlPlaceholderState.ts";

// The Markdown parser uses the Workbench's bundler-style relative imports.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (/^\.{1,2}\//.test(specifier) && context.parentURL?.startsWith("file:")) {
      const candidate = new URL(specifier + ".ts", context.parentURL);
      if (existsSync(fileURLToPath(candidate))) return nextResolve(candidate.href, context);
    }
    return nextResolve(specifier, context);
  },
});
const { parseUnresolvedWorkspaceFileLink } = await import("../markdownPlugins.ts");
hooks.deregister();

const __dirname = dirname(fileURLToPath(import.meta.url));
const LOCALES_DIR = resolve(__dirname, "../../../i18n/locales");

describe("inlineHtmlPlaceholderState", () => {

  it("parses cross-session inline HTML file:// references with session and turn coordinates", () => {
    const parsed = parseUnresolvedWorkspaceFileLink(
      "file:///tmp/report.html?render=inline&session=worker-thread-1&turn=worker-turn-1",
      "Architecture Report",
    );
    assert.deepEqual(parsed, {
      label: "Architecture Report",
      path: "/tmp/report.html",
      entryKind: "file",
      renderInline: true,
      threadId: "worker-thread-1",
      runId: "worker-turn-1",
    });
  });

  it("ignores ?output= query directive while preserving path and ?render=inline", () => {
    const debugImg = parseUnresolvedWorkspaceFileLink(
      "file:///tmp/debug.png?output=normal",
      "debug.png",
    );
    assert.deepEqual(debugImg, {
      label: "debug.png",
      path: "/tmp/debug.png",
      entryKind: "file",
      renderInline: false,
    });

    const inlineHtml = parseUnresolvedWorkspaceFileLink(
      "file:///tmp/demo.html?render=inline&output=normal",
      "demo.html",
    );
    assert.deepEqual(inlineHtml, {
      label: "demo.html",
      path: "/tmp/demo.html",
      entryKind: "file",
      renderInline: true,
    });
  });

});
