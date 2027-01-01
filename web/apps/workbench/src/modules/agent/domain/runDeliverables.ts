import { findRichTextMarkdownLinks } from "@dokod/ui-rich-text/core";
import { parseDriveItemMention } from "../../drive/contract";
import { parseWebPreviewMention } from "./webPreviewMentions";

export type RunDeliverable =
  | {
      readonly kind: "drive-item";
      readonly key: string;
      readonly itemId: string;
      readonly name: string;
      readonly href: string;
    }
  | {
      readonly kind: "artifact";
      readonly key: string;
      readonly artifactId: string;
      readonly scopeId: string;
      readonly name: string;
      readonly mimeType?: string;
      readonly screenshotId?: string;
      readonly href: string;
    }
  | {
      readonly kind: "web-preview";
      readonly key: string;
      readonly url: string;
      readonly host: string;
      readonly title: string;
      readonly screenshotId?: string;
      readonly href: string;
    };

const MAX_ATTACHMENT_ID_BYTES = 128;
const attachmentIdUtf8Encoder = new TextEncoder();

/**
 * Validates an attachment ID before queueing into batch resolution so malformed
 * or oversized IDs fail locally without entering a shared batch request.
 */
export function isValidAttachmentId(id: string): boolean {
  if (!id) return false;
  if (attachmentIdUtf8Encoder.encode(id).byteLength > MAX_ATTACHMENT_ID_BYTES) return false;
  for (let i = 0; i < id.length; i += 1) {
    const code = id.charCodeAt(i);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) return false;
  }
  return true;
}

export function parseDokodArtifactMention(
  href: string,
): {
  artifactId: string;
  scopeId: string;
  mimeType?: string;
  screenshotId?: string;
  renderInline: boolean;
} | null {
  try {
    const url = new URL(href.trim());
    if (
      url.protocol !== "mention:" ||
      url.hostname !== "artifact" ||
      url.username ||
      url.password ||
      url.port ||
      url.hash
    ) {
      return null;
    }
    const artifactId = decodeURIComponent(url.pathname.slice(1));
    const scopeId = url.searchParams.get("scopeId");
    if (!isValidAttachmentId(artifactId) || /[\s/\\]/u.test(artifactId) || scopeId !== "dokod") {
      return null;
    }
    const rawScreenshot = url.searchParams.get("screenshot");
    const screenshotId =
      rawScreenshot && isValidAttachmentId(rawScreenshot) && !/[\s/\\]/u.test(rawScreenshot)
        ? rawScreenshot
        : undefined;
    return {
      artifactId,
      scopeId,
      mimeType: url.searchParams.get("mimeType") ?? undefined,
      screenshotId,
      renderInline: url.searchParams.get("render") === "inline",
    };
  } catch {
    return null;
  }
}

function cleanDeliverableLabel(rawLabel: string, fallback: string): string {
  const trimmed = rawLabel.trim();
  if (!trimmed) return fallback;
  return trimmed.startsWith("@") && trimmed.length > 1
    ? trimmed.slice(1).trim() || fallback
    : trimmed;
}

const SINGLE_BODY_DELIVERABLES_CACHE_LIMIT = 400;
const singleBodyDeliverablesCache = new Map<string, readonly RunDeliverable[]>();
const EMPTY_DELIVERABLES: readonly RunDeliverable[] = [];
const DELIVERABLE_MENTION_SCHEME_RE = /mention:/i;

