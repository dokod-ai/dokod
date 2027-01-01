import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { DokodServerError } from "@dokod/sdk";
import {
  artifactImageMetricsCache,
  decodedImageMetricsCache,
  isImageDecoded,
  markImageDecoded,
  setBoundedMapEntry,
} from "../imagePreloadCache";
import { AgentMarkdownArtifactContext, artifactLoaderKey, dimensions, type Content } from "./context";
import type { MediaDimensions } from "./mediaLayout";

const FAILED_ARTIFACT_CACHE_TTL_MS = 60_000;
const ARTIFACT_RESOLVE_RETRY_DELAY_MS = 300;
const PERMANENT_ARTIFACT_ERROR_CODES = new Set([
  "NOT_FOUND",
  "PERMISSION_DENIED",
  "FAILED_PRECONDITION",
  "INVALID_ARGUMENT",
]);
const failedArtifactCache = new Map<string, number>();

function isPermanentArtifactResolveError(error: unknown): boolean {
  return (
    error instanceof DokodServerError &&
    PERMANENT_ARTIFACT_ERROR_CODES.has(error.reason)
  );
}

function isArtifactRecentlyFailed(key: string): boolean {
  if (!key) return false;
  const failedAt = failedArtifactCache.get(key);
  if (failedAt === undefined) return false;
  if (Date.now() - failedAt > FAILED_ARTIFACT_CACHE_TTL_MS) {
    failedArtifactCache.delete(key);
    return false;
  }
  return true;
}

type ResolvedArtifactState = {
  content: Content | null;
  failed: boolean;
  attachRef: (element: HTMLElement | null) => void;
  handleMediaError: () => void;
  retry: () => void;
  canLoad: boolean;
};

export function afterImageDecode(img: HTMLImageElement, finish: () => void) {
  if (typeof img.decode === "function") void img.decode().catch(() => undefined).finally(finish);
  else finish();
}

