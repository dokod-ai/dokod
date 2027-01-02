import { HOVER_OPEN_DELAY_MS } from "@dokod/ui-system/hover-timing";
import "./desktopBrowserOrb.css";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useSnapshot } from "valtio";
import { useService } from "@dokod/infra/di";
import { playUiSound } from "@dokod/ui-system/sound";

import { useDokodI18n } from "../../../i18n";
import { ICompanionSidebar } from "../../companion-sidebar/contract";
import {
  getDesktopBrowserMonitorStore,
  refreshDesktopBrowserThumbnails,
} from "../application/desktopBrowserMonitor";
import { openBrowserTab } from "../application/openPanel";
import { desktopBrowserTabLabel } from "../application/tabs";
import {
  desktopBrowserOrbActionKey,
  desktopBrowserOrbState,
  groupOrbTasks,
  type DesktopBrowserOrbItem,
  type DesktopBrowserOrbTask,
} from "../domain/attention";
import { useBrowserThreadTitles } from "./useBrowserThreadTitles";
import { useOrbProjection } from "./useOrbProjection";

const POPOVER_WIDTH_PX = 248;
const POPOVER_VIEWPORT_MARGIN_PX = 12;
const POPOVER_VERTICAL_OFFSET_PX = 8;
const POPOVER_CLOSE_DELAY_MS = 200;
const RUNNING_THUMBNAIL_REFRESH_MS = 1500;

function hasThumbnail(item: DesktopBrowserOrbItem): boolean {
  return !item.cloudContextId && item.canOpen;
}

interface PopoverCoords {
  readonly top: number;
  readonly left: number;
}

function computePopoverCoords(anchor: HTMLElement): PopoverCoords {
  const rect = anchor.getBoundingClientRect();
  const viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1280;
  const rawLeft = rect.right - POPOVER_WIDTH_PX;
  const clampedLeft = Math.max(
    POPOVER_VIEWPORT_MARGIN_PX,
    Math.min(rawLeft, viewportWidth - POPOVER_WIDTH_PX - POPOVER_VIEWPORT_MARGIN_PX),
  );
  return {
    top: Math.round(rect.bottom + POPOVER_VERTICAL_OFFSET_PX),
    left: Math.round(clampedLeft),
  };
}

const CURSOR_PATH =
  "M13.05 13.44Q12.8 12.55 13.68 12.82L22.08 15.92Q22.94 16.25 22.15 16.71L18.95 17.98L21.63 20.75Q22.12 21.23 21.65 21.69L20.92 22.38Q20.5 22.79 20.04 22.31L17.38 19.54L16.02 22.59Q15.6 23.32 15.28 22.5Z";

/** A browser window with a cursor or an exclamation mark, which the state of the button shows or hides. */
function OrbGlyph() {
  return (
    <svg className="dokod-browser-orb-svg" viewBox="0 0 26 26" fill="none" aria-hidden="true">
      <g className="dokod-browser-orb-window">
        <rect x="5" y="6" width="16" height="14" rx="2.55" stroke="currentColor" strokeWidth="1.55" />
        <path d="M5.2 10.2H20.8" stroke="currentColor" strokeWidth="1.38" />
        <circle cx="7.7" cy="8.12" r="0.68" fill="currentColor" />
        <circle cx="10" cy="8.12" r="0.68" fill="currentColor" />
      </g>
      <g className="dokod-browser-orb-cursor">
        <path className="dokod-browser-orb-cursor-gap" d={CURSOR_PATH} />
        <path className="dokod-browser-orb-cursor-gap dokod-browser-orb-cursor-gap--tint" d={CURSOR_PATH} />
        <path d={CURSOR_PATH} fill="currentColor" />
      </g>
      <g className="dokod-browser-orb-alert">
        <path d="M13 12.55V15.2" stroke="currentColor" strokeWidth="1.85" strokeLinecap="round" />
        <circle cx="13" cy="17.58" r="1.02" fill="currentColor" />
      </g>
    </svg>
  );
}

/**
 * The tabs that Agents use or wait for the user in, and the preview that lists them by task. The
 * preview hangs from what the pointer is on; clicking an entry jumps to a tab of that task in the
 * right panel, whose strip leads to the others.
 */
