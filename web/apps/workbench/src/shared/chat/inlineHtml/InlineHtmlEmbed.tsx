import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import type {
  InlineHtmlBackdrop,
  InlineHtmlColorScheme,
  InlineHtmlImage,
  InlineHtmlTheme,
} from "@dokod/html-preview";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  MaximizeIcon,
  MoonIcon,
  PanelIcon,
  SunIcon,
  ZoomInIcon,
  ZoomOutIcon,
} from "@dokod/ui-system/icons/system-icons";
import { useDokodI18n } from "../../../i18n";
import { useDocumentDarkTheme } from "../../useDocumentDarkTheme";
import { usePaneVisibility } from "../../useVisibleSnapshot";
import { useInlineHtmlBackdrop } from "./backdrop";
import type { InlineHtmlReplyHandlers } from "../markdown/context";
import { InlineHtmlFrame } from "./InlineHtmlFrame";
import {
  INLINE_HTML_EXPANDED_MAX_HEIGHT,
  INLINE_HTML_INITIAL_HEIGHT,
  isInlineHtmlCollapsible,
  rememberedInlineHtmlExpanded,
  rememberInlineHtmlCard,
  rememberInlineHtmlExpanded,
  rememberInlineHtmlHeight,
  resolveInlineHtmlSurfaceHeight,
} from "./inlineHtmlLayout";
import {
  loadInlineHtmlPage,
  type InlineHtmlPage,
  type InlineHtmlResolvedSource,
} from "./inlineHtmlPages";
import { useForwardedShortcuts } from "./shortcuts";
import {
  useInlineHtmlThemePreference,
  type InlineHtmlThemePreference,
} from "./themePreference";

const ZOOM_STEP = 0.25;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 2;
// The expanded card: at most min(86vh, 100vh - 160px), less its padding.
const LIGHTBOX_CARD_PADDING = 32;
/**
 * Grace period after an inline HTML embed becomes hidden (inactive tab or
 * background pane) before unloading its sandboxed `<iframe>` to release memory
 * while preserving the measured layout height.
 */
export const INLINE_HTML_HIDDEN_UNLOAD_GRACE_MS = 15_000;

export type InlineHtmlEmbedPhase = "loading" | "framing" | "ready" | "failed";

export type InlineHtmlEmbedProps = {
  artifactId: string;
  fileName: string;
  title: string;
  /** Outer container owned by the non-lazy shell to preserve identity across phases. */
  containerRef: RefObject<HTMLSpanElement | null>;
  /** True once the outer container comes within a screenful of its scroller's view or eagerly preloads. */
  near: boolean;
  /** False while offscreen or inside a hidden container. */
  visible?: boolean;
  /** Remembered height to hold until the frame reports its natural size. */
  initialHeight?: number;
  /** Override for hidden-iframe unload grace period (defaults to 15s). */
  hiddenUnloadGraceMs?: number;
  /** Signs a short-lived download URL (and optional stable cache key) for the published attachment. */
  resolveUrl(signal: AbortSignal): Promise<InlineHtmlResolvedSource>;
  /** Optional warm callback triggered on pointer-down before opening in side panel. */
  onWarmSidePanel?(): void;
  openImage(image: InlineHtmlImage): void;
  openInSidePanel(opener: HTMLElement): void;
  replyHandlers?: InlineHtmlReplyHandlers;
  /** When true, the outer header bar renders the collapse button instead of a bottom row. */
  collapseInHeader?: boolean;
  /** Reports whether an expanded collapsible page can currently be collapsed. */
  onCanCollapseChange?(canCollapse: boolean): void;
  /** Receives the collapse handler while `canCollapse` is true. */
  collapseRef?: RefObject<(() => void) | null>;
  onPhaseChange(phase: InlineHtmlEmbedPhase): void;
};

