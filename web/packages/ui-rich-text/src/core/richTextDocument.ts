import type {
  RichTextMentionAttrs,
  RichTextMentionIdentity
} from "../types/mention.ts";

export type RichTextLinkInput = {
  name?: string | null;
  path: string;
  kind?: "file" | "folder";
};

export type RichTextMentionRef = RichTextMentionAttrs;

const MENTION_LINK_PREFIX = /^mention:\/\//i;
const RESERVED_MENTION_SCOPE_KEYS = new Set([
  "appId",
  "id",
  "kind",
  "link",
  "provider",
  "v",
  "version"
]);

function normalizeWorkspacePath(
  pathOrHref: string,
  kind: "file" | "folder"
): string {
  const trimmed = pathOrHref.trim();
  if (!trimmed) {
    return "";
  }
  if (kind === "folder" && !hasPathTrailingSeparator(trimmed)) {
    return `${trimmed}/`;
  }
  return trimmed;
}

export function isRichTextFolderHref(href: string): boolean {
  const trimmed = href.trim();
  const isWindowsAbsolutePath = /^[A-Za-z]:[\\/]/.test(trimmed);
  const hasScheme = /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed);
  return (
    hasPathTrailingSeparator(trimmed) && (!hasScheme || isWindowsAbsolutePath)
  );
}

function workspacePathBasename(path: string): string {
  return (
    normalizePathSeparators(path)
      .replace(/\/+$/, "")
      .split("/")
      .filter(Boolean)
      .at(-1) ?? ""
  );
}

function hasPathTrailingSeparator(path: string): boolean {
  const trimmed = path.trim();
  return (
    trimmed.endsWith("/") ||
    (isWindowsLikePath(trimmed) && trimmed.endsWith("\\"))
  );
}

function normalizePathSeparators(path: string): string {
  const trimmed = path.trim();
  return isWindowsLikePath(trimmed) ? trimmed.replace(/\\/g, "/") : trimmed;
}

function isWindowsLikePath(path: string): boolean {
  return (
    !path.startsWith("/") ||
    /^[A-Za-z]:[\\/]/.test(path) ||
    /^\/[A-Za-z]:[\\/]/.test(path) ||
    path.startsWith("\\\\")
  );
}

export function isRichTextMentionHref(href: string): boolean {
  return MENTION_LINK_PREFIX.test(href.trim());
}

function normalizeMentionLabel(value: string): string {
  return value.trim().replace(/^@+/, "").trim();
}

function isReservedMentionScopeKey(key: string): boolean {
  return RESERVED_MENTION_SCOPE_KEYS.has(key) || key.startsWith("meta.");
}

function createMentionQueryParams(
  mention: RichTextMentionIdentity
): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(mention.scope ?? {}).sort(
    ([left], [right]) => left.localeCompare(right)
  )) {
    const nextKey = key.trim();
    const nextValue = value.trim();
    if (!nextKey || !nextValue || isReservedMentionScopeKey(nextKey)) {
      continue;
    }
    params.set(nextKey, nextValue);
  }
  return params;
}

export function createRichTextMentionHref(
  mention: RichTextMentionIdentity
): string {
  const providerId = mention.providerId.trim();
  const entityId = mention.entityId.trim();
  const label = normalizeMentionLabel(mention.label);
  if (!providerId || !entityId || !label) {
    return "";
  }

  const params = createMentionQueryParams(mention);
  const queryString = params.toString();
  const pathname = `${encodeURIComponent(providerId)}/${encodeURIComponent(entityId).replace(/%3A/giu, ":")}`;
  return queryString
    ? `mention://${pathname}?${queryString}`
    : `mention://${pathname}`;
}

export function createRichTextMentionMarkdown(
  mention: RichTextMentionIdentity
): string {
  const label = normalizeMentionLabel(mention.label);
  const href = createRichTextMentionHref(mention);
  if (!label || !href) {
    return "";
  }
  return createRichTextMarkdownLink({ href, label: `@${label}` });
}

export function parseRichTextMentionHref(
  href: string,
  label?: string | null
): RichTextMentionRef | null {
  const trimmedHref = href.trim();
  if (!isRichTextMentionHref(trimmedHref)) {
    return null;
  }

  try {
    const parsed = new URL(trimmedHref);
    const providerId = decodeURIComponent(parsed.hostname).trim();
    const encodedEntityId = parsed.pathname.replace(/^\/+/, "");
    const entityId = decodeURIComponent(encodedEntityId).trim();
    const rawLabel = normalizeMentionLabel(label?.trim() ?? "");

    if (
      !providerId ||
      !encodedEntityId ||
      encodedEntityId.includes("/") ||
      !entityId
    ) {
      return null;
    }

    const nextLabel = rawLabel || entityId;

    const scopeEntries: Array<readonly [string, string]> = [];
    for (const [key, value] of parsed.searchParams.entries()) {
      const scopeKey = key.trim();
      const scopeValue = value.trim();
      if (!scopeKey || isReservedMentionScopeKey(scopeKey)) {
        return null;
      }
      if (scopeValue) {
        scopeEntries.push([scopeKey, scopeValue]);
      }
    }

    const mention: RichTextMentionRef = {
      trigger: "@",
      providerId,
      entityId,
      label: nextLabel
    };
    if (scopeEntries.length > 0) {
      mention.scope = Object.fromEntries(scopeEntries);
    }
    return mention;
  } catch {
    return null;
  }
}

export function normalizeRichTextLinkHref(
  pathOrHref: string,
  kind: "file" | "folder" = "file"
): string {
  return normalizeWorkspacePath(pathOrHref, kind);
}

export function createRichTextLinkMarkdown(input: RichTextLinkInput): string {
  const kind = input.kind === "folder" ? "folder" : "file";
  const href = normalizeRichTextLinkHref(input.path, kind);
  const displayName =
    input.name?.trim() ||
    workspacePathBasename(href) ||
    href ||
    input.path.trim();
  if (!href || !displayName) {
    return "";
  }
  return createRichTextMarkdownLink({ href, label: displayName });
}

export function createRichTextMarkdownLink(input: {
  href: string;
  label: string;
}): string {
  const href = input.href.trim();
  const label = input.label.trim();
  if (!href || !label) {
    return "";
  }
  return `[${escapeMarkdownLinkLabel(label)}](${escapeMarkdownLinkHref(href)})`;
}

function escapeMarkdownLinkLabel(value: string): string {
  return value.replace(/[\\[\]]/g, "\\$&");
}

function escapeMarkdownLinkHref(value: string): string {
  return value.replace(/[\\()]/g, "\\$&");
}

