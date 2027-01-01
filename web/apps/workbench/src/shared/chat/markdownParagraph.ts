import { createElement, type ComponentPropsWithoutRef } from "react";

interface MarkdownElement {
  readonly type?: string;
  readonly tagName?: string;
  readonly value?: string;
  readonly children?: readonly MarkdownElement[];
}

// Markdown image syntax also represents audio, video and attachments whose
// media type may only be known after loading. Both player states use blocks.
function containsMedia(node: MarkdownElement): boolean {
  return node.tagName === "img" || !!node.children?.some(containsMedia);
}

function isMeaningfulInlineNode(node: MarkdownElement): boolean {
  if (node.type === "element") return true;
  return node.type === "text" && typeof node.value === "string" && node.value.trim().length > 0;
}

/**
 * Marks paragraphs/list items whose first or last non-whitespace child is a link
 * (`<a>`, which renders all inline chat chips) so CSS edge-margin rules do not
 * mistake a lone chip flanked by text nodes for a leading or trailing chip.
 */
export function markdownInlineEdgeAttributes(node?: unknown): {
  readonly "data-leading-link"?: "true";
  readonly "data-trailing-link"?: "true";
} {
  const children = (node as MarkdownElement | undefined)?.children;
  if (!children?.length) return {};
  let first: MarkdownElement | undefined;
  let last: MarkdownElement | undefined;
  for (const child of children) {
    if (!isMeaningfulInlineNode(child)) continue;
    if (!first) first = child;
    last = child;
  }
  return {
    ...(first?.type === "element" && first.tagName === "a"
      ? { "data-leading-link": "true" as const }
      : null),
    ...(last?.type === "element" && last.tagName === "a"
      ? { "data-trailing-link": "true" as const }
      : null),
  };
}

const SECTION_LABEL_MAX_LENGTH = 20;

function nodeText(node: MarkdownElement): string {
  return node.value ?? node.children?.map(nodeText).join("") ?? "";
}

/** A paragraph that is only one short bold run, optionally ending in a colon. */
function isSectionLabel(node?: MarkdownElement): boolean {
  const [bold, colon, ...rest] = node?.children?.filter(isMeaningfulInlineNode) ?? [];
  if (bold?.tagName !== "strong" || rest.length > 0) return false;
  if (colon && !/^\s*[:：]\s*$/.test(colon.value ?? "")) return false;
  const length = [...nodeText(bold).trim()].length;
  return length > 0 && length <= SECTION_LABEL_MAX_LENGTH;
}

export function MarkdownParagraphBody({
  node,
  hasMedia = false,
  ...props
}: ComponentPropsWithoutRef<"p"> & { node?: unknown; hasMedia?: boolean }) {
  const edgeAttrs = {
    ...markdownInlineEdgeAttributes(node),
    ...(isSectionLabel(node as MarkdownElement | undefined) ? { "data-section-label": "true" } : null),
  };
  return hasMedia || (node && containsMedia(node as MarkdownElement))
    ? createElement("div", { ...edgeAttrs, ...props, role: "paragraph" })
    : createElement("p", { ...edgeAttrs, ...props });
}
