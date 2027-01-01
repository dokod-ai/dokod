import type { DrivePreviewSource as PreviewSource, DrivePreviewResourceReference as PreviewResourceReference } from "@dokod/sdk";
export type { PreviewSource, PreviewResourceReference };
export interface DrivePreviewPort {
  open(itemId: string, signal: AbortSignal): Promise<PreviewSource>;
  resource(
    itemId: string,
    reference: PreviewResourceReference,
    signal: AbortSignal,
  ): Promise<PreviewSource>;
  htmlEndpoint(signal: AbortSignal): Promise<string>;
  readText(url: string, signal: AbortSignal, maxBytes: number): Promise<string>;
  supports(name: string, mime: string): boolean | Promise<boolean>;
}
