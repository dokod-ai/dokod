import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type MutableRefObject,
  type ReactNode
} from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  FolderFailedFilledIcon,
  KeyboardFilledIcon
} from "@dokod/ui-system/icons/system-icons";
import { QuickTooltip } from "@dokod/ui-system/components/tooltip";
import { SegmentBar } from "@dokod/ui-system/components/segment-bar";
import { cn } from "@dokod/ui-system/utils";
import { flattenMentionPaletteEntries } from "./mentionPaletteEntries.ts";
import { mentionPaletteExpandLabel } from "./mentionPaletteModel.ts";
import { MentionPaletteScrollbar } from "./mentionPaletteScrollbar.tsx";
import type {
  MentionPaletteAction,
  MentionPaletteGroup,
  MentionPaletteProps,
  MentionPaletteState,
  MentionPaletteTheme
} from "./mentionPaletteTypes.ts";

const DEFAULT_THEME = {
  classNames: {
    palette: "rich-text-at-mention-palette",
    header: "rich-text-at-mention-palette-header",
    footer: "rich-text-at-mention-palette-footer",
    tabs: "rich-text-at-mention-palette-tabs",
    scrollRegion: "rich-text-at-mention-palette-scroll-region",
    scrollbar: "rich-text-at-mention-palette-scrollbar",
    scrollbarThumb: "rich-text-at-mention-palette-scrollbar-thumb",
    hint: "rich-text-at-mention-palette-hint",
    hintItem: "rich-text-at-mention-palette-hint-item",
    hintButton: "rich-text-at-mention-palette-hint-button",
    hintSeparator: "rich-text-at-mention-palette-hint-separator",
    shortcut: "rich-text-at-mention-palette-shortcut",
    shortcutArrow: "rich-text-at-mention-palette-shortcut--arrow",
    shortcutButton: "rich-text-at-mention-palette-shortcut-button",
    shortcutGroup: "rich-text-at-mention-palette-shortcut-group"
  },
  testIds: {
    emptyState: "rich-text-at-mention-palette-empty-state",
    hint: "rich-text-at-mention-palette-hint",
    scrollbar: "rich-text-at-mention-palette-scrollbar",
    loadingSpinner: "rich-text-at-mention-loading-spinner"
  },
  groupDividerAttribute: "data-rich-text-at-mention-group-divider"
} as const;

interface ResolvedMentionPaletteTheme {
  classNames: Required<NonNullable<MentionPaletteTheme["classNames"]>>;
  testIds: Required<NonNullable<MentionPaletteTheme["testIds"]>>;
  groupDividerAttribute: string;
}

function resolveMentionPaletteTheme(
  theme: MentionPaletteTheme | undefined
): ResolvedMentionPaletteTheme {
  return {
    classNames: { ...DEFAULT_THEME.classNames, ...theme?.classNames },
    testIds: { ...DEFAULT_THEME.testIds, ...theme?.testIds },
    groupDividerAttribute:
      theme?.groupDividerAttribute ?? DEFAULT_THEME.groupDividerAttribute
  };
}

function mentionPaletteRootClassName(
  theme: ResolvedMentionPaletteTheme
): string {
  return cn(
    DEFAULT_THEME.classNames.palette,
    theme.classNames.palette,
    paletteStyles.palette
  );
}

const paletteStyles = {
  palette: "rich-text-at-mention-palette__shell",
  header: "rich-text-at-mention-palette__header",
  footer: "rich-text-at-mention-palette__footer",
  scrollShell: "rich-text-at-mention-palette__scroll-shell",
  scrollBody: "rich-text-at-mention-palette__scroll-body",
  groups: "rich-text-at-mention-palette__groups",
  group: "rich-text-at-mention-palette__group",
  groupDivider: "rich-text-at-mention-palette__group-divider",
  groupLabel: "rich-text-at-mention-palette__group-label",
  groupItems: "rich-text-at-mention-palette__group-items",
  groupEmpty: "rich-text-at-mention-palette__group-empty",
  rowButton: "rich-text-at-mention-palette__row-button",
  rowWithActions: "rich-text-at-mention-palette__row-with-actions",
  rowActions: "rich-text-at-mention-palette__row-actions",
  expandButton: "rich-text-at-mention-palette__expand-button",
  subHeader: "rich-text-at-mention-palette__sub-header",
  actionGroup: "rich-text-at-mention-palette__action-group",
  actionRow: "rich-text-at-mention-palette__action-row",
  actionIcon: "rich-text-at-mention-palette__action-icon",
  actionText: "rich-text-at-mention-palette__action-text",
  actionLabel: "rich-text-at-mention-palette__action-label",
  actionDescription: "rich-text-at-mention-palette__action-description",
  actionHint: "rich-text-at-mention-palette__action-hint",
  emptyState: "rich-text-at-mention-palette__empty-state",
  emptyStateInner: "rich-text-at-mention-palette__empty-state-inner",
  emptyStateIcon: "rich-text-at-mention-palette__empty-state-icon",
  emptyStateText: "rich-text-at-mention-palette__empty-state-text",
  loading: "rich-text-at-mention-palette__loading",
  loadingSpinner: "rich-text-at-mention-palette__loading-spinner"
} as const;