export function useArtifactMediaLoader({
  id,
  scope,
  requireImage = false,
}: {
  id?: string;
  scope?: string;
  requireImage?: boolean;
}): ResolvedArtifactState {
  const files = useContext(AgentMarkdownArtifactContext);
  const access = id && scope && files?.scopeId === scope ? files : undefined;
  const resolve = access?.resolveContent;
  const peek = access?.peekContent;
  const cacheKey = artifactLoaderKey(scope, id);

  const normalize = useCallback(
    (value: Content | null | undefined): Content | null => {
      if (!value) return null;
      const mimeType = value.mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
      if (requireImage && !mimeType.startsWith("image/")) return null;
      const previewUrl =
        value.previewUrl && value.previewUrl !== value.url
          ? value.previewUrl
          : undefined;
      return { ...value, mimeType, previewUrl };
    },
    [requireImage],
  );

  const [content, setContent] = useState<Content | null>(
    () => {
      if (!id || !scope || !peek) return null;
      return normalize(peek({ artifactId: id, scopeId: scope }));
    },
  );
  const [failed, setFailed] = useState(() => {
    if (id && scope && peek && normalize(peek({ artifactId: id, scopeId: scope }))) {
      return false;
    }
    return isArtifactRecentlyFailed(cacheKey);
  });
  const [attempt, setAttempt] = useState(0);
  const autoRetried = useRef(false);
  const contentRef = useRef(content);
  contentRef.current = content;
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    autoRetried.current = false;
    setAttempt(0);
    if (id && scope && peek) {
      const cached = normalize(peek({ artifactId: id, scopeId: scope }));
      setContent(cached);
      setFailed(!cached && isArtifactRecentlyFailed(cacheKey));
    } else {
      setContent(null);
      setFailed(isArtifactRecentlyFailed(cacheKey));
    }
  }, [id, scope, peek, normalize, cacheKey]);

  // This Mac's copy of an upload stays readable for as long as it is on screen.
  const localFiles = access?.localFiles;
  const shownUrl = content?.url;
  useLayoutEffect(
    () => (id && shownUrl ? localFiles?.holdUpload(id) : undefined),
    [id, localFiles, shownUrl],
  );

  const attachRef = useCallback(
    (element: HTMLElement | null) => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      if (!element || !id || !scope || !resolve) return;

      const forceRefresh = attempt > 0;
      if (!forceRefresh && peek) {
        const cached = normalize(peek({ artifactId: id, scopeId: scope }));
        if (cached) {
          failedArtifactCache.delete(cacheKey);
          setFailed(false);
          setContent((current) =>
            current &&
            current.url === cached.url &&
            current.previewUrl === cached.previewUrl &&
            current.mimeType === cached.mimeType &&
            current.fileName === cached.fileName
              ? current
              : cached,
          );
          return;
        }
      }

      if (!forceRefresh && isArtifactRecentlyFailed(cacheKey)) {
        setFailed(true);
        return;
      }

      const controller = new AbortController();
      let started = false;
      let observer: IntersectionObserver | undefined;
      let retryTimer: ReturnType<typeof setTimeout> | undefined;
      setFailed(false);

      const attemptResolve = (allowTransientRetry: boolean) => {
        if (controller.signal.aborted) return;
        void resolve({
          artifactId: id,
          scopeId: scope,
          signal: controller.signal,
          forceRefresh: forceRefresh || !allowTransientRetry,
        })
          .then((value) => {
            if (controller.signal.aborted) return;
            const normalized = normalize(value);
            if (!normalized) {
              setBoundedMapEntry(failedArtifactCache, cacheKey, Date.now());
              setFailed(true);
              return;
            }
            failedArtifactCache.delete(cacheKey);
            setContent(normalized);
          })
          .catch((error: unknown) => {
            if (controller.signal.aborted) return;
            const permanent = isPermanentArtifactResolveError(error);
            if (!permanent && allowTransientRetry) {
              retryTimer = setTimeout(() => {
                retryTimer = undefined;
                attemptResolve(false);
              }, ARTIFACT_RESOLVE_RETRY_DELAY_MS);
              return;
            }
            if (permanent) {
              setBoundedMapEntry(failedArtifactCache, cacheKey, Date.now());
            }
            setFailed(true);
          });
      };

      const load = () => {
        if (started || controller.signal.aborted) return;
        started = true;
        observer?.disconnect();
        attemptResolve(true);
      };

      if (typeof IntersectionObserver === "undefined") {
        load();
      } else {
        const scrollRoot = element.closest(".chat-viewport");
        observer = new IntersectionObserver(
          (entries) => {
            if (entries.some((entry) => entry.isIntersecting)) load();
          },
          {
            root: scrollRoot,
            rootMargin: "1600px 0px",
          },
        );
        observer.observe(element);
      }

      cleanupRef.current = () => {
        if (retryTimer !== undefined) {
          clearTimeout(retryTimer);
          retryTimer = undefined;
        }
        observer?.disconnect();
        controller.abort();
      };
    },
    [id, scope, resolve, peek, normalize, attempt, cacheKey],
  );

  useEffect(
    () => () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    },
    [],
  );

  const handleMediaError = useCallback(() => {
    const current = contentRef.current;
    if (current?.previewUrl) {
      if (id && scope) access?.markPreviewFailed?.({ artifactId: id, scopeId: scope });
      setContent((prev) =>
        prev?.previewUrl ? { ...prev, previewUrl: undefined, topPreviewUrl: undefined } : prev,
      );
      return;
    }
    if (!autoRetried.current) {
      autoRetried.current = true;
      setContent(null);
      setAttempt((value) => value + 1);
      return;
    }
    setFailed(true);
  }, [access, id, scope]);

  const retry = useCallback(() => {
    if (cacheKey) failedArtifactCache.delete(cacheKey);
    autoRetried.current = false;
    setFailed(false);
    setContent(null);
    setAttempt((value) => value + 1);
  }, [cacheKey]);

  return {
    content,
    failed,
    attachRef,
    handleMediaError,
    retry,
    canLoad: Boolean(id && scope && resolve),
  };
}

