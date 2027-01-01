import type { DOMContext } from "@dokod/webview-annotations/contract";
import { t } from "../../../i18n";

export type WebsiteDOMContext = DOMContext;

export const MAX_WEBSITE_COMMENTS = 32;
export const MAX_WEBSITE_COMMENT_LENGTH = 4000;

export class WebsiteAnnotationError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "WebsiteAnnotationError"; }
}

export interface WebsiteCommentRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface WebsiteCommentViewport {
  readonly width: number;
  readonly height: number;
  readonly scrollX: number;
  readonly scrollY: number;
  readonly devicePixelRatio: number;
}

export type WebsiteCommentSelection =
  | { readonly type: "element"; readonly elementId: string; readonly rect: WebsiteCommentRect }
  | { readonly type: "rectangle"; readonly rect: WebsiteCommentRect };

export interface WebsiteCommentSource {
  readonly threadId: string;
  readonly frameId: string;
  readonly documentId: string;
  readonly logicalUrl: string;
  readonly layoutToken: string;
  readonly viewport: WebsiteCommentViewport;
  readonly selection: WebsiteCommentSelection;
}

/** The saved HTML file an annotated page was rendered from; absent for an ordinary website. */
export type WebsiteArtifact =
  | { readonly kind: "attachment"; readonly id: string; readonly name: string; readonly mimeType: string }
  | { readonly kind: "drive-item"; readonly id: string; readonly name: string; readonly mimeType: string };

/** Every saved HTML file shares the workbench origin, so only its identity tells two apart. */
export function isSameWebsiteArtifact(
  a: Pick<WebsiteArtifact, "kind" | "id"> | null | undefined,
  b: Pick<WebsiteArtifact, "kind" | "id"> | null | undefined,
): boolean {
  return a?.kind === b?.kind && a?.id === b?.id;
}

/** Element comments own DOM context; rectangle comments reference a Thread-owned PNG. */
export interface WebsiteCommentDraft {
  readonly id: string;
  /** Stable 1..32 reference index matching inline mention payloads and screenshot filenames. */
  readonly number?: number;
  readonly comment: string;
  readonly source: WebsiteCommentSource;
  readonly artifact?: WebsiteArtifact;
  /** The address for reopening this in-memory draft. */
  readonly navigationUrl: string;
  readonly content:
    | { readonly type: "dom"; readonly context: WebsiteDOMContext }
    | { readonly type: "image"; readonly assetId: string; readonly width: number; readonly height: number };
  readonly validity: "valid" | "stale";
  readonly error: string;
}

export interface WebsiteCommentDraftHost {
  readonly threadId: string;
  canEdit(): boolean;
  list(): readonly WebsiteCommentDraft[];
  subscribe(listener: () => void): () => void;
  read(id: string): WebsiteCommentDraft | undefined;
  save(draft: WebsiteCommentDraft, snapshot?: Blob): boolean;
  addFiles(files: File[]): boolean;
  invalidate(frameId: string, reason: string, layoutTokens?: readonly string[]): void;
}

export function websiteCommentRect(start: { x: number; y: number }, end: { x: number; y: number }): WebsiteCommentRect {
  return { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) };
}

export function isWebsiteCommentRect(rect: WebsiteCommentRect): boolean {
  return [rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) && rect.x >= 0 && rect.y >= 0 && rect.width >= 2 && rect.height >= 2;
}

export function websiteCommentTextError(comment: string): string {
  return comment.length > MAX_WEBSITE_COMMENT_LENGTH
    ? t("workspaces.preview.annotations.errors.commentTooLong", { max: MAX_WEBSITE_COMMENT_LENGTH })
    : "";
}
