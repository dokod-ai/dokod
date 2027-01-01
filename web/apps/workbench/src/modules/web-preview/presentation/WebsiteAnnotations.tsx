import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { useCoveredFrameFocus } from "@dokod/file-viewer/html-preview-transport";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@dokod/ui-system/components/tooltip";
import { MousePointerClickLinedIcon } from "@dokod/ui-system/icons/linear-icons";
import { CloseIcon } from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { PortalDocumentLoader } from "../../../shared/PortalDocumentLoader";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import { useDokodI18n } from "../../../i18n";
import { IWebsiteAnnotations, type WebsitePreviewContext } from "../contract";
import { isWebsiteCommentRect, websiteCommentRect } from "../domain/annotations";
import { SlowPageNotice } from "./PreviewPanelChrome";

function RegionSelectIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 7V5a2 2 0 0 1 2-2h2" />
      <path d="M17 3h2a2 2 0 0 1 2 2v2" />
      <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
      <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
      <rect x="7.5" y="7.5" width="9" height="9" rx="1.5" strokeDasharray="2.5 2" />
    </svg>
  );
}

function AnnotationToolButton({
  label,
  tooltip,
  active,
  disabled,
  icon,
  onClick,
}: {
  label: string;
  tooltip: string;
  active: boolean;
  disabled: boolean;
  icon: ReactNode;
  onClick(): void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">
          <BareIconButton
            aria-label={label}
            aria-pressed={active}
            title=""
            disabled={disabled}
            className={
              active
                ? "border-[color-mix(in_srgb,var(--status-info-strong)_38%,transparent)] bg-[color-mix(in_srgb,var(--status-info-strong)_14%,transparent)] text-[var(--status-info-strong)] hover:border-[color-mix(in_srgb,var(--status-info-strong)_45%,transparent)] hover:bg-[color-mix(in_srgb,var(--status-info-strong)_18%,transparent)] hover:text-[var(--status-info-strong)]"
                : undefined
            }
            onClick={onClick}
          >
            {icon}
          </BareIconButton>
        </span>
      </TooltipTrigger>
      <TooltipContent side="bottom">{tooltip}</TooltipContent>
    </Tooltip>
  );
}

export function WebsiteAnnotationTools({ context }: { context: WebsitePreviewContext | null }) {
  const { t } = useDokodI18n();
  const service = useService(IWebsiteAnnotations);
  const state = useSnapshot(service.store);
  if (!context) return null;
  const unavailableTitle = !state.canComment
    ? (state.phase === "connecting" ? t("workspaces.preview.annotations.connecting") : t("workspaces.preview.annotations.unsupported"))
    : undefined;
  const disabled = !state.canComment || !!state.capturing;
  return (
    <div className="flex shrink-0 items-center gap-1" role="group" aria-label={t("workspaces.preview.annotations.toolsAria")}>
      <AnnotationToolButton
        label={t("workspaces.preview.annotations.clickToComment")}
        tooltip={unavailableTitle ?? t("workspaces.preview.annotations.clickToComment")}
        active={state.mode === "element"}
        disabled={disabled}
        icon={<MousePointerClickLinedIcon aria-hidden size={15} />}
        onClick={() => service.setMode(state.mode === "element" ? null : "element")}
      />
      <AnnotationToolButton
        label={t("workspaces.preview.annotations.dragToComment")}
        tooltip={unavailableTitle ?? t("workspaces.preview.annotations.dragToComment")}
        active={state.mode === "rectangle"}
        disabled={disabled}
        icon={<RegionSelectIcon size={15} />}
        onClick={() => service.setMode(state.mode === "rectangle" ? null : "rectangle")}
      />
    </div>
  );
}

