import { HOVER_OPEN_DELAY_MS, HOVER_OPEN_STYLE } from "@dokod/ui-system/hover-timing";
import { useDriveSave } from "../../drive/presentation";
import "./runDeliverables.css";
import { useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from "react";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import {
  resolvePendingArtifactStatusPresentation,
  type PendingArtifactStatus,
} from "../../../shared/chat/inlineHtml/inlineHtmlPlaceholderState";
import { SlashWrapText } from "../../../shared/chat/SlashWrapText";
import { isMouseTravel, watchScrollAround } from "../../../shared/hoverScroll";
import { errorMessage } from "../../../shared/errors";
import {
  prefetchFileContent,
  resourceContentCacheKey,
} from "../../../shared/fileContentPreloadCache";
import {
  loadFileViewerCatalogRuntime,
  warmFileViewerForResource,
} from "../../../shared/fileViewerCatalog";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { formatFileSize } from "../../../shared/formatFileSize";
import { useService } from "@dokod/infra/di";
import { useSnapshot } from "valtio";
import { useTextOverflow } from "@dokod/ui-system/components/mention-pill";
import { toast } from "@dokod/ui-system/components/sonner";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@dokod/ui-system/components/popover";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { CopyStateIcon } from "@dokod/ui-system/components/copy-feedback";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { bootstrapArtifactIconUrls } from "@dokod/ui-system/icons/icon-assets";
import {
  ArrowRightIcon,
  AtLinedIcon,
  CheckIcon,
  ChevronUpIcon,
  CloudLinedIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  FolderIcon,
  MoreHorizontalIcon,
  PanelIcon,
  RetryLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import {
  IDriveItemSummaryCatalog,
  IDriveItemViewer,
  isPreviewImageResource,
  resolveDriveFileIconKey,
  type DriveFileIconKey,
  type DriveItem,
  type DriveItemSummaryEntry,
  type DriveViewerEntry,
} from "../../drive/contract";
import { preloadDriveItemViewerDialog } from "../../drive/presentation";
import { preloadAttachmentPreviewPanel } from "../../web-preview/presentation";
import type { HistoricalAttachmentService } from "../contract";
import type { RunDeliverable } from "../domain/runDeliverables";

function warmAttachmentOpenIntent(
  attachments: HistoricalAttachmentService,
  artifactId: string,
  fileName: string,
  mimeType?: string,
  sizeBytes?: string,
  includeLightbox = false,
  priority: "high" | "intent" = "intent",
): void {
  preloadAttachmentPreviewPanel();
  if (includeLightbox) {
    preloadDriveItemViewerDialog({
      includeDocumentViewer: !isPreviewImageResource(fileName, mimeType),
    });
  }
  warmFileViewerForResource(fileName, mimeType);
  const prefetchCached = () => {
    const resolved = attachments.peekContent(artifactId);
    if (!resolved) return;
    warmFileViewerForResource(resolved.fileName || fileName, resolved.mimeType || mimeType);
    void prefetchFileContent({
      url: resolved.url,
      cacheKey:
        resourceContentCacheKey(resolved.resourceId) ?? `attachment:${artifactId}`,
      fileName: resolved.fileName || fileName,
      mimeType: resolved.mimeType || mimeType,
      sizeBytes: resolved.sizeBytes || sizeBytes,
      priority,
    });
  };
  if (attachments.peekContent(artifactId)) {
    prefetchCached();
    return;
  }
  void attachments.prepare(artifactId).then(prefetchCached).catch(() => {});
}

function driveSubtitle(
  entry: DriveItemSummaryEntry | undefined,
  t: DokodTranslateFn,
): {
  meta: string;
  unavailable: boolean;
} {
  if (!entry || entry.status === "loading") {
    return { meta: t("agent.deliverables.drive"), unavailable: false };
  }
  if (entry.status === "not-found") {
    return { meta: t("agent.deliverables.unavailable"), unavailable: true };
  }
  const item = entry.item;
  if (!item) {
    return { meta: t("agent.deliverables.drive"), unavailable: false };
  }
  const trashed = item.state === "trashed";
  if (item.kind === "folder") {
    return {
      meta: trashed ? t("agent.deliverables.trashFolder") : t("agent.deliverables.driveFolder"),
      unavailable: false,
    };
  }
  if (item.contentSourceType === "link") {
    return {
      meta: trashed ? t("agent.deliverables.trashLink") : t("agent.deliverables.driveLink"),
      unavailable: false,
    };
  }
  const size = formatFileSize(item.size);
  const scope = trashed ? t("agent.deliverables.trash") : t("agent.deliverables.drive");
  return {
    meta: size ? `${size}, ${scope}` : scope,
    unavailable: false,
  };
}

function CardIcon({
  name,
  mimeType,
  driveItem,
}: {
  name: string;
  mimeType?: string;
  driveItem?: DriveItem | null;
}) {
  if (driveItem?.kind === "folder") {
    return (
      <span className="dokod-deliverable-card__icon dokod-deliverable-card__icon--folder" aria-hidden>
        <FolderIcon size={20} />
      </span>
    );
  }
  const iconKey: DriveFileIconKey =
    driveItem?.kind === "file" && driveItem.contentSourceType === "link"
      ? "link"
      : resolveDriveFileIconKey(name, mimeType);
  return (
    <span className="dokod-deliverable-card__icon" aria-hidden>
      <img
        alt=""
        draggable={false}
        src={bootstrapArtifactIconUrls[iconKey]}
        className="size-[22px] object-contain"
      />
    </span>
  );
}

/** Deliverables rendered inline inside ChatMarkdown (no duplicate card below the message). */
export function isInlineRunDeliverable(deliverable: RunDeliverable): boolean {
  return deliverable.kind === "web-preview" || deliverable.kind === "artifact";
}

function formatArtifactMeta(size: string | null | undefined, savedLabel: string): string {
  return [size, savedLabel].filter(Boolean).join(", ");
}

function useArtifactSave(artifactId: string, attachments: HistoricalAttachmentService) {
  const save = useDriveSave({ kind: "attachment", id: artifactId });
  const attachmentState = useSnapshot(attachments.store);
  return { ...save, stored: attachmentState.items[artifactId] };
}

function ArtifactSaveAction({
  artifactId,
  attachments,
  variant = "label",
}: {
  artifactId: string;
  name: string;
  mimeType?: string;
  attachments: HistoricalAttachmentService;
  variant?: "label" | "icon" | "icon-label";
}) {
  const { t } = useDokodI18n();
  const { savedItem, saving, activate, visible } = useArtifactSave(artifactId, attachments);
  if (!visible) return null;
  const tooltipLabel = savedItem
    ? t("agent.deliverables.viewSavedInDrive")
    : saving
      ? t("agent.deliverables.saving")
      : t("agent.deliverables.saveToDriveTitle");
  return (
    <QuickTooltip label={variant === "icon-label" ? null : tooltipLabel}>
      <button
        type="button"
        className={
          variant === "icon"
            ? "dokod-deliverable-card__action dokod-deliverable-card__action--icon"
            : "dokod-deliverable-card__action"
        }
        data-saved={savedItem ? "true" : undefined}
        aria-busy={saving || undefined}
        aria-label={tooltipLabel}
        disabled={saving}
        onClick={activate}
      >
        {variant !== "label" || savedItem ? (
          saving ? (
            <Spinner size={12} aria-hidden />
          ) : savedItem ? (
            <CheckIcon size={13} aria-hidden />
          ) : (
            <CloudLinedIcon size={13} aria-hidden />
          )
        ) : null}
        {variant !== "icon" ? (
          <span>
            {savedItem
              ? t("agent.deliverables.savedToDrive")
              : saving
                ? t("agent.deliverables.saving")
                : t("agent.deliverables.saveToDrive")}
          </span>
        ) : null}
      </button>
    </QuickTooltip>
  );
}

const MIN_DOWNLOAD_SPINNER_MS = 320;

function ArtifactDownloadButton({
  artifactId,
  name,
  mimeType,
  attachments,
  className,
  showLabel = false,
}: {
  artifactId: string;
  name: string;
  mimeType?: string;
  attachments: HistoricalAttachmentService;
  className: string;
  showLabel?: boolean;
}) {
  const { t } = useDokodI18n();
  const driveViewer = useService(IDriveItemViewer);
  const [phase, setPhase] = useState<"idle" | "downloading" | "started" | "saved">("idle");
  const settleTimerRef = useRef<number | null>(null);
  const resetTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    };
  }, []);

  const handleClick = async () => {
    if (phase === "downloading") return;
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    const startedAt = performance.now();
    setPhase("downloading");
    try {
      const result = await driveViewer.downloadAttachmentInput({
        attachmentId: artifactId,
        name,
        mimeType: mimeType || undefined,
        resolver: attachments,
      });
      if (result === "started") toast.success(t("agent.deliverables.downloadStarted", { name }));
      if (!mountedRef.current) return;
      if (result !== "started" && result !== "saved") {
        setPhase("idle");
        return;
      }
      const finishDone = () => {
        settleTimerRef.current = null;
        if (!mountedRef.current) return;
        setPhase(result);
        resetTimerRef.current = window.setTimeout(() => {
          resetTimerRef.current = null;
          if (mountedRef.current) setPhase("idle");
        }, 1800);
      };
      const elapsed = performance.now() - startedAt;
      const remaining = Math.max(0, MIN_DOWNLOAD_SPINNER_MS - elapsed);
      if (remaining > 0) {
        settleTimerRef.current = window.setTimeout(finishDone, remaining);
      } else {
        finishDone();
      }
    } catch (error) {
      if (mountedRef.current) setPhase("idle");
      toast.error(errorMessage(error, t("agent.deliverables.downloadFailed")), { description: name });
    }
  };

  const label =
    phase === "downloading"
      ? t("agent.deliverables.downloading")
      : phase === "started"
        ? t("agent.deliverables.downloaded")
        : phase === "saved"
          ? t("agent.deliverables.saved")
          : t("agent.deliverables.download");

  return (
    <QuickTooltip label={showLabel ? null : label}>
      <button
        type="button"
        className={className}
        disabled={phase === "downloading"}
        aria-busy={phase === "downloading" || undefined}
        data-downloaded={phase === "started" || phase === "saved" ? "true" : undefined}
        aria-label={t("agent.deliverables.downloadAria", { name })}
        onClick={() => void handleClick()}
      >
        {phase === "downloading" ? (
          <Spinner size={13} aria-hidden />
        ) : phase === "started" || phase === "saved" ? (
          <CheckIcon size={13} className="dokod-task-complete-pop" aria-hidden />
        ) : (
          <DownloadIcon size={13} aria-hidden />
        )}
        {showLabel ? <span>{phase === "saved" ? label : t("agent.deliverables.download")}</span> : null}
      </button>
    </QuickTooltip>
  );
}

