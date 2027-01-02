import { DriveSaveAction, useDriveSave } from "./DriveSaveAction";
import { driveSaveKey, type DriveSaveSource } from "../contract";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import "./driveViewer.css";
import {
  ImageFilePreview,
  type ImageFilePreviewHandle,
  type ImageFilePreviewMetrics,
} from "@dokod/file-viewer/image";
import type { FileViewerResourceAdapter } from "@dokod/file-viewer/react";
import { isWorkspaceHtmlFile } from "@dokod/file-viewer/core";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { Button } from "@dokod/ui-system/components/button";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { PortalDocumentLoader } from "../../../shared/PortalDocumentLoader";
import {
  driveRevisionContentCacheKey,
  resourceContentCacheKey,
} from "../../../shared/fileContentPreloadCache";
import {
  isImageDecoded,
  markImageDecoded,
  peekImageMetrics,
} from "../../../shared/chat/imagePreloadCache";
import { driveDocumentViewer } from "./driveDocumentViewerPreload";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import { AssistantMonochromeIcon } from "../../../shared/WorkbenchSurfaceIcons";
import {
  DownloadIcon,
  FileTextIcon,
  FolderOpenLinedIcon,
  ImageFileIcon,
  LinkIcon,
  OpenLinkLinedIcon,
} from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { IDriveItemViewer, type DriveItem } from "../contract";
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

const LazyDriveDocumentViewer = driveDocumentViewer.Component;
export { preloadDriveDocumentViewer } from "./driveDocumentViewerPreload";

