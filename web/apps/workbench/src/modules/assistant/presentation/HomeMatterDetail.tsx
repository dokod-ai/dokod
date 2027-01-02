import {
  Fragment,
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
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useSnapshot } from "valtio";
import { createPortal } from "react-dom";
import "./taskPeekCard.css";
import { useService } from "@dokod/infra/di";
import type { Snapshot } from "valtio/vanilla";
import { accountPlanStore } from "../../../shared/planUpgrade";
import { errorMessage } from "../../../shared/errors";
import { getHoverPrefetcher, isMouseHoverPointer } from "../../../shared/hoverPrefetch";
import { isMouseTravel, watchScrollAround } from "../../../shared/hoverScroll";
import type {
  MatterConversationReply,
  MatterMilestone,
  MatterSummary,
  TaskPullRequest,
  Thread,
  ThreadPublishedFilePreview,
  ThreadWebPreview,
} from "@dokod/sdk";
import { Avatar } from "@dokod/ui-system/components/avatar";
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
import { OverflowTooltip, QuickTooltip } from "@dokod/ui-system/components/tooltip";
import {
  ArchiveBoxLinedIcon,
  ArchiveRestoreLinedIcon,
  AskLinedIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockPlusLinedIcon,
  CopyIcon,
  GitMergeIcon,
  LocateCrosshairLinedIcon,
  MoreHorizontalIcon,
  PencilLinedIcon,
  PinIcon,
  WebIcon,
} from "@dokod/ui-system/icons";
import { bootstrapArtifactIconUrls } from "@dokod/ui-system/icons/icon-assets";
import { prefersReducedMotion } from "@dokod/ui-system/motion";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent, preventImeSubmit } from "@dokod/ui-system/utils";
import { useDokodI18n } from "../../../i18n";
import { WorkbenchError } from "../../../shared/WorkbenchError";
import { splitWaitingStatus, useNeedsYouTasks } from "../../../shared/needsYouTasks";
import { FloatingHoverPopover } from "../../../shared/FloatingHoverPopover";
import { ListLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { AgentAvatar, normalizeAgentKey, resolveAgentArtwork } from "../../../shared/chat/agentArtwork";
import { AgentMonoIcon } from "../../../shared/chat/AgentMonoIcon";
import { runFailureMessage } from "../../../shared/chat/failure";
import { MarkdownPullRequestContext } from "../../../shared/chat/MarkdownPullRequestContext";
import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { useVisibleInterval } from "../../../shared/useVisibleInterval";
import { usePaneVisibility, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { IAccountProfile } from "../../account-profile/contract";
import { IAgentWorkbench } from "../../agent/contract";
import { openDesktopBrowserPanel } from "../../browser/application/openPanel";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import {
  IDriveItemViewer,
  resolveDriveFileIconKey,
  type DriveViewerEntry,
} from "../../drive/contract";
import { preloadDriveItemViewerDialog } from "../../drive/presentation";
import {
  stripMarkdownForPeek,
  type HomeTaskDeliverable,
  type HomeTaskStatus,
} from "../domain/homeTaskPeek";
import {
  DeliverableHoverPreviewCard,
  resolveDeliverableVisual,
} from "./HomeTaskPeekDeliverables";
import { resolveHomeTaskStatus } from "../domain/homeTaskStatus";
import {
  filterStepPublishedFiles,
  mergeStepPullRequests,
} from "../domain/matterLocalFastPath";
import {
  resolveMilestoneOrigins,
  type MilestoneOrigin,
  type MilestoneOwnerEntry,
  type MilestoneOwnerPrompt,
} from "../domain/matterMilestonePrompt";
import { groupMatterTimelineMilestones } from "../domain/matterTimelineGroups";
import { formatMatterTimelineTime } from "../domain/matterTimelineTime";
import type { NeedsYouItem } from "../domain/needsYouItems";
import { taskPullRequestGlyph } from "../domain/taskPullRequests";
import { AssistantProfileAvatar } from "./AssistantAvatar";
import { TaskStatusIcon, waitingLaterLabel } from "./homeTaskRailShared";
import { pullRequestGlyphIcon } from "./inboxOrigin";
import { MatterCardLiveProgress } from "./MatterCardLiveProgress";
import { MatterOthersWaiting } from "./MatterOthersWaiting";
import "./assistantMatters.css";

function handleTaskCardClick(event: MouseEvent<HTMLDivElement>) {
  const { target, currentTarget: card } = event;
  if (
    event.defaultPrevented ||
    !(target instanceof Element) ||
    !card.contains(target) ||
    target.closest("button, a, details, [role='button']")
  ) return;

  const selection = window.getSelection();
  if (selection && !selection.isCollapsed && selection.containsNode(card, true)) return;

  // A single prompt can group several tasks. Resolve clicks in the card padding by row.
  let entry = target.closest(".dokod-matter-tl-card__entry");
  if (!entry) {
    for (const row of card.querySelectorAll(".dokod-matter-tl-card__entry")) {
      entry = row;
      if (event.clientY <= row.getBoundingClientRect().bottom) break;
    }
  }
  const button = entry?.querySelector<HTMLButtonElement>("[data-open-task]");
  button?.focus({ preventScroll: true });
  button?.click();
}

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

/** The card loads a text excerpt, so it keeps its earlier rest. */
const MATTER_FILE_HOVER_OPEN_DELAY_MS = 160;
const MATTER_FILE_HOVER_CLOSE_DELAY_MS = 180;
const EMPTY_DRIVE_ENTRIES: Parameters<typeof resolveDeliverableVisual>[2] = {};
const EMPTY_DRIVE_PREVIEWS: Parameters<typeof resolveDeliverableVisual>[3] = {};

interface HoveredMatterFile {
  readonly file: ThreadPublishedFilePreview;
  readonly files: readonly ThreadPublishedFilePreview[];
  readonly index: number;
  readonly anchor: HTMLElement;
}

const MatterFileHoverPreviewPopover = memo(function MatterFileHoverPreviewPopover({
  hoveredFile,
  attachments,
  onClearHoverTimers,
  onScheduleHoverClose,
  onDismiss,
  onOpenFile,
}: {
  readonly hoveredFile: HoveredMatterFile;
  readonly attachments: Parameters<typeof resolveDeliverableVisual>[1];
  readonly onClearHoverTimers: () => void;
  readonly onScheduleHoverClose: (event?: ReactPointerEvent<HTMLElement>) => void;
  readonly onDismiss: () => void;
  readonly onOpenFile: (files: readonly ThreadPublishedFilePreview[], index: number) => void;
}) {
  const attachmentState = useVisibleSnapshot(attachments.store, usePaneVisibility());
  void attachmentState.items;

  const { file, files, index, anchor } = hoveredFile;
  const item = useMemo<HomeTaskDeliverable>(
    () => ({
      kind: "attachment",
      key: `file:${file.attachmentId}`,
      attachmentId: file.attachmentId,
      label: file.name || file.attachmentId,
      mimeType: file.mimeType || undefined,
    }),
    [file.attachmentId, file.mimeType, file.name],
  );

  useEffect(() => {
    if (!attachments.peekContent(file.attachmentId)?.url) {
      void attachments.prepare(file.attachmentId).catch(() => {});
    }
  }, [attachments, file.attachmentId]);

  const visual = resolveDeliverableVisual(
    item,
    attachments,
    EMPTY_DRIVE_ENTRIES,
    EMPTY_DRIVE_PREVIEWS,
  );

  return (
    <FloatingHoverPopover
      open
      anchorElement={anchor}
      side="left"
      align="center"
      sideOffset={10}
      collisionPadding={12}
      className="dokod-home-task-peek__deliverable-preview"
      onDismiss={onDismiss}
      onPointerEnter={(event) => {
        if (!isMouseHoverPointer(event)) return;
        onClearHoverTimers();
      }}
      onPointerLeave={(event) => {
        if (!isMouseHoverPointer(event)) return;
        onScheduleHoverClose(event);
      }}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <DeliverableHoverPreviewCard
        item={item}
        visual={visual}
        hovered
        videoFrame={null}
        onOpen={() => {
          onDismiss();
          onOpenFile(files, index);
        }}
        onPreviewFailed={(attachmentId) => attachments.markPreviewFailed(attachmentId)}
      />
    </FloatingHoverPopover>
  );
});

export const HomeMatterDetail = memo(function HomeMatterDetail({
  matterId,
  actionsHost,
  summary,
  detail,
  slice,
  loading,
  error,
  busy,
  highlightedTaskId,
  highlightedMilestoneId,
  mergeCandidates,
  workspaceEnvByComputerId,
  othersWaiting,
  onOpenNeedsYou,
  onRetry,
  onSelectThread,
  onLocateMilestone,
  onLocateMessage,
  onReadTaskPublishedFiles,
  onRename,
  onTogglePin,
  onToggleArchive,
  onMerge,
}: {
  readonly matterId: string;
  readonly actionsHost: HTMLDivElement | null;
  readonly summary: MatterSummary | null;
  readonly detail: MatterDetailView | null;
  readonly slice?: MatterConversationReply | Snapshot<MatterConversationReply> | null;
  readonly loading: boolean;
  readonly error: string;
  readonly busy: boolean;
  readonly highlightedTaskId?: string;
  readonly highlightedMilestoneId?: string;
  readonly mergeCandidates: readonly MatterSummary[];
  readonly workspaceEnvByComputerId?: ReadonlyMap<string, MatterTaskWorkspaceEnv>;
  /** What waits for the owner outside this Matter, which covers the list that shows it. */
  readonly othersWaiting: readonly NeedsYouItem[];
  readonly onOpenNeedsYou: (item: NeedsYouItem) => void;
  readonly onRetry: () => void;
  readonly onSelectThread: (
    threadId: string,
    locate?: { readonly taskRunIds?: readonly string[]; readonly followLive?: boolean },
  ) => void;
  readonly onLocateMilestone?: (
    milestone: MatterMilestone,
  ) => Promise<"located" | "missing" | "canceled">;
  readonly onLocateMessage?: (messageId: string) => void;
  readonly onReadTaskPublishedFiles?: (
    taskThreadId: string,
  ) => Promise<readonly ThreadPublishedFilePreview[]>;
  readonly onRename: (matterId: string, title: string) => Promise<boolean>;
  readonly onTogglePin: (matterId: string, pinned: boolean) => Promise<boolean>;
  readonly onToggleArchive: (matterId: string, archived: boolean) => Promise<boolean>;
  readonly onMerge: (targetId: string, sourceId: string) => Promise<boolean>;
}) {
  const { t } = useDokodI18n();
  const needsYou = useNeedsYouTasks();
  const visible = usePaneVisibility();
  const [nowMs, setNowMs] = useState(() => Date.now());
  useVisibleInterval(() => setNowMs(Date.now()), 60_000, {
    enabled: visible,
    immediateOnResume: true,
  });
  const accountProfile = useService(IAccountProfile);
  const workbench = useService(IAgentWorkbench);
  const driveViewer = useService(IDriveItemViewer);
  const sidebar = useService(ICompanionSidebar);
  const accountPlan = useSnapshot(accountPlanStore);
  const pullRequestBridge = useContext(MarkdownPullRequestContext);
  const { account: ownerAccount } = useVisibleSnapshot(accountProfile.store, visible);
  const ownerName = ownerAccount.displayName || t("common.account.defaultName");
  const ownerAvatarUrl = ownerAccount.avatarUrl || undefined;
  const liveThreadsById = useVisibleSnapshot(workbench.store, visible).threadsById as Readonly<
    Record<string, Thread | undefined>
  >;

  const effectiveSummary = detail?.matter ?? summary;
  const displayTitle = effectiveSummary?.title || t("assistant.matters.untitled");
  const isArchived = Boolean(effectiveSummary?.archivedAt);
  const isPinned = Boolean(effectiveSummary?.pinned);

  const [renaming, setRenaming] = useState(false);
  const [renameValue, setRenameValue] = useState("");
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
    moreActionsButtonRef.current?.focus();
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

  const { copy: copyMatterLink } = useCopyFeedback({
    copiedLabel: t("assistant.matters.linkCopied"),
    failedLabel: t("assistant.matters.copyLinkFailed"),
  });

  const handleCopyMatterLink = useCallback(() => {
    if (!matterId || typeof window === "undefined") return;
    const url = `${window.location.origin}/tasks?matter=${encodeURIComponent(matterId)}`;
    void copyMatterLink(url, { playSound: true });
  }, [copyMatterLink, matterId]);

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
    const map = new Map<
      string,
      MatterDetailView["tasks"][number] & Partial<Pick<Thread, "activity" | "backgroundTasks">>
    >();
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
  const resolvedOriginByMilestoneId = useMemo(
    () => resolveMilestoneOrigins(displayMilestones, slice, tasksById),
    [displayMilestones, slice, tasksById],
  );
  const lastOriginRef = useRef<{
    matterId: string;
    byMilestoneId: Map<string, MilestoneOrigin>;
  }>({
    matterId: "",
    byMilestoneId: new Map(),
  });
  const originByMilestoneId = useMemo(() => {
    const cache = lastOriginRef.current;
    if (cache.matterId !== matterId) {
      cache.matterId = matterId;
      cache.byMilestoneId.clear();
    }
    const stable = new Map<string, MilestoneOrigin>();
    for (const item of displayMilestones) {
      const fresh = resolvedOriginByMilestoneId.get(item.id);
      if (fresh) {
        cache.byMilestoneId.set(item.id, fresh);
        stable.set(item.id, fresh);
      } else {
        const previous = cache.byMilestoneId.get(item.id);
        if (previous) stable.set(item.id, previous);
      }
    }
    return stable;
  }, [displayMilestones, matterId, resolvedOriginByMilestoneId]);
  const formatOwnerPromptLabel = useCallback(
    (prompt: MilestoneOwnerPrompt): string => {
      if (prompt.kind === "text") return prompt.text;
      if (prompt.kind === "image") {
        return prompt.imageCount > 1
          ? `[${t("agent.conversation.minimap.imageCount", { count: prompt.imageCount })}]`
          : `[${t("common.chat.markdown.imageFallback")}]`;
      }
      return `[${t("agent.conversation.minimap.fileCount", { count: prompt.fileCount })}]`;
    },
    [t],
  );
  const formatOriginLabel = useCallback(
    (origin: MilestoneOrigin): string => {
      switch (origin.kind) {
        case "owner_prompt":
          return formatOwnerPromptLabel(origin.prompts[0]!);
        case "after_task":
          return t("assistant.matters.originAfterTask", { title: origin.taskTitle });
        case "continue_previous":
          return t("assistant.matters.originContinuePrevious");
        case "automation":
          return origin.title
            ? t("assistant.matters.originAutomation", { title: origin.title })
            : t("assistant.matters.originAutomationFallback");
      }
    },
    [formatOwnerPromptLabel, t],
  );

  const timelineGroups = useMemo(
    () =>
      groupMatterTimelineMilestones(displayMilestones, originByMilestoneId, (milestone) => {
        if (milestone.status === "failed") return true;
        if (milestone.kind !== "task_step" || !milestone.taskThreadId) return false;
        const isLatest = latestStepIdByTask.get(milestone.taskThreadId) === milestone.id;
        if (!isLatest) return false;
        const liveTask = tasksById.get(milestone.taskThreadId);
        return Boolean(liveTask && resolveHomeTaskStatus(liveTask as Thread) === "failed");
      }),
    [displayMilestones, latestStepIdByTask, originByMilestoneId, tasksById],
  );
  const highlightedOrigin = originByMilestoneId.get(highlightedMilestoneId ?? "");
  const shownHighlightId =
    (highlightedOrigin?.kind === "owner_prompt" && highlightedOrigin.absorbedBy) || highlightedMilestoneId;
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

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body || (!shownHighlightId && !highlightedTaskId)) return;
    const selector = shownHighlightId
      ? `.dokod-matter-tl-item[data-milestone-id="${CSS.escape(shownHighlightId)}"]`
      : `[data-task-thread-id="${CSS.escape(highlightedTaskId ?? "")}"]`;
    const target = body.querySelector<HTMLElement>(selector);
    if (!target) return;
    const parentDetails = target.closest("details");
    if (parentDetails && !parentDetails.open) {
      parentDetails.open = true;
    }
    target.scrollIntoView({
      block: "nearest",
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, [shownHighlightId, highlightedTaskId]);

  const handleOpenFile = useCallback(
    (files: readonly ThreadPublishedFilePreview[], targetIndex: number) => {
      playUiSound("tick");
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
    [driveViewer, workbench.previewAttachments],
  );

  const [hoveredFile, setHoveredFile] = useState<HoveredMatterFile | null>(null);
  const fileHoverOpenTimerRef = useRef<number | null>(null);
  const fileHoverCloseTimerRef = useRef<number | null>(null);
  /** The mouse is over a file, but has not moved there by itself yet. */
  const fileHoverAwaitsMoveRef = useRef(false);
  const fileHoverUnwatchRef = useRef<(() => void) | null>(null);

  const clearFileHoverTimers = useCallback(() => {
    if (fileHoverOpenTimerRef.current !== null) {
      window.clearTimeout(fileHoverOpenTimerRef.current);
      fileHoverOpenTimerRef.current = null;
    }
    if (fileHoverCloseTimerRef.current !== null) {
      window.clearTimeout(fileHoverCloseTimerRef.current);
      fileHoverCloseTimerRef.current = null;
    }
  }, []);

  const dismissFileHover = useCallback(() => {
    clearFileHoverTimers();
    setHoveredFile(null);
  }, [clearFileHoverTimers]);

  const scheduleFileHoverOpen = useCallback(
    (
      file: ThreadPublishedFilePreview,
      files: readonly ThreadPublishedFilePreview[],
      index: number,
      anchor: HTMLElement,
    ) => {
      if (fileHoverCloseTimerRef.current !== null) {
        window.clearTimeout(fileHoverCloseTimerRef.current);
        fileHoverCloseTimerRef.current = null;
      }
      preloadDriveItemViewerDialog({ includeDocumentViewer: true });
      if (!workbench.previewAttachments.peekContent(file.attachmentId)?.url) {
        void workbench.previewAttachments.prepare(file.attachmentId).catch(() => {});
      }
      if (fileHoverOpenTimerRef.current !== null) {
        window.clearTimeout(fileHoverOpenTimerRef.current);
        fileHoverOpenTimerRef.current = null;
      }
      if (hoveredFile?.file.attachmentId === file.attachmentId && hoveredFile.anchor === anchor) {
        return;
      }
      fileHoverOpenTimerRef.current = window.setTimeout(() => {
        fileHoverOpenTimerRef.current = null;
        if (!anchor.isConnected) return;
        setHoveredFile({ file, files, index, anchor });
      }, MATTER_FILE_HOVER_OPEN_DELAY_MS);
    },
    [hoveredFile, workbench.previewAttachments],
  );

  const scheduleFileHoverClose = useCallback((event?: ReactPointerEvent<HTMLElement>) => {
    const relatedEl = event?.relatedTarget instanceof Element ? event.relatedTarget : null;
    if (relatedEl?.closest(".dokod-home-task-peek__deliverable-preview")) {
      return;
    }
    if (fileHoverOpenTimerRef.current !== null) {
      window.clearTimeout(fileHoverOpenTimerRef.current);
      fileHoverOpenTimerRef.current = null;
    }
    if (fileHoverCloseTimerRef.current !== null) {
      window.clearTimeout(fileHoverCloseTimerRef.current);
    }
    fileHoverCloseTimerRef.current = window.setTimeout(() => {
      fileHoverCloseTimerRef.current = null;
      setHoveredFile(null);
    }, MATTER_FILE_HOVER_CLOSE_DELAY_MS);
  }, []);

  useEffect(() => {
    dismissFileHover();
  }, [dismissFileHover, matterId]);

  useEffect(
    () => () => {
      clearFileHoverTimers();
      fileHoverUnwatchRef.current?.();
    },
    [clearFileHoverTimers],
  );

  const handleOpenWebPreview = useCallback(
    (preview: ThreadWebPreview) => {
      playUiSound("tick");
      if (!openDesktopBrowserPanel(sidebar, sidebar.store.scopeKey, preview.url)) {
        window.open(preview.url, "_blank", "noopener,noreferrer");
      }
    },
    [sidebar],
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
      }
    },
    [pullRequestBridge],
  );

  const handleLocateMilestone = useCallback(
    async (milestone: MatterMilestone) => {
      if (!onLocateMilestone) return;
      const seq = ++locateMilestoneSeqRef.current;
      playUiSound("tick");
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
    [onLocateMilestone, t],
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
    <div className="dokod-matter-detail">
      <div className="dokod-matter-detail__header">
        <div className="dokod-matter-detail__title-row">
          <svg
            aria-hidden
            width={15}
            height={15}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.65}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="dokod-matter-detail__title-icon"
          >
            <path d="M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2" />
          </svg>
          <h2 className="dokod-matter-detail__title">
            {t("assistant.matters.milestones")}
          </h2>
        </div>
      </div>

      {actionsHost && createPortal(
        <>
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
          ) : null}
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
              style={{ zIndex: "var(--z-dialog-popover)" }}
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
              <DropdownMenuItem onSelect={handleCopyMatterLink}>
                <CopyIcon size={14} aria-hidden />
                <span>{t("assistant.matters.copyLink")}</span>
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
        </>,
        actionsHost,
      )}

      <MatterOthersWaiting items={othersWaiting} onOpen={onOpenNeedsYou} />

      <div ref={bodyRef} className="dokod-matter-detail__body">
        {loading && !detail ? (
          <ListLoadingSkeleton label={t("assistant.matters.loading")} rows={3} delayMs={0} />
        ) : error && !detail ? (
          <WorkbenchError
            layout="block"
            className="px-3"
            title={t("assistant.conversation.loadFailed")}
            message={error}
            onRetry={onRetry}
          />
        ) : (
          <>
            {timelineGroups.length > 0 ? (
              <section className="dokod-matter-detail__section">
                <div className="dokod-matter-timeline dokod-matter-timeline--prompt-first">
                  {timelineGroups.map((group, groupIndex) => {
                    const describeMilestone = (item: MatterMilestone) => {
                      const isDecision = item.kind === "owner_decision";
                      const taskId = item.taskThreadId;
                      const isLatestForTask =
                        !isDecision &&
                        Boolean(taskId) &&
                        latestStepIdByTask.get(taskId) === item.id;
                      const task = !isDecision && taskId ? tasksById.get(taskId) : undefined;
                      const liveTask = isLatestForTask ? task : undefined;
                      const agentKey = task?.agentKey?.trim() || "";
                      const isPastTaskStep = !isDecision && Boolean(taskId) && !isLatestForTask;
                      const visualStatus = isDecision
                        ? resolveMilestoneStatus(item.status)
                        : splitWaitingStatus<HomeTaskStatus>(
                            liveTask
                              ? resolveHomeTaskStatus(liveTask as Thread)
                              : isPastTaskStep
                                ? item.status === "failed"
                                  ? "failed"
                                  : "done"
                                : resolveMilestoneStatus(item.status),
                            taskId,
                            needsYou,
                          );

                      const liveCurrentRunId =
                        liveTask?.progress?.runId || liveTask?.activity?.activeRun?.runId || "";
                      const livePreviewMatchesRun = Boolean(
                        liveTask?.preview?.currentRun &&
                          (!liveCurrentRunId ||
                            liveTask.preview.currentRun.runId === liveCurrentRunId),
                      );
                      const liveReplyFallback =
                        isLatestForTask &&
                        !item.replyExcerpt &&
                        livePreviewMatchesRun &&
                        liveTask?.preview?.currentRun?.reply?.excerpt
                          ? stripMarkdownForPeek(liveTask.preview.currentRun.reply.excerpt)
                          : "";
                      const replyLine = item.replyExcerpt || liveReplyFallback;

                      let statusLine = "";
                      let statusTone: "waiting" | "failed" | "reply" | "" = "";
                      if (!isDecision && isLatestForTask && liveTask && visualStatus === "waiting") {
                        statusLine = liveTask.progress?.waitingSummary?.trim() || "";
                        statusTone = statusLine ? "waiting" : "";
                      } else if (visualStatus === "later") {
                        statusLine = waitingLaterLabel(liveTask?.progress, t);
                        statusTone = "reply";
                      } else if (
                        !isDecision &&
                        isLatestForTask &&
                        liveTask &&
                        visualStatus === "failed"
                      ) {
                        const failure = liveTask.preview?.currentRun?.failure;
                        statusLine = failure
                          ? runFailureMessage(failure.errorClass ?? "FAILURE_CLASS_UNKNOWN", t, {
                              ...accountPlan,
                              noLocal:
                                workspaceEnvByComputerId?.get(liveTask.workspaceComputerId ?? "")
                                  ?.location !== "local",
                            })
                          : "";
                        statusTone = statusLine ? "failed" : "";
                      } else if (!isDecision && visualStatus === "failed" && replyLine) {
                        statusLine = replyLine;
                        statusTone = "failed";
                      } else if (!isDecision && replyLine) {
                        statusLine = replyLine;
                        statusTone = "reply";
                      }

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
                      const overflowFiles = isExpanded
                        ? 0
                        : Math.max(0, totalFiles - shownFiles.length);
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
                      const clickable = Boolean(taskId) || (isDecision && canLocate);
                      const timeLabel = item.createdAt
                        ? formatMatterTimelineTime(item.createdAt, t, nowMs)
                        : "";
                      const isHighlighted =
                        Boolean(shownHighlightId && shownHighlightId === item.id) ||
                        Boolean(isLatestForTask && highlightedTaskId && highlightedTaskId === taskId);

                      return {
                        item,
                        isDecision,
                        taskId,
                        isLatestForTask,
                        agentKey,
                        visualStatus,
                        statusLine,
                        statusTone,
                        stepPullRequests,
                        stepWebPreviews,
                        shownFiles,
                        overflowFiles,
                        canCollapseFiles,
                        isExpanding,
                        hasDeliverables,
                        canLocate,
                        isLocatingStep,
                        clickable,
                        timeLabel,
                        isHighlighted,
                      };
                    };

                    const renderDeliverables = (row: ReturnType<typeof describeMilestone>) => {
                      if (!row.hasDeliverables) return null;
                      return (
                        <div className="dokod-matter-tl-deliverables" role="list">
                          {row.stepPullRequests.map((pr) => {
                            const glyph = taskPullRequestGlyph(pr);
                            const target = `#${pr.number}`;
                            const label = pr.title || `${pr.repository}${target}`;
                            return (
                              <QuickTooltip
                                key={`pr:${pr.repository}#${pr.number}`}
                                label={`${pr.repository}${target} ${pr.title || ""}`.trim()}
                                side="top"
                              >
                                <a
                                  href={pr.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  role="listitem"
                                  className="dokod-matter-tl-chip dokod-matter-tl-chip--pr"
                                  data-pr-state={glyph}
                                  onClick={(event) =>
                                    handleOpenPullRequest(event, pr, row.stepPullRequests)
                                  }
                                >
                                  <span className="dokod-matter-tl-chip__icon" aria-hidden="true">
                                    {pullRequestGlyphIcon(glyph, 12)}
                                  </span>
                                  <span className="dokod-matter-tl-chip__pr-num">{target}</span>
                                  <span className="dokod-matter-tl-chip__label">{label}</span>
                                </a>
                              </QuickTooltip>
                            );
                          })}

                          {row.stepWebPreviews.map((wp) => {
                            const label = wp.title || webPreviewHostLabel(wp.url);
                            return (
                              <QuickTooltip key={`wp:${wp.url}`} label={wp.url} side="top">
                                <button
                                  type="button"
                                  role="listitem"
                                  className="dokod-matter-tl-chip"
                                  onClick={() => handleOpenWebPreview(wp)}
                                >
                                  <WebIcon
                                    aria-hidden
                                    size={12}
                                    className="dokod-matter-tl-chip__icon"
                                  />
                                  <span className="dokod-matter-tl-chip__label">{label}</span>
                                </button>
                              </QuickTooltip>
                            );
                          })}

                          {row.shownFiles.map((file, fileIndex) => {
                            const iconKey = resolveDriveFileIconKey(file.name, file.mimeType);
                            const label = file.name || file.attachmentId;
                            return (
                              <button
                                key={`file:${file.attachmentId}`}
                                type="button"
                                role="listitem"
                                className="dokod-matter-tl-chip"
                                aria-label={label}
                                onPointerEnter={(event) => {
                                  preloadDriveItemViewerDialog({ includeDocumentViewer: true });
                                  if (!isMouseHoverPointer(event)) return;
                                  fileHoverAwaitsMoveRef.current = true;
                                  fileHoverUnwatchRef.current?.();
                                  fileHoverUnwatchRef.current = watchScrollAround(event.currentTarget, () => {
                                    dismissFileHover();
                                    fileHoverAwaitsMoveRef.current = true;
                                  });
                                }}
                                onPointerMove={(event) => {
                                  if (!fileHoverAwaitsMoveRef.current || !isMouseTravel(event)) return;
                                  fileHoverAwaitsMoveRef.current = false;
                                  scheduleFileHoverOpen(
                                    file,
                                    row.shownFiles,
                                    fileIndex,
                                    event.currentTarget,
                                  );
                                }}
                                onPointerLeave={(event) => {
                                  fileHoverUnwatchRef.current?.();
                                  fileHoverAwaitsMoveRef.current = false;
                                  if (!isMouseHoverPointer(event)) return;
                                  scheduleFileHoverClose(event);
                                }}
                                onFocus={() => preloadDriveItemViewerDialog()}
                                onClick={() => {
                                  fileHoverAwaitsMoveRef.current = false;
                                  dismissFileHover();
                                  handleOpenFile(row.shownFiles, fileIndex);
                                }}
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

                          {row.overflowFiles > 0 ? (
                            <button
                              type="button"
                              className="dokod-matter-tl-chip dokod-matter-tl-chip--more"
                              disabled={row.isExpanding}
                              aria-label={t("assistant.tasksRail.peek.moreDeliverables", {
                                count: row.overflowFiles,
                              })}
                              onClick={() => void handleToggleStepFiles(row.item.id, row.taskId)}
                            >
                              {row.isExpanding ? (
                                <Spinner size={11} />
                              ) : (
                                <span>+{row.overflowFiles}</span>
                              )}
                            </button>
                          ) : row.canCollapseFiles ? (
                            <button
                              type="button"
                              className="dokod-matter-tl-chip dokod-matter-tl-chip--more"
                              onClick={() => void handleToggleStepFiles(row.item.id, row.taskId)}
                            >
                              <span>{t("assistant.tasksRail.peek.collapseDeliverables")}</span>
                            </button>
                          ) : null}
                        </div>
                      );
                    };

                    const selectTaskMilestone = (row: ReturnType<typeof describeMilestone>) => {
                      const isRunningLatest =
                        row.isLatestForTask &&
                        (row.visualStatus === "running" || row.visualStatus === "stopping");
                      if (isRunningLatest) {
                        onSelectThread(row.taskId, { followLive: true });
                        return;
                      }
                      const taskRunIds = row.item.taskRunIds.filter(Boolean);
                      onSelectThread(
                        row.taskId,
                        taskRunIds.length > 0 ? { taskRunIds } : undefined,
                      );
                    };

                    const primaryRows = group.primaryItems.map(describeMilestone);
                    const leadRow = primaryRows[0]!;
                    // The live line shows its own elapsed time, so a second time next to it only confuses.
                    const showsLiveProgress = (row: (typeof primaryRows)[number]) => {
                      const task = liveThreadsById[row.taskId] ?? tasksById.get(row.taskId);
                      return (
                        row.isLatestForTask &&
                        row.visualStatus === "running" &&
                        !row.statusLine.trim() &&
                        (!task || task.status === "open") &&
                        task?.progress?.state !== "waiting" &&
                        // The task can still show as working while an ended run awaits reporting.
                        (!task?.currentRunState ||
                          task.currentRunState === "pending" ||
                          task.currentRunState === "running")
                      );
                    };
                    const trailRows = group.trail.map(describeMilestone);
                    const isLatestGroup = groupIndex === 0;
                    const origin = group.origin;
                    // Sentences handled together stack up; the last one sits right above the result they share.
                    const stackedPrompts = group.ownerPrompts.slice(0, -1);
                    const leadPrompt = group.ownerPrompts.at(-1);
                    const originLabel = leadPrompt
                      ? formatOwnerPromptLabel(leadPrompt)
                      : origin
                        ? formatOriginLabel(origin)
                        : "";
                    const promptTimeLabel = (prompt: MilestoneOwnerEntry) =>
                      prompt.saidAtMs > 0
                        ? formatMatterTimelineTime(new Date(prompt.saidAtMs).toISOString(), t, nowMs)
                        : leadRow.timeLabel;
                    const leadTimeLabel = leadPrompt ? promptTimeLabel(leadPrompt) : leadRow.timeLabel;
                    const locateLabel = leadRow.isLocatingStep
                      ? t("assistant.tasksRail.actions.locating")
                      : t("assistant.tasksRail.actions.locateInChat");
                    const hasHighlightedTrail = trailRows.some((row) => row.isHighlighted);
                    const hasMultiplePrimary = primaryRows.length > 1;

                    const hasFailedTrailStep = trailRows.some(
                      (row) => row.visualStatus === "failed" || row.visualStatus === "stopped",
                    );
                    const handoffAgents: string[] = [];
                    if (hasFailedTrailStep) {
                      for (const row of [...trailRows, leadRow]) {
                        if (!row.agentKey) continue;
                        const name = resolveAgentArtwork(row.agentKey, "providerRail").displayName;
                        if (name && handoffAgents.at(-1) !== name) {
                          handoffAgents.push(name);
                        }
                      }
                    }
                    const isHandoff = hasFailedTrailStep && handoffAgents.length > 1;

                    const groupStatus: HomeTaskStatus | "later" = primaryRows.some(
                      (row) => row.visualStatus === "waiting",
                    )
                      ? "waiting"
                      : primaryRows.some((row) => row.visualStatus === "running")
                        ? "running"
                        : primaryRows.some((row) => row.visualStatus === "failed")
                          ? "failed"
                          : leadRow.visualStatus;

                    const showPromptInlineStatus =
                      Boolean(origin) &&
                      (groupStatus === "waiting" || groupStatus === "later" || groupStatus === "failed");

                    const ownerGlyph = (
                      <Avatar
                        label={ownerName}
                        src={ownerAvatarUrl}
                        size={18}
                        surfaceClassName="text-[9px]"
                      />
                    );
                    const railGlyph =
                      origin?.kind === "owner_prompt" ? (
                        ownerGlyph
                      ) : origin?.kind === "after_task" || origin?.kind === "continue_previous" ? (
                        <AssistantProfileAvatar size={18} />
                      ) : origin?.kind === "automation" ? (
                        <span className="dokod-matter-tl-origin-badge" data-origin="automation">
                          <ClockPlusLinedIcon size={11} aria-hidden />
                        </span>
                      ) : groupStatus === "running" ||
                        groupStatus === "waiting" ||
                        groupStatus === "later" ||
                        groupStatus === "failed" ||
                        isLatestGroup ? (
                        <TaskStatusIcon status={groupStatus} size={14} />
                      ) : (
                        <span className="dokod-matter-tl-dot" />
                      );

                    const originClickable = Boolean(
                      origin &&
                        ((origin.kind === "owner_prompt" && onLocateMessage && leadPrompt?.locateMessageId) ||
                          origin.kind === "after_task" ||
                          (origin.kind === "automation" && onLocateMessage) ||
                          (origin.kind === "continue_previous" && leadRow.canLocate)),
                    );

                    const locatePrompt = (prompt: MilestoneOwnerEntry | undefined) => {
                      if (!onLocateMessage || !prompt?.locateMessageId) return;
                      playUiSound("tick");
                      onLocateMessage(prompt.locateMessageId);
                    };

                    const handleOriginClick = () => {
                      if (!origin) return;
                      if (origin.kind === "owner_prompt") {
                        locatePrompt(leadPrompt);
                      } else if (origin.kind === "after_task") {
                        playUiSound("tick");
                        onSelectThread(origin.taskThreadId);
                      } else if (origin.kind === "automation") {
                        if (!onLocateMessage) return;
                        playUiSound("tick");
                        onLocateMessage(origin.messageId);
                      } else if (origin.kind === "continue_previous" && leadRow.canLocate) {
                        void handleLocateMilestone(leadRow.item);
                      }
                    };

                    const showRailLocate = !origin && leadRow.canLocate;

                    const stackedRows = stackedPrompts.map((prompt) => {
                      const label = formatOwnerPromptLabel(prompt);
                      const canLocatePrompt = Boolean(onLocateMessage && prompt.locateMessageId);
                      const timeLabel = promptTimeLabel(prompt);
                      return (
                        <div
                          key={prompt.messageId}
                          className="dokod-matter-tl-group"
                          data-stacked="true"
                        >
                          <span className="dokod-matter-tl-group__rail" aria-hidden="true">
                            <span className="dokod-matter-tl-group__line" />
                          </span>
                          <div className="dokod-matter-tl-group__body">
                            <div className="dokod-matter-tl-group__top">
                              <OverflowTooltip
                                label={label}
                                targetSelector=".dokod-matter-tl-group__prompt-text"
                              >
                                <button
                                  type="button"
                                  disabled={!canLocatePrompt}
                                  className="dokod-matter-tl-group__prompt"
                                  aria-label={
                                    canLocatePrompt
                                      ? t("agent.conversation.minimap.jumpAria", { text: label })
                                      : undefined
                                  }
                                  onClick={() => locatePrompt(prompt)}
                                >
                                  <span className="dokod-matter-tl-icon" aria-hidden="true">
                                    {ownerGlyph}
                                  </span>
                                  <span className="dokod-matter-tl-group__prompt-text dokod-clamp-text">
                                    <SoftWrapText text={label} />
                                  </span>
                                </button>
                              </OverflowTooltip>
                              {timeLabel ? (
                                <span className="dokod-matter-tl-group__top-meta">
                                  <time className="dokod-matter-tl-time">{timeLabel}</time>
                                </span>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      );
                    });

                    const groupArticle = (
                      <article
                        className="dokod-matter-tl-group"
                        data-latest={isLatestGroup ? "true" : undefined}
                        data-can-locate={showRailLocate ? "true" : undefined}
                        data-locating-step={showRailLocate && leadRow.isLocatingStep ? "true" : undefined}
                      >
                        <span className="dokod-matter-tl-group__rail">
                          {origin ? null : showRailLocate ? (
                            <span className="dokod-matter-tl-icon">
                              <span className="dokod-matter-tl-status-glyph" aria-hidden="true">
                                {railGlyph}
                              </span>
                              <BareIconButton
                                type="button"
                                size="sm"
                                sound={false}
                                aria-busy={leadRow.isLocatingStep}
                                aria-label={locateLabel}
                                className="dokod-matter-tl-locate-btn"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  void handleLocateMilestone(leadRow.item);
                                }}
                              >
                                {leadRow.isLocatingStep ? (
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
                          <span className="dokod-matter-tl-group__line" aria-hidden="true" />
                        </span>

                        <div className="dokod-matter-tl-group__body">
                          {origin ? (
                            <div className="dokod-matter-tl-group__top">
                              <OverflowTooltip
                                label={originLabel}
                                targetSelector=".dokod-matter-tl-group__prompt-text"
                              >
                                <button
                                  type="button"
                                  disabled={!originClickable}
                                  className="dokod-matter-tl-group__prompt"
                                  aria-label={
                                    originClickable
                                      ? origin.kind === "after_task"
                                        ? originLabel
                                        : t("agent.conversation.minimap.jumpAria", {
                                            text: originLabel,
                                          })
                                      : undefined
                                  }
                                  onClick={handleOriginClick}
                                >
                                  <span className="dokod-matter-tl-icon" aria-hidden="true">
                                    {railGlyph}
                                  </span>
                                  <span className="dokod-matter-tl-group__prompt-text dokod-clamp-text">
                                    <SoftWrapText text={originLabel} />
                                  </span>
                                </button>
                              </OverflowTooltip>
                              {showPromptInlineStatus || leadTimeLabel ? (
                                <span className="dokod-matter-tl-group__top-meta">
                                  {showPromptInlineStatus ? (
                                    <span
                                      className="dokod-matter-tl-group__status"
                                      aria-hidden="true"
                                    >
                                      <TaskStatusIcon status={groupStatus} size={13} />
                                    </span>
                                  ) : null}
                                  {leadTimeLabel ? (
                                    <time className="dokod-matter-tl-time">{leadTimeLabel}</time>
                                  ) : null}
                                </span>
                              ) : null}
                            </div>
                          ) : null}

                          <div className="dokod-matter-tl-card" onClick={handleTaskCardClick}>
                            {primaryRows.map((primary, primaryIndex) => {
                              const task = liveThreadsById[primary.taskId] ?? tasksById.get(primary.taskId);
                              const showThinking = showsLiveProgress(primary);
                              const summaryLine = primary.statusLine;
                              const rowLocateLabel = primary.isLocatingStep
                                ? t("assistant.tasksRail.actions.locating")
                                : t("assistant.tasksRail.actions.locateInChat");
                              return (
                                <div
                                  key={primary.item.id}
                                  className="dokod-matter-tl-item dokod-matter-tl-card__entry"
                                  data-milestone-id={primary.item.id}
                                  data-task-thread-id={
                                    primary.isLatestForTask ? primary.taskId : undefined
                                  }
                                  data-locating={primary.isHighlighted ? "true" : undefined}
                                  onPointerEnter={(event) => {
                                    if (!primary.taskId) return;
                                    if (isMouseHoverPointer(event) && !primary.isDecision) {
                                      getHoverPrefetcher().schedule(`thread:${primary.taskId}`, () =>
                                        workbench.prefetchThread(primary.taskId),
                                      );
                                    }
                                  }}
                                  onPointerLeave={(event) => {
                                    if (
                                      event.pointerType === "mouse" &&
                                      primary.taskId &&
                                      !primary.isDecision
                                    ) {
                                      getHoverPrefetcher().cancel(`thread:${primary.taskId}`);
                                    }
                                  }}
                                  onPointerDown={(event) => {
                                    if (
                                      primary.taskId &&
                                      !primary.isDecision &&
                                      event.button === 0
                                    ) {
                                      getHoverPrefetcher().now(`thread:${primary.taskId}`, () =>
                                        workbench.prefetchThread(primary.taskId),
                                      );
                                    }
                                  }}
                                >
                                  <div className="dokod-matter-tl-card__task-row">
                                    <OverflowTooltip
                                      label={primary.item.title}
                                      targetSelector=".dokod-matter-tl-card__title"
                                    >
                                      <button
                                        type="button"
                                        disabled={!primary.clickable}
                                        className="dokod-matter-tl-card__task"
                                        data-open-task={primary.taskId && !primary.isDecision ? "" : undefined}
                                        onFocus={() => {
                                          if (primary.taskId && !primary.isDecision) {
                                            getHoverPrefetcher().now(`thread:${primary.taskId}`, () =>
                                              workbench.prefetchThread(primary.taskId),
                                            );
                                          }
                                        }}
                                        onClick={() => {
                                          if (primary.taskId) {
                                            selectTaskMilestone(primary);
                                          } else if (primary.isDecision && primary.canLocate) {
                                            void handleLocateMilestone(primary.item);
                                          }
                                        }}
                                      >
                                        <span className="dokod-matter-tl-card__lead">
                                          {primary.isDecision &&
                                          hasMultiplePrimary &&
                                          (primary.visualStatus === "running" ||
                                            primary.visualStatus === "failed") ? (
                                            <span
                                              className="dokod-matter-tl-card__status-icon"
                                              aria-hidden="true"
                                            >
                                              <TaskStatusIcon
                                                status={primary.visualStatus}
                                                size={13}
                                              />
                                            </span>
                                          ) : null}
                                          <span className="dokod-matter-tl-agent" aria-hidden="true">
                                            {primary.isDecision ? (
                                              <AskLinedIcon
                                                size={14}
                                                className={
                                                  primary.visualStatus === "waiting"
                                                    ? "dokod-matter-tl-ask-icon is-waiting"
                                                    : "dokod-matter-tl-ask-icon"
                                                }
                                              />
                                            ) : (
                                              <AssistantProfileAvatar size={14} />
                                            )}
                                          </span>
                                          <span className="dokod-matter-tl-card__title dokod-clamp-text">
                                            <SoftWrapText text={primary.item.title} />
                                          </span>
                                          {!primary.isDecision ? (
                                            <span
                                              className="dokod-matter-tl-card__status-icon"
                                              aria-hidden="true"
                                            >
                                              <TaskStatusIcon
                                                status={primary.visualStatus}
                                                size={14}
                                              />
                                            </span>
                                          ) : null}
                                        </span>
                                        <span className="dokod-matter-tl-card__meta">
                                          {(!origin || primaryIndex > 0) &&
                                          primary.timeLabel ? (
                                            <time className="dokod-matter-tl-time">
                                              {primary.timeLabel}
                                            </time>
                                          ) : null}
                                          {primary.clickable ? (
                                            <ChevronRightIcon
                                              size={13}
                                              aria-hidden
                                              className="dokod-matter-tl-card__chevron"
                                            />
                                          ) : null}
                                        </span>
                                      </button>
                                    </OverflowTooltip>
                                    {hasMultiplePrimary && primary.canLocate ? (
                                      <BareIconButton
                                        type="button"
                                        size="sm"
                                        sound={false}
                                        aria-busy={primary.isLocatingStep}
                                        aria-label={rowLocateLabel}
                                        className="dokod-matter-tl-inline-locate"
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          void handleLocateMilestone(primary.item);
                                        }}
                                      >
                                        {primary.isLocatingStep ? (
                                          <Spinner size={12} />
                                        ) : (
                                          <LocateCrosshairLinedIcon size={13} aria-hidden />
                                        )}
                                      </BareIconButton>
                                    ) : null}
                                  </div>

                                  {summaryLine || showThinking ? (
                                    <div
                                      className="dokod-matter-tl-card__summary"
                                      data-tone={primary.statusTone || undefined}
                                    >
                                      {primary.agentKey || showThinking ? (() => {
                                        const summaryAgentKey = primary.agentKey || task?.agentKey || "";
                                        const normalizedSummaryAgent = normalizeAgentKey(summaryAgentKey);
                                        return (
                                          <span
                                            className="dokod-matter-tl-card__summary-avatar mt-0.5 shrink-0"
                                            data-agent={normalizedSummaryAgent || undefined}
                                            aria-hidden="true"
                                          >
                                            {normalizedSummaryAgent === "codex" ? (
                                              <AgentMonoIcon
                                                agentKey={summaryAgentKey}
                                                label=""
                                                size={14}
                                              />
                                            ) : (
                                              <AgentAvatar
                                                agentKey={summaryAgentKey}
                                                label=""
                                                size={14}
                                              />
                                            )}
                                          </span>
                                        );
                                      })() : null}
                                      {showThinking ? (
                                        <MatterCardLiveProgress
                                          threadId={primary.taskId}
                                          runId={
                                            task?.progress?.runId ||
                                            task?.activity?.activeRun?.runId ||
                                            ""
                                          }
                                          startedAt={
                                            task?.progress?.runStartedAt ||
                                            task?.activity?.activeRun?.createdAt ||
                                            task?.progress?.workStartedAt ||
                                            primary.item.createdAt ||
                                            ""
                                          }
                                          lastActivityAt={task?.progress?.lastActivityAt || ""}
                                          waitingOnSubagent={task?.backgroundTasks?.some(
                                            (item) => item.kind === "subagent",
                                          )}
                                          active={visible}
                                        />
                                      ) : (
                                        <OverflowTooltip label={summaryLine}>
                                          <span className="dokod-clamp-text min-w-0">
                                            <SoftWrapText text={summaryLine} />
                                          </span>
                                        </OverflowTooltip>
                                      )}
                                    </div>
                                  ) : null}

                                  {renderDeliverables(primary)}
                                </div>
                              );
                            })}

                            {trailRows.length > 0 ? (
                              <details
                                className="dokod-matter-tl-trail-box"
                                open={hasHighlightedTrail ? true : undefined}
                              >
                                <summary className="dokod-matter-tl-trail-box__summary">
                                  <span className="dokod-matter-tl-trail-box__label">
                                    {isHandoff
                                      ? t("assistant.matters.timelineHandoff")
                                      : t("assistant.matters.timelineTrail")}
                                  </span>
                                  <span className="dokod-matter-tl-trail-box__detail">
                                    {isHandoff
                                      ? handoffAgents.join(" → ")
                                      : t("assistant.matters.timelineTrailCount", {
                                          count: trailRows.length,
                                        })}
                                  </span>
                                  <ChevronDownIcon
                                    size={13}
                                    aria-hidden
                                    className="dokod-matter-tl-trail-box__chevron"
                                  />
                                </summary>
                                <div className="dokod-matter-tl-trail-box__steps">
                                  {trailRows.map((step) => {
                                    const stepLocateLabel = step.isLocatingStep
                                      ? t("assistant.tasksRail.actions.locating")
                                      : t("assistant.tasksRail.actions.locateInChat");
                                    return (
                                      <div
                                        key={step.item.id}
                                        className="dokod-matter-tl-item dokod-matter-tl-trail-step"
                                        data-milestone-id={step.item.id}
                                        data-task-thread-id={
                                          step.isLatestForTask ? step.taskId : undefined
                                        }
                                        data-locating={step.isHighlighted ? "true" : undefined}
                                      >
                                        <div className="dokod-matter-tl-trail-step__row">
                                          <OverflowTooltip
                                            label={step.item.title}
                                            targetSelector=".dokod-matter-tl-trail-step__title"
                                          >
                                            <button
                                              type="button"
                                              disabled={!step.clickable}
                                              className="dokod-matter-tl-trail-step__head"
                                              onPointerEnter={(event) => {
                                                if (!step.taskId) return;
                                                if (isMouseHoverPointer(event) && !step.isDecision) {
                                                  getHoverPrefetcher().schedule(
                                                    `thread:${step.taskId}`,
                                                    () => workbench.prefetchThread(step.taskId),
                                                  );
                                                }
                                              }}
                                              onPointerLeave={(event) => {
                                                if (
                                                  event.pointerType === "mouse" &&
                                                  step.taskId &&
                                                  !step.isDecision
                                                ) {
                                                  getHoverPrefetcher().cancel(`thread:${step.taskId}`);
                                                }
                                              }}
                                              onClick={() => {
                                                if (step.taskId) {
                                                  selectTaskMilestone(step);
                                                } else if (step.isDecision && step.canLocate) {
                                                  void handleLocateMilestone(step.item);
                                                }
                                              }}
                                            >
                                              {step.visualStatus === "running" ||
                                              (!step.isDecision && step.visualStatus === "waiting") ||
                                              step.visualStatus === "later" ||
                                              step.visualStatus === "failed" ? (
                                                <span
                                                  className="dokod-matter-tl-trail-step__status"
                                                  aria-hidden="true"
                                                >
                                                  <TaskStatusIcon
                                                    status={step.visualStatus}
                                                    size={12}
                                                  />
                                                </span>
                                              ) : null}
                                              {step.isDecision || step.agentKey ? (
                                                <span
                                                  className="dokod-matter-tl-trail-step__agent"
                                                  data-agent={
                                                    step.isDecision
                                                      ? undefined
                                                      : normalizeAgentKey(step.agentKey) || undefined
                                                  }
                                                  aria-hidden="true"
                                                >
                                                  {step.isDecision ? (
                                                    <AskLinedIcon
                                                      size={13}
                                                      className={
                                                        step.visualStatus === "waiting"
                                                          ? "dokod-matter-tl-ask-icon is-waiting"
                                                          : "dokod-matter-tl-ask-icon"
                                                      }
                                                    />
                                                  ) : normalizeAgentKey(step.agentKey) === "codex" ? (
                                                    <AgentMonoIcon
                                                      agentKey={step.agentKey}
                                                      label=""
                                                      size={13}
                                                    />
                                                  ) : (
                                                    <AgentAvatar
                                                      agentKey={step.agentKey}
                                                      label=""
                                                      size={13}
                                                    />
                                                  )}
                                                </span>
                                              ) : null}
                                              <span className="dokod-matter-tl-trail-step__title dokod-clamp-text">
                                                <SoftWrapText text={step.item.title} />
                                              </span>
                                              {step.timeLabel ? (
                                                <time className="dokod-matter-tl-trail-step__time">
                                                  {step.timeLabel}
                                                </time>
                                              ) : null}
                                            </button>
                                          </OverflowTooltip>
                                          {step.canLocate ? (
                                            <BareIconButton
                                              type="button"
                                              size="sm"
                                              sound={false}
                                              aria-busy={step.isLocatingStep}
                                              aria-label={stepLocateLabel}
                                              className="dokod-matter-tl-inline-locate"
                                              onClick={(event) => {
                                                event.stopPropagation();
                                                void handleLocateMilestone(step.item);
                                              }}
                                            >
                                              {step.isLocatingStep ? (
                                                <Spinner size={12} />
                                              ) : (
                                                <LocateCrosshairLinedIcon size={13} aria-hidden />
                                              )}
                                            </BareIconButton>
                                          ) : null}
                                        </div>
                                        {step.statusLine ? (
                                          <OverflowTooltip label={step.statusLine}>
                                            <div
                                              className="dokod-matter-tl-trail-step__summary dokod-clamp-text"
                                              data-tone={step.statusTone || undefined}
                                            >
                                              <SoftWrapText text={step.statusLine} />
                                            </div>
                                          </OverflowTooltip>
                                        ) : null}
                                        {renderDeliverables(step)}
                                      </div>
                                    );
                                  })}
                                </div>
                              </details>
                            ) : null}
                          </div>
                        </div>
                      </article>
                    );
                    return (
                      <Fragment key={group.id}>
                        {stackedRows}
                        {groupArticle}
                      </Fragment>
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
          layer="nested"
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
                <OverflowTooltip
                  key={candidate.id}
                  label={candidateTitle}
                  targetSelector=".dokod-matter-merge-option__title"
                >
                  <button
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
                    onKeyDown={(event) => handleMergeOptionKeyDown(index, event)}
                    onClick={() => setMergeTargetId(candidate.id)}
                  >
                    <span className="dokod-matter-merge-option__title">{candidateTitle}</span>
                    {selected ? <CheckIcon size={14} aria-hidden /> : null}
                  </button>
                </OverflowTooltip>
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
      {hoveredFile ? (
        <MatterFileHoverPreviewPopover
          hoveredFile={hoveredFile}
          attachments={workbench.previewAttachments}
          onClearHoverTimers={clearFileHoverTimers}
          onScheduleHoverClose={scheduleFileHoverClose}
          onDismiss={dismissFileHover}
          onOpenFile={handleOpenFile}
        />
      ) : null}
    </div>
  );
});
