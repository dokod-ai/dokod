import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
} from "react";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { accountPlanStore } from "../../../shared/planUpgrade";
import { errorMessage } from "../../../shared/errors";
import { getHoverPrefetcher, isMouseHoverPointer } from "../../../shared/hoverPrefetch";
import type {
  MatterMilestone,
  MatterSummary,
  TaskPullRequest,
  Thread,
  ThreadPublishedFilePreview,
  ThreadWebPreview,
} from "@dokod/sdk";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@dokod/ui-system/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@dokod/ui-system/components/dropdown-menu";
import { Input } from "@dokod/ui-system/components/input";
import { SoftWrapText } from "@dokod/ui-system/components/soft-wrap-text";
import { toast } from "@dokod/ui-system/components/sonner";
import { Spinner } from "@dokod/ui-system/components/spinner";
import {
  ArchiveBoxLinedIcon,
  ArchiveRestoreLinedIcon,
  ArrowLeftIcon,
  AskLinedIcon,
  CheckIcon,
  ChevronRightIcon,
  GitMergeIcon,
  LocateCrosshairLinedIcon,
  MoreHorizontalIcon,
  PencilLinedIcon,
  PinIcon,
  WebIcon,
} from "@dokod/ui-system/icons";
import { bootstrapArtifactIconUrls } from "@dokod/ui-system/icons/icon-assets";
import {
  CloudRuntimeLinedIcon,
  LocalRuntimeLinedIcon,
} from "@dokod/ui-system/icons/runtime-location-icons";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent, preventImeSubmit } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { ListLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { AgentAvatar } from "../../../shared/chat/agentArtwork";
import { runFailureMessage } from "../../../shared/chat/failure";
import { MarkdownPullRequestContext } from "../../../shared/chat/MarkdownPullRequestContext";
import { usePromptThreadPeek } from "../../../shared/chat/promptThreadPeekContext";
import { usePaneVisibility, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAgentWorkbench } from "../../agent/contract";
import { openDesktopBrowserPanel } from "../../browser/application/openPanel";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import {
  IDriveItemViewer,
  resolveDriveFileIconKey,
  type DriveViewerEntry,
} from "../../drive/contract";
import { preloadDriveItemViewerDialog } from "../../drive/presentation";
import { stripMarkdownForPeek, type HomeTaskStatus } from "../domain/homeTaskPeek";
import { resolveHomeTaskStatus } from "../domain/homeTaskStatus";
import {
  filterStepPublishedFiles,
  mergeStepPullRequests,
} from "../domain/matterLocalFastPath";
import { formatMatterTimelineTime } from "../domain/matterTimelineTime";
import { taskPullRequestGlyph } from "../domain/taskPullRequests";
import { AssistantProfileAvatar } from "./AssistantAvatar";
import { recordTaskListPointerY, TaskStatusIcon } from "./homeTaskRailShared";
import { pullRequestGlyphIcon } from "./inboxOrigin";
import "./assistantMatters.css";

function resolveMilestoneStatus(status: MatterMilestone["status"]): HomeTaskStatus {
  switch (status) {
    case "failed":
      return "failed";
    case "needs_attention":
      return "waiting";
    case "in_progress":
      return "running";
    default:
      return "done";
  }
}

function webPreviewHostLabel(rawUrl: string): string {
  try {
    return new URL(rawUrl).host || rawUrl;
  } catch {
    return rawUrl;
  }
}

export interface MatterTaskWorkspaceEnv {
  readonly location: "local" | "cloud";
  readonly label: string;
}

export interface MatterDetailView {
  readonly matter: MatterSummary;
  readonly milestones: readonly MatterMilestone[];
  readonly tasks: readonly Readonly<
    Pick<Thread, "id" | "title" | "status" | "currentRunState" | "progress" | "preview" | "pullRequests"> &
      Partial<Pick<Thread, "agentKey" | "workspaceComputerId">>
  >[];
}

export const HomeMatterDetail = memo(function HomeMatterDetail({
  matterId,
  summary,
  detail,
  loading,
  error,
  busy,
  autoFocusBack = false,
  highlightedTaskId,
  highlightedMilestoneId,
  mergeCandidates,
  workspaceEnvByComputerId,
  onBack,
  onRetry,
  onSelectThread,
  onLocateMilestone,
  onReadTaskPublishedFiles,
  onRename,
  onTogglePin,
  onToggleArchive,
  onMerge,
}: {
  readonly matterId: string;
  readonly summary: MatterSummary | null;
  readonly detail: MatterDetailView | null;
  readonly loading: boolean;
  readonly error: string;
  readonly busy: boolean;
  readonly autoFocusBack?: boolean;
  readonly highlightedTaskId?: string;
  readonly highlightedMilestoneId?: string;
  readonly mergeCandidates: readonly MatterSummary[];
  readonly workspaceEnvByComputerId?: ReadonlyMap<string, MatterTaskWorkspaceEnv>;
  readonly onBack: () => void;
  readonly onRetry: () => void;
  readonly onSelectThread: (threadId: string) => void;
  readonly onLocateMilestone?: (
    milestone: MatterMilestone,
  ) => Promise<"located" | "missing" | "canceled">;
  readonly onReadTaskPublishedFiles?: (
    taskThreadId: string,
  ) => Promise<readonly ThreadPublishedFilePreview[]>;
  readonly onRename: (matterId: string, title: string) => Promise<boolean>;
  readonly onTogglePin: (matterId: string, pinned: boolean) => Promise<boolean>;
  readonly onToggleArchive: (matterId: string, archived: boolean) => Promise<boolean>;
  readonly onMerge: (targetId: string, sourceId: string) => Promise<boolean>;
}) {
  const { t } = useDokodI18n();
  const visible = usePaneVisibility();
  const workbench = useService(IAgentWorkbench);
  const driveViewer = useService(IDriveItemViewer);
  const sidebar = useService(ICompanionSidebar);
  const accountPlan = useSnapshot(accountPlanStore);
  const pullRequestBridge = useContext(MarkdownPullRequestContext);
  const threadPeek = usePromptThreadPeek();
  const liveThreadsById = useVisibleSnapshot(workbench.store, visible).threadsById as Readonly<
    Record<string, Thread | undefined>
  >;

  const effectiveSummary = detail?.matter ?? summary;
  const displayTitle = effectiveSummary?.title || t("assistant.matters.untitled");
  const isArchived = Boolean(effectiveSummary?.archivedAt);
  const isPinned = Boolean(effectiveSummary?.pinned);

  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const detailRef = useRef<HTMLDivElement | null>(null);
  const backButtonRef = useRef<HTMLButtonElement | null>(null);
  const autoFocusBackRef = useRef(autoFocusBack);
  autoFocusBackRef.current = autoFocusBack;
  const moreActionsButtonRef = useRef<HTMLButtonElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const renameSubmittingRef = useRef(false);
  const renameComposingRef = useRef(false);
  const renameBlurAfterComposeRef = useRef(false);
  const renameBlurTimerRef = useRef<number | null>(null);
  const pendingRenameExitFocusRef = useRef(false);
  const pendingMenuFocusRef = useRef<"rename" | "dialog" | null>(null);
  const mergeOptionRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const [mergeOpen, setMergeOpen] = useState(false);
  const [mergeTargetId, setMergeTargetId] = useState("");
  const [locatingMilestoneId, setLocatingMilestoneId] = useState("");
  const locateMilestoneSeqRef = useRef(0);
  const [expandedStepIds, setExpandedStepIds] = useState<Readonly<Record<string, boolean>>>({});
  const [expandingStepIds, setExpandingStepIds] = useState<Readonly<Record<string, boolean>>>({});
  const [loadedTaskFiles, setLoadedTaskFiles] = useState<
    Readonly<Record<string, readonly ThreadPublishedFilePreview[]>>
  >({});

  const clearRenameBlurTimer = useCallback(() => {
    if (renameBlurTimerRef.current !== null) {
      window.clearTimeout(renameBlurTimerRef.current);
      renameBlurTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearRenameBlurTimer();
    };
  }, [clearRenameBlurTimer]);

  useEffect(() => {
    clearRenameBlurTimer();
    setRenaming(false);
    renameSubmittingRef.current = false;
    renameComposingRef.current = false;
    renameBlurAfterComposeRef.current = false;
    pendingRenameExitFocusRef.current = false;
    pendingMenuFocusRef.current = null;
    setMergeOpen(false);
    setMergeTargetId("");
    setLocatingMilestoneId("");
    locateMilestoneSeqRef.current += 1;
    setExpandedStepIds({});
    setExpandingStepIds({});
    setLoadedTaskFiles({});
    if (autoFocusBackRef.current) {
      backButtonRef.current?.focus();
    } else {
      detailRef.current?.focus({ preventScroll: true });
    }
  }, [clearRenameBlurTimer, matterId]);

  const focusRenameInput = useCallback(() => {
    const input = renameInputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, []);

  useEffect(() => {
    if (renaming && pendingMenuFocusRef.current !== "rename") {
      focusRenameInput();
    }
  }, [focusRenameInput, renaming]);

  useEffect(() => {
    if (renaming || !pendingRenameExitFocusRef.current) return;
    pendingRenameExitFocusRef.current = false;
    const active = document.activeElement;
    if (
      active &&
      active !== document.body &&
      active !== document.documentElement &&
      active !== renameInputRef.current
    ) {
      return;
    }
    const target =
      moreActionsButtonRef.current && !moreActionsButtonRef.current.disabled
        ? moreActionsButtonRef.current
        : backButtonRef.current;
    target?.focus();
  }, [busy, renaming]);

  const startRename = useCallback(() => {
    clearRenameBlurTimer();
    pendingMenuFocusRef.current = "rename";
    pendingRenameExitFocusRef.current = false;
    renameSubmittingRef.current = false;
    renameComposingRef.current = false;
    renameBlurAfterComposeRef.current = false;
    setRenameValue(displayTitle);
    setRenaming(true);
  }, [clearRenameBlurTimer, displayTitle]);

  const finishRename = useCallback(
    (restoreFocus: boolean) => {
      clearRenameBlurTimer();
      renameComposingRef.current = false;
      renameBlurAfterComposeRef.current = false;
      if (restoreFocus) {
        pendingRenameExitFocusRef.current = true;
      }
      setRenaming(false);
    },
    [clearRenameBlurTimer],
  );

  const act = useCallback(
    async (change: () => Promise<boolean>, done?: () => void) => {
      try {
        if (await change()) done?.();
      } catch (err) {
        toast.error(errorMessage(err, t("assistant.matters.actionFailed")));
      }
    },
    [t],
  );
  const submitRename = useCallback(
    async (event?: FormEvent, explicitValue?: string, restoreFocus = false) => {
      event?.preventDefault();
      if (renameSubmittingRef.current) return;
      clearRenameBlurTimer();
      const trimmed = (explicitValue ?? renameValue).trim();
      if (!trimmed || trimmed === displayTitle) {
        finishRename(restoreFocus);
        return;
      }
      renameSubmittingRef.current = true;
      await act(() => onRename(matterId, trimmed), () => finishRename(restoreFocus));
      renameSubmittingRef.current = false;
    },
    [act, clearRenameBlurTimer, displayTitle, finishRename, matterId, onRename, renameValue],
  );

  const handleRenameKeyDown = useCallback(
    (event: KeyboardEvent<HTMLInputElement>) => {
      if (isImeKeyboardEvent(event)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        finishRename(true);
      }
    },
    [finishRename],
  );

  const availableMergeTargets = useMemo(
    () => mergeCandidates.filter((item) => item.id !== matterId && !item.archivedAt),
    [matterId, mergeCandidates],
  );
  const selectedMergeTarget = useMemo(
    () => availableMergeTargets.find((item) => item.id === mergeTargetId) ?? null,
    [availableMergeTargets, mergeTargetId],
  );

  const handleArchiveToggle = () => act(() => onToggleArchive(matterId, !isArchived));
  const handlePinToggle = () => act(() => onTogglePin(matterId, !isPinned));
  const handleConfirmMerge = () => {
    if (!selectedMergeTarget) return;
    const targetId = selectedMergeTarget.id;
    return act(() => onMerge(targetId, matterId), () => {
      setMergeOpen(false);
      setMergeTargetId("");
    });
  };

  const handleMergeOptionKeyDown = useCallback(
    (index: number, event: KeyboardEvent<HTMLButtonElement>) => {
      if (isImeKeyboardEvent(event)) return;
      const count = availableMergeTargets.length;
      if (count === 0) return;
      let nextIndex = -1;
      if (event.key === "ArrowDown" || event.key === "ArrowRight") {
        nextIndex = (index + 1) % count;
      } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
        nextIndex = (index - 1 + count) % count;
      } else if (event.key === "Home") {
        nextIndex = 0;
      } else if (event.key === "End") {
        nextIndex = count - 1;
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const nextCandidate = availableMergeTargets[nextIndex];
      if (!nextCandidate) return;
      setMergeTargetId(nextCandidate.id);
      mergeOptionRefs.current.get(nextCandidate.id)?.focus();
    },
    [availableMergeTargets],
  );

  const tasksById = useMemo(() => {
    const map = new Map<string, MatterDetailView["tasks"][number]>();
    for (const task of detail?.tasks ?? []) {
      const live = liveThreadsById[task.id];
      map.set(
        task.id,
        live
          ? {
              ...task,
              ...live,
              preview: live.preview ?? task.preview,
              pullRequests: live.pullRequests?.length ? live.pullRequests : task.pullRequests,
            }
          : task,
      );
    }
    return map;
  }, [detail?.tasks, liveThreadsById]);

  const displayMilestones = useMemo(
    () => [...(detail?.milestones ?? [])].reverse(),
    [detail?.milestones],
  );
  const latestStepIdByTask = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of displayMilestones) {
      if (item.kind === "task_step" && item.taskThreadId && !map.has(item.taskThreadId)) {
        map.set(item.taskThreadId, item.id);
      }
    }
    return map;
  }, [displayMilestones]);

  // Steps that share a time label show it once, on the newest of them.
  const timeLabelByStepId = new Map<string, { readonly label: string; readonly repeated: boolean }>();
  let previousTimeLabel = "";
  for (const item of displayMilestones) {
    const label = item.createdAt ? formatMatterTimelineTime(item.createdAt, t) : "";
    timeLabelByStepId.set(item.id, { label, repeated: Boolean(label) && label === previousTimeLabel });
    if (label) previousTimeLabel = label;
  }
  const hasAgentSlot = displayMilestones.some(
    (item) =>
      item.kind === "owner_decision" ||
      Boolean(item.taskThreadId && tasksById.get(item.taskThreadId)?.agentKey?.trim()),
  );
  useEffect(() => {
    return () => {
      threadPeek?.onDismiss();
    };
  }, [matterId, threadPeek]);

  // The progress timeline runs newest first, so opening a Matter resets scroll
  // to the top and authoritative older history appends cleanly below without jumping.
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const openedMatterRef = useRef("");
  useLayoutEffect(() => {
    if (!detail) return;
    const body = bodyRef.current;
    if (!body) return;
    if (openedMatterRef.current !== matterId) {
      openedMatterRef.current = matterId;
      body.scrollTop = 0;
    }
  }, [detail, matterId]);

  const handleOpenFile = useCallback(
    (files: readonly ThreadPublishedFilePreview[], targetIndex: number) => {
      playUiSound("tick");
      threadPeek?.onDismiss();
      const entries: DriveViewerEntry[] = files.map((file) => {
        const cached = workbench.previewAttachments.peekContent(file.attachmentId);
        return {
          kind: "attachment",
          input: {
            attachmentId: file.attachmentId,
            name: file.name || cached?.fileName || file.attachmentId,
            mimeType: cached?.mimeType || file.mimeType || undefined,
            initialUrl: cached?.url,
            thumbnailUrl: cached?.previewUrl,
            resolver: workbench.previewAttachments,
          },
        };
      });
      if (entries.length > 0 && targetIndex >= 0 && targetIndex < entries.length) {
        driveViewer.openGallery(entries, targetIndex);
      }
    },
    [driveViewer, threadPeek, workbench.previewAttachments],
  );

  const handleOpenWebPreview = useCallback(
    (preview: ThreadWebPreview) => {
      playUiSound("tick");
      threadPeek?.onDismiss();
      if (!openDesktopBrowserPanel(sidebar, sidebar.store.scopeKey, preview.url)) {
        window.open(preview.url, "_blank", "noopener,noreferrer");
      }
    },
    [sidebar, threadPeek],
  );

  const handleOpenPullRequest = useCallback(
    (
      event: MouseEvent<HTMLAnchorElement>,
      pr: TaskPullRequest,
      collection: readonly TaskPullRequest[],
    ) => {
      event.stopPropagation();
      const isModifiedClick =
        event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
      const openedInDrawer =
        !isModifiedClick &&
        Boolean(
          pullRequestBridge?.openPullRequest(pr.repository, pr.number, "summary", {
            ...(collection.length ? { collection } : {}),
            ...(pr.url ? { externalUrl: pr.url } : {}),
          }),
        );
      if (openedInDrawer) {
        event.preventDefault();
        threadPeek?.onDismiss();
      }
    },
    [pullRequestBridge, threadPeek],
  );

  const handleLocateMilestone = useCallback(
    async (milestone: MatterMilestone) => {
      if (!onLocateMilestone) return;
      const seq = ++locateMilestoneSeqRef.current;
      playUiSound("tick");
      threadPeek?.onDismiss();
      setLocatingMilestoneId(milestone.id);
      try {
        const result = await onLocateMilestone(milestone);
        if (seq !== locateMilestoneSeqRef.current) return;
        if (result === "missing") {
          toast(t("assistant.tasksRail.actions.locateUnavailable"));
        }
      } catch {
        if (seq === locateMilestoneSeqRef.current) {
          toast.error(t("assistant.tasksRail.actions.locateFailed"));
        }
      } finally {
        if (seq === locateMilestoneSeqRef.current) {
          setLocatingMilestoneId("");
        }
      }
    },
    [onLocateMilestone, t, threadPeek],
  );

  const handleToggleStepFiles = useCallback(
    async (stepId: string, taskThreadId: string) => {
      playUiSound("tick");
      if (expandedStepIds[stepId]) {
        setExpandedStepIds((prev) => ({ ...prev, [stepId]: false }));
        return;
      }
      if (loadedTaskFiles[taskThreadId] || !onReadTaskPublishedFiles || !taskThreadId) {
        setExpandedStepIds((prev) => ({ ...prev, [stepId]: true }));
        return;
      }
      setExpandingStepIds((prev) => ({ ...prev, [stepId]: true }));
      try {
        const files = await onReadTaskPublishedFiles(taskThreadId);
        setLoadedTaskFiles((prev) => ({ ...prev, [taskThreadId]: files }));
        setExpandedStepIds((prev) => ({ ...prev, [stepId]: true }));
      } catch (err) {
        toast.error(errorMessage(err, t("assistant.matters.actionFailed")));
      } finally {
        setExpandingStepIds((prev) => {
          const next = { ...prev };
          delete next[stepId];
          return next;
        });
      }
    },
    [expandedStepIds, loadedTaskFiles, onReadTaskPublishedFiles, t],
  );

  return (
    <div ref={detailRef} tabIndex={-1} className="dokod-matter-detail">
      <div className="dokod-matter-detail__header">
        <BareIconButton
          ref={backButtonRef}
          type="button"
          size="md"
          className="dokod-matter-detail__back"
          aria-label={t("assistant.matters.backToList")}
          title={t("assistant.matters.backToList")}
          onClick={onBack}
        >
          <ArrowLeftIcon size={16} aria-hidden />
        </BareIconButton>

        <div className="dokod-matter-detail__title-row">
          <span className="dokod-matter-detail__avatar" aria-hidden="true">
            <AssistantProfileAvatar
              size={18}
              viewBoxMode="tight"
              animated={false}
              followPointer={false}
            />
          </span>

          {renaming ? (
            <form
              className="dokod-matter-detail__rename-form"
              onKeyDown={preventImeSubmit}
              onSubmit={(event) => void submitRename(event, renameInputRef.current?.value, true)}
            >
              <Input
                ref={renameInputRef}
                value={renameValue}
                onChange={(event) => setRenameValue(event.target.value)}
                onKeyDown={handleRenameKeyDown}
                onCompositionStart={() => {
                  renameComposingRef.current = true;
                  renameBlurAfterComposeRef.current = false;
                  clearRenameBlurTimer();
                }}
                onCompositionEnd={(event) => {
                  renameComposingRef.current = false;
                  clearRenameBlurTimer();
                  const latestValue = event.currentTarget.value;
                  setRenameValue(latestValue);
                  if (renameBlurAfterComposeRef.current) {
                    renameBlurAfterComposeRef.current = false;
                    void submitRename(undefined, latestValue, false);
                  }
                }}
                onBlur={(event) => {
                  const input = event.currentTarget;
                  if (renameComposingRef.current) {
                    renameBlurAfterComposeRef.current = true;
                    clearRenameBlurTimer();
                    renameBlurTimerRef.current = window.setTimeout(() => {
                      renameBlurTimerRef.current = null;
                      if (
                        renameBlurAfterComposeRef.current &&
                        renameInputRef.current === input &&
                        document.activeElement !== input
                      ) {
                        renameComposingRef.current = false;
                        renameBlurAfterComposeRef.current = false;
                        void submitRename(undefined, input.value, false);
                      }
                    }, 0);
                    return;
                  }
                  void submitRename(undefined, input.value, false);
                }}
                aria-label={t("assistant.matters.rename")}
                disabled={busy}
                className="h-7 text-sm"
              />
            </form>
          ) : (
            <h2 className="dokod-matter-detail__title" title={displayTitle}>
              {displayTitle}
            </h2>
          )}
        </div>

        <div className="dokod-matter-detail__actions">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <BareIconButton
                ref={moreActionsButtonRef}
                type="button"
                size="md"
                className="dokod-matter-detail__action-btn"
                disabled={busy}
                aria-label={t("assistant.matters.moreActions")}
              >
                <MoreHorizontalIcon size={15} aria-hidden />
              </BareIconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-max max-w-[calc(100vw-24px)] whitespace-nowrap"
              onCloseAutoFocus={(event) => {
                const pending = pendingMenuFocusRef.current;
                pendingMenuFocusRef.current = null;
                if (pending === "rename") {
                  event.preventDefault();
                  focusRenameInput();
                } else if (pending === "dialog") {
                  event.preventDefault();
                }
              }}
            >
              <DropdownMenuItem onSelect={startRename}>
                <PencilLinedIcon size={14} aria-hidden />
                <span>{t("assistant.matters.rename")}</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void handlePinToggle()}>
                <PinIcon size={14} aria-hidden />
                <span>{isPinned ? t("assistant.matters.unpin") : t("assistant.matters.pin")}</span>
              </DropdownMenuItem>
              {availableMergeTargets.length > 0 ? (
                <DropdownMenuItem
                  onSelect={() => {
                    pendingMenuFocusRef.current = "dialog";
                    setMergeTargetId("");
                    setMergeOpen(true);
                  }}
                >
                  <GitMergeIcon size={14} aria-hidden />
                  <span>{t("assistant.matters.mergeInto")}</span>
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem onSelect={() => void handleArchiveToggle()}>
                {isArchived ? (
                  <ArchiveRestoreLinedIcon size={14} aria-hidden />
                ) : (
                  <ArchiveBoxLinedIcon size={14} aria-hidden />
                )}
                <span>{isArchived ? t("assistant.matters.unarchive") : t("assistant.matters.archive")}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div
        ref={bodyRef}
        className="dokod-matter-detail__body"
        onScroll={() => threadPeek?.onDismiss(undefined, { respectHoldOpen: true })}
      >
        {loading && !detail ? (
          <ListLoadingSkeleton label={t("assistant.matters.loading")} rows={3} />
        ) : error && !detail ? (
          <div className="dokod-home-tasks__empty">
            <p className="m-0">{error}</p>
            <Button type="button" size="sm" variant="outline" onClick={onRetry}>
              {t("assistant.conversation.retry")}
            </Button>
          </div>
        ) : (
          <>
            {displayMilestones.length > 0 ? (
              <section className="dokod-matter-detail__section">
                <div className="dokod-matter-detail__section-head">
                  <span>{t("assistant.matters.milestones")}</span>
                </div>
                <div className="dokod-matter-timeline">
                  {displayMilestones.map((item, index) => {
                    const isDecision = item.kind === "owner_decision";
                    const taskId = item.taskThreadId;
                    const isLatestForTask =
                      !isDecision &&
                      Boolean(taskId) &&
                      latestStepIdByTask.get(taskId) === item.id;
                    const isLatestStep = index === 0;
                    const isHistoryStep = !isLatestStep;
                    const task = !isDecision && taskId ? tasksById.get(taskId) : undefined;
                    const liveTask = isLatestForTask ? task : undefined;
                    const agentKey = task?.agentKey?.trim() || "";
                    const isPastTaskStep = !isDecision && Boolean(taskId) && !isLatestForTask;
                    const visualStatus: HomeTaskStatus = isDecision
                      ? resolveMilestoneStatus(item.status)
                      : liveTask
                        ? resolveHomeTaskStatus(liveTask as Thread)
                        : isPastTaskStep
                          ? item.status === "failed"
                            ? "failed"
                            : "done"
                          : resolveMilestoneStatus(item.status);

                    const liveReplyFallback =
                      isLatestForTask && !item.replyExcerpt && liveTask?.preview?.currentRun?.reply?.excerpt
                        ? stripMarkdownForPeek(liveTask.preview.currentRun.reply.excerpt)
                        : "";
                    const replyLine = item.replyExcerpt || liveReplyFallback;

                    let statusLine = "";
                    let statusTone: "running" | "waiting" | "failed" | "reply" | "" = "";
                    if (!isDecision && isLatestForTask && liveTask && visualStatus === "waiting") {
                      statusLine = liveTask.progress?.waitingSummary?.trim() || "";
                      statusTone = statusLine ? "waiting" : "";
                    } else if (!isDecision && isLatestForTask && liveTask && visualStatus === "failed") {
                      const failure = liveTask.preview?.currentRun?.failure;
                      statusLine = failure
                        ? runFailureMessage(failure.errorClass ?? "FAILURE_CLASS_UNKNOWN", t, {
                            ...accountPlan,
                            noLocal:
                              workspaceEnvByComputerId?.get(liveTask.workspaceComputerId ?? "")?.location !== "local",
                          })
                        : "";
                      statusTone = statusLine ? "failed" : "";
                    } else if (!isDecision && isLatestForTask && liveTask && visualStatus === "running") {
                      const todo = liveTask.progress?.todoProgress;
                      const activeLabel = t("assistant.matters.sections.active");
                      statusLine =
                        todo && todo.totalSteps > 0
                          ? `${activeLabel} ${todo.completedSteps}/${todo.totalSteps}`
                          : activeLabel;
                      statusTone = "running";
                    } else if (!isDecision && replyLine) {
                      statusLine = replyLine;
                      statusTone = "reply";
                    }

                    const workspaceEnv =
                      statusTone === "running" && liveTask?.workspaceComputerId
                        ? workspaceEnvByComputerId?.get(liveTask.workspaceComputerId)
                        : undefined;

                    const stepPullRequests = isLatestForTask
                      ? mergeStepPullRequests(item.pullRequests, liveTask?.pullRequests)
                      : item.pullRequests;

                    const stepWebPreviews: readonly ThreadWebPreview[] =
                      item.webPreviews.length > 0
                        ? item.webPreviews
                        : isLatestForTask && !detail
                          ? (liveTask?.preview?.webPreviews ?? [])
                          : [];

                    const isExpanded = Boolean(expandedStepIds[item.id]);
                    const isExpanding = Boolean(expandingStepIds[item.id]);
                    const baseFiles =
                      item.files.length > 0
                        ? item.files
                        : isLatestForTask && !detail
                          ? (liveTask?.preview?.files ?? []).slice(0, 3)
                          : [];
                    const shownFiles = isExpanded
                      ? filterStepPublishedFiles(item, loadedTaskFiles[taskId])
                      : baseFiles;
                    const totalFiles = Math.max(item.fileCount, shownFiles.length);
                    const overflowFiles = isExpanded ? 0 : Math.max(0, totalFiles - shownFiles.length);
                    const canCollapseFiles = isExpanded && shownFiles.length > baseFiles.length;
                    const hasDeliverables =
                      stepPullRequests.length > 0 ||
                      stepWebPreviews.length > 0 ||
                      shownFiles.length > 0 ||
                      overflowFiles > 0;

                    const canLocate =
                      Boolean(onLocateMilestone) &&
                      Boolean(isDecision || item.sourceInputId || item.sourceRunId || taskId);
                    const isLocatingStep = locatingMilestoneId === item.id;
                    const locateLabel = isLocatingStep
                      ? t("assistant.tasksRail.actions.locating")
                      : t("assistant.tasksRail.actions.locateInChat");
                    const clickable = Boolean(taskId) || (isDecision && canLocate);
                    const time = timeLabelByStepId.get(item.id);
                    const railGlyph = isLatestStep ? (
                      <TaskStatusIcon status={visualStatus} size={14} />
                    ) : (
                      <span className="dokod-matter-tl-dot" />
                    );

                    return (
                      <div
                        key={item.id}
                        className="dokod-matter-tl-item"
                        data-milestone-id={item.id}
                        data-task-thread-id={isLatestForTask ? taskId : undefined}
                        data-can-locate={canLocate ? "true" : undefined}
                        data-locating-step={isLocatingStep ? "true" : undefined}
                        data-locating={
                          (highlightedMilestoneId && highlightedMilestoneId === item.id) ||
                          (isLatestForTask && highlightedTaskId === taskId)
                            ? "true"
                            : undefined
                        }
                        data-past={isPastTaskStep ? "true" : undefined}
                        data-latest={isLatestStep ? "true" : undefined}
                        data-history={isHistoryStep ? "true" : undefined}
                        data-dot={isHistoryStep ? "true" : undefined}
                      >
                        <span className="dokod-matter-tl-rail">
                          {canLocate ? (
                            <span
                              className="dokod-matter-tl-icon"
                              onPointerDown={() => {
                                if (taskId && !isDecision) threadPeek?.onDismiss(taskId);
                              }}
                            >
                              <span className="dokod-matter-tl-status-glyph" aria-hidden="true">
                                {railGlyph}
                              </span>
                              <BareIconButton
                                type="button"
                                size="sm"
                                sound={false}
                                aria-busy={isLocatingStep}
                                aria-label={locateLabel}
                                title={locateLabel}
                                className="dokod-matter-tl-locate-btn"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  void handleLocateMilestone(item);
                                }}
                              >
                                {isLocatingStep ? (
                                  <Spinner size={14} />
                                ) : (
                                  <LocateCrosshairLinedIcon size={16} aria-hidden />
                                )}
                              </BareIconButton>
                            </span>
                          ) : (
                            <span className="dokod-matter-tl-icon" aria-hidden="true">
                              {railGlyph}
                            </span>
                          )}
                          <span className="dokod-matter-tl-line" aria-hidden="true" />
                        </span>

                        <div
                          className="dokod-matter-tl-main"
                          data-agent-slot={hasAgentSlot ? "true" : undefined}
                          onPointerEnter={(event) => {
                            if (!taskId) return;
                            if (isMouseHoverPointer(event) && !isDecision) {
                              recordTaskListPointerY(event.clientY);
                              getHoverPrefetcher().schedule(`thread:${taskId}`, () =>
                                workbench.prefetchThread(taskId),
                              );
                              const anchor =
                                event.currentTarget.closest<HTMLElement>(".dokod-matter-tl-item") ??
                                event.currentTarget;
                              threadPeek?.onRowPointerEnter(taskId, anchor, {
                                placementMode: "rail",
                              });
                            }
                          }}
                          onPointerLeave={(event) => {
                            if (event.pointerType === "mouse" && taskId && !isDecision) {
                              getHoverPrefetcher().cancel(`thread:${taskId}`);
                              threadPeek?.onRowPointerLeave(taskId, event.relatedTarget);
                            }
                          }}
                          onPointerDown={(event) => {
                            if (taskId && !isDecision) {
                              if (event.button === 0) {
                                getHoverPrefetcher().now(`thread:${taskId}`, () =>
                                  workbench.prefetchThread(taskId),
                                );
                              }
                              threadPeek?.onDismiss(taskId);
                            }
                          }}
                        >
                          <button
                            type="button"
                            disabled={!clickable}
                            className="dokod-matter-tl-head"
                            onFocus={() => {
                              if (taskId && !isDecision) {
                                getHoverPrefetcher().now(`thread:${taskId}`, () =>
                                  workbench.prefetchThread(taskId),
                                );
                              }
                            }}
                            onClick={() => {
                              if (taskId) {
                                threadPeek?.onDismiss(taskId);
                                onSelectThread(taskId);
                              } else if (isDecision && canLocate) {
                                void handleLocateMilestone(item);
                              }
                            }}
                          >
                            <span className="dokod-matter-tl-lead">
                              {hasAgentSlot ? (
                                <span className="dokod-matter-tl-agent" aria-hidden="true">
                                  {isDecision ? (
                                    <AskLinedIcon size={14} className="dokod-matter-tl-ask-icon" />
                                  ) : agentKey ? (
                                    <AgentAvatar agentKey={agentKey} label="" size={14} />
                                  ) : null}
                                </span>
                              ) : null}
                              <span className="dokod-matter-tl-content">
                                <span className="dokod-matter-tl-title dokod-clamp-text" title={item.title}>
                                  <SoftWrapText text={item.title} />
                                </span>
                                {statusLine ? (
                                  <span
                                    className="dokod-matter-tl-status"
                                    data-tone={statusTone || undefined}
                                    title={workspaceEnv ? `${statusLine} (${workspaceEnv.label})` : statusLine}
                                  >
                                    <span className="dokod-matter-tl-status__text">{statusLine}</span>
                                    {workspaceEnv ? (
                                      <span className="dokod-matter-tl-status__env">
                                        {workspaceEnv.location === "local" ? (
                                          <LocalRuntimeLinedIcon
                                            aria-hidden
                                            size={11}
                                            className="dokod-matter-tl-env-icon"
                                          />
                                        ) : (
                                          <CloudRuntimeLinedIcon
                                            aria-hidden
                                            size={11}
                                            className="dokod-matter-tl-env-icon"
                                          />
                                        )}
                                        <span className="dokod-matter-tl-status__env-label">
                                          {workspaceEnv.label}
                                        </span>
                                      </span>
                                    ) : null}
                                  </span>
                                ) : null}
                              </span>
                            </span>
                            <span className="dokod-matter-tl-trail">
                              {time?.label ? (
                                <span
                                  className="dokod-matter-tl-time"
                                  data-hidden={time.repeated ? "true" : undefined}
                                  aria-hidden={time.repeated ? "true" : undefined}
                                >
                                  {time.label}
                                </span>
                              ) : null}
                              {clickable ? (
                                <ChevronRightIcon
                                  size={13}
                                  aria-hidden
                                  className="dokod-matter-tl-chevron"
                                />
                              ) : null}
                            </span>
                          </button>

                          {hasDeliverables ? (
                            <div className="dokod-matter-tl-deliverables" role="list">
                              {stepPullRequests.map((pr) => {
                                const glyph = taskPullRequestGlyph(pr);
                                const target = `#${pr.number}`;
                                const label = pr.title || `${pr.repository}${target}`;
                                return (
                                  <a
                                    key={`pr:${pr.repository}#${pr.number}`}
                                    href={pr.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    role="listitem"
                                    className="dokod-matter-tl-chip dokod-matter-tl-chip--pr"
                                    data-pr-state={glyph}
                                    title={`${pr.repository}${target} ${pr.title || ""}`.trim()}
                                    onClick={(event) =>
                                      handleOpenPullRequest(event, pr, stepPullRequests)
                                    }
                                  >
                                    <span className="dokod-matter-tl-chip__icon" aria-hidden="true">
                                      {pullRequestGlyphIcon(glyph, 12)}
                                    </span>
                                    <span className="dokod-matter-tl-chip__pr-num">{target}</span>
                                    <span className="dokod-matter-tl-chip__label">{label}</span>
                                  </a>
                                );
                              })}

                              {stepWebPreviews.map((wp) => {
                                const label = wp.title || webPreviewHostLabel(wp.url);
                                return (
                                  <button
                                    key={`wp:${wp.url}`}
                                    type="button"
                                    role="listitem"
                                    className="dokod-matter-tl-chip"
                                    title={wp.url}
                                    onClick={() => handleOpenWebPreview(wp)}
                                  >
                                    <WebIcon
                                      aria-hidden
                                      size={12}
                                      className="dokod-matter-tl-chip__icon"
                                    />
                                    <span className="dokod-matter-tl-chip__label">{label}</span>
                                  </button>
                                );
                              })}

                              {shownFiles.map((file, fileIndex) => {
                                const iconKey = resolveDriveFileIconKey(file.name, file.mimeType);
                                const label = file.name || file.attachmentId;
                                return (
                                  <button
                                    key={`file:${file.attachmentId}`}
                                    type="button"
                                    role="listitem"
                                    className="dokod-matter-tl-chip"
                                    title={label}
                                    onPointerEnter={() => preloadDriveItemViewerDialog()}
                                    onFocus={() => preloadDriveItemViewerDialog()}
                                    onClick={() => handleOpenFile(shownFiles, fileIndex)}
                                  >
                                    <img
                                      src={bootstrapArtifactIconUrls[iconKey]}
                                      alt=""
                                      aria-hidden="true"
                                      className="dokod-matter-tl-chip__file-icon"
                                      draggable={false}
                                    />
                                    <span className="dokod-matter-tl-chip__label">{label}</span>
                                  </button>
                                );
                              })}

                              {overflowFiles > 0 ? (
                                <button
                                  type="button"
                                  className="dokod-matter-tl-chip dokod-matter-tl-chip--more"
                                  disabled={isExpanding}
                                  aria-label={t("assistant.tasksRail.peek.moreDeliverables", {
                                    count: overflowFiles,
                                  })}
                                  onClick={() => void handleToggleStepFiles(item.id, taskId)}
                                >
                                  {isExpanding ? (
                                    <Spinner size={11} />
                                  ) : (
                                    <span>+{overflowFiles}</span>
                                  )}
                                </button>
                              ) : canCollapseFiles ? (
                                <button
                                  type="button"
                                  className="dokod-matter-tl-chip dokod-matter-tl-chip--more"
                                  onClick={() => void handleToggleStepFiles(item.id, taskId)}
                                >
                                  <span>{t("assistant.tasksRail.peek.collapseDeliverables")}</span>
                                </button>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ) : null}
          </>
        )}
      </div>

      <Dialog
        open={mergeOpen}
        onOpenChange={(open) => {
          setMergeOpen(open);
          if (!open) setMergeTargetId("");
        }}
      >
        <DialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            moreActionsButtonRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("assistant.matters.mergeDialogTitle")}</DialogTitle>
          </DialogHeader>
          <div
            className="dokod-matter-merge-list"
            role="radiogroup"
            aria-label={t("assistant.matters.mergeDialogTitle")}
          >
            {availableMergeTargets.map((candidate, index) => {
              const selected = selectedMergeTarget?.id === candidate.id;
              const isTabStop = selected || (!selectedMergeTarget && index === 0);
              const candidateTitle = candidate.title || t("assistant.matters.untitled");
              return (
                <button
                  key={candidate.id}
                  ref={(node) => {
                    if (node) {
                      mergeOptionRefs.current.set(candidate.id, node);
                    } else {
                      mergeOptionRefs.current.delete(candidate.id);
                    }
                  }}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  tabIndex={isTabStop ? 0 : -1}
                  className="dokod-matter-merge-option"
                  data-selected={selected ? "true" : undefined}
                  title={candidateTitle}
                  onKeyDown={(event) => handleMergeOptionKeyDown(index, event)}
                  onClick={() => setMergeTargetId(candidate.id)}
                >
                  <span className="dokod-matter-merge-option__title">{candidateTitle}</span>
                  {selected ? <CheckIcon size={14} aria-hidden /> : null}
                </button>
              );
            })}
          </div>
          <p
            className="dokod-matter-merge-summary"
            data-empty={!selectedMergeTarget ? "true" : undefined}
            role="status"
            aria-live="polite"
          >
            {selectedMergeTarget
              ? t("assistant.matters.mergeSummary", {
                  source: displayTitle,
                  target: selectedMergeTarget.title || t("assistant.matters.untitled"),
                })
              : t("assistant.matters.mergeSelectHint")}
          </p>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setMergeOpen(false)}>
              {t("common.actions.cancel")}
            </Button>
            <Button
              type="button"
              disabled={!selectedMergeTarget || busy}
              onClick={() => void handleConfirmMerge()}
            >
              {t("assistant.matters.mergeConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
});
