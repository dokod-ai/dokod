import { useShortcuts } from "../../../shared/useShortcuts";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@dokod/ui-system/components/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@dokod/ui-system/components/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  DeleteIcon,
  DownloadIcon,
  EditIcon,
  FolderInputLinedIcon,
  MoreHorizontalIcon,
  OpenLinkLinedIcon,
  SlidersLinedIcon,
  UndoIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons";
import { useDokodI18n } from "../../../i18n";
import { usePaneSnapshot, usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { formatFileSize } from "../../../shared/formatFileSize";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import { AssistantMonochromeIcon } from "../../../shared/WorkbenchSurfaceIcons";
import type {
  DialogAction,
  DriveItem,
  DriveSort,
  IDriveService,
} from "../contract";
import { dateLabel, isPreviewImageResource } from "../domain/models";
import { DriveItemIcon } from "./DriveItemIcon";
import { preloadDriveDocumentViewer } from "./driveDocumentViewerPreload";
import { DriveState } from "./DriveState";

const columns = [
  ["name", "drive.list.columns.name"],
  ["type", "drive.list.columns.type"],
  ["modified_at", "drive.list.columns.modifiedAt"],
  ["size", "drive.list.columns.size"],
  ["created_at", "drive.list.columns.createdAt"],
] as const;

function itemLocation(item: DriveItem, driveRoot: string): string {
  if (!item.path) return "";
  const suffix = "/" + item.name;
  const folder = (
    item.path.endsWith(suffix)
      ? item.path.slice(0, -suffix.length)
      : item.path
  ).replace(/\/+$/, "");
  return folder
    ? `${driveRoot}${folder.startsWith("/") ? "" : "/"}${folder}`
    : driveRoot;
}

export function DriveFileList({
  service,
  onGoUp,
  showEmptyState,
  onAskAssistant,
  onUploadFiles,
  onClearSearch,
}: {
  service: IDriveService;
  onGoUp?(): void;
  showEmptyState: boolean;
  onAskAssistant?(item: DriveItem): void;
  onUploadFiles?(): void;
  onClearSearch(): void;
}) {
  const { t } = useDokodI18n();
  const paneVisible = usePaneVisibility();
  const state = usePaneSnapshot(service.store);
  const isSearching = state.searchActive;
  const page = isSearching ? state.search : state.directory;
  const visibleItems = page.items;
  const trimmedSearchQuery = state.searchQuery.trim();
  const [activeIndex, setActiveIndex] = useState(0);
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const pendingFocus = useRef<number | null>(null);
  const hoverPrefetchTimerRef = useRef<number | null>(null);
  const [tableMetrics, setTableMetrics] = useState({
    rowHeight: defaultRowHeight,
    headerHeight: defaultHeaderHeight,
  });
  const handleTableMetrics = useCallback((rowHeight: number, headerHeight: number) => {
    setTableMetrics((prev) =>
      prev.rowHeight === rowHeight && prev.headerHeight === headerHeight
        ? prev
        : { rowHeight, headerHeight },
    );
  }, []);

  useEffect(() => {
    if (!paneVisible && hoverPrefetchTimerRef.current !== null) {
      window.clearTimeout(hoverPrefetchTimerRef.current);
      hoverPrefetchTimerRef.current = null;
    }
  }, [paneVisible]);

  useEffect(
    () => () => {
      if (hoverPrefetchTimerRef.current !== null) {
        window.clearTimeout(hoverPrefetchTimerRef.current);
        hoverPrefetchTimerRef.current = null;
      }
    },
    [],
  );

  const scheduleRowPrefetch = useCallback((item: DriveItem) => {
    if (hoverPrefetchTimerRef.current !== null) {
      window.clearTimeout(hoverPrefetchTimerRef.current);
      hoverPrefetchTimerRef.current = null;
    }
    if (item.kind === "folder") {
      hoverPrefetchTimerRef.current = window.setTimeout(() => {
        hoverPrefetchTimerRef.current = null;
        service.prefetchFolder?.(item);
      }, 60);
      return;
    }
    if (item.kind !== "file" || item.contentSourceType !== "resource" || item.state === "trashed") {
      return;
    }
    hoverPrefetchTimerRef.current = window.setTimeout(() => {
      hoverPrefetchTimerRef.current = null;
      if (!isPreviewImageResource(item.name, item.contentType)) {
        preloadDriveDocumentViewer();
      }
      service.prefetchFilePreview?.(item, { priority: "intent" });
    }, 60);
  }, [service]);

  const cancelRowPrefetch = useCallback(() => {
    if (hoverPrefetchTimerRef.current !== null) {
      window.clearTimeout(hoverPrefetchTimerRef.current);
      hoverPrefetchTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    setActiveIndex(0);
  }, [state.mode, state.folderId, isSearching, trimmedSearchQuery]);

  useEffect(() => {
    setActiveIndex((current) => {
      if (visibleItems.length === 0) return 0;
      return Math.max(0, Math.min(current, visibleItems.length - 1));
    });
  }, [visibleItems.length]);

  const focusRow = useCallback((index: number) => {
    const body = bodyRef.current;
    if (!body) return;
    const last = Number(body.dataset.count) - 1;
    const next = Math.max(0, Math.min(index, last));
    const row = body.querySelector<HTMLElement>(`[data-index="${next}"]`);
    if (row) row.focus();
    else {
      pendingFocus.current = next;
      setActiveIndex(next);
    }
  }, []);

  useLayoutEffect(() => {
    if (pendingFocus.current === null) return;
    pendingFocus.current = null;
    bodyRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)?.focus();
  }, [activeIndex]);

  const hasSearchNoMatches =
    isSearching &&
    !page.loading &&
    !page.refreshing &&
    page.loaded &&
    !page.error &&
    visibleItems.length === 0;
  const resultsMatchCurrentQuery = !isSearching || state.searchMatchesQuery;
  const showLoadingSkeleton = useDelayedLoading(page.loading, 120);
  const showRefreshingSpinner = useDelayedLoading(page.refreshing, 150);
  const showLoadingMoreSpinner = useDelayedLoading(page.loadingMore, 150);
  const windowed =
    !showLoadingSkeleton &&
    visibleItems.length > initialRows &&
    typeof ResizeObserver !== "undefined";
  const tableCardMinHeight = windowed
    ? Math.floor(tableMetrics.headerHeight + visibleItems.length * tableMetrics.rowHeight)
    : undefined;

  return (
    <div className="drive-file-list">
      {page.error &&
        (page.loaded ? (
          <div role="alert" className="drive-notice">
            <WarningLinedIcon size={16} />
            <span>{page.error}</span>
            <Button variant="ghost" size="sm" onClick={() => service.refresh()}>
              {t("common.actions.retry")}
            </Button>
            {isSearching ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={onClearSearch}
              >
                {t("common.commandPalette.clearAriaLabel")}
              </Button>
            ) : null}
          </div>
        ) : (
          <DriveState
            kind="error"
            error={page.error}
            service={service}
            onClearSearch={isSearching ? onClearSearch : undefined}
          />
        ))}
      {hasSearchNoMatches && (
        <DriveState kind="search" service={service} onClearSearch={onClearSearch} />
      )}
      {(showLoadingSkeleton || visibleItems.length > 0) && (
        <div
          className="drive-table-card"
          style={tableCardMinHeight !== undefined ? { minHeight: tableCardMinHeight } : undefined}
        >
          {showLoadingSkeleton && (
            <p className="sr-only" role="status">
              {t("drive.list.loadingStatus")}
            </p>
          )}
          <table
            className="drive-table"
            aria-label={t("drive.list.tableAria")}
            aria-rowcount={visibleItems.length + 1}
            aria-busy={page.loading || page.refreshing}
          >
            <thead>
              <tr>
                {columns.map(([field, labelKey]) => {
                  const label = t(labelKey);
                  return (
                    <th
                      key={field}
                      scope="col"
                      aria-sort={
                        state.canSort && state.sort.order === field
                          ? state.sort.direction === "asc"
                            ? "ascending"
                            : "descending"
                          : "none"
                      }
                    >
                      {field === "name" ? (
                        <div className="drive-name-header">
                          <span className="drive-desktop-sort">
                            <SortHeader
                              service={service}
                              field={field}
                              label={label}
                            />
                          </span>
                          <span className="drive-mobile-file-label">
                            {t("drive.list.mobileFileLabel")}
                          </span>
                          <MobileSort service={service} />
                        </div>
                      ) : field === "type" || field === "size" ? (
                        label
                      ) : (
                        <SortHeader
                          service={service}
                          field={field}
                          label={label}
                        />
                      )}
                    </th>
                  );
                })}
                <th scope="col">
                  <span className="sr-only">{t("drive.list.columns.actions")}</span>
                </th>
              </tr>
            </thead>
            {showLoadingSkeleton ? (
              <tbody>
                {Array.from({ length: 5 }, (_, index) => (
                  <tr
                    key={index}
                    aria-hidden="true"
                    className="drive-skeleton-row"
                  >
                    <td>
                      <div className="drive-row-skeleton">
                        <Skeleton className="drive-skeleton-icon" />
                        <div className="drive-skeleton-copy">
                          <Skeleton />
                          <Skeleton />
                        </div>
                      </div>
                    </td>
                    {columns.slice(1).map(([field]) => <td key={field}><Skeleton className="drive-skeleton-date" /></td>)}
                    <td />
                  </tr>
                ))}
              </tbody>
            ) : (
              <DriveRows
                items={visibleItems}
                restoredIds={state.restoredIds}
                activeIndex={activeIndex}
                setActiveIndex={setActiveIndex}
                service={service}
                isSearching={isSearching}
                onGoUp={onGoUp}
                onAskAssistant={onAskAssistant}
                scheduleRowPrefetch={scheduleRowPrefetch}
                cancelRowPrefetch={cancelRowPrefetch}
                focusRow={focusRow}
                bodyRef={bodyRef}
                visible={paneVisible}
                windowed={windowed}
                onMetricsChange={handleTableMetrics}
              />
            )}
          </table>
        </div>
      )}
      {showEmptyState && (
        <DriveState
          kind={state.mode === "trash" ? "trash" : state.folderId === "root" ? "root" : "folder"}
          service={service}
          onUploadFiles={onUploadFiles}
        />
      )}
      {page.loaded &&
        page.nextCursor &&
        !page.error &&
        resultsMatchCurrentQuery && (
          <div className="drive-end">
            <Button
              variant="outline"
              size="sm"
              disabled={page.loadingMore || page.refreshing}
              onClick={() => service.loadMore()}
            >
              {showLoadingMoreSpinner && <Spinner size={12} aria-hidden="true" />}
              {showLoadingMoreSpinner
                ? t("common.status.loading")
                : t("drive.list.loadMore")}
            </Button>
          </div>
        )}
      {page.loaded &&
        !page.nextCursor &&
        !page.error &&
        resultsMatchCurrentQuery &&
        page.items.length > 0 &&
        showRefreshingSpinner && (
          <div className="drive-end" role="status">
            <Spinner size={12} aria-hidden="true" />
            <span>{t("drive.list.refreshing")}</span>
          </div>
        )}
    </div>
  );
}

