import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
  type ReactNode,
  type WheelEvent as ReactWheelEvent,
} from "react";

import type { BrowserTabTask } from "@dokod/sdk";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@dokod/ui-system/components/tooltip";
import {
  ActivitySpinnerIcon,
  AddIcon,
  CloseIcon,
  CloudLinedIcon,
  IncognitoLinedIcon,
} from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";

import { useDokodI18n } from "../../../i18n";
import { desktopBrowserTabLabel, desktopBrowserTabSite, isHandedOver, takenFromAgent } from "../application/tabs";
import type { DesktopBrowserDownload, DesktopBrowserTabSummary } from "../contract";
import { AgentTabCloseDialog } from "./AgentTabCloseDialog";
import { DownloadStateIcon } from "./DownloadStateIcon";
import type { BrowserTabAgentBadge } from "./useBrowserTabAgents";
import { useBrowserThreadTitles } from "./useBrowserThreadTitles";

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

/**
 * The full name of a tab and where it is from. In the desktop app the page is drawn by the system
 * over everything below the address bar, so this stays compact above the page, and
 * lets clicks through to the address bar it covers.
 */
function TabTooltip({
  title,
  detail,
  children,
}: {
  readonly title: string;
  readonly detail?: ReactNode;
  readonly children: ReactElement;
}) {
  if (!title && !detail) return children;
  return (
    <Tooltip disableHoverableContent>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        variant="card"
        side="bottom"
        align="start"
        sideOffset={4}
        className="pointer-events-none max-w-[min(640px,calc(100vw-24px))] flex-col items-start gap-0.5 py-1"
      >
        {title ? <span className="font-medium text-[var(--text-primary)]">{title}</span> : null}
        {detail ? (
          <span className="flex max-w-full items-center gap-2 truncate text-[var(--text-tertiary)]">{detail}</span>
        ) : null}
      </TooltipContent>
    </Tooltip>
  );
}

const TAB_MAX_WIDTH = 180;
const pendingLastTabRemoval = new WeakMap<HTMLElement, MutationObserver>();

function clearPendingRemoval(strip: HTMLElement): void {
  pendingLastTabRemoval.get(strip)?.disconnect();
  pendingLastTabRemoval.delete(strip);
}

/**
 * Keeps the close button of the next tab under the pointer while tabs are closed one after another: the others
 * keep their widths until the pointer leaves the row, and after the last tab the rest stretch to its right edge.
 */
function holdTabWidths(tab: HTMLElement): void {
  const strip = tab.parentElement;
  if (!strip) return;
  const tabs = [...strip.querySelectorAll<HTMLElement>(":scope > [data-strip-tab]")];
  const hold = (items: readonly HTMLElement[], width?: number): void => {
    const widths = items.map((item) => width ?? item.getBoundingClientRect().width);
    items.forEach((item, index) => {
      item.style.flex = `0 0 ${widths[index]}px`;
    });
  };
  clearPendingRemoval(strip);
  hold(tabs);
  if (tab === tabs[tabs.length - 1]) {
    const rest = tabs.slice(0, -1);
    const first = rest[0];
    if (first) {
      const gap = Number.parseFloat(getComputedStyle(strip).columnGap) || 0;
      const span = tab.getBoundingClientRect().right - first.getBoundingClientRect().left;
      const width = Math.min(TAB_MAX_WIDTH, (span + gap) / rest.length - gap);
      const removal = new MutationObserver(() => {
        if (tab.isConnected) return;
        clearPendingRemoval(strip);
        hold(rest.filter((item) => item.isConnected), width);
      });
      pendingLastTabRemoval.set(strip, removal);
      removal.observe(strip, { childList: true });
    }
  }
  if (strip.dataset.heldWidths !== undefined) return;
  strip.dataset.heldWidths = "";
  strip.addEventListener(
    "pointerleave",
    () => {
      clearPendingRemoval(strip);
      delete strip.dataset.heldWidths;
      for (const item of strip.querySelectorAll<HTMLElement>(":scope > [data-strip-tab]")) item.style.flex = "";
    },
    { once: true },
  );
}

