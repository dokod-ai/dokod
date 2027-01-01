import type { ReactNode } from "react";
import type {
  MentionPaletteCategory,
  MentionPaletteGroup,
  MentionPaletteState
} from "./mentionPaletteTypes.ts";

export interface MentionPaletteModelInput<TItem> {
  activeCategoryId: string;
  categories: readonly MentionPaletteCategory[];
  groups: readonly MentionPaletteGroup<TItem>[];
  loading: boolean;
  query?: string;
  mode?: "browse" | "results";
}

export function mentionPaletteGroup<TItem>(input: {
  id: string;
  label?: string;
  labelAdornment?: ReactNode;
  items: readonly TItem[];
  totalCount?: number;
  hasMore?: boolean;
  expandLabel?: string;
  emptyLabel?: string;
}): MentionPaletteGroup<TItem> {
  const totalCount = input.totalCount ?? input.items.length;
  const visibleCount = input.items.length;
  return {
    id: input.id,
    label: input.label,
    labelAdornment: input.labelAdornment,
    items: input.items,
    totalCount,
    visibleCount,
    hasMore: input.hasMore ?? totalCount > visibleCount,
    expandLabel: input.expandLabel,
    emptyLabel: input.emptyLabel
  };
}

export function mentionPaletteExpandLabel<TItem>(
  group: Pick<
    MentionPaletteGroup<TItem>,
    | "expandErrorLabel"
    | "expandLabel"
    | "expandLoadingLabel"
    | "expandStatus"
    | "totalCount"
    | "visibleCount"
  >
): string {
  const fallbackLabel =
    group.expandLabel ??
    `+${Math.max(0, group.totalCount - group.visibleCount)}`;
  if (group.expandStatus === "loading") {
    return group.expandLoadingLabel ?? fallbackLabel;
  }
  if (group.expandStatus === "error") {
    return group.expandErrorLabel ?? fallbackLabel;
  }
  return fallbackLabel;
}

export function buildMentionPaletteModel<TItem>(
  input: MentionPaletteModelInput<TItem>
): MentionPaletteState<TItem> {
  return {
    status: input.loading ? "loading" : "ready",
    query: input.query ?? "",
    mode: input.mode ?? "results",
    filter: input.activeCategoryId,
    categories: input.categories,
    groups: input.groups,
    error: null
  };
}