interface DriveRowActions {
  service: IDriveService;
  isSearching: boolean;
  onGoUp?(): void;
  onAskAssistant?(item: DriveItem): void;
  scheduleRowPrefetch(item: DriveItem): void;
  cancelRowPrefetch(): void;
  focusRow(index: number): void;
  setActiveIndex(index: number): void;
}

// The table uses uniform rows, but their height changes with the mobile layout.
// Keep the active row mounted across scrolls and Home/End jumps.
const overscan = 5;
const initialRows = 24;
const defaultRowHeight = 48;
const defaultHeaderHeight = 40;

function DriveRows({
  items, restoredIds, activeIndex, bodyRef, visible, windowed, onMetricsChange, ...actions
}: DriveRowActions & {
  items: readonly DriveItem[];
  restoredIds: readonly string[];
  activeIndex: number;
  bodyRef: React.RefObject<HTMLTableSectionElement | null>;
  visible: boolean;
  windowed: boolean;
  onMetricsChange(rowHeight: number, headerHeight: number): void;
}) {
  // Start with the desktop CSS estimate until the first row is measurable.
  const [range, setRange] = useState({ start: 0, end: initialRows, height: defaultRowHeight });
  const lastHeight = useRef(range.height);
  const lastHeaderHeight = useRef(defaultHeaderHeight);
  const safeActiveIndex = Math.min(activeIndex, items.length - 1);
  useLayoutEffect(() => {
    if (!windowed) {
      setRange(prev => prev.start === 0 && prev.end === initialRows
        ? prev : { start: 0, end: initialRows, height: prev.height });
      return;
    }
    const body = bodyRef.current;
    const scroll = body?.closest<HTMLElement>(".drive-main-scroll");
    if (!visible || !body || !scroll) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const height = body.querySelector(".drive-row")?.getBoundingClientRect().height || lastHeight.current;
      const headerHeight = body.closest("table")?.tHead?.getBoundingClientRect().height || lastHeaderHeight.current;
      lastHeight.current = height;
      lastHeaderHeight.current = headerHeight;
      onMetricsChange(height, headerHeight);
      const top = scroll.getBoundingClientRect().top - body.getBoundingClientRect().top;
      const start = Math.max(0, Math.min(items.length, Math.floor(top / height) - overscan));
      const end = Math.max(start, Math.min(items.length, Math.ceil((top + scroll.clientHeight) / height) + overscan));
      setRange(prev => prev.start === start && prev.end === end && prev.height === height
        ? prev : { start, end, height });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    const observer = new ResizeObserver(schedule);
    observer.observe(scroll);
    observer.observe(body);
    scroll.addEventListener("scroll", schedule, { passive: true });
    return () => {
      scroll.removeEventListener("scroll", schedule);
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [bodyRef, items.length, onMetricsChange, visible, windowed]);

  const start = windowed ? Math.min(range.start, items.length) : 0;
  const end = windowed ? Math.min(range.end, items.length) : items.length;
  const rows: ReactNode[] = [];
  let cursor = 0;
  // Use stable slot keys and explicit intrinsic box height so WebKit never unmounts/remounts
  // spacers or collapses table height mid-scroll during rapid large-step scrolling.
  const pushSpacer = (key: string, to: number) => {
    if (to <= cursor) return;
    const spacerHeight = (to - cursor) * range.height;
    rows.push(
      <tr key={key} className="drive-spacer-row" aria-hidden="true" style={{ height: spacerHeight }}>
        <td colSpan={columns.length + 1} style={{ height: spacerHeight }}>
          <div className="drive-spacer-box" style={{ height: spacerHeight }} />
        </td>
      </tr>,
    );
    cursor = to;
  };
  const pushRow = (index: number) => {
    const item = items[index]!;
    rows.push(
      <DriveFileRow key={`item-${item.id}`} {...actions} item={item} index={index} isActive={index === safeActiveIndex} restored={restoredIds.includes(item.id)} />,
    );
    cursor = index + 1;
  };
  if (safeActiveIndex >= 0 && safeActiveIndex < start) {
    pushSpacer("spacer-top", safeActiveIndex);
    pushRow(safeActiveIndex);
    pushSpacer("spacer-post-active", start);
  } else {
    pushSpacer("spacer-top", start);
  }
  for (let i = start; i < end; i++) pushRow(i);
  if (safeActiveIndex >= end && safeActiveIndex < items.length) {
    pushSpacer("spacer-post-window", safeActiveIndex);
    pushRow(safeActiveIndex);
  }
  pushSpacer("spacer-bottom", items.length);
  return <tbody ref={bodyRef} data-count={items.length}>{rows}</tbody>;
}

const DriveFileRow = memo(function DriveFileRow({
  item, index, isActive, restored, service, isSearching, onGoUp, onAskAssistant,
  scheduleRowPrefetch, cancelRowPrefetch, focusRow, setActiveIndex,
}: DriveRowActions & { item: DriveItem; index: number; isActive: boolean; restored: boolean }) {
  const shortcuts = useShortcuts();
  const { t } = useDokodI18n();
  const [hasOpenedContext, setHasOpenedContext] = useState(false);
  const restoreParentOnly =
    item.state === "trashed" &&
    service.actionsFor(item).length === 0;
  const openItem = (fromNameButton: boolean) => {
    if (fromNameButton) playUiSound("tick");
    service.openFile(item);
  };
  const nameCaption = restoreParentOnly
    ? t("drive.list.menu.restoreParentFirst")
    : (isSearching && itemLocation(item, t("drive.page.myFiles"))) || "";
  // Only narrow layouts show this one: the wide table has its own type and size columns.
  const narrowCaption =
    item.kind === "folder"
      ? t("drive.list.types.folder")
      : item.contentSourceType === "link"
        ? t("drive.list.types.link")
        : formatFileSize(item.size);
  return (
    <ContextMenu onOpenChange={open => {
      if (!open) return;
      setActiveIndex(index);
      setHasOpenedContext(true);
    }}>
      <ContextMenuTrigger asChild disabled={restoreParentOnly}>
        <tr
          data-index={index}
          aria-rowindex={index + 2}
          className="drive-row"
          data-restored={restored || undefined}
          tabIndex={isActive ? 0 : -1}
          aria-label={item.name}
          aria-describedby={"drive-meta-" + item.id}
          onPointerEnter={() => scheduleRowPrefetch(item)}
          onPointerLeave={cancelRowPrefetch}
          onPointerDown={(event) => {
            if (event.pointerType === "mouse" && event.button !== 0) return;
            const target = event.target;
            const targetElement =
              target instanceof Element
                ? target
                : target instanceof Node
                  ? target.parentElement
                  : null;
            if (targetElement?.closest("[data-drive-row-action='true']")) {
              return;
            }
            cancelRowPrefetch();
            if (item.kind === "folder") {
              service.prefetchFolder?.(item);
            } else {
              if (
                item.contentSourceType === "resource" &&
                item.state !== "trashed" &&
                !isPreviewImageResource(item.name, item.contentType)
              ) {
                preloadDriveDocumentViewer();
              }
              service.prefetchFilePreview?.(item, { priority: "high" });
            }
          }}
          onFocus={() => {
            setActiveIndex(index);
            if (item.kind === "folder") {
              service.prefetchFolder?.(item);
            } else {
              if (
                item.contentSourceType === "resource" &&
                item.state !== "trashed" &&
                !isPreviewImageResource(item.name, item.contentType)
              ) {
                preloadDriveDocumentViewer();
              }
              service.prefetchFilePreview?.(item, { priority: "intent" });
            }
          }}
          onClick={(event) => {
            const target = event.target;
            if (
              !(target instanceof Node) ||
              !event.currentTarget.contains(target)
            ) {
              return;
            }
            const targetElement =
              target instanceof Element
                ? target
                : target.parentElement;
            if (
              targetElement?.closest(
                "button, a, [data-drive-row-action='true']",
              )
            ) {
              return;
            }
            setActiveIndex(index);
            service.openFile(item);
          }}
          onKeyDown={(event) => {
            const target = event.target;
            if (
              event.defaultPrevented ||
              isImeKeyboardEvent(event) ||
              !(target instanceof Node) ||
              !event.currentTarget.contains(target)
            ) {
              return;
            }
            const targetElement =
              target instanceof Element
                ? target
                : target.parentElement;
            const inRowAction = Boolean(
              targetElement?.closest(
                "[data-drive-row-action='true']",
              ),
            );
            const action = shortcuts.action(event);
            if (event.target === event.currentTarget && (action === "trashFile" || action === "trashFileAlt")) {
              if (service.actionsFor(item).includes("trash")) {
                event.preventDefault();
                if (!event.repeat) service.trash(item);
              }
              return;
            }
            if (action === "renameFile" && service.actionsFor(item).includes("rename")) {
              event.preventDefault();
              service.beginAction("rename", item);
              return;
            }
            if (event.metaKey || event.ctrlKey || event.altKey) {
              return;
            }
            if (event.key === "ArrowDown") {
              event.preventDefault();
              focusRow(index + 1);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              focusRow(index - 1);
            } else if (event.key === "Home") {
              event.preventDefault();
              focusRow(0);
            } else if (event.key === "End") {
              event.preventDefault();
              focusRow(Infinity);
            } else if (
              (event.key === "Enter" && !inRowAction) ||
              event.key === " "
            ) {
              event.preventDefault();
              if (
                event.key === "Enter" ||
                target === event.currentTarget ||
                item.kind === "file"
              ) {
                openItem(
                  Boolean(targetElement?.closest("button.drive-file-name")),
                );
              }
            } else if (event.key === "Backspace" && onGoUp) {
              event.preventDefault();
              onGoUp();
            }
          }}
        >
          <td>
            <button
              type="button"
              className="drive-file-name cursor-pointer rounded-[var(--radius-control)] border-0 bg-transparent focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--border-focus)]"
              aria-label={item.name}
              aria-describedby={"drive-meta-" + item.id}
              onClick={() => openItem(true)}
            >
              <DriveItemIcon item={item} />
              <span className="drive-file-copy">
                <OverflowTooltip
                  label={
                    isSearching && item.path ? item.path : item.name
                  }
                  alwaysShow={Boolean(isSearching && item.path && item.path !== item.name && item.path !== `/${item.name}`)}
                  side="top"
                  align="start"
                >
                  <span className="drive-file-title">
                    {item.name}
                  </span>
                </OverflowTooltip>
                <span
                  className="drive-file-meta"
                  id={"drive-meta-" + item.id}
                  data-narrow-only={nameCaption ? undefined : "true"}
                >
                  <span className="drive-file-meta-primary">
                    {nameCaption || narrowCaption}
                  </span>
                  <span className="drive-mobile-date">
                    {dateLabel(item.modifiedAt)}
                  </span>
                </span>
              </span>
            </button>
          </td>
          <td className="drive-file-type">
            {item.kind === "folder"
              ? t("drive.list.types.folder")
              : item.contentSourceType === "link"
                ? t("drive.list.types.link")
                : item.contentType === "application/pdf"
                  ? t("drive.list.types.pdf")
                  : item.contentType.startsWith("image/")
                    ? t("drive.list.types.image")
                    : item.contentType.includes("markdown")
                      ? t("drive.list.types.markdown")
                      : t("drive.list.types.file")}
          </td>
          <td className="drive-date">
            {dateLabel(item.modifiedAt)}
          </td>
          <td className="drive-file-size">{item.kind === "folder" || item.contentSourceType === "link" ? "—" : formatFileSize(item.size)}</td>
          <td className="drive-date drive-created-date">
            {dateLabel(item.createdAt)}
          </td>
          <td data-drive-row-action="true">
            {restoreParentOnly ? null : (
              <ItemMenu
                onOpen={() => setActiveIndex(index)}
                service={service}
                item={item}
                onAskAssistant={onAskAssistant}
              />
            )}
          </td>
        </tr>
      </ContextMenuTrigger>
      {hasOpenedContext && (
        <ContextMenuContent
          onCloseAutoFocus={(event) => {
            if (service.store.dialog) event.preventDefault();
          }}
        >
          <ItemMenuEntries
            kind="context"
            service={service}
            item={item}
            onAskAssistant={onAskAssistant}
          />
        </ContextMenuContent>
      )}
    </ContextMenu>
  );
});

function SortHeader({
  service,
  field,
  label,
}: {
  service: IDriveService;
  field: DriveSort["order"];
  label: string;
}) {
  const { t } = useDokodI18n();
  const state = usePaneSnapshot(service.store),
    active = state.sort.order === field;
  if (!state.canSort) return <span>{label}</span>;
  const Icon =
    active && state.sort.direction === "asc" ? ChevronUpIcon : ChevronDownIcon;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="chrome"
          size="sm"
          className="drive-sort"
          data-active={active}
          aria-label={t("drive.list.sort.sortByAria", { label })}
        >
          {label}
          <Icon size={13} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuRadioGroup
          value={active ? state.sort.direction : ""}
          onValueChange={(direction) => {
            if (direction === "asc" || direction === "desc")
              service.setSort(field, direction);
          }}
        >
          <DropdownMenuRadioItem value="asc">
            {field === "name"
              ? t("drive.list.sort.nameAsc")
              : t("drive.list.sort.timeAsc")}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="desc">
            {field === "name"
              ? t("drive.list.sort.nameDesc")
              : t("drive.list.sort.timeDesc")}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MobileSort({ service }: { service: IDriveService }) {
  const { t } = useDokodI18n();
  const state = usePaneSnapshot(service.store);
  if (!state.canSort) return null;
  return (
    <span className="drive-mobile-sort">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="chrome" size="sm" aria-label={t("drive.list.sort.mobileAria")}>
            <SlidersLinedIcon size={14} />
            {t("drive.list.sort.mobileLabel")}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuRadioGroup
            value={state.sort.order + ":" + state.sort.direction}
            onValueChange={(value) => {
              const [field, direction] = value.split(":");
              if (
                (field === "name" ||
                  field === "modified_at" ||
                  field === "created_at") &&
                (direction === "asc" || direction === "desc")
              )
                service.setSort(field, direction);
            }}
          >
            {columns
              .filter(
                ([field]) =>
                  field === "name" ||
                  field === "modified_at" ||
                  field === "created_at",
              )
              .flatMap(([field, labelKey]) => {
              const label = t(labelKey);
              return [
                <DropdownMenuRadioItem key={field + "asc"} value={field + ":asc"}>
                  {field === "name"
                    ? t("drive.list.sort.mobileNameAsc", { label })
                    : t("drive.list.sort.mobileTimeAsc", { label })}
                </DropdownMenuRadioItem>,
                <DropdownMenuRadioItem
                  key={field + "desc"}
                  value={field + ":desc"}
                >
                  {field === "name"
                    ? t("drive.list.sort.mobileNameDesc", { label })
                    : t("drive.list.sort.mobileTimeDesc", { label })}
                </DropdownMenuRadioItem>,
              ];
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

function ItemMenuEntries({
  kind,
  service,
  item,
  onAskAssistant,
}: {
  kind: "dropdown" | "context";
  service: IDriveService;
  item: DriveItem;
  onAskAssistant?(item: DriveItem): void;
}) {
  const { t } = useDokodI18n();
  const state = usePaneSnapshot(service.store);
  const act = (action: DialogAction) => service.beginAction(action, item);
  const actions = service.actionsFor(item);
  const isDownloading = Boolean(state.downloadingIds[item.id]);
  const renderItem = (props: {
    children: ReactNode;
    onSelect?: () => void;
    variant?: "default" | "destructive";
    disabled?: boolean;
  }) =>
    kind === "context" ? (
      <ContextMenuItem
        variant={props.variant}
        disabled={props.disabled}
        onSelect={props.onSelect}
      >
        {props.children}
      </ContextMenuItem>
    ) : (
      <DropdownMenuItem
        variant={props.variant}
        disabled={props.disabled}
        onSelect={props.onSelect}
      >
        {props.children}
      </DropdownMenuItem>
    );
  const renderSeparator = () =>
    kind === "context" ? <ContextMenuSeparator /> : <DropdownMenuSeparator />;

  return (
    <>
      {item.state === "active" && onAskAssistant && (
        <>
          {renderItem({
            onSelect: () => onAskAssistant(item),
            children: (
              <>
                <AssistantMonochromeIcon size={16} />
                {t("drive.list.menu.askAssistant")}
              </>
            ),
          })}
          {renderSeparator()}
        </>
      )}
      {actions.includes("open-link") &&
        renderItem({
          onSelect: () => service.openFile(item),
          children: (
            <>
              <OpenLinkLinedIcon size={16} />
              {t("drive.list.menu.openInNewTab")}
            </>
          ),
        })}
      {actions.includes("edit-link") &&
        renderItem({
          onSelect: () => act("edit-link"),
          children: (
            <>
              <EditIcon size={16} />
              {t("drive.list.menu.editLink")}
            </>
          ),
        })}
      {actions.includes("download") &&
        renderItem({
          disabled: isDownloading,
          onSelect: () => service.download(item),
          children: (
            <>
              <DownloadIcon size={16} />
              {t("drive.list.menu.download")}
            </>
          ),
        })}
      {actions.includes("rename") && (
        <>
          {renderItem({
            onSelect: () => act("rename"),
            children: (
              <>
                <EditIcon size={16} />
                {t("drive.list.menu.rename")}
              </>
            ),
          })}
          {renderItem({
            onSelect: () => act("move"),
            children: (
              <>
                <FolderInputLinedIcon size={16} />
                {t("drive.list.menu.moveTo")}
              </>
            ),
          })}
          {actions.includes("copy") &&
            renderItem({
              onSelect: () => act("copy"),
              children: (
                <>
                  <CopyIcon size={16} />
                  {t("drive.list.menu.copyTo")}
                </>
              ),
            })}
          {renderSeparator()}
          {renderItem({
            variant: "destructive",
            onSelect: () => service.trash(item),
            children: (
              <>
                <DeleteIcon size={16} />
                {t("drive.list.menu.moveToTrash")}
              </>
            ),
          })}
        </>
      )}
      {actions.includes("restore") && (
        <>
          {renderItem({
            onSelect: () => service.restore(item),
            children: (
              <>
                <UndoIcon size={16} />
                {t("drive.list.menu.restore")}
              </>
            ),
          })}
          {renderSeparator()}
          {renderItem({
            variant: "destructive",
            onSelect: () => act("delete"),
            children: (
              <>
                <DeleteIcon size={16} />
                {t("drive.list.menu.deletePermanently")}
              </>
            ),
          })}
        </>
      )}
      {item.state === "trashed" &&
        !actions.includes("restore") &&
        renderItem({
          disabled: true,
          children: (
            <>
              <WarningLinedIcon size={16} />
              {t("drive.list.menu.restoreParentFirst")}
            </>
          ),
        })}
    </>
  );
}

function ItemMenu({
  onOpen,
  service,
  item,
  onAskAssistant,
}: {
  onOpen(): void;
  service: IDriveService;
  item: DriveItem;
  onAskAssistant?(item: DriveItem): void;
}) {
  const { t } = useDokodI18n();
  const [hasOpened, setHasOpened] = useState(false);
  return (
    <DropdownMenu onOpenChange={open => {
      if (!open) return;
      onOpen();
      setHasOpened(true);
    }}>
      <QuickTooltip label={t("drive.list.menu.itemActionsAria", { name: item.name })}>
        <DropdownMenuTrigger asChild>
          <Button
            variant="chrome"
            size="icon-sm"
            className="drive-row-menu"
            aria-label={t("drive.list.menu.itemActionsAria", { name: item.name })}
          >
            <MoreHorizontalIcon size={16} />
          </Button>
        </DropdownMenuTrigger>
      </QuickTooltip>
      {hasOpened && (
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            if (service.store.dialog) event.preventDefault();
          }}
        >
          <ItemMenuEntries
            kind="dropdown"
            service={service}
            item={item}
            onAskAssistant={onAskAssistant}
          />
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  );
}
