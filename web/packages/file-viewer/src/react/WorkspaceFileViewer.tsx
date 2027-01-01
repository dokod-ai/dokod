import { viewerStyles } from "./assetPaths.ts";
import { Button } from "@dokod/ui-system/components/button";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { downloadFileBytes } from "./downloadFileBytes.ts";
import { ImageFilePreview } from "./ImageFilePreview.tsx";
import {
  installFileViewerImageResources,
  type ResolvedFileViewerImage,
} from "./fileViewerImageResources.ts";
import {
  forwardRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ForwardRefExoticComponent,
  type ForwardedRef,
  type RefAttributes,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ZoomInIcon, ZoomOutIcon } from "./viewer-icons.tsx";
import { SegmentBar } from "./controls.tsx";
import type { FileViewerHandle, FileViewerProps } from "@file-viewer/react";
import type {
  WorkspaceFileViewerCatalog,
  WorkspaceFileViewerCustomRenderer,
  WorkspaceFileViewerFlyfishRenderer,
  WorkspaceFileViewerFlyfishRuntime,
  WorkspaceFileViewerRendererContribution,
} from "../core/index.ts";
import {
  WorkspaceArchiveFileViewer,
  type WorkspaceFileViewerArchiveLabels,
} from "./WorkspaceArchiveFileViewer.tsx";
import {
  createWorkspaceFileViewerHostOptions,
  resolveWorkspaceFileViewerTheme,
  type WorkspaceFileViewerTheme,
  type WorkspaceFileViewerVariant,
} from "./workspaceFileViewerHostOptions.ts";
import {
  createWorkspaceFileViewerChromeSuppressionCss,
  shouldSuppressWorkspaceViewerMediaControls,
} from "./workspaceFileViewerChromeSuppression.ts";
import {
  isWorkspaceHtmlFile,
  isWorkspaceMarkdownFile,
} from "../core/workspaceHtmlFile.ts";
import type { HtmlPreviewHostRequest, HtmlPreviewSelection } from "./htmlPreviewTransport.ts";
import { WorkspaceHtmlPreview } from "./WorkspaceHtmlPreview.tsx";
import { installWorkspaceImageViewerGestures } from "./workspaceImageViewerGestures.ts";
import {
  installWorkspaceOfficePageNavigator,
  type WorkspaceFileViewerOfficeLabels,
} from "./workspaceOfficePageNavigator.ts";
import { installWorkspacePdfThumbnailBridge } from "./workspacePdfThumbnailBridge.ts";
import {
  disposeWorkspacePdfToolbarActionsHost,
  ensureWorkspacePdfToolbarActionsHost,
} from "./workspacePdfToolbarActions.ts";

import { ContentFileViewer } from "./ContentFileViewer.tsx";
import { PresentationFileViewer } from "./PresentationFileViewer.tsx";
import {
  WorkspaceMediaPlayer,
  type WorkspaceFileViewerMediaLabels,
} from "./WorkspaceMediaPlayer.tsx";
import { attachHiddenMediaPauseGuard } from "./mediaVisibilityPause.ts";
import {
  WorkspaceFileViewerZoomSlider,
  type WorkspaceFileViewerZoomLabels,
} from "./WorkspaceFileViewerZoomSlider.tsx";

export interface PreparedFileViewerHtml {
  readonly html: string;
  /** Determined by the host when preparing the document, never by frame messages. */
  readonly followTheme: boolean;
}

export interface FileViewerResourceAdapter {
  htmlEndpoint?: string;
  previewId?: string;
  htmlReloadVersion?: number;
  onHtmlEvent?(event: { kind: string; details: Record<string, unknown> }): void;
  /** Handles what the page may not do itself; the prepared document must carry the host bridge. */
  onHtmlHostRequest?(request: HtmlPreviewHostRequest): void;
  onHtmlSelection?(selection: HtmlPreviewSelection | null): void;
  onHtmlFrame?(frame: HTMLIFrameElement | null): void;
  prepareHtml?(source: string, signal: AbortSignal): Promise<PreparedFileViewerHtml>;
  resolveImage?(url: string, signal: AbortSignal): Promise<ResolvedFileViewerImage>;
}

export type FileViewerDocumentMode = "preview" | "code";

type WorkspaceFileViewerProps = {
  readonly buffer?: ArrayBuffer;
  readonly archiveLabels?: WorkspaceFileViewerArchiveLabels;
  readonly catalog: WorkspaceFileViewerCatalog;
  readonly className?: string;
  /** Host-controlled preview/source mode of Markdown; replaces the built-in switch. HTML is preview-only. */
  readonly documentMode?: FileViewerDocumentMode;
  readonly fileName: string;
  readonly fallback?: ReactNode;
  readonly htmlLabels?: WorkspaceFileViewerHtmlLabels;
  readonly mediaLabels?: WorkspaceFileViewerMediaLabels;
  readonly mediaMenuItems?: React.ReactNode;
  readonly onDownload?: () => void;
  readonly resources?: FileViewerResourceAdapter;
  readonly loadingFallback?: ReactNode;
  readonly mimeType?: string;
  readonly onMetadataChange?: (
    metadata: import("../core/contentEngine.ts").FileViewerMetadata,
  ) => void;
  readonly officeLabels?: WorkspaceFileViewerOfficeLabels;
  readonly onStateChange?: FileViewerProps["onStateChange"];
  /** Whether Markdown documents expose their preview/source mode switch. */
  readonly showMarkdownModeToggle?: boolean;
  readonly toolbarActions?: ReactNode;
  readonly url?: string;
  readonly variant?: WorkspaceFileViewerVariant;
  /** When false (e.g. collapsed keep-alive sidebar), pauses active media playback. */
  readonly visible?: boolean;
  /**
   * `slider` replaces renderer zoom chrome with a bottom-centred slider that
   * opens at 100%, for renderers that support exact zoom (images, PDF, Word,
   * text). Card previews ignore it.
   */
  readonly zoomControl?: WorkspaceFileViewerZoomControl;
  readonly zoomLabels?: WorkspaceFileViewerZoomLabels;
};
export type WorkspaceFileViewerZoomControl = "default" | "slider";

export const WorkspaceFileViewer: ForwardRefExoticComponent<
  WorkspaceFileViewerProps & RefAttributes<FileViewerHandle>
