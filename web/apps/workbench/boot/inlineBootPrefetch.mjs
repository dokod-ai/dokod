import { createHash } from "node:crypto";

export const BOOT_THEME_SCRIPT_ID = "dokod-boot-theme";
export const BOOT_REPORT_SCRIPT_ID = "dokod-boot-report";
export const BOOT_MANIFEST_SCRIPT_ID = "dokod-boot-manifest";
export const BOOT_PREFETCH_SCRIPT_ID = "dokod-boot-prefetch";
export const BOOT_MANIFEST_PLACEHOLDER = "<!--# dokod-boot-manifest -->";
export const BOOT_PREFETCH_PLACEHOLDER = "<!--# dokod-boot-prefetch -->";

/**
 * Computes the exact CSP `'sha256-...'` source expression for an inline script's
 * UTF-8 text content (the bytes between `<script ...>` and `</script>`).
 */
export function computeInlineScriptCspHash(scriptBody) {
  const digest = createHash("sha256").update(scriptBody, "utf8").digest("base64");
  return `'sha256-${digest}'`;
}

/**
 * Serializes a JSON payload safely for embedding inside
 * `<script type="application/json">...</script>`.
 */
export function serializeJsonForInlineScript(payload) {
  return JSON.stringify(payload)
    .replaceAll("<", "\\u003c")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

/**
 * Extracts all executable inline `<script>` elements from an HTML document,
 * skipping external `<script src=...>` and JSON data blocks (`application/json`
 * / `application/ld+json`).
 */
export function extractInlineExecutableScripts(html) {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, "");
  const scripts = [];
  for (const match of withoutComments.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const [tag, attrs = "", body = ""] = match;
    if (/(?:^|[\s/])src\s*=/i.test(attrs)) continue;
    if (
      /(?:^|[\s/])type\s*=\s*(?:"(?:application\/json|application\/ld\+json)"|'(?:application\/json|application\/ld\+json)'|(?:application\/json|application\/ld\+json)(?=[\s/]|$))/i.test(
        attrs,
      )
    ) {
      continue;
    }
    const idMatch = /(?:^|\s)id\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s/>]+))/i.exec(attrs);
    const id = idMatch?.[1] ?? idMatch?.[2] ?? idMatch?.[3] ?? "";
    scripts.push({
      id,
      attrs,
      body,
      tag,
      hash: computeInlineScriptCspHash(body),
    });
  }
  return scripts;
}
