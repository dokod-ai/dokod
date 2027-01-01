import { installPresentationWheelNavigation } from "./presentationWheelNavigation.ts";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { Input } from "@dokod/ui-system/components/input";
import { Separator } from "@dokod/ui-system/components/separator";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ZoomInIcon,
  ZoomOutIcon
} from "./viewer-icons.tsx";
import type { FileViewerProps } from "@file-viewer/react";
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import type {
  FileViewerPresentation,
  FileViewerPresentationEngine
} from "../core/presentationEngine.ts";
import { PresentationSession } from "./presentationSession.ts";
import type { WorkspaceFileViewerVariant } from "./workspaceFileViewerHostOptions.ts";
import type { WorkspaceFileViewerOfficeLabels } from "./workspaceOfficePageNavigator.ts";

export function PresentationFileViewer(input: {
  buffer?: ArrayBuffer;
  url?: string;
  fileName: string;
  mimeType?: string;
  load: () => Promise<FileViewerPresentationEngine>;
  className?: string;
  variant?: WorkspaceFileViewerVariant;
  labels?: WorkspaceFileViewerOfficeLabels;
  fallback?: ReactNode;
  loadingFallback?: ReactNode;
  onStateChange?: FileViewerProps["onStateChange"];
  onMetadataChange?: (metadata: import("../core/contentEngine.ts").FileViewerMetadata) => void;
  toolbarActions?: ReactNode;
}) {
  const [state, setState] = useState<{
    document?: FileViewerPresentation;
    failed?: boolean;
    source?: typeof input;
  }>({});
  const notify = useRef(input.onStateChange);
  notify.current = input.onStateChange;
  const report = (loading: boolean, ready: boolean, error: unknown = null) =>
    notify.current?.({
      loading,
      ready,
      error,
      lastEvent: null,
      lifecycle: null,
      availability: null,
      search: null,
      zoom: null,
      location: null
    });
  useEffect(() => {
    const session = new PresentationSession();
    let active = true;
    setState({});
    report(true, false);
    void session.open(input).then(
      (document) => {
        if (active) {
          setState({ document, source: input });
          if (document.metadata) input.onMetadataChange?.(document.metadata);
          report(false, true);
        }
      },
      (error) => {
        if (active) {
          setState({ failed: true, source: input });
          report(false, false, error);
        }
      }
    );
    return () => {
      active = false;
      session.dispose();
    };
  }, [input.buffer, input.url, input.fileName, input.mimeType, input.load]);
  if (
    state.source?.buffer !== input.buffer ||
    state.source?.url !== input.url ||
    state.source?.fileName !== input.fileName ||
    state.source?.mimeType !== input.mimeType ||
    state.source?.load !== input.load
  )
    return input.loadingFallback ?? null;
  if (state.failed) return input.fallback ?? null;
  if (!state.document) return input.loadingFallback ?? null;
  return (
    <PageErrorBoundary
      fallback={input.fallback}
      onError={(error) => report(false, false, error)}
    >
      <PresentationReader
        key={input.fileName}
        document={state.document}
        {...input}
      />
    </PageErrorBoundary>
  );
}

