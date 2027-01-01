import {
  isPreviewImageResource,
  type DriveViewerAttachmentResolver,
  type IDriveItemViewer,
} from "../../modules/drive/contract";
import { preloadDriveItemViewerDialog } from "../../modules/drive/presentation";
import { warmFileViewerForResource } from "../fileViewerCatalog";

const COMPOUND_EXTENSION_LABELS: ReadonlyArray<readonly [string, string]> = [
  [".tar.gz", "TAR.GZ"],
  [".tar.bz2", "TAR.BZ2"],
  [".tar.xz", "TAR.XZ"],
];

const EXTENSION_LABELS: Record<string, string> = {
  md: "Markdown",
  mdx: "Markdown",
  markdown: "Markdown",
  jpeg: "JPG",
  yml: "YAML",
  htm: "HTML",
  xhtml: "HTML",
  tgz: "TAR.GZ",
  numbers: "Numbers",
  pages: "Pages",
  keynote: "Keynote",
};

const MIME_LABELS: Record<string, string> = {
  "text/markdown": "Markdown",
  "text/x-markdown": "Markdown",
  "text/plain": "TXT",
  "text/javascript": "JS",
  "application/javascript": "JS",
  "application/typescript": "TS",
  "application/x-zip-compressed": "ZIP",
  "application/x-gzip": "GZ",
  "application/x-tar": "TAR",
  "application/x-7z-compressed": "7Z",
  "application/vnd.rar": "RAR",
  "application/x-rar-compressed": "RAR",
  "application/msword": "DOC",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "DOCX",
  "application/vnd.ms-excel": "XLS",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "XLSX",
  "application/vnd.ms-powerpoint": "PPT",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "PPTX",
  "image/jpeg": "JPG",
  "image/svg+xml": "SVG",
  "video/quicktime": "MOV",
  "audio/mpeg": "MP3",
  "audio/mp4": "M4A",
  "audio/x-wav": "WAV",
};

/** Resolves a concise, human-friendly file type label (never raw `application/vnd...`). */
export function resolveUserAttachmentTypeLabel(
  name: string,
  mimeType: string | undefined,
  fallback: string,
): string {
  const cleanName = name.trim().split(/[?#]/u, 1)[0] ?? "";
  const lowerName = cleanName.toLowerCase();
  for (const [suffix, label] of COMPOUND_EXTENSION_LABELS) {
    if (lowerName.endsWith(suffix) && lowerName.length > suffix.length) {
      return label;
    }
  }
  const dot = cleanName.lastIndexOf(".");
  if (dot > 0 && dot < cleanName.length - 1) {
    const ext = cleanName.slice(dot + 1).toLowerCase();
    const mapped = EXTENSION_LABELS[ext];
    if (mapped) return mapped;
    if (/^[a-z0-9]{1,6}$/i.test(ext)) {
      return ext.toUpperCase();
    }
  }
  const normalizedMime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (normalizedMime) {
    const mapped = MIME_LABELS[normalizedMime];
    if (mapped) return mapped;
    if (
      normalizedMime !== "application/octet-stream" &&
      normalizedMime !== "binary/octet-stream"
    ) {
      const slash = normalizedMime.indexOf("/");
      const subtype = slash >= 0 ? normalizedMime.slice(slash + 1) : "";
      if (/^[a-z0-9]{1,6}$/i.test(subtype)) {
        return subtype.toUpperCase();
      }
    }
  }
  return fallback;
}

export interface LocalAttachmentPreviewInput {
  readonly id: string;
  readonly name: string;
  readonly url?: string;
  readonly file?: File;
  readonly mimeType?: string;
  readonly sizeBytes?: string | number;
}

const LOCAL_FILE_URL_CACHE_LIMIT = 24;
const localFileUrlCache = new WeakMap<File, string>();
const localFileUrlRing: Array<{ file: File; url: string }> = [];

/** Lazily creates and caches a bounded `blob:` URL for a local browser `File`. */
export function resolveLocalFileObjectUrl(file: File): string {
  const existing = localFileUrlCache.get(file);
  if (existing) return existing;
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return "";
  }
  const url = URL.createObjectURL(file);
  localFileUrlCache.set(file, url);
  localFileUrlRing.push({ file, url });
  while (localFileUrlRing.length > LOCAL_FILE_URL_CACHE_LIMIT) {
    const evicted = localFileUrlRing.shift();
    if (!evicted) break;
    localFileUrlCache.delete(evicted.file);
    if (typeof URL.revokeObjectURL === "function") {
      URL.revokeObjectURL(evicted.url);
    }
  }
  return url;
}

/** Creates an in-memory attachment resolver backed by a local object/blob URL (and optional File bytes). */
export function createLocalAttachmentResolver(
  input: Omit<LocalAttachmentPreviewInput, "url"> & { readonly url: string },
): DriveViewerAttachmentResolver {
  const attachmentKey = `local:${input.id}`;
  const mimeType = input.mimeType || "";
  const file = input.file;
  const sizeBytes = input.sizeBytes ?? file?.size;
  return {
    store: {
      items: {
        [attachmentKey]: {
          name: input.name,
          mimeType,
          ...(sizeBytes !== undefined ? { sizeBytes } : {}),
        },
      },
    },
    peekContent: (id) =>
      id === attachmentKey
        ? {
            url: input.url,
            fileName: input.name,
            mimeType,
          }
        : null,
    resolveDownload: async () => ({
      url: input.url,
      fileName: input.name,
    }),
    resolveContent: async () => ({
      url: input.url,
      fileName: input.name,
      mimeType,
    }),
    ...(file
      ? {
          readBuffer: async (id, signal) => {
            signal.throwIfAborted();
            if (id !== attachmentKey) {
              throw new Error("Local attachment not found");
            }
            const buffer = await file.arrayBuffer();
            signal.throwIfAborted();
            return buffer;
          },
        }
      : {}),
  };
}

/** Preloads viewer dialog and file-viewer renderer chunks for a local file preview. */
export function preloadLocalAttachmentPreview(
  name: string,
  mimeType?: string,
): void {
  const isImage = isPreviewImageResource(name, mimeType);
  preloadDriveItemViewerDialog({ includeDocumentViewer: !isImage });
  if (!isImage) {
    warmFileViewerForResource(name, mimeType);
  }
}

/** Opens a local blob/object URL or browser File in the shared Drive preview lightbox. */
export function openLocalAttachmentPreview(
  driveViewer: IDriveItemViewer,
  input: LocalAttachmentPreviewInput,
): void {
  const url = input.file ? resolveLocalFileObjectUrl(input.file) : (input.url || "");
  if (!url) return;
  if (isPreviewImageResource(input.name, input.mimeType)) {
    driveViewer.openImageUrl({
      url,
      name: input.name,
    });
    return;
  }
  const attachmentKey = `local:${input.id}`;
  driveViewer.openAttachment({
    attachmentId: attachmentKey,
    name: input.name,
    mimeType: input.mimeType,
    initialUrl: url,
    canSaveToDrive: false,
    resolver: createLocalAttachmentResolver({
      id: input.id,
      name: input.name,
      url,
      file: input.file,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
    }),
  });
}