> = forwardRef<FileViewerHandle, WorkspaceFileViewerProps>(
  function WorkspaceFileViewerImpl(input, ref) {
    const theme = useWorkspaceFileViewerTheme();
    const immediate = input.catalog.find(input.fileName, input.mimeType);
    const [probed, setProbed] = useState<
      WorkspaceFileViewerRendererContribution | null | undefined
    >(undefined);
    const contribution = immediate?.probe ? probed : immediate;

    useEffect(() => {
      if (!immediate?.probe) {
        setProbed(undefined);
        return undefined;
      }
      setProbed(undefined);
      let active = true;
      void input.catalog
        .resolve({
          ...(input.buffer ? { bytes: new Uint8Array(input.buffer) } : {}),
          fileName: input.fileName,
          ...(input.mimeType ? { mimeType: input.mimeType } : {}),
        })
        .then((resolved) => {
          if (active) setProbed(resolved);
        })
        .catch(() => {
          if (active) setProbed(null);
        });
      return () => {
        active = false;
      };
    }, [
      immediate,
      input.buffer,
      input.catalog,
      input.fileName,
      input.mimeType,
    ]);

    const playableMediaSource = input.url
      ? immediate
      : input.buffer
        ? contribution
        : null;
    const remoteMediaKind = playableMediaSource
      ? resolveRemotePlayableMediaKind(input.fileName, input.mimeType)
      : null;
    if (remoteMediaKind) {
      return wrapWithToolbar(
        <RemoteMediaFileViewer
          key={`${remoteMediaKind}:${input.url ?? input.fileName}`}
          input={input}
          kind={remoteMediaKind}
        />,
        input.toolbarActions,
      );
    }

    // Raster URL sources are decoded by the visible image, not buffered by the parser.
    // Bytes, SVG and generic MIME continue through their existing renderer.
    if (
      contribution?.renderer.kind === "flyfish" &&
      contribution.renderer.rendererId === "preset-lite" &&
      input.url &&
      !input.buffer &&
      /^image\/(?:png|jpeg|webp|gif|avif|apng|bmp|x-icon|vnd\.microsoft\.icon)$/iu.test(
        input.mimeType ?? "",
      )
    ) {
      return wrapWithToolbar(
        <RemoteRasterFileViewer key={input.url} input={input} />,
        input.toolbarActions,
      );
    }

    if (contribution === undefined) {
      return wrapWithToolbar(
        input.loadingFallback ?? null,
        input.toolbarActions,
      );
    }
    if (contribution === null) {
      return wrapWithToolbar(input.fallback ?? null, input.toolbarActions);
    }
    if (
      contribution.renderer.kind === "host" &&
      contribution.renderer.hostKind === "archive"
    ) {
      return wrapWithToolbar(
        <WorkspaceArchiveFileViewer
          buffer={input.buffer}
          className={input.className}
          fallback={input.fallback}
          fileName={input.fileName}
          loadingFallback={input.loadingFallback}
          labels={input.archiveLabels}
          onStateChange={input.onStateChange}
          renderChild={({ buffer, fileName }) => (
            <WorkspaceFileViewer
              archiveLabels={input.archiveLabels}
              buffer={buffer}
              catalog={input.catalog}
              className="size-full min-h-0"
              fallback={input.fallback}
              fileName={fileName}
              htmlLabels={input.htmlLabels}
              loadingFallback={input.loadingFallback}
              mediaLabels={input.mediaLabels}
              officeLabels={input.officeLabels}
              mediaMenuItems={input.mediaMenuItems}
              onDownload={input.onDownload}
              variant="embedded"
              visible={input.visible}
            />
          )}
          url={input.url}
          variant={input.variant}
        />,
        input.toolbarActions,
      );
    }
    if (
      contribution.renderer.kind === "host" &&
      contribution.renderer.hostKind === "presentation"
    ) {
      return (
        <PresentationFileViewer
          {...input}
          labels={input.officeLabels}
          load={contribution.renderer.load}
        />
      );
    }
    if (
      contribution.renderer.kind === "host" &&
      contribution.renderer.hostKind === "content"
    ) {
      return wrapWithToolbar(
        <ContentFileViewer {...input} load={contribution.renderer.load} />,
        input.toolbarActions,
      );
    }
    if (contribution.renderer.kind === "custom") {
      return wrapWithToolbar(
        <CustomRendererHost
          buffer={input.buffer}
          className={input.className}
          fallback={input.fallback}
          fileName={input.fileName}
          variant={input.variant}
          load={contribution.renderer.load}
          loadingFallback={input.loadingFallback}
          mimeType={input.mimeType}
          url={input.url}
        />,
        input.toolbarActions,
      );
    }
    const { renderer } = contribution;
    const viewer = (
      <FlyfishRendererHost
        buffer={input.buffer}
        className={input.className}
        fileName={input.fileName}
        forwardedRef={ref}
        key={contribution.id}
        loadingFallback={input.loadingFallback}
        fallback={input.fallback}
        mimeType={input.mimeType}
        onStateChange={input.onStateChange}
        officeLabels={input.officeLabels}
        renderer={renderer}
        theme={theme}
        toolbarActions={input.toolbarActions}
        url={input.url}
        variant={input.variant}
        visible={input.visible}
        zoomControl={input.zoomControl}
        zoomLabels={input.zoomLabels}
      />
    );
    const isPdfFlyfishPreview =
      contribution.renderer.kind === "flyfish" &&
      input.variant !== "card" &&
      Boolean(input.toolbarActions) &&
      isWorkspacePdfFile(input.fileName, input.mimeType);
    const html = isWorkspaceHtmlFile(input.fileName, input.mimeType);
    const markdown = isWorkspaceMarkdownFile(input.fileName, input.mimeType);
    if ((!html && !markdown) || (!input.url && !input.buffer)) {
      return isPdfFlyfishPreview
        ? viewer
        : wrapWithToolbar(viewer, input.toolbarActions);
    }
    return (
      <WorkspaceTextDocumentFileViewer
        renderCode={() => (
          <FlyfishRendererHost
            buffer={input.buffer}
            className={input.className}
            fileName={`${input.fileName}.txt`}
            forwardedRef={ref}
            loadingFallback={input.loadingFallback}
            fallback={input.fallback}
            onStateChange={input.onStateChange}
            renderer={renderer}
            theme={theme}
            url={input.url}
            variant={input.variant}
          />
        )}
        markdownViewer={markdown ? viewer : undefined}
        resources={input.resources}
        buffer={input.buffer}
        fileName={input.fileName}
        labels={input.htmlLabels}
        loadingFallback={input.loadingFallback}
        mode={input.documentMode}
        onStateChange={input.onStateChange}
        showMarkdownModeToggle={input.showMarkdownModeToggle}
        toolbarActions={input.toolbarActions}
        url={input.url}
        variant={input.variant}
      />
    );
  },
);

export interface WorkspaceFileViewerHtmlLabels {
  readonly code: string;
  readonly error: string;
  readonly loading: string;
  readonly mode: string;
  readonly preview: string;
}

function wrapWithToolbar(
  content: ReactNode,
  toolbarActions: ReactNode | undefined,
): ReactNode {
  if (!toolbarActions) return content;
  return (
    <div className="flex size-full min-h-0 flex-col bg-[var(--file-viewer-surface,var(--background-fronted))]">
      <WorkspaceFileViewerToolbar>{toolbarActions}</WorkspaceFileViewerToolbar>
      <div className="relative min-h-0 flex-1">{content}</div>
    </div>
  );
}

function WorkspaceFileViewerToolbar({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <div className="flex h-11 shrink-0 items-center justify-end gap-2 border-b border-[var(--border-1)] px-3">
      {children}
    </div>
  );
}

const DEFAULT_HTML_LABELS: WorkspaceFileViewerHtmlLabels = {
  code: "Code",
  error: "This HTML file could not be previewed.",
  loading: "Loading HTML preview",
  mode: "HTML view mode",
  preview: "Preview",
};

type FlyfishFileViewerComponent =
  (typeof import("@file-viewer/react"))["default"];

const REMOTE_PLAYABLE_VIDEO_EXT_RE = /\.(?:mp4|webm|mov|m4v|ogv|mpeg)$/iu;
const REMOTE_PLAYABLE_AUDIO_EXT_RE =
  /\.(?:mp3|wav|ogg|oga|m4a|aac|flac|opus|weba)$/iu;