export function DriveItemViewerDialog({
  onAskAssistant,
  onAddAnnotatedImage,
  onOpenFolder,
}: {
  onAskAssistant?(item: DriveItem): void;
  onAddAnnotatedImage?(file: File): boolean | Promise<boolean>;
  onOpenFolder?(folderId: string, trashed: boolean): void;
}) {
  const { t } = useDokodI18n();
  const viewer = useService(IDriveItemViewer);
  const state = useSnapshot(viewer.store);
  const preview = state.preview;
  const item = state.item;
  const attachment = state.attachment;
  const imageUrl = state.imageUrl;
  const imageRef = useRef<ImageFilePreviewHandle | null>(null);
  const imageHostRef = useRef<HTMLDivElement | null>(null);
  const annotationRef = useRef<ImageAnnotationOverlayHandle | null>(null);
  const [annotating, setAnnotating] = useState(false);
  const [imageMetrics, setImageMetrics] =
    useState<ImageFilePreviewMetrics | null>(null);
  const [loadedImageKey, setLoadedImageKey] = useState("");
  const [failedOriginalKey, setFailedOriginalKey] = useState("");
  const [failedThumbnailUrl, setFailedThumbnailUrl] = useState("");
  const [loadedThumbnailUrl, setLoadedThumbnailUrl] = useState("");
  // The last gallery image shown, kept on screen until the next one can slide in.
  const [heldImage, setHeldImage] = useState<{
    readonly url: string;
    readonly viewKey: string;
    readonly galleryIndex: number;
  } | null>(null);

  useEffect(() => {
    if (!state.open) {
      setLoadedImageKey("");
      setFailedOriginalKey("");
      setFailedThumbnailUrl("");
      setLoadedThumbnailUrl("");
      setHeldImage(null);
    }
  }, [state.open]);

  useEffect(() => {
    if (!state.open || !item || item.kind !== "folder" || !onOpenFolder) return;
    onOpenFolder(item.id, item.state === "trashed");
    viewer.close();
  }, [state.open, item, onOpenFolder, viewer]);

  const key = preview?.key ?? "";
  const resources = useMemo<FileViewerResourceAdapter>(
    () => ({
      htmlEndpoint: preview?.htmlEndpoint,
      previewId: key,
      prepareHtml: (source, signal) =>
        viewer.preparePreviewHtml(key, source, signal),
      resolveImage: (url, signal) =>
        viewer.resolvePreviewImage(key, url, signal),
      onHtmlEvent: (event) => {
        if (event.kind === "ready") viewer.reportPreview(key, { ready: true });
        else if (event.kind === "error" || event.kind === "unhandledrejection")
          viewer.reportPreview(key, {
            error: new DriveViewError("DRIVE_PREVIEW_HTML_FAILED"),
          });
      },
    }),
    [viewer, key, preview?.htmlEndpoint],
  );

  const attachmentKey = attachment?.key ?? "";
  const attachmentIsHtml = Boolean(
    attachment && isWorkspaceHtmlFile(attachment.name, attachment.mimeType),
  );
  const attachmentResources = useMemo<FileViewerResourceAdapter | undefined>(
    () =>
      attachmentIsHtml
        ? {
            htmlEndpoint: attachment?.htmlEndpoint,
            previewId: attachmentKey,
            prepareHtml: (source, signal) =>
              viewer.prepareAttachmentHtml(attachmentKey, source, signal),
            onHtmlEvent: (event) => {
              if (event.kind === "ready") {
                viewer.reportAttachmentPreview(attachmentKey, { ready: true });
              } else if (
                event.kind === "error" ||
                event.kind === "unhandledrejection"
              ) {
                viewer.reportAttachmentPreview(attachmentKey, {
                  error: new DriveViewError("DRIVE_PREVIEW_HTML_FAILED"),
                });
              }
            },
          }
        : undefined,
    [attachment?.htmlEndpoint, attachmentIsHtml, attachmentKey, viewer],
  );

  const saveSource: DriveSaveSource | undefined = attachment?.saveSource ?? (attachment?.canSaveToDrive
    ? { kind: "attachment", id: attachment.attachmentId }
    : imageUrl?.external && /^https?:/i.test(imageUrl.url)
      ? { kind: "external", url: imageUrl.url, name: imageUrl.name } : undefined);
  const save = useDriveSave(saveSource);
  const savedAttachmentItem = save.savedItem;

  const title = imageUrl
    ? imageUrl.name || t("drive.preview.filePreview")
    : attachment
      ? attachment.name || t("drive.preview.filePreview")
      : item?.name || t("drive.preview.driveFilePreview");

  const activeName = imageUrl
    ? imageUrl.name
    : attachment
      ? attachment.name
      : preview?.source?.name ?? preview?.item.name ?? item?.name ?? "";
  const activeMime = imageUrl
    ? "image/*"
    : attachment
      ? attachment.mimeType
      : preview?.source?.contentType ?? preview?.item.contentType ?? item?.contentType;
  const activeUrl = imageUrl
    ? imageUrl.url
    : attachment
      ? attachment.url
      : preview?.url ?? "";
  const activeThumbnailUrl = attachment?.thumbnailUrl ?? preview?.thumbnailUrl;
  const activeKey = imageUrl
    ? imageUrl.key
    : attachment
      ? attachment.key
      : preview?.key ?? "";
  const isLinkItem = Boolean(
    !imageUrl && !attachment && item?.kind === "file" && item.contentSourceType === "link",
  );
  const isLoading = Boolean(state.loading || preview?.loading || attachment?.loading);
  const errorMessage =
    state.error || preview?.error || attachment?.error || imageUrl?.error || "";

  const isDirectImage = Boolean(
    !isLoading &&
      !errorMessage &&
      !isLinkItem &&
      activeUrl &&
      (Boolean(imageUrl) || isPreviewImageResource(activeName, activeMime)),
  );

  const longImage = Boolean((imageUrl ?? attachment)?.longImage);
  const artifactMetricsKey = attachment
    ? `dokod:${attachment.attachmentId}`
    : undefined;
  const displayImageMetrics =
    peekImageMetrics(activeUrl, artifactMetricsKey) ??
    (preview?.source?.width && preview?.source?.height
      ? { width: preview.source.width, height: preview.source.height }
      : null);
  const activeImageKey = activeUrl
    ? `${activeKey || activeUrl}:${activeUrl}`
    : "";
  const isImageLoaded = Boolean(
    activeImageKey &&
      failedOriginalKey !== activeImageKey &&
      (loadedImageKey === activeImageKey || isImageDecoded(activeUrl)),
  );
  const holdsImage = Boolean(
    isLoading &&
      heldImage &&
      state.galleryIndex >= 0 &&
      (!activeName || isPreviewImageResource(activeName, activeMime)),
  );
  const showBackdropPreview = Boolean(
    isDirectImage &&
      !holdsImage &&
      !heldImage &&
      !isImageLoaded &&
      activeThumbnailUrl &&
      activeThumbnailUrl !== activeUrl &&
      activeThumbnailUrl !== failedThumbnailUrl,
  );
  const isBackdropPainted =
    showBackdropPreview &&
    (loadedThumbnailUrl === activeThumbnailUrl || isImageDecoded(activeThumbnailUrl));
  const isAdjacentGalleryTransition = Boolean(
    heldImage &&
      state.galleryIndex >= 0 &&
      Math.abs(state.galleryIndex - heldImage.galleryIndex) === 1,
  );
  const showSourceLoader = useDelayedLoading(isLoading, 120);
  const showImageLoader = useDelayedLoading(
    Boolean(isDirectImage && !isImageLoaded && !isAdjacentGalleryTransition && !isBackdropPainted),
    150,
  );
  const imageUrlKey = imageUrl?.key;
  const previewKey = preview?.key;
  const reportImageStatus = useCallback((ready: boolean) => {
    const result = ready ? { ready } : { ready, error: new DriveViewError("DRIVE_PREVIEW_RENDER_FAILED") };
    if (imageUrlKey) viewer.reportImageUrlPreview(imageUrlKey, result);
    else if (attachmentKey) viewer.reportAttachmentPreview(attachmentKey, result);
    else if (previewKey) viewer.reportPreview(previewKey, result);
  }, [viewer, imageUrlKey, attachmentKey, previewKey]);

  useEffect(() => {
    // A failed original can stay behind the preview. Report a failure only if
    // the preview is also unavailable.
    if (isDirectImage && !isImageLoaded && failedOriginalKey === activeImageKey && !showBackdropPreview) {
      reportImageStatus(false);
    }
  }, [isDirectImage, isImageLoaded, failedOriginalKey, activeImageKey, showBackdropPreview, reportImageStatus]);

  useEffect(() => {
    // Keep the zoom metrics: the preview reports them only when they change, and the next
    // image may have the same size as this one.
    setAnnotating(false);
  }, [activeKey, state.open]);

  useEffect(() => {
    if (!isDirectImage && !holdsImage) setHeldImage(null);
  }, [isDirectImage, holdsImage]);

  const description = imageUrl
    ? t("drive.preview.filePreview")
    : attachment
      ? !attachment.canSaveToDrive
        ? t("drive.preview.filePreview")
        : savedAttachmentItem
          ? t("drive.preview.savedToPersonalDrive")
          : t("drive.preview.threadTempFile")
      : item?.path || t("drive.preview.driveFile");

  const actions = (
    <>
      {save.visible && !annotating ? (
        <LightboxActionButton
          label={save.label}
          icon={save.icon}
          tone={savedAttachmentItem ? "success" : undefined}
          disabled={save.saving}
          onClick={save.activate}
        />
      ) : null}
      {attachment && savedAttachmentItem && onOpenFolder ? (
        <LightboxActionButton
          label={t("drive.preview.locateInDrive")}
          icon={<FolderOpenLinedIcon size={15} />}
          onClick={() => {
            onOpenFolder(savedAttachmentItem.parentId || "root", false);
            viewer.close();
          }}
        />
      ) : null}
      {item && item.state === "active" && onAskAssistant ? (
        <LightboxActionButton
          label={t("drive.list.menu.askAssistant")}
          icon={<AssistantMonochromeIcon size={15} />}
          onClick={() => {
            onAskAssistant(item);
            viewer.close();
          }}
        />
      ) : null}
      {item && onOpenFolder ? (
        <LightboxActionButton
          label={t("drive.preview.locateInDrive")}
          icon={<FolderOpenLinedIcon size={15} />}
          onClick={() => {
            onOpenFolder(
              item.kind === "folder" ? item.id : item.parentId || "root",
              item.state === "trashed",
            );
            viewer.close();
          }}
        />
      ) : null}
      {item?.kind === "file" && item.contentSourceType === "resource" ? (
        <LightboxActionButton
          label={t("drive.preview.downloadFile")}
          icon={
            state.downloadingIds[item.id] ? (
              <Spinner size={15} />
            ) : (
              <DownloadIcon size={15} />
            )
          }
          disabled={Boolean(state.downloadingIds[item.id])}
          onClick={() => {
            if (!annotationRef.current?.downloadAnnotated()) viewer.download(item);
          }}
        />
      ) : null}
      {attachment?.url ? (
        <LightboxActionButton
          label={t("drive.preview.downloadFile")}
          icon={
            state.downloadingIds[`attachment:${attachment.attachmentId}`] ? (
              <Spinner size={15} />
            ) : (
              <DownloadIcon size={15} />
            )
          }
          disabled={Boolean(
            state.downloadingIds[`attachment:${attachment.attachmentId}`],
          )}
          onClick={() => {
            if (!annotationRef.current?.downloadAnnotated()) viewer.downloadAttachment();
          }}
        />
      ) : null}
      {/* Browsers refuse to open a data: URL as a page. */}
      {imageUrl?.url && !imageUrl.url.startsWith("data:") ? (
        <LightboxActionButton
          label={t("drive.preview.openInNewTab")}
          icon={<OpenLinkLinedIcon size={15} />}
          onClick={() => {
            window.open(imageUrl.url, "_blank", "noopener,noreferrer");
          }}
        />
      ) : null}
    </>
  );

  const canAnnotate = Boolean(
    isDirectImage && isImageLoaded && activeUrl && onAddAnnotatedImage,
  );

  return (
    <DriveLightboxFrame
      open={state.open}
      title={title}
      description={description}
      isDirectImage={isDirectImage || holdsImage}
      isLinkItem={isLinkItem}
      showImageName={Boolean((imageUrl ?? attachment)?.showImageName)}
      longImage={longImage}
      copyImageUrl={isDirectImage ? activeUrl : undefined}
      annotating={annotating && canAnnotate}
      canAnnotate={canAnnotate}
      onToggleAnnotate={() => setAnnotating((prev) => !prev)}
      imageRef={imageRef}
      imageMetrics={imageMetrics}
      galleryIndex={state.galleryIndex}
      galleryTotal={state.galleryTotal}
      onPrevious={() => viewer.goPrevious()}
      onNext={() => viewer.goNext()}
      onClose={() => viewer.close()}
      actions={actions}
      warnings={preview?.warnings}
    >
      {isLoading && !holdsImage ? (
        showSourceLoader ? (
          <div className="drive-lightbox-state-card" data-lightbox-card="true">
            <PortalDocumentLoader fileName={title} mimeType={activeMime} />
          </div>
        ) : null
      ) : errorMessage ? (
        <section className="drive-lightbox-state-card" data-lightbox-card="true">
          <WorkbenchError
            layout="block"
            className="p-4"
            title={t("drive.preview.unavailableTitle")}
            message={errorMessage}
            retryLabel={t("common.actions.reload")}
            onRetry={() => viewer.retry()}
          />
        </section>
      ) : isDirectImage || holdsImage ? (
        <div ref={imageHostRef} className="drive-lightbox-image-host relative">
          {showBackdropPreview ? (
            <img
              src={activeThumbnailUrl}
              alt=""
              referrerPolicy="no-referrer"
              className="drive-lightbox-image-placeholder"
              data-known-size={!longImage && displayImageMetrics ? "true" : undefined}
              style={
                !longImage && displayImageMetrics
                  ? ({
                      "--placeholder-natural-w": `${displayImageMetrics.width}px`,
                      "--placeholder-aspect": String(
                        displayImageMetrics.width / displayImageMetrics.height,
                      ),
                    } as CSSProperties)
                  : undefined
              }
              onLoad={() => setLoadedThumbnailUrl(activeThumbnailUrl ?? "")}
              onError={() => setFailedThumbnailUrl(activeThumbnailUrl ?? "")}
            />
          ) : null}
          {showImageLoader || (holdsImage && showSourceLoader) ? (
            <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
              <div className="drive-lightbox-state-card" data-lightbox-card="true">
                <PortalDocumentLoader
                  kind="image"
                  fileName={title}
                  mimeType={activeMime}
                />
              </div>
            </div>
          ) : null}
          <ImageFilePreview
            ref={imageRef}
            viewKey={holdsImage ? heldImage?.viewKey : activeKey}
            slideIndex={
              holdsImage
                ? heldImage?.galleryIndex
                : state.galleryIndex >= 0
                  ? state.galleryIndex
                  : undefined
            }
            isImageDecoded={isImageDecoded}
            model={{
              objectUrl: holdsImage && heldImage ? heldImage.url : activeUrl,
              title,
              ...(displayImageMetrics
                ? {
                    width: displayImageMetrics.width,
                    height: displayImageMetrics.height,
                  }
                : {}),
            }}
            referrerPolicy="no-referrer"
            zoomControl="none"
            longImage={longImage}
            onMetricsChange={setImageMetrics}
            onLoad={(size) => {
              if (holdsImage) return;
              if (activeUrl) {
                markImageDecoded(
                  activeUrl,
                  size && size.width > 0 && size.height > 0 ? size : null,
                  attachment ? `dokod:${attachment.attachmentId}` : undefined,
                );
              }
              setFailedOriginalKey("");
              setLoadedImageKey(activeImageKey);
              setHeldImage(
                state.galleryIndex >= 0
                  ? {
                      url: activeUrl,
                      viewKey: activeKey,
                      galleryIndex: state.galleryIndex,
                    }
                  : null,
              );
              reportImageStatus(true);
            }}
            onError={() => {
              if (holdsImage) return;
              setFailedOriginalKey(activeImageKey);
            }}
          />
          {annotating && canAnnotate && onAddAnnotatedImage ? (
            <ImageAnnotationOverlay
              allowDriveSave={Boolean(item || (saveSource && driveSaveKey(saveSource)))}
              ref={annotationRef}
              hostRef={imageHostRef}
              imageUrl={activeUrl}
              fileName={title}
              layoutVersion={`${activeKey}:${imageMetrics?.scale ?? ""}`}
              variant="lightbox"
              onAddToChat={async (file) => {
                const ok = await onAddAnnotatedImage(file);
                if (ok) viewer.close();
                return ok;
              }}
              onClose={() => setAnnotating(false)}
            />
          ) : null}
        </div>
      ) : attachment ? (
        <Suspense
          fallback={
            <div className="drive-lightbox-state-card" data-lightbox-card="true">
              <PortalDocumentLoader
                fileName={attachment.name}
                mimeType={attachment.mimeType}
              />
            </div>
          }
        >
          <LazyDriveDocumentViewer
            fileKey={attachment.key}
            mediaMenuItems={saveSource ? <DriveSaveAction variant="menu" input={saveSource} /> : null}
            onDownload={() => viewer.downloadAttachment()}
            cacheKey={
              resourceContentCacheKey(attachment.resourceId) ??
              `attachment:${attachment.attachmentId}`
            }
            fileName={attachment.name}
            mimeType={attachment.mimeType}
            url={attachment.url}
            buffer={attachment.buffer}
            isHtml={attachmentIsHtml}
            htmlEndpoint={attachment.htmlEndpoint}
            requireCatalogSupport
            resources={attachmentResources}
            locateText={attachmentIsHtml ? undefined : state.locateText}
            locateLocation={attachmentIsHtml ? undefined : state.locateLocation}
            locateRevision={attachmentIsHtml ? undefined : state.locateRevision}
            onReport={(next) => {
              viewer.reportAttachmentPreview(attachment.key, next);
            }}
          />
        </Suspense>
      ) : isLinkItem && item ? (
        <section className="drive-lightbox-state-card" data-lightbox-card="true">
          <div className="drive-lightbox-empty">
            <div>
              <span aria-hidden="true">
                <LinkIcon size={24} />
              </span>
              <h3>{item.name}</h3>
              <p>
                {state.linkUrl || t("drive.preview.externalLink")}
              </p>
            </div>
            {state.linkUrl ? (
              <Button
                onClick={() => {
                  window.open(state.linkUrl, "_blank", "noopener,noreferrer");
                }}
              >
                <OpenLinkLinedIcon size={16} />
                {t("drive.preview.openInNewTab")}
              </Button>
            ) : null}
          </div>
        </section>
      ) : preview?.url ? (
        <Suspense
          fallback={
            <div className="drive-lightbox-state-card" data-lightbox-card="true">
              <PortalDocumentLoader
                fileName={preview.source?.name ?? preview.item.name}
                mimeType={
                  preview.source?.contentType ?? preview.item.contentType
                }
              />
            </div>
          }
        >
          <LazyDriveDocumentViewer
            fileKey={preview.key}
            onDownload={() => viewer.download(preview.item)}
            cacheKey={driveRevisionContentCacheKey(
              preview.source?.itemId ?? preview.item.id,
              preview.source?.revisionId,
            )}
            fileName={preview.source?.name ?? preview.item.name}
            mimeType={preview.source?.contentType ?? preview.item.contentType}
            url={preview.url}
            isHtml={isWorkspaceHtmlFile(
              preview.source?.name ?? preview.item.name,
              preview.source?.contentType ?? preview.item.contentType,
            )}
            resources={resources}
            locateText={
              isWorkspaceHtmlFile(
                preview.source?.name ?? preview.item.name,
                preview.source?.contentType ?? preview.item.contentType,
              )
                ? undefined
                : state.locateText
            }
            locateLocation={
              isWorkspaceHtmlFile(
                preview.source?.name ?? preview.item.name,
                preview.source?.contentType ?? preview.item.contentType,
              )
                ? undefined
                : state.locateLocation
            }
            locateRevision={
              isWorkspaceHtmlFile(
                preview.source?.name ?? preview.item.name,
                preview.source?.contentType ?? preview.item.contentType,
              )
                ? undefined
                : state.locateRevision
            }
            onReport={(next) => {
              viewer.reportPreview(preview.key, next);
            }}
          />
        </Suspense>
      ) : (
        <section className="drive-lightbox-state-card" data-lightbox-card="true">
          <div className="drive-lightbox-empty">
            <div>
              <span aria-hidden="true">
                {isMediaResource(activeName, activeMime) ? (
                  <ImageFileIcon size={24} />
                ) : (
                  <FileTextIcon size={24} />
                )}
              </span>
              <h3>
                {isMediaResource(activeName, activeMime)
                  ? t("drive.preview.unsupportedMediaTitle")
                  : t("drive.preview.unsupportedTitle")}
              </h3>
              <p>{t("drive.preview.unsupportedDescription")}</p>
            </div>
            {item?.kind === "file" && item.contentSourceType === "resource" ? (
              <Button
                variant="outline"
                disabled={Boolean(state.downloadingIds[item.id])}
                onClick={() => viewer.download(item)}
              >
                {state.downloadingIds[item.id] ? (
                  <Spinner size={16} />
                ) : (
                  <DownloadIcon size={16} />
                )}
                {t("drive.preview.downloadFile")}
              </Button>
            ) : null}
          </div>
        </section>
      )}
    </DriveLightboxFrame>
  );
}
