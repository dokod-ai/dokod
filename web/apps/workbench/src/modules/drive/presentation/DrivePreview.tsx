import "./driveViewer.css";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  ImageFilePreview,
  type ImageFilePreviewHandle,
  type ImageFilePreviewMetrics,
} from "@dokod/file-viewer/image";
import type { FileViewerResourceAdapter } from "@dokod/file-viewer/react";
import { isWorkspaceHtmlFile } from "@dokod/file-viewer/core";
import { Button } from "@dokod/ui-system/components/button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { PortalDocumentLoader } from "../../../shared/PortalDocumentLoader";
import { driveRevisionContentCacheKey } from "../../../shared/fileContentPreloadCache";
import {
  decodedImageMetricsCache,
  isImageDecoded,
  markImageDecoded,
} from "../../../shared/chat/imagePreloadCache";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import { AssistantMonochromeIcon } from "../../../shared/WorkbenchSurfaceIcons";
import {
  DownloadIcon,
  FileTextIcon,
  ImageFileIcon,
  RefreshIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../../i18n";
import { usePaneSnapshot, usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import type { DriveItem, IDriveService } from "../contract";
import { DriveViewError, isMediaResource } from "../domain/models";
import {
  DriveLightboxFrame,
  LightboxActionButton,
  isPreviewImageResource,
} from "./DriveLightboxFrame";
import {
  ImageAnnotationOverlay,
  type ImageAnnotationOverlayHandle,
} from "../../../shared/image-annotation/ImageAnnotationOverlay";
import {
  driveDocumentViewer,
  preloadDriveDocumentViewer,
} from "./driveDocumentViewerPreload";
export { preloadDriveDocumentViewer };

export function DrivePreview({
  service,
  onAskAssistant,
  onAddAnnotatedImage,
}: {
  service: IDriveService;
  onAskAssistant?(item: DriveItem): void;
  onAddAnnotatedImage?(file: File): boolean | Promise<boolean>;
}) {
  const { t } = useDokodI18n();
  const paneVisible = usePaneVisibility();
  const state = usePaneSnapshot(service.store);
  const preview = paneVisible ? state.preview : null;
  const imageRef = useRef<ImageFilePreviewHandle | null>(null);
  const imageHostRef = useRef<HTMLDivElement | null>(null);
  const annotationRef = useRef<ImageAnnotationOverlayHandle | null>(null);
  const [annotating, setAnnotating] = useState(false);
  const [imageMetrics, setImageMetrics] =
    useState<ImageFilePreviewMetrics | null>(null);
  const [loadedImageKey, setLoadedImageKey] = useState("");
  const [failedThumbnailUrl, setFailedThumbnailUrl] = useState("");
  const [originalRequestedKey, setOriginalRequestedKey] = useState("");
  // The last gallery image shown, kept on screen until the next one can slide in.
  const [heldImage, setHeldImage] = useState<{
    readonly url: string;
    readonly viewKey: string;
    readonly galleryIndex: number;
  } | null>(null);

  useEffect(() => {
    if (!preview) {
      setLoadedImageKey("");
      setFailedThumbnailUrl("");
      setOriginalRequestedKey("");
      setHeldImage(null);
      setImageMetrics(null);
      setAnnotating(false);
    }
  }, [preview]);

  const key = preview?.key ?? "";
  const resources = useMemo<FileViewerResourceAdapter>(
    () => ({
      htmlEndpoint: preview?.htmlEndpoint,
      previewId: key,
      prepareHtml: (source, signal) =>
        service.preparePreviewHtml(key, source, signal),
      resolveImage: (url, signal) =>
        service.resolvePreviewImage(key, url, signal),
      onHtmlEvent: (event) => {
        if (event.kind === "ready") service.reportPreview(key, { ready: true });
        else if (event.kind === "error" || event.kind === "unhandledrejection")
          service.reportPreview(key, {
            error: new DriveViewError("DRIVE_PREVIEW_HTML_FAILED"),
          });
      },
    }),
    [service, key, preview?.htmlEndpoint],
  );

  const activeItems = state.searchActive
    ? state.search.items
    : state.directory.items;
  const previewableFiles = useMemo(
    () =>
      activeItems.filter(
        (entry): entry is Extract<DriveItem, { kind: "file"; contentSourceType: "resource" }> =>
          entry.kind === "file" && entry.contentSourceType === "resource",
      ),
    [activeItems],
  );
  const galleryIndex = preview
    ? previewableFiles.findIndex((entry) => entry.id === preview.item.id)
    : -1;
  const galleryTotal = galleryIndex >= 0 ? previewableFiles.length : 0;

  const fileName = preview?.source?.name ?? preview?.item.name ?? "";
  const mimeType =
    preview?.source?.contentType ?? preview?.item.contentType ?? "";
  const isTargetImage = Boolean(
    preview && isPreviewImageResource(fileName, mimeType),
  );
  const holdsImage = Boolean(
    preview &&
      preview.loading &&
      !preview.error &&
      heldImage &&
      galleryIndex >= 0 &&
      isTargetImage,
  );
  const isDirectImage = Boolean(
    preview &&
      !preview.loading &&
      !preview.error &&
      preview.url &&
      isTargetImage,
  );

  useEffect(() => {
    if (preview && !isTargetImage) {
      preloadDriveDocumentViewer();
      setLoadedImageKey("");
    }
  }, [isTargetImage, preview]);

  useEffect(() => {
    if (!isDirectImage && !holdsImage) {
      setHeldImage(null);
      setImageMetrics(null);
    }
  }, [isDirectImage, holdsImage]);

  const activeImageUrl = preview?.url ?? "";
  const activeThumbnailUrl =
    preview?.thumbnailUrl && preview.thumbnailUrl !== activeImageUrl
      ? preview.thumbnailUrl
      : "";
  const hasDistinctPreview = Boolean(
    activeThumbnailUrl &&
      activeThumbnailUrl !== activeImageUrl &&
      failedThumbnailUrl !== activeThumbnailUrl,
  );
  const showOriginalImage =
    !hasDistinctPreview ||
    (Boolean(key) && originalRequestedKey === key) ||
    isImageDecoded(activeImageUrl);
  const displayImageUrl = showOriginalImage ? activeImageUrl : activeThumbnailUrl;
  const decodedImageMetrics = displayImageUrl
    ? decodedImageMetricsCache.get(displayImageUrl) ?? null
    : null;
  const displayImageMetrics =
    decodedImageMetrics ??
    (showOriginalImage && preview?.source?.width && preview?.source?.height
      ? { width: preview.source.width, height: preview.source.height }
      : null);
  const activeImageKey =
    preview && displayImageUrl ? `${preview.key}:${displayImageUrl}` : "";
  const isImageLoaded = Boolean(
    activeImageKey && (loadedImageKey === activeImageKey || isImageDecoded(displayImageUrl)),
  );
  const isAdjacentGalleryTransition = Boolean(
    heldImage &&
      galleryIndex >= 0 &&
      Math.abs(galleryIndex - heldImage.galleryIndex) === 1,
  );
  const isUpgradingCurrentImage = Boolean(
    heldImage && preview && heldImage.viewKey === preview.key,
  );
  const showSourceLoader = useDelayedLoading(
    Boolean(preview && preview.loading),
    120,
  );
  const showImageLoader = useDelayedLoading(
    Boolean(
      isDirectImage &&
        !holdsImage &&
        displayImageUrl &&
        !isImageLoaded &&
        !isAdjacentGalleryTransition &&
        !isUpgradingCurrentImage,
    ),
    150,
  );

  useEffect(() => {
    // Keep the zoom metrics across image switches: the preview reports them only when they change.
    setAnnotating(false);
  }, [key]);

  const isDownloading = Boolean(
    preview && state.downloadingIds[preview.item.id],
  );

  const actions = preview ? (
    <>
      {preview.item.state === "active" && onAskAssistant ? (
        <LightboxActionButton
          label={t("drive.list.menu.askAssistant")}
          icon={<AssistantMonochromeIcon size={15} />}
          onClick={() => {
            onAskAssistant(preview.item);
            service.closePreview();
          }}
        />
      ) : null}
      <LightboxActionButton
        label={t("drive.preview.downloadFile")}
        icon={isDownloading ? <Spinner size={15} /> : <DownloadIcon size={15} />}
        disabled={isDownloading}
        onClick={() => {
          if (!annotationRef.current?.downloadAnnotated()) service.download(preview.item);
        }}
      />
    </>
  ) : null;

  const canAnnotate = Boolean(
    isDirectImage && !holdsImage && isImageLoaded && activeImageUrl && onAddAnnotatedImage,
  );

  return (
    <DriveLightboxFrame
      open={Boolean(preview)}
      title={preview?.item.name || t("drive.preview.filePreview")}
      description={preview?.item.path || t("drive.preview.filePreview")}
      isDirectImage={isDirectImage || holdsImage}
      copyImageUrl={isDirectImage && preview?.url ? preview.url : undefined}
      annotating={annotating && canAnnotate}
      canAnnotate={canAnnotate}
      onToggleAnnotate={() => setAnnotating((prev) => !prev)}
      imageRef={imageRef}
      imageMetrics={imageMetrics}
      galleryIndex={galleryIndex}
      galleryTotal={galleryTotal}
      onPrevious={
        galleryIndex > 0
          ? () => {
              const target = previewableFiles[galleryIndex - 1];
              if (target) service.openFile(target);
            }
          : undefined
      }
      onNext={
        galleryIndex >= 0 && galleryIndex < galleryTotal - 1
          ? () => {
              const target = previewableFiles[galleryIndex + 1];
              if (target) service.openFile(target);
            }
          : undefined
      }
      onClose={() => service.closePreview()}
      actions={actions}
      warnings={preview?.warnings}
    >
      {preview ? (
        preview.loading && !holdsImage ? (
          showSourceLoader ? (
            <div className="drive-lightbox-state-card" data-lightbox-card="true">
              <PortalDocumentLoader
                fileName={preview.item.name}
                mimeType={mimeType}
              />
            </div>
          ) : null
        ) : preview.error ? (
          <section className="drive-lightbox-state-card" data-lightbox-card="true">
            <div className="drive-lightbox-empty">
              <div>
                <span aria-hidden="true">
                  <WarningLinedIcon size={24} />
                </span>
                <h3>{t("drive.preview.unavailableTitle")}</h3>
                <p>{t(preview.error)}</p>
              </div>
              <Button
                variant="outline"
                onClick={() => service.retryPreview()}
              >
                <RefreshIcon size={16} />
                {t("common.actions.reload")}
              </Button>
            </div>
          </section>
        ) : (isDirectImage && displayImageUrl) || holdsImage ? (
          <div ref={imageHostRef} className="drive-lightbox-image-host relative">
            {showImageLoader || (holdsImage && showSourceLoader) ? (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
                <div className="drive-lightbox-state-card" data-lightbox-card="true">
                  <PortalDocumentLoader
                    kind="image"
                    fileName={preview.item.name}
                    mimeType={mimeType}
                  />
                </div>
              </div>
            ) : null}
            <ImageFilePreview
              ref={imageRef}
              viewKey={holdsImage ? heldImage?.viewKey : preview.key}
              slideIndex={
                holdsImage
                  ? heldImage?.galleryIndex
                  : galleryIndex >= 0
                    ? galleryIndex
                    : undefined
              }
              isImageDecoded={isImageDecoded}
              model={{
                objectUrl: holdsImage && heldImage ? heldImage.url : displayImageUrl,
                title: preview.item.name,
                ...(!holdsImage && displayImageMetrics
                  ? {
                      width: displayImageMetrics.width,
                      height: displayImageMetrics.height,
                    }
                  : {}),
              }}
              referrerPolicy="no-referrer"
              zoomControl="none"
              onMetricsChange={(nextMetrics) => {
                setImageMetrics(nextMetrics);
                if (
                  !holdsImage &&
                  hasDistinctPreview &&
                  !showOriginalImage &&
                  nextMetrics.decoded &&
                  key &&
                  nextMetrics.scale !== null &&
                  nextMetrics.scale > 1.005
                ) {
                  setOriginalRequestedKey(key);
                }
              }}
              onLoad={(size) => {
                if (holdsImage) return;
                if (displayImageUrl) {
                  markImageDecoded(
                    displayImageUrl,
                    size && size.width > 0 && size.height > 0 ? size : null,
                  );
                }
                setLoadedImageKey(activeImageKey);
                setHeldImage(
                  galleryIndex >= 0 && displayImageUrl
                    ? {
                        url: displayImageUrl,
                        viewKey: preview.key,
                        galleryIndex,
                      }
                    : null,
                );
                service.reportPreview(preview.key, { ready: true });
              }}
              onError={() => {
                if (holdsImage) return;
                if (!showOriginalImage && activeThumbnailUrl) {
                  setFailedThumbnailUrl(activeThumbnailUrl);
                  return;
                }
                service.reportPreview(preview.key, {
                  ready: false,
                  error: new DriveViewError("DRIVE_PREVIEW_RENDER_FAILED"),
                });
              }}
            />
            {annotating && canAnnotate && onAddAnnotatedImage ? (
              <ImageAnnotationOverlay
                ref={annotationRef}
                hostRef={imageHostRef}
                imageUrl={activeImageUrl}
                fallbackImageUrl={displayImageUrl !== activeImageUrl ? displayImageUrl : undefined}
                fileName={preview.item.name}
                layoutVersion={`${key}:${imageMetrics?.scale ?? ""}`}
                variant="lightbox"
                onAddToChat={async (file) => {
                  const ok = await onAddAnnotatedImage(file);
                  if (ok) service.closePreview();
                  return ok;
                }}
                onClose={() => setAnnotating(false)}
              />
            ) : null}
          </div>
        ) : preview.url ? (
          <Suspense
            fallback={
              <div className="drive-lightbox-state-card" data-lightbox-card="true">
                <PortalDocumentLoader fileName={fileName} mimeType={mimeType} />
              </div>
            }
          >
            <driveDocumentViewer.Component
              fileKey={preview.key}
              onDownload={() => service.download(preview.item)}
              cacheKey={driveRevisionContentCacheKey(
                preview.source?.itemId ?? preview.item.id,
                preview.source?.revisionId,
              )}
              fileName={fileName}
              mimeType={mimeType}
              url={preview.url}
              isHtml={isWorkspaceHtmlFile(fileName, mimeType)}
              resources={resources}
              onReport={(next) => {
                service.reportPreview(preview.key, next);
              }}
            />
          </Suspense>
        ) : (
          <section className="drive-lightbox-state-card" data-lightbox-card="true">
            <div className="drive-lightbox-empty">
              <div>
                <span aria-hidden="true">
                  {isMediaResource(fileName, mimeType) ? (
                    <ImageFileIcon size={24} />
                  ) : (
                    <FileTextIcon size={24} />
                  )}
                </span>
                <h3>
                  {isMediaResource(fileName, mimeType)
                    ? t("drive.preview.unsupportedMediaTitle")
                    : t("drive.preview.unsupportedTitle")}
                </h3>
                <p>{t("drive.preview.unsupportedDescription")}</p>
              </div>
              <Button
                variant="outline"
                disabled={isDownloading}
                onClick={() => service.download(preview.item)}
              >
                {isDownloading ? <Spinner size={16} /> : <DownloadIcon size={16} />}
                {t("drive.preview.downloadFile")}
              </Button>
            </div>
          </section>
        )
      ) : null}
    </DriveLightboxFrame>
  );
}