function useCanPreviewFile(enabled: boolean, fileName: string, mimeType?: string): boolean {
  const image = isPreviewImageResource(fileName, mimeType);
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof loadFileViewerCatalogRuntime>>>();
  useEffect(() => {
    if (!enabled || image || catalog) return;
    void loadFileViewerCatalogRuntime().then(setCatalog).catch(() => {});
  }, [enabled, image, catalog]);
  return enabled && (image || !!catalog?.defaultFileViewerCatalog.supports(fileName, mimeType));
}

function ArtifactGlobalPreviewButton({
  name,
  mimeType,
  onGlobalPreview,
  className = "dokod-deliverable-card__action dokod-deliverable-card__action--icon",
}: {
  name: string;
  mimeType?: string;
  onGlobalPreview: (opener: HTMLElement) => void;
  className?: string;
}) {
  const { t } = useDokodI18n();
  const warm = () => {
    preloadDriveItemViewerDialog({
      includeDocumentViewer: !isPreviewImageResource(name, mimeType),
    });
    warmFileViewerForResource(name, mimeType);
  };
  return (
    <QuickTooltip label={t("agent.deliverables.globalPreview")}>
      <button
        type="button"
        className={className}
        aria-label={t("agent.deliverables.globalPreviewAria", { name })}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") warm();
        }}
        onPointerDown={(event) => {
          if (event.pointerType === "mouse" && event.button !== 0) return;
          warm();
        }}
        onFocus={warm}
        onClick={(event) => {
          event.stopPropagation();
          onGlobalPreview(event.currentTarget);
        }}
      >
        <EyeIcon size={13} aria-hidden />
      </button>
    </QuickTooltip>
  );
}

