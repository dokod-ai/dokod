import type { WebsiteCommentSelection, WebsiteCommentSource, WebsiteCommentViewport, WebsiteDOMContext } from "../domain/annotations";
import type { WebsiteAnnotationFrame } from "../contract";

interface WebsiteAnnotationCaptureSource {
  documentId: string;
  pagePath: string;
  layoutToken: string;
  selection: WebsiteCommentSelection;
  viewport: WebsiteCommentViewport;
}

export type WebsiteAnnotationCapture = WebsiteAnnotationCaptureSource & (
  | { type: "dom"; context: WebsiteDOMContext }
  | { type: "image"; blob: Blob; width: number; height: number }
);

export interface WebsiteAnnotationConnection {
  readonly documentId: string;
  readonly viewport: WebsiteCommentViewport;
  measure(signal: AbortSignal): Promise<WebsiteCommentViewport>;
  pick(point: { x: number; y: number }, signal: AbortSignal): Promise<WebsiteCommentSelection>;
  capture(selection: WebsiteCommentSelection, signal: AbortSignal): Promise<WebsiteAnnotationCapture>;
  validate(sources: readonly WebsiteCommentSource[], signal: AbortSignal): Promise<void>;
  release(layoutTokens: readonly string[]): void;
  dispose(): void;
}

export interface WebsiteAnnotationsPort {
  connect(input: WebsiteAnnotationFrame & { signal: AbortSignal; onInvalidate(reason: string): void; onViewport?(viewport: WebsiteCommentViewport): void }): Promise<WebsiteAnnotationConnection>;
}