export function usePreloadedCoverImage(
  displayUrl: string | undefined,
  options?: {
    artifactKey?: string;
    fallbackMetrics?: MediaDimensions | null;
  },
): {
  isReady: boolean;
  metrics: MediaDimensions | null;
  markLoaded: (img: HTMLImageElement) => void;
  evictCached: () => void;
} {
  const artifactKey = options?.artifactKey;
  const { width: fallbackWidth, height: fallbackHeight } = options?.fallbackMetrics ?? {};
  const fallbackMetrics = useMemo(
    () => dimensions({ width: fallbackWidth, height: fallbackHeight }),
    [fallbackWidth, fallbackHeight],
  );
  const cachedReady = isImageDecoded(displayUrl);
  const cachedMetrics =
    (displayUrl ? decodedImageMetricsCache.get(displayUrl) : undefined) ??
    (artifactKey ? artifactImageMetricsCache.get(artifactKey) : undefined) ??
    fallbackMetrics;
  const [loaded, setLoaded] = useState<{
    url: string;
    metrics: MediaDimensions | null;
  } | null>(() => (displayUrl && cachedReady ? { url: displayUrl, metrics: cachedMetrics } : null));
  const isReady = Boolean(displayUrl && (loaded?.url === displayUrl || cachedReady));
  const metrics =
    displayUrl && loaded?.url === displayUrl
      ? (loaded.metrics ?? cachedMetrics)
      : cachedMetrics;
  const markLoaded = useCallback(
    (img: HTMLImageElement) => {
      if (!displayUrl) return;
      const nextMetrics = dimensions({ width: img.naturalWidth, height: img.naturalHeight }) ?? fallbackMetrics;
      afterImageDecode(img, () => {
        markImageDecoded(displayUrl, nextMetrics, artifactKey || undefined);
        setLoaded({ url: displayUrl, metrics: nextMetrics });
      });
    },
    [displayUrl, artifactKey, fallbackMetrics],
  );
  const evictCached = useCallback(() => {
    if (displayUrl) decodedImageMetricsCache.delete(displayUrl);
  }, [displayUrl]);
  return { isReady, metrics, markLoaded, evictCached };
}

export function useArtifactCoverLoader({
  id,
  artifactId,
  scope,
}: {
  id?: string;
  artifactId?: string;
  scope: string;
}) {
  const fallbackSource = useArtifactMediaLoader({
    id: id ? undefined : artifactId,
    scope,
  });
  const effectiveId = id || fallbackSource.content?.screenshotAttachmentId;
  const resolvingFallback = Boolean(
    !id &&
      fallbackSource.canLoad &&
      !fallbackSource.failed &&
      !fallbackSource.content,
  );
  const { content, failed, attachRef, handleMediaError, canLoad } =
    useArtifactMediaLoader({ id: effectiveId, scope, requireImage: true });
  const coverKey = artifactLoaderKey(scope, effectiveId);
  const displayUrl = content ? (content.previewUrl ?? content.url) : undefined;
  const { isReady, metrics, markLoaded, evictCached } = usePreloadedCoverImage(
    displayUrl,
    {
      artifactKey: coverKey,
      fallbackMetrics: dimensions(content),
    },
  );

  return {
    resolvingFallback,
    fallbackFailed: fallbackSource.failed,
    fallbackSizeBytes: fallbackSource.content?.sizeBytes,
    fallbackAttachRef: fallbackSource.attachRef,
    canLoad,
    failed,
    attachRef,
    displayUrl,
    isReady,
    metrics,
    markLoaded,
    evictCached,
    handleMediaError,
  };
}
