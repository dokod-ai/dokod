import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from "react";
import type { InboxItem, Computer } from "@dokod/sdk";
import {
  ArrowRightIcon,
  CloseIcon,
  CloudLinedIcon,
  FileTextIcon,
  GitPullRequestIcon,
  LaptopLinedIcon,
  PinIcon,
  RecentLinedIcon,
  SendToChatLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Button } from "@dokod/ui-system/components/button";
import { Empty, EmptyDescription } from "@dokod/ui-system/components/empty";
import { Popover, PopoverContent, PopoverTrigger } from "@dokod/ui-system/components/popover";
import { RollingNumber } from "@dokod/ui-system/components/rolling-number";
import { SearchInput } from "@dokod/ui-system/components/search-input";
import { SegmentBar, type SegmentBarItem } from "@dokod/ui-system/components/segment-bar";
import { Spinner } from "@dokod/ui-system/components/spinner";
import { StatusBadge, type StatusBadgeTone } from "@dokod/ui-system/components/status-badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@dokod/ui-system/components/tooltip";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useDokodI18n, type DokodLocale } from "../../../i18n";
import { splitWaitingStatus, useNeedsYouTasks, type NeedsYouTasks } from "../../../shared/needsYouTasks";
import { usePaneVisibility } from "../../../shared/useVisibleSnapshot";
import {
  formatCompactMessageTimestamp,
  parseMessageTimestampMs,
} from "../../../shared/chat/messageTimestamp";
import type { Thread } from "../domain/models";
import {
  computePinHubCounts,
  matchesPinHubQuery,
  nextPinHubTaskCursorToLoad,
  PIN_HUB_ALL_GROUP_LIMIT,
  PIN_HUB_SEARCH_THRESHOLD,
  resolvePinHubEmptyKey,
  resolvePinnedTaskTotalCount,
  slicePinHubAllGroup,
  splitHighlightSegments,
  type PinHubTab,
} from "../domain/pinHubAggregation";
import { inboxSuggestedAction } from "../../assistant/contract";
import { isLocalComputer } from "../../computer-directory/contract";

export interface ThreadPinnedBarProps {
  readonly identityKey?: unknown;
  readonly readOnly?: boolean;
  /** Account-wide pinned tasks for the unified Pin Hub (omitted in read-only mode). */
  readonly pinnedTasks?: readonly Thread[];
  readonly pinnedTasksLoaded?: boolean;
  readonly pinnedTasksTotalCount?: number;
  readonly pinnedTasksHasMore?: boolean;
  readonly pinnedTasksNextCursor?: string;
  readonly pinnedTasksLoading?: boolean;
  readonly pinnedTasksError?: string;
  readonly workspaces?: readonly Computer[];
  readonly onOpenTask?: (threadId: string) => void;
  readonly onUnpinTask?: (threadId: string) => void;
  readonly onLoadMoreTasks?: () => void;
  /** Account-wide pinned inbox items for the unified Pin Hub (omitted in read-only mode). */
  readonly pinnedInboxItems?: readonly InboxItem[];
  readonly onOpenInbox?: (itemId: string) => void;
  readonly onUnpinInbox?: (item: InboxItem) => void;
  /** Called whenever popover opens so parent can ensure pinned tasks/inbox lists are fresh. */
  readonly onOpenHub?: () => void;
  /** Called whenever popover open state changes so parent can pause closed/hidden refreshes. */
  readonly onOpenChange?: (open: boolean) => void;
}

const topbarSurfaceClass =
  "pointer-events-auto inline-flex h-7 min-w-0 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-[7px] px-2 text-[12px] font-medium leading-none text-[var(--text-secondary)] transition-[background-color,color,transform] duration-[var(--duration-tactile)] hover:bg-[var(--transparency-hover)] hover:text-[var(--text-primary)] active:scale-[0.98] aria-expanded:bg-[var(--nav-active-bg)] aria-expanded:text-[var(--text-primary)]";

