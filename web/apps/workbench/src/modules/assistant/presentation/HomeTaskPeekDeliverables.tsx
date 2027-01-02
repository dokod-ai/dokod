import { HOVER_OPEN_DELAY_MS } from "@dokod/ui-system/hover-timing";
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { RollingNumber, RollingText } from "@dokod/ui-system/components/rolling-number";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { playUiSound } from "@dokod/ui-system/sound";
import { bootstrapArtifactIconUrls } from "@dokod/ui-system/icons/icon-assets";
import {
  ArrowUpRightIcon,
  FolderIcon,
  ImageFileIcon,
  OpenLinkLinedIcon,
  WebIcon,
} from "@dokod/ui-system/icons/system-icons";
import type { HistoricalAttachmentService } from "../../agent/contract";
import {
  IDriveItemSummaryCatalog,
  IDriveItemViewer,
  isPreviewImageResource,
  resolveDriveFileIconKey,
  type DriveItem,
  type DriveSidebarPreviewResult,
} from "../../drive/contract";
import { preloadDriveItemViewerDialog, useDriveSave } from "../../drive/presentation";
import { t, useDokodI18n } from "../../../i18n";
import { evictDecodedImage, preloadChatImageUrl } from "../../../shared/chat/imagePreloadCache";
import { useLightboxOriginalPreload } from "../../../shared/chat/lightboxOriginalPreload";
import {
  peekCachedFileContent,
  prefetchFileContent,
  resourceContentCacheKey,
} from "../../../shared/fileContentPreloadCache";
import { warmFileViewerForResource } from "../../../shared/fileViewerCatalog";
import { FloatingHoverPopover } from "../../../shared/FloatingHoverPopover";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import {
  isVideoDeliverableMeta,
  type HomeTaskDeliverable,
} from "../domain/homeTaskPeek";
import { isLongDeliverableImage, preloadDeliverableImage } from "./deliverableImagePreload";

const MAX_VISIBLE_DELIVERABLES = 4;
const HOVER_CLOSE_DELAY_MS = 140;
const MAX_EXCERPT_CACHE = 40;
const MAX_EXCERPT_BYTES = 48_000;
const MAX_EXCERPT_LINES = 10;
const MAX_EXCERPT_CHARS = 440;
const MAX_VIDEO_FRAME_CACHE = 40;
const VIDEO_FRAME_EXTRACT_TIMEOUT_MS = 8_000;
const VIDEO_THUMB_MAX_WIDTH = 320;

const TEXT_PREVIEW_EXT_RE =
  /\.(md|mdx|markdown|txt|log|json|ya?ml|toml|xml|csv|tsv|html?|css|scss|js|jsx|ts|tsx|py|go|rs|java|c|cpp|h|sh|sql)$/iu;

const CODE_PREVIEW_EXT_RE =
  /\.(json|ya?ml|toml|xml|css|scss|js|jsx|ts|tsx|py|go|rs|java|c|cpp|h|sh|sql|log)$/iu;

const HTML_EXT_RE = /\.html?$/iu;

const excerptCache = new Map<string, string>();

type VideoFrameResult =
  | { readonly status: "ready"; readonly dataUrl: string; readonly durationSec?: number }
  | { readonly status: "failed" };

const videoFrameCache = new Map<string, VideoFrameResult>();
const inFlightVideoExtractions = new Map<string, Promise<VideoFrameResult>>();

function setBoundedExcerpt(key: string, value: string): void {
  if (excerptCache.has(key)) excerptCache.delete(key);
  excerptCache.set(key, value);
  if (excerptCache.size > MAX_EXCERPT_CACHE) {
    const oldest = excerptCache.keys().next();
    if (!oldest.done) excerptCache.delete(oldest.value);
  }
}

function getBoundedVideoFrame(key: string): VideoFrameResult | undefined {
  const hit = videoFrameCache.get(key);
  if (!hit) return undefined;
  videoFrameCache.delete(key);
  videoFrameCache.set(key, hit);
  return hit;
}

function setBoundedVideoFrame(key: string, value: VideoFrameResult): void {
  if (videoFrameCache.has(key)) videoFrameCache.delete(key);
  videoFrameCache.set(key, value);
  if (videoFrameCache.size > MAX_VIDEO_FRAME_CACHE) {
    const oldest = videoFrameCache.keys().next();
    if (!oldest.done) videoFrameCache.delete(oldest.value);
  }
}

function formatVideoDuration(seconds: number | undefined): string {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return "";
  const total = Math.max(1, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  const pad2 = (n: number) => (n < 10 ? `0${n}` : String(n));
  if (hours > 0) return `${hours}:${pad2(minutes)}:${pad2(secs)}`;
  return `${minutes}:${pad2(secs)}`;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isFrameMostlyBlank(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
): boolean {
  try {
    const sample = ctx.getImageData(0, 0, width, height).data;
    const totalPixels = width * height;
    if (totalPixels === 0) return true;
    const stride = Math.max(1, Math.floor(totalPixels / 120));
    let nonDarkCount = 0;
    let sampled = 0;
    for (let i = 0; i < totalPixels; i += stride) {
      const idx = i * 4;
      const r = sample[idx] ?? 0;
      const g = sample[idx + 1] ?? 0;
      const b = sample[idx + 2] ?? 0;
      const a = sample[idx + 3] ?? 0;
      sampled += 1;
      if (a > 16 && (r > 14 || g > 14 || b > 14)) {
        nonDarkCount += 1;
      }
    }
    return sampled > 0 && nonDarkCount / sampled < 0.04;
  } catch {
    return false;
  }
}

function extractVideoPosterFrame(url: string): Promise<VideoFrameResult> {
  const cached = getBoundedVideoFrame(url);
  if (cached) return Promise.resolve(cached);

  const pending = inFlightVideoExtractions.get(url);
  if (pending) return pending;

  const task = new Promise<VideoFrameResult>((resolve) => {
    if (typeof document === "undefined") {
      resolve({ status: "failed" });
      return;
    }

    const video = document.createElement("video");
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.crossOrigin = "anonymous";

    let settled = false;
    let seekAttempted = false;
    let playNudgeAttempted = false;
    let durationSec: number | undefined;
    let timeoutId: number | null = null;
    let nudgeTimerId: number | null = null;

    const cleanup = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
      if (nudgeTimerId !== null) {
        window.clearTimeout(nudgeTimerId);
        nudgeTimerId = null;
      }
      video.removeEventListener("loadedmetadata", handleLoadedMetadata);
      video.removeEventListener("loadeddata", handleFrameReady);
      video.removeEventListener("canplay", handleFrameReady);
      video.removeEventListener("seeked", handleFrameReady);
      video.removeEventListener("timeupdate", handleTimeUpdate);
      video.removeEventListener("error", handleError);
      try {
        video.pause();
        video.removeAttribute("src");
        video.load();
      } catch {
        // Ignore teardown errors on detached media elements.
      }
    };

    const finish = (result: VideoFrameResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      setBoundedVideoFrame(url, result);
      resolve(result);
    };

    const drawCurrentFrame = (): { dataUrl: string; blank: boolean } | null => {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh) return null;
      const scale = vw > VIDEO_THUMB_MAX_WIDTH ? VIDEO_THUMB_MAX_WIDTH / vw : 1;
      const cw = Math.max(1, Math.round(vw * scale));
      const ch = Math.max(1, Math.round(vh * scale));
      try {
        const canvas = document.createElement("canvas");
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return null;
        ctx.drawImage(video, 0, 0, cw, ch);
        const blank = isFrameMostlyBlank(ctx, cw, ch);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
        if (!dataUrl || !dataUrl.startsWith("data:image/")) return null;
        return { dataUrl, blank };
      } catch {
        return null;
      }
    };

    const resolveDuration = (): number | undefined =>
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : durationSec;

    const captureFrame = (allowNudge: boolean) => {
      if (settled) return;
      const drawn = drawCurrentFrame();
      if (!drawn) {
        finish({ status: "failed" });
        return;
      }
      if (drawn.blank && allowNudge && !playNudgeAttempted) {
        playNudgeAttempted = true;
        // Detached <video preload="metadata"> in Chromium may yield an unrasterized
        // blank frame right after loadeddata/seeked; a brief muted decode nudge
        // populates the compositor frame buffer before pausing and releasing.
        const playPromise = video.play();
        if (playPromise && typeof playPromise.catch === "function") {
          void playPromise.catch(() => {
            finish({ status: "ready", dataUrl: drawn.dataUrl, durationSec: resolveDuration() });
          });
        }
        const vfc = (
          video as HTMLVideoElement & {
            requestVideoFrameCallback?: (cb: () => void) => number;
          }
        ).requestVideoFrameCallback;
        if (typeof vfc === "function") {
          vfc.call(video, () => {
            if (settled) return;
            video.pause();
            captureFrame(false);
          });
        }
        nudgeTimerId = window.setTimeout(() => {
          if (settled) return;
          video.pause();
          captureFrame(false);
        }, 420);
        return;
      }
      finish({ status: "ready", dataUrl: drawn.dataUrl, durationSec: resolveDuration() });
    };

    const handleError = () => {
      finish({ status: "failed" });
    };

    const handleLoadedMetadata = () => {
      if (settled) return;
      if (Number.isFinite(video.duration) && video.duration > 0) {
        durationSec = video.duration;
      }
      const targetTime =
        durationSec !== undefined ? Math.min(0.5, durationSec * 0.25) : 0;
      const canSeek =
        targetTime > 0.02 &&
        (video.seekable.length === 0 ||
          video.seekable.end(video.seekable.length - 1) >= targetTime);
      if (canSeek && !seekAttempted) {
        seekAttempted = true;
        try {
          video.currentTime = targetTime;
          return;
        } catch {
          // Fall through to capture initial frame if seeking is unsupported.
        }
      }
      if (video.readyState >= 2) {
        captureFrame(true);
      }
    };

    const handleFrameReady = () => {
      if (settled || playNudgeAttempted) return;
      if (seekAttempted && video.currentTime === 0 && durationSec && durationSec > 0.1) {
        return;
      }
      if (video.readyState >= 2) {
        captureFrame(true);
      }
    };

    const handleTimeUpdate = () => {
      if (settled || !playNudgeAttempted) return;
      if (video.currentTime > 0.05 && video.readyState >= 2) {
        video.pause();
        captureFrame(false);
      }
    };

    timeoutId = window.setTimeout(() => {
      if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
        captureFrame(false);
      } else {
        finish({ status: "failed" });
      }
    }, VIDEO_FRAME_EXTRACT_TIMEOUT_MS);

    video.addEventListener("loadedmetadata", handleLoadedMetadata);
    video.addEventListener("loadeddata", handleFrameReady);
    video.addEventListener("canplay", handleFrameReady);
    video.addEventListener("seeked", handleFrameReady);
    video.addEventListener("timeupdate", handleTimeUpdate);
    video.addEventListener("error", handleError);
    video.src = url;
    video.load();
  }).finally(() => {
    inFlightVideoExtractions.delete(url);
  });

  inFlightVideoExtractions.set(url, task);
  return task;
}