const MENTION_PALETTE_LOADING_MIN_VISIBLE_MS = 320;

export function MentionPalette<TItem>(
  props: MentionPaletteProps<TItem>
): JSX.Element {
  "use memo";
  const {
    state,
    listboxId,
    highlightedKey,
    getItemKey,
    isItemDisabled,
    renderItem,
    renderItemActions,
    labels,
    hintLabels,
    maxHeightPx,
    onHighlightChange,
    onSelectItem,
    onDoubleClickItem,
    onSelectCategory,
    onSelectFilter,
    onReorderCategories,
    reorderCategoryHintLabel,
    scrollLeftLabel,
    scrollRightLabel,
    onExpandGroup,
    onSelectAction,
    onCycleFilter,
    onMoveSelection,
    onNavigateHierarchy,
    showKeyboardHint = true,
    showCategories = true,
    renderListFooter,
    headerActions,
    subHeader,
    footer,
    errorAction,
    loadingBanner,
    scrollHighlightedIntoViewCentered = false,
    theme: themeProp
  } = props;
  const theme = resolveMentionPaletteTheme(themeProp);

  const highlightedOptionRef = useRef<HTMLButtonElement | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const tabsViewportRef = useRef<HTMLDivElement | null>(null);
  const lastTabsMeasureRef = useRef<{
    clientWidth: number;
    scrollWidth: number;
  } | null>(null);
  const lastPointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const loadingVisibleUntilRef = useRef(0);
  const [tabsOverflow, setTabsOverflow] = useState({
    canScrollLeft: false,
    canScrollRight: false
  });

  const handlePointerHighlight = (
    event: { clientX: number; clientY: number },
    key: string
  ) => {
    const prev = lastPointerPosRef.current;
    const next = { x: event.clientX, y: event.clientY };
    if (!prev) {
      lastPointerPosRef.current = next;
      return;
    }
    if (Math.hypot(next.x - prev.x, next.y - prev.y) < 2) {
      return;
    }
    lastPointerPosRef.current = next;
    onHighlightChange(key);
  };
  const loadingHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const [loadingIndicatorVisible, setLoadingIndicatorVisible] = useState(
    state.status === "loading"
  );

  const interactiveEntries = flattenMentionPaletteEntries(
    state,
    (item, groupId) => getItemKey(item, findGroup(state.groups, groupId)),
    isItemDisabled
      ? (item, groupId) =>
          isItemDisabled(item, findGroup(state.groups, groupId))
      : undefined
  );
  const hasInteractiveEntries = interactiveEntries.some(
    (entry) => entry.type === "item" || entry.type === "expand"
  );

  const showLoadingState =
    state.status === "loading" &&
    loadingIndicatorVisible &&
    (!hasInteractiveEntries || state.mode === "browse");
  const showLoadingBanner =
    Boolean(loadingBanner) &&
    state.status === "loading" &&
    loadingIndicatorVisible &&
    hasInteractiveEntries &&
    state.mode === "results";

  const categoryOrderSignature = state.categories
    .map((category) => category.id)
    .join("\0");

  const syncTabsOverflow = () => {
    const viewport = tabsViewportRef.current;
    if (!viewport) {
      return;
    }
    const maxScrollLeft = Math.max(
      0,
      viewport.scrollWidth - viewport.clientWidth
    );
    const canScrollLeft = viewport.scrollLeft > 1;
    const canScrollRight = viewport.scrollLeft < maxScrollLeft - 1;
    setTabsOverflow((current) =>
      current.canScrollLeft === canScrollLeft &&
      current.canScrollRight === canScrollRight
        ? current
        : { canScrollLeft, canScrollRight }
    );
  };

  const scrollActiveTabIntoView = () => {
    const viewport = tabsViewportRef.current;
    if (!viewport) {
      return;
    }
    if (viewport.scrollWidth <= viewport.clientWidth + 1) {
      if (viewport.scrollLeft !== 0) {
        viewport.scrollLeft = 0;
      }
      syncTabsOverflow();
      return;
    }
    const activeTab = viewport.querySelector<HTMLElement>(
      '[data-slot="segment-bar-segment"][data-active="true"]'
    );
    if (!activeTab) {
      syncTabsOverflow();
      return;
    }
    const containerRect = viewport.getBoundingClientRect();
    const tabRect = activeTab.getBoundingClientRect();
    const edgePad = Math.min(
      28,
      Math.max(8, (containerRect.width - tabRect.width) / 2)
    );
    const maxScrollLeft = Math.max(
      0,
      viewport.scrollWidth - viewport.clientWidth
    );
    if (tabRect.left < containerRect.left + edgePad) {
      viewport.scrollLeft = Math.max(
        0,
        viewport.scrollLeft - (containerRect.left + edgePad - tabRect.left)
      );
    } else if (tabRect.right > containerRect.right - edgePad) {
      viewport.scrollLeft = Math.min(
        maxScrollLeft,
        viewport.scrollLeft + (tabRect.right - (containerRect.right - edgePad))
      );
    }
    syncTabsOverflow();
  };

  const scrollTabs = (direction: "left" | "right") => {
    const viewport = tabsViewportRef.current;
    if (!viewport) {
      return;
    }
    const delta = Math.max(120, viewport.clientWidth * 0.72);
    const signedDelta = direction === "left" ? -delta : delta;
    const reduced = prefersReducedMotion();
    if (typeof viewport.scrollBy === "function") {
      viewport.scrollBy({
        left: signedDelta,
        behavior: reduced ? "auto" : "smooth"
      });
    } else {
      const maxScrollLeft = Math.max(
        0,
        viewport.scrollWidth - viewport.clientWidth
      );
      viewport.scrollLeft = Math.max(
        0,
        Math.min(maxScrollLeft, viewport.scrollLeft + signedDelta)
      );
    }
    syncTabsOverflow();
  };

  useEffect(() => {
    if (!showCategories) {
      return;
    }
    scrollActiveTabIntoView();
  }, [showCategories, state.filter, categoryOrderSignature]);

  useEffect(() => {
    if (!showCategories) {
      return;
    }
    const viewport = tabsViewportRef.current;
    if (!viewport) {
      return;
    }
    const handleViewportResize = () => {
      const nextMeasure = {
        clientWidth: viewport.clientWidth,
        scrollWidth: viewport.scrollWidth
      };
      const prevMeasure = lastTabsMeasureRef.current;
      lastTabsMeasureRef.current = nextMeasure;
      if (
        !prevMeasure ||
        prevMeasure.clientWidth !== nextMeasure.clientWidth ||
        prevMeasure.scrollWidth !== nextMeasure.scrollWidth
      ) {
        scrollActiveTabIntoView();
        return;
      }
      syncTabsOverflow();
    };

    viewport.addEventListener("scroll", syncTabsOverflow, { passive: true });
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(handleViewportResize);
      resizeObserver.observe(viewport);
      if (viewport.firstElementChild) {
        resizeObserver.observe(viewport.firstElementChild);
      }
    } else {
      handleViewportResize();
    }
    if (typeof window !== "undefined") {
      window.addEventListener("resize", handleViewportResize);
    }
    return () => {
      viewport.removeEventListener("scroll", syncTabsOverflow);
      if (typeof window !== "undefined") {
        window.removeEventListener("resize", handleViewportResize);
      }
      resizeObserver?.disconnect();
    };
  }, [showCategories, categoryOrderSignature]);

  useEffect(() => {
    const highlightedElement = highlightedOptionRef.current;
    if (!highlightedElement) {
      return;
    }
    const scrollContainer = scrollBodyRef.current;
    if (!scrollContainer || !scrollContainer.contains(highlightedElement)) {
      highlightedElement.scrollIntoView({
        block: "nearest",
        behavior: prefersReducedMotion() ? "auto" : "smooth"
      });
      return;
    }
    if (scrollHighlightedIntoViewCentered) {
      centerElementInScrollContainer(scrollContainer, highlightedElement);
      return;
    }
    scrollElementIntoScrollContainerNearest(
      scrollContainer,
      highlightedElement
    );
  }, [highlightedKey, scrollHighlightedIntoViewCentered]);

  useEffect(() => {
    if (loadingHideTimerRef.current !== null) {
      clearTimeout(loadingHideTimerRef.current);
      loadingHideTimerRef.current = null;
    }

    if (state.status === "loading") {
      loadingVisibleUntilRef.current =
        Date.now() + MENTION_PALETTE_LOADING_MIN_VISIBLE_MS;
      setLoadingIndicatorVisible(true);
      return;
    }

    const remainingMs = loadingVisibleUntilRef.current - Date.now();
    if (remainingMs <= 0) {
      setLoadingIndicatorVisible(false);
      return;
    }

    loadingHideTimerRef.current = setTimeout(() => {
      loadingHideTimerRef.current = null;
      setLoadingIndicatorVisible(false);
    }, remainingMs);

    return () => {
      if (loadingHideTimerRef.current !== null) {
        clearTimeout(loadingHideTimerRef.current);
        loadingHideTimerRef.current = null;
      }
    };
  }, [state.status]);

  const paletteMaxHeightStyle: CSSProperties | undefined =
    maxHeightPx > 0 ? { maxHeight: `${maxHeightPx}px` } : undefined;

  const isBrowse = state.mode === "browse";

  let body: ReactNode;
  if (state.status === "error") {
    body = (
      <MentionPaletteEmptyState
        icon="folder-failed"
        label={labels.error}
        testId={theme.testIds.emptyState}
        action={errorAction}
      />
    );
  } else if (showLoadingState) {
    body = (
      <MentionPaletteLoading
        label={labels.loading}
        spinnerTestId={theme.testIds.loadingSpinner}
      />
    );
  } else if (state.groups.length === 0) {
    body = (
      <MentionPaletteEmptyState
        icon={isBrowse ? "keyboard" : "folder-failed"}
        label={labels.empty}
        testId={theme.testIds.emptyState}
      />
    );
  } else {
    body = (
      <MentionPaletteGroups
        state={state}
        listboxId={listboxId}
        highlightedKey={highlightedKey}
        highlightedOptionRef={highlightedOptionRef}
        getItemKey={getItemKey}
        isItemDisabled={isItemDisabled}
        renderItem={renderItem}
        renderItemActions={renderItemActions}
        onPointerHighlight={handlePointerHighlight}
        onSelectItem={onSelectItem}
        onDoubleClickItem={onDoubleClickItem}
        onExpandGroup={onExpandGroup}
        renderListFooter={renderListFooter}
        groupDividerAttribute={theme.groupDividerAttribute}
      />
    );
  }

  return (
    <div
      className={mentionPaletteRootClassName(theme)}
      data-categories-visible={showCategories}
      style={paletteMaxHeightStyle}
      onPointerLeave={() => {
        lastPointerPosRef.current = null;
      }}
    >
      {showCategories ? (
        <div
          className={cn(theme.classNames.header, paletteStyles.header)}
          data-header-actions={headerActions ? "true" : undefined}
        >
          <div
            className="rich-text-at-mention-palette__tabs-layout"
            data-can-scroll-left={tabsOverflow.canScrollLeft ? "true" : "false"}
            data-can-scroll-right={
              tabsOverflow.canScrollRight ? "true" : "false"
            }
          >
            <div
              ref={tabsViewportRef}
              className="rich-text-at-mention-palette__tabs-viewport"
              data-slot="mention-palette-tabs-viewport"
              data-can-scroll-left={
                tabsOverflow.canScrollLeft ? "true" : "false"
              }
              data-can-scroll-right={
                tabsOverflow.canScrollRight ? "true" : "false"
              }
            >
              <SegmentBar
                segments={state.categories.map((category) => ({
                  value: category.id,
                  label: category.label,
                  icon: category.icon,
                  disabled: category.disabled,
                  disabledReason: category.disabledReason
                }))}
                value={state.filter}
                onValueChange={(categoryId) => {
                  const category = state.categories.find(
                    (candidate) => candidate.id === categoryId
                  );
                  if (category?.disabled) {
                    return;
                  }
                  if (isBrowse) {
                    onSelectCategory(categoryId);
                    return;
                  }
                  onSelectFilter(categoryId);
                }}
                onReorder={onReorderCategories}
                reorderHintLabel={reorderCategoryHintLabel}
                ariaLabel={labels.tabHint}
                size="compact"
                width="equal"
                role="tablist"
                className={cn(
                  "rich-text-at-mention-palette__segment-bar",
                  theme.classNames.tabs
                )}
                preventMouseDownDefault
              />
            </div>
            <button
              aria-label={scrollLeftLabel}
              className="rich-text-at-mention-palette__tabs-scroll rich-text-at-mention-palette__tabs-scroll--left"
              data-slot="mention-palette-tabs-scroll-left"
              data-visible={tabsOverflow.canScrollLeft ? "true" : "false"}
              disabled={!tabsOverflow.canScrollLeft}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => scrollTabs("left")}
            >
              <ArrowLeftIcon size={14} />
            </button>
            <button
              aria-label={scrollRightLabel}
              className="rich-text-at-mention-palette__tabs-scroll rich-text-at-mention-palette__tabs-scroll--right"
              data-slot="mention-palette-tabs-scroll-right"
              data-visible={tabsOverflow.canScrollRight ? "true" : "false"}
              disabled={!tabsOverflow.canScrollRight}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => scrollTabs("right")}
            >
              <ArrowRightIcon size={14} />
            </button>
          </div>
          {headerActions ? (
            <div className="rich-text-at-mention-palette__header-actions">
              {headerActions}
            </div>
          ) : null}
          {showLoadingBanner ? loadingBanner : null}
        </div>
      ) : null}
      {subHeader ? (
        <div className={paletteStyles.subHeader}>{subHeader}</div>
      ) : null}
      <div className={paletteStyles.scrollShell}>
        <div
          ref={scrollBodyRef}
          className={cn(
            theme.classNames.scrollRegion,
            paletteStyles.scrollBody
          )}
          id={listboxId}
          role="listbox"
          aria-label={labels.listbox ?? labels.tabHint}
        >
          <MentionPaletteActionRows
            actions={state.actions}
            placement="leading"
            highlightedKey={highlightedKey}
            highlightedOptionRef={highlightedOptionRef}
            onPointerHighlight={handlePointerHighlight}
            onSelectAction={onSelectAction}
          />
          {body}
          <MentionPaletteActionRows
            actions={state.actions}
            placement="trailing"
            highlightedKey={highlightedKey}
            highlightedOptionRef={highlightedOptionRef}
            onPointerHighlight={handlePointerHighlight}
            onSelectAction={onSelectAction}
          />
        </div>
        <MentionPaletteScrollbar
          scrollBodyRef={scrollBodyRef}
          className={theme.classNames.scrollbar}
          thumbClassName={theme.classNames.scrollbarThumb}
          testId={theme.testIds.scrollbar}
        />
      </div>
      {footer}
      {showKeyboardHint ? (
        <div className={cn(theme.classNames.footer, paletteStyles.footer)}>
          <MentionPaletteHint
            ariaLabel={labels.tabHint}
            cycleFilterLabel={hintLabels.cycleFilter}
            moveSelectionLabel={hintLabels.moveSelection}
            navigateHierarchyLabel={hintLabels.navigateHierarchy}
            onCycleFilter={onCycleFilter}
            onMoveSelection={onMoveSelection}
            onNavigateHierarchy={onNavigateHierarchy}
            classNames={theme.classNames}
            testId={theme.testIds.hint}
          />
        </div>
      ) : null}
    </div>
  );
}