export function WebsiteAnnotationOverlay({ context }: { context: WebsitePreviewContext | null }) {
  const { t } = useDokodI18n();
  const service = useService(IWebsiteAnnotations);
  const state = useSnapshot(service.store);
  const [drag, setDrag] = useState<{ start: { x: number; y: number }; end: { x: number; y: number } } | null>(null);
  const threadId = context?.threadId ?? "";
  const eligible = !!threadId;

  useEffect(() => {
    if (!state.mode) {
      setDrag(null);
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || isImeKeyboardEvent(event)) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          Boolean(
            target.closest(
              'input, textarea, select, [contenteditable="true"], [contenteditable=""], [role="textbox"]',
            ),
          ))
      ) {
        return;
      }
      event.preventDefault();
      setDrag(null);
      service.setMode(null);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [service, state.mode]);

  if (!eligible) return null;

  const position = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(rect.width, event.clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, event.clientY - rect.top)),
    };
  };
  const selection = drag ? websiteCommentRect(drag.start, drag.end) : null;
  const viewportRect = (rect: { x: number; y: number; width: number; height: number }) => ({
    left: rect.x - (state.viewport?.scrollX ?? 0),
    top: rect.y - (state.viewport?.scrollY ?? 0),
    width: rect.width,
    height: rect.height,
  });
  const hoverBox = state.mode === "element" && state.hover ? viewportRect(state.hover.rect) : null;
  const capturingBox = state.capturing ? viewportRect(state.capturing.rect) : null;

  return (
    <>
      <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
        {state.markers.map((marker) => {
          const rect = viewportRect(marker.rect);
          if (
            !state.viewport ||
            rect.left + rect.width <= 0 ||
            rect.top + rect.height <= 0 ||
            rect.left >= state.viewport.width ||
            rect.top >= state.viewport.height
          ) {
            return null;
          }
          return (
            <div key={marker.id}>
              <div
                aria-hidden
                className="absolute rounded-[3px] border border-dashed border-[var(--status-info-strong)] bg-[color-mix(in_srgb,var(--status-info-strong)_6%,transparent)]"
                style={rect}
              />
              <QuickTooltip label={t("workspaces.preview.annotations.markerTitle", { number: marker.number })}>
                <button
                  type="button"
                  disabled={!state.canComment}
                  aria-label={t("workspaces.preview.annotations.reselectMarkerAria", { number: marker.number })}
                  className="pointer-events-auto absolute flex h-5 min-w-5 items-center justify-center rounded-full border border-[var(--background)] bg-[var(--status-info-strong)] px-1 text-[11px] font-semibold text-white shadow"
                  style={{
                    left: Math.max(2, Math.min(state.viewport.width - 24, rect.left)),
                    top: Math.max(2, Math.min(state.viewport.height - 24, rect.top)),
                  }}
                  onClick={() => service.reselect(marker.id, marker.threadId)}
                >
                  #<RollingNumber value={marker.number} />
                </button>
              </QuickTooltip>
            </div>
          );
        })}

        {hoverBox ? (
          <div
            aria-hidden
            className="absolute rounded-[3px] border-[1.5px] border-dashed border-[var(--status-info-strong)] bg-[color-mix(in_srgb,var(--status-info-strong)_10%,transparent)] transition-[left,top,width,height] duration-75 ease-out"
            style={hoverBox}
          />
        ) : null}

        {capturingBox ? (
          <div
            aria-hidden
            className="absolute animate-pulse rounded-[3px] border-[1.5px] border-dashed border-[var(--status-info-strong)] bg-[color-mix(in_srgb,var(--status-info-strong)_14%,transparent)]"
            style={capturingBox}
          />
        ) : null}
      </div>

      {state.mode ? (
        <div
          className={`absolute inset-0 z-10 touch-none ${state.mode === "element" ? "cursor-pointer" : "cursor-crosshair"}`}
          role="application"
          aria-label={
            state.mode === "element"
              ? t("workspaces.preview.annotations.overlayElementAria")
              : t("workspaces.preview.annotations.overlayRectangleAria")
          }
          tabIndex={0}
          onKeyDown={(event) => {
            if (isImeKeyboardEvent(event)) return;
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setDrag(null);
              service.setMode(null);
            }
          }}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            if (state.mode === "rectangle") {
              const start = position(event);
              setDrag({ start, end: start });
            }
          }}
          onPointerMove={(event) => {
            const point = position(event);
            if (state.mode === "element") {
              service.hoverElement(point);
              return;
            }
            if (drag) {
              event.preventDefault();
              setDrag({ ...drag, end: point });
            }
          }}
          onPointerLeave={() => {
            if (state.mode === "element") {
              service.hoverElement(null);
            }
          }}
          onPointerCancel={() => {
            setDrag(null);
            service.hoverElement(null);
          }}
          onPointerUp={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.stopPropagation();
            const end = position(event);
            if (state.mode === "element") {
              void service.selectElement(end);
            } else if (drag) {
              const rect = websiteCommentRect(drag.start, end);
              setDrag(null);
              if (isWebsiteCommentRect(rect)) {
                void service.selectRectangle(rect);
              }
            }
          }}
        >
          <p className="pointer-events-none absolute left-3 top-3 m-0 rounded-md border border-[var(--border-1)] bg-[color-mix(in_srgb,var(--background)_92%,transparent)] px-2.5 py-1.5 type-meta text-[var(--text-primary)] shadow-sm backdrop-blur-sm">
            {state.mode === "element"
              ? t("workspaces.preview.annotations.overlayElementHint")
              : t("workspaces.preview.annotations.overlayRectangleHint")}
          </p>
          {selection && state.mode === "rectangle" ? (
            <div
              className="pointer-events-none absolute rounded-[3px] border-[1.5px] border-dashed border-[var(--status-info-strong)] bg-[color-mix(in_srgb,var(--status-info-strong)_10%,transparent)]"
              style={{ left: selection.x, top: selection.y, width: selection.width, height: selection.height }}
            >
              {selection.width >= 16 && selection.height >= 16 ? (
                <span className="absolute -bottom-6 right-0 whitespace-nowrap rounded bg-[var(--status-info-strong)] px-1.5 py-0.5 text-[11px] font-medium text-white shadow-xs">
                  {Math.round(selection.width)} × {Math.round(selection.height)}
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {state.capturing ? (
        <div
          role="status"
          className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-full border border-[var(--border-1)] bg-[var(--background)] py-1.5 pr-2 pl-3 type-meta text-[var(--text-primary)] shadow-lg"
        >
          <Spinner size={13} aria-hidden />
          <span>
            {state.capturing.type === "element"
              ? t("workspaces.preview.annotations.readingElement")
              : t("workspaces.preview.annotations.capturingScreenshot")}
          </span>
          <Button size="sm" variant="ghost" className="h-6 px-2 type-meta" onClick={() => service.cancel()}>
            {t("workspaces.preview.annotations.cancelCapture")}
          </Button>
        </div>
      ) : state.error ? (
        <div
          role="status"
          className="absolute bottom-3 left-3 right-3 z-20 mx-auto flex max-w-md items-center justify-between gap-2 rounded-lg border border-[var(--border-1)] bg-[var(--background)] px-3 py-2 type-small text-[var(--state-danger)] shadow-lg"
        >
          <span className="min-w-0 flex-1">{state.error}</span>
          <QuickTooltip label={t("workspaces.preview.annotations.cancel")} side="top">
            <BareIconButton
              size="sm"
              aria-label={t("workspaces.preview.annotations.cancel")}
              sound="off"
              title=""
              onClick={() => service.cancel()}
            >
              <CloseIcon size={13} aria-hidden />
            </BareIconButton>
          </QuickTooltip>
        </div>
      ) : null}
    </>
  );
}

export function WebsitePreviewFrame({
  url,
  title,
  frameVersion,
  logicalUrl,
  context,
  visible = true,
  onReload,
}: {
  url: string;
  title: string;
  frameVersion: number;
  logicalUrl: string;
  context: WebsitePreviewContext | null;
  visible?: boolean;
  onReload(): void;
}) {
  const service = useService(IWebsiteAnnotations);
  const state = useSnapshot(service.store);
  const frame = useRef<HTMLIFrameElement>(null);
  // A reload replaces the frame. Removed with focus in it, it would leave the host window
  // without focus, and the next page could take the keyboard unnoticed.
  const mountFrame = useCallback((element: HTMLIFrameElement) => {
    frame.current = element;
    return () => {
      element.blur();
      frame.current = null;
    };
  }, []);
  const frameIdRef = useRef<{ key: string; id: string } | null>(null);
  const frameIdentityKey = `${url}::${frameVersion}`;
  if (!frameIdRef.current || frameIdRef.current.key !== frameIdentityKey) {
    frameIdRef.current = { key: frameIdentityKey, id: crypto.randomUUID() };
  }
  const frameId = frameIdRef.current.id;
  const [frameLoading, setFrameLoading] = useState(true);
  useCoveredFrameFocus(frame, frameLoading);
  const [slow, setSlow] = useState(false);
  const loadTimerRef = useRef<number | null>(null);
  const [curtainMounted, setCurtainMounted] = useState(true);
  const [loaderDue, setLoaderDue] = useState(false);
  const showProgress = useDelayedLoading(frameLoading, 120);
  const threadId = context?.threadId ?? "";
  const kind = context?.kind;
  useEffect(() => {
    setFrameLoading(true);
    setSlow(false);
    setCurtainMounted(true);
    setLoaderDue(false);
    // `load` waits for every image and script, so a page still loading by then is shown as it is.
    const loadTimer = window.setTimeout(() => {
      setFrameLoading(false);
      setSlow(true);
    }, 12000);
    loadTimerRef.current = loadTimer;
    return () => window.clearTimeout(loadTimer);
  }, [url, frameVersion]);
  useEffect(() => {
    if (frameLoading) {
      setCurtainMounted(true);
      const timer = window.setTimeout(() => setLoaderDue(true), 150);
      return () => window.clearTimeout(timer);
    }
    const timer = window.setTimeout(() => setCurtainMounted(false), 220);
    return () => window.clearTimeout(timer);
  }, [frameLoading]);
  const handleFrameSettled = () => {
    if (loadTimerRef.current !== null) window.clearTimeout(loadTimerRef.current);
    setFrameLoading(false);
    setSlow(false);
  };
  const activeFrameId = state.frame?.frameId;
  useEffect(() => {
    if (visible && state.canComment && activeFrameId === frameId) handleFrameSettled();
  }, [activeFrameId, frameId, state.canComment, visible]);
  useEffect(() => {
    if (!visible || !frame.current || !threadId) return;
    return service.attach({
      frame: frame.current,
      logicalUrl,
      frameId,
      context: { kind: kind === "assistant" ? "assistant" : "thread", threadId },
    });
  }, [frameId, service, url, frameVersion, logicalUrl, kind, threadId, visible]);
  return (
    <div className="relative h-full min-h-0 w-full flex-1 overflow-hidden">
      <iframe
        ref={mountFrame}
        key={frameVersion}
        src={url}
        title={title}
        inert={frameLoading}
        className="h-full min-h-0 w-full border-0"
        sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads"
        referrerPolicy="no-referrer"
        allowFullScreen
        onLoad={handleFrameSettled}
        onError={handleFrameSettled}
      />
      {showProgress ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-20 h-0.5 overflow-hidden bg-[color-mix(in_srgb,var(--status-info-strong)_16%,transparent)]"
        >
          <div className="h-full w-2/3 animate-pulse bg-[var(--status-info-strong)]" />
        </div>
      ) : null}
      {curtainMounted ? (
        <div
          aria-hidden={!frameLoading || undefined}
          className={`absolute inset-0 z-10 bg-[var(--background)] transition-opacity duration-200 motion-reduce:transition-none ${
            frameLoading ? "opacity-100" : "pointer-events-none opacity-0"
          }`}
        >
          {loaderDue ? <PortalDocumentLoader kind="website" fileName={title} /> : null}
        </div>
      ) : null}
      {slow ? (
        <SlowPageNotice
          onReload={onReload}
          onOpenExternal={() => window.open(url, "_blank", "noopener,noreferrer")}
          onDismiss={() => setSlow(false)}
        />
      ) : null}
      <WebsiteAnnotationOverlay context={context} />
    </div>
  );
}