function useVideoThumbnail(
  url: string | undefined,
  enabled: boolean,
): VideoFrameResult | null {
  const cached = url ? getBoundedVideoFrame(url) : undefined;
  const [result, setResult] = useState<VideoFrameResult | null>(() => cached ?? null);

  useEffect(() => {
    if (!enabled || !url) return;
    const hit = getBoundedVideoFrame(url);
    if (hit) {
      setResult(hit);
      return;
    }
    let cancelled = false;
    void extractVideoPosterFrame(url).then((next) => {
      if (!cancelled) setResult(next);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, url]);

  if (!url) return null;
  return cached ?? result;
}

function isTextPreviewable(name: string, mimeType?: string): boolean {
  const mime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (
    mime.startsWith("text/") ||
    mime === "application/json" ||
    mime === "application/xml" ||
    mime === "application/javascript" ||
    mime === "application/typescript" ||
    mime === "application/x-yaml" ||
    mime === "application/yaml"
  ) {
    return true;
  }
  return TEXT_PREVIEW_EXT_RE.test(name.trim());
}

function isMonoCodeResource(name: string, mimeType?: string): boolean {
  const mime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (
    mime === "application/json" ||
    mime === "application/javascript" ||
    mime === "application/typescript" ||
    mime === "application/xml" ||
    mime === "text/css" ||
    mime === "text/javascript"
  ) {
    return true;
  }
  return CODE_PREVIEW_EXT_RE.test(name.trim());
}

function isHtmlResource(name: string, mimeType?: string): boolean {
  const mime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (mime === "text/html" || mime === "application/xhtml+xml") return true;
  return HTML_EXT_RE.test(name.trim());
}

function cleanTextExcerpt(raw: string, html: boolean): string {
  let source = raw;
  if (html && typeof DOMParser === "function") {
    try {
      const doc = new DOMParser().parseFromString(raw, "text/html");
      doc.querySelectorAll("script, style, noscript, svg").forEach((el) => el.remove());
      source = doc.body?.innerText || doc.body?.textContent || doc.title || "";
    } catch {
      source = raw.replace(/<[^>]+>/gu, " ");
    }
  }
  const normalized = source.replace(/\r\n?/gu, "\n").trim();
  if (!normalized) return "";
  const lines: string[] = [];
  for (const rawLine of normalized.split("\n")) {
    const line = rawLine.replace(/\s+$/u, "");
    if (!line && lines.length > 0 && lines[lines.length - 1] === "") continue;
    lines.push(line);
    if (lines.length >= MAX_EXCERPT_LINES) break;
  }
  const joined = lines.join("\n").trim();
  if (joined.length <= MAX_EXCERPT_CHARS) return joined;
  return `${joined.slice(0, MAX_EXCERPT_CHARS - 1).trimEnd()}…`;
}

function useTextExcerpt(
  url: string | undefined,
  name: string,
  mimeType: string | undefined,
  enabled: boolean,
): { text: string; loading: boolean } {
  const canRead = Boolean(enabled && url && isTextPreviewable(name, mimeType));
  const cacheKey = url ?? "";
  const cached = cacheKey ? excerptCache.get(cacheKey) : undefined;
  const [text, setText] = useState<string>(() => cached ?? "");
  const [loading, setLoading] = useState<boolean>(false);

  useEffect(() => {
    if (!canRead || !url) {
      setLoading(false);
      return;
    }
    const existing = excerptCache.get(url);
    if (existing !== undefined) {
      setText(existing);
      setLoading(false);
      return;
    }
    const cachedBuffer = peekCachedFileContent(url);
    if (cachedBuffer) {
      const slice = cachedBuffer.byteLength > MAX_EXCERPT_BYTES
        ? cachedBuffer.slice(0, MAX_EXCERPT_BYTES)
        : cachedBuffer;
      const decoded = new TextDecoder().decode(slice);
      const cleaned = cleanTextExcerpt(decoded, isHtmlResource(name, mimeType));
      setBoundedExcerpt(url, cleaned);
      setText(cleaned);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    void fetch(url, { signal: controller.signal, credentials: "same-origin" })
      .then(async (res) => {
        if (!res.ok) return "";
        const reader = res.body?.getReader();
        if (!reader) {
          return (await res.text()).slice(0, MAX_EXCERPT_BYTES);
        }
        const decoder = new TextDecoder();
        let received = 0;
        let out = "";
        while (received < MAX_EXCERPT_BYTES) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            received += value.byteLength;
            out += decoder.decode(value, { stream: true });
          }
        }
        out += decoder.decode();
        try {
          await reader.cancel();
        } catch {
          // Ignore cancel error on completed stream.
        }
        return out;
      })
      .then((raw) => {
        if (controller.signal.aborted) return;
        const cleaned = cleanTextExcerpt(raw, isHtmlResource(name, mimeType));
        setBoundedExcerpt(url, cleaned);
        setText(cleaned);
        setLoading(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => {
      controller.abort();
    };
  }, [canRead, mimeType, name, url]);

  return { text: canRead ? (cached ?? text) : "", loading: canRead && loading };
}

function PlayTriangleGlyph() {
  return (
    <svg
      width="10"
      height="10"
      viewBox="0 0 12 12"
      fill="currentColor"
      className="dokod-home-task-peek__video-play-glyph"
      aria-hidden="true"
    >
      <path d="M2.6 1.7a.8.8 0 0 1 1.22-.68l6.7 4.3a.8.8 0 0 1 0 1.36l-6.7 4.3A.8.8 0 0 1 2.6 10.3V1.7z" />
    </svg>
  );
}

interface ResolvedVisualMeta {
  readonly label: string;
  readonly mimeType?: string;
  readonly isImage: boolean;
  readonly isVideo: boolean;
  readonly isFolder: boolean;
  readonly isLink: boolean;
  readonly previewAttachmentId?: string;
  readonly topPreviewUrl?: string;
  readonly previewUrl?: string;
  readonly previewFallbackUrl?: string;
  readonly contentUrl?: string;
  readonly sizeBytes?: string;
  readonly width?: number;
  readonly height?: number;
  readonly durationMs?: number;
  readonly driveItem?: DriveItem | null;
}

function distinctPreviewUrl(previewUrl?: string, originUrl?: string): string | undefined {
  return previewUrl && previewUrl !== originUrl ? previewUrl : undefined;
}

function collectPreviewImageCandidates(
  visual: Pick<ResolvedVisualMeta, "topPreviewUrl" | "previewUrl" | "previewFallbackUrl">,
  preferTop: boolean,
): readonly string[] {
  const ordered = preferTop
    ? [visual.topPreviewUrl, visual.previewUrl, visual.previewFallbackUrl]
    : [visual.previewUrl, visual.previewFallbackUrl];
  const out: string[] = [];
  for (const url of ordered) {
    if (url && !out.includes(url)) out.push(url);
  }
  return out;
}

function useFallbackImageUrl(
  visual: Pick<
    ResolvedVisualMeta,
    "previewAttachmentId" | "topPreviewUrl" | "previewUrl" | "previewFallbackUrl"
  >,
  options: {
    readonly preferTop: boolean;
    readonly onPreviewFailed?: (attachmentId: string) => void;
  },
) {
  const [failedUrls, setFailedUrls] = useState<readonly string[]>([]);
  const candidates = useMemo(
    () => collectPreviewImageCandidates(visual, options.preferTop),
    [options.preferTop, visual.previewFallbackUrl, visual.previewUrl, visual.topPreviewUrl],
  );
  const src = candidates.find((url) => !failedUrls.includes(url));

  const handleError = useCallback(() => {
    if (!src) return;
    evictDecodedImage(src);
    setFailedUrls((prev) => (prev.includes(src) ? prev : [...prev, src]));
    const isPreviewCandidate = src === visual.topPreviewUrl || src === visual.previewUrl;
    if (isPreviewCandidate && visual.previewAttachmentId) {
      options.onPreviewFailed?.(visual.previewAttachmentId);
    }
  }, [
    options.onPreviewFailed,
    src,
    visual.previewAttachmentId,
    visual.previewUrl,
    visual.topPreviewUrl,
  ]);

  return { src, handleError };
}

function sameDrivePreview(
  prev: DriveSidebarPreviewResult | undefined,
  next: DriveSidebarPreviewResult,
): boolean {
  return (
    prev?.url === next.url &&
    prev?.previewUrl === next.previewUrl &&
    prev?.topPreviewUrl === next.topPreviewUrl
  );
}

export function resolveDeliverableVisual(
  item: HomeTaskDeliverable,
  attachments: HistoricalAttachmentService,
  driveEntries: Readonly<Record<string, { readonly item: DriveItem | null } | undefined>>,
  drivePreviewById: Readonly<Record<string, DriveSidebarPreviewResult | undefined>>,
): ResolvedVisualMeta {
  if (item.kind === "image") {
    const peeked = attachments.peekContent(item.attachmentId);
    return {
      label: item.label || peeked?.fileName || "",
      mimeType: peeked?.mimeType || item.mimeType || "image/*",
      isImage: true,
      isVideo: false,
      isFolder: false,
      isLink: false,
      previewAttachmentId: item.attachmentId,
      topPreviewUrl: distinctPreviewUrl(peeked?.topPreviewUrl, peeked?.url),
      previewUrl: distinctPreviewUrl(peeked?.previewUrl, peeked?.url),
      previewFallbackUrl: peeked?.url,
      contentUrl: peeked?.url,
      sizeBytes: peeked?.sizeBytes,
      width: peeked?.width,
      height: peeked?.height,
    };
  }

  if (item.kind === "video") {
    const peeked = attachments.peekContent(item.attachmentId);
    return {
      label: item.label || peeked?.fileName || item.attachmentId,
      mimeType: peeked?.mimeType || item.mimeType || "video/*",
      isImage: false,
      isVideo: true,
      isFolder: false,
      isLink: false,
      contentUrl: peeked?.url,
      width: peeked?.width,
      height: peeked?.height,
      durationMs: peeked?.durationMs,
    };
  }

  if (item.kind === "web-preview") {
    const shot = item.screenshotId ? attachments.peekContent(item.screenshotId) : null;
    return {
      label: item.label || t("common.commandPalette.outputs.kinds.webPreview"),
      isImage: false,
      isVideo: false,
      isFolder: false,
      isLink: false,
      previewAttachmentId: item.screenshotId,
      topPreviewUrl: distinctPreviewUrl(shot?.topPreviewUrl, shot?.url),
      previewUrl: distinctPreviewUrl(shot?.previewUrl, shot?.url),
      previewFallbackUrl: shot?.url,
      width: shot?.width,
      height: shot?.height,
    };
  }

  if (item.kind === "external-link") {
    return {
      label: item.label,
      isImage: false,
      isVideo: false,
      isFolder: false,
      isLink: true,
    };
  }

  if (item.kind === "attachment") {
    const peeked = attachments.peekContent(item.attachmentId);
    const label = item.label || peeked?.fileName || item.attachmentId;
    const mimeType = peeked?.mimeType || item.mimeType;
    const image = isPreviewImageResource(label, mimeType);
    const video = !image && isVideoDeliverableMeta(label, mimeType);
    const screenshotId = item.screenshotId || peeked?.screenshotAttachmentId;
    const shot = screenshotId ? attachments.peekContent(screenshotId) : null;
    return {
      label,
      mimeType,
      isImage: image,
      isVideo: video,
      isFolder: false,
      isLink: false,
      previewAttachmentId: image ? item.attachmentId : screenshotId,
      topPreviewUrl: image
        ? distinctPreviewUrl(peeked?.topPreviewUrl, peeked?.url)
        : distinctPreviewUrl(shot?.topPreviewUrl, shot?.url),
      previewUrl: image
        ? distinctPreviewUrl(peeked?.previewUrl, peeked?.url)
        : distinctPreviewUrl(shot?.previewUrl, shot?.url),
      previewFallbackUrl: image ? peeked?.url : shot?.url,
      contentUrl: peeked?.url,
      sizeBytes: peeked?.sizeBytes,
      width: image || video ? peeked?.width : shot?.width,
      height: image || video ? peeked?.height : shot?.height,
      durationMs: peeked?.durationMs,
    };
  }

  if (item.kind === "inbox-asset") {
    return { label: item.label, mimeType: item.mimeType, isImage: false, isVideo: false, isFolder: false, isLink: false };
  }

  // drive-item
  const entry = driveEntries[item.itemId];
  const driveItem = entry?.item ?? null;
  const preview = drivePreviewById[item.itemId];
  const label = driveItem?.name?.trim() || item.label;
  const mimeType =
    preview?.mimeType ||
    (driveItem?.kind === "file" ? driveItem.contentType : undefined) ||
    item.mimeType;
  const isFolder = driveItem?.kind === "folder";
  const isLink = driveItem?.kind === "file" && driveItem.contentSourceType === "link";
  const image = !isFolder && !isLink && isPreviewImageResource(label, mimeType);
  const video = !isFolder && !isLink && !image && isVideoDeliverableMeta(label, mimeType);
  const sizeBytes = driveItem?.kind === "file" ? driveItem.size : preview?.sizeBytes;
  return {
    label,
    mimeType,
    isImage: image,
    isVideo: video,
    isFolder,
    isLink,
    topPreviewUrl: image ? distinctPreviewUrl(preview?.topPreviewUrl, preview?.url) : undefined,
    previewUrl: image ? distinctPreviewUrl(preview?.previewUrl, preview?.url) : undefined,
    previewFallbackUrl: image ? preview?.url : undefined,
    contentUrl: preview?.url,
    sizeBytes,
    width: preview?.width,
    height: preview?.height,
    durationMs: preview?.durationMs,
    driveItem,
  };
}

function DeliverablePreviewSaveButton({ item }: { readonly item: HomeTaskDeliverable }) {
  const saveInput = useMemo(
    () => (item.kind === "attachment" ? { kind: "attachment" as const, id: item.attachmentId } : undefined),
    [item],
  );
  const { visible, label, icon, saving, activate } = useDriveSave(saveInput);
  if (!visible) return null;
  return (
    <button
      type="button"
      className="dokod-home-task-peek__preview-save"
      disabled={saving}
      aria-busy={saving}
      onClick={(event) => {
        event.stopPropagation();
        event.preventDefault();
        activate();
      }}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

export const DeliverableHoverPreviewCard = memo(function DeliverableHoverPreviewCard({
  item,
  visual,
  hovered,
  videoFrame,
  onOpen,
  onPreviewFailed,
}: {
  item: HomeTaskDeliverable;
  visual: ResolvedVisualMeta;
  hovered: boolean;
  videoFrame: VideoFrameResult | null;
  onOpen(): void;
  onPreviewFailed?(attachmentId: string): void;
}) {
  const { t } = useDokodI18n();
  const [videoPreviewFailed, setVideoPreviewFailed] = useState(false);

  const isScreenshot = !visual.isImage;
  const { src: previewMediaUrl, handleError: handlePreviewImageError } = useFallbackImageUrl(
    visual,
    { preferTop: isScreenshot, onPreviewFailed },
  );

  useEffect(() => {
    setVideoPreviewFailed(false);
  }, [visual.contentUrl, hovered]);

  const showTextExcerpt =
    hovered &&
    !visual.isImage &&
    !visual.isVideo &&
    !previewMediaUrl &&
    !visual.isFolder &&
    !visual.isLink;
  const { text: excerpt, loading: excerptLoading } = useTextExcerpt(
    visual.contentUrl,
    visual.label,
    visual.mimeType,
    showTextExcerpt,
  );

  const openHint = visual.isImage
    ? t("assistant.tasksRail.peek.openImage")
    : visual.isVideo
      ? t("assistant.tasksRail.peek.openVideo")
      : item.kind === "web-preview"
        ? t("assistant.tasksRail.peek.openPreview")
        : item.kind === "external-link"
          ? t("assistant.tasksRail.peek.openLink")
          : t("assistant.tasksRail.peek.openFile");

  const fileIconKey = visual.isLink
    ? "link"
    : resolveDriveFileIconKey(visual.label, visual.mimeType);

  // 1. Video preview (muted loop playback / extracted poster / sized loading stage / decode-failed fallback card)
  if (visual.isVideo) {
    const durationLabel =
      videoFrame?.status === "ready"
        ? formatVideoDuration(videoFrame.durationSec)
        : visual.durationMs && visual.durationMs > 0
          ? formatVideoDuration(visual.durationMs / 1000)
          : "";
    const hasDimensions = Boolean(
      visual.width && visual.height && visual.width > 0 && visual.height > 0,
    );
    const videoStageStyle: CSSProperties | undefined = hasDimensions
      ? ({
          aspectRatio: `${visual.width} / ${visual.height}`,
          ["--preview-stage-aspect" as string]: `${visual.width} / ${visual.height}`,
        } as CSSProperties)
      : undefined;
    const decodeFailed = videoFrame?.status === "failed" || videoPreviewFailed;
    const canLiveVideo =
      hovered &&
      !decodeFailed &&
      Boolean(visual.contentUrl) &&
      !prefersReducedMotion();
    const hasSizedLoadingStage =
      !decodeFailed && hasDimensions && Boolean(visual.contentUrl);

    if (
      !decodeFailed &&
      (canLiveVideo || videoFrame?.status === "ready" || hasSizedLoadingStage)
    ) {
      return (
        <div
          role="button"
          tabIndex={0}
          className="dokod-home-task-peek__preview-card"
          onClick={(event) => {
            event.stopPropagation();
            onOpen();
          }}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              event.stopPropagation();
              onOpen();
            }
          }}
        >
          <div
            className="dokod-home-task-peek__preview-stage is-video"
            data-sized={hasDimensions ? "true" : undefined}
            style={videoStageStyle}
          >
            {canLiveVideo && visual.contentUrl ? (
              <video
                src={visual.contentUrl}
                poster={videoFrame?.status === "ready" ? videoFrame.dataUrl : undefined}
                width={visual.width}
                height={visual.height}
                className="dokod-home-task-peek__preview-video"
                muted
                loop
                playsInline
                autoPlay
                preload="metadata"
                onError={() => setVideoPreviewFailed(true)}
              />
            ) : videoFrame?.status === "ready" ? (
              <img
                src={videoFrame.dataUrl}
                alt={visual.label}
                width={visual.width}
                height={visual.height}
                className="dokod-home-task-peek__preview-img"
                draggable={false}
              />
            ) : (
              <span
                className="dokod-home-task-peek__preview-video-loading"
                role="status"
                aria-label={t("common.chat.markdown.previewLoading")}
              >
                <Spinner size={16} aria-hidden />
              </span>
            )}
            {canLiveVideo ? (
              <span className="dokod-home-task-peek__preview-video-pill" aria-hidden="true">
                <span className="dokod-home-task-peek__preview-video-pill-dot" />
                <span>{t("assistant.tasksRail.peek.videoPreviewMuted")}</span>
              </span>
            ) : null}
          </div>
          <div className="dokod-home-task-peek__preview-foot">
            <span className="dokod-home-task-peek__preview-foot-main">
              <img
                src={bootstrapArtifactIconUrls.video}
                alt=""
                aria-hidden="true"
                className="size-3.5 shrink-0 object-contain"
                draggable={false}
              />
              <span className="dokod-home-task-peek__preview-title truncate">
                {visual.label}
              </span>
            </span>
            <span className="dokod-home-task-peek__preview-foot-actions">
              <DeliverablePreviewSaveButton item={item} />
              <span className="dokod-home-task-peek__preview-meta">
                {durationLabel ? (
                  <span className="tabular-nums">{durationLabel}</span>
                ) : null}
                <span>{openHint}</span>
                <ArrowUpRightIcon aria-hidden size={12} className="shrink-0" />
              </span>
            </span>
          </div>
        </div>
      );
    }

    const sourceLabel =
      item.kind === "drive-item" ? t("agent.deliverables.drive") : "";

    return (
      <div
        role="button"
        tabIndex={0}
        className="dokod-home-task-peek__preview-card is-doc"
        onClick={(event) => {
          event.stopPropagation();
          onOpen();
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            event.stopPropagation();
            onOpen();
          }
        }}
      >
        <div className="dokod-home-task-peek__preview-info">
          <span className="dokod-home-task-peek__preview-info-icon" aria-hidden="true">
            <img
              src={bootstrapArtifactIconUrls.video}
              alt=""
              className="size-[18px] object-contain"
              draggable={false}
            />
          </span>
          <div className="dokod-home-task-peek__preview-info-copy">
            <div className="dokod-home-task-peek__preview-info-title dokod-clamp-text">
              <SoftWrapText text={visual.label} />
            </div>
            <div className="dokod-home-task-peek__preview-info-sub dokod-clamp-text">
              <SoftWrapText text={t("assistant.tasksRail.peek.videoDecodeFallback")} />
            </div>
          </div>
        </div>
        <div className="dokod-home-task-peek__preview-foot">
          {sourceLabel ? (
            <span className="truncate text-[11.5px] text-[var(--text-tertiary)]">
              {sourceLabel}
            </span>
          ) : (
            <span aria-hidden="true" />
          )}
          <span className="dokod-home-task-peek__preview-foot-actions">
            <DeliverablePreviewSaveButton item={item} />
            <span className="dokod-home-task-peek__preview-meta">
              <span>{openHint}</span>
              <ArrowUpRightIcon aria-hidden size={12} className="shrink-0" />
            </span>
          </span>
        </div>
      </div>
    );
  }

  // 2. Image or Screenshot preview (large image / webpage screenshot / HTML doc screenshot)
  if (previewMediaUrl) {
    const hasDimensions = Boolean(
      visual.width && visual.height && visual.width > 0 && visual.height > 0,
    );
    const imageStageStyle: CSSProperties | undefined = hasDimensions
      ? isScreenshot
        ? { aspectRatio: `${visual.width} / ${visual.height}` }
        : (() => {
            const scale = Math.min(1, 760 / visual.width!, 560 / visual.height!);
            const fittedW = Math.round(visual.width! * scale);
            const fittedH = Math.round(visual.height! * scale);
            return {
              ["--preview-natural-w" as string]: `${visual.width}px`,
              ["--preview-ratio" as string]: String(visual.width! / visual.height!),
              ["--preview-stage-aspect" as string]:
                fittedW >= 240 && fittedH >= 148
                  ? `${visual.width} / ${visual.height}`
                  : `${Math.max(240, fittedW)} / ${Math.max(148, fittedH)}`,
            } as CSSProperties;
          })()
      : undefined;
    return (
      <div
        role="button"
        tabIndex={0}
        className="dokod-home-task-peek__preview-card"
        onClick={(event) => {
          event.stopPropagation();
          onOpen();
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            event.stopPropagation();
            onOpen();
          }
        }}
      >
        <div
          className={`dokod-home-task-peek__preview-stage${isScreenshot ? " is-screenshot" : ""}`}
          data-sized={imageStageStyle && !isScreenshot ? "true" : undefined}
          style={imageStageStyle}
        >
          <img
            src={previewMediaUrl}
            alt={visual.label}
            width={hasDimensions ? visual.width : undefined}
            height={hasDimensions ? visual.height : undefined}
            className="dokod-home-task-peek__preview-img"
            draggable={false}
            onError={handlePreviewImageError}
          />
        </div>
        <div className="dokod-home-task-peek__preview-foot">
          <span className="dokod-home-task-peek__preview-foot-main">
            {item.kind === "web-preview" ? (
              <WebIcon aria-hidden size={13} className="shrink-0 text-[var(--text-tertiary)]" />
            ) : visual.isImage ? (
              <ImageFileIcon aria-hidden size={13} className="shrink-0 text-[var(--text-tertiary)]" />
            ) : (
              <img
                src={bootstrapArtifactIconUrls[fileIconKey]}
                alt=""
                aria-hidden="true"
                className="size-3.5 shrink-0 object-contain"
                draggable={false}
              />
            )}
            <span className="dokod-home-task-peek__preview-title truncate">
              {visual.label}
            </span>
          </span>
          <span className="dokod-home-task-peek__preview-foot-actions">
            <DeliverablePreviewSaveButton item={item} />
            <span className="dokod-home-task-peek__preview-meta">
              {item.kind === "web-preview" ? (
                <span className="truncate max-w-[120px]">{item.subtitle}</span>
              ) : (
                <span>{openHint}</span>
              )}
              <ArrowUpRightIcon aria-hidden size={12} className="shrink-0" />
            </span>
          </span>
        </div>
      </div>
    );
  }

  // 3. Website or external link card (without screenshot)
  if (item.kind === "web-preview" || item.kind === "external-link") {
    return (
      <button
        type="button"
        className="dokod-home-task-peek__preview-card is-info"
        onClick={(event) => {
          event.stopPropagation();
          onOpen();
        }}
      >
        <div className="dokod-home-task-peek__preview-info">
          <span className="dokod-home-task-peek__preview-info-icon" aria-hidden="true">
            {item.kind === "web-preview" ? (
              <WebIcon size={16} />
            ) : (
              <OpenLinkLinedIcon size={16} />
            )}
          </span>
          <div className="dokod-home-task-peek__preview-info-copy">
            <div className="dokod-home-task-peek__preview-info-title dokod-clamp-text">
              <SoftWrapText text={visual.label} />
            </div>
            <div className="dokod-home-task-peek__preview-info-url dokod-clamp-text">
              <SoftWrapText text={item.url} />
            </div>
          </div>
        </div>
        <div className="dokod-home-task-peek__preview-foot">
          <span className="truncate text-[11.5px] text-[var(--text-tertiary)]">
            {item.subtitle}
          </span>
          <span className="dokod-home-task-peek__preview-meta">
            <span>{openHint}</span>
            <ArrowUpRightIcon aria-hidden size={12} className="shrink-0" />
          </span>
        </div>
      </button>
    );
  }

  // 4. Document / file preview (text excerpt if available, or rich file summary)
  const sourceLabel =
    item.kind === "drive-item" ? t("agent.deliverables.drive") : "";
  const footLeft = visual.mimeType || sourceLabel;
  const isMono = isMonoCodeResource(visual.label, visual.mimeType);

  return (
    <div
      role="button"
      tabIndex={0}
      className="dokod-home-task-peek__preview-card is-doc"
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          onOpen();
        }
      }}
    >
      {excerpt || excerptLoading ? (
        <div className="dokod-home-task-peek__preview-paper">
          {excerpt ? (
            <pre
              className={`dokod-home-task-peek__preview-excerpt${isMono ? " is-mono" : ""}`}
            >
              {excerpt}
            </pre>
          ) : (
            <div className="dokod-home-task-peek__preview-loading">
              <Spinner size={13} aria-hidden />
            </div>
          )}
        </div>
      ) : null}
      <div className="dokod-home-task-peek__preview-info">
        <span className="dokod-home-task-peek__preview-info-icon" aria-hidden="true">
          {visual.isFolder ? (
            <FolderIcon size={18} />
          ) : (
            <img
              src={bootstrapArtifactIconUrls[fileIconKey]}
              alt=""
              className="size-[18px] object-contain"
              draggable={false}
            />
          )}
        </span>
        <div className="dokod-home-task-peek__preview-info-copy">
          <div className="dokod-home-task-peek__preview-info-title dokod-clamp-text">
            <SoftWrapText text={visual.label} />
          </div>
          {sourceLabel ? (
            <div className="dokod-home-task-peek__preview-info-sub dokod-clamp-text">
              <SoftWrapText text={sourceLabel} />
            </div>
          ) : null}
        </div>
      </div>
      <div className="dokod-home-task-peek__preview-foot">
        {footLeft ? (
          <span className="truncate text-[11.5px] text-[var(--text-tertiary)]">
            {footLeft}
          </span>
        ) : (
          <span aria-hidden="true" />
        )}
        <span className="dokod-home-task-peek__preview-foot-actions">
          <DeliverablePreviewSaveButton item={item} />
          <span className="dokod-home-task-peek__preview-meta">
            <span>{openHint}</span>
            <ArrowUpRightIcon aria-hidden size={12} className="shrink-0" />
          </span>
        </span>
      </div>
    </div>
  );
});

