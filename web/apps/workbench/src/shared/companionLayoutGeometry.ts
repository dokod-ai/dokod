/** Shared width tiers and pixel constraints for right-hand workbench panels & drawers. */

export const RIGHT_PANEL_MAIN_HARD_MIN_WIDTH = 440;
export const RIGHT_PANEL_MAX_VIEWPORT_RATIO = 0.92;

export const COMPANION_MAIN_MINIMUM_WIDTH = RIGHT_PANEL_MAIN_HARD_MIN_WIDTH;
export const COMPANION_COMPACT_MAXIMUM_WIDTH = 640;
/** A floating panel hides the Home rail under it, which gets this wide at most. */
export const COMPANION_FLOATING_MINIMUM_WIDTH = 480;
/** What a floating panel leaves of the page at least, which still fits the composer. */
export const COMPANION_FLOATING_PAGE_MINIMUM_WIDTH = 300;
export const COMPANION_OPEN_DURATION_MS = 240;
export const COMPANION_CLOSE_DURATION_MS = 180;

export type RightPanelWidthTier = "narrow" | "conversation" | "code-preview" | "web-preview";
export type CompanionWidthTier = Extract<
  RightPanelWidthTier,
  "conversation" | "code-preview" | "web-preview"
>;

export interface RightPanelTierSpec {
  readonly tier: RightPanelWidthTier;
  readonly storageKey: string;
  readonly minWidth: number;
  readonly overlayDefaultWidth: number;
  readonly splitMinDefaultWidth: number;
  readonly splitMaxDefaultWidth: number;
  /** Minimum width retained for the main pane when opening at default width. */
  readonly defaultMainMinWidth: number;
  /** Optional column-width ratio; when omitted the tier uses a fixed default width. */
  readonly columnRatio?: number;
}

const UNIFIED_RIGHT_PANEL_DEFAULT_WIDTH = {
  overlayDefaultWidth: 960,
  splitMinDefaultWidth: 768,
  splitMaxDefaultWidth: 1080,
  defaultMainMinWidth: 440,
  columnRatio: 0.6,
} as const;

export const RIGHT_PANEL_TIERS: Readonly<Record<RightPanelWidthTier, RightPanelTierSpec>> = {
  narrow: {
    tier: "narrow",
    storageKey: "dokod.right-panel.width.narrow",
    minWidth: 360,
    ...UNIFIED_RIGHT_PANEL_DEFAULT_WIDTH,
  },
  conversation: {
    tier: "conversation",
    storageKey: "dokod.right-panel.width.conversation",
    minWidth: 420,
    ...UNIFIED_RIGHT_PANEL_DEFAULT_WIDTH,
  },
  "code-preview": {
    tier: "code-preview",
    storageKey: "dokod.right-panel.width.code-preview",
    minWidth: 440,
    ...UNIFIED_RIGHT_PANEL_DEFAULT_WIDTH,
  },
  "web-preview": {
    tier: "web-preview",
    // Shared with files, so that going from a page to a file leaves the conversation as wide as it was.
    storageKey: "dokod.right-panel.width.code-preview",
    minWidth: 440,
    ...UNIFIED_RIGHT_PANEL_DEFAULT_WIDTH,
  },
};

/**
 * Minimum expanded-rail column width needed to fit Web Preview's default split width (768px)
 * alongside the main pane's default floor (440px). Below this width on desktop viewports,
 * opening Web Preview temporarily collapses an expanded left navigation rail to 62px.
 */
export const WEB_PREVIEW_AUTO_COLLAPSE_MIN_COLUMN_WIDTH =
  RIGHT_PANEL_TIERS["web-preview"].splitMinDefaultWidth +
  RIGHT_PANEL_TIERS["web-preview"].defaultMainMinWidth;

/** Matches CSS left navigation rail breakpoints in workbench.css. */
export function resolveTargetLeftRailWidth(workbenchWidth: number, railCollapsed: boolean): number {
  if (railCollapsed) return 62;
  if (workbenchWidth <= 0) return 208;
  if (workbenchWidth <= 1366) return 192;
  if (workbenchWidth >= 1920) return 220;
  return 208;
}

/**
 * Computes the default width for a right panel in a column of `columnWidth` px,
 * guaranteeing that the main conversation retains at least the tier's `defaultMainMinWidth`
 * on default open while never falling below the panel's `minWidth`.
 */
