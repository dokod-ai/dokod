import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { isWorkspaceHtmlFile } from "@dokod/file-viewer/core";
import {
  FileViewer,
  type FileViewerResourceAdapter,
} from "@dokod/file-viewer/react";
import { Button } from "@dokod/ui-system/components/button";
import { RefreshIcon } from "@dokod/ui-system/icons";
import { useDokodI18n } from "../i18n";
import { errorMessage } from "./errors";
import {
  isPrefetchableDocumentContent,
  prefetchFileContent,
} from "./fileContentPreloadCache";
import { defaultFileViewerCatalog } from "./fileViewerCatalogRuntime";
import {
  peekHtmlPreviewEndpoint,
  prepareStandaloneHtmlPreview,
  resolveHtmlPreviewEndpoint,
  validateHtmlPreviewTarget,
} from "./htmlPreview";
import { useWorkbenchMediaLabels } from "./mediaLabels";
import { useWorkbenchOfficeLabels } from "./officeLabels";
import { DelayedDocumentLoader, PortalDocumentLoader } from "./PortalDocumentLoader";
import { useCachedFileBuffer } from "./useCachedFileBuffer";
import { signalTelemetry } from "./telemetry/signals";
import { useDelayedLoading } from "./useDelayedLoading";

const catalog = defaultFileViewerCatalog;

interface DocumentViewerErrorBoundaryProps {
  readonly resetKey: string;
  readonly fallbackText: string;
  readonly retryLabel: string;
  readonly onRetry: () => void;
  readonly children: ReactNode;
}

interface DocumentViewerErrorBoundaryState {
  readonly hasError: boolean;
}

class DocumentViewerErrorBoundary extends Component<
  DocumentViewerErrorBoundaryProps,
  DocumentViewerErrorBoundaryState