function PresentationReader({
  document,
  variant,
  labels,
  className,
  toolbarActions
}: {
  document: FileViewerPresentation;
  variant?: WorkspaceFileViewerVariant;
  labels?: WorkspaceFileViewerOfficeLabels;
  className?: string;
  fallback?: ReactNode;
  toolbarActions?: ReactNode;
}) {
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState(1);
  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const current = document.pages[page]!;
  const card = variant === "card";
  const pageLabel = (index: number) =>
    (labels?.page ?? "Page {page}").replace("{page}", String(index + 1));
  useEffect(() => {
    const node = viewport.current!;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]!.contentRect;
      setSize({ width: rect.width, height: rect.height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (card || !viewport.current) return;
    return installPresentationWheelNavigation(viewport.current, (direction) => {
      setPage((currentPage) =>
        Math.max(
          0,
          Math.min(document.pages.length - 1, currentPage + direction)
        )
      );
    });
  }, [card, document]);
  useEffect(() => {
    if (viewport.current) viewport.current.scrollTop = 0;
  }, [page]);
  const padding = card ? 0 : 24;
  const scale =
    Math.max(
      0.01,
      Math.min(
        (size.width - padding * 2) / current.width,
        (size.height - padding * 2) / current.height
      )
    ) * zoom;
  return (
    <div
      className={className}
      data-presentation-reader={card ? undefined : "true"}
      onKeyDown={(event) => {
        if (card || event.metaKey || event.ctrlKey || event.altKey) return;
        const target = event.target as HTMLElement | null;
        if (
          target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.tagName === "SELECT" ||
            target.isContentEditable)
        ) {
          return;
        }
        if (event.key === "ArrowRight" || event.key === "PageDown") {
          event.preventDefault();
          event.stopPropagation();
          setPage((currentPage) =>
            Math.min(document.pages.length - 1, currentPage + 1)
          );
        } else if (event.key === "ArrowLeft" || event.key === "PageUp") {
          event.preventDefault();
          event.stopPropagation();
          setPage((currentPage) => Math.max(0, currentPage - 1));
        } else if (event.key === "Home") {
          event.preventDefault();
          event.stopPropagation();
          setPage(0);
        } else if (event.key === "End") {
          event.preventDefault();
          event.stopPropagation();
          setPage(document.pages.length - 1);
        }
      }}
      style={{
        height: "100%",
        minHeight: 0,
        display: "flex",
        flexDirection: "column",
        color: "var(--text-primary)",
        background: "var(--file-viewer-surface, var(--background-fronted))"
      }}
    >
      {!card && (
        <PresentationToolbar
          document={document}
          labels={labels}
          onEscapePageInput={() => viewport.current?.focus({ preventScroll: true })}
          onPageChange={setPage}
          onZoomChange={setZoom}
          page={page}
          toolbarActions={toolbarActions}
          zoom={zoom}
        />
      )}
      <div className="@container" style={{ display: "flex", flex: 1, minHeight: 0 }}>
        {!card && (
          <nav
            aria-label={labels?.pages ?? "Pages"}
            className="hidden w-28 shrink-0 overflow-y-auto border-r border-[var(--line-1)] bg-[var(--file-viewer-surface,var(--background-panel))] p-3 @lg:block @2xl:w-[180px]"
          >
            {document.pages.map((item, index) => (
              <PresentationThumbnail
                key={item.id}
                document={document}
                index={index}
                selected={page === index}
                label={pageLabel(index)}
                onSelect={() => setPage(index)}
              />
            ))}
          </nav>
        )}
        <div
          ref={viewport}
          role="region"
          aria-label={pageLabel(page)}
          tabIndex={card ? undefined : 0}
          className={
            card
              ? "min-h-0 min-w-0 flex-1 overflow-hidden"
              : "min-h-0 min-w-0 flex-1 overflow-auto overscroll-x-contain bg-[var(--file-viewer-surface,var(--background-panel))] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--border-focus)]"
          }
        >
          <div
            style={{
              minWidth: "100%",
              minHeight: "100%",
              width: current.width * scale + padding * 2,
              height: current.height * scale + padding * 2,
              display: "grid",
              placeItems: "center"
            }}
          >
            <PageDrawing
              key={page}
              document={document}
              index={page}
              scale={scale}
              framed={!card}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

function PresentationToolbar({
  document,
  labels,
  onEscapePageInput,
  onPageChange,
  onZoomChange,
  page,
  toolbarActions,
  zoom
}: {
  readonly document: FileViewerPresentation;
  readonly labels?: WorkspaceFileViewerOfficeLabels;
  readonly onEscapePageInput?: () => void;
  readonly onPageChange: (page: number) => void;
  readonly onZoomChange: (zoom: number) => void;
  readonly page: number;
  readonly toolbarActions?: ReactNode;
  readonly zoom: number;
}) {
  return (
    <div
      className="flex min-h-11 shrink-0 flex-wrap items-center gap-2 border-b border-[var(--line-1)] px-3 py-1.5 type-meta tabular-nums"
      data-slot="presentation-toolbar"
    >
      <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
        <QuickTooltip label={labels?.previous ?? "Previous page"}>
          <BareIconButton
            aria-label={labels?.previous ?? "Previous page"}
            disabled={page === 0}
            onClick={() => onPageChange(page - 1)}
          >
            <ArrowLeftIcon />
          </BareIconButton>
        </QuickTooltip>
        <Input
          size="sm"
          className="w-12 text-center"
          aria-label={labels?.current ?? "Current page"}
          data-escape-passthrough="true"
          type="number"
          min={1}
          max={document.pages.length}
          value={page + 1}
          onKeyDown={(event) => {
            if (event.key !== "Escape" || isImeKeyboardEvent(event)) return;
            event.currentTarget.blur();
            onEscapePageInput?.();
          }}
          onChange={(event) => {
            const next = Number(event.target.value);
            if (
              Number.isInteger(next) &&
              next >= 1 &&
              next <= document.pages.length
            ) {
              onPageChange(next - 1);
            }
          }}
        />
        <span>/ {document.pages.length}</span>
        <QuickTooltip label={labels?.next ?? "Next page"}>
          <BareIconButton
            aria-label={labels?.next ?? "Next page"}
            disabled={page === document.pages.length - 1}
            onClick={() => onPageChange(page + 1)}
          >
            <ArrowRightIcon />
          </BareIconButton>
        </QuickTooltip>
        <Separator orientation="vertical" className="mx-1 !h-4" />
        <QuickTooltip label={labels?.zoomOut ?? "Zoom out"}>
          <BareIconButton
            aria-label={labels?.zoomOut ?? "Zoom out"}
            disabled={zoom <= 0.25}
            onClick={() => onZoomChange(Math.max(0.25, zoom - 0.25))}
          >
            <ZoomOutIcon />
          </BareIconButton>
        </QuickTooltip>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => onZoomChange(1)}
        >
          {labels?.fit ?? "Fit"} <RollingNumber value={Math.round(zoom * 100)} identityKey={document} />%
        </Button>
        <QuickTooltip label={labels?.zoomIn ?? "Zoom in"}>
          <BareIconButton
            aria-label={labels?.zoomIn ?? "Zoom in"}
            disabled={zoom >= 4}
            onClick={() => onZoomChange(Math.min(4, zoom + 0.25))}
          >
            <ZoomInIcon />
          </BareIconButton>
        </QuickTooltip>
      </div>
      {toolbarActions ? (
        <div
          className="flex shrink-0 items-center gap-1"
          data-slot="presentation-toolbar-actions"
        >
          {toolbarActions}
        </div>
      ) : null}
    </div>
  );
}

function PresentationThumbnail({
  document,
  index,
  selected,
  label,
  onSelect
}: {
  document: FileViewerPresentation;
  index: number;
  selected: boolean;
  label: string;
  onSelect: () => void;
  fallback?: ReactNode;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const [width, setWidth] = useState(100);
  const page = document.pages[index]!;
  useEffect(() => {
    const node = ref.current!;
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries[0]!.isIntersecting),
      { root: node.parentElement, rootMargin: "150px" }
    );
    const resize = new ResizeObserver((entries) =>
      setWidth(entries[0]!.contentRect.width)
    );
    observer.observe(node);
    resize.observe(node);
    return () => {
      observer.disconnect();
      resize.disconnect();
    };
  }, []);
  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  return (
    <Button
      variant="ghost"
      ref={ref}
      type="button"
      aria-label={label}
      aria-current={selected ? "page" : undefined}
      onClick={onSelect}
      className="mb-3 block h-auto w-full rounded-none p-0 hover:bg-transparent"
    >
      <div
        inert
        aria-hidden
        style={{
          width: "100%",
          aspectRatio: `${page.width} / ${page.height}`,
          overflow: "hidden",
          background: "var(--white-stationary)",
          boxShadow: selected
            ? "0 0 0 2px var(--accent)"
            : "0 0 0 1px var(--line-1), var(--shadow-card-subtle)",
          borderRadius: 4
        }}
      >
        {visible && (
          <PageDrawing
            document={document}
            index={index}
            scale={width / page.width}
          />
        )}
      </div>
      <span className="mt-2 block text-center type-meta font-normal text-[var(--text-secondary)]">
        {index + 1}
      </span>
    </Button>
  );
}

function PageDrawing({
  document,
  index,
  scale,
  framed = false
}: {
  document: FileViewerPresentation;
  index: number;
  scale: number;
  framed?: boolean;
  fallback?: ReactNode;
}) {
  const page = document.pages[index]!;
  return (
    <div
      style={{
        width: page.width * scale,
        height: page.height * scale,
        overflow: "hidden",
        background: "var(--white-stationary)",
        ...(framed
          ? { boxShadow: "0 0 0 1px var(--line-1), var(--shadow-card-subtle)" }
          : {})
      }}
    >
      <div
        style={{
          width: page.width,
          height: page.height,
          transform: `scale(${scale})`,
          transformOrigin: "top left"
        }}
      >
        <PageContent document={document} index={index} />
      </div>
    </div>
  );
}

class PageErrorBoundary extends Component<
  {
    children: ReactNode;
    fallback?: ReactNode;
    onError: (error: Error) => void;
  },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    this.props.onError(error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function PageContent({
  document,
  index
}: {
  document: FileViewerPresentation;
  index: number;
}) {
  return document.renderPage(index);
}
