import "./outputContentPreview.css";
import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { isWorkspaceHtmlFile } from "@dokod/file-viewer/core";
import { Button } from "@dokod/ui-system/components/button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { RefreshIcon } from "@dokod/ui-system/icons";
import { useDokodI18n } from "../i18n";
import {
  isImageDecoded,
  markImageDecoded,
} from "./chat/imagePreloadCache";
import {
  driveRevisionContentCacheKey,
  resourceContentCacheKey,
} from "./fileContentPreloadCache";
import { preloadableLazy } from "./preloadableLazy";
import { SurfaceErrorBoundary } from "./SurfaceErrorBoundary";
import { useDelayedLoading } from "./useDelayedLoading";
import type { HistoricalAttachmentService } from "../modules/agent/contract";
import {
  isPreviewImageResource,
  type DriveSidebarPreviewResult,
  type IDriveItemViewer,
} from "../modules/drive/contract";
import type { AuxOutputItem } from "./outputSearchItems";

const RESOLVE_DWELL_MS = 120;
const SVG_EXT_RE = /\.svg(?:$|[?#])/i;

const outputDocumentPreview = preloadableLazy(
  () =>
    import("./OutputDocumentPreview").then((mod) => ({
      default: mod.OutputDocumentPreview,
    })),
  "officeEngine",
);
export function preloadOutputDocumentPreview() {
  void outputDocumentPreview.preload().catch(() => undefined);
}
const LazyOutputDocumentPreview = outputDocumentPreview.Component;

export type OutputPreviewTarget =
  | {
      readonly source: "attachment";
      readonly key: string;
      readonly attachmentId: string;
      readonly title: string;
      readonly mimeType?: string;
      readonly sizeBytes?: string;
      readonly forceHtml?: boolean;
      readonly forceImage?: boolean;
      readonly screenshotAttachmentId?: string;
    }
  | {
      readonly source: "drive";
      readonly key: string;
      readonly itemId: string;
      readonly title: string;
      readonly mimeType?: string;
      readonly sizeBytes?: string;
    }
  | {
      readonly source: "screenshot";
      readonly key: string;
      readonly attachmentId: string;
      readonly title: string;
    };

export type OutputPreviewAttachmentsPort = Pick<
  HistoricalAttachmentService,
  "peekContent"
> &
  Partial<Pick<HistoricalAttachmentService, "resolveContent" | "resolveDownload">>;

export type OutputPreviewDrivePort = Partial<
  Pick<IDriveItemViewer, "peekItemPreview" | "resolveItemPreview" | "download">
>;

interface ResolvedPreviewAsset {
  readonly url: string;
  readonly previewUrl?: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes?: string;
  readonly cacheKey?: string;
  readonly screenshotAttachmentId?: string;
  readonly isImage: boolean;
  readonly isHtml: boolean;
  readonly isSvg: boolean;
}

type ResolveState =
  | { readonly key: string; readonly phase: "loading" }
  | { readonly key: string; readonly phase: "ready"; readonly asset: ResolvedPreviewAsset }
  | { readonly key: string; readonly phase: "unsupported" }
  | { readonly key: string; readonly phase: "error" };

function isSvgResource(name: string, mimeType?: string): boolean {
  const normalizedMime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return normalizedMime === "image/svg+xml" || SVG_EXT_RE.test(name);
}

/** Maps an output item to its read-only preview target, or null when non-document (e.g. PR). */
export function resolveOutputPreviewTarget(
  item: AuxOutputItem,
): OutputPreviewTarget | null {
  if (item.kind === "pull-request") return null;
  if (item.kind === "drive" && item.driveItemId) {
    return {
      source: "drive",
      key: `drive:${item.driveItemId}`,
      itemId: item.driveItemId,
      title: item.title,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes,
    };
  }
  if (item.attachmentId) {
    return {
      source: "attachment",
      key: `attachment:${item.attachmentId}`,
      attachmentId: item.attachmentId,
      title: item.title,
      mimeType: item.mimeType,
      sizeBytes: item.sizeBytes,
      forceHtml: item.kind === "html",
      forceImage: item.kind === "image",
      screenshotAttachmentId: item.screenshotAttachmentId,
    };
  }
  if (item.kind === "web-preview" && item.screenshotAttachmentId) {
    return {
      source: "screenshot",
      key: `web-screenshot:${item.screenshotAttachmentId}`,
      attachmentId: item.screenshotAttachmentId,
      title: item.title,
    };
  }
  return null;
}

/** Reports whether the target can resolve read-only content with the currently injected services. */
export function canResolveOutputPreview(
  target: OutputPreviewTarget | null,
  attachments?: OutputPreviewAttachmentsPort | null,
  driveViewer?: OutputPreviewDrivePort | null,
): boolean {
  if (!target) return false;
  if (target.source === "drive") {
    return Boolean(
      driveViewer?.peekItemPreview?.(target.itemId) ||
        typeof driveViewer?.resolveItemPreview === "function",
    );
  }
  return Boolean(
    attachments?.peekContent?.(target.attachmentId) ||
      typeof attachments?.resolveContent === "function",
  );
}

function buildAttachmentAsset(
  target: Extract<OutputPreviewTarget, { source: "attachment" | "screenshot" }>,
  resolved: {
    readonly url: string;
    readonly previewUrl?: string;
    readonly fileName: string;
    readonly mimeType: string;
    readonly sizeBytes?: string;
    readonly resourceId?: string;
    readonly screenshotAttachmentId?: string;
  },
): ResolvedPreviewAsset | null {
  if (!resolved.url && !resolved.previewUrl) return null;
  const fileName = resolved.fileName || target.title;
  const mimeType =
    resolved.mimeType || (target.source === "attachment" ? target.mimeType : "") || "";
  const isSvg = isSvgResource(fileName, mimeType);
  const isImage =
    target.source === "screenshot" ||
    Boolean(target.forceImage) ||
    isPreviewImageResource(fileName, mimeType);
  const isHtml =
    target.source === "attachment" &&
    !isImage &&
    (Boolean(target.forceHtml) || isWorkspaceHtmlFile(fileName, mimeType));
  return {
    url: resolved.url || resolved.previewUrl || "",
    previewUrl: resolved.previewUrl,
    fileName,
    mimeType,
    sizeBytes:
      resolved.sizeBytes ||
      (target.source === "attachment" ? target.sizeBytes : undefined),
    cacheKey:
      resourceContentCacheKey(resolved.resourceId) ??
      `attachment:${target.attachmentId}`,
    screenshotAttachmentId:
      target.source === "attachment"
        ? target.screenshotAttachmentId || resolved.screenshotAttachmentId
        : undefined,
    isImage,
    isHtml,
    isSvg,
  };
}

function buildDriveAsset(
  target: Extract<OutputPreviewTarget, { source: "drive" }>,
  resolved: DriveSidebarPreviewResult,
): ResolvedPreviewAsset | null {
  if (
    resolved.item.kind !== "file" ||
    resolved.item.contentSourceType !== "resource" ||
    !resolved.url
  ) {
    return null;
  }
  const fileName = resolved.name || target.title;
  const mimeType = resolved.mimeType || target.mimeType || "";
  const isSvg = isSvgResource(fileName, mimeType);
  const isImage = isPreviewImageResource(fileName, mimeType);
  const isHtml = !isImage && isWorkspaceHtmlFile(fileName, mimeType);
  return {
    url: resolved.url,
    previewUrl: resolved.previewUrl,
    fileName,
    mimeType,
    sizeBytes: resolved.sizeBytes || target.sizeBytes,
    cacheKey: driveRevisionContentCacheKey(resolved.item.id, resolved.revisionId),
    isImage,
    isHtml,
    isSvg,
  };
}

function peekTargetAsset(
  target: OutputPreviewTarget,
  attachments?: OutputPreviewAttachmentsPort | null,
  driveViewer?: OutputPreviewDrivePort | null,
): ResolvedPreviewAsset | null {
  if (target.source === "drive") {
    const cached = driveViewer?.peekItemPreview?.(target.itemId);
    return cached ? buildDriveAsset(target, cached) : null;
  }
  const cached = attachments?.peekContent?.(target.attachmentId);
  return cached ? buildAttachmentAsset(target, cached) : null;
}

function PreviewImageStage({
  asset,
  title,
  onOpen,
  onForceRefresh,
  hasRefreshed,
}: {
  readonly asset: ResolvedPreviewAsset;
  readonly title: string;
  readonly onOpen?: () => void;
  readonly onForceRefresh?: () => void;
  readonly hasRefreshed: boolean;
}) {
  const { t } = useDokodI18n();
  // Prefer vector source for SVG so diagrams render crisply at any DPI; raster images prefer previewUrl first.
  const preferredUrl = asset.isSvg
    ? asset.url || asset.previewUrl || ""
    : asset.previewUrl || asset.url || "";
  const fallbackUrl =
    preferredUrl === asset.previewUrl && asset.url && asset.url !== asset.previewUrl
      ? asset.url
      : "";

  const [useFallback, setUseFallback] = useState(false);
  const [failed, setFailed] = useState(false);
  const displayUrl = useFallback && fallbackUrl ? fallbackUrl : preferredUrl;
  const [loadedUrl, setLoadedUrl] = useState(() =>
    displayUrl && isImageDecoded(displayUrl) ? displayUrl : "",
  );
  const refreshedForUrlRef = useRef<string>("");

  useEffect(() => {
    setUseFallback(false);
    setFailed(false);
    setLoadedUrl(preferredUrl && isImageDecoded(preferredUrl) ? preferredUrl : "");
  }, [preferredUrl]);

  const isLoaded = Boolean(displayUrl && (loadedUrl === displayUrl || isImageDecoded(displayUrl)));
  const showSpinner = useDelayedLoading(Boolean(displayUrl && !isLoaded && !failed), 140);

  const handleError = () => {
    if (!useFallback && fallbackUrl) {
      setUseFallback(true);
      return;
    }
    if (!hasRefreshed && onForceRefresh && refreshedForUrlRef.current !== displayUrl) {
      refreshedForUrlRef.current = displayUrl;
      onForceRefresh();
      return;
    }
    setFailed(true);
  };

  if (failed || !displayUrl) {
    return (
      <div className="dokod-search-output-state" role="alert" data-testid="palette-output-image-error">
        <p className="dokod-search-output-state__text">
          {t("common.chat.markdown.previewLoadFailed")}
        </p>
        {onForceRefresh ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setFailed(false);
              onForceRefresh();
            }}
          >
            <RefreshIcon size={12} aria-hidden />
            {t("common.actions.retry")}
          </Button>
        ) : null}
      </div>
    );
  }

  const imageNode = (
    <>
      {showSpinner ? (
        <span className="dokod-search-output-loading" aria-busy="true">
          <Spinner size={15} title={t("common.chat.markdown.previewLoading")} />
        </span>
      ) : null}
      <img
        ref={(el) => {
          if (el && el.complete && el.naturalWidth > 0) {
            markImageDecoded(displayUrl, {
              width: el.naturalWidth,
              height: el.naturalHeight,
            });
            if (loadedUrl !== displayUrl) {
              setLoadedUrl(displayUrl);
            }
          }
        }}
        src={displayUrl}
        alt={title}
        referrerPolicy="no-referrer"
        className="dokod-search-output-image"
        data-loaded={isLoaded ? "true" : "false"}
        data-svg={asset.isSvg ? "true" : undefined}
        onLoad={(event) => {
          const img = event.currentTarget;
          markImageDecoded(
            displayUrl,
            img.naturalWidth > 0 && img.naturalHeight > 0
              ? { width: img.naturalWidth, height: img.naturalHeight }
              : null,
          );
          setLoadedUrl(displayUrl);
        }}
        onError={handleError}
      />
    </>
  );

  if (onOpen) {
    return (
      <button
        type="button"
        className="dokod-search-output-image-btn"
        aria-label={t("common.chat.markdown.previewImageAria", { name: title })}
        data-testid="palette-output-image-preview"
        onMouseDown={(event) => event.preventDefault()}
        onClick={onOpen}
      >
        {imageNode}
      </button>
    );
  }

  return (
    <div
      className="dokod-search-output-image-btn"
      data-testid="palette-output-image-preview"
    >
      {imageNode}
    </div>
  );
}

