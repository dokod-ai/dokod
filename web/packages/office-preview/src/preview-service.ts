import type { DocxRenderDocument } from "@dokod/office-render/docx";
import type { PptxRenderPresentation } from "@dokod/office-render/pptx";
import type { SpreadsheetRenderWorkbook } from "@dokod/office-render/xlsx";
import {
  adaptOoxmlDocxToRenderDocument,
  type OoxmlDocxDocument
} from "./adapter/docx";
import { adaptOoxmlPptxToRenderPresentation } from "./adapter/pptx";
import { adaptOoxmlXlsxToRenderWorkbook } from "./adapter/xlsx";
import {
  type OoxmlConvertOptions,
  type OoxmlConvertResult,
  OoxmlConvertService
} from "@dokod/ooxml-convert";

export type OoxmlDocumentKind = "docx" | "pptx" | "xlsx";

export interface OoxmlPreviewFileInput {
  bytes: ArrayBuffer;
  entries?: Record<string, Uint8Array>;
  extension?: string;
  mimeType?: string;
  name: string;
  sizeBytes?: number;
}

export interface OoxmlPreviewMetrics {
  binaryPartCount: number;
  durationMs: number;
  jsonSizeBytes: number;
  resourceUrlCount: number;
}

export interface OoxmlPreviewBase {
  documentKind: OoxmlDocumentKind;
  metrics: OoxmlPreviewMetrics;
  resourceSessionId: string;
}

export interface OoxmlDocxPreview extends OoxmlPreviewBase {
  documentKind: "docx";
  renderDocument: DocxRenderDocument;
}

export interface OoxmlPptxPreview extends OoxmlPreviewBase {
  documentKind: "pptx";
  renderPresentation: PptxRenderPresentation;
}

export interface OoxmlXlsxPreview extends OoxmlPreviewBase {
  documentKind: "xlsx";
  renderWorkbook: SpreadsheetRenderWorkbook;
}

export type OoxmlPreview =
  | OoxmlDocxPreview
  | OoxmlPptxPreview
  | OoxmlXlsxPreview;

export interface OoxmlTypedPreviewService<TPreview extends OoxmlPreview> {
  createPreview(file: OoxmlPreviewFileInput): Promise<TPreview>;
  disposePreview(resourceSessionId: string): void;
}

interface OoxmlPreviewResourceSession {
  id: string;
  objectUrls: Set<string>;
}

interface OoxmlPreviewConverter {
  convert(file: OoxmlPreviewFileInput): Promise<OoxmlConvertResult>;
}

export interface OoxmlPreviewServiceOptions extends OoxmlConvertOptions {
  converter?: OoxmlPreviewConverter;
}

function arrayBufferFromBytes(bytes: Uint8Array): ArrayBuffer {
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  const buffer = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buffer).set(bytes);
  return buffer;
}

function normalizePackagePath(path: string): string {
  return `/${path}`.replace(/\/+/gu, "/");
}

function createResourceSession(result: OoxmlConvertResult): {
  resolveResourceUrl(
    partPath: string,
    contentType?: string
  ): string | undefined;
  session: OoxmlPreviewResourceSession;
} {
  const urlsByPackagePath = new Map<string, string>();
  const session: OoxmlPreviewResourceSession = {
    id: `ooxml-${crypto.randomUUID()}`,
    objectUrls: new Set()
  };

  for (const part of result.binaryParts) {
    const blob = new Blob([arrayBufferFromBytes(part.bytes)], {
      type: part.contentType || "application/octet-stream"
    });
    const objectUrl = URL.createObjectURL(blob);
    session.objectUrls.add(objectUrl);
    urlsByPackagePath.set(normalizePackagePath(part.packagePath), objectUrl);
  }

  return {
    resolveResourceUrl: (partPath) =>
      urlsByPackagePath.get(normalizePackagePath(partPath)),
    session
  };
}

