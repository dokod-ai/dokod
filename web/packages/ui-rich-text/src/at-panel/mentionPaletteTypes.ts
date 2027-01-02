import type { ReactNode } from "react";

export type MentionPaletteFilterId = string;
export type MentionPaletteGroupId = string;

export interface MentionPaletteCategory {
  id: MentionPaletteFilterId;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  disabledReason?: string;
}

export interface MentionPaletteGroup<TItem> {
  id: MentionPaletteGroupId;
  label?: string;
  /** Optional inline adornment rendered beside `label` (for example a pill badge or count). */
  labelAdornment?: ReactNode;
  items: readonly TItem[];
  totalCount: number;
  visibleCount: number;
  hasMore: boolean;
  expandStatus?: "idle" | "loading" | "error";
  expandLoadingLabel?: string;
  expandErrorLabel?: string;
  emptyLabel?: string;
  /**
   * Whether the group's resolved content is empty even when structural rows
   * (for example, a directory's "Back" action) remain in `items`.
   * When omitted, emptiness is derived from `items.length`.
   */
  contentEmpty?: boolean;
  /**
   * Optional precomputed label for the "show more" expand control. When omitted
   * the shell falls back to `+<remaining>`. Surfaces that need exact wording
   * (e.g. the agent's translated "show N more") compute this themselves so the
   * shell stays free of surface-specific i18n.
   */
  expandLabel?: string;
  /**
   * Optional extra class names applied to the group `<section>` element. Lets a
   * consumer add bespoke spacing between specific groups (e.g. extra top margin
   * when one group directly follows a related one) without the shell needing to
   * know about surface-specific group relationships.
   */
  sectionClassName?: string;
  /**
   * When true the shell omits the divider it would otherwise render above this
   * group (the divider normally appears before every group after the first).
   * Lets a consumer suppress inter-group chrome in specific contexts (e.g. while
   * showing a flat, ungrouped search result list).
   */
  hideTopDivider?: boolean;
}

/**
 * Generic theming hooks so a consumer can keep its own stylesheet class names,
 * test ids, and divider data-attribute when migrating onto the shared shell.
 * Every field is optional and defaults to the shell's own `rich-text-at-*`
 * identifiers, so the shell stays surface-agnostic.
 */
export interface MentionPaletteTheme {
  classNames?: {
    palette?: string;
    header?: string;
    footer?: string;
    tabs?: string;
    scrollRegion?: string;
    scrollbar?: string;
    scrollbarThumb?: string;
    hint?: string;
    hintItem?: string;
    hintButton?: string;
    hintSeparator?: string;
    shortcut?: string;
    shortcutArrow?: string;
    shortcutButton?: string;
    shortcutGroup?: string;
  };
  testIds?: {
    emptyState?: string;
    hint?: string;
    scrollbar?: string;
    loadingSpinner?: string;
  };
  /** data-attribute (without value) used to mark the inter-group divider. */
  groupDividerAttribute?: string;
}

export type MentionPaletteActionId = string;

/**
 * A non-item row the surface contributes to the candidate list (for example
 * "create a task named <query>"). Actions are part of the shell's keyboard
 * model — unlike `renderListFooter`, which renders outside it — so a surface
 * can offer an escape hatch without demoting it to a mouse-only control.
 */
export interface MentionPaletteAction {
  id: MentionPaletteActionId;
  label: ReactNode;
  /** Leading renders above every group, trailing after all of them. */
  placement: "leading" | "trailing";
  icon?: ReactNode;
  /** Secondary line under the label explaining what the action does. */
  description?: ReactNode;
  /** Trailing adornment, e.g. an Enter-key hint on the primary action. */
  hint?: ReactNode;
  disabled?: boolean;
  disabledReason?: string;
  /**
   * When false the action stays navigable but never receives the *default*
   * highlight. Lets a surface keep an always-present action (e.g. "create")
   * at the top of the list while Enter still commits the first real candidate.
   */
  autoHighlight?: boolean;
}