function extractSingleBodyDeliverables(
  body: string,
  origin?: string,
  cache = true,
): readonly RunDeliverable[] {
  if (!body) return EMPTY_DELIVERABLES;
  // Fast path: all deliverable links are Markdown links `[...](...)`.
  if (!body.includes("](")) return EMPTY_DELIVERABLES;
  if (!body.includes("workbench/drive") && !DELIVERABLE_MENTION_SCHEME_RE.test(body)) {
    return EMPTY_DELIVERABLES;
  }
  const key = `${origin ?? ""}\0${body}`;
  const cached = singleBodyDeliverablesCache.get(key);
  if (cached) {
    singleBodyDeliverablesCache.delete(key);
    singleBodyDeliverablesCache.set(key, cached);
    return cached;
  }
  const seen = new Set<string>();
  const deliverables: RunDeliverable[] = [];
  for (const link of findRichTextMarkdownLinks(body, { skipCode: true })) {
    const driveRef = parseDriveItemMention(link.href, origin);
    if (driveRef) {
      const itemKey = `drive-item:${driveRef.id}`;
      if (!seen.has(itemKey)) {
        seen.add(itemKey);
        deliverables.push({
          kind: "drive-item",
          key: itemKey,
          itemId: driveRef.id,
          name: cleanDeliverableLabel(link.label, driveRef.id),
          href: link.href,
        });
      }
      continue;
    }
    const artifactRef = parseDokodArtifactMention(link.href);
    if (artifactRef) {
      const itemKey = `artifact:${artifactRef.artifactId}`;
      const existingIndex = deliverables.findIndex((item) => item.key === itemKey);
      const nextItem: Extract<RunDeliverable, { kind: "artifact" }> = {
        kind: "artifact",
        key: itemKey,
        artifactId: artifactRef.artifactId,
        scopeId: artifactRef.scopeId,
        name: cleanDeliverableLabel(link.label, artifactRef.artifactId),
        mimeType: artifactRef.mimeType,
        screenshotId: artifactRef.screenshotId,
        href: link.href,
      };
      if (existingIndex === -1) {
        seen.add(itemKey);
        deliverables.push(nextItem);
      } else {
        const existing = deliverables[existingIndex];
        if (existing?.kind === "artifact" && !existing.screenshotId && nextItem.screenshotId) {
          deliverables[existingIndex] = nextItem;
        }
      }
      continue;
    }
    const webPreviewRef = parseWebPreviewMention(link.href);
    if (webPreviewRef) {
      const itemKey = `web-preview:${webPreviewRef.url}`;
      const existingIndex = deliverables.findIndex((item) => item.key === itemKey);
      const nextItem: Extract<RunDeliverable, { kind: "web-preview" }> = {
        kind: "web-preview",
        key: itemKey,
        url: webPreviewRef.url,
        host: webPreviewRef.host,
        title: cleanDeliverableLabel(link.label, webPreviewRef.host),
        screenshotId: webPreviewRef.screenshotId,
        href: link.href,
      };
      if (existingIndex === -1) {
        seen.add(itemKey);
        deliverables.push(nextItem);
      } else {
        const existing = deliverables[existingIndex];
        if (existing?.kind === "web-preview" && !existing.screenshotId && nextItem.screenshotId) {
          deliverables[existingIndex] = nextItem;
        }
      }
    }
  }
  if (cache) {
    if (singleBodyDeliverablesCache.size >= SINGLE_BODY_DELIVERABLES_CACHE_LIMIT) {
      const oldest = singleBodyDeliverablesCache.keys().next();
      if (!oldest.done) singleBodyDeliverablesCache.delete(oldest.value);
    }
    singleBodyDeliverablesCache.set(key, deliverables);
  }
  return deliverables;
}

/**
 * Extracts Drive item and published dokod artifact links referenced in an
 * assistant Run's Markdown bodies, skipping code blocks and inline image/media
 * embeds (`![...]`), deduplicated in order of first appearance.
 */
export function extractRunDeliverables(
  bodies: readonly string[],
  origin?: string,
  options?: { readonly cache?: boolean },
): RunDeliverable[] {
  const cache = options?.cache !== false;
  if (bodies.length === 1) {
    return [...extractSingleBodyDeliverables(bodies[0] ?? "", origin, cache)];
  }
  const seen = new Set<string>();
  const deliverables: RunDeliverable[] = [];
  for (const body of bodies) {
    for (const item of extractSingleBodyDeliverables(body, origin, cache)) {
      if (item.kind === "web-preview") {
        const existingIndex = deliverables.findIndex((entry) => entry.key === item.key);
        if (existingIndex === -1) {
          seen.add(item.key);
          deliverables.push(item);
        } else {
          const existing = deliverables[existingIndex];
          if (existing?.kind === "web-preview" && !existing.screenshotId && item.screenshotId) {
            deliverables[existingIndex] = item;
          }
        }
      } else if (!seen.has(item.key)) {
        seen.add(item.key);
        deliverables.push(item);
      }
    }
  }
  return deliverables;
}