function ArtifactOpenInSidebarButton({
  name,
  active,
  onOpenInSidebar,
  className = "dokod-deliverable-card__action dokod-deliverable-card__action--icon dokod-deliverable-card__action--sidebar",
}: {
  name: string;
  active?: boolean;
  onOpenInSidebar: (opener: HTMLElement) => void;
  className?: string;
}) {
  const { t } = useDokodI18n();
  return (
    <QuickTooltip label={t("agent.deliverables.openInSidePanel")}>
      <button
        type="button"
        className={className}
        data-active={active ? "true" : undefined}
        aria-label={t("agent.deliverables.openInSidePanelAria", { name })}
        onPointerEnter={(event) => {
          if (event.pointerType === "mouse") preloadAttachmentPreviewPanel();
        }}
        onPointerDown={(event) => {
          if (event.pointerType === "mouse" && event.button !== 0) return;
          preloadAttachmentPreviewPanel();
        }}
        onFocus={() => preloadAttachmentPreviewPanel()}
        onClick={(event) => {
          event.stopPropagation();
          onOpenInSidebar(event.currentTarget);
        }}
      >
        <PanelIcon size={13} aria-hidden />
      </button>
    </QuickTooltip>
  );
}

function ArtifactCiteButton({
  name,
  onCite,
  className = "dokod-deliverable-card__action dokod-deliverable-card__action--icon dokod-deliverable-card__action--cite",
}: {
  name: string;
  onCite: () => Promise<boolean> | boolean | void;
  className?: string;
}) {
  const { t } = useDokodI18n();
  const [phase, setPhase] = useState<"idle" | "citing" | "done">("idle");
  const resetTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    },
    [],
  );

  const handleClick = () => {
    if (phase === "citing") return;
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
    const finish = (ok: boolean | void) => {
      if (ok === false) {
        setPhase("idle");
        return;
      }
      setPhase("done");
      resetTimerRef.current = window.setTimeout(() => {
        resetTimerRef.current = null;
        setPhase("idle");
      }, 1500);
    };
    try {
      const result = onCite();
      if (result && typeof (result as Promise<boolean>).then === "function") {
        setPhase("citing");
        void (result as Promise<boolean>).then(finish, () => setPhase("idle"));
        return;
      }
      finish(result as boolean | void);
    } catch {
      setPhase("idle");
    }
  };

  const label = phase === "done" ? t("agent.deliverables.cited") : t("agent.deliverables.cite");

  return (
    <QuickTooltip label={label}>
      <button
        type="button"
        className={className}
        disabled={phase === "citing"}
        aria-busy={phase === "citing" || undefined}
        data-cited={phase === "done" ? "true" : undefined}
        aria-label={t("agent.deliverables.citeAria", { name })}
        onClick={handleClick}
      >
        {phase === "citing" ? (
          <Spinner size={13} aria-hidden />
        ) : phase === "done" ? (
          <CheckIcon size={13} aria-hidden />
        ) : (
          <AtLinedIcon size={13} aria-hidden />
        )}
      </button>
    </QuickTooltip>
  );
}

function CopyablePath({ path }: { path: string }) {
  const { t } = useDokodI18n();
  const { copied, copy } = useCopyFeedback();
  return (
    <span className="flex min-w-0 items-center gap-1 pr-2 pl-1 text-[var(--text-secondary)]">
      <BareIconButton
        aria-label={t(copied ? "common.actions.copied" : "common.actions.copy")}
        onClick={() => void copy(path, { inlineSuccess: true })}
      >
        <CopyStateIcon copied={copied} idleIcon={<CopyIcon size={16} />} />
      </BareIconButton>
      <SlashWrapText text={path} className="min-w-0 type-meta" />
    </span>
  );
}

