import { stripWorkbenchPrefix, workbenchBase } from "./workbenchBase.ts";

/** The saved file a standalone HTML preview page shows. */
export type HtmlPreviewPageTarget =
  | { readonly kind: "attachment"; readonly id: string }
  | { readonly kind: "drive-item"; readonly id: string };

const PAGE_PATH = "/html-preview";
const ID_PATTERN = /^[^\s/\\\p{Cc}]{1,256}$/u;

/**
 * The address of an HTML file's own preview page. It names the file instead of
 * carrying its content, so the desktop app can hand it to the system browser.
 */
export function htmlPreviewPageUrl(target: HtmlPreviewPageTarget): string {
  const url = new URL(`${workbenchBase}${PAGE_PATH.slice(1)}`, window.location.origin);
  url.searchParams.set(target.kind === "attachment" ? "attachment" : "driveItem", target.id);
  return url.href;
}

/** `null` when the address is not a preview page, `"invalid"` when it names no single file. */
export function htmlPreviewPageTarget(
  pathname: string,
  search: string,
): HtmlPreviewPageTarget | "invalid" | null {
  if (stripWorkbenchPrefix(pathname).replace(/\/$/, "") !== PAGE_PATH) return null;
  const params = new URLSearchParams(search);
  const attachments = params.getAll("attachment");
  const driveItems = params.getAll("driveItem");
  const [id = ""] = [...attachments, ...driveItems];
  if (attachments.length + driveItems.length !== 1 || !ID_PATTERN.test(id)) return "invalid";
  return { kind: attachments.length === 1 ? "attachment" : "drive-item", id };
}