function useOrbPreview() {
  const { t } = useDokodI18n();
  const sidebar = useService(ICompanionSidebar);
  const monitor = useSnapshot(getDesktopBrowserMonitorStore());
  /** What the preview hangs from. */
  const anchorRef = useRef<HTMLElement | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverCoords | null>(null);

  const projection = useOrbProjection();
  // Between two steps no tab is at work. The row then stays on the last one.
  const lastOperated = useRef(new Map<string, string>());
  useEffect(() => {
    for (const { threadId, tabId, isActivelyOperating } of projection.runningItems) {
      if (threadId && isActivelyOperating) lastOperated.current.set(threadId, tabId);
    }
  }, [projection.runningItems]);
  const tasks = useMemo(() => groupOrbTasks(projection, lastOperated.current), [projection]);
  const allItems = useMemo(() => tasks.map((task) => task.item), [tasks]);
  const threadTitleOf = useBrowserThreadTitles(allItems, popoverOpen);

  // Pictures come from the shell, which knows only the tabs of this computer.
  const allTabIds = useMemo(
    () => allItems.filter(hasThumbnail).map((item) => item.tabId),
    [allItems],
  );
  const runningTabIds = useMemo(
    () => allItems.filter((item) => item.group === "running" && hasThumbnail(item)).map((item) => item.tabId),
    [allItems],
  );

  const cancelScheduledClose = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const cancelHoverOpen = useCallback(() => {
    if (hoverOpenTimerRef.current !== null) {
      clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }
  }, []);
  useEffect(() => cancelHoverOpen, [cancelHoverOpen]);

  const openPopover = useCallback((anchor: HTMLElement | null) => {
    cancelHoverOpen();
    cancelScheduledClose();
    anchorRef.current = anchor;
    if (anchor) {
      setCoords(computePopoverCoords(anchor));
    }
    setPopoverOpen(true);
  }, [cancelHoverOpen, cancelScheduledClose]);

  const openPopoverSoon = useCallback(
    (anchor: HTMLElement | null) => {
      cancelScheduledClose();
      cancelHoverOpen();
      hoverOpenTimerRef.current = setTimeout(() => {
        hoverOpenTimerRef.current = null;
        openPopover(anchor);
      }, HOVER_OPEN_DELAY_MS);
    },
    [cancelHoverOpen, cancelScheduledClose, openPopover],
  );

  const scheduleClosePopover = useCallback(() => {
    cancelHoverOpen();
    cancelScheduledClose();
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setPopoverOpen(false);
    }, POPOVER_CLOSE_DELAY_MS);
  }, [cancelHoverOpen, cancelScheduledClose]);

  useEffect(() => () => cancelScheduledClose(), [cancelScheduledClose]);

  useEffect(() => {
    if (projection.totalCount === 0 && popoverOpen) {
      setPopoverOpen(false);
    }
  }, [popoverOpen, projection.totalCount]);

  // Fetch cached/fresh snapshots only while the hover popover is visible.
  useEffect(() => {
    if (!popoverOpen || allTabIds.length === 0) return undefined;
    void refreshDesktopBrowserThumbnails(allTabIds, { refresh: true });
    if (runningTabIds.length === 0) return undefined;
    const timer = setInterval(() => {
      void refreshDesktopBrowserThumbnails(runningTabIds, { refresh: true });
    }, RUNNING_THUMBNAIL_REFRESH_MS);
    return () => clearInterval(timer);
  }, [allTabIds, popoverOpen, runningTabIds]);

  useEffect(() => {
    if (!popoverOpen) return undefined;
    const syncPosition = () => {
      if (anchorRef.current) {
        setCoords(computePopoverCoords(anchorRef.current));
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPopoverOpen(false);
      }
    };
    window.addEventListener("resize", syncPosition, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", syncPosition);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [popoverOpen]);

  // The card reaches far to the left of its button, so the way to it leads past what lies beside the
  // button. While the pointer keeps coming down to the card, the wait to close starts over.
  useEffect(() => {
    if (!popoverOpen || !coords) return undefined;
    let lastY = Number.POSITIVE_INFINITY;
    const onMouseMove = (event: MouseEvent) => {
      const comesDown = event.clientY > lastY;
      lastY = event.clientY;
      if (
        comesDown &&
        closeTimerRef.current !== null &&
        event.clientY < coords.top &&
        event.clientX >= coords.left &&
        event.clientX <= coords.left + POPOVER_WIDTH_PX
      ) {
        scheduleClosePopover();
      }
    };
    document.addEventListener("mousemove", onMouseMove, { passive: true });
    return () => document.removeEventListener("mousemove", onMouseMove);
  }, [coords, popoverOpen, scheduleClosePopover]);

  const handleOpenTab = useCallback(
    (item: DesktopBrowserOrbItem) => {
      cancelScheduledClose();
      setPopoverOpen(false);
      openBrowserTab(sidebar, sidebar.store.scopeKey, item);
    },
    [cancelScheduledClose, sidebar],
  );

  const primary = [...projection.attentionItems, ...projection.runningItems].find(
    (item) => item.tabId === projection.primaryTabId,
  );
  if (projection.totalCount === 0) return null;
  const state = desktopBrowserOrbState(projection);

  const openPrimary = (anchor: HTMLElement | null) => {
    cancelHoverOpen();
    if (primary) handleOpenTab(primary);
    else openPopover(anchor);
  };

  const fallbackTitle = t("common.desktopBrowserOrb.untitledTab");

  const renderSubtitle = (item: DesktopBrowserOrbItem, hasTaskTitle: boolean): string => {
    if (item.group === "attention") {
      if (item.pageCrashed) return t("agent.composer.browserHandoff.pageCrashed");
      if (item.handoffReason) return item.handoffReason;
      return item.isTakenOver
        ? t("common.desktopBrowserOrb.takenOverSubtitle")
        : t("common.desktopBrowserOrb.needsActionFallback");
    }
    const actionKey = desktopBrowserOrbActionKey(item.actionMethod);
    if (actionKey) {
      return t(`common.desktopBrowserOrb.${actionKey}`);
    }
    return hasTaskTitle ? desktopBrowserTabLabel({ title: item.title, url: item.url }, "") : item.host;
  };

  const renderRow = ({ key, item, tabCount }: DesktopBrowserOrbTask) => {
    const taskTitle = threadTitleOf(item.threadId);
    const label = taskTitle || desktopBrowserTabLabel({ title: item.title, url: item.url }, fallbackTitle);
    const detail = renderSubtitle(item, Boolean(taskTitle));
    // What the user has to do needs all the room.
    const tabs = tabCount > 1 && item.group === "running" ? t("common.desktopBrowserOrb.tabCount", { count: tabCount }) : "";
    const subtitle = [tabs, detail].filter(Boolean).join(" — ");
    const thumbnail = hasThumbnail(item) ? monitor.thumbnails[item.tabId] : undefined;
    const content = (
      <>
        <span
          className={`dokod-browser-orb-thumb-wrap${tabCount > 1 ? " dokod-browser-orb-thumb-wrap--stack" : ""}`}
          aria-hidden="true"
        >
          <span className={`dokod-browser-orb-thumb${item.isPrivate ? " dokod-browser-orb-thumb--private" : ""}`}>
            {thumbnail ? (
              <img
                src={thumbnail}
                alt=""
                className="dokod-browser-orb-thumb-img"
                data-slot="desktop-browser-orb-thumbnail"
              />
            ) : (
              <>
                <span
                  className={`dokod-browser-orb-thumb-chrome${
                    item.isPrivate ? " dokod-browser-orb-thumb-chrome--private" : ""
                  }`}
                >
                  <span className="dokod-browser-orb-thumb-chrome-dot" />
                  <span className="dokod-browser-orb-thumb-chrome-dot" />
                  <span className="dokod-browser-orb-thumb-chrome-dot" />
                </span>
                <span className="dokod-browser-orb-thumb-lines">
                  <span className="dokod-browser-orb-thumb-line dokod-browser-orb-thumb-line--md" />
                  <span className="dokod-browser-orb-thumb-line dokod-browser-orb-thumb-line--lg" />
                  <span className="dokod-browser-orb-thumb-line dokod-browser-orb-thumb-line--sm" />
                </span>
              </>
            )}
          </span>
          {item.group === "attention" ? (
            <span className="dokod-browser-orb-thumb-badge dokod-browser-orb-thumb-badge--attention">
              !
            </span>
          ) : null}
        </span>
        <span className="dokod-browser-orb-row-meta">
          <span className="dokod-browser-orb-row-title">{label}</span>
          {subtitle ? <span className="dokod-browser-orb-row-sub">{subtitle}</span> : null}
        </span>
      </>
    );

    if (!item.canOpen) {
      return (
        <div
          key={key}
          className="dokod-browser-orb-row dokod-browser-orb-row--static"
          data-slot="desktop-browser-orb-item"
          data-tab-id={item.tabId}
          data-group={item.group}
          data-private={item.isPrivate ? "true" : undefined}
        >
          {content}
        </div>
      );
    }

    return (
      <button
        key={key}
        type="button"
        className="dokod-browser-orb-row"
        data-slot="desktop-browser-orb-item"
        data-tab-id={item.tabId}
        data-group={item.group}
        data-private={item.isPrivate ? "true" : undefined}
        onClick={() => handleOpenTab(item)}
      >
        {content}
      </button>
    );
  };

  const attentionTasks = tasks.filter(({ item }) => item.group === "attention");
  const runningTasks = tasks.filter(({ item }) => item.group === "running");

  const popoverNode =
    popoverOpen && coords && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={popoverRef}
            role="region"
            aria-label={t("common.desktopBrowserOrb.ariaLabel")}
            className="dokod-browser-orb-popover"
            data-slot="desktop-browser-orb-popover"
            style={{ top: coords.top, left: coords.left }}
            onMouseEnter={cancelScheduledClose}
            onMouseLeave={scheduleClosePopover}
          >
            <div className="dokod-browser-orb-popover-inner">
              {attentionTasks.length > 0 ? (
                <div className="dokod-browser-orb-section" data-slot="desktop-browser-orb-attention-group">
                  <div className="dokod-browser-orb-section-label">
                    {t("common.desktopBrowserOrb.attentionSection")}
                  </div>
                  {attentionTasks.map(renderRow)}
                </div>
              ) : null}
              {runningTasks.length > 0 ? (
                <div className="dokod-browser-orb-section" data-slot="desktop-browser-orb-running-group">
                  <div className="dokod-browser-orb-section-label">
                    {t("common.desktopBrowserOrb.runningSection")}
                  </div>
                  {runningTasks.map(renderRow)}
                </div>
              ) : null}
            </div>
          </div>,
          document.body,
        )
      : null;

  return { taskCount: tasks.length, state, popoverOpen, popoverNode, popoverRef, openPopover, openPopoverSoon, scheduleClosePopover, openPrimary };
}

/** The 26px button for these tabs, in the top bar of the pages other than Home. Never opens the panel by itself. */
export function DesktopBrowserOrb() {
  const { t } = useDokodI18n();
  const slotRef = useRef<HTMLDivElement>(null);
  const preview = useOrbPreview();
  if (!preview) return null;
  return (
    <div
      ref={slotRef}
      className="dokod-browser-orb-slot"
      data-slot="desktop-browser-orb-slot"
      onMouseEnter={(event) => preview.openPopoverSoon(event.currentTarget)}
      onMouseLeave={preview.scheduleClosePopover}
    >
      <button
        type="button"
        className="dokod-browser-orb-btn"
        data-slot="desktop-browser-orb"
        data-state={preview.state}
        aria-label={t("common.desktopBrowserOrb.ariaLabel")}
        aria-expanded={preview.popoverOpen}
        onFocus={() => preview.openPopover(slotRef.current)}
        onClick={() => preview.openPrimary(slotRef.current)}
      >
        <OrbGlyph />
        <span className="dokod-browser-orb-count" data-slot="desktop-browser-orb-count">
          {preview.taskCount}
        </span>
      </button>
      {preview.popoverNode}
    </div>
  );
}

/** Makes the small browser in front of the cat, which the canvas draws, an entry for the pointer. */
export function BrowserDesk() {
  const preview = useOrbPreview();
  if (!preview) return null;
  return (
    <>
      <div
        aria-hidden="true"
        className="dokod-browser-desk"
        data-slot="desktop-browser-desk"
        onMouseEnter={(event) => preview.openPopoverSoon(event.currentTarget)}
        onMouseLeave={preview.scheduleClosePopover}
        onClick={(event) => {
          playUiSound("tick", { event });
          preview.openPrimary(event.currentTarget);
        }}
      >
        <span className="dokod-browser-desk-frame" />
        <span className="dokod-browser-desk-target" />
      </div>
      {preview.popoverNode}
    </>
  );
}

/** The preview below a button that something else draws. */
export function BrowserActivityPreview({ anchor }: { readonly anchor: RefObject<HTMLElement | null> }) {
  const preview = useOrbPreview();
  const open = preview?.openPopover;
  const openSoon = preview?.openPopoverSoon;
  const close = preview?.scheduleClosePopover;
  const popover = preview?.popoverRef;
  useEffect(() => {
    const element = anchor.current;
    if (!element || !open || !openSoon || !close) return undefined;
    const enter = () => openSoon(element);
    // React has told the preview by now that the pointer came in, so closing here would win over that.
    const leave = (event: MouseEvent) => {
      if (!popover?.current?.contains(event.relatedTarget as Node | null)) close();
    };
    const focus = () => {
      if (element.matches(":focus-visible")) open(element);
    };
    // It may load while the pointer is on the button already.
    if (element.matches(":hover")) enter();
    element.addEventListener("mouseenter", enter);
    element.addEventListener("mouseleave", leave);
    element.addEventListener("focus", focus);
    element.addEventListener("blur", close);
    element.addEventListener("click", close);
    return () => {
      element.removeEventListener("mouseenter", enter);
      element.removeEventListener("mouseleave", leave);
      element.removeEventListener("focus", focus);
      element.removeEventListener("blur", close);
      element.removeEventListener("click", close);
    };
  }, [anchor, close, open, openSoon, popover]);
  return preview?.popoverNode ?? null;
}