/** Keep the preview button in the text flow and the file actions outside it. */
export function InlineArtifactActions({
  children,
  title,
  path,
  ...file
}: {
  children: ReactNode;
  title?: string;
  path?: string;
  artifactId: string;
  name: string;
  mimeType?: string;
  attachments: HistoricalAttachmentService;
}) {
  const { t } = useDokodI18n();
  const [open, setOpen] = useState(false);
  const { ref, overflowing } = useTextOverflow<HTMLSpanElement>(file.name, ".chat-artifact-chip__name");
  const openedByHover = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  /** The mouse is over the file, but has not moved there by itself yet. */
  const awaitingMove = useRef(false);
  const unwatchScroll = useRef<(() => void) | undefined>(undefined);
  const cancelHover = () => window.clearTimeout(timer.current);
  useEffect(
    () => () => {
      cancelHover();
      unwatchScroll.current?.();
    },
    [],
  );

  function changeOpen(next: boolean) {
    cancelHover();
    awaitingMove.current = false;
    if (next) openedByHover.current = false;
    setOpen(next);
  }

  function scheduleClose() {
    cancelHover();
    if (openedByHover.current) timer.current = window.setTimeout(() => setOpen(false), 160);
  }

  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <PopoverAnchor asChild>
        <span
          ref={ref}
          className="chat-artifact-link chat-artifact-link--actions"
          onPointerEnter={(event) => {
            if (event.pointerType !== "mouse") return;
            cancelHover();
            awaitingMove.current = true;
            unwatchScroll.current?.();
            unwatchScroll.current = watchScrollAround(event.currentTarget, () => {
              cancelHover();
              if (openedByHover.current) setOpen(false);
              awaitingMove.current = true;
            });
          }}
          onPointerMove={(event) => {
            if (open || !awaitingMove.current || !isMouseTravel(event)) return;
            awaitingMove.current = false;
            timer.current = window.setTimeout(() => {
              openedByHover.current = true;
              setOpen(true);
            }, HOVER_OPEN_DELAY_MS);
          }}
          onPointerLeave={() => {
            unwatchScroll.current?.();
            awaitingMove.current = false;
            scheduleClose();
          }}
          onPointerDown={() => {
            awaitingMove.current = false;
            cancelHover();
          }}
        >
          {children}
          <PopoverTrigger asChild>
            <button type="button" className="chat-artifact-link__more" aria-label={t("common.actions.more")}>
              <MoreHorizontalIcon size={14} aria-hidden />
            </button>
          </PopoverTrigger>
        </span>
      </PopoverAnchor>
      <PopoverContent
        side="top"
        sideOffset={4}
        collisionPadding={12}
        mobilePresentation="anchored"
        className="w-fit max-w-[min(22rem,calc(100vw-24px))] gap-1 rounded-[var(--radius-row)] bg-[var(--popover-raised)] p-1 ring-[var(--popover-raised-edge)]"
        style={HOVER_OPEN_STYLE}
        aria-label={file.name}
        onPointerEnter={cancelHover}
        onPointerLeave={scheduleClose}
        onOpenAutoFocus={(event) => {
          if (openedByHover.current) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (openedByHover.current) event.preventDefault();
        }}
      >
        {path ? (
          <CopyablePath path={path} />
        ) : overflowing || title ? (
          <span className="type-meta px-2 pt-1 text-[var(--text-secondary)] [overflow-wrap:anywhere]">
            {title || file.name}
          </span>
        ) : null}
        <span className="dokod-inline-artifact-actions">
          <ArtifactSaveAction {...file} variant="icon-label" />
          <ArtifactDownloadButton {...file} className="dokod-deliverable-card__action" showLabel />
        </span>
      </PopoverContent>
    </Popover>
  );
}

function UnpublishedArtifactActions({
  name,
  canCite,
  local = false,
}: {
  name: string;
  canCite: boolean;
  /** Nothing else on the card tells why the actions are off. */
  local?: boolean;
}) {
  const { t } = useDokodI18n();
  const iconClass = "dokod-deliverable-card__action dokod-deliverable-card__action--icon";
  const explained = (button: ReactElement) =>
    local ? (
      <QuickTooltip label={t("agent.deliverables.availableOnceUploaded")} onceKey={false}>
        <span className="inline-flex">{button}</span>
      </QuickTooltip>
    ) : button;
  return (
    <>
      {canCite && explained(
        <BareIconButton className={iconClass} aria-label={t("agent.deliverables.citeAria", { name })} disabled>
          <AtLinedIcon className="size-[13px]" size={13} aria-hidden />
        </BareIconButton>,
      )}
      {explained(
        <BareIconButton className={iconClass} aria-label={t("agent.deliverables.downloadAria", { name })} disabled>
          <DownloadIcon className="size-[13px]" size={13} aria-hidden />
        </BareIconButton>,
      )}
      {explained(
        <BareIconButton className={iconClass} aria-label={t("agent.deliverables.saveToDriveTitle")} disabled>
          <CloudLinedIcon className="size-[13px]" size={13} aria-hidden />
        </BareIconButton>,
      )}
    </>
  );
}