export function resolveRightPanelSplitDefaultWidth(
  tier: RightPanelWidthTier,
  columnWidth: number,
  options?: {
    minPanelWidth?: number;
    minMainWidth?: number;
    defaultMainMinWidth?: number;
  },
): number {
  const spec = RIGHT_PANEL_TIERS[tier];
  const minPanelWidth = options?.minPanelWidth ?? spec.minWidth;
  const minMainWidth = options?.minMainWidth ?? RIGHT_PANEL_MAIN_HARD_MIN_WIDTH;
  const defaultMainMinWidth = options?.defaultMainMinWidth ?? spec.defaultMainMinWidth;

  if (columnWidth <= 0) {
    return spec.overlayDefaultWidth;
  }

  const rawDefault =
    spec.columnRatio !== undefined
      ? Math.max(
          spec.splitMinDefaultWidth,
          Math.min(spec.splitMaxDefaultWidth, Math.round(columnWidth * spec.columnRatio)),
        )
      : spec.overlayDefaultWidth;

  const hardMax = Math.max(minPanelWidth, columnWidth - minMainWidth);
  const defaultBudget = Math.max(minPanelWidth, columnWidth - defaultMainMinWidth);
  return Math.max(minPanelWidth, Math.min(hardMax, defaultBudget, rawDefault));
}

export interface CompanionSplitGeometry {
  compact: boolean;
  /** Full-bleed overlay covering the main pane (compact viewport or maximized). */
  overlay: boolean;
  /** Over the right part of the main pane, which keeps its full width. */
  floating: boolean;
  mainHidden: boolean;
  panelWidth: number;
  mainMinimumWidth: number;
}

/**
 * Companion pane allocation follows the measured host, not the browser viewport.
 * A remembered manual preference is clamped for this host without overwriting
 * the preference, so growing the host restores the user's chosen width.
 * With no manual preference, the companion pane opens to its tier's default width
 * while keeping the main pane >= tier defaultMainMinWidth (and manual drag >= 440px).
 */
export function companionSplitGeometry({
  containerWidth,
  preferredWidth,
  visible,
  maximized,
  widthTier = "code-preview",
  minMainWidth = COMPANION_MAIN_MINIMUM_WIDTH,
  defaultMainMinWidth,
  minPanelWidth,
  pinned = true,
}: {
  containerWidth: number;
  preferredWidth: number | null;
  visible: boolean;
  maximized: boolean;
  widthTier?: CompanionWidthTier;
  minMainWidth?: number;
  defaultMainMinWidth?: number;
  minPanelWidth?: number;
  /** Beside the main pane rather than over it, wherever both fit. */
  pinned?: boolean;
}): CompanionSplitGeometry {
  const resolvedMinPanelWidth = minPanelWidth ?? RIGHT_PANEL_TIERS[widthTier].minWidth;
  // Without room beside the page, a pinned panel floats too instead of hiding the page.
  const floating =
    !pinned || (containerWidth > 0 && containerWidth < minMainWidth + resolvedMinPanelWidth);
  const compact =
    containerWidth > 0 &&
    (containerWidth <= COMPANION_COMPACT_MAXIMUM_WIDTH ||
      containerWidth < COMPANION_FLOATING_PAGE_MINIMUM_WIDTH + resolvedMinPanelWidth);
  const overlay = visible && (compact || maximized);

  if (!visible) {
    return {
      compact,
      overlay: false,
      floating: false,
      mainHidden: false,
      panelWidth: 0,
      mainMinimumWidth: compact ? 0 : minMainWidth,
    };
  }

  if (overlay) {
    return {
      compact,
      overlay: true,
      floating: false,
      mainHidden: true,
      panelWidth: containerWidth,
      mainMinimumWidth: 0,
    };
  }

  const mainMinimumWidth = floating ? COMPANION_FLOATING_PAGE_MINIMUM_WIDTH : minMainWidth;
  const maximum = Math.max(resolvedMinPanelWidth, containerWidth - mainMinimumWidth);
  const defaultWidth = resolveRightPanelSplitDefaultWidth(widthTier, containerWidth, {
    minPanelWidth: resolvedMinPanelWidth,
    minMainWidth,
    defaultMainMinWidth,
  });
  const splitWidth = Math.min(maximum, Math.max(resolvedMinPanelWidth, preferredWidth ?? defaultWidth));

  return {
    compact,
    overlay: false,
    floating,
    mainHidden: false,
    panelWidth: splitWidth,
    mainMinimumWidth,
  };
}
