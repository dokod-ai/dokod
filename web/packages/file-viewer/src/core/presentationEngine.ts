import type { ReactNode } from "react";

/** Content drawing belongs to the engine; navigation belongs to FileViewer. */
export interface FileViewerPresentation {
  readonly metadata?: import("./contentEngine.ts").FileViewerMetadata;
  readonly pages: readonly {
    readonly id: string;
    readonly width: number;
    readonly height: number;
  }[];
  renderPage(index: number): ReactNode;
  dispose(): void;
}

export interface FileViewerPresentationEngine {
  open(input: {
    readonly buffer: ArrayBuffer;
    readonly fileName: string;
    readonly mimeType?: string;
    readonly signal: AbortSignal;
  }): Promise<FileViewerPresentation>;
}