/** File name, side-panel preview, cite, download and save actions for an artifact card's footer. */
export function ArtifactCardFooter({
  artifactId,
  publishing,
  local,
  deferMetadata: _deferMetadata,
  canCite = false,
  name,
  mimeType,
  sizeBytes: _sizeBytes,
  attachments,
  onOpen,
  onWarm,
  active = false,
  onGlobalPreview,
  onOpenInSidebar,
  sidebarActive,
  onCite,
  hideFileMeta = false,
  onCollapse,
}: {
  artifactId?: string;
  publishing?: boolean;
  local?: boolean;
  deferMetadata?: boolean;
  canCite?: boolean;
  name: string;
  mimeType?: string;
  sizeBytes?: string;
  attachments: HistoricalAttachmentService;
  onOpen?: (opener: HTMLElement) => void;
  onWarm?: (priority: "high" | "intent") => void;
  active?: boolean;
  onGlobalPreview?: (opener: HTMLElement) => void;
  onOpenInSidebar?: (opener: HTMLElement) => void;
  sidebarActive?: boolean;
  onCite?: () => Promise<boolean> | boolean | void;
  hideFileMeta?: boolean;
  onCollapse?: () => void;
}) {
  const { t } = useDokodI18n();
  const interactive = Boolean(onOpen && !hideFileMeta);
  const canPreview = useCanPreviewFile(Boolean(onGlobalPreview || onOpenInSidebar), name, mimeType);
  const showGlobalPreview = canPreview && !!onGlobalPreview;
  const showOpenInSidebar = canPreview && !onGlobalPreview && !!onOpenInSidebar;
  const fileMetaContent = (
    <>
      <span className="dokod-artifact-card-footer__name">{name}</span>
      {publishing ? (
        <span className="dokod-artifact-card-footer__meta">
          <span className="dokod-artifact-card-footer__status" role="status">
            <Spinner size={11} className="shrink-0" aria-hidden />
            {t("common.chat.markdown.artifactPublishing")}
          </span>
        </span>
      ) : null}
    </>
  );
  return (
    <span
      className="dokod-artifact-card-footer"
      data-interactive={interactive ? "true" : undefined}
      data-active={interactive && active ? "true" : undefined}
    >
      {hideFileMeta ? null : interactive && onOpen ? (
        <OverflowTooltip
          label={name}
          targetSelector=".dokod-artifact-card-footer__name"
        >
          <button
            type="button"
            className="dokod-artifact-card-footer__file dokod-artifact-card-footer__file--interactive"
            aria-label={t("common.chat.markdown.previewInSidePanelAria", { label: name })}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") onWarm?.("intent");
            }}
            onPointerDown={(event) => {
              if (event.pointerType === "mouse" && event.button !== 0) return;
              onWarm?.("high");
            }}
            onFocus={() => onWarm?.("intent")}
            onClick={(event) => onOpen(event.currentTarget)}
          >
            {fileMetaContent}
          </button>
        </OverflowTooltip>
      ) : (
        <span className="dokod-artifact-card-footer__file">
          <OverflowTooltip label={name}>
            <span className="dokod-artifact-card-footer__name">{name}</span>
          </OverflowTooltip>
          {publishing ? (
            <span className="dokod-artifact-card-footer__meta">
              <span className="dokod-artifact-card-footer__status" role="status">
                <Spinner size={11} className="shrink-0" aria-hidden />
                {t("common.chat.markdown.artifactPublishing")}
              </span>
            </span>
          ) : null}
        </span>
      )}
      <span className="dokod-artifact-card-footer__actions">
        {onCollapse ? (
          <button
            type="button"
            className="dokod-deliverable-card__action dokod-artifact-card-footer__collapse"
            aria-expanded={true}
            onClick={onCollapse}
          >
            <ChevronUpIcon size={13} aria-hidden />
            <span>{t("common.chat.markdown.inlineHtmlCollapse")}</span>
          </button>
        ) : null}
        {showGlobalPreview && onGlobalPreview ? (
          <ArtifactGlobalPreviewButton
            name={name}
            mimeType={mimeType}
            onGlobalPreview={onGlobalPreview}
          />
        ) : showOpenInSidebar && onOpenInSidebar ? (
          <ArtifactOpenInSidebarButton
            name={name}
            active={sidebarActive}
            onOpenInSidebar={onOpenInSidebar}
          />
        ) : null}
        {artifactId ? (
          <>
            {onCite ? <ArtifactCiteButton name={name} onCite={onCite} /> : null}
            <ArtifactDownloadButton
              artifactId={artifactId}
              name={name}
              mimeType={mimeType}
              attachments={attachments}
              className="dokod-deliverable-card__action dokod-deliverable-card__action--icon"
            />
            <ArtifactSaveAction
              artifactId={artifactId}
              name={name}
              mimeType={mimeType}
              attachments={attachments}
              variant="icon"
            />
          </>
        ) : <UnpublishedArtifactActions name={name} canCite={canCite} local={local} />}
      </span>
    </span>
  );
}

/** Pending or unavailable inline file card rendered before a Run publishes a cited file:// link. */
export function PendingInlineArtifactCard({
  name,
  iconName,
  status,
  opening,
  notice,
  onOpen,
  onRetry,
  canCite,
}: {
  name: string;
  iconName?: string;
  status: PendingArtifactStatus;
  opening?: boolean;
  notice?: string;
  onOpen: (opener: HTMLElement) => void;
  onRetry?: () => void;
  canCite: boolean;
}) {
  const { t } = useDokodI18n();
  const presentation = resolvePendingArtifactStatusPresentation(status);
  const spinning = Boolean(opening || presentation.spinning);
  const unavailable = !spinning && !presentation.spinning;
  const metaLabel = notice || t(presentation.labelKey);

  return (
    <span
      className="dokod-deliverable-card dokod-deliverable-card--artifact dokod-deliverable-card--inline"
      data-deliverable-kind="artifact"
      data-pending={spinning ? "true" : undefined}
      data-unavailable={unavailable ? "true" : undefined}
    >
      <OverflowTooltip
        label={name}
        targetSelector=".dokod-deliverable-card__title"
        contentClassName="rounded-[var(--radius-card)] text-left whitespace-normal"
      >
        <button
          type="button"
          className="dokod-deliverable-card__main"
          aria-label={metaLabel ? `${name}, ${metaLabel}` : name}
          aria-busy={spinning || undefined}
          disabled={opening || (unavailable && !presentation.showRetry)}
          onClick={(event) => onOpen(event.currentTarget)}
        >
          <CardIcon name={iconName || name} />
          <span className="dokod-deliverable-card__body">
            <span className="dokod-deliverable-card__title">{name}</span>
            {spinning ? (
              <span className="dokod-deliverable-card__meta dokod-deliverable-card__meta--loading">
                <Spinner size={11} className="shrink-0" aria-hidden />
                <span className="truncate">{metaLabel}</span>
              </span>
            ) : (
              <span className="dokod-deliverable-card__meta">{metaLabel}</span>
            )}
          </span>
        </button>
      </OverflowTooltip>
      <span className="dokod-deliverable-card__controls">
        {unavailable && presentation.showRetry && onRetry ? (
          <button
            type="button"
            className="dokod-deliverable-card__action"
            disabled={opening}
            onClick={onRetry}
          >
            <RetryLinedIcon size={13} aria-hidden />
            <span>{t("common.actions.retry")}</span>
          </button>
        ) : null}
        <UnpublishedArtifactActions name={name} canCite={canCite} />
      </span>
    </span>
  );
}

