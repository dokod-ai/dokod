import {
  isDarkAnnotationColor,
  type ArrowAnnotation,
  type ImageAnnotationItem,
  type PenAnnotation,
  type RectAnnotation,
  type TextAnnotation,
} from "./types";

const MAX_EXPORT_BYTES = 7.8 * 1024 * 1024;
const MAX_EXPORT_DIMENSION = 3200;
const ANNOTATION_FONT_STACK =
  '600 {size}px Inter, -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';

function strokeWidthFor(width: number, height: number): number {
  const shortEdge = Math.min(width, height);
  return Math.max(2.25, Math.min(shortEdge * 0.0048, 8));
}

export function textFontSizeFor(width: number, height: number): number {
  const shortEdge = Math.min(width, height);
  return Math.max(14, Math.min(Math.round(shortEdge * 0.032), 44));
}

function haloColorFor(hex: string): string {
  return isDarkAnnotationColor(hex) ? "rgba(255, 255, 255, 0.94)" : "rgba(18, 18, 20, 0.86)";
}

function hexToRgba(hex: string, alpha: number): string {
  const raw = hex.trim().replace(/^#/, "");
  if (raw.length !== 6) return `rgba(194, 77, 79, ${alpha})`;
  const r = Number.parseInt(raw.slice(0, 2), 16);
  const g = Number.parseInt(raw.slice(2, 4), 16);
  const b = Number.parseInt(raw.slice(4, 6), 16);
  if (![r, g, b].every(Number.isFinite)) return `rgba(194, 77, 79, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function drawPen(
  ctx: CanvasRenderingContext2D,
  item: PenAnnotation,
  width: number,
  height: number,
  strokeWidth: number,
): void {
  if (item.points.length === 0) return;
  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = item.color;
  ctx.fillStyle = item.color;
  ctx.lineWidth = strokeWidth;

  if (item.points.length === 1) {
    const pt = item.points[0]!;
    ctx.beginPath();
    ctx.arc(pt.x * width, pt.y * height, strokeWidth * 0.55, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  ctx.beginPath();
  const first = item.points[0]!;
  ctx.moveTo(first.x * width, first.y * height);
  for (let i = 1; i < item.points.length - 1; i += 1) {
    const curr = item.points[i]!;
    const next = item.points[i + 1]!;
    const cx = curr.x * width;
    const cy = curr.y * height;
    const mx = ((curr.x + next.x) / 2) * width;
    const my = ((curr.y + next.y) / 2) * height;
    ctx.quadraticCurveTo(cx, cy, mx, my);
  }
  const last = item.points[item.points.length - 1]!;
  ctx.lineTo(last.x * width, last.y * height);
  ctx.stroke();
  ctx.restore();
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  item: ArrowAnnotation,
  width: number,
  height: number,
  strokeWidth: number,
): void {
  const x1 = item.start.x * width;
  const y1 = item.start.y * height;
  const x2 = item.end.x * width;
  const y2 = item.end.y * height;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const length = Math.hypot(dx, dy);
  if (length < 1) return;

  const angle = Math.atan2(dy, dx);
  const headLength = Math.min(Math.max(strokeWidth * 4.4, 12), Math.max(length * 0.45, 10));
  const headAngle = Math.PI / 6.2;
  const shaftEndX = x2 - Math.cos(angle) * (headLength * 0.72);
  const shaftEndY = y2 - Math.sin(angle) * (headLength * 0.72);

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = item.color;
  ctx.fillStyle = item.color;
  ctx.lineWidth = strokeWidth;

  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(shaftEndX, shaftEndY);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(
    x2 - headLength * Math.cos(angle - headAngle),
    y2 - headLength * Math.sin(angle - headAngle),
  );
  ctx.lineTo(
    x2 - headLength * Math.cos(angle + headAngle),
    y2 - headLength * Math.sin(angle + headAngle),
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawRect(
  ctx: CanvasRenderingContext2D,
  item: RectAnnotation,
  width: number,
  height: number,
  strokeWidth: number,
): void {
  const x = Math.min(item.start.x, item.end.x) * width;
  const y = Math.min(item.start.y, item.end.y) * height;
  const w = Math.abs(item.end.x - item.start.x) * width;
  const h = Math.abs(item.end.y - item.start.y) * height;
  if (w < 1 || h < 1) return;

  const radius = Math.min(Math.max(strokeWidth * 1.35, 3), w / 4, h / 4);

  ctx.save();
  ctx.strokeStyle = item.color;
  ctx.fillStyle = hexToRgba(item.color, 0.08);
  ctx.lineWidth = strokeWidth;
  ctx.lineJoin = "round";

  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(x, y, w, h, radius);
  } else {
    ctx.rect(x, y, w, h);
  }
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawText(
  ctx: CanvasRenderingContext2D,
  item: TextAnnotation,
  width: number,
  height: number,
): void {
  const lines = item.text.split(/\r?\n/u);
  if (!lines.some((line) => line.trim().length > 0)) return;

  const fontSize = textFontSizeFor(width, height);
  const lineHeight = fontSize * 1.28;
  const x = item.position.x * width;
  const y = item.position.y * height;

  ctx.save();
  ctx.font = ANNOTATION_FONT_STACK.replace("{size}", String(fontSize));
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.lineJoin = "round";
  ctx.miterLimit = 2;
  ctx.lineWidth = Math.max(3, fontSize * 0.22);
  ctx.strokeStyle = haloColorFor(item.color);
  ctx.fillStyle = item.color;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (!line) continue;
    const ly = y + i * lineHeight;
    ctx.strokeText(line, x, ly);
    ctx.fillText(line, x, ly);
  }
  ctx.restore();
}

export function renderImageAnnotations(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  items: readonly ImageAnnotationItem[],
  draft?: ImageAnnotationItem | null,
): void {
  if (width <= 0 || height <= 0) return;
  const strokeWidth = strokeWidthFor(width, height);
  const all = draft ? [...items, draft] : items;
  for (const item of all) {
    switch (item.kind) {
      case "pen":
        drawPen(ctx, item, width, height, strokeWidth);
        break;
      case "arrow":
        drawArrow(ctx, item, width, height, strokeWidth);
        break;
      case "rect":
        drawRect(ctx, item, width, height, strokeWidth);
        break;
      case "text":
        drawText(ctx, item, width, height);
        break;
    }
  }
}

export function buildAnnotatedFileName(originalName: string): string {
  const trimmed = originalName.trim().split(/[\\/]/u).at(-1) ?? "";
  const cleaned = trimmed
    .replace(/[<>:"|?*]/gu, "_")
    .replace(/\.[^./\s]+$/u, "")
    .trim();
  const base = cleaned || "image";
  if (base.toLowerCase().endsWith("-annotated")) {
    return `${base}.png`;
  }
  return `${base}-annotated.png`;
}

export interface DecodedImageSource {
  /** Where the pixels came from, when they were fetched. */
  readonly url?: string;
  readonly drawable: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  readonly cleanup: () => void;
}

export interface AcquiredImageSource {
  readonly source: DecodedImageSource;
  readonly release: () => void;
}

export interface PrewarmedImageSourceHandle {
  /** Returns immediately if background prewarm already succeeded and is active; otherwise null. */
  acquireReady(): AcquiredImageSource | null;
  /** Awaits the in-flight prewarm (if any) and retains the decoded source until release() is called. */
  acquire(): Promise<AcquiredImageSource | null>;
  /** Aborts any in-flight fetch and cleans up cached decoded resources once no active consumer remains. */
  dispose(): void;
}

class CanvasContextUnavailableError extends Error {
  constructor() {
    super("2D canvas context unavailable");
    this.name = "CanvasContextUnavailableError";
  }
}

function createAbortError(): Error {
  if (typeof DOMException === "function") {
    return new DOMException("Aborted", "AbortError");
  }
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

function resolveBaseOrigin(baseOrigin?: string): string | null {
  if (typeof baseOrigin === "string") {
    const trimmed = baseOrigin.trim();
    if (trimmed && trimmed !== "null") {
      try {
        return new URL(trimmed).origin;
      } catch {
        return null;
      }
    }
  }
  if (
    typeof globalThis.location === "object" &&
    globalThis.location !== null &&
    typeof globalThis.location.origin === "string" &&
    globalThis.location.origin !== "null" &&
    globalThis.location.origin.length > 0
  ) {
    return globalThis.location.origin;
  }
  return null;
}

export function isCrossOriginImageUrl(url: string, baseOrigin?: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("blob:") || lower.startsWith("data:")) {
    return false;
  }
  const origin = resolveBaseOrigin(baseOrigin);
  try {
    const parsed = origin ? new URL(trimmed, origin) : new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    if (!origin) {
      return true;
    }
    return parsed.origin !== origin;
  } catch {
    return false;
  }
}

function normalizeImageUrls(imageUrl: string, fallbackImageUrl?: string): string[] {
  const result: string[] = [];
  for (const rawUrl of [imageUrl, fallbackImageUrl ?? ""]) {
    const url = rawUrl.trim();
    if (url && !result.includes(url)) {
      result.push(url);
    }
  }
  return result;
}

async function decodeBlobToImageSource(
  blob: Blob,
  signal?: AbortSignal,
): Promise<DecodedImageSource> {
  if (signal?.aborted) {
    throw createAbortError();
  }
  if (typeof createImageBitmap === "function") {
    const bitmap = await createImageBitmap(blob);
    if (signal?.aborted) {
      bitmap.close();
      throw createAbortError();
    }
    return {
      drawable: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => bitmap.close(),
    };
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      const onAbort = () => {
        el.onload = null;
        el.onerror = null;
        el.src = "";
        reject(createAbortError());
      };
      if (signal?.aborted) {
        onAbort();
        return;
      }
      signal?.addEventListener("abort", onAbort, { once: true });
      el.onload = () => {
        signal?.removeEventListener("abort", onAbort);
        resolve(el);
      };
      el.onerror = () => {
        signal?.removeEventListener("abort", onAbort);
        reject(new Error("Image decode failed"));
      };
      el.src = objectUrl;
    });
    if (signal?.aborted) {
      URL.revokeObjectURL(objectUrl);
      throw createAbortError();
    }
    return {
      drawable: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (error) {
    URL.revokeObjectURL(objectUrl);
    throw error;
  }
}

/** The page CSP lets an <img> load blob: and data: URLs but blocks fetching them. */
async function decodePageUrlToImageSource(url: string): Promise<DecodedImageSource> {
  const image = new Image();
  image.src = url;
  await image.decode();
  return {
    drawable: image,
    width: image.naturalWidth,
    height: image.naturalHeight,
    cleanup: () => {},
  };
}

async function fetchDecodedImageSource(
  urls: readonly string[],
  options?: {
    readonly signal?: AbortSignal;
    readonly baseOrigin?: string;
  },
): Promise<DecodedImageSource | null> {
  const signal = options?.signal;
  for (const url of urls) {
    if (signal?.aborted) {
      return null;
    }
    try {
      if (url.startsWith("blob:") || url.startsWith("data:")) {
        const source = await decodePageUrlToImageSource(url);
        return signal?.aborted ? null : { ...source, url };
      }
      const crossOrigin = isCrossOriginImageUrl(url, options?.baseOrigin);
      const response = await fetch(url, {
        mode: "cors",
        credentials: crossOrigin ? "omit" : "same-origin",
        ...(signal ? { signal } : {}),
      });
      if (signal?.aborted) {
        return null;
      }
      if (!response.ok) continue;
      const blob = await response.blob();
      if (signal?.aborted) {
        return null;
      }
      return { ...(await decodeBlobToImageSource(blob, signal)), url };
    } catch {
      if (signal?.aborted) {
        return null;
      }
      // Try next URL.
    }
  }
  return null;
}

/**
 * Silently pre-fetches and decodes cross-origin image URLs while the user is annotating,
 * so clicking "Add to chat" avoids any network wait. Returns null for same-origin/local URLs
 * where the rendered <img> can be reused directly without network I/O.
 */
export function prewarmAnnotatedImageSource(input: {
  readonly imageUrl: string;
  readonly fallbackImageUrl?: string;
  readonly baseOrigin?: string;
}): PrewarmedImageSourceHandle | null {
  const urls = normalizeImageUrls(input.imageUrl, input.fallbackImageUrl);
  if (!urls.some((url) => isCrossOriginImageUrl(url, input.baseOrigin))) {
    return null;
  }

  const controller = new AbortController();
  let disposed = false;
  let activeUsers = 0;
  let settled = false;
  let resolvedSource: DecodedImageSource | null = null;

  const cleanupIfUnused = () => {
    if (disposed && activeUsers === 0 && resolvedSource) {
      const source = resolvedSource;
      resolvedSource = null;
      source.cleanup();
    }
  };

  const retain = (): AcquiredImageSource | null => {
    if (disposed || !resolvedSource) return null;
    const source = resolvedSource;
    activeUsers += 1;
    let released = false;
    return {
      source,
      release: () => {
        if (released) return;
        released = true;
        activeUsers = Math.max(0, activeUsers - 1);
        cleanupIfUnused();
      },
    };
  };

  const pending: Promise<DecodedImageSource | null> = fetchDecodedImageSource(urls, {
    signal: controller.signal,
    baseOrigin: input.baseOrigin,
  })
    .then((source) => {
      settled = true;
      if (disposed || controller.signal.aborted) {
        source?.cleanup();
        return null;
      }
      resolvedSource = source;
      return source;
    })
    .catch(() => {
      settled = true;
      return null;
    });

  return {
    acquireReady(): AcquiredImageSource | null {
      return retain();
    },
    async acquire(): Promise<AcquiredImageSource | null> {
      if (disposed) return null;
      if (!settled) {
        await pending;
      }
      return retain();
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      controller.abort();
      cleanupIfUnused();
    },
  };
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error("Canvas PNG encoding failed"));
        }
      }, "image/png");
    } catch (error) {
      reject(error instanceof Error ? error : new Error("Canvas export blocked"));
    }
  });
}

async function encodeAnnotatedImageFile(
  source: DecodedImageSource,
  fileName: string,
  items: readonly ImageAnnotationItem[],
  original = false,
): Promise<File> {
  const naturalW = Math.max(1, source.width);
  const naturalH = Math.max(1, source.height);
  const initialScale = original ? 1 : Math.min(1, MAX_EXPORT_DIMENSION / Math.max(naturalW, naturalH));

  let scale = initialScale;
  let blob: Blob | null = null;

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const targetW = Math.max(1, Math.round(naturalW * scale));
    const targetH = Math.max(1, Math.round(naturalH * scale));
    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new CanvasContextUnavailableError();
    }
    ctx.drawImage(source.drawable, 0, 0, targetW, targetH);
    renderImageAnnotations(ctx, targetW, targetH, items);
    const candidate = await canvasToPngBlob(canvas);
    blob = candidate;
    if (original || candidate.size <= MAX_EXPORT_BYTES) {
      break;
    }
    scale *= 0.72;
  }

  if (!blob) {
    throw new Error("Failed to create annotated PNG");
  }

  return new File([blob], buildAnnotatedFileName(fileName), {
    type: "image/png",
    lastModified: Date.now(),
  });
}

/** Flattens the annotations onto the image at `imageUrl` in its full resolution, for a file the user keeps. */
export async function exportAnnotatedOriginalPng(input: {
  readonly imageUrl: string;
  readonly prewarmedSource?: PrewarmedImageSourceHandle | null;
  readonly fileName: string;
  readonly items: readonly ImageAnnotationItem[];
}): Promise<File> {
  const url = input.imageUrl.trim();
  const prewarmed = (await input.prewarmedSource?.acquire()) ?? null;
  try {
    // The prewarmed pixels may be those of a smaller fallback image.
    if (prewarmed?.source.url === url) {
      return await encodeAnnotatedImageFile(prewarmed.source, input.fileName, input.items, true);
    }
  } finally {
    prewarmed?.release();
  }
  const fetched = await fetchDecodedImageSource([url]);
  if (!fetched) throw new Error("Unable to load source image for annotation export");
  try {
    return await encodeAnnotatedImageFile(fetched, input.fileName, input.items, true);
  } finally {
    fetched.cleanup();
  }
}

function shouldFallbackFromElementError(error: unknown): boolean {
  return !(error instanceof CanvasContextUnavailableError);
}

/**
 * Flattens the base image and all annotations into a crisp PNG File.
 * Prefers an already-decoded cross-origin prewarm or the rendered <img> directly
 * (zero network I/O), falling back to CORS fetch only on tainted-canvas or missing-element errors.
 * Automatically scales down very large captures if needed so the exported PNG
 * stays within the Workbench 8 MB image attachment limit.
 */
export async function exportAnnotatedImagePng(input: {
  readonly imageUrl: string;
  readonly fallbackImageUrl?: string;
  readonly imageElement?: HTMLImageElement | null;
  readonly prewarmedSource?: PrewarmedImageSourceHandle | null;
  readonly baseOrigin?: string;
  readonly fileName: string;
  readonly items: readonly ImageAnnotationItem[];
}): Promise<File> {
  const urls = normalizeImageUrls(input.imageUrl, input.fallbackImageUrl);

  const readyPrewarmed = input.prewarmedSource?.acquireReady() ?? null;
  if (readyPrewarmed) {
    try {
      return await encodeAnnotatedImageFile(readyPrewarmed.source, input.fileName, input.items);
    } finally {
      readyPrewarmed.release();
    }
  }

  const element = input.imageElement;
  let elementError: unknown = null;
  if (element && element.complete && element.naturalWidth > 0 && element.naturalHeight > 0) {
    const elementSource: DecodedImageSource = {
      drawable: element,
      width: element.naturalWidth,
      height: element.naturalHeight,
      cleanup: () => {},
    };
    try {
      return await encodeAnnotatedImageFile(elementSource, input.fileName, input.items);
    } catch (error) {
      elementError = error;
      if (!shouldFallbackFromElementError(error) || (!input.prewarmedSource && urls.length === 0)) {
        throw error;
      }
    }
  }

  const awaitedPrewarmed = (await input.prewarmedSource?.acquire()) ?? null;
  if (awaitedPrewarmed) {
    try {
      return await encodeAnnotatedImageFile(awaitedPrewarmed.source, input.fileName, input.items);
    } finally {
      awaitedPrewarmed.release();
    }
  }

  if (urls.length > 0) {
    const fetched = await fetchDecodedImageSource(urls, { baseOrigin: input.baseOrigin });
    if (fetched) {
      try {
        return await encodeAnnotatedImageFile(fetched, input.fileName, input.items);
      } finally {
        fetched.cleanup();
      }
    }
  }

  if (elementError instanceof Error) {
    throw elementError;
  }
  throw new Error("Unable to load source image for annotation export");
}