/**
 * Inline content preview for Command Palette outputs (images/SVG, HTML, PDF, Markdown,
 * Office, code/text, media, Drive files, and web-preview screenshots).
 * Strictly read-only: resolves only object-storage/metadata URLs and never wakes sandboxes.
 */
export function OutputContentPreview({
  target,
  attachments,
  driveViewer,
  onOpen,
  onUnsupported,
}: {
  readonly target: OutputPreviewTarget;
  readonly attachments?: OutputPreviewAttachmentsPort | null;
  readonly driveViewer?: OutputPreviewDrivePort | null;
  readonly onOpen?: () => void;
  readonly onUnsupported?: () => void;
}) {
  const { t } = useDokodI18n();
  const [retryCount, setRetryCount] = useState(0);
  const [forceRefreshKey, setForceRefreshKey] = useState("");
  const [htmlScreenshotFallback, setHtmlScreenshotFallback] = useState<{
    readonly targetKey: string;
    readonly screenshotId: string;
  } | null>(null);
  const [unsupportedKey, setUnsupportedKey] = useState("");

  const effectiveTarget = useMemo<OutputPreviewTarget>(() => {
    if (
      target.source === "attachment" &&
      htmlScreenshotFallback?.targetKey === target.key &&
      htmlScreenshotFallback.screenshotId
    ) {
      return {
        source: "screenshot",
        key: `html-screenshot:${htmlScreenshotFallback.screenshotId}`,
        attachmentId: htmlScreenshotFallback.screenshotId,
        title: target.title,
      };
    }
    return target;
  }, [htmlScreenshotFallback, target]);

  const effectiveKey = `${effectiveTarget.key}:${retryCount}`;
  const syncAsset = useMemo(
    () =>
      forceRefreshKey === effectiveKey
        ? null
        : peekTargetAsset(effectiveTarget, attachments, driveViewer),
    [attachments, driveViewer, effectiveKey, effectiveTarget, forceRefreshKey],
  );

  const [asyncState, setAsyncState] = useState<ResolveState | null>(null);
  const [settledDocKey, setSettledDocKey] = useState(() =>
    syncAsset?.isImage ? effectiveKey : "",
  );

  useEffect(() => {
    if (syncAsset) {
      setAsyncState(null);
      return;
    }

    const canResolve =
      effectiveTarget.source === "drive"
        ? typeof driveViewer?.resolveItemPreview === "function"
        : typeof attachments?.resolveContent === "function";

    if (!canResolve) {
      setAsyncState({ key: effectiveKey, phase: "unsupported" });
      onUnsupported?.();
      return;
    }

    const controller = new AbortController();
    const forceRefresh = forceRefreshKey === effectiveKey;
    setAsyncState({ key: effectiveKey, phase: "loading" });

    const run = async () => {
      try {
        let asset: ResolvedPreviewAsset | null = null;
        if (effectiveTarget.source === "drive") {
          const resolved = await driveViewer!.resolveItemPreview!(
            effectiveTarget.itemId,
            controller.signal,
            forceRefresh ? { forceRefresh: true } : undefined,
          );
          if (controller.signal.aborted) return;
          asset = buildDriveAsset(effectiveTarget, resolved);
        } else {
          const resolved = await attachments!.resolveContent!(
            effectiveTarget.attachmentId,
            controller.signal,
            forceRefresh ? { forceRefresh: true } : undefined,
          );
          if (controller.signal.aborted) return;
          asset = buildAttachmentAsset(effectiveTarget, resolved);
        }
        if (controller.signal.aborted) return;
        if (!asset) {
          setAsyncState({ key: effectiveKey, phase: "unsupported" });
          onUnsupported?.();
          return;
        }
        setAsyncState({ key: effectiveKey, phase: "ready", asset });
      } catch {
        if (controller.signal.aborted) return;
        setAsyncState({ key: effectiveKey, phase: "error" });
      }
    };

    const delay = forceRefresh ? 0 : RESOLVE_DWELL_MS;
    if (delay === 0) {
      void run();
      return () => controller.abort();
    }
    const timer = setTimeout(() => {
      if (!controller.signal.aborted) void run();
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    attachments,
    driveViewer,
    effectiveKey,
    effectiveTarget,
    forceRefreshKey,
    onUnsupported,
    syncAsset,
  ]);

  const resolvedState: ResolveState = syncAsset
    ? { key: effectiveKey, phase: "ready", asset: syncAsset }
    : asyncState?.key === effectiveKey
      ? asyncState
      : { key: effectiveKey, phase: "loading" };

  // Dwell briefly before mounting heavy document/HTML viewers on synchronous cache hits when skimming with arrow keys.
  // Async resolutions already dwelled before fetching, so they mount immediately once ready.
  const readyAsset = resolvedState.phase === "ready" ? resolvedState.asset : null;
  const needsCachedDocDwell = Boolean(syncAsset && !syncAsset.isImage && settledDocKey !== effectiveKey);
  useEffect(() => {
    if (!needsCachedDocDwell) return;
    const timer = setTimeout(() => {
      setSettledDocKey(effectiveKey);
    }, RESOLVE_DWELL_MS);
    return () => clearTimeout(timer);
  }, [effectiveKey, needsCachedDocDwell]);

  const handleForceRefresh = useCallback(() => {
    setRetryCount((prev) => {
      const next = prev + 1;
      setForceRefreshKey(`${effectiveTarget.key}:${next}`);
      return next;
    });
  }, [effectiveTarget.key]);

  const handleDocUnsupported = useCallback(() => {
    setUnsupportedKey(effectiveKey);
    onUnsupported?.();
  }, [effectiveKey, onUnsupported]);

  const readyScreenshotId = readyAsset?.screenshotAttachmentId;
  const handleHtmlFallback = useCallback(() => {
    if (target.source === "attachment" && readyScreenshotId) {
      setHtmlScreenshotFallback({
        targetKey: target.key,
        screenshotId: readyScreenshotId,
      });
    }
  }, [readyScreenshotId, target]);

  const showResolvingSpinner = useDelayedLoading(
    resolvedState.phase === "loading" || needsCachedDocDwell,
    140,
  );

  if (resolvedState.phase === "unsupported" || unsupportedKey === effectiveKey) {
    return null;
  }

  if (resolvedState.phase === "error") {
    return (
      <div
        className="dokod-search-output-stage"
        data-preview-kind="error"
        data-testid="palette-output-stage"
      >
        <div className="dokod-search-output-state" role="alert">
          <p className="dokod-search-output-state__text">
            {t("common.chat.markdown.previewLoadFailed")}
          </p>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onMouseDown={(event) => event.preventDefault()}
            onClick={handleForceRefresh}
          >
            <RefreshIcon size={12} aria-hidden />
            {t("common.actions.retry")}
          </Button>
        </div>
      </div>
    );
  }

  if (resolvedState.phase === "loading" || !readyAsset) {
    return (
      <div
        className="dokod-search-output-stage"
        data-preview-kind="loading"
        data-testid="palette-output-stage"
        aria-busy="true"
      >
        {showResolvingSpinner ? (
          <div className="dokod-search-output-loading">
            <Spinner size={15} title={t("common.chat.markdown.previewLoading")} />
          </div>
        ) : null}
      </div>
    );
  }

  if (readyAsset.isImage) {
    return (
      <div
        className="dokod-search-output-stage dokod-search-output-stage--image"
        data-preview-kind="image"
        data-testid="palette-output-stage"
      >
        <PreviewImageStage
          asset={readyAsset}
          title={effectiveTarget.title || readyAsset.fileName}
          onOpen={onOpen}
          onForceRefresh={handleForceRefresh}
          hasRefreshed={forceRefreshKey === effectiveKey}
        />
      </div>
    );
  }

  const hasScreenshotFallback = Boolean(
    readyAsset.isHtml &&
      readyAsset.screenshotAttachmentId &&
      htmlScreenshotFallback?.targetKey !== target.key &&
      Boolean(
        attachments?.peekContent?.(readyAsset.screenshotAttachmentId) ||
          typeof attachments?.resolveContent === "function",
      ),
  );

  return (
    <div
      className="dokod-search-output-stage dokod-search-output-stage--document"
      data-preview-kind={readyAsset.isHtml ? "html" : "document"}
      data-testid="palette-output-stage"
    >
      {needsCachedDocDwell ? (
        showResolvingSpinner ? (
          <div className="dokod-search-output-loading" aria-busy="true">
            <Spinner size={15} title={t("common.chat.markdown.previewLoading")} />
          </div>
        ) : null
      ) : (
        <SurfaceErrorBoundary messageKey="common.chat.markdown.previewLoadFailed" resetKey={effectiveKey}>
          <Suspense
            fallback={
              <div className="dokod-search-output-loading" aria-busy="true">
                <Spinner size={15} title={t("common.chat.markdown.previewLoading")} />
              </div>
            }
          >
            <LazyOutputDocumentPreview
              stableKey={effectiveKey}
              cacheKey={readyAsset.cacheKey}
              fileName={readyAsset.fileName}
              mimeType={readyAsset.mimeType}
              sizeBytes={readyAsset.sizeBytes}
              url={readyAsset.url}
              forceHtml={readyAsset.isHtml}
              hasHtmlScreenshotFallback={hasScreenshotFallback}
              onUnsupported={handleDocUnsupported}
              onHtmlFallback={handleHtmlFallback}
              onReloadSource={handleForceRefresh}
            />
          </Suspense>
        </SurfaceErrorBoundary>
      )}
    </div>
  );
}