/** Inline document card rendered directly inside assistant Markdown instead of a small chip. */
export function InlineArtifactDocumentCard({
  artifactId,
  name,
  iconName,
  mimeType,
  sizeBytes,
  attachments,
  active,
  local = false,
  canCite = false,
  onOpen,
  onGlobalPreview,
  onCite,
}: {
  artifactId: string;
  name: string;
  iconName?: string;
  mimeType?: string;
  sizeBytes?: string;
  attachments: HistoricalAttachmentService;
  active?: boolean;
  /** A file of this Mac that has no upload to act on. */
  local?: boolean;
  canCite?: boolean;
  onOpen: (opener: HTMLElement) => void;
  onGlobalPreview?: (opener: HTMLElement) => void;
  onCite?: () => Promise<boolean> | boolean | void;
}) {
  const { t } = useDokodI18n();
  const { stored, savedItem } = useArtifactSave(artifactId, attachments);
  const displayTitle = name || stored?.name || "";
  const effectiveIconName = iconName || stored?.name || name;
  const effectiveMime = stored?.mimeType || mimeType || "";
  const showGlobalPreview = useCanPreviewFile(!!onGlobalPreview, effectiveIconName, effectiveMime);
  const effectiveSizeBytes = stored?.sizeBytes || sizeBytes;
  const size = formatFileSize(effectiveSizeBytes);
  const hasKnownSize = Boolean(size);
  const metaLoading = !hasKnownSize && (!stored || stored.status === "loading");
  const scope = savedItem ? t("agent.deliverables.savedToDrive") : "";
  const meta = formatArtifactMeta(size, scope);

  useEffect(() => {
    if (!hasKnownSize && !stored) void attachments.prepareDetails(artifactId);
  }, [artifactId, attachments, hasKnownSize, stored]);

  return (
    <span
      className="dokod-deliverable-card dokod-deliverable-card--artifact dokod-deliverable-card--inline"
      data-deliverable-kind="artifact"
      data-saved-to-drive={savedItem ? "true" : undefined}
      data-active={active ? "true" : undefined}
    >
      <OverflowTooltip
        label={displayTitle}
        targetSelector=".dokod-deliverable-card__title"
        contentClassName="rounded-[var(--radius-card)] text-left whitespace-normal"
      >
        <button
          type="button"
          className="dokod-deliverable-card__main"
          aria-label={meta ? `${displayTitle}, ${meta}` : displayTitle}
          onPointerEnter={() => {
            warmAttachmentOpenIntent(
              attachments,
              artifactId,
              effectiveIconName,
              effectiveMime,
              effectiveSizeBytes,
              false,
              "intent",
            );
          }}
          onPointerDown={(event) => {
            if (event.pointerType === "mouse" && event.button !== 0) return;
            warmAttachmentOpenIntent(
              attachments,
              artifactId,
              effectiveIconName,
              effectiveMime,
              effectiveSizeBytes,
              false,
              "high",
            );
          }}
          onFocus={() => {
            warmAttachmentOpenIntent(
              attachments,
              artifactId,
              effectiveIconName,
              effectiveMime,
              effectiveSizeBytes,
              false,
              "intent",
            );
          }}
          onClick={(event) => onOpen(event.currentTarget)}
        >
          <CardIcon name={effectiveIconName} mimeType={effectiveMime} />
          <span className="dokod-deliverable-card__body">
            <span className="dokod-deliverable-card__title">{displayTitle}</span>
            {metaLoading ? (
              <span className="dokod-deliverable-card__meta dokod-deliverable-card__meta--loading">
                <Spinner size={11} className="shrink-0" aria-hidden />
                {scope ? <span className="truncate">{scope}</span> : null}
              </span>
            ) : meta ? (
              <span className="dokod-deliverable-card__meta">{meta}</span>
            ) : null}
          </span>
        </button>
      </OverflowTooltip>
      <span className="dokod-deliverable-card__controls">
        {showGlobalPreview && onGlobalPreview ? (
          <ArtifactGlobalPreviewButton
            name={displayTitle}
            mimeType={effectiveMime}
            className="dokod-deliverable-card__icon-action"
            onGlobalPreview={onGlobalPreview}
          />
        ) : null}
        {local ? (
          <UnpublishedArtifactActions name={displayTitle} canCite={canCite} local />
        ) : (
          <>
            {onCite ? (
              <ArtifactCiteButton
                name={displayTitle}
                onCite={onCite}
                className="dokod-deliverable-card__icon-action"
              />
            ) : null}
            <ArtifactDownloadButton
              artifactId={artifactId}
              name={displayTitle}
              mimeType={effectiveMime}
              attachments={attachments}
              className="dokod-deliverable-card__icon-action"
            />
            <ArtifactSaveAction
              artifactId={artifactId}
              name={displayTitle}
              mimeType={effectiveMime}
              attachments={attachments}
              variant="icon"
            />
          </>
        )}
      </span>
    </span>
  );
}

