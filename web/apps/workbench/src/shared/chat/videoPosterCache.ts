import { onLocalReadCacheCleared } from "../localReadCache";

export const MAX_VIDEO_POSTER_CACHE_ENTRIES = 64;
const MAX_FAILED_VIDEO_POSTER_ENTRIES = 128;
const FAILED_VIDEO_POSTER_TTL_MS = 30_000;
const MAX_CONCURRENT_VIDEO_EXTRACTIONS = 2;
const VIDEO_EXTRACT_TIMEOUT_MS = 8_000;
const VIDEO_POSTER_MAX_EDGE_PX = 480;
const VIDEO_POSTER_PLAY_NUDGE_MS = 360;

const PREVIEWABLE_VIDEO_EXTENSIONS = new Set([
  "mp4",
  "mov",
  "webm",
  "m4v",
  "ogv",
]);

export interface VideoPosterData {
  readonly posterUrl: string;
  readonly width: number;
  readonly height: number;
  readonly durationSec?: number;
}

export interface VideoPosterSizeBounds {
  readonly maxWidth: number;
  readonly maxHeight: number;
  readonly minWidth: number;
  readonly minHeight: number;
}

export interface VideoPosterDisplaySize {
  readonly width: number;
  readonly height: number;
}

export const DEFAULT_VIDEO_POSTER_BOUNDS: VideoPosterSizeBounds = {
  maxWidth: 240,
  maxHeight: 180,
  minWidth: 96,
  minHeight: 88,
};

const DEFAULT_PLACEHOLDER_SIZE: VideoPosterDisplaySize = {
  width: 192,
  height: 108,
};