function closeAnyOpenContextMenu(): void {
  if (typeof document === "undefined") return;
  const openMenu = document.querySelector<HTMLElement>(
    '[data-slot="context-menu-content"][data-state="open"], [data-slot="dropdown-menu-content"][data-state="open"], [role="menu"][data-state="open"]',
  );
  if (!openMenu) return;
  openMenu.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
}

function jumpButtons(container: HTMLElement) {
  return Array.from(container.querySelectorAll<HTMLButtonElement>("[data-pin-jump]"));
}

function navigatePins(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented || isImeKeyboardEvent(event) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const target = event.target as HTMLElement;
  const search = target instanceof HTMLInputElement;
  if (event.key === "Enter" && search) {
    event.preventDefault();
    jumpButtons(event.currentTarget)[0]?.click();
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  const buttons = jumpButtons(event.currentTarget);
  if (!buttons.length) return;
  event.preventDefault();
  const index = buttons.findIndex((button) => button.closest("li")?.contains(target));
  const down = event.key === "ArrowDown";
  if (!down && index === 0) {
    const input = event.currentTarget.querySelector("input");
    if (input) {
      input.focus();
      return;
    }
  }
  const step = down ? 1 : -1;
  const next = index < 0 ? (down ? 0 : buttons.length - 1) : (index + step + buttons.length) % buttons.length;
  buttons[next]?.focus();
}

function HighlightedText({ text, query }: { readonly text: string; readonly query: string }) {
  const segments = splitHighlightSegments(text, query);
  if (segments.length === 1 && !segments[0]?.match) {
    return <>{text}</>;
  }
  return (
    <>
      {segments.map((segment, idx) =>
        segment.match ? (
          <mark key={idx} className="chat-pin-hub-hl">
            {segment.text}
          </mark>
        ) : (
          <span key={idx}>{segment.text}</span>
        ),
      )}
    </>
  );
}

type TaskVisualKind = "running" | "waiting" | "later" | "done" | "failed";

function classifyPinnedTaskStatus(thread: Thread, needsYou: NeedsYouTasks): TaskVisualKind {
  const state = thread.progress?.state;
  if (state === "working") return "running";
  if (state === "waiting") return splitWaitingStatus(state, thread.id, needsYou);
  return "done";
}

function resolveTaskTitle(thread: Thread, fallback: string): string {
  const direct = thread.title?.trim();
  if (direct) return direct;
  const firstPrompt = thread.preview?.firstRunInput?.excerpt?.trim();
  if (firstPrompt) return firstPrompt;
  return fallback;
}

function resolveInboxTitle(item: InboxItem, t: ReturnType<typeof useDokodI18n>["t"]): string {
  const suggested = inboxSuggestedAction(item, t);
  if (suggested) return suggested;
  const { facts } = item;
  const candidates = [
    facts.ownerNote?.title,
    facts.guestNote?.title,
    facts.guestNote?.body,
    facts.chatMessage?.chatName,
    facts.chatMessage?.senderName,
    facts.chatMessage?.text,
    facts.automationRun?.automationTitle,
    facts.agentPost?.title,
  ];
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed) return trimmed;
  }
  return t("assistant.inbox.origins.inboxFallback");
}

type InboxVisualKind = "pr" | "im" | "note" | "calendar" | "automation";

function classifyInboxVisual(item: InboxItem): InboxVisualKind {
  if (item.facts.pullRequest || item.originRef === "github-pr") return "pr";
  if (item.facts.chatMessage || item.originRef === "slack-channel" || item.originRef === "feishu-chat" || item.originRef === "lark-chat") return "im";
  if (item.facts.calendarInvitation || item.facts.calendarConflict) return "calendar";
  if (item.facts.automationRun) return "automation";
  return "note";
}

