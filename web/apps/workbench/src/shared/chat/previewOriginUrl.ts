import { htmlPreviewPageTarget, htmlPreviewPageUrl, type HtmlPreviewPageTarget } from "../htmlPreviewPage";
import { stripWorkbenchPrefix, workbenchBase } from "../workbenchBase";

export type PreviewOriginTarget = HtmlPreviewPageTarget;

export interface QuoteOriginLocate {
  readonly text: string;
  readonly location?: string;
}

const PREVIEW_ORIGIN_PATH = "/preview";
const PREVIEW_ID_PATTERN = /^[^\s/\\\p{Cc}]{1,256}$/u;

const SELECTABLE_DOCUMENT_EXTENSIONS = new Set([
  "md",
  "markdown",
  "docx",
  "doc",
  "docm",
  "dot",
  "dotx",
  "dotm",
  "rtf",
  "odt",
  "pages",
  "hwp",
  "hwpx",
  "wp",
  "wpd",
  "txt",
]);

const SELECTABLE_DOCUMENT_MIMES = new Set([
  "text/markdown",
  "text/plain",
  "application/rtf",
  "text/rtf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.oasis.opendocument.text",
]);

/**
 * Returns whether a file is a prose/rich document (Markdown, Word/RTF/ODT, plain text)
 * eligible for text-selection actions and trusted-DOM locating. Excludes HTML (handled by
 * the sandboxed iframe bridge), PDF, standalone code/data files, spreadsheets, presentations,
 * media, and archives.
 */
export function isSelectableDocumentFile(name: string, mimeType?: string): boolean {
  const cleanName = name.trim().split(/[?#]/u, 1)[0]?.split(/[\\/]/u).at(-1) ?? "";
  const dot = cleanName.lastIndexOf(".");
  if (dot > 0 && dot < cleanName.length - 1) {
    return SELECTABLE_DOCUMENT_EXTENSIONS.has(cleanName.slice(dot + 1).toLowerCase());
  }
  const normalizedMime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return SELECTABLE_DOCUMENT_MIMES.has(normalizedMime);
}

/**
 * Builds a same-origin dokod URL identifying a previewed attachment or Drive file.
 * HTML previews use the existing `/html-preview` page URL; other documents use `/preview`.
 */
export function buildPreviewOriginUrl(
  target: PreviewOriginTarget,
  options?: { readonly html?: boolean; readonly origin?: string },
): string {
  if (options?.html && !options.origin) {
    return htmlPreviewPageUrl(target);
  }
  const baseOrigin = options?.origin ?? window.location.origin;
  const path = options?.html ? "html-preview" : PREVIEW_ORIGIN_PATH.slice(1);
  const url = new URL(`${workbenchBase}${path}`, baseOrigin);
  url.searchParams.set(target.kind === "attachment" ? "attachment" : "driveItem", target.id);
  return url.href;
}

/**
 * Parses a same-origin dokod preview URL back to its attachment or Drive item target.
 * Rejects cross-origin URLs so external links cannot trigger internal file opens.
 */
export function parsePreviewOriginUrl(
  rawUrl: string,
  currentOrigin: string = typeof window !== "undefined" ? (window.location?.origin ?? "") : "",
): PreviewOriginTarget | null {
  if (!rawUrl || !currentOrigin) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  if (parsed.origin !== currentOrigin) return null;

  const htmlTarget = htmlPreviewPageTarget(parsed.pathname, parsed.search);
  if (htmlTarget && htmlTarget !== "invalid") return htmlTarget;

  if (stripWorkbenchPrefix(parsed.pathname).replace(/\/$/, "") !== PREVIEW_ORIGIN_PATH) {
    return null;
  }
  const attachments = parsed.searchParams.getAll("attachment");
  const driveItems = parsed.searchParams.getAll("driveItem");
  const [id = ""] = [...attachments, ...driveItems];
  if (attachments.length + driveItems.length !== 1 || !PREVIEW_ID_PATTERN.test(id)) {
    return null;
  }
  return { kind: attachments.length === 1 ? "attachment" : "drive-item", id };
}