function normalizedFileExtension(name?: string | null): string {
  const trimmed = name?.trim();
  if (!trimmed) return "";
  const withoutQuery = trimmed.split(/[?#]/, 1)[0] ?? "";
  const slash = Math.max(
    withoutQuery.lastIndexOf("/"),
    withoutQuery.lastIndexOf("\\"),
  );
  const base = slash >= 0 ? withoutQuery.slice(slash + 1) : withoutQuery;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

/**
 * Matches user attachments that can be rendered as video poster preview cards:
 * any `video/*` MIME type or a common browser-playable video extension.
 */
export function isPreviewableVideoAttachment(
  name?: string | null,
  mimeType?: string | null,
): boolean {
  const normalizedMime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (normalizedMime.startsWith("video/")) {
    return true;
  }
  const ext = normalizedFileExtension(name);
  return ext.length > 0 && PREVIEWABLE_VIDEO_EXTENSIONS.has(ext);
}

/**
 * Formats video duration in seconds as `m:ss` or `h:mm:ss`.
 * Returns `null` when duration is unknown or non-positive so the badge stays hidden.
 */
export function formatVideoDuration(durationSec?: number | null): string | null {
  if (
    durationSec === undefined ||
    durationSec === null ||
    !Number.isFinite(durationSec) ||
    durationSec <= 0
  ) {
    return null;
  }
  const totalSeconds = Math.max(1, Math.round(durationSec));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad2 = (value: number) => (value < 10 ? `0${value}` : String(value));
  if (hours > 0) {
    return `${hours}:${pad2(minutes)}:${pad2(seconds)}`;
  }
  return `${minutes}:${pad2(seconds)}`;
}

/**
 * Computes compact, aspect-ratio-preserving display dimensions clamped inside
 * comfortable bounds so portrait screen recordings never stretch chat bubbles.
 */
export function computeVideoPosterSize(
  naturalWidth?: number | null,
  naturalHeight?: number | null,
  bounds: VideoPosterSizeBounds = DEFAULT_VIDEO_POSTER_BOUNDS,
): VideoPosterDisplaySize {
  if (
    !naturalWidth ||
    !naturalHeight ||
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0
  ) {
    return DEFAULT_PLACEHOLDER_SIZE;
  }
  const ratio = naturalWidth / naturalHeight;
  let width = bounds.maxWidth;
  let height = width / ratio;
  if (height > bounds.maxHeight) {
    height = bounds.maxHeight;
    width = height * ratio;
  }
  const clampedWidth = Math.round(
    Math.min(bounds.maxWidth, Math.max(bounds.minWidth, width)),
  );
  const clampedHeight = Math.round(
    Math.min(bounds.maxHeight, Math.max(bounds.minHeight, height)),
  );
  return { width: clampedWidth, height: clampedHeight };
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

type VideoWithFrameCallback = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: () => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
};

/**
 * Extracts a compact JPEG first-frame thumbnail from a detached `<video>` element
 * and immediately tears down the media element and canvas backing store.
 */
export function extractFrameFromBrowserVideo(
  url: string,
  signal?: AbortSignal,
): Promise<VideoPosterData | null> {
  if (signal?.aborted || typeof document === "undefined") {
    return Promise.resolve(null);
  }

  return new Promise<VideoPosterData | null>((resolve) => {
    const video = document.createElement("video") as VideoWithFrameCallback;
    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    const isLocalScheme = url.startsWith("blob:") || url.startsWith("data:");
    if (!isLocalScheme) {
      video.crossOrigin = "anonymous";
    }

    let settled = false;
    let seekAttempted = false;
    let playNudgeAttempted = false;
    let durationSec: number | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let nudgeTimerId: ReturnType<typeof setTimeout> | null = null;
    let frameCallbackHandle: number | null = null;

    const cleanup = () => {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      if (nudgeTimerId !== null) {
        clearTimeout(nudgeTimerId);
        nudgeTimerId = null;
      }
      if (
        frameCallbackHandle !== null &&
        typeof video.cancelVideoFrameCallback === "function"
      ) {
        try {
          video.cancelVideoFrameCallback(frameCallbackHandle);
        } catch {
          // Ignore callback teardown errors on detached elements.
        }
        frameCallbackHandle = null;
      }
      signal?.removeEventListener("abort", handleAbort);
      video.removeEventListener("loadedmetadata", handleLoadedMetadata);
      video.removeEventListener("loadeddata", handleFrameReady);
      video.removeEventListener("canplay", handleFrameReady);
      video.removeEventListener("seeked", handleFrameReady);
      video.removeEventListener("timeupdate", handleTimeUpdate);
      video.removeEventListener("error", handleError);
      try {
        video.pause();
        video.removeAttribute("src");
        video.srcObject = null;
        video.load();
      } catch {
        // Ignore teardown errors on detached media elements.
      }
    };

    const finish = (result: VideoPosterData | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const handleAbort = () => {
      finish(null);
    };

    const resolveDuration = (): number | undefined =>
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : durationSec;

    const drawCurrentFrame = (): {
      posterUrl: string;
      width: number;
      height: number;
      blank: boolean;
    } | null => {
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      if (!vw || !vh) return null;
      const longestEdge = Math.max(vw, vh);
      const scale =
        longestEdge > VIDEO_POSTER_MAX_EDGE_PX
          ? VIDEO_POSTER_MAX_EDGE_PX / longestEdge
          : 1;
      const cw = Math.max(1, Math.round(vw * scale));
      const ch = Math.max(1, Math.round(vh * scale));
      const canvas = document.createElement("canvas");
      try {
        canvas.width = cw;
        canvas.height = ch;
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) return null;
        ctx.drawImage(video, 0, 0, cw, ch);
        const blank = isFrameMostlyBlank(ctx, cw, ch);
        const posterUrl = canvas.toDataURL("image/jpeg", 0.82);
        if (!posterUrl || !posterUrl.startsWith("data:image/")) return null;
        return { posterUrl, width: vw, height: vh, blank };
      } catch {
        return null;
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    };

    const captureFrame = (allowNudge: boolean) => {
      if (settled) return;
      const drawn = drawCurrentFrame();
      if (!drawn) {
        finish(null);
        return;
      }
      if (drawn.blank && allowNudge && !playNudgeAttempted) {
        playNudgeAttempted = true;
        // Detached <video preload="metadata"> in Chromium may expose an unrasterized
        // black buffer right after loadeddata/seeked; a brief muted decode nudge
        // populates the frame before pausing and releasing the decoder immediately.
        const playPromise = video.play();
        if (playPromise && typeof playPromise.catch === "function") {
          void playPromise.catch(() => {
            finish({
              posterUrl: drawn.posterUrl,
              width: drawn.width,
              height: drawn.height,
              durationSec: resolveDuration(),
            });
          });
        }
        if (typeof video.requestVideoFrameCallback === "function") {
          frameCallbackHandle = video.requestVideoFrameCallback(() => {
            frameCallbackHandle = null;
            if (settled) return;
            video.pause();
            captureFrame(false);
          });
        }
        nudgeTimerId = setTimeout(() => {
          nudgeTimerId = null;
          if (settled) return;
          video.pause();
          captureFrame(false);
        }, VIDEO_POSTER_PLAY_NUDGE_MS);
        return;
      }
      finish({
        posterUrl: drawn.posterUrl,
        width: drawn.width,
        height: drawn.height,
        durationSec: resolveDuration(),
      });
    };

    const handleError = () => {
      finish(null);
    };

    const handleLoadedMetadata = () => {
      if (settled) return;
      if (Number.isFinite(video.duration) && video.duration > 0) {
        durationSec = video.duration;
      }
      const targetTime =
        durationSec !== undefined && durationSec > 0.2
          ? Math.min(0.1, durationSec * 0.1)
          : 0;
      const canSeek =
        targetTime > 0.01 &&
        (video.seekable.length === 0 ||
          video.seekable.end(video.seekable.length - 1) >= targetTime);
      if (canSeek && !seekAttempted) {
        seekAttempted = true;
        try {
          video.currentTime = targetTime;
          return;
        } catch {
          // Fall through to capture initial frame when seeking is unavailable.
        }
      }
      if (video.readyState >= 2) {
        captureFrame(true);
      }
    };

    const handleFrameReady = () => {
      if (settled || playNudgeAttempted) return;
      if (
        seekAttempted &&
        video.currentTime === 0 &&
        durationSec !== undefined &&
        durationSec > 0.2
      ) {
        return;
      }
      if (video.readyState >= 2) {
        captureFrame(true);
      }
    };

    const handleTimeUpdate = () => {
      if (settled || !playNudgeAttempted) return;
      if (video.currentTime > 0.03 && video.readyState >= 2) {
        video.pause();
        captureFrame(false);
      }
    };

    signal?.addEventListener("abort", handleAbort, { once: true });
    timeoutId = setTimeout(() => {
      timeoutId = null;
      finish(null);
    }, VIDEO_EXTRACT_TIMEOUT_MS);

    video.addEventListener("loadedmetadata", handleLoadedMetadata);
    video.addEventListener("loadeddata", handleFrameReady);
    video.addEventListener("canplay", handleFrameReady);
    video.addEventListener("seeked", handleFrameReady);
    video.addEventListener("timeupdate", handleTimeUpdate);
    video.addEventListener("error", handleError);

    try {
      video.src = url;
      video.load();
    } catch {
      finish(null);
    }
  });
}

export type VideoPosterExtractor = (
  url: string,
  signal: AbortSignal,
) => Promise<VideoPosterData | null>;

export interface VideoPosterCacheOptions {
  readonly maxEntries?: number;
  readonly failedTtlMs?: number;
  readonly maxConcurrent?: number;
  readonly extractFrame?: VideoPosterExtractor;
  readonly revokeObjectUrl?: (url: string) => void;
  readonly now?: () => number;
}

interface InFlightVideoTask {
  readonly url: string;
  readonly generation: number;
  readonly artifactKeys: Set<string>;
  readonly controller: AbortController;
  readonly promise: Promise<VideoPosterData | null>;
  activeSubscribers: number;
  started: boolean;
  cancelled: boolean;
  resolve: (value: VideoPosterData | null) => void;
}

function defaultRevokeObjectUrl(url: string): void {
  if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
    URL.revokeObjectURL(url);
  }
}

/**
 * Bounded LRU cache and concurrency-limited scheduler for video poster frames.
 * Revokes any `blob:` poster URLs once unreferenced by both URL and artifact maps,
 * and aborts offscreen or unmounted extractions to prevent decoder leaks.
 */
export class VideoPosterCache {
  private readonly maxEntries: number;
  private readonly failedTtlMs: number;
  private readonly maxConcurrent: number;
  private readonly extractFrame: VideoPosterExtractor;
  private readonly revokeObjectUrl: (url: string) => void;
  private readonly now: () => number;

  private readonly urlCache = new Map<string, VideoPosterData>();
  private readonly artifactCache = new Map<string, VideoPosterData>();
  private readonly failedUrlCache = new Map<string, number>();
  private readonly inFlight = new Map<string, InFlightVideoTask>();
  private readonly pendingQueue: InFlightVideoTask[] = [];
  private runningCount = 0;
  private generation = 0;

  constructor(options?: VideoPosterCacheOptions) {
    this.maxEntries = Math.max(1, options?.maxEntries ?? MAX_VIDEO_POSTER_CACHE_ENTRIES);
    this.failedTtlMs = Math.max(0, options?.failedTtlMs ?? FAILED_VIDEO_POSTER_TTL_MS);
    this.maxConcurrent = Math.max(1, options?.maxConcurrent ?? MAX_CONCURRENT_VIDEO_EXTRACTIONS);
    this.extractFrame = options?.extractFrame ?? extractFrameFromBrowserVideo;
    this.revokeObjectUrl = options?.revokeObjectUrl ?? defaultRevokeObjectUrl;
    this.now = options?.now ?? (() => Date.now());
  }

  get size(): number {
    return this.urlCache.size;
  }

  get artifactSize(): number {
    return this.artifactCache.size;
  }

  private isPosterUrlReferenced(posterUrl: string): boolean {
    for (const entry of this.urlCache.values()) {
      if (entry.posterUrl === posterUrl) return true;
    }
    for (const entry of this.artifactCache.values()) {
      if (entry.posterUrl === posterUrl) return true;
    }
    return false;
  }

  private maybeRevokePosterUrl(posterUrl: string | undefined): void {
    if (!posterUrl || !posterUrl.startsWith("blob:")) return;
    if (!this.isPosterUrlReferenced(posterUrl)) {
      this.revokeObjectUrl(posterUrl);
    }
  }

  private touchAndRead(
    map: Map<string, VideoPosterData>,
    key: string,
  ): VideoPosterData | null {
    const hit = map.get(key);
    if (!hit) return null;
    map.delete(key);
    map.set(key, hit);
    return hit;
  }

  private writeBounded(
    map: Map<string, VideoPosterData>,
    key: string,
    value: VideoPosterData,
  ): void {
    const previous = map.get(key);
    if (previous) {
      map.delete(key);
    }
    map.set(key, value);
    if (previous && previous.posterUrl !== value.posterUrl) {
      this.maybeRevokePosterUrl(previous.posterUrl);
    }
    while (map.size > this.maxEntries) {
      const oldest = map.entries().next().value;
      if (!oldest) break;
      const [oldestKey, oldestValue] = oldest;
      map.delete(oldestKey);
      this.maybeRevokePosterUrl(oldestValue.posterUrl);
    }
  }

  private markUrlFailed(url: string): void {
    if (this.failedUrlCache.has(url)) {
      this.failedUrlCache.delete(url);
    }
    this.failedUrlCache.set(url, this.now());
    while (this.failedUrlCache.size > MAX_FAILED_VIDEO_POSTER_ENTRIES) {
      const oldest = this.failedUrlCache.keys().next().value;
      if (oldest === undefined) break;
      this.failedUrlCache.delete(oldest);
    }
  }

  peek(url?: string | null, artifactKey?: string | null): VideoPosterData | null {
    const trimmedUrl = url?.trim();
    const trimmedArtifact = artifactKey?.trim();
    if (trimmedUrl) {
      const byUrl = this.touchAndRead(this.urlCache, trimmedUrl);
      if (byUrl) {
        if (trimmedArtifact) {
          if (this.artifactCache.has(trimmedArtifact)) {
            this.touchAndRead(this.artifactCache, trimmedArtifact);
          } else {
            this.writeBounded(this.artifactCache, trimmedArtifact, byUrl);
          }
        }
        return byUrl;
      }
    }
    if (trimmedArtifact) {
      const byArtifact = this.touchAndRead(this.artifactCache, trimmedArtifact);
      if (byArtifact) {
        if (trimmedUrl) {
          this.writeBounded(this.urlCache, trimmedUrl, byArtifact);
        }
        return byArtifact;
      }
    }
    return null;
  }

  hasFailed(url?: string | null): boolean {
    const trimmedUrl = url?.trim();
    if (!trimmedUrl) return false;
    const failedAt = this.failedUrlCache.get(trimmedUrl);
    if (failedAt === undefined) return false;
    if (this.now() - failedAt >= this.failedTtlMs) {
      this.failedUrlCache.delete(trimmedUrl);
      return false;
    }
    return true;
  }

  store(
    url: string,
    data: VideoPosterData,
    artifactKey?: string | null,
  ): void {
    const trimmedUrl = url.trim();
    const trimmedArtifact = artifactKey?.trim();
    if (trimmedUrl) {
      this.failedUrlCache.delete(trimmedUrl);
      this.writeBounded(this.urlCache, trimmedUrl, data);
    }
    if (trimmedArtifact) {
      this.writeBounded(this.artifactCache, trimmedArtifact, data);
    }
  }

  evict(url?: string | null, artifactKey?: string | null): void {
    const trimmedUrl = url?.trim();
    const trimmedArtifact = artifactKey?.trim();
    const removedUrls: string[] = [];
    if (trimmedUrl) {
      const prev = this.urlCache.get(trimmedUrl);
      if (prev) {
        this.urlCache.delete(trimmedUrl);
        removedUrls.push(prev.posterUrl);
      }
      this.failedUrlCache.delete(trimmedUrl);
    }
    if (trimmedArtifact) {
      const prev = this.artifactCache.get(trimmedArtifact);
      if (prev) {
        this.artifactCache.delete(trimmedArtifact);
        removedUrls.push(prev.posterUrl);
      }
    }
    for (const posterUrl of removedUrls) {
      this.maybeRevokePosterUrl(posterUrl);
    }
  }

  extract(
    url: string,
    options?: {
      readonly artifactKey?: string | null;
      readonly signal?: AbortSignal;
      readonly forceRefresh?: boolean;
    },
  ): Promise<VideoPosterData | null> {
    const trimmedUrl = url.trim();
    const trimmedArtifact = options?.artifactKey?.trim() || undefined;
    const signal = options?.signal;
    if (!trimmedUrl || signal?.aborted) {
      return Promise.resolve(null);
    }
    if (!options?.forceRefresh) {
      const cached = this.peek(trimmedUrl, trimmedArtifact);
      if (cached) return Promise.resolve(cached);
      if (this.hasFailed(trimmedUrl)) return Promise.resolve(null);
    } else {
      this.failedUrlCache.delete(trimmedUrl);
    }

    let task = this.inFlight.get(trimmedUrl);
    if (!task) {
      const generation = this.generation;
      const controller = new AbortController();
      let resolveTask!: (value: VideoPosterData | null) => void;
      const promise = new Promise<VideoPosterData | null>((resolve) => {
        resolveTask = resolve;
      });
      task = {
        url: trimmedUrl,
        generation,
        artifactKeys: new Set<string>(),
        controller,
        promise,
        activeSubscribers: 0,
        started: false,
        cancelled: false,
        resolve: resolveTask,
      };
      this.inFlight.set(trimmedUrl, task);
      this.pendingQueue.push(task);
    }
    if (trimmedArtifact) {
      task.artifactKeys.add(trimmedArtifact);
    }
    task.activeSubscribers += 1;

    const currentTask = task;
    this.pumpQueue();

    if (!signal) {
      return currentTask.promise;
    }

    return new Promise<VideoPosterData | null>((resolve) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        currentTask.activeSubscribers = Math.max(0, currentTask.activeSubscribers - 1);
        if (currentTask.activeSubscribers === 0) {
          this.cancelTask(currentTask);
        }
        resolve(null);
      };
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
      void currentTask.promise.then((result) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener("abort", onAbort);
        resolve(result);
      });
    });
  }

  private cancelTask(task: InFlightVideoTask): void {
    if (task.cancelled) return;
    task.cancelled = true;
    const queueIndex = this.pendingQueue.indexOf(task);
    if (queueIndex >= 0) {
      this.pendingQueue.splice(queueIndex, 1);
    }
    if (this.inFlight.get(task.url) === task) {
      this.inFlight.delete(task.url);
    }
    task.controller.abort();
    task.resolve(null);
    if (!task.started) {
      this.pumpQueue();
    }
  }

  private pumpQueue(): void {
    while (this.runningCount < this.maxConcurrent && this.pendingQueue.length > 0) {
      const task = this.pendingQueue.shift()!;
      if (task.cancelled || task.generation !== this.generation) {
        if (this.inFlight.get(task.url) === task) {
          this.inFlight.delete(task.url);
        }
        task.resolve(null);
        continue;
      }
      task.started = true;
      this.runningCount += 1;
      void this.runTask(task);
    }
  }

  private async runTask(task: InFlightVideoTask): Promise<void> {
    let result: VideoPosterData | null = null;
    try {
      result = await this.extractFrame(task.url, task.controller.signal);
    } catch {
      result = null;
    } finally {
      this.runningCount = Math.max(0, this.runningCount - 1);
      if (this.inFlight.get(task.url) === task) {
        this.inFlight.delete(task.url);
      }
    }

    const valid =
      !task.cancelled &&
      !task.controller.signal.aborted &&
      task.generation === this.generation;

    if (!valid) {
      if (result?.posterUrl) {
        this.maybeRevokePosterUrl(result.posterUrl);
      }
      task.resolve(null);
      this.pumpQueue();
      return;
    }

    if (
      result &&
      result.posterUrl &&
      result.width > 0 &&
      result.height > 0
    ) {
      this.failedUrlCache.delete(task.url);
      this.writeBounded(this.urlCache, task.url, result);
      for (const artifactKey of task.artifactKeys) {
        this.writeBounded(this.artifactCache, artifactKey, result);
      }
      task.resolve(result);
    } else {
      if (result?.posterUrl) {
        this.maybeRevokePosterUrl(result.posterUrl);
      }
      this.markUrlFailed(task.url);
      task.resolve(null);
    }
    this.pumpQueue();
  }

  clear(): void {
    this.generation += 1;
    const blobUrlsToRevoke = new Set<string>();
    for (const entry of this.urlCache.values()) {
      if (entry.posterUrl.startsWith("blob:")) blobUrlsToRevoke.add(entry.posterUrl);
    }
    for (const entry of this.artifactCache.values()) {
      if (entry.posterUrl.startsWith("blob:")) blobUrlsToRevoke.add(entry.posterUrl);
    }
    this.urlCache.clear();
    this.artifactCache.clear();
    this.failedUrlCache.clear();
    const pending = [...this.pendingQueue];
    this.pendingQueue.length = 0;
    for (const task of pending) {
      task.cancelled = true;
      task.controller.abort();
      task.resolve(null);
    }
    for (const task of this.inFlight.values()) {
      task.cancelled = true;
      task.controller.abort();
      task.resolve(null);
    }
    this.inFlight.clear();
    for (const posterUrl of blobUrlsToRevoke) {
      this.revokeObjectUrl(posterUrl);
    }
  }
}

const defaultVideoPosterCache = new VideoPosterCache();

export function peekVideoPoster(
  url?: string | null,
  artifactKey?: string | null,
): VideoPosterData | null {
  return defaultVideoPosterCache.peek(url, artifactKey);
}

export function hasFailedVideoPoster(url?: string | null): boolean {
  return defaultVideoPosterCache.hasFailed(url);
}

export function extractVideoPoster(
  url: string,
  options?: {
    readonly artifactKey?: string | null;
    readonly signal?: AbortSignal;
    readonly forceRefresh?: boolean;
  },
): Promise<VideoPosterData | null> {
  return defaultVideoPosterCache.extract(url, options);
}

export function storeVideoPoster(
  url: string,
  data: VideoPosterData,
  artifactKey?: string | null,
): void {
  defaultVideoPosterCache.store(url, data, artifactKey);
}

export function evictVideoPoster(
  url?: string | null,
  artifactKey?: string | null,
): void {
  defaultVideoPosterCache.evict(url, artifactKey);
}

export function clearVideoPosterCache(): void {
  defaultVideoPosterCache.clear();
}

onLocalReadCacheCleared(clearVideoPosterCache);