function ArtifactDeliverableCard({
  deliverable,
  attachments,
  active,
  onOpen,
  onGlobalPreview,
  onCite,
}: {
  deliverable: Extract<RunDeliverable, { kind: "artifact" }>;
  attachments: HistoricalAttachmentService;
  active?: boolean;
  onOpen: (opener: HTMLElement) => void;
  onGlobalPreview?: (opener: HTMLElement) => void;
  onCite?: () => Promise<boolean> | boolean | void;
}) {
  const { t } = useDokodI18n();
  const { stored, savedItem } = useArtifactSave(deliverable.artifactId, attachments);
  const title = stored?.name || deliverable.name;
  const mimeType = stored?.mimeType || deliverable.mimeType || "";
  const showGlobalPreview = useCanPreviewFile(!!onGlobalPreview, title, mimeType);
  const size = formatFileSize(stored?.sizeBytes);
  const metaLoading = !size && (!stored || stored.status === "loading");
  const scope = savedItem ? t("agent.deliverables.savedToDrive") : "";
  const meta = formatArtifactMeta(size, scope);

  useEffect(() => {
    if (!stored) void attachments.prepareDetails(deliverable.artifactId);
  }, [attachments, deliverable.artifactId, stored]);

  return (
    <div
      role="listitem"
      className="dokod-deliverable-card dokod-deliverable-card--artifact"
      data-deliverable-kind="artifact"
      data-saved-to-drive={savedItem ? "true" : undefined}
      data-active={active ? "true" : undefined}
    >
      <OverflowTooltip
        label={title}
        targetSelector=".dokod-deliverable-card__title"
        contentClassName="rounded-[var(--radius-card)] text-left whitespace-normal"
      >
        <button
          type="button"
          className="dokod-deliverable-card__main"
          aria-label={meta ? `${title}, ${meta}` : title}
          onPointerEnter={() => {
            warmAttachmentOpenIntent(
              attachments,
              deliverable.artifactId,
              title,
              mimeType,
              stored?.sizeBytes,
              true,
              "intent",
            );
          }}
          onPointerDown={(event) => {
            if (event.pointerType === "mouse" && event.button !== 0) return;
            warmAttachmentOpenIntent(
              attachments,
              deliverable.artifactId,
              title,
              mimeType,
              stored?.sizeBytes,
              true,
              "high",
            );
          }}
          onFocus={() => {
            warmAttachmentOpenIntent(
              attachments,
              deliverable.artifactId,
              title,
              mimeType,
              stored?.sizeBytes,
              true,
              "intent",
            );
          }}
          onClick={(event) => onOpen(event.currentTarget)}
        >
          <CardIcon name={title} mimeType={mimeType} />
          <span className="dokod-deliverable-card__body">
            <span className="dokod-deliverable-card__title">{title}</span>
            {metaLoading ? (
              <span className="dokod-deliverable-card__meta dokod-deliverable-card__meta--loading">
                <Spinner size={11} className="shrink-0" aria-hidden />
                {scope ? <span className="truncate">{scope}</span> : null}
              </span>
            ) : meta ? (
              <span className="dokod-deliverable-card__meta">{meta}</span>
            ) : null}
          </span>
        </button>
      </OverflowTooltip>
      <div className="dokod-deliverable-card__controls">
        {showGlobalPreview && onGlobalPreview ? (
          <ArtifactGlobalPreviewButton
            name={title}
            mimeType={mimeType}
            className="dokod-deliverable-card__icon-action"
            onGlobalPreview={onGlobalPreview}
          />
        ) : null}
        {onCite ? (
          <ArtifactCiteButton
            name={title}
            onCite={onCite}
            className="dokod-deliverable-card__icon-action"
          />
        ) : null}
        <ArtifactDownloadButton
          artifactId={deliverable.artifactId}
          name={title}
          mimeType={mimeType}
          attachments={attachments}
          className="dokod-deliverable-card__icon-action"
        />
        <ArtifactSaveAction
          artifactId={deliverable.artifactId}
          name={title}
          mimeType={mimeType}
          attachments={attachments}
        />
      </div>
    </div>
  );
}

/**
 * Renders the Run-end 2-column file card grid for Drive items.
 * Webpage previews and published thread artifacts render directly inline
 * inside the assistant message.
 */