type InlineHtmlLoadedSessionProps = {
  artifactId: string;
  fileName: string;
  title: string;
  containerRef: RefObject<HTMLSpanElement | null>;
  canMountFrame: boolean;
  effectiveVisible: boolean;
  showSurface: boolean;
  theme: InlineHtmlTheme;
  themeMismatch: boolean;
  backdrop: InlineHtmlBackdrop;
  ready: boolean;
  showChrome: boolean;
  naturalHeight: number | undefined;
  initialHeight: number | undefined;
  preservedSurfaceHeight: number;
  surfaceMaxHeight: number | undefined;
  isCollapsed: boolean;
  allowRootScroll: boolean;
  expanded: boolean;
  themeMenu: ReactNode;
  actionsNode: ReactNode;
  resolveUrl(signal: AbortSignal): Promise<InlineHtmlResolvedSource>;
  onPageLoaded(colorScheme: InlineHtmlColorScheme): void;
  onLoadFailed(): void;
  onFrameReady(): void;
  onFrameError(): void;
  onHeight(height: number): void;
  onExpandInPlace(): void;
  onCloseExpanded(): void;
  onOpenLink(url: string): void;
  onOpenImage(images: readonly InlineHtmlImage[], index: number): void;
  replyHandlers?: InlineHtmlReplyHandlers;
};

/**
 * Unmountable child session that owns the loaded `InlineHtmlPage` (up to 2 MiB
 * `page.html`), its sandboxed iframe, and the expanded lightbox. Unmounting
 * this child after the hidden grace period allows React 19 to detach both its
 * current and alternate Fibers so the HTML string can be GC'd once evicted from
 * `inlineHtmlPages.ts`.
 */
function InlineHtmlLoadedSession({
  artifactId,
  fileName,
  title,
  containerRef,
  canMountFrame,
  effectiveVisible,
  showSurface,
  theme,
  themeMismatch,
  backdrop,
  ready,
  showChrome,
  naturalHeight,
  initialHeight,
  preservedSurfaceHeight,
  surfaceMaxHeight,
  isCollapsed,
  allowRootScroll,
  expanded,
  themeMenu,
  actionsNode,
  resolveUrl,
  onPageLoaded,
  onLoadFailed,
  onFrameReady,
  onFrameError,
  onHeight,
  onExpandInPlace,
  onCloseExpanded,
  onOpenLink,
  onOpenImage,
  replyHandlers,
}: InlineHtmlLoadedSessionProps) {
  const { t } = useDokodI18n();
  const shortcuts = useForwardedShortcuts();
  const [page, setPage] = useState<InlineHtmlPage | null>(null);
  const requestRef = useRef({ fileName, resolveUrl, theme, onPageLoaded, onLoadFailed });
  requestRef.current = { fileName, resolveUrl, theme, onPageLoaded, onLoadFailed };

  useEffect(() => {
    let current = true;
    loadInlineHtmlPage({
      artifactId,
      fileName: requestRef.current.fileName,
      theme: requestRef.current.theme,
      resolveUrl: (signal) => requestRef.current.resolveUrl(signal),
    }).then(
      (loaded) => {
        if (!current) return;
        setPage(loaded);
        requestRef.current.onPageLoaded(loaded.colorScheme);
      },
      () => {
        if (!current) return;
        requestRef.current.onLoadFailed();
      },
    );
    return () => {
      current = false;
    };
  }, [artifactId]);

  if (!canMountFrame) {
    return null;
  }

  if (!page) {
    if (!showSurface) return null;
    return (
      <span
        data-inline-html-surface=""
        data-inline-html-theme={theme}
        data-inline-html-theme-mismatch={themeMismatch ? "true" : undefined}
        data-inline-html-collapsed={isCollapsed ? "true" : undefined}
        className="relative col-start-1 row-start-1 block w-full min-w-0"
      >
        {actionsNode}
        <span
          data-inline-html-viewport=""
          className="block w-full min-w-0"
          style={surfaceMaxHeight !== undefined ? { maxHeight: surfaceMaxHeight } : undefined}
        >
          <span
            data-inline-html-suspended=""
            aria-hidden="true"
            className="block w-full"
            style={{ height: preservedSurfaceHeight }}
          />
        </span>
        {showChrome && isCollapsed ? (
          <button
            type="button"
            className="inline-html-expand-fade"
            aria-expanded={false}
            onClick={onExpandInPlace}
          >
            <span className="inline-html-expand-fade__label">
              <span>{t("common.chat.markdown.inlineHtmlShowFull")}</span>
              <ChevronDownIcon size={13} className="inline-html-expand-fade__chevron" aria-hidden />
            </span>
          </button>
        ) : null}
      </span>
    );
  }

  return (
    <>
      <span
        data-inline-html-surface=""
        data-inline-html-theme={theme}
        data-inline-html-theme-mismatch={themeMismatch ? "true" : undefined}
        data-inline-html-collapsed={isCollapsed ? "true" : undefined}
        className="relative col-start-1 row-start-1 block w-full min-w-0"
      >
        {actionsNode}
        <span
          data-inline-html-viewport=""
          className="block w-full min-w-0"
          style={surfaceMaxHeight !== undefined ? { maxHeight: surfaceMaxHeight } : undefined}
        >
          <InlineHtmlFrame
            source={page.html}
            title={title}
            endpoint={page.endpoint}
            previewId={page.previewId}
            theme={theme}
            backdrop={backdrop}
            shortcuts={shortcuts}
            initialHeight={naturalHeight ?? initialHeight}
            maxHeight={INLINE_HTML_EXPANDED_MAX_HEIGHT}
            allowRootScroll={allowRootScroll}
            interactive={ready && effectiveVisible}
            visible={effectiveVisible}
            className={
              ready
                ? "relative z-[1] opacity-100 transition-opacity duration-150 ease-out motion-reduce:transition-none"
                : "pointer-events-none relative z-[1] opacity-0 transition-opacity duration-150 ease-out motion-reduce:transition-none"
            }
            onReady={onFrameReady}
            onError={onFrameError}
            onHeight={onHeight}
            onOpenLink={onOpenLink}
            onOpenImage={onOpenImage}
            replyHandlers={replyHandlers}
            onEscape={() => containerRef.current?.querySelector("iframe")?.blur()}
            quoteSource={containerRef}
          />
        </span>
        {showChrome && isCollapsed ? (
          <button
            type="button"
            className="inline-html-expand-fade"
            aria-expanded={false}
            onClick={onExpandInPlace}
          >
            <span className="inline-html-expand-fade__label">
              <span>{t("common.chat.markdown.inlineHtmlShowFull")}</span>
              <ChevronDownIcon size={13} className="inline-html-expand-fade__chevron" aria-hidden />
            </span>
          </button>
        ) : null}
      </span>
      {expanded ? (
        <InlineHtmlLightbox
          page={page}
          title={title}
          theme={theme}
          themeMenu={themeMenu}
          quoteSource={containerRef}
          onClose={onCloseExpanded}
          onOpenLink={onOpenLink}
          onOpenImage={onOpenImage}
          replyHandlers={replyHandlers}
        />
      ) : null}
    </>
  );
}