const WebPreviewMiniShot = memo(function WebPreviewMiniShot({
  visual,
  onPreviewFailed,
}: {
  visual: ResolvedVisualMeta;
  onPreviewFailed?(attachmentId: string): void;
}) {
  const { src, handleError } = useFallbackImageUrl(visual, {
    preferTop: true,
    onPreviewFailed,
  });
  if (!src) {
    return (
      <WebIcon
        aria-hidden
        size={13}
        className="dokod-home-task-peek__deliv-icon"
      />
    );
  }
  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      className="dokod-home-task-peek__deliv-mini-shot"
      draggable={false}
      onError={handleError}
    />
  );
});

const MediaDeliverableTile = memo(function MediaDeliverableTile({
  item,
  visual,
  isPeekOpen,
  isHovered,
  onPointerEnter,
  onPointerDown,
  onPointerLeave,
  onOpen,
  onPreviewFailed,
  onPeekCancelClose,
  onPeekRequestClose,
  onClearHoverTimers,
  onDismissHover,
  onScheduleHoverClose,
}: {
  item: HomeTaskDeliverable;
  visual: ResolvedVisualMeta;
  isPeekOpen: boolean;
  isHovered: boolean;
  onPointerEnter(key: string): void;
  onPointerDown(item: HomeTaskDeliverable): void;
  onPointerLeave(event: ReactPointerEvent<HTMLElement>): void;
  onOpen(item: HomeTaskDeliverable): void;
  onPreviewFailed?(attachmentId: string): void;
  onPeekCancelClose(): void;
  onPeekRequestClose(): void;
  onClearHoverTimers(): void;
  onDismissHover(): void;
  onScheduleHoverClose(event?: ReactPointerEvent<HTMLElement>): void;
}) {
  const { t } = useDokodI18n();
  const tileRef = useRef<HTMLButtonElement | null>(null);
  const longImage = visual.isImage && isLongDeliverableImage({ ...visual, fileName: visual.label });
  const { src: tileImageUrl, handleError: handleTileImageError } = useFallbackImageUrl(visual, {
    preferTop: longImage,
    onPreviewFailed,
  });

  const videoFrame = useVideoThumbnail(
    visual.isVideo ? visual.contentUrl : undefined,
    isPeekOpen && visual.isVideo,
  );
  const durationLabel =
    videoFrame?.status === "ready"
      ? formatVideoDuration(videoFrame.durationSec)
      : "";

  const isVideoReady = visual.isVideo && videoFrame?.status === "ready";
  const isVideoDecodeFailed = visual.isVideo && videoFrame?.status === "failed";

  return (
    <>
      <button
        ref={tileRef}
        type="button"
        role="listitem"
        className={`dokod-home-task-peek__deliv-tile${
          visual.isVideo
            ? isVideoReady
              ? " is-video"
              : " is-video-fallback"
            : " is-image"
        }${isHovered ? " is-hovered" : ""}`}
        aria-label={visual.label}
        onPointerEnter={(event) => {
          if (event.pointerType !== "mouse") return;
          onPointerEnter(item.key);
        }}
        onPointerDown={(event) => {
          if (event.pointerType === "mouse" && event.button !== 0) return;
          onPointerDown(item);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "mouse") return;
          onPointerLeave(event);
        }}
        onClick={(event) => {
          event.stopPropagation();
          onOpen(item);
        }}
      >
        {visual.isVideo ? (
          isVideoReady ? (
            <>
              <img
                src={videoFrame.dataUrl}
                alt={visual.label}
                className="dokod-home-task-peek__deliv-thumb"
                draggable={false}
              />
              <span className="dokod-home-task-peek__video-scrim" aria-hidden="true" />
              <span className="dokod-home-task-peek__video-play" aria-hidden="true">
                <PlayTriangleGlyph />
              </span>
              {durationLabel ? (
                <span className="dokod-home-task-peek__video-duration">
                  {durationLabel}
                </span>
              ) : null}
            </>
          ) : (
            <>
              <span className="dokod-home-task-peek__video-fallback-icon" aria-hidden="true">
                <img
                  src={bootstrapArtifactIconUrls.video}
                  alt=""
                  className="size-4 object-contain"
                  draggable={false}
                />
              </span>
              <span className="dokod-home-task-peek__video-fallback-name truncate">
                {visual.label}
              </span>
              {isVideoDecodeFailed ? (
                <span className="dokod-home-task-peek__video-fallback-meta truncate">
                  {t("assistant.tasksRail.peek.videoNoFrame")}
                </span>
              ) : null}
            </>
          )
        ) : tileImageUrl ? (
          <img
            src={tileImageUrl}
            alt={visual.label}
            data-long-image={longImage ? "true" : undefined}
            className="dokod-home-task-peek__deliv-thumb"
            draggable={false}
            onError={handleTileImageError}
          />
        ) : (
          <span className="dokod-home-task-peek__deliv-thumb-fallback" aria-hidden="true">
            <ImageFileIcon size={18} />
          </span>
        )}
      </button>
      {isHovered ? (
        <FloatingHoverPopover
          open
          anchorElement={tileRef.current}
          side="top"
          align="center"
          sideOffset={10}
          collisionPadding={12}
          className="dokod-home-task-peek__deliverable-preview"
          onDismiss={onDismissHover}
          onPointerEnter={(event) => {
            if (event.pointerType !== "mouse") return;
            onClearHoverTimers();
            onPeekCancelClose();
          }}
          onPointerLeave={(event) => {
            if (event.pointerType !== "mouse") return;
            const relatedEl =
              event.relatedTarget instanceof Element ? event.relatedTarget : null;
            onScheduleHoverClose(event);
            if (!relatedEl?.closest(".dokod-home-task-peek")) {
              onPeekRequestClose();
            }
          }}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <DeliverableHoverPreviewCard
            item={item}
            visual={visual}
            hovered={isHovered}
            videoFrame={videoFrame}
            onOpen={() => onOpen(item)}
            onPreviewFailed={onPreviewFailed}
          />
        </FloatingHoverPopover>
      ) : null}
    </>
  );
});

