import {
  Component,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { useDokodI18n } from "../../../i18n";
import { useWorkbenchMediaLabels } from "../../mediaLabels";
import { preloadableLazy } from "../../preloadableLazy";
import { usePaneVisibility } from "../../useVisibleSnapshot";
import { useViewportRange } from "../useViewportRange";
import { dimensions } from "./context";

const workspaceMediaPlayer = preloadableLazy(() =>
  import("@dokod/file-viewer/react").then((mod) => ({
    default: mod.WorkspaceMediaPlayer,
  })),
);

export function preloadWorkspaceMediaPlayer(): void {
  void workspaceMediaPlayer.preload().catch(() => undefined);
}

interface MediaPlayerErrorBoundaryProps {
  readonly resetKey: string;
  readonly failedLabel: string;
  readonly retryLabel: string;
  readonly onRetry: () => void;
  readonly children: ReactNode;
}

interface MediaPlayerErrorBoundaryState {
  readonly hasError: boolean;
}

class MediaPlayerErrorBoundary extends Component<
  MediaPlayerErrorBoundaryProps,
  MediaPlayerErrorBoundaryState
> {
  override state: MediaPlayerErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): MediaPlayerErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidUpdate(prevProps: MediaPlayerErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  private readonly handleRetry = () => {
    this.props.onRetry();
    this.setState({ hasError: false });
  };

  override render(): ReactNode {
    if (this.state.hasError) {
      return (
        <span role="status" className="chat-media-error">
          <span>{this.props.failedLabel}</span>
          <button type="button" onClick={this.handleRetry}>
            {this.props.retryLabel}
          </button>
        </span>
      );
    }
    return this.props.children;
  }
}

export function ChatMarkdownMediaPlayer({
  mediaMenuItems,
  onDownload,
  kind,
  src,
  alt,
  fileName,
  width,
  height,
  onLoadedMetadata,
  onLoadedData,
  onError,
}: {
  kind: "video" | "audio";
  src: string;
  alt: string;
  fileName?: string;
  width?: number;
  height?: number;
  mediaMenuItems?: React.ReactNode;
  onDownload?: () => void;
  onLoadedMetadata?: (el: HTMLVideoElement) => void;
  onLoadedData?: (el: HTMLVideoElement) => void;
  onError?: () => void;
}) {
  const { t } = useDokodI18n();
  const mediaLabels = useWorkbenchMediaLabels();
  const paneVisible = usePaneVisibility();
  const containerRef = useRef<HTMLSpanElement>(null);
  const lastInFlowHeightRef = useRef(0);
  const captureInFlowHeight = useCallback(() => {
    if (kind !== "video") return;
    const el = containerRef.current;
    if (!el) return;
    const doc = document as Document & { webkitFullscreenElement?: Element | null };
    const fsEl = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
    if (fsEl && el.contains(fsEl)) return;
    const heightPx = el.getBoundingClientRect().height;
    if (heightPx > 0) {
      lastInFlowHeightRef.current = heightPx;
    }
  }, [kind]);

  useEffect(() => {
    if (kind !== "video") return;
    const syncFullscreenSlotHeight = () => {
      const el = containerRef.current;
      if (!el) return;
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      const fsEl = doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
      if (fsEl && el.contains(fsEl)) {
        if (lastInFlowHeightRef.current > 0) {
          el.style.minHeight = `${lastInFlowHeightRef.current}px`;
        }
      } else if (el.style.minHeight) {
        el.style.minHeight = "";
      }
    };
    document.addEventListener("fullscreenchange", syncFullscreenSlotHeight);
    document.addEventListener("webkitfullscreenchange", syncFullscreenSlotHeight);
    return () => {
      document.removeEventListener("fullscreenchange", syncFullscreenSlotHeight);
      document.removeEventListener("webkitfullscreenchange", syncFullscreenSlotHeight);
      const el = containerRef.current;
      if (el) el.style.minHeight = "";
    };
  }, [kind]);
  const inViewport = useViewportRange(containerRef, {
    rootMargin: "0px",
    enabled: paneVisible,
    defaultInView: true,
  });
  const mediaVisible = paneVisible && inViewport;
  const [retryNonce, setRetryNonce] = useState(0);
  const handleBoundaryRetry = useCallback(() => {
    preloadWorkspaceMediaPlayer();
    setRetryNonce((prev) => prev + 1);
  }, []);
  const PlayerComponent = workspaceMediaPlayer.Component;
  const resetKey = `${kind}:${src}`;

  if (kind === "audio") {
    return (
      <span ref={containerRef} className="block w-full min-w-0">
        <MediaPlayerErrorBoundary
          resetKey={resetKey}
          failedLabel={t("common.chat.markdown.previewLoadFailed")}
          retryLabel={t("common.actions.retry")}
          onRetry={handleBoundaryRetry}
        >
          <Suspense
            fallback={
              <div
                aria-hidden="true"
                className="chat-media-audio h-[50px] rounded-[var(--radius-control)] border border-[var(--border-1)] bg-[var(--background-fronted)]"
              />
            }
          >
            <PlayerComponent
              key={retryNonce}
              className="chat-media-audio"
              mediaMenuItems={mediaMenuItems}
              onDownload={onDownload}
              fileName={fileName || alt || undefined}
              kind="audio"
              labels={mediaLabels}
              src={src}
              visible={mediaVisible}
              onError={onError}
            />
          </Suspense>
        </MediaPlayerErrorBoundary>
      </span>
    );
  }
  const metrics = dimensions({ width, height });
  const videoStyle = metrics
    ? ({
        aspectRatio: `${metrics.width} / ${metrics.height}`,
        ["--chat-video-natural-width" as string]: `${metrics.width}px`,
        ["--chat-video-ratio" as string]: String(metrics.width / metrics.height),
      } as CSSProperties)
    : undefined;
  return (
    <span
      ref={containerRef}
      className="block w-full min-w-0"
      onKeyDownCapture={captureInFlowHeight}
      onPointerDownCapture={captureInFlowHeight}
    >
      <MediaPlayerErrorBoundary
        resetKey={resetKey}
        failedLabel={t("common.chat.markdown.previewLoadFailed")}
        retryLabel={t("common.actions.retry")}
        onRetry={handleBoundaryRetry}
      >
        <Suspense
          fallback={
            <div
              aria-hidden="true"
              className="chat-media-video"
              data-known-size={metrics ? "true" : undefined}
              style={videoStyle}
            />
          }
        >
          <PlayerComponent
            key={retryNonce}
            className="chat-media-video"
            mediaMenuItems={mediaMenuItems}
            onDownload={onDownload}
            data-known-size={metrics ? "true" : undefined}
            fileName={fileName || alt || undefined}
            height={metrics?.height}
            kind="video"
            labels={mediaLabels}
            mediaClassName="max-h-full max-w-full object-contain outline-none"
            src={src}
            style={videoStyle}
            visible={mediaVisible}
            width={metrics?.width}
            onError={onError}
            onLoadedData={
              onLoadedData
                ? (el) => onLoadedData(el as HTMLVideoElement)
                : undefined
            }
            onLoadedMetadata={
              onLoadedMetadata
                ? (el) => onLoadedMetadata(el as HTMLVideoElement)
                : undefined
            }
          />
        </Suspense>
      </MediaPlayerErrorBoundary>
    </span>
  );
}
