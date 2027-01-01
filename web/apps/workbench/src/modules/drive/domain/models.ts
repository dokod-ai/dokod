import { formatLocaleDateTime, t } from "../../../i18n";
import { errorMessage } from "../../../shared/errors";

import { DokodClientError, DokodServerError, DriveLinkValidationError, type DokodErrorReason, type DriveSort } from "@dokod/sdk";
export type { DriveFile, DriveFolder, DriveItem, DriveLinkFile, DrivePage, DriveResourceFile, DriveSort, DriveSpace } from "@dokod/sdk";
export const defaultSort: DriveSort = { order: "name", direction: "asc" };
export class DriveViewError extends Error {
  constructor(readonly messageKey: string) {
    super(t(`drive.errors.codes.${messageKey}`));
  }
}

export function matchesDriveFailure(error: unknown, ...keys: string[]): error is DriveViewError | DokodServerError {
  if (error instanceof DriveViewError) return keys.includes(error.messageKey);
  return error instanceof DokodServerError && keys.includes(error.reason);
}

export function failure(error: unknown): string {
  if (error instanceof DriveViewError) return t(`drive.errors.codes.${error.messageKey}`);
  if (error instanceof DokodClientError) {
    if (error.kind === "INVALID_RESPONSE") return t("drive.errors.codes.INVALID_RESPONSE");
    if (error.kind === "NETWORK_UNCONFIRMED") return t("drive.errors.networkUnavailable");
    if (error.kind === "REQUEST_TIMEOUT") return t("common.requestErrors.requestTimeout");
    return t("drive.errors.actionFailed");
  }
  if (error instanceof DriveLinkValidationError) {
    const knownReasons = new Set(["too_long", "invalid_char", "scheme", "malformed", "userinfo"]);
    return knownReasons.has(error.detail)
      ? t(`drive.errors.url.${error.detail}`)
      : t("drive.errors.url.default");
  }
  if (error instanceof DokodServerError && error.reason === "DRIVE_URL_INVALID") {
    return t("drive.errors.url.default");
  }
  if (error instanceof DokodServerError) {
    const knownCodes: ReadonlySet<DokodErrorReason> = new Set([
      "UNAUTHENTICATED",
      "DRIVE_UNAVAILABLE",
      "DRIVE_BUSY",
      "ABORTED",
      "ALREADY_EXISTS",
      "UNAVAILABLE",
      "UNKNOWN",
      "DRIVE_CONTENT_SOURCE_TYPE_MISMATCH",
      "DRIVE_PREVIEW_SOURCE_CHANGED",
      "DRIVE_PREVIEW_REFERENCE_INVALID",
      "DRIVE_PREVIEW_RESOURCE_UNAVAILABLE",
      "DRIVE_STORAGE_UNAVAILABLE",
      "DRIVE_REQUEST_MALFORMED",
      "DRIVE_ITEM_NOT_FOUND",
      "DRIVE_ITEM_TRASHED",
      "DRIVE_NAME_CONFLICT",
      "DRIVE_PARENT_INVALID",
      "DRIVE_QUOTA_EXCEEDED",
      "DRIVE_FOLDER_COPY_UNSUPPORTED",
      "DRIVE_MOVE_CYCLE",
      "DRIVE_DEPTH_EXCEEDED",
      "DRIVE_NAME_INVALID",
      "DRIVE_UPLOAD_NOT_READY",
      "DRIVE_UPLOAD_FAILED",
      "RESOURCE_DELETED",
      "DRIVE_RESOURCE_IN_USE",
      "UPLOAD_CONSUMER_DENIED",
      "UPLOAD_IMAGE_SIGNATURE_MISMATCH",
    ]);
    return knownCodes.has(error.reason)
      ? t(`drive.errors.codes.${error.reason}`)
      : errorMessage(error, t("drive.errors.actionFailed"));
  }
  return errorMessage(error, t("drive.errors.actionFailed"));
}
export function isAborted(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}
export function dateLabel(value: string): string {
  if (!value) return "—";
  const time = new Date(value);
  return Number.isNaN(time.valueOf())
    ? "—"
    : formatLocaleDateTime(time, {
        month: "numeric",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
}
const utf8Encoder = new TextEncoder();

export const SEARCH_QUERY_MAX_BYTES = 255;

export function searchQueryTooLong(trimmed: string): boolean {
  return utf8Encoder.encode(trimmed.normalize("NFC")).length > SEARCH_QUERY_MAX_BYTES;
}

export const DRIVE_NAME_MAX_BYTES = 255;

export function validName(name: string): string {
  const normalized = name.normalize("NFC").trim();
  if (!normalized) return t("drive.validation.nameRequired");
  if (
    normalized === "." ||
    normalized === ".." ||
    /[/\u0000-\u001f\u007f]/u.test(normalized)
  )
    return t("drive.validation.nameInvalidChars");
  if (utf8Encoder.encode(normalized).length > DRIVE_NAME_MAX_BYTES)
    return t("drive.validation.nameTooLong", { max: DRIVE_NAME_MAX_BYTES });
  return "";
}

const DIRECT_IMAGE_EXTENSIONS = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg|ico)$/iu;
const JXL_EXTENSION = /\.jxl$/iu;
const NON_DIRECT_IMAGE_EXTENSIONS = /\.(?:heic|heif|tiff?)$/iu;

const DIRECT_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
  "image/avif",
  "image/avif-sequence",
  "image/apng",
  "image/bmp",
  "image/svg+xml",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

const NON_DIRECT_IMAGE_MIMES = new Set([
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
  "image/tiff",
  "image/tif",
  "image/x-tiff",
]);

const JXL_PROBE_DATA_URI =
  "data:image/jxl;base64,/woIEBAJCAQBACQASxiLFYILRAAA";
const JXL_PROBE_TIMEOUT_MS = 1500;

let nativeJxlSupported: boolean | null = null;
let nativeJxlSupportPromise: Promise<boolean> | null = null;

export function isJxlImageResource(name: string, mimeType?: string): boolean {
  const normalizedMime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (normalizedMime === "image/jxl") return true;
  if (normalizedMime && normalizedMime !== "application/octet-stream") {
    return false;
  }
  return JXL_EXTENSION.test(name.trim());
}

export function peekNativeJxlSupport(): boolean | null {
  return nativeJxlSupported;
}

export function detectNativeJxlSupport(): Promise<boolean> {
  if (nativeJxlSupported !== null) {
    return Promise.resolve(nativeJxlSupported);
  }
  if (nativeJxlSupportPromise) {
    return nativeJxlSupportPromise;
  }
  if (typeof Image === "undefined") {
    nativeJxlSupported = false;
    return Promise.resolve(false);
  }
  nativeJxlSupportPromise = new Promise<boolean>((resolve) => {
    let settled = false;
    const img = new Image();
    const finish = (supported: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      nativeJxlSupported = supported;
      resolve(supported);
    };
    const timer = setTimeout(() => finish(false), JXL_PROBE_TIMEOUT_MS);
    img.onload = () => finish(img.naturalWidth > 0 && img.naturalHeight > 0);
    img.onerror = () => finish(false);
    img.src = JXL_PROBE_DATA_URI;
  });
  return nativeJxlSupportPromise;
}

/** Test-only helper to reset or pin the cached JXL browser probe state. */
export function resetNativeJxlSupportForTest(value: boolean | null = null): void {
  nativeJxlSupported = value;
  nativeJxlSupportPromise = null;
}

/** Returns true for image formats rendered directly via ImageFilePreview. */
export function isPreviewImageResource(name: string, mimeType?: string): boolean {
  const trimmedName = name.trim();
  const normalizedMime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (isJxlImageResource(trimmedName, normalizedMime)) {
    return nativeJxlSupported === true;
  }
  if (normalizedMime) {
    if (DIRECT_IMAGE_MIMES.has(normalizedMime)) return true;
    if (
      NON_DIRECT_IMAGE_MIMES.has(normalizedMime) ||
      normalizedMime.includes("heic") ||
      normalizedMime.includes("heif") ||
      normalizedMime.includes("tiff")
    ) {
      return false;
    }
    if (normalizedMime === "image/*") {
      return !NON_DIRECT_IMAGE_EXTENSIONS.test(trimmedName);
    }
    if (normalizedMime.startsWith("image/")) {
      return (
        !NON_DIRECT_IMAGE_EXTENSIONS.test(trimmedName) &&
        DIRECT_IMAGE_EXTENSIONS.test(trimmedName)
      );
    }
  }
  return DIRECT_IMAGE_EXTENSIONS.test(trimmedName);
}

const PLAYABLE_VIDEO_EXTENSIONS = /\.(?:mp4|webm|mov|m4v|ogv|mpeg)$/iu;
const PLAYABLE_AUDIO_EXTENSIONS =
  /\.(?:mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)$/iu;
const MEDIA_FILE_EXTENSIONS =
  /\.(?:heic|heif|jxl|tiff?|avif|png|jpe?g|gif|webp|bmp|svg|ico|mp4|webm|mov|m4v|ogv|mpeg|mkv|avi|flv|wmv|mp3|wav|ogg|oga|m4a|aac|flac|opus|weba|wma|aiff?)$/iu;

/** Returns true when a file is an image, audio, or video media resource. */
export function isMediaResource(name: string, mimeType?: string): boolean {
  const normalizedMime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (
    normalizedMime.startsWith("image/") ||
    normalizedMime.startsWith("video/") ||
    normalizedMime.startsWith("audio/")
  ) {
    return true;
  }
  if (normalizedMime && normalizedMime !== "application/octet-stream") {
    return false;
  }
  const cleanName = name.split(/[?#]/u, 1)[0]?.trim() ?? "";
  return MEDIA_FILE_EXTENSIONS.test(cleanName);
}

/** Matches WorkspaceFileViewer's playable audio/video media rules so media streams via blob: URLs. */
export function isPlayableMediaResource(name: string, mimeType?: string): boolean {
  const normalizedMime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (normalizedMime.startsWith("video/")) {
    return true;
  }
  if (normalizedMime.startsWith("audio/")) {
    return normalizedMime !== "audio/midi" && normalizedMime !== "audio/x-midi";
  }
  if (!normalizedMime || normalizedMime === "application/octet-stream") {
    const cleanName = name.split(/[?#]/u, 1)[0]?.trim() ?? "";
    return (
      PLAYABLE_VIDEO_EXTENSIONS.test(cleanName) ||
      PLAYABLE_AUDIO_EXTENSIONS.test(cleanName)
    );
  }
  return false;
}
