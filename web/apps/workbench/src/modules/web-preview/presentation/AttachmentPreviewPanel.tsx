import { DriveSaveAction } from "../../drive/presentation";
import type { DriveSaveSource } from "../../drive/contract";
import "./webPreview.css";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { errorMessage } from "../../../shared/errors";
import { downloadExternalImage } from "../../../shared/fileDownload";
import { formatFileSize } from "../../../shared/formatFileSize";
import { useService } from "@dokod/infra/di";
import { useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@dokod/ui-system/components/dropdown-menu";
import { DelayedDocumentLoader } from "../../../shared/PortalDocumentLoader";
import { toast } from "@dokod/ui-system/components/sonner";
import { PreviewViewportIcon } from "@dokod/ui-system/icons/preview-viewport-icon";
import {
  CheckIcon,
  CodeXmlIcon,
  DashboardIcon,
  DownloadIcon,
  EyeIcon,
  FileTextIcon,
  ImageFileIcon,
  OpenLinkLinedIcon,
  QuoteIcon,
} from "@dokod/ui-system/icons/system-icons";
import { isWorkspaceHtmlFile, isWorkspaceMarkdownFile } from "@dokod/file-viewer/core";
import {
  FileViewer,
  postHtmlPreviewLocate,
  type FileViewerDocumentMode,
  type FileViewerResourceAdapter,
  type HtmlPreviewHostRequest,
} from "@dokod/file-viewer/react";
import { useWorkbenchMediaLabels } from "../../../shared/mediaLabels";
import { useWorkbenchOfficeLabels } from "../../../shared/officeLabels";
import {
  HtmlPreviewError,
  STANDALONE_HTML_CAPTURE_URL,
  prepareStandaloneHtmlPreview,
  standaloneHtmlLogicalUrl,
} from "../../../shared/htmlPreview";
import { handleHtmlHostRequest, withdrawHtmlHostRequest } from "../../../shared/htmlHostRequest";
import { htmlPreviewPageUrl } from "../../../shared/htmlPreviewPage";
import { warmFileViewerForResource } from "../../../shared/fileViewerCatalog";
import { defaultFileViewerCatalog } from "../../../shared/fileViewerCatalogRuntime";
import {
  MAX_PREFETCH_FILE_BYTES,
  driveRevisionContentCacheKey,
  evictCachedFileContent,
  isPrefetchableDocumentContent,
  prefetchFileContent,
  resourceContentCacheKey,
} from "../../../shared/fileContentPreloadCache";
import { useCachedFileBuffer } from "../../../shared/useCachedFileBuffer";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import {
  IDriveItemViewer,
  isMediaResource,
  isPreviewImageResource,
  type DriveSidebarPreviewResult,
} from "../../drive/contract";
import { preloadDriveItemViewerDialog } from "../../drive/presentation";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import { openDesktopBrowserPanel } from "../../browser/application/openPanel";
import {
  IWebsiteAnnotations,
  IWebPreview,
  annotationContextFromScopeKey,
  previewContentName,
  previewTabKey,
  type AttachmentSidebarPayload,
  type DriveItemSidebarPayload,
  type ImageUrlSidebarPayload,
  type PreviewTextLocate,
  type SidebarAttachmentResolver,
  type WebsiteArtifact,
  type WebsitePreviewContext,
} from "../contract";
import { peekPreparedTab, takePreparedTab } from "../application/previewTabPreload";
import { scheduleLocateTextInContainer } from "../../../shared/chat/previewOrigin";
import { AgentTranscriptSelectionActionProvider } from "../../../shared/chat/quoteSelection";
import {
  createSidebarSelectionAction,
  isSelectableSidebarDocument,
} from "./previewSelection";
import {
  PRESSED_TOOL_CLASS,
  PreviewNotice,
  SlowPageNotice,
  PreviewPanelHeader,
  PreviewToolButton,
  UnsupportedNotice,
} from "./PreviewPanelChrome";
import { useHtmlPreviewAddress } from "./useHtmlPreviewAddress";
import { useHtmlSelectionToolbar } from "./useHtmlSelectionToolbar";
import { useImagePreview } from "./useImagePreview";
import { WebsiteAnnotationOverlay, WebsiteAnnotationTools } from "./WebsiteAnnotations";

const catalog = defaultFileViewerCatalog;

type PreviewViewport = "desktop" | "tablet" | "mobile";

function getViewportMeta(
  t: DokodTranslateFn,
): Record<PreviewViewport, { readonly label: string; readonly menuLabel: string; readonly width?: number }> {
  return {
    desktop: {
      label: t("workspaces.preview.viewports.desktopLabel"),
      menuLabel: t("workspaces.preview.viewports.desktopMenu"),
    },
    tablet: {
      label: t("workspaces.preview.viewports.tabletLabel"),
      menuLabel: t("workspaces.preview.viewports.tabletMenu"),
      width: 768,
    },
    mobile: {
      label: t("workspaces.preview.viewports.mobileLabel"),
      menuLabel: t("workspaces.preview.viewports.mobileMenu"),
      width: 390,
    },
  };
}

const STREAMING_MEDIA_EXT_RE =
  /\.(?:mp4|webm|mov|m4v|ogv|mpeg|mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)$/iu;

function isImageResource(name: string, mimeType?: string): boolean {
  return isPreviewImageResource(name, mimeType);
}

function isStreamingMediaResource(name: string, mimeType?: string): boolean {
  const mime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (mime.startsWith("video/")) return true;
  if (mime.startsWith("audio/")) {
    return mime !== "audio/midi" && mime !== "audio/x-midi";
  }
  if (!mime || mime === "application/octet-stream") {
    const cleanName = name.split(/[?#]/u, 1)[0]?.trim() ?? "";
    return STREAMING_MEDIA_EXT_RE.test(cleanName);
  }
  return false;
}

type PreviewArtifact = Pick<WebsiteArtifact, "kind" | "id">;

/** Allows one automatic new link per load the viewer asked for, so a file that keeps failing settles on its error. */
function useAutomaticResign(resign: () => void, visible: boolean) {
  const usedRef = useRef(false);
  const attempt = useCallback(() => {
    if (!visible || usedRef.current) return false;
    usedRef.current = true;
    resign();
    return true;
  }, [resign, visible]);
  const reset = useCallback(() => {
    usedRef.current = false;
  }, []);
  return { attempt, reset };
}

function isOversizeError(error: unknown): boolean {
  return (
    error instanceof RangeError ||
    (error instanceof HtmlPreviewError && error.code === "HTML_PREVIEW_BUDGET_EXCEEDED")
  );
}

function isTimeoutError(error: unknown): boolean {
  return error instanceof Error && error.name === "TimeoutError";
}

export function AttachmentPreviewPanel({
  scopeKey,
  attachment,
  driveItem,
  imageUrl,
  visible,
  canGoBack,
  onShowHome,
  onBack,
  onClose,
}: {
  scopeKey?: string;
  attachment?: AttachmentSidebarPayload;
  driveItem?: DriveItemSidebarPayload;
  imageUrl?: ImageUrlSidebarPayload;
  visible: boolean;
  canGoBack: boolean;
  onShowHome?(): void;
  onBack(): void;
  onClose?(options?: { restoreFocus?: boolean }): void;
}) {
  const { t } = useDokodI18n();
  const service = useService(IWebPreview);
  const driveViewer = useService(IDriveItemViewer);
  const [viewport, setViewport] = useState<PreviewViewport>("desktop");
  const [imageUrlReloadVersion, setImageUrlReloadVersion] = useState(0);
  const fallbackAnnotationContext = useMemo(
    () => annotationContextFromScopeKey(scopeKey),
    [scopeKey],
  );

  const contextOf = (payload: { readonly annotationContext?: WebsitePreviewContext | null }) =>
    payload.annotationContext === undefined ? fallbackAnnotationContext : payload.annotationContext;

  if (driveItem) {
    return (
      <ResolvedDriveItemPreview
        key={`drive:${driveItem.itemId}`}
        driveItem={{
          ...driveItem,
          annotationContext: contextOf(driveItem),
        }}
        opening={driveItem}
        scopeKey={scopeKey}
        viewport={viewport}
        onViewportChange={setViewport}
        visible={visible}
        canGoBack={canGoBack}
        onShowHome={onShowHome}
        onBack={onBack}
        onClose={onClose}
      />
    );
  }

  if (imageUrl) {
    const imageName = imageUrl.name || t("workspaces.preview.imageFallbackName");
    return (
      <PreviewPanelBody
        key={`url:${imageUrl.url}`}
        stableKey={`url:${imageUrl.url}`}
        reloadVersion={imageUrlReloadVersion}
        annotationContext={contextOf(imageUrl)}
        name={imageName}
        mimeType="image/*"
        url={imageUrl.url}
        externalUrl
        onDownload={async (signal) => {
          await downloadExternalImage(imageUrl.url, imageName, signal);
        }}
        scopeKey={scopeKey}
        viewport={viewport}
        onViewportChange={setViewport}
        loading={false}
        error=""
        visible={visible}
        canGoBack={canGoBack}
        onShowHome={onShowHome}
        onBack={onBack}
        onCite={imageUrl.canCite ? () => service.cite({ name: imageName }) : undefined}
        onReload={() => setImageUrlReloadVersion((n) => n + 1)}
        onOpenLightbox={() =>
          driveViewer.openImageUrl({
            external: true,
            url: imageUrl.url,
            name: imageName,
          })
        }
      />
    );
  }

  if (!attachment) return null;

  const resolver = service.attachmentResolverFor(attachment.bindingId);
  const annotationContext = contextOf(attachment);

  if (!resolver) {
    return (
      <PreviewPanelBody
        artifact={attachment.canSaveToDrive !== false && !attachment.attachmentId.includes(":")
          ? { kind: "attachment", id: attachment.attachmentId } : undefined}
        key={`missing:${attachment.attachmentId}`}
        stableKey={`missing:${attachment.attachmentId}`}
        annotationContext={annotationContext}
        name={attachment.name || t("workspaces.preview.attachmentFallbackName")}
        mimeType={attachment.mimeType}
        url=""
        scopeKey={scopeKey}
        viewport={viewport}
        onViewportChange={setViewport}
        loading={false}
        error={t("workspaces.preview.attachment.expiredError")}
        visible={visible}
        canGoBack={canGoBack}
        onShowHome={onShowHome}
        onBack={onBack}
      />
    );
  }

  return (
    <ResolvedAttachmentPreview
      key={`attachment:${attachment.attachmentId}`}
      annotationContext={annotationContext}
      attachmentId={attachment.attachmentId}
      opening={attachment}
      fallbackName={attachment.name}
      fallbackMimeType={attachment.mimeType}
      resolver={resolver}
      onCite={attachment.canCite ? (file) => service.cite(file) : undefined}
      scopeKey={scopeKey}
      viewport={viewport}
      onViewportChange={setViewport}
      visible={visible}
      canGoBack={canGoBack}
      onShowHome={onShowHome}
      onBack={onBack}
    />
  );
}

function ResolvedDriveItemPreview({
  driveItem,
  opening,
  scopeKey,
  viewport,
  onViewportChange,
  visible,
  canGoBack,
  onShowHome,
  onBack,
  onClose,
}: {
  driveItem: DriveItemSidebarPayload;
  opening: DriveItemSidebarPayload;
  scopeKey?: string;
  viewport: PreviewViewport;
  onViewportChange(viewport: PreviewViewport): void;
  visible: boolean;
  canGoBack: boolean;
  onShowHome?(): void;
  onBack(): void;
  onClose?(options?: { restoreFocus?: boolean }): void;
}) {
  const { t } = useDokodI18n();
  const driveViewer = useService(IDriveItemViewer);
  const [attempt, setAttempt] = useState(0);
  const initialResolved = driveViewer.peekItemPreview?.(driveItem.itemId) ?? null;
  const resolvedKeyRef = useRef(initialResolved ? `${driveItem.itemId}:0` : "");
  const [state, setState] = useState<{
    loading: boolean;
    error: string;
    resolved: DriveSidebarPreviewResult | null;
  }>(() => ({
    loading: !initialResolved,
    error: "",
    resolved: initialResolved,
  }));

  const leaveRef = useRef<() => void>(onBack);
  leaveRef.current = () => {
    if (canGoBack) {
      onBack();
      return;
    }
    // Leave the item behind, or reopening the panel would hand it over again.
    onShowHome?.();
    onClose?.();
  };

  useEffect(() => {
    const targetKey = `${driveItem.itemId}:${attempt}`;
    if (!visible || resolvedKeyRef.current === targetKey) return;
    if (driveItem.name || driveItem.mimeType) {
      warmFileViewerForResource(driveItem.name || "", driveItem.mimeType);
    }
    const controller = new AbortController();
    setState((current) => ({ loading: true, error: "", resolved: current.resolved }));
    void driveViewer
      .resolveItemPreview(driveItem.itemId, controller.signal, {
        forceRefresh: attempt > 0,
      })
      .then((resolved) => {
        if (controller.signal.aborted) return;
        // The panel previews files only; the Drive dialog knows folders and links.
        if (resolved.item.kind === "folder" || resolved.linkUrl) {
          driveViewer.openById(driveItem.itemId);
          leaveRef.current();
          return;
        }
        warmFileViewerForResource(resolved.name, resolved.mimeType);
        resolvedKeyRef.current = targetKey;
        setState({ loading: false, error: "", resolved });
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        // The file itself is still known, so it stays downloadable.
        setState((current) => ({
          loading: false,
          error: errorMessage(error, t("workspaces.preview.attachment.expiredError")),
          resolved: current.resolved,
        }));
      });
    return () => controller.abort();
  }, [attempt, driveItem.itemId, driveItem.mimeType, driveItem.name, driveViewer, t, visible]);

  const driveCacheKey = driveRevisionContentCacheKey(
    driveItem.itemId,
    state.resolved?.revisionId,
  );

  const refetch = useCallback(() => {
    resolvedKeyRef.current = "";
    setState((current) => ({ loading: true, error: "", resolved: current.resolved }));
    setAttempt((n) => n + 1);
  }, []);
  const { attempt: resign, reset: allowResign } = useAutomaticResign(refetch, visible);

  const handleReload = useCallback(() => {
    if (state.resolved?.url || driveCacheKey) {
      evictCachedFileContent(state.resolved?.url ?? "", driveCacheKey);
    }
    allowResign();
    refetch();
  }, [allowResign, driveCacheKey, refetch, state.resolved?.url]);

  const resolveUrl = useCallback(
    async (signal: AbortSignal) =>
      (await driveViewer.resolveItemPreview(driveItem.itemId, signal)).url,
    [driveItem.itemId, driveViewer],
  );
  const artifact = useMemo<PreviewArtifact>(
    () => ({ kind: "drive-item", id: driveItem.itemId }),
    [driveItem.itemId],
  );

  const handleOpenLightbox = useCallback(() => {
    driveViewer.openById(driveItem.itemId);
  }, [driveItem.itemId, driveViewer]);

  const resolved = state.resolved;
  const name = resolved?.name || driveItem.name || t("workspaces.preview.attachmentFallbackName");
  const mimeType = resolved?.mimeType || driveItem.mimeType;

  return (
    <PreviewPanelBody
      stableKey={`drive:${driveItem.itemId}`}
      contentCacheKey={driveCacheKey}
      reloadVersion={attempt}
      annotationContext={driveItem.annotationContext ?? null}
      artifact={artifact}
      locate={driveItem.locate}
      opening={opening}
      scopeKey={scopeKey}
      name={name}
      mimeType={mimeType}
      sizeBytes={resolved?.sizeBytes}
      url={resolved?.url ?? ""}
      resolveUrl={resolveUrl}
      thumbnailUrl={resolved?.previewUrl}
      viewport={viewport}
      onViewportChange={onViewportChange}
      loading={state.loading}
      error={state.error}
      visible={visible}
      canGoBack={canGoBack}
      onShowHome={onShowHome}
      onBack={onBack}
      onReload={handleReload}
      onMediaLoad={allowResign}
      onMediaError={resign}
      onDownload={resolved?.item.kind === "file" && resolved.item.contentSourceType === "resource"
        ? () => driveViewer.download(resolved.item)
        : undefined}
      onOpenLightbox={handleOpenLightbox}
    />
  );
}

function ResolvedAttachmentPreview({
  annotationContext,
  attachmentId,
  opening,
  fallbackName,
  fallbackMimeType,
  resolver,
  scopeKey,
  viewport,
  onViewportChange,
  visible,
  canGoBack,
  onShowHome,
  onBack,
  onCite,
}: {
  annotationContext: WebsitePreviewContext | null;
  attachmentId: string;
  opening: AttachmentSidebarPayload;
  fallbackName: string;
  fallbackMimeType: string;
  resolver: SidebarAttachmentResolver;
  scopeKey?: string;
  viewport: PreviewViewport;
  onViewportChange(viewport: PreviewViewport): void;
  visible: boolean;
  canGoBack: boolean;
  onShowHome?(): void;
  onBack(): void;
  onCite?(file: { name: string; mimeType?: string }): void;
}) {
  const { t } = useDokodI18n();
  const driveViewer = useService(IDriveItemViewer);
  const snapshot = useVisibleSnapshot(resolver.store, visible);
  const peeked = resolver.peekContent(attachmentId);
  const item = snapshot.items[attachmentId];
  const preview = snapshot.localPreviews[attachmentId];
  const localPreview = preview?.startsWith("blob:") ? preview : "";
  const [reloadVersion, setReloadVersion] = useState(0);

  const liveUrl =
    item?.status === "ready"
      ? (item.url ?? "")
      : item?.status === "loading" || item?.status === "error"
        ? localPreview
        : (peeked?.url || localPreview);
  const liveThumbnailUrl =
    item?.status === "ready"
      ? (!item.previewFailed ? item.previewUrl : undefined)
      : peeked?.previewUrl;
  const live = {
    version: reloadVersion,
    url: liveUrl,
    thumbnailUrl: liveThumbnailUrl === liveUrl ? undefined : liveThumbnailUrl,
    name:
      item?.name || peeked?.fileName || fallbackName || t("workspaces.preview.attachmentFallbackName"),
    mimeType: item?.mimeType || peeked?.mimeType || fallbackMimeType,
    sizeBytes: item?.sizeBytes ?? peeked?.sizeBytes,
    documentTitle: item?.documentTitle ?? peeked?.documentTitle,
    width: item?.width ?? peeked?.width,
    height: item?.height ?? peeked?.height,
    resourceId: item?.resourceId || peeked?.resourceId,
  };
  // The link expires while the file is on screen. What is shown keeps the link it
  // loaded with; only a reload or a failed load asks for a new one.
  const shownRef = useRef<typeof live | null>(null);
  if (
    live.url &&
    !live.url.startsWith("blob:") &&
    (shownRef.current?.version !== reloadVersion || (item && shownRef.current.url === live.url))
  ) {
    shownRef.current = live;
  }
  const kept = shownRef.current?.version === reloadVersion ? shownRef.current : null;
  const shown = kept ?? live;
  const { url, thumbnailUrl, name, mimeType, resourceId } = shown;
  const hasKept = kept !== null;
  const loading = !url && (!item || item.status === "loading");
  const error = !url && item?.status === "error" ? item.error : "";

  useEffect(() => {
    if (!visible) return;
    warmFileViewerForResource(name, mimeType);
    if (!item && !hasKept) {
      void resolver.prepare(attachmentId);
    }
  }, [attachmentId, hasKept, item, mimeType, name, resolver, visible]);

  const attachmentCacheKey = resourceContentCacheKey(resourceId) ?? `attachment:${attachmentId}`;

  const refetch = useCallback(() => {
    // Preparing marks the item as loading at once, so the new version never keeps the old link.
    void resolver.prepare(attachmentId, { forceRefresh: true });
    setReloadVersion((n) => n + 1);
  }, [attachmentId, resolver]);
  const { attempt: resign, reset: allowResign } = useAutomaticResign(refetch, visible);

  const handleReload = useCallback(() => {
    evictCachedFileContent(url, attachmentCacheKey);
    allowResign();
    refetch();
  }, [allowResign, attachmentCacheKey, refetch, url]);

  const resolveUrl = useCallback(
    async (signal: AbortSignal) => (await resolver.resolveContent(attachmentId, signal)).url,
    [attachmentId, resolver],
  );
  const hasServerAttachment =
    opening.canSaveToDrive !== false && !attachmentId.includes(":");
  const artifact = useMemo<PreviewArtifact | undefined>(
    () => (hasServerAttachment ? { kind: "attachment", id: attachmentId } : undefined),
    [attachmentId, hasServerAttachment],
  );

  const handleOpenLightbox = useCallback(() => {
    const current = resolver.peekContent(attachmentId);
    driveViewer.openAttachment({
      attachmentId,
      name,
      mimeType: mimeType || undefined,
      initialUrl: current?.url || undefined,
      thumbnailUrl: current?.previewUrl === current?.url ? undefined : current?.previewUrl,
      resolver,
      canSaveToDrive: opening.canSaveToDrive,
    });
  }, [attachmentId, driveViewer, mimeType, name, opening.canSaveToDrive, resolver]);

  return (
    <PreviewPanelBody
      stableKey={`attachment:${attachmentId}`}
      contentCacheKey={attachmentCacheKey}
      reloadVersion={reloadVersion}
      annotationContext={annotationContext}
      artifact={artifact}
      resourceId={resourceId}
      locate={opening.locate}
      uploaded={Boolean(resourceId)}
      opening={opening}
      scopeKey={scopeKey}
      name={name}
      mimeType={mimeType}
      sizeBytes={shown.sizeBytes}
      documentTitle={shown.documentTitle}
      mediaWidth={shown.width}
      mediaHeight={shown.height}
      url={url}
      resolveUrl={resolveUrl}
      thumbnailUrl={thumbnailUrl}
      viewport={viewport}
      onViewportChange={onViewportChange}
      loading={loading}
      error={error}
      visible={visible}
      canGoBack={canGoBack}
      onShowHome={onShowHome}
      onBack={onBack}
      onReload={handleReload}
      onMediaLoad={allowResign}
      onMediaError={resign}
      onCite={onCite ? () => onCite({ name, mimeType: mimeType || undefined }) : undefined}
      onDownload={async () => {
        await driveViewer.downloadAttachmentInput({ attachmentId, name, resolver });
      }}
      onOpenLightbox={handleOpenLightbox}
    />
  );
}

function PreviewPanelBody({
  stableKey,
  contentCacheKey,
  reloadVersion = 0,
  annotationContext,
  artifact,
  resourceId,
  locate,
  uploaded = false,
  opening,
  scopeKey,
  name,
  documentTitle,
  mimeType,
  sizeBytes,
  mediaWidth,
  mediaHeight,
  url,
  resolveUrl,
  thumbnailUrl,
  externalUrl = false,
  viewport,
  onViewportChange,
  loading,
  error,
  visible = true,
  canGoBack,
  onShowHome,
  onBack,
  onReload,
  onMediaLoad,
  onMediaError,
  onDownload,
  onOpenLightbox,
  onCite,
}: {
  stableKey: string;
  contentCacheKey?: string;
  reloadVersion?: number;
  annotationContext: WebsitePreviewContext | null;
  /** The saved file behind this preview; absent for a plain address. */
  artifact?: PreviewArtifact;
  resourceId?: string;
  locate?: PreviewTextLocate;
  /** Whether the file has an upload, also when `url` is a copy only this page can read. */
  uploaded?: boolean;
  /** Changes each time the file is opened again, which always shows its preview. */
  opening?: object;
  scopeKey?: string;
  name: string;
  documentTitle?: string;
  mimeType?: string;
  sizeBytes?: string | number;
  mediaWidth?: number;
  mediaHeight?: number;
  url: string;
  /** Finds a link that is still valid, for work that starts long after the file was shown. */
  resolveUrl?(signal: AbortSignal): Promise<string>;
  thumbnailUrl?: string;
  externalUrl?: boolean;
  viewport: PreviewViewport;
  onViewportChange(viewport: PreviewViewport): void;
  loading: boolean;
  error: string;
  visible?: boolean;
  canGoBack: boolean;
  onShowHome?(): void;
  onBack(): void;
  onReload?: () => void;
  onMediaLoad?: () => void;
  /** Asks for a new link after a failed load; false when it must be shown as failed. */
  onMediaError?: () => boolean;
  onDownload?: (signal: AbortSignal) => void | Promise<void>;
  onOpenLightbox?: () => void;
  onCite?: () => void;
}) {
  const { t, locale } = useDokodI18n();
  const mediaLabels = useWorkbenchMediaLabels();
  const officeLabels = useWorkbenchOfficeLabels();
  const title = documentTitle || name;
  const annotations = useService(IWebsiteAnnotations);
  const sidebar = useService(ICompanionSidebar);
  const annotationState = useVisibleSnapshot(annotations.store, visible);
  const annotationActive = Boolean(annotationState.mode || annotationState.capturing);
  const viewportMeta = getViewportMeta(t);
  const docStageRef = useRef<HTMLDivElement | null>(null);
  const lastLocatedRevRef = useRef<number | null>(null);
  const reloadedLocateRevRef = useRef<number | null>(null);
  const [documentMode, setDocumentMode] = useState<FileViewerDocumentMode>("preview");
  const [viewerFailure, setViewerFailure] = useState<{
    readonly key: string;
    readonly oversize: boolean;
    /** It failed while the panel was hidden; a new link is worth a try once it shows. */
    readonly unseen: boolean;
  } | null>(null);
  const [viewerReadyKey, setViewerReadyKey] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [htmlReloadVersion, setHtmlReloadVersion] = useState(0);
  const [htmlFrame, setHtmlFrame] = useState<HTMLIFrameElement | null>(null);
  const htmlFrameRef = useRef<HTMLIFrameElement | null>(null);
  const [htmlReady, setHtmlReady] = useState(false);
  const [htmlDetached, setHtmlDetached] = useState(false);
  const [htmlSlow, setHtmlSlow] = useState(false);
  useEffect(() => {
    setDocumentMode("preview");
  }, [opening]);

  const previews = useService(IWebPreview);
  useEffect(() => {
    if (!visible || !scopeKey || !artifact || !url) return;
    previews.describeTab(scopeKey, previewTabKey(artifact), {
      name,
      mimeType: mimeType ?? "",
      title: documentTitle || undefined,
    });
  }, [artifact, documentTitle, mimeType, name, previews, scopeKey, url, visible]);

  const imageMode = isImageResource(name, mimeType);
  const mediaMode = !imageMode && isStreamingMediaResource(name, mimeType);
  const htmlMode = !imageMode && !mediaMode && isWorkspaceHtmlFile(name, mimeType);
  const markdownMode =
    !imageMode && !mediaMode && !htmlMode && isWorkspaceMarkdownFile(name, mimeType);
  const isSelectableDocument =
    !imageMode && !mediaMode && !htmlMode && isSelectableSidebarDocument(name, mimeType);
  const documentSelectableMode =
    isSelectableDocument && (!markdownMode || documentMode === "preview");
  const pageOnScreen = visible && htmlMode;
  // Read through a ref: a new handler would rebuild the page's resources on every switch.
  const pageOnScreenRef = useRef(pageOnScreen);
  pageOnScreenRef.current = pageOnScreen;
  const htmlNoticeId = useId();
  const bypassContentCache = reloadVersion > 0;
  const { buffer: cachedFileBuffer, awaitingPrefetch: awaitingContentPrefetch } =
    useCachedFileBuffer(url, {
      enabled: !imageMode && !mediaMode && Boolean(url),
      bypassCache: bypassContentCache,
      cacheKey: contentCacheKey,
    });

  // Populate the shared stable-key content cache on cold sidebar opens for
  // bounded prefetchable documents so opening the Lightbox reuses the bytes.
  useEffect(() => {
    if (
      !visible ||
      imageMode ||
      mediaMode ||
      !url ||
      bypassContentCache ||
      cachedFileBuffer ||
      awaitingContentPrefetch ||
      !isPrefetchableDocumentContent(name, mimeType)
    ) {
      return;
    }
    const numericSize =
      typeof sizeBytes === "number"
        ? sizeBytes
        : typeof sizeBytes === "string" && /^\d+$/u.test(sizeBytes.trim())
          ? Number(sizeBytes.trim())
          : null;
    if (numericSize !== null && numericSize > MAX_PREFETCH_FILE_BYTES) {
      return;
    }
    if (numericSize === null && !htmlMode) {
      return;
    }
    const controller = new AbortController();
    void prefetchFileContent({
      url,
      cacheKey: contentCacheKey,
      fileName: name,
      mimeType,
      sizeBytes,
      priority: "high",
      signal: controller.signal,
    });
    return () => controller.abort();
  }, [
    awaitingContentPrefetch,
    bypassContentCache,
    cachedFileBuffer,
    contentCacheKey,
    htmlMode,
    imageMode,
    mediaMode,
    mimeType,
    name,
    sizeBytes,
    url,
    visible,
  ]);
  const htmlTargetKey = htmlMode && url ? `${url}::${reloadVersion}` : "";
  const htmlPreviewId = useMemo(
    () => {
      if (!htmlTargetKey) return "";
      const warmed = reloadVersion === 0 ? peekPreparedTab(previews, url) : undefined;
      return warmed?.previewId ?? crypto.randomUUID();
    },
    [htmlTargetKey, previews, reloadVersion, url],
  );
  const { resolvedHtmlEndpoint, htmlActive, htmlLoading, htmlError } = useHtmlPreviewAddress({
    htmlTargetKey,
    htmlMode,
    url,
    sizeBytes,
  });
  const effectiveLoading = loading || htmlLoading || awaitingContentPrefetch;
  const viewerKey = url ? `${url}::${reloadVersion}::${htmlReloadVersion}` : "";
  const failure = viewerKey && viewerFailure?.key === viewerKey ? viewerFailure : null;
  const effectiveError =
    error ||
    htmlError ||
    (failure
      ? t(
          failure.oversize
            ? "workspaces.preview.attachment.tooLargeNotice"
            : "workspaces.preview.attachment.loadFailedNotice",
        )
      : "");

  const annotationThreadId = annotationContext?.threadId ?? "";
  const annotationContextKind = annotationContext?.kind;
  const needsAnnotationBridge = Boolean(annotationThreadId);

  const openLink = useCallback(
    (target: string) => {
      if (!openDesktopBrowserPanel(sidebar, scopeKey, target)) {
        window.open(target, "_blank", "noopener,noreferrer");
      }
    },
    [scopeKey, sidebar],
  );

  const prepareHtml = useCallback(
    async (source: string, signal: AbortSignal) =>
      takePreparedTab(previews, htmlPreviewId, source, name, needsAnnotationBridge) ??
      prepareStandaloneHtmlPreview(source, htmlPreviewId, signal, name, {
        includeAnnotationBridge: needsAnnotationBridge,
        hostBridge: true,
      }),
    [htmlPreviewId, name, needsAnnotationBridge, previews],
  );

  const onHtmlFrame = useCallback((frame: HTMLIFrameElement | null) => {
    htmlFrameRef.current = frame;
    setHtmlFrame(frame);
  }, []);

  const selectionSource = useMemo(
    () => ({
      title,
      name,
      html: htmlMode,
      artifact,
      resourceId,
    }),
    [artifact, htmlMode, name, resourceId, title],
  );
  const selectionCallbacksRef = useRef({
    canQuote: () => Boolean(scopeKey && previews.canQuoteIn(scopeKey)),
    onQuote: (payload: Parameters<typeof previews.insertQuoteIn>[1], options?: { readonly label?: string }) =>
      Boolean(scopeKey && previews.insertQuoteIn(scopeKey, payload, options)),
    canSaveToInbox: () => previews.canSaveExcerptToInbox(),
    onSaveToInbox: (input: Parameters<typeof previews.saveExcerptToInbox>[0]) =>
      previews.saveExcerptToInbox(input),
  });
  selectionCallbacksRef.current = {
    canQuote: () => Boolean(scopeKey && previews.canQuoteIn(scopeKey)),
    onQuote: (payload, options) => Boolean(scopeKey && previews.insertQuoteIn(scopeKey, payload, options)),
    canSaveToInbox: () => previews.canSaveExcerptToInbox(),
    onSaveToInbox: (input) => previews.saveExcerptToInbox(input),
  };

  const selectionAction = useMemo(() => {
    if (!visible || annotationActive || !(htmlMode || documentSelectableMode)) return null;
    return createSidebarSelectionAction(selectionSource, {
      canQuote: () => selectionCallbacksRef.current.canQuote(),
      onQuote: (payload, options) => selectionCallbacksRef.current.onQuote(payload, options),
      canSaveToInbox: () => selectionCallbacksRef.current.canSaveToInbox(),
      onSaveToInbox: (input) => selectionCallbacksRef.current.onSaveToInbox(input),
    });
    // locale: action holds translated labels.
  }, [annotationActive, documentSelectableMode, htmlMode, locale, selectionSource, visible]);

  const { htmlSelectionRef, dismissHtmlSelection, onHtmlSelection, htmlSelectionToolbar } = useHtmlSelectionToolbar({
    visible,
    htmlMode,
    htmlPreviewId,
    annotationActive,
    selectionSource,
    selectionAction,
    selectionCallbacksRef,
    pageOnScreenRef,
    htmlFrame,
    htmlFrameRef,
  });

  const onHtmlEvent = useCallback((event: { kind: string }) => {
    if (event.kind === "ready") {
      setHtmlReady(true);
      setHtmlDetached(false);
      setHtmlSlow(false);
    } else if (event.kind === "detached") {
      setHtmlReady(false);
      setHtmlDetached(true);
      dismissHtmlSelection();
    } else if (event.kind === "slow") {
      // The page stays on screen from here on, however long it takes; the notice offers the ways on.
      // Script errors belong to the page.
      setHtmlSlow(true);
    }
  }, [dismissHtmlSelection]);

  const onHtmlHostRequest = useCallback(
    (request: HtmlPreviewHostRequest) => {
      // A page kept alive in the background may not act on what the viewer is looking at now.
      if (!pageOnScreenRef.current) return;
      if (request.kind === "escape" && htmlSelectionRef.current) {
        dismissHtmlSelection();
        return;
      }
      handleHtmlHostRequest(request, {
        frame: htmlFrameRef.current,
        noticeId: htmlNoticeId,
        openLink,
      });
    },
    [dismissHtmlSelection, htmlNoticeId, openLink],
  );
  useEffect(() => {
    if (!pageOnScreen) return;
    return () => withdrawHtmlHostRequest(htmlNoticeId);
  }, [htmlNoticeId, htmlPreviewId, pageOnScreen]);

  useEffect(() => {
    setHtmlReady(false);
    setHtmlDetached(false);
    setHtmlSlow(false);
    dismissHtmlSelection();
  }, [dismissHtmlSelection, htmlMode, htmlReloadVersion, htmlPreviewId, url]);

  useEffect(() => {
    if (!visible || !htmlMode || !htmlPreviewId || !locate?.text) return;
    if (lastLocatedRevRef.current === locate.revision) return;
    if (htmlDetached) {
      if (reloadedLocateRevRef.current === locate.revision) {
        lastLocatedRevRef.current = locate.revision;
        return;
      }
      reloadedLocateRevRef.current = locate.revision;
      setHtmlDetached(false);
      setHtmlReloadVersion((n) => n + 1);
      return;
    }
    if (!htmlReady || !htmlFrame) return;
    if (postHtmlPreviewLocate(htmlFrame, htmlPreviewId, locate.text, locate.location)) {
      lastLocatedRevRef.current = locate.revision;
    }
  }, [htmlDetached, htmlFrame, htmlMode, htmlPreviewId, htmlReady, locate, visible]);

  const htmlLogicalUrl = useMemo(() => standaloneHtmlLogicalUrl(name), [name]);
  useEffect(() => {
    if (!visible || !htmlActive || !htmlReady || !htmlFrame || !annotationThreadId) return;
    return annotations.attach({
      frame: htmlFrame,
      frameId: htmlPreviewId,
      logicalUrl: htmlLogicalUrl,
      opaqueOrigin: true,
      rendererUrl: STANDALONE_HTML_CAPTURE_URL,
      context: {
        kind: annotationContextKind === "assistant" ? "assistant" : "thread",
        threadId: annotationThreadId,
      },
      ...(artifact ? { artifact: { ...artifact, name, mimeType: mimeType ?? "" } } : {}),
    });
  }, [
    annotationContextKind,
    annotationThreadId,
    annotations,
    artifact,
    htmlActive,
    htmlFrame,
    htmlLogicalUrl,
    htmlPreviewId,
    htmlReady,
    mimeType,
    name,
    visible,
  ]);

  const htmlResources = useMemo<FileViewerResourceAdapter | undefined>(
    () =>
      htmlMode && htmlActive && resolvedHtmlEndpoint
        ? {
            htmlEndpoint: resolvedHtmlEndpoint,
            previewId: htmlPreviewId,
            htmlReloadVersion,
            prepareHtml,
            onHtmlEvent,
            onHtmlFrame,
            onHtmlHostRequest,
            onHtmlSelection,
          }
        : undefined,
    [
      htmlActive,
      htmlMode,
      htmlPreviewId,
      htmlReloadVersion,
      onHtmlEvent,
      onHtmlFrame,
      onHtmlHostRequest,
      onHtmlSelection,
      prepareHtml,
      resolvedHtmlEndpoint,
    ],
  );

  const lifetimeRef = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    lifetimeRef.current = controller;
    return () => {
      controller.abort();
      if (lifetimeRef.current === controller) {
        lifetimeRef.current = null;
      }
    };
  }, []);

  const saveSource: DriveSaveSource | undefined = artifact?.kind === "attachment"
    ? { kind: "attachment", id: artifact.id } : externalUrl && /^https?:/i.test(url) ? { kind: "external", url, name } : undefined;
  const sourceReady = !effectiveLoading && !effectiveError && Boolean(url);
  const { imageLoadError, metrics, annotating, annotationRef, imageTools, renderImage } = useImagePreview({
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
    allowDriveSave: Boolean(artifact || saveSource),
    lifetimeRef,
    onReload,
    onMediaLoad,
    onMediaError,
  });

  const ready = sourceReady && !imageLoadError;
  const documentViewerReady = Boolean(viewerKey && viewerReadyKey === viewerKey);

  useEffect(() => {
    if (!visible || !documentSelectableMode || !ready || !documentViewerReady || !locate?.text) return;
    if (lastLocatedRevRef.current === locate.revision) return;
    const container = docStageRef.current;
    if (!container) return;

    return scheduleLocateTextInContainer(container, locate.text, {
      location: locate.location,
      onSettled: () => {
        lastLocatedRevRef.current = locate.revision;
      },
    });
  }, [documentSelectableMode, documentViewerReady, locate, ready, visible]);
  const metaParts = useMemo(() => {
    const parts: string[] = [];
    const displayW = metrics?.naturalWidth || mediaWidth;
    const displayH = metrics?.naturalHeight || mediaHeight;
    if (imageMode && displayW && displayH) {
      parts.push(`${displayW} × ${displayH}`);
    }
    const sizeText = formatFileSize(sizeBytes);
    if (sizeText) parts.push(sizeText);
    if (!parts.length && mimeType && mimeType !== "image/*") {
      parts.push(mimeType);
    }
    return parts.join(", ");
  }, [imageMode, mediaHeight, mediaWidth, metrics?.naturalHeight, metrics?.naturalWidth, mimeType, sizeBytes]);

  const downloadingRef = useRef(false);
  const saveMenu = saveSource && !annotating ? <DriveSaveAction input={saveSource} variant="menu" /> : null;
  const canDownloadFile = Boolean(
    onDownload && (url || effectiveError) && !(externalUrl && imageLoadError),
  );
  const startDownload = useCallback(async () => {
    const signal = lifetimeRef.current?.signal;
    if (!onDownload || !signal || signal.aborted || downloadingRef.current) return;
    downloadingRef.current = true;
    setDownloading(true);
    try {
      await onDownload(signal);
    } catch (error) {
      if (!signal.aborted) {
        toast.error(errorMessage(error, t("workspaces.preview.attachment.downloadFailedToast")));
      }
    } finally {
      downloadingRef.current = false;
      if (!signal.aborted) setDownloading(false);
    }
  }, [onDownload, t]);
  const handleDownload = canDownloadFile
    ? () => {
        if (!annotationRef.current?.downloadAnnotated()) void startDownload();
      }
    : undefined;

  const handleViewerState = useCallback(
    (next: { readonly ready?: boolean; readonly error: unknown }) => {
      if (next.ready && viewerKey) {
        setViewerReadyKey(viewerKey);
      }
      if (!next.error) return;
      const oversize = isOversizeError(next.error);
      // Another link helps neither a file that is too large nor a stalled connection.
      if (!oversize && !isTimeoutError(next.error) && onMediaError?.()) return;
      setViewerFailure({ key: viewerKey, oversize, unseen: !visible && !oversize });
    },
    [onMediaError, viewerKey, visible],
  );

  useEffect(() => {
    if (!visible || !failure?.unseen) return;
    if (!onMediaError?.()) setViewerFailure({ ...failure, unseen: false });
  }, [failure, onMediaError, visible]);

  const handleReload = useCallback(() => {
    if (htmlMode && url && resolvedHtmlEndpoint && !effectiveError) {
      setHtmlReloadVersion((version) => version + 1);
      return;
    }
    onReload?.();
  }, [effectiveError, htmlMode, onReload, resolvedHtmlEndpoint, url]);

  const deviceWidth = htmlMode ? viewportMeta[viewport].width : undefined;
  const loader = (
    <DelayedDocumentLoader
      kind={htmlMode ? "website" : imageMode ? "image" : undefined}
      fileName={name}
      mimeType={mimeType}
      delayMs={htmlMode ? 150 : undefined}
    />
  );
  const canReload = Boolean(onReload);

  const documentViewer = (
    <FileViewer
      key={`${stableKey}:${reloadVersion}:${htmlActive ? htmlPreviewId : ""}`}
      buffer={cachedFileBuffer}
      catalog={catalog}
      className="size-full"
      documentMode={markdownMode ? documentMode : undefined}
      fileName={name}
      mimeType={mimeType}
      url={url}
      resources={htmlResources}
      variant="embedded"
      visible={visible}
      zoomControl="slider"
      zoomLabels={{
        zoom: t("workspaces.preview.attachment.zoom"),
        reset: t("workspaces.preview.attachment.zoomReset"),
      }}
      htmlLabels={{
        preview: t("workspaces.preview.attachment.htmlModePreview"),
        code: t("workspaces.preview.attachment.htmlModeCode"),
        mode: t("workspaces.preview.attachment.htmlModeLabel"),
        loading: t("workspaces.preview.attachment.htmlLoading"),
        error: t("workspaces.preview.attachment.htmlError"),
      }}
      mediaLabels={mediaLabels}
      officeLabels={officeLabels}
      mediaMenuItems={saveMenu}
      onDownload={handleDownload}
      archiveLabels={{
        empty: t("drive.preview.archiveEmpty"),
        error: t("drive.preview.archiveError"),
        loading: t("drive.preview.archiveLoading"),
        selectFile: t("drive.preview.archiveSelectFile"),
        tooLarge: t("drive.preview.archiveTooLarge"),
      }}
      loadingFallback={loader}
      fallback={
        <UnsupportedNotice
          icon={
            isMediaResource(name, mimeType) ? (
              <ImageFileIcon size={24} className="text-[var(--text-tertiary)]" aria-hidden />
            ) : (
              <FileTextIcon size={24} className="text-[var(--text-tertiary)]" aria-hidden />
            )
          }
          message={
            isMediaResource(name, mimeType)
              ? t("workspaces.preview.attachment.unsupportedMediaNotice")
              : t("workspaces.preview.attachment.unsupportedNotice")
          }
          downloading={downloading}
          onDownload={handleDownload}
        />
      }
      onStateChange={handleViewerState}
    />
  );

  const supportsGlobalPreview = imageMode || catalog.supports(name, mimeType);
  const canOpenLightbox = ready && Boolean(onOpenLightbox) && supportsGlobalPreview;

  const tools = (
    <>
      {canOpenLightbox ? (
        <PreviewToolButton
          label={t("workspaces.preview.attachment.openGlobalPreview")}
          onPointerDown={(event) => {
            if (event.pointerType === "mouse" && event.button !== 0) return;
            preloadDriveItemViewerDialog({ includeDocumentViewer: !imageMode });
          }}
          onClick={onOpenLightbox}
        >
          <EyeIcon aria-hidden size={15} />
        </PreviewToolButton>
      ) : null}
      {markdownMode && ready ? (
        <PreviewToolButton
          label={t("workspaces.preview.attachment.htmlModeCode")}
          tooltip={
            documentMode === "code"
              ? t("workspaces.preview.attachment.htmlModePreview")
              : t("workspaces.preview.attachment.htmlModeCode")
          }
          aria-pressed={documentMode === "code"}
          className={documentMode === "code" ? PRESSED_TOOL_CLASS : undefined}
          onClick={() => setDocumentMode((current) => (current === "code" ? "preview" : "code"))}
        >
          <CodeXmlIcon aria-hidden size={15} />
        </PreviewToolButton>
      ) : null}
      {htmlMode && annotationContext ? (
        <WebsiteAnnotationTools context={annotationContext} />
      ) : null}
      {imageTools}
    </>
  );

  const canOpenPage = htmlMode && Boolean(artifact) && Boolean(url) && (uploaded || !url.startsWith("blob:"));
  const openPage =
    canOpenPage && artifact
      ? () => void window.open(htmlPreviewPageUrl(artifact), "_blank", "noopener,noreferrer")
      : undefined;
  const canOpenAddress = ready && externalUrl;
  const hasMenu = Boolean(
    saveMenu || handleDownload || htmlMode || canOpenLightbox || canOpenPage || canOpenAddress || onCite || onShowHome,
  );
  const menu = hasMenu ? (
    <>
      {handleDownload ? (
        <>
          <DropdownMenuItem disabled={downloading} onSelect={handleDownload}>
            <DownloadIcon aria-hidden size={14} />
            <span>{t("workspaces.preview.attachment.downloadFile")}</span>
          </DropdownMenuItem>
        </>
      ) : null}
      {saveMenu}
      {htmlMode && (saveMenu || handleDownload) ? <DropdownMenuSeparator /> : null}
      {htmlMode ? (
        <>
          {(["desktop", "tablet", "mobile"] as const).map((value) => (
            <DropdownMenuItem key={value} onSelect={() => onViewportChange(value)}>
              <PreviewViewportIcon variant={value} size={15} className="shrink-0" />
              <span className="flex-1 whitespace-nowrap">{viewportMeta[value].menuLabel}</span>
              {viewport === value ? (
                <CheckIcon aria-hidden size={14} className="shrink-0 text-[var(--text-primary)]" />
              ) : null}
            </DropdownMenuItem>
          ))}
          {canOpenLightbox || canOpenPage || onCite || onShowHome ? <DropdownMenuSeparator /> : null}
        </>
      ) : null}
      {onCite ? (
        <DropdownMenuItem onSelect={onCite}>
          <QuoteIcon aria-hidden size={14} />
          <span>{t("workspaces.preview.attachment.citeToInput")}</span>
        </DropdownMenuItem>
      ) : null}
      {canOpenLightbox ? (
        <DropdownMenuItem
          onPointerDown={(event) => {
            if (event.pointerType === "mouse" && event.button !== 0) return;
            preloadDriveItemViewerDialog({ includeDocumentViewer: !imageMode });
          }}
          onSelect={onOpenLightbox}
        >
          <EyeIcon aria-hidden size={14} />
          <span>{t("workspaces.preview.attachment.openGlobalPreview")}</span>
        </DropdownMenuItem>
      ) : null}
      {openPage ? (
        <DropdownMenuItem onSelect={openPage}>
          <OpenLinkLinedIcon aria-hidden size={14} />
          <span>{t("workspaces.preview.attachment.openInNewTab")}</span>
        </DropdownMenuItem>
      ) : null}
      {canOpenAddress ? (
        <DropdownMenuItem onSelect={() => openLink(url)}>
          <OpenLinkLinedIcon aria-hidden size={14} />
          <span>{t("workspaces.preview.attachment.openInNewTab")}</span>
        </DropdownMenuItem>
      ) : null}
      {onShowHome ? (
        <DropdownMenuItem onSelect={onShowHome}>
          <DashboardIcon aria-hidden size={14} />
          <span>{t("workspaces.preview.embedBlocked.backHome")}</span>
        </DropdownMenuItem>
      ) : null}
    </>
  ) : null;

  let content: ReactNode;
  if (effectiveLoading) {
    content = loader;
  } else if (effectiveError || imageLoadError) {
    content = (
      <PreviewNotice
        alert
        message={effectiveError || t("workspaces.preview.attachment.imageLoadFailed")}
        downloading={downloading}
        onReload={canReload ? handleReload : undefined}
        onOpenExternal={externalUrl && url ? () => openLink(url) : undefined}
        onDownload={handleDownload}
      />
    );
  } else if (!url) {
    content = (
      <PreviewNotice
        message={t("workspaces.preview.attachment.refetchLinkPrompt")}
        onReload={canReload ? handleReload : undefined}
      />
    );
  } else if (imageMode) {
    content = renderImage();
  } else if (htmlMode) {
    content = (
      <>
        {deviceWidth ? (
          <div className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border-1)] bg-[var(--background-fronted)] px-2.5 py-0.5 text-[11px] text-[var(--text-secondary)] shadow-xs">
            <PreviewViewportIcon aria-hidden variant={viewport} size={12} />
            <span>{viewportMeta[viewport].label}</span>
          </div>
        ) : null}
        <div
          className={`relative mx-auto flex min-h-0 flex-1 shrink-0 flex-col bg-[var(--background-fronted)] transition-[width] duration-200 ${
            deviceWidth
              ? "overflow-hidden rounded-2xl border border-[var(--border-1)] shadow-xl"
              : "h-full w-full overflow-hidden"
          }`}
          style={deviceWidth ? { width: deviceWidth } : undefined}
        >
          {documentViewer}
          {htmlSlow ? (
            <SlowPageNotice
              onReload={handleReload}
              onOpenExternal={openPage}
              onDismiss={() => setHtmlSlow(false)}
            />
          ) : null}
          <WebsiteAnnotationOverlay context={annotationContext} />
          {htmlSelectionToolbar}
        </div>
      </>
    );
  } else if (isSelectableDocument) {
    content = (
      <div ref={docStageRef} className="relative size-full min-h-0" data-preview-doc-quote-bounds="true">
        <AgentTranscriptSelectionActionProvider
          action={ready && !annotationActive && documentSelectableMode ? selectionAction : null}
          rowSelector="[data-preview-doc-quote-row]"
          boundsSelector="[data-preview-doc-quote-bounds]"
          traverseShadowRoots
          className="size-full"
        >
          <div className="size-full min-h-0" data-preview-doc-quote-row="true">
            {documentViewer}
          </div>
        </AgentTranscriptSelectionActionProvider>
      </div>
    );
  } else {
    content = documentViewer;
  }

  return (
    <aside
      aria-label={t(
        htmlMode
          ? "workspaces.preview.htmlPreviewAria"
          : imageMode
            ? "workspaces.preview.imagePreviewAria"
            : "workspaces.preview.filePreviewAria",
        { name },
      )}
      className="dokod-website-preview"
    >
      <PreviewPanelHeader
        title={title}
        name={name}
        mimeType={mimeType}
        meta={metaParts}
        toolbarLabel={t(
          htmlMode
            ? "workspaces.preview.htmlToolbarAria"
            : "workspaces.preview.attachment.toolbarAria",
        )}
        downloading={downloading}
        tools={tools}
        menu={menu}
        backTitle={canGoBack ? previewContentName(sidebar.peekBack()) : undefined}
        onBack={canGoBack ? onBack : undefined}
        onReload={canReload ? handleReload : undefined}
      />
      <div
        className={
          htmlMode
            ? `dokod-website-stage relative flex min-h-0 flex-1 flex-col overflow-auto ${
                deviceWidth && ready ? "items-center gap-2.5 px-4 pt-3 pb-5" : ""
              }`
            : "relative min-h-0 flex-1 overflow-hidden bg-[var(--background-panel)]"
        }
      >
        {content}
      </div>
    </aside>
  );
}