export function RunDeliverableCards({
  deliverables,
  attachments,
  activeAttachmentId,
  activeDriveItemId,
  onOpenAttachmentInSidebar,
  onOpenDriveItemInSidebar,
  onCiteAttachment,
}: {
  deliverables: readonly RunDeliverable[];
  attachments: HistoricalAttachmentService;
  activeAttachmentId?: string;
  activeDriveItemId?: string;
  onOpenWebsite?: (url: string) => void;
  onOpenAttachmentInSidebar?: (input: {
    attachmentId: string;
    name: string;
    mimeType?: string;
    opener?: HTMLElement | null;
  }) => void;
  onOpenDriveItemInSidebar?: (input: {
    itemId: string;
    name: string;
    mimeType?: string;
    opener?: HTMLElement | null;
  }) => void;
  onCiteAttachment?: (input: {
    attachmentId: string;
    name: string;
    mimeType?: string;
  }) => Promise<boolean> | boolean | void;
}) {
  const { t } = useDokodI18n();
  const summaryCatalog = useService(IDriveItemSummaryCatalog);
  const driveViewer = useService(IDriveItemViewer);
  const catalogState = useSnapshot(summaryCatalog.store);

  const visibleDeliverables = useMemo(
    () => deliverables.filter((deliverable) => !isInlineRunDeliverable(deliverable)),
    [deliverables],
  );

  const driveItemIdsKey = useMemo(
    () =>
      visibleDeliverables
        .filter((item): item is Extract<RunDeliverable, { kind: "drive-item" }> => item.kind === "drive-item")
        .map((item) => item.itemId)
        .join("\u0000"),
    [visibleDeliverables],
  );

  useEffect(() => {
    if (!driveItemIdsKey) return;
    for (const id of driveItemIdsKey.split("\u0000")) {
      if (id) summaryCatalog.ensure(id);
    }
  }, [driveItemIdsKey, summaryCatalog]);

  const attachmentStore = useSnapshot(attachments.store);

  const deliverableEntries = useMemo<DriveViewerEntry[]>(() => {
    const entries: DriveViewerEntry[] = [];
    for (const deliverable of visibleDeliverables) {
      if (deliverable.kind === "drive-item") {
        entries.push({ kind: "item", itemId: deliverable.itemId });
      } else if (deliverable.kind === "artifact") {
        const stored = attachmentStore.items[deliverable.artifactId];
        entries.push({
          kind: "attachment",
          input: {
            attachmentId: deliverable.artifactId,
            name: stored?.name || deliverable.name,
            mimeType: stored?.mimeType || deliverable.mimeType || undefined,
            resolver: attachments,
          },
        });
      }
    }
    return entries;
  }, [attachmentStore.items, attachments, visibleDeliverables]);

  const openDeliverableAt = (index: number) => {
    if (deliverableEntries.length > 1) {
      driveViewer.openGallery(deliverableEntries, index);
      return;
    }
    const entry = deliverableEntries[index];
    if (!entry) return;
    if (entry.kind === "item") {
      driveViewer.openById(entry.itemId);
    } else if (entry.kind === "attachment") {
      driveViewer.openAttachment(entry.input);
    }
  };

  if (!visibleDeliverables.length) return null;

  let entryIndex = -1;

  return (
    <div className="dokod-run-deliverables-host">
      <div className="dokod-run-deliverables" role="list" aria-label={t("agent.deliverables.listAria")}>
        {visibleDeliverables.map((deliverable) => {
          if (deliverable.kind === "drive-item") {
            const idx = ++entryIndex;
            const entry = catalogState.entries[deliverable.itemId];
            const item = entry?.item ?? null;
            const title = item?.name || deliverable.name;
            const mimeType = item?.kind === "file" ? item.contentType : undefined;
            const { meta, unavailable } = driveSubtitle(entry, t);
            return (
              <OverflowTooltip
                key={deliverable.key}
                label={title}
                targetSelector=".dokod-deliverable-card__title"
                contentClassName="rounded-[var(--radius-card)] text-left whitespace-normal"
              >
                <button
                  type="button"
                  role="listitem"
                  className="dokod-deliverable-card"
                  data-deliverable-kind="drive-item"
                  data-unavailable={unavailable ? "true" : undefined}
                  data-active={activeDriveItemId === deliverable.itemId ? "true" : undefined}
                  onPointerEnter={() => {
                    preloadAttachmentPreviewPanel();
                    preloadDriveItemViewerDialog({
                      includeDocumentViewer: !isPreviewImageResource(title, mimeType),
                    });
                    driveViewer.prefetchItemPreview(deliverable.itemId, {
                      preloadContent: true,
                      priority: "intent",
                    });
                    warmFileViewerForResource(title, mimeType);
                  }}
                  onPointerDown={(event) => {
                    if (event.pointerType === "mouse" && event.button !== 0) return;
                    preloadAttachmentPreviewPanel();
                    preloadDriveItemViewerDialog({
                      includeDocumentViewer: !isPreviewImageResource(title, mimeType),
                    });
                    driveViewer.prefetchItemPreview(deliverable.itemId, {
                      preloadContent: true,
                      priority: "high",
                    });
                    warmFileViewerForResource(title, mimeType);
                  }}
                  onFocus={() => {
                    preloadAttachmentPreviewPanel();
                    preloadDriveItemViewerDialog({
                      includeDocumentViewer: !isPreviewImageResource(title, mimeType),
                    });
                    driveViewer.prefetchItemPreview(deliverable.itemId, {
                      preloadContent: true,
                      priority: "intent",
                    });
                    warmFileViewerForResource(title, mimeType);
                  }}
                  onClick={(event) => {
                    if (onOpenDriveItemInSidebar) {
                      onOpenDriveItemInSidebar({
                        itemId: deliverable.itemId,
                        name: title,
                        mimeType,
                        opener: event.currentTarget,
                      });
                      return;
                    }
                    openDeliverableAt(idx);
                  }}
                >
                  <CardIcon
                    name={title}
                    mimeType={mimeType}
                    driveItem={item}
                  />
                  <span className="dokod-deliverable-card__body">
                    <span className="dokod-deliverable-card__title">{title}</span>
                    <span className="dokod-deliverable-card__meta">{meta}</span>
                  </span>
                  <ArrowRightIcon
                    size={14}
                    className="dokod-deliverable-card__chevron"
                    aria-hidden
                  />
                </button>
              </OverflowTooltip>
            );
          }

          if (deliverable.kind === "artifact") {
            const idx = ++entryIndex;
            const stored = attachmentStore.items[deliverable.artifactId];
            const title = stored?.name || deliverable.name;
            const mimeType = stored?.mimeType || deliverable.mimeType || undefined;
            return (
              <ArtifactDeliverableCard
                key={deliverable.key}
                deliverable={deliverable}
                attachments={attachments}
                active={activeAttachmentId === deliverable.artifactId}
                onOpen={(opener) => {
                  if (onOpenAttachmentInSidebar) {
                    onOpenAttachmentInSidebar({
                      attachmentId: deliverable.artifactId,
                      name: title,
                      mimeType,
                      opener,
                    });
                    return;
                  }
                  openDeliverableAt(idx);
                }}
                onGlobalPreview={
                  onOpenAttachmentInSidebar ? () => openDeliverableAt(idx) : undefined
                }
                onCite={
                  onCiteAttachment
                    ? () =>
                        onCiteAttachment({
                          attachmentId: deliverable.artifactId,
                          name: title,
                          mimeType,
                        })
                    : undefined
                }
              />
            );
          }

          return null;
        })}
      </div>
    </div>
  );
}
