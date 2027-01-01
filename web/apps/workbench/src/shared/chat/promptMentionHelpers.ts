import { createRichTextMarkdownLink } from "@dokod/ui-rich-text/core";
import { promptSlashItemKey } from "./promptSlashCommands";
import type {
  PromptConnectorMention,
  PromptDriveMention,
  PromptSlashCommand,
  PromptThreadMention,
} from "./promptTypes";

export const PROMPT_MENTION_SECTIONS = ["prompts", "my-skills"] as const;

export type PromptMentionSectionId = (typeof PROMPT_MENTION_SECTIONS)[number];

export type PromptMentionItem =
  | PromptThreadMention
  | PromptDriveMention
  | PromptConnectorMention
  | PromptSlashCommand;

export interface PromptMentionSection {
  readonly id: PromptMentionSectionId;
  readonly items: readonly PromptMentionItem[];
  readonly totalCount: number;
  readonly hasMore: boolean;
}

export type PromptMentionNavEntry =
  | {
      readonly kind: "item";
      readonly key: string;
      readonly groupId: PromptMentionSectionId;
      readonly item: PromptMentionItem;
    }
  | {
      readonly kind: "expand";
      readonly key: string;
      readonly groupId: PromptMentionSectionId;
    };

export function isPromptMentionSlashItem(
  item: PromptMentionItem,
): item is PromptSlashCommand {
  return (
    item.kind === "prompt" ||
    item.kind === "manage-prompts" ||
    item.kind === "skill"
  );
}

export function promptMentionItemKey(item: PromptMentionItem): string {
  if (item.kind === "thread") return item.targetId;
  if (item.kind === "drive-item") return item.id;
  if (item.kind === "connector") return `${item.sourceKind}:${item.id}`;
  return promptSlashItemKey(item);
}

/**
 * Builds unified non-empty mention sections in fixed display order
 * (`prompts`, `my-skills`). Built-in Workflows belong to `$`; system commands
 * belong to `/`; Threads, Drive, and Connectors are intentionally omitted from `@`.
 * - Empty query with multiple non-empty sections caps unexpanded sections to `browseLimit` with in-place expand.
 * - Non-empty query (or a single non-empty section) shows all matched items and hides empty sections.
 */
export function buildUnifiedMentionSections(input: {
  readonly promptItems?: readonly PromptSlashCommand[];
  readonly mySkills?: readonly PromptSlashCommand[];
  readonly query: string;
  readonly expandedGroups?: ReadonlySet<PromptMentionSectionId>;
  readonly browseLimit?: number;
}): PromptMentionSection[] {
  const candidates: readonly {
    readonly id: PromptMentionSectionId;
    readonly items: readonly PromptMentionItem[];
  }[] = [
    { id: "prompts", items: input.promptItems ?? [] },
    { id: "my-skills", items: input.mySkills ?? [] },
  ];
  const nonEmpty = candidates.filter((section) => section.items.length > 0);
  const hasQuery = input.query.trim().length > 0;
  const shouldCap =
    !hasQuery && nonEmpty.length > 1 && input.browseLimit !== undefined;

  return nonEmpty.map((section) => {
    const isExpanded = input.expandedGroups?.has(section.id) ?? false;
    const cap =
      shouldCap && !isExpanded ? input.browseLimit! : section.items.length;
    const visibleItems =
      section.items.length > cap ? section.items.slice(0, cap) : section.items;
    return {
      id: section.id,
      items: visibleItems,
      totalCount: section.items.length,
      hasMore: visibleItems.length < section.items.length,
    };
  });
}

/** Flattens unified mention sections into continuous keyboard navigation order (skipping section headers). */
export function flattenMentionNavEntries(
  sections: readonly PromptMentionSection[],
): PromptMentionNavEntry[] {
  const entries: PromptMentionNavEntry[] = [];
  for (const section of sections) {
    for (const item of section.items) {
      entries.push({
        kind: "item",
        key: `${section.id}:${promptMentionItemKey(item)}`,
        groupId: section.id,
        item,
      });
    }
    if (section.hasMore) {
      entries.push({
        kind: "expand",
        key: `expand:${section.id}`,
        groupId: section.id,
      });
    }
  }
  return entries;
}

export function promptMentionMarkdown(
  item: PromptThreadMention | PromptDriveMention | PromptConnectorMention,
): string {
  const label = item.name;
  return (
    createRichTextMarkdownLink({
      href: item.href,
      label: `@${label}`,
    }) + " "
  );
}