function MentionPaletteActionRows({
  actions,
  placement,
  highlightedKey,
  highlightedOptionRef,
  onPointerHighlight,
  onSelectAction
}: {
  actions: readonly MentionPaletteAction[] | undefined;
  placement: MentionPaletteAction["placement"];
  highlightedKey: string | null;
  highlightedOptionRef: MutableRefObject<HTMLButtonElement | null>;
  onPointerHighlight: (
    event: { clientX: number; clientY: number },
    key: string
  ) => void;
  onSelectAction?: (actionId: string) => void;
}): JSX.Element | null {
  "use memo";
  const placed = (actions ?? []).filter(
    (action) => action.placement === placement
  );
  if (placed.length === 0) {
    return null;
  }
  // Actions are commands, not candidates: the group is fenced off from the
  // list so the create row never reads as one more result.
  return (
    <div className={paletteStyles.actionGroup} data-placement={placement}>
      {placed.map((action) => {
        const entryKey = `action:${action.id}`;
        const isHighlighted = entryKey === highlightedKey;
        const disabled = action.disabled === true;
        const rowButton = (
          <button
            key={disabled && action.disabledReason ? undefined : entryKey}
            ref={isHighlighted ? highlightedOptionRef : null}
            type="button"
            className={paletteStyles.actionRow}
            role="option"
            disabled={disabled}
            aria-disabled={disabled || undefined}
            aria-selected={isHighlighted}
            data-action-id={action.id}
            data-highlighted={isHighlighted ? "" : undefined}
            onPointerMove={(event) => {
              if (!disabled && !isHighlighted) {
                onPointerHighlight(event, entryKey);
              }
            }}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              if (!disabled) {
                onSelectAction?.(action.id);
              }
            }}
          >
            {action.icon ? (
              <span className={paletteStyles.actionIcon} aria-hidden="true">
                {action.icon}
              </span>
            ) : null}
            <span className={paletteStyles.actionText}>
              <span className={paletteStyles.actionLabel}>{action.label}</span>
              {action.description ? (
                <span className={paletteStyles.actionDescription}>
                  {action.description}
                </span>
              ) : null}
            </span>
            {action.hint ? (
              <span className={paletteStyles.actionHint}>{action.hint}</span>
            ) : null}
          </button>
        );
        return disabled && action.disabledReason ? (
          <QuickTooltip key={entryKey} label={action.disabledReason} side="top">
            <span className="flex w-full">{rowButton}</span>
          </QuickTooltip>
        ) : (
          rowButton
        );
      })}
    </div>
  );
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function scrollContainerToTop(
  container: HTMLElement,
  top: number,
  behavior: ScrollBehavior
): void {
  if (typeof container.scrollTo === "function") {
    container.scrollTo({ top, behavior });
  } else {
    container.scrollTop = top;
  }
}

