import { useCopyFeedback } from "../../../shared/useCopyFeedback";
import { useShortcuts } from "../../../shared/useShortcuts";
import { createContext, memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode, type TransitionEvent as ReactTransitionEvent } from "react";
import "./assistant.css";
import { useService } from "@dokod/infra/di";
import { Button } from "@dokod/ui-system/components/button";
import { RollingNumber, RollingText } from "@dokod/ui-system/components/rolling-number";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@dokod/ui-system/components/context-menu";
import { ConfirmPopover } from "../../../shared/ConfirmPopover";
import { OverflowTooltip } from "@dokod/ui-system/components/tooltip";
import { playUiSound } from "@dokod/ui-system/sound";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import {
  CheckAllLinedIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  GitHubBrandIcon,
  GmailBrandIcon,
  GoogleCalendarBrandIcon,
  LarkBrandIcon,
  LocateCrosshairLinedIcon,
  PinIcon,
  RefreshIcon,
  SendToChatLinedIcon,
  SlackBrandIcon,
  FiltersLinedIcon,
  WarningLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { ArchiveHistoryIcon } from "../../../shared/WorkbenchSurfaceIcons";
import type { InboxConnectorStatus, InboxItem, InboxItemState } from "@dokod/sdk";
import { useDokodI18n, type DokodTranslateFn } from "../../../i18n";
import { useActionPreview } from "../../../shared/actionPreview";
import { previewInComposer } from "../../../shared/chat/composerPreview";
import { hasConnectedImChannel } from "../../../shared/imConnectionState";
import {
  markInboxHasArchivedFlag,
  shouldShowInboxOnboardingEmpty,
} from "../../../shared/uxDiscoveryGuidance";
import { IAgentWorkbench, type AgentWorkbenchService } from "../../agent/contract";
import { observeDocumentVisibility, useVisibleInterval } from "../../../shared/useVisibleInterval";
import { useHoverGlider } from "../../../shared/useHoverGlider";
import { usePaneSnapshot, usePaneVisibility, useVisibleSnapshot } from "../../../shared/useVisibleSnapshot";
import { ListLoadingSkeleton } from "../../../shared/LoadingSkeleton";
import { channelPresentation } from "../../../shared/channelPresentation";
import { QuickTooltip } from "../../../shared/QuickTooltip";
import { shouldSkipBackgroundPreload } from "../../../shared/fileContentPreloadCache";
import { scheduleDeferredWhenVisible } from "../../../shared/deferredForegroundTask";
import { preloadInboxItemDetailDrawer } from "./InboxItemDetailDrawerGate";
import { InboxSettingsDialog, preloadInboxSettingsContent } from "./InboxSettingsDialog";
import {
  IAssistantInbox,
  IAssistantInboxSettings,
  IAssistantService,
  IPullRequestViewerService,
  inboxItemMentionMarkdown,
  type AssistantSettingsSection,
} from "../contract";
import type { InboxTaskBacklink } from "../domain/inboxTaskBacklinks";
import { archiveUndoKey } from "../domain/archiveUndo";
import { ArchivedRowNotice, useArchivedRows, withArchivedRows, type ArchivePress } from "./ArchivedRows";
import { INBOX_HOVER_READ_DWELL_MS, isInboxRowUnread, shouldDismissInboxUnreadOnHover } from "../domain/inboxRowState";
import {
  createInboxClock,
  formatLocalDateKey,
  localDateKeyToNoonMs,
  type InboxClock,
} from "../domain/inboxClock";
import {
  AssistantPanelHeaderActions,
  useAssistantPanelActiveTab,
  useAssistantPanelHeaderContext,
  useAssistantPanelVisible,
} from "./AssistantHomeLayout";
import { ArchiveAllPreviewAnchor } from "./ArchiveAllPreviewAnchor";
import { describeInboxItem, INBOX_ORIGIN_ASSET_ID, type InboxEmphasis } from "./inboxCard";
import { inboxHandoffContent } from "./inboxHandoff";
import { inboxQuoteSource, locateInboxQuoteSource, type OpenRouterThread } from "./inboxQuoteSource";
import { useRailScrollFade } from "./useRailScrollFade";
import {
  connectorLabel,
  formatInboxTime,
  githubAvatarUrl,
  inboxItemAllowsUpcomingTime,
  InboxPersonAvatar,
  originMeta,
  PullRequestDiffStat,
  pullRequestGlyphIcon,
  PullRequestTarget,
} from "./inboxOrigin";

function reconnectLabel(connectors: readonly InboxConnectorStatus[], t: DokodTranslateFn): string {
  const broken = connectors.filter(connector => connector.connected && connector.needsReconnect);
  if (!broken.length) return "";
  return broken.map(connector => connectorLabel(connector.kind, t)).join(t("assistant.inbox.listSeparator"));
}

export function InboxEmptyState({
  connectedConnectors,
  onOpenConnectors,
  showConnectAction = false,
  t,
}: {
  connectedConnectors: readonly InboxConnectorStatus[];
  onOpenConnectors(): void;
  showConnectAction?: boolean;
  t: DokodTranslateFn;
}) {
  const hasConnected = connectedConnectors.length > 0;
  const connectedNames = connectedConnectors
    .map(connector => connectorLabel(connector.kind, t))
    .join(t("assistant.inbox.listSeparator"));
  const shouldShowConnectButton = !hasConnected && showConnectAction;

  return (
    <div
      className="dokod-inbox-empty"
      data-testid="inbox-empty-state"
      data-onboarding={shouldShowConnectButton ? "true" : "false"}
    >
      <div className="dokod-inbox-empty-inner">
        <QuickTooltip label={hasConnected ? t("assistant.inbox.manageConnectors") : t("assistant.inbox.connectExternalServices")}>
          <button
            type="button"
            className="dokod-inbox-empty-stage"
            aria-label={hasConnected ? t("assistant.inbox.manageConnectors") : t("assistant.inbox.connectExternalServices")}
            onClick={() => {
              playUiSound("tick");
              onOpenConnectors();
            }}
          >
            <span className="dokod-inbox-empty-track" aria-hidden="true" />
            <span className="dokod-inbox-empty-nodes" aria-hidden="true">
              <span className="dokod-inbox-empty-node dokod-inbox-empty-node--far">
                <SlackBrandIcon size={14} />
              </span>
              <span className="dokod-inbox-empty-node dokod-inbox-empty-node--near">
                <GmailBrandIcon size={15} />
              </span>
              <span className="dokod-inbox-empty-node dokod-inbox-empty-node--center">
                <GitHubBrandIcon size={19} />
              </span>
              <span className="dokod-inbox-empty-node dokod-inbox-empty-node--near">
                <GoogleCalendarBrandIcon size={15} />
              </span>
              <span className="dokod-inbox-empty-node dokod-inbox-empty-node--far">
                <LarkBrandIcon size={14} />
              </span>
            </span>
          </button>
        </QuickTooltip>

        <div className="dokod-inbox-empty-copy" role="status">
          <p className="dokod-inbox-empty-desc">
            {hasConnected
              ? t("assistant.inbox.emptyConnectedDescription", { names: connectedNames })
              : t("assistant.inbox.emptyDescription")}
          </p>
          {shouldShowConnectButton ? (
            <div className="dokod-inbox-empty-actions">
              <Button
                type="button"
                variant="outline"
                size="xs"
                data-testid="inbox-connect-services"
                onClick={() => {
                  playUiSound("tick");
                  onOpenConnectors();
                }}
              >
                {t("assistant.inbox.connectExternalServices")}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function InboxBannerReveal<T>({
  value,
  onSettled,
  children,
}: {
  value: T | "" | null | undefined;
  onSettled?(): void;
  children(retained: T): ReactNode;
}) {
  const active = Boolean(value);
  const [retained, setRetained] = useState<T | null>(() => (value ? value : null));
  const [expanded, setExpanded] = useState(() => Boolean(value));
  const displayValue = (value || retained) as T | null;

  useEffect(() => {
    if (value) {
      setRetained(value);
      const frame = window.requestAnimationFrame(() => setExpanded(true));
      return () => window.cancelAnimationFrame(frame);
    }
    setExpanded(false);
    if (retained === null) return;
    // Fallback clear when prefers-reduced-motion disables CSS transitions.
    const timer = window.setTimeout(() => {
      setRetained(null);
      onSettled?.();
    }, 420);
    return () => window.clearTimeout(timer);
  }, [onSettled, retained, value]);

  const isOpen = active && expanded;

  return (
    <div
      className="dokod-reveal-grid dokod-inbox-banner-reveal"
      data-open={isOpen ? "true" : "false"}
      aria-hidden={!isOpen || undefined}
      inert={!isOpen || undefined}
      onTransitionEnd={(event) => {
        if (event.target !== event.currentTarget || event.propertyName !== "grid-template-rows") return;
        if (!active) setRetained(null);
        onSettled?.();
      }}
    >
      <div className="dokod-reveal-clip">
        {displayValue !== null ? (
          <div className="dokod-inbox-banner-slot">{children(displayValue)}</div>
        ) : null}
      </div>
    </div>
  );
}

export interface InboxRealtimeSyncVisibility {
  readonly homeVisible: boolean;
  readonly panelVisible: boolean;
  readonly inboxVisible: boolean;
  readonly documentVisible: boolean;
}

/**
 * Coalesces `dokod.inbox.changed` realtime hints across hidden-tab, collapsed-rail,
 * or off-Home windows: records `dirty` while hidden and flushes one pure snapshot
 * read (`reloadFromRealtime`, never triggering external connector sync) once
 * visible again.
 */
export function createInboxRealtimeSyncController(options: {
  readonly onReloadSnapshot: () => void;
  readonly initialVisibility: InboxRealtimeSyncVisibility;
}) {
  let visibility = { ...options.initialVisibility };
  let dirty = false;

  const canReloadNow = (): boolean =>
    visibility.homeVisible && visibility.panelVisible && visibility.documentVisible;

  const flushIfNeeded = (): void => {
    if (!dirty || !canReloadNow()) return;
    dirty = false;
    // When the Inbox tab itself is visible, InboxPanel's `watchVisible()`
    // already refreshes the snapshot on mount and visibility return.
    if (!visibility.inboxVisible) {
      options.onReloadSnapshot();
    }
  };

  return {
    onRealtimeHint(): void {
      if (canReloadNow()) {
        dirty = false;
        options.onReloadSnapshot();
        return;
      }
      dirty = true;
    },
    setVisibility(next: InboxRealtimeSyncVisibility): void {
      visibility = { ...next };
      flushIfNeeded();
    },
    canReloadNow,
    markDirty(): void {
      dirty = true;
    },
    isDirty(): boolean {
      return dirty;
    },
  };
}

function useInboxRealtimeSnapshotSync(options: {
  readonly enabled: boolean;
  readonly homeVisible: boolean;
  readonly panelVisible: boolean;
  readonly inboxVisible: boolean;
  readonly workbench: Pick<AgentWorkbenchService, "onRealtimeHint">;
  readonly inbox: {
    reloadFromRealtime(options?: {
      readonly shouldRun?: () => boolean;
      readonly onDeferred?: () => void;
    }): Promise<void>;
  };
}): void {
  const { enabled, homeVisible, panelVisible, inboxVisible, workbench, inbox } = options;
  const controllerRef = useRef<ReturnType<typeof createInboxRealtimeSyncController> | null>(null);
  const visibilityRef = useRef({ homeVisible, panelVisible, inboxVisible });
  visibilityRef.current = { homeVisible, panelVisible, inboxVisible };

  useEffect(() => {
    if (!enabled) {
      controllerRef.current = null;
      return;
    }
    const isDocumentVisible = () =>
      typeof document === "undefined" || document.visibilityState === "visible";
    const controller = createInboxRealtimeSyncController({
      onReloadSnapshot: () => {
        void inbox.reloadFromRealtime({
          shouldRun: () =>
            controllerRef.current === controller &&
            controller.canReloadNow() &&
            isDocumentVisible(),
          onDeferred: () => {
            if (controllerRef.current === controller) {
              controller.markDirty();
            }
          },
        });
      },
      initialVisibility: {
        ...visibilityRef.current,
        documentVisible: isDocumentVisible(),
      },
    });
    controllerRef.current = controller;

    const handleInboxChanged = () => {
      controller.onRealtimeHint();
    };
    const unsubscribeHint = workbench.onRealtimeHint("dokod.inbox.changed", {
      apply: handleInboxChanged,
      reread: handleInboxChanged,
    });
    const unsubscribeVisibility = observeDocumentVisibility((documentVisible) => {
      controller.setVisibility({
        ...visibilityRef.current,
        documentVisible,
      });
    });

    return () => {
      unsubscribeHint();
      unsubscribeVisibility();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [enabled, inbox, workbench]);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    controller.setVisibility({
      homeVisible,
      panelVisible,
      inboxVisible,
      documentVisible: typeof document === "undefined" || document.visibilityState === "visible",
    });
  }, [homeVisible, inboxVisible, panelVisible]);
}

/**
 * Lightweight, zero-DOM background driver that runs at Home visibility (outside
 * the frozen Inbox tab `PaneVisibilityProvider`) so the Inbox unread badge still
 * populates after 1.5s and stays live via `dokod.inbox.changed` while the user
 * stays on the Tasks tab or returns from a hidden tab / collapsed rail.
 */
export const HomeInboxBackgroundDriver = memo(function HomeInboxBackgroundDriver() {
  const workbench = useService(IAgentWorkbench);
  const inbox = useService(IAssistantInbox);
  const assistant = useService(IAssistantService);
  const homeVisible = usePaneVisibility();
  const panelVisible = useAssistantPanelVisible();
  const activePanelTab = useAssistantPanelActiveTab();
  const inboxVisible = homeVisible && panelVisible && activePanelTab === "inbox";
  const { homeReady: assistantHomeReady } = useVisibleSnapshot(assistant.store, homeVisible);
  const { phase: inboxPhase } = useVisibleSnapshot(inbox.store, homeVisible);

  useEffect(() => {
    if (inboxVisible || !homeVisible || !panelVisible || !assistantHomeReady) return;
    if (inbox.store.phase !== "loading" || shouldSkipBackgroundPreload()) return;
    return scheduleDeferredWhenVisible(
      1500,
      () => {
        void inbox.load();
      },
      {
        shouldRun: () => inbox.store.phase === "loading" && !shouldSkipBackgroundPreload(),
      },
    );
  }, [assistantHomeReady, homeVisible, inbox, inboxVisible, panelVisible]);

  // Keep the lightweight callback subscribed across hidden-tab, collapsed-rail,
  // and off-Home windows once Inbox is active/ready so updates coalesce into a
  // single snapshot read on return instead of being dropped.
  useInboxRealtimeSnapshotSync({
    enabled: inboxVisible || inboxPhase === "ready",
    homeVisible,
    panelVisible,
    inboxVisible,
    workbench,
    inbox,
  });

  return null;
});

const NO_INBOX_ITEMS: readonly InboxItem[] = [];
const inboxItemId = (item: InboxItem) => item.id;
const NOOP_UNSUBSCRIBE = () => {};
const InboxClockContext = createContext<InboxClock | null>(null);

function useInboxMinuteNowMs(): number {
  const clock = useContext(InboxClockContext);
  const fallbackRef = useRef<number | null>(null);
  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      clock ? clock.subscribeMinute(onStoreChange) : NOOP_UNSUBSCRIBE,
    [clock],
  );
  const getSnapshot = useCallback(() => {
    if (clock) return clock.getNowMs();
    fallbackRef.current ??= Date.now();
    return fallbackRef.current;
  }, [clock]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function useInboxLocalDateKey(enabled: boolean): string {
  const clock = useContext(InboxClockContext);
  const fallbackRef = useRef<string | null>(null);
  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      enabled && clock ? clock.subscribeLocalDate(onStoreChange) : NOOP_UNSUBSCRIBE,
    [clock, enabled],
  );
  const getSnapshot = useCallback(() => {
    if (!enabled) return "";
    if (clock) return clock.getLocalDateKey();
    fallbackRef.current ??= formatLocalDateKey(Date.now());
    return fallbackRef.current;
  }, [clock, enabled]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

const InboxRelativeTime = memo(function InboxRelativeTime({
  displayAt,
  allowUpcoming,
  locale,
  t,
}: {
  readonly displayAt: string;
  readonly allowUpcoming: boolean;
  readonly locale: ReturnType<typeof useDokodI18n>["locale"];
  readonly t: DokodTranslateFn;
}) {
  const nowMs = useInboxMinuteNowMs();
  const displayTime = formatInboxTime(displayAt, nowMs, t, locale, {
    allowUpcoming,
  });
  if (!displayTime.label) return null;
  return (
    <QuickTooltip label={displayTime.full}>
      <time
        className={
          displayTime.upcoming
            ? "dokod-inbox-time dokod-inbox-time--upcoming"
            : "dokod-inbox-time"
        }
        dateTime={displayAt}
      >
        {displayTime.label}
      </time>
    </QuickTooltip>
  );
});

const InboxClockVisibilityDriver = memo(function InboxClockVisibilityDriver({
  inboxVisible,
  inboxClock,
}: {
  readonly inboxVisible: boolean;
  readonly inboxClock: InboxClock;
}) {
  const sharedHeader = useAssistantPanelHeaderContext();
  const panelVisible = useAssistantPanelVisible();
  const activePanelTab = useAssistantPanelActiveTab();
  const inboxTabVisible =
    inboxVisible &&
    (!sharedHeader || (panelVisible && activePanelTab === "inbox"));

  useVisibleInterval(() => inboxClock.tick(Date.now()), 60_000, {
    enabled: inboxTabVisible,
    immediateOnResume: true,
  });

  const wasInboxTabVisibleRef = useRef(inboxTabVisible);
  useEffect(() => {
    const wasVisible = wasInboxTabVisibleRef.current;
    wasInboxTabVisibleRef.current = inboxTabVisible;
    if (inboxTabVisible && !wasVisible) {
      inboxClock.tick(Date.now());
    }
  }, [inboxClock, inboxTabVisible]);

  return null;
});

export function isInboxPanelEffectivelyVisible(input: {
  readonly surface: string;
  readonly paneVisible: boolean;
  readonly hasSharedHeader: boolean;
  readonly panelVisible: boolean;
  readonly activePanelTab: string | null;
}): boolean {
  return (
    input.surface === "home" &&
    input.paneVisible &&
    (!input.hasSharedHeader || (input.panelVisible && input.activePanelTab === "inbox"))
  );
}

// Keep a small overscan around the rail. Blocks retain their measured height
// offscreen because font metrics can change the row height.
const inboxBlockSize = 8;
const initialInboxBlocks: ReadonlySet<number> = new Set([0, 1]);

export function InboxRows({
  items, renderCard, selectedId, focusedId, visible,
}: {
  items: readonly InboxItem[];
  renderCard(item: InboxItem): ReactNode;
  selectedId: string | null;
  focusedId: string;
  visible: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const heights = useRef<number[]>([]);
  const [mounted, setMounted] = useState(initialInboxBlocks);
  // Skip dispatch entirely on repeated reports, even before React commits.
  const lastReported = useRef(initialInboxBlocks);
  const selectedBlock = useMemo(
    () => selectedId ? Math.floor(items.findIndex(item => item.id === selectedId) / inboxBlockSize) : -1,
    [items, selectedId],
  );
  const focusedBlock = useMemo(
    () => focusedId ? Math.floor(items.findIndex(item => item.id === focusedId) / inboxBlockSize) : -1,
    [items, focusedId],
  );
  const count = Math.ceil(items.length / inboxBlockSize);
  const windowed = count > initialInboxBlocks.size
    && typeof IntersectionObserver !== "undefined" && typeof ResizeObserver !== "undefined";

  useLayoutEffect(() => {
    heights.current.length = count;
    const root = host.current?.closest(".dokod-assistant-inbox-sections");
    const reset = () => {
      if (lastReported.current === initialInboxBlocks) return;
      lastReported.current = initialInboxBlocks;
      setMounted(initialInboxBlocks);
    };
    if (!visible || !windowed || !root || !host.current) {
      reset();
      return;
    }
    if ([...lastReported.current].some(index => index >= count)) reset();
    let observing = true;
    const observer = new IntersectionObserver(entries => {
      if (!observing) return;
      const previous = lastReported.current;
      let next: Set<number> | undefined;
      for (const entry of entries) {
        const index = Number((entry.target as HTMLElement).dataset.block);
        if ((next ?? previous).has(index) === entry.isIntersecting) continue;
        next ??= new Set(previous);
        if (entry.isIntersecting) next.add(index);
        else next.delete(index);
      }
      if (next) {
        lastReported.current = next;
        setMounted(next);
      }
    }, { root, rootMargin: "320px 0px" });
    const sizes = new ResizeObserver(entries => {
      for (const entry of entries) {
        const block = entry.target as HTMLElement;
        if (block.childElementCount && entry.contentRect.height) {
          heights.current[Number(block.dataset.block)] = entry.contentRect.height / block.childElementCount;
        }
      }
    });
    for (const block of host.current.children) {
      observer.observe(block);
      sizes.observe(block);
    }
    return () => {
      observing = false;
      observer.disconnect();
      sizes.disconnect();
    };
  }, [count, visible, windowed]);

  const blocks: ReactNode[] = [];
  for (let index = 0; index < count; index++) {
    const start = index * inboxBlockSize;
    const length = Math.min(items.length - start, inboxBlockSize);
    const show = !windowed || mounted.has(index)
      || index === selectedBlock || index === focusedBlock;
    // Match the card's height plus the rail gap: 36px for one line, 54px for two.
    const measured = heights.current[index];
    const estimatedHeight = measured
      ? measured * length
      : items.slice(start, start + length).reduce((sum, item) => sum + (isTwoLineInboxItem(item) ? 54 : 36), 0);
    blocks.push(
      <div
        key={index}
        className="dokod-inbox-group-cards"
        data-block={index}
        style={show ? undefined : { height: estimatedHeight }}
      >
        {show && items.slice(start, start + length).map(renderCard)}
      </div>,
    );
  }
  return <div className="dokod-inbox-group-cards" ref={host}>{blocks}</div>;
}

export const InboxPanel = memo(function InboxPanel({
  taskBacklinks,
  onOpenTaskBacklink,
  onLocateTaskBacklinkInConversation,
  onOpenRouterThread,
  onOpenSettings,
}: {
  taskBacklinks?: Readonly<Record<string, InboxTaskBacklink>>;
  onOpenTaskBacklink?: (backlink: InboxTaskBacklink) => void;
  onLocateTaskBacklinkInConversation?: (backlink: InboxTaskBacklink) => void;
  onOpenRouterThread?: OpenRouterThread;
  onOpenSettings?: (section: AssistantSettingsSection) => void;
} = {}) {
  const { t, locale } = useDokodI18n();
  const inbox = useService(IAssistantInbox);
  const pullRequestViewer = useService(IPullRequestViewerService);
  const assistant = useService(IAssistantService);
  const workbench = useService(IAgentWorkbench);
  /** Connector entry points open the top-level account connectors page. */
  const openConnectors = () => {
    workbench.navigate("connectors");
  };
  const paneVisible = usePaneVisibility();
  const state = usePaneSnapshot(inbox.store);
  const prViewerState = usePaneSnapshot(pullRequestViewer.store);
  const activePR = prViewerState.active;
  const selectedInboxId = state.selectedId ?? activePR?.sourceInboxItemId ?? null;
  const assistantSnapshot = usePaneSnapshot(assistant.store);
  const assistantHomeReady = assistantSnapshot.homeReady;
  const assistantHomeSettled = assistantHomeReady || assistantSnapshot.phase !== "loading";
  const sharedHeader = useAssistantPanelHeaderContext();
  const panelVisible = useAssistantPanelVisible();
  const activePanelTab = useAssistantPanelActiveTab();
  const workbenchState = usePaneSnapshot(workbench.store);
  const homeVisible = workbenchState.surface === "home" && paneVisible;
  const inboxVisible = isInboxPanelEffectivelyVisible({
    surface: workbenchState.surface,
    paneVisible,
    hasSharedHeader: Boolean(sharedHeader),
    panelVisible,
    activePanelTab,
  });
  const inboxClock = useMemo(() => createInboxClock(), []);
  const [pendingAboveCount, setPendingAboveCount] = useState(0);
  const [archiveRecentConfirmOpen, setArchiveRecentConfirmOpen] = useState(false);
  const settings = useService(IAssistantInboxSettings);
  const warmInboxSettings = () => {
    void preloadInboxSettingsContent();
    if (!settings.store.saved) void settings.load();
    if (!settings.store.rules) void settings.loadRules();
  };
  const [inboxSettingsOpen, setInboxSettingsOpen] = useState(false);
  const [recentCollapsed, setRecentCollapsed] = useState(false);
  const [laterOpen, setLaterOpen] = useState(false);
  const [refreshVisualActive, setRefreshVisualActive] = useState(false);

  const listElRef = useRef<HTMLDivElement | null>(null);
  const lastScrollTopRef = useRef(0);
  const lastScrollHeightRef = useRef(0);
  const seenArrivalSeqRef = useRef(0);
  const seenRefreshSeqRef = useRef(state.refreshSeq);
  const wasRefreshingRef = useRef(state.refreshing);
  const refreshStartedAtRef = useRef(0);
  const refreshVisualTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (refreshVisualTimerRef.current !== null) {
        window.clearTimeout(refreshVisualTimerRef.current);
        refreshVisualTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const seqAdvanced = state.refreshSeq !== seenRefreshSeqRef.current;
    if (seqAdvanced) {
      seenRefreshSeqRef.current = state.refreshSeq;
      refreshStartedAtRef.current = Date.now();
    }

    if (state.refreshing) {
      if (!wasRefreshingRef.current && !seqAdvanced) {
        refreshStartedAtRef.current = Date.now();
      }
      wasRefreshingRef.current = true;
      if (refreshVisualTimerRef.current !== null) {
        window.clearTimeout(refreshVisualTimerRef.current);
        refreshVisualTimerRef.current = null;
      }
      setRefreshVisualActive(true);
      return;
    }

    const justFinished = wasRefreshingRef.current || seqAdvanced;
    wasRefreshingRef.current = false;
    if (!justFinished) return;

    inboxClock.tick(Date.now());
    if (state.error) {
      if (refreshVisualTimerRef.current !== null) {
        window.clearTimeout(refreshVisualTimerRef.current);
        refreshVisualTimerRef.current = null;
      }
      setRefreshVisualActive(false);
      return;
    }

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    const minDurationMs = prefersReduced ? 320 : 540;
    const remaining = minDurationMs - (Date.now() - refreshStartedAtRef.current);
    if (remaining <= 0) {
      setRefreshVisualActive(false);
      return;
    }
    setRefreshVisualActive(true);
    if (refreshVisualTimerRef.current !== null) {
      window.clearTimeout(refreshVisualTimerRef.current);
    }
    refreshVisualTimerRef.current = window.setTimeout(() => {
      refreshVisualTimerRef.current = null;
      setRefreshVisualActive(false);
    }, remaining);
  }, [inboxClock, state.error, state.refreshSeq, state.refreshing]);

  const showRefreshing = state.refreshing || refreshVisualActive;

  const handleRefresh = useCallback(() => {
    if (showRefreshing || inbox.store.refreshing) return;
    void inbox.refresh();
  }, [inbox, showRefreshing]);

  const homeSettledGateRef = useRef<{
    settled: boolean;
    resolve: () => void;
    promise: Promise<void>;
  } | null>(null);
  if (homeSettledGateRef.current === null) {
    let resolveGate = () => {};
    const promise = new Promise<void>((resolve) => {
      resolveGate = resolve;
    });
    homeSettledGateRef.current = {
      settled: assistantHomeSettled,
      resolve: resolveGate,
      promise,
    };
    if (assistantHomeSettled) {
      resolveGate();
    }
  }
  useEffect(() => {
    if (!assistantHomeSettled) return;
    const gate = homeSettledGateRef.current;
    if (gate && !gate.settled) {
      gate.settled = true;
      gate.resolve();
    }
  }, [assistantHomeSettled]);

  useEffect(() => {
    if (!inboxVisible) return;
    // When Inbox is already visible during cold boot before Assistant Home
    // settles, read the dokod Inbox snapshot immediately while waiting for Home
    // first-packet readiness before triggering external connector sync.
    // Re-opening or switching to Inbox after boot triggers immediately.
    const gate = homeSettledGateRef.current;
    return inbox.watchVisible(
      gate && !gate.settled
        ? { deferAutoRefreshUntil: gate.promise }
        : undefined,
    );
  }, [inboxVisible, inbox]);

  // Standalone fallback when `InboxPanel` is rendered outside `AssistantHomeLayout`
  // (where `HomeInboxBackgroundDriver` already owns badge preload & realtime watch).
  useEffect(() => {
    if (sharedHeader || inboxVisible || !homeVisible || !panelVisible || !assistantHomeReady) return;
    if (inbox.store.phase !== "loading" || shouldSkipBackgroundPreload()) return;
    return scheduleDeferredWhenVisible(
      1500,
      () => {
        void inbox.load();
      },
      {
        shouldRun: () => inbox.store.phase === "loading" && !shouldSkipBackgroundPreload(),
      },
    );
  }, [assistantHomeReady, homeVisible, inbox, inboxVisible, panelVisible, sharedHeader]);

  useInboxRealtimeSnapshotSync({
    enabled: !sharedHeader && (inboxVisible || state.phase === "ready"),
    homeVisible,
    panelVisible,
    inboxVisible,
    workbench,
    inbox,
  });

  const enteringSet = useMemo(() => new Set(state.enteringIds), [state.enteringIds]);
  const pulsingSet = useMemo(() => new Set(state.pulsingIds), [state.pulsingIds]);

  const showingArchived = state.itemState === "archived";
  const lockedSectionsRef = useRef<{ readonly bodyIds: string[]; readonly laterIds: string[] } | null>(null);
  const { bodyItems, laterItems } = useMemo(() => {
    if (showingArchived) {
      lockedSectionsRef.current = null;
      return { bodyItems: state.items as readonly InboxItem[], laterItems: NO_INBOX_ITEMS };
    }
    const arranged = {
      body: state.items.filter(item => !item.folded),
      later: state.items.filter(item => item.folded),
    };
    if (!selectedInboxId) {
      lockedSectionsRef.current = null;
      return { bodyItems: arranged.body, laterItems: arranged.later };
    }
    const byId = new Map(state.items.map(item => [item.id, item]));
    if (lockedSectionsRef.current === null) {
      lockedSectionsRef.current = {
        bodyIds: arranged.body.map(item => item.id),
        laterIds: arranged.later.map(item => item.id),
      };
      return { bodyItems: arranged.body, laterItems: arranged.later };
    }
    const body: InboxItem[] = [];
    const seenIds = new Set<string>();
    for (const id of lockedSectionsRef.current.bodyIds) {
      const item = byId.get(id);
      if (item) {
        body.push(item);
        seenIds.add(id);
      }
    }
    const later: InboxItem[] = [];
    for (const id of lockedSectionsRef.current.laterIds) {
      const item = byId.get(id);
      if (item) {
        later.push(item);
        seenIds.add(id);
      }
    }
    // Append items added explicitly while locked (e.g. Load more / Undo archive).
    for (const item of arranged.body) {
      if (!seenIds.has(item.id)) {
        body.push(item);
        seenIds.add(item.id);
      }
    }
    for (const item of arranged.later) {
      if (!seenIds.has(item.id)) {
        later.push(item);
        seenIds.add(item.id);
      }
    }
    lockedSectionsRef.current = {
      bodyIds: body.map(item => item.id),
      laterIds: later.map(item => item.id),
    };
    return { bodyItems: body as readonly InboxItem[], laterItems: later as readonly InboxItem[] };
  }, [selectedInboxId, showingArchived, state.items]);
  const recentItems = bodyItems;
  const unpinnedRecentItems = useMemo(
    () => (showingArchived ? NO_INBOX_ITEMS : recentItems.filter(item => !item.pinned)),
    [recentItems, showingArchived],
  );
  const { rows: archivedRows, show: showArchivedRow, hold: holdArchivedRow } = useArchivedRows<InboxItem>();
  const archivedRowById = useMemo(() => new Map(archivedRows.map(row => [row.id, row])), [archivedRows]);
  const recentRows = useMemo(
    () => showingArchived
      ? recentItems
      : withArchivedRows(recentItems, archivedRows.filter(row => !row.item.folded), inboxItemId),
    [archivedRows, recentItems, showingArchived],
  );
  const laterRows = useMemo(
    () => showingArchived
      ? laterItems
      : withArchivedRows(laterItems, archivedRows.filter(row => row.item.folded), inboxItemId),
    [archivedRows, laterItems, showingArchived],
  );
  const listedItemsRef = useRef<readonly InboxItem[]>(NO_INBOX_ITEMS);
  listedItemsRef.current = [...recentRows, ...laterRows];
  const archiveAllIds = useMemo(() => new Set(unpinnedRecentItems.map(item => item.id)), [unpinnedRecentItems]);

  const shownItems = useMemo(() => {
    if (showingArchived) return bodyItems;
    const list: InboxItem[] = [];
    if (!recentCollapsed) list.push(...recentItems);
    if (laterOpen) list.push(...laterItems);
    return list;
  }, [
    bodyItems,
    laterItems,
    laterOpen,
    recentCollapsed,
    recentItems,
    showingArchived,
  ]);

  useEffect(() => {
    const listEl = listElRef.current;
    if (!selectedInboxId || !listEl) return;
    const card = listEl.querySelector<HTMLElement>(`[data-inbox-item-id="${CSS.escape(selectedInboxId)}"]`);
    // No-op when already visible; the list's scroll-padding keeps the card clear of the bottom fade.
    card?.scrollIntoView({ block: "nearest" });
  }, [selectedInboxId]);

  useEffect(() => {
    if (laterRows.length === 0) setLaterOpen(false);
  }, [laterRows.length]);

  const listScrollLayoutKey = `${state.itemState}:${state.phase}:${recentItems.length}:${laterItems.length}:${recentCollapsed ? 1 : 0}:${laterOpen ? 1 : 0}:${state.nextCursor ?? ""}:${state.archivingIds.length}`;
  const { ref: setListElRef, sync: syncListScrollFade, syncOnScroll: syncListScrollFadeOnScroll } = useRailScrollFade(
    listScrollLayoutKey,
    listElRef,
  );
  const inboxGlider = useHoverGlider<HTMLDivElement>();
  const { hide: hideGlider } = inboxGlider;
  const [focusedId, setFocusedId] = useState("");
  const pendingFocus = useRef("");
  const setListElCombinedRef = useCallback(
    (node: HTMLDivElement | null) => {
      inboxGlider.containerRef.current = node;
      setListElRef(node);
    },
    [inboxGlider.containerRef, setListElRef],
  );
  const [exitingIds, setExitingIds] = useState<ReadonlySet<string>>(() => new Set());
  const exitTimersRef = useRef<Map<string, number>>(new Map());
  useEffect(() => {
    const timers = exitTimersRef.current;
    return () => {
      for (const [id, timer] of timers) {
        window.clearTimeout(timer);
        inbox.archiveUndo.withdraw(archiveUndoKey(id));
      }
      timers.clear();
    };
  }, [inbox]);

  useEffect(() => {
    const listEl = listElRef.current;
    if (!paneVisible || !listEl) return;
    syncListScrollFade(listEl);
    const raf = window.requestAnimationFrame(() => {
      const el = listElRef.current;
      if (!el) return;
      lastScrollTopRef.current = el.scrollTop;
      lastScrollHeightRef.current = el.scrollHeight;
      if (el.scrollTop <= 16) {
        setPendingAboveCount(0);
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [paneVisible, shownItems, syncListScrollFade]);

  useLayoutEffect(() => {
    const arrival = state.lastArrival;
    const listEl = listElRef.current;
    if (!arrival || arrival.seq === seenArrivalSeqRef.current) {
      return;
    }
    seenArrivalSeqRef.current = arrival.seq;

    if (!paneVisible || !listEl) {
      if (listEl) {
        lastScrollTopRef.current = listEl.scrollTop;
        lastScrollHeightRef.current = listEl.scrollHeight;
      }
      return;
    }

    const touchedSet = new Set([...arrival.newIds, ...arrival.updatedIds]);
    const matchingCount = shownItems.reduce(
      (acc, item) => (touchedSet.has(item.id) ? acc + 1 : acc),
      0,
    );

    const liveScrollTop = listEl.scrollTop;
    if (matchingCount > 0 && liveScrollTop > 28) {
      const addedHeight = listEl.scrollHeight - lastScrollHeightRef.current;
      if (addedHeight > 0) {
        listEl.scrollTop = liveScrollTop + addedHeight;
      }
      lastScrollTopRef.current = listEl.scrollTop;
      setPendingAboveCount(prev => prev + matchingCount);
    } else {
      lastScrollTopRef.current = liveScrollTop;
    }
    lastScrollHeightRef.current = listEl.scrollHeight;
  }, [paneVisible, state.lastArrival, shownItems]);

  const handleListScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    lastScrollTopRef.current = el.scrollTop;
    syncListScrollFadeOnScroll(el);
    if (el.scrollTop <= 16 && pendingAboveCount > 0) {
      setPendingAboveCount(0);
    }
  };

  const handleSectionsTransitionEnd = useCallback(
    (event: ReactTransitionEvent<HTMLDivElement>) => {
      if (event.propertyName !== "grid-template-rows") return;
      syncListScrollFade();
    },
    [syncListScrollFade],
  );

  const scrollToNewest = () => {
    setPendingAboveCount(0);
    lastScrollTopRef.current = 0;
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    listElRef.current?.scrollTo({
      top: 0,
      behavior: prefersReduced ? "auto" : "smooth",
    });
  };

  const resetScrollPosition = () => {
    setPendingAboveCount(0);
    lastScrollTopRef.current = 0;
    if (listElRef.current) {
      listElRef.current.scrollTop = 0;
      syncListScrollFade(listElRef.current);
    }
  };

  const switchItemState = (itemState: "active" | "archived") => {
    playUiSound("tick");
    setArchiveRecentConfirmOpen(false);
    setLaterOpen(false);
    resetScrollPosition();
    inbox.selectItemState(itemState);
  };

  const toggleLater = () => {
    playUiSound("tick");
    setLaterOpen(open => !open);
  };

  useEffect(() => {
    if (recentItems.length === 0) setArchiveRecentConfirmOpen(false);
  }, [recentItems.length]);

  const confirmArchiveRecent = () => {
    if (unpinnedRecentItems.length === 0 || state.bulkArchiving) return;
    playUiSound("tick");
    setArchiveRecentConfirmOpen(false);
    void inbox.archiveMany(unpinnedRecentItems);
  };

  const reconnectNames = useMemo(() => reconnectLabel(state.connectors, t), [state.connectors, t]);

  const handleSelectItem = useCallback((id: string) => {
    hideGlider();
    inbox.select(id);
  }, [hideGlider, inbox]);

  const handleLocateQuoteSource = useCallback((item: InboxItem) => {
    locateInboxQuoteSource(item, { inbox, workbench, onOpenRouterThread });
  }, [inbox, onOpenRouterThread, workbench]);

  const handleHoverDismissUnread = useCallback((id: string) => {
    if (inbox.store.itemState !== "active" || exitTimersRef.current.has(id)) return;
    void inbox.markRead(id);
  }, [inbox]);

  const handleArchiveItem = useCallback((id: string, groupKey?: string, press?: ArchivePress) => {
    hideGlider();
    if (exitTimersRef.current.has(id)) return;
    const undoKey = archiveUndoKey(id);
    const listed = listedItemsRef.current;
    const item = listed.find(shown => shown.id === id);
    const prompt = press && item && showArchivedRow(press, { id, item, orderedIds: listed.map(inboxItemId) }, () => {
      if (inbox.archiveUndo.undo(undoKey)) playUiSound("tick");
    });
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    // With a prompt the row stays, and collapses only when that closes.
    if (prompt || prefersReduced) {
      void inbox.archive(id, groupKey, prompt);
      return;
    }
    setExitingIds((prev) => {
      if (prev.has(id)) return prev;
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    const settleExit = () => {
      exitTimersRef.current.delete(id);
      setExitingIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    };
    const timer = window.setTimeout(() => {
      settleExit();
      void inbox.archive(id, groupKey);
    }, 170);
    exitTimersRef.current.set(id, timer);
    // Until the row has left; from then on the service undoes it, in the same place of the order.
    inbox.archiveUndo.withdraw(undoKey);
    inbox.archiveUndo.offer(undoKey, () => {
      if (exitTimersRef.current.get(id) !== timer) return false;
      window.clearTimeout(timer);
      settleExit();
      return true;
    });
  }, [inbox, hideGlider, showArchivedRow]);

  const handleHandoffItem = useCallback((item: InboxItem, title: string) => {
    const mention = inboxItemMentionMarkdown(
      item.id,
      item.originKind === "guest" ? t("assistant.inbox.guestNote") : title,
    );
    if (!mention) return;
    void inbox.markRead(item.id);
    if (item.originKind === "guest") {
      assistant.stagePrompt(t("assistant.inbox.guestPrompt", { mention }));
    } else {
      assistant.stageMention(mention);
    }
  }, [assistant, inbox, t]);

  const handleTogglePinItem = useCallback((item: InboxItem) => {
    void inbox.setPinned(item);
  }, [inbox]);

  const focusCardById = useCallback((id: string) => {
    const listEl = listElRef.current;
    if (!listEl || !id) return;
    const el = listEl.querySelector<HTMLElement>(`[data-inbox-item-id="${CSS.escape(id)}"]`);
    if (!el) {
      pendingFocus.current = id;
      setFocusedId(id);
      return;
    }
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "nearest" });
  }, []);

  useLayoutEffect(() => {
    if (focusedId && pendingFocus.current === focusedId) focusCardById(focusedId);
    pendingFocus.current = "";
  }, [focusedId, focusCardById]);

  const shortcuts = useShortcuts();
  useEffect(() => {
    const onWindowKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || shortcuts.action(event) !== "undoAction") return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          Boolean(
            target.closest(
              '[contenteditable="true"], [contenteditable=""], [role="textbox"], [role="combobox"], [role="dialog"]',
            ),
          ))
      ) {
        return;
      }
      if (inbox.archiveUndo.undoLast()) {
        event.preventDefault();
        playUiSound("tick");
      }
    };
    window.addEventListener("keydown", onWindowKeyDown);
    return () => window.removeEventListener("keydown", onWindowKeyDown);
  }, [inbox, shortcuts]);

  const handleListKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || isImeKeyboardEvent(event)) return;
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable ||
        Boolean(
          target.closest(
            '[contenteditable="true"], [contenteditable=""], [role="textbox"], [role="combobox"], [role="menu"], [role="listbox"], [role="dialog"], [data-slot="popover-content"]',
          ),
        ))
    ) {
      return;
    }

    const action = shortcuts.action(event);
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
    if (action === "undoAction") {
      if (inbox.archiveUndo.undoLast()) {
        event.preventDefault();
        playUiSound("tick");
      }
      return;
    }

    if (selectedInboxId || activePR || state.preview || archiveRecentConfirmOpen || inboxSettingsOpen) return;
    if (shownItems.length === 0) return;

    const focusedCard = target?.closest<HTMLElement>("[data-inbox-item-id]");
    const currentId = focusedCard?.dataset.inboxItemId ?? "";
    const currentIndex = currentId
      ? shownItems.findIndex((item) => item.id === currentId)
      : -1;

    if (plain && event.key === "ArrowDown") {
      event.preventDefault();
      const nextIndex = currentIndex < 0 ? 0 : Math.min(shownItems.length - 1, currentIndex + 1);
      const nextItem = shownItems[nextIndex];
      if (nextItem) {
        focusCardById(nextItem.id);
      }
      return;
    }

    if (plain && event.key === "ArrowUp") {
      event.preventDefault();
      const prevIndex = currentIndex <= 0 ? 0 : currentIndex - 1;
      const prevItem = shownItems[prevIndex];
      if (prevItem) {
        focusCardById(prevItem.id);
      }
      return;
    }

    const activeItem = currentIndex >= 0 ? shownItems[currentIndex] : undefined;
    if (!activeItem) return;

    if (
      action === "archiveItem" &&
      !showingArchived &&
      activeItem.state !== "archived" &&
      !state.archivingIds.includes(activeItem.id)
    ) {
      event.preventDefault();
      playUiSound("tick");
      const adjacent = shownItems[currentIndex + 1] ?? shownItems[currentIndex - 1];
      handleArchiveItem(activeItem.id);
      if (adjacent) {
        requestAnimationFrame(() => focusCardById(adjacent.id));
      }
    }
  }, [
    shortcuts,
    activePR,
    archiveRecentConfirmOpen,
    focusCardById,
    handleArchiveItem,
    inbox,
    selectedInboxId,
    showingArchived,
    shownItems,
    state.archivingIds,
    state.preview,
    inboxSettingsOpen,
  ]);

  const archiveRecentAction =
    !showingArchived && unpinnedRecentItems.length > 0 ? (
      <span className="dokod-inbox-group-actions--hover inline-flex">
        <ConfirmPopover
          open={archiveRecentConfirmOpen}
          onOpenChange={setArchiveRecentConfirmOpen}
          tone="destructive"
          title={t("assistant.inbox.archiveAllRecentTitle")}
          description={t("assistant.inbox.archiveAllRecentDescription", { count: unpinnedRecentItems.length })}
          cancelLabel={t("common.actions.cancel")}
          confirmLabel={t("assistant.inbox.archiveAllRecentConfirm")}
          confirmBusy={state.bulkArchiving}
          onConfirm={confirmArchiveRecent}
          anchor={
            <ArchiveAllPreviewAnchor
              listRef={listElRef}
              open={archiveRecentConfirmOpen}
              label={t("assistant.inbox.archiveAllRecentTooltip")}
            >
              <BareIconButton
                size="sm"
                aria-label={t("assistant.inbox.archiveAllRecentTooltip")}
                data-active={archiveRecentConfirmOpen ? "true" : undefined}
                disabled={state.bulkArchiving}
                title=""
                onClick={() => {
                  playUiSound("tick");
                  setArchiveRecentConfirmOpen((prev) => !prev);
                }}
              >
                <CheckAllLinedIcon aria-hidden size={14} />
              </BareIconButton>
            </ArchiveAllPreviewAnchor>
          }
        />
      </span>
    ) : null;

  const panelToolbarActions = (
    <div className="dokod-inspector-toolbar-right">
      {!sharedHeader?.actionsHost ? archiveRecentAction : null}
      <QuickTooltip label={t(showRefreshing ? "assistant.inbox.refreshing" : "assistant.inbox.refresh")}>
        <BareIconButton
          size="sm"
          aria-label={t(showRefreshing ? "assistant.inbox.refreshing" : "assistant.inbox.refresh")}
          disabled={showRefreshing}
          title=""
          onClick={() => {
            playUiSound("tick");
            handleRefresh();
          }}
        >
          <RefreshIcon
            aria-hidden
            size={14}
            className="dokod-inbox-refresh-icon"
            data-spinning={showRefreshing ? "true" : undefined}
          />
        </BareIconButton>
      </QuickTooltip>
      <QuickTooltip label={t("assistant.inbox.manageDenoise")}>
        <BareIconButton
          size="sm"
          aria-label={t("assistant.inbox.manageDenoise")}
          data-active={inboxSettingsOpen ? "true" : undefined}
          title=""
          onPointerEnter={warmInboxSettings}
          onFocus={warmInboxSettings}
          onPointerDown={warmInboxSettings}
          onClick={() => {
            playUiSound("tick");
            setInboxSettingsOpen(true);
          }}
        >
          <FiltersLinedIcon aria-hidden size={15} />
        </BareIconButton>
      </QuickTooltip>
    </div>
  );

  const hasRecentItems = !showingArchived && recentRows.length > 0;
  const isActiveEmpty =
    !showingArchived &&
    state.phase === "ready" &&
    recentRows.length === 0 &&
    laterRows.length === 0;
  const showInlineToolbar = !sharedHeader?.actionsHost;
  const connectedConnectors = useMemo(
    () => state.connectors.filter((connector) => connector.connected),
    [state.connectors],
  );
  const hasConnectedIm = hasConnectedImChannel(assistantSnapshot.agent?.bindings);
  useEffect(() => {
    if (showingArchived && state.phase === "ready" && state.items.length > 0) {
      if (!inbox.store.hasArchived) {
        inbox.store.hasArchived = true;
      }
      markInboxHasArchivedFlag(assistant.account.id);
    }
  }, [assistant.account.id, inbox.store, showingArchived, state.items.length, state.phase]);
  const showInboxOnboardingEmpty = shouldShowInboxOnboardingEmpty({
    hasConnectedConnectors: connectedConnectors.length > 0,
    hasConnectedIm,
    hasArchived: state.hasArchived,
  });

  const renderCard = (item: InboxItem) => {
    const archivedRow = archivedRowById.get(item.id);
    if (archivedRow && (archivedRow.phase === "notice" || !state.items.some(live => live.id === item.id))) {
      return (
        <div
          key={item.id}
          className="dokod-row-collapse"
          data-exiting={archivedRow.phase === "leaving" ? "true" : undefined}
        >
          <div className="dokod-row-collapse__inner">
            <ArchivedRowNotice row={archivedRow} onHold={holdArchivedRow} />
          </div>
        </div>
      );
    }
    return <div
      key={item.id}
      className="dokod-row-collapse"
      data-exiting={exitingIds.has(item.id) ? "true" : undefined}
      data-archive-target={
        archiveAllIds.has(item.id) && !exitingIds.has(item.id) && !state.archivingIds.includes(item.id)
          ? "true"
          : undefined
      }
    >
      <div className="dokod-row-collapse__inner">
        <InboxCardRow
          item={item}
          itemState={state.itemState}
          locale={locale}
          t={t}
          archiving={state.archivingIds.includes(item.id) || exitingIds.has(item.id)}
          isSelected={selectedInboxId === item.id}
          isEntering={enteringSet.has(item.id)}
          isPulsing={pulsingSet.has(item.id)}
          backlink={showingArchived ? undefined : taskBacklinks?.[item.id]}
          onSelect={handleSelectItem}
          onPreloadItem={id => inbox.preloadItem(id)}
          onHoverDismissUnread={handleHoverDismissUnread}
          onArchive={handleArchiveItem}
          onHandoff={handleHandoffItem}
          onTogglePin={handleTogglePinItem}
          onOpenBacklink={onOpenTaskBacklink}
          onLocateBacklinkInConversation={onLocateTaskBacklinkInConversation}
          onLocateQuoteSource={handleLocateQuoteSource}
        />
      </div>
    </div>;
  };

  const renderRows = (items: readonly InboxItem[], expanded = true) => (
    <InboxRows
      items={items}
      renderCard={renderCard}
      selectedId={selectedInboxId}
      focusedId={focusedId}
      visible={inboxVisible && expanded}
    />
  );

  return <InboxClockContext.Provider value={inboxClock}>
    <InboxClockVisibilityDriver inboxVisible={inboxVisible} inboxClock={inboxClock} />
    <span className="sr-only" role="status" aria-live="polite">
      {showRefreshing ? t("assistant.inbox.refreshing") : ""}
    </span>
    {sharedHeader?.actionsHost ? (
      <AssistantPanelHeaderActions tab="inbox">
        {panelToolbarActions}
      </AssistantPanelHeaderActions>
    ) : null}

    <InboxBannerReveal value={reconnectNames} onSettled={syncListScrollFade}>
      {(names) => (
        <div className="dokod-inbox-reconnect" role="status">
          <WarningLinedIcon aria-hidden size={14} className="shrink-0 text-[var(--status-warning-strong)]" />
          <span className="min-w-0 flex-1">{t("assistant.inbox.reconnectNotice", { names })}</span>
          <button type="button" className="dokod-inbox-inline-link" onClick={openConnectors}>{t("assistant.inbox.reconnectAction")}</button>
        </div>
      )}
    </InboxBannerReveal>

    <InboxBannerReveal value={state.error} onSettled={syncListScrollFade}>
      {(error) => (
        <div className="dokod-inbox-error" role="alert">
          <span className="min-w-0 flex-1">{error}</span>
          <button
            type="button"
            className="dokod-inbox-inline-link"
            disabled={showRefreshing || state.loadingMore}
            onClick={() => {
              playUiSound("tick");
              void inbox.retry();
            }}
          >
            {t("assistant.inbox.retry")}
          </button>
        </div>
      )}
    </InboxBannerReveal>

    <div
      className="dokod-reveal-grid dokod-inbox-pull-refresh"
      data-open={showRefreshing ? "true" : "false"}
      aria-hidden={!showRefreshing || undefined}
      onTransitionEnd={(event) => {
        if (event.target !== event.currentTarget || event.propertyName !== "grid-template-rows") return;
        syncListScrollFade();
      }}
    >
      <div className="dokod-reveal-clip">
        <div className="dokod-inbox-pull-refresh__inner">
          <span>{t("assistant.inbox.refreshing")}</span>
        </div>
      </div>
    </div>

    <div className="dokod-inbox-viewport">
      {pendingAboveCount > 0 ? (
        <button
          type="button"
          className="dokod-inbox-floating-new"
          onClick={scrollToNewest}
        >
          <ChevronUpIcon aria-hidden size={13} />
          <span>
            <RollingText text={t("assistant.inbox.newArrivals", { count: pendingAboveCount })} identityKey={state.itemState} />
          </span>
        </button>
      ) : null}

      <div
        ref={setListElCombinedRef}
        className="dokod-assistant-inbox-sections dokod-glider-host"
        onScroll={handleListScroll}
        onKeyDown={handleListKeyDown}
        onFocusCapture={event => {
          setFocusedId(event.target.closest<HTMLElement>("[data-inbox-item-id]")?.dataset.inboxItemId ?? "");
        }}
        onPointerMove={inboxGlider.onPointerMove}
        onPointerLeave={inboxGlider.onPointerLeave}
        onTransitionEnd={handleSectionsTransitionEnd}
      >
        <span ref={inboxGlider.gliderRef} className="dokod-hover-glider" aria-hidden="true" />

        {showingArchived ? (
          <div className="dokod-inbox-subview-banner" role="status">
            <span className="dokod-inbox-subview-banner-title">
              <ArchiveHistoryIcon aria-hidden size={13} />
              <span>{t("assistant.inbox.archivedTitle")}</span>
            </span>
            <div className="dokod-inbox-subview-banner-actions">
              <button
                type="button"
                className="dokod-inbox-subview-banner-link"
                onClick={() => switchItemState("active")}
              >
                {t("assistant.inbox.backToActive")}
              </button>
              {showInlineToolbar ? panelToolbarActions : null}
            </div>
          </div>
        ) : (
          <section className={`dokod-inbox-group${isActiveEmpty ? " dokod-inbox-group--empty" : ""}`}>
            <div className="dokod-inbox-group-bar">
              <button
                type="button"
                className={`dokod-inbox-group-head${hasRecentItems ? "" : " dokod-inbox-group-head--static"}`}
                tabIndex={hasRecentItems ? undefined : -1}
                aria-expanded={hasRecentItems ? !recentCollapsed : undefined}
                onClick={() => {
                  if (!hasRecentItems) return;
                  playUiSound("tick");
                  setRecentCollapsed((value) => !value);
                }}
              >
                <span className="dokod-inbox-group-label">
                  <span>{t("assistant.inbox.sections.recent")}</span>
                  <span className="dokod-home-tasks__group-count">
                    <RollingNumber value={recentItems.length} identityKey={state.itemState} />
                  </span>
                </span>
                {hasRecentItems ? (
                  <ChevronDownIcon
                    aria-hidden
                    size={14}
                    className={`dokod-inbox-group-chevron${recentCollapsed ? " is-collapsed" : ""}`}
                  />
                ) : null}
              </button>
              {showInlineToolbar ? panelToolbarActions : archiveRecentAction}
            </div>
            {state.phase === "loading" && state.items.length === 0 ? (
              <ListLoadingSkeleton label={t("assistant.inbox.loading")} className="px-1 pt-1" rows={4} />
            ) : isActiveEmpty ? (
              <InboxEmptyState
                connectedConnectors={connectedConnectors}
                onOpenConnectors={openConnectors}
                showConnectAction={showInboxOnboardingEmpty}
                t={t}
              />
            ) : hasRecentItems ? (
              <div
                className="dokod-reveal-grid"
                data-open={!recentCollapsed ? "true" : "false"}
                inert={recentCollapsed || undefined}
              >
                <div className="dokod-reveal-clip">
                  {renderRows(recentRows, !recentCollapsed)}
                </div>
              </div>
            ) : null}
          </section>
        )}

        {showingArchived && state.phase === "loading" && state.items.length === 0 ? (
          <ListLoadingSkeleton label={t("assistant.inbox.loading")} className="px-1 pt-1" rows={4} />
        ) : null}

        {showingArchived && state.phase === "ready" && state.items.length === 0 ? (
          <div className="dokod-inbox-empty-plain" role="status">
            <ArchiveHistoryIcon aria-hidden size={18} />
            <span>{t("assistant.inbox.emptyArchived")}</span>
          </div>
        ) : null}

        {showingArchived && bodyItems.length > 0 ? (
          renderRows(bodyItems)
        ) : null}

        {laterRows.length > 0 ? (
          <section className="dokod-inbox-group">
            <div className="dokod-inbox-group-bar">
              <button
                type="button"
                className="dokod-inbox-group-head"
                aria-expanded={laterOpen}
                onClick={toggleLater}
              >
                <span className="dokod-inbox-group-label">
                  <span>
                    <RollingText text={t("assistant.inbox.laterToggle", { count: laterItems.length })} identityKey={state.itemState} />
                  </span>
                </span>
                <ChevronDownIcon
                  aria-hidden
                  size={14}
                  className={`dokod-inbox-group-chevron${!laterOpen ? " is-collapsed" : ""}`}
                />
              </button>
            </div>
            <div
              className="dokod-reveal-grid dokod-inbox-later-reveal"
              data-open={laterOpen ? "true" : "false"}
              inert={!laterOpen || undefined}
            >
              <div className="dokod-reveal-clip">
                <div className="dokod-inbox-later-list">
                  {renderRows(laterRows, laterOpen)}
                </div>
              </div>
            </div>
          </section>
        ) : null}

        {state.nextCursor ? (
          <div className="dokod-inbox-more">
            <Button size="xs" variant="outline" disabled={state.loadingMore} onClick={() => void inbox.loadMore()}>
              {state.loadingMore ? t("assistant.inbox.loadingMore") : t("assistant.inbox.loadMore")}
            </Button>
          </div>
        ) : null}
      </div>
    </div>

    <InboxSettingsDialog
      section={inboxSettingsOpen ? "denoise" : null}
      onClose={() => setInboxSettingsOpen(false)}
      onOpenConnectors={openConnectors}
      onOpenAssistantSettings={onOpenSettings ? () => onOpenSettings("general") : undefined}
    />
  </InboxClockContext.Provider>;
});

/** The bar is the only visual sign of emphasis, so the card's accessible name states it. */
const cardAriaKeys: Readonly<Record<InboxEmphasis, string>> = {
  urgent: "assistant.inbox.cardAriaUrgent",
  attention: "assistant.inbox.cardAriaAttention",
};

/** GitHub rows, and merged cards made only of them, take two lines; every other row is one line. */
function isTwoLineInboxItem(item: InboxItem): boolean {
  return item.group
    ? item.group.memberOrigins.length > 0 && item.group.memberOrigins.every(origin => origin === "github-pr")
    : Boolean(item.facts.pullRequest);
}

export const InboxCardRow = memo(function InboxCardRow({
  item,
  itemState = "active",
  locale,
  t,
  archiving,
  isSelected,
  isEntering,
  isPulsing,
  backlink,
  onSelect,
  onPreloadItem,
  onHoverDismissUnread,
  onArchive,
  onHandoff,
  onTogglePin,
  onOpenBacklink,
  onLocateBacklinkInConversation,
  onLocateQuoteSource,
}: {
  item: InboxItem;
  itemState?: InboxItemState;
  locale: ReturnType<typeof useDokodI18n>["locale"];
  t: DokodTranslateFn;
  archiving: boolean;
  isSelected: boolean;
  isEntering: boolean;
  isPulsing: boolean;
  backlink?: InboxTaskBacklink;
  onSelect(id: string): void;
  onPreloadItem(id: string): void;
  onHoverDismissUnread?(id: string): void;
  onArchive(id: string, groupKey?: string, press?: ArchivePress): void;
  onHandoff(item: InboxItem, title: string): void;
  onTogglePin(item: InboxItem): void;
  onOpenBacklink?(backlink: InboxTaskBacklink): void;
  onLocateBacklinkInConversation?(backlink: InboxTaskBacklink): void;
  onLocateQuoteSource?(item: InboxItem): void;
}) {
  const isUnread = isInboxRowUnread({ itemState, unread: Boolean(item.unread) });
  const meta = originMeta(item, t, 15);
  const isCalendarItem = Boolean(item.facts.calendarInvitation || item.facts.calendarConflict);
  const calendarDayKey = useInboxLocalDateKey(isCalendarItem);
  const view = describeInboxItem(
    item,
    t,
    locale,
    isCalendarItem ? localDateKeyToNoonMs(calendarDayKey) : undefined,
  );
  const hoverReadTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(hoverReadTimerRef.current), []);
  const handoffPreview = useActionPreview(
    archiving
      ? null
      : (trigger) => {
          const content = inboxHandoffContent(item, view.title, t);
          return content ? previewInComposer(content, trigger) : undefined;
        },
  );
  const group = item.group;
  const displayTimeRaw = group?.newestMemberAt ?? item.displayAt;
  const hasDisplayTime = Boolean(displayTimeRaw) && Number.isFinite(Date.parse(displayTimeRaw));
  const allowUpcomingTime = !group?.newestMemberAt && inboxItemAllowsUpcomingTime(item);
  const canArchive = item.state !== "archived";
  const guestChannel = channelPresentation(item.facts.guestNote?.channel);
  const leadIcon = view.pullRequest
    ? pullRequestGlyphIcon(view.pullRequest.glyph, 15)
    : guestChannel ? <guestChannel.icon aria-hidden size={14} /> : meta.icon;
  const leadTone = view.pullRequest
    ? `pr-${view.pullRequest.glyph}`
    : item.originKind === "user"
      ? "note"
      : item.originKind === "guest"
        ? "guest"
        : item.originKind === "agent" || item.facts.agentPost
          ? "agent"
          : item.originKind === "automation" || item.facts.automationRun
            ? (view.badge?.tone === "danger" ? "danger" : "automation")
            : "connector";
  const guestSender = item.facts.guestNote
    ? (item.facts.guestNote.senderName || item.facts.guestNote.senderId)?.trim()
    : undefined;

  // Who a chat, mail or guest row is from; the row starts with this person's avatar.
  const person = group
    ? null
    : view.chat
      ? {
          name: view.chat.senderName || (view.chat.isDirect ? view.title : ""),
          avatarUrl: view.chat.senderAvatarUrl,
        }
      : { name: view.mail?.senderName || guestSender || "", avatarUrl: undefined };

  // GitHub rows take two lines: the title, then the repository and number (or the merged card's origin and count).
  const pullRequest = !group ? view.pullRequest : undefined;
  const pullRequestUrl = pullRequest && view.assets.find(asset => asset.id === INBOX_ORIGIN_ASSET_ID)?.url;
  const { copy } = useCopyFeedback();
  const twoLine = isTwoLineInboxItem(item);
  const pullRequestAuthor = pullRequest?.authorLogin || pullRequest?.reviewFeedback?.author;

  // Other rows are one line: a title or name, then the detail that gives way first.
  let primary = view.headline;
  let secondary = "";
  const speaker = !group && view.chat?.isGroup ? view.speaker : undefined;
  if (group) {
    // The icon shows the first member's origin, so origins are named only when there are several.
    if (twoLine || group.memberOrigins.length > 1) {
      secondary = group.memberOrigins.map(origin => connectorLabel(origin, t)).join(t("assistant.inbox.listSeparator"));
    }
  } else if (view.chat) {
    primary = view.chat.isDirect && person?.name ? person.name : view.title;
    secondary = speaker ? "" : view.summary.trim();
  } else if (leadTone === "note") {
    primary = view.title;
    secondary = view.context;
  } else if (leadTone === "agent") {
    primary = view.title;
  } else if (person?.name) {
    primary = person.name;
    secondary = view.headline;
  } else if (leadTone === "guest" || leadTone === "connector") {
    const isKnownKind = leadTone !== "connector" || isCalendarItem || Boolean(view.mail);
    secondary = view.context || (view.title !== view.headline ? view.title : "") || (isKnownKind ? "" : meta.label);
  }
  if (secondary === primary) secondary = "";
  const statusBadge = group ? null : view.badge;
  const headerTime = hasDisplayTime ? (
    <InboxRelativeTime
      displayAt={displayTimeRaw}
      allowUpcoming={!group && allowUpcomingTime}
      locale={locale}
      t={t}
    />
  ) : null;
  const backlinkStatusLabel =
    backlink?.status === "waiting"
      ? t("assistant.routerConversations.statusWaiting")
      : backlink?.status === "later"
      ? t("assistant.tasksRail.status.later")
      : backlink?.status === "done"
        ? t("assistant.inbox.cards.automation.badges.succeeded")
        : t("assistant.routerConversations.statusRunning");
  const canLocateBacklink = Boolean(
    backlink && onLocateBacklinkInConversation && (backlink.messageId || backlink.runId),
  );
  const memberCountNode = group ? (
    <span className="dokod-inbox-card-member-count">
      <RollingText text={t("assistant.inbox.groupMemberCount", { count: group.memberCount })} />
    </span>
  ) : null;
  const statusNode = statusBadge ? (
    <span className="dokod-inbox-inline-status" data-tone={statusBadge.tone || undefined}>
      <span className="dokod-inbox-inline-status-dot" aria-hidden="true" />
      <OverflowTooltip label={statusBadge.label} side="bottom" delayDuration={250}>
        <span className="dokod-inbox-inline-status-label">{statusBadge.label}</span>
      </OverflowTooltip>
    </span>
  ) : null;
  const backlinkNode = backlink ? (
    <QuickTooltip label={backlink.taskTitle || backlinkStatusLabel}>
      <button
        type="button"
        className="dokod-inbox-backlink-pill"
        data-status={backlink.status}
        onClick={event => {
          event.stopPropagation();
          playUiSound("tick", { event });
          onOpenBacklink?.(backlink);
        }}
      >
        {backlink.status === "done" ? (
          <CheckIcon aria-hidden size={11.5} />
        ) : (
          <span className="dokod-inbox-backlink-dot" aria-hidden="true" />
        )}
        <span>{backlinkStatusLabel}</span>
      </button>
    </QuickTooltip>
  ) : null;
  const pinLabel = t(item.pinned ? "assistant.inbox.unpin" : "assistant.inbox.pin");
  const leadNode = (
    <span
      className="dokod-inbox-card-lead"
      data-lead-tone={isUnread ? "unread" : leadTone}
      role="img"
      aria-label={isUnread ? t("assistant.inbox.cards.mail.badges.unread") : guestChannel?.label ?? meta.label}
    >
      {isUnread ? (
        <span className="dokod-inbox-card-unread-dot" aria-hidden="true" />
      ) : (
        leadIcon
      )}
    </span>
  );

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <article
          className="dokod-inbox-card dokod-inbox-item-card"
          data-two-line={twoLine || undefined}
          role="button"
          tabIndex={0}
          data-glider-item="true"
          data-inbox-item-id={item.id}
          data-selected={isSelected ? "true" : undefined}
          aria-current={isSelected || undefined}
          data-unread={isUnread ? "true" : undefined}
          data-priority={view.emphasis ?? undefined}
          data-pinned={item.pinned || undefined}
          data-backlink={backlink?.status}
          data-archivable={canArchive ? "true" : undefined}
          data-entering={isEntering ? "true" : undefined}
          data-pulsing={isPulsing ? "true" : undefined}
          aria-label={t(view.emphasis ? cardAriaKeys[view.emphasis] : "assistant.inbox.cardAria", { title: view.headline })}
          onPointerEnter={event => {
            if (event.pointerType === "mouse" && event.buttons === 0) {
              void preloadInboxItemDetailDrawer().catch(() => undefined);
              onPreloadItem(item.id);
            }
            const resizingPane =
              typeof document !== "undefined" &&
              document.documentElement.dataset.resizingPane === "true";
            if (
              shouldDismissInboxUnreadOnHover({
                item,
                itemState,
                unread: Boolean(item.unread),
                archiving,
                pointerType: event.pointerType,
                buttons: event.buttons,
                resizingPane,
              })
            ) {
              hoverReadTimerRef.current = setTimeout(() => onHoverDismissUnread?.(item.id), INBOX_HOVER_READ_DWELL_MS);
            }
          }}
          onPointerLeave={() => clearTimeout(hoverReadTimerRef.current)}
          onFocus={() => {
            void preloadInboxItemDetailDrawer().catch(() => undefined);
            onPreloadItem(item.id);
          }}
          onPointerDown={() => {
            void preloadInboxItemDetailDrawer().catch(() => undefined);
          }}
          onClick={() => onSelect(item.id)}
          onKeyDown={event => {
            if (event.target !== event.currentTarget || isImeKeyboardEvent(event)) return;
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onSelect(item.id);
            }
          }}
        >
          {onLocateQuoteSource && !group && inboxQuoteSource(item) ? (
            <span className="dokod-inbox-card-locate-wrap">
              {leadNode}
              <QuickTooltip label={t("assistant.tasksRail.actions.locateInChat")}>
                <BareIconButton
                  size="sm"
                  className="dokod-inbox-card-locate-btn"
                  aria-label={t("assistant.tasksRail.actions.locateInChat")}
                  title=""
                  onPointerDown={event => event.stopPropagation()}
                  onClick={event => {
                    event.stopPropagation();
                    onLocateQuoteSource(item);
                  }}
                >
                  <LocateCrosshairLinedIcon aria-hidden size={16} />
                </BareIconButton>
              </QuickTooltip>
            </span>
          ) : leadNode}
          <div className="dokod-inbox-card-body">
            <div className="dokod-inbox-card-head">
              <OverflowTooltip
                label={[primary, speaker, twoLine ? "" : secondary].filter(Boolean).join(" ")}
                targetSelector=".dokod-inbox-card-title, .dokod-inbox-card-context"
                side="left"
                align="center"
                sideOffset={54}
                delayDuration={250}
                contentClassName="max-w-[min(360px,calc(100vw-24px))] rounded-[var(--radius-control)] py-1.5 whitespace-normal text-left leading-[1.45] [overflow-wrap:anywhere]"
              >
                <div className="dokod-inbox-card-line">
                  {person?.name ? (
                    <InboxPersonAvatar name={person.name} avatarUrl={person.avatarUrl} size={16} />
                  ) : null}
                  {primary ? (
                    <h3 className="dokod-inbox-card-title" data-sender={!view.chat && person?.name ? "true" : undefined}>
                      {primary}
                    </h3>
                  ) : null}
                  {speaker ? <span className="dokod-inbox-card-context" data-speaker>{speaker}</span> : null}
                  {secondary && !twoLine ? <span className="dokod-inbox-card-context" data-message={!group && view.chat ? "true" : undefined}>{secondary}</span> : null}
                </div>
              </OverflowTooltip>
              {twoLine ? null : <>{memberCountNode}{statusNode}{backlinkNode}</>}
              {(headerTime || (item.pinned && canArchive) || canArchive) ? (
                <span className="dokod-inbox-card-meta-right" data-locatable={canLocateBacklink || undefined}>
                  {item.pinned && canArchive ? (
                    <span
                      className="dokod-inbox-card-pin"
                      aria-label={t("assistant.inbox.pinnedAria")}
                    >
                      <PinIcon aria-hidden size={11.5} />
                    </span>
                  ) : null}
                  {twoLine && group ? null : headerTime}
                  {canArchive ? (
                    <span className="dokod-inbox-card-quick-actions" onClick={event => event.stopPropagation()}>
                      {backlink && canLocateBacklink ? (
                        <QuickTooltip label={t("assistant.tasksRail.actions.locateInChat")}>
                          <BareIconButton
                            size="sm"
                            className="dokod-inbox-card-action-btn"
                            aria-label={t("assistant.tasksRail.actions.locateInChat")}
                            title=""
                            onPointerDown={event => event.stopPropagation()}
                            onClick={event => {
                              event.stopPropagation();
                              onLocateBacklinkInConversation?.(backlink);
                            }}
                          >
                            <LocateCrosshairLinedIcon aria-hidden size={14} />
                          </BareIconButton>
                        </QuickTooltip>
                      ) : null}
                      <QuickTooltip label={t("assistant.inbox.handoffAction")}>
                        <BareIconButton
                          size="sm"
                          className="dokod-inbox-card-action-btn"
                          aria-label={t("assistant.inbox.handoffAction")}
                          title=""
                          disabled={archiving}
                          {...handoffPreview}
                          onPointerDown={event => event.stopPropagation()}
                          onClick={event => {
                            event.stopPropagation();
                            onHandoff(item, view.title);
                          }}
                        >
                          <SendToChatLinedIcon aria-hidden size={14} />
                        </BareIconButton>
                      </QuickTooltip>
                      <QuickTooltip label={t("assistant.inbox.archiveTooltip")}>
                        <BareIconButton
                          size="sm"
                          className="dokod-inbox-card-action-btn"
                          data-archive-action="true"
                          aria-label={t("assistant.inbox.archiveAria")}
                          title=""
                          disabled={archiving}
                          onPointerDown={event => event.stopPropagation()}
                          onClick={event => {
                            event.stopPropagation();
                            // A keyboard press keeps the notice at the top, clear of the row that takes the focus.
                            onArchive(item.id, item.group?.groupKey, event.detail > 0 ? { button: event.currentTarget, title: view.title } : undefined);
                          }}
                        >
                          <CheckAllLinedIcon aria-hidden size={13.5} />
                        </BareIconButton>
                      </QuickTooltip>
                    </span>
                  ) : null}
                </span>
              ) : null}
            </div>
            {twoLine ? (
              <div className="dokod-inbox-card-meta">
                <span className="dokod-inbox-card-meta-left">
                  {pullRequestAuthor ? (
                    <QuickTooltip label={pullRequestAuthor.startsWith("@") ? pullRequestAuthor : `@${pullRequestAuthor}`} side="top">
                      <span className="dokod-inbox-card-meta-avatar">
                        <InboxPersonAvatar name={pullRequestAuthor} avatarUrl={githubAvatarUrl(pullRequestAuthor)} size={15} />
                      </span>
                    </QuickTooltip>
                  ) : null}
                  {pullRequest ? (
                    <span className="dokod-inbox-pr-meta-target"><PullRequestTarget pr={pullRequest} /></span>
                  ) : (
                    <span className="dokod-inbox-card-context">{secondary}</span>
                  )}
                  {memberCountNode}
                  {statusNode}
                  {backlinkNode}
                </span>
                {group ? headerTime : pullRequest?.diff ? (
                  <PullRequestDiffStat diff={pullRequest.diff} identityKey={item.id} />
                ) : null}
              </div>
            ) : null}
          </div>
        </article>
      </ContextMenuTrigger>
      <ContextMenuContent
        className="min-w-[176px] p-1"
        onCloseAutoFocus={(event) => event.preventDefault()}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        {backlink && canLocateBacklink ? (
          <ContextMenuItem
            onSelect={(event) => {
              event.stopPropagation();
              onLocateBacklinkInConversation?.(backlink);
            }}
          >
            <LocateCrosshairLinedIcon aria-hidden size={14} />
            <span>{t("assistant.tasksRail.actions.locateInChat")}</span>
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem
          disabled={archiving}
          onSelect={(event) => {
            event.stopPropagation();
            onHandoff(item, view.title);
          }}
        >
          <SendToChatLinedIcon aria-hidden size={14} />
          <span>{t("assistant.inbox.handoffAction")}</span>
        </ContextMenuItem>
        {pullRequestUrl ? (
          <ContextMenuItem
            onSelect={(event) => {
              event.stopPropagation();
              void copy(pullRequestUrl, {
                copiedLabel: t("assistant.inbox.pullRequestDetail.linkCopied"),
                playSound: true,
              });
            }}
          >
            <CopyIcon aria-hidden size={14} />
            <span>{t("assistant.inbox.pullRequestDetail.copyPrLink")}</span>
          </ContextMenuItem>
        ) : null}
        {canArchive ? (
          <ContextMenuItem
            disabled={archiving}
            onSelect={(event) => {
              event.stopPropagation();
              onTogglePin(item);
            }}
          >
            <PinIcon
              aria-hidden
              size={14}
              className={item.pinned ? "text-[var(--brand-ink)]" : undefined}
            />
            <span>{pinLabel}</span>
          </ContextMenuItem>
        ) : null}
        {canArchive ? (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem
              disabled={archiving}
              onSelect={(event) => {
                event.stopPropagation();
                onArchive(item.id, item.group?.groupKey);
              }}
            >
              <CheckAllLinedIcon aria-hidden size={14} />
              <span>{t("assistant.inbox.archiveTooltip")}</span>
            </ContextMenuItem>
          </>
        ) : null}
      </ContextMenuContent>
    </ContextMenu>
  );
});