function resolveInboxSourceLabel(item: InboxItem, t: ReturnType<typeof useDokodI18n>["t"]): string {
  if (item.originKind === "user") return t("assistant.inbox.ownerNote");
  if (item.originKind === "guest") return t("assistant.inbox.guestNote");
  if (item.originKind === "agent") return t("assistant.inbox.origins.assistant");
  if (item.originKind === "automation") return t("assistant.inbox.origins.automation");
  switch (item.originRef) {
    case "github-pr":
      return item.facts.pullRequest?.number
        ? `${t("assistant.inbox.origins.githubPr")} #${item.facts.pullRequest.number}`
        : t("assistant.inbox.origins.githubPr");
    case "gmail":
      return t("assistant.inbox.origins.gmail");
    case "outlook-mail":
      return t("assistant.inbox.origins.outlookMail");
    case "google-calendar":
      return t("assistant.inbox.origins.googleCalendar");
    case "outlook-calendar":
      return t("assistant.inbox.origins.outlookCalendar");
    case "slack-channel":
      return t("assistant.inbox.origins.slackChannel");
    case "feishu-chat":
      return t("assistant.inbox.origins.feishuChat");
    case "lark-chat":
      return t("assistant.inbox.origins.larkChat");
    default:
      return t("assistant.inbox.origins.inboxFallback");
  }
}

function formatCompactRelativeTime(
  ms: number,
  locale: DokodLocale,
  t: ReturnType<typeof useDokodI18n>["t"],
): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return t("agent.tasks.time.now");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return t("agent.tasks.time.minutes", { count: diffMin });
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return t("agent.tasks.time.hours", { count: diffHours });
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return t("agent.tasks.time.days", { count: diffDays });
  return formatCompactMessageTimestamp(ms, locale);
}

