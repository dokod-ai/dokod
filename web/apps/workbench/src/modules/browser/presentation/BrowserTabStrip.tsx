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

import { useService } from "@dokod/infra/di";
import type { BrowserTabTask } from "@dokod/sdk";
import { BareIconButton } from "@dokod/ui-system/components/bare-icon-button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@dokod/ui-system/components/tooltip";
import {
  ActivitySpinnerIcon,
  AddIcon,
  CloseIcon,
  NavAgentsIcon,
  WebIcon,
} from "@dokod/ui-system/icons/system-icons";
import { isImeKeyboardEvent } from "@dokod/ui-system/utils";
import { useSnapshot } from "valtio";

import { useDokodI18n } from "../../../i18n";
import { useWorkingThreads } from "../../agent/presentation/useWorkingThreads";
import { stripTabKey } from "../application/stripTabOrder";
import {
  desktopBrowserTabLabel,
  desktopBrowserTabSite,
  distinctTabLabels,
  isHandedOver,
  takenFromAgent,
} from "../application/tabs";
import { IBrowserSignIns, ICloudBrowser, type DesktopBrowserDownload, type DesktopBrowserTabSummary } from "../contract";
import { AgentTabCloseDialog } from "./AgentTabCloseDialog";
import { DownloadStateIcon } from "./DownloadStateIcon";
import type { BrowserTabAgentBadge } from "./useBrowserTabAgents";
import { useBrowserThreadTitles } from "./useBrowserThreadTitles";

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
}

/** Keeps both the prefix and trailing filename/segment visible when a path or URL is very long. */
export function formatTabTooltipLocation(value: string, maxLength = 180): string {
  if (value.length <= maxLength) return value;
  const tailBudget = Math.floor((maxLength - 1) * 0.45);
  const headBudget = maxLength - 1 - tailBudget;
  return `${value.slice(0, headBudget)}\u2026${value.slice(-tailBudget)}`;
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
        className="pointer-events-none max-w-[min(520px,calc(100vw-24px))] flex-col items-start gap-1 rounded-[var(--radius-control)] px-2.5 py-2 leading-[1.4]"
      >
        {title ? (
          <span className="max-w-full truncate font-medium leading-[1.4] text-[var(--text-primary)]">{title}</span>
        ) : null}
        {detail ? (
          <span className="block max-w-full leading-[1.4] text-[var(--text-tertiary)]">{detail}</span>
        ) : null}
      </TooltipContent>
    </Tooltip>
  );
}

const TAB_MIN_WIDTH = 36;
const TAB_MAX_WIDTH = 240;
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
      const width = Math.max(TAB_MIN_WIDTH, Math.min(TAB_MAX_WIDTH, (span + gap) / rest.length - gap));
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

function BrowserTabIcon({ src }: { readonly src?: string }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (src && failedSrc !== src) {
    return (
      <img
        src={src}
        alt=""
        aria-hidden
        data-slot="desktop-browser-tab-favicon"
        className="size-3.5 shrink-0 rounded-[3px] object-contain"
        onError={() => setFailedSrc(src)}
      />
    );
  }
  return (
    <WebIcon
      aria-hidden
      data-slot="desktop-browser-tab-globe"
      size={14}
      className="shrink-0 text-[var(--status-info-strong)]"
    />
  );
}

/** Tab title that clips with a right-edge alpha fade only when the label overflows its available width. */
export function StripTabLabel({ children }: { readonly children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null);
  const sync = useCallback((): void => {
    const el = ref.current;
    if (!el) return;
    if (el.scrollWidth > el.clientWidth + 1) {
      el.dataset.overflowing = "true";
    } else {
      delete el.dataset.overflowing;
    }
  }, []);

  useLayoutEffect(sync);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, [sync]);

  return (
    <span
      ref={ref}
      className="dokod-strip-tab-label block min-w-0 flex-1 overflow-hidden whitespace-nowrap @max-[52px]/tab:hidden"
    >
      {children}
    </span>
  );
}