> {
  override state: DocumentViewerErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): DocumentViewerErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error): void {
    signalTelemetry("runtime_error", { source: "doc_viewer_boundary", error });
  }

  override componentDidUpdate(prevProps: DocumentViewerErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  private readonly handleRetry = () => {
    this.setState({ hasError: false });
    this.props.onRetry();
  };

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div className="dokod-search-output-state" role="alert">
          <p className="dokod-search-output-state__text">{this.props.fallbackText}</p>
          <Button
            type="button"
            size="xs"
            variant="outline"
            onMouseDown={(event) => event.preventDefault()}
            onClick={this.handleRetry}
          >
            <RefreshIcon size={12} aria-hidden />
            {this.props.retryLabel}
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

export interface OutputDocumentPreviewProps {
  readonly stableKey: string;
  readonly cacheKey?: string;
  readonly fileName: string;
  readonly mimeType?: string;
  readonly sizeBytes?: string;
  readonly url: string;
  readonly forceHtml?: boolean;
  readonly hasHtmlScreenshotFallback?: boolean;
  readonly onUnsupported?: () => void;
  readonly onHtmlFallback?: () => void;
  readonly onReloadSource?: () => void;
}

/**
 * Lazy-loaded embedded document & HTML preview for the Command Palette right pane.
 * Mirrors AttachmentPreviewPanel / DriveDocumentViewer using read-only URLs only.
 */
export function OutputDocumentPreview({
  stableKey,
  cacheKey,
  fileName,
  mimeType,
  sizeBytes,
  url,
  forceHtml = false,
  hasHtmlScreenshotFallback = false,
  onUnsupported,
  onHtmlFallback,
  onReloadSource,
}: OutputDocumentPreviewProps) {
  const { t } = useDokodI18n();
  const mediaLabels = useWorkbenchMediaLabels();
  const officeLabels = useWorkbenchOfficeLabels();
  const htmlMode = forceHtml || isWorkspaceHtmlFile(fileName, mimeType);
  const catalogSupported = Boolean(url) && catalog.supports(fileName, mimeType);

  const [retryVersion, setRetryVersion] = useState(0);
  const [asyncHtmlState, setAsyncHtmlState] = useState<{
    readonly key: string;
    readonly endpoint: string;
    readonly loading: boolean;
    readonly error: string;
  }>({ key: "", endpoint: "", loading: false, error: "" });
  const [htmlRuntimeError, setHtmlRuntimeError] = useState<{
    readonly previewId: string;
    readonly message: string;
  } | null>(null);
  const [viewerError, setViewerError] = useState<{
    readonly key: string;
    readonly message: string;
  } | null>(null);

  useEffect(() => {
    if (!catalogSupported) {
      onUnsupported?.();
    }
  }, [catalogSupported, onUnsupported]);

  const { buffer: cachedBuffer, awaitingPrefetch } = useCachedFileBuffer(url, {
    enabled: catalogSupported && Boolean(url),
    cacheKey,
  });

  useEffect(() => {
    if (!catalogSupported || !url || cachedBuffer || awaitingPrefetch) return;
    if (!isPrefetchableDocumentContent(fileName, mimeType)) return;
    const controller = new AbortController();
    void prefetchFileContent({
      url,
      cacheKey,
      fileName,
      mimeType,
      sizeBytes,
      priority: "high",
      signal: controller.signal,
    });
    return () => controller.abort();
  }, [
    awaitingPrefetch,
    cacheKey,
    cachedBuffer,
    catalogSupported,
    fileName,
    mimeType,
    sizeBytes,
    url,
  ]);

  const htmlTargetKey = htmlMode && url ? `${url}::${retryVersion}` : "";
  const htmlPreviewId = useMemo(
    () => (htmlTargetKey ? crypto.randomUUID() : ""),
    [htmlTargetKey],
  );

  const syncHtmlResolution = useMemo(() => {
    if (!htmlMode || !url) return null;
    const candidate = peekHtmlPreviewEndpoint();
    if (!candidate) return null;
    try {
      validateHtmlPreviewTarget(candidate, url, sizeBytes);
      return { endpoint: candidate, error: "" };
    } catch (err) {
      return {
        endpoint: "",
        error: errorMessage(err, t("common.chat.markdown.inlineHtmlFailed")),
      };
    }
  }, [htmlMode, sizeBytes, t, url]);

  useEffect(() => {
    if (!htmlMode || !url || syncHtmlResolution !== null) return;
    const controller = new AbortController();
    const key = htmlTargetKey;
    setAsyncHtmlState({ key, endpoint: "", loading: true, error: "" });
    void resolveHtmlPreviewEndpoint(controller.signal)
      .then((endpoint) => {
        if (controller.signal.aborted) return;
        validateHtmlPreviewTarget(endpoint, url, sizeBytes);
        setAsyncHtmlState({ key, endpoint, loading: false, error: "" });
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setAsyncHtmlState({
          key,
          endpoint: "",
          loading: false,
          error: errorMessage(err, t("common.chat.markdown.inlineHtmlFailed")),
        });
      });
    return () => controller.abort();
  }, [htmlMode, htmlTargetKey, sizeBytes, syncHtmlResolution, t, url]);

  const resolvedHtmlEndpoint = syncHtmlResolution
    ? syncHtmlResolution.endpoint
    : asyncHtmlState.key === htmlTargetKey
      ? asyncHtmlState.endpoint
      : "";
  const resolvedHtmlInitError = syncHtmlResolution
    ? syncHtmlResolution.error
    : asyncHtmlState.key === htmlTargetKey
      ? asyncHtmlState.error
      : "";
  const htmlActive =
    htmlMode &&
    Boolean(url) &&
    (syncHtmlResolution !== null || asyncHtmlState.key === htmlTargetKey);
  const htmlLoading =
    htmlMode &&
    Boolean(url) &&
    syncHtmlResolution === null &&
    (asyncHtmlState.key !== htmlTargetKey || asyncHtmlState.loading);
  const runtimeErr =
    htmlRuntimeError?.previewId === htmlPreviewId ? htmlRuntimeError.message : "";
  const htmlError = htmlActive ? resolvedHtmlInitError || runtimeErr : "";

  useEffect(() => {
    if (htmlMode && htmlError && hasHtmlScreenshotFallback) {
      onHtmlFallback?.();
    }
  }, [hasHtmlScreenshotFallback, htmlError, htmlMode, onHtmlFallback]);

  const prepareHtml = useCallback(
    (source: string, signal: AbortSignal) =>
      prepareStandaloneHtmlPreview(source, htmlPreviewId, signal, fileName, {
        includeAnnotationBridge: false,
      }).catch((err) => {
        if (!signal.aborted) {
          setHtmlRuntimeError({
            previewId: htmlPreviewId,
            message: errorMessage(err, t("common.chat.markdown.inlineHtmlFailed")),
          });
        }
        throw err;
      }),
    [fileName, htmlPreviewId, t],
  );

  const onHtmlEvent = useCallback(
    (event: { kind: string; details: Record<string, unknown> }) => {
      if (event.kind === "error" || event.kind === "unhandledrejection") {
        setHtmlRuntimeError({
          previewId: htmlPreviewId,
          message: t("common.chat.markdown.inlineHtmlFailed"),
        });
      }
    },
    [htmlPreviewId, t],
  );

  const htmlResources = useMemo<FileViewerResourceAdapter | undefined>(
    () =>
      htmlMode && htmlActive && resolvedHtmlEndpoint
        ? {
            htmlEndpoint: resolvedHtmlEndpoint,
            previewId: htmlPreviewId,
            htmlReloadVersion: retryVersion,
            prepareHtml,
            onHtmlEvent,
          }
        : undefined,
    [
      htmlActive,
      htmlMode,
      htmlPreviewId,
      onHtmlEvent,
      prepareHtml,
      resolvedHtmlEndpoint,
      retryVersion,
    ],
  );

  const activeViewerKey = htmlActive
    ? `${stableKey}:${retryVersion}:${htmlPreviewId}`
    : `${stableKey}:${retryVersion}`;
  const activeViewerError =
    viewerError?.key === activeViewerKey ? viewerError.message : "";
  const effectiveLoading = htmlLoading || awaitingPrefetch;
  const showLoadingCard = useDelayedLoading(effectiveLoading, 120);
  const effectiveError = htmlError || activeViewerError;

  const handleRetry = useCallback(() => {
    setHtmlRuntimeError(null);
    setViewerError(null);
    setRetryVersion((prev) => prev + 1);
    onReloadSource?.();
  }, [onReloadSource]);

  if (!catalogSupported) {
    return null;
  }

  if (htmlMode && htmlError && hasHtmlScreenshotFallback) {
    return null;
  }

  if (effectiveLoading) {
    return showLoadingCard ? (
      <div className="dokod-search-output-doc-host" data-testid="palette-output-doc-loading">
        <PortalDocumentLoader
          kind={htmlMode ? "website" : undefined}
          fileName={fileName}
          mimeType={mimeType}
        />
      </div>
    ) : (
      <div className="dokod-search-output-doc-host" aria-busy="true" />
    );
  }

  if (effectiveError) {
    return (
      <div className="dokod-search-output-state" role="alert" data-testid="palette-output-doc-error">
        <p className="dokod-search-output-state__text">{effectiveError}</p>
        <Button
          type="button"
          size="xs"
          variant="outline"
          onMouseDown={(event) => event.preventDefault()}
          onClick={handleRetry}
        >
          <RefreshIcon size={12} aria-hidden />
          {t("common.actions.retry")}
        </Button>
      </div>
    );
  }

  return (
    <DocumentViewerErrorBoundary
      resetKey={activeViewerKey}
      fallbackText={t("common.chat.markdown.previewLoadFailed")}
      retryLabel={t("common.actions.retry")}
      onRetry={handleRetry}
    >
      <div className="dokod-search-output-doc-host" data-testid="palette-output-doc-viewer">
        <FileViewer
          key={activeViewerKey}
          buffer={cachedBuffer}
          catalog={catalog}
          className="size-full"
          fileName={fileName}
          mimeType={mimeType}
          url={url}
          resources={htmlResources}
          variant="embedded"
          zoomControl="slider"
          zoomLabels={{
            zoom: t("drive.preview.zoom"),
            reset: t("common.chat.markdown.inlineHtmlZoomReset"),
          }}
          htmlLabels={{
            preview: t("drive.preview.htmlModePreview"),
            code: t("drive.preview.htmlModeCode"),
            mode: t("drive.preview.htmlModeLabel"),
            loading: t("common.chat.markdown.previewLoading"),
            error: t("common.chat.markdown.inlineHtmlFailed"),
          }}
          mediaLabels={mediaLabels}
          officeLabels={officeLabels}
          archiveLabels={{
            empty: t("drive.preview.archiveEmpty"),
            error: t("drive.preview.archiveError"),
            loading: t("drive.preview.archiveLoading"),
            selectFile: t("drive.preview.archiveSelectFile"),
            tooLarge: t("drive.preview.archiveTooLarge"),
          }}
          loadingFallback={
            htmlMode ? (
              <DelayedDocumentLoader
                kind="website"
                delayMs={150}
                fileName={fileName}
                mimeType={mimeType}
              />
            ) : (
              <PortalDocumentLoader fileName={fileName} mimeType={mimeType} />
            )
          }
          fallback={
            <div className="dokod-search-output-state" role="status">
              <p className="dokod-search-output-state__text">
                {t("common.chat.markdown.previewLoadFailed")}
              </p>
            </div>
          }
          onStateChange={(next) => {
            if (next.error) {
              setViewerError({
                key: activeViewerKey,
                message: errorMessage(
                  next.error,
                  t("common.chat.markdown.previewLoadFailed"),
                ),
              });
            }
          }}
        />
      </div>
    </DocumentViewerErrorBoundary>
  );
}