function lightboxFrameHeight(): number {
  const view = window.innerHeight;
  return Math.max(200, Math.min(view * 0.86, view - 160) - LIGHTBOX_CARD_PADDING);
}

function useLightboxFrameHeight(): number {
  const [height, setHeight] = useState(lightboxFrameHeight);
  useEffect(() => {
    const update = () => setHeight(lightboxFrameHeight());
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return height;
}

function effectiveTheme(
  colorScheme: InlineHtmlColorScheme,
  preference: InlineHtmlThemePreference,
  dark: boolean,
): InlineHtmlTheme {
  if (colorScheme !== "both") return colorScheme;
  if (preference !== "auto") return preference;
  return dark ? "dark" : "light";
}

/**
 * An HTML attachment cited with `render=inline`, rendered in the message flow.
 * Loads once it nears the view, renders in a sandboxed frame with the dokod
 * theme, and offers expand, the side panel and, for pages that support both
 * themes, a per-page theme choice. Reports phase transitions to its outer shell
 * so the loading placeholder never remounts and failures fall back cleanly.
 */
export default function InlineHtmlEmbed({
  artifactId,
  fileName,
  title,
  containerRef,
  near,
  visible = true,
  initialHeight,
  hiddenUnloadGraceMs = INLINE_HTML_HIDDEN_UNLOAD_GRACE_MS,
  resolveUrl,
  onWarmSidePanel,
  openImage,
  openInSidePanel,
  replyHandlers,
  collapseInHeader = false,
  onCanCollapseChange,
  collapseRef,
  onPhaseChange,
}: InlineHtmlEmbedProps) {
  const { t } = useDokodI18n();
  const dark = useDocumentDarkTheme();
  const paneVisible = usePaneVisibility();
  const effectiveVisible = visible && paneVisible;
  const backdrop = useInlineHtmlBackdrop(containerRef);
  const [preference, setPreference] = useInlineHtmlThemePreference(artifactId);
  const [colorScheme, setColorScheme] = useState<InlineHtmlColorScheme>("both");
  const [hasLoadedPage, setHasLoadedPage] = useState(false);
  const [hasEverRenderedSurface, setHasEverRenderedSurface] = useState(false);
  const [failed, setFailed] = useState(false);
  const [ready, setReady] = useState(false);
  const [hasBeenReady, setHasBeenReady] = useState(false);
  const [sessionSuspended, setSessionSuspended] = useState(false);
  const [sessionGeneration, setSessionGeneration] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [naturalHeight, setNaturalHeight] = useState<number | undefined>(undefined);
  const [fullHeightExpanded, setFullHeightExpanded] = useState<boolean>(() =>
    rememberedInlineHtmlExpanded(artifactId),
  );
  const [frameAllowedFor, setFrameAllowedFor] = useState<string | null>(() =>
    effectiveVisible ? artifactId : null,
  );
  const canMountFrame = effectiveVisible || frameAllowedFor === artifactId;
  const canMountFrameRef = useRef(canMountFrame);
  canMountFrameRef.current = canMountFrame;
  const phaseCallback = useRef(onPhaseChange);
  phaseCallback.current = onPhaseChange;

  useEffect(() => {
    if (effectiveVisible && frameAllowedFor !== artifactId) {
      setFrameAllowedFor(artifactId);
    }
  }, [artifactId, effectiveVisible, frameAllowedFor]);

  useEffect(() => {
    setColorScheme("both");
    setHasLoadedPage(false);
    setHasEverRenderedSurface(false);
    setFailed(false);
    setReady(false);
    setHasBeenReady(false);
    setSessionSuspended(false);
    setExpanded(false);
    setNaturalHeight(undefined);
    setFullHeightExpanded(rememberedInlineHtmlExpanded(artifactId));
  }, [artifactId]);

  useEffect(() => {
    if (!near) return;
    setFailed(false);
    setHasLoadedPage(false);
    setReady(false);
    setHasBeenReady(false);
    setSessionSuspended(false);
    phaseCallback.current("loading");
  }, [artifactId, near]);

  useEffect(() => {
    if (canMountFrame && hasLoadedPage && !hasEverRenderedSurface) {
      setHasEverRenderedSurface(true);
    }
  }, [canMountFrame, hasEverRenderedSurface, hasLoadedPage]);

  useEffect(() => {
    if (effectiveVisible || !hasLoadedPage || expanded || sessionSuspended) {
      return undefined;
    }
    const timeout = setTimeout(() => {
      setSessionSuspended(true);
      setHasLoadedPage(false);
      setReady(false);
      setSessionGeneration((gen) => gen + 1);
    }, hiddenUnloadGraceMs);
    return () => clearTimeout(timeout);
  }, [effectiveVisible, expanded, hasLoadedPage, hiddenUnloadGraceMs, sessionSuspended]);

  useLayoutEffect(() => {
    // Only report `"framing"` during initial load; when rehydrating after a
    // hidden-grace suspension (`hasBeenReady === true`), keep the parent in
    // `"ready"` so the full loading placeholder skeleton does not flash back.
    if (
      hasLoadedPage &&
      canMountFrame &&
      !sessionSuspended &&
      !ready &&
      !hasBeenReady
    ) {
      phaseCallback.current("framing");
    }
  }, [canMountFrame, hasBeenReady, hasLoadedPage, ready, sessionSuspended]);

  const handlePageLoaded = useCallback((nextScheme: InlineHtmlColorScheme) => {
    setColorScheme(nextScheme);
    setHasLoadedPage(true);
    setSessionSuspended(false);
    if (canMountFrameRef.current) {
      setHasEverRenderedSurface(true);
    }
  }, []);

  const handleLoadFailed = useCallback(() => {
    setFailed(true);
    setHasLoadedPage(false);
    setReady(false);
    phaseCallback.current("failed");
  }, []);

  const handleFrameReady = useCallback(() => {
    setReady(true);
    setHasBeenReady(true);
    phaseCallback.current("ready");
  }, []);

  const handleHeight = useCallback(
    (height: number) => {
      setNaturalHeight(height);
      rememberInlineHtmlHeight(artifactId, height, containerRef.current?.clientWidth);
    },
    [artifactId, containerRef],
  );

  const theme = effectiveTheme(colorScheme, preference, dark);
  const themeMismatch = theme !== (dark ? "dark" : "light");
  useEffect(() => {
    if (hasLoadedPage) rememberInlineHtmlCard(artifactId, themeMismatch);
  }, [artifactId, hasLoadedPage, themeMismatch]);

  const shouldMountSession =
    near && !failed && (!sessionSuspended || effectiveVisible);
  const showSurface =
    canMountFrame && !failed && (hasLoadedPage || hasEverRenderedSurface);

  const showChrome = ready || hasBeenReady;
  const effectiveHeight = naturalHeight ?? initialHeight;
  const collapsible =
    effectiveHeight !== undefined && isInlineHtmlCollapsible(effectiveHeight);
  const isCollapsed = collapsible && !fullHeightExpanded;
  const allowRootScroll =
    !isCollapsed &&
    effectiveHeight !== undefined &&
    effectiveHeight > INLINE_HTML_EXPANDED_MAX_HEIGHT;
  const surfaceMaxHeight =
    effectiveHeight !== undefined && collapsible
      ? resolveInlineHtmlSurfaceHeight(effectiveHeight, fullHeightExpanded)
      : undefined;
  const preservedSurfaceHeight = resolveInlineHtmlSurfaceHeight(
    effectiveHeight ?? INLINE_HTML_INITIAL_HEIGHT,
    fullHeightExpanded,
  );
  const setInPlaceExpanded = useCallback(
    (next: boolean) => {
      if (!next) {
        const container = containerRef.current;
        if (container) {
          const scroller = container.closest<HTMLElement>(".chat-viewport");
          if (scroller) {
            const scrollerRect = scroller.getBoundingClientRect();
            const containerRect = container.getBoundingClientRect();
            const header = container.querySelector<HTMLElement>(".chat-inline-html-file-footer");
            const visibleTop = header
              ? Math.max(scrollerRect.top, header.getBoundingClientRect().top)
              : scrollerRect.top;
            if (containerRect.top < visibleTop) {
              scroller.scrollTop = Math.max(
                0,
                scroller.scrollTop + (containerRect.top - visibleTop),
              );
            }
          } else if (container.getBoundingClientRect().top < 0) {
            container.scrollIntoView({ block: "nearest", behavior: "auto" });
          }
        }
      }
      setFullHeightExpanded(next);
      rememberInlineHtmlExpanded(artifactId, next);
    },
    [artifactId, containerRef],
  );
  const canCollapse = Boolean(showSurface && showChrome && collapsible && fullHeightExpanded);
  useEffect(() => {
    if (!collapseRef) return undefined;
    collapseRef.current = canCollapse ? () => setInPlaceExpanded(false) : null;
    return () => {
      collapseRef.current = null;
    };
  }, [canCollapse, collapseRef, setInPlaceExpanded]);
  useEffect(() => {
    onCanCollapseChange?.(canCollapse);
    return () => {
      onCanCollapseChange?.(false);
    };
  }, [canCollapse, onCanCollapseChange]);

  if (!shouldMountSession && !showSurface) {
    return null;
  }

  const onOpenLink = (url: string) => {
    window.open(url, "_blank", "noopener,noreferrer");
  };
  const onOpenImage = (images: readonly InlineHtmlImage[], index: number) => {
    const image = images[index];
    if (image) openImage(image);
  };
  const renderThemeMenu = (buttonClassName: string) =>
    colorScheme === "both" ? (
      <InlineHtmlThemeMenu
        theme={theme}
        preference={preference}
        onChange={setPreference}
        buttonClassName={buttonClassName}
      />
    ) : null;

  const actionsNode =
    showSurface && showChrome ? (
      <span data-inline-html-actions="" className="inline-html-floating-actions">
        {renderThemeMenu(INLINE_ACTION_BUTTON)}
        <QuickTooltip label={t("agent.deliverables.openInSidePanel")}>
          <BareIconButton
            aria-label={t("agent.deliverables.openInSidePanel")}
            className={INLINE_ACTION_BUTTON}
            onPointerDown={(event) => {
              if (event.pointerType === "mouse" && event.button !== 0) return;
              onWarmSidePanel?.();
            }}
            onClick={(event) => openInSidePanel(event.currentTarget)}
          >
            <PanelIcon />
          </BareIconButton>
        </QuickTooltip>
        <QuickTooltip label={t("common.chat.markdown.inlineHtmlExpand")}>
          <span className="inline-flex">
            <BareIconButton
              aria-label={t("common.chat.markdown.inlineHtmlExpand")}
              className={INLINE_ACTION_BUTTON}
              disabled={!hasLoadedPage}
              onClick={() => {
                if (hasLoadedPage) setExpanded(true);
              }}
            >
              <MaximizeIcon />
            </BareIconButton>
          </span>
        </QuickTooltip>
      </span>
    ) : null;

  return (
    <>
      {shouldMountSession ? (
        <InlineHtmlLoadedSession
          key={`${artifactId}:${sessionGeneration}`}
          artifactId={artifactId}
          fileName={fileName}
          title={title}
          containerRef={containerRef}
          canMountFrame={canMountFrame}
          effectiveVisible={effectiveVisible}
          showSurface={showSurface}
          theme={theme}
          themeMismatch={themeMismatch}
          backdrop={themeMismatch ? "card" : backdrop}
          ready={ready}
          showChrome={showChrome}
          naturalHeight={naturalHeight}
          initialHeight={initialHeight}
          preservedSurfaceHeight={preservedSurfaceHeight}
          surfaceMaxHeight={surfaceMaxHeight}
          isCollapsed={isCollapsed}
          allowRootScroll={allowRootScroll}
          expanded={expanded}
          themeMenu={expanded ? renderThemeMenu(LIGHTBOX_TOOLBAR_BUTTON) : null}
          actionsNode={actionsNode}
          resolveUrl={resolveUrl}
          onPageLoaded={handlePageLoaded}
          onLoadFailed={handleLoadFailed}
          onFrameReady={handleFrameReady}
          onFrameError={handleLoadFailed}
          onHeight={handleHeight}
          onExpandInPlace={() => setInPlaceExpanded(true)}
          onCloseExpanded={() => setExpanded(false)}
          onOpenLink={onOpenLink}
          onOpenImage={onOpenImage}
          replyHandlers={replyHandlers}
        />
      ) : showSurface ? (
        <span
          data-inline-html-surface=""
          data-inline-html-theme={theme}
          data-inline-html-theme-mismatch={themeMismatch ? "true" : undefined}
          data-inline-html-collapsed={isCollapsed ? "true" : undefined}
          className="relative col-start-1 row-start-1 block w-full min-w-0"
        >
          {actionsNode}
          <span
            data-inline-html-viewport=""
            className="block w-full min-w-0"
            style={surfaceMaxHeight !== undefined ? { maxHeight: surfaceMaxHeight } : undefined}
          >
            <span
              data-inline-html-suspended=""
              aria-hidden="true"
              className="block w-full"
              style={{ height: preservedSurfaceHeight }}
            />
          </span>
          {showChrome && isCollapsed ? (
            <button
              type="button"
              className="inline-html-expand-fade"
              aria-expanded={false}
              onClick={() => setInPlaceExpanded(true)}
            >
              <span className="inline-html-expand-fade__label">
                <span>{t("common.chat.markdown.inlineHtmlShowFull")}</span>
                <ChevronDownIcon size={13} className="inline-html-expand-fade__chevron" aria-hidden />
              </span>
            </button>
          ) : null}
        </span>
      ) : null}
      {!collapseInHeader && canCollapse ? (
        <span className="inline-html-collapse-row col-start-1 row-start-2">
          <button
            type="button"
            className="inline-html-collapse-toggle"
            aria-expanded={true}
            onClick={() => setInPlaceExpanded(false)}
          >
            <span>{t("common.chat.markdown.inlineHtmlCollapse")}</span>
            <ChevronUpIcon size={13} className="inline-html-collapse-toggle__chevron" aria-hidden />
          </button>
        </span>
      ) : null}
    </>
  );
}

const INLINE_ACTION_BUTTON =
  "size-7 rounded-[calc(var(--radius-control)-2px)] text-[var(--text-secondary)] hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)] aria-expanded:bg-[var(--transparency-hover)] aria-expanded:text-[var(--text-primary)]";

const LIGHTBOX_TOOLBAR_BUTTON =
  "size-8 rounded-[var(--radius-control)] text-[var(--text-secondary)] hover:bg-[var(--surface-accent-subtle)] hover:text-[var(--text-primary)] aria-expanded:bg-[var(--surface-accent-subtle)] aria-expanded:text-[var(--text-primary)]";

const GLASS_BUTTON =
  "size-7 rounded-[var(--radius-control)] bg-[var(--popover)]/85 text-[var(--text-secondary)] shadow-[var(--shadow-card-subtle)] ring-1 ring-[var(--border-1)] backdrop-blur-sm hover:bg-[var(--popover)] hover:text-[var(--text-primary)] aria-expanded:bg-[var(--popover)]";

function InlineHtmlThemeMenu({
  theme,
  preference,
  onChange,
  buttonClassName,
}: {
  theme: InlineHtmlTheme;
  preference: InlineHtmlThemePreference;
  onChange(preference: InlineHtmlThemePreference): void;
  buttonClassName: string;
}) {
  const { t } = useDokodI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <DropdownMenu modal={false} open={menuOpen} onOpenChange={setMenuOpen}>
      <QuickTooltip label={t("common.chat.markdown.inlineHtmlTheme")} disabled={menuOpen}>
        <DropdownMenuTrigger asChild>
          <BareIconButton
            aria-label={t("common.chat.markdown.inlineHtmlTheme")}
            className={buttonClassName}
          >
            {theme === "dark" ? <MoonIcon /> : <SunIcon />}
          </BareIconButton>
        </DropdownMenuTrigger>
      </QuickTooltip>
      <DropdownMenuContent align="end" className="min-w-[160px]">
        <DropdownMenuRadioGroup
          value={preference}
          onValueChange={(value) => onChange(value as InlineHtmlThemePreference)}
        >
          <DropdownMenuRadioItem value="auto">
            {t("common.chat.markdown.inlineHtmlThemeAuto")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="light">
            {t("common.chat.markdown.inlineHtmlThemeLight")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">
            {t("common.chat.markdown.inlineHtmlThemeDark")}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The expanded view outside the conversation: the same prepared page in a new
 * frame (its in-page state starts fresh), scrolled inside a centered card,
 * with zoom and the theme choice.
 */
function InlineHtmlLightbox({
  page,
  title,
  theme,
  themeMenu,
  quoteSource,
  onClose,
  onOpenLink,
  onOpenImage,
  replyHandlers,
}: {
  page: InlineHtmlPage;
  title: string;
  theme: InlineHtmlTheme;
  themeMenu: ReactNode;
  quoteSource: RefObject<HTMLElement | null>;
  onClose(): void;
  onOpenLink(url: string): void;
  onOpenImage(images: readonly InlineHtmlImage[], index: number): void;
  replyHandlers?: InlineHtmlReplyHandlers;
}) {
  const { t } = useDokodI18n();
  const shortcuts = useForwardedShortcuts();
  const [zoom, setZoom] = useState(1);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const frameHeight = useLightboxFrameHeight();
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        showCloseButton={false}
        className="flex w-[min(1200px,calc(100vw-4rem))] max-w-none flex-col items-center gap-3 bg-transparent p-0 shadow-none ring-0 sm:max-w-none max-[641px]:bg-transparent max-[641px]:p-0"
      >
        <DialogTitle className="sr-only">
          {t("common.chat.markdown.inlineHtmlExpandedTitle", { title })}
        </DialogTitle>
        <div className="flex w-full justify-end">
          <QuickTooltip label={t("common.chat.markdown.inlineHtmlClose")}>
            <BareIconButton
              aria-label={t("common.chat.markdown.inlineHtmlClose")}
              className={GLASS_BUTTON}
              sound="off"
              onClick={onClose}
            >
              <CloseIcon />
            </BareIconButton>
          </QuickTooltip>
        </div>
        <div
          data-inline-html-lightbox-surface=""
          data-inline-html-theme={theme}
          className="relative max-h-[min(86vh,calc(100vh-160px))] w-full overflow-auto overscroll-contain rounded-[var(--radius-card)] p-4 shadow-[var(--shadow-dialog)] ring-1 ring-[var(--border-1)]"
        >
          {status === "failed" ? (
            <p className="py-10 text-center type-small text-[var(--inline-html-surface-fg,var(--text-secondary))]">
              {t("common.chat.markdown.inlineHtmlFailed")}
            </p>
          ) : (
            <div className="relative" style={{ zoom }}>
              <InlineHtmlFrame
                source={page.html}
                title={title}
                endpoint={page.endpoint}
                previewId={page.previewId}
                theme={theme}
                backdrop="card"
                shortcuts={shortcuts}
                maxHeight={frameHeight}
                allowRootScroll
                interactive={status === "ready"}
                className={status === "ready" ? undefined : "pointer-events-none"}
                style={{ opacity: status === "ready" ? 1 : 0 }}
                onReady={() => setStatus("ready")}
                onError={() => setStatus("failed")}
                onOpenLink={onOpenLink}
                onOpenImage={onOpenImage}
                replyHandlers={replyHandlers}
                onReplied={onClose}
                onEscape={onClose}
                quoteSource={quoteSource}
                onQuoted={onClose}
              />
            </div>
          )}
          {status === "loading" ? (
            <div className="absolute inset-0 flex items-center justify-center">
              <Spinner
                size={16}
                className="text-[var(--inline-html-surface-fg,var(--text-secondary))]"
              />
            </div>
          ) : null}
        </div>
        <div className="flex max-w-full items-center gap-1 rounded-[var(--radius-card)] bg-[var(--popover)] p-1 shadow-[var(--shadow-floating)] ring-1 ring-[var(--border-1)]">
          <span className="max-w-[240px] truncate px-2 type-small text-[var(--text-primary)]">
            {title}
          </span>
          <QuickTooltip label={t("common.chat.markdown.inlineHtmlZoomOut")}>
            <span className="inline-flex">
              <BareIconButton
                aria-label={t("common.chat.markdown.inlineHtmlZoomOut")}
                className={LIGHTBOX_TOOLBAR_BUTTON}
                disabled={zoom <= MIN_ZOOM}
                onClick={() => setZoom((value) => Math.max(MIN_ZOOM, value - ZOOM_STEP))}
              >
                <ZoomOutIcon />
              </BareIconButton>
            </span>
          </QuickTooltip>
          <QuickTooltip label={t("common.chat.markdown.inlineHtmlZoomReset")}>
            <button
              type="button"
              aria-label={t("common.chat.markdown.inlineHtmlZoomReset")}
              className="h-8 min-w-12 rounded-[var(--radius-control)] px-2 type-small tabular-nums text-[var(--text-secondary)] hover:bg-[var(--surface-accent-subtle)] hover:text-[var(--text-primary)]"
              onClick={() => setZoom(1)}
            >
              <RollingNumber value={Math.round(zoom * 100)} />%
            </button>
          </QuickTooltip>
          <QuickTooltip label={t("common.chat.markdown.inlineHtmlZoomIn")}>
            <span className="inline-flex">
              <BareIconButton
                aria-label={t("common.chat.markdown.inlineHtmlZoomIn")}
                className={LIGHTBOX_TOOLBAR_BUTTON}
                disabled={zoom >= MAX_ZOOM}
                onClick={() => setZoom((value) => Math.min(MAX_ZOOM, value + ZOOM_STEP))}
              >
                <ZoomInIcon />
              </BareIconButton>
            </span>
          </QuickTooltip>
          {themeMenu}
        </div>
      </DialogContent>
    </Dialog>
  );
}