/** One tab of the row: its label selects it, the button beside it or a middle click closes it. */
export function StripTab({
  selected,
  title,
  detail,
  onSelect,
  onClose,
  closeLabel,
  tabIndex,
  className = "",
  children,
  ...rest
}: {
  readonly selected: boolean;
  readonly title: string;
  readonly detail?: ReactNode;
  readonly onSelect: () => void;
  /** Absent for a tab that the user cannot close. */
  readonly onClose?: () => void;
  readonly closeLabel: string;
  readonly tabIndex?: number;
  readonly children: ReactNode;
} & Omit<ComponentPropsWithoutRef<"div">, "title" | "onSelect"> & {
    readonly [attribute: `data-${string}`]: string | undefined;
  }) {
  const surfaceClass = selected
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
      className={`@container/tab group relative flex h-7 ${
        selected ? "min-w-[72px]" : "min-w-[36px]"
      } max-w-[240px] flex-[1_1_0px] items-center rounded-[var(--radius-control)] type-meta transition-colors ${surfaceClass}${className}`}
    >
      <TabTooltip title={title} detail={detail}>
        <button
          type="button"
          role="tab"
          aria-selected={selected}
          tabIndex={tabIndex}
          className={`flex h-full min-w-0 flex-1 items-center gap-1.5 bg-transparent px-2 py-0 text-left text-inherit outline-none before:absolute before:inset-0 @max-[52px]/tab:justify-center @max-[52px]/tab:gap-0${
            onClose
              ? " @min-[72px]/tab:group-hover:pr-7 @min-[72px]/tab:group-has-[:focus-visible]:pr-7"
              : ""
          }`}
          onClick={onSelect}
        >
          {children}
        </button>
      </TabTooltip>
      {onClose ? (
        <button
          type="button"
          data-slot="desktop-browser-tab-close"
          aria-label={closeLabel}
          className="pointer-events-none absolute right-2 flex size-4 shrink-0 items-center justify-center rounded opacity-0 transition-opacity before:absolute before:-top-1.5 before:-right-2 before:-bottom-1.5 before:-left-1 text-[var(--text-tertiary)] hover:bg-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] hover:text-[var(--text-primary)] group-hover:pointer-events-auto group-hover:opacity-100 group-has-[:focus-visible]:pointer-events-auto group-has-[:focus-visible]:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 @max-[72px]/tab:hidden"
          onClick={closeUnderPointer}
        >
          <CloseIcon aria-hidden size={11} />
        </button>
      ) : null}
    </div>
  );
}