function parseCssPixels(value: string | undefined): number {
  if (!value) {
    return 0;
  }
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function resolveStickyTopOcclusion(
  container: HTMLElement,
  element: HTMLElement
): number {
  if (
    typeof window === "undefined" ||
    typeof window.getComputedStyle !== "function"
  ) {
    return 0;
  }
  const group = element.closest<HTMLElement>(`.${paletteStyles.group}`);
  const groupLabel = group?.querySelector<HTMLElement>(
    `.${paletteStyles.groupLabel}`
  );
  if (groupLabel) {
    const labelStyle = window.getComputedStyle(groupLabel);
    if (labelStyle.position === "sticky") {
      const stickyTop = parseCssPixels(labelStyle.top);
      const labelHeight =
        groupLabel.getBoundingClientRect().height || groupLabel.offsetHeight;
      if (labelHeight > 0) {
        return stickyTop + labelHeight;
      }
    }
  }
  const containerStyle = window.getComputedStyle(container);
  const elementStyle = window.getComputedStyle(element);
  return (
    parseCssPixels(containerStyle.scrollPaddingTop) +
    parseCssPixels(elementStyle.scrollMarginTop)
  );
}

function centerElementInScrollContainer(
  container: HTMLElement,
  element: HTMLElement
): void {
  const containerRect = container.getBoundingClientRect();
  const elementRect = element.getBoundingClientRect();
  const stickyOcclusion = resolveStickyTopOcclusion(container, element);
  const currentScrollTop = container.scrollTop;
  const elementTop = elementRect.top - containerRect.top + currentScrollTop;
  const visibleHeight = Math.max(0, container.clientHeight - stickyOcclusion);
  const centeredScrollTop =
    elementTop - stickyOcclusion - (visibleHeight - elementRect.height) / 2;
  const maxScrollTop = Math.max(
    0,
    container.scrollHeight - container.clientHeight
  );
  const nextScrollTop = Math.min(Math.max(0, centeredScrollTop), maxScrollTop);
  scrollContainerToTop(container, nextScrollTop, "auto");
}

function resolveOptionTopEdge(element: HTMLElement): number {
  const elementTop = element.getBoundingClientRect().top;
  const groupItems = element.closest<HTMLElement>(
    `.${paletteStyles.groupItems}`
  );
  if (!groupItems) {
    return elementTop;
  }
  const firstInteractive = groupItems.querySelector<HTMLElement>(
    "button, [role='option']"
  );
  if (firstInteractive !== element) {
    return elementTop;
  }
  const group = groupItems.closest<HTMLElement>(`.${paletteStyles.group}`);
  const groupLabel = group?.querySelector<HTMLElement>(
    `.${paletteStyles.groupLabel}`
  );
  if (!groupLabel) {
    return elementTop;
  }
  return Math.min(elementTop, groupLabel.getBoundingClientRect().top);
}

function scrollElementIntoScrollContainerNearest(
  container: HTMLElement,
  element: HTMLElement
): void {
  const containerRect = container.getBoundingClientRect();
  const elementRect = element.getBoundingClientRect();
  const stickyOcclusion = resolveStickyTopOcclusion(container, element);
  const visibleTop = containerRect.top + stickyOcclusion;
  const topEdge =
    stickyOcclusion > 0 ? elementRect.top : resolveOptionTopEdge(element);
  // Rects shrink while the palette scales in on open; scrollTop does not.
  const scale =
    containerRect.height > 0 && container.offsetHeight > 0
      ? containerRect.height / container.offsetHeight
      : 1;
  let nextScrollTop = container.scrollTop;

  if (topEdge < visibleTop) {
    nextScrollTop -= (visibleTop - topEdge) / scale;
  } else if (elementRect.bottom > containerRect.bottom) {
    const scrollDownDelta = elementRect.bottom - containerRect.bottom;
    const maxDownDelta = Math.max(0, elementRect.top - visibleTop);
    nextScrollTop += Math.min(scrollDownDelta, maxDownDelta) / scale;
  } else {
    return;
  }

  const maxScrollTop = Math.max(
    0,
    container.scrollHeight - container.clientHeight
  );
  scrollContainerToTop(
    container,
    Math.min(Math.max(0, nextScrollTop), maxScrollTop),
    prefersReducedMotion() ? "auto" : "smooth"
  );
}

function findGroup<TItem>(
  groups: MentionPaletteState<TItem>["groups"],
  groupId: string
): MentionPaletteGroup<TItem> {
  const group = groups.find((candidate) => candidate.id === groupId);
  if (!group) {
    throw new Error(`MentionPalette: unknown group id "${groupId}"`);
  }
  return group;
}

function MentionPaletteGroups<TItem>({
  state,
  listboxId,
  highlightedKey,
  highlightedOptionRef,
  getItemKey,
  isItemDisabled,
  renderItem,
  renderItemActions,
  onPointerHighlight,
  onSelectItem,
  onDoubleClickItem,
  onExpandGroup,
  renderListFooter,
  groupDividerAttribute
}: {
  state: MentionPaletteState<TItem>;
  listboxId?: string;
  highlightedKey: string | null;
  highlightedOptionRef: MutableRefObject<HTMLButtonElement | null>;
  getItemKey: (item: TItem, group: MentionPaletteGroup<TItem>) => string;
  isItemDisabled?: (item: TItem, group: MentionPaletteGroup<TItem>) => boolean;
  renderItem: (
    item: TItem,
    ctx: { active: boolean; group: MentionPaletteGroup<TItem> }
  ) => ReactNode;
  renderItemActions?: (item: TItem, group: MentionPaletteGroup<TItem>) => ReactNode;
  onPointerHighlight: (
    event: { clientX: number; clientY: number },
    key: string
  ) => void;
  onSelectItem: (item: TItem, group: MentionPaletteGroup<TItem>) => void;
  onDoubleClickItem?: (item: TItem) => void;
  onExpandGroup: (groupId: string) => void;
  renderListFooter?: () => ReactNode;
  groupDividerAttribute: string;
}): JSX.Element {
  return (
    <div className={paletteStyles.groups}>
      {state.groups.map((group, index) => {
        const showGroupDivider = index > 0 && !group.hideTopDivider;
        const groupLabelId = group.label
          ? `${listboxId ?? "mention-palette"}-group-${group.id}-label`
          : undefined;
        return (
          <section
            key={group.id}
            role={group.label ? "group" : undefined}
            aria-labelledby={groupLabelId}
            className={cn(paletteStyles.group, group.sectionClassName)}
          >
            {showGroupDivider ? (
              <div
                className={paletteStyles.groupDivider}
                {...{ [groupDividerAttribute]: "true" }}
                aria-hidden="true"
              />
            ) : null}
            {group.label ? (
              <div className={paletteStyles.groupLabel}>
                <span
                  id={groupLabelId}
                  className="rich-text-at-mention-palette__group-label-text"
                >
                  {group.label}
                </span>
                {group.labelAdornment}
              </div>
            ) : null}
            <div className={paletteStyles.groupItems}>
              {group.items.length === 0 && group.emptyLabel ? (
                <div className={paletteStyles.groupEmpty}>
                  {group.emptyLabel}
                </div>
              ) : null}
              {group.items.map((item) => {
                const entryKey = `${group.id}:${getItemKey(item, group)}`;
                const isHighlighted = entryKey === highlightedKey;
                const disabled = isItemDisabled?.(item, group) ?? false;
                const row = (
                  <button
                    key={entryKey}
                    ref={isHighlighted ? highlightedOptionRef : null}
                    type="button"
                    className={paletteStyles.rowButton}
                    role="option"
                    disabled={disabled}
                    aria-disabled={disabled || undefined}
                    aria-selected={isHighlighted}
                    data-highlighted={isHighlighted ? "" : undefined}
                    onPointerMove={(event) => {
                      if (!disabled && !isHighlighted) {
                        onPointerHighlight(event, entryKey);
                      }
                    }}
                    onMouseDown={(event) => event.preventDefault()}
                    onDoubleClick={onDoubleClickItem && !disabled ? () => onDoubleClickItem(item) : undefined}
                    onClick={() => {
                      if (!disabled) {
                        onSelectItem(item, group);
                      }
                    }}
                  >
                    {renderItem(item, { active: isHighlighted, group })}
                  </button>
                );
                const actions = disabled ? null : renderItemActions?.(item, group);
                if (!actions) return row;
                return (
                  <div
                    key={entryKey}
                    role="presentation"
                    className={paletteStyles.rowWithActions}
                    data-highlighted={isHighlighted ? "" : undefined}
                  >
                    {row}
                    <div
                      className={paletteStyles.rowActions}
                      onPointerMove={(event) => {
                        if (!isHighlighted) onPointerHighlight(event, entryKey);
                      }}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={(event) => event.stopPropagation()}
                    >
                      {actions}
                    </div>
                  </div>
                );
              })}
              {group.items.length > 0 &&
              group.contentEmpty &&
              group.emptyLabel ? (
                <div className={paletteStyles.groupEmpty}>
                  {group.emptyLabel}
                </div>
              ) : null}
              {group.hasMore ? (
                <button
                  key={`expand:${group.id}`}
                  ref={
                    `expand:${group.id}` === highlightedKey
                      ? highlightedOptionRef
                      : null
                  }
                  type="button"
                  className={paletteStyles.expandButton}
                  disabled={group.expandStatus === "loading"}
                  aria-busy={group.expandStatus === "loading" || undefined}
                  data-highlighted={
                    `expand:${group.id}` === highlightedKey ? "" : undefined
                  }
                  onPointerMove={(event) => {
                    if (`expand:${group.id}` !== highlightedKey) {
                      onPointerHighlight(event, `expand:${group.id}`);
                    }
                  }}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => {
                    if (group.expandStatus !== "loading") {
                      onExpandGroup(group.id);
                    }
                  }}
                >
                  {mentionPaletteExpandLabel(group)}
                </button>
              ) : null}
            </div>
          </section>
        );
      })}
      {renderListFooter?.()}
    </div>
  );
}

