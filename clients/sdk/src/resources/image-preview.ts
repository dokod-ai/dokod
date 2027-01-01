import type { Schemas } from "../transport/http.generated.js";

export type ImageFormat = "original" | "webp" | "jpeg" | "png" | "avif";
export type ImageFitMode = "inside" | "cover" | "contain";

export interface ImagePreview {
  readonly url: string;
  readonly expiresAt: string;
  readonly format: ImageFormat;
  readonly width: number;
  readonly height: number;
  readonly fit: ImageFitMode;
  /** Only the top of a long portrait image, for cards that crop the rest away. */
  readonly top?: ImagePreview;
}

type RawImagePreview = Schemas["dokod.v1.ImagePreview"] | Record<string, unknown>;

function validPreviewURL(value: unknown): string | undefined {
  if (typeof value !== "string" || !value) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return undefined;
  }
  if (parsed.username || parsed.password) return undefined;
  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp =
    parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1");
  if (!isHttps && !isLoopbackHttp) return undefined;
  return parsed.href;
}

function normalizeFormat(value: unknown): ImageFormat {
  switch (value) {
    case "IMAGE_FORMAT_WEBP":
    case "webp":
      return "webp";
    case "IMAGE_FORMAT_JPEG":
    case "jpeg":
      return "jpeg";
    case "IMAGE_FORMAT_PNG":
    case "png":
      return "png";
    case "IMAGE_FORMAT_AVIF":
    case "avif":
      return "avif";
    case "IMAGE_FORMAT_ORIGINAL":
    case "original":
    default:
      return "original";
  }
}

function normalizeFit(value: unknown): ImageFitMode {
  switch (value) {
    case "IMAGE_FIT_MODE_COVER":
    case "cover":
      return "cover";
    case "IMAGE_FIT_MODE_CONTAIN":
    case "contain":
      return "contain";
    case "IMAGE_FIT_MODE_INSIDE":
    case "inside":
    default:
      return "inside";
  }
}

function nonNegativeInt(value: unknown): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

/**
 * Decodes an optional wire ImagePreview object. Malformed payloads or invalid
 * URLs are silently ignored (returning undefined) so preview failures never
 * block decoding or displaying the original object URL.
 */
export function decodeImagePreview(raw: unknown): ImagePreview | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const candidate = raw as RawImagePreview;
  const url = validPreviewURL(candidate.url);
  if (!url) return undefined;
  const top = decodeImagePreview(candidate.top);
  return {
    url,
    expiresAt: typeof candidate.expiresAt === "string" ? candidate.expiresAt : "",
    format: normalizeFormat(candidate.format),
    width: nonNegativeInt(candidate.width),
    height: nonNegativeInt(candidate.height),
    fit: normalizeFit(candidate.fit),
    ...(top ? { top } : {}),
  };
}