/** One tab of the row: its label selects it, the button beside it or a middle click closes it. */
export function StripTab({
  selected,
  ephemeral = false,
  title,
  detail,
  onSelect,
  onClose,
  closeLabel,
  tabIndex,
  indicator,
  closeOnHover = false,
  statusLine,
  className = "",
  children,
  ...rest
}: {
  readonly selected: boolean;
  readonly ephemeral?: boolean;
  readonly title: string;
  readonly detail?: ReactNode;
  readonly onSelect: () => void;
  /** Absent for a tab that the user cannot close. */
  readonly onClose?: () => void;
  readonly closeLabel: string;
  readonly tabIndex?: number;
  /** Whose tab it is. It gives its place to the close button under the pointer. */
  readonly indicator?: ReactNode;
  readonly closeOnHover?: boolean;
  readonly statusLine?: ReactNode;
  readonly children: ReactNode;
} & Omit<ComponentPropsWithoutRef<"div">, "title" | "onSelect"> & {
    readonly [attribute: `data-${string}`]: string | undefined;
  }) {
  const surfaceClass = ephemeral
    ? selected
      ? "bg-[color-mix(in_srgb,var(--brand-primary)_13%,transparent)] font-medium text-[var(--text-primary)] ring-1 ring-inset ring-[color-mix(in_srgb,var(--brand-primary)_36%,transparent)]"
      : "bg-[color-mix(in_srgb,var(--brand-primary)_6%,transparent)] text-[var(--text-secondary)] ring-1 ring-inset ring-[color-mix(in_srgb,var(--brand-primary)_20%,transparent)] hover:bg-[color-mix(in_srgb,var(--brand-primary)_11%,transparent)] has-[button[role=tab]:focus-visible]:bg-[color-mix(in_srgb,var(--brand-primary)_11%,transparent)]"
    : selected
      ? "bg-[var(--surface-selection-subtle)] font-medium text-[var(--text-primary)]"
      : "text-[var(--text-secondary)] hover:bg-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] has-[button[role=tab]:focus-visible]:bg-[color-mix(in_srgb,var(--text-primary)_6%,transparent)]";

  const closeUnderPointer = (event: ReactMouseEvent<HTMLButtonElement>): void => {
    const tab = event.currentTarget.closest<HTMLElement>("[data-strip-tab]");
    // A keyboard press has no pointer to keep the next tab under.
    if (tab && event.detail > 0) holdTabWidths(tab);
    onClose?.();
  };
  return (
    <div
      {...rest}
      data-strip-tab=""
      onMouseDown={(event) => {
        if (event.button === 1 && onClose) event.preventDefault();
      }}
      onAuxClick={(event) => {
        if (event.button !== 1 || !onClose) return;
        event.preventDefault();
        holdTabWidths(event.currentTarget);
        onClose();
      }}
      className={`group relative flex h-7 min-w-[92px] max-w-[180px] flex-[0_1_180px] items-center gap-1.5 rounded-[var(--radius-control)] px-2 type-meta transition-colors ${surfaceClass}${className}`}
    >
      <TabTooltip title={title} detail={detail}>
        <button
          type="button"
          role="tab"
          aria-selected={selected}
          tabIndex={tabIndex}
          className={`flex min-w-0 flex-1 items-center gap-1.5 bg-transparent p-0 text-left text-inherit outline-none before:absolute before:inset-0${
            closeOnHover && onClose ? " group-hover:pr-[22px] group-focus-within:pr-[22px]" : ""
          }`}
          onClick={onSelect}
        >
          {children}
        </button>
      </TabTooltip>
      {indicator && onClose ? (
        <span className="relative flex size-4 shrink-0 items-center justify-center">
          <span className="pointer-events-none flex items-center justify-center transition-opacity group-hover:opacity-0 group-focus-within:opacity-0">
            {indicator}
          </span>
          <button
            type="button"
            data-slot="desktop-browser-tab-close"
            aria-label={closeLabel}
            className="absolute inset-0 flex items-center justify-center rounded before:absolute before:-top-1.5 before:-right-2 before:-bottom-1.5 before:-left-1 text-[var(--text-tertiary)] opacity-0 transition-opacity hover:bg-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] hover:text-[var(--text-primary)] group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
            onClick={closeUnderPointer}
          >
            <CloseIcon aria-hidden size={11} />
          </button>
        </span>
      ) : indicator ? (
        <span className="flex size-4 shrink-0 items-center justify-center">{indicator}</span>
      ) : onClose ? (
        <button
          type="button"
          data-slot="desktop-browser-tab-close"
          aria-label={closeLabel}
          className={`${closeOnHover ? "absolute right-2" : "relative"} flex size-4 shrink-0 items-center justify-center rounded before:absolute before:-top-1.5 before:-right-2 before:-bottom-1.5 before:-left-1 text-[var(--text-tertiary)] transition-opacity hover:bg-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] hover:text-[var(--text-primary)] ${
            selected && !closeOnHover
              ? "opacity-100"
              : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
          }`}
          onClick={closeUnderPointer}
        >
          <CloseIcon aria-hidden size={11} />
        </button>
      ) : null}
      {statusLine}
    </div>
  );
}