function isPreviewKind<TPreview extends OoxmlPreview>(
  preview: OoxmlPreview,
  documentKind: TPreview["documentKind"]
): preview is TPreview {
  return preview.documentKind === documentKind;
}

function createPreviewKindError(
  preview: OoxmlPreview,
  documentKind: OoxmlDocumentKind
): Error {
  return new Error(
    `OOXML preview expected ${documentKind} but converted ${preview.documentKind}`
  );
}

function throwPreviewKindError(
  preview: OoxmlPreview,
  documentKind: OoxmlDocumentKind
): never {
  throw createPreviewKindError(preview, documentKind);
}

export class OoxmlPreviewService {
  private readonly converter: OoxmlPreviewConverter;
  private readonly resourceSessions = new Map<
    string,
    OoxmlPreviewResourceSession
  >();

  constructor(options: OoxmlPreviewServiceOptions) {
    const { converter, ...convertOptions } = options;
    this.converter = converter ?? new OoxmlConvertService(convertOptions);
  }

  async createPreview(file: OoxmlPreviewFileInput): Promise<OoxmlPreview> {
    const startedAt = performance.now();
    const result = await this.converter.convert(file);
    const { resolveResourceUrl, session } = createResourceSession(result);
    this.resourceSessions.set(session.id, session);
    const metrics: OoxmlPreviewMetrics = {
      binaryPartCount: result.binaryParts.length,
      durationMs: Math.round(performance.now() - startedAt),
      jsonSizeBytes:
        result.jsonSizeBytes ?? (result.jsonText ? result.jsonText.length : 0),
      resourceUrlCount: session.objectUrls.size
    };

    try {
      switch (result.documentKind) {
        case "docx": {
          const sourceDocument = result.json as OoxmlDocxDocument;
          const renderDocument = adaptOoxmlDocxToRenderDocument(
            sourceDocument,
            { resolveResourceUrl }
          );
          return {
            documentKind: "docx",
            metrics,
            renderDocument,
            resourceSessionId: session.id
          };
        }
        case "pptx":
          return {
            documentKind: "pptx",
            metrics,
            renderPresentation: adaptOoxmlPptxToRenderPresentation(
              result.json,
              { resolveResourceUrl }
            ),
            resourceSessionId: session.id
          };
        case "xlsx": {
          const renderWorkbook = adaptOoxmlXlsxToRenderWorkbook(result.json, {
            resolveResourceUrl
          });
          return {
            documentKind: "xlsx",
            metrics,
            renderWorkbook,
            resourceSessionId: session.id
          };
        }
      }
    } catch (error) {
      this.disposePreview(session.id);
      throw error;
    }
  }

  async createPptxPreview(
    file: OoxmlPreviewFileInput
  ): Promise<OoxmlPptxPreview> {
    const preview = await this.createPreview(file);
    if (!isPreviewKind<OoxmlPptxPreview>(preview, "pptx")) {
      this.disposePreview(preview.resourceSessionId);
      throwPreviewKindError(preview, "pptx");
    }
    return preview;
  }

  disposePreview(resourceSessionId: string): void {
    const session = this.resourceSessions.get(resourceSessionId);
    if (!session) {
      return;
    }

    for (const objectUrl of session.objectUrls) {
      URL.revokeObjectURL(objectUrl);
    }
    this.resourceSessions.delete(resourceSessionId);
  }
}

export function createOoxmlPreviewService(
  options: OoxmlPreviewServiceOptions
): OoxmlPreviewService {
  return new OoxmlPreviewService(options);
}

export function createPptxPreviewService(
  options: OoxmlPreviewServiceOptions
): OoxmlTypedPreviewService<OoxmlPptxPreview> {
  const service = new OoxmlPreviewService(options);
  return {
    createPreview: (file) => service.createPptxPreview(file),
    disposePreview: (resourceSessionId) =>
      service.disposePreview(resourceSessionId)
  };
}
