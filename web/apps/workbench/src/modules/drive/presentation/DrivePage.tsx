import { Suspense, useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { useService } from "@dokod/infra/di";
import "./driveDirectory.css";
import { Button } from "@dokod/ui-system/components/button";
import { RollingText } from "@dokod/ui-system/components/rolling-number";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { PageHeader } from "@dokod/ui-system/components/page-header";
import { SearchInput } from "@dokod/ui-system/components/search-input";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { Skeleton } from "@dokod/ui-system/components/skeleton";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { toast } from "@dokod/ui-system/components/sonner";
import { AddIcon, DeleteIcon, FolderIcon, LinkIcon, UploadIcon } from "@dokod/ui-system/icons";
import { ArrowLeftIcon } from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import {
  formatDocumentTitle,
  formatEntityDocumentTitle,
  useSurfaceDocumentTitle,
} from "../../../host/documentTitle";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { useDelayedLoading } from "../../../shared/useDelayedLoading";
import { useSurfaceBootReady } from "../../../shared/useSurfaceBootReady";
import { usePaneSnapshot, usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import {
  AssetsNavigationIcon,
  FolderSolidIcon,
  TrashSolidIcon,
} from "../../../shared/WorkbenchSurfaceIcons";
import { IDriveService, IDriveUploads, type DriveItem } from "../contract";
import { readDriveDrop } from "../infrastructure/web/drive-drop";
import { DriveDropTarget } from "./DriveDropTarget";
import { DriveFileList } from "./DriveFileList";
import { preloadableLazy } from "../../../shared/preloadableLazy";
import { OverlayErrorBoundary } from "../../../shared/SurfaceErrorBoundary";
import { DriveActionDialog } from "./DriveActionDialog";

const drivePreview = preloadableLazy(() =>
  import("./DrivePreview").then(({ DrivePreview }) => ({ default: DrivePreview })),
  "drivePreview",
);
const LazyDrivePreview = drivePreview.Component;

const trashUndoMs = 7500;

function preventOutsideFileDrop(event: DragEvent<HTMLDivElement>) {
  if (event.defaultPrevented || !event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = "none";
}

export function DrivePage({
  onAskAssistant,
  onAddAnnotatedImage,
}: {
  onAskAssistant?(item: DriveItem): void;
  onAddAnnotatedImage?(file: File): boolean | Promise<boolean>;
} = {}) {
  const { t } = useDokodI18n();
  const paneVisible = usePaneVisibility();
  const service = useService(IDriveService),
    uploads = useService(IDriveUploads);
  const state = usePaneSnapshot(service.store),
    input = useRef<HTMLInputElement>(null),
    searchInputRef = useRef<HTMLInputElement>(null),
    collectionRef = useRef<HTMLDivElement>(null);
  const [previewMounted, setPreviewMounted] = useState(() => Boolean(service.store.preview));
  if (state.preview && !previewMounted) {
    setPreviewMounted(true);
  }
  const dismissPreview = useCallback(() => {
    service.closePreview();
  }, [service]);
  const isSearching = state.searchActive;
  const page = isSearching ? state.search : state.directory;
  useSurfaceBootReady(!page.loading || page.loaded || Boolean(page.error), Boolean(page.error) && !page.loaded);
  const showEmptyState =
    !isSearching && page.loaded && !page.error && page.items.length === 0;
  const showCaptionSkeleton = useDelayedLoading(page.loading, 120);
  const showSearchRefreshingSpinner = useDelayedLoading(isSearching && page.refreshing, 150);
  const showPreparingDrop = useDelayedLoading(state.preparingDrop, 150);
  const showSearch = state.mode === "files";
  const folderName = state.breadcrumbs.at(-1)?.name;
  const activeBreadcrumb = state.breadcrumbs.at(-1);
  const activeFolderName =
    state.folderId !== "root" && activeBreadcrumb?.id === state.folderId
      ? activeBreadcrumb.name
      : "";
  useSurfaceDocumentTitle(
    state.preview?.item.name
      ? formatEntityDocumentTitle(
          state.preview.item.name,
          t("agent.navigation.labels.assets"),
        )
      : activeFolderName
        ? state.mode === "trash"
          ? formatDocumentTitle([
              activeFolderName,
              t("common.documentTitle.driveTrash"),
              t("agent.navigation.labels.assets"),
            ])
          : formatEntityDocumentTitle(
              activeFolderName,
              t("agent.navigation.labels.assets"),
            )
        : null,
  );
  const title =
    state.mode === "trash" && state.folderId === "root"
      ? t("drive.page.trash")
      : (folderName ?? t("drive.page.myFiles"));
  const readonly = state.mode === "trash";
  const inSubfolder = state.folderId !== "root" || state.breadcrumbs.length > 0;
  const parentFolderId =
    state.breadcrumbs.length >= 2
      ? state.breadcrumbs[state.breadcrumbs.length - 2]!.id
      : "root";
  const goUp = useCallback(() => service.openFolder(parentFolderId, readonly), [service, parentFolderId, readonly]);
  const collapsedCrumbs =
    state.breadcrumbs.length > 3 ? state.breadcrumbs.slice(0, -2) : [];
  const visibleCrumbs =
    collapsedCrumbs.length > 0
      ? state.breadcrumbs.slice(-2)
      : state.breadcrumbs;
  const collapsedPathLabel = collapsedCrumbs.map((c) => c.name).join(" / ");
  const chooseFiles = () => input.current?.click();
  const notice = state.notice;
  useEffect(() => {
    if (paneVisible) {
      void drivePreview.preload().catch(() => undefined);
      return;
    }
    if (service.store.preview) service.closePreview();
    if (service.store.dialog && !service.store.dialog.busy) service.closeDialog();
  }, [paneVisible, service]);
  useEffect(() => {
    if (!paneVisible) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isImeKeyboardEvent(event)) return;
      if (state.dialog || state.preview) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          target.closest(
            "[role='menu'], [role='dialog'], [role='listbox'], [data-radix-popper-content-wrapper]",
          ))
      ) {
        return;
      }
      if (event.key === "Escape" && !event.metaKey && !event.ctrlKey && !event.altKey && isSearching) {
        event.preventDefault();
        service.clearSearch();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isSearching, paneVisible, service, state.dialog, state.preview]);
  useEffect(() => {
    if (!notice) return;
    const pending = service.takeNotice();
    if (pending) toast[pending.kind](pending.message);
  }, [notice, service]);
  const trashUndo = paneVisible ? state.trashUndo : null;
  const trashUndoId = trashUndo?.id;
  useEffect(() => {
    if (!trashUndo) return;
    const { id, name, count } = trashUndo;
    const end = () => service.dismissTrashUndo(id);
    toast.success(
      count > 1 ? t("drive.undo.trashedMany", { count }) : t("drive.undo.trashed", { name }),
      {
        id: `drive-trash-${id}`,
        duration: trashUndoMs,
        action: {
          label: t("common.actions.undo"),
          onClick: () => void service.undoTrash(),
        },
        onAutoClose: end,
        onDismiss: end,
      },
    );
  }, [service, t, trashUndo]);
  useEffect(() => {
    if (trashUndoId === undefined) return;
    return () => void toast.dismiss(`drive-trash-${trashUndoId}`);
  }, [trashUndoId]);
  const addTrigger = !readonly ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button disabled={!state.canAdd}>
          <AddIcon size={14} />
          {t("drive.page.quickAdd")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        onCloseAutoFocus={(event) => {
          if (service.store.dialog) event.preventDefault();
        }}
      >
        <DropdownMenuItem onSelect={chooseFiles}>
          <UploadIcon size={16} className="text-[var(--text-secondary)]" />
          {t("drive.page.uploadFiles")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => service.beginAction("create-link")}>
          <LinkIcon size={16} className="text-[var(--text-secondary)]" />
          {t("drive.page.addLink")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => service.beginAction("create")}>
          <FolderIcon size={16} className="text-[var(--text-secondary)]" />
          {t("drive.page.newFolder")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : undefined;

  const viewTabs = (
    <SegmentBar<"files" | "trash">
      ariaLabel={t("drive.page.viewAria")}
      width="auto"
      value={state.mode}
      segments={[
        {
          value: "files",
          onPointerEnter: () => service.prefetchRoot(false),
          onFocus: () => service.prefetchRoot(false),
          icon: <FolderIcon size={14} />,
          activeIcon: <FolderSolidIcon size={14} />,
          label: t("drive.page.myFiles"),
        },
        {
          value: "trash",
          onPointerEnter: () => service.prefetchRoot(true),
          onFocus: () => service.prefetchRoot(true),
          icon: <DeleteIcon size={14} />,
          activeIcon: <TrashSolidIcon size={14} />,
          label: t("drive.page.trash"),
        },
      ]}
      onValueChange={(next) => service.openFolder("root", next === "trash")}
    />
  );

  return (
    <div
      className="drive-page dokod-page-surface dokod-surface-drive"
      onDragOver={preventOutsideFileDrop}
      onDrop={preventOutsideFileDrop}
    >
      <div className="drive-workspace">
        <DriveDropTarget
          enabled={state.canAdd && !state.preparingDrop}
          folderName={
            state.folderId === "root"
              ? title
              : (folderName ?? t("drive.page.currentFolder"))
          }
          onDrop={(transfer) => {
            void service.uploadDrop((signal) => readDriveDrop(transfer, signal));
          }}
        >
          <div ref={collectionRef} className="drive-collection">
            <PageHeader
              variant="editorial"
              icon={<AssetsNavigationIcon size={18} filled />}
              title={t("drive.page.title")}
              subtitle={t("drive.page.subtitle")}
              controls={viewTabs}
            />
            <div className="drive-collection-bar">
              <div className="drive-path-bar">
                {inSubfolder && !isSearching && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="drive-back-button"
                      onClick={goUp}
                    >
                      <ArrowLeftIcon size={14} aria-hidden />
                      {t("drive.page.goUp")}
                    </Button>
                    <span className="drive-path-divider" aria-hidden="true" />
                  </>
                )}
                <nav
                  className="drive-breadcrumb"
                  data-root={!state.breadcrumbs.length || undefined}
                  aria-label={t("drive.page.breadcrumbAria")}
                >
                  <Button
                    variant="chrome"
                    size="sm"
                    className="drive-breadcrumb-root"
                    data-current={
                      !isSearching && !state.breadcrumbs.length
                        ? "true"
                        : undefined
                    }
                    aria-current={
                      !isSearching && !state.breadcrumbs.length
                        ? "page"
                        : undefined
                    }
                    onClick={() => service.openFolder("root", readonly)}
                  >
                    {readonly ? t("drive.page.trash") : t("drive.page.myFiles")}
                  </Button>
                  {collapsedCrumbs.length > 0 && (
                    <span className="drive-crumb drive-crumb-collapsed">
                      <span className="drive-crumb-separator" aria-hidden="true">
                        /
                      </span>
                      <DropdownMenu>
                        <QuickTooltip
                          label={
                            <span className="drive-tooltip-text">
                              {collapsedPathLabel}
                            </span>
                          }
                        >
                          <DropdownMenuTrigger asChild>
                            <Button
                              type="button"
                              variant="chrome"
                              size="sm"
                              className="drive-crumb-ellipsis"
                              aria-label={collapsedPathLabel}
                            >
                              …
                            </Button>
                          </DropdownMenuTrigger>
                        </QuickTooltip>
                        <DropdownMenuContent
                          align="start"
                          className="drive-crumb-menu"
                        >
                          {collapsedCrumbs.map((crumb) => (
                            <DropdownMenuItem
                              key={crumb.id}
                              onSelect={() => service.openFolder(crumb.id, readonly)}
                            >
                              <FolderIcon
                                size={14}
                                className="shrink-0 text-[var(--text-secondary)]"
                              />
                              <span className="drive-crumb-menu-label">
                                {crumb.name}
                              </span>
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </span>
                  )}
                  {visibleCrumbs.map((crumb, index) => {
                    const isLast = index === visibleCrumbs.length - 1;
                    const isCurrent = isLast && !isSearching;
                    const tooltipLabel = (
                      <span className="drive-tooltip-text">{crumb.name}</span>
                    );
                    return (
                      <span
                        className="drive-crumb"
                        data-last={isLast ? "true" : undefined}
                        key={crumb.id}
                      >
                        <span className="drive-crumb-separator" aria-hidden="true">
                          /
                        </span>
                        {isCurrent ? (
                          <OverflowTooltip label={tooltipLabel}>
                            <span
                              className="drive-current-crumb"
                              aria-current="page"
                            >
                              {crumb.name}
                            </span>
                          </OverflowTooltip>
                        ) : (
                          <OverflowTooltip
                            label={tooltipLabel}
                            targetSelector=".drive-crumb-label"
                          >
                            <Button
                              variant="chrome"
                              size="sm"
                              className="drive-crumb-button"
                              onClick={() =>
                                isLast
                                  ? service.clearSearch()
                                  : service.openFolder(crumb.id, readonly)
                              }
                            >
                              <span className="drive-crumb-label">
                                {crumb.name}
                              </span>
                            </Button>
                          </OverflowTooltip>
                        )}
                      </span>
                    );
                  })}
                </nav>
              </div>
              <div className="drive-collection-bar-right">
                <div className="drive-heading-caption" aria-live="polite">
                  {page.loading ? (
                    showCaptionSkeleton ? (
                      <Skeleton className="drive-heading-caption-skeleton" />
                    ) : null
                  ) : page.loaded ? (
                    <span className="inline-flex items-center gap-1.5">
                      {showSearchRefreshingSpinner ? (
                        <Spinner size={12} aria-hidden="true" />
                      ) : null}
                      <span>
                        <RollingText
                          identityKey={
                            isSearching
                              ? `${state.mode}:${state.folderId}:search:${state.loadedSearchQuery}`
                              : `${state.mode}:${state.folderId}:dir`
                          }
                          text={
                            page.nextCursor
                              ? t("drive.page.loadedCount", { count: page.items.length })
                              : t("drive.page.totalCount", { count: page.items.length })
                          }
                        />
                      </span>
                    </span>
                  ) : page.error ? (
                    t("drive.page.listUnavailable")
                  ) : null}
                </div>
                {showSearch ? (
                  <SearchInput
                    ref={searchInputRef}
                    maxLength={255}
                    containerClassName="drive-search-input"
                    value={state.searchQuery}
                    onValueChange={(value) => service.setSearchQuery(value)}
                    onKeyDown={(event) => {
                      if (isImeKeyboardEvent(event)) return;
                      if (event.key === "Enter") {
                        event.preventDefault();
                        service.flushSearch();
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        if (state.searchQuery || service.store.searchQuery)
                          service.clearSearch();
                        else event.currentTarget.blur();
                        return;
                      }
                      if (event.key === "ArrowDown") {
                        const firstRow =
                          collectionRef.current?.querySelector<HTMLElement>(
                            "tr.drive-row",
                          );
                        if (firstRow) {
                          event.preventDefault();
                          firstRow.focus();
                        }
                        return;
                      }
                    }}
                    placeholder={t("common.chat.tool.fileSearch")}
                    aria-label={t("common.chat.tool.fileSearch")}
                    clearLabel={t("common.commandPalette.clearAriaLabel")}
                  />
                ) : null}
                {addTrigger}
              </div>
            </div>
            <input
              ref={input}
              type="file"
              multiple
              hidden
              aria-label={t("drive.page.selectFilesAria")}
              onChange={(event) => {
                uploads.enqueue(
                  Array.from(event.currentTarget.files ?? []),
                  state.folderId,
                );
                event.currentTarget.value = "";
              }}
            />
            {showPreparingDrop && (
              <div className="drive-notice drive-drop-progress flex items-center gap-2 type-small text-[var(--text-secondary)]" role="status">
                <Spinner size={14} aria-hidden="true" />
                <span>{t("drive.page.preparingDrop")}</span>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => service.cancelPreparingDrop()}
                >
                  {t("common.actions.cancel")}
                </Button>
              </div>
            )}
            {state.dropError && (
              <WorkbenchError layout="compact" className="mb-3" message={state.dropError} />
            )}
            <DriveFileList
              service={service}
              onGoUp={inSubfolder && !isSearching ? goUp : undefined}
              showEmptyState={showEmptyState}
              onAskAssistant={onAskAssistant}
              onUploadFiles={chooseFiles}
              onClearSearch={() => {
                service.clearSearch();
                searchInputRef.current?.focus({ preventScroll: true });
              }}
            />
          </div>
        </DriveDropTarget>
      </div>
      <DriveActionDialog service={service} />
      {previewMounted || state.preview ? (
        <OverlayErrorBoundary
          open={Boolean(state.preview)}
          resetKey={state.preview?.item.id}
          onDismiss={dismissPreview}
        >
          <Suspense fallback={null}>
            <LazyDrivePreview
              service={service}
              onAskAssistant={onAskAssistant}
              onAddAnnotatedImage={onAddAnnotatedImage}
            />
          </Suspense>
        </OverlayErrorBoundary>
      ) : null}
    </div>
  );
}