/** The tabs of the browser panel: those of this computer, then those of the cloud Browser. */
export function BrowserTabStrip({
  visible = true,
  tabs,
  selectedId,
  agentBadgeOf,
  downloadOf,
  onHoverTab,
  onContextMenuTab,
  onReorderLocalTabs,
  select,
  canClose,
  close,
  newTab,
  before,
  after,
}: {
  readonly visible?: boolean;
  readonly tabs: readonly DesktopBrowserTabSummary[];
  readonly selectedId: string | undefined;
  /** Known Agent provider badge for an Agent-owned or Agent-handed-off tab, or null when unresolved. */
  readonly agentBadgeOf?: (tab: DesktopBrowserTabSummary) => BrowserTabAgentBadge | null;
  /** The download that a tab shows in place of a page. */
  readonly downloadOf?: (tab: DesktopBrowserTabSummary) => DesktopBrowserDownload | undefined;
  readonly onHoverTab?: (tab: DesktopBrowserTabSummary | null) => void;
  readonly onContextMenuTab?: (tab: DesktopBrowserTabSummary, event: ReactMouseEvent<HTMLDivElement>) => void;
  readonly onReorderLocalTabs?: (orderedTabIds: readonly string[]) => void;
  readonly select: (tab: DesktopBrowserTabSummary) => void;
  readonly canClose: (tab: DesktopBrowserTabSummary) => boolean;
  readonly close: (tab: DesktopBrowserTabSummary, task?: BrowserTabTask) => void;
  readonly newTab?: () => void;
  /** Tabs of files and pages that precede those of the browser. */
  readonly before?: ReactNode;
  readonly after?: ReactNode;
}) {
  const { t } = useDokodI18n();
  const threadTitleOf = useBrowserThreadTitles(tabs.filter((tab) => tab.ownerKind === "agent"), visible);
  const [pending, setPending] = useState<DesktopBrowserTabSummary | null>(null);
  const pendingRestoreTabIdRef = useRef<string | null>(null);
  const intentionalDismissRef = useRef(false);
  const confirming = pending && visible && tabs.some((tab) =>
    tab.tabId === pending.tabId && tab.cloudContextId === pending.cloudContextId &&
    tab.ownerKind === "agent" && tab.threadId === pending.threadId,
  );
  useEffect(() => {
    if (pending && !confirming) {
      if (visible && !intentionalDismissRef.current) {
        pendingRestoreTabIdRef.current = pending.tabId;
      }
      intentionalDismissRef.current = false;
      setPending(null);
    }
  }, [pending, confirming, visible]);
  const stripRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!visible) {
      pendingRestoreTabIdRef.current = null;
      return;
    }
    if (pending || pendingRestoreTabIdRef.current === null) return;
    const tabId = pendingRestoreTabIdRef.current;
    pendingRestoreTabIdRef.current = null;
    const strip = stripRef.current;
    if (!strip) return;
    const originalTab = [...strip.querySelectorAll<HTMLElement>("[data-strip-tab]")].find(
      (el) => el.dataset.tabId === tabId,
    );
    const originalClose = originalTab?.querySelector<HTMLButtonElement>(
      'button[data-slot="desktop-browser-tab-close"]:not(:disabled)',
    );
    if (originalClose) {
      originalClose.focus();
      return;
    }
    const fallbackTab =
      originalTab?.querySelector<HTMLButtonElement>('button[role="tab"]') ??
      strip.querySelector<HTMLButtonElement>('button[role="tab"][aria-selected="true"]') ??
      strip.querySelector<HTMLButtonElement>('button[role="tab"]');
    fallbackTab?.focus();
  }, [pending, visible]);
  const [overflowFade, setOverflowFade] = useState<{ readonly left: boolean; readonly right: boolean }>({
    left: false,
    right: false,
  });
  const [draggedTabId, setDraggedTabId] = useState<string | null>(null);
  const [dragOverTabId, setDragOverTabId] = useState<string | null>(null);

  // Tabs that go away under the pointer report no leave, and what the hover began would go on.
  const hoverTab = useRef(onHoverTab);
  hoverTab.current = onHoverTab;
  useEffect(() => {
    if (!visible) return undefined;
    const leave = (): void => hoverTab.current?.(null);
    const leaveHidden = (): void => {
      if (document.visibilityState === "hidden") leave();
    };
    document.addEventListener("visibilitychange", leaveHidden);
    return () => {
      document.removeEventListener("visibilitychange", leaveHidden);
      leave();
    };
  }, [visible]);

  const updateOverflowFade = useCallback((): void => {
    const strip = stripRef.current;
    if (!strip) return;
    const left = strip.scrollLeft > 2;
    const right = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2;
    setOverflowFade((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  // Keep the selected tab in sight when tabs open and close, when another one is selected, and when
  // the row changes its width. `before` holds tabs of its own, so the row itself is asked for it.
  const revealed = useRef<{ readonly tab: Element | null; readonly count: number } | null>(null);
  const revealSelected = useCallback(
    (smooth: boolean): void => {
      const target = stripRef.current?.querySelector('[role="tab"][aria-selected="true"]')?.parentElement;
      if (target && typeof target.scrollIntoView === "function") {
        target.scrollIntoView({
          block: "nearest",
          inline: "nearest",
          behavior: smooth && !prefersReducedMotion() ? "smooth" : "auto",
        });
      }
      updateOverflowFade();
    },
    [updateOverflowFade],
  );
  useLayoutEffect(() => {
    if (!visible) {
      revealed.current = null;
      return;
    }
    const strip = stripRef.current;
    if (!strip) return;
    const tab = strip.querySelector('[role="tab"][aria-selected="true"]');
    const count = strip.querySelectorAll('[role="tab"]').length;
    const last = revealed.current;
    if (last && last.tab === tab && last.count === count) return;
    revealed.current = { tab, count };
    // The panels draw this row each on their own, so a row that has just appeared must not move.
    revealSelected(last !== null);
  });
  useEffect(() => {
    const strip = stripRef.current;
    if (!visible || !strip || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(() => revealSelected(false));
    observer.observe(strip);
    return () => observer.disconnect();
  }, [revealSelected, visible]);

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>): void => {
    const strip = stripRef.current;
    if (!strip || strip.scrollWidth <= strip.clientWidth) return;
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || event.deltaY === 0) return;
    strip.scrollLeft += event.deltaY;
    updateOverflowFade();
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (isImeKeyboardEvent(event)) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="tab"]')];
    const index = buttons.findIndex((button) => button === event.target);
    if (index < 0 || buttons.length < 2) return;
    let nextIndex = -1;
    if (event.key === "ArrowRight") nextIndex = (index + 1) % buttons.length;
    else if (event.key === "ArrowLeft") nextIndex = (index - 1 + buttons.length) % buttons.length;
    else if (event.key === "Home") nextIndex = 0;
    else if (event.key === "End") nextIndex = buttons.length - 1;
    const next = buttons[nextIndex];
    if (!next) return;
    event.preventDefault();
    next.focus();
    next.click();
  };

  const handleDragStart = (tab: DesktopBrowserTabSummary, event: ReactDragEvent<HTMLDivElement>): void => {
    if (tab.cloudContextId || !onReorderLocalTabs) return;
    setDraggedTabId(tab.tabId);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", tab.tabId);
  };

  const handleDragOver = (tab: DesktopBrowserTabSummary, event: ReactDragEvent<HTMLDivElement>): void => {
    if (!draggedTabId || tab.cloudContextId || draggedTabId === tab.tabId || !onReorderLocalTabs) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dragOverTabId !== tab.tabId) setDragOverTabId(tab.tabId);
  };

  const handleDrop = (target: DesktopBrowserTabSummary, event: ReactDragEvent<HTMLDivElement>): void => {
    if (!draggedTabId || target.cloudContextId || !onReorderLocalTabs) return;
    event.preventDefault();
    const localIds = tabs.filter((item) => !item.cloudContextId).map((item) => item.tabId);
    const fromIdx = localIds.indexOf(draggedTabId);
    const toIdx = localIds.indexOf(target.tabId);
    setDraggedTabId(null);
    setDragOverTabId(null);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    const nextOrder = [...localIds];
    const [moved] = nextOrder.splice(fromIdx, 1);
    if (!moved) return;
    nextOrder.splice(toIdx, 0, moved);
    onReorderLocalTabs(nextOrder);
  };

  const clearDrag = (): void => {
    setDraggedTabId(null);
    setDragOverTabId(null);
  };

  return (
    <div className="dokod-desktop-browser-tabbar flex h-9 shrink-0 items-center justify-between gap-2 bg-[var(--background)] px-2">
      <div className="relative flex min-w-0 flex-1 items-center overflow-hidden">
        <div
          ref={stripRef}
          data-slot="desktop-browser-tabs"
          role="tablist"
          onScroll={updateOverflowFade}
          onWheel={handleWheel}
          onKeyDown={handleKeyDown}
          className="dokod-desktop-browser-tabs-strip flex min-w-0 flex-1 items-center gap-1 overflow-x-auto"
        >
          {before}
          {tabs.map((tab, index) => {
            const selected = tab.tabId === selectedId;
            const download = downloadOf?.(tab);
            const site = desktopBrowserTabSite(tab.url);
            const agentControlled = tab.ownerKind === "agent";
            const cloudAgentTab = agentControlled && Boolean(tab.cloudContextId);
            const taskTitle = agentControlled ? threadTitleOf(tab.threadId) : "";
            const handedFromAgent = !agentControlled && takenFromAgent(tab);
            const hasAgentIndicator = agentControlled || handedFromAgent;
            const agentBadge = hasAgentIndicator ? (agentBadgeOf?.(tab) ?? null) : null;
            const discarded = !selected && tab.memoryState === "discarded";
            const canDrag = !tab.cloudContextId && Boolean(onReorderLocalTabs);
            const isDropTarget = dragOverTabId === tab.tabId && draggedTabId !== tab.tabId;
            const operatingLabel = agentControlled
              ? t("workspaces.preview.desktopBrowserAgentHolding")
              : agentBadge?.displayName;
            const agentIndicator = hasAgentIndicator ? (
              agentBadge ? (
                <span
                  data-slot="desktop-browser-tab-agent-icon"
                  className="relative inline-flex size-3.5 shrink-0 items-center justify-center"
                >
                  <img
                    src={agentBadge.iconUrl}
                    alt={agentBadge.displayName}
                    className="size-3.5 shrink-0 rounded-full object-contain ring-1 ring-[color-mix(in_srgb,var(--text-primary)_12%,transparent)]"
                  />
                  {agentControlled ? (
                    <span
                      data-slot="desktop-browser-tab-agent-dot"
                      aria-hidden
                      className="absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full bg-[var(--brand-primary)] ring-1 ring-[var(--background)] animate-pulse motion-reduce:animate-none"
                    />
                  ) : handedFromAgent ? (
                    <span
                      data-slot="desktop-browser-tab-human-dot"
                      aria-hidden
                      className={`absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full ring-1 ring-[var(--background)] ${
                        isHandedOver(tab) ? "bg-[var(--status-warning-strong)]" : "bg-[var(--text-secondary)]"
                      }`}
                    />
                  ) : null}
                </span>
              ) : agentControlled ? (
                <span
                  data-slot="desktop-browser-tab-agent-dot"
                  aria-hidden
                  className="size-1.5 shrink-0 rounded-full bg-[var(--brand-primary)] animate-pulse motion-reduce:animate-none"
                />
              ) : (
                <span
                  data-slot="desktop-browser-tab-human-dot"
                  aria-hidden
                  className={`size-1.5 shrink-0 rounded-full ${
                    isHandedOver(tab) ? "bg-[var(--status-warning-strong)]" : "bg-[var(--text-secondary)]"
                  }`}
                />
              )
            ) : null;

            return (
              <StripTab
                key={tab.tabId}
                data-slot="desktop-browser-tab"
                data-tab-id={tab.tabId}
                data-owner-kind={tab.ownerKind}
                data-ephemeral={tab.isEphemeral ? "true" : undefined}
                data-cloud={tab.cloudContextId ? "true" : undefined}
                data-discarded={discarded ? "true" : undefined}
                draggable={canDrag}
                onDragStart={(event) => handleDragStart(tab, event)}
                onDragOver={(event) => handleDragOver(tab, event)}
                onDrop={(event) => handleDrop(tab, event)}
                onDragEnd={clearDrag}
                onPointerEnter={() => onHoverTab?.(tab)}
                onPointerLeave={() => onHoverTab?.(null)}
                onContextMenu={(event) => {
                  if (!onContextMenuTab) return;
                  event.preventDefault();
                  onContextMenuTab(tab, event);
                }}
                className={`${discarded ? " opacity-60" : ""}${isDropTarget ? " ring-1 ring-[var(--border-focus)]" : ""}`}
                selected={selected}
                ephemeral={tab.isEphemeral}
                tabIndex={selected || (!selectedId && index === 0) ? 0 : -1}
                title={taskTitle || tab.title.trim()}
                detail={
                  operatingLabel || tab.isEphemeral || site ? (
                    <>
                      {operatingLabel ? (
                        <span className="inline-flex shrink-0 items-center gap-1 font-medium text-[var(--brand-primary)]">
                          {agentBadge ? (
                            <img
                              src={agentBadge.iconUrl}
                              alt=""
                              aria-hidden
                              className="size-3.5 shrink-0 rounded-full object-contain ring-1 ring-[color-mix(in_srgb,var(--text-primary)_12%,transparent)]"
                            />
                          ) : null}
                          <span>{operatingLabel}</span>
                        </span>
                      ) : null}
                      {cloudAgentTab ? (
                        <span className="inline-flex shrink-0 items-center gap-1">
                          <CloudLinedIcon aria-hidden size={12} />
                          <span>{t("workspaces.preview.cloudBrowser.tabAria")}</span>
                        </span>
                      ) : null}
                      {tab.isEphemeral ? (
                        <span className="inline-flex shrink-0 items-center gap-1 font-medium text-[var(--brand-ink)]">
                          <IncognitoLinedIcon aria-hidden size={12} className="shrink-0" />
                          <span>{t("agent.composer.browserHandoff.privateTab")}</span>
                        </span>
                      ) : null}
                      {site ? (
                        <span className="truncate">
                          <span className="text-[var(--text-primary)]">{site.host}</span>
                          {site.path}
                        </span>
                      ) : null}
                    </>
                  ) : null
                }
                onSelect={() => select(tab)}
                onClose={
                  canClose(tab)
                    ? () => {
                        if (agentControlled) {
                          intentionalDismissRef.current = false;
                          setPending(tab);
                        } else {
                          close(tab);
                        }
                      }
                    : undefined
                }
                closeLabel={t("workspaces.preview.desktopBrowserCloseTabAria")}
                indicator={agentControlled ? null : agentIndicator}
                closeOnHover={agentControlled}
                statusLine={
                  handedFromAgent && isHandedOver(tab) ? (
                    <span
                      aria-hidden
                      data-slot="desktop-browser-tab-status-line"
                      className="pointer-events-none absolute inset-x-2.5 bottom-0 h-0.5 rounded-full bg-[var(--status-warning-strong)]"
                    />
                  ) : null
                }
              >
                {!agentControlled && tab.cloudContextId ? (
                  <CloudLinedIcon
                    aria-label={t("workspaces.preview.cloudBrowser.tabAria")}
                    size={14}
                    className="shrink-0 text-[var(--text-tertiary)]"
                  />
                ) : null}

                {!agentControlled && tab.isEphemeral ? (
                  <IncognitoLinedIcon
                    aria-label={t("agent.composer.browserHandoff.privateTab")}
                    size={14}
                    className="shrink-0 text-[var(--brand-ink)]"
                  />
                ) : null}

                {agentControlled ? agentIndicator : download ? (
                  <DownloadStateIcon download={download} size={14} ring />
                ) : tab.loading ? (
                  <ActivitySpinnerIcon
                    aria-hidden
                    data-slot="desktop-browser-tab-loading"
                    size={14}
                    className="shrink-0 text-[var(--text-secondary)]"
                  />
                ) : !tab.isEphemeral && !tab.cloudContextId && tab.favicon ? (
                  <img
                    src={tab.favicon}
                    alt=""
                    aria-hidden
                    data-slot="desktop-browser-tab-favicon"
                    className="size-3.5 shrink-0 rounded-[3px] object-contain"
                  />
                ) : null}

                <span className="truncate">
                  {taskTitle || (download?.filename ??
                    desktopBrowserTabLabel(tab, t("workspaces.preview.desktopBrowserNewTabTitle")))}
                </span>
              </StripTab>
            );
          })}
          {newTab ? (
            <BareIconButton
              size="sm"
              className="size-6 shrink-0"
              aria-label={t("workspaces.preview.desktopBrowserNewTabAria")}
              title=""
              onClick={newTab}
            >
              <AddIcon aria-hidden size={13} />
            </BareIconButton>
          ) : null}
        </div>
        {overflowFade.left ? (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-0 w-5 bg-gradient-to-r from-[var(--background)] to-transparent"
          />
        ) : null}
        {overflowFade.right ? (
          <span
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-0 w-5 bg-gradient-to-l from-[var(--background)] to-transparent"
          />
        ) : null}
      </div>
      {after ? <div className="flex shrink-0 items-center gap-0.5">{after}</div> : null}
      {pending && confirming ? (
        <AgentTabCloseDialog
          tab={pending}
          canClose={canClose(pending)}
          onActionStart={() => {
            intentionalDismissRef.current = true;
          }}
          dismiss={(cancelled) => {
            intentionalDismissRef.current = !cancelled;
            pendingRestoreTabIdRef.current = cancelled ? pending.tabId : null;
            setPending(null);
          }}
          closePage={(task) => close(pending, task)}
        />
      ) : null}
    </div>
  );
}
