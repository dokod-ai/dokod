import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  inlineHtmlHostContextMessage,
  type InlineHtmlColorScheme,
  type InlineHtmlTheme,
} from "@dokod/html-preview";
import {
  useHtmlPreviewTransport,
  type HtmlPreviewTransportEvent,
} from "@dokod/file-viewer/html-preview-transport";
import { MAX_INLINE_HTML_BYTES } from "../../htmlPreview";
import { useDocumentDarkTheme } from "../../useDocumentDarkTheme";
import { usePaneVisibility } from "../../useVisibleSnapshot";
import { useViewportRange } from "../useViewportRange";
import {
  loadInlineHtmlPage,
  type InlineHtmlPage,
  type InlineHtmlResolvedSource,
} from "./inlineHtmlPages";

const COVER_VIEWPORT_WIDTH = 1280;
const COVER_VIEWPORT_HEIGHT = 720;
const COVER_READY_TIMEOUT_MS = 12_000;
const COVER_FADE_MS = 160;
/**
 * Grace period after an HTML cover fallback leaves the viewport, switches
 * tabs, or enters a Keep-Alive background pane before unloading its 1280x720
 * sandboxed iframe and releasing the retained HTML string.
 */
export const HTML_COVER_HIDDEN_UNLOAD_GRACE_MS = 15_000;

function resolveCoverTheme(
  colorScheme: InlineHtmlColorScheme,
  dark: boolean,
): InlineHtmlTheme {
  if (colorScheme === "light" || colorScheme === "dark") return colorScheme;
  return dark ? "dark" : "light";
}