export function resolveRemotePlayableMediaKind(
  fileName: string,
  mimeType?: string,
): "video" | "audio" | null {
  const mime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (mime.startsWith("video/")) {
    return "video";
  }
  if (mime.startsWith("audio/")) {
    if (mime === "audio/midi" || mime === "audio/x-midi") return null;
    return "audio";
  }
  if (!mime || mime === "application/octet-stream") {
    const cleanName = fileName.split(/[?#]/u, 1)[0]?.trim() ?? "";
    if (REMOTE_PLAYABLE_VIDEO_EXT_RE.test(cleanName)) return "video";
    if (REMOTE_PLAYABLE_AUDIO_EXT_RE.test(cleanName)) return "audio";
  }
  return null;
}

const PLAYABLE_MEDIA_MIME_BY_EXT: Readonly<Record<string, string>> = {
  aac: "audio/aac",
  flac: "audio/flac",
  m4a: "audio/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  mp4: "video/mp4",
  mpeg: "video/mpeg",
  oga: "audio/ogg",
  ogg: "audio/ogg",
  ogv: "video/ogg",
  opus: "audio/opus",
  wav: "audio/wav",
  weba: "audio/webm",
  webm: "video/webm",
};

function resolvePlayableMediaMimeType(
  fileName: string,
  mimeType?: string,
): string | undefined {
  const normalized = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (normalized.startsWith("video/") || normalized.startsWith("audio/")) {
    return normalized;
  }
  const cleanName = fileName.split(/[?#]/u, 1)[0]?.trim() ?? "";
  const dot = cleanName.lastIndexOf(".");
  if (dot <= 0 || dot === cleanName.length - 1) return undefined;
  return PLAYABLE_MEDIA_MIME_BY_EXT[cleanName.slice(dot + 1).toLowerCase()];
}

function RemoteMediaFileViewer({
  input,
  kind,
}: {
  readonly input: WorkspaceFileViewerProps;
  readonly kind: "video" | "audio";
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const [bufferObjectUrl, setBufferObjectUrl] = useState<string | null>(null);
  const notify = useRef(input.onStateChange);
  notify.current = input.onStateChange;
  const notifyMeta = useRef(input.onMetadataChange);
  notifyMeta.current = input.onMetadataChange;

  useEffect(() => {
    if (input.url || !input.buffer) {
      setBufferObjectUrl(null);
      return undefined;
    }
    const resolvedMime = resolvePlayableMediaMimeType(
      input.fileName,
      input.mimeType,
    );
    const blob = new Blob(
      [input.buffer],
      resolvedMime ? { type: resolvedMime } : undefined,
    );
    const nextUrl = URL.createObjectURL(blob);
    setBufferObjectUrl(nextUrl);
    return () => {
      URL.revokeObjectURL(nextUrl);
    };
  }, [input.buffer, input.fileName, input.mimeType, input.url]);

  useEffect(() => {
    notify.current?.({
      loading,
      ready: !loading && !error,
      error,
      lastEvent: null,
      lifecycle: null,
      availability: null,
      search: null,
      zoom: null,
      location: null,
    });
  }, [loading, error]);

  const handleReady = () => {
    setLoading(false);
    setError(null);
    notifyMeta.current?.({ kind });
  };

  const handleError = () => {
    setLoading(false);
    setError(
      new Error(
        kind === "video" ? "Video preview failed" : "Audio preview failed",
      ),
    );
  };

  if (error) return input.fallback ?? null;

  const mediaSrc = input.url ?? bufferObjectUrl;
  if (!mediaSrc) return input.loadingFallback ?? null;

  const isCard = input.variant === "card";
  const controls = !isCard;

  return (
    <div
      className={input.className}
      data-remote-media-kind={kind}
      style={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        height: "100%",
        width: "100%",
        padding: isCard ? 0 : "16px",
        boxSizing: "border-box",
        background: "var(--file-viewer-surface, var(--background-panel))",
      }}
    >
      {kind === "video" ? (
        <WorkspaceMediaPlayer
          className="max-h-full max-w-full"
          controls={controls}
          fileName={input.fileName}
          kind="video"
          labels={input.mediaLabels}
          mediaMenuItems={input.mediaMenuItems}
          onDownload={input.onDownload}
          mediaClassName="max-h-full max-w-full object-contain outline-none"
          src={mediaSrc}
          visible={input.visible}
          onCanPlay={handleReady}
          onError={handleError}
          onLoadedMetadata={handleReady}
        />
      ) : (
        <WorkspaceMediaPlayer
          className="w-full max-w-[420px]"
          controls={controls}
          fileName={input.fileName}
          kind="audio"
          labels={input.mediaLabels}
          mediaMenuItems={input.mediaMenuItems}
          onDownload={input.onDownload}
          src={mediaSrc}
          visible={input.visible}
          onCanPlay={handleReady}
          onError={handleError}
          onLoadedMetadata={handleReady}
        />
      )}
    </div>
  );
}

function RemoteRasterFileViewer({
  input,
}: {
  input: WorkspaceFileViewerProps;
}) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | null>(null);
  const notify = useRef(input.onStateChange);
  notify.current = input.onStateChange;
  // Publish committed decode state so an early image event cannot be reset by mount.
  useEffect(() => {
    notify.current?.({
      loading,
      ready: !loading && !error,
      error,
      lastEvent: null,
      lifecycle: null,
      availability: null,
      search: null,
      zoom: null,
      location: null,
    });
  }, [loading, error]);
  const onError = () => {
    setLoading(false);
    setError(new Error("Image preview failed"));
  };
  const onLoad = () => {
    setLoading(false);
    input.onMetadataChange?.({ kind: "image" });
  };
  if (error) return input.fallback ?? null;
  return (
    <div
      className={input.className}
      style={{ position: "relative", height: "100%", width: "100%" }}
    >
      {input.variant === "card" ? (
        <img
          alt={input.fileName}
          className="size-full object-contain"
          crossOrigin="anonymous"
          referrerPolicy="no-referrer"
          src={input.url}
          onError={onError}
          onLoad={onLoad}
        />
      ) : (
        <ImageFilePreview
          remote
          model={{ objectUrl: input.url!, title: input.fileName }}
          onError={onError}
          onLoad={onLoad}
          zoomControl={input.zoomControl === "slider" ? "slider" : "none"}
          zoomLabels={input.zoomLabels}
        />
      )}
      {loading && input.loadingFallback ? (
        <div style={{ position: "absolute", inset: 0 }}>
          {input.loadingFallback}
        </div>
      ) : null}
    </div>
  );
}

type FlyfishRendererReadyValue = {
  readonly component: FlyfishFileViewerComponent;
  readonly renderer: WorkspaceFileViewerFlyfishRuntime;
};

type FlyfishRendererLoadState =
  | { readonly status: "failed" }
  | { readonly status: "loading" }
  | (FlyfishRendererReadyValue & {
      readonly status: "ready";
    });

const resolvedFlyfishRendererCache = new WeakMap<
  WorkspaceFileViewerFlyfishRenderer,
  FlyfishRendererReadyValue
>();
const inflightFlyfishRendererLoads = new WeakMap<
  WorkspaceFileViewerFlyfishRenderer,
  Promise<FlyfishRendererReadyValue>
>();

function loadFlyfishRenderer(
  renderer: WorkspaceFileViewerFlyfishRenderer,
): Promise<FlyfishRendererReadyValue> {
  const cached = resolvedFlyfishRendererCache.get(renderer);
  if (cached) return Promise.resolve(cached);
  const inflight = inflightFlyfishRendererLoads.get(renderer);
  if (inflight) return inflight;
  const rendererRuntime = renderer.load
    ? Promise.resolve().then(() => renderer.load())
    : Promise.resolve({
        ...(renderer.preset ? { preset: renderer.preset } : {}),
        ...(renderer.renderers ? { renderers: renderer.renderers } : {}),
      });
  const work = Promise.all([import("@file-viewer/react"), rendererRuntime])
    .then(([module, runtime]) => {
      const ready: FlyfishRendererReadyValue = {
        component: module.default,
        renderer: runtime,
      };
      resolvedFlyfishRendererCache.set(renderer, ready);
      return ready;
    })
    .finally(() => {
      if (inflightFlyfishRendererLoads.get(renderer) === work) {
        inflightFlyfishRendererLoads.delete(renderer);
      }
    });
  inflightFlyfishRendererLoads.set(renderer, work);
  return work;
}

/**
 * Speculatively warms the viewer runtime/engine chunk for a file name + MIME
 * type so opening the preview panel mounts immediately without waiting on
 * sequential chunk + file downloads.
 */
export function preloadFileViewerRenderer(
  catalog: WorkspaceFileViewerCatalog,
  fileName: string,
  mimeType?: string,
): void {
  if (resolveRemotePlayableMediaKind(fileName, mimeType) !== null) return;
  const contribution = catalog.find(fileName, mimeType);
  if (!contribution) return;
  const renderer = contribution.renderer;
  if (renderer.kind === "flyfish") {
    void loadFlyfishRenderer(renderer).catch(() => undefined);
    return;
  }
  if ("load" in renderer && typeof renderer.load === "function") {
    void Promise.resolve()
      .then((): Promise<unknown> => renderer.load())
      .catch(() => undefined);
  }
}

const MAX_PDF_PREVIEW_BYTES = 100 * 1024 * 1024;

function isWorkspacePdfFile(fileName: string, mimeType?: string): boolean {
  const cleanName =
    fileName.trim().split(/[?#]/u, 1)[0]?.split(/[\\/]/u).at(-1) ?? "";
  const dot = cleanName.lastIndexOf(".");
  if (dot > 0 && dot < cleanName.length - 1) {
    return cleanName.slice(dot + 1).toLowerCase() === "pdf";
  }
  const normalizedMime =
    mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return normalizedMime === "application/pdf";
}

function cloneArrayBuffer(buffer: ArrayBuffer): ArrayBuffer {
  if (buffer.byteLength === 0) return new ArrayBuffer(0);
  return buffer.slice(0);
}

function createViewerState(
  loading: boolean,
  error: unknown = null,
): Parameters<NonNullable<FileViewerProps["onStateChange"]>>[0] {
  return {
    loading,
    ready: false,
    error,
    lastEvent: null,
    lifecycle: null,
    availability: null,
    search: null,
    zoom: null,
    location: null,
  };
}

type PdfFetchState =
  | { readonly status: "loading"; readonly url: string }
  | { readonly status: "ready"; readonly url: string; readonly buffer: ArrayBuffer }
  | { readonly status: "error"; readonly url: string; readonly error: unknown };

function FlyfishRendererHost({
  buffer,
  className,
  fallback,
  fileName,
  forwardedRef,
  loadingFallback,
  mimeType,
  officeLabels,
  onStateChange,
  renderer,
  theme,
  toolbarActions,
  url,
  variant,
  visible,
  zoomControl,
  zoomLabels,
}: {
  readonly buffer?: ArrayBuffer;
  readonly className?: string;
  readonly fallback?: ReactNode;
  readonly fileName: string;
  readonly forwardedRef: ForwardedRef<FileViewerHandle>;
  readonly loadingFallback?: ReactNode;
  readonly mimeType?: string;
  readonly onMetadataChange?: (
    metadata: import("../core/contentEngine.ts").FileViewerMetadata,
  ) => void;
  readonly officeLabels?: WorkspaceFileViewerOfficeLabels;
  readonly onStateChange?: FileViewerProps["onStateChange"];
  readonly renderer: WorkspaceFileViewerFlyfishRenderer;
  readonly theme: WorkspaceFileViewerTheme;
  readonly toolbarActions?: ReactNode;
  readonly url?: string;
  readonly variant?: WorkspaceFileViewerVariant;
  /** When false (e.g. collapsed keep-alive sidebar), pauses active media playback. */
  readonly visible?: boolean;
  readonly zoomControl?: WorkspaceFileViewerZoomControl;
  readonly zoomLabels?: WorkspaceFileViewerZoomLabels;
}): ReactNode {
  const [state, setState] = useState<FlyfishRendererLoadState>(() => {
    const cached = resolvedFlyfishRendererCache.get(renderer);
    return cached ? { ...cached, status: "ready" } : { status: "loading" };
  });
  const isPdf = isWorkspacePdfFile(fileName, mimeType);
  const hasInputBuffer = buffer !== undefined && buffer.byteLength > 0;
  const needsPdfUrlFetch = isPdf && !hasInputBuffer && Boolean(url);
  const [pdfFetchState, setPdfFetchState] = useState<PdfFetchState | null>(
    null,
  );
  const notifyStateChange = useRef(onStateChange);
  notifyStateChange.current = onStateChange;

  useEffect(() => {
    const cached = resolvedFlyfishRendererCache.get(renderer);
    if (cached) {
      setState((prev) =>
        prev.status === "ready" &&
        prev.component === cached.component &&
        prev.renderer === cached.renderer
          ? prev
          : { ...cached, status: "ready" },
      );
      return;
    }
    let active = true;
    setState({ status: "loading" });
    void loadFlyfishRenderer(renderer)
      .then((ready) => {
        if (active) {
          setState({ ...ready, status: "ready" });
        }
      })
      .catch((error: unknown) => {
        if (!active) return;
        setState({ status: "failed" });
        notifyStateChange.current?.(createViewerState(false, error));
      });
    return () => {
      active = false;
    };
  }, [renderer]);

  useEffect(() => {
    if (!needsPdfUrlFetch || !url) {
      setPdfFetchState(null);
      return undefined;
    }
    const controller = new AbortController();
    let active = true;
    setPdfFetchState({ status: "loading", url });
    notifyStateChange.current?.(createViewerState(true));
    void downloadFileBytes(url, controller.signal, { maxBytes: MAX_PDF_PREVIEW_BYTES })
      .then((fetchedBuffer) => {
        if (!active || controller.signal.aborted) return;
        setPdfFetchState({ status: "ready", url, buffer: fetchedBuffer });
      })
      .catch((error: unknown) => {
        if (!active || controller.signal.aborted) return;
        setPdfFetchState({ status: "error", url, error });
        notifyStateChange.current?.(createViewerState(false, error));
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [needsPdfUrlFetch, url]);

  type ViewerOptions = NonNullable<FileViewerProps["options"]>;
  // Flyfish reloads the source whenever its options reference changes.
  const options = useMemo<ViewerOptions>(() => {
    const runtime = state.status === "ready" ? state.renderer : undefined;
    const hostOptions = createWorkspaceFileViewerHostOptions(variant, theme);
    return {
      builtinRenderers: "none",
      ...hostOptions,
      rendererMode: "replace",
      // WorkspaceFileViewer loads PDFs into a single ArrayBuffer and omits url
      // on Flyfish so @file-viewer/renderer-pdf renders from { data } without
      // issuing cross-origin Range requests.
      pdf: {
        ...hostOptions.pdf,
        streaming: false,
        ...(runtime?.assetBaseUrl
          ? {
              workerUrl: `${runtime.assetBaseUrl}pdf/pdf.worker.mjs`,
              cMapUrl: `${runtime.assetBaseUrl}pdf/cmaps/`,
              wasmUrl: `${runtime.assetBaseUrl}pdf/wasm/`,
              standardFontDataUrl: `${runtime.assetBaseUrl}pdf/standard_fonts/`,
              cjkFontFallbackPath: `${runtime.assetBaseUrl}pdf/fonts/`,
            }
          : {}),
      },
      ...(runtime?.assetBaseUrl
        ? {
            iwork: {
              workerUrl: `${runtime.assetBaseUrl}iwork/iwork.worker.js`,
            },
            presentation: {
              workerUrl: `${runtime.assetBaseUrl}pptx/pptx.worker.js`,
              pptModuleUrl: `${runtime.assetBaseUrl}ppt/index.mjs`,
              pptWorkerUrl: `${runtime.assetBaseUrl}ppt/worker.mjs`,
              pptWasmUrl: `${runtime.assetBaseUrl}ppt/ppt-native.wasm`,
              pptFontUrl: `${runtime.assetBaseUrl}ppt/ppt-font-cjk.otf`,
            },
          }
        : {}),
      ...(runtime?.preset
        ? {
            // Flyfish's preset packages specialize the browser target to
            // HTMLDivElement while React's public options retain HTMLElement.
            // This is the sole variance bridge; registry consumers stay typed.
            preset: runtime.preset as ViewerOptions["preset"],
          }
        : {}),
      ...(runtime?.renderers
        ? {
            renderers: runtime.renderers as ViewerOptions["renderers"],
          }
        : {}),
      styleIsolation: "shadow",
    };
  }, [state, theme, variant]);

  const currentPdfFetch =
    needsPdfUrlFetch && url
      ? pdfFetchState?.url === url
        ? pdfFetchState
        : ({ status: "loading", url } as const)
      : null;

  if (currentPdfFetch?.status === "error") return fallback ?? null;
  if (state.status === "failed") return fallback ?? null;
  if (state.status === "loading" || currentPdfFetch?.status === "loading") {
    return loadingFallback ?? null;
  }

  const resolvedBuffer =
    currentPdfFetch?.status === "ready" ? currentPdfFetch.buffer : buffer;

  return (
    <WorkspaceFileViewerFrame
      FileViewerComponent={state.component}
      buffer={resolvedBuffer}
      className={className}
      fallback={fallback}
      fileName={fileName}
      forwardedRef={forwardedRef}
      mimeType={mimeType}
      officeLabels={officeLabels}
      onStateChange={onStateChange}
      options={options}
      toolbarActions={toolbarActions}
      url={url}
      variant={variant}
      visible={visible}
      zoomControl={zoomControl}
      zoomLabels={zoomLabels}
    />
  );
}

function WorkspaceTextDocumentFileViewer({
  buffer,
  renderCode,
  markdownViewer,
  resources,
  fileName,
  labels = DEFAULT_HTML_LABELS,
  loadingFallback,
  mode: hostMode,
  onStateChange,
  showMarkdownModeToggle = true,
  toolbarActions,
  url,
  variant,
}: {
  readonly buffer?: ArrayBuffer;
  /** Renders the Markdown source view. */
  readonly renderCode: () => ReactNode;
  readonly markdownViewer?: ReactNode;
  readonly resources?: FileViewerResourceAdapter;
  readonly fileName: string;
  readonly labels?: WorkspaceFileViewerHtmlLabels;
  readonly loadingFallback?: ReactNode;
  readonly mode?: FileViewerDocumentMode;
  readonly onStateChange?: FileViewerProps["onStateChange"];
  readonly showMarkdownModeToggle?: boolean;
  readonly toolbarActions?: ReactNode;
  readonly url?: string;
  readonly variant?: WorkspaceFileViewerVariant;
}): ReactNode {
  const isMarkdown = markdownViewer !== undefined;
  const prepareHtml = resources?.prepareHtml;
  const resolveImageOption = resources?.resolveImage;
  const [ownMode, setMode] = useState<FileViewerDocumentMode>("preview");
  const mode = isMarkdown ? (hostMode ?? ownMode) : "preview";
  const [codeViewerActivated, setCodeViewerActivated] = useState(false);
  const notifyStateChange = useRef(onStateChange);
  notifyStateChange.current = onStateChange;
  const [htmlSource, setHtmlSource] = useState<PreparedFileViewerHtml | null>(null);
  const [htmlFailed, setHtmlFailed] = useState(false);

  useEffect(() => {
    if (mode === "code") setCodeViewerActivated(true);
  }, [mode]);

  useEffect(() => {
    setMode("preview");
    setCodeViewerActivated(false);
    setHtmlSource(null);
    setHtmlFailed(false);
    if (isMarkdown) return;
    let active = true;
    const controller = new AbortController();
    async function load() {
      if (!buffer && !url) throw new Error("Missing document");
      const bytes = buffer ?? (await downloadFileBytes(url!, controller.signal));
      let source = new TextDecoder().decode(bytes);
      if (prepareHtml) {
        const prepared = await prepareHtml(source, controller.signal);
        if (active) setHtmlSource(prepared);
        return;
      }
      if (url) {
        const document = new DOMParser().parseFromString(source, "text/html");
        if (!document.querySelector("base")) {
          const base = document.createElement("base");
          base.href = url;
          document.head.prepend(base);
        }
        source =
          (document.doctype
            ? new XMLSerializer().serializeToString(document.doctype)
            : "") + document.documentElement.outerHTML;
      }
      if (active) setHtmlSource({ html: source, followTheme: false });
    }
    void load().catch((error: unknown) => {
      if (!active || controller.signal.aborted) return;
      setHtmlFailed(true);
      notifyStateChange.current?.(createViewerState(false, error));
    });
    return () => {
      active = false;
      controller.abort();
    };
  }, [buffer, fileName, url, prepareHtml, isMarkdown]);

  const markdownRoot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = markdownRoot.current;
    const resolveImage =
      resolveImageOption ??
      (url ? async (src: string) => new URL(src, url).href : undefined);
    if (!root || !resolveImage) return;
    return installFileViewerImageResources(root, resolveImage);
  }, [resolveImageOption, buffer, fileName, url]);

  const preview =
    markdownViewer !== undefined ? (
      <div className="size-full min-h-0" ref={markdownRoot}>
        {markdownViewer}
      </div>
    ) : htmlFailed ? (
      <div className="flex size-full items-center justify-center px-6 type-body text-[var(--text-secondary)]">
        {labels.error}
      </div>
    ) : htmlSource === null ? (
      loadingFallback ?? (
        <div
          className="flex size-full items-center justify-center px-6 type-body text-[var(--text-secondary)]"
          role="status"
        >
          {labels.loading}
        </div>
      )
    ) : (
      <WorkspaceHtmlPreview
        source={htmlSource.html}
        followTheme={htmlSource.followTheme}
        endpoint={resources?.htmlEndpoint}
        previewId={resources?.previewId}
        reloadVersion={resources?.htmlReloadVersion}
        loadingFallback={loadingFallback}
        onEvent={resources?.onHtmlEvent}
        onHostRequest={resources?.onHtmlHostRequest}
        onSelection={resources?.onHtmlSelection}
        onFrame={resources?.onHtmlFrame}
        title={`${labels.preview}: ${fileName}`}
      />
    );
  if (variant === "card") return preview;
  const showModeToggle = isMarkdown && showMarkdownModeToggle && hostMode === undefined;
  const showToolbar = Boolean(toolbarActions) || showModeToggle;
  return (
    <div className="flex size-full min-h-0 flex-col bg-[var(--file-viewer-surface,var(--background-fronted))]">
      {showToolbar ? (
        <WorkspaceFileViewerToolbar>
          {toolbarActions}
          {showModeToggle ? (
            <SegmentBar<FileViewerDocumentMode>
              ariaLabel={labels.mode}
              onValueChange={setMode}
              segments={[
                { label: labels.preview, value: "preview" },
                { label: labels.code, value: "code" },
              ]}
              size="compact"
              value={mode}
            />
          ) : null}
        </WorkspaceFileViewerToolbar>
      ) : null}
      <div className="relative min-h-0 flex-1">
        <div
          aria-hidden={mode !== "preview"}
          className={
            mode === "preview"
              ? "size-full"
              : "pointer-events-none invisible absolute inset-0"
          }
        >
          {preview}
        </div>
        <div
          aria-hidden={mode !== "code"}
          className={
            mode === "code"
              ? "size-full"
              : "pointer-events-none invisible absolute inset-0"
          }
        >
          {codeViewerActivated || mode === "code" ? renderCode() : null}
        </div>
      </div>
    </div>
  );
}

function getWorkspaceFileViewerTheme(): WorkspaceFileViewerTheme {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return "light" as const;
  }
  return resolveWorkspaceFileViewerTheme({
    configuredTheme: document.documentElement.dataset.theme,
    systemPrefersDark:
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches,
  });
}

function subscribeWorkspaceFileViewerTheme(listener: () => void): () => void {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return () => undefined;
  }
  const media =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : null;
  const observer = new MutationObserver(listener);
  observer.observe(document.documentElement, {
    attributeFilter: ["data-theme"],
    attributes: true,
  });
  media?.addEventListener("change", listener);
  return () => {
    observer.disconnect();
    media?.removeEventListener("change", listener);
  };
}

function useWorkspaceFileViewerTheme(): WorkspaceFileViewerTheme {
  return useSyncExternalStore(
    subscribeWorkspaceFileViewerTheme,
    getWorkspaceFileViewerTheme,
    () => "light" as const,
  );
}

const IMAGE_VIEWER_FILE_PATTERN =
  /\.(avif|bmp|gif|ico|jxl|jpe?g|png|svg|tiff?|webp)$/i;

const imageViewerSurfaceStyle = {
  // file-viewer 渲染面(图片等)的底色经该变量暴露,对齐 host 的前景色板;
  // CSS 变量可穿透库 shadow-root 样式隔离。
  "--file-viewer-render-surface-background": "var(--background-fronted)",
} as CSSProperties;

type ViewerZoomSnapshot = {
  readonly canReset: boolean;
  readonly canZoomIn: boolean;
  readonly canZoomOut: boolean;
  readonly maxScale?: number;
  readonly minScale?: number;
  readonly scale: number;
};

const SLIDER_DEFAULT_MIN_SCALE = 0.1;
const SLIDER_DEFAULT_MAX_SCALE = 5;
const SLIDER_INITIAL_SCALE = 1;

/**
 * File Viewer 宿主框架。完整预览保留图片缩放等交互；资产卡片只展示文件内容，
 * 隐藏渲染器自带的导航和控制条。上游 React API 尚未暴露 thumbnail purpose，
 * 因此 card 模式需要在渲染器 shadow root 挂载后收口这些 UI。
 */
function WorkspaceFileViewerFrame({
  FileViewerComponent,
  buffer,
  className,
  fallback,
  fileName,
  forwardedRef,
  mimeType,
  onStateChange,
  options,
  officeLabels,
  toolbarActions,
  url,
  variant,
  visible = true,
  zoomControl,
  zoomLabels,
}: {
  readonly FileViewerComponent: FlyfishFileViewerComponent;
  readonly buffer?: ArrayBuffer;
  readonly className?: string;
  readonly fallback?: ReactNode;
  readonly fileName: string;
  readonly forwardedRef: ForwardedRef<FileViewerHandle>;
  readonly mimeType?: string;
  readonly onStateChange?: FileViewerProps["onStateChange"];
  readonly options: NonNullable<FileViewerProps["options"]>;
  readonly onMetadataChange?: (
    metadata: import("../core/contentEngine.ts").FileViewerMetadata,
  ) => void;
  readonly officeLabels?: WorkspaceFileViewerOfficeLabels;
  readonly toolbarActions?: ReactNode;
  readonly url?: string;
  readonly variant?: WorkspaceFileViewerVariant;
  /** When false (e.g. collapsed keep-alive sidebar), pauses active media playback. */
  readonly visible?: boolean;
  readonly zoomControl?: WorkspaceFileViewerZoomControl;
  readonly zoomLabels?: WorkspaceFileViewerZoomLabels;
}): ReactNode {
  const isImageFile = IMAGE_VIEWER_FILE_PATTERN.test(fileName);
  const isPlayableMediaFile = resolveRemotePlayableMediaKind(fileName) !== null;
  const isCard = variant === "card";
  const usesZoomSlider = !isCard && zoomControl === "slider";
  const tracksZoom = isImageFile || usesZoomSlider;
  const isPdfFile = isWorkspacePdfFile(fileName, mimeType);
  const needsOfficeNavigator = !isCard && /\.(docx|pptx)$/iu.test(fileName);
  const needsPdfThumbnailBridge = !isCard && isPdfFile;
  const needsPdfToolbarActions =
    !isCard && Boolean(toolbarActions) && isPdfFile;
  const chromeSuppressionCss = createWorkspaceFileViewerChromeSuppressionCss(
    variant,
    fileName,
  );
  const needsHostConfiguration =
    Boolean(chromeSuppressionCss) ||
    usesZoomSlider ||
    isImageFile ||
    isPlayableMediaFile ||
    needsOfficeNavigator ||
    needsPdfThumbnailBridge ||
    needsPdfToolbarActions;
  const frameRef = useRef<HTMLDivElement | null>(null);
  const mediaCleanupRef = useRef<(() => void) | null>(null);
  const hiddenMediaPauseCleanupRef = useRef<(() => void) | null>(null);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const handleRef = useRef<FileViewerHandle | null>(null);
  const gestureCleanupRef = useRef<(() => void) | null>(null);
  const gestureSurfaceRef = useRef<HTMLElement | null>(null);
  const officeCleanupRef = useRef(
    new Map<ShadowRoot | HTMLElement, () => void>(),
  );
  const pdfCleanupRef = useRef(new Map<ShadowRoot | HTMLElement, () => void>());
  const pdfToolbarActionsObserverRef = useRef(
    new Map<ShadowRoot | HTMLElement, MutationObserver>(),
  );
  const pdfToolbarActionsHostRef = useRef<HTMLElement | null>(null);
  const [pdfToolbarActionsHost, setPdfToolbarActionsHost] =
    useState<HTMLElement | null>(null);
  const [zoom, setZoom] = useState<ViewerZoomSnapshot | null>(null);
  const [zoomAvailable, setZoomAvailable] = useState(false);
  const renderSource = useMemo(
    () => ({ buffer, fileName, options, url }),
    [buffer, fileName, options, url],
  );
  const renderSourceRef = useRef(renderSource);
  renderSourceRef.current = renderSource;
  const [failedSource, setFailedSource] = useState<typeof renderSource | null>(
    null,
  );
  const renderFailed = failedSource === renderSource;
  const { pendingScale: pendingSliderScale, request: requestSliderZoom } =
    useSliderZoomRequests(handleRef);
  const sliderSourceKey = `${fileName}\u0000${url ?? ""}`;
  const sliderSourceKeyRef = useRef(sliderSourceKey);
  sliderSourceKeyRef.current = sliderSourceKey;
  const initialSliderZoomSourceRef = useRef<string | null>(null);

  const stopPdfToolbarActionsObservers = useCallback((): void => {
    pdfToolbarActionsObserverRef.current.forEach((observer) =>
      observer.disconnect(),
    );
    pdfToolbarActionsObserverRef.current.clear();
  }, []);

  const assignHandle = useCallback(
    (handle: FileViewerHandle | null): void => {
      handleRef.current = handle;
      if (!handle) {
        mediaCleanupRef.current?.();
        mediaCleanupRef.current = null;
        hiddenMediaPauseCleanupRef.current?.();
        hiddenMediaPauseCleanupRef.current = null;
        gestureCleanupRef.current?.();
        gestureCleanupRef.current = null;
        gestureSurfaceRef.current = null;
        officeCleanupRef.current.forEach((dispose) => dispose());
        officeCleanupRef.current.clear();
        pdfCleanupRef.current.forEach((dispose) => dispose());
        pdfCleanupRef.current.clear();
        stopPdfToolbarActionsObservers();
        disposeWorkspacePdfToolbarActionsHost(pdfToolbarActionsHostRef.current);
        pdfToolbarActionsHostRef.current = null;
        setPdfToolbarActionsHost(null);
      }
      if (typeof forwardedRef === "function") {
        forwardedRef(handle);
      } else if (forwardedRef) {
        forwardedRef.current = handle;
      }
    },
    [forwardedRef, stopPdfToolbarActionsObservers],
  );

  const configureViewer = useRef((): void => undefined);
  configureViewer.current = (): void => {
    const frame = frameRef.current;
    if (!frame) return;
    const configureOwner = (owner: ShadowRoot | HTMLElement): void => {
      if (chromeSuppressionCss) {
        installWorkspaceViewerChrome(
          owner,
          chromeSuppressionCss,
          shouldSuppressWorkspaceViewerMediaControls(variant),
        );
      }
      if (isImageFile) {
        const toolbar = owner.querySelector(".image-toolbar");
        if (toolbar instanceof HTMLElement) toolbar.style.display = "none";
      }
      if (needsOfficeNavigator && !officeCleanupRef.current.has(owner)) {
        officeCleanupRef.current.set(
          owner,
          installWorkspaceOfficePageNavigator(owner, fileName, officeLabels),
        );
      }
      if (needsPdfThumbnailBridge && !pdfCleanupRef.current.has(owner)) {
        pdfCleanupRef.current.set(
          owner,
          installWorkspacePdfThumbnailBridge(owner),
        );
      }
      if (needsPdfToolbarActions && !pdfToolbarActionsHostRef.current) {
        const host = ensureWorkspacePdfToolbarActionsHost(owner);
        if (host) {
          pdfToolbarActionsHostRef.current = host;
          setPdfToolbarActionsHost(host);
          stopPdfToolbarActionsObservers();
        } else if (!pdfToolbarActionsObserverRef.current.has(owner)) {
          const observer = new MutationObserver(() => {
            if (pdfToolbarActionsHostRef.current) {
              stopPdfToolbarActionsObservers();
              return;
            }
            // Reconfiguring the whole viewer here can mutate this same shadow tree.
            const host = ensureWorkspacePdfToolbarActionsHost(owner);
            if (host) {
              pdfToolbarActionsHostRef.current = host;
              setPdfToolbarActionsHost(host);
              stopPdfToolbarActionsObservers();
            }
          });
          observer.observe(owner, { childList: true, subtree: true });
          pdfToolbarActionsObserverRef.current.set(owner, observer);
        }
      }
      if (isImageFile) {
        const stageImage = owner.querySelector(".image-stage img");
        if (stageImage instanceof HTMLElement) {
          stageImage.style.pointerEvents = "none";
          stageImage.tabIndex = -1;
        }
        const gestureSurface = owner.querySelector(".image-viewer");
        const handle = handleRef.current;
        if (gestureSurface instanceof HTMLElement && handle) {
          if (gestureSurfaceRef.current !== gestureSurface) {
            gestureCleanupRef.current?.();
            gestureCleanupRef.current = installWorkspaceImageViewerGestures(
              gestureSurface,
              handle,
            );
            gestureSurfaceRef.current = gestureSurface;
          }
        }
      }
    };
    if (variant === "window") configureOwner(frame);
    const stack: Element[] = [frame];
    while (stack.length > 0) {
      const node = stack.pop();
      if (!node) break;
      if (node.shadowRoot) {
        configureOwner(node.shadowRoot);
        if (isImageFile) {
          const stageImage = node.shadowRoot.querySelector(".image-stage img");
          if (stageImage instanceof HTMLElement) {
            stageImage.style.boxShadow = "none";
          }
        }
        stack.push(...node.shadowRoot.children, ...node.children);
        continue;
      }
      stack.push(...node.children);
    }
  };

  // Changing the observer must not trigger Flyfish's source-update effect.
  const stateChangeListener = useRef(onStateChange);
  useLayoutEffect(() => {
    stateChangeListener.current = onStateChange;
  }, [onStateChange]);

  const handleStateChange = useCallback<
    NonNullable<FileViewerProps["onStateChange"]>
  >(
    (next) => {
      if (next?.error) {
        setFailedSource(renderSourceRef.current);
      } else if (next?.ready) {
        setFailedSource((prev) =>
          prev === renderSourceRef.current ? null : prev,
        );
      }
      if (tracksZoom) {
        setZoom(next?.zoom ?? null);
        setZoomAvailable(next?.availability?.zoom === true);
        // 库的渲染器就绪事件 = shadow DOM 已挂载;此刻隐藏其内置旋转工具栏。
        // MutationObserver 监听不到影子树内部变化,只能由该事件驱动。
      }
      // The slider opens every document at 100% once its renderer can zoom.
      const sourceKey = sliderSourceKeyRef.current;
      if (
        usesZoomSlider &&
        next?.ready &&
        next.availability?.zoom === true &&
        initialSliderZoomSourceRef.current !== sourceKey
      ) {
        initialSliderZoomSourceRef.current = sourceKey;
        requestSliderZoom(SLIDER_INITIAL_SCALE);
      }
      if (next?.ready && needsHostConfiguration) {
        configureViewer.current();
      }
      if (next?.ready)
        frameRef.current?.dispatchEvent(
          new Event("file-viewer-ready", { bubbles: true }),
        );
      mediaCleanupRef.current?.();
      mediaCleanupRef.current = null;
      const media =
        next?.ready && frameRef.current
          ? findViewerMedia(frameRef.current)
          : null;
      if (media && !visibleRef.current) {
        hiddenMediaPauseCleanupRef.current?.();
        hiddenMediaPauseCleanupRef.current =
          attachHiddenMediaPauseGuard(media, false) ?? null;
      }
      if (media && media.readyState < 1) {
        stateChangeListener.current?.({ ...next, loading: true, ready: false });
        const controller = new AbortController();
        const finish = (error: Error | null) => {
          controller.abort();
          clearTimeout(deadline);
          if (error) {
            setFailedSource(renderSourceRef.current);
          }
          stateChangeListener.current?.({
            ...next,
            loading: false,
            ready: !error,
            error,
          });
        };
        const deadline = setTimeout(
          () => finish(new Error("Media preview timed out")),
          30000,
        );
        media.addEventListener("loadedmetadata", () => finish(null), {
          once: true,
          signal: controller.signal,
        });
        media.addEventListener(
          "error",
          () => finish(new Error("Media could not be decoded")),
          { once: true, signal: controller.signal },
        );
        mediaCleanupRef.current = () => {
          controller.abort();
          clearTimeout(deadline);
        };
        if (media.error) finish(new Error("Media could not be decoded"));
        return;
      }
      stateChangeListener.current?.(next);
    },
    [needsHostConfiguration, requestSliderZoom, tracksZoom, usesZoomSlider],
  );

  useEffect(() => {
    if (needsHostConfiguration) {
      configureViewer.current();
    }
    return () => {
      mediaCleanupRef.current?.();
      mediaCleanupRef.current = null;
      gestureCleanupRef.current?.();
      gestureCleanupRef.current = null;
      gestureSurfaceRef.current = null;
      officeCleanupRef.current.forEach((dispose) => dispose());
      officeCleanupRef.current.clear();
      pdfCleanupRef.current.forEach((dispose) => dispose());
      pdfCleanupRef.current.clear();
      stopPdfToolbarActionsObservers();
      disposeWorkspacePdfToolbarActionsHost(pdfToolbarActionsHostRef.current);
      pdfToolbarActionsHostRef.current = null;
      setPdfToolbarActionsHost(null);
    };
  }, [
    chromeSuppressionCss,
    fileName,
    needsHostConfiguration,
    needsOfficeNavigator,
    needsPdfThumbnailBridge,
    needsPdfToolbarActions,
    officeLabels?.page,
    officeLabels?.pages,
    stopPdfToolbarActionsObservers,
  ]);

  useEffect(() => {
    hiddenMediaPauseCleanupRef.current?.();
    hiddenMediaPauseCleanupRef.current = null;
    if (visible) return undefined;
    const root = frameRef.current;
    if (!root) return undefined;
    const cleanup = attachHiddenMediaPauseGuard(findViewerMedia(root), false);
    hiddenMediaPauseCleanupRef.current = cleanup ?? null;
    return () => {
      hiddenMediaPauseCleanupRef.current?.();
      hiddenMediaPauseCleanupRef.current = null;
    };
  }, [fileName, visible]);

  const viewerUrl = isPdfFile ? undefined : url;
  const viewerType =
    isPdfFile && !/\.pdf$/iu.test(fileName.trim().split(/[?#]/u, 1)[0] ?? "")
      ? "pdf"
      : undefined;
  // Re-clone whenever any Flyfish FileViewer source/option prop changes so
  // PDF.js worker transfer cannot detach a caller-cached or fetched buffer
  // across theme switches or re-renders.
  const viewerBuffer = useMemo(() => {
    if (!isPdfFile || !buffer) return buffer;
    return cloneArrayBuffer(buffer);
  }, [
    buffer,
    fileName,
    handleStateChange,
    isPdfFile,
    options,
    viewerType,
    viewerUrl,
  ]);

  if (renderFailed && fallback) {
    return fallback;
  }

  const viewer = (
    <FileViewerComponent
      buffer={viewerBuffer}
      className={className}
      name={fileName}
      onStateChange={handleStateChange}
      options={options}
      ref={assignHandle}
      style={imageViewerSurfaceStyle}
      type={viewerType}
      url={viewerUrl}
    />
  );

  if (!needsHostConfiguration) {
    return viewer;
  }

  const pdfToolbarActionsPortal =
    pdfToolbarActionsHost && toolbarActions
      ? createPortal(toolbarActions, pdfToolbarActionsHost)
      : null;

  return (
    <div
      ref={frameRef}
      className="relative h-full min-h-0 w-full"
      data-workspace-file-viewer-frame="true"
    >
      {viewer}
      {pdfToolbarActionsPortal}
      {usesZoomSlider && zoomAvailable && zoom ? (
        <WorkspaceFileViewerZoomSlider
          identityKey={url ?? buffer ?? fileName}
          labels={zoomLabels}
          maxScale={zoom.maxScale ?? SLIDER_DEFAULT_MAX_SCALE}
          minScale={Math.min(
            zoom.minScale ?? SLIDER_DEFAULT_MIN_SCALE,
            zoom.scale,
          )}
          scale={pendingSliderScale ?? zoom.scale}
          onScaleChange={requestSliderZoom}
        />
      ) : null}
      {!isCard && isImageFile && !usesZoomSlider ? (
        <div className="absolute bottom-3 left-1/2 z-10 flex -translate-x-1/2 items-center gap-3 rounded-full border border-[var(--floating-edge)] bg-[var(--background-fronted)] px-3 py-1.5 shadow-[var(--shadow-panel)]">
          <Button
            variant="ghost"
            aria-label="Zoom out"
            className="flex size-6 items-center justify-center rounded-full text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-45"
            disabled={!zoom?.canZoomOut}
            type="button"
            onClick={() => void handleRef.current?.zoomOut()}
          >
            <ZoomOutIcon aria-hidden className="size-4" />
          </Button>
          <QuickTooltip label="Reset zoom to fit">
            <Button
              variant="ghost"
              aria-label="Reset zoom to fit"
              className="min-w-16 rounded-[4px] text-center type-small leading-5 text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-45"
              disabled={!zoom?.canReset}
              type="button"
              onClick={() => void handleRef.current?.resetZoom()}
            >
              {zoom ? (
                <>
                  Fit <RollingNumber value={Math.round(zoom.scale * 100)} identityKey={url ?? buffer ?? fileName} />%
                </>
              ) : (
                "Fit —"
              )}
            </Button>
          </QuickTooltip>
          <Button
            variant="ghost"
            aria-label="Zoom in"
            className="flex size-6 items-center justify-center rounded-full text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-45"
            disabled={!zoom?.canZoomIn}
            type="button"
            onClick={() => void handleRef.current?.zoomIn()}
          >
            <ZoomInIcon aria-hidden className="size-4" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Serializes slider zoom requests into the renderer: a drag emits many values
 * while each `applyViewState` re-lays out the document, so only the latest
 * value waiting behind the in-flight request is applied.
 */
function useSliderZoomRequests(handleRef: {
  readonly current: FileViewerHandle | null;
}): {
  readonly pendingScale: number | null;
  readonly request: (scale: number) => void;
} {
  const [pendingScale, setPendingScale] = useState<number | null>(null);
  const queueRef = useRef<{
    applying: boolean;
    disposed: boolean;
    next: number | null;
  }>({ applying: false, disposed: false, next: null });

  useEffect(() => {
    const queue = queueRef.current;
    queue.disposed = false;
    return () => {
      queue.disposed = true;
      queue.next = null;
    };
  }, []);

  const request = useCallback(
    (scale: number) => {
      const queue = queueRef.current;
      queue.next = scale;
      setPendingScale(scale);
      if (queue.applying) return;
      queue.applying = true;
      void (async () => {
        try {
          while (queue.next !== null && !queue.disposed) {
            const target = queue.next;
            queue.next = null;
            const handle = handleRef.current;
            if (!handle) break;
            await handle.applyViewState(
              { scale: target },
              { action: "zoom-change", source: "user" },
            );
          }
        } finally {
          queue.applying = false;
          if (!queue.disposed) setPendingScale(null);
        }
      })();
    },
    [handleRef],
  );

  return { pendingScale, request };
}

const WORKSPACE_VIEWER_CHROME_STYLE_ID = "workspace-viewer-chrome";
function installWorkspaceViewerChrome(
  root: ShadowRoot | HTMLElement,
  css: string,
  suppressMediaControls: boolean,
): void {
  let style = root.querySelector(`#${WORKSPACE_VIEWER_CHROME_STYLE_ID}`);
  if (!(style instanceof HTMLLinkElement)) {
    style = root.ownerDocument.createElement("link");
    (style as HTMLLinkElement).rel = "stylesheet";
    style.id = WORKSPACE_VIEWER_CHROME_STYLE_ID;
    root.append(style);
  }
  const asset = (["card", "embedded", "window"] as const)
    .flatMap((variant) =>
      ["plain.bin", "audio.mp3", "document.pdf", "code.txt"].map((file) => ({
        name: `chrome-${variant}-${file.split(".")[0]}.css`,
        css: createWorkspaceFileViewerChromeSuppressionCss(variant, file),
      })),
    )
    .find((candidate) => candidate.css === css);
  if (asset)
    (style as HTMLLinkElement).href =
      `${viewerStyles}${asset.name}`;
  root.querySelectorAll("audio, video").forEach((media) => {
    if (!(media instanceof HTMLMediaElement)) return;
    if (suppressMediaControls) {
      if (media.dataset.workspaceViewerControlsSuppressed !== "true") {
        media.dataset.workspaceViewerControlsSuppressed = "true";
        media.dataset.workspaceViewerPreviousTabIndex =
          media.getAttribute("tabindex") ?? "";
        media.dataset.workspaceViewerHadControls = String(media.controls);
      }
      media.controls = false;
      media.tabIndex = -1;
      return;
    }
    if (media.dataset.workspaceViewerControlsSuppressed === "true") {
      media.controls = media.dataset.workspaceViewerHadControls === "true";
      const previousTabIndex = media.dataset.workspaceViewerPreviousTabIndex;
      if (previousTabIndex) media.setAttribute("tabindex", previousTabIndex);
      else media.removeAttribute("tabindex");
      delete media.dataset.workspaceViewerControlsSuppressed;
      delete media.dataset.workspaceViewerHadControls;
      delete media.dataset.workspaceViewerPreviousTabIndex;
    }
  });
}

function CustomRendererHost(input: {
  readonly buffer?: ArrayBuffer;
  readonly className?: string;
  readonly fallback?: ReactNode;
  readonly fileName: string;
  readonly load: () => Promise<WorkspaceFileViewerCustomRenderer>;
  readonly variant?: WorkspaceFileViewerVariant;
  readonly loadingFallback?: ReactNode;
  readonly mimeType?: string;
  readonly url?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [status, setStatus] = useState<"failed" | "loading" | "ready">(
    "loading",
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return undefined;
    const mountContainer = container.ownerDocument.createElement("div");
    mountContainer.style.cssText = "height:100%;width:100%";
    container.append(mountContainer);
    const controller = new AbortController();
    let active = true;
    let cleanup: undefined | (() => void);
    setStatus("loading");
    void Promise.resolve()
      .then(() => input.load())
      .then((renderer) => {
        controller.signal.throwIfAborted();
        return renderer.mount({
          ...(input.buffer ? { buffer: input.buffer } : {}),
          container: mountContainer,
          signal: controller.signal,
          variant: input.variant,
          fileName: input.fileName,
          ...(input.mimeType ? { mimeType: input.mimeType } : {}),
          ...(input.url ? { url: input.url } : {}),
        });
      })
      .then((dispose) => {
        if (!active) {
          dispose?.();
          return;
        }
        cleanup = dispose;
        setStatus("ready");
      })
      .catch(() => {
        if (active) setStatus("failed");
      });
    return () => {
      active = false;
      controller.abort();
      cleanup?.();
      mountContainer.remove();
    };
  }, [
    input.buffer,
    input.fileName,
    input.load,
    input.mimeType,
    input.url,
    input.variant,
  ]);

  return (
    <div className={input.className} style={{ position: "relative" }}>
      <div
        ref={containerRef}
        style={{
          height: "100%",
          width: "100%",
          display: status === "failed" ? "none" : undefined,
        }}
      />
      {status === "failed" ? input.fallback : null}
      {status === "loading" && input.loadingFallback ? (
        <div style={{ inset: 0, position: "absolute" }}>
          {input.loadingFallback}
        </div>
      ) : null}
    </div>
  );
}

function findViewerMedia(
  root: HTMLElement | ShadowRoot,
): HTMLMediaElement | null {
  const media = root.querySelector<HTMLMediaElement>("audio,video");
  if (media) return media;
  for (const element of root.querySelectorAll("*")) {
    if (element.shadowRoot) {
      const nested = findViewerMedia(element.shadowRoot);
      if (nested) return nested;
    }
  }
  return null;
}
