import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Snapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { toast } from "@dokod/ui-system/components/sonner";
import { PencilLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import {
  CheckIcon,
  CopyIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "@dokod/ui-system/icons/system-icons";
import {
  ImageFilePreview,
  type ImageFilePreviewHandle,
  type ImageFilePreviewMetrics,
} from "@dokod/file-viewer/react";
import { copyImageUrlToClipboard } from "../../../shared/copyImage";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { DelayedDocumentLoader } from "../../../shared/PortalDocumentLoader";
import { useShortcuts } from "../../../shared/useShortcuts";
import {
  decodedImageMetricsCache,
  isImageDecoded,
  markImageDecoded,
} from "../../../shared/chat/imagePreloadCache";
import {
  ImageAnnotationOverlay,
  type ImageAnnotationOverlayHandle,
} from "../../../shared/image-annotation/ImageAnnotationOverlay";
import { useDokodI18n } from "../../../i18n";
import { IWebsiteAnnotations, type WebsiteAnnotationsSnapshot } from "../contract";
import { PRESSED_TOOL_CLASS, PreviewToolButton } from "./PreviewPanelChrome";

const IconTooltip = QuickTooltip;

/**
 * The image viewer of the preview panel: loading, thumbnail, zoom, copy and annotation. A hook,
 * because its tools sit in the panel's header and its state must outlast the panel's loading and
 * error notices, which take the place of the image.
 */
export function useImagePreview({
  stableKey,
  reloadVersion,
  imageMode,
  sourceReady,
  name,
  mimeType,
  mediaWidth,
  mediaHeight,
  url,
  resolveUrl,
  thumbnailUrl,
  visible,
  annotationState,
  annotationThreadId,
  allowDriveSave,
  lifetimeRef,
  onReload,
  onMediaLoad,
  onMediaError,
}: {
  stableKey: string;
  reloadVersion: number;
  imageMode: boolean;
  /** The panel has a link and neither loads nor failed. */
  sourceReady: boolean;
  name: string;
  mimeType?: string;
  mediaWidth?: number;
  mediaHeight?: number;
  url: string;
  resolveUrl?(signal: AbortSignal): Promise<string>;
  thumbnailUrl?: string;
  visible: boolean;
  annotationState: Snapshot<WebsiteAnnotationsSnapshot>;
  annotationThreadId: string;
  allowDriveSave: boolean;
  /** Aborted when the panel goes away. */
  lifetimeRef: RefObject<AbortController | null>;
  onReload?: () => void;
  onMediaLoad?: () => void;
  onMediaError?: () => boolean;
}) {
  const { t } = useDokodI18n();
  const annotations = useService(IWebsiteAnnotations);
  const imageRef = useRef<ImageFilePreviewHandle | null>(null);
  const shortcuts = useShortcuts();
  const imageStageRef = useRef<HTMLDivElement | null>(null);
  const [annotatingUrl, setAnnotatingUrl] = useState("");
  const annotating = Boolean(annotatingUrl);
  const [metricsState, setMetricsState] = useState<{
    key: string;
    value: ImageFilePreviewMetrics;
  } | null>(null);
  const [loadedImageKey, setLoadedImageKey] = useState("");
  const [errorImageKey, setErrorImageKey] = useState("");
  const [hiddenErrorKey, setHiddenErrorKey] = useState("");
  const [loadedThumbnailUrl, setLoadedThumbnailUrl] = useState("");
  const [failedThumbnailUrl, setFailedThumbnailUrl] = useState("");
  const [imageCopied, setImageCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  const imageLoadKey = url ? `${url}::${reloadVersion}` : "";
  const metrics = Boolean(imageLoadKey) && metricsState?.key === imageLoadKey ? metricsState.value : null;
  const imageLoaded = Boolean(
    imageLoadKey &&
      (loadedImageKey === imageLoadKey || (reloadVersion === 0 && isImageDecoded(url))),
  );
  const imageLoadError = Boolean(imageLoadKey) && errorImageKey === imageLoadKey;
  const thumbnailFailed = Boolean(thumbnailUrl) && failedThumbnailUrl === thumbnailUrl;
  const thumbnailReady = Boolean(
    thumbnailUrl &&
      (loadedThumbnailUrl === thumbnailUrl || isImageDecoded(thumbnailUrl)) &&
      !thumbnailFailed,
  );

  const ready = sourceReady && !imageLoadError;
  const canZoomOut =
    metrics?.scale !== null &&
    metrics?.minScale !== null &&
    metrics !== null &&
    metrics.scale > metrics.minScale + 0.005;
  const canZoomIn =
    metrics?.scale !== null &&
    metrics !== null &&
    metrics.scale < metrics.maxScale - 0.005;

  useEffect(() => {
    setImageCopied(false);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, [url]);

  const currentUrl = useCallback(async () => {
    const signal = lifetimeRef.current?.signal;
    if (!resolveUrl || !signal || url.startsWith("blob:")) return url;
    try {
      return (await resolveUrl(signal)) || url;
    } catch {
      return url;
    }
  }, [resolveUrl, url]);

  const handleCopyImage = useCallback(async () => {
    if (!url) return;
    try {
      const ok = await copyImageUrlToClipboard(await currentUrl());
      if (!ok) {
        toast.error(t("drive.preview.copyImageFailed"));
        return;
      }
      setImageCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setImageCopied(false);
      }, 1500);
    } catch {
      toast.error(t("drive.preview.copyImageFailed"));
    }
  }, [currentUrl, t, url]);

  const annotationRef = useRef<ImageAnnotationOverlayHandle | null>(null);

  const handleImageError = useCallback(() => {
    if (!visible) {
      if (imageLoadKey) setHiddenErrorKey(imageLoadKey);
      return;
    }
    if (onMediaError?.()) return;
    if (imageLoadKey) setErrorImageKey(imageLoadKey);
  }, [imageLoadKey, onMediaError, visible]);

  useEffect(() => {
    if (!visible || !imageLoadKey || hiddenErrorKey !== imageLoadKey) return;
    setHiddenErrorKey("");
    if (!onMediaError?.()) {
      onReload?.();
    }
  }, [hiddenErrorKey, imageLoadKey, onMediaError, onReload, visible]);

  const canCopyImageReady = ready && imageMode && Boolean(url);
  const canAnnotateImage = Boolean(
    ready &&
      imageMode &&
      imageLoaded &&
      url &&
      annotationThreadId &&
      annotationState.attachableThreadIds.includes(annotationThreadId),
  );
  useEffect(() => {
    if (!visible || !canAnnotateImage) {
      setAnnotatingUrl("");
    }
  }, [canAnnotateImage, imageLoadKey, visible]);

  const zoomShortcuts = visible && imageMode && ready && !annotating;
  useEffect(() => {
    if (!zoomShortcuts) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
      if (
        document.querySelector(
          '[role="dialog"][data-state="open"]:not([data-modal="false"]), [role="alertdialog"][data-state="open"], .drive-lightbox-shell',
        )
      ) {
        return;
      }
      const action = shortcuts.action(event);
      if (action === "zoomIn" || action === "zoomInAlt") imageRef.current?.zoomIn();
      else if (action === "zoomOut") imageRef.current?.zoomOut();
      else if (action === "resetZoom") imageRef.current?.reset();
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [shortcuts, zoomShortcuts]);

  const imageTools = (
    <>
      {canAnnotateImage ? (
        <PreviewToolButton
          label={t("drive.preview.annotate.annotateImage")}
          aria-pressed={annotating}
          data-action="toggle-image-annotate"
          className={annotating ? PRESSED_TOOL_CLASS : undefined}
          onClick={() => {
            if (annotating) {
              setAnnotatingUrl("");
              return;
            }
            void currentUrl().then((target) => {
              if (!lifetimeRef.current?.signal.aborted) setAnnotatingUrl(target);
            });
          }}
        >
          <PencilLinedIcon aria-hidden size={15} />
        </PreviewToolButton>
      ) : null}
      {canCopyImageReady ? (
        <PreviewToolButton
          label={t("drive.preview.copyImage")}
          tooltip={imageCopied ? t("drive.preview.imageCopied") : t("drive.preview.copyImage")}
          className={imageCopied ? "text-[var(--status-success-strong)]" : undefined}
          onClick={() => void handleCopyImage()}
        >
          {imageCopied ? <CheckIcon aria-hidden size={15} /> : <CopyIcon aria-hidden size={15} />}
        </PreviewToolButton>
      ) : null}
    </>
  );

  const renderImage = (): ReactNode => (
    <div
      ref={imageStageRef}
      className="relative size-full outline-none"
      tabIndex={0}
    >
      <ImageFilePreview
        ref={imageRef}
        key={`${stableKey}:${reloadVersion}`}
        viewKey={`${stableKey}:${reloadVersion}`}
        isImageDecoded={isImageDecoded}
        model={{
          objectUrl: url,
          title: name,
          ...(() => {
            const cached = url ? decodedImageMetricsCache.get(url) : null;
            if (cached) return { width: cached.width, height: cached.height };
            if (mediaWidth && mediaHeight) return { width: mediaWidth, height: mediaHeight };
            return {};
          })(),
        }}
        referrerPolicy="no-referrer"
        zoomControl="none"
        onLoad={(size) => {
          if (url) {
            markImageDecoded(
              url,
              size && size.width > 0 && size.height > 0 ? size : null,
            );
          }
          setLoadedImageKey(imageLoadKey);
          setErrorImageKey((current) => (current === imageLoadKey ? "" : current));
          setHiddenErrorKey((current) => (current === imageLoadKey ? "" : current));
          onMediaLoad?.();
        }}
        onMetricsChange={(value) => {
          setMetricsState({ key: imageLoadKey, value });
        }}
        onError={handleImageError}
      />
      {thumbnailUrl && !thumbnailFailed && !imageLoaded ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-3 sm:p-6"
        >
          <img
            ref={(el) => {
              if (el && el.complete && el.naturalWidth > 0) {
                setLoadedThumbnailUrl(thumbnailUrl);
              }
            }}
            src={thumbnailUrl}
            alt=""
            referrerPolicy="no-referrer"
            onLoad={() => setLoadedThumbnailUrl(thumbnailUrl)}
            onError={() => {
              if (thumbnailUrl) setFailedThumbnailUrl(thumbnailUrl);
            }}
            className={`max-h-full max-w-full rounded-md bg-[var(--background-fronted)] object-contain shadow-panel transition-opacity duration-150 ${
              thumbnailReady ? "opacity-100" : "opacity-0"
            }`}
          />
        </div>
      ) : null}
      {annotating && canAnnotateImage ? (
        <ImageAnnotationOverlay
          allowDriveSave={allowDriveSave}
          ref={annotationRef}
          hostRef={imageStageRef}
          imageUrl={annotatingUrl}
          fallbackImageUrl={thumbnailUrl}
          fileName={name}
          layoutVersion={`${imageLoadKey}:${metrics?.scale ?? ""}`}
          variant="sidebar"
          onAddToChat={(file) => annotations.attachFiles(annotationThreadId, [file])}
          onClose={() => setAnnotatingUrl("")}
        />
      ) : null}
      {!annotating && ready && imageLoaded ? (
        <div
          role="toolbar"
          aria-label={t("workspaces.preview.attachment.zoomScaleAria")}
          className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-0.5 rounded-full border border-[var(--border-1)] bg-[var(--popover)]/92 px-1.5 py-1 shadow-[var(--shadow-popover)] backdrop-blur-md"
        >
          <IconTooltip label={t("workspaces.preview.attachment.zoomOut")} side="top">
            <BareIconButton
              size="sm"
              aria-label={t("workspaces.preview.attachment.zoomOut")}
              title=""
              disabled={!canZoomOut}
              onClick={() => imageRef.current?.zoomOut()}
            >
              <ZoomOutIcon aria-hidden size={15} />
            </BareIconButton>
          </IconTooltip>
          <IconTooltip
            label={
              metrics?.isAtFitScale
                ? t("workspaces.preview.attachment.showActualSize")
                : t("workspaces.preview.attachment.fitToWindow")
            }
            side="top"
          >
            <button
              type="button"
              className="min-w-11 cursor-pointer rounded-full border-0 bg-transparent px-1.5 py-0.5 text-center type-meta-strong tabular-nums text-[var(--text-secondary)] transition-[background-color,color,transform] duration-[var(--duration-press)] ease-[var(--ease-detent)] hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)] active:scale-[0.96] disabled:cursor-default disabled:opacity-50"
              aria-label={
                metrics?.scalePercent
                  ? t("workspaces.preview.attachment.zoomPercentAria", { percent: metrics.scalePercent })
                  : t("workspaces.preview.attachment.zoomScaleAria")
              }
              disabled={metrics?.scalePercent === null || metrics === null}
              onClick={() => imageRef.current?.toggleActualSize()}
            >
              {metrics?.scalePercent !== null && metrics !== null ? (
                <>
                  <RollingNumber value={metrics.scalePercent} identityKey={stableKey} />%
                </>
              ) : (
                "100%"
              )}
            </button>
          </IconTooltip>
          <IconTooltip label={t("workspaces.preview.attachment.zoomIn")} side="top">
            <BareIconButton
              size="sm"
              aria-label={t("workspaces.preview.attachment.zoomIn")}
              title=""
              disabled={!canZoomIn}
              onClick={() => imageRef.current?.zoomIn()}
            >
              <ZoomInIcon aria-hidden size={15} />
            </BareIconButton>
          </IconTooltip>
        </div>
      ) : null}
      {!imageLoaded && !thumbnailReady ? (
        <div className="pointer-events-none absolute inset-0 z-20">
          <DelayedDocumentLoader kind="image" fileName={name} mimeType={mimeType} />
        </div>
      ) : null}
    </div>
  );

  return { imageLoadError, metrics, annotating, annotationRef, imageTools, renderImage };
}