function HtmlCoverIframe({
  page,
  theme,
  scale,
  viewportHeight,
  visible,
  ready,
  onReady,
  onError,
}: {
  page: InlineHtmlPage;
  theme: InlineHtmlTheme;
  scale: number;
  viewportHeight: number;
  visible: boolean;
  ready: boolean;
  onReady(): void;
  onError(): void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const name = useId();
  const callbacks = useRef({ onReady, onError });
  callbacks.current = { onReady, onError };
  const [transportReady, setTransportReady] = useState(false);

  const onTransportEvent = useCallback((event: HtmlPreviewTransportEvent) => {
    if (event.kind !== "ready") return;
    setTransportReady(true);
    callbacks.current.onReady();
  }, []);

  useHtmlPreviewTransport({
    frame,
    source: page.html,
    endpoint: page.endpoint,
    previewId: page.previewId,
    timeoutMs: COVER_READY_TIMEOUT_MS,
    onEvent: onTransportEvent,
  });

  useEffect(() => {
    setTransportReady(false);
  }, [page.previewId]);

  useEffect(() => {
    if (transportReady || !visible) return undefined;
    const timeout = setTimeout(
      () => callbacks.current.onError(),
      COVER_READY_TIMEOUT_MS,
    );
    return () => clearTimeout(timeout);
  }, [transportReady, visible, page.previewId]);

  useEffect(() => {
    if (!transportReady) return;
    frame.current?.contentWindow?.postMessage(
      inlineHtmlHostContextMessage({ theme, backdrop: "card" }),
      "*",
    );
  }, [transportReady, theme]);

  return (
    <span className="chat-html-cover__iframe-stage" inert aria-hidden="true">
      <iframe
        ref={frame}
        name={name}
        title=""
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        tabIndex={-1}
        inert
        aria-hidden="true"
        data-inline-html-theme={theme}
        className="chat-html-cover__iframe"
        style={{
          width: COVER_VIEWPORT_WIDTH,
          height: viewportHeight,
          transform: `scale(${scale})`,
          opacity: ready ? 1 : 0,
          colorScheme: theme,
        }}
      />
    </span>
  );
}

/**
 * Unmountable child session that owns the loaded `InlineHtmlPage` (up to 2 MiB
 * `page.html`) and its 1280x720 cover iframe. Unmounting this child when
 * suspended ensures React 19 releases both current and alternate Fibers so the
 * HTML string can be GC'd after cache eviction.
 */
function HtmlCoverLoadedSession({
  artifactId,
  fileName,
  dark,
  scale,
  viewportHeight,
  visible,
  ready,
  resolveUrl,
  onPageLoaded,
  onLoadFailed,
  onReady,
  onError,
}: {
  artifactId: string;
  fileName: string;
  dark: boolean;
  scale: number;
  viewportHeight: number;
  visible: boolean;
  ready: boolean;
  resolveUrl(signal: AbortSignal): Promise<InlineHtmlResolvedSource>;
  onPageLoaded(): void;
  onLoadFailed(): void;
  onReady(): void;
  onError(): void;
}) {
  const [page, setPage] = useState<InlineHtmlPage | null>(null);
  const requestRef = useRef({
    fileName,
    resolveUrl,
    theme: (dark ? "dark" : "light") as InlineHtmlTheme,
    onPageLoaded,
    onLoadFailed,
  });
  requestRef.current = {
    fileName,
    resolveUrl,
    theme: dark ? "dark" : "light",
    onPageLoaded,
    onLoadFailed,
  };

  useEffect(() => {
    let active = true;
    loadInlineHtmlPage({
      artifactId,
      fileName: requestRef.current.fileName,
      theme: requestRef.current.theme,
      resolveUrl: (signal) => requestRef.current.resolveUrl(signal),
    }).then(
      (loaded) => {
        if (!active) return;
        setPage(loaded);
        requestRef.current.onPageLoaded();
      },
      () => {
        if (!active) return;
        requestRef.current.onLoadFailed();
      },
    );
    return () => {
      active = false;
    };
  }, [artifactId]);

  if (!page) return null;

  return (
    <HtmlCoverIframe
      page={page}
      theme={resolveCoverTheme(page.colorScheme, dark)}
      scale={scale}
      viewportHeight={viewportHeight}
      visible={visible}
      ready={ready}
      onReady={onReady}
      onError={onError}
    />
  );
}

export type HtmlCoverFallbackProps = {
  artifactId: string;
  fileName: string;
  sizeBytes?: string;
  visible?: boolean;
  /** Override for hidden-iframe unload grace period (defaults to 15s). */
  hiddenUnloadGraceMs?: number;
  resolveUrl(signal: AbortSignal): Promise<InlineHtmlResolvedSource>;
  placeholder: ReactNode;
};

/**
 * Renders a read-only, inert, scaled sandboxed iframe thumbnail inside an
 * HtmlArtifactCard cover slot when no server-captured screenshot is available.
 * Enforces the 2 MiB inline HTML budget, unloads the 1280x720 iframe and
 * unmounts the page-holding child session after a grace period when scrolled
 * offscreen or hidden in an inactive tab / Keep-Alive session, and restores on
 * return.
 */
export default function HtmlCoverFallback({
  artifactId,
  fileName,
  sizeBytes,
  visible = true,
  hiddenUnloadGraceMs = HTML_COVER_HIDDEN_UNLOAD_GRACE_MS,
  resolveUrl,
  placeholder,
}: HtmlCoverFallbackProps) {
  const dark = useDocumentDarkTheme();
  const paneVisible = usePaneVisibility();
  const hostVisible = visible && paneVisible;
  const containerRef = useRef<HTMLSpanElement>(null);
  const [scale, setScale] = useState(540 / COVER_VIEWPORT_WIDTH);
  const [viewportHeight, setViewportHeight] = useState(COVER_VIEWPORT_HEIGHT);
  const [activeSession, setActiveSession] = useState(false);
  const [sessionGeneration, setSessionGeneration] = useState(0);
  const [ready, setReady] = useState(false);
  const [placeholderHidden, setPlaceholderHidden] = useState(false);
  const [failed, setFailed] = useState(false);

  const parsedSize = sizeBytes ? Number(sizeBytes) : NaN;
  const exceedsBudget =
    Number.isFinite(parsedSize) && parsedSize > MAX_INLINE_HTML_BYTES;

  const inViewportRange = useViewportRange(containerRef, {
    rootMargin: "200px 0px",
    enabled: hostVisible && !exceedsBudget && !failed,
    resetKey: artifactId,
  });
  const effectiveVisible = hostVisible && inViewportRange;

  useEffect(() => {
    setActiveSession(false);
    setReady(false);
    setPlaceholderHidden(false);
    setFailed(false);
  }, [artifactId]);

  useEffect(() => {
    if (!ready) return undefined;
    const timeout = setTimeout(() => setPlaceholderHidden(true), COVER_FADE_MS);
    return () => clearTimeout(timeout);
  }, [ready]);

  useEffect(() => {
    if (effectiveVisible || !activeSession) return undefined;
    const timeout = setTimeout(() => {
      setActiveSession(false);
      setReady(false);
      setPlaceholderHidden(false);
      setSessionGeneration((gen) => gen + 1);
    }, hiddenUnloadGraceMs);
    return () => clearTimeout(timeout);
  }, [activeSession, effectiveVisible, hiddenUnloadGraceMs]);

  useEffect(() => {
    if (!effectiveVisible || exceedsBudget || failed) return undefined;
    const el = containerRef.current;
    if (!el) return undefined;
    const updateScale = () => {
      const width = el.clientWidth;
      const height = el.clientHeight;
      if (width > 0) {
        const nextScale = width / COVER_VIEWPORT_WIDTH;
        setScale(nextScale);
        if (height > 0) {
          setViewportHeight(
            Math.max(COVER_VIEWPORT_HEIGHT, Math.ceil(height / nextScale)),
          );
        }
      }
    };
    updateScale();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(updateScale);
    observer.observe(el);
    return () => observer.disconnect();
  }, [artifactId, effectiveVisible, exceedsBudget, failed]);

  const handlePageLoaded = useCallback(() => {
    setActiveSession(true);
  }, []);

  const handleReady = useCallback(() => {
    setReady(true);
  }, []);

  const handleFailed = useCallback(() => {
    setActiveSession(false);
    setFailed(true);
  }, []);

  if (exceedsBudget || failed) {
    return <>{placeholder}</>;
  }

  const shouldMountSession = effectiveVisible || activeSession;

  return (
    <span ref={containerRef} className="chat-html-cover__frame">
      {!placeholderHidden ? placeholder : null}
      {shouldMountSession ? (
        <HtmlCoverLoadedSession
          key={`${artifactId}:${sessionGeneration}`}
          artifactId={artifactId}
          fileName={fileName}
          dark={dark}
          scale={scale}
          viewportHeight={viewportHeight}
          visible={effectiveVisible}
          ready={ready}
          resolveUrl={resolveUrl}
          onPageLoaded={handlePageLoaded}
          onLoadFailed={handleFailed}
          onReady={handleReady}
          onError={handleFailed}
        />
      ) : null}
    </span>
  );
}