export const HomeTaskPeekDeliverables = memo(function HomeTaskPeekDeliverables({
  deliverables,
  attachments,
  identityKey,
  isPeekOpen,
  remoteSyncEnabled = true,
  indented = false,
  onOpenDeliverable,
  onOpenAll: _onOpenAll,
  onPeekCancelClose,
  onPeekRequestClose,
}: {
  deliverables: readonly HomeTaskDeliverable[];
  attachments: HistoricalAttachmentService;
  identityKey?: unknown;
  isPeekOpen: boolean;
  remoteSyncEnabled?: boolean;
  indented?: boolean;
  onOpenDeliverable(item: HomeTaskDeliverable): void;
  onOpenAll?(): void;
  onPeekCancelClose(): void;
  onPeekRequestClose(): void;
}) {
  const { t } = useDokodI18n();
  const driveCatalog = useService(IDriveItemSummaryCatalog);
  const driveViewer = useService(IDriveItemViewer);
  const attachmentState = useSnapshot(attachments.store);
  const driveCatalogState = useSnapshot(driveCatalog.store);

  // Force re-evaluation when attachment items finish resolving.
  void attachmentState.items;

  const [expanded, setExpanded] = useState(false);

  const visibleItems = useMemo(
    () => (expanded ? deliverables : deliverables.slice(0, MAX_VISIBLE_DELIVERABLES)),
    [deliverables, expanded],
  );
  const overflowCount = Math.max(0, deliverables.length - visibleItems.length);
  const canCollapse = expanded && deliverables.length > MAX_VISIBLE_DELIVERABLES;

  const [drivePreviewById, setDrivePreviewById] = useState<
    Record<string, DriveSidebarPreviewResult>
  >({});
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const lightboxOriginal = useLightboxOriginalPreload();
  const chipAnchorByKeyRef = useRef<Map<string, HTMLButtonElement>>(new Map());

  const clearHoverTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const dismissHover = useCallback(() => {
    clearHoverTimers();
    setHoveredKey(null);
  }, [clearHoverTimers]);

  useEffect(() => {
    if (!isPeekOpen) {
      clearHoverTimers();
      setHoveredKey(null);
      setExpanded(false);
    }
  }, [clearHoverTimers, isPeekOpen]);

  useEffect(() => clearHoverTimers, [clearHoverTimers]);

  // Warm attachment URLs, screenshots, and Drive summaries once the peek settles.
  // Strictly metadata / object-storage reads; never wakes sandboxes.
  useEffect(() => {
    if (!isPeekOpen || !remoteSyncEnabled || visibleItems.length === 0) return;
    const controller = new AbortController();
    const attachmentIds: string[] = [];
    const seenIds = new Set<string>();
    const addAttachmentId = (id?: string) => {
      if (!id || seenIds.has(id)) return;
      seenIds.add(id);
      if (!attachments.peekContent(id)) attachmentIds.push(id);
    };

    const driveIdsToResolve: string[] = [];
    let hasGlobalViewerTarget = false;
    let hasDocumentTarget = false;

    for (const item of visibleItems) {
      if (item.kind === "image") {
        hasGlobalViewerTarget = true;
        addAttachmentId(item.attachmentId);
      } else if (item.kind === "video") {
        hasGlobalViewerTarget = true;
        hasDocumentTarget = true;
        warmFileViewerForResource(item.label, item.mimeType || "video/*");
        addAttachmentId(item.attachmentId);
      } else if (item.kind === "web-preview") {
        if (item.screenshotId) addAttachmentId(item.screenshotId);
      } else if (item.kind === "attachment") {
        hasGlobalViewerTarget = true;
        const isImg = isPreviewImageResource(item.label, item.mimeType);
        if (!isImg) {
          hasDocumentTarget = true;
          warmFileViewerForResource(item.label, item.mimeType);
        }
        addAttachmentId(item.attachmentId);
        addAttachmentId(item.screenshotId);
      } else if (item.kind === "drive-item") {
        hasGlobalViewerTarget = true;
        driveCatalog.ensure(item.itemId);
        const isImg = isPreviewImageResource(item.label, item.mimeType);
        const isVid = !isImg && isVideoDeliverableMeta(item.label, item.mimeType);
        if (!isImg) {
          hasDocumentTarget = true;
          warmFileViewerForResource(item.label, item.mimeType);
        }
        driveViewer.prefetchItemPreview(item.itemId, {
          preloadContent: !isImg && !isVid,
          priority: "idle",
        });
        const peeked = driveViewer.peekItemPreview?.(item.itemId);
        if (peeked) {
          setDrivePreviewById((prev) =>
            sameDrivePreview(prev[item.itemId], peeked) ? prev : { ...prev, [item.itemId]: peeked },
          );
          if (isPreviewImageResource(peeked.name || item.label, peeked.mimeType || item.mimeType)) {
            preloadDeliverableImage(
              {
                ...peeked,
                fileName: peeked.name || item.label,
                mimeType: peeked.mimeType || item.mimeType,
              },
              { shownAs: "thumbnail", priority: "intent", signal: controller.signal },
            );
          }
        } else if (isImg || isVid) {
          driveIdsToResolve.push(item.itemId);
        }
      }
    }

    if (hasGlobalViewerTarget) {
      preloadDriveItemViewerDialog({ includeDocumentViewer: hasDocumentTarget });
    }

    if (attachmentIds.length > 0) {
      void attachments.resolveMany(attachmentIds, controller.signal).catch(() => {});
    }

    for (const itemId of driveIdsToResolve) {
      void driveViewer
        .resolveItemPreview(itemId, controller.signal)
        .then((resolved) => {
          if (controller.signal.aborted) return;
          setDrivePreviewById((prev) =>
            sameDrivePreview(prev[itemId], resolved) ? prev : { ...prev, [itemId]: resolved },
          );
          if (isPreviewImageResource(resolved.name, resolved.mimeType)) {
            preloadDeliverableImage(
              { ...resolved, fileName: resolved.name },
              { shownAs: "thumbnail", priority: "intent", signal: controller.signal },
            );
          }
        })
        .catch(() => {});
    }

    return () => {
      controller.abort();
    };
  }, [attachments, driveCatalog, driveViewer, isPeekOpen, remoteSyncEnabled, visibleItems]);

  // Preload decoded thumbnail images, screenshots, and document bytes once attachment URLs resolve.
  // Videos are never bulk-prefetched into memory; they lazily extract a single poster frame.
  useEffect(() => {
    if (!isPeekOpen || !remoteSyncEnabled || visibleItems.length === 0) return;
    const controller = new AbortController();
    const extraShotIds: string[] = [];

    for (const item of visibleItems) {
      if (item.kind === "image") {
        const resolved = attachments.peekContent(item.attachmentId);
        preloadDeliverableImage(
          resolved && {
            ...resolved,
            fileName: resolved.fileName || item.label,
            mimeType: resolved.mimeType || item.mimeType,
          },
          {
            shownAs: "thumbnail",
            attachmentId: item.attachmentId,
            priority: "intent",
            signal: controller.signal,
          },
        );
      } else if (item.kind === "web-preview" && item.screenshotId) {
        preloadDeliverableImage(attachments.peekContent(item.screenshotId), {
          shownAs: "screenshot",
          attachmentId: item.screenshotId,
          priority: "intent",
          signal: controller.signal,
        });
      } else if (item.kind === "attachment") {
        const resolved = attachments.peekContent(item.attachmentId);
        const shotId = item.screenshotId || resolved?.screenshotAttachmentId;
        if (
          shotId &&
          !preloadDeliverableImage(attachments.peekContent(shotId), {
            shownAs: "screenshot",
            attachmentId: shotId,
            priority: "intent",
            signal: controller.signal,
          })
        ) {
          extraShotIds.push(shotId);
        }
        if (resolved?.url || resolved?.previewUrl) {
          const fileName = resolved.fileName || item.label;
          const mimeType = resolved.mimeType || item.mimeType;
          if (isPreviewImageResource(fileName, mimeType)) {
            preloadDeliverableImage(
              { ...resolved, fileName, mimeType },
              {
                shownAs: "thumbnail",
                attachmentId: item.attachmentId,
                priority: "intent",
                signal: controller.signal,
              },
            );
          } else if (resolved.url && !isVideoDeliverableMeta(fileName, mimeType)) {
            warmFileViewerForResource(fileName, mimeType);
            void prefetchFileContent({
              url: resolved.url,
              cacheKey:
                resourceContentCacheKey(resolved.resourceId) ??
                `attachment:${item.attachmentId}`,
              fileName,
              mimeType,
              sizeBytes: resolved.sizeBytes,
              priority: "idle",
            });
          }
        }
      }
    }

    if (extraShotIds.length > 0) {
      void attachments.resolveMany(extraShotIds, controller.signal).catch(() => {});
    }
    return () => {
      controller.abort();
    };
  }, [attachmentState.items, attachments, isPeekOpen, remoteSyncEnabled, visibleItems]);

  // Resolve Drive item preview when hovered (thumbnails for images, content for docs).
  const hoveredItem = useMemo(
    () => (hoveredKey ? visibleItems.find((item) => item.key === hoveredKey) ?? null : null),
    [hoveredKey, visibleItems],
  );
  useEffect(() => {
    if (!isPeekOpen || !hoveredItem) return;
    const controller = new AbortController();
    if (hoveredItem.kind === "drive-item") {
      const existingPreview =
        drivePreviewById[hoveredItem.itemId] ?? driveViewer.peekItemPreview?.(hoveredItem.itemId);
      const itemName = existingPreview?.name || hoveredItem.label;
      const itemMime = existingPreview?.mimeType || hoveredItem.mimeType;
      const isImg = isPreviewImageResource(itemName, itemMime);
      const isVid = !isImg && isVideoDeliverableMeta(itemName, itemMime);
      driveViewer.prefetchItemPreview(hoveredItem.itemId, {
        preloadContent: !isImg && !isVid,
        priority: "intent",
      });
      if (!drivePreviewById[hoveredItem.itemId]) {
        const peeked = driveViewer.peekItemPreview?.(hoveredItem.itemId);
        if (peeked) {
          setDrivePreviewById((prev) => ({ ...prev, [hoveredItem.itemId]: peeked }));
          if (isPreviewImageResource(peeked.name || hoveredItem.label, peeked.mimeType || hoveredItem.mimeType)) {
            const thumb = peeked.previewUrl || peeked.url;
            if (thumb) {
              void preloadChatImageUrl(thumb, {
                priority: "high",
                signal: controller.signal,
              });
            }
          }
        } else {
          void driveViewer
            .resolveItemPreview(hoveredItem.itemId, controller.signal)
            .then((resolved) => {
              if (controller.signal.aborted) return;
              setDrivePreviewById((prev) =>
                sameDrivePreview(prev[hoveredItem.itemId], resolved)
                  ? prev
                  : { ...prev, [hoveredItem.itemId]: resolved },
              );
              if (isPreviewImageResource(resolved.name || hoveredItem.label, resolved.mimeType || hoveredItem.mimeType)) {
                const thumb = resolved.previewUrl || resolved.url;
                if (thumb) {
                  void preloadChatImageUrl(thumb, {
                    priority: "high",
                    signal: controller.signal,
                  });
                }
              }
            })
            .catch(() => {});
        }
      }
    } else if (hoveredItem.kind === "web-preview" && hoveredItem.screenshotId) {
      const shown = preloadDeliverableImage(attachments.peekContent(hoveredItem.screenshotId), {
        shownAs: "screenshot",
        attachmentId: hoveredItem.screenshotId,
        priority: "high",
        signal: controller.signal,
      });
      if (!shown) void attachments.prepare(hoveredItem.screenshotId).catch(() => {});
    } else if (hoveredItem.kind === "video") {
      preloadDriveItemViewerDialog({ includeDocumentViewer: true });
      const resolved = attachments.peekContent(hoveredItem.attachmentId);
      if (!resolved?.url) {
        void attachments.prepare(hoveredItem.attachmentId).catch(() => {});
      }
    } else if (hoveredItem.kind === "attachment") {
      const resolved = attachments.peekContent(hoveredItem.attachmentId);
      const fileName = resolved?.fileName || hoveredItem.label;
      const mimeType = resolved?.mimeType || hoveredItem.mimeType;
      const isImg = isPreviewImageResource(fileName, mimeType);
      const isVid = !isImg && isVideoDeliverableMeta(fileName, mimeType);
      preloadDriveItemViewerDialog({ includeDocumentViewer: !isImg });
      const shotId = !isImg ? (hoveredItem.screenshotId || resolved?.screenshotAttachmentId) : undefined;
      if (
        shotId &&
        !preloadDeliverableImage(attachments.peekContent(shotId), {
          shownAs: "screenshot",
          attachmentId: shotId,
          priority: "high",
          signal: controller.signal,
        })
      ) {
        void attachments.prepare(shotId).catch(() => {});
      }
      if (resolved?.url || resolved?.previewUrl) {
        if (isImg) {
          const thumb = resolved.previewUrl || resolved.url;
          if (thumb) {
            void preloadChatImageUrl(thumb, {
              artifactKey: `dokod:${hoveredItem.attachmentId}`,
              priority: "high",
              signal: controller.signal,
            });
          }
        } else if (resolved.url && !isVid) {
          warmFileViewerForResource(fileName, mimeType);
          void prefetchFileContent({
            url: resolved.url,
            cacheKey:
              resourceContentCacheKey(resolved.resourceId) ??
              `attachment:${hoveredItem.attachmentId}`,
            fileName,
            mimeType,
            sizeBytes: resolved.sizeBytes,
            priority: "intent",
          });
        }
      } else {
        void attachments.prepare(hoveredItem.attachmentId).catch(() => {});
      }
    } else if (hoveredItem.kind === "image") {
      preloadDriveItemViewerDialog({ includeDocumentViewer: false });
      const resolved = attachments.peekContent(hoveredItem.attachmentId);
      const thumb = resolved?.previewUrl || resolved?.url;
      if (thumb) {
        void preloadChatImageUrl(thumb, {
          artifactKey: `dokod:${hoveredItem.attachmentId}`,
          priority: "high",
          signal: controller.signal,
        });
      } else {
        void attachments.prepare(hoveredItem.attachmentId).catch(() => {});
      }
    }
    return () => {
      controller.abort();
    };
  }, [attachments, drivePreviewById, driveViewer, hoveredItem, isPeekOpen]);

  const hoveredVisual =
    isPeekOpen && hoveredItem
      ? resolveDeliverableVisual(hoveredItem, attachments, driveCatalogState.entries, drivePreviewById)
      : null;
  const hoveredImage = hoveredVisual?.isImage ? hoveredVisual : null;
  const hoveredOriginalUrl = hoveredImage?.contentUrl;
  const hoveredPreviewUrl = hoveredImage?.previewUrl;
  const hoveredSizeBytes = hoveredImage?.sizeBytes;
  useEffect(() => {
    if (!hoveredKey) return;
    lightboxOriginal.hover({
      url: hoveredOriginalUrl,
      previewUrl: hoveredPreviewUrl,
      sizeBytes: hoveredSizeBytes,
    });
    return lightboxOriginal.leave;
  }, [hoveredKey, hoveredOriginalUrl, hoveredPreviewUrl, hoveredSizeBytes, lightboxOriginal]);

  // Belongs to the open peek, not to one hover: moving on to a neighbor must
  // continue its download instead of cancelling it.
  const neighborPreloadRef = useRef<AbortController | null>(null);
  useEffect(() => {
    if (!isPeekOpen) return;
    const controller = new AbortController();
    neighborPreloadRef.current = controller;
    return () => controller.abort();
  }, [isPeekOpen, visibleItems]);

  // Loading a hovered image cancels the images still warming up, and nothing resumes
  // them. Once it is ready, load the images on both sides for their hover cards.
  const hoveredWholeUrl = hoveredImage?.previewUrl ?? hoveredImage?.previewFallbackUrl;
  useEffect(() => {
    if (!hoveredKey || !hoveredWholeUrl) return;
    const hover = new AbortController();
    void preloadChatImageUrl(hoveredWholeUrl, { priority: "high", signal: hover.signal }).then(() => {
      const signal = neighborPreloadRef.current?.signal;
      if (hover.signal.aborted || !signal) return;
      const media = visibleItems
        .map((item) => ({
          key: item.key,
          visual: resolveDeliverableVisual(item, attachments, driveCatalogState.entries, drivePreviewById),
        }))
        .filter(({ visual }) => visual.isImage || visual.isVideo);
      const index = media.findIndex(({ key }) => key === hoveredKey);
      for (const neighbor of [media[index + 1], media[index - 1]]) {
        if (!neighbor?.visual.isImage) continue;
        const { visual } = neighbor;
        preloadDeliverableImage(
          { ...visual, url: visual.contentUrl, fileName: visual.label },
          {
            shownAs: "thumbnail",
            attachmentId: visual.previewAttachmentId,
            priority: "idle",
            signal,
          },
        );
      }
    });
    return () => hover.abort();
  }, [
    attachments,
    driveCatalogState.entries,
    drivePreviewById,
    hoveredKey,
    hoveredWholeUrl,
    visibleItems,
  ]);

  const warmDeliverablePointerDown = useCallback(
    (item: HomeTaskDeliverable) => {
      if (item.kind === "drive-item") {
        const existingPreview =
          drivePreviewById[item.itemId] ?? driveViewer.peekItemPreview?.(item.itemId);
        const isImg = isPreviewImageResource(
          existingPreview?.name || item.label,
          existingPreview?.mimeType || item.mimeType,
        );
        preloadDriveItemViewerDialog({ includeDocumentViewer: !isImg });
        driveViewer.prefetchItemPreview(item.itemId, {
          preloadContent: true,
          priority: "high",
        });
        if (!isImg) {
          warmFileViewerForResource(
            existingPreview?.name || item.label,
            existingPreview?.mimeType || item.mimeType,
          );
        }
        return;
      }
      if (item.kind === "video") {
        preloadDriveItemViewerDialog({ includeDocumentViewer: true });
        const resolved = attachments.peekContent(item.attachmentId);
        if (!resolved?.url) {
          void attachments.prepare(item.attachmentId).catch(() => {});
        }
        return;
      }
      if (item.kind === "attachment") {
        const resolved = attachments.peekContent(item.attachmentId);
        const fileName = resolved?.fileName || item.label;
        const mimeType = resolved?.mimeType || item.mimeType;
        const isImg = isPreviewImageResource(fileName, mimeType);
        const isVid = !isImg && isVideoDeliverableMeta(fileName, mimeType);
        preloadDriveItemViewerDialog({ includeDocumentViewer: !isImg });
        if (resolved?.url || resolved?.previewUrl) {
          if (isImg) {
            const thumb = resolved.previewUrl || resolved.url;
            if (thumb) {
              void preloadChatImageUrl(thumb, {
                artifactKey: `dokod:${item.attachmentId}`,
                priority: "high",
              });
            }
          } else if (resolved.url && !isVid) {
            warmFileViewerForResource(fileName, mimeType);
            void prefetchFileContent({
              url: resolved.url,
              cacheKey:
                resourceContentCacheKey(resolved.resourceId) ??
                `attachment:${item.attachmentId}`,
              fileName,
              mimeType,
              sizeBytes: resolved.sizeBytes,
              priority: "high",
            });
          }
        } else {
          void attachments.prepare(item.attachmentId).catch(() => {});
        }
        return;
      }
      if (item.kind === "image") {
        preloadDriveItemViewerDialog({ includeDocumentViewer: false });
        const resolved = attachments.peekContent(item.attachmentId);
        const thumb = resolved?.previewUrl || resolved?.url;
        if (thumb) {
          void preloadChatImageUrl(thumb, {
            artifactKey: `dokod:${item.attachmentId}`,
            priority: "high",
          });
        } else {
          void attachments.prepare(item.attachmentId).catch(() => {});
        }
      }
    },
    [attachments, drivePreviewById, driveViewer],
  );

  const scheduleHoverOpen = useCallback(
    (key: string) => {
      onPeekCancelClose();
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (hoveredKey === key) return;
      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current);
      }
      openTimerRef.current = window.setTimeout(() => {
        openTimerRef.current = null;
        setHoveredKey(key);
      }, HOVER_OPEN_DELAY_MS);
    },
    [hoveredKey, onPeekCancelClose],
  );

  const scheduleHoverClose = useCallback((event?: ReactPointerEvent<HTMLElement>) => {
    const relatedEl =
      event?.relatedTarget instanceof Element ? event.relatedTarget : null;
    if (relatedEl?.closest(".dokod-home-task-peek__deliverable-preview")) {
      return;
    }
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setHoveredKey(null);
    }, HOVER_CLOSE_DELAY_MS);
  }, []);

  const handlePreviewFailed = useCallback(
    (attachmentId: string) => {
      attachments.markPreviewFailed(attachmentId);
    },
    [attachments],
  );

  const handleOpenItem = useCallback(
    (item: HomeTaskDeliverable) => {
      lightboxOriginal.open();
      clearHoverTimers();
      setHoveredKey(null);
      onOpenDeliverable(item);
    },
    [clearHoverTimers, lightboxOriginal, onOpenDeliverable],
  );

  const handleToggleExpand = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      playUiSound("tick", { event });
      clearHoverTimers();
      setHoveredKey(null);
      onPeekCancelClose();
      setExpanded((prev) => !prev);
    },
    [clearHoverTimers, onPeekCancelClose],
  );

  if (visibleItems.length === 0) return null;

  const resolvedEntries = visibleItems.map((item) => ({
    item,
    visual: resolveDeliverableVisual(
      item,
      attachments,
      driveCatalogState.entries,
      drivePreviewById,
    ),
  }));

  const mediaEntries = resolvedEntries.filter(
    ({ visual }) => visual.isImage || visual.isVideo,
  );
  const chipEntries = resolvedEntries.filter(
    ({ visual }) => !visual.isImage && !visual.isVideo,
  );

  const pureMediaMode = chipEntries.length === 0;
  const relaxedMedia = mediaEntries.length <= 2 && overflowCount === 0 && !expanded;
  const showChipBand =
    chipEntries.length > 0 || (!pureMediaMode && (overflowCount > 0 || canCollapse));

  return (
    <div
      className={`dokod-home-task-peek__deliverables${indented ? " is-indented" : ""}`}
      role="list"
    >
      {mediaEntries.length > 0 ? (
        <div
          className="dokod-home-task-peek__media-band"
          data-density={relaxedMedia ? "relaxed" : "grid"}
        >
          {mediaEntries.map(({ item, visual }) => (
            <MediaDeliverableTile
              key={item.key}
              item={item}
              visual={visual}
              isPeekOpen={isPeekOpen && remoteSyncEnabled}
              isHovered={hoveredKey === item.key}
              onPointerEnter={scheduleHoverOpen}
              onPointerDown={warmDeliverablePointerDown}
              onPointerLeave={scheduleHoverClose}
              onOpen={handleOpenItem}
              onPreviewFailed={handlePreviewFailed}
              onPeekCancelClose={onPeekCancelClose}
              onPeekRequestClose={onPeekRequestClose}
              onClearHoverTimers={clearHoverTimers}
              onDismissHover={dismissHover}
              onScheduleHoverClose={scheduleHoverClose}
            />
          ))}

          {pureMediaMode && overflowCount > 0 ? (
            <QuickTooltip
              side="top"
              label={t("assistant.tasksRail.peek.moreDeliverables", { count: overflowCount })}
            >
              <button
                type="button"
                className="dokod-home-task-peek__deliv-more-tile"
                aria-label={t("assistant.tasksRail.peek.moreDeliverables", {
                  count: overflowCount,
                })}
                onClick={handleToggleExpand}
              >
                <strong>+<RollingNumber value={overflowCount} identityKey={identityKey} /></strong>
                <span>{t("assistant.tasksRail.peek.expandDeliverables")}</span>
              </button>
            </QuickTooltip>
          ) : pureMediaMode && canCollapse ? (
            <button
              type="button"
              className="dokod-home-task-peek__deliv-more-tile"
              aria-label={t("assistant.tasksRail.peek.collapseDeliverables")}
              onClick={handleToggleExpand}
            >
              <strong>{t("assistant.tasksRail.peek.collapseDeliverables")}</strong>
              <span>
                <RollingText
                  identityKey={identityKey}
                  text={t("assistant.tasksRail.peek.totalDeliverables", {
                    count: deliverables.length,
                  })}
                />
              </span>
            </button>
          ) : null}
        </div>
      ) : null}

      {showChipBand ? (
        <div className="dokod-home-task-peek__chip-band">
          {chipEntries.map(({ item, visual }) => {
            const isHovered = hoveredKey === item.key;
            const fileIconKey = visual.isLink
              ? "link"
              : resolveDriveFileIconKey(visual.label, visual.mimeType);

            return (
              <button
                key={item.key}
                ref={(node) => {
                  if (node) {
                    chipAnchorByKeyRef.current.set(item.key, node);
                  } else {
                    chipAnchorByKeyRef.current.delete(item.key);
                  }
                }}
                type="button"
                role="listitem"
                className={`dokod-home-task-peek__deliv-chip${
                  isHovered ? " is-hovered" : ""
                }`}
                aria-label={visual.label}
                onPointerEnter={(event) => {
                  if (event.pointerType !== "mouse") return;
                  scheduleHoverOpen(item.key);
                }}
                onPointerDown={(event) => {
                  if (event.pointerType === "mouse" && event.button !== 0) return;
                  warmDeliverablePointerDown(item);
                }}
                onPointerLeave={(event) => {
                  if (event.pointerType !== "mouse") return;
                  scheduleHoverClose(event);
                }}
                onClick={(event) => {
                  event.stopPropagation();
                  handleOpenItem(item);
                }}
              >
                {item.kind === "web-preview" ? (
                  <WebPreviewMiniShot
                    visual={visual}
                    onPreviewFailed={handlePreviewFailed}
                  />
                ) : item.kind === "external-link" ? (
                  <OpenLinkLinedIcon
                    aria-hidden
                    size={13}
                    className="dokod-home-task-peek__deliv-icon"
                  />
                ) : visual.isFolder ? (
                  <FolderIcon
                    aria-hidden
                    size={13.5}
                    className="dokod-home-task-peek__deliv-icon"
                  />
                ) : (
                  <img
                    src={bootstrapArtifactIconUrls[fileIconKey]}
                    alt=""
                    aria-hidden="true"
                    className="dokod-home-task-peek__deliv-file-icon"
                    draggable={false}
                  />
                )}
                <span className="dokod-home-task-peek__deliv-label truncate">
                  {visual.label}
                </span>
              </button>
            );
          })}
          {(() => {
            if (!hoveredKey) return null;
            const hoveredChip = chipEntries.find(({ item }) => item.key === hoveredKey);
            if (!hoveredChip) return null;
            const anchorEl = chipAnchorByKeyRef.current.get(hoveredChip.item.key) ?? null;
            return (
              <FloatingHoverPopover
                open
                anchorElement={anchorEl}
                side="top"
                align="center"
                sideOffset={10}
                collisionPadding={12}
                className="dokod-home-task-peek__deliverable-preview"
                onDismiss={dismissHover}
                onPointerEnter={(event) => {
                  if (event.pointerType !== "mouse") return;
                  clearHoverTimers();
                  onPeekCancelClose();
                }}
                onPointerLeave={(event) => {
                  if (event.pointerType !== "mouse") return;
                  const relatedEl =
                    event.relatedTarget instanceof Element ? event.relatedTarget : null;
                  scheduleHoverClose(event);
                  if (!relatedEl?.closest(".dokod-home-task-peek")) {
                    onPeekRequestClose();
                  }
                }}
                onClick={(event) => event.stopPropagation()}
                onKeyDown={(event) => event.stopPropagation()}
              >
                <DeliverableHoverPreviewCard
                  item={hoveredChip.item}
                  visual={hoveredChip.visual}
                  hovered
                  videoFrame={null}
                  onOpen={() => handleOpenItem(hoveredChip.item)}
                  onPreviewFailed={handlePreviewFailed}
                />
              </FloatingHoverPopover>
            );
          })()}

          {!pureMediaMode && overflowCount > 0 ? (
            <QuickTooltip
              side="top"
              label={t("assistant.tasksRail.peek.moreDeliverables", { count: overflowCount })}
            >
              <button
                type="button"
                className="dokod-home-task-peek__deliv-more"
                aria-label={t("assistant.tasksRail.peek.moreDeliverables", {
                  count: overflowCount,
                })}
                onClick={handleToggleExpand}
              >
                +<RollingNumber value={overflowCount} identityKey={identityKey} />
              </button>
            </QuickTooltip>
          ) : !pureMediaMode && canCollapse ? (
            <button
              type="button"
              className="dokod-home-task-peek__deliv-more"
              aria-label={t("assistant.tasksRail.peek.collapseDeliverables")}
              onClick={handleToggleExpand}
            >
              {t("assistant.tasksRail.peek.collapseDeliverables")}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
});
