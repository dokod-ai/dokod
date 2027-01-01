import { useEffect, useRef, useState } from "react";
import {
  FileViewer,
  type FileViewerResourceAdapter,
} from "@dokod/file-viewer/react";
import { Button } from "@dokod/ui-system/components/button";
import { DownloadIcon, FileTextIcon, ImageFileIcon } from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../../i18n";
import {
  isSelectableDocumentFile,
  scheduleLocateTextInContainer,
} from "../../../shared/chat/previewOrigin";
import { defaultFileViewerCatalog } from "../../../shared/fileViewerCatalogRuntime";
import { DelayedDocumentLoader, PortalDocumentLoader } from "../../../shared/PortalDocumentLoader";
import { useWorkbenchMediaLabels } from "../../../shared/mediaLabels";
import { useWorkbenchOfficeLabels } from "../../../shared/officeLabels";
import { useCachedFileBuffer } from "../../../shared/useCachedFileBuffer";
import { DriveViewError, isMediaResource } from "../domain/models";

export function DriveDocumentViewer({
  fileKey,
  cacheKey,
  fileName,
  mimeType,
  url,
  buffer,
  isHtml = false,
  htmlEndpoint,
  requireCatalogSupport = false,
  resources,
  locateText,
  locateLocation,
  locateRevision,
  mediaMenuItems,
  onDownload,
  onReport,
}: {
  fileKey: string;
  cacheKey?: string;
  fileName: string;
  mimeType?: string;
  url: string;
  buffer?: ArrayBuffer;
  isHtml?: boolean;
  htmlEndpoint?: string;
  requireCatalogSupport?: boolean;
  resources?: FileViewerResourceAdapter;
  locateText?: string;
  locateLocation?: string;
  locateRevision?: number;
  mediaMenuItems?: React.ReactNode;
  onDownload: () => void;
  onReport: (state: { ready?: boolean; error?: unknown }) => void;
}) {
  const { t } = useDokodI18n();
  const mediaLabels = useWorkbenchMediaLabels();
  const officeLabels = useWorkbenchOfficeLabels();
  const catalog = defaultFileViewerCatalog;
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [readyFileKey, setReadyFileKey] = useState("");
  const lastLocatedRevRef = useRef<number | null>(null);
  const { buffer: cachedBuffer, awaitingPrefetch } = useCachedFileBuffer(url, {
    enabled: Boolean(url) && !buffer,
    cacheKey,
  });
  const resolvedBuffer = buffer ?? cachedBuffer;

  const isMedia = isMediaResource(fileName, mimeType);
  const hasCatalogSupport = catalog.supports(fileName, mimeType);
  const supported = requireCatalogSupport
    ? Boolean(url || buffer) &&
      (!isHtml || Boolean(htmlEndpoint)) &&
      hasCatalogSupport
    : hasCatalogSupport;
  const canLocateDocument =
    !isHtml &&
    Boolean(locateText?.trim()) &&
    Boolean(locateRevision) &&
    isSelectableDocumentFile(fileName, mimeType);
  const viewerReady = readyFileKey === fileKey;

  useEffect(() => {
    if (!supported || awaitingPrefetch || !viewerReady || !canLocateDocument || !locateText || !locateRevision) {
      return;
    }
    if (lastLocatedRevRef.current === locateRevision) return;
    const container = hostRef.current;
    if (!container) return;

    return scheduleLocateTextInContainer(container, locateText, {
      location: locateLocation,
      onSettled: () => {
        lastLocatedRevRef.current = locateRevision;
      },
    });
  }, [awaitingPrefetch, canLocateDocument, locateLocation, locateRevision, locateText, supported, viewerReady]);

  if (!supported) {
    return (
      <section className="drive-lightbox-state-card" data-lightbox-card="true">
        <div className="drive-lightbox-empty">
          <div>
            <span aria-hidden="true">
              {isMedia ? <ImageFileIcon size={24} /> : <FileTextIcon size={24} />}
            </span>
            <h3>
              {isMedia
                ? t("drive.preview.unsupportedMediaTitle")
                : t("drive.preview.unsupportedTitle")}
            </h3>
            <p>{t("drive.preview.unsupportedDescription")}</p>
          </div>
          <Button variant="outline" onClick={onDownload}>
            <DownloadIcon size={16} />
            {t("drive.preview.downloadFile")}
          </Button>
        </div>
      </section>
    );
  }

  if (awaitingPrefetch) {
    return (
      <div className="drive-lightbox-doc-host" data-lightbox-card="true">
        <PortalDocumentLoader fileName={fileName} mimeType={mimeType} />
      </div>
    );
  }

  return (
    <div ref={hostRef} className="drive-lightbox-doc-host" data-lightbox-card="true">
      <FileViewer
        key={fileKey}
        buffer={resolvedBuffer}
        catalog={catalog}
        fileName={fileName}
        mimeType={mimeType}
        url={buffer ? undefined : url}
        resources={resources}
        variant="embedded"
        zoomControl="slider"
        zoomLabels={{
          zoom: t("drive.preview.zoom"),
          reset: t("drive.preview.zoomReset"),
        }}
        htmlLabels={{
          preview: t("drive.preview.htmlModePreview"),
          code: t("drive.preview.htmlModeCode"),
          mode: t("drive.preview.htmlModeLabel"),
          loading: t("drive.preview.htmlLoading"),
          error: t("drive.preview.htmlError"),
        }}
        mediaLabels={mediaLabels}
        officeLabels={officeLabels}
        mediaMenuItems={mediaMenuItems}
        onDownload={onDownload}
        archiveLabels={{
          empty: t("drive.preview.archiveEmpty"),
          error: t("drive.preview.archiveError"),
          loading: t("drive.preview.archiveLoading"),
          selectFile: t("drive.preview.archiveSelectFile"),
          tooLarge: t("drive.preview.archiveTooLarge"),
        }}
        className="drive-file-viewer"
        loadingFallback={
          isHtml ? (
            <DelayedDocumentLoader delayMs={150} fileName={fileName} mimeType={mimeType} />
          ) : (
            <PortalDocumentLoader fileName={fileName} mimeType={mimeType} />
          )
        }
        fallback={
          <section className="drive-lightbox-state-card" data-lightbox-card="true">
            <div className="drive-lightbox-empty">
              <div>
                <span aria-hidden="true">
                  {isMedia ? <ImageFileIcon size={24} /> : <FileTextIcon size={24} />}
                </span>
                <h3>
                  {isMedia
                    ? t("drive.preview.unsupportedMediaTitle")
                    : t("drive.preview.unsupportedTitle")}
                </h3>
                <p role="alert">{t("drive.preview.fallbackAlert")}</p>
              </div>
              <Button variant="outline" onClick={onDownload}>
                <DownloadIcon size={16} />
                {t("drive.preview.downloadFile")}
              </Button>
            </div>
          </section>
        }
        onStateChange={(next) => {
          if (next.ready && !isHtml) {
            setReadyFileKey(fileKey);
          }
          onReport({
            ready: next.ready && !isHtml,
            error:
              next.error instanceof RangeError
                ? new DriveViewError("DRIVE_PREVIEW_BUDGET_EXCEEDED")
                : next.error,
          });
        }}
      />
    </div>
  );
}