/** The tabs of the browser panel in unified opened order (local and cloud mixed). */
export function BrowserTabStrip({
  visible = true,
  tabs,
  selectedId,
  agentBadgeOf,
  downloadOf,
  onHoverTab,
  onContextMenuTab,
  onReorderTabs,
  select,
  canClose,
  close,
  newTab,
  previews,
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
  readonly onReorderTabs?: (fromTab: DesktopBrowserTabSummary, toTab: DesktopBrowserTabSummary) => void;
  readonly select: (tab: DesktopBrowserTabSummary) => void;
  readonly canClose: (tab: DesktopBrowserTabSummary) => boolean;
  readonly close: (tab: DesktopBrowserTabSummary, task?: BrowserTabTask) => void;
  readonly newTab?: () => void;
  /** Preview tabs grouped by preceding browser tab key, with the initial group under "". */
  readonly previews?: ReadonlyMap<string, ReactNode>;
  readonly after?: ReactNode;
}) {
  const { t } = useDokodI18n();
  const browser = useService(ICloudBrowser);
  /** The tasks that SubTasks belong to, by SubTask: their own titles cannot be read. */
  const [rootTitles, setRootTitles] = useState<Readonly<Record<string, string>>>({});
  const threadTitleOf = useBrowserThreadTitles(
    tabs.filter((tab) => tab.ownerKind === "agent" || takenFromAgent(tab)),
    visible,
  );
  const threadAtWork = useWorkingThreads(
    tabs.flatMap((tab) => (tab.ownerKind === "agent" && tab.threadId ? [tab.threadId] : [])),
    visible,
    async (threadId, signal) => {
      const tab = tabs.find((item) => item.ownerKind === "agent" && item.threadId === threadId);
      return tab && browser.readTabTask(tab, signal);
    },
    (threadId, { title }) => {
      if (title) setRootTitles((last) => (last[threadId] === title ? last : { ...last, [threadId]: title }));
    },
  );
  const signIns = Object.values(useSnapshot(useService(IBrowserSignIns).store).requests);
  const names = tabs.map(
    (tab) => downloadOf?.(tab)?.filename ?? desktopBrowserTabLabel(tab, t("workspaces.preview.desktopBrowserNewTabTitle")),
  );
  const labels = distinctTabLabels(tabs.map((tab, index) => ({ label: names[index]!, url: tab.url })));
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
  const [draggedTabKey, setDraggedTabKey] = useState<string | null>(null);
  const [dragOverTabKey, setDragOverTabKey] = useState<string | null>(null);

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
  const revealed = useRef<{ readonly tab: Element | null; readonly index: number; readonly count: number } | null>(null);
  const revealSelected = useCallback(
    (smooth: boolean): void => {
      const strip = stripRef.current;
      if (!strip) return;
      if (strip.scrollWidth > strip.clientWidth) {
        const target = strip.querySelector('[role="tab"][aria-selected="true"]')?.parentElement;
        if (target) {
          const allTabs = strip.querySelectorAll<HTMLElement>(":scope > [data-strip-tab]");
          const isLastTab = allTabs.length > 0 && allTabs[allTabs.length - 1] === target;
          const behavior: ScrollBehavior = smooth && !prefersReducedMotion() ? "smooth" : "auto";
          if (isLastTab) {
            const maxScrollLeft = strip.scrollWidth - strip.clientWidth;
            if (Math.abs(strip.scrollLeft - maxScrollLeft) > 1) {
              if (typeof strip.scrollTo === "function") {
                strip.scrollTo({ left: maxScrollLeft, behavior });
              } else {
                strip.scrollLeft = maxScrollLeft;
              }
            }
          } else if (typeof target.scrollIntoView === "function") {
            target.scrollIntoView({
              block: "nearest",
              inline: "nearest",
              behavior,
            });
          }
        }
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
    const all = [...strip.querySelectorAll('[role="tab"]')];
    const index = all.findIndex((item) => item.getAttribute("aria-selected") === "true");
    const tab = all[index] ?? null;
    const count = all.length;
    const last = revealed.current;
    revealed.current = { tab, index, count };
    if (last && last.tab === tab) {
      // Tabs that load late go to their places before the selected one and push it out of sight.
      // One that opens at the end, such as that of an Agent, moves nothing.
      if (count > last.count && index > last.index) revealSelected(false);
      else if (last.count !== count) updateOverflowFade();
      return;
    }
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
    // The panel has answered the keys that change tabs from anywhere in it.
    if (isImeKeyboardEvent(event) || event.defaultPrevented) return;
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
    if (tabs.length < 2 || !onReorderTabs) return;
    setDraggedTabKey(stripTabKey(tab));
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", tab.tabId);
  };

  const handleDragOver = (tab: DesktopBrowserTabSummary, event: ReactDragEvent<HTMLDivElement>): void => {
    const key = stripTabKey(tab);
    if (!draggedTabKey || draggedTabKey === key) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (dragOverTabKey !== key) setDragOverTabKey(key);
  };

  const handleDrop = (target: DesktopBrowserTabSummary, event: ReactDragEvent<HTMLDivElement>): void => {
    if (!draggedTabKey || !onReorderTabs) return;
    event.preventDefault();
    const fromTab = tabs.find((item) => stripTabKey(item) === draggedTabKey);
    clearDrag();
    if (fromTab && draggedTabKey !== stripTabKey(target)) onReorderTabs(fromTab, target);
  };

  const clearDrag = (): void => {
    setDraggedTabKey(null);
    setDragOverTabKey(null);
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
          {previews?.get("")}
          {tabs.flatMap((tab, index) => {
            const selected = tab.tabId === selectedId;
            const download = downloadOf?.(tab);
            const site = desktopBrowserTabSite(tab.url);
            const fullUrl =
              /^https?:|^file:/i.test(tab.url) ? tab.url : site ? `${site.host}${site.path}` : "";
            const agentControlled = tab.ownerKind === "agent";
            const fromAgent = agentControlled || takenFromAgent(tab);
            // Also while the user has the tab to sign in: the Agent waits until it gets the tab back.
            const waitsForSignIn =
              tab.ownerKind !== "none" &&
              signIns.some(
                (request) =>
                  request.state === "pending" && request.tabId === tab.tabId && request.local === !tab.cloudContextId,
              );
            const waiting = isHandedOver(tab) || waitsForSignIn;
            // An Agent keeps its tabs when its Run ends, and then does nothing in them.
            const working = agentControlled && !waiting && (!tab.threadId || threadAtWork(tab.threadId));
            let status = "";
            if (waitsForSignIn) status = t("workspaces.preview.desktopBrowserTabWaitingSignIn");
            else if (tab.pageCrashed && waiting) status = t("agent.composer.browserHandoff.pageCrashed");
            else if (waiting) status = t("workspaces.preview.desktopBrowserTabWaitingFor", { reason: tab.handoffReason ?? "" });
            else if (working) status = t("workspaces.preview.desktopBrowserTabWorking");
            else if (takenFromAgent(tab)) status = t("workspaces.preview.desktopBrowserTabTakenOver");
            const statusTone = waiting ? "text-[var(--status-warning-strong)]" : working ? "text-[var(--brand-ink)]" : "";
            const origin = [
              fromAgent ? agentBadgeOf?.(tab)?.displayName : "",
              fromAgent ? threadTitleOf(tab.threadId) || rootTitles[tab.threadId ?? ""] : "",
              tab.cloudContextId ? t("workspaces.common.cloud") : "",
              tab.isEphemeral ? t("workspaces.preview.desktopBrowserTabPrivate") : "",
            ].filter(Boolean);
            const discarded = !selected && tab.memoryState === "discarded";
            const tabKey = stripTabKey(tab);
            const canDrag = tabs.length > 1 && Boolean(onReorderTabs);
            const isDropTarget = dragOverTabKey === tabKey && draggedTabKey !== tabKey;

            return [
              <StripTab
                key={tabKey}
                data-slot="desktop-browser-tab"
                data-tab-id={tab.tabId}
                data-owner-kind={tab.ownerKind}
                data-ephemeral={tab.isEphemeral ? "true" : undefined}
                data-cloud={tab.cloudContextId ? "true" : undefined}
                data-discarded={discarded ? "true" : undefined}
                draggable={canDrag}
                onDragStart={(event) => handleDragStart(tab, event)}
                onDragOver={(event) => handleDragOver(tab, event)}
                onDragLeave={(event) => {
                  if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
                  if (isDropTarget) setDragOverTabKey(null);
                }}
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
                tabIndex={selected || (!selectedId && index === 0) ? 0 : -1}
                title={tab.title.trim() || (status || origin.length > 0 ? names[index]! : "")}
                detail={
                  status || origin.length > 0 || fullUrl ? (
                    <span className="block break-all">
                      {status ? <span className={`me-2 font-medium ${statusTone}`}>{status}</span> : null}
                      {origin.map((part, at) => (
                        <span key={at} className="me-2">{part}</span>
                      ))}
                      {fullUrl ? <span>{formatTabTooltipLocation(fullUrl)}</span> : null}
                    </span>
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
              >
                {waiting ? (
                  <>
                    <span
                      data-slot="desktop-browser-tab-waiting"
                      className="shrink-0 rounded px-1 text-[11px] font-medium text-[var(--status-warning-strong)] bg-[var(--surface-warning-subtle)] @max-[96px]/tab:hidden"
                    >
                      {t("workspaces.preview.desktopBrowserTabWaiting")}
                    </span>
                    <span
                      data-slot="desktop-browser-tab-waiting-compact"
                      aria-hidden
                      className="relative hidden shrink-0 items-center @max-[96px]/tab:inline-flex"
                    >
                      <BrowserTabIcon src={!tab.isEphemeral && !tab.cloudContextId ? tab.favicon : undefined} />
                      <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-[var(--status-warning-strong)] ring-1 ring-[var(--background)]" />
                    </span>
                  </>
                ) : working ? (
                  <NavAgentsIcon
                    title={t("workspaces.preview.desktopBrowserTabWorking")}
                    data-slot="desktop-browser-tab-working"
                    size={14}
                    className="shrink-0 animate-pulse text-[var(--brand-ink)] motion-reduce:animate-none"
                  />
                ) : download ? (
                  <DownloadStateIcon download={download} size={14} ring />
                ) : tab.loading ? (
                  <ActivitySpinnerIcon
                    aria-hidden
                    data-slot="desktop-browser-tab-loading"
                    size={14}
                    className="shrink-0 text-[var(--text-secondary)]"
                  />
                ) : (
                  <BrowserTabIcon src={!tab.isEphemeral && !tab.cloudContextId ? tab.favicon : undefined} />
                )}

                <StripTabLabel>{labels[index]}</StripTabLabel>
              </StripTab>,
              previews?.get(tabKey),
            ];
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