export type MentionPaletteState<TItem> =
  | {
      status: "idle";
      query: string;
      mode: "browse";
      filter: MentionPaletteFilterId;
      categories: readonly MentionPaletteCategory[];
      groups: readonly MentionPaletteGroup<TItem>[];
      actions?: readonly MentionPaletteAction[];
      error: null;
    }
  | {
      status: "loading" | "ready";
      query: string;
      mode: "browse" | "results";
      filter: MentionPaletteFilterId;
      categories: readonly MentionPaletteCategory[];
      groups: readonly MentionPaletteGroup<TItem>[];
      actions?: readonly MentionPaletteAction[];
      error: null;
    }
  | {
      status: "error";
      query: string;
      mode: "browse" | "results";
      filter: MentionPaletteFilterId;
      categories: readonly MentionPaletteCategory[];
      groups: readonly MentionPaletteGroup<TItem>[];
      actions?: readonly MentionPaletteAction[];
      error: string;
    };

export interface MentionPaletteEntry {
  key: string;
  type: "category" | "item" | "expand" | "action";
  categoryId?: MentionPaletteFilterId;
  groupId?: MentionPaletteGroupId;
  itemIndex?: number;
  actionId?: MentionPaletteActionId;
}

export interface MentionPaletteProps<TItem> {
  state: MentionPaletteState<TItem>;
  listboxId?: string;
  highlightedKey: string | null;
  getItemKey: (item: TItem, group: MentionPaletteGroup<TItem>) => string;
  isItemDisabled?: (item: TItem, group: MentionPaletteGroup<TItem>) => boolean;
  renderItem: (
    item: TItem,
    ctx: { active: boolean; group: MentionPaletteGroup<TItem> }
  ) => ReactNode;
  /**
   * Buttons at the trailing edge of a row, shown while the row is highlighted.
   * They sit beside the row's own button, so using one never selects the item.
   */
  renderItemActions?: (item: TItem, group: MentionPaletteGroup<TItem>) => ReactNode;
  labels: {
    loading: string;
    empty: string;
    error: string;
    tabHint: string;
    /**
     * Accessible name for the listbox container. Defaults to `tabHint` when
     * omitted; consumers that label the whole palette differently from the
     * keyboard-hint bar supply it explicitly.
     */
    listbox?: string;
  };
  hintLabels: {
    cycleFilter: string;
    moveSelection: string;
    navigateHierarchy?: string;
  };
  maxHeightPx: number;
  onHighlightChange: (key: string) => void;
  onSelectItem: (item: TItem, group: MentionPaletteGroup<TItem>) => void;
  onDoubleClickItem?: (item: TItem) => void;
  onSelectCategory: (categoryId: MentionPaletteFilterId) => void;
  onSelectFilter: (filter: MentionPaletteFilterId) => void;
  onReorderCategories?: (nextCategoryIds: MentionPaletteFilterId[]) => void;
  reorderCategoryHintLabel?: string;
  scrollLeftLabel?: string;
  scrollRightLabel?: string;
  onExpandGroup: (groupId: MentionPaletteGroupId) => void;
  /** Required only when `state.actions` is non-empty. */
  onSelectAction?: (actionId: MentionPaletteActionId) => void;
  onCycleFilter: (delta: 1 | -1) => void;
  onMoveSelection: (delta: 1 | -1) => void;
  onNavigateHierarchy?: (delta: 1 | -1) => void;
  /** Whether to render the keyboard-navigation hint footer. Defaults to true. */
  showKeyboardHint?: boolean;
  /** Hide category navigation for a single-purpose candidate list. */
  showCategories?: boolean;
  /** Rendered after the groups, before the keyboard hint bar. */
  renderListFooter?: () => ReactNode;
  /** Optional controlled actions rendered at the trailing edge of the tab header. */
  headerActions?: ReactNode;
  /**
   * Rendered between the header and the candidate list, outside the listbox.
   * Carries persistent context about what the list is showing (e.g. the active
   * filter summary) that would otherwise be invisible once a control collapses.
   */
  subHeader?: ReactNode;
  /** Stays below the scrolling list, including empty folders. */
  footer?: ReactNode;
  /** Optional recovery action rendered with the terminal error state. */
  errorAction?: ReactNode;
  /**
   * Rendered inside the header, directly under the category tabs, while results
   * are refreshing in-place (i.e. existing results stay visible). Consumers that
   * want an inline "refreshing" banner supply it here; omit for none.
   */
  loadingBanner?: ReactNode;
  /**
   * When true, scrolling the highlighted row into view centers it within the
   * scroll container instead of using the default `block: "nearest"` behavior.
   */
  scrollHighlightedIntoViewCentered?: boolean;
  /** Optional generic theming overrides; defaults to the shell's own styling. */
  theme?: MentionPaletteTheme;
}
