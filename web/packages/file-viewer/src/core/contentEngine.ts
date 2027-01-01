import type { ReactNode } from "react";

export interface FileViewerContent {
  readonly metadata?: FileViewerMetadata;
  readonly supportsSource?: boolean;
  render(input: {
    mode: "preview" | "source";
    variant?: "card" | "embedded" | "window";
    labels?: { readonly noSheets?: string };
  }): ReactNode;
  dispose(): void;
}

export interface FileViewerContentEngine {
  open(input: {
    buffer: ArrayBuffer;
    fileName: string;
    mimeType?: string;
    signal: AbortSignal;
  }): Promise<FileViewerContent>;
}

export interface FileViewerMetadata {
  kind:
    | "audio"
    | "docx"
    | "html"
    | "image"
    | "markdown"
    | "pdf"
    | "presentation"
    | "spreadsheet"
    | "text"
    | "unsupported"
    | "video";
  language?: string;
  pageCount?: number;
  width?: number;
  height?: number;
  durationSeconds?: number;
  mimeType?: string;
}