function MentionPaletteEmptyState({
  action,
  icon = "folder-failed",
  label,
  testId
}: {
  action?: ReactNode;
  icon?: "folder-failed" | "keyboard";
  label: string;
  testId: string;
}): JSX.Element {
  "use memo";
  const EmptyStateIcon =
    icon === "keyboard" ? KeyboardFilledIcon : FolderFailedFilledIcon;

  return (
    <div
      className={paletteStyles.emptyState}
      data-empty-state-icon={icon}
      data-testid={testId}
    >
      <div className={paletteStyles.emptyStateInner}>
        <EmptyStateIcon
          className={paletteStyles.emptyStateIcon}
          aria-hidden="true"
        />
        <span className={paletteStyles.emptyStateText}>{label}</span>
        {action}
      </div>
    </div>
  );
}

function MentionPaletteLoading({
  label,
  spinnerTestId
}: {
  label: string;
  spinnerTestId: string;
}): JSX.Element {
  "use memo";
  return (
    <div className={paletteStyles.loading}>
      <span
        aria-hidden="true"
        className={paletteStyles.loadingSpinner}
        data-testid={spinnerTestId}
      />
      <span>{label}</span>
    </div>
  );
}

function MentionPaletteHint({
  ariaLabel,
  cycleFilterLabel,
  moveSelectionLabel,
  navigateHierarchyLabel,
  onCycleFilter,
  onMoveSelection,
  onNavigateHierarchy,
  classNames,
  testId
}: {
  ariaLabel: string;
  cycleFilterLabel: string;
  moveSelectionLabel: string;
  navigateHierarchyLabel?: string;
  onCycleFilter: (delta: 1 | -1) => void;
  onMoveSelection: (delta: 1 | -1) => void;
  onNavigateHierarchy?: (delta: 1 | -1) => void;
  classNames: ResolvedMentionPaletteTheme["classNames"];
  testId: string;
}): JSX.Element {
  "use memo";
  const showHierarchyHints = Boolean(
    navigateHierarchyLabel && onNavigateHierarchy
  );
  return (
    <div
      className={classNames.hint}
      aria-label={ariaLabel}
      data-testid={testId}
    >
      <span className={classNames.hintItem} data-tooltip={cycleFilterLabel}>
        <span className={classNames.shortcutGroup}>
          <button
            className={cn(classNames.shortcut, classNames.shortcutButton)}
            type="button"
            aria-label={`Tab ${cycleFilterLabel}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onCycleFilter(1)}
          >
            {/* i18n-check-ignore: Keyboard key label. */}
            Tab
          </button>
          {!showHierarchyHints ? (
            <>
              <button
                className={cn(
                  classNames.shortcut,
                  classNames.shortcutArrow,
                  classNames.shortcutButton
                )}
                type="button"
                aria-label={`← ${cycleFilterLabel}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onCycleFilter(-1)}
              >
                ←
              </button>
              <button
                className={cn(
                  classNames.shortcut,
                  classNames.shortcutArrow,
                  classNames.shortcutButton
                )}
                type="button"
                aria-label={`→ ${cycleFilterLabel}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onCycleFilter(1)}
              >
                →
              </button>
            </>
          ) : null}
        </span>
        <span>{cycleFilterLabel}</span>
      </span>
      {showHierarchyHints ? (
        <>
          <span className={classNames.hintSeparator} aria-hidden="true">
            ｜
          </span>
          <span
            className={classNames.hintItem}
            data-tooltip={navigateHierarchyLabel}
          >
            <span className={classNames.shortcutGroup}>
              <button
                className={cn(
                  classNames.shortcut,
                  classNames.shortcutArrow,
                  classNames.shortcutButton
                )}
                type="button"
                aria-label={`← ${navigateHierarchyLabel}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onNavigateHierarchy?.(-1)}
              >
                ←
              </button>
              <button
                className={cn(
                  classNames.shortcut,
                  classNames.shortcutArrow,
                  classNames.shortcutButton
                )}
                type="button"
                aria-label={`→ ${navigateHierarchyLabel}`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onNavigateHierarchy?.(1)}
              >
                →
              </button>
            </span>
            <span>{navigateHierarchyLabel}</span>
          </span>
        </>
      ) : null}
      <span className={classNames.hintSeparator} aria-hidden="true">
        ｜
      </span>
      <span className={classNames.hintItem} data-tooltip={moveSelectionLabel}>
        <span className={classNames.shortcutGroup}>
          <button
            className={cn(
              classNames.shortcut,
              classNames.shortcutArrow,
              classNames.shortcutButton
            )}
            type="button"
            aria-label={`↑ ${moveSelectionLabel}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onMoveSelection(-1)}
          >
            ↑
          </button>
          <button
            className={cn(
              classNames.shortcut,
              classNames.shortcutArrow,
              classNames.shortcutButton
            )}
            type="button"
            aria-label={`↓ ${moveSelectionLabel}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onMoveSelection(1)}
          >
            ↓
          </button>
        </span>
        <span>{moveSelectionLabel}</span>
      </span>
    </div>
  );
}