export const ThreadPinnedBar = memo(function ThreadPinnedBar(props: ThreadPinnedBarProps) {
  const {
    readOnly = false,
    pinnedTasks = [],
    pinnedTasksLoaded = false,
    pinnedTasksTotalCount,
    pinnedTasksHasMore = false,
    pinnedTasksNextCursor = "",
    pinnedTasksLoading = false,
    pinnedTasksError = "",
    pinnedInboxItems = [],
    onOpenTask,
    onOpenInbox,
    onOpenHub,
    onOpenChange,
    onLoadMoreTasks,
  } = props;
  const { t } = useDokodI18n();
  const paneVisible = usePaneVisibility();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<PinHubTab>("all");
  const [query, setQuery] = useState("");
  const [paneBoundary, setPaneBoundary] = useState<HTMLElement | null>(null);
  const barParentRef = useRef<HTMLElement | null>(null);
  const barRef = useCallback((node: HTMLDivElement | null) => {
    if (node?.parentElement) {
      barParentRef.current = node.parentElement;
    }
    setPaneBoundary(
      node?.closest<HTMLElement>(".chat-pane") ??
        node?.closest<HTMLElement>(".dokod-workbench-column") ??
        null,
    );
  }, []);
  const searchRef = useRef<HTMLInputElement>(null);
  const pointerOpen = useRef(false);
  const lastRequestedTaskCursorRef = useRef<string | null>(null);

  const unifiedMode = !readOnly && (onOpenTask !== undefined || onOpenInbox !== undefined);
  const hasMorePinnedTasks = Boolean(pinnedTasksNextCursor) || pinnedTasksHasMore;
  const activePinnedTasks = useMemo(
    () => (unifiedMode ? pinnedTasks.filter((task) => task.status !== "closed" && task.status !== "deleted" && task.pinned === true) : []),
    [pinnedTasks, unifiedMode],
  );
  const activePinnedInbox = useMemo(
    () => (unifiedMode ? pinnedInboxItems.filter((item) => item.state === "active" && item.pinned === true) : []),
    [pinnedInboxItems, unifiedMode],
  );

  const taskCount = unifiedMode
    ? resolvePinnedTaskTotalCount(pinnedTasksTotalCount, activePinnedTasks.length, !pinnedTasksLoaded || hasMorePinnedTasks)
    : 0;
  const counts = useMemo(
    () =>
      computePinHubCounts({
        taskCount,
        inboxCount: activePinnedInbox.length,
      }),
    [activePinnedInbox.length, taskCount],
  );

  // Auto-load remaining pinned task pages when the Pin Hub is opened and cursor advances.
  useEffect(() => {
    if (!open) {
      lastRequestedTaskCursorRef.current = null;
      return;
    }
    if (!onLoadMoreTasks) return;
    const cursorKey = nextPinHubTaskCursorToLoad({
      open,
      unifiedMode,
      nextCursor: pinnedTasksNextCursor,
      hasMore: pinnedTasksHasMore,
      loading: pinnedTasksLoading,
      error: pinnedTasksError,
      lastRequestedCursor: lastRequestedTaskCursorRef.current,
    });
    if (!cursorKey) return;
    lastRequestedTaskCursorRef.current = cursorKey;
    onLoadMoreTasks();
  }, [
    open,
    unifiedMode,
    pinnedTasksNextCursor,
    pinnedTasksHasMore,
    pinnedTasksLoading,
    pinnedTasksError,
    onLoadMoreTasks,
  ]);

  useEffect(() => {
    if (!paneVisible && open) {
      setOpen(false);
    }
  }, [open, paneVisible]);

  useEffect(() => {
    if (counts.all > 0 || !open) return;
    setOpen(false);
    if (typeof document === "undefined" || pointerOpen.current) return;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const fallback = barParentRef.current?.parentElement?.querySelector<HTMLElement>(
      'button:not([disabled]):not([tabindex="-1"])',
    );
    fallback?.focus({ preventScroll: true });
  }, [counts.all, open]);

  useEffect(() => {
    onOpenChange?.(open);
    return () => {
      if (open) onOpenChange?.(false);
    };
  }, [onOpenChange, open]);

  const handleOpenChange = useCallback(
    (next: boolean) => {
      if (next) {
        setQuery("");
        onOpenHub?.();
      }
      setOpen(next);
    },
    [onOpenHub],
  );

  const handleOpenTask = useCallback(
    (threadId: string) => {
      closeAnyOpenContextMenu();
      playUiSound("tick", { volume: 0.65 });
      setOpen(false);
      onOpenTask?.(threadId);
    },
    [onOpenTask],
  );

  const handleOpenInbox = useCallback(
    (itemId: string) => {
      closeAnyOpenContextMenu();
      playUiSound("tick", { volume: 0.65 });
      setOpen(false);
      onOpenInbox?.(itemId);
    },
    [onOpenInbox],
  );

  if (counts.all === 0) return null;

  const title = t("agent.conversation.pins.title");

  return (
    <div
      ref={barRef}
      className="chat-pinned-bar"
      data-count="hub"
    >
      <Popover open={open} onOpenChange={handleOpenChange}>
        <Tooltip>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <button
                type="button"
                className={`${topbarSurfaceClass} group cursor-pointer focus-visible:outline-none focus-visible:shadow-[var(--focus-halo)]`}
                aria-label={t("agent.conversation.pins.countAria", { count: counts.all })}
                onClick={(event) => {
                  pointerOpen.current = event.detail > 0;
                }}
              >
                <PinIcon
                  size={14}
                  strokeWidth={1.4}
                  viewBox="2.5 0 19 24"
                  preserveAspectRatio="none"
                  aria-hidden
                  className="translate-y-[0.5px] shrink-0 text-[var(--text-tertiary)] transition-colors duration-[var(--duration-tactile)] group-hover:text-inherit group-aria-expanded:text-inherit"
                />
                <span className="text-[var(--text-tertiary)] tabular-nums transition-colors duration-[var(--duration-tactile)] group-hover:text-inherit group-aria-expanded:text-inherit">
                  <RollingNumber value={counts.all} identityKey={props.identityKey} />
                </span>
              </button>
            </PopoverTrigger>
          </TooltipTrigger>
          {!open && (
            <TooltipContent side="bottom" align="end">
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <span>{t("agent.conversation.pins.tooltipTasks", { count: counts.tasks })}</span>
                <span aria-hidden className="opacity-45">/</span>
                <span>{t("agent.conversation.pins.tooltipInbox", { count: counts.inbox })}</span>
              </span>
            </TooltipContent>
          )}
        </Tooltip>
        <PopoverContent
          aria-label={title}
          align="end"
          side="bottom"
          sideOffset={8}
          collisionBoundary={paneBoundary}
          collisionPadding={12}
          onOpenAutoFocus={(event) => {
            if (pointerOpen.current) {
              event.preventDefault();
              (event.target as HTMLElement).focus({ preventScroll: true });
            }
          }}
          onEscapeKeyDown={(event) => {
            if (isImeKeyboardEvent(event)) {
              event.preventDefault();
              return;
            }
            if (query) {
              event.preventDefault();
              setQuery("");
              searchRef.current?.focus();
            }
          }}
          onKeyDown={navigatePins}
          className="chat-pin-hub-popover w-[min(384px,calc(100vw-24px),var(--radix-popover-content-available-width,384px))] max-h-[min(520px,var(--radix-popover-content-available-height,75dvh))] gap-0 overflow-hidden p-0"
        >
          <PinHubContent
            {...props}
            unifiedMode={unifiedMode}
            activePinnedTasks={activePinnedTasks}
            activePinnedInbox={activePinnedInbox}
            counts={counts}
            tab={tab}
            setTab={setTab}
            query={query}
            setQuery={setQuery}
            searchRef={searchRef}
            onClose={() => setOpen(false)}
            onOpenTask={handleOpenTask}
            onOpenInbox={handleOpenInbox}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
});

function PinHubContent(
  props: ThreadPinnedBarProps & {
    readonly unifiedMode: boolean;
    readonly activePinnedTasks: readonly Thread[];
    readonly activePinnedInbox: readonly InboxItem[];
    readonly counts: ReturnType<typeof computePinHubCounts>;
    readonly tab: PinHubTab;
    readonly setTab: (tab: PinHubTab) => void;
    readonly query: string;
    readonly setQuery: (query: string) => void;
    readonly searchRef: RefObject<HTMLInputElement | null>;
    readonly onClose: () => void;
    readonly onOpenTask: (threadId: string) => void;
    readonly onOpenInbox: (itemId: string) => void;
  },
) {
  const {
    pinnedTasksLoading = false,
    readOnly = false,
    unifiedMode,
    activePinnedTasks,
    activePinnedInbox,
    workspaces = [],
    counts,
    tab: selectedTab,
    setTab,
    query,
    setQuery,
    searchRef,
    onClose,
    onOpenTask,
    onUnpinTask,
    onOpenInbox,
    onUnpinInbox,
  } = props;
  const { locale, t } = useDokodI18n();
  // With one kind of pin there is nothing to choose between: list it without tabs, labels or counts.
  const soleKind: PinHubTab | null =
    counts.tasks > 0 && counts.inbox === 0 ? "tasks" : counts.inbox > 0 && counts.tasks === 0 ? "inbox" : null;
  const tab = soleKind ?? selectedTab;

  const computerById = useMemo(() => {
    const map = new Map<string, Computer>();
    for (const workspace of workspaces) {
      map.set(workspace.computerId, workspace);
    }
    return map;
  }, [workspaces]);

  const needsYou = useNeedsYouTasks();
  const taskEntries = useMemo(() => {
    return activePinnedTasks.map((thread) => {
      const title = resolveTaskTitle(thread, t("agent.tasks.untitledTask"));
      const visualStatus = classifyPinnedTaskStatus(thread, needsYou);
      const statusLabel =
        visualStatus === "running"
          ? t("agent.conversation.pins.statusRunning")
          : visualStatus === "waiting"
            ? t("agent.conversation.pins.statusWaiting")
          : visualStatus === "later"
            ? t("agent.tasks.trailing.later")
            : visualStatus === "failed"
              ? t("agent.conversation.pins.statusFailed")
              : t("agent.conversation.pins.statusDone");
      const workspace = thread.workspaceComputerId ? computerById.get(thread.workspaceComputerId) : undefined;
      const isLocal = Boolean(workspace && isLocalComputer(workspace.kind));
      const computerLabel = isLocal
        ? workspace?.name?.trim() || t("assistant.tasksRail.environment.local")
        : workspace?.name?.trim() || t("assistant.tasksRail.environment.cloud");
      const ms = parseMessageTimestampMs(thread.progress?.lastActivityAt || thread.createdAt);
      const searchable = `${title} ${statusLabel} ${computerLabel}`;
      return { thread, title, visualStatus, statusLabel, isLocal, computerLabel, ms, searchable };
    });
  }, [activePinnedTasks, computerById, needsYou, t]);

  const inboxEntries = useMemo(() => {
    return activePinnedInbox.map((item) => {
      const title = resolveInboxTitle(item, t);
      const visual = classifyInboxVisual(item);
      const sourceLabel = resolveInboxSourceLabel(item, t);
      const statusLabel = item.unread
        ? t("agent.conversation.pins.statusUnread")
        : t("agent.conversation.pins.statusRead");
      const ms = parseMessageTimestampMs(item.displayAt || item.occurredAt || item.updatedAt);
      const searchable = `${title} ${sourceLabel} ${statusLabel}`;
      return { item, title, visual, sourceLabel, statusLabel, ms, searchable };
    });
  }, [activePinnedInbox, t]);

  const trimmedQuery = query.trim();
  const hasQuery = trimmedQuery.length > 0;
  const showSearch = counts.all >= PIN_HUB_SEARCH_THRESHOLD || hasQuery;

  const filteredTasks = useMemo(
    () => (hasQuery ? taskEntries.filter((entry) => matchesPinHubQuery(entry.searchable, trimmedQuery, locale)) : taskEntries),
    [hasQuery, locale, taskEntries, trimmedQuery],
  );
  const filteredInbox = useMemo(
    () => (hasQuery ? inboxEntries.filter((entry) => matchesPinHubQuery(entry.searchable, trimmedQuery, locale)) : inboxEntries),
    [hasQuery, inboxEntries, locale, trimmedQuery],
  );

  const segmentItems = useMemo<readonly SegmentBarItem<PinHubTab>[]>(
    () => [
      {
        value: "all",
        label: t("agent.conversation.pins.tabsAll"),
        count: counts.all,
        className: "flex-auto px-2",
      },
      {
        value: "tasks",
        label: t("agent.conversation.pins.tabsTasks"),
        count: counts.tasks,
        className: "flex-auto px-2",
      },
      {
        value: "inbox",
        label: t("agent.conversation.pins.tabsInbox"),
        count: counts.inbox,
        className: "flex-auto px-2",
      },
    ],
    [counts.all, counts.inbox, counts.tasks, t],
  );

  const renderUnpinAction = (disabled: boolean, onClick: () => void) => {
    if (readOnly) return null;
    const label = t("agent.conversation.pins.unpin");
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <BareIconButton
            size="md"
            className="chat-pin-hub-unpin"
            aria-label={label}
            disabled={disabled}
            onClick={(event) => {
              event.stopPropagation();
              const row = event.currentTarget.closest("li");
              if (row) {
                const next = row.nextElementSibling ?? row.previousElementSibling;
                (next?.querySelector<HTMLButtonElement>("[data-pin-jump]") ?? searchRef.current)?.focus();
              }
              onClick();
            }}
          >
            <PinIcon aria-hidden size={14} className="size-3.5" />
          </BareIconButton>
        </TooltipTrigger>
        <TooltipContent side="left">{label}</TooltipContent>
      </Tooltip>
    );
  };

  const renderTaskRow = (entry: (typeof taskEntries)[number]) => {
    const statusTone: StatusBadgeTone =
      entry.visualStatus === "running"
        ? "running"
        : entry.visualStatus === "waiting"
          ? "warn"
          : entry.visualStatus === "later"
            ? "idle"
          : entry.visualStatus === "failed"
            ? "err"
            : "ok";
    const timeText = formatCompactRelativeTime(entry.ms, locale, t);
    return (
      <li key={`task:${entry.thread.id}`} className="chat-pin-hub-item">
        <button
          type="button"
          data-pin-jump=""
          className="chat-pin-hub-item-btn"
          aria-label={t("agent.conversation.pins.openTaskAria", { title: entry.title })}
          onClick={() => onOpenTask(entry.thread.id)}
        >
          <span className="chat-pin-hub-icon" aria-hidden>
            {entry.isLocal ? <LaptopLinedIcon size={14} /> : <CloudLinedIcon size={14} />}
          </span>
          <span className="chat-pin-hub-main">
            <span className="chat-pin-hub-line1">
              <span className="chat-pin-hub-title type-small-strong">
                <HighlightedText text={entry.title} query={trimmedQuery} />
              </span>
              {timeText && <span className="chat-pin-hub-time type-meta">{timeText}</span>}
            </span>
            <span className="chat-pin-hub-line2">
              <StatusBadge
                size="sm"
                tone={statusTone}
                label={<HighlightedText text={entry.statusLabel} query={trimmedQuery} />}
              />
              <span className="chat-pin-hub-snip type-meta">
                <HighlightedText text={entry.computerLabel} query={trimmedQuery} />
              </span>
            </span>
          </span>
        </button>
        {onUnpinTask && renderUnpinAction(false, () => onUnpinTask(entry.thread.id))}
      </li>
    );
  };

  const renderInboxRow = (entry: (typeof inboxEntries)[number]) => {
    const srcIcon =
      entry.visual === "pr" ? (
        <GitPullRequestIcon size={14} />
      ) : entry.visual === "im" ? (
        <SendToChatLinedIcon size={14} />
      ) : entry.visual === "calendar" || entry.visual === "automation" ? (
        <RecentLinedIcon size={14} />
      ) : (
        <FileTextIcon size={14} />
      );
    const statusTone: StatusBadgeTone = entry.item.unread ? "info" : "idle";
    const timeText = formatCompactRelativeTime(entry.ms, locale, t);
    return (
      <li key={`inbox:${entry.item.id}`} className="chat-pin-hub-item">
        <button
          type="button"
          data-pin-jump=""
          className="chat-pin-hub-item-btn"
          aria-label={t("agent.conversation.pins.openInboxAria", { title: entry.title })}
          onClick={() => onOpenInbox(entry.item.id)}
        >
          <span className="chat-pin-hub-icon" aria-hidden>
            {srcIcon}
          </span>
          <span className="chat-pin-hub-main">
            <span className="chat-pin-hub-line1">
              <span className="chat-pin-hub-title type-small-strong">
                <HighlightedText text={entry.title} query={trimmedQuery} />
              </span>
              {timeText && <span className="chat-pin-hub-time type-meta">{timeText}</span>}
            </span>
            <span className="chat-pin-hub-line2">
              <StatusBadge
                size="sm"
                tone={statusTone}
                label={<HighlightedText text={entry.statusLabel} query={trimmedQuery} />}
              />
              <span className="chat-pin-hub-snip type-meta">
                <HighlightedText text={entry.sourceLabel} query={trimmedQuery} />
              </span>
            </span>
          </span>
        </button>
        {onUnpinInbox && renderUnpinAction(false, () => onUnpinInbox(entry.item))}
      </li>
    );
  };

  const renderAllGroup = <T,>(
    label: string,
    targetTab: PinHubTab,
    items: readonly T[],
    displayTotal: number,
    renderRow: (item: T) => ReactNode,
  ) => {
    if (items.length === 0) return null;
    const capped = slicePinHubAllGroup(items, PIN_HUB_ALL_GROUP_LIMIT);
    const effectiveTotal = Math.max(displayTotal, items.length);
    return (
      <div className="chat-pin-hub-group" key={targetTab}>
        <div className="chat-pin-hub-group-label type-meta-strong">
          <span>{label}</span>
          <span className="font-mono type-meta tabular-nums">{effectiveTotal}</span>
        </div>
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0" role="list">
          {capped.visible.map(renderRow)}
        </ul>
        {effectiveTotal > PIN_HUB_ALL_GROUP_LIMIT && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="mt-0.5 self-end text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            onClick={() => setTab(targetTab)}
          >
            <span className="tabular-nums">{t("agent.conversation.pins.viewAllGroup", { count: effectiveTotal })}</span>
            <ArrowRightIcon size={12} aria-hidden />
          </Button>
        )}
      </div>
    );
  };

  let bodyContent: ReactNode = null;
  if (tab === "all") {
    const groups = [
      renderAllGroup(
        t("agent.conversation.pins.groupTasks"),
        "tasks",
        filteredTasks,
        hasQuery ? filteredTasks.length : counts.tasks,
        renderTaskRow,
      ),
      renderAllGroup(
        t("agent.conversation.pins.groupInbox"),
        "inbox",
        filteredInbox,
        hasQuery ? filteredInbox.length : counts.inbox,
        renderInboxRow,
      ),
    ].filter(Boolean);
    bodyContent = groups.length > 0 ? groups : null;
  } else if (tab === "tasks") {
    bodyContent =
      filteredTasks.length > 0 ? (
        <div className="chat-pin-hub-group">
          <ul className="m-0 flex list-none flex-col gap-0.5 p-0" role="list">
            {filteredTasks.map(renderTaskRow)}
          </ul>
          {pinnedTasksLoading && (
            <div className="flex items-center justify-center py-2" role="status" aria-busy="true">
              <Spinner size={14} />
            </div>
          )}
        </div>
      ) : null;
  } else if (tab === "inbox") {
    bodyContent =
      filteredInbox.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-0.5 p-0" role="list">
          {filteredInbox.map(renderInboxRow)}
        </ul>
      ) : null;
  }

  const showInitialTaskLoading =
    bodyContent === null &&
    pinnedTasksLoading &&
    !hasQuery &&
    (tab === "tasks" || (tab === "all" && counts.tasks > 0));

  return (
    <>
      <div className="chat-pin-hub-head">
        <div className="chat-pin-hub-top-row">
          <span className="inline-flex min-w-0 items-center gap-1.5 type-small-strong text-[var(--text-primary-strong)]">
            <PinIcon size={14} aria-hidden className="shrink-0 text-[var(--text-secondary)]" />
            <span className="truncate">{t("agent.conversation.pins.title")}</span>
          </span>
          <BareIconButton
            size="md"
            aria-label={t("agent.conversation.pins.closeAria")}
            onClick={onClose}
          >
            <CloseIcon size={14} aria-hidden className="size-3.5" />
          </BareIconButton>
        </div>

        {unifiedMode && !soleKind && (
          <SegmentBar<PinHubTab>
            ariaLabel={t("agent.conversation.pins.tabsAria")}
            size="compact"
            width="auto"
            className="w-full"
            value={tab}
            onValueChange={setTab}
            segments={segmentItems}
          />
        )}

        {showSearch && (
          <SearchInput
            ref={searchRef}
            value={query}
            onValueChange={setQuery}
            size="sm"
            aria-label={t("agent.conversation.pins.search")}
            placeholder={t("agent.conversation.pins.search")}
            clearLabel={t("common.commandPalette.clearAriaLabel")}
          />
        )}
      </div>

      <div className="chat-pin-hub-body">
        {bodyContent ??
          (showInitialTaskLoading ? (
            <div className="flex items-center justify-center py-8" role="status" aria-busy="true">
              <Spinner size={16} />
            </div>
          ) : (
            <Empty role="status" className="gap-1.5 px-4 py-8">
              <EmptyDescription className="type-meta text-[var(--text-tertiary)]">
                {t(resolvePinHubEmptyKey(tab, hasQuery))}
              </EmptyDescription>
            </Empty>
          ))}
      </div>
    </>
  );
}
